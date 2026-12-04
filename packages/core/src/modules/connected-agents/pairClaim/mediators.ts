/**
 * The link's `_m` (bam-5 R10): a registry id or a host, read to the mediator host the phone signs in on and names in its
 * claim (R11). The registry is `../vectors/mediators.json`'s, which both sides share; a test holds this copy to it.
 *
 * @module connected-agents/pairClaim/mediators
 */

/** 1.0's registry: one entry, the wallet mailbox. Adding an id changes the shared vector file too. */
export const MEDIATOR_REGISTRY: Readonly<Record<string, string>> = {
  wm: 'mediator-v2.asml.berkmancenter.org',
}

export type MediatorReading =
  | { kind: 'host'; host: string }
  /** "This code uses a mediator your Keyring doesn't know. Update Keyring." No claim is sent. */
  | { kind: 'unknownId' }
  /** "This code can't be read." No claim is sent. */
  | { kind: 'malformed' }

/** A value with a dot is a host (lowercase letters, digits, hyphens and dots); without one, an id of 1 to 4. */
export function readMediator(m: string): MediatorReading {
  if (m.includes('.')) return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(m) ? { kind: 'host', host: m } : { kind: 'malformed' }
  if (!/^[a-z0-9]{1,4}$/.test(m)) return { kind: 'malformed' }
  const host = MEDIATOR_REGISTRY[m]
  return host ? { kind: 'host', host } : { kind: 'unknownId' }
}
