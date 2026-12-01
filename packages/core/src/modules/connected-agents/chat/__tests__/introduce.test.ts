/**
 * Sending the introduction (plan §3.2 step 13, D51). The document is built and signed for real (an Ed25519 did:key
 * stands for the phone's administrator DID) and checked by the receiver's rules as the shared vectors state them
 * (`checkIntroduction`, which `introduction.test.ts` holds to every case of `vectors/introduction.json`). The carrier
 * is a fake that records what it was handed, which is what would go on the wire as the DIDComm message. Every
 * signature made with the administrator's key is counted.
 */
import { readFileSync } from 'fs'
import { join } from 'path'

import { type Agent, DidKey, TypedArrayEncoder } from '@credo-ts/core'
import { ed25519 } from '@noble/curves/ed25519.js'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { AgentConnectionStore } from '../../store'
import { agentRecord, FIXTURE_NOW } from '../../testing/fixtures'
import type { AgentConnection } from '../../types'
import type { AgentChatPlaintext, CarrierResult } from '../carrier'
import type { ChatIdentityKms } from '../chatIdentity'
import {
  INTRODUCTION_LOG_PREFIX,
  INTRODUCTION_SIGNED_AGAIN_AFTER_MS,
  introduce,
  readKeptIntroduction,
  type IntroduceDeps,
  type IntroduceInput,
  type KeptIntroduction,
} from '../introduce'
import { INTRODUCTION_TYPE, checkIntroduction, signIntroduction, type SignedIntroduction } from '../introduction'

const VTA = 'did:webvh:QmVta:vta.example.org'
const MEDIATOR = 'did:peer:2.owners-mediator'
const CHAT_DID = 'did:key:z6MkChatIdentityOfThisPhoneForThisAgent000000001'

/** A did:key whose key the phone holds, as it holds its administrator DID's. */
function heldDid() {
  const secret = ed25519.utils.randomSecretKey()
  const did = `did:key:z${TypedArrayEncoder.toBase58(new Uint8Array([0xed, 0x01, ...ed25519.getPublicKey(secret)]))}`
  return { did, secret }
}

function setup(over: { record?: Partial<AgentConnection>; send?: () => Promise<CarrierResult> } = {}) {
  const granter = heldDid()
  const agentKey = heldDid()
  const held = new Map([[granter.did, granter.secret]])
  let signing: Uint8Array = granter.secret
  /** Every signature made, by the key that made it. */
  const signatures: string[] = []
  const agent = {
    genericRecords: memoryGenericRecords(),
    config: { logger: { info: () => undefined, warn: () => undefined } },
    dids: {
      resolveDidDocument: async (d: string) => DidKey.fromDid(d).didDocument,
      getCreatedDids: async ({ did }: { did: string }) => {
        const secret = held.get(did)
        if (secret) signing = secret
        return secret ? [{ did }] : []
      },
    },
    dependencyManager: {
      resolve: () => ({
        sign: async ({ data }: { data: Uint8Array }) => {
          signatures.push([...held].find(([, secret]) => secret === signing)?.[0] ?? 'unknown')
          return { signature: ed25519.sign(data, signing) }
        },
      }),
    },
  } as unknown as Agent
  const store = new AgentConnectionStore(agent)
  const record = agentRecord({ id: agentKey.did, agentDid: agentKey.did, vtaDid: VTA, ...over.record })
  const sent: { record: AgentConnection; plaintext: AgentChatPlaintext }[] = []
  const clock = { now: FIXTURE_NOW }
  const kms: ChatIdentityKms = { createDidKey: jest.fn(async () => CHAT_DID) }
  const deps: IntroduceDeps = {
    agent,
    store,
    kms,
    carrier: {
      send: jest.fn(async (r: AgentConnection, plaintext: AgentChatPlaintext): Promise<CarrierResult> => {
        sent.push({ record: r, plaintext })
        return over.send ? over.send() : { result: 'sent', id: plaintext.id as string, settled: 'fenced' }
      }),
    },
    now: () => clock.now,
  }
  const asked = { granter: 0, mediator: 0 }
  /** `null` is "none"; a member left out is the phone's own granter, or the owner's mediator. */
  const input = (over: { granter?: string | null; mediator?: string | null } = {}) => ({
    granterDid: async () => {
      asked.granter += 1
      return over.granter === null ? undefined : (over.granter ?? granter.did)
    },
    mediatorDid: async () => {
      asked.mediator += 1
      return over.mediator === null ? undefined : (over.mediator ?? MEDIATOR)
    },
  })
  return {
    agent,
    store,
    record,
    sent,
    clock,
    deps,
    input,
    asked,
    signatures,
    granter: granter.did,
    /** Another DID this phone holds the key of: another administrator DID of its own. */
    holdAnother: () => {
      const other = heldDid()
      held.set(other.did, other.secret)
      return other.did
    },
    ready: () => store.put(record),
    go: (i: IntroduceInput = input()) => introduce(deps, record.id, i),
    /** What is kept on the agent's record. */
    state: async () => (await store.get(record.id))?.introduction as KeptIntroduction | undefined,
    docs: () => sent.map((x) => x.plaintext.body as unknown as SignedIntroduction),
    /** The agent sends something Keyring accepts: the control stamps the record with when. */
    heardAt: (ms: number) =>
      store.update(record.id, (r) => ({ ...r, lastReplyAt: new Date(ms).toISOString() }) as never),
  }
}

