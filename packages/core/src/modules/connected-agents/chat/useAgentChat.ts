/**
 * The agent chat (plan §3.5, §7.9; backlog 2, fb-C4): `useAgentChat(agentId)` for the agent chat view, over fb-C3's
 * control (`./control.ts`), which signs, carries and checks every document.
 *
 * **Where the events live (fb-C1's decision).** An agent chat's events are `modules/chat/` events, stored as
 * `ChatEventRecord`s under the record's `chatConnectionId` (`agent-chat:<record id>`) through the chat module's own
 * repository, so its storage, its fold (replies and reactions) and `mergeByTime` run unchanged. Only the send differs:
 * the event goes as the payload of a `keyring/chat/1.0` envelope through {@link AgentControl.sendEnvelope}, not as a
 * Credo message. Text, replies and reactions, as `keyring.chat/1` events; no photos or files in P0 (a received one is
 * kept as an unsupported attachment, so its message still arrives and says so).
 *
 * **The record goes first.** A send cannot be taken back, so the event is stored, marked `sending`, before it is handed
 * to the carrier, with the envelope id it will carry; the carrier's answer then marks it (`agentDelivery`, a tag on the
 * record):
 * - `sent`: at the mediator;
 * - `paced` (503 `e.p.limits.queue.peer`): waits for the `Retry-After` and is resent then, with the same envelope id,
 *   in order, and so is every message sent meanwhile;
 * - `refused` (`closedMediator`, or the carrier's `refused`: a refusal with no case of its own, fb-P1a): the mediator
 *   refused it. A refusal spends the action (backlog 2's common rule):
 *   it is never resent and {@link AgentChatService.retry} does not offer it;
 * - `notSent` (`unreachable`, including a session that stopped before the send settled, or the send failed before
 *   the carrier): offered again through `retry`, same envelope id. One that waits for the agent is also sent by itself.
 * A message left `sending` (a crash between the record and the send) is sent by itself too, in its place among those left
 * (`resume`), with its envelope id; a copy the agent already had is `repeated` there and does nothing.
 *
 * **The stop at 20 (§3.5, VTI-Q36).** The agent answers only while its session runs; the mediator queues at most 50 per
 * sender. `unanswered` counts the messages at the mediator (`sending` or `sent`) since the agent's last event; at 20,
 * `stopped` is true and nothing more is sent, not even a reaction or a paced message, until the agent sends something
 * ("Waiting for your session" is the view's). A paced message waiting does not count: it is not at the mediator.
 *
 * **`state`**, by precedence: `versionMismatch` (the agent's last document was refused for another major, fb-C2, and
 * nothing it sent has been accepted since: nothing is sent either; held for the app's session, so after a restart it
 * shows again at the agent's next document), `waiting` (stopped at 20), `notConnected` (no
 * heartbeat or reply for 20 minutes, fb-C3's `connectionState`), else `connected`.
 *
 * **`quietGrace`**: an agent never heard from is `notConnected` from the moment it is paired, though it may be running.
 * The view's "hasn't answered yet" strip waits while `quietGrace` is true: for the pairing's first 2 minutes
 * ({@link CHAT_STRIP_GRACE_MS}), or less once a message the person sent has waited at the mediator for more than a
 * minute ({@link CHAT_STRIP_UNANSWERED_MS}). Once the agent has been heard from, it is false, as before.
 *
 * **Who mounts it (not wired here; fb-C4 writes no existing file).** One {@link AgentChatService} per app, built with
 * fb-C3's `AgentControl` and started after it, mounted with {@link AgentChatProvider} where both the agent chat screen
 * (R3) and `Messages.tsx` (for `useAgentMessageRows`) are below it: fb-W1's `ConnectedAgentsRoot`, or above it, at the
 * app's root. `start()` is the repair that sends what is left (a crash's `sending` messages, the paced ones and those that
 * wait): it must run once the control has started.
 *
 * @module connected-agents/chat/useAgentChat
 */
import type { Agent } from '@credo-ts/core'
import React, { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore } from 'react'

import { CHAT_PROFILE, isUlid, MAX_TEXT_LENGTH, parseChatEvent } from '../../chat/chatEvent'
import { chatEventsStore } from '../../chat/chatEventsStore'
import { normalizeEmoji } from '../../chat/emoji/validate'
import { newEventId } from '../../chat/eventId'
import { foldChatEvents, type ChatReaction } from '../../chat/fold'
import { getChatEventRepository } from '../../chat/ChatModule'
import { ChatEventRecord, type ChatEventRole } from '../../chat/records/ChatEventRecord'
import { isUnreadChatEvent, setChatEventSeen } from '../../chat/seen'
import { withKeyLock } from '../../trust-tasks/module/keyedRecords'
import { isAgentRoomsEnabled } from '../agentRoomsFlag'
import type { AgentConnectionStore } from '../store'
import type { AgentConnection } from '../types'
import { agentLabel } from './agentLabel'
import { sendOutcomeName } from './carrier'
import { agentChatConnectionId } from './chatIdentity'
import {
  type AgentChatEnvelope,
  type AgentControl,
  type AgentMentionReport,
  type AgentSuggestedNote,
  connectionState,
  isKeyringLine,
  type LiveAgentConnection,
} from './control'
import { ENVELOPE_TYPE, newEnvelopeId } from './envelope'
import { errorName } from './errorName'
import { type MentionReport, type MentionReportStore, MemoryMentionReportStore } from './mentionReport'
import {
  MemorySuggestedNoteStore,
  type SuggestedNote,
  type SuggestedNoteStore,
  type SuggestionSettled,
} from './suggestNote'

export const LOG_PREFIX = '[ConnectedAgents:AgentChat]'

/** A message that waited is sent by itself for this long after it was written: a day. */
export const HELD_MESSAGE_MAX_AGE_MS = 24 * 60 * 60 * 1000

/** Messages at the mediator with no reply before Keyring stops sending (§3.5; the mediator's own cap is 50). */
export const AGENT_CHAT_STOP_AFTER = 20

