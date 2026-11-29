/**
 * The give flow (step 7.23, the brief's K23-c). The fake VTA answers as the lab measured on vta 0.87.2, `bf35b6787`
 * (the brief's K23-0 results): `present` keys its answer on the credential's subject, so a `did:key` subject the VTA
 * holds presents and a persona subject is refused `malformedRequest`, "consent dataSubject not a did:key" (VTI-45);
 * a Data Integrity credential with one claim named is `wouldOverDisclose { undisclosed: [...] }`. No fake here says
 * yes to a persona-subject credential.
 */
import { sha256 } from '@noble/hashes/sha2.js'
import { utf8ToBytes } from '@noble/hashes/utils.js'

import { VtiRefusal } from '../../../trust-tasks/module/vtiAgent'
import type { EntryRead } from '../../entryRead'
import { agentRecord, FIXTURE_NOW } from '../../testing/fixtures'
import type { AgentConnection } from '../../types'
import { envelopeText, markRevoked, readEnvelope, type CredentialEnvelope } from '../envelope'
import {
  credentialFactsOf,
  credentialKey,
  giveCredential,
  PRESENT_REFUSALS,
  type CredentialFacts,
  type GivePorts,
} from '../give'
import {
  intentKey,
  valueDigest,
  type GiveInput,
  type GiveIntent,
  type GivenCredential,
  type GivenCredentialPort,
} from '../givenStore'

jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))

const ISSUER = 'did:webvh:issuer.example:community'
const MEMORY = 'keyring-memory-educat1on'
const PERSONA_CONTEXT = 'keyring'
const PRESENT = 'vault/credentials/present'

type VaultCredential = {
  id: string
  subject: string
  format: 'eddsa-jcs-2022' | 'sd-jwt-vc'
  claims: Record<string, unknown>
  validUntil?: string
}

const HELD_DI: VaultCredential = {
  id: 'urn:uuid:membership-held',
  subject: 'did:key:z6MkSubjectTheVtaHolds',
  format: 'eddsa-jcs-2022',
  claims: { givenName: 'Ada', memberOf: 'Example Community' },
  validUntil: '2027-11-26T12:00:00.000Z',
}
const HELD_SD: VaultCredential = {
  id: 'urn:uuid:pass/with/slashes',
  subject: 'did:key:z6MkSdJwtSubject',
  format: 'sd-jwt-vc',
  claims: { givenName: 'Ada', memberOf: 'Example Community', birthYear: 1815 },
}
const PERSONA_CARD: VaultCredential = {
  id: 'urn:uuid:community-card',
  subject: 'did:webvh:persona.example:ada',
  format: 'eddsa-jcs-2022',
  claims: { givenName: 'Ada', memberOf: 'Example Community' },
}

const b64 = (text: string) => Buffer.from(text).toString('base64url')

/** An SD-JWT-VC presentation disclosing only `named` (each claim a top-level disclosure). */
function sdJwtPresentation(credential: VaultCredential, named: readonly string[], audience: string, nonce: string) {
  const disclosures = Object.entries(credential.claims).map(([name, value]) => ({
    name,
    text: b64(JSON.stringify([`salt-${name}`, name, value])),
  }))
  const digest = (d: string) => Buffer.from(sha256(utf8ToBytes(d))).toString('base64url')
  const payload = { iss: ISSUER, vct: 'Example pass', _sd_alg: 'sha-256', _sd: disclosures.map((d) => digest(d.text)) }
  const jwt = `${b64('{"alg":"EdDSA"}')}.${b64(JSON.stringify(payload))}.c2ln`
  const shown = disclosures.filter((d) => named.includes(d.name)).map((d) => d.text)
  const kb = `${b64('{"alg":"EdDSA","typ":"kb+jwt"}')}.${b64(JSON.stringify({ aud: audience, nonce }))}.c2ln`
  return `${jwt}~${shown.join('~')}~${kb}`
}

