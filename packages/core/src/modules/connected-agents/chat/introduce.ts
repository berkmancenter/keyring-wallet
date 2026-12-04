/**
 * Sending the introduction (plan §3.2 step 13, D51): Keyring's first document to an agent, without which the agent
 * takes nothing else from Keyring into its inbox. `introduction.ts` builds, signs and checks it; this sends it.
 *
 * **How it is carried** (the plugin's reading at `9cf334713`, `src/connect/owner.rs` and `introduction.rs`): the signed
 * document IS the DIDComm message's body, whole. The message's `type` is the document's `type`
 * (`keyring/agent/introduction/1.0`) and its `id` is the document's `id`, a `urn:uuid:`. The message's `from` is not
 * looked at: who sent it is decided by the document's proof alone. It goes through the agent chat's carrier, from
 * `chatDid`, as every other document to the agent does.
 *
 * **Who signs it, and when.** The entry's granter, which on the fallback path is this phone's administrator DID. That
 * key has no gate of its own: owner acts put the phone's confirmation in front of its use, and this is the one path
 * that signs with no prompt at that moment. It cannot be signed under the approval's own confirmation, because it
 * names the agent's lasting key, known only when the pairing confirms (up to ten minutes later, possibly with no
 * screen). So it is held to the least that completes the act the owner approved:
 *
 * - **Only for a connected agent, under the key its pairing confirmed.** A record that draws a "Connected" row now
 *   (active and unexpired) and whose key is still its first. Never for a pairing still waited on, an unfinished,
 *   expired, revoking or revoked one. An agent whose entry moved to a key Keyring did not witness (`keyChanged`) is
 *   neither signed for nor sent the kept document: who holds that key is not known, and the record waits for the owner.
 * - **Only as this phone's administrator DID** for that VTA. An entry granted by any other DID, also another one
 *   this phone holds, is not introduced from here (`granterNotHeld`), with nothing signed.
 * - **Only this document.** Nothing is passed in but the agent's id, the administrator DID and two lookups (the
 *   granter, the mediator): the document is built here, from the record, and its recipient is the record's key.
 * - **Once.** The signed document is kept on the agent's record and the same bytes are sent again. A new one is
 *   signed only when what it names has changed (the chat identity, the granter, the VTA, the persona), or the kept
 *   one nears the age at which an agent refuses it as stale, or is dated ahead of the clock. The mediator is the one
 *   read when a document is signed; it is not read again while that document stands.
 * - **Not often.** No two signatures for one agent within an hour, whatever changed
 *   ({@link INTRODUCTION_SIGNED_AGAIN_FLOOR_MS}).
 * - **Said.** Each signature prints one line, with the agent's key prefix and nothing else.
 *
 * **The agent answers nothing to an introduction,** accepted or refused. So "the agent has it" is read from the first
 * document the agent sends afterwards (a reply, the acceptance, a heartbeat): before an introduction it sends none.
 * Until then the kept document is sent again when {@link introduce} is called (after Connected, when the chat's
 * control is bound, at each reconcile), but not within five minutes of a send the carrier took
 * ({@link INTRODUCTION_SENT_AGAIN_FLOOR_MS}). A copy that arrives after the agent applied one is `repeated` there,
 * and changes nothing.
 *
 * **Checked again at the last moment.** The record is read again before a signature, before a new document is kept
 * and before every send: an agent revoked, removed, expired or moved to another key while a try was at work is not
 * signed for and not sent to.
 *
 * **What is kept, and where:** on the agent's own record (`AgentConnection.introduction`): the signed document as
 * sent, when it was first sent, when this phone last signed and last sent, what the last try came to by name, and
 * when the agent was first heard from since. It holds no secret, and goes nowhere but to the agent's key through the
 * carrier. It is dropped with the record (Remove), and dropped from a record found no longer connected (expired,
 * revoked), which is never sent to.
 *
 * @module connected-agents/chat/introduce
 */
import type { Agent } from '@credo-ts/core'