/** The tags an agent chat's sent event carries: its delivery and the envelope id it travels in. */
export const DELIVERY_TAG = 'agentDelivery'
export const ENVELOPE_ID_TAG = 'agentEnvelopeId'
/**
 * What the last try at sending a message came to, by name (`sendOutcomeName`: `unreachable/noMediator@mediator`,
 * `closedMediator/selfGrant`, `sent/fenced`…), kept with the message so that a message that did not go says why.
 * `beforeCarrier` when the try failed before it reached the carrier. Names only: no identifier, address or error text.
 */
export const DELIVERY_REASON_TAG = 'agentDeliveryReason'
/**
 * Whom a message that waits (`notConfirmed`) was written for ({@link heldFor}): the chat identity, the persona and the
 * VTA it was written under. Kept until it is sent or refused, so a try that fails in between leaves it waiting.
 */
export const HELD_FOR_TAG = 'agentHeldFor'
/** Whom a message was written for, as {@link HELD_FOR_TAG}, set when it is written. A message without it never waits. */
export const WRITTEN_FOR_TAG = 'agentWrittenFor'
const heldFor = (record: AgentConnection): string =>
  JSON.stringify([record.chatDid ?? null, record.ownerPersonaDid, record.vtaDid])
/** Whether `record` is what a message marked `written` was written for; its chat identity may have been made since. */
const stillFor = (written: unknown, record: AgentConnection): boolean =>
  written === heldFor(record) || written === heldFor({ ...record, chatDid: undefined })
/** {@link DELIVERY_REASON_TAG}'s value when a send threw before the carrier answered. */
export const BEFORE_CARRIER = 'beforeCarrier'
/** {@link DELIVERY_REASON_TAG}'s value for a message Keyring no longer sends by itself: it keeps its "Try again". */
export const NOT_BY_ITSELF = 'notByItself'

/** After this many tries that did not go, a message by itself no longer holds back the ones after it. */
export const HELD_BACK_TRIES = 3

export type AgentChatState = 'connected' | 'waiting' | 'notConnected' | 'versionMismatch'

/** Where a sent event stands. Absent on a received one. */
export type AgentChatDelivery = 'sending' | 'sent' | 'paced' | 'refused' | 'notSent'

/** One message as the view draws it. */
export interface AgentChatMessage {
  eventId: string
  role: ChatEventRole
  text?: string
  inReplyTo?: string
  /** ISO instant: when this phone sent or stored it. */
  at: string
  reactions: ChatReaction[]
  /** A photo or file the agent sent: not carried in P0, so the bubble says it is unsupported. */
  unsupportedAttachment: boolean
  delivery?: AgentChatDelivery
  /**
   * A line Keyring sent itself (7.23, `isKeyringLine`), not one the owner wrote: drawn with the Keyring mark (U23-c),
   * never as the owner's bubble. It has no `delivery`: the chat never sent it as the owner's, and its own intent is its
   * delivery (`AgentControl.sendCredentialRemoved`). Present only with the P1 switch on; off, such a line is left out.
   */
  byKeyring?: true
}

/**
 * A mention report as the view draws it (backlog 3 B2 = (a), T5): its own line in the chat, by Keyring, never a
 * message and never from the member. `id` is the envelope id; `at` when this phone took it.
 */
export interface AgentChatMentionReport extends MentionReport {
  id: string
  at: string
}

/**
 * An agent's suggested note as the view draws it (plugin #110): a card in the chat, by Keyring, with the agent's words.
 * `id` is the envelope id; `at` when this phone took it; `settled` what the person did with it, absent until then.
 */
export interface AgentChatSuggestion extends SuggestedNote {
  id: string
  at: string
  settled?: SuggestionSettled
}

/** What a send came to. Each has its own words in the view; none is a generic failure. */
export type AgentChatSendResult =
  | { result: 'sent' | 'paced' | 'refused' | 'notSent'; eventId: string }
  /** Stopped at 20 with no reply: nothing was stored or sent. */
  | { result: 'stopped' }
  /** The agent speaks another major: nothing was stored or sent. */
  | { result: 'versionMismatch' }
  | { result: 'noRecord' }

/** The chat module's storage, as this part uses it: the app's {@link chatModuleEvents}, an in-memory one in tests. */
export interface AgentChatEvents {
  /** One chat's events as last read, or undefined until read (`chatEventsStore.chat`). The same array until it changes. */
  snapshot(connectionId: string): ChatEventRecord[] | undefined
  /** Every chat's events, or undefined until read (`chatEventsStore.all`). */
  all(): ReadonlyMap<string, ChatEventRecord[]> | undefined
  subscribe(listener: () => void): () => void
  /** One chat's events, read from storage. */
  list(connectionId: string): Promise<ChatEventRecord[]>
  save(record: ChatEventRecord): Promise<void>
  update(record: ChatEventRecord): Promise<void>
}

/** The chat module's repository and its read-once store, for `agent`. */
export function chatModuleEvents(agent: Agent): AgentChatEvents {
  chatEventsStore.attach(agent)
  const repository = () => getChatEventRepository(agent)
  return {
    snapshot: (connectionId) => chatEventsStore.chat(connectionId),
    all: () => chatEventsStore.all(),
    subscribe: (listener) => chatEventsStore.subscribe(listener),
    list: (connectionId) => repository().findByConnection(agent.context, connectionId),
    save: (record) => repository().save(agent.context, record),
    update: (record) => repository().update(agent.context, record),
  }
}

export interface AgentChatServiceDeps {
  /** `onMentionReport` is optional so a control built before the mention report (or a test's fake) still mounts. */
  control: Pick<AgentControl, 'sendEnvelope' | 'onChat' | 'onReceipt'> &
    Partial<Pick<AgentControl, 'onMentionReport' | 'onSuggestNote'>>
  store: AgentConnectionStore
  events: AgentChatEvents
  /** Where the mention reports are kept: `KeyedMentionReportStore` in the app. Default: in memory. */
  reports?: MentionReportStore
  /** Where the agents' suggested notes are kept: `KeyedSuggestedNoteStore` in the app. Default: in memory. */
  suggestions?: SuggestedNoteStore
  /** The VTA linked now: only its agents' messages that waited are sent by themselves. Left out, none is. */
  vtaDid?: string
  logger?: { info(message: string): void }
  now?: () => number
  setTimer?: (run: () => void, ms: number) => unknown
  clearTimer?: (timer: unknown) => void
}

