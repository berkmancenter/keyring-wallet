/**
 * Reading an agent's delegation record (backlog 3, fb-P1f; plan §3.16, step 7.14): whose agent wrote in a room, from
 * the evidence the agent publishes itself.
 *
 * The agent's own name record in a room, its `memberProfile` record (`rooms/_shared/0.3` `MemberProfileRecord`),
 * carries a member `delegation`: the VDC grant and the acceptance of §3.4, as `{ grant, acceptance }`. The plugin
 * writes it (7.15, RM6), at the first room offer and again when the VDC is re-issued, and only where the room's
 * profile lists `delegation` in `recordMembers`. Keyring never writes it.
 *
 * Any reader checks the pair with {@link verifyVdcPair} (`vdc.ts`), with `ownerPersonaDid` set to the grant's
 * `issuer` and `agentDid` set to the record's author: the grant's issuer is the owner's persona, its subject is the
 * author, and the acceptance is signed by the author. On `ok` the owner is the grant's issuer, which the caller
 * resolves to a name the way Keyring resolves any member. A room whose profile does not list `delegation` is
 * `notListed`, and the record is not read.
 *
 * Every check before the proofs only refuses, so nothing is believed unverified. The order: the room's listing, the
 * member, both credentials' shapes, the grant's issuer, its subject, the validity window at `now`, then
 * {@link verifyVdcPair} (the pair's issuers and subjects, its lengths, the digest, and the proofs last). That keeps
 * `vectors/vdc.json`'s `rules.order` (shape, issuer, subject, validity, digest, proofs) for the grant; for the
 * acceptance, the window is judged before its issuer and subject are paired, so a lapsed pair with a wrong acceptance
 * issuer reads `valid-until`. Either way it is refused before any proof.
 *
 * The window reuses `VdcProblem`'s `valid-from` / `valid-until`, which {@link vdcShapeProblem} also gives for a date
 * that does not parse: the brief's `DelegationCheck` has no reason of its own for a lapsed pair, and both are refusals.
 *
 * Pure apart from `verify`, which resolves the two DIDs: no storage and no other network.
 *
 * @module connected-agents/rooms/delegationRecord
 */

import { type SignedVdc, type VdcProblem, type VdcProofVerifier, vdcShapeProblem, verifyVdcPair } from '../vdc'

/** The record member that carries the pair (§3.16). */
export const DELEGATION_MEMBER = 'delegation'

/**
 * The DID method whose document can claim a verified agent name (§3.16 layer 3, "a `did:webvh` author with a verified
 * agent name shows it and a `did:key` shows 'No verified name'"): `did:webvh`, and no other.
 */
export const WEBVH_PREFIX = 'did:webvh:'

/** A DID: `did:<method>:<method-specific id>` (DID Core §3.1, the method name lower-case alphanumerics). */
const DID = /^did:[a-z0-9]+:.+$/

/** An object's own member, never one inherited through its prototype. */
const own = (value: object, key: string): unknown =>
  Object.prototype.hasOwnProperty.call(value, key) ? (value as Record<string, unknown>)[key] : undefined

export type DelegationCheck =
  | { ok: true; ownerDid: string }
  | { ok: false; reason: 'notListed' | 'absent' | 'subjectNotAuthor' | 'issuerNotPersona' | VdcProblem }

/**
 * Verify the delegation an agent's profile record carries (§3.16).
 *
 * - `notListed`: the room's profile does not list `delegation`; `profileBody` is not read.
 * - `absent`: the record carries no `delegation` member.
 * - `subjectNotAuthor`: the grant delegates to another DID than the record's author.
 * - `issuerNotPersona`: the grant's issuer is not a DID, or is the author itself (an agent cannot vouch for itself).
 *   Whether the issuer is a persona is not otherwise knowable from the record; resolving it is the caller's.
 * - `valid-from` / `valid-until`: at `now` the pair is not yet valid, or has lapsed (or `now` is not a number). A copy
 *   stays valid until its `validUntil` (§3.4, "What a verifier sees after Revoke"), and no longer.
 * - any other {@link VdcProblem}: the pair's own refusal, from {@link vdcShapeProblem} or {@link verifyVdcPair}.
 *
 * **What `ok` does not say:** that `ownerDid` is a persona anyone knows. It says the pair is genuine: `ownerDid`
 * signed a grant to the author, and the author accepted it. An agent that controls a second DID can issue itself such a
 * grant. So the caller resolves `ownerDid` to a member the way Keyring resolves any member, and draws "Belongs to
 * <owner>" only with that name, never from `ownerDid` alone.
 */
export async function verifyDelegationRecord(input: {
  profileBody: Record<string, unknown>
  authorDid: string
  roomListsDelegation: boolean
  verify: VdcProofVerifier
  now: number
}): Promise<DelegationCheck> {
  type Reason = Extract<DelegationCheck, { ok: false }>['reason']
  const refuse = (reason: Reason): DelegationCheck => ({ ok: false, reason })

  if (!input.roomListsDelegation) return refuse('notListed')
  const member = own(input.profileBody, DELEGATION_MEMBER)
  if (member === undefined || member === null) return refuse('absent')
  if (typeof member !== 'object' || Array.isArray(member)) return refuse('not-an-object')
  const grant = own(member, 'grant')
  const acceptance = own(member, 'acceptance')

  const grantProblem = vdcShapeProblem(grant, 'grant')
  if (grantProblem) return refuse(grantProblem)
  const acceptanceProblem = vdcShapeProblem(acceptance, 'acceptance')
  if (acceptanceProblem) return refuse(acceptanceProblem)
  const owner = (grant as SignedVdc).issuer
  if (!DID.test(owner) || owner === input.authorDid) return refuse('issuerNotPersona')
  if ((grant as SignedVdc).credentialSubject.id !== input.authorDid) return refuse('subjectNotAuthor')

  // A `now` that is not a number fails closed, as lapsed.
  if (!Number.isFinite(input.now)) return refuse('valid-until')
  const validFrom = Math.max(
    Date.parse((grant as SignedVdc).validFrom),
    Date.parse((acceptance as SignedVdc).validFrom)
  )
  if (input.now < validFrom) return refuse('valid-from')
  if (input.now >= Date.parse((grant as SignedVdc).validUntil)) return refuse('valid-until')

  const pair = await verifyVdcPair({
    grant,
    acceptance,
    ownerPersonaDid: owner,
    agentDid: input.authorDid,
    verify: input.verify,
  })
  return pair.ok ? { ok: true, ownerDid: owner } : refuse(pair.reason)
}
