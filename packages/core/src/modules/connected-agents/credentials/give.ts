/**
 * Give a credential to an agent's memory (step 7.23; docs/briefs/2026-11-29-agent-connect-7.23.md, part K23-c).
 *
 * `giveCredential(ports, input)`, in order:
 *
 * 1. **Checks before anything is sent.** The agent's record is `active` (else `notActive`), and the memory is one of
 *    its bound `memoryContexts`, not one of its `pendingContexts` (chosen, not on the entry yet) and not its own
 *    `keyring-agent-` placeholder (else `notBound`): §3.15 writes only "into a memory already on the entry". The
 *    record's `contexts` (the whole `act`, with a room's persona context) is never read here.
 * 2. **Intent first**, keyed `credential-give|<agentId>|<memoryId>|<credentialId>`, holding the input.
 * 3. **`act` read before**, with `entryRead.ts`'s reader, and kept.
 * 3a. **The subject rule** ({@link isGivableSubject}, K23-e), on the vault credential's facts: a subject that is not
 *    a `did:key` is `refused` `malformedRequest`, the code VTI-45's `present` would answer, with no `present` sent.
 * 4. **Present** (`vault/credentials/present/0.1`): the vault credential's `id`, `audience` the agent's DID, a fresh
 *    16-byte nonce, `claims` the ticked names, `purpose` the owner's text. It makes the consent record itself.
 * 5. **Build** the envelope (K23-b); `tooLarge` is the refusal `tooLarge`, and nothing is written.
 * 6. **Put** under `credential/<percent-encoded id>`. The key is read first: absent, it is written with no
 *    `expectedVersion`; Keyring's own (its digest is the given record's or the intent's pending write, or it is a
 *    marker for the same credential), it is overwritten at its version (a re-give); anything else is `keyTaken`, and
 *    the item is left: the agent can write that key too (ruling 6), and Keyring never overwrites what it did not
 *    write.
 * 7. **`act` read after**, compared with step 3's. A difference is logged and left to the drift reconcile (§3.15 item
 *    5), which names its caller; nothing here repairs it, and nothing here sends an `acl/` task.
 * 8. **The given record** (`givenStore.ts`) is kept, then the intent completed.
 *
 * The mapping (the brief's table): a refusal of `present` with one of its codes is `refused` with that code; `put`'s
 * `valueTooLarge` is `tooLarge`; either drops the intent (a refusal spends the action). No answer is `unreachable`
 * and a consent hold `heldForApproval`, and both keep the intent. A present that succeeded before a put that got no
 * answer keeps no presentation: a retry presents again with a new nonce. `malformedRequest` is VTI-45's refusal of a
 * persona subject (`CredentialCannotBeGivenYet`), spent like any other, never retried; step 3a answers it before
 * `present` for a subject the phone can see is not a `did:key`.
 *
 * Beyond the brief's table (recorded in the PR): `put`'s `versionConflict` (the key changed between the read and the
 * write) is `keyTaken`, as the same rule says; the vault's `get` refusing `notFound` is `notFound`, as `present` would
 * be; a vault credential the phone cannot describe in a format `present` serves is `formatUnsupported`, as `present`
 * would be. Any other refusal, and a presentation the envelope cannot read (`EnvelopePresentationError`), drops the
 * intent and is thrown: the brief maps no outcome to them, and none of the outcomes would be true. A local failure
 * (the wallet's storage, the nonce) is thrown with the intent kept, never answered `unreachable`. Before an intent is
 * dropped, a value an earlier attempt put without an answer that is now the item is kept as a given record, so no
 * write of Keyring's is left unknown to it. One give of the same agent, memory and credential runs at a time.
 *
 * @module connected-agents/credentials/give
 */

import { TypedArrayEncoder } from '@credo-ts/core'