import { didPrefix } from '../../trust-tasks/module/didPrefix'
import { withKeyLock } from '../../trust-tasks/module/keyedRecords'
import { releaseWarn } from '../../trust-tasks/module/releaseLog'
import { statusOf } from '../status'
import type { AgentConnectionStore } from '../store'
import type { AgentConnection } from '../types'
import type { AgentChatCarrier, CarrierResult } from './carrier'
import { AgentChatRecordMissing, type ChatIdentityKms, ensureChatIdentity } from './chatIdentity'
import {
  INTRODUCTION_TYPE,
  INTRODUCTION_VERSION,
  IntroductionGranterNotHeld,
  buildIntroduction,
  signIntroduction,
  type SignedIntroduction,
} from './introduction'

export const INTRODUCTION_LOG_PREFIX = '[ConnectedAgents:Introduction]'

/**
 * A kept document older than this is signed afresh before it is sent again: an agent refuses one more than seven days
 * old as stale, so a day is left for it to arrive.
 */
export const INTRODUCTION_SIGNED_AGAIN_AFTER_MS = 6 * 24 * 60 * 60 * 1000

/**
 * No two signatures for one agent closer than this, whatever has changed: a lookup whose answer varies between tries
 * cannot make the phone sign at every try. One hour.
 */
export const INTRODUCTION_SIGNED_AGAIN_FLOOR_MS = 60 * 60 * 1000

/** The kept document is not sent again sooner than this after a send the carrier took. Five minutes. */
export const INTRODUCTION_SENT_AGAIN_FLOOR_MS = 5 * 60 * 1000

/**
 * A try not done this long after it was asked says so once (`stillWorking`): a step that never answers, or a try
 * waiting on one that does not, left no line at all (283.9: an agent paired again was never introduced, and the
 * phone's reports said nothing about it). One minute.
 */
export const INTRODUCTION_SLOW_MS = 60 * 1000

/** A kept document dated further ahead of this phone's clock than this is not sent: an agent refuses it as future. */
const AHEAD_ALLOWED_MS = 5 * 60 * 1000

/** A DID: a method name and something after it, with no space in it. */
const DID_SHAPE = /^did:[a-z0-9]+:\S+$/

/** What is kept on an agent's record about its introduction. ISO instants. */
export interface KeptIntroduction extends Record<string, unknown> {
  /** The signed document, as sent. Absent while none could be made (no granter, no mediator, a granter not held). */
  document?: Record<string, unknown>
  /** When the kept document was first sent: the agent is taken to have it once it is heard from after this. */
  firstAt?: string
  /** When this phone last signed a document for this agent, by its own clock. Kept across documents. */
  signedAt?: string
  /** When the carrier last took the kept document. */
  lastSentAt?: string
  /** What the last try came to, by name. */
  lastOutcome?: string
  /** When the agent was first found to have answered since `firstAt`. */
  answeredAt?: string
}

/** Why no introduction was sent, by name. */
export type IntroductionNotSent =
  /** No record of that agent. */
  | 'noRecord'
  /** The agent is not connected now (a pairing not finished, expired, being revoked, revoked): never introduced. */
  | 'notConnected'
  /**
   * The agent's entry is under a key the pairing did not confirm (`keyChanged`, or a current key that is not the
   * record's first). Nothing is signed for it and nothing is sent to it: the record waits for the owner.
   */
  | 'keyChanged'
  /** The agent has sent something since the introduction was first sent: it has it. */
  | 'answered'
  /** The kept document was sent less than {@link INTRODUCTION_SENT_AGAIN_FLOOR_MS} ago: not sent again yet. */
  | 'sentRecently'
  /** The entry names no granter, or it could not be read. */
  | 'noGranter'
  /** The entry's granter is not this phone's administrator DID for that VTA: nothing is signed. */
  | 'granterNotHeld'
  /** No mediator is known for the chat, or what was read for it is not a DID. */
  | 'noMediator'
  /** The agent's chat identity changed while this try was at work: nothing is sent for the old one. */
  | 'chatIdentityChanged'
  /**
   * A new document is due and one was signed less than {@link INTRODUCTION_SIGNED_AGAIN_FLOOR_MS} ago: nothing is
   * signed, and nothing is sent, since the kept one no longer stands.
   */
  | 'signedRecently'
  /** The document could not be built or signed. */
  | 'signingFailed'

