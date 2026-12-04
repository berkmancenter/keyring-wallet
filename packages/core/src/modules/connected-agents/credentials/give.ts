/**
 * The give flow (docs/briefs/2026-11-29-agent-connect-7.23.md, part K23-c; the plan's §3.15 "The flow (step 7.23)"):
 * the owner gives an agent a credential, which Keyring presents to the agent's DID and writes as an envelope (K23-b)
 * under `credential/<id>` in one of the agent's memories.
 *
 * `giveCredential(ports, input)`, in order:
 *
 * 1. **The checks, nothing sent.** The record is `active` and not past its expiry (else `notActive`); `memoryId` is in
 *    its `memoryContexts`, not in its `pendingContexts` and not a `keyring-agent-` placeholder (else `notBound`):
 *    §3.15 writes only "into a memory already on the entry". The persona contexts a room adds to `act` are in
 *    `contexts`, never in `memoryContexts`, so they are never a target.
 * 2. **The intent**, keyed `credential-give|<agentId>|<memoryId>|<credentialId>`, holding the input.
 * 3. **`act` read before**, by `deviceId` (`entryRead.ts`'s reader, called, not changed), and kept. An entry not
 *    listed, or listed past its expiry, is no connection to give to (`notActive`).
 * 4. **The credential's facts** (name, format, issuer, subject, validity, status) from the vault. A subject that is
 *    not a `did:key`, or that cannot be read, is `malformedRequest` ({@link givableSubject}, the hooks' rule too), and
 *    nothing is presented. Then **present** with a fresh 16-byte nonce, `audience` the agent's DID, `claims` the
 *    ticked names and `purpose` the owner's text. The VTA makes the consent record itself (the brief's fact 1, ruling
 *    3's interim): no consent call is sent.
 * 5. **Build** the envelope (K23-b); `tooLarge` is the refusal `tooLarge`, and nothing is written.
 * 6. **Put.** The key is read first. Absent: written with no `expectedVersion` (the brief's step 6). Present and
 *    Keyring's own (its digest is a local record's for that memory and key, or one a put of this intent may have
 *    written, or it is a marker for the same credential): overwritten at its version, a re-give. Anything else:
 *    `keyTaken`, and the item is left (ruling 6: the agent can write that key too).
 * 7. **`act` read after**, compared with step 3's. A difference is not repaired here: it is reported through
 *    `onActDrift` and left to the existing drift reconcile (§3.15 item 5). Nothing in this module sends an `acl/` task.
 * 8. **The local record** (`givenStore.ts`): a digest of the value written and no claim value. Then the intent is
 *    removed.
 *
 * The mapping is the brief's table: a VTA refusal of the present keeps its code (`notPresentable`,
 * `formatUnsupported`, `claimNotHeld`, `wouldOverDisclose`, `notFound`, `malformedRequest`) and drops the intent (a
 * refusal spends the action); `put:valueTooLarge` is `tooLarge`; no answer is `unreachable` with the intent kept; a
 * consent hold is `heldForApproval` with the intent kept. A present that succeeded and a put that then got no answer
 * keep the intent with the presentation **not** kept: the retry presents again with a new nonce (the brief's "Decided
 * here").
 *
 * Decided here (the brief has no row for them; each is in the PR):
 * - A refusal code the table does not name (an administrator without `CredentialPresent`, an `unsupportedVersion`, a
 *   `vault/credentials/get` refusal other than `notFound`) is `malformedRequest`, "This credential can't be given
 *   yet": the seam's codes are fixed, and that is the one line that says only that it was not given.
 * - A consent hold answered no or lapsed (`consentNotGiven`) is `heldForApproval`, and the intent is dropped: offering
 *   it again would turn a no into a nag.
 * - A presentation `buildEnvelope` cannot read as its format (`EnvelopePresentationError`) is `formatUnsupported`, and
 *   a credential whose format the vault's answer does not show as one `present` serves is `formatUnsupported` before
 *   anything is presented.
 * - The subject is checked after the format, as `givableCredential` does: a credential that fails both is
 *   `formatUnsupported`. A Data Integrity credential with several subjects has one subject only when every one names
 *   the same id; otherwise its subject is not read, and the give is `malformedRequest`.
 * - `put:versionConflict` (the item changed between the read and the write) is `keyTaken`; any other put or get
 *   refusal is `notBound` (the VTA would not let Keyring use that memory).
 * - An input with no claim, more than 64, or a purpose empty or over 256 characters (the present's own bounds) is
 *   `malformedRequest`, before anything is written.
 *
 * Under ruling 1's interim the presenter is `vault/credentials/present/0.1` (the "Now" column of the brief's table);
 * a Credo presenter under ruling 1's option (b) would be another {@link CredentialPresenter}.
 *
 * @module connected-agents/credentials/give
 */