/** The chat's connection id for `record`: as fb-C1 makes it, whether or not it is written yet. */
export const chatConnectionOf = (record: Pick<AgentConnection, 'id' | 'chatConnectionId'>): string =>
  record.chatConnectionId ?? agentChatConnectionId(record.id)

const deliveryOf = (record: ChatEventRecord): AgentChatDelivery | undefined =>
  record.role === 'sent' ? (record.getTag(DELIVERY_TAG) as AgentChatDelivery | undefined) : undefined

/** Whether a message is left to be sent by itself: a stop in the middle or a pace left it, or it waits ({@link isHeld}). */
const isLeft = (record: ChatEventRecord): boolean =>
  deliveryOf(record) === 'sending' || deliveryOf(record) === 'paced' || isHeld(record)

/** Whether a message waits to be sent by itself: it was not sent, and is marked with whom it was written for. */
const isHeld = (record: ChatEventRecord): boolean =>
  deliveryOf(record) === 'notSent' && record.getTag(HELD_FOR_TAG) !== undefined

const atMediator = (record: ChatEventRecord) => {
  const delivery = deliveryOf(record)
  return delivery === 'sending' || delivery === 'sent'
}

/** The messages at the mediator since the agent's last event (any type). */
function unansweredSends(events: readonly ChatEventRecord[]): ChatEventRecord[] {
  let lastHeard = -Infinity
  for (const e of events) if (e.role === 'received') lastHeard = Math.max(lastHeard, e.sentTime.getTime())
  return events.filter(
    (e) => e.role === 'sent' && e.eventType === 'message' && atMediator(e) && e.sentTime.getTime() > lastHeard
  )
}

/** Messages at the mediator since the agent's last event (any type): what the stop at 20 counts. */
export function unansweredOf(events: readonly ChatEventRecord[]): number {
  return unansweredSends(events).length
}

/** When the oldest of {@link unansweredOf}'s messages was sent, in ms; undefined when there is none. */
export function oldestUnansweredAt(events: readonly ChatEventRecord[]): number | undefined {
  const times = unansweredSends(events).map((e) => e.sentTime.getTime())
  return times.length > 0 ? Math.min(...times) : undefined
}

/**
 * How long a new pairing's agent, never heard from, has before the chat says it "hasn't answered yet": 2 minutes from
 * the pairing (the record's `createdAt`). Right after pairing the agent has sent neither a heartbeat nor a reply, though
 * it may be running.
 */
export const CHAT_STRIP_GRACE_MS = 2 * 60 * 1000

/**
 * Within that grace, how long a message the person sent may wait at the mediator with no answer before the chat says
 * so all the same: more than 1 minute.
 */
export const CHAT_STRIP_UNANSWERED_MS = 60 * 1000

const instantOf = (iso: string | undefined): number => {
  const ms = iso === undefined ? NaN : Date.parse(iso)
  return Number.isFinite(ms) ? ms : -Infinity
}

/**
 * Until when the "not answered" strip is held back, in ms: only for an agent never heard from (neither a heartbeat nor
 * a reply on its record, as `connectionState` reads them), while the pairing is under {@link CHAT_STRIP_GRACE_MS} old
 * and no message has waited at the mediator for more than {@link CHAT_STRIP_UNANSWERED_MS}. The first moment either
 * holds is the answer. Undefined when nothing is held back: the agent was heard from (the strip is as before), the
 * pairing's time cannot be read, or one of the two already holds.
 */
export function quietGraceUntil(
  record: LiveAgentConnection | undefined,
  events: readonly ChatEventRecord[] | undefined,
  now: number
): number | undefined {
  if (!record) return undefined
  if (Math.max(instantOf(record.lastHeartbeatAt), instantOf(record.lastReplyAt)) !== -Infinity) return undefined
  const created = instantOf(record.createdAt)
  if (created === -Infinity) return undefined
  // (a) The pairing is 2 minutes old or more.
  const graceEnd = created + CHAT_STRIP_GRACE_MS
  if (graceEnd <= now) return undefined
  // (b) The oldest message at the mediator with no answer was sent more than a minute ago.
  const oldest = events ? oldestUnansweredAt(events) : undefined
  if (oldest === undefined) return graceEnd
  if (now - oldest > CHAT_STRIP_UNANSWERED_MS) return undefined
  return Math.min(graceEnd, oldest + CHAT_STRIP_UNANSWERED_MS + 1)
}

/**
 * "Later" in the agent chat is when an event was stored here, since the agent's ids are opaque today and carry no time;
 * an opaque id is never compared as text with a ULID. `receive` stores each received event, one at a time per agent,
 * after everything already in the chat, so no two received events tie. A tie is then between what this phone sent:
 * two ULIDs keep their id order; or between a sent and a received event: what this phone sent comes first.
 *
 * TODO(when the agent-connect plugin sends ULIDs and the parser is strict again): keep this order for the agent chat.
 * Events already stored keep their opaque ids, and only this order places them; the fold's default would compare them
 * as text.
 */
export function agentArrivalOrder(a: ChatEventRecord, b: ChatEventRecord): number {
  const byTime = a.sentTime.getTime() - b.sentTime.getTime()
  if (byTime !== 0) return byTime
  if (isUlid(a.eventId) && isUlid(b.eventId)) return a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0
  if (a.role !== b.role) return a.role === 'sent' ? -1 : 1
  return 0
}