import { VtiRefusal } from '../../trust-tasks/module/vtiAgent'
import { credentialOfGet } from '../../trust-tasks/module/vtiCardVault'
import type { EntryRead } from '../entryRead'
import { AGENT_CONTEXT_PREFIX } from '../memories'
import type { AgentConnection } from '../types'
import { buildEnvelope, EnvelopePresentationError, readEnvelope, type EnvelopeFormat } from './envelope'
import { withKeyLock } from '../../trust-tasks/module/keyedRecords'
import {
  GIVEN_RECORD_TYPE,
  intentKey,
  valueDigest,
  type GiveInput,
  type GiveIntent,
  type GivenCredentialPort,
  type PendingWrite,
} from './givenStore'

export type { GiveInput } from './givenStore'

/** The codes `vault/credentials/present/0.1` refuses with that the give answers as `refused` (the brief's mapping). */
export const PRESENT_REFUSALS = [
  'notPresentable',
  'formatUnsupported',
  'claimNotHeld',
  'wouldOverDisclose',
  'notFound',
  'malformedRequest',
] as const

export type PresentRefusal = (typeof PRESENT_REFUSALS)[number]

/** What a give answers (the brief's "The seam"). */
export type GiveOutcome =
  | { result: 'given'; key: string; storedAs: 'presentation' | 'claimsOnly' }
  | {
      result: 'refused'
      code: PresentRefusal | 'tooLarge' | 'notActive' | 'notBound' | 'keyTaken'
    }
  /** Offered again; the intent stays. */
  | { result: 'unreachable' }
  /** The VTA's consent flow held a call (`consentPendingOf`), as `memories.ts` answers a held create. */
  | { result: 'heldForApproval' }

/** What the phone reads of a vault credential to build the envelope. */
export interface CredentialFacts {
  /** The display name at the give (inert text). */
  name: string
  format: EnvelopeFormat
  /** The issuer DID. */
  issuer: string
  validUntil?: string
  status?: Record<string, unknown>
  /** The subject's DID, when the credential names one (ruling 1's narrowed rule reads it, K23-e). */
  subject?: string
}

/** The calls the give makes on the owner's VTA (K23-a's `VtaClient` methods). */
export interface GiveVta {
  presentCredential(request: {
    id: string
    audience: string
    nonce: string
    claims: readonly string[]
    purpose: string
  }): Promise<{ presentation: string | Record<string, unknown>; disclosed: string[] }>
  memoryGet(item: { contextId: string; key: string }): Promise<{ value: string; version: number } | undefined>
  memoryPut(item: { contextId: string; key: string; value: string; expectedVersion?: number }): Promise<{
    version: number
  }>
}

export interface GivePorts {
  clock: () => number
  connections: { get(agentId: string): Promise<AgentConnection | undefined> }
  /** `entryRead.ts`'s `readAgentEntry`, over the access port: called, never changed. */
  readEntry: (record: AgentConnection) => Promise<EntryRead>
  vta: GiveVta
  /** The vault credential's facts (`vault/credentials/get/0.2`); `undefined` when it is not in a format `present` serves. */
  describe: (credentialId: string) => Promise<CredentialFacts | undefined>
  /** 16 bytes from the phone's secure generator, base64url. */
  nonce: () => Promise<string>
  given: GivenCredentialPort
  /** `consentPendingOf(error) !== undefined`. */
  isHeld: (error: unknown) => boolean
  log?: (line: string) => void
}

/** The memory key a credential is written under: `credential/` and its id, percent-encoded so no `/` follows. */
export function credentialKey(credentialId: string): string {
  return `credential/${encodeURIComponent(credentialId)}`
}

/**
 * Whether the give may write into `memoryId` for this agent: one of its bound `memoryContexts`, not still pending, and
 * not its own placeholder context. Never the record's `contexts`, which hold a room's persona context.
 */
export function isGivableMemory(
  record: Pick<AgentConnection, 'memoryContexts' | 'pendingContexts'>,
  memoryId: string
): boolean {
  return (
    record.memoryContexts.includes(memoryId) &&
    !record.pendingContexts.includes(memoryId) &&
    !memoryId.startsWith(AGENT_CONTEXT_PREFIX)
  )
}

/**
 * Ruling 1's narrowed rule, in one place: a subject `present` can give on vta 0.87.2 is a `did:key` (VTI-45 refuses a
 * persona). Whether the VTA holds that key is not known here; one it does not hold is `present`'s `notFound`. The
 * hooks offer only what passes it, and the give applies it again before `present` (step 4a).
 */
