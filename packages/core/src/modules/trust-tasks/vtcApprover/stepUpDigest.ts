/**
 * The digest a community binds a step-up to: which operation, for which challenge.
 *
 * The phone works it out from the operation it is about to show and compares it with the request's `boundTo`, so
 * what the person reads is what their approval allows. Same bytes as `vti_common::task_consent::domain_digest`
 * (VTI 97fda9813, `vti-common/src/task_consent/mod.rs`), checked in the tests against upstream's own fixed values:
 *
 *   SHA-256(domain ‖ u64be(len(type)) ‖ type ‖ u64be(len(JCS(payload))) ‖ JCS(payload) ‖ challenge)
 *
 * as a base58btc multibase multihash. Lengths are in UTF-8 bytes, not in characters.
 *
 * @module trust-tasks/vtcApprover/stepUpDigest
 */
import { MultiBaseEncoder, MultiHashEncoder } from '@credo-ts/core'

import { jcsCanonicalize } from '../documentProof'

/** The VTC's domain tag (`vtc-service/src/acl/bound_step_up.rs` `DIGEST_DOMAIN`). */
const STEP_UP_DOMAIN = 'vtc/step-up/v1\0'

/** A byte length as 8 bytes, the biggest first. No `BigInt`: Hermes' `DataView` need not have the setter for it. */
function u64be(length: number): Uint8Array {
  const out = new Uint8Array(8)
  const view = new DataView(out.buffer)
  view.setUint32(0, Math.floor(length / 0x100000000))
  view.setUint32(4, length >>> 0)
  return out
}

/** The digest of an operation; with `challenge`, the `boundTo` a community puts in its request. */
export function stepUpDigest(type: string, payload: unknown, challenge?: string): string {
  const encoder = new TextEncoder()
  const typeBytes = encoder.encode(type)
  const payloadBytes = encoder.encode(jcsCanonicalize(payload))
  const parts = [
    encoder.encode(STEP_UP_DOMAIN),
    u64be(typeBytes.length),
    typeBytes,
    u64be(payloadBytes.length),
    payloadBytes,
    ...(challenge === undefined ? [] : [encoder.encode(challenge)]),
  ]
  const preimage = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let offset = 0
  for (const part of parts) {
    preimage.set(part, offset)
    offset += part.length
  }
  return MultiBaseEncoder.encode(MultiHashEncoder.encode(preimage, 'sha-256'), 'base58btc')
}
