/**
 * The reconcile of given credentials and telling the agent (step 7.23, the brief's K23-d): ruling 4's marker, ruling
 * 5's chat message (interim (a)) and ruling 6's changed item (interim (a)). Every item here was given from a vault
 * credential with a `did:key` subject, the only kind vta 0.87.2 presents (VTI-45).
 */
import { setAgentConnectEnabled } from '../../agentConnectFlag'
import { setAgentRoomsEnabled } from '../../agentRoomsFlag'
import { agentRecord, FIXTURE_NOW } from '../../testing/fixtures'
import type { AgentConnection } from '../../types'
import { envelopeText, readEnvelope, type CredentialEnvelope } from '../envelope'
import { givenKey, valueDigest, type GivenCredential, type GivenCredentialPort } from '../givenStore'
import {
  credentialRemovedText,
  reconcileGivenCredentials,
  removalKey,
  removalReason,
  type ReconcileGivenPorts,
  type RemovalIntent,
  type VaultStatus,
} from '../reconcile'

jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))

const MEMORY = 'keyring-memory-educat1on'
const CREDENTIAL = 'urn:uuid:membership-held'
const KEY = 'credential/urn%3Auuid%3Amembership-held'
const AGENT = 'did:key:z6MkNotesHelperFixture'

const live: CredentialEnvelope = {
  type: 'keyring/credential-copy',
  version: 1,
  credentialId: CREDENTIAL,
  name: 'Membership',
  format: 'eddsa-jcs-2022',
  issuer: 'did:webvh:issuer.example',
  presentation: { type: ['VerifiablePresentation'] },
  claims: { givenName: 'Ada', memberOf: 'Example Community' },
  validUntil: '2027-11-26T12:00:00.000Z',
  audience: AGENT,
  givenAt: '2026-11-20T12:00:00.000Z',
  givenFor: 'For booking my travel',
}
const LIVE_TEXT = envelopeText(live)

function setup(
  options: {
    status?: VaultStatus
    agent?: AgentConnection
    item?: string | null
    record?: Partial<GivenCredential>
    tell?: boolean
  } = {}
) {
  const memory = new Map<string, { value: string; version: number }>()
  if (options.item !== null) memory.set(KEY, { value: options.item ?? LIVE_TEXT, version: 3 })
  const records = new Map<string, GivenCredential>()
  const record: GivenCredential = {
    agentId: AGENT,
    memoryId: MEMORY,
    key: KEY,
    credentialId: CREDENTIAL,
    name: 'Membership',
    givenAt: live.givenAt,
    validUntil: live.validUntil,
    digest: valueDigest(LIVE_TEXT),
    ...options.record,
  }
  records.set(givenKey(AGENT, MEMORY, KEY), record)
  const given: GivenCredentialPort = {
    list: async () => [...records.values()],
    get: async (a, m, k) => records.get(givenKey(a, m, k)),
    put: async (r) => void records.set(givenKey(r.agentId, r.memoryId, r.key), { ...r }),
    getIntent: async () => undefined,
    putIntent: async () => undefined,
    deleteIntent: async () => undefined,
    listIntents: async () => [],
  }
  const intents = new Map<string, RemovalIntent>()
  const told: { agentId: string; text: string; key: string }[] = []
  const writes: { key: string; value: string; expectedVersion?: number }[] = []
  const deletes: string[] = []
  const agent = options.agent ?? agentRecord()
  const ports: ReconcileGivenPorts = {
    clock: () => FIXTURE_NOW,
    given,
    intents: {
      list: async () => [...intents.values()],
      put: async (i) => void intents.set(removalKey(i), { ...i }),
      delete: async (i) => void intents.delete(removalKey(i)),
    },
    connections: { get: async (id) => (id === agent.id ? agent : undefined) },
    vta: {
      memoryGet: async ({ key }) => memory.get(key),
      memoryPut: async ({ key, value, expectedVersion }) => {
        writes.push({ key, value, expectedVersion })
        const version = (memory.get(key)?.version ?? 0) + 1
        memory.set(key, { value, version })
        return { version }
      },
      memoryDelete: async ({ key }) => {
        deletes.push(key)
        memory.delete(key)
      },
    },
    statuses: async () => new Map(options.status ? [[CREDENTIAL, options.status]] : []),
    removedText: async (i) => credentialRemovedText(i.name, 'Education', i.reason),
    ...(options.tell === false
      ? {}
      : {
          tell: jest.fn(async (agentId: string, text: string, item: { key: string }) => {
            told.push({ agentId, text, key: item.key })
          }),
        }),
  }
  return { ports, memory, records, intents, told, writes, deletes }
}

const REVOKED: VaultStatus = { status: 'revoked', lifecycle: 'active' }
const VALID: VaultStatus = { status: 'valid', lifecycle: 'active' }
const stateOf = (states: Map<string, string>) => states.get(givenKey(AGENT, MEMORY, KEY))

