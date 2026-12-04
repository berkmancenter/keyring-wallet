/**
 * How both screens name a VTA or a granter (bam-4 finding 8): a `did:web` or `did:webvh` by its host; anything else by
 * a fingerprint, the first ten characters of the lowercase base32 (RFC 4648, no padding) of the SHA-256 of the DID's
 * UTF-8 text, as two groups of five joined by a hyphen (`k3f9a-2pq7d`). The terminal prints the same, so a person
 * compares two short strings. Held to `../vectors/fingerprint.json`.
 *
 * Not settled yet: a host longer than 40 characters, which the plan names but does not resolve. It is shown whole.
 *
 * @module connected-agents/pairClaim/fingerprint
 */
import { sha256 } from '@noble/hashes/sha2.js'
import { utf8ToBytes } from '@noble/hashes/utils.js'

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567'

/** RFC 4648 base32, lowercase, no padding. */
function base32(bytes: Uint8Array): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31]
  return out
}

/** The fingerprint of any DID. */
export function didFingerprint(did: string): string {
  const text = base32(sha256(utf8ToBytes(did)))
  return `${text.slice(0, 5)}-${text.slice(5, 10)}`
}

/** What a screen shows for a VTA or granter DID: its host for did:web and did:webvh, else its fingerprint. */
export function shownDidName(did: string): string {
  const web = /^did:(web|webvh):(.+)$/.exec(did)
  if (web) {
    const parts = web[2].split(':')
    const host = web[1] === 'web' ? parts[0] : parts[1]
    if (host) return host
  }
  return didFingerprint(did)
}
