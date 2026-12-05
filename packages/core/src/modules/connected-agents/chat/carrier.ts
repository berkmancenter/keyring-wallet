/**
 * The agent chat's carrier (docs/plans/agent-connect-plan.md §3.5, §2.4, §2.5; backlog 2 fb-C1): what replaces the
 * Credo send for a chat whose peer is an agent `K_a`.
 *
 * **Sending.** From Keyring's `chatDid` (`K_c`, `./chatIdentity.ts`), an authcrypt DIDComm v2 message to the agent's
 * current key (`agentDid`), wrapped in an **authcrypt** `routing/2.0/forward` with `next` = `K_a`, posted to **the
 * owner's own mediator** (P0, §3.5) over a {@link VtiMediatorSession} signed in as `chatDid` (`sendToSettled`,
 * which authcrypts the inner message, forwards it and fences it: fb-P1a, #1118). The session packs every frame to the mediator with `chatDid`'s
 * key as sender, so an anoncrypt outer forward is never sent: the mailbox's configuration refuses one
 * (`block_anonymous_outer_envelope`, measured 400 `w.m.message.anonymous`, §2.4).
 *
 * **The self-grant.** On the wallet mailbox's configuration a new account holds `SEND_FORWARDED_CHANGE`, not
 * `SEND_FORWARDED` (§2.5), so `chatDid` switches its own forwarding on with a signed `messaging/account/update` once
 * per session, after signing in and before its first send. As the wallet mailbox does (`walletMailbox.ts`), the grant
 * is asked again at every session's open and never remembered across them: the right lives in the mediator's account,
 * which a restore of its store can roll back. A refused self-grant is {@link CarrierResult} `closedMediator`, and
 * nothing is sent.
 *
 * **Results.** Every send ends in one code, each with its own copy in §6: `sent` (our mediator did not refuse the frame:
 * fenced, or not refused within the session's bound; see {@link AgentChatCarrier.send}); `closedMediator` (403
 * `e.p.authorization.send` or `send_forwarded`, or the self-grant refused); `refused` (any other refusal this carrier
 * has no case for: a code or a status alone, never offered again); `paced` (503 `e.p.limits.queue.peer`, honouring
 * `Retry-After`: until then a send is answered `paced` without touching the network, never retried at once);
 * `unreachable` (no mediator to send through, the sign-in failed, the agent has no account there yet, the
 * transport failed, or the session stopped before the send settled), with its reason. A refusal is decided on what the error carried, a status or the mediator's
 * code, never on its words ({@link mediatorRefusalOf}); only an error carrying neither is `transport`. One more,
 * `keyChanged`, is this phone's own: the stored record says the agent's key changed, so nothing is sent.
 *
 * **Receiving.** {@link AgentChatCarrier.onMessage} delivers what arrives for a `chatDid` on its session. The handlers
 * are awaited before the session acknowledges the message, so a handler that throws leaves it queued at the mediator
 * for the next drain (`VtiMediatorSession`'s persist-before-ack).
 *
 * **Where the chat's events live (decided in fb-C1).** The chat module stores an agent chat's events under
 * `chatConnectionId`, so its storage and `mergeByTime` run unchanged; this carrier replaces only the Credo send. A
 * message is the caller's to record (as an outgoing event under `chatConnectionId`) before it is handed to `send`, and
 * a resend passes the same `id`: a send cannot be taken back, so its record goes first.
 *
 * **Not here.** `chatDid` is never announced to the agent (§11 Q7 is open), and nothing is signed as a chat or control
 * envelope (fb-C2). How a refusal reaches this carrier: `VtiMediatorSession.sendToSettled` rejects with the mediator's
 * problem-report words when our mediator refuses the forward (threaded to it by `pthid`), and the mapping below reads
 * the refusal from them (an HTTP status and `Retry-After`, or the mediator's code in the words).
 *
 * **Who calls it (not wired here; fb-C1 writes no existing file).** One carrier per app is built beside the
 * connected-agents services (fb-W1's `ConnectedAgentsRoot`, or fb-C3 where it first sends), and closed with them.
 * `open(record)` must run for every `active` record when they start, or the agent's replies sit at the mediator until
 * the first send; fb-C4's `useAgentChat` calls `send` and listens through `onMessage`.
 *
 * @module connected-agents/chat/carrier
 */

import { type Agent, utils } from '@credo-ts/core'
import type { DidCommV2PlaintextMessage } from '@credo-ts/didcomm'
import { signDocumentProof, wireTimestamp } from '@bifold/trust-tasks'

