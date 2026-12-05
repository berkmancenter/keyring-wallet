/**
 * The agent's HCP binding, `keyring/agent/hcp-binding/1.0` (plan §11 Q11; plugin PR #98): the plugin's own vector
 * (`vectors/hcp-binding.json`) read as written. Its valid message is stored on the agent's record as `hcpBinding`;
 * each of its fourteen refusals is refused for its own reason, in the vector's order, and stores nothing; each of its two
 * envelope refusals (`refuseEnvelope`) fails the agent's signature and stores nothing. The envelope's signer and the
 * inner document's signer are each checked with real Ed25519 proofs.
 */
import { createHash } from 'crypto'
import { readFileSync } from 'fs'
import { join } from 'path'

import { type Agent, DidKey, TypedArrayEncoder } from '@credo-ts/core'
import type { DidCommV2PlaintextMessage } from '@credo-ts/didcomm'
import { ed25519 } from '@noble/curves/ed25519.js'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { verifyDocumentProof } from '../../../trust-tasks/documentProof'
import { AgentConnectionStore } from '../../store'
import { agentRecord } from '../../testing/fixtures'
import type { AgentConnection } from '../../types'
import type { AgentChatInbound } from '../carrier'
import { AgentControl, type AgentControlDeps, type ControlReceipt } from '../control'
import { ENVELOPE_TYPE, signEnvelope, type SignedEnvelope, type UnsignedEnvelope } from '../envelope'
import { HCP_BINDING_ORDER, type HcpBindingExpect, readHcpBinding } from '../hcpBinding'
import { MemorySeenIdStore } from '../seenIds'

type Payload = Record<string, unknown>
type Vector = {
  type: string
  dids: { agent: string; hcpClient: string; keyringChat: string; otherHcpClient: string }
  expect: { agent: string; issuedAt: string; vta: string }
  rules: Record<string, string>
  seeds: { note: string }
  valid: { name: string; payload: Payload; envelope: SignedEnvelope }
  refuse: { name: string; payload: Payload; reason: string }[]
  /** Envelopes the plugin made from the valid one by one change each, that the agent's signature no longer covers. */
  refuseEnvelope: { name: string; envelope: SignedEnvelope; reason: 'signature' }[]
}

const VECTOR: Vector = JSON.parse(readFileSync(join(__dirname, '..', '..', 'vectors', 'hcp-binding.json'), 'utf8'))
const { dids } = VECTOR
const logger = { info: () => undefined, debug: () => undefined, warn: () => undefined, error: () => undefined }
/** Five minutes after the vector's messages were made: fresh. */
const NOW = Date.parse('2026-12-04T10:05:00Z')

/** The Ed25519 secret of a vector key: SHA-256 of 'keyring agent-connect vectors hcp-binding 1: <name>' (`seeds`). */
const seedOf = (name: string) =>
  new Uint8Array(createHash('sha256').update(`keyring agent-connect vectors hcp-binding 1: ${name}`, 'utf8').digest())
const didOf = (secret: Uint8Array) =>
  `did:key:z${TypedArrayEncoder.toBase58(new Uint8Array([0xed, 0x01, ...ed25519.getPublicKey(secret)]))}`

/** An agent that resolves any did:key locally and signs with one Ed25519 key, as control.test's. */
function signer(secret: Uint8Array) {
  return {
    did: didOf(secret),
    agent: {
      dids: {
        resolveDidDocument: async (d: string) => DidKey.fromDid(d).didDocument,
        getCreatedDids: async () => [],
      },
      dependencyManager: {
        resolve: () => ({
          sign: async ({ data }: { data: Uint8Array }) => ({ signature: ed25519.sign(data, secret) }),
        }),
      },
      config: { logger },
    },
  }
}

const theAgent = signer(seedOf('agent'))
const asAgent = (a: object) => a as unknown as Agent
/** The real proof check, on an agent that resolves did:key. */
const verify = (document: Payload, controller: string) =>
  verifyDocumentProof(asAgent(theAgent.agent), document, controller, { proofPurpose: 'assertionMethod' })
const EXPECT: HcpBindingExpect = VECTOR.expect