export type IntroduceResult = (CarrierResult & { envelopeId: string }) | { result: IntroductionNotSent }

export interface IntroduceDeps {
  agent: Agent
  store: AgentConnectionStore
  kms: ChatIdentityKms
  carrier: Pick<AgentChatCarrier, 'send'>
  now?: () => number
}

/** What the caller looks up for the agent. Each is asked only if an introduction is due. Never a document or a type. */
export interface IntroduceInput {
  /**
   * This phone's administrator DID for the agent's VTA: the only DID an introduction is signed as. An entry whose
   * granter is any other DID, also one this phone holds (a persona's), is not introduced from here.
   */
  administratorDid: string | undefined
  /** The entry's granter as the VTA lists it now, or undefined when the entry names none or could not be read. */
  granterDid: () => Promise<string | undefined>
  /**
   * The mediator the chat runs through: where `chatDid` is reached. Asked only when a document is signed; a kept
   * document goes on naming the mediator it was signed with.
   */
  mediatorDid: () => Promise<string | undefined>
}

type Introduced = Omit<AgentConnection, 'introduction'> & {
  introduction?: KeptIntroduction
  lastHeartbeatAt?: string
  lastReplyAt?: string
}

const iso = (ms: number) => new Date(ms).toISOString()
const instant = (value: unknown): number => {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isFinite(ms) ? ms : -Infinity
}
const text = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined)

/** Whether the record draws a "Connected" row now: active, and not past its expiry. */
function connectedNow(record: AgentConnection, now: number): boolean {
  const status = statusOf(record, now)
  return status === 'connected' || status === 'connectedUntil'
}

/**
 * The kept document, if it is one: a signed introduction with every member it needs. Stored data is not trusted by its
 * shape; anything else is treated as no document, and a new one is made.
 */
export function readKeptIntroduction(value: unknown): SignedIntroduction | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const doc = value as Record<string, unknown>
  const payload = doc.payload
  const proof = doc.proof
  if (doc.type !== INTRODUCTION_TYPE) return undefined
  if (!text(doc.id)?.startsWith('urn:uuid:') || !text(doc.issuer) || !text(doc.recipient)) return undefined
  if (instant(doc.issuedAt) === -Infinity) return undefined
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined
  if (typeof proof !== 'object' || proof === null || Array.isArray(proof)) return undefined
  const p = payload as Record<string, unknown>
  if (p.version !== INTRODUCTION_VERSION) return undefined
  if (!text(p.chatDid) || !text(p.ownerPersonaDid) || !text(p.mediatorDid) || !text(p.vtaDid)) return undefined
  return value as SignedIntroduction
}

/** A try's outcome as a name: the carrier's result and, when it did not go, why. Never a code, an id or words. */
const nameOf = (result: IntroduceResult): string =>
  result.result === 'unreachable'
    ? `unreachable/${result.reason}`
    : result.result === 'closedMediator'
      ? `closedMediator/${result.refused}`
      : result.result

/**
 * Send the introduction to one agent if it is due: the agent is connected, under the key its pairing confirmed, and
 * has not been heard from since the introduction was first sent. One try at a time per agent.
 */
export function introduce(deps: IntroduceDeps, agentId: string, input: IntroduceInput): Promise<IntroduceResult> {
  // Every try ends in a line or says why it has not (283.9): a try still out after a minute says so once, and one that
  // throws says so by the error's name. What a try comes to is said in `introduceOnce`, once per change.
  const slow = setTimeout(() => say(agentId, 'stillWorking'), INTRODUCTION_SLOW_MS)
  return withKeyLock(`connected-agents|introduction|${agentId}`, () => introduceOnce(deps, agentId, input)).then(
    (result) => {
      clearTimeout(slow)
      return result
    },
    (error: unknown) => {
      clearTimeout(slow)
      say(agentId, `threw/${error instanceof Error ? error.name : 'unknown'}`)
      throw error
    }
  )
}

/**
 * One line: the agent's key prefix, a name, and what the record kept before this try, when there is a record (283.9:
 * so one retry says why an agent was not introduced). Never a whole DID, an address, a document or an error's words.
 */