import { releaseWarn } from '../../trust-tasks/module/releaseLog'
import {
  advertisedMediatorDid,
  resolveVtiMediator,
  vtiClientIdentityFromDid,
  type VtiClientIdentity,
  type SettledSend,
  type VtiMediatorEndpoints,
  VtiMediatorSession,
} from '../../trust-tasks/module/VtiMediatorTransport'
import {
  mailboxAccountKey,
  MEDIATOR_ACCOUNT_UPDATE,
  MEDIATOR_ASK_ERROR_FORMAT,
} from '../../trust-tasks/module/walletMailbox'
import type { AgentConnectionStore } from '../store'
import type { AgentConnection } from '../types'
import { agentLabel } from './agentLabel'
import { type ChatIdentityKms, ensureChatIdentity } from './chatIdentity'
import { errorName } from './errorName'

export const LOG_PREFIX = '[ConnectedAgents:ChatCarrier]'

const PLAIN = 'application/didcomm-plain+json'

/** How many messages' last printed outcomes are remembered ({@link AgentChatCarrier}'s `say`). */
export const SAID_MESSAGES_KEPT = 200

/**
 * A message's kind for a printed line: the last two segments of its type (`chat/1.0`, `settings/1.0`; `2.0/message`
 * for a plain DIDComm type). A type is the app's own constant, never a server's word. One that does not read as two
 * plain segments (a space, a line break, an empty segment, too long) is printed as `message`.
 */
const messageKind = (type: string): string => {
  const kind = type.split('/').slice(-2).join('/')
  return /^[a-z0-9._-]+(?:\/[a-z0-9._-]+)?$/i.test(kind) && kind.length <= 48 ? kind : 'message'
}

/**
 * How long a `paced` send waits when the 503 carries no `Retry-After`: the starter mediator's own value (§2.4, measured
 * `Retry-After: 30`). Only that refusal carries the header there, so this is a fallback for a mediator that omits it.
 */
export const DEFAULT_RETRY_AFTER_SECONDS = 30

/** The mediator's codes this carrier reads (§2.4, §3.5). */
export const MEDIATOR_CODES = {
  send: 'e.p.authorization.send',
  sendForwarded: 'e.p.authorization.send_forwarded',
  queuePeer: 'e.p.limits.queue.peer',
  deliveryRefused: 'e.p.delivery.refused',
  notSelfManageable: 'authorization.acl.not_self_manageable',
} as const

/** Why a send is `unreachable`. */
export type UnreachableReason =
  /** No mediator is known for this agent's chat (the record names none and the owner's VTA advertises none). */
  | 'noMediator'
  /** `chatDid` could not sign in at the mediator, or the mediator could not be resolved. */
  | 'signIn'
  /** 403 `e.p.delivery.refused`: the agent has no account at the mediator yet (§2.4); a later send may reach it. */
  | 'recipientUnknown'
  /**
   * The send or the self-grant failed with an error carrying neither a status nor a mediator's code (a closed or
   * refused socket, `ECONNREFUSED`, no answer in time). A refusal with a code this carrier has no case for is not
   * this: it is `refused`.
   */
  | 'transport'
  /**
   * The session stopped before the send settled (`sendToSettled`'s `stopped`): no evidence either way, least of all
   * when the mediator closed the socket. Offered again; a resend keeps the message's `id`, so a copy that did arrive is
   * dropped by the receiver's seen ids.
   */
  | 'unsettled'

/** The outcome of one {@link AgentChatCarrier.send}; each has its own copy in §6, never a generic failure line. */
export type CarrierResult =
  | {
      result: 'sent'
      id: string
      /** How the session settled it: fenced by our mediator, or not refused within its bound. Never "delivered". */
      settled: 'fenced' | 'notRefusedWithin'
    }
  | {
      /** A refusal this carrier has no case for: a code, or a status alone. Not offered again. */
      result: 'refused'
      code?: string
    }
  | {
      result: 'closedMediator'
      /** What refused: the self-grant, or the send itself. */
      refused: 'selfGrant' | 'send'
      /** The mediator's code where it gave one. */
      code?: string
    }
  | {
      result: 'paced'
      /** Epoch ms before which no send to this agent is attempted. */
      retryAt: number
      /** How long from now that is, in ms. */
      retryAfterMs: number
    }
  | { result: 'unreachable'; reason: UnreachableReason; detail?: string; step?: SendStep }
  /**
   * Nothing was sent: the stored record says the agent's key changed (`keyChanged`). Read just before the send, so a
   * change written while the session signed in is seen. Nothing goes to that agent until the owner decides (Revoke, or
   * connect again). Not offered again.
   */
  | { result: 'keyChanged' }

