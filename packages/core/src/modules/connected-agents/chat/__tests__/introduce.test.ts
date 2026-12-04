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
import { agentLabel } from '../agentLabel'
import type { AgentChatPlaintext, CarrierResult } from '../carrier'
import type { ChatIdentityKms } from '../chatIdentity'
import {
  INTRODUCTION_LOG_PREFIX,
  INTRODUCTION_SLOW_MS,
  introductionLaunchForTests,
  INTRODUCTION_SENT_AGAIN_FLOOR_MS,
  INTRODUCTION_SIGNED_AGAIN_AFTER_MS,
  INTRODUCTION_SIGNED_AGAIN_FLOOR_MS,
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
  /** What happens while a signature is being made, once: the store changing under it, or the signer failing. */
  const whileSigning: { run?: () => Promise<void> } = {}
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
          const run = whileSigning.run
          whileSigning.run = undefined
          await run?.()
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
  /**
   * `null` is "none"; a member left out is this phone's administrator DID, as the entry's granter and as the DID the
   * phone administers the VTA with, or the owner's mediator.
   */
  const input = (
    over: { granter?: string | null; mediator?: string | null; administrator?: string | null } = {}
  ): IntroduceInput => ({
    administratorDid: over.administrator === null ? undefined : (over.administrator ?? granter.did),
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
    whileSigning,
    granter: granter.did,
    /** Another DID this phone holds the key of: a persona's, or another administrator DID of its own. */
    holdAnother: () => {
      const other = heldDid()
      held.set(other.did, other.secret)
      return other.did
    },
    ready: () => store.put(record),
    go: (i: IntroduceInput = input()) => introduce(deps, record.id, i),
    /** Time passes: past the floor between sends, or by as much as given. */
    later: (ms = INTRODUCTION_SENT_AGAIN_FLOOR_MS) => void (clock.now += ms),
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
  // Each test is its own launch: nothing said yet.
  introductionLaunchForTests()
})
afterEach(() => warn.mockRestore())
/** Every line, whole: what the secrets are checked against. */
const fullLines = () => warn.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith(INTRODUCTION_LOG_PREFIX))
/** The lines without what the record kept before the try (283.9), for the tests about outcomes. */
const lines = () => fullLines().map((l) => l.replace(/ \(kept: [^)]*\)$/, ''))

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

const HOUR = 60 * 60_000
const DAY = 24 * HOUR
const persistent = { grantType: 'persistent' as const, expiresAt: undefined }
const NEWER_KEY = 'did:key:z6MkTheAgentsNewerKey'