export function isGivableSubject(subject: string | undefined): boolean {
  return typeof subject === 'string' && subject.startsWith('did:key:')
}

/** A failure on its way out of the flow: `phase` says which call it came from, for the mapping. */
type Phase = 'read' | 'describe' | 'present' | 'put' | 'local'

const PRESENT_TASK = 'vault/credentials/present'
const PUT_TASK = 'vta/memory/put'
const GET_TASK = 'vault/credentials/get'

/** A refusal's code without its task prefix, when it is `bare` or `<task>:bare`. */
function codeFrom(error: VtiRefusal, task: string): string | undefined {
  const { code } = error
  if (!code.includes(':')) return code
  return code.startsWith(`${task}:`) ? code.slice(task.length + 1) : undefined
}

/** The mapping, or `undefined` for a refusal the brief maps no outcome to. */
function outcomeOf(
  error: unknown,
  phase: Phase,
  isHeld: (error: unknown) => boolean
): { outcome: GiveOutcome; keepIntent: boolean } | undefined {
  if (error instanceof EnvelopePresentationError) return undefined
  if (isHeld(error)) return { outcome: { result: 'heldForApproval' }, keepIntent: true }
  if (!(error instanceof VtiRefusal)) return { outcome: { result: 'unreachable' }, keepIntent: true }
  const spent = (code: Extract<GiveOutcome, { result: 'refused' }>['code']) => ({
    outcome: { result: 'refused' as const, code },
    keepIntent: false,
  })
  if (phase === 'present') {
    const code = codeFrom(error, PRESENT_TASK)
    const known = PRESENT_REFUSALS.find((c) => c === code)
    if (known) return spent(known)
  }
  if (phase === 'put') {
    const code = codeFrom(error, PUT_TASK)
    if (code === 'valueTooLarge') return spent('tooLarge')
    if (code === 'versionConflict') return spent('keyTaken')
  }
  if (phase === 'describe' && codeFrom(error, GET_TASK) === 'notFound') return spent('notFound')
  return undefined
}

/** The `act` as a comparable string: what step 7 compares. */
function actOf(read: EntryRead): string {
  if (read.kind !== 'listed') return read.kind
  const act = read.entry.act
  if (!act) return 'listed:none-read'
  return `listed:${act.stated}:${[...(act.contexts ?? [])].sort().join(',')}`
}

/**
 * A give is ending without a write it can confirm (a refusal, `keyTaken`, a thrown error): any value an earlier attempt
 * put without an answer may be the item now. One that is, is kept as a given record, so the reconcile sees it and a
 * later give recognises it as Keyring's own. Best effort: a read that fails leaves it as it was.
 */
async function keepLanded(ports: GivePorts, intent: GiveIntent): Promise<void> {
  const pending = intent.pending ?? []
  if (pending.length === 0) return
  const { input } = intent
  try {
    const item = await ports.vta.memoryGet({ contextId: input.memoryId, key: pending[0].key })
    const landed = item && pending.find((p) => p.digest === valueDigest(item.value))
    if (!landed) return
    await ports.given.put({
      agentId: input.agentId,
      memoryId: input.memoryId,
      key: landed.key,
      credentialId: input.credentialId,
      name: landed.name,
      givenAt: landed.givenAt,
      ...(landed.validUntil ? { validUntil: landed.validUntil } : {}),
      digest: landed.digest,
    })
  } catch {
    ports.log?.(`credential give: could not check an earlier write of ${input.credentialId} for ${input.agentId}`)
  }
}

/**
 * Give one vault credential to one of an agent's memories. One give of the same agent, memory and credential runs at
 * a time, so two never race each other's read and write or share one intent's lifecycle.
 */
export function giveCredential(ports: GivePorts, input: GiveInput): Promise<GiveOutcome> {
  return withKeyLock(`${GIVEN_RECORD_TYPE}|give|${intentKey(input)}`, () => giveOnce(ports, input))
}