/** Where a send that did not go stopped: finding the mediator, signing in there, the self-grant, or the send itself. */
export type SendStep = 'mediator' | 'signIn' | 'selfGrant' | 'send'

// The codes a line may print: a closed list. A code comes from a server (a mediator's refusal, an answer's `code`), so
// its shape proves nothing: a host name, an address or a key's body can be made of the same characters a code is.
// Only a code this file already knows by name, or an HTTP status, is printed; everything else is `other`.
const PRINTABLE_CODES: ReadonlySet<string> = new Set([
  ...Object.values(MEDIATOR_CODES),
  // Measured on the lab mediator (plan §2.4): an anonymous outer envelope.
  'w.m.message.anonymous',
  // A trust-task-error's own code for a missing right.
  'authorization.permission',
])
const HTTP_STATUS = /^http [1-5][0-9][0-9]$/
const printableCode = (code: string | undefined): string | undefined =>
  code === undefined ? undefined : PRINTABLE_CODES.has(code) || HTTP_STATUS.test(code) ? code : 'other'

/**
 * A send's outcome as a few fixed words: what it came to and, when it did not go, where it stopped and why, by name.
 * A code is printed only from a closed list (the mediator codes this file knows, and an HTTP status); any other is
 * `other`. Never an identifier, an address or an error's words: this is what is kept with the message and printed.
 *
 * `sent/fenced` · `sent/notRefusedWithin` · `paced` · `refused[/code]` · `closedMediator/selfGrant[/code]` ·
 * `closedMediator/send[/code]` · `unreachable/<reason>[@<step>]`.
 */
export function sendOutcomeName(result: CarrierResult): string {
  const withCode = (name: string, code: string | undefined) => {
    const printable = printableCode(code)
    return printable ? `${name}/${printable}` : name
  }
  switch (result.result) {
    case 'sent':
      return `sent/${result.settled}`
    case 'paced':
      return 'paced'
    case 'refused':
      return withCode('refused', result.code)
    case 'closedMediator':
      return withCode(`closedMediator/${result.refused}`, result.code)
    case 'unreachable':
      return result.step ? `unreachable/${result.reason}@${result.step}` : `unreachable/${result.reason}`
    case 'keyChanged':
      return 'keyChanged'
  }
}

/**
 * Whether the send that ended in `result` may be offered again (backlog 2's common rule: a refusal spends the action,
 * the words and the control both). Only `unreachable` leaves it offered. `closedMediator` and `paced` are the
 * mediator's refusals: the copy offers no retry and the control that sent it is not left live. `paced` names when a
 * new send may go; this carrier answers `paced` itself until then, and never sends the refused message again.
 * `unreachable` includes 403 `e.p.delivery.refused` (`recipientUnknown`): the plan retries that one (§2.4, §3.5),
 * since the agent has not signed in at the mediator yet, which is not a refusal of this phone.
 */
export const sendOfferedAgain = (result: CarrierResult): boolean => result.result === 'unreachable'

/** A chat message as handed to the carrier: `from`, `to` and `typ` are the carrier's; an `id` is kept on a resend. */
export type AgentChatPlaintext = {
  id?: string
  type: string
  thid?: string
  pthid?: string
  created_time?: number
  expires_time?: number
  lang?: string
  attachments?: DidCommV2PlaintextMessage['attachments']
  body?: Record<string, unknown>
}

/** An inbound message for a `chatDid`, decrypted. `record` is the agent connection holding that `chatDid`, if any. */
export type AgentChatInbound = {
  chatDid: string
  record?: AgentConnection
  plaintext: DidCommV2PlaintextMessage
}

export type AgentChatHandler = (message: AgentChatInbound) => void | Promise<void>

/** What the carrier needs of a mediator session: {@link VtiMediatorSession} in the app, a fake in tests. */
export interface ChatMediatorSession {
  start(): Promise<void>
  stop(): Promise<void>
  /**
   * Authcrypt `plaintext` to `peerDid`, forward it through the mediator with `next` = `peerDid`, and settle it:
   * rejects with the mediator's words on its refusal, else answers how it ended (`fenced`, `notRefusedWithin`, or
   * `stopped`).
   */
  sendToSettled(peerDid: string, plaintext: DidCommV2PlaintextMessage): Promise<SettledSend>
  /** A signed Trust Task document to the mediator itself; resolves with its answer, rejects with its refusal. */
  ask(document: Record<string, unknown>): Promise<DidCommV2PlaintextMessage>
}

