/**
 * Documents this flow may send to a community: signed, checked, and not changed since. Its sender takes no other kind.
 *
 * `markSigned` is for the two places that have just made or checked a proof, and a test holds it to them.
 *
 * @module trust-tasks/vtcApprover/signedDocument
 */
import type { ProofPurpose } from '../documentProof'
import type { ThrowawayKey } from '../module/oobSignIn'

import { holdCount } from './holds'
import { lockCount } from './lockCount'
import { frozen, type MadeAbout } from './outgoing'

declare const signed: unique symbol
export type SignedDocument = Readonly<Record<string, unknown>> & { readonly [signed]: true }

export class NotSigned extends Error {
  constructor() {
    super('a document that is not signed is not sent')
    this.name = 'NotSigned'
  }
}

const SIGNED = new WeakMap<object, MadeAbout>()

/** Mark a document as signed: for a caller that has just checked its one proof. It cannot be changed after. */
export function markSigned(document: Record<string, unknown>, about: MadeAbout): SignedDocument {
  const proof = document.proof as { proofValue?: unknown } | undefined
  if (typeof proof?.proofValue !== 'string' || !proof.proofValue) throw new NotSigned()
  // A copy, so that nothing the caller keeps is frozen under it.
  const copy = frozen(JSON.parse(JSON.stringify(document))) as SignedDocument
  SIGNED.set(copy, { ...about })
  return copy
}

export const aboutSigned = (document: unknown): MadeAbout | undefined =>
  document && typeof document === 'object' ? SIGNED.get(document) : undefined

/** Use a signed document up: it is sent once. False when it already was. */
export const spendSigned = (document: SignedDocument): boolean => SIGNED.delete(document)

/** A document for one community, signed by a key made for one exchange. */
export const signedOnce = (
  key: ThrowawayKey,
  document: Record<string, unknown>,
  purpose: ProofPurpose,
  communityDid: string
) => markSigned(key.sign(document, purpose), { communityDid, locks: lockCount(), holds: holdCount() })
