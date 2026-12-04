/**
 * The give flow (7.23 brief, part K23-c): the checks before anything is sent, the intent first, `act` read before and
 * after, the present, the envelope, the put that never overwrites what Keyring did not write, the local record, and
 * the brief's mapping. Each case has its control.
 *
 * The fake `present` keys its answer on the credential's subject, as the lab measured (K23-0's (t)): a subject that is
 * not a `did:key` is `malformedRequest`, "consent dataSubject not a did:key"; a `did:key` subject presents. No fake
 * here answers yes whatever the subject.
 */
import { createHash } from 'crypto'

import { VtiRefusal } from '../../../trust-tasks/module/vtiAgent'
import { CONSENT_NOT_GIVEN, type CredentialPresentRequest } from '../../../trust-tasks/module/VtaClient'
import type { AccessEntry } from '../../carriage'
import { agentRecord, FIXTURE_NOW } from '../../testing/fixtures'
import type { AgentConnection } from '../../types'
import { readEnvelope } from '../envelope'
import {
  credentialFactsOf,
  credentialItemKey,
  type CredentialFacts,
  givableSubject,
  giveCredential,
  type GiveInput,
  type GivePorts,
  NONCE_BYTES,
  pendingGives,
} from '../give'
import {
  type GivenCredential,
  type GivenStore,
  type GiveIntent,
  type GiveIntentStore,
  giveIntentKey,
  valueDigest,
} from '../givenStore'

const AGENT = agentRecord()
const EDUCATION = 'keyring-memory-educat1on'
const HEALTHCARE = 'keyring-memory-hea1thcar'
const ROOM_PERSONA_CONTEXT = 'persona-context-ada'
const ISSUER = 'did:webvh:QmIssuer:issuer.example'
const DID_KEY_SUBJECT = 'did:key:z6MkHeldByTheVta'
const PERSONA_SUBJECT = 'did:webvh:QmPersona:persona.example:ada'

const b64url = (data: string | Buffer) => Buffer.from(data).toString('base64url')

/** A vault credential as the fakes hold it: its facts, its subject, and its claims. */
type FakeCredential = {
  facts: CredentialFacts
  subject: string
  claims: Record<string, unknown>
  /** Data Integrity: every claim must be named. SD-JWT-VC: each is selectively disclosable. */
  selective: boolean
}

const CREDENTIALS: Record<string, FakeCredential> = {
  'urn:uuid:degree-did-key': {
    facts: { name: 'University degree', format: 'sd-jwt-vc', issuer: ISSUER, validUntil: '2030-01-01T00:00:00.000Z' },
    subject: DID_KEY_SUBJECT,
    claims: { givenName: 'Ada', degree: 'BSc', graduationYear: 2019 },
    selective: true,
  },
  'urn:uuid:membership-did-key': {
    facts: { name: 'Member', format: 'eddsa-jcs-2022', issuer: ISSUER },
    subject: DID_KEY_SUBJECT,
    claims: { givenName: 'Ada', memberOf: 'Lab community' },
    selective: false,
  },
  'urn:uuid:membership-persona': {
    facts: { name: 'Member', format: 'eddsa-jcs-2022', issuer: ISSUER },
    subject: PERSONA_SUBJECT,
    claims: { givenName: 'Ada', memberOf: 'Lab community' },
    selective: false,
  },
}

/** An SD-JWT-VC presentation disclosing exactly `names` of `claims` (no key-binding JWT). */
function sdJwtPresentation(claims: Record<string, unknown>, names: string[]): string {
  const disclosures = Object.entries(claims).map(([name, value], i) =>
    b64url(JSON.stringify([`salt${i}`, name, value]))
  )
  const digests = disclosures.map((d) => createHash('sha256').update(d).digest('base64url'))
  const payload = { iss: ISSUER, vct: 'Degree', _sd: digests, _sd_alg: 'sha-256' }
  const jwt = `${b64url('{"alg":"EdDSA"}')}.${b64url(JSON.stringify(payload))}.c2ln`
  const shown = Object.keys(claims)
    .map((name, i) => (names.includes(name) ? disclosures[i] : undefined))
    .filter((d): d is string => d !== undefined)
  return `${jwt}~${shown.join('~')}~`
}

const refusal = (code: string, details?: Record<string, unknown>) => new VtiRefusal(code, `refused: ${code}`, details)

/** The fake `present`, as the lab answered (K23-0). */
function labPresenter(calls: CredentialPresentRequest[]) {
  return {
    present: async (request: CredentialPresentRequest) => {
      calls.push(request)
      const credential = CREDENTIALS[request.id]
      if (!credential) throw refusal('vault/credentials/present:notFound')
      if (!credential.subject.startsWith('did:key:'))
        throw refusal('malformedRequest', { message: 'consent dataSubject not a did:key' })
      const missing = request.claims.filter((c) => !(c in credential.claims))
      if (missing.length) throw refusal('vault/credentials/present:claimNotHeld', { claims: missing })
      const undisclosed = Object.keys(credential.claims).filter((c) => !request.claims.includes(c))
      if (!credential.selective && undisclosed.length)
        throw refusal('vault/credentials/present:wouldOverDisclose', { undisclosed })
      const presentation = credential.selective
        ? sdJwtPresentation(credential.claims, request.claims)
        : {
            type: ['VerifiablePresentation'],
            verifiableCredential: [{ credentialSubject: { id: credential.subject, ...credential.claims } }],
          }
      return { presentation, disclosed: [...request.claims] }
    },
  }
}

