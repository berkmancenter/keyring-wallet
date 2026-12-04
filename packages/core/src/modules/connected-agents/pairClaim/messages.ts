/**
 * The phone's half of D63 pairing's three messages (docs/plans/agent-connect-plan/2026-12-01-bam-4.md finding 6;
 * 2026-12-02-bam-5.md R1 to R11): the phone builds and signs `pair-claim` and `pair-number` with its fresh pairing key
 * `K_p`, and reads the agent's `pair-verdict`. Held to the shared vectors in `../vectors/pairing.json`.
 *
 * It builds and reads messages only. Sending them, and signing `K_p` in on the link's mediator first (R4), are not here.
 *
 * @module connected-agents/pairClaim/messages
 */
import type { Agent } from '@credo-ts/core'

import { signDocumentProof, verifyDocumentProof, wireTimestamp } from '../../trust-tasks/documentProof'
import { newEnvelopeId } from '../chat/envelope'

export const PAIR_TYPE = {
  claim: 'keyring/agent/pair-claim/1.0',
  number: 'keyring/agent/pair-number/1.0',
  verdict: 'keyring/agent/pair-verdict/1.0',
} as const

/** What a scanned 0.2 link says about this pairing (bam-4 finding 3). */
export interface PairLink {
  /** `_id`: this pairing's request id. */
  requestId: string
  /** `_from`: the agent's throwaway key `K_t`. */
  agentDid: string
  /** `_m`, read to a host (`readMediator`). */
  mediatorHost: string
}

/** What the phone asserts in its number (finding 6): its VTA and its administrator, as it stores them (R5). */
export interface PhoneIdentity {
  vtaDid: string
  granterDid: string
}

export interface PairDocument extends Record<string, unknown> {
  type: string
  id: string
  issuer: string
  recipient: string
  issuedAt: string
  payload: Record<string, unknown>
}

/** A signed pairing message. */
export interface SignedPairDocument extends PairDocument {
  proof: Record<string, unknown>
}

/** `pair-claim`'s payload: `replyMediator` is the link's mediator host (R11). */
export function claimPayload(link: PairLink, claimant: string): Record<string, unknown> {
  return { version: '1.0', requestId: link.requestId, claimant, replyMediator: link.mediatorHost }
}

/** `pair-number`'s payload: `number` is already six digits (`numberToSend`); the DIDs are sent as stored (R5). */
export function numberPayload(
  link: PairLink,
  claimant: string,
  number: string,
  phone: PhoneIdentity
): Record<string, unknown> {
  if (!/^[0-9]{6}$/.test(number)) throw new RangeError('a pairing number is six digits')
  return {
    version: '1.0',
    requestId: link.requestId,
    agentDid: link.agentDid,
    claimant,
    number,
    vtaDid: phone.vtaDid,
    granterDid: phone.granterDid,
  }
}

/**
 * A claim or a number, signed by `K_p` for `assertionMethod`, addressed to the agent's `K_t`. Pass `id` to sign a
 * resend: R2 sends the identical message again, never a rebuilt one, so the caller keeps the first signed document and
 * resends it as it is.
 */
export async function signPairMessage(
  agent: Agent,
  type: typeof PAIR_TYPE.claim | typeof PAIR_TYPE.number,
  pairingKey: string,
  link: PairLink,
  payload: Record<string, unknown>,
  now: Date = new Date()
): Promise<SignedPairDocument> {
  const document: PairDocument = {
    type,
    id: newEnvelopeId(),
    issuer: pairingKey,
    recipient: link.agentDid,
    // Whole seconds, as the vectors and every verifier that rebuilds an instant write them.
    issuedAt: wireTimestamp(new Date(Math.floor(now.getTime() / 1000) * 1000)),
    payload,
  }
  const signed = await signDocumentProof(agent, document, pairingKey, { proofPurpose: 'assertionMethod' })
  return signed as unknown as SignedPairDocument
}