describe('the vector itself', () => {
  it("the agent key is the seed's, so the refusals' envelopes are signed by the paired agent", () => {
    expect(theAgent.did).toBe(dids.agent)
    expect(didOf(seedOf('hcp'))).toBe(dids.hcpClient)
    expect(didOf(seedOf('otherHcp'))).toBe(dids.otherHcpClient)
  })

  it("Keyring's order is the vector's", () => {
    const order = VECTOR.rules.order.split(':')[0].split(', ')
    expect(order).toEqual([...HCP_BINDING_ORDER])
  })

  it('the valid envelope is the type Keyring receives, to its chat identity, from the agent', () => {
    expect(VECTOR.valid.envelope).toMatchObject({
      type: ENVELOPE_TYPE.hcpBinding,
      issuer: dids.agent,
      recipient: dids.keyringChat,
    })
    expect(VECTOR.refuse).toHaveLength(14)
    expect(VECTOR.refuseEnvelope).toHaveLength(2)
  })
})

describe('readHcpBinding, by the vector', () => {
  it('the valid payload reads ok: the agent, its HCP did:key, the VTA and when', async () => {
    expect(await readHcpBinding(VECTOR.valid.payload, EXPECT, verify)).toEqual({
      ok: true,
      binding: { agent: dids.agent, hcpClient: dids.hcpClient, vta: EXPECT.vta, issuedAt: EXPECT.issuedAt },
    })
  })

  it.each(VECTOR.refuse.map((r, i) => [i + 1, r.name, r.reason, r.payload] as const))(
    'refusal %i, %s: %s',
    async (_n, _name, reason, payload) => {
      expect(await readHcpBinding(payload, EXPECT, verify)).toEqual({ ok: false, reason })
    }
  )

  it('CONTROL: a later minor may add a member, which is not read', async () => {
    const payload = { ...VECTOR.valid.payload, version: '1.1', note: 'x' }
    expect(await readHcpBinding(payload, EXPECT, verify)).toMatchObject({ ok: true })
  })

  it('CONTROL: a verifier that throws is a refused countersignature, never ok', async () => {
    const throws = async () => {
      throw new Error('resolver down')
    }
    expect(await readHcpBinding(VECTOR.valid.payload, EXPECT, throws)).toEqual({
      ok: false,
      reason: 'countersignature',
    })
  })
})