type Item = { value: string; version: number }

function fakeMemory() {
  const items = new Map<string, Item>()
  const puts: { contextId: string; key: string; value: string; expectedVersion?: number }[] = []
  let version = 0
  let putFails: (() => Error) | undefined
  let putLandsThenFails = false
  const port: GivePorts['memory'] = {
    get: async ({ contextId, key }) => items.get(`${contextId}|${key}`),
    put: async (item) => {
      puts.push(item)
      if (putFails && !putLandsThenFails) throw putFails()
      const at = `${item.contextId}|${item.key}`
      const current = items.get(at)
      if (item.expectedVersion !== undefined && current?.version !== item.expectedVersion)
        throw refusal('vta/memory/put:versionConflict')
      items.set(at, { value: item.value, version: ++version })
      if (putFails) throw putFails()
      return { version }
    },
  }
  return {
    port,
    items,
    puts,
    seed: (contextId: string, key: string, value: string) =>
      items.set(`${contextId}|${key}`, { value, version: ++version }),
    failPut: (make: (() => Error) | undefined, landed = false) => {
      putFails = make
      putLandsThenFails = landed
    },
  }
}

function fakeIntents(): GiveIntentStore & { map: Map<string, GiveIntent> } {
  const map = new Map<string, GiveIntent>()
  return {
    map,
    list: async () => [...map.values()],
    get: async (a, m, c) => map.get(giveIntentKey(a, m, c)),
    put: async (intent) => void map.set(giveIntentKey(intent.agentId, intent.memoryId, intent.credentialId), intent),
    remove: async (a, m, c) => void map.delete(giveIntentKey(a, m, c)),
  }
}

function fakeGiven(): GivenStore & { map: Map<string, GivenCredential> } {
  const map = new Map<string, GivenCredential>()
  const k = (a: string, m: string, c: string) => `${a}|${m}|${c}`
  return {
    map,
    list: async () => [...map.values()],
    get: async (a, m, c) => map.get(k(a, m, c)),
    put: async (r) => void map.set(k(r.agentId, r.memoryId, r.credentialId), r),
  }
}

const ACT: AccessEntry['act'] = { stated: 'contexts', contexts: [EDUCATION, HEALTHCARE] }

function setup(options: { record?: AgentConnection; acts?: (AccessEntry['act'] | 'unknown' | 'notListed')[] } = {}) {
  const record = options.record ?? AGENT
  const calls: string[] = []
  const presents: CredentialPresentRequest[] = []
  const memory = fakeMemory()
  const intents = fakeIntents()
  const given = fakeGiven()
  const drift: { agentId: string; before: unknown; after: unknown }[] = []
  const acts = [...(options.acts ?? [])]
  let counter = 0
  const ports: GivePorts = {
    clock: () => FIXTURE_NOW,
    randomBytes: (length) => {
      calls.push(`randomBytes:${length}`)
      return new Uint8Array(length).fill(++counter)
    },
    connections: { get: async (id) => (id === record.id ? record : undefined) },
    access: {
      findAgentEntries: async (query) => {
        calls.push(`findAgentEntries:${query.deviceId}`)
        const act = acts.length ? acts.shift() : ACT
        if (act === 'unknown') throw new Error('no answer')
        if (act === 'notListed') return { complete: true, matches: [] }
        return {
          complete: true,
          matches: [{ deviceId: record.deviceId, entry: { subject: record.agentDid, role: 'application', act } }],
        }
      },
    },
    credentialFacts: async (id) => {
      calls.push(`credentialFacts:${id}`)
      const credential = CREDENTIALS[id]
      // The vault's answer names the subject the credential holds (`credentialFactsOf`, K23-c-S).
      return credential && { ...credential.facts, subject: credential.subject }
    },
    presenter: {
      present: async (request) => {
        calls.push('present')
        return labPresenter(presents).present(request)
      },
    },
    memory: {
      get: async (item) => {
        calls.push(`memoryGet:${item.contextId}`)
        return memory.port.get(item)
      },
      put: async (item) => {
        calls.push(`memoryPut:${item.contextId}`)
        return memory.port.put(item)
      },
    },
    intents,
    given,
    onActDrift: (agentId, before, after) => drift.push({ agentId, before, after }),
  }
  return { ports, calls, presents, memory, intents, given, drift, record }
}