export interface AgentChatCarrierDeps {
  agent: Agent
  store: AgentConnectionStore
  kms: ChatIdentityKms
  /**
   * The mediator an agent's chat runs through: the owner's own (P0, §3.5). Default {@link ownerMediatorOf}: the
   * record's `mediatorDid`, else the DIDComm mediator the owner's VTA advertises.
   */
  mediatorFor?: (record: AgentConnection) => Promise<string | undefined>
  resolveMediator?: (agent: Agent, mediatorDid: string) => Promise<VtiMediatorEndpoints>
  identityOf?: (agent: Agent, did: string) => Promise<VtiClientIdentity>
  makeSession?: (
    agent: Agent,
    identity: VtiClientIdentity,
    mediator: VtiMediatorEndpoints,
    onMessage: (plaintext: DidCommV2PlaintextMessage) => Promise<void>
  ) => ChatMediatorSession
  /** Signs the self-grant for `did` (eddsa-jcs-2022, proof purpose `authentication`). Default `signDocumentProof`. */
  signForMediator?: (document: Record<string, unknown>, did: string) => Promise<Record<string, unknown>>
  now?: () => number
}

/** The mediator of the owner's own: the record's `mediatorDid`, else the one the owner's VTA advertises (P0, §3.5). */
export const ownerMediatorOf =
  (agent: Agent) =>
  async (record: AgentConnection): Promise<string | undefined> =>
    record.mediatorDid ?? (await advertisedMediatorDid(agent, record.vtaDid))

/** A refusal read from what a session rejected with. */
export type MediatorRefusal = { status?: number; code?: string; retryAfterSeconds?: number }

/** An error a session may reject with to carry the mediator's refusal. */
export class MediatorRefusalError extends Error {
  public constructor(
    message: string,
    public readonly status?: number,
    public readonly code?: string,
    public readonly retryAfterSeconds?: number
  ) {
    super(message)
    this.name = 'MediatorRefusalError'
  }
}

// The codes, longest first where one is the prefix of another (`send` of `send_forwarded`). Matched with or without
// the `e.p.` scope, since a problem-report's words carry the code as the mediator wrote it.
const CODE_PATTERNS: [string, RegExp][] = [
  [MEDIATOR_CODES.sendForwarded, /(?:e\.p\.)?authorization\.send_forwarded\b/],
  [MEDIATOR_CODES.send, /(?:e\.p\.)?authorization\.send(?![\w.])/],
  [MEDIATOR_CODES.queuePeer, /(?:e\.p\.)?limits\.queue\.peer\b/],
  [MEDIATOR_CODES.deliveryRefused, /(?:e\.p\.)?delivery\.refused\b/],
  [MEDIATOR_CODES.notSelfManageable, /authorization\.acl\.not_self_manageable\b/],
]

const codeIn = (text: string): string | undefined => CODE_PATTERNS.find(([, pattern]) => pattern.test(text))?.[0]

// A DIDComm problem code as a problem-report's words carry it: sorter `e` or `w`, scope `p` or `m`, then its
// descriptors (`w.m.message.anonymous`). A socket's words never hold one ("connect ECONNREFUSED …: connection refused").
const PROBLEM_CODE = /\b[ew]\.[pm](?:\.[a-z0-9_-]+)+/

// The shape of a mediator's code in an error's `code`: dotted. A Node or fetch error's own code (`ECONNREFUSED`,
// `ERR_SOCKET_CLOSED`, `UND_ERR_CONNECT_TIMEOUT`) never has a dot, and is the transport's, not the mediator's.
const DOTTED_CODE = /^[a-z0-9_-]+(?:\.[a-z0-9_-]+)+$/i

/** The mediator's code in an error's words: one this carrier knows (with or without its scope), else any problem code. */
const mediatorCodeIn = (text: string): string | undefined => codeIn(text) ?? PROBLEM_CODE.exec(text)?.[0]

const numberOf = (value: unknown): number | undefined => {
  const n = typeof value === 'string' ? Number(value.trim()) : value
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : undefined
}

/**
 * The mediator's refusal in what a session rejected with, if it carries one: an HTTP status (`status` or
 * `statusCode`), a code (a dotted `code`, or a mediator's code in the message: one of {@link MEDIATOR_CODES} or any
 * DIDComm problem code, as the session's "refused: <code> …" words carry it), and `Retry-After` in seconds
 * (`retryAfterSeconds`, `retryAfter`, or a `retry-after` header). Undefined for an error that carries neither a status
 * nor a code: that, and only that, is a transport failure. The words alone never make a refusal ("connection
 * refused" is a closed socket), and a Node error's own `code` (`ECONNREFUSED`) is not the mediator's.
 */