beforeEach(() => {
  setAgentConnectEnabled(true)
  setAgentRoomsEnabled(true)
})
afterEach(() => {
  setAgentRoomsEnabled(false)
  setAgentConnectEnabled(false)
})

describe('reconcileGivenCredentials: a revoked credential (ruling 4, ruling 5)', () => {
  it('overwrites the item with the marker at its version, and sends the agent one chat message', async () => {
    const { ports, memory, writes, told, records, intents } = setup({ status: REVOKED })
    expect(stateOf(await reconcileGivenCredentials(ports))).toBe('revoked')
    expect(writes).toEqual([{ key: KEY, value: expect.any(String), expectedVersion: 3 }])
    const read = readEnvelope(memory.get(KEY)!.value)
    expect(read).toMatchObject({ ok: true, state: 'revoked' })
    expect(read.ok && read.envelope).toMatchObject({
      credentialId: CREDENTIAL,
      claims: {},
      revoked: { reason: 'revoked' },
    })
    expect(memory.get(KEY)!.value).not.toContain('Ada')
    expect(told).toEqual([
      {
        agentId: AGENT,
        text: 'Keyring: "Membership" was revoked, so it has been removed from the memory "Education". Stop using what it said.',
        key: KEY,
      },
    ])
    expect([...records.values()][0]).toMatchObject({
      removed: { reason: 'revoked' },
      digest: valueDigest(memory.get(KEY)!.value),
    })
    expect(intents.size).toBe(0)
  })

  it('control: a valid credential writes nothing and sends nothing', async () => {
    const { ports, writes, told } = setup({ status: VALID })
    expect(stateOf(await reconcileGivenCredentials(ports))).toBe('valid')
    expect(writes).toEqual([])
    expect(told).toEqual([])
  })

  it('a second reconcile sends no second message, and writes no second marker', async () => {
    const { ports, writes, told } = setup({ status: REVOKED })
    await reconcileGivenCredentials(ports)
    await reconcileGivenCredentials(ports)
    expect(told).toHaveLength(1)
    expect(writes).toHaveLength(1)
  })

  it('control: a crash between the marker and the message sends the message once, on the next run', async () => {
    const { ports, writes, told, intents } = setup({ status: REVOKED })
    const tell = ports.tell!
    ports.tell = async () => {
      throw new Error('the app was closed before the message went')
    }
    await reconcileGivenCredentials(ports)
    expect(writes).toHaveLength(1)
    expect(told).toEqual([])
    expect(intents.size).toBe(1)
    ports.tell = tell
    await reconcileGivenCredentials(ports)
    await reconcileGivenCredentials(ports)
    expect(told).toHaveLength(1)
    expect(writes).toHaveLength(1)
    expect(intents.size).toBe(0)
  })

  it("a revoked agent's items are still marked, and no message is sent to it", async () => {
    const { ports, writes, told, intents } = setup({ status: REVOKED, agent: agentRecord({ state: 'revoked' }) })
    expect(stateOf(await reconcileGivenCredentials(ports))).toBe('revoked')
    expect(writes).toHaveLength(1)
    expect(told).toEqual([])
    expect(intents.size).toBe(0)
  })

  it('control: an active agent is told', async () => {
    const { ports, told } = setup({ status: REVOKED, agent: agentRecord({ state: 'active' }) })
    await reconcileGivenCredentials(ports)
    expect(told).toHaveLength(1)
  })

  it('an expired agent (its entry gone) is marked and still told: the memory outlives the entry', async () => {
    const { ports, writes, told } = setup({ status: REVOKED, agent: agentRecord({ state: 'expired' }) })
    await reconcileGivenCredentials(ports)
    expect(writes).toHaveLength(1)
    expect(told).toHaveLength(1)
  })

  it('with no way to tell the agent yet, the intent waits, and the agent is told once one is given', async () => {
    const { ports, told, intents } = setup({ status: REVOKED, tell: false })
    await reconcileGivenCredentials(ports)
    expect(intents.size).toBe(1)
    ports.tell = async (agentId, text, item) => void told.push({ agentId, text, key: item.key })
    await reconcileGivenCredentials(ports)
    expect(told).toHaveLength(1)
    expect(intents.size).toBe(0)
  })
})

describe('reconcileGivenCredentials: never told before the item is removed', () => {
  it('a marker put that failed leaves the intent; the next run writes the marker before it tells, and tells once', async () => {
    const { ports, told, writes, intents } = setup({ status: REVOKED })
    const put = ports.vta.memoryPut
    const order: string[] = []
    ports.vta.memoryPut = async () => {
      throw new Error('the VTA did not answer the marker')
    }
    await reconcileGivenCredentials(ports)
    expect(intents.size).toBe(1)
    expect(told).toEqual([])
    ports.vta.memoryPut = async (item) => {
      order.push('marker')
      return put(item)
    }
    const tell = ports.tell!
    ports.tell = async (...args) => {
      order.push('told')
      return tell(...args)
    }
    await reconcileGivenCredentials(ports)
    expect(order).toEqual(['marker', 'told'])
    expect(told).toHaveLength(1)
    expect(writes).toHaveLength(1)
    expect(intents.size).toBe(0)
  })
})

