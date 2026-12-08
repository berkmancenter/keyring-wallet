/**
 * The agent chat, built and run as one (backlog 3, fb-C5): the carrier (#1117), the control over it (#1116's
 * envelope and seen ids, fb-C3) and the chat service over the control (fb-C4). `ConnectedAgentsRoot` builds it once,
 * behind both gates, and mounts the service for `useAgentChat`, which is what makes Message and Open chat reachable.
 *
 * - **Order.** {@link AgentChat.start} starts the control, then the chat: `chat.start()` is the repair that sends
 *   what was left, and that goes through the control, so it must be listening first. `stop()` stops the
 *   chat, then the control, then closes the carrier's sessions; a stop before the start has finished leaves the chat
 *   unstarted.
 * - **`chatDid` is not announced here.** The carrier may mint the chat identity on the first send, but nothing this
 *   file builds sends it to the agent; the introduction (§11 Q7, option 3) is its own document, sent elsewhere.
 *
 * @module connected-agents/chat/mountChat
 */
import { AgentChatCarrier, type AgentChatCarrierDeps } from './carrier'
import { AgentControl } from './control'
import { confirmedKey, introductionSent } from './introduce'
import { KeyedMentionReportStore } from './mentionReport'
import { KeyedRoomReadLogStore } from '../rooms/roomReadLog'
import { KeyedSuggestedNoteStore } from './suggestNote'
import { KeyedSeenIdStore, type SeenIdStore } from './seenIds'
import { type AgentChatEvents, AgentChatService } from './useAgentChat'

export interface AgentChatMountDeps extends AgentChatCarrierDeps {
  /** The app's chat events (`chatModuleEvents(agent)`). */
  events: AgentChatEvents
  /** The VTA linked now: only its agents' mailboxes are opened at the start, and what waited sent. Left out, none. */
  vtaDid?: string
  /** Keyring's seen ids as receiver. Default: {@link KeyedSeenIdStore} over `agent`. */
  seen?: SeenIdStore
}

export interface AgentChat {
  control: AgentControl
  chat: AgentChatService
  /** The control, then the chat (whose start sends what was left). */
  start(): Promise<void>
  /** The chat, then the control; then the carrier's sessions are closed. */
  stop(): void
}

export function createAgentChat(deps: AgentChatMountDeps): AgentChat {
  const { events, seen, vtaDid, ...carrierDeps } = deps
  const carrier = new AgentChatCarrier(carrierDeps)
  const control = new AgentControl({
    agent: deps.agent,
    store: deps.store,
    kms: deps.kms,
    carrier,
    seen: seen ?? new KeyedSeenIdStore(deps.agent),
    roomReads: new KeyedRoomReadLogStore(deps.agent),
    ...(deps.now ? { now: deps.now } : {}),
  })
  const logger = deps.agent.config?.logger
  const chat = new AgentChatService({
    control,
    store: deps.store,
    events,
    reports: new KeyedMentionReportStore(deps.agent),
    suggestions: new KeyedSuggestedNoteStore(deps.agent),
    ...(vtaDid !== undefined ? { vtaDid } : {}),
    ...(logger ? { logger } : {}),
    ...(deps.now ? { now: deps.now } : {}),
  })
  let stopped = false
  /**
   * Sign the chat identity of each connected agent that was introduced in at its mediator, so what it sends arrives
   * without this phone sending first. Nothing is sent; one that does not open is opened by the next send.
   */
  const openMailboxes = async () => {
    if (vtaDid === undefined) return
    for (const { id } of await deps.store.list()) {
      // Read again now: one before it may have taken its time to open, and this one been revoked or removed since.
      // One that cannot be read does not keep the next one closed.
      const record = await deps.store.get(id).catch(() => undefined)
      if (stopped) return
      if (!record || record.vtaDid !== vtaDid) continue
      const now = (deps.now ?? Date.now)()
      if (introductionSent(record, now) || confirmedKey(record, now)) await carrier.open(record).catch(() => undefined)
    }
  }
  return {
    control,
    chat,
    start: async () => {
      await control.start()
      // A stop that came while the control started: the chat stays unstarted, so nothing listens after the unmount.
      if (stopped) return
      await chat.start()
      void openMailboxes().catch(() => undefined)
    },
    stop: () => {
      stopped = true
      chat.stop()
      control.stop()
      void carrier.close().catch(() => undefined)
    },
  }
}