export function mediatorRefusalOf(error: unknown): MediatorRefusal | undefined {
  if (!error || typeof error !== 'object') return undefined
  const e = error as {
    status?: unknown
    statusCode?: unknown
    code?: unknown
    message?: unknown
    retryAfterSeconds?: unknown
    retryAfter?: unknown
    headers?: unknown
  }
  const status = numberOf(e.status) ?? numberOf(e.statusCode)
  const message = typeof e.message === 'string' ? e.message : ''
  const fieldCode =
    typeof e.code === 'string' ? (codeIn(e.code) ?? (DOTTED_CODE.test(e.code) ? e.code : undefined)) : undefined
  const code = fieldCode ?? mediatorCodeIn(message)
  const headers = e.headers as { get?: (name: string) => unknown } | Record<string, unknown> | undefined
  const header =
    headers && typeof (headers as { get?: unknown }).get === 'function'
      ? (headers as { get: (name: string) => unknown }).get('retry-after')
      : (headers as Record<string, unknown> | undefined)?.['retry-after']
  const retryAfterSeconds = numberOf(e.retryAfterSeconds) ?? numberOf(e.retryAfter) ?? numberOf(header)
  if (status === undefined && code === undefined) return undefined
  return { status, code, retryAfterSeconds }
}

/** `refusal`'s code for a {@link CarrierResult}: the mediator's own, else its HTTP status. */
const refusalCode = (refusal: MediatorRefusal): string | undefined =>
  refusal.code ?? (refusal.status === undefined ? undefined : `http ${refusal.status}`)

type Classified =
  | { result: 'closedMediator'; code?: string; lostGrant: boolean }
  | { result: 'refused'; code?: string }
  | { result: 'paced'; retryAfterSeconds: number }
  | { result: 'unreachable'; reason: UnreachableReason }

/** A failed send, as a result. Exported for the tests of the mapping (§2.4's cases). */
export function classifySendFailure(error: unknown): Classified {
  const refusal = mediatorRefusalOf(error)
  if (!refusal) return { result: 'unreachable', reason: 'transport' }
  const { status, code } = refusal
  if (code === MEDIATOR_CODES.queuePeer || (status === 503 && code === undefined)) {
    return { result: 'paced', retryAfterSeconds: refusal.retryAfterSeconds ?? DEFAULT_RETRY_AFTER_SECONDS }
  }
  if (code === MEDIATOR_CODES.deliveryRefused) return { result: 'unreachable', reason: 'recipientUnknown' }
  if (code === MEDIATOR_CODES.sendForwarded || code === MEDIATOR_CODES.notSelfManageable) {
    // The forwarding right is gone (a mediator's store rolled back): the next session asks for it again.
    return { result: 'closedMediator', code, lostGrant: true }
  }
  // 403 `e.p.authorization.send`: the mediator does not let this phone send, which is what `closedMediator`'s words say.
  if (code === MEDIATOR_CODES.send) return { result: 'closedMediator', code, lostGrant: false }
  // Every other refusal: a code this carrier has no case for (400 `w.m.message.anonymous`, a 403 with a new code) or a
  // status alone (401 "Missing credentials"). `closedMediator`'s words would be false for it, so it is `refused`; the
  // mediator said no, and a refusal spends the action, so it is never `transport`: only an error that carried neither is.
  return { result: 'refused', code: refusalCode(refusal) }
}

/** One signed-in session for one `chatDid` at one mediator. */
type Line = {
  chatDid: string
  mediatorDid: string
  session: ChatMediatorSession
  /** The self-grant, asked once per session; a promise so two first sends ask once. Cleared when it did not hold. */
  grant?: Promise<SelfGrantOutcome>
}

/** The two rights the self-grant asks for, as an `account/update` answer shows them. */
type SelfGrantBits = { sendForwarded?: unknown; receiveForwarded?: unknown }

type SelfGrantOutcome = { granted: true } | { granted: false; refused: boolean; code?: string; detail?: string }

/**
 * The carrier for every agent chat on this phone. One session per `chatDid` and mediator, opened on the first send or
 * {@link AgentChatCarrier.open}, kept until {@link AgentChatCarrier.close}.
 */
export class AgentChatCarrier {
  private readonly lines = new Map<string, Line>()
  private readonly opening = new Map<string, Promise<Line>>()
  private readonly handlers = new Set<AgentChatHandler>()
  /** Per `chatDid` and agent key: epoch ms before which a send is answered `paced`. */
  private readonly pacedUntil = new Map<string, number>()
  /** Per message id: the outcome last printed for it, so a try that ends the same way prints nothing ({@link say}). */
  private readonly lastSaid = new Map<string, string>()
  private closed = false

  public constructor(private readonly deps: AgentChatCarrierDeps) {}

  private get now(): number {
    return (this.deps.now ?? Date.now)()
  }