const input = (overrides: Partial<GiveInput> = {}): GiveInput => ({
  credentialId: 'urn:uuid:degree-did-key',
  agentId: AGENT.id,
  memoryId: EDUCATION,
  claims: ['givenName', 'degree'],
  purpose: 'Apply for the course on my behalf',
  ...overrides,
})

const itemOf = (t: ReturnType<typeof setup>, i: GiveInput = input()) =>
  t.memory.items.get(`${i.memoryId}|${credentialItemKey(i.credentialId)}`)

describe('a persona-subject credential (VTI-45, ruling 1 interim; K23-c-S)', () => {
  it('is refused malformedRequest after the facts, with no nonce drawn, no present sent and nothing put', async () => {
    const t = setup()
    const i = input({ credentialId: 'urn:uuid:membership-persona', claims: ['givenName', 'memberOf'] })
    expect(await giveCredential(t.ports, i)).toEqual({ result: 'refused', code: 'malformedRequest' })
    // The service's own check, not the vault's refusal: nothing reaches `present`.
    expect(t.presents).toEqual([])
    expect(t.calls).toEqual([`findAgentEntries:${AGENT.deviceId}`, 'credentialFacts:urn:uuid:membership-persona'])
    expect(t.memory.puts).toEqual([])
    expect(t.intents.map.size).toBe(0)
    expect(t.given.map.size).toBe(0)
  })

  it('control: the same credential with a did:key subject is presented and given', async () => {
    const t = setup()
    const i = input({ credentialId: 'urn:uuid:membership-did-key', claims: ['givenName', 'memberOf'] })
    expect(await giveCredential(t.ports, i)).toEqual({
      result: 'given',
      key: credentialItemKey(i.credentialId),
      storedAs: 'presentation',
    })
    expect(t.presents).toHaveLength(1)
    expect(t.calls).toContain(`randomBytes:${NONCE_BYTES}`)
    expect(t.memory.puts).toHaveLength(1)
  })

  it('a subject the facts could not read is malformedRequest, with no present sent', async () => {
    const t = setup()
    const facts = CREDENTIALS['urn:uuid:membership-did-key'].facts
    t.ports.credentialFacts = async () => ({ ...facts })
    const i = input({ credentialId: 'urn:uuid:membership-did-key', claims: ['givenName', 'memberOf'] })
    expect(await giveCredential(t.ports, i)).toEqual({ result: 'refused', code: 'malformedRequest' })
    expect(t.presents).toEqual([])
    expect(t.calls.some((c) => c.startsWith('randomBytes'))).toBe(false)
    expect(t.intents.map.size).toBe(0)
    // control: the same facts with their did:key subject are given.
    t.ports.credentialFacts = async () => ({ ...facts, subject: DID_KEY_SUBJECT })
    expect((await giveCredential(t.ports, i)).result).toBe('given')
    expect(t.presents).toHaveLength(1)
  })

  it.each([
    ['a persona did:webvh', PERSONA_SUBJECT, false],
    ['a did:peer', 'did:peer:2.Ez6Lsk', false],
    ['an empty string', '', false],
    ['not read', undefined, false],
    ['did:key in the middle', 'urn:did:key:z6Mk', false],
    ['a did:key', DID_KEY_SUBJECT, true],
  ])('givableSubject: %s (%s), givable %s', (_name, subject, givable) => {
    expect(givableSubject(subject)).toBe(givable)
  })
})

describe("the present (the brief's flow step 5)", () => {
  it('sends the id, the agent DID as audience, a 16-byte base64url nonce, the ticked claims and the purpose', async () => {
    const t = setup()
    await giveCredential(t.ports, input())
    expect(t.calls).toContain(`randomBytes:${NONCE_BYTES}`)
    expect(t.presents).toEqual([
      {
        id: 'urn:uuid:degree-did-key',
        audience: AGENT.agentDid,
        nonce: Buffer.from(new Uint8Array(16).fill(1)).toString('base64url'),
        claims: ['givenName', 'degree'],
        purpose: 'Apply for the course on my behalf',
      },
    ])
  })
})

describe('the envelope written holds only the ticked claims', () => {
  it('two ticked: the item holds those two, with their values from the presentation', async () => {
    const t = setup()
    await giveCredential(t.ports, input())
    const read = readEnvelope(itemOf(t)!.value)
    expect(read.ok && read.envelope.claims).toEqual({ givenName: 'Ada', degree: 'BSc' })
    expect(read.ok && read.envelope).toMatchObject({
      credentialId: 'urn:uuid:degree-did-key',
      name: 'University degree',
      format: 'sd-jwt-vc',
      issuer: ISSUER,
      audience: AGENT.agentDid,
      givenFor: 'Apply for the course on my behalf',
      validUntil: '2030-01-01T00:00:00.000Z',
      givenAt: new Date(FIXTURE_NOW).toISOString(),
    })
  })

  it('control: one more ticked, one more present', async () => {
    const t = setup()
    await giveCredential(t.ports, input({ claims: ['givenName', 'degree', 'graduationYear'] }))
    const read = readEnvelope(itemOf(t)!.value)
    expect(read.ok && read.envelope.claims).toEqual({ givenName: 'Ada', degree: 'BSc', graduationYear: 2019 })
  })
})