let warn: jest.SpyInstance
beforeEach(() => {
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => warn.mockRestore())
const lines = () => warn.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith(INTRODUCTION_LOG_PREFIX))

describe("how the introduction is carried (the plugin's reading at 9cf334713)", () => {
  it("the signed document is the message body, whole; the message has the document's type and its urn:uuid id", async () => {
    const t = setup()
    await t.ready()
    const result = await t.go()
    expect(result).toMatchObject({ result: 'sent' })
    expect(t.sent).toHaveLength(1)
    const { plaintext, record } = t.sent[0]
    const doc = plaintext.body as unknown as SignedIntroduction
    expect(plaintext.type).toBe(INTRODUCTION_TYPE)
    expect(plaintext.type).toBe(doc.type)
    expect(plaintext.id).toBe(doc.id)
    expect(plaintext.id).toMatch(/^urn:uuid:[0-9a-f-]{36}$/)
    expect(result).toMatchObject({ envelopeId: doc.id })
    // Sent to the agent this record is for, through the chat's carrier, and nowhere else.
    expect(record.agentDid).toBe(t.record.agentDid)
    expect(t.deps.carrier.send).toHaveBeenCalledTimes(1)
  })

  it('the agent accepts it by the rules of the shared vectors: signed by the granter, for it, on its VTA, fresh', async () => {
    const t = setup()
    await t.ready()
    await t.go()
    const doc = t.sent[0].plaintext.body
    const receiver = { did: t.record.agentDid, granter: t.granter, vtaDid: VTA, now: new Date(FIXTURE_NOW + 2_000) }
    expect(await checkIntroduction(t.agent, doc, receiver)).toMatchObject({ result: 'accept' })
    // CONTROL: the same document is refused by an agent with another granter, another key, or another VTA.
    expect(await checkIntroduction(t.agent, doc, { ...receiver, granter: heldDid().did })).toMatchObject({
      reason: 'wrong-issuer',
    })
    expect(await checkIntroduction(t.agent, doc, { ...receiver, did: heldDid().did })).toMatchObject({
      reason: 'recipient',
    })
    expect(await checkIntroduction(t.agent, doc, { ...receiver, vtaDid: 'did:webvh:QmOther:x' })).toMatchObject({
      reason: 'wrong-vta',
    })
  })

  it("it names what the plan lists and nothing else, with the members of the vectors' first valid document", async () => {
    const t = setup()
    await t.ready()
    await t.go()
    const [doc] = t.docs()
    const vectors = JSON.parse(readFileSync(join(__dirname, '..', '..', 'vectors', 'introduction.json'), 'utf8')) as {
      valid: { document: SignedIntroduction }[]
    }
    const model = vectors.valid[0].document
    expect(Object.keys(doc).sort()).toEqual(Object.keys(model).sort())
    expect(Object.keys(doc.payload).sort()).toEqual(Object.keys(model.payload).sort())
    expect(doc.payload).toEqual({
      version: '1.0',
      chatDid: CHAT_DID,
      ownerPersonaDid: t.record.ownerPersonaDid,
      mediatorDid: MEDIATOR,
      vtaDid: VTA,
    })
    expect(doc.issuer).toBe(t.granter)
    // The recipient is the record's key: nothing a message or the agent said.
    expect(doc.recipient).toBe(t.record.agentDid)
  })
})