/** The chat as the view draws it, from the chat's events and the agent's record. */
export function agentChatView(
  record: LiveAgentConnection | undefined,
  events: readonly ChatEventRecord[] | undefined,
  options: { now: number; versionMismatch: boolean }
): {
  messages?: AgentChatMessage[]
  state: AgentChatState
  unanswered: number
  stopped: boolean
  keyChanged: boolean
  quietGrace: boolean
  quietGraceUntil?: number
} {
  const unanswered = events ? unansweredOf(events) : 0
  const stopped = unanswered >= AGENT_CHAT_STOP_AFTER
  let messages: AgentChatMessage[] | undefined
  if (events) {
    const folded = foldChatEvents([...events], { order: agentArrivalOrder })
    // Keyring's own lines are P1's (7.23): with the switch off they are left out, even one written while it was on.
    const p1 = isAgentRoomsEnabled()
    messages = folded.messages
      .filter((m) => p1 || !isKeyringLine(m))
      .map((m) => ({
        eventId: m.eventId,
        role: m.role,
        ...(m.content?.text !== undefined ? { text: m.content.text } : {}),
        ...(m.inReplyTo ? { inReplyTo: m.inReplyTo } : {}),
        at: m.sentTime.toISOString(),
        reactions: folded.reactions.get(m.eventId) ?? [],
        unsupportedAttachment: (m.attachments ?? []).some((a) => 'unsupported' in a),
        ...(isKeyringLine(m) ? { byKeyring: true as const } : deliveryOf(m) ? { delivery: deliveryOf(m) } : {}),
      }))
  }
  const state: AgentChatState = options.versionMismatch
    ? 'versionMismatch'
    : stopped
      ? 'waiting'
      : !record || connectionState(record, options.now) === 'notConnected'
        ? 'notConnected'
        : 'connected'
  const graceUntil = quietGraceUntil(record, events, options.now)
  return {
    messages,
    state,
    unanswered,
    stopped,
    keyChanged: record?.keyChanged === true,
    quietGrace: graceUntil !== undefined,
    ...(graceUntil !== undefined ? { quietGraceUntil: graceUntil } : {}),
  }
}

/** A sent event's `keyring.chat/1` body, rebuilt from its record: what its envelope carries, on a resend too. */
function eventOf(record: ChatEventRecord): Record<string, unknown> {
  return {
    profile: CHAT_PROFILE,
    eventId: record.eventId,
    type: record.eventType,
    ...(record.clientTs ? { clientTs: record.clientTs } : {}),
    ...(record.content ? { content: record.content } : {}),
    ...(record.inReplyTo ? { inReplyTo: record.inReplyTo } : {}),
    ...(record.target ? { target: record.target } : {}),
    ...(record.emoji ? { emoji: record.emoji } : {}),
  }
}

/**
 * Every agent chat on this phone: sending (the record first, then the envelope), receiving (fb-C3's checked chat
 * envelopes, stored as the chat module stores a received event), the stop at 20, pacing and the version state.
 */
export class AgentChatService {
  private readonly listeners = new Set<() => void>()
  private readonly mismatched = new Set<string>()
  /** The agents whose stored messages were read and none is left ({@link isLeft}); one that comes to be left ends it. */
  private readonly noneLeft = new Set<string>()
  /** How often a message sent by itself did not go, by event id: since this chat was built, which a relaunch or another linked VTA does anew. */
  private readonly failedTries = new Map<string, number>()
  private readonly pacedTimers = new Map<string, unknown>()
  private unsubscribe: (() => void)[] = []
  /** The sending of what was left has run to its end since the last start (or stop). */
  private resumed = false
  private resuming: Promise<void> | undefined
  private version = 0
  private readonly reports: MentionReportStore
  private readonly suggestionStore: SuggestedNoteStore

  public constructor(public readonly deps: AgentChatServiceDeps) {
    this.reports = deps.reports ?? new MemoryMentionReportStore()
    this.suggestionStore = deps.suggestions ?? new MemorySuggestedNoteStore()
  }

  private get now(): number {
    return (this.deps.now ?? Date.now)()
  }

  /**
   * Listen to the control and send what was left. Idempotent once it has succeeded: listening starts
   * once, and the resend runs until it has read the records to its end. A start whose read failed rejects and leaves
   * the resend to the next start (the root starts the chat again at the next agent screen, #1366), and starts while
   * one runs share it (run 1 on 283, review of #1366: the listeners were set before the read, so a failed read was
   * never tried again).
   */
  public async start(): Promise<void> {
    if (this.unsubscribe.length === 0) this.listen()
    if (this.resumed) return
    if (!this.resuming) {
      const running = this.resumeLeft()
        .then(() => {
          this.resumed = true
        })
        .finally(() => {
          if (this.resuming === running) this.resuming = undefined
        })
      this.resuming = running
    }
    return this.resuming
  }

  private async resumeLeft(): Promise<void> {
    for (const record of await this.deps.store.list()) {
      if (!record.chatConnectionId) continue
      await this.resume(record.id).catch(() => undefined)
    }
  }

  private listen(): void {
    this.unsubscribe = [
      this.deps.control.onChat((message) => this.receive(message)),
      this.deps.control.onReceipt((receipt) => {
        if (!('agentId' in receipt)) return
        // What waited for the introduction, or for the agent, goes now.
        if (receipt.result !== 'refused') void this.resume(receipt.agentId, { pacedWait: true }).catch(() => undefined)
        if (receipt.result === 'introductionSent') return
        const before = this.mismatched.has(receipt.agentId)
        if (receipt.result === 'refused') {
          if (receipt.refusal === 'versionMismatch') this.mismatched.add(receipt.agentId)
        } else {
          // Anything else it sent was read at Keyring's major.
          this.mismatched.delete(receipt.agentId)
        }
        // A receipt comes once fb-C3 has acted, so a heartbeat's or a reply's liveness is on the record by now: the
        // hooks read it again. A refusal changes nothing on the record; only the version state may have moved.
        if (receipt.result !== 'refused' || before !== this.mismatched.has(receipt.agentId)) this.changed()
      }),
      ...(this.deps.control.onMentionReport
        ? [this.deps.control.onMentionReport((message) => this.receiveReport(message))]
        : []),
      ...(this.deps.control.onSuggestNote
        ? [this.deps.control.onSuggestNote((message) => this.receiveSuggestion(message))]
        : []),
    ]
  }

