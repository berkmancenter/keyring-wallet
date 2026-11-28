/**
 * The introduction (§11 Q7, option 3): Keyring's first document to an agent, signed by the entry's granter. These
 * cases sign with a real Ed25519 did:key and verify with Keyring's own proof check, and are cross-checked against the
 * independently generated vectors (`vectors/introduction.json`, version 1): every valid case accepted, every refusal
 * refused for the reason the file names, its two-defect cases pinning the order.
 */
import { readFileSync } from 'fs'
import { join } from 'path'

import { DidKey, TypedArrayEncoder } from '@credo-ts/core'
import { ed25519 } from '@noble/curves/ed25519.js'

import { verifyDocumentProof } from '../../../trust-tasks/documentProof'
import {
  INTRODUCTION_TYPE,
  INTRODUCTION_VERSION,
  IntroductionGranterNotHeld,
  buildIntroduction,
  checkIntroduction,
  granterOf,
  signIntroduction,
  type IntroductionReceiver,
  type IntroductionRefusal,
  type SignedIntroduction,
} from '../introduction'

import { fakeWhoami } from './fixtures/fakeWhoami'

/** An agent that resolves any did:key locally and signs with one Ed25519 key. */
function didKeySigner() {
  const secret = ed25519.utils.randomSecretKey()
  const publicKey = ed25519.getPublicKey(secret)
  const did = `did:key:z${TypedArrayEncoder.toBase58(new Uint8Array([0xed, 0x01, ...publicKey]))}`
  const agent = {
    dids: {
      resolveDidDocument: async (d: string) => DidKey.fromDid(d).didDocument,
      // The phone holds this DID's key: it created it, as it creates its administrator DID.
      getCreatedDids: async ({ did: asked }: { did: string }) => (asked === did ? [{ did }] : []),
    },
    dependencyManager: {
      resolve: () => ({
        sign: async ({ data }: { data: Uint8Array }) => ({ signature: ed25519.sign(data, secret) }),
      }),
    },
  }
  return { did, agent: agent as never }
}

const granter = didKeySigner()
const otherAdmin = didKeySigner()
const chat = didKeySigner()
const agentDid = didKeySigner().did
const verifier = didKeySigner().agent
const FIELDS = {
  ownerPersonaDid: 'did:webvh:QmPersona:example.org:alice',
  mediatorDid: 'did:web:mediator.example.org',
  vtaDid: 'did:webvh:QmVta:example.org:vta',
}
const NOW = new Date('2026-11-20T12:00:00.400Z')

const introduce = (by = granter) =>
  buildIntroduction({ granterDid: by.did, agentDid, chatDid: chat.did, ...FIELDS, now: NOW })

/** Valid only if signed for assertionMethod by `issuer`. */
const signedBy = (doc: SignedIntroduction, issuer: string) =>
  verifyDocumentProof(verifier, doc as never, issuer, { proofPurpose: 'assertionMethod' })

describe('building an introduction', () => {
  it('carries the envelope members and introduces chatDid, the persona, the mediator and the VTA', () => {
    const doc = introduce()
    expect(doc).toEqual({
      type: INTRODUCTION_TYPE,
      id: expect.stringMatching(/^urn:uuid:[0-9a-f-]{36}$/),
      issuer: granter.did,
      recipient: agentDid,
      issuedAt: '2026-11-20T12:00:00Z',
      payload: { version: '1.0', chatDid: chat.did, ...FIELDS },
    })
  })

  it('refuses to be issued by chatDid itself, or to leave out any member', () => {
    expect(() => buildIntroduction({ granterDid: chat.did, agentDid, chatDid: chat.did, ...FIELDS, now: NOW })).toThrow(
      /signed by the granter, not by chatDid/
    )
    for (const name of ['agentDid', 'chatDid', 'ownerPersonaDid', 'mediatorDid', 'vtaDid'] as const)
      expect(() =>
        buildIntroduction({ granterDid: granter.did, agentDid, chatDid: chat.did, ...FIELDS, [name]: ' ', now: NOW })
      ).toThrow(`an introduction needs ${name}`)
  })

  it('CONTROL: a resend keeps the first id', () => {
    const first = introduce()
    expect(
      buildIntroduction({ ...{ granterDid: granter.did, agentDid, chatDid: chat.did, ...FIELDS }, id: first.id }).id
    ).toBe(first.id)
  })
})