describe('signed once, for a connected agent only', () => {
  it('sent again and again until the agent answers: the same bytes, and one signature in all', async () => {
    const t = setup()
    await t.ready()
    await t.go()
    await t.go()
    t.clock.now += 60 * 60_000
    await t.go()
    expect(t.sent).toHaveLength(3)
    expect(JSON.stringify(t.sent[1].plaintext)).toBe(JSON.stringify(t.sent[0].plaintext))
    expect(JSON.stringify(t.sent[2].plaintext)).toBe(JSON.stringify(t.sent[0].plaintext))
    expect(t.signatures).toEqual([t.granter])
    // The kept document is the one sent, and it still verifies as the agent verifies it.
    expect((await t.state())?.document).toEqual(t.sent[0].plaintext.body)
    const receiver = { did: t.record.agentDid, granter: t.granter, vtaDid: VTA, now: new Date(t.clock.now) }
    expect(await checkIntroduction(t.agent, t.sent[2].plaintext.body, receiver)).toMatchObject({ result: 'accept' })
  })

  const persistent = { grantType: 'persistent' as const, expiresAt: undefined }
  it.each([
    ['pairing', { state: 'pairing' as const }],
    ['a pairing still waited on', { state: 'notFinished' as const, pairingInFlight: { phase: 'awaitingEnrolment' } }],
    ['not finished', { state: 'notFinished' as const }],
    ['being revoked', { state: 'revoking' as const }],
    ['revoked', { state: 'revoked' as const }],
    ['expired', { state: 'expired' as const }],
    [
      'active, and past its expiry',
      { state: 'active' as const, expiresAt: new Date(FIXTURE_NOW - 1000).toISOString() },
    ],
  ])('an agent that is %s is never introduced: nothing signed, nothing sent, nothing asked', async (_what, over) => {
    const t = setup({ record: over })
    await t.ready()
    expect(await t.go()).toEqual({ result: 'notConnected' })
    expect(t.signatures).toEqual([])
    expect(t.sent).toHaveLength(0)
    expect(t.asked).toEqual({ granter: 0, mediator: 0 })
    expect(t.deps.kms.createDidKey).not.toHaveBeenCalled()
  })

  it.each([
    ['connected', persistent],
    ['connected until a time still ahead', {}],
  ])('CONTROL: an agent that is %s is introduced', async (_what, over) => {
    const t = setup({ record: over })
    await t.ready()
    expect(await t.go()).toMatchObject({ result: 'sent' })
    expect(t.signatures).toEqual([t.granter])
  })

  it('checked again at the moment of signing: an agent revoked while the VTA was asked is not signed for', async () => {
    const t = setup()
    await t.ready()
    const input = t.input()
    const whileAsked = {
      ...input,
      granterDid: async () => {
        await t.store.update(t.record.id, (r) => ({ ...r, state: 'revoking' }))
        return input.granterDid()
      },
    }
    expect(await t.go(whileAsked)).toEqual({ result: 'notConnected' })
    expect(t.signatures).toEqual([])
    expect(t.sent).toHaveLength(0)
  })

  it('the same for an agent whose time ran out while the VTA was asked', async () => {
    const t = setup()
    await t.ready()
    const input = t.input()
    const whileAsked = {
      ...input,
      mediatorDid: async () => {
        t.clock.now = Date.parse(t.record.expiresAt as string)
        return input.mediatorDid()
      },
    }
    expect(await t.go(whileAsked)).toEqual({ result: 'notConnected' })
    expect(t.signatures).toEqual([])
    expect(t.sent).toHaveLength(0)
  })

  it('nor for a key the agent no longer uses: its key changed while the VTA was asked, so this try signs nothing', async () => {
    const t = setup()
    await t.ready()
    const input = t.input()
    const whileAsked = {
      ...input,
      granterDid: async () => {
        await t.store.update(t.record.id, (r) => ({ ...r, agentDid: 'did:key:z6MkTheAgentsNewerKey' }))
        return input.granterDid()
      },
    }
    expect(await t.go(whileAsked)).toEqual({ result: 'notConnected' })
    expect(t.signatures).toEqual([])
    expect(t.sent).toHaveLength(0)
    // The next try reads the record afresh and introduces the key it has now.
    expect(await t.go()).toMatchObject({ result: 'sent' })
    expect(t.docs()[0].recipient).toBe('did:key:z6MkTheAgentsNewerKey')
  })

  it('only this document: a caller can pass no document and no type, and the signer refuses any other type', async () => {
    const t = setup()
    await t.ready()
    const smuggled = {
      ...t.input(),
      type: 'keyring/agent/vdc-grant/1.0',
      document: { type: 'anything', payload: { give: 'everything' } },
      body: { type: 'anything' },
      recipient: 'did:key:z6MkSomeoneElse',
    }
    await t.go(smuggled)
    const [doc] = t.docs()
    expect(t.sent[0].plaintext.type).toBe(INTRODUCTION_TYPE)
    expect(doc.type).toBe(INTRODUCTION_TYPE)
    expect(doc.recipient).toBe(t.record.agentDid)
    expect(JSON.stringify(t.sent[0].plaintext)).not.toContain('everything')
    const other = { ...doc, type: 'keyring/agent/vdc-grant/1.0' } as unknown as SignedIntroduction
    await expect(signIntroduction(t.agent, other, t.granter)).rejects.toThrow(/not an introduction/)
    expect(t.signatures).toEqual([t.granter])
  })
})