  public stop(): void {
    this.unsubscribe.forEach((u) => u())
    this.unsubscribe = []
    // A later start looks for what is left again, as a first start does.
    this.resumed = false
    this.noneLeft.clear()
    for (const timer of this.pacedTimers.values()) (this.deps.clearTimer ?? clearTimeout)(timer as never)
    this.pacedTimers.clear()
  }

  /** Called whenever what a hook shows may have changed: an event, a delivery, the version state, liveness. */
  public subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** Changes with every {@link subscribe} call-out: for `useSyncExternalStore`. */
  public getVersion = (): number => this.version

  private changed(): void {
    this.version++
    for (const listener of [...this.listeners]) listener()
  }

  public versionMismatch(agentId: string): boolean {
    return this.mismatched.has(agentId)
  }

  // ---- sending ---------------------------------------------------------------------------------------------------

  /** Send a text message, optionally as a reply to `inReplyTo` (an event id). */
  public send(agentId: string, text: string, options: { inReplyTo?: string } = {}): Promise<AgentChatSendResult> {
    if (text.length === 0) throw new Error('chat: refusing to send an empty message')
    if (text.length > MAX_TEXT_LENGTH) throw new Error(`chat: message longer than ${MAX_TEXT_LENGTH} characters`)
    if (options.inReplyTo !== undefined && !isUlid(options.inReplyTo))
      throw new Error('chat: inReplyTo is not an event id')
    return this.sendEvent(agentId, (connectionId) => ({
      connectionId,
      eventType: 'message',
      content: { format: 'text/plain', text },
      ...(options.inReplyTo ? { inReplyTo: options.inReplyTo } : {}),
    }))
  }

  /** React to a message; replaces this phone's earlier reaction to it. */
  public react(agentId: string, targetEventId: string, emoji: string): Promise<AgentChatSendResult> {
    if (!isUlid(targetEventId)) throw new Error('chat: reaction target is not an event id')
    const reaction = normalizeEmoji(emoji)
    if (!reaction) throw new Error('chat: reaction is not one emoji of the pinned set')
    return this.sendEvent(agentId, (connectionId) => ({
      connectionId,
      eventType: 'reaction',
      target: targetEventId,
      emoji: reaction,
    }))
  }

  /** Remove this phone's reaction, by the reaction's own event id. */
  public removeReaction(agentId: string, reactionEventId: string): Promise<AgentChatSendResult> {
    if (!isUlid(reactionEventId)) throw new Error('chat: redaction target is not an event id')
    return this.sendEvent(agentId, (connectionId) => ({
      connectionId,
      eventType: 'redaction',
      target: reactionEventId,
    }))
  }

  /** Send a `notSent` message again, with its envelope id. A refused one is never offered again. */
  public retry(agentId: string, eventId: string): Promise<AgentChatSendResult> {
    return this.locked(agentId, async () => {
      const record = await this.deps.store.get(agentId)
      if (!record) return { result: 'noRecord' }
      const events = await this.deps.events.list(chatConnectionOf(record))
      const event = events.find((e) => e.role === 'sent' && e.eventId === eventId)
      if (!event || deliveryOf(event) !== 'notSent') throw new Error('chat: not a message to send again')
      if (this.mismatched.has(agentId)) return { result: 'versionMismatch' }
      if (unansweredOf(events) >= AGENT_CHAT_STOP_AFTER) return { result: 'stopped' }
      return this.deliver(record, event)
    })
  }

  /** One send at a time per agent, so the count of 20 and the order hold. */
  private locked<T>(agentId: string, work: () => Promise<T>): Promise<T> {
    return withKeyLock(`connected-agents|agent-chat-send|${agentId}`, work)
  }

  private sendEvent(
    agentId: string,
    build: (connectionId: string) => Omit<ConstructorParameters<typeof ChatEventRecord>[0], 'role' | 'eventId'>
  ): Promise<AgentChatSendResult> {
    return this.locked(agentId, async () => {
      const record = await this.deps.store.get(agentId)
      if (!record) return { result: 'noRecord' }
      if (this.mismatched.has(agentId)) return { result: 'versionMismatch' }
      const connectionId = chatConnectionOf(record)
      if (unansweredOf(await this.deps.events.list(connectionId)) >= AGENT_CHAT_STOP_AFTER) return { result: 'stopped' }
      const sentAt = new Date(this.now)
      const event = new ChatEventRecord({
        ...build(connectionId),
        role: 'sent',
        eventId: newEventId(),
        clientTs: sentAt.toISOString(),
        sentTime: sentAt,
        tags: {
          [DELIVERY_TAG]: 'sending',
          [ENVELOPE_ID_TAG]: newEnvelopeId(),
          [WRITTEN_FOR_TAG]: heldFor(record),
        },
      })
      // The record first: a send cannot be taken back.
      await this.deps.events.save(event)
      this.changed()
      // What was written before it and is left goes before it. One that cannot go does not hold this one back.
      await this.sendLeft(agentId, { pacedWait: true, except: event }).catch(() => undefined)
      // They take their time: whether this one may still go is asked again, on the record as it is now.
      const now = await this.deps.store.get(agentId).catch(() => undefined)
      if (!now || this.mismatched.has(agentId) || !stillFor(event.getTag(WRITTEN_FOR_TAG), now))
        return this.notByItself(agentId, event)
      return this.deliver(now, event)
    })
  }