describe("the agent's act, read before and after (§7.23's acceptance)", () => {
  it('is read by deviceId before the present and after the put, equal, and no acl/ task is sent', async () => {
    const t = setup()
    expect((await giveCredential(t.ports, input())).result).toBe('given')
    const order = t.calls.filter((c) => !c.startsWith('randomBytes'))
    expect(order).toEqual([
      `findAgentEntries:${AGENT.deviceId}`,
      'credentialFacts:urn:uuid:degree-did-key',
      'present',
      `memoryGet:${EDUCATION}`,
      `memoryPut:${EDUCATION}`,
      `findAgentEntries:${AGENT.deviceId}`,
    ])
    // The ports carry no access-list write at all: only the listing is there to call.
    expect(Object.keys(t.ports.access)).toEqual(['findAgentEntries'])
    expect(t.drift).toEqual([])
  })

  it('control: a second read that differs is reported as drift, not repaired, and the give still answers given', async () => {
    const after = { stated: 'contexts', contexts: [EDUCATION] }
    const t = setup({ acts: [ACT, after] })
    expect((await giveCredential(t.ports, input())).result).toBe('given')
    expect(t.drift).toEqual([{ agentId: AGENT.id, before: ACT, after }])
  })

  it('the same contexts in another order are not drift', async () => {
    const t = setup({ acts: [ACT, { stated: 'contexts', contexts: [HEALTHCARE, EDUCATION] }] })
    await giveCredential(t.ports, input())
    expect(t.drift).toEqual([])
  })
})

describe('only a memory already on the entry (step 1)', () => {
  const record = agentRecord({
    contexts: [EDUCATION, HEALTHCARE, ROOM_PERSONA_CONTEXT, 'keyring-agent-notes'],
    memoryContexts: [EDUCATION, HEALTHCARE, 'keyring-agent-notes'],
    pendingContexts: [HEALTHCARE],
  })

  it('a persona context is never offered: a room context in `contexts`, not `memoryContexts`, sends nothing', async () => {
    const t = setup({ record })
    expect(await giveCredential(t.ports, input({ memoryId: ROOM_PERSONA_CONTEXT }))).toEqual({
      result: 'refused',
      code: 'notBound',
    })
    expect(t.calls).toEqual([])
    expect(t.intents.map.size).toBe(0)
  })

  it.each([
    ['a pending memory the entry does not hold yet', HEALTHCARE],
    ["the agent's own placeholder context", 'keyring-agent-notes'],
    ['a memory not bound at all', 'keyring-memory-trave1abc'],
  ])('%s sends nothing', async (_name, memoryId) => {
    const t = setup({ record })
    expect(await giveCredential(t.ports, input({ memoryId }))).toEqual({ result: 'refused', code: 'notBound' })
    expect(t.calls).toEqual([])
  })

  it('control: a bound memory sends the present', async () => {
    const t = setup({ record })
    expect((await giveCredential(t.ports, input({ memoryId: EDUCATION }))).result).toBe('given')
    expect(t.calls).toContain('present')
  })
})

describe('only an active agent (step 1)', () => {
  it.each([
    ['expired', agentRecord({ state: 'expired' })],
    ['revoked', agentRecord({ state: 'revoked' })],
    ['active but past its expiry', agentRecord({ expiresAt: new Date(FIXTURE_NOW - 1000).toISOString() })],
  ])('%s is notActive and nothing is sent', async (_name, record) => {
    const t = setup({ record })
    expect(await giveCredential(t.ports, input())).toEqual({ result: 'refused', code: 'notActive' })
    expect(t.calls).toEqual([])
  })

  it('no record is notActive', async () => {
    const t = setup()
    expect(await giveCredential(t.ports, input({ agentId: 'did:key:z6MkSomeoneElse' }))).toEqual({
      result: 'refused',
      code: 'notActive',
    })
  })

  it('an entry not listed is notActive, and the intent is dropped', async () => {
    const t = setup({ acts: ['notListed'] })
    expect(await giveCredential(t.ports, input())).toEqual({ result: 'refused', code: 'notActive' })
    expect(t.presents).toEqual([])
    expect(t.intents.map.size).toBe(0)
  })

  it('an entry that could not be read is unreachable, nothing presented, and the intent kept', async () => {
    const t = setup({ acts: ['unknown'] })
    expect(await giveCredential(t.ports, input())).toEqual({ result: 'unreachable' })
    expect(t.presents).toEqual([])
    expect(t.intents.map.size).toBe(1)
  })

  it('a record made through another VTA than the one asked: the first read asks nothing, and nothing is presented', async () => {
    const t = setup({ record: agentRecord({ vtaDid: 'did:webvh:vta.example:one' }) })
    const result = await giveCredential({ ...t.ports, vtaDid: 'did:webvh:vta.example:two' }, input())
    expect(result).toEqual({ result: 'unreachable' })
    expect(t.calls.filter((c) => c.startsWith('findAgentEntries'))).toEqual([])
    expect(t.presents).toEqual([])
    expect(t.intents.map.size).toBe(1)
  })

  it('the same record on the VTA it was made through is given as before', async () => {
    const t = setup({ record: agentRecord({ vtaDid: 'did:webvh:vta.example:one' }) })
    const result = await giveCredential({ ...t.ports, vtaDid: 'did:webvh:vta.example:one' }, input())
    expect(result.result).toBe('given')
  })

  it('control: an active agent with a listed entry is given', async () => {
    const t = setup()
    expect((await giveCredential(t.ports, input())).result).toBe('given')
  })
})