describe('a new signature only when what the document names has changed, or it nears the age an agent refuses', () => {
  const persistent = { grantType: 'persistent' as const, expiresAt: undefined }
  const NEW_CHAT = 'did:key:z6MkAnotherChatIdentity0000000000000000000002'

  it.each([
    [
      'the chat identity',
      async (t: ReturnType<typeof setup>) =>
        void (await t.store.update(t.record.id, (r) => ({ ...r, chatDid: NEW_CHAT }))),
      (d: SignedIntroduction) => d.payload.chatDid,
    ],
    [
      'the persona',
      async (t: ReturnType<typeof setup>) =>
        void (await t.store.update(t.record.id, (r) => ({ ...r, ownerPersonaDid: 'did:webvh:persona.example:eve' }))),
      (d: SignedIntroduction) => d.payload.ownerPersonaDid,
    ],
    [
      'the VTA',
      async (t: ReturnType<typeof setup>) =>
        void (await t.store.update(t.record.id, (r) => ({ ...r, vtaDid: 'did:webvh:QmOther:vta.example.org' }))),
      (d: SignedIntroduction) => d.payload.vtaDid,
    ],
    [
      "the agent's key",
      async (t: ReturnType<typeof setup>) =>
        void (await t.store.update(t.record.id, (r) => ({ ...r, agentDid: 'did:key:z6MkTheAgentsNewerKey' }))),
      (d: SignedIntroduction) => d.recipient,
    ],
  ])('%s changed: a new document with a new id, signed once more', async (_what, change, member) => {
    const t = setup({ record: persistent })
    await t.ready()
    await t.go()
    await change(t)
    t.clock.now += 60_000
    expect(await t.go()).toMatchObject({ result: 'sent' })
    const [first, second] = t.docs()
    expect(second.id).not.toBe(first.id)
    expect(member(second)).not.toBe(member(first))
    expect(t.signatures).toHaveLength(2)
    // And then that one is the one kept and sent again.
    await t.go()
    expect(t.signatures).toHaveLength(2)
    expect(t.docs()[2]).toEqual(second)
  })

  it('the granter or the mediator changed: the same', async () => {
    const t = setup({ record: persistent })
    await t.ready()
    await t.go()
    const another = t.holdAnother()
    t.clock.now += 60_000
    await t.go(t.input({ granter: another }))
    t.clock.now += 60_000
    await t.go(t.input({ granter: another, mediator: 'did:peer:2.another-mediator' }))
    const docs = t.docs()
    expect(docs.map((d) => d.issuer)).toEqual([t.granter, another, another])
    expect(docs.map((d) => d.payload.mediatorDid)).toEqual([MEDIATOR, MEDIATOR, 'did:peer:2.another-mediator'])
    expect(new Set(docs.map((d) => d.id)).size).toBe(3)
    expect(t.signatures).toEqual([t.granter, another, another])
  })

  it('kept six days: signed afresh, so it is not refused as stale; CONTROL: a millisecond less, the same bytes', async () => {
    const t = setup({ record: persistent })
    await t.ready()
    await t.go()
    t.clock.now = FIXTURE_NOW + INTRODUCTION_SIGNED_AGAIN_AFTER_MS - 1
    await t.go()
    expect(t.signatures).toHaveLength(1)
    expect(t.docs()[1]).toEqual(t.docs()[0])
    t.clock.now = FIXTURE_NOW + INTRODUCTION_SIGNED_AGAIN_AFTER_MS
    await t.go()
    expect(t.signatures).toHaveLength(2)
    const fresh = t.docs()[2]
    expect(fresh.id).not.toBe(t.docs()[0].id)
    const receiver = { did: t.record.agentDid, granter: t.granter, vtaDid: VTA, now: new Date(t.clock.now) }
    expect(await checkIntroduction(t.agent, fresh, receiver)).toMatchObject({ result: 'accept' })
    // The old one would be refused a day later; the limit is the agent's seven days.
    const aDayOn = { ...receiver, now: new Date(FIXTURE_NOW + 7 * 24 * 60 * 60_000 + 1000) }
    expect(await checkIntroduction(t.agent, t.docs()[0], aDayOn)).toMatchObject({ reason: 'stale' })
  })

  it.each([
    ['not a document', 'a string'],
    ['another type', { type: 'keyring/agent/vdc-grant/1.0' }],
    ['no proof', 'noProof'],
    ['a member emptied', 'emptied'],
  ])('a kept document that is %s is not sent: a new one is made', async (_what, spoil) => {
    const t = setup({ record: persistent })
    await t.ready()
    await t.go()
    const good = t.docs()[0]
    expect(readKeptIntroduction(good)).toEqual(good)
    const { proof: _proof, ...noProof } = good
    const spoiled =
      spoil === 'noProof'
        ? noProof
        : spoil === 'emptied'
          ? { ...good, payload: { ...good.payload, vtaDid: '' } }
          : spoil
    expect(readKeptIntroduction(spoiled)).toBeUndefined()
    await t.store.update(t.record.id, (r) => ({
      ...r,
      introduction: { ...r.introduction, document: spoiled as never },
    }))
    await t.go()
    expect(t.signatures).toHaveLength(2)
    expect(
      await checkIntroduction(t.agent, t.docs()[1], {
        did: t.record.agentDid,
        granter: t.granter,
        vtaDid: VTA,
        now: new Date(FIXTURE_NOW),
      })
    ).toMatchObject({ result: 'accept' })
  })
})