import { TypedArrayEncoder } from '@credo-ts/core'

import { VtiRefusal } from '../../trust-tasks/module/vtiAgent'
import {
  CONSENT_NOT_GIVEN,
  consentPendingOf,
  type CredentialPresentation,
  type CredentialPresentRequest,
  type VtaMemoryItem,
} from '../../trust-tasks/module/VtaClient'
import type { AccessEntry, AgentAccessPort } from '../carriage'
import { entryLive, readAgentEntry } from '../entryRead'
import { statusOf } from '../status'
import type { AgentConnection } from '../types'
import { base64UrlJson, buildEnvelope, EnvelopePresentationError, readEnvelope, type EnvelopeFormat } from './envelope'
import { type GivenStore, type GiveIntent, type GiveIntentStore, valueDigest } from './givenStore'

/** What the owner asked to give (the seam's `useGiveCredential().give` input). The biometric is the view's, before. */
export type GiveInput = {
  credentialId: string
  agentId: string
  memoryId: string
  /** The ticked claim names. */
  claims: string[]
  /** The owner's "What it's for". */
  purpose: string
}

/** A give refused: by the VTA (its code kept) or before anything was sent. */
export type GiveRefusal =
  | 'notPresentable'
  | 'formatUnsupported'
  | 'claimNotHeld'
  | 'wouldOverDisclose'
  | 'notFound'
  | 'malformedRequest'
  | 'tooLarge'
  | 'notActive'
  | 'notBound'
  | 'keyTaken'

/** `give`'s answer (the brief's "The seam"). */
export type GiveOutcome =
  | { result: 'given'; key: string; storedAs: 'presentation' | 'claimsOnly' }
  | { result: 'refused'; code: GiveRefusal }
  /** Offered again; the intent stays. */
  | { result: 'unreachable' }
  /** The VTA's consent flow held a call (`consentPendingOf`), as memories.ts does. */
  | { result: 'heldForApproval' }

/** What the envelope needs of the vault credential, beside `present`'s answer. */
export type CredentialFacts = {
  /** The credential's display name (inert text). */
  name: string
  /** Undefined when the vault's answer does not show a format `present` serves. */
  format?: EnvelopeFormat
  issuer: string
  /**
   * The credential's subject: a Data Integrity credential's `credentialSubject.id` (one id, shared by every subject
   * when there are several), or an SD-JWT-VC's `sub`. Undefined when the answer shows none, or more than one.
   */
  subject?: string
  validUntil?: string
  status?: Record<string, unknown>
}

/**
 * Whether a credential's subject is one `present` can give (ruling 1's interim (a), narrowed to what vta 0.87.2
 * presents, the brief's K23-0): a `did:key`. VTI-45: on vta 0.87.2 the vault's consent proof check decodes the subject
 * as a `did:key` only, so a persona subject is refused. A subject not read (undefined) is never givable. **The one
 * place the subject rule lives**: the give (step 4) and the hooks' `givableCredential` both call it; a fixed VTI-45
 * widens it here.
 */
export function givableSubject(subject: string | undefined): subject is string {
  return typeof subject === 'string' && subject.startsWith('did:key:')
}

