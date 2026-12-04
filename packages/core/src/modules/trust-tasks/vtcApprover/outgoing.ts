/**
 * What this flow may put to the person's agent to sign: only documents its own builders made, for one community.
 *
 * `outgoing` is for those builders, and a test holds it to them.
 *
 * @module trust-tasks/vtcApprover/outgoing
 */

import { holdCount } from './holds'
import { lockCount } from './lockCount'

declare const made: unique symbol
export type Outgoing = Readonly<Record<string, unknown>> & { readonly [made]: true }

/** What a document is for, kept beside it: nothing here is read back from what it says. */
export type About = {
  communityDid: string
  /** The identity it is signed as; none for a key made for one exchange. */
  identityDid?: string
  /** When it is no use any more, in milliseconds. */
  expiresAt?: number
  /** The approver key whose statement it carries, and what that was signed for. */
  approver?: { did: string; use: 'stepUp' | 'enrol' }
  /** The agent that signed it as the identity. */
  vtaDid?: string
}

/** What a document is for, and how often the wallet had been locked, and holds started, when it was made. */
export type MadeAbout = About & { locks: number; holds: number }

const ABOUT = new WeakMap<object, MadeAbout>()

export function frozen<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(frozen)
    Object.freeze(value)
  }
  return value
}

/** Mark a document as one of this flow's own. It cannot be changed after. */
export function outgoing(document: Record<string, unknown>, about: About): Outgoing {
  const kept = frozen(JSON.parse(JSON.stringify(document))) as Outgoing
  ABOUT.set(kept, { ...about, locks: lockCount(), holds: holdCount() })
  return kept
}

export const aboutOutgoing = (document: unknown): MadeAbout | undefined =>
  document && typeof document === 'object' ? ABOUT.get(document) : undefined