describe('what is kept is on the record, and goes when the connection does', () => {
  it('kept before it is sent: a try that stops half way sends the same document next time and signs nothing more', async () => {
    const t = setup()
    await t.ready()
    ;(t.deps.carrier.send as jest.Mock).mockRejectedValueOnce(new Error('the app stopped here'))
    await expect(t.go()).rejects.toThrow('the app stopped here')
    const kept = (await t.state())?.document as { id: string }
    expect(kept.id).toMatch(/^urn:uuid:/)
    await t.go()
    expect(t.sent[0].plaintext.body).toEqual(kept)
    expect(t.signatures).toHaveLength(1)
  })

  it.each(['revoking', 'revoked', 'expired', 'notFinished'] as const)(
    'an agent found %s keeps no document, and is not sent the one it had',
    async (state) => {
      const t = setup()
      await t.ready()
      await t.go()
      expect((await t.state())?.document).toBeDefined()
      await t.store.update(t.record.id, (r) => ({ ...r, state }))
      expect(await t.go()).toEqual({ result: 'notConnected' })
      expect(await t.state()).toBeUndefined()
      expect(t.sent).toHaveLength(1)
      // CONTROL: everything else on the record is as it was.
      const { introduction: _gone, ...rest } = (await t.store.get(t.record.id)) as AgentConnection
      expect(rest).toMatchObject({ id: t.record.id, state, chatDid: CHAT_DID, name: t.record.name })
    }
  )

  it('an agent whose time has run out keeps no document either', async () => {
    const t = setup()
    await t.ready()
    await t.go()
    t.clock.now = Date.parse(t.record.expiresAt as string)
    expect(await t.go()).toEqual({ result: 'notConnected' })
    expect(await t.state()).toBeUndefined()
  })

  it('removed with the record: nothing of it is kept anywhere else', async () => {
    const t = setup()
    await t.ready()
    await t.go()
    await t.store.remove(t.record.id)
    expect(await t.go()).toEqual({ result: 'noRecord' })
    const everything = (t.agent.genericRecords as unknown as { records: unknown[] }).records
    expect(JSON.stringify(everything)).not.toContain('introduction')
    expect(JSON.stringify(everything)).not.toContain('urn:uuid')
    expect(t.sent).toHaveLength(1)
  })
})

