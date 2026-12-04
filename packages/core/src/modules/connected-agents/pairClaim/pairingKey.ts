/**
 * The phone's pairing key `K_p` (bam-4 finding 6): a fresh `did:key` made for one pairing, never the chat identity, so
 * nothing ties this pairing to any other. One is made per scan; a new scan makes a new one.
 *
 * @module connected-agents/pairClaim/pairingKey
 */
import type { Agent } from '@credo-ts/core'

import { createVtiTemporaryDidKey } from '../../trust-tasks/module/VtiMediatorTransport'

/** Makes a fresh Ed25519 `did:key`; the app passes Askar's ({@link createPairingKey}). */
export type MakeDidKey = (agent: Agent) => Promise<string>

/** A new `K_p` for one pairing. */
export async function createPairingKey(agent: Agent, make: MakeDidKey = createVtiTemporaryDidKey): Promise<string> {
  const did = await make(agent)
  if (!did.startsWith('did:key:')) throw new Error('a pairing key is a did:key')
  return did
}