/** The VTA as the lab measured it: a vault, and one memory store keyed by context and key. */
function labVta(vault: VaultCredential[]) {
  const memory = new Map<string, { value: string; version: number }>()
  const calls: { method: string; args: Record<string, unknown> }[] = []
  const nonces: string[] = []
  /** `put`: the write lands and its answer is lost. `putUnlanded`: the put is lost before it is written. */
  const failNext: Partial<Record<'present' | 'get' | 'put' | 'putUnlanded', unknown>> = {}
  const take = (method: 'present' | 'get' | 'put' | 'putUnlanded') => {
    const error = failNext[method]
    delete failNext[method]
    if (error) throw error
  }
  const vta: GivePorts['vta'] = {
    async presentCredential(request) {
      calls.push({ method: 'present', args: { ...request } })
      nonces.push(request.nonce)
      take('present')
      const credential = vault.find((c) => c.id === request.id)
      if (!credential) throw new VtiRefusal(`${PRESENT}:notFound`, 'no such credential')
      // The vault's consent proof check decodes the subject as a did:key only (vta-vault consent.rs:272).
      if (!credential.subject.startsWith('did:key:'))
        throw new VtiRefusal(`${PRESENT}:malformedRequest`, 'consent dataSubject not a did:key')
      const notHeld = request.claims.filter((c) => !(c in credential.claims))
      if (notHeld.length) throw new VtiRefusal(`${PRESENT}:claimNotHeld`, 'not held', { claims: notHeld })
      if (credential.format === 'sd-jwt-vc')
        return {
          presentation: sdJwtPresentation(credential, request.claims, request.audience, request.nonce),
          disclosed: [...request.claims],
        }
      const undisclosed = Object.keys(credential.claims).filter((c) => !request.claims.includes(c))
      if (undisclosed.length) throw new VtiRefusal(`${PRESENT}:wouldOverDisclose`, 'over', { undisclosed })
      return {
        presentation: {
          type: ['VerifiablePresentation'],
          verifiableCredential: [
            { issuer: ISSUER, credentialSubject: { id: credential.subject, ...credential.claims } },
          ],
          proof: { domain: request.audience, challenge: request.nonce },
        },
        disclosed: Object.keys(credential.claims),
      }
    },
    async memoryGet(item) {
      calls.push({ method: 'get', args: { ...item } })
      take('get')
      return memory.get(`${item.contextId}|${item.key}`)
    },
    async memoryPut(item) {
      calls.push({ method: 'put', args: { ...item } })
      take('putUnlanded')
      const at = `${item.contextId}|${item.key}`
      const current = memory.get(at)
      if (item.expectedVersion === undefined ? current : current?.version !== item.expectedVersion)
        throw new VtiRefusal('vta/memory/put:versionConflict', 'conflict', { reason: 'versionMismatch' })
      const version = (current?.version ?? 0) + 1
      memory.set(at, { value: item.value, version })
      take('put')
      return { version }
    },
  }
  return { vta, memory, calls, nonces, failNext }
}

function memoryGiven(): GivenCredentialPort & {
  records: Map<string, GivenCredential>
  intents: Map<string, GiveIntent>
} {
  const records = new Map<string, GivenCredential>()
  const intents = new Map<string, GiveIntent>()
  const key = (r: Pick<GivenCredential, 'agentId' | 'memoryId' | 'key'>) => `${r.agentId}|${r.memoryId}|${r.key}`
  return {
    records,
    intents,
    list: async () => [...records.values()],
    get: async (agentId, memoryId, k) => records.get(key({ agentId, memoryId, key: k })),
    put: async (record) => void records.set(key(record), { ...record }),
    getIntent: async (input) => intents.get(intentKey(input)),
    putIntent: async (intent) => void intents.set(intentKey(intent.input), JSON.parse(JSON.stringify(intent))),
    deleteIntent: async (input) => void intents.delete(intentKey(input)),
    listIntents: async () => [...intents.values()],
  }
}

function factsOf(credential: VaultCredential): CredentialFacts {
  return {
    name: credential.format === 'sd-jwt-vc' ? 'Example pass' : 'Membership',
    format: credential.format,
    issuer: ISSUER,
    ...(credential.validUntil ? { validUntil: credential.validUntil } : {}),
    subject: credential.subject,
  }
}