/** Presents a vault credential to a verifier. Today `vault/credentials/present/0.1` (`VtaClient.presentCredential`). */
export interface CredentialPresenter {
  present(request: CredentialPresentRequest): Promise<CredentialPresentation>
}

/** The agent's memory, as `VtaClient`'s step 7.23 calls give it. */
export interface CredentialMemoryPort {
  get(item: { contextId: string; key: string }): Promise<VtaMemoryItem | undefined>
  put(item: { contextId: string; key: string; value: string; expectedVersion?: number }): Promise<{ version: number }>
}

export type GivePorts = {
  clock: () => number
  /** The VTA `access` asks (the one linked now). A record of another VTA is not read or changed. */
  vtaDid?: string
  /** The phone's secure generator (`agent.kms.randomBytes`). */
  randomBytes: (length: number) => Uint8Array
  connections: { get(id: string): Promise<AgentConnection | undefined> }
  access: Pick<AgentAccessPort, 'findAgentEntries'>
  /** The vault credential's facts (`vault/credentials/get/0.2`); undefined when the vault does not hold it. */
  credentialFacts(credentialId: string): Promise<CredentialFacts | undefined>
  presenter: CredentialPresenter
  memory: CredentialMemoryPort
  intents: GiveIntentStore
  given: GivenStore
  /** The entry's `act` read after differs from the one read before. Reported only; the drift reconcile owns it. */
  onActDrift?: (agentId: string, before: AccessEntry['act'], after: AccessEntry['act'] | undefined) => void
}

/** The prefix of an agent's own placeholder context (`memories.ts`), never a memory to give into. */
const AGENT_PLACEHOLDER_PREFIX = 'keyring-agent-'

/** `present`'s bounds (its bundle): 1 to 64 claim names, a purpose of 1 to 256 characters. */
const MAX_CLAIMS = 64
const MAX_PURPOSE = 256

/** The bytes of a present's nonce (the brief's flow step 5). */
export const NONCE_BYTES = 16

/** The item's key for a vault credential: `credential/` and its id percent-encoded, so no `/` follows the prefix. */
export function credentialItemKey(credentialId: string): string {
  return `credential/${encodeURIComponent(credentialId)}`
}

/** Whether `memoryId` is one of the record's bound memories a credential can be written into (step 1). */
export function givableMemory(record: Pick<AgentConnection, 'memoryContexts' | 'pendingContexts'>, memoryId: string) {
  return (
    record.memoryContexts.includes(memoryId) &&
    !record.pendingContexts.includes(memoryId) &&
    !memoryId.startsWith(AGENT_PLACEHOLDER_PREFIX)
  )
}

const PRESENT_CODES: ReadonlySet<string> = new Set([
  'notPresentable',
  'formatUnsupported',
  'claimNotHeld',
  'wouldOverDisclose',
  'notFound',
  'malformedRequest',
])

/** A refusal's code without its task (`vault/credentials/present:wouldOverDisclose` is `wouldOverDisclose`). */
function codeName(error: VtiRefusal): string {
  const { code } = error
  const colon = code.lastIndexOf(':')
  return colon >= 0 && code.slice(0, colon).includes('/') ? code.slice(colon + 1) : code
}

const isRefusal = (error: unknown): error is VtiRefusal =>
  error instanceof VtiRefusal || (error instanceof Error && error.name === 'VtiRefusal' && 'code' in error)

/** How a failed call ends the give: a refusal spends the intent, no answer and a consent hold keep it. */
type Failure = { outcome: GiveOutcome; keepIntent: boolean }

const refused = (code: GiveRefusal): Failure => ({ outcome: { result: 'refused', code }, keepIntent: false })
const UNREACHABLE: Failure = { outcome: { result: 'unreachable' }, keepIntent: true }