  /** Hand one stored event to the control, with its envelope id, and mark what came of it. */
  private async deliver(record: AgentConnection, event: ChatEventRecord): Promise<AgentChatSendResult> {
    const envelopeId = event.getTag(ENVELOPE_ID_TAG) as string
    let delivery: Exclude<AgentChatDelivery, 'sending'>
    let retryAfterMs: number | undefined
    let reason: string = BEFORE_CARRIER
    try {
      const result = await this.deps.control.sendEnvelope(record, ENVELOPE_TYPE.chat, eventOf(event), {
        id: envelopeId,
        ownersMessage: true,
      })
      // A key not confirmed sends nothing: not sent, and resent from here once it is (the owner's Try again or a resume).
      reason = result.result === 'notConfirmed' ? 'notConfirmed' : sendOutcomeName(result)
      if (result.result === 'paced') retryAfterMs = result.retryAfterMs
      delivery =
        result.result === 'sent'
          ? 'sent'
          : result.result === 'paced'
            ? 'paced'
            : result.result === 'closedMediator' || result.result === 'refused'
              ? 'refused'
              : 'notSent'
    } catch (error) {
      this.deps.logger?.info(`${LOG_PREFIX} a send to ${agentLabel(record.id)} failed: ${errorName(error)}`)
      delivery = 'notSent'
    }
    // Said each time, the outcome and why by name only: a message not sent left no line at all (IN-1286).
    this.deps.logger?.info(`${LOG_PREFIX} a message to ${agentLabel(record.id)}: ${delivery} (${reason})`)
    event.setTag(DELIVERY_TAG, delivery)
    event.setTag(DELIVERY_REASON_TAG, reason)
    if (reason === 'notConfirmed' && event.getTag(HELD_FOR_TAG) === undefined) {
      // A read that fails marks nothing more: what came of the send is still stored below.
      const current = await this.deps.store.get(record.id).catch(() => undefined)
      if (current && stillFor(event.getTag(WRITTEN_FOR_TAG), current)) event.setTag(HELD_FOR_TAG, heldFor(current))
    }
    await this.keep(record.id, event)
    if (retryAfterMs !== undefined) this.schedule(record.id, retryAfterMs)
    return { result: delivery, eventId: event.eventId }
  }

  /** Store what came of `event`. One left to be sent, or whose mark could not be stored, is looked for again. */
  private async keep(agentId: string, event: ChatEventRecord): Promise<void> {
    if (isLeft(event)) this.noneLeft.delete(agentId)
    try {
      await this.deps.events.update(event)
    } catch (error) {
      this.noneLeft.delete(agentId)
      throw error
    }
    this.changed()
  }

  /** Keep a message that Keyring does not send now, and not later by itself, as not sent. */
  private async notByItself(agentId: string, event: ChatEventRecord): Promise<AgentChatSendResult> {
    event.setTag(DELIVERY_TAG, 'notSent')
    event.setTag(DELIVERY_REASON_TAG, NOT_BY_ITSELF)
    // Not sent, and not waiting either: it goes again only on the owner's "Try again".
    event.setTag(HELD_FOR_TAG, undefined)
    await this.keep(agentId, event)
    return { result: 'notSent', eventId: event.eventId }
  }

  /** After `ms`, send what is left of the agent's messages. One timer per agent. */
  private schedule(agentId: string, ms: number): void {
    if (this.pacedTimers.has(agentId)) return
    const timer = (this.deps.setTimer ?? setTimeout)(() => {
      this.pacedTimers.delete(agentId)
      void this.resume(agentId).catch(() => undefined)
    }, ms)
    this.pacedTimers.set(agentId, timer)
  }

  /**
   * Send what is left of the agent's messages ({@link isLeft}), in the order they were written and with their envelope
   * ids, under the rules of {@link mayGoByItself}. Stops at the first that does not go. One that waits (for the agent's
   * key, or for the mediator) is first again the next time, and the ones after it wait with it. One that fails for any
   * other reason holds the ones after it back {@link HELD_BACK_TRIES} times; after that they go before it. One the
   * carrier refused is not among them.
   * `pacedWait`: while the mediator's wait runs, a paced message, and what is after it, waits for its end.
   */
  public resume(agentId: string, options: { pacedWait?: boolean } = {}): Promise<void> {
    return this.locked(agentId, () => this.sendLeft(agentId, options))
  }

  /**
   * Whether a message may still be sent by itself: to an agent of the VTA linked now, under the chat identity, persona
   * and VTA it was written under, and neither dated ahead nor older than {@link HELD_MESSAGE_MAX_AGE_MS}.
   */
  private mayGoByItself(event: ChatEventRecord, record: AgentConnection): boolean {
    const age = this.now - event.sentTime.getTime()
    const writtenFor = isHeld(event)
      ? event.getTag(HELD_FOR_TAG) === heldFor(record)
      : stillFor(event.getTag(WRITTEN_FOR_TAG), record)
    return (
      this.deps.vtaDid !== undefined &&
      record.vtaDid === this.deps.vtaDid &&
      writtenFor &&
      age >= 0 &&
      age <= HELD_MESSAGE_MAX_AGE_MS
    )
  }

  /**
   * {@link resume}, under the agent's send lock. `except`: the new message being sent, which is not left. Reads nothing
   * when it is known that nothing is left.
   */
  private async sendLeft(agentId: string, options: { pacedWait?: boolean; except?: ChatEventRecord }): Promise<void> {
    if (this.noneLeft.has(agentId)) return
    const first = await this.deps.store.get(agentId)
    if (!first || this.mismatched.has(agentId)) return
    const events = await this.deps.events.list(chatConnectionOf(first))
    const left = events
      .filter((e) => e.role === 'sent' && e.eventId !== options.except?.eventId && isLeft(e))
      .sort((a, b) => a.sentTime.getTime() - b.sentTime.getTime() || (a.eventId < b.eventId ? -1 : 1))
    if (left.length === 0) this.noneLeft.add(agentId)
    for (const event of left) {
      // Each on the record as it is then: the ones before it take their time.
      const record = await this.deps.store.get(agentId)
      if (!record || this.mismatched.has(agentId)) return
      if (!this.mayGoByItself(event, record)) {
        // One that waits stays as it is, with its "Try again"; one left `sending` or paced is given its own.
        if (!isHeld(event)) await this.notByItself(agentId, event)
        continue
      }
      if (options.pacedWait && deliveryOf(event) === 'paced' && this.pacedTimers.has(agentId)) return
      // A `sending` one is already counted; a paced one is about to be.
      const others = events.filter((e) => e !== event)
      if (event.eventType === 'message' && unansweredOf(others) >= AGENT_CHAT_STOP_AFTER) return
      const result = await this.deliver(record, event)
      if (result.result === 'sent') continue
      // Waiting for the agent, or for the mediator: so do the ones after it.
      if (result.result !== 'notSent' || event.getTag(DELIVERY_REASON_TAG) === 'notConfirmed') return
      const tries = (this.failedTries.get(event.eventId) ?? 0) + 1
      this.failedTries.set(event.eventId, tries)
      if (tries < HELD_BACK_TRIES) return
    }
  }