describe('the intent, first', () => {
  it('is written before the present, keyed by agent, memory and credential, holding the input', async () => {
    const t = setup()
    let seen: GiveIntent[] = []
    t.ports.presenter = {
      present: async () => {
        seen = [...t.intents.map.values()]
        throw new Error('no answer')
      },
    }
    await giveCredential(t.ports, input())
    expect([...t.intents.map.keys()]).toEqual([`credential-give|${AGENT.id}|${EDUCATION}|urn:uuid:degree-did-key`])
    expect(seen).toEqual([
      {
        agentId: AGENT.id,
        memoryId: EDUCATION,
        credentialId: 'urn:uuid:degree-did-key',
        claims: ['givenName', 'degree'],
        purpose: 'Apply for the course on my behalf',
        at: new Date(FIXTURE_NOW).toISOString(),
      },
    ])
    expect(await pendingGives(t.intents)).toHaveLength(1)
  })

  it('control: a given give completes it', async () => {
    const t = setup()
    await giveCredential(t.ports, input())
    expect(t.intents.map.size).toBe(0)
    expect(await pendingGives(t.intents)).toEqual([])
  })
})

describe("the brief's mapping", () => {
  it.each(['notPresentable', 'formatUnsupported', 'claimNotHeld', 'wouldOverDisclose', 'notFound', 'malformedRequest'])(
    'present:%s is refused with that code, the intent dropped and nothing put',
    async (code) => {
      const t = setup()
      t.ports.presenter = {
        present: async () => {
          throw refusal(`vault/credentials/present:${code}`)
        },
      }
      expect(await giveCredential(t.ports, input())).toEqual({ result: 'refused', code })
      expect(t.memory.puts).toEqual([])
      expect(t.intents.map.size).toBe(0)
    }
  )

  it('the lab fake: one claim of a Data Integrity credential is wouldOverDisclose; a claim it lacks claimNotHeld', async () => {
    const t = setup()
    const one = input({ credentialId: 'urn:uuid:membership-did-key', claims: ['givenName'] })
    expect(await giveCredential(t.ports, one)).toEqual({ result: 'refused', code: 'wouldOverDisclose' })
    const lacking = input({ claims: ['givenName', 'birthDate'] })
    expect(await giveCredential(t.ports, lacking)).toEqual({ result: 'refused', code: 'claimNotHeld' })
  })

  it('put:valueTooLarge is tooLarge, and the intent dropped', async () => {
    const t = setup()
    t.memory.failPut(() => refusal('vta/memory/put:valueTooLarge'))
    expect(await giveCredential(t.ports, input())).toEqual({ result: 'refused', code: 'tooLarge' })
    expect(t.intents.map.size).toBe(0)
    expect(t.given.map.size).toBe(0)
  })

  it('a present with no answer is unreachable, and the intent kept', async () => {
    const t = setup()
    t.ports.presenter = {
      present: async () => {
        throw new Error('timed out')
      },
    }
    expect(await giveCredential(t.ports, input())).toEqual({ result: 'unreachable' })
    expect(t.intents.map.size).toBe(1)
  })

  it('a consent hold is heldForApproval, and the intent kept', async () => {
    const t = setup()
    t.ports.presenter = {
      present: async () => {
        throw refusal('auth:consent_required', { reason: 'auth:consent_required', payloadDigest: 'd' })
      },
    }
    expect(await giveCredential(t.ports, input())).toEqual({ result: 'heldForApproval' })
    expect(t.intents.map.size).toBe(1)
  })

  it('decided here: a hold answered no (consentNotGiven) is heldForApproval, and the intent dropped', async () => {
    const t = setup()
    t.ports.presenter = {
      present: async () => {
        throw refusal(CONSENT_NOT_GIVEN)
      },
    }
    expect(await giveCredential(t.ports, input())).toEqual({ result: 'heldForApproval' })
    expect(t.intents.map.size).toBe(0)
  })

  it('decided here: a refusal the table does not name is malformedRequest, never a generic failure', async () => {
    const t = setup()
    t.ports.presenter = {
      present: async () => {
        throw refusal('permissionDenied')
      },
    }
    expect(await giveCredential(t.ports, input())).toEqual({ result: 'refused', code: 'malformedRequest' })
  })

  it('a credential the vault does not hold is notFound, before any present', async () => {
    const t = setup()
    expect(await giveCredential(t.ports, input({ credentialId: 'urn:uuid:unknown' }))).toEqual({
      result: 'refused',
      code: 'notFound',
    })
    expect(t.presents).toEqual([])
  })

  it('decided here: a format present does not serve is formatUnsupported, before any present', async () => {
    const t = setup()
    t.ports.credentialFacts = async () => ({ name: 'Mystery', issuer: ISSUER })
    expect(await giveCredential(t.ports, input())).toEqual({ result: 'refused', code: 'formatUnsupported' })
    expect(t.presents).toEqual([])
  })

  it('decided here: a presentation the envelope cannot read is formatUnsupported, and nothing is put', async () => {
    const t = setup()
    t.ports.presenter = { present: async () => ({ presentation: 'not-an-sd-jwt', disclosed: ['givenName'] }) }
    expect(await giveCredential(t.ports, input())).toEqual({ result: 'refused', code: 'formatUnsupported' })
    expect(t.memory.puts).toEqual([])
  })

  it('an envelope too large even as claims is tooLarge, and nothing is put', async () => {
    const t = setup()
    const huge = 'x'.repeat(70_000)
    t.ports.presenter = {
      present: async () => ({
        presentation: { verifiableCredential: [{ credentialSubject: { givenName: huge } }] },
        disclosed: ['givenName'],
      }),
    }
    t.ports.credentialFacts = async () => ({
      name: 'Big',
      format: 'eddsa-jcs-2022',
      issuer: ISSUER,
      subject: DID_KEY_SUBJECT,
    })
    expect(await giveCredential(t.ports, input({ claims: ['givenName'] }))).toEqual({
      result: 'refused',
      code: 'tooLarge',
    })
    expect(t.memory.puts).toEqual([])
  })

  it('a presentation over the cap is kept as its claims only', async () => {
    const t = setup()
    t.ports.presenter = {
      present: async () => ({
        presentation: {
          proof: 'p'.repeat(70_000),
          verifiableCredential: [{ credentialSubject: { givenName: 'Ada' } }],
        },
        disclosed: ['givenName'],
      }),
    }
    t.ports.credentialFacts = async () => ({
      name: 'Big proof',
      format: 'eddsa-jcs-2022',
      issuer: ISSUER,
      subject: DID_KEY_SUBJECT,
    })
    expect(await giveCredential(t.ports, input({ claims: ['givenName'] }))).toMatchObject({
      result: 'given',
      storedAs: 'claimsOnly',
    })
  })

  it.each([
    ['no claim', { claims: [] }],
    ['65 claims', { claims: Array.from({ length: 65 }, (_, i) => `c${i}`) }],
    ['an empty purpose', { purpose: '' }],
    ['a purpose over 256 characters', { purpose: 'p'.repeat(257) }],
  ])('decided here: %s is malformedRequest, before anything is written', async (_name, overrides) => {
    const t = setup()
    expect(await giveCredential(t.ports, input(overrides))).toEqual({ result: 'refused', code: 'malformedRequest' })
    expect(t.calls).toEqual([])
    expect(t.intents.map.size).toBe(0)
  })
})