/** A failure of a call, read: a consent hold, a refusal mapped by `mapCode`, or no answer. */
function failureOf(error: unknown, mapCode: (code: string) => GiveRefusal): Failure {
  if (consentPendingOf(error)) return { outcome: { result: 'heldForApproval' }, keepIntent: true }
  if (!isRefusal(error)) return UNREACHABLE
  if (error.code === CONSENT_NOT_GIVEN) return { outcome: { result: 'heldForApproval' }, keepIntent: false }
  return refused(mapCode(codeName(error)))
}

const presentCode = (code: string): GiveRefusal =>
  PRESENT_CODES.has(code) ? (code as GiveRefusal) : 'malformedRequest'
const vaultGetCode = (code: string): GiveRefusal => (code === 'notFound' ? 'notFound' : 'malformedRequest')
const memoryCode = (code: string): GiveRefusal =>
  code === 'valueTooLarge' ? 'tooLarge' : code === 'versionConflict' ? 'keyTaken' : 'notBound'

/** An `act` as a comparable value: its statement and its contexts as a set. */
function actKey(act: AccessEntry['act'] | undefined): string {
  if (!act) return 'absent'
  return JSON.stringify([act.stated, [...new Set(act.contexts ?? [])].sort()])
}

/**
 * Give the credential `input.credentialId` to the agent `input.agentId`, in its memory `input.memoryId`. Every answer
 * is a fact for the view to word; see the module's steps.
 */