  /**
   * Send `plaintext` to `record`'s agent. Makes the chat identity first if the record has none (never announcing it,
   * §11 Q7), signs in, self-grants once per session, then sends. Never throws for a mediator's refusal or a transport
   * failure: each is a {@link CarrierResult}. Throws only when the record is gone (`AgentChatRecordMissing`).
   *
   * **`sent` means our mediator did not refuse the frame, not that the agent has the message or will get it.** Record
   * it as sent, never as delivered. `settled` says how: `fenced` (our mediator took it: a status-request after it was
   * answered with no refusal before) or `notRefusedWithin` (the session's bound passed with no refusal on a live
   * socket). A session that stopped before either is `unreachable`/`unsettled` and offered again (ac's mapping, #1118).
   */
  public async send(record: AgentConnection, plaintext: AgentChatPlaintext): Promise<CarrierResult> {
    let result: CarrierResult
    try {
      result = await this.sendOnce(record, plaintext)
    } catch (error) {
      // The record is gone, or the chat identity could not be made: said too, then passed on as it was.
      this.say(record, plaintext, 'threw')
      throw error
    }
    this.say(record, plaintext, sendOutcomeName(result))
    return result
  }

  /**
   * One line for what a send came to, by name: two stops used to print nothing at all (no mediator found; a
   * self-grant that came back as an error), a send that went printed nothing, and what was printed for the others
   * carried an error's words.
   *
   * A message tried again prints only when its outcome changes. A paced message is resent on the mediator's own
   * clock, and a message that cannot go is resent at every reconcile: each try would otherwise print the same line
   * again, at a rate this phone does not choose. A message with no id of its own prints every time.
   */
  private say(record: AgentConnection, plaintext: AgentChatPlaintext, outcome: string): void {
    if (plaintext.id !== undefined) {
      if (this.lastSaid.get(plaintext.id) === outcome) return
      // The newest messages only: an id said again moves to the end, and the oldest goes when the map is full.
      this.lastSaid.delete(plaintext.id)
      this.lastSaid.set(plaintext.id, outcome)
      if (this.lastSaid.size > SAID_MESSAGES_KEPT) this.lastSaid.delete(this.lastSaid.keys().next().value as string)
    }
    releaseWarn(`${LOG_PREFIX} send ${messageKind(plaintext.type)} to ${agentLabel(record.id)}: ${outcome}`)
  }

  private async sendOnce(record: AgentConnection, plaintext: AgentChatPlaintext): Promise<CarrierResult> {
    const { chatDid } = await ensureChatIdentity(this.deps.store, record, this.deps.kms)
    const pacingKey = `${chatDid}|${record.agentDid}`
    const until = this.pacedUntil.get(pacingKey)
    if (until !== undefined) {
      if (until > this.now) return { result: 'paced', retryAt: until, retryAfterMs: until - this.now }
      this.pacedUntil.delete(pacingKey)
    }

    const opened = await this.lineFor(record, chatDid)
    if ('result' in opened) return opened
    const line = opened

    const grant = await this.selfGrant(line)
    if (!grant.granted) {
      if (grant.refused) return { result: 'closedMediator', refused: 'selfGrant', code: grant.code }
      return { result: 'unreachable', reason: 'transport', detail: grant.detail, step: 'selfGrant' }
    }

    // The last moment before anything goes to the agent, and the one place every send passes: the record as it is
    // stored now (as handed in, if it was removed meanwhile). An agent whose key changed is sent nothing.
    const atSend = (await this.deps.store.get(record.id)) ?? record
    if (atSend.keyChanged) return { result: 'keyChanged' }

    const id = plaintext.id ?? `urn:uuid:${utils.uuid()}`
    const message: DidCommV2PlaintextMessage = {
      typ: PLAIN,
      created_time: Math.floor(this.now / 1000),
      ...plaintext,
      id,
      from: chatDid,
      to: [record.agentDid],
    }
    try {
      const settled = await line.session.sendToSettled(record.agentDid, message)
      if (settled.settled === 'stopped')
        return {
          result: 'unreachable',
          reason: 'unsettled',
          detail: `the session stopped ${settled.afterMs} ms after the send`,
          step: 'send',
        }
      return { result: 'sent', id, settled: settled.settled }
    } catch (error) {
      const outcome = classifySendFailure(error)
      this.deps.agent.config.logger.info(
        `${LOG_PREFIX} a send to ${agentLabel(record.id)} ended ${outcome.result}: ${errorName(error)}`
      )
      if (outcome.result === 'paced') {
        const retryAt = this.now + outcome.retryAfterSeconds * 1000
        this.pacedUntil.set(pacingKey, retryAt)
        return { result: 'paced', retryAt, retryAfterMs: retryAt - this.now }
      }
      if (outcome.result === 'closedMediator') {
        if (outcome.lostGrant) line.grant = undefined
        return { result: 'closedMediator', refused: 'send', code: outcome.code }
      }
      if (outcome.result === 'refused') return { result: 'refused', code: outcome.code }
      return { result: 'unreachable', reason: outcome.reason, detail: (error as Error)?.message, step: 'send' }
    }
  }

