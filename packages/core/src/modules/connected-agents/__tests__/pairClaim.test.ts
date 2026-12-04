/**
 * The phone's half of D63 pairing (pairClaim), held to the shared vectors of #1603: the messages it builds, how it reads
 * the agent's verdicts, the number it sends, how it names a DID, and how it reads a link's mediator.
 */
import { readFileSync } from 'fs'
import { join } from 'path'

import { DidKey, TypedArrayEncoder } from '@credo-ts/core'
import { ed25519 } from '@noble/curves/ed25519.js'

import { verifyDocumentProof } from '../../trust-tasks/documentProof'
import { isD63PairingEnabled, setD63PairingEnabled } from '../d63Flag'
import { didFingerprint, shownDidName } from '../pairClaim/fingerprint'
import { MEDIATOR_REGISTRY, readMediator } from '../pairClaim/mediators'
import {
  PAIR_TYPE,
  claimPayload,
  numberPayload,
  readVerdict,
  signPairMessage,
  type PairLink,
  type VerdictReading,
} from '../pairClaim/messages'
import { cleanNumberInput, numberToSend } from '../pairClaim/numberEntry'
import { createPairingKey } from '../pairClaim/pairingKey'

const read = <T>(name: string): T => JSON.parse(readFileSync(join(__dirname, '..', 'vectors', name), 'utf8')) as T

interface Case {
  name: string
  receiver: { did: string; requestId: string; mediator?: string; agent?: string; claimant?: string }
  document: { type: string; issuer: string; payload: Record<string, unknown> }
  expect: 'accept' | 'refuse'
  reason?: string
}

const pairing = read<{
  link: { _id: string; _from: string; _m: string; _n: string }
  valid: Case[]
  refuse: Case[]
  numberEntry: { cases: { typed: string; sent: string | null }[] }
}>('pairing.json')
const fingerprints = read<{ cases: { did: string; shown: string }[] }>('fingerprint.json')
const mediators = read<{
  mediators: Record<string, string>
  links: { _m: string; outcome: string; host?: string }[]
}>('mediators.json')

/** Resolves any did:key locally: all a proof check needs. */
const verifier = { dids: { resolveDidDocument: async (did: string) => DidKey.fromDid(did).didDocument } } as never

const LINK: PairLink = {
  requestId: pairing.link._id,
  agentDid: pairing.link._from,
  mediatorHost: mediators.mediators[pairing.link._m],
}
const isVerdict = (c: Case) => c.document.type.startsWith('keyring/agent/pair-verdict/')

/** What the vectors say the phone makes of each verdict case. */
function expected(c: Case): VerdictReading {
  const p = c.document.payload
  if (c.expect === 'accept') {
    if (p.result === 'waiting') return { kind: 'waiting' }
    if (p.result === 'proceed') return { kind: 'proceed', remainingMs: 210_000 }
    return { kind: 'refused', code: p.code as never }
  }
  if (c.reason === 'unknownVerdict') return { kind: 'unknown' }
  return { kind: 'ignore', why: c.reason as never }
}

describe("reading the agent's verdict (R6, R9), held to vectors/pairing.json", () => {
  const verdicts = [...pairing.valid, ...pairing.refuse].filter(isVerdict)

  it('reads every verdict case the vectors hold', () => {
    expect(verdicts).toHaveLength(18)
  })

  it.each(verdicts.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    const reading = await readVerdict(verifier, c.document, { pairingKey: c.receiver.did, link: LINK })
    expect(reading).toEqual(expected(c))
  })

  it('CONTROL: the same verdict, read for another pairing key, is ignored as not addressed to it', async () => {
    const waiting = pairing.valid.find((c) => isVerdict(c) && c.document.payload.result === 'waiting')!
    const reading = await readVerdict(verifier, waiting.document, { pairingKey: 'did:key:z6MkSomeoneElse', link: LINK })
    expect(reading).toEqual({ kind: 'ignore', why: 'recipient' })
  })

  it.each([
    ['another key from the vectors', () => pairing.refuse.find((c) => isVerdict(c) && c.reason === 'issuer')!.document],
    [
      'a sender naming a did:web',
      () => ({ ...pairing.valid.find((c) => isVerdict(c))!.document, issuer: 'did:web:sender-chose-this.example' }),
    ],
  ])('a verdict from %s is ignored before any DID is resolved', async (_name, doc) => {
    const resolveDidDocument = jest.fn(async (did: string) => DidKey.fromDid(did).didDocument)
    const reading = await readVerdict({ dids: { resolveDidDocument } } as never, doc(), {
      pairingKey: pairing.valid.find((c) => isVerdict(c))!.receiver.did,
      link: LINK,
    })
    expect(reading).toEqual({ kind: 'ignore', why: 'issuer' })
    expect(resolveDidDocument).not.toHaveBeenCalled()
  })

  it("CONTROL: a verdict from the link's _from is checked by that DID", async () => {
    const waiting = pairing.valid.find((c) => isVerdict(c) && c.document.payload.result === 'waiting')!
    const resolveDidDocument = jest.fn(async (did: string) => DidKey.fromDid(did).didDocument)
    const reading = await readVerdict({ dids: { resolveDidDocument } } as never, waiting.document, {
      pairingKey: waiting.receiver.did,
      link: LINK,
    })
    expect(reading).toEqual({ kind: 'waiting' })
    expect(resolveDidDocument.mock.calls.map(([did]) => did)).toEqual(expect.arrayContaining([LINK.agentDid]))
    expect(resolveDidDocument.mock.calls.every(([did]) => did === LINK.agentDid)).toBe(true)
  })

  it.each([
    ['not an object', 'waiting'],
    ['a claim, not a verdict', { type: 'keyring/agent/pair-claim/1.0', payload: {}, proof: {} }],
  ])('%s is ignored', async (_name, doc) => {
    expect(await readVerdict(verifier, doc, { pairingKey: 'did:key:z6Mk', link: LINK })).toEqual({
      kind: 'ignore',
      why: 'schema',
    })
  })
})