export async function giveCredential(ports: GivePorts, input: GiveInput): Promise<GiveOutcome> {
  // 1. The checks, nothing sent and nothing written.
  const record = await ports.connections.get(input.agentId)
  if (!record || record.state !== 'active' || statusOf(record, ports.clock()) === 'expired')
    return { result: 'refused', code: 'notActive' }
  if (!givableMemory(record, input.memoryId)) return { result: 'refused', code: 'notBound' }
  const claims = [...new Set(input.claims)]
  if (
    claims.length === 0 ||
    claims.length > MAX_CLAIMS ||
    input.purpose.length === 0 ||
    input.purpose.length > MAX_PURPOSE
  )
    return { result: 'refused', code: 'malformedRequest' }

  // 2. The intent, before anything is sent. A retry of a give left in flight keeps its digests (step 6).
  const earlier = await ports.intents.get(record.id, input.memoryId, input.credentialId)
  let intent: GiveIntent = {
    agentId: record.id,
    memoryId: input.memoryId,
    credentialId: input.credentialId,
    claims,
    purpose: input.purpose,
    at: earlier?.at ?? new Date(ports.clock()).toISOString(),
    ...(earlier?.written?.length ? { written: [...earlier.written] } : {}),
  }
  await ports.intents.put(intent)
  const end = async (failure: Failure): Promise<GiveOutcome> => {
    if (!failure.keepIntent) await ports.intents.remove(record.id, input.memoryId, input.credentialId)
    return failure.outcome
  }

  // 3. `act` read before, kept.
  const before = await readAgentEntry(ports.access, record, ports.vtaDid)
  if (before.kind === 'unknown') return end(UNREACHABLE)
  if (before.kind === 'notListed' || !entryLive(before.entry, ports.clock())) return end(refused('notActive'))
  const actBefore = before.entry.act

  // 4. The credential's facts, then the present.
  let facts: CredentialFacts | undefined
  try {
    facts = await ports.credentialFacts(input.credentialId)
  } catch (error) {
    return end(failureOf(error, vaultGetCode))
  }
  if (!facts) return end(refused('notFound'))
  const format = facts.format
  if (!format) return end(refused('formatUnsupported'))
  // The subject, before the nonce and the present: nothing presents a credential the vault refuses (VTI-45).
  if (!givableSubject(facts.subject)) return end(refused('malformedRequest'))
  const nonce = TypedArrayEncoder.toBase64Url(ports.randomBytes(NONCE_BYTES))
  let presented: CredentialPresentation
  try {
    presented = await ports.presenter.present({
      id: input.credentialId,
      audience: record.agentDid,
      nonce,
      claims,
      purpose: input.purpose,
    })
  } catch (error) {
    return end(failureOf(error, presentCode))
  }

  // 5. The envelope. Its values come from the presentation, limited to what `present` disclosed (K23-b).
  const givenAt = new Date(ports.clock()).toISOString()
  let built: ReturnType<typeof buildEnvelope>
  try {
    built = buildEnvelope({
      credentialId: input.credentialId,
      name: facts.name,
      format,
      issuer: facts.issuer,
      presentation: presented.presentation,
      disclosed: presented.disclosed,
      ...(facts.validUntil ? { validUntil: facts.validUntil } : {}),
      ...(facts.status ? { status: facts.status } : {}),
      audience: record.agentDid,
      givenAt,
      givenFor: input.purpose,
    })
  } catch (error) {
    if (error instanceof EnvelopePresentationError) return end(refused('formatUnsupported'))
    throw error
  }
  if ('tooLarge' in built) return end(refused('tooLarge'))

  // 6. The put: the key read first, and only an absent item or Keyring's own written.
  const key = credentialItemKey(input.credentialId)
  let current: VtaMemoryItem | undefined
  try {
    current = await ports.memory.get({ contextId: input.memoryId, key })
  } catch (error) {
    return end(failureOf(error, memoryCode))
  }
  const local = (await ports.given.list()).filter((g) => g.memoryId === input.memoryId && g.key === key)
  if (current && !keyringOwn(current.value, input.credentialId, local, intent)) return end(refused('keyTaken'))
  const digest = valueDigest(built.text)
  // The put may land and its answer be lost: its digest is kept first, so the retry knows the item as its own.
  intent = { ...intent, written: [...(intent.written ?? []), digest] }
  await ports.intents.put(intent)
  try {
    await ports.memory.put({
      contextId: input.memoryId,
      key,
      value: built.text,
      ...(current ? { expectedVersion: current.version } : {}),
    })
  } catch (error) {
    return end(failureOf(error, memoryCode))
  }

  // 7. `act` read after, compared. Reported, never repaired here.
  const after = await readAgentEntry(ports.access, record, ports.vtaDid)
  const actAfter = after.kind === 'listed' ? after.entry.act : undefined
  if (after.kind !== 'listed' || actKey(actAfter) !== actKey(actBefore))
    ports.onActDrift?.(record.id, actBefore, actAfter)

  // 8. The local record, then the intent is done. Another agent's record for the same item (a memory two agents
  // share) takes the new digest too: the item is one, and it is still Keyring's.
  await ports.given.put({
    agentId: record.id,
    memoryId: input.memoryId,
    key,
    credentialId: input.credentialId,
    name: facts.name,
    givenAt,
    ...(facts.validUntil ? { validUntil: facts.validUntil } : {}),
    digest,
    format,
    issuer: facts.issuer,
    givenFor: input.purpose,
    audience: record.agentDid,
  })
  // The item holds the live envelope again, so the other record is neither removed nor changed (K23-d's marks).
  for (const other of local)
    if (other.agentId !== record.id && other.digest !== digest) {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { removed: _removed, changedAt: _changedAt, ...kept } = other
      await ports.given.put({ ...kept, digest })
    }
  await ports.intents.remove(record.id, input.memoryId, input.credentialId)
  return { result: 'given', key, storedAs: built.storedAs }
}

/**
 * Whether the item now under the key is Keyring's own to overwrite: its digest is a local record's for that memory and
 * key, or one a put of this give may have written; or it reads as ruling 4's marker for the same credential.
 */
function keyringOwn(
  value: string,
  credentialId: string,
  local: readonly { digest: string }[],
  intent: GiveIntent
): boolean {
  const digest = valueDigest(value)
  if (local.some((g) => g.digest === digest)) return true
  if ((intent.written ?? []).includes(digest)) return true
  const read = readEnvelope(value)
  return read.ok && read.envelope.revoked !== undefined && read.envelope.credentialId === credentialId
}

/** The gives left in flight (no answer, or a consent hold), for the view to offer again. */
export function pendingGives(intents: Pick<GiveIntentStore, 'list'>): Promise<GiveIntent[]> {
  return intents.list()
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const text = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined)