describe('when the agent has it', () => {
  it('once the agent has been heard from since the first try, nothing more is sent, and the VTA is not asked', async () => {
    const t = setup()
    await t.ready()
    await t.go()
    await t.heardAt(FIXTURE_NOW + 5_000)
    t.clock.now += 10_000
    const before = { ...t.asked }
    expect(await t.go()).toEqual({ result: 'answered' })
    expect(await t.go()).toEqual({ result: 'answered' })
    expect(t.sent).toHaveLength(1)
    expect(t.asked).toEqual(before)
    expect((await t.state())?.answeredAt).toBe(new Date(FIXTURE_NOW + 10_000).toISOString())
    expect(t.signatures).toHaveLength(1)
    // Once known, it is not worked out or written again: a later try leaves the record as it is.
    const asKnown = await t.store.get(t.record.id)
    t.clock.now += 60 * 60_000
    expect(await t.go()).toEqual({ result: 'answered' })
    expect(await t.store.get(t.record.id)).toEqual(asKnown)
  })

  it('CONTROL: something heard BEFORE the first try proves nothing, and it is sent', async () => {
    const t = setup()
    await t.ready()
    await t.heardAt(FIXTURE_NOW - 60_000)
    expect(await t.go()).toMatchObject({ result: 'sent' })
    expect(await t.go()).toMatchObject({ result: 'sent' })
    expect(t.sent).toHaveLength(2)
  })

  it('another chat identity is another introduction: the old answer does not count for it', async () => {
    const t = setup()
    await t.ready()
    await t.go()
    await t.heardAt(FIXTURE_NOW + 1_000)
    expect(await t.go()).toEqual({ result: 'answered' })
    await t.store.update(t.record.id, (r) => ({
      ...r,
      chatDid: 'did:key:z6MkAnotherChatIdentity0000000000000000000002',
    }))
    t.clock.now += 60_000
    expect(await t.go()).toMatchObject({ result: 'sent' })
    expect(t.docs()[1].payload.chatDid).toBe('did:key:z6MkAnotherChatIdentity0000000000000000000002')
    expect((await t.state())?.answeredAt).toBeUndefined()
  })

  it('a try the carrier did not take is kept by name, and tried again as the same document', async () => {
    const t = setup({ send: async () => ({ result: 'unreachable', reason: 'noMediator' }) })
    await t.ready()
    expect(await t.go()).toMatchObject({ result: 'unreachable', reason: 'noMediator' })
    expect(await t.state()).toMatchObject({ lastOutcome: 'unreachable/noMediator' })
    t.clock.now += 5_000
    await t.go()
    expect(new Set(t.sent.map((s) => s.plaintext.id)).size).toBe(1)
    expect(t.signatures).toHaveLength(1)
  })
})