describe('the messages the phone builds, held to vectors/pairing.json', () => {
  const claimCase = pairing.valid.find((c) => c.name === "a claim, replyMediator as the link's host")!
  const numberCase = pairing.valid.find(
    (c) => c.name === 'a number: VTA did:webvh, granter did:key, leading zeros kept'
  )!

  it("a claim's payload is exactly the vectors' accepted claim", () => {
    expect(claimPayload(LINK, claimCase.document.issuer)).toEqual(claimCase.document.payload)
  })

  it("a number's payload is exactly the vectors' accepted number", () => {
    const p = numberCase.document.payload
    const built = numberPayload(LINK, numberCase.document.issuer, String(p.number), {
      vtaDid: String(p.vtaDid),
      granterDid: String(p.granterDid),
    })
    expect(built).toEqual(p)
  })

  it.each(['4217', '00421a', '004 217', ''])('a number of %j is never put in a message', (n) => {
    expect(() =>
      numberPayload(LINK, 'did:key:z6Mk', n, { vtaDid: 'did:web:a.example', granterDid: 'did:key:z6Mk' })
    ).toThrow(RangeError)
  })

  it("a claim signed by the phone's pairing key verifies, from K_p to K_t, at its type's version", async () => {
    const secret = ed25519.utils.randomSecretKey()
    const pub = ed25519.getPublicKey(secret)
    const kp = `did:key:z${TypedArrayEncoder.toBase58(new Uint8Array([0xed, 0x01, ...pub]))}`
    const agent = {
      dids: {
        resolveDidDocument: async (d: string) => DidKey.fromDid(d).didDocument,
        getCreatedDids: async ({ did }: { did: string }) => (did === kp ? [{ did }] : []),
      },
      dependencyManager: {
        resolve: () => ({
          sign: async ({ data }: { data: Uint8Array }) => ({ signature: ed25519.sign(data, secret) }),
        }),
      },
    } as never
    const doc = await signPairMessage(
      agent,
      PAIR_TYPE.claim,
      kp,
      LINK,
      claimPayload(LINK, kp),
      new Date('2026-12-04T12:00:00.700Z')
    )
    expect(doc).toMatchObject({
      type: PAIR_TYPE.claim,
      issuer: kp,
      recipient: LINK.agentDid,
      issuedAt: '2026-12-04T12:00:00Z',
    })
    expect(doc.id).toMatch(/^urn:uuid:[0-9a-f-]{36}$/)
    expect(doc.payload.version).toBe('1.0')
    expect(doc.proof).toMatchObject({
      type: 'DataIntegrityProof',
      cryptosuite: 'eddsa-jcs-2022',
      proofPurpose: 'assertionMethod',
    })
    expect(await verifyDocumentProof(agent, doc, kp, { proofPurpose: 'assertionMethod' })).toBe(true)
  })
})

describe('the number the person types (R8), held to vectors/pairing.json', () => {
  it.each(pairing.numberEntry.cases.map((c) => [c.typed, c.sent] as const))('%j is sent as %j', (typed, sent) => {
    expect(numberToSend(typed) ?? null).toBe(sent)
  })

  it('spaces and hyphens come out as the person types; other characters are left for the field to refuse', () => {
    expect(cleanNumberInput('004 2-17')).toBe('004217')
    expect(cleanNumberInput('00421a')).toBe('00421a')
  })
})

describe('naming a VTA or granter (finding 8), held to vectors/fingerprint.json', () => {
  it.each(fingerprints.cases.map((c) => [c.did.slice(0, 40), c] as const))('%s… is shown as recorded', (_d, c) => {
    expect(shownDidName(c.did)).toBe(c.shown)
  })

  it('a did:web is named by its host, not its fingerprint (control)', () => {
    expect(shownDidName('did:web:vta.example.org')).not.toBe(didFingerprint('did:web:vta.example.org'))
  })
})

describe("reading a link's _m (R10), held to vectors/mediators.json", () => {
  it("this phone's registry is the shared one", () => {
    expect(MEDIATOR_REGISTRY).toEqual(mediators.mediators)
  })

  it.each(mediators.links.map((l) => [l._m, l] as const))('_m=%s reads as recorded', (m, l) => {
    const expectedReading =
      l.outcome === 'host'
        ? { kind: 'host', host: l.host }
        : { kind: l.outcome === 'unknownId' ? 'unknownId' : 'malformed' }
    expect(readMediator(m)).toEqual(expectedReading)
  })
})

describe('the pairing key K_p', () => {
  it('is a fresh did:key from the key maker, one per call', async () => {
    let n = 0
    const make = jest.fn(async () => `did:key:z6MkFresh${++n}`)
    expect(await createPairingKey({} as never, make)).toBe('did:key:z6MkFresh1')
    expect(await createPairingKey({} as never, make)).toBe('did:key:z6MkFresh2')
    expect(make).toHaveBeenCalledTimes(2)
  })

  it('CONTROL: anything that is not a did:key is refused', async () => {
    await expect(createPairingKey({} as never, async () => 'did:peer:2.Ez6')).rejects.toThrow('did:key')
  })
})

describe('the D63 switch', () => {
  afterEach(() => setD63PairingEnabled(false))

  it('is off by default, and turns on and off', () => {
    expect(isD63PairingEnabled()).toBe(false)
    setD63PairingEnabled(true)
    expect(isD63PairingEnabled()).toBe(true)
    setD63PairingEnabled(false)
    expect(isD63PairingEnabled()).toBe(false)
  })
})