/** What the phone makes of a `pair-verdict` (R6, R9). */
export type VerdictReading =
  | { kind: 'waiting' }
  /** `remainingMs`: graceEndsAt minus the verdict's issuedAt, both on the agent's clock (R3). */
  | { kind: 'proceed'; remainingMs: number }
  | { kind: 'refused'; code: VerdictCode }
  /** "Could not pair. Try again." (R6). */
  | { kind: 'unknown' }
  /** Not for this pairing, or unreadable: no state change, and the wait goes on (R9). */
  | { kind: 'ignore'; why: 'proof' | 'issuer' | 'recipient' | 'request' | 'schema' }

export const VERDICT_CODES = ['numberMismatch', 'expired', 'claimed', 'pinMismatch'] as const
export type VerdictCode = (typeof VERDICT_CODES)[number]

const VERDICT_MEMBERS = ['version', 'requestId', 'result', 'code', 'graceEndsAt']
const UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The verdict's own form (R6): exactly its members at 1.0, `code` only with refused, `graceEndsAt` only with proceed. */
function verdictSchemaHolds(p: Record<string, unknown>, typeVersion: string): boolean {
  if (p.version !== typeVersion) return false
  if (p.version === '1.0' && Object.keys(p).some((m) => !VERDICT_MEMBERS.includes(m))) return false
  if (typeof p.requestId !== 'string' || typeof p.result !== 'string') return false
  if ('code' in p && p.result !== 'refused') return false
  if ('graceEndsAt' in p !== (p.result === 'proceed')) return false
  if ('graceEndsAt' in p && !(typeof p.graceEndsAt === 'string' && UTC.test(p.graceEndsAt))) return false
  return true
}

/**
 * Read a received `pair-verdict`, in R9's order: that its issuer is the link's `_from` and its proof verifies by that
 * key, that it is addressed to this pairing's `K_p`, that it names this request, then its version and form (R6).
 *
 * The issuer is compared before any proof is checked, so the only DID ever looked up is the link's agent key.
 */
export async function readVerdict(
  agent: Agent,
  doc: unknown,
  expect: { pairingKey: string; link: PairLink }
): Promise<VerdictReading> {
  if (!isRecord(doc) || !isRecord(doc.payload) || !isRecord(doc.proof)) return { kind: 'ignore', why: 'schema' }
  if (typeof doc.type !== 'string' || !doc.type.startsWith('keyring/agent/pair-verdict/'))
    return { kind: 'ignore', why: 'schema' }
  const { type, cryptosuite, proofPurpose } = doc.proof
  if (type !== 'DataIntegrityProof' || cryptosuite !== 'eddsa-jcs-2022' || proofPurpose !== 'assertionMethod')
    return { kind: 'ignore', why: 'proof' }
  if (typeof doc.issuer !== 'string') return { kind: 'ignore', why: 'schema' }
  if (doc.issuer !== expect.link.agentDid) return { kind: 'ignore', why: 'issuer' }
  if (!(await verifyDocumentProof(agent, doc, expect.link.agentDid, { proofPurpose: 'assertionMethod' })))
    return { kind: 'ignore', why: 'proof' }
  if (doc.recipient !== expect.pairingKey) return { kind: 'ignore', why: 'recipient' }
  const p = doc.payload
  if (p.requestId !== expect.link.requestId) return { kind: 'ignore', why: 'request' }
  const typeVersion = doc.type.slice(doc.type.lastIndexOf('/') + 1)
  // Another major is a verdict this phone can't read (R6).
  if (!typeVersion.startsWith('1.')) return { kind: 'unknown' }
  if (!verdictSchemaHolds(p, typeVersion)) return { kind: 'ignore', why: 'schema' }
  if (p.result === 'waiting') return { kind: 'waiting' }
  if (p.result === 'proceed') {
    const remainingMs = Date.parse(p.graceEndsAt as string) - Date.parse(String(doc.issuedAt))
    return Number.isFinite(remainingMs) && remainingMs > 0 ? { kind: 'proceed', remainingMs } : { kind: 'unknown' }
  }
  if (p.result === 'refused' && (VERDICT_CODES as readonly string[]).includes(p.code as string))
    return { kind: 'refused', code: p.code as VerdictCode }
  return { kind: 'unknown' }
}