/** Keyring's control receiver over a memory store, with the vector's agent paired on the vector's VTA. */
async function setup(over: Partial<AgentConnection> = {}) {
  const agent = asAgent({ ...theAgent.agent, genericRecords: memoryGenericRecords() })
  const store = new AgentConnectionStore(agent)
  // Nothing is sent here: the binding is received only.
  const carrier = {
    send: jest.fn(),
    onMessage: jest.fn(() => () => undefined),
  } as unknown as AgentControlDeps['carrier']
  const control = new AgentControl({
    agent,
    store,
    kms: { createDidKey: jest.fn(async () => dids.keyringChat) },
    carrier,
    seen: new MemorySeenIdStore(),
    now: () => NOW,
  })
  const record = agentRecord({
    id: dids.agent,
    agentDid: dids.agent,
    vtaDid: EXPECT.vta,
    chatDid: dids.keyringChat,
    grantType: 'persistent',
    expiresAt: undefined,
    ...over,
  })
  await store.put(record)
  let n = 0
  /** The agent's envelope around `payload`, signed by `by` (the agent's key by default), as the plugin sends it. */
  const envelopeOf = async (payload: Payload, by = theAgent, issuedAt = EXPECT.issuedAt) => {
    n += 1
    const unsigned: UnsignedEnvelope = {
      type: ENVELOPE_TYPE.hcpBinding,
      id: `urn:uuid:00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
      recipient: dids.keyringChat,
      issuedAt,
      // The payload as the vector writes it, its `version` included.
      payload: { version: '', ...payload },
    }
    return signEnvelope(asAgent(by.agent), unsigned, by.did)
  }
  const receive = async (envelope: SignedEnvelope): Promise<ControlReceipt> => {
    const inbound: AgentChatInbound = {
      chatDid: dids.keyringChat,
      record: await store.get(record.id),
      plaintext: { id: envelope.id, type: envelope.type, body: envelope } as unknown as DidCommV2PlaintextMessage,
    }
    return control.receive(inbound)
  }
  const stored = async () => (await store.get(record.id))?.hcpBinding
  return { store, record, envelopeOf, receive, stored }
}

describe('AgentControl receives the binding', () => {
  it("the vector's valid message, as the plugin signed it, is stored on the agent's record", async () => {
    const t = await setup()
    expect(await t.receive(VECTOR.valid.envelope)).toEqual({ result: 'hcpBinding', agentId: dids.agent })
    expect(await t.stored()).toEqual({ hcpDid: dids.hcpClient, boundAt: '2026-12-04T10:00:00.000Z' })
    // The rest of the record is kept.
    expect(await t.store.get(t.record.id)).toEqual({ ...t.record, hcpBinding: await t.stored() })
  })

  it.each(VECTOR.refuse.map((r, i) => [i + 1, r.name, r.reason, r.payload] as const))(
    'refusal %i, %s (%s): nothing is stored',
    async (_n, _name, reason, payload) => {
      const t = await setup()
      const receipt = await t.receive(await t.envelopeOf(payload))
      if (reason === 'version') {
        // A version that is not 1.<digits> is refused by the envelope's own version rule, before the payload is read.
        expect(receipt).toMatchObject({ result: 'refused' })
      } else {
        expect(receipt).toEqual({ result: 'hcpBindingRefused', agentId: dids.agent, reason })
      }
      expect(await t.stored()).toBeUndefined()
      expect(await t.store.get(t.record.id)).toEqual(t.record)
    }
  )

  it('CONTROL: the same valid payload re-signed by the agent is stored, so each refusal above is its own', async () => {
    const t = await setup()
    expect(await t.receive(await t.envelopeOf(VECTOR.valid.payload))).toMatchObject({ result: 'hcpBinding' })
    expect(await t.stored()).toMatchObject({ hcpDid: dids.hcpClient })
  })

  it.each(VECTOR.refuseEnvelope.map((r, i) => [i + 1, r.name, r.envelope] as const))(
    "envelope refusal %i, %s: the agent's signature fails, and nothing is stored",
    async (_n, _name, envelope) => {
      const t = await setup()
      // Each is the valid envelope with one change, so it reaches the proof check as the valid one does.
      expect(envelope).toMatchObject({
        type: ENVELOPE_TYPE.hcpBinding,
        issuer: dids.agent,
        recipient: dids.keyringChat,
      })
      expect(await t.receive(envelope)).toMatchObject({ result: 'refused', refusal: 'proof' })
      expect(await t.stored()).toBeUndefined()
      expect(await t.store.get(t.record.id)).toEqual(t.record)
    }
  )

  it("the envelope must come from the paired agent's chat key: the valid payload signed by another key is refused", async () => {
    const t = await setup()
    const other = signer(seedOf('otherHcp'))
    const receipt = await t.receive(await t.envelopeOf(VECTOR.valid.payload, other))
    expect(receipt).toMatchObject({ result: 'refused', refusal: 'proof' })
    expect(await t.stored()).toBeUndefined()
  })

  it("the VTA named must be the record's: the valid message to an agent paired on another VTA is refused", async () => {
    const t = await setup({ vtaDid: 'did:webvh:QmOther:vta.example.org' })
    expect(await t.receive(VECTOR.valid.envelope)).toMatchObject({ result: 'hcpBindingRefused', reason: 'vta' })
    expect(await t.stored()).toBeUndefined()
  })

  it('a record that is not active stores nothing (revoked)', async () => {
    const t = await setup({ state: 'revoked' })
    expect(await t.receive(VECTOR.valid.envelope)).toMatchObject({ result: 'hcpBindingRefused', reason: 'notActive' })
    expect(await t.stored()).toBeUndefined()
  })

  it('a newer valid binding replaces it; an older one never does', async () => {
    const t = await setup()
    await t.store.update(t.record.id, (r) => ({
      ...r,
      hcpBinding: { hcpDid: dids.otherHcpClient, boundAt: '2026-12-04T09:00:00.000Z' },
    }))
    expect(await t.receive(VECTOR.valid.envelope)).toMatchObject({ result: 'hcpBinding' })
    expect(await t.stored()).toEqual({ hcpDid: dids.hcpClient, boundAt: '2026-12-04T10:00:00.000Z' })
    // Control: one bound later stands against this one.
    await t.store.update(t.record.id, (r) => ({
      ...r,
      hcpBinding: { hcpDid: dids.otherHcpClient, boundAt: '2026-12-04T10:01:00.000Z' },
    }))
    expect(await t.receive(await t.envelopeOf(VECTOR.valid.payload))).toMatchObject({
      result: 'hcpBindingRefused',
      reason: 'older',
    })
    expect(await t.stored()).toEqual({ hcpDid: dids.otherHcpClient, boundAt: '2026-12-04T10:01:00.000Z' })
  })
})