const listed = (contexts: string[]): EntryRead => ({
  kind: 'listed',
  entry: { subject: 'did:key:z6MkNotesHelperFixture', act: { stated: 'contexts', contexts } } as never,
})

function setup(options: { record?: AgentConnection; vault?: VaultCredential[]; reads?: EntryRead[] } = {}) {
  const record = options.record ?? agentRecord({ contexts: [MEMORY, 'keyring-memory-hea1thcar', PERSONA_CONTEXT] })
  const vault = options.vault ?? [HELD_DI, HELD_SD, PERSONA_CARD]
  const lab = labVta(vault)
  const given = memoryGiven()
  const reads = [...(options.reads ?? [])]
  const log = jest.fn()
  let n = 0
  const ports: GivePorts = {
    clock: () => FIXTURE_NOW,
    connections: { get: async (id) => (id === record.id ? record : undefined) },
    readEntry: jest.fn(async () => reads.shift() ?? listed(record.contexts)),
    vta: lab.vta,
    describe: jest.fn(async (id) => {
      const credential = vault.find((c) => c.id === id)
      if (!credential) throw new VtiRefusal('vault/credentials/get:notFound', 'no such credential')
      return factsOf(credential)
    }),
    nonce: async () => `nonce-${++n}`,
    given,
    isHeld: (error) => (error as { held?: boolean })?.held === true,
    log,
  }
  return { ports, lab, given, record, log }
}

const giveInput = (overrides: Partial<GiveInput> = {}): GiveInput => ({
  credentialId: HELD_DI.id,
  agentId: 'did:key:z6MkNotesHelperFixture',
  memoryId: MEMORY,
  claims: ['givenName', 'memberOf'],
  purpose: 'For booking my travel',
  ...overrides,
})

const writtenEnvelope = (lab: ReturnType<typeof labVta>, key: string) => {
  const item = lab.memory.get(`${MEMORY}|${key}`)
  const read = item && readEnvelope(item.value)
  if (!read || !read.ok) throw new Error('no envelope written')
  return read.envelope
}