describe('reconcileGivenCredentials: expiry and the lifecycle', () => {
  it('expired by the vault is marked expired, with the expired line', async () => {
    const { ports, told, memory } = setup({ status: { status: 'expired' } })
    expect(stateOf(await reconcileGivenCredentials(ports))).toBe('expired')
    expect(readEnvelope(memory.get(KEY)!.value)).toMatchObject({ ok: true, state: 'expired' })
    expect(told[0].text).toBe(
      'Keyring: "Membership" expired, so it has been removed from the memory "Education". Stop using what it said.'
    )
  })

  it("validUntil passed by the phone's clock is expired, whatever the vault says", async () => {
    const { ports } = setup({ status: VALID, record: { validUntil: new Date(FIXTURE_NOW - 1000).toISOString() } })
    expect(stateOf(await reconcileGivenCredentials(ports))).toBe('expired')
  })

  it('a lifecycle other than active removes it; unknown, and a credential the vault does not list, change nothing', () => {
    expect(removalReason({}, { status: 'valid', lifecycle: 'archived' }, FIXTURE_NOW)).toBe('revoked')
    expect(removalReason({}, { status: 'valid', lifecycle: 'deleted' }, FIXTURE_NOW)).toBe('revoked')
    expect(removalReason({}, { status: 'unknown' }, FIXTURE_NOW)).toBeUndefined()
    expect(removalReason({}, undefined, FIXTURE_NOW)).toBeUndefined()
    // control
    expect(removalReason({}, { status: 'revoked' }, FIXTURE_NOW)).toBe('revoked')
  })
})

describe('reconcileGivenCredentials: a changed item (ruling 6)', () => {
  it('an item the agent rewrote is changed, and is not overwritten', async () => {
    const { ports, writes, memory } = setup({ status: VALID, item: 'the agent rewrote this' })
    expect(stateOf(await reconcileGivenCredentials(ports))).toBe('changed')
    expect(writes).toEqual([])
    expect(memory.get(KEY)!.value).toBe('the agent rewrote this')
  })

  it('control: the same value Keyring wrote is valid', async () => {
    const { ports } = setup({ status: VALID })
    expect(stateOf(await reconcileGivenCredentials(ports))).toBe('valid')
  })

  it('a marker on an item Keyring has not removed was written by someone else: changed', async () => {
    const forged = envelopeText({
      ...live,
      presentation: undefined,
      claims: {},
      revoked: { at: live.givenAt, reason: 'revoked' },
    })
    const { ports, writes } = setup({ status: VALID, item: forged })
    expect(stateOf(await reconcileGivenCredentials(ports))).toBe('changed')
    expect(writes).toEqual([])
  })

  it('an item the agent deleted is changed', async () => {
    const { ports } = setup({ status: VALID, item: null })
    expect(stateOf(await reconcileGivenCredentials(ports))).toBe('changed')
  })

  it('a revoked credential is marked even when its item was changed: removing the content wins', async () => {
    const edited = envelopeText({ ...live, claims: { givenName: 'Not Ada' } })
    const { ports, memory, writes } = setup({ status: REVOKED, item: edited })
    await reconcileGivenCredentials(ports)
    expect(writes).toHaveLength(1)
    expect(readEnvelope(memory.get(KEY)!.value)).toMatchObject({ ok: true, state: 'revoked' })
  })

  it('a revoked credential whose item is no longer an envelope for it is deleted; the marker is kept on the phone', async () => {
    const { ports, memory, deletes, records, told } = setup({ status: REVOKED, item: 'not an envelope at all' })
    expect(stateOf(await reconcileGivenCredentials(ports))).toBe('revoked')
    expect(deletes).toEqual([KEY])
    expect(memory.has(KEY)).toBe(false)
    expect([...records.values()][0].removed).toMatchObject({ reason: 'revoked' })
    expect(told).toHaveLength(1)
  })
})

describe('reconcileGivenCredentials: behind the P1 switch', () => {
  it('with the switch off it reads nothing, writes nothing and answers nothing', async () => {
    setAgentRoomsEnabled(false)
    const { ports, writes, told } = setup({ status: REVOKED })
    const statuses = jest.spyOn(ports, 'statuses')
    expect((await reconcileGivenCredentials(ports)).size).toBe(0)
    expect(statuses).not.toHaveBeenCalled()
    expect(writes).toEqual([])
    expect(told).toEqual([])
  })

  it('control: with the switch on, the same reconcile reads and marks', async () => {
    const { ports, writes } = setup({ status: REVOKED })
    expect((await reconcileGivenCredentials(ports)).size).toBe(1)
    expect(writes).toHaveLength(1)
  })
})