describe('an unreachable put, and the retry (the brief\'s "Decided here")', () => {
  it('keeps the intent with no presentation in it, and the retry presents again with a new nonce', async () => {
    const t = setup()
    t.memory.failPut(() => new Error('no answer'))
    expect(await giveCredential(t.ports, input())).toEqual({ result: 'unreachable' })
    const kept = [...t.intents.map.values()]
    expect(kept).toHaveLength(1)
    expect(JSON.stringify(kept)).not.toContain('Ada')
    expect(t.given.map.size).toBe(0)

    t.memory.failPut(undefined)
    expect((await giveCredential(t.ports, input())).result).toBe('given')
    expect(t.presents).toHaveLength(2)
    expect(t.presents[0].nonce).not.toEqual(t.presents[1].nonce)
    expect(t.intents.map.size).toBe(0)
  })

  it("a put that landed and lost its answer is Keyring's own on the retry, overwritten, never keyTaken", async () => {
    const t = setup()
    t.memory.failPut(() => new Error('answer lost'), true)
    expect(await giveCredential(t.ports, input())).toEqual({ result: 'unreachable' })
    const landed = itemOf(t)!
    t.memory.failPut(undefined)
    expect((await giveCredential(t.ports, input())).result).toBe('given')
    expect(t.memory.puts[1].expectedVersion).toBe(landed.version)
    expect(t.given.map.size).toBe(1)
  })

  it('control: a given give completes the intent at once', async () => {
    const t = setup()
    expect((await giveCredential(t.ports, input())).result).toBe('given')
    expect(t.intents.map.size).toBe(0)
    expect(t.presents).toHaveLength(1)
  })
})