describe('giveCredential: the flow', () => {
  it('presents to the agent and writes the envelope under credential/<id>, with no expectedVersion on a first write', async () => {
    const { ports, lab, given } = setup()
    const outcome = await giveCredential(ports, giveInput())
    expect(outcome).toEqual({
      result: 'given',
      key: `credential/${encodeURIComponent(HELD_DI.id)}`,
      storedAs: 'presentation',
    })
    expect(lab.calls.map((c) => c.method)).toEqual(['present', 'get', 'put'])
    expect(lab.calls[0].args).toEqual({
      id: HELD_DI.id,
      audience: 'did:key:z6MkNotesHelperFixture',
      nonce: 'nonce-1',
      claims: ['givenName', 'memberOf'],
      purpose: 'For booking my travel',
    })
    expect(lab.calls[2].args).not.toHaveProperty('expectedVersion', expect.anything())
    const envelope = writtenEnvelope(lab, credentialKey(HELD_DI.id))
    expect(envelope).toMatchObject({
      credentialId: HELD_DI.id,
      name: 'Membership',
      issuer: ISSUER,
      claims: { givenName: 'Ada', memberOf: 'Example Community' },
      audience: 'did:key:z6MkNotesHelperFixture',
      givenFor: 'For booking my travel',
      validUntil: HELD_DI.validUntil,
    })
    // The local record holds the digest of what was written and no claim value; the intent is completed.
    const [record] = given.records.values()
    expect(record).toEqual({
      agentId: 'did:key:z6MkNotesHelperFixture',
      memoryId: MEMORY,
      key: credentialKey(HELD_DI.id),
      credentialId: HELD_DI.id,
      name: 'Membership',
      givenAt: new Date(FIXTURE_NOW).toISOString(),
      validUntil: HELD_DI.validUntil,
      digest: valueDigest(lab.memory.get(`${MEMORY}|${credentialKey(HELD_DI.id)}`)!.value),
    })
    expect(JSON.stringify(record)).not.toContain('Ada')
    expect(given.intents.size).toBe(0)
  })

  it('percent-encodes the id, so the key has no / after the prefix', () => {
    expect(credentialKey('urn:uuid:pass/with/slashes')).toBe('credential/urn%3Auuid%3Apass%2Fwith%2Fslashes')
    expect(credentialKey('urn:uuid:pass/with/slashes').split('/')).toHaveLength(2)
  })

  it('writes only the ticked claims into the envelope', async () => {
    const { ports, lab } = setup()
    await giveCredential(ports, giveInput({ credentialId: HELD_SD.id, claims: ['givenName'] }))
    expect(writtenEnvelope(lab, credentialKey(HELD_SD.id)).claims).toEqual({ givenName: 'Ada' })
  })

  it('control: one more ticked, one more in the envelope', async () => {
    const { ports, lab } = setup()
    await giveCredential(ports, giveInput({ credentialId: HELD_SD.id, claims: ['givenName', 'memberOf'] }))
    expect(writtenEnvelope(lab, credentialKey(HELD_SD.id)).claims).toEqual({
      givenName: 'Ada',
      memberOf: 'Example Community',
    })
  })

  it("reads the agent's act before and after, equal, and sends no acl/ task", async () => {
    const { ports, lab, log } = setup()
    await expect(giveCredential(ports, giveInput())).resolves.toMatchObject({ result: 'given' })
    expect(ports.readEntry).toHaveBeenCalledTimes(2)
    expect(log).not.toHaveBeenCalled()
    // The give's VTA port has no access-list call at all; every call it made is one of the three.
    expect(lab.calls.map((c) => c.method).every((m) => ['present', 'get', 'put'].includes(m))).toBe(true)
    expect(JSON.stringify(lab.calls)).not.toMatch(/acl\//)
  })

  it('control: a second read that differs is logged for the drift reconcile, and the give still answers given', async () => {
    const record = agentRecord({ contexts: [MEMORY] })
    const { ports, log } = setup({ record, reads: [listed([MEMORY]), listed([MEMORY, 'keyring-memory-extra'])] })
    await expect(giveCredential(ports, giveInput())).resolves.toMatchObject({ result: 'given' })
    expect(log).toHaveBeenCalledWith(expect.stringContaining('left to the drift reconcile'))
  })
})

describe('giveCredential: the checks before anything is sent', () => {
  it('a memory outside memoryContexts is notBound, and nothing is sent or kept', async () => {
    const { ports, lab, given } = setup()
    await expect(giveCredential(ports, giveInput({ memoryId: 'keyring-memory-other' }))).resolves.toEqual({
      result: 'refused',
      code: 'notBound',
    })
    expect(lab.calls).toEqual([])
    expect(given.intents.size).toBe(0)
  })

  it('control: a memory inside memoryContexts sends the present', async () => {
    const { ports, lab } = setup()
    await giveCredential(ports, giveInput({ memoryId: 'keyring-memory-hea1thcar' }))
    expect(lab.calls[0].method).toBe('present')
  })

  it("a persona context is never offered: the record's contexts hold it, its memoryContexts do not", async () => {
    const { ports, lab, record } = setup()
    expect(record.contexts).toContain(PERSONA_CONTEXT)
    await expect(giveCredential(ports, giveInput({ memoryId: PERSONA_CONTEXT }))).resolves.toEqual({
      result: 'refused',
      code: 'notBound',
    })
    expect(lab.calls).toEqual([])
  })

  it("a chosen memory the entry does not hold yet, and the agent's own keyring-agent- context, are notBound", async () => {
    const record = agentRecord({
      memoryContexts: [MEMORY, 'keyring-memory-pend1ng', 'keyring-agent-abcdefghij'],
      pendingContexts: ['keyring-memory-pend1ng'],
    })
    const { ports, lab } = setup({ record })
    for (const memoryId of ['keyring-memory-pend1ng', 'keyring-agent-abcdefghij'])
      await expect(giveCredential(ports, giveInput({ memoryId }))).resolves.toEqual({
        result: 'refused',
        code: 'notBound',
      })
    expect(lab.calls).toEqual([])
  })

  it('an agent not active is notActive, and nothing is sent', async () => {
    for (const state of ['expired', 'revoked', 'pairing', 'notFinished', 'revoking'] as const) {
      const { ports, lab } = setup({ record: agentRecord({ state }) })
      await expect(giveCredential(ports, giveInput())).resolves.toEqual({ result: 'refused', code: 'notActive' })
      expect(lab.calls).toEqual([])
    }
  })
})

describe('giveCredential: the mapping (each row; a refusal spends the action)', () => {
  it.each(PRESENT_REFUSALS.map((code) => [code]))(
    'present:%s is refused with that code, the intent dropped',
    async (code) => {
      const { ports, lab, given } = setup()
      lab.failNext.present = new VtiRefusal(`${PRESENT}:${code}`, code)
      await expect(giveCredential(ports, giveInput())).resolves.toEqual({ result: 'refused', code })
      expect(given.intents.size).toBe(0)
      expect(lab.calls.map((c) => c.method)).toEqual(['present'])
    }
  )

  it('a bare framework code from present maps the same', async () => {
    const { ports, lab } = setup()
    lab.failNext.present = new VtiRefusal('malformedRequest', 'consent dataSubject not a did:key')
    await expect(giveCredential(ports, giveInput())).resolves.toEqual({ result: 'refused', code: 'malformedRequest' })
  })

  it('a persona-subject card is refused malformedRequest, the code the lab measured (VTI-45), and sends no present', async () => {
    const { ports, lab, given } = setup()
    await expect(giveCredential(ports, giveInput({ credentialId: PERSONA_CARD.id }))).resolves.toEqual({
      result: 'refused',
      code: 'malformedRequest',
    })
    expect(given.intents.size).toBe(0)
    expect(lab.calls).toEqual([])
    expect(lab.nonces).toEqual([])
  })

  it('a credential whose subject the phone cannot read is refused the same, with no present', async () => {
    const { ports, lab, given } = setup()
    ports.describe = async () => ({ ...factsOf(HELD_DI), subject: undefined })
    await expect(giveCredential(ports, giveInput())).resolves.toEqual({ result: 'refused', code: 'malformedRequest' })
    expect(given.intents.size).toBe(0)
    expect(lab.calls).toEqual([])
  })

  it('control: a did:key subject the VTA holds is given', async () => {
    const { ports } = setup()
    await expect(giveCredential(ports, giveInput({ credentialId: HELD_DI.id }))).resolves.toMatchObject({
      result: 'given',
    })
  })

  it('wouldOverDisclose, as the lab measured naming one claim of a Data Integrity credential', async () => {
    const { ports } = setup()
    await expect(giveCredential(ports, giveInput({ claims: ['givenName'] }))).resolves.toEqual({
      result: 'refused',
      code: 'wouldOverDisclose',
    })
  })

  it("control: present's notFound is notFound, never claimNotHeld", async () => {
    const { ports } = setup()
    ports.describe = async () => factsOf(HELD_DI)
    await expect(giveCredential(ports, giveInput({ credentialId: 'urn:uuid:gone' }))).resolves.toEqual({
      result: 'refused',
      code: 'notFound',
    })
  })

  it("put's valueTooLarge is tooLarge, the intent dropped", async () => {
    const { ports, lab, given } = setup()
    lab.vta.memoryPut = async () => {
      throw new VtiRefusal('vta/memory/put:valueTooLarge', 'too large')
    }
    await expect(giveCredential(ports, giveInput())).resolves.toEqual({ result: 'refused', code: 'tooLarge' })
    expect(given.intents.size).toBe(0)
  })

  it('an envelope over the cap even as claims is tooLarge, and nothing is written', async () => {
    const big: VaultCredential = {
      ...HELD_DI,
      id: 'urn:uuid:big',
      claims: { givenName: 'x'.repeat(70_000), memberOf: 'y' },
    }
    const { ports, lab, given } = setup({ vault: [big] })
    await expect(giveCredential(ports, giveInput({ credentialId: big.id }))).resolves.toEqual({
      result: 'refused',
      code: 'tooLarge',
    })
    expect(lab.calls.map((c) => c.method)).toEqual(['present'])
    expect(given.intents.size).toBe(0)
  })

  it('no answer is unreachable, and the intent stays', async () => {
    const { ports, lab, given } = setup()
    lab.failNext.present = new Error('the VTA did not answer')
    await expect(giveCredential(ports, giveInput())).resolves.toEqual({ result: 'unreachable' })
    expect([...given.intents.keys()]).toEqual([intentKey(giveInput())])
  })

  it('a consent hold is heldForApproval, and the intent stays', async () => {
    const { ports, lab, given } = setup()
    lab.failNext.present = Object.assign(new VtiRefusal('permissionDenied', 'held'), { held: true })
    await expect(giveCredential(ports, giveInput())).resolves.toEqual({ result: 'heldForApproval' })
    expect(given.intents.size).toBe(1)
  })

  it('a refusal the brief maps no outcome to drops the intent and is thrown, never answered as another', async () => {
    const { ports, lab, given } = setup()
    const refusal = new VtiRefusal('vta/memory/get:permissionDenied', 'no')
    lab.failNext.get = refusal
    await expect(giveCredential(ports, giveInput())).rejects.toBe(refusal)
    expect(given.intents.size).toBe(0)
  })

  it('a presentation the envelope cannot read drops the intent and is thrown', async () => {
    const { ports, lab, given } = setup()
    lab.vta.presentCredential = async () => ({
      presentation: { type: ['VerifiablePresentation'] },
      disclosed: ['givenName'],
    })
    await expect(giveCredential(ports, giveInput())).rejects.toThrow(/exactly one credential/)
    expect(given.intents.size).toBe(0)
    expect(lab.calls.map((c) => c.method)).not.toContain('put')
  })

  it("the vault's get refusing notFound is notFound, the intent dropped", async () => {
    const { ports, given } = setup()
    await expect(giveCredential(ports, giveInput({ credentialId: 'urn:uuid:not-in-the-vault' }))).resolves.toEqual({
      result: 'refused',
      code: 'notFound',
    })
    expect(given.intents.size).toBe(0)
  })
})

describe('giveCredential: an unreachable put, and the retry', () => {
  it('keeps the intent with no presentation; the retry presents again with a new nonce and completes it', async () => {
    const { ports, lab, given } = setup()
    lab.failNext.put = new Error('the answer to the put was lost') // the write reached the VTA; its answer did not
    await expect(giveCredential(ports, giveInput())).resolves.toEqual({ result: 'unreachable' })
    const [intent] = given.intents.values()
    expect(intent.pending).toHaveLength(1)
    expect(JSON.stringify(intent)).not.toContain('VerifiablePresentation')
    expect(given.records.size).toBe(0)

    await expect(giveCredential(ports, giveInput())).resolves.toMatchObject({ result: 'given' })
    expect(lab.nonces).toEqual(['nonce-1', 'nonce-2'])
    // The lost write is recognised as Keyring's own and overwritten at its version, not refused keyTaken.
    const puts = lab.calls.filter((c) => c.method === 'put')
    expect(puts.map((p) => p.args.expectedVersion)).toEqual([undefined, 1])
    expect(given.intents.size).toBe(0)
    expect(given.records.size).toBe(1)
  })

  it('control: a give answered given completes its intent at once', async () => {
    const { ports, given } = setup()
    await giveCredential(ports, giveInput())
    expect(given.intents.size).toBe(0)
  })

  it('two lost puts in a row: the first landed, the second did not; the third attempt still knows the item as its own', async () => {
    const { ports, lab, given } = setup()
    lab.failNext.put = new Error('lost after the write')
    await expect(giveCredential(ports, giveInput())).resolves.toEqual({ result: 'unreachable' })
    lab.failNext.putUnlanded = new Error('lost before the write')
    await expect(giveCredential(ports, giveInput())).resolves.toEqual({ result: 'unreachable' })
    expect([...given.intents.values()][0].pending).toHaveLength(2)
    await expect(giveCredential(ports, giveInput())).resolves.toMatchObject({ result: 'given' })
    expect(lab.calls.filter((c) => c.method === 'put').map((p) => p.args.expectedVersion)).toEqual([undefined, 1, 1])
  })

  it('a write that landed before a later refusal is kept as a given record, so it is never an orphan', async () => {
    const { ports, lab, given } = setup()
    lab.failNext.put = new Error('lost after the write')
    await giveCredential(ports, giveInput())
    lab.failNext.present = new VtiRefusal(`${PRESENT}:notPresentable`, 'revoked since')
    await expect(giveCredential(ports, giveInput())).resolves.toEqual({ result: 'refused', code: 'notPresentable' })
    expect(given.intents.size).toBe(0)
    const item = lab.memory.get(`${MEMORY}|${credentialKey(HELD_DI.id)}`)!
    expect([...given.records.values()]).toEqual([expect.objectContaining({ digest: valueDigest(item.value) })])
  })

  it('control: a refusal with no earlier write keeps no given record', async () => {
    const { ports, lab, given } = setup()
    lab.failNext.present = new VtiRefusal(`${PRESENT}:notPresentable`, 'revoked')
    await giveCredential(ports, giveInput())
    expect(given.records.size).toBe(0)
  })

  it('a local failure after the put answered is thrown, never unreachable, and the intent kept for the retry', async () => {
    const { ports, given } = setup()
    const realPut = given.put
    given.put = async () => {
      throw new Error('the wallet could not be written')
    }
    await expect(giveCredential(ports, giveInput())).rejects.toThrow(/could not be written/)
    expect(given.intents.size).toBe(1)
    given.put = realPut
    // The retry finds its own write by the intent's pending digest, and completes.
    await expect(giveCredential(ports, giveInput())).resolves.toMatchObject({ result: 'given' })
  })

  it('two gives of the same input at once run one after the other: the second is a re-give, never keyTaken', async () => {
    const { ports, lab } = setup()
    const [a, b] = await Promise.all([giveCredential(ports, giveInput()), giveCredential(ports, giveInput())])
    expect([a.result, b.result]).toEqual(['given', 'given'])
    expect(lab.calls.filter((c) => c.method === 'put').map((p) => p.args.expectedVersion)).toEqual([undefined, 1])
  })
})

describe('giveCredential: the key read first (ruling 6)', () => {
  const key = credentialKey(HELD_DI.id)

  it('an item Keyring did not write is keyTaken, and left as it is', async () => {
    const { ports, lab, given } = setup()
    lab.memory.set(`${MEMORY}|${key}`, { value: 'the agent wrote this', version: 3 })
    await expect(giveCredential(ports, giveInput())).resolves.toEqual({ result: 'refused', code: 'keyTaken' })
    expect(lab.memory.get(`${MEMORY}|${key}`)).toEqual({ value: 'the agent wrote this', version: 3 })
    expect(lab.calls.map((c) => c.method)).not.toContain('put')
    expect(given.intents.size).toBe(0)
  })

  it("control: Keyring's own item (its digest is the local record's) is a re-give, overwritten at its version", async () => {
    const { ports, lab } = setup()
    await giveCredential(ports, giveInput())
    await expect(giveCredential(ports, giveInput())).resolves.toMatchObject({ result: 'given' })
    expect(lab.calls.filter((c) => c.method === 'put').map((p) => p.args.expectedVersion)).toEqual([undefined, 1])
  })

  it("control: a marker for the same credential is Keyring's own too", async () => {
    const { ports, lab } = setup()
    const live: CredentialEnvelope = {
      type: 'keyring/credential-copy',
      version: 1,
      credentialId: HELD_DI.id,
      name: 'Membership',
      format: 'eddsa-jcs-2022',
      issuer: ISSUER,
      claims: {},
      audience: 'did:key:z6MkNotesHelperFixture',
      givenAt: '2026-11-01T00:00:00.000Z',
      givenFor: 'Earlier',
    }
    lab.memory.set(`${MEMORY}|${key}`, {
      value: envelopeText(markRevoked(live, '2026-11-20T00:00:00.000Z', 'expired')),
      version: 5,
    })
    await expect(giveCredential(ports, giveInput())).resolves.toMatchObject({ result: 'given' })
    expect(lab.calls.filter((c) => c.method === 'put').map((p) => p.args.expectedVersion)).toEqual([5])
  })

  it('a marker for another credential under this key is not', async () => {
    const { ports, lab } = setup()
    const other = {
      type: 'keyring/credential-copy' as const,
      version: 1 as const,
      credentialId: 'urn:uuid:another',
      name: 'Other',
      format: 'eddsa-jcs-2022' as const,
      issuer: ISSUER,
      claims: {},
      audience: 'did:key:z6MkNotesHelperFixture',
      givenAt: '2026-11-01T00:00:00.000Z',
      givenFor: 'Earlier',
    }
    lab.memory.set(`${MEMORY}|${key}`, {
      value: envelopeText(markRevoked(other, '2026-11-20T00:00:00.000Z', 'revoked')),
      version: 2,
    })
    await expect(giveCredential(ports, giveInput())).resolves.toEqual({ result: 'refused', code: 'keyTaken' })
  })

  it('a put that meets versionConflict (the agent wrote between the read and the write) is keyTaken', async () => {
    const { ports, lab } = setup()
    const realGet = lab.vta.memoryGet
    lab.vta.memoryGet = async (item) => {
      const answer = await realGet(item)
      lab.memory.set(`${MEMORY}|${key}`, { value: 'the agent got there first', version: 1 })
      return answer
    }
    await expect(giveCredential(ports, giveInput())).resolves.toEqual({ result: 'refused', code: 'keyTaken' })
    expect(lab.memory.get(`${MEMORY}|${key}`)?.value).toBe('the agent got there first')
  })
})

describe('credentialFactsOf: what the phone reads of a vault credential', () => {
  it('reads a Data Integrity eddsa-jcs-2022 credential from get/0.2', () => {
    expect(
      credentialFactsOf({
        format: 'ldp_vc',
        credential: {
          type: ['VerifiableCredential', 'MembershipCredential'],
          issuer: { id: ISSUER },
          validUntil: '2027-01-01T00:00:00Z',
          credentialStatus: { type: 'BitstringStatusListEntry' },
          credentialSubject: { id: 'did:key:z6MkSubject', givenName: 'Ada' },
          proof: { type: 'DataIntegrityProof', cryptosuite: 'eddsa-jcs-2022' },
        },
      })
    ).toEqual({
      name: 'MembershipCredential',
      format: 'eddsa-jcs-2022',
      issuer: ISSUER,
      validUntil: '2027-01-01T00:00:00Z',
      status: { type: 'BitstringStatusListEntry' },
      subject: 'did:key:z6MkSubject',
    })
  })

  it('reads an SD-JWT-VC from its issuer-signed JWT', () => {
    const compact = sdJwtPresentation(HELD_SD, [], 'did:key:z', 'n').split('~')[0] + '~'
    const facts = credentialFactsOf({ format: 'dc+sd-jwt', credentialBase64: Buffer.from(compact).toString('base64') })
    expect(facts).toEqual({ name: 'Example pass', format: 'sd-jwt-vc', issuer: ISSUER })
  })

  it('control: a format present does not serve is no facts', () => {
    expect(
      credentialFactsOf({
        credential: { issuer: ISSUER, credentialSubject: {}, proof: { cryptosuite: 'ecdsa-rdfc-2019' } },
      })
    ).toBeUndefined()
    expect(credentialFactsOf({ format: 'mso_mdoc', credentialBase64: 'AAAA' })).toBeUndefined()
  })
})