const say = (agentId: string, outcome: string, kept?: string) => {
  saidThisLaunch.add(agentId)
  releaseWarn(`${INTRODUCTION_LOG_PREFIX} to ${didPrefix(agentId)}: ${outcome}${kept ? ` (${kept})` : ''}`)
}

/**
 * The agents whose introduction has been said since the app started. An outcome is said when it changes, and at
 * least once per launch even when it has not: a report taken after a relaunch then always says where each agent stands
 * (283.9: the one line, written in a window no report covered, was never said again).
 */
const saidThisLaunch = new Set<string>()

/** Whether this outcome is said now: it changed, or nothing has been said for this agent since the app started. */
const sayNow = (agentId: string, last: unknown, outcome: string): boolean =>
  last !== outcome || !saidThisLaunch.has(agentId)

/** For tests: a new launch, with nothing said yet. */
export function introductionLaunchForTests(): void {
  saidThisLaunch.clear()
}

/** What a record kept about its introduction, as names: whether it holds a document, whether it was answered, the last outcome. */
export const keptState = (kept: KeptIntroduction | undefined): string =>
  `kept: document ${readKeptIntroduction(kept?.document) ? 'yes' : 'no'}, answered ${kept?.answeredAt ? 'yes' : 'no'}, last ${
    typeof kept?.lastOutcome === 'string' ? kept.lastOutcome : 'none'
  }`

/** Whether the record is under a key its pairing did not confirm: its first key is its id (§3.9). */
const underAnotherKey = (record: AgentConnection): boolean =>
  record.keyChanged === true || record.agentDid !== record.id

/** Whether the record is under the key its pairing confirmed: not marked changed, and its key is its first one. */
export const keyConfirmed = (record: AgentConnection): boolean => !underAnotherKey(record)

/**
 * Whether sends may go to the agent's key (`confirmedKey`), as {@link introduce} answers `answered` for it: connected
 * now, under the key its pairing confirmed, with an introduction kept for chat identity `chatDid` (the record's own
 * unless given), and that introduction answered. The control asks it before every send (`AgentControl.sendEnvelope`),
 * so a send goes to the agent's confirmed key and nowhere else, and an intent waits until it is confirmed again.
 */
export function confirmedKey(
  record: AgentConnection,
  now: number,
  chatDid: string | undefined = record.chatDid
): boolean {
  if (!connectedNow(record, now) || underAnotherKey(record)) return false
  const kept = (record as Introduced).introduction
  const document = readKeptIntroduction(kept?.document)
  return document !== undefined && document.payload.chatDid === chatDid && typeof kept?.answeredAt === 'string'
}

/**
 * Whether the owner's first chat message may go: as {@link confirmedKey}, except that the introduction need not be
 * answered, only sent: the carrier took the document kept for chat identity `chatDid`, which is for this very agent.
 * The agent speaks first only when it is spoken to, so waiting for its answer would be for good.
 */
export function introductionSent(
  record: AgentConnection,
  now: number,
  chatDid: string | undefined = record.chatDid
): boolean {
  if (!connectedNow(record, now) || underAnotherKey(record)) return false
  const kept = (record as Introduced).introduction
  const document = readKeptIntroduction(kept?.document)
  return (
    document !== undefined &&
    document.payload.chatDid === chatDid &&
    document.recipient === record.agentDid &&
    typeof kept?.lastSentAt === 'string'
  )
}

/** The same check as {@link confirmedKey}, for the record's own chat identity: the name the grant sends use. */
export const introductionAnswered = (record: AgentConnection, now: number): boolean => confirmedKey(record, now)