describe('the put never overwrites what Keyring did not write (step 6, ruling 6)', () => {
  const key = credentialItemKey('urn:uuid:degree-did-key')

  it('an item the agent wrote under the key is keyTaken, and left as it was', async () => {
    const t = setup()
    t.memory.seed(EDUCATION, key, 'the agent wrote this')
    expect(await giveCredential(t.ports, input())).toEqual({ result: 'refused', code: 'keyTaken' })
    expect(itemOf(t)!.value).toBe('the agent wrote this')
    expect(t.memory.puts).toEqual([])
    expect(t.intents.map.size).toBe(0)
  })

  it('control: an absent key is written with no expectedVersion', async () => {
    const t = setup()
    await giveCredential(t.ports, input())
    expect(t.memory.puts).toHaveLength(1)
    expect('expectedVersion' in t.memory.puts[0]).toBe(false)
  })

  it("control: Keyring's own item (its digest is the local record's) is a re-give, at the item's version", async () => {
    const t = setup()
    await giveCredential(t.ports, input())
    const first = itemOf(t)!
    expect((await giveCredential(t.ports, input({ claims: ['givenName'] }))).result).toBe('given')
    expect(t.memory.puts[1].expectedVersion).toBe(first.version)
    const read = readEnvelope(itemOf(t)!.value)
    expect(read.ok && read.envelope.claims).toEqual({ givenName: 'Ada' })
  })

  it("control: ruling 4's marker for the same credential is overwritten; one for another credential is not", async () => {
    const marker = (credentialId: string) =>
      JSON.stringify({
        type: 'keyring/credential-copy',
        version: 1,
        credentialId,
        name: 'University degree',
        format: 'sd-jwt-vc',
        issuer: ISSUER,
        claims: {},
        audience: AGENT.agentDid,
        givenAt: '2026-11-20T10:00:00Z',
        givenFor: 'Earlier',
        revoked: { at: '2026-11-21T10:00:00Z', reason: 'revoked' },
      })
    const same = setup()
    same.memory.seed(EDUCATION, key, marker('urn:uuid:degree-did-key'))
    expect((await giveCredential(same.ports, input())).result).toBe('given')

    const other = setup()
    other.memory.seed(EDUCATION, key, marker('urn:uuid:another'))
    expect(await giveCredential(other.ports, input())).toEqual({ result: 'refused', code: 'keyTaken' })
  })

  it('an item that changes between the read and the write (versionConflict) is keyTaken', async () => {
    const t = setup()
    await giveCredential(t.ports, input())
    // The re-give reads Keyring's own item; the agent writes the key before the put lands.
    const get = t.ports.memory.get
    t.ports.memory.get = async (item) => {
      const read = await get(item)
      t.memory.seed(item.contextId, item.key, 'the agent wrote this meanwhile')
      return read
    }
    expect(await giveCredential(t.ports, input())).toEqual({ result: 'refused', code: 'keyTaken' })
    expect(itemOf(t)!.value).toBe('the agent wrote this meanwhile')
  })
})

describe('the local record (givenStore, step 8)', () => {
  it('holds the digest of the value written and no claim value', async () => {
    const t = setup()
    await giveCredential(t.ports, input())
    const records = [...t.given.map.values()]
    expect(records).toEqual([
      {
        agentId: AGENT.id,
        memoryId: EDUCATION,
        key: credentialItemKey('urn:uuid:degree-did-key'),
        credentialId: 'urn:uuid:degree-did-key',
        name: 'University degree',
        givenAt: new Date(FIXTURE_NOW).toISOString(),
        validUntil: '2030-01-01T00:00:00.000Z',
        digest: valueDigest(itemOf(t)!.value),
        format: 'sd-jwt-vc',
        issuer: ISSUER,
        givenFor: 'Apply for the course on my behalf',
        audience: AGENT.agentDid,
      },
    ])
    expect(JSON.stringify(records)).not.toContain('Ada')
    expect(JSON.stringify(records)).not.toContain('BSc')
  })

  it('control: the memory item itself holds the claim values', async () => {
    const t = setup()
    await giveCredential(t.ports, input())
    expect(itemOf(t)!.value).toContain('Ada')
  })

  it('the digest is the SHA-256 of the UTF-8 bytes, hex', () => {
    expect(valueDigest('é')).toBe(createHash('sha256').update('é', 'utf8').digest('hex'))
  })
})

describe('the item key', () => {
  it('percent-encodes the id, so no / follows the prefix', () => {
    expect(credentialItemKey('urn:uuid:a/b c')).toBe('credential/urn%3Auuid%3Aa%2Fb%20c')
  })
})