describe('signing it as the granter', () => {
  it('is signed by the granter for assertionMethod, and verifies against it', async () => {
    const signed = await signIntroduction(granter.agent, introduce(), granter.did)
    expect(signed.proof).toMatchObject({
      type: 'DataIntegrityProof',
      cryptosuite: 'eddsa-jcs-2022',
      proofPurpose: 'assertionMethod',
    })
    expect(await signedBy(signed, granter.did)).toBe(true)
  })

  it('CONTROL: it does not verify against any other DID, the chat identity included', async () => {
    const signed = await signIntroduction(granter.agent, introduce(), granter.did)
    expect(await signedBy(signed, otherAdmin.did)).toBe(false)
    expect(await signedBy(signed, chat.did)).toBe(false)
  })

  it('an altered payload no longer verifies', async () => {
    const signed = await signIntroduction(granter.agent, introduce(), granter.did)
    const altered = { ...signed, payload: { ...signed.payload, chatDid: otherAdmin.did } }
    expect(await signedBy(altered, granter.did)).toBe(false)
  })

  it('refuses a document whose issuer is not the signer, and a document of another type', async () => {
    await expect(signIntroduction(otherAdmin.agent, introduce(), otherAdmin.did)).rejects.toThrow(
      /names .* as its issuer, not the granter/
    )
    const other = { ...introduce(), type: 'keyring/chat/1.0' } as never
    await expect(signIntroduction(granter.agent, other, granter.did)).rejects.toThrow(/not an introduction/)
  })

  it('a resend is signed afresh and keeps its id', async () => {
    const first = await signIntroduction(granter.agent, introduce(), granter.did)
    const again = await signIntroduction(granter.agent, first, granter.did)
    expect(again.id).toBe(first.id)
    expect(await signedBy(again, granter.did)).toBe(true)
  })
})

describe('the granter, as the agent reads it from auth/whoami (a fake until a VTA serves it)', () => {
  it('is delegatedBy when the entry was written on a granter’s behalf, else createdBy', async () => {
    const delegated = await fakeWhoami({
      did: agentDid,
      createdBy: 'did:example:vta-service',
      delegatedBy: granter.did,
    })()
    expect(granterOf(delegated)).toBe(granter.did)
    const created = await fakeWhoami({ did: agentDid, createdBy: granter.did })()
    expect(granterOf(created)).toBe(granter.did)
  })

  it('CONTROL: an entry that names neither, or only blanks, has no granter', async () => {
    expect(granterOf(await fakeWhoami({ did: agentDid })())).toBeUndefined()
    expect(granterOf({ createdBy: ' ', delegatedBy: '' })).toBeUndefined()
  })

  it('end to end: the introduction verifies against the granter whoami names, and not against the one it does not', async () => {
    const whoami = fakeWhoami({ did: agentDid, createdBy: 'did:example:vta-service', delegatedBy: granter.did })
    const named = granterOf(await whoami()) as string
    const signed = await signIntroduction(granter.agent, introduce(), named)
    expect(signed.issuer).toBe(named)
    expect(await signedBy(signed, named)).toBe(true)
    // Control: createdBy is not the granter here, and the document does not verify against it.
    expect(await signedBy(signed, 'did:example:vta-service')).toBe(false)
  })
})

describe('a granter this phone holds no key for (the VTA itself, on an entry it wrote alone)', () => {
  it('is refused before anything is signed, not left to the key store', async () => {
    const vta = didKeySigner()
    // The phone resolves the VTA's DID but did not create it: no created-DID record, so no key of its own for it.
    const sign = jest.fn()
    const phone = {
      dids: { resolveDidDocument: async (d: string) => DidKey.fromDid(d).didDocument, getCreatedDids: async () => [] },
      dependencyManager: { resolve: () => ({ sign }) },
    } as never
    const granter = granterOf({ createdBy: vta.did }) as string
    const doc = buildIntroduction({ granterDid: granter, agentDid, chatDid: chat.did, ...FIELDS, now: NOW })
    await expect(signIntroduction(phone, doc, granter)).rejects.toBeInstanceOf(IntroductionGranterNotHeld)
    expect(sign).not.toHaveBeenCalled()
  })

  it('CONTROL: the same document is signed once the phone holds the granter, as it does its administrator DID', async () => {
    const signed = await signIntroduction(granter.agent, introduce(), granter.did)
    expect(await signedBy(signed, granter.did)).toBe(true)
  })
})

