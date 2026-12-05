/**
 * The agent's binding of its chat identity to its separate HCP identity (plan §11 Q11; bam-3 §1.1):
 * `keyring/agent/hcp-binding/1.0`, one control message from the agent once it is introduced and has an HCP identity.
 * Its vector is the plugin's (`../vectors/hcp-binding.json`, vta-agent-memory PR #98), read here as written.
 *
 * **Two signatures.** The agent's chat key (`K_a`) signs the envelope (`./envelope.ts` checks it, as for every message
 * from the agent), so it covers the payload. The HCP key signs the document inside: `{ type, agent, hcpClient, vta,
 * issuedAt }`, the agent's chat `did:key`, its HCP `did:key`, the VTA and when it was made, with `type` the binding's
 * own type. A binding is accepted only when both verify, so it is made only by a process that holds both keys.
 *
 * **The payload** is `{ version, agent, hcpClient, vta, issuedAt, hcpProof }`, the document without `type`, and the HCP
 * key's `DataIntegrityProof` (`eddsa-jcs-2022`, `assertionMethod`) over the whole document. {@link readHcpBinding}
 * reads it in the vector's order, one reason each ({@link HCP_BINDING_ORDER}); each check before the last only refuses.
 *
 * Nothing here writes: `./control.ts` stores what it reads on the agent's record.
 *
 * @module connected-agents/chat/hcpBinding
 */
import { ENVELOPE_TYPE } from './envelope'

/** The payload's members at 1.0. A later minor may add members, never lack one. */
const MEMBERS: readonly string[] = ['version', 'agent', 'hcpClient', 'vta', 'issuedAt', 'hcpProof']

/** Why a payload is not a binding, in the vector's order: the first rule it breaks. */
export const HCP_BINDING_ORDER = [
  'version',
  'missing',
  'extraMember',
  'agent',
  'hcpClient',
  'vta',
  'issuedAt',
  'countersignature',
] as const

export type HcpBindingRefusal = (typeof HCP_BINDING_ORDER)[number]

/** A binding as read: the agent's chat identity, its HCP identity, the VTA, and when it was made. */
export type HcpBinding = { agent: string; hcpClient: string; vta: string; issuedAt: string }

export type HcpBindingRead = { ok: true; binding: HcpBinding } | { ok: false; reason: HcpBindingRefusal }

/** What the receiver knows from outside the payload. */
export interface HcpBindingExpect {
  /** The envelope's issuer, checked as the paired agent's chat key: the binding must name it as `agent`. */
  agent: string
  /** The VTA the receiver has the agent paired to (the record's `vtaDid`). */
  vta: string
  /** The envelope's `issuedAt`, as written. */
  issuedAt: string
}

/** Whether `document`'s proof verifies as `controller`'s, for `assertionMethod`. */
export type HcpProofVerifier = (document: Record<string, unknown>, controller: string) => Promise<boolean>

/** An Ed25519 `did:key`: `did:key:z6Mk` and 44 base58btc characters (as the HCP connect link's client VID). */
const ED25519_DID_KEY = /^did:key:z6Mk[1-9A-HJ-NP-Za-km-z]{44}$/

/** `1.<digits>`. */
const VERSION = /^1\.(\d+)$/

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * Read a binding's payload by the vector's rules, in its order:
 *
 * 1. `version`: `1.<digits>`;
 * 2. `missing`: every member of 1.0 is there;
 * 3. `extraMember`: at 1.0, no other member (a later minor may add some, which are not read);
 * 4. `agent`: the envelope's issuer, exactly;
 * 5. `hcpClient`: an Ed25519 `did:key`, not the agent;
 * 6. `vta`: the VTA the agent is paired to;
 * 7. `issuedAt`: the envelope's own, exactly;
 * 8. `countersignature`: `hcpProof` names `hcpClient` itself as its verification method, and then verifies as
 *    `hcpClient` over the document, `type` included. A verifier that throws is a refusal.
 */
export async function readHcpBinding(
  payload: Record<string, unknown>,
  expect: HcpBindingExpect,
  verify: HcpProofVerifier
): Promise<HcpBindingRead> {
  const text = (member: string): string => {
    const value = payload[member]
    return typeof value === 'string' ? value : ''
  }
  const version = VERSION.exec(text('version'))
  if (!version) return { ok: false, reason: 'version' }
  const present = Object.keys(payload)
  if (MEMBERS.some((member) => !present.includes(member))) return { ok: false, reason: 'missing' }
  if (Number(version[1]) === 0 && present.some((member) => !MEMBERS.includes(member))) {
    return { ok: false, reason: 'extraMember' }
  }
  const [agent, hcpClient, vta, issuedAt] = [text('agent'), text('hcpClient'), text('vta'), text('issuedAt')]
  if (agent !== expect.agent) return { ok: false, reason: 'agent' }
  if (!ED25519_DID_KEY.test(hcpClient) || hcpClient === agent) return { ok: false, reason: 'hcpClient' }
  if (!vta || vta !== expect.vta) return { ok: false, reason: 'vta' }
  if (issuedAt !== expect.issuedAt) return { ok: false, reason: 'issuedAt' }
  const proof = payload.hcpProof
  // The proof must name the HCP key itself before it is verified, so verifying resolves no other DID.
  if (!isRecord(proof)) return { ok: false, reason: 'countersignature' }
  const method = proof.verificationMethod
  if (typeof method !== 'string' || !method.startsWith(`${hcpClient}#`))
    return { ok: false, reason: 'countersignature' }
  const document = { type: ENVELOPE_TYPE.hcpBinding, agent, hcpClient, vta, issuedAt, proof }
  const verified = await verify(document, hcpClient).catch(() => false)
  if (!verified) return { ok: false, reason: 'countersignature' }
  return { ok: true, binding: { agent, hcpClient, vta, issuedAt } }
}
