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
 * - **Only for a connected agent.** A record that draws a "Connected" row now: active and unexpired. Never for a
 *   pairing still waited on, an unfinished, expired, revoking or revoked one. Checked again at the moment of signing.
 * - **Only this document.** Nothing is passed in but the agent's id and two lookups (the granter, the mediator): the
 *   document is built here, from the record, and its recipient is the record's key.
 * - **Once.** The signed document is kept on the agent's record and the same bytes are sent again. A new one is
 *   signed only when what it names has changed (the chat identity, the granter, the mediator, the VTA, the persona,
 *   the agent's key) or the kept one nears the age at which an agent refuses it as stale.
 * - **Said.** Each signature prints one line, with the agent's key prefix and nothing else.
 *
 * It is signed only as a DID this phone created (`signIntroduction`); an entry another administrator granted cannot be
 * introduced from here, and that is said by name (`granterNotHeld`), with nothing signed.
 *
 * **The agent answers nothing to an introduction,** accepted or refused. So "the agent has it" is read from the first
 * document the agent sends afterwards (a heartbeat, a reply, the acceptance): before an introduction it sends none.
 * Until then the kept document is sent again whenever {@link introduce} is called (after Connected, when the chat's
 * control is bound, at each reconcile), whatever the last try came to: a try costs one send, and nothing else can be
 * read by the agent without it. A copy that arrives after the agent applied one is `repeated` there, and changes
 * nothing.
 *
 * **What is kept, and where:** on the agent's own record (`AgentConnection.introduction`): the signed document as
 * sent, when it was first sent, what the last try came to by name, and when the agent was first heard from since. It
 * holds no secret, and goes nowhere but to the agent's key through the carrier. It is dropped with the record
 * (Remove), and dropped from a record found no longer connected (expired, revoked), which is never sent to.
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
import { type ChatIdentityKms, ensureChatIdentity } from './chatIdentity'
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

/** What is kept on an agent's record about its introduction. ISO instants. */
export interface KeptIntroduction extends Record<string, unknown> {
  /** The signed document, as sent. Absent while none could be made (no granter, no mediator, a granter not held). */
  document?: Record<string, unknown>
  /** When the kept document was first sent: the agent is taken to have it once it is heard from after this. */
  firstAt?: string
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
  /** The agent has sent something since the introduction was first sent: it has it. */
  | 'answered'
  /** The entry names no granter, or it could not be read. */
  | 'noGranter'
  /** The granter is not a DID this phone created (another administrator granted the entry): nothing was signed. */
  | 'granterNotHeld'
  /** No mediator is known for the chat. */
  | 'noMediator'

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
  /** The entry's granter as the VTA lists it now, or undefined when the entry names none or could not be read. */
  granterDid: () => Promise<string | undefined>
  /** The mediator the chat runs through: where `chatDid` is reached. */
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

/** What a document names: all that decides whether a kept one still stands for this agent. */
type Named = {
  issuer: string
  recipient: string
  chatDid: string
  ownerPersonaDid: string
  mediatorDid: string
  vtaDid: string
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

const names = (doc: SignedIntroduction, wanted: Named): boolean =>
  doc.issuer === wanted.issuer &&
  doc.recipient === wanted.recipient &&
  doc.payload.chatDid === wanted.chatDid &&
  doc.payload.ownerPersonaDid === wanted.ownerPersonaDid &&
  doc.payload.mediatorDid === wanted.mediatorDid &&
  doc.payload.vtaDid === wanted.vtaDid

/** A try's outcome as a name: the carrier's result and, when it did not go, why. Never a code, an id or words. */
const nameOf = (result: IntroduceResult): string =>
  result.result === 'unreachable'
    ? `unreachable/${result.reason}`
    : result.result === 'closedMediator'
      ? `closedMediator/${result.refused}`
      : result.result

/**
 * Send the introduction to one agent if it is due: the agent is connected and has not been heard from since the
 * introduction was first sent. One try at a time per agent.
 */
export function introduce(deps: IntroduceDeps, agentId: string, input: IntroduceInput): Promise<IntroduceResult> {
  return withKeyLock(`connected-agents|introduction|${agentId}`, () => introduceOnce(deps, agentId, input))
}

async function introduceOnce(deps: IntroduceDeps, agentId: string, input: IntroduceInput): Promise<IntroduceResult> {
  const clock = deps.now ?? Date.now
  const now = clock()
  const keep = (change: (kept: KeptIntroduction | undefined) => KeptIntroduction | undefined) =>
    deps.store.update(agentId, (r) => {
      const { introduction: kept, ...rest } = r as Introduced
      const next = change(kept)
      return (next === undefined ? rest : { ...rest, introduction: next }) as AgentConnection
    })
  /** An agent that is not connected is never sent to, and keeps no document. */
  const notConnected = async (record: Introduced): Promise<IntroduceResult> => {
    if (record.introduction !== undefined) await keep(() => undefined)
    return { result: 'notConnected' }
  }

  const stored = (await deps.store.get(agentId)) as Introduced | undefined
  if (!stored) return { result: 'noRecord' }
  if (!connectedNow(stored, now)) return notConnected(stored)
  const { chatDid } = await ensureChatIdentity(deps.store, stored, deps.kms)
  const record = ((await deps.store.get(agentId)) ?? stored) as Introduced
  const kept = record.introduction
  const keptDocument = readKeptIntroduction(kept?.document)
  // Another chat identity is another introduction: what was kept for the old one says nothing of this one.
  const sameChat = keptDocument !== undefined && keptDocument.payload.chatDid === chatDid

  /** Keep what a try came to, and say it once: one line when the outcome changes; the same again says nothing. */
  const settle = async (result: IntroduceResult): Promise<IntroduceResult> => {
    const outcome = nameOf(result)
    if (kept?.lastOutcome !== outcome)
      releaseWarn(`${INTRODUCTION_LOG_PREFIX} to ${didPrefix(record.agentDid)}: ${outcome}`)
    await keep((k) => ({ ...k, lastOutcome: outcome }))
    return result
  }

  if (sameChat && kept) {
    if (kept.answeredAt) return { result: 'answered' }
    const heard = Math.max(instant(record.lastHeartbeatAt), instant(record.lastReplyAt))
    if (kept.firstAt && heard >= instant(kept.firstAt)) {
      await keep((k) => ({ ...k, answeredAt: iso(now) }))
      return settle({ result: 'answered' })
    }
  }

  const granterDid = await input.granterDid().catch(() => undefined)
  if (!granterDid) return settle({ result: 'noGranter' })
  const mediatorDid = await input.mediatorDid().catch(() => undefined)
  if (!mediatorDid) return settle({ result: 'noMediator' })

  const wanted: Named = {
    issuer: granterDid,
    recipient: record.agentDid,
    chatDid,
    ownerPersonaDid: record.ownerPersonaDid,
    mediatorDid,
    vtaDid: record.vtaDid,
  }
  let document =
    keptDocument &&
    names(keptDocument, wanted) &&
    now - instant(keptDocument.issuedAt) < INTRODUCTION_SIGNED_AGAIN_AFTER_MS
      ? keptDocument
      : undefined
  if (!document) {
    // A signature is made only for an agent still connected at this moment: the lookups above took their time, and
    // what was true when this try began is not relied on.
    const current = (await deps.store.get(agentId)) as Introduced | undefined
    if (!current) return { result: 'noRecord' }
    const signingAt = clock()
    if (!connectedNow(current, signingAt)) return notConnected(current)
    if (current.agentDid !== wanted.recipient || current.chatDid !== chatDid) return { result: 'notConnected' }
    try {
      document = await signIntroduction(
        deps.agent,
        buildIntroduction({
          granterDid,
          agentDid: wanted.recipient,
          chatDid,
          ownerPersonaDid: wanted.ownerPersonaDid,
          mediatorDid,
          vtaDid: wanted.vtaDid,
          now: new Date(signingAt),
        }),
        granterDid
      )
    } catch (error) {
      if (error instanceof IntroductionGranterNotHeld) return settle({ result: 'granterNotHeld' })
      throw error
    }
    releaseWarn(`${INTRODUCTION_LOG_PREFIX} signed for ${didPrefix(record.agentDid)}`)
    const signed = document
    // Kept before it is sent: a try that stops half way sends this same document next time, and signs nothing more.
    await keep((k) => ({
      document: { ...signed },
      firstAt: iso(signingAt),
      ...(k?.lastOutcome ? { lastOutcome: k.lastOutcome } : {}),
    }))
  }
  const sent = await deps.carrier.send(record, { id: document.id, type: document.type, body: { ...document } })
  return settle({ ...sent, envelopeId: document.id })
}