  // ---- receiving -------------------------------------------------------------------------------------------------

  /**
   * A checked `keyring/chat/1.0` envelope from the agent (fb-C3): its payload parsed as a `keyring.chat/1` event and
   * stored as received under the chat's connection id. A duplicate, an event id this phone sent, an unparseable event
   * and a timer change (not in P0) are dropped. A store failure throws, so fb-C3 releases the id and the carrier
   * leaves the message queued. A reply lifts the stop at 20, so what is left goes again.
   */
  public async receive({ agentId, record, envelope }: AgentChatEnvelope): Promise<void> {
    // TODO(strict again once the agent-connect plugin sends ULIDs): its event ids are opaque today (QWF3-84FN).
    const parsed = parseChatEvent(envelope.payload, { now: this.now, opaqueIds: true })
    if (!parsed.ok) {
      this.deps.logger?.info(`${LOG_PREFIX} a chat event from ${agentLabel(agentId)} was dropped: ${parsed.reason}`)
      return
    }
    const event = parsed.event
    if (event.type === 'timer') {
      this.deps.logger?.info(`${LOG_PREFIX} a timer change from ${agentLabel(agentId)} was dropped: not carried in P0`)
      return
    }
    const connectionId = chatConnectionOf(record)
    // One receive at a time per agent (its own key, apart from the send lock): the mediator's transport hands frames
    // over concurrently, and two read before either saved would take the same place below, or both pass the duplicate
    // check (review of #1409).
    const wasStopped = await this.receiveLocked(agentId, async () => {
      const stored = await this.deps.events.list(connectionId)
      if (stored.some((e) => e.eventId === event.eventId)) return undefined
      // An agent's event is placed by when it arrived (agentArrivalOrder): after everything already stored in this
      // chat, even within the same millisecond, so no two received events share a time.
      const latest = stored.reduce((t, e) => Math.max(t, e.sentTime.getTime()), 0)
      const sentTime = new Date(Math.max(this.now, latest + 1))
      const stopped = unansweredOf(stored) >= AGENT_CHAT_STOP_AFTER
      await this.deps.events.save(
        new ChatEventRecord({
          connectionId,
          role: 'received',
          eventId: event.eventId,
          eventType: event.type,
          clientTs: event.clientTs,
          sentTime,
          ...(event.type === 'message'
            ? {
                content: event.content,
                inReplyTo: event.inReplyTo,
                // No photos or files in P0: the message is kept, and its bubble says the attachment is unsupported.
                ...(event.attachments ? { attachments: [{ unsupported: 'not-saved' as const }] } : {}),
              }
            : {}),
          ...(event.type === 'reaction' ? { target: event.target, emoji: event.emoji } : {}),
          ...(event.type === 'redaction' ? { target: event.target } : {}),
        })
      )
      return stopped
    })
    if (wasStopped === undefined) return
    this.mismatched.delete(agentId)
    this.changed()
    if (wasStopped || this.pacedTimers.has(agentId)) void this.resume(agentId).catch(() => undefined)
  }

  /** One receive at a time per agent, so each received event's place and the duplicate check hold. */
  private receiveLocked<T>(agentId: string, work: () => Promise<T>): Promise<T> {
    return withKeyLock(`connected-agents|agent-chat-receive|${agentId}`, work)
  }

  /**
   * Mark agent `agentId`'s unread received messages seen, as the contact chat does while it is open (`Chat.tsx`,
   * `markChatEventsSeen`). The Messages tab's badge counts every chat's unread received messages, this one's too
   * (`useUnreadMessages`), so until this ran the agent's replies counted for ever (283.5: a badge of 3 with nothing to
   * view). Only the unseen are written, so a call with none writes nothing.
   */
  public async markSeen(agentId: string): Promise<void> {
    const record = await this.deps.store.get(agentId)
    if (!record) return
    const unseen = (await this.deps.events.list(chatConnectionOf(record))).filter(isUnreadChatEvent)
    if (unseen.length === 0) return
    const at = new Date(this.now).toISOString()
    await Promise.all(
      unseen.map((event) => {
        setChatEventSeen(event, at)
        return this.deps.events.update(event)
      })
    )
  }

  /**
   * A mention report from the agent, its envelope checked and its payload read (fb-C3, `parseMentionReport`): kept,
   * never as a chat event, so it is not a message, has no sender, and neither lifts nor counts toward the stop at 20
   * (it answers nothing the owner sent). A store failure throws, so the control releases the id and the carrier leaves
   * the report queued.
   */
  public async receiveReport({ agentId, envelope, report }: AgentMentionReport): Promise<void> {
    await this.reports.add({ ...report, agentId, envelopeId: envelope.id, at: new Date(this.now).toISOString() })
    this.changed()
  }

  /** Agent `agentId`'s mention reports, oldest first, as the view draws them. */
  public async mentionReports(agentId: string): Promise<AgentChatMentionReport[]> {
    return (await this.reports.list(agentId)).map(({ envelopeId, at, member, room, count, replied }) => ({
      id: envelopeId,
      at,
      member,
      room,
      count,
      replied,
    }))
  }

  /**
   * A suggested note from the agent, its envelope checked and its payload read (`parseSuggestNote`): kept, and drawn
   * as a card in its chat. Never a chat event, so it neither lifts nor counts toward the stop at 20. Nothing is written
   * to the profile here. A store failure throws, so the control releases the id and the carrier leaves it queued.
   */
  public async receiveSuggestion({ agentId, envelope, note }: AgentSuggestedNote): Promise<void> {
    await this.suggestionStore.add({ ...note, agentId, envelopeId: envelope.id, at: new Date(this.now).toISOString() })
    this.changed()
  }

  /** Agent `agentId`'s suggested notes, oldest first, as the view draws them. */
  public async suggestions(agentId: string): Promise<AgentChatSuggestion[]> {
    return (await this.suggestionStore.list(agentId)).map(({ envelopeId, at, text, settled }) => ({
      id: envelopeId,
      at,
      text,
      ...(settled ? { settled } : {}),
    }))
  }