describe('checkIntroduction: the receiver rules of the shared vectors, as Keyring reads them', () => {
  const receiver = (over: Partial<IntroductionReceiver> = {}): IntroductionReceiver => ({
    did: agentDid,
    granter: granter.did,
    vtaDid: FIELDS.vtaDid,
    now: '2026-11-20T12:01:00Z',
    ...over,
  })
  const signed = async (over: { by?: ReturnType<typeof didKeySigner>; chatDid?: string; at?: Date } = {}) => {
    const by = over.by ?? granter
    return signIntroduction(
      by.agent,
      buildIntroduction({
        granterDid: by.did,
        agentDid,
        chatDid: over.chatDid ?? chat.did,
        ...FIELDS,
        now: over.at ?? NOW,
      }),
      by.did
    )
  }
  const reason = async (doc: unknown, r = receiver()) => {
    const out = await checkIntroduction(verifier, doc, r)
    return out.result === 'accept' ? 'accept' : out.reason
  }

  it('accepts an introduction by the granter, for the agent, on the pinned VTA', async () => {
    expect(await reason(await signed())).toBe('accept')
  })

  it('CONTROL: a newer one with a different chatDid is accepted after the last applied, and replaces it', async () => {
    const newer = await signed({ chatDid: otherAdmin.did, at: new Date('2026-11-20T12:00:30Z') })
    expect(await reason(newer, receiver({ lastIntroduction: '2026-11-20T12:00:00Z' }))).toBe('accept')
  })

  it("refuses each fault with the vectors' reason", async () => {
    const ok = await signed()
    expect(await reason(await signed({ by: otherAdmin }))).toBe('wrong-issuer')
    expect(await reason({ ...ok, payload: { ...ok.payload, mediatorDid: 'did:web:elsewhere.example' } })).toBe('proof')
    expect(await reason(ok, receiver({ did: otherAdmin.did }))).toBe('recipient')
    expect(await reason(ok, receiver({ vtaDid: 'did:webvh:QmOther:example.org:vta' }))).toBe('wrong-vta')
    expect(await reason(ok, receiver({ now: '2026-11-20T11:54:00Z' }))).toBe('future')
    expect(await reason(ok, receiver({ now: '2026-11-28T12:00:01Z' }))).toBe('stale')
    expect(await reason(ok, receiver({ seenIds: [ok.id] }))).toBe('repeated')
    expect(await reason(ok, receiver({ lastIntroduction: '2026-11-20T12:00:00Z' }))).toBe('older-state')
    expect(await reason({ ...ok, payload: { version: '1.0', chatDid: chat.did } })).toBe('malformed')
    expect(await reason({ ...ok, type: 'keyring/chat/1.0' })).toBe('malformed')
  })

  it("CONTROL: each boundary is the vectors': 300 s ahead and 604800 s behind are still accepted", async () => {
    const ok = await signed()
    expect(await reason(ok, receiver({ now: '2026-11-20T11:55:00Z' }))).toBe('accept')
    expect(await reason(ok, receiver({ now: '2026-11-27T12:00:00Z' }))).toBe('accept')
  })
})

describe('the shared vectors (vectors/introduction.json), read by Keyring', () => {
  interface Case {
    name: string
    receiver: IntroductionReceiver
    document: SignedIntroduction
    expect: 'accept' | 'refuse'
    reason?: IntroductionRefusal
  }
  const vectors = JSON.parse(readFileSync(join(__dirname, '..', '..', 'vectors', 'introduction.json'), 'utf8')) as {
    version: number
    rules: Record<string, string>
    valid: Case[]
    refuse: Case[]
  }
  const outcome = async (c: Case) => {
    const out = await checkIntroduction(verifier, c.document, c.receiver)
    return out.result === 'accept' ? 'accept' : out.reason
  }

  it('is the version this reader knows, with the cases it was read for', () => {
    expect(vectors.version).toBe(1)
    // A file cut short would pass the loops below on fewer cases: the counts are part of the check.
    expect(vectors.valid).toHaveLength(4)
    expect(vectors.refuse).toHaveLength(11)
    expect(vectors.rules.order).toMatch(/^the proof first/)
  })

  it.each(vectors.valid.map((c) => [c.name, c] as const))('accepts: %s', async (_name, c) => {
    expect(await outcome(c)).toBe('accept')
  })

  it.each(vectors.refuse.map((c) => [c.name, c] as const))('refuses: %s', async (_name, c) => {
    expect(c.expect).toBe('refuse')
    expect(await outcome(c)).toBe(c.reason)
  })

  it('CONTROL: each refused document, with only the receiver fixed to fit it, is no longer refused for that reason', async () => {
    // The two-defect cases are left out: their second defect (the alteration) still refuses them, as proof.
    const fixable: Partial<Record<IntroductionRefusal, (c: Case) => Partial<IntroductionReceiver>>> = {
      'wrong-issuer': (c) => ({ granter: c.document.issuer }),
      'wrong-vta': (c) => ({ vtaDid: c.document.payload.vtaDid }),
      recipient: (c) => ({ did: c.document.recipient }),
      stale: (c) => ({ now: c.document.issuedAt }),
      future: (c) => ({ now: c.document.issuedAt }),
      repeated: () => ({ seenIds: [] }),
      'older-state': () => ({ lastIntroduction: undefined }),
    }
    let fixed = 0
    for (const c of vectors.refuse) {
      const fit = c.reason && fixable[c.reason]
      if (!fit) continue
      expect(await outcome({ ...c, receiver: { ...c.receiver, ...fit(c) } })).toBe('accept')
      fixed++
    }
    expect(fixed).toBe(8)
  })

  it("Keyring builds the first valid case's document, member for member, before it is signed", () => {
    const [first] = vectors.valid
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { proof: _proof, ...unsigned } = first.document
    const built = buildIntroduction({
      granterDid: first.document.issuer,
      agentDid: first.document.recipient,
      chatDid: first.document.payload.chatDid,
      ownerPersonaDid: first.document.payload.ownerPersonaDid,
      mediatorDid: first.document.payload.mediatorDid,
      vtaDid: first.document.payload.vtaDid,
      id: first.document.id,
      now: new Date(first.document.issuedAt),
    })
    expect(built).toEqual(unsigned)
    expect(built.payload.version).toBe(INTRODUCTION_VERSION)
  })
})