async function giveOnce(ports: GivePorts, input: GiveInput): Promise<GiveOutcome> {
  const record = await ports.connections.get(input.agentId)
  if (!record || record.state !== 'active') return { result: 'refused', code: 'notActive' }
  if (!isGivableMemory(record, input.memoryId)) return { result: 'refused', code: 'notBound' }

  // An intent left by an earlier attempt keeps its pending writes: any of them may have reached the VTA.
  const prior = await ports.given.getIntent(input)
  let intent: GiveIntent = {
    input: { ...input, claims: [...input.claims] },
    startedAt: prior?.startedAt ?? new Date(ports.clock()).toISOString(),
    ...(prior?.pending?.length ? { pending: [...prior.pending] } : {}),
  }
  await ports.given.putIntent(intent)

  let phase: Phase = 'local'
  /** A refusal spends the action: the intent is dropped, once any earlier write that landed is kept. */
  const spend = async (code: Extract<GiveOutcome, { result: 'refused' }>['code']): Promise<GiveOutcome> => {
    phase = 'local'
    await keepLanded(ports, intent)
    await ports.given.deleteIntent(input)
    return { result: 'refused', code }
  }
  try {
    const before = await ports.readEntry(record)

    phase = 'describe'
    const facts = await ports.describe(input.credentialId)
    if (!facts) return await spend('formatUnsupported')
    // VTI-45: `present` refuses a subject that is not a `did:key` `malformedRequest`. The give answers that itself and
    // sends no `present`, so "nothing presents a persona-subject card" holds of the service, not only of the views.
    if (!isGivableSubject(facts.subject)) return await spend('malformedRequest')

    phase = 'local'
    const nonce = await ports.nonce()
    phase = 'present'
    const presented = await ports.vta.presentCredential({
      id: input.credentialId,
      audience: record.agentDid,
      nonce,
      claims: input.claims,
      purpose: input.purpose,
    })

    phase = 'local'
    const givenAt = new Date(ports.clock()).toISOString()
    // Throws EnvelopePresentationError for a presentation it cannot read: spent and thrown (the mapping has no row).
    const built = buildEnvelope({
      credentialId: input.credentialId,
      name: facts.name,
      format: facts.format,
      issuer: facts.issuer,
      presentation: presented.presentation,
      disclosed: presented.disclosed,
      validUntil: facts.validUntil,
      status: facts.status,
      audience: record.agentDid,
      givenAt,
      givenFor: input.purpose,
    })
    if ('tooLarge' in built) return await spend('tooLarge')

    const key = credentialKey(input.credentialId)
    phase = 'read'
    const existing = await ports.vta.memoryGet({ contextId: input.memoryId, key })
    phase = 'local'
    let expectedVersion: number | undefined
    if (existing) {
      const given = await ports.given.get(input.agentId, input.memoryId, key)
      const digest = valueDigest(existing.value)
      const read = readEnvelope(existing.value)
      const own =
        digest === given?.digest ||
        (intent.pending ?? []).some((p) => p.digest === digest) ||
        (read.ok && read.envelope.revoked !== undefined && read.envelope.credentialId === input.credentialId)
      if (!own) return await spend('keyTaken')
      expectedVersion = existing.version
    }

    const digest = valueDigest(built.text)
    const write: PendingWrite = {
      digest,
      key,
      name: facts.name,
      givenAt,
      ...(facts.validUntil ? { validUntil: facts.validUntil } : {}),
    }
    intent = { ...intent, pending: [...(intent.pending ?? []).filter((p) => p.digest !== digest), write] }
    await ports.given.putIntent(intent)
    phase = 'put'
    await ports.vta.memoryPut({ contextId: input.memoryId, key, value: built.text, expectedVersion })

    phase = 'local'
    const after = await ports.readEntry(record)
    if (actOf(after) !== actOf(before))
      ports.log?.(
        `credential give: agent ${record.id}'s act read after the give differs from the one read before; left to the drift reconcile`
      )

    await ports.given.put({
      agentId: input.agentId,
      memoryId: input.memoryId,
      key,
      credentialId: input.credentialId,
      name: facts.name,
      givenAt,
      ...(facts.validUntil ? { validUntil: facts.validUntil } : {}),
      digest,
    })
    await ports.given.deleteIntent(input)
    return { result: 'given', key, storedAs: built.storedAs }
  } catch (error) {
    // A local failure (storage, the nonce, the clock) is not the VTA's: thrown, the intent kept as it is, never read
    // as `unreachable`. A presentation the envelope cannot read is spent and thrown.
    if (phase === 'local' && !(error instanceof EnvelopePresentationError)) throw error
    const mapped = outcomeOf(error, phase, ports.isHeld)
    if (mapped?.keepIntent) return mapped.outcome
    await keepLanded(ports, intent)
    await ports.given.deleteIntent(input)
    if (!mapped) throw error
    return mapped.outcome
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** The last `type` that is not the generic one, as a fallback display name. */
function typeName(type: unknown): string | undefined {
  const types = Array.isArray(type) ? type : [type]
  return [...types].reverse().find((t): t is string => typeof t === 'string' && t !== 'VerifiableCredential')
}

function proofSuites(proof: unknown): string[] {
  return (Array.isArray(proof) ? proof : [proof])
    .map((p) => (isObject(p) ? p.cryptosuite : undefined))
    .filter((s): s is string => typeof s === 'string')
}

/**
 * A credential's facts from a `vault/credentials/get` answer (0.2's `format`, with `credential` or
 * `credentialBase64`): a Data Integrity credential signed `eddsa-jcs-2022`, or an SD-JWT-VC. `undefined` for any other
 * format, which `present` refuses `formatUnsupported` (the brief's fact 3).
 */
export function credentialFactsOf(answer: unknown): CredentialFacts | undefined {
  if (!isObject(answer)) return undefined
  const format = typeof answer.format === 'string' ? answer.format : undefined
  if (format && /sd-jwt/i.test(format)) return sdJwtFacts(answer)
  const credential = credentialOfGet(answer)
  if (!credential) return undefined
  const suites = proofSuites(credential.proof)
  if (suites.length === 0 || suites.some((s) => s !== 'eddsa-jcs-2022')) return undefined
  const issuer = typeof credential.issuer === 'string' ? credential.issuer : (credential.issuer as { id?: unknown })?.id
  if (typeof issuer !== 'string') return undefined
  const validUntil = credential.validUntil ?? credential.expirationDate
  const subject = isObject(credential.credentialSubject) ? credential.credentialSubject.id : undefined
  return {
    name: (typeof credential.name === 'string' ? credential.name : typeName(credential.type)) ?? 'Credential',
    format: 'eddsa-jcs-2022',
    issuer,
    ...(typeof validUntil === 'string' ? { validUntil } : {}),
    ...(isObject(credential.credentialStatus) ? { status: credential.credentialStatus } : {}),
    ...(typeof subject === 'string' ? { subject } : {}),
  }
}

function sdJwtFacts(answer: Record<string, unknown>): CredentialFacts | undefined {
  let compact: string | undefined
  if (typeof answer.credential === 'string') compact = answer.credential
  else if (typeof answer.credentialBase64 === 'string') {
    try {
      compact = TypedArrayEncoder.toUtf8String(TypedArrayEncoder.fromBase64(answer.credentialBase64))
    } catch {
      return undefined
    }
  }
  const jwt = compact?.split('~')[0]
  const body = jwt?.split('.')[1]
  if (!body) return undefined
  let payload: unknown
  try {
    payload = JSON.parse(TypedArrayEncoder.toUtf8String(TypedArrayEncoder.fromBase64Url(body)))
  } catch {
    return undefined
  }
  if (!isObject(payload) || typeof payload.iss !== 'string') return undefined
  const exp = typeof payload.exp === 'number' ? new Date(payload.exp * 1000).toISOString() : undefined
  return {
    name: typeof payload.vct === 'string' ? payload.vct : 'Credential',
    format: 'sd-jwt-vc',
    issuer: payload.iss,
    ...(exp ? { validUntil: exp } : {}),
    ...(isObject(payload.status) ? { status: payload.status } : {}),
    ...(typeof payload.sub === 'string' ? { subject: payload.sub } : {}),
  }
}