  /** The person added suggestion `id` to their profile, or chose not to: its card shows so from now on. */
  public async settleSuggestion(agentId: string, id: string, settled: SuggestionSettled): Promise<void> {
    await this.suggestionStore.settle(agentId, id, settled)
    this.changed()
  }
}

const AgentChatContext = createContext<AgentChatService | undefined>(undefined)

/** Mounts the app's {@link AgentChatService} for {@link useAgentChat} and `useAgentMessageRows`. */
export const AgentChatProvider: React.FC<{ chat: AgentChatService; children?: React.ReactNode }> = ({
  chat,
  children,
}) => React.createElement(AgentChatContext.Provider, { value: chat }, children)

/** The mounted service, or undefined when none is (the flag off, or outside the root). */
export function useAgentChatService(): AgentChatService | undefined {
  return useContext(AgentChatContext)
}

/** How often the hook looks at the clock again, so "Not connected right now" appears without an event. */
export const LIVENESS_TICK_MS = 60 * 1000

const noSubscribe = () => () => undefined

export interface UseAgentChat {
  /** Undefined until the chat's events have been read (unknown is not empty). */
  messages?: AgentChatMessage[]
  /** The agent's mention reports, oldest first: undefined until read. Drawn as Keyring's own lines (T5). */
  reports?: AgentChatMentionReport[]
  /** The agent's suggested notes, oldest first: undefined until read. Drawn as cards in the chat. */
  suggestions?: AgentChatSuggestion[]
  /** Record what the person did with a suggestion. */
  settleSuggestion(id: string, settled: SuggestionSettled): Promise<void>
  send(text: string, options?: { inReplyTo?: string }): Promise<AgentChatSendResult>
  state: AgentChatState
  unanswered: number
  /** Stopped at 20 messages with no reply: "Waiting for your session" is the view's. */
  stopped: boolean
  /**
   * The agent's record says its key changed (`keyChanged`): new messages from it are not shown (`AgentControl.receive`),
   * and the view says so.
   */
  keyChanged: boolean
  /**
   * The agent has never been heard from and its pairing is new ({@link quietGraceUntil}): the "not answered" strip is
   * not drawn yet, though `state` is `notConnected`. `state` itself is unchanged. The hook always gives it; left out
   * (a stand-in's), nothing is held back.
   */
  quietGrace?: boolean
  /** While {@link UseAgentChat.quietGrace}: when it ends, in ms. The hook draws again then, by itself. */
  quietGraceUntil?: number
  react(targetEventId: string, emoji: string): Promise<AgentChatSendResult>
  removeReaction(reactionEventId: string): Promise<AgentChatSendResult>
  /** Offered only for a `notSent` message. */
  retry(eventId: string): Promise<AgentChatSendResult>
}

/** One agent's chat, for the agent chat view (R3). Must be below {@link AgentChatProvider}. */
export function useAgentChat(agentId: string): UseAgentChat {
  const chat = useAgentChatService()
  if (!chat) throw new Error('useAgentChat must be used inside an AgentChatProvider')
  const version = useSyncExternalStore(chat.subscribe, chat.getVersion)
  const [record, setRecord] = useState<LiveAgentConnection | undefined>()
  // Only to draw again: `now` is read on every render.
  const [tick, setTick] = useState(0)
  useEffect(() => {
    let live = true
    void chat.deps.store.get(agentId).then(
      (r) => live && setRecord(r),
      () => undefined
    )
    return () => {
      live = false
    }
  }, [chat, agentId, version])
  const [reports, setReports] = useState<AgentChatMentionReport[] | undefined>()
  useEffect(() => {
    let live = true
    void chat.mentionReports(agentId).then(
      (r) => live && setReports(r),
      () => undefined
    )
    return () => {
      live = false
    }
  }, [chat, agentId, version])
  const [suggestions, setSuggestions] = useState<AgentChatSuggestion[] | undefined>()
  useEffect(() => {
    let live = true
    void chat.suggestions(agentId).then(
      (s) => live && setSuggestions(s),
      () => undefined
    )
    return () => {
      live = false
    }
  }, [chat, agentId, version])
  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), LIVENESS_TICK_MS)
    return () => clearInterval(timer)
  }, [])
  const connectionId = record ? chatConnectionOf(record) : undefined
  const subscribeEvents = useCallback(
    (listener: () => void) => (connectionId ? chat.deps.events.subscribe(listener) : noSubscribe()),
    [chat, connectionId]
  )
  const events = useSyncExternalStore(subscribeEvents, () =>
    connectionId ? chat.deps.events.snapshot(connectionId) : undefined
  )
  const view = agentChatView(record, record ? events : undefined, {
    now: (chat.deps.now ?? Date.now)(),
    versionMismatch: chat.versionMismatch(agentId),
  })
  // The strip held back for a new pairing appears by itself at the moment the grace ends, if nothing came by then. Set
  // again on each tick, so a timer that fired a little early is followed by another.
  const graceUntil = view.quietGraceUntil
  useEffect(() => {
    if (graceUntil === undefined) return
    const timer = setTimeout(() => setTick((t) => t + 1), Math.max(0, graceUntil - (chat.deps.now ?? Date.now)()))
    return () => clearTimeout(timer)
  }, [chat, graceUntil, tick])
  const send = useCallback(
    (text: string, options?: { inReplyTo?: string }) => chat.send(agentId, text, options),
    [chat, agentId]
  )
  const react = useCallback((target: string, emoji: string) => chat.react(agentId, target, emoji), [chat, agentId])
  const removeReaction = useCallback((id: string) => chat.removeReaction(agentId, id), [chat, agentId])
  const retry = useCallback((id: string) => chat.retry(agentId, id), [chat, agentId])
  const settleSuggestion = useCallback(
    (id: string, settled: SuggestionSettled) => chat.settleSuggestion(agentId, id, settled),
    [chat, agentId]
  )
  return { ...view, reports, suggestions, settleSuggestion, send, react, removeReaction, retry }
}