describe('signed once, for a connected agent only', () => {
  it('sent again until the agent answers: the same bytes, and one signature in all', async () => {
    const t = setup()
    await t.ready()
    await t.go()
    t.later()
    await t.go()
    t.later(HOUR)
    await t.go()
    expect(t.sent).toHaveLength(3)
    expect(JSON.stringify(t.sent[1].plaintext)).toBe(JSON.stringify(t.sent[0].plaintext))
    expect(JSON.stringify(t.sent[2].plaintext)).toBe(JSON.stringify(t.sent[0].plaintext))
    expect(t.signatures).toEqual([t.granter])
    // The kept document is the one sent, and it still verifies as the agent verifies it.
    expect((await t.state())?.document).toEqual(t.sent[0].plaintext.body)
    const receiver = { did: t.record.agentDid, granter: t.granter, vtaDid: VTA, now: new Date(t.clock.now) }
    expect(await checkIntroduction(t.agent, t.sent[2].plaintext.body, receiver)).toMatchObject({ result: 'accept' })
    // It is sent to the record as stored at that moment, which carries the chat identity.
    expect(t.sent.map((x) => x.record.chatDid)).toEqual([CHAT_DID, CHAT_DID, CHAT_DID])
  })

  it('not sent again within five minutes of a send the carrier took, and nothing is asked; CONTROL: at five, it is', async () => {
    const t = setup()
    await t.ready()
    await t.go()
    const asked = { ...t.asked }
    t.later(INTRODUCTION_SENT_AGAIN_FLOOR_MS - 1)
    expect(await t.go()).toEqual({ result: 'sentRecently' })
    expect(t.sent).toHaveLength(1)
    expect(t.asked).toEqual(asked)
    expect(INTRODUCTION_SENT_AGAIN_FLOOR_MS).toBe(5 * 60_000)
    t.later(1)
    expect(await t.go()).toMatchObject({ result: 'sent' })
    expect(t.sent).toHaveLength(2)
  })

  it('CONTROL: a send the carrier did not take is tried again at once', async () => {
    let take = false
    const t = setup({
      send: async () =>
        take ? { result: 'sent', id: 'x', settled: 'fenced' } : { result: 'unreachable', reason: 'noMediator' },
    })
    await t.ready()
    expect(await t.go()).toMatchObject({ result: 'unreachable' })
    take = true
    expect(await t.go()).toMatchObject({ result: 'sent' })
    expect(t.sent).toHaveLength(2)
    expect(t.signatures).toHaveLength(1)
  })

  it('three tries at once: one signature and one send', async () => {
    const t = setup()
    await t.ready()
    const results = await Promise.all([t.go(), t.go(), t.go()])
    expect(results.map((r) => r.result).sort()).toEqual(['sent', 'sentRecently', 'sentRecently'])
    expect(t.signatures).toHaveLength(1)
    expect(t.sent).toHaveLength(1)
  })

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

describe('only under the key the pairing confirmed: an agent whose key changed waits for the owner', () => {
  it.each([
    ['the reconcile recorded a key it did not witness', { agentDid: NEWER_KEY, keyChanged: true }],
    ['its current key is not its first, with no mark', { agentDid: NEWER_KEY }],
    ['it is marked, though the keys read the same', { keyChanged: true }],
  ])(
    '%s, after it was introduced: nothing more is signed, and the kept document is not sent',
    async (_what, change) => {
      const t = setup({ record: persistent })
      await t.ready()
      await t.go()
      const kept = (await t.state())?.document
      await t.store.update(t.record.id, (r) => ({ ...r, ...change }))
      for (const wait of [HOUR, DAY, 7 * DAY]) {
        t.later(wait)
        expect(await t.go()).toEqual({ result: 'keyChanged' })
      }
      expect(t.signatures).toHaveLength(1)
      expect(t.sent).toHaveLength(1)
      // What was kept is as it was: nothing is addressed to the newer key.
      expect((await t.state())?.document).toEqual(kept)
      expect(JSON.stringify(await t.state())).not.toContain(NEWER_KEY)
      expect(lines().filter((l) => l.endsWith(': keyChanged'))).toHaveLength(1)
    }
  )

  it('never introduced before, and its key has changed: no first signature either', async () => {
    const t = setup({ record: { ...persistent, agentDid: NEWER_KEY, keyChanged: true } })
    await t.ready()
    expect(await t.go()).toEqual({ result: 'keyChanged' })
    expect(t.signatures).toEqual([])
    expect(t.sent).toHaveLength(0)
    expect(t.asked).toEqual({ granter: 0, mediator: 0 })
  })

  it('its key changes while the VTA is asked: this try signs nothing and sends nothing', async () => {
    const t = setup()
    await t.ready()
    const input = t.input()
    const whileAsked = {
      ...input,
      granterDid: async () => {
        await t.store.update(t.record.id, (r) => ({ ...r, agentDid: NEWER_KEY, keyChanged: true }))
        return input.granterDid()
      },
    }
    expect(await t.go(whileAsked)).toEqual({ result: 'keyChanged' })
    expect(t.signatures).toEqual([])
    expect(t.sent).toHaveLength(0)
    expect(await t.go()).toEqual({ result: 'keyChanged' })
  })

  it('CONTROL: the same agent under its first key is introduced', async () => {
    const t = setup({ record: { ...persistent, keyChanged: false } })
    await t.ready()
    expect(await t.go()).toMatchObject({ result: 'sent' })
    expect(t.docs()[0].recipient).toBe(t.record.id)
  })
})

describe('read again at the last moment: what changed while a try was at work', () => {
  /** With a document already kept: the change lands while the granter is being looked up. */
  const duringTheLookup = async (change: (t: ReturnType<typeof setup>) => Promise<unknown>) => {
    const t = setup()
    await t.ready()
    await t.go()
    t.later()
    const input = t.input()
    const result = await t.go({
      ...input,
      granterDid: async () => {
        await change(t)
        return input.granterDid()
      },
    })
    return { t, result }
  }

  it.each([
    [
      'revoked',
      (t: ReturnType<typeof setup>) => t.store.update(t.record.id, (r) => ({ ...r, state: 'revoking' })),
      'notConnected',
    ],
    ['removed', (t: ReturnType<typeof setup>) => t.store.remove(t.record.id), 'noRecord'],
    [
      'out of time',
      async (t: ReturnType<typeof setup>) => void (t.clock.now = Date.parse(t.record.expiresAt as string)),
      'notConnected',
    ],
  ])('the agent is %s while the VTA is asked: the kept document is not sent', async (_what, change, outcome) => {
    const { t, result } = await duringTheLookup(change)
    expect(result).toEqual({ result: outcome })
    expect(t.sent).toHaveLength(1)
    expect(t.signatures).toHaveLength(1)
    // And a record that is still there keeps no document: only when this phone last signed for it.
    // 283.9: and what the try came to, so it is said once, not at every reconcile.
    expect(Object.keys((await t.state()) ?? {})).toEqual(outcome === 'noRecord' ? [] : ['signedAt', 'lastOutcome'])
  })

  it('its chat identity changes while the VTA is asked: the document kept for the old one is not sent', async () => {
    const { t, result } = await duringTheLookup((t) =>
      t.store.update(t.record.id, (r) => ({ ...r, chatDid: 'did:key:z6MkAnotherChatIdentity0000000000000000000002' }))
    )
    expect(result).toEqual({ result: 'chatIdentityChanged' })
    expect(t.sent).toHaveLength(1)
    expect(t.signatures).toHaveLength(1)
  })

  it('CONTROL: nothing changes while the VTA is asked: the kept document is sent', async () => {
    const { t, result } = await duringTheLookup(async () => undefined)
    expect(result).toMatchObject({ result: 'sent' })
    expect(t.sent).toHaveLength(2)
  })

  it.each([
    [
      'revoked',
      (t: ReturnType<typeof setup>) => t.store.update(t.record.id, (r) => ({ ...r, state: 'revoking' })),
      'notConnected',
    ],
    ['removed', (t: ReturnType<typeof setup>) => t.store.remove(t.record.id), 'noRecord'],
    [
      'moved to another key',
      (t: ReturnType<typeof setup>) =>
        t.store.update(t.record.id, (r) => ({ ...r, agentDid: NEWER_KEY, keyChanged: true })),
      'keyChanged',
    ],
  ])(
    'the agent is %s while the signature is made: what was signed is not kept and not sent',
    async (_what, change, outcome) => {
      const t = setup()
      await t.ready()
      t.whileSigning.run = async () => void (await change(t))
      expect(await t.go()).toEqual({ result: outcome })
      expect(t.signatures).toHaveLength(1)
      expect(t.sent).toHaveLength(0)
      expect((await t.state())?.document).toBeUndefined()
    }
  )

  it('the agent is revoked while the VTA is asked, with nothing kept yet: not signed for', async () => {
    const t = setup()
    await t.ready()
    const input = t.input()
    const whileAsked = {
      ...input,
      mediatorDid: async () => {
        await t.store.update(t.record.id, (r) => ({ ...r, state: 'revoking' }))
        return input.mediatorDid()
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
})

describe("signed only as this phone's administrator DID", () => {
  it('the entry was granted by another DID this phone holds (a persona): nothing is signed', async () => {
    const t = setup()
    await t.ready()
    const persona = t.holdAnother()
    expect(await t.go(t.input({ granter: persona }))).toEqual({ result: 'granterNotHeld' })
    expect(t.signatures).toEqual([])
    expect(t.sent).toHaveLength(0)
    // CONTROL: that DID could sign: the phone holds its key. It is the rule that stops it, not a missing key.
    expect(await t.go(t.input({ granter: persona, administrator: persona }))).toMatchObject({ result: 'sent' })
    expect(t.signatures).toEqual([persona])
  })

  it.each([
    ['this phone has no administrator DID for that VTA', { administrator: null }],
    [
      'the administrator DID is one this phone holds no key for',
      { granter: 'did:key:z6MkNotHeldHere', administrator: 'did:key:z6MkNotHeldHere' },
    ],
  ])('%s: nothing is signed', async (_what, over) => {
    const t = setup()
    await t.ready()
    expect(await t.go(t.input(over))).toEqual({ result: 'granterNotHeld' })
    expect(t.signatures).toEqual([])
    expect(t.sent).toHaveLength(0)
  })

  it('a signature that fails is kept by name and said once; the next try signs', async () => {
    const t = setup()
    await t.ready()
    t.whileSigning.run = async () => {
      throw new Error('the key service did not answer')
    }
    expect(await t.go()).toEqual({ result: 'signingFailed' })
    expect(await t.state()).toMatchObject({ lastOutcome: 'signingFailed' })
    expect(lines().map((l) => l.split(': ').pop())).toEqual(['signingFailed'])
    expect(t.sent).toHaveLength(0)
    // The key service may have signed before it failed to answer: it counts as a signature for the hour.
    t.later(HOUR - 1)
    expect(await t.go()).toEqual({ result: 'signedRecently' })
    t.later(1)
    expect(await t.go()).toMatchObject({ result: 'sent' })
  })

  it('a granter refused before any key was used is not a signature: the time of the last one stays as it was', async () => {
    const t = setup({ record: persistent })
    await t.ready()
    await t.go()
    const signedAt = (await t.state())?.signedAt
    t.later(2 * HOUR)
    // The entry now reads as granted by a DID this phone holds no key for.
    const notHeld = { granter: 'did:key:z6MkNotHeldHere', administrator: 'did:key:z6MkNotHeldHere' }
    expect(await t.go(t.input(notHeld))).toEqual({ result: 'granterNotHeld' })
    expect((await t.state())?.signedAt).toBe(signedAt)
    expect(t.signatures).toHaveLength(1)
  })
})

describe('the hour between signatures holds whatever follows a signature', () => {
  it('the signed document cannot be kept: five tries a minute apart make one signature', async () => {
    const t = setup({ record: persistent })
    await t.ready()
    t.whileSigning.run = async () => {
      // The write that follows the signature fails.
      jest.spyOn(t.store, 'update').mockRejectedValueOnce(new Error('the record could not be written'))
    }
    await expect(t.go()).rejects.toThrow('the record could not be written')
    for (let i = 0; i < 4; i++) {
      t.later(60_000)
      expect(await t.go()).toEqual({ result: 'signedRecently' })
    }
    expect(t.signatures).toHaveLength(1)
    expect(t.sent).toHaveLength(0)
    // CONTROL: after the hour it is signed, kept and sent.
    t.later(HOUR)
    expect(await t.go()).toMatchObject({ result: 'sent' })
    expect(t.signatures).toHaveLength(2)
  })

  it('the chat identity changes while the signature is made: nothing is kept or sent, and no second signature within the hour', async () => {
    const t = setup({ record: persistent })
    await t.ready()
    t.whileSigning.run = async () =>
      void (await t.store.update(t.record.id, (r) => ({
        ...r,
        chatDid: 'did:key:z6MkAnotherChatIdentity0000000000000000000002',
      })))
    expect(await t.go()).toEqual({ result: 'chatIdentityChanged' })
    t.later(HOUR - 1)
    expect(await t.go()).toEqual({ result: 'signedRecently' })
    expect(t.signatures).toHaveLength(1)
    expect(t.sent).toHaveLength(0)
    t.later(1)
    expect(await t.go()).toMatchObject({ result: 'sent' })
    expect(t.docs()[0].payload.chatDid).toBe('did:key:z6MkAnotherChatIdentity0000000000000000000002')
  })

  it('a temporary agent runs out and is extended within the hour: not signed for again until the hour is over', async () => {
    const t = setup({ record: { expiresAt: new Date(FIXTURE_NOW + 10 * 60_000).toISOString() } })
    await t.ready()
    await t.go()
    t.later(10 * 60_000)
    expect(await t.go()).toEqual({ result: 'notConnected' })
    // Extend: four more hours.
    await t.store.update(t.record.id, (r) => ({ ...r, expiresAt: new Date(t.clock.now + 4 * HOUR).toISOString() }))
    t.later(60_000)
    expect(await t.go()).toEqual({ result: 'signedRecently' })
    expect(t.signatures).toHaveLength(1)
    t.clock.now = FIXTURE_NOW + HOUR
    expect(await t.go()).toMatchObject({ result: 'sent' })
    expect(t.signatures).toHaveLength(2)
  })

  it('that a signature is about to be made is written before the key is used', async () => {
    const t = setup({ record: persistent })
    await t.ready()
    let before: unknown
    t.whileSigning.run = async () => void (before = (await t.state())?.signedAt)
    await t.go()
    expect(before).toBe(new Date(FIXTURE_NOW).toISOString())
  })
})

describe('what is signed in is checked first', () => {
  it.each([
    'https://mediator.example.org',
    'mediator.example.org',
    'did:',
    'did:web:',
    'did:peer:2.a b',
    ' did:peer:2.x',
  ])('a mediator read as %j is not a DID: nothing is signed', async (mediator) => {
    const t = setup()
    await t.ready()
    expect(await t.go(t.input({ mediator }))).toEqual({ result: 'noMediator' })
    expect(t.signatures).toEqual([])
    expect(t.sent).toHaveLength(0)
  })

  it.each(['did:web:mediator.example.org', 'did:peer:2.Ez6LS.Vz6Mk', 'did:webvh:QmScid:mediator.example.org'])(
    'CONTROL: %s is signed in as it was read',
    async (mediator) => {
      const t = setup()
      await t.ready()
      expect(await t.go(t.input({ mediator }))).toMatchObject({ result: 'sent' })
      expect(t.docs()[0].payload.mediatorDid).toBe(mediator)
    }
  )

  it('the record is removed while its chat identity is being made: no record, and nothing throws', async () => {
    const t = setup()
    await t.ready()
    ;(t.deps.kms.createDidKey as jest.Mock).mockImplementationOnce(async () => {
      await t.store.remove(t.record.id)
      return CHAT_DID
    })
    expect(await t.go()).toEqual({ result: 'noRecord' })
    expect(t.signatures).toEqual([])
    expect(t.sent).toHaveLength(0)
  })
})

describe('a new signature only when what the document names has changed or it has grown old, and never twice within an hour', () => {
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
  ])(
    '%s changed: within the hour nothing is signed or sent; after it, a new document with a new id',
    async (_what, change, member) => {
      const t = setup({ record: persistent })
      await t.ready()
      await t.go()
      await change(t)
      t.later(INTRODUCTION_SIGNED_AGAIN_FLOOR_MS - 1)
      expect(await t.go()).toEqual({ result: 'signedRecently' })
      expect(t.signatures).toHaveLength(1)
      expect(t.sent).toHaveLength(1)
      expect(INTRODUCTION_SIGNED_AGAIN_FLOOR_MS).toBe(60 * 60_000)
      t.later(1)
      expect(await t.go()).toMatchObject({ result: 'sent' })
      const [first, second] = t.docs()
      expect(second.id).not.toBe(first.id)
      expect(member(second)).not.toBe(member(first))
      expect(Date.parse(second.issuedAt)).toBeGreaterThanOrEqual(Date.parse(first.issuedAt) + HOUR)
      expect(t.signatures).toHaveLength(2)
      // And then that one is the one kept and sent again.
      t.later()
      await t.go()
      expect(t.signatures).toHaveLength(2)
      expect(t.docs()[2]).toEqual(second)
    }
  )

  it("the administrator DID changed, and the entry's granter with it: the same", async () => {
    const t = setup({ record: persistent })
    await t.ready()
    await t.go()
    const another = t.holdAnother()
    t.later(HOUR)
    expect(await t.go(t.input({ granter: another, administrator: another }))).toMatchObject({ result: 'sent' })
    expect(t.docs().map((d) => d.issuer)).toEqual([t.granter, another])
    expect(t.signatures).toEqual([t.granter, another])
  })

  it('the mediator is read when a document is signed and not again: an answer that varies signs nothing more', async () => {
    const t = setup({ record: persistent })
    await t.ready()
    for (let i = 0; i < 20; i++) {
      await t.go(t.input({ mediator: i % 2 ? 'did:peer:2.another-mediator' : MEDIATOR }))
      t.later(HOUR)
    }
    expect(t.sent).toHaveLength(20)
    expect(t.signatures).toHaveLength(1)
    expect(t.asked.mediator).toBe(1)
    expect(new Set(t.docs().map((d) => d.payload.mediatorDid))).toEqual(new Set([MEDIATOR]))
  })

  it('a granter that reads differently from one try to the next never brings a second signer', async () => {
    const t = setup({ record: persistent })
    await t.ready()
    const persona = t.holdAnother()
    for (let i = 0; i < 20; i++) {
      await t.go(t.input({ granter: i % 2 ? persona : t.granter }))
      t.later(HOUR)
    }
    expect(t.signatures).toEqual([t.granter])
    expect(t.sent).toHaveLength(10)
  })

  it('kept six days: signed afresh, so it is not refused as stale; CONTROL: a millisecond less, the same bytes', async () => {
    const t = setup({ record: persistent })
    await t.ready()
    await t.go()
    // The limit itself, as a number: an agent refuses a document more than seven days old.
    expect(INTRODUCTION_SIGNED_AGAIN_AFTER_MS).toBe(6 * DAY)
    t.clock.now = FIXTURE_NOW + 6 * DAY
    await t.go()
    expect(t.signatures).toHaveLength(2)
    // CONTROL: a millisecond short of six days, the kept document is sent as it is.
    const c = setup({ record: persistent })
    await c.ready()
    await c.go()
    c.clock.now = FIXTURE_NOW + 6 * DAY - 1
    await c.go()
    expect(c.signatures).toHaveLength(1)
    expect(c.docs()[1]).toEqual(c.docs()[0])
    const fresh = t.docs()[1]
    expect(fresh.id).not.toBe(t.docs()[0].id)
    const receiver = { did: t.record.agentDid, granter: t.granter, vtaDid: VTA, now: new Date(t.clock.now) }
    expect(await checkIntroduction(t.agent, fresh, receiver)).toMatchObject({ result: 'accept' })
    // The old one is still accepted on its last day, and refused once seven days have passed.
    expect(await checkIntroduction(t.agent, t.docs()[0], receiver)).toMatchObject({ result: 'accept' })
    const pastSeven = { ...receiver, now: new Date(FIXTURE_NOW + 7 * DAY + 1000) }
    expect(await checkIntroduction(t.agent, t.docs()[0], pastSeven)).toMatchObject({ reason: 'stale' })
  })

  it('a kept document dated ahead of the clock is not sent; a new one is signed once the hour allows', async () => {
    const t = setup({ record: persistent })
    await t.ready()
    await t.go()
    // The clock was ahead when it was signed, and has been put right: the document is dated a day ahead.
    t.clock.now = FIXTURE_NOW - DAY
    expect(await t.go()).toMatchObject({ result: 'sent' })
    expect(t.signatures).toHaveLength(2)
    expect(Date.parse(t.docs()[1].issuedAt)).toBe(FIXTURE_NOW - DAY)
    // CONTROL: one dated five minutes ahead or less is sent as it is.
    const c = setup({ record: persistent })
    await c.ready()
    await c.go()
    c.clock.now = FIXTURE_NOW - 5 * 60_000 + 1000
    expect(await c.go()).toMatchObject({ result: 'sent' })
    expect(c.signatures).toHaveLength(1)
  })

  it.each([
    ['not a document', 'a string'],
    ['another type', { type: 'keyring/agent/vdc-grant/1.0' }],
    ['no proof', 'noProof'],
    ['a member emptied', 'emptied'],
    ['addressed to another key', 'readdressed'],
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
          : spoil === 'readdressed'
            ? { ...good, recipient: NEWER_KEY }
            : spoil
    // One addressed elsewhere reads as a document; it is the record it is kept on that it does not stand for.
    expect(readKeptIntroduction(spoiled) === undefined).toBe(spoil !== 'readdressed')
    await t.store.update(t.record.id, (r) => ({
      ...r,
      introduction: { ...r.introduction, document: spoiled as never },
    }))
    t.later(HOUR)
    await t.go()
    expect(t.signatures).toHaveLength(2)
    const receiver = { did: t.record.agentDid, granter: t.granter, vtaDid: VTA, now: new Date(t.clock.now) }
    expect(await checkIntroduction(t.agent, t.docs()[1], receiver)).toMatchObject({ result: 'accept' })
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
      t.later()
      expect(await t.go()).toEqual({ result: 'notConnected' })
      // The document is gone; when this phone last signed for the agent stays, and nothing else.
      expect(await t.state()).toEqual({ signedAt: expect.any(String), lastOutcome: 'notConnected' })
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
    expect(await t.state()).toEqual({ signedAt: expect.any(String), lastOutcome: 'notConnected' })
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
    t.later(HOUR)
    expect(await t.go()).toEqual({ result: 'answered' })
    expect(await t.store.get(t.record.id)).toEqual(asKnown)
  })

  it('CONTROL: something heard BEFORE the first try proves nothing, and it is sent', async () => {
    const t = setup()
    await t.ready()
    await t.heardAt(FIXTURE_NOW - 60_000)
    expect(await t.go()).toMatchObject({ result: 'sent' })
    t.later()
    expect(await t.go()).toMatchObject({ result: 'sent' })
    expect(t.sent).toHaveLength(2)
  })

  it('another chat identity is another introduction: an answer to the old one does not count for it, then or later', async () => {
    const t = setup({ record: persistent })
    await t.ready()
    await t.go()
    await t.heardAt(FIXTURE_NOW + 1_000)
    t.later()
    expect(await t.go()).toEqual({ result: 'answered' })
    await t.store.update(t.record.id, (r) => ({
      ...r,
      chatDid: 'did:key:z6MkAnotherChatIdentity0000000000000000000002',
    }))
    t.later(HOUR)
    expect(await t.go()).toMatchObject({ result: 'sent' })
    expect(t.docs()[1].payload.chatDid).toBe('did:key:z6MkAnotherChatIdentity0000000000000000000002')
    expect((await t.state())?.answeredAt).toBeUndefined()
    // The new document's own first send is what an answer is measured from.
    t.later()
    expect(await t.go()).toMatchObject({ result: 'sent' })
    await t.heardAt(t.clock.now)
    t.later()
    expect(await t.go()).toEqual({ result: 'answered' })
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
      "the granter is not this phone's administrator DID",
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
    expect(lines().map((l) => l.replace(`${INTRODUCTION_LOG_PREFIX} `, '').replace(/^to agent \d+: /, ''))).toEqual([
      'noGranter',
      `signed for ${agentLabel(t.record.id)}`,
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

// 283.9: an agent paired again was never introduced, and nothing in the phone's reports said why: 'notConnected',
// 'answered', 'sentRecently', a record gone, a try that never answered and a try that threw all left no line.
describe('every outcome is said, once per change, the silent ones too (283.9)', () => {
  const outcomes = () =>
    lines()
      .filter((l) => !l.includes(' signed for '))
      .map((l) => l.replace(/^.* to agent \d+: /, ''))

  it('an agent that is not connected: said once, and its record written once, not at every reconcile', async () => {
    const t = setup()
    await t.ready()
    await t.store.update(t.record.id, (r) => ({ ...r, state: 'revoked' }) as never)
    const update = jest.spyOn(t.store, 'update')
    for (let i = 0; i < 3; i++) expect(await t.go()).toEqual({ result: 'notConnected' })
    expect(outcomes()).toEqual(['notConnected'])
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('sent, sent recently and answered are each said when they change; the same again says nothing', async () => {
    const t = setup()
    await t.ready()
    await t.go()
    expect(await t.go()).toEqual({ result: 'sentRecently' })
    expect(await t.go()).toEqual({ result: 'sentRecently' })
    await t.heardAt(FIXTURE_NOW + 5_000)
    t.clock.now += 10_000
    expect(await t.go()).toEqual({ result: 'answered' })
    const update = jest.spyOn(t.store, 'update')
    expect(await t.go()).toEqual({ result: 'answered' })
    expect(outcomes()).toEqual(['sent', 'sentRecently', 'answered'])
    // An answered agent is met at every reconcile: nothing is written for it.
    expect(update).not.toHaveBeenCalled()
  })

  it('a record that is gone is said', async () => {
    const t = setup()
    expect(await t.go()).toEqual({ result: 'noRecord' })
    expect(outcomes()).toEqual(['noRecord'])
  })

  it('a try that does not answer says so once a minute in; CONTROL: once it answers, nothing more of it', async () => {
    const t = setup()
    await t.ready()
    jest.useFakeTimers()
    try {
      let release: (did: string) => void = () => undefined
      const granterAnswers = new Promise<string>((resolve) => (release = resolve))
      const going = t.go({ ...t.input(), granterDid: () => granterAnswers })
      jest.advanceTimersByTime(INTRODUCTION_SLOW_MS - 1)
      expect(outcomes()).toEqual([])
      jest.advanceTimersByTime(1)
      expect(outcomes()).toEqual(['stillWorking'])
      jest.useRealTimers()
      release(t.granter)
      expect(await going).toMatchObject({ result: 'sent' })
      expect(outcomes()).toEqual(['stillWorking', 'sent'])
    } finally {
      jest.useRealTimers()
    }
  })

  // 283.9: the one line for agent #2 was likely written in a window no report covered, and never said again.
  it('an outcome the same as before is still said once per launch; within a launch, once', async () => {
    const t = setup()
    await t.ready()
    for (let i = 0; i < 3; i++) await t.go(t.input({ granter: t.holdAnother() }))
    expect(outcomes()).toEqual(['granterNotHeld'])
    // The app starts again: the record still says granterNotHeld, and it is said again, once.
    introductionLaunchForTests()
    for (let i = 0; i < 3; i++) await t.go(t.input({ granter: t.holdAnother() }))
    expect(outcomes()).toEqual(['granterNotHeld', 'granterNotHeld'])
    expect(fullLines().at(-1)).toMatch(/: granterNotHeld \(kept: document no, answered no, last granterNotHeld\)$/)
  })

  it('a record not connected, unchanged, is said once per launch too, and still not written again', async () => {
    const t = setup()
    await t.ready()
    await t.store.update(t.record.id, (r) => ({ ...r, state: 'revoked' }) as never)
    await t.go()
    introductionLaunchForTests()
    const update = jest.spyOn(t.store, 'update')
    await t.go()
    await t.go()
    expect(outcomes()).toEqual(['notConnected', 'notConnected'])
    expect(update).not.toHaveBeenCalled()
  })

  it('each line says what the record kept before the try: a document, an answer, the last outcome', async () => {
    const t = setup()
    await t.ready()
    await t.go()
    await t.go()
    const said = fullLines()
      .filter((l) => !l.includes(' signed for '))
      .map((l) => l.replace(/^.* to agent \d+: /, ''))
    expect(said).toEqual([
      'sent (kept: document no, answered no, last none)',
      'sentRecently (kept: document yes, answered no, last sent)',
    ])
    // Answered, then revoked: the line says it had been answered.
    await t.heardAt(FIXTURE_NOW + 5_000)
    t.clock.now += 10_000
    await t.go()
    await t.store.update(t.record.id, (r) => ({ ...r, state: 'revoked' }) as never)
    await t.go()
    expect(fullLines().at(-1)).toMatch(/: notConnected \(kept: document yes, answered yes, last answered\)$/)
    await t.store.remove(t.record.id)
    await t.go()
    expect(fullLines().at(-1)).toMatch(/: noRecord \(kept: no record\)$/)
  })

  it('CONTROL: a try that ends at once leaves nothing to say a minute later', async () => {
    const t = setup()
    await t.ready()
    jest.useFakeTimers()
    try {
      expect(await t.go()).toMatchObject({ result: 'sent' })
      jest.advanceTimersByTime(INTRODUCTION_SLOW_MS * 2)
      expect(outcomes()).toEqual(['sent'])
    } finally {
      jest.useRealTimers()
    }
  })

  it('a try that throws is said by the error’s name only, and still throws', async () => {
    class CarrierBroke extends Error {
      name = 'CarrierBroke'
    }
    const t = setup({
      send: () => {
        throw new CarrierBroke('the words of a server, never logged')
      },
    })
    await t.ready()
    await expect(t.go()).rejects.toBeInstanceOf(CarrierBroke)
    expect(outcomes()).toEqual(['threw/CarrierBroke'])
    expect(lines().join('\n')).not.toContain('never logged')
  })
})

describe('what is said: one line per signature, one per change of outcome, by name', () => {
  const signedLines = () => lines().filter((l) => l.includes(' signed for '))

  it("each signature is one line with the agent's number; a resend of the kept document says nothing", async () => {
    const t = setup({ record: { grantType: 'persistent', expiresAt: undefined } })
    await t.ready()
    await t.go()
    t.later()
    await t.go()
    t.later()
    await t.go()
    expect(t.sent).toHaveLength(3)
    expect(signedLines()).toEqual([`${INTRODUCTION_LOG_PREFIX} signed for ${agentLabel(t.record.id)}`])
    t.clock.now += INTRODUCTION_SIGNED_AGAIN_AFTER_MS
    await t.go()
    // As many lines as signatures: a report answers "how many times did this phone sign".
    expect(signedLines()).toHaveLength(2)
    expect(t.signatures).toHaveLength(2)
  })

  it('never a DID or a part of one, an address, the document or its id', async () => {
    const t = setup()
    await t.ready()
    await t.go()
    await t.heardAt(FIXTURE_NOW + 5_000)
    t.clock.now += 10_000
    await t.go()
    await t.go()
    expect(lines().map((l) => l.replace(`${INTRODUCTION_LOG_PREFIX} `, ''))).toEqual([
      `signed for ${agentLabel(t.record.id)}`,
      `to ${agentLabel(t.record.id)}: sent`,
      `to ${agentLabel(t.record.id)}: answered`,
    ])
    for (const line of fullLines())
      for (const secret of [t.record.agentDid, t.granter, CHAT_DID, MEDIATOR, VTA, 'did:', 'z6Mk', 'urn:uuid', 'proof'])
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