  /**
   * Sign `record`'s `chatDid` in at its mediator so what the agent sends is received, without sending anything. Makes
   * the chat identity if the record has none. Resolves `'open'`, or the `unreachable` result that stopped it.
   */
  public async open(record: AgentConnection): Promise<'open' | Extract<CarrierResult, { result: 'unreachable' }>> {
    const { chatDid } = await ensureChatIdentity(this.deps.store, record, this.deps.kms)
    const opened = await this.lineFor(record, chatDid)
    if (!('result' in opened)) return 'open'
    // Said where a release build keeps it: the agent's replies cannot arrive while this stays so.
    releaseWarn(`${LOG_PREFIX} listen for ${agentLabel(record.id)}: ${sendOutcomeName(opened)}`)
    return opened
  }

  /** Deliver every inbound message for a `chatDid` to `handler`. Returns the unsubscribe. */
  public onMessage(handler: AgentChatHandler): () => void {
    this.handlers.add(handler)
    return () => {
      this.handlers.delete(handler)
    }
  }

  /** Sign every chat identity out. A closed carrier opens no session again. */
  public async close(): Promise<void> {
    this.closed = true
    const lines = [...this.lines.values()]
    this.lines.clear()
    await Promise.all(lines.map((line) => line.session.stop().catch(() => undefined)))
  }

  private async lineFor(
    record: AgentConnection,
    chatDid: string
  ): Promise<Line | Extract<CarrierResult, { result: 'unreachable' }>> {
    let mediatorDid: string | undefined
    try {
      mediatorDid = await (this.deps.mediatorFor ?? ownerMediatorOf(this.deps.agent))(record)
    } catch (error) {
      return { result: 'unreachable', reason: 'noMediator', detail: (error as Error)?.message, step: 'mediator' }
    }
    if (!mediatorDid) return { result: 'unreachable', reason: 'noMediator', step: 'mediator' }
    if (this.closed) return { result: 'unreachable', reason: 'signIn', detail: 'the carrier is closed', step: 'signIn' }
    const key = `${chatDid}|${mediatorDid}`
    const kept = this.lines.get(key)
    if (kept) return kept
    let opening = this.opening.get(key)
    if (!opening) {
      opening = this.openLine(chatDid, mediatorDid).finally(() => this.opening.delete(key))
      this.opening.set(key, opening)
    }
    try {
      return await opening
    } catch (error) {
      this.deps.agent.config.logger.info(
        `${LOG_PREFIX} could not sign in at the mediator for ${agentLabel(record.id)}: ${errorName(error)}`
      )
      return { result: 'unreachable', reason: 'signIn', detail: (error as Error)?.message, step: 'signIn' }
    }
  }

  private async openLine(chatDid: string, mediatorDid: string): Promise<Line> {
    const { agent } = this.deps
    const mediator = await (this.deps.resolveMediator ?? resolveVtiMediator)(agent, mediatorDid)
    const identity = await (this.deps.identityOf ?? vtiClientIdentityFromDid)(agent, chatDid)
    const onMessage = (plaintext: DidCommV2PlaintextMessage) => this.deliver(chatDid, plaintext)
    const session = this.deps.makeSession
      ? this.deps.makeSession(agent, identity, mediator, onMessage)
      : new VtiMediatorSession(agent, identity, mediator, {
          owner: 'agent-chat',
          onMessage,
          onError: (error) => agent.config.logger.warn(`${LOG_PREFIX} chat session: ${errorName(error)}`),
          // The chat listens for the agent's replies; a socket that closes under it reopens on its own.
          keepOpen: true,
        })
    try {
      await session.start()
    } catch (error) {
      await session.stop().catch(() => undefined)
      throw error
    }
    if (this.closed) {
      await session.stop().catch(() => undefined)
      throw new Error('the carrier closed while signing in')
    }
    const line: Line = { chatDid, mediatorDid, session }
    this.lines.set(`${chatDid}|${mediatorDid}`, line)
    return line
  }

  /** The self-grant for `line`, asked once per session; a failure that did not hold is asked again next time. */
  private selfGrant(line: Line): Promise<SelfGrantOutcome> {
    if (!line.grant) {
      const asked = this.askSelfGrant(line)
      line.grant = asked
      void asked.then((outcome) => {
        if (!outcome.granted && line.grant === asked) line.grant = undefined
      })
    }
    return line.grant
  }