describe("credentialFactsOf (the vault's get 0.2 answer)", () => {
  const di = (proof: unknown) => ({
    format: 'ldp_vc',
    credential: {
      id: 'urn:uuid:m',
      type: ['VerifiableCredential', 'MembershipCredential'],
      issuer: { id: ISSUER },
      validUntil: '2027-01-01T00:00:00Z',
      credentialStatus: { type: 'BitstringStatusListEntry', statusListIndex: '7' },
      credentialSubject: { id: DID_KEY_SUBJECT, memberOf: 'Lab' },
      proof,
    },
  })

  it('a Data Integrity eddsa-jcs-2022 credential: its format, issuer, subject, validity, status and type as name', () => {
    expect(credentialFactsOf(di({ cryptosuite: 'eddsa-jcs-2022' }), 'urn:uuid:m')).toEqual({
      name: 'MembershipCredential',
      format: 'eddsa-jcs-2022',
      issuer: ISSUER,
      subject: DID_KEY_SUBJECT,
      validUntil: '2027-01-01T00:00:00Z',
      status: { type: 'BitstringStatusListEntry', statusListIndex: '7' },
    })
  })

  it('control: another suite, or a proof set with one, leaves the format undefined', () => {
    expect(credentialFactsOf(di({ cryptosuite: 'ecdsa-rdfc-2019' }), 'urn:uuid:m')?.format).toBeUndefined()
    expect(
      credentialFactsOf(di([{ cryptosuite: 'eddsa-jcs-2022' }, { cryptosuite: 'bbs-2023' }]), 'urn:uuid:m')?.format
    ).toBeUndefined()
  })

  it('an SD-JWT-VC given as credentialBase64: sd-jwt-vc, its iss, exp and vct', () => {
    const payload = { iss: ISSUER, vct: 'Degree', exp: 1893456000, _sd: [] }
    const compact = `${b64url('{}')}.${b64url(JSON.stringify(payload))}.c2ln~`
    expect(
      credentialFactsOf({ format: 'dc+sd-jwt', credentialBase64: Buffer.from(compact).toString('base64') }, 'urn:x')
    ).toEqual({ name: 'Degree', format: 'sd-jwt-vc', issuer: ISSUER, validUntil: '2030-01-01T00:00:00.000Z' })
  })

  it("a Data Integrity credential's subject: credentialSubject.id, one id across several, else not read", () => {
    const withSubject = (credentialSubject: unknown) => {
      const answer = di({ cryptosuite: 'eddsa-jcs-2022' })
      return credentialFactsOf({ ...answer, credential: { ...answer.credential, credentialSubject } }, 'urn:uuid:m')
    }
    expect(withSubject({ id: PERSONA_SUBJECT, memberOf: 'Lab' })?.subject).toBe(PERSONA_SUBJECT)
    expect(withSubject([{ id: DID_KEY_SUBJECT }, { id: DID_KEY_SUBJECT, a: 1 }])?.subject).toBe(DID_KEY_SUBJECT)
    // Not read: no id, an id not a string, two different ids, a subject that is not an object, none at all.
    for (const unread of [
      { memberOf: 'Lab' },
      { id: 7 },
      [{ id: DID_KEY_SUBJECT }, { id: PERSONA_SUBJECT }],
      [{ id: DID_KEY_SUBJECT }, { memberOf: 'Lab' }],
      'did:key:z6MkNotAnObject',
      undefined,
    ]) {
      const facts = withSubject(unread)
      expect(facts?.issuer).toBe(ISSUER)
      expect(facts && 'subject' in facts).toBe(false)
    }
  })

  it("an SD-JWT-VC's subject is its sub (control: no sub, no subject)", () => {
    const factsOf = (payload: Record<string, unknown>) => {
      const compact = `${b64url('{}')}.${b64url(JSON.stringify(payload))}.c2ln~`
      return credentialFactsOf({ format: 'dc+sd-jwt', credentialBase64: Buffer.from(compact).toString('base64') }, 'u')
    }
    expect(factsOf({ iss: ISSUER, vct: 'Degree', sub: DID_KEY_SUBJECT })?.subject).toBe(DID_KEY_SUBJECT)
    expect(factsOf({ iss: ISSUER, vct: 'Degree', sub: PERSONA_SUBJECT })?.subject).toBe(PERSONA_SUBJECT)
    // control:
    expect(factsOf({ iss: ISSUER, vct: 'Degree' })?.subject).toBeUndefined()
    expect(factsOf({ iss: ISSUER, vct: 'Degree', sub: 7 })?.subject).toBeUndefined()
  })

  it('a JWT payload in unpadded base64url of any length is read (K23-e; control: a length a multiple of 3)', () => {
    // Each payload's base64url length mod 4 is 2, 3 and 0: only the last decodes as padded base64 would.
    for (const extra of ['a', 'ab', 'abc']) {
      const payload = { iss: ISSUER, vct: 'Degree', x: extra, _sd: ['-_'] }
      const compact = `${b64url('{"alg":"EdDSA"}')}.${b64url(JSON.stringify(payload))}.c2ln~`
      expect(
        credentialFactsOf({ format: 'dc+sd-jwt', credentialBase64: Buffer.from(compact).toString('base64') }, 'u')
          ?.issuer
      ).toBe(ISSUER)
    }
  })

  it('no credential, or one with no issuer, is undefined', () => {
    expect(credentialFactsOf({}, 'urn:x')).toBeUndefined()
    expect(credentialFactsOf({ credential: { id: 'urn:x' } }, 'urn:x')).toBeUndefined()
  })
})