/** An epoch-seconds claim (`exp`) as ISO 8601, or undefined. */
const isoOfSeconds = (value: unknown): string | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? new Date(value * 1000).toISOString() : undefined

/** A Data Integrity credential whose every proof is `eddsa-jcs-2022`: the one Data Integrity suite `present` serves. */
function eddsaJcs(credential: Record<string, unknown>): boolean {
  const proofs = Array.isArray(credential.proof) ? credential.proof : [credential.proof]
  return proofs.length > 0 && proofs.every((p) => isObject(p) && p.cryptosuite === 'eddsa-jcs-2022')
}

/** A W3C credential's display name: its `name`, else its most specific type, else its id. */
function w3cName(credential: Record<string, unknown>, credentialId: string): string {
  const named = text(credential.name)
  if (named) return named
  const types = Array.isArray(credential.type) ? credential.type.filter((t): t is string => typeof t === 'string') : []
  return types.filter((t) => t !== 'VerifiableCredential').pop() ?? credentialId
}

/** A Data Integrity credential's one subject id: the id every `credentialSubject` names, else undefined. */
function w3cSubject(credential: Record<string, unknown>): string | undefined {
  const subjects = Array.isArray(credential.credentialSubject)
    ? credential.credentialSubject
    : [credential.credentialSubject]
  const ids = new Set(subjects.map((s) => (isObject(s) ? text(s.id) : undefined)))
  return ids.size === 1 ? [...ids][0] : undefined
}

/** The payload of an SD-JWT-VC's issuer-signed JWT, when `compact` is one. */
function sdJwtPayload(compact: string): Record<string, unknown> | undefined {
  const jwt = compact.split('~')[0].split('.')
  if (jwt.length !== 3 || !compact.includes('~')) return undefined
  // Unpadded base64url, as a JWT writes it (Credo's `fromBase64` refuses a payload whose length is not a multiple of 3).
  const payload = base64UrlJson(jwt[1])
  return isObject(payload) ? payload : undefined
}

/**
 * A vault credential's facts from its `vault/credentials/get/0.2` answer (`{ format, credential }` for JSON, or
 * `{ format, credentialBase64 }`), or undefined when the answer carries no credential. A format other than the two
 * `present` serves leaves `format` undefined.
 */
export function credentialFactsOf(answer: unknown, credentialId: string): CredentialFacts | undefined {
  if (!isObject(answer)) return undefined
  if (isObject(answer.credential)) {
    const credential = answer.credential
    const issuer = isObject(credential.issuer) ? text(credential.issuer.id) : text(credential.issuer)
    if (!issuer) return undefined
    const validUntil = text(credential.validUntil) ?? text(credential.expirationDate)
    const status = isObject(credential.credentialStatus) ? credential.credentialStatus : undefined
    const subject = w3cSubject(credential)
    return {
      name: w3cName(credential, credentialId),
      ...(eddsaJcs(credential) ? { format: 'eddsa-jcs-2022' as const } : {}),
      issuer,
      ...(subject ? { subject } : {}),
      ...(validUntil ? { validUntil } : {}),
      ...(status ? { status } : {}),
    }
  }
  const encoded = text(answer.credentialBase64)
  if (!encoded) return undefined
  let compact: string
  try {
    compact = TypedArrayEncoder.toUtf8String(TypedArrayEncoder.fromBase64(encoded)).trim()
  } catch {
    return undefined
  }
  const payload = sdJwtPayload(compact)
  const issuer = text(payload?.iss)
  if (!payload || !issuer) return undefined
  const validUntil = isoOfSeconds(payload.exp)
  const status = isObject(payload.status) ? payload.status : undefined
  const subject = text(payload.sub)
  return {
    name: text(payload.name) ?? text(payload.vct) ?? credentialId,
    format: 'sd-jwt-vc',
    issuer,
    ...(subject ? { subject } : {}),
    ...(validUntil ? { validUntil } : {}),
    ...(status ? { status } : {}),
  }
}