  /**
   * `messaging/account/update` with `acl.sendForwarded: true` and `acl.receiveForwarded: true`, signed by `chatDid`
   * for `authentication`, naming the account by the sha256 of `chatDid`. Granted only when the answer shows BOTH rights
   * on (the mailbox's own reading, `walletMailbox.ts`); any other answer, and the mediator's refusal (a rejection
   * carrying a status or a code, {@link mediatorRefusalOf}), is refused; a rejection carrying neither (no answer, a
   * closed socket) is transport.
   *
   * **Why both (run 2 on 283).** `sendForwarded` lets Keyring send to the agent; `receiveForwarded` lets the agent's
   * replies reach `chatDid`. A mediator whose default ACL lacks RECEIVE_FORWARDED (upstream's shipped default,
   * `DENY_ALL,LOCAL,SEND_MESSAGES,RECEIVE_MESSAGES`) refuses a forward to an account without it, 403
   * `e.p.delivery.refused` ("recipient is not accepting forwarded messages", affinidi-messaging-mediator `routing.rs`
   * at f6ed815). The agent's own key gets both from the VTI SDK's acl-setup on every connect; Keyring's chat key asked
   * only for the first, so the agent's replies, the VDC acceptance among them, were refused while Keyring's sends went
   * through. A mediator that grants only one is not counted as granted: the chat would send and never hear back.
   */
  private async askSelfGrant(line: Line): Promise<SelfGrantOutcome> {
    const document = {
      id: `urn:uuid:${utils.uuid()}`,
      type: MEDIATOR_ACCOUNT_UPDATE,
      issuer: line.chatDid,
      recipient: line.mediatorDid,
      issuedAt: wireTimestamp(),
      ...MEDIATOR_ASK_ERROR_FORMAT,
      payload: { did: mailboxAccountKey(line.chatDid), acl: { sendForwarded: true, receiveForwarded: true } },
    }
    let answer: DidCommV2PlaintextMessage
    try {
      const signed = this.deps.signForMediator
        ? await this.deps.signForMediator(document, line.chatDid)
        : await signDocumentProof(this.deps.agent, document, line.chatDid, { proofPurpose: 'authentication' })
      answer = await line.session.ask(signed)
    } catch (error) {
      // Refused only on what the error carried (a status or the mediator's code), never on its words: "connect
      // ECONNREFUSED …: connection refused" is a closed socket, and spends nothing.
      const refusal = mediatorRefusalOf(error)
      if (refusal) return { granted: false, refused: true, code: refusalCode(refusal) }
      return { granted: false, refused: false, detail: (error as Error)?.message ?? String(error) }
    }
    const body = (answer.body ?? {}) as { type?: unknown; payload?: unknown }
    const payload = body.payload as
      | { account?: { acl?: SelfGrantBits }; acl?: SelfGrantBits; code?: unknown }
      | undefined
    const acl = payload?.account?.acl ?? payload?.acl
    if (acl?.sendForwarded === true && acl?.receiveForwarded === true) return { granted: true }
    const said = [payload?.code, body.type].find((v): v is string => typeof v === 'string')
    // Which of the two the answer showed on, so a one-bit grant is told apart from a refusal in the log.
    const bits = `send ${acl?.sendForwarded === true ? 'on' : 'off'}, receive ${acl?.receiveForwarded === true ? 'on' : 'off'}`
    this.deps.agent.config.logger.info(
      `${LOG_PREFIX} the self-grant was not confirmed (${bits}): ${printableCode(said && (codeIn(said) ?? said)) ?? 'untyped answer'}`
    )
    return { granted: false, refused: true, code: said ? (codeIn(said) ?? said) : undefined }
  }

  /** Hand an inbound message to every handler, awaited; a handler that throws withholds the acknowledgement. */
  private async deliver(chatDid: string, plaintext: DidCommV2PlaintextMessage): Promise<void> {
    if (plaintext.to && plaintext.to.length > 0 && !plaintext.to.includes(chatDid)) {
      this.deps.agent.config.logger.info(`${LOG_PREFIX} a message is addressed elsewhere; dropped`)
      return
    }
    if (this.handlers.size === 0) {
      // Left queued at the mediator for when a handler listens: nothing here may take it.
      throw new Error(`${LOG_PREFIX} no handler is listening`)
    }
    const record = (await this.deps.store.list()).find((r) => r.chatDid === chatDid)
    for (const handler of [...this.handlers]) {
      await handler({ chatDid, record, plaintext })
    }
  }
}