describe('when nothing is sent, it is for a reason kept by name', () => {
  it.each([
    ['no record of the agent', async () => undefined, undefined, undefined, 'noRecord'],
    ['the entry names no granter', async (t: ReturnType<typeof setup>) => t.ready(), null, undefined, 'noGranter'],
    ['no mediator is known', async (t: ReturnType<typeof setup>) => t.ready(), undefined, null, 'noMediator'],
    [
      'the granter is a DID this phone holds no key for',
      async (t: ReturnType<typeof setup>) => t.ready(),
      heldDid().did,
      undefined,
      'granterNotHeld',
    ],
  ])('%s: nothing signed, nothing sent', async (_what, arrange, granter, mediator, reason) => {
    const t = setup()
    await arrange(t)
    expect(await t.go(t.input({ granter, mediator }))).toEqual({ result: reason })
    expect(t.sent).toHaveLength(0)
    expect(t.signatures).toEqual([])
  })

  it('a reason that stops a try before any document is kept too, and said once, not at every try', async () => {
    const t = setup()
    await t.ready()
    for (let i = 0; i < 3; i++) expect(await t.go(t.input({ granter: null }))).toEqual({ result: 'noGranter' })
    expect(await t.state()).toEqual({ lastOutcome: 'noGranter' })
    expect(lines()).toHaveLength(1)
    // It becomes possible: said again, as a change.
    expect(await t.go()).toMatchObject({ result: 'sent' })
    expect(lines().map((l) => l.replace(`${INTRODUCTION_LOG_PREFIX} `, '').replace(/^to \S+: /, ''))).toEqual([
      'noGranter',
      `signed for ${t.record.agentDid.slice(0, 24)}…`,
      'sent',
    ])
  })

  it('CONTROL: a granter or a mediator that cannot be looked up is the same as none, and nothing throws', async () => {
    const t = setup()
    await t.ready()
    const failing = { ...t.input(), granterDid: async () => Promise.reject(new Error('the VTA did not answer')) }
    expect(await t.go(failing)).toEqual({ result: 'noGranter' })
    const noRoute = { ...t.input(), mediatorDid: async () => Promise.reject(new Error('could not resolve')) }
    expect(await t.go(noRoute)).toEqual({ result: 'noMediator' })
    expect(t.sent).toHaveLength(0)
  })
})

describe('what is said: one line per signature, one per change of outcome, by name', () => {
  const signedLines = () => lines().filter((l) => l.includes(' signed for '))

  it("each signature is one line with the agent's key prefix; a resend of the kept document says nothing", async () => {
    const t = setup({ record: { grantType: 'persistent', expiresAt: undefined } })
    await t.ready()
    await t.go()
    await t.go()
    await t.go()
    expect(signedLines()).toEqual([`${INTRODUCTION_LOG_PREFIX} signed for ${t.record.agentDid.slice(0, 24)}…`])
    t.clock.now += INTRODUCTION_SIGNED_AGAIN_AFTER_MS
    await t.go()
    // As many lines as signatures: a report answers "how many times did this phone sign".
    expect(signedLines()).toHaveLength(2)
    expect(t.signatures).toHaveLength(2)
  })

  it('never a whole DID, an address, the document or its id', async () => {
    const t = setup()
    await t.ready()
    await t.go()
    await t.heardAt(FIXTURE_NOW + 5_000)
    t.clock.now += 10_000
    await t.go()
    await t.go()
    expect(lines().map((l) => l.replace(`${INTRODUCTION_LOG_PREFIX} `, ''))).toEqual([
      `signed for ${t.record.agentDid.slice(0, 24)}…`,
      `to ${t.record.agentDid.slice(0, 24)}…: sent`,
      `to ${t.record.agentDid.slice(0, 24)}…: answered`,
    ])
    for (const line of lines())
      for (const secret of [t.record.agentDid, t.granter, CHAT_DID, MEDIATOR, VTA, 'urn:uuid', 'proof'])
        expect(line).not.toContain(secret)
  })

  it.each([
    [{ result: 'unreachable', reason: 'transport' } as CarrierResult, 'unreachable/transport'],
    [
      { result: 'closedMediator', refused: 'selfGrant', code: 'mediator.lab.example.org' } as CarrierResult,
      'closedMediator/selfGrant',
    ],
    [{ result: 'refused', code: 'did:key:z6MkSomething' } as CarrierResult, 'refused'],
    [{ result: 'paced', retryAt: 1, retryAfterMs: 1 } as CarrierResult, 'paced'],
  ])('a try that came to %j is named %s, without the code a server chose', async (result, name) => {
    const t = setup({ send: async () => result })
    await t.ready()
    await t.go()
    expect((await t.state())?.lastOutcome).toBe(name)
    expect(lines().pop()?.endsWith(`: ${name}`)).toBe(true)
  })
})