async function introduceOnce(deps: IntroduceDeps, agentId: string, input: IntroduceInput): Promise<IntroduceResult> {
  const clock = deps.now ?? Date.now
  const now = clock()
  const keep = (change: (kept: KeptIntroduction | undefined, record: Introduced) => KeptIntroduction | undefined) =>
    deps.store.update(agentId, (r) => {
      const { introduction: kept, ...rest } = r as Introduced
      const next = change(kept, r as Introduced)
      return (next === undefined ? rest : { ...rest, introduction: next }) as AgentConnection
    })
  /**
   * An agent that is not connected is never sent to, and keeps no document. When this phone last signed for it stays:
   * an agent that expires and is extended is not signed for again within the hour. Said once, as any outcome (283.9:
   * this one was silent, so a record that never counted as connected left no line).
   */
  const notConnected = async (record: Introduced): Promise<IntroduceResult> => {
    const kept = record.introduction
    if (sayNow(record.id, kept?.lastOutcome, 'notConnected')) say(record.id, 'notConnected', keptState(kept))
    // Written only when something changes: a record that is not connected is met at every reconcile.
    if (kept?.lastOutcome !== 'notConnected' || Object.keys(kept).some((k) => k !== 'signedAt' && k !== 'lastOutcome'))
      await keep((k) => ({ ...(k?.signedAt ? { signedAt: k.signedAt } : {}), lastOutcome: 'notConnected' }))
    return { result: 'notConnected' }
  }
  // No record, so nothing to keep the outcome on: said each time. Only a record removed while a try was at work.
  const noRecord = (): IntroduceResult => {
    say(agentId, 'noRecord', 'kept: no record')
    return { result: 'noRecord' }
  }

  const stored = (await deps.store.get(agentId)) as Introduced | undefined
  if (!stored) return noRecord()
  if (!connectedNow(stored, now)) return notConnected(stored)
  let chatDid: string
  try {
    chatDid = (await ensureChatIdentity(deps.store, stored, deps.kms)).chatDid
  } catch (error) {
    // The record was removed while its chat identity was being made.
    if (error instanceof AgentChatRecordMissing) return noRecord()
    throw error
  }
  const record = ((await deps.store.get(agentId)) ?? stored) as Introduced
  const kept = record.introduction
  const keptDocument = readKeptIntroduction(kept?.document)
  // Another chat identity is another introduction: what was kept for the old one says nothing of this one.
  const sameChat = keptDocument !== undefined && keptDocument.payload.chatDid === chatDid

  /** Keep what a try came to, and say it once: one line when the outcome changes; the same again says nothing. */
  const settle = async (result: IntroduceResult, sentAt?: number): Promise<IntroduceResult> => {
    const outcome = nameOf(result)
    if (sayNow(record.id, kept?.lastOutcome, outcome)) say(record.id, outcome, keptState(kept))
    // The same outcome again, with no send to record: nothing to write (an answered agent is met at every reconcile).
    if (kept?.lastOutcome === outcome && sentAt === undefined) return result
    await keep((k) => ({ ...k, lastOutcome: outcome, ...(sentAt === undefined ? {} : { lastSentAt: iso(sentAt) }) }))
    return result
  }
  /**
   * Whether this record is still the one this try is for, as it is stored at this moment: connected, under the key
   * its pairing confirmed, with the same chat identity. Asked again before a document is kept and before it is sent:
   * the lookups and the signature take their time, and what was true when the try began is not relied on.
   */
  const stillDue = (current: Introduced | undefined, at: number): current is Introduced =>
    current !== undefined && connectedNow(current, at) && !underAnotherKey(current) && current.chatDid === chatDid
  const noLongerDue = async (current: Introduced | undefined): Promise<IntroduceResult> => {
    if (!current) return noRecord()
    if (!connectedNow(current, clock())) return notConnected(current)
    return settle({ result: underAnotherKey(current) ? 'keyChanged' : 'chatIdentityChanged' })
  }

  // A key the pairing did not confirm: who holds it is not known, so nothing is signed for it and the kept document is
  // not sent to it. The record waits for the owner, who is shown that the key changed.
  if (underAnotherKey(record)) return settle({ result: 'keyChanged' })

  if (sameChat && kept) {
    if (confirmedKey(record as AgentConnection, now, chatDid)) return settle({ result: 'answered' })
    const heard = Math.max(instant(record.lastHeartbeatAt), instant(record.lastReplyAt))
    if (kept.firstAt && heard >= instant(kept.firstAt)) {
      await keep((k) => ({ ...k, answeredAt: iso(now) }))
      return settle({ result: 'answered' })
    }
    const sinceSent = now - instant(kept.lastSentAt)
    if (sinceSent >= 0 && sinceSent < INTRODUCTION_SENT_AGAIN_FLOOR_MS) return settle({ result: 'sentRecently' })
  }

  const granterDid = await input.granterDid().catch(() => undefined)
  if (!granterDid) return settle({ result: 'noGranter' })
  if (granterDid !== input.administratorDid) return settle({ result: 'granterNotHeld' })

  const age = keptDocument ? now - instant(keptDocument.issuedAt) : NaN
  let document =
    keptDocument &&
    sameChat &&
    keptDocument.issuer === granterDid &&
    keptDocument.recipient === record.id &&
    keptDocument.payload.ownerPersonaDid === record.ownerPersonaDid &&
    keptDocument.payload.vtaDid === record.vtaDid &&
    age > -AHEAD_ALLOWED_MS &&
    age < INTRODUCTION_SIGNED_AGAIN_AFTER_MS
      ? keptDocument
      : undefined
  if (!document) {
    // No two signatures for one agent within the floor, by this phone's clock, whatever changed; a last signature
    // dated less than the floor ahead of the clock counts as inside it too. (A clock set back by more than the floor
    // is not held by this: the next document is then dated by the clock as it reads, which can be earlier than the
    // one before. An agent refuses a document dated more than five minutes ahead of its own clock, so it will not
    // have applied that earlier one.)
    const sinceSigned = now - instant(kept?.signedAt)
    if (Math.abs(sinceSigned) < INTRODUCTION_SIGNED_AGAIN_FLOOR_MS) return settle({ result: 'signedRecently' })
    const mediatorDid = await input.mediatorDid().catch(() => undefined)
    // What is signed in is a DID, or nothing is signed.
    if (!mediatorDid || !DID_SHAPE.test(mediatorDid)) return settle({ result: 'noMediator' })
    const signingAt = clock()
    const current = (await deps.store.get(agentId)) as Introduced | undefined
    if (!stillDue(current, signingAt)) return noLongerDue(current)
    // That a signature is about to be made is written first, so the floor holds whatever follows: a document that
    // cannot be kept, a chat identity that changes meanwhile, a key service that signs and then fails to answer.
    const signedBefore = kept?.signedAt
    await keep((k) => ({ ...k, signedAt: iso(signingAt) }))
    let signed: SignedIntroduction
    try {
      signed = await signIntroduction(
        deps.agent,
        buildIntroduction({
          granterDid,
          agentDid: current.id,
          chatDid,
          ownerPersonaDid: current.ownerPersonaDid,
          mediatorDid,
          vtaDid: current.vtaDid,
          now: new Date(signingAt),
        }),
        granterDid
      )
    } catch (error) {
      if (error instanceof IntroductionGranterNotHeld) {
        // Refused before any key was used: no signature was made, so the time of the last one is as it was.
        await keep((k) => {
          const { signedAt: _none, ...rest } = k ?? {}
          return signedBefore ? { ...rest, signedAt: signedBefore } : rest
        })
        return settle({ result: 'granterNotHeld' })
      }
      return settle({ result: 'signingFailed' })
    }
    releaseWarn(`${INTRODUCTION_LOG_PREFIX} signed for ${didPrefix(record.id)}`)
    // Kept before it is sent: a try that stops half way sends this same document next time, and signs nothing more.
    // Only on a record that is still the one it was signed for.
    let keptIt = false
    const after = (await keep((k, r) => {
      keptIt = stillDue(r, clock())
      return keptIt
        ? {
            document: { ...signed },
            firstAt: iso(signingAt),
            signedAt: iso(signingAt),
            ...(k?.lastOutcome ? { lastOutcome: k.lastOutcome } : {}),
          }
        : k
    })) as Introduced | undefined
    if (!keptIt) return noLongerDue(after)
    document = signed
  }
  // Read again, at the last moment: an agent revoked, removed, expired or moved to another key while this try was at
  // work is not sent to.
  const atSend = (await deps.store.get(agentId)) as Introduced | undefined
  if (!stillDue(atSend, clock())) return noLongerDue(atSend)
  const sent = await deps.carrier.send(atSend, { id: document.id, type: document.type, body: { ...document } })
  return settle({ ...sent, envelopeId: document.id }, sent.result === 'sent' ? clock() : undefined)
}
