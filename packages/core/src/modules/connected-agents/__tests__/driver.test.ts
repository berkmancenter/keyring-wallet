/**
 * The connect driver (plan §7.7): the real pairing machine over the real carriage, with fakes for the owner's VTA.
 * P0 pairs by the fallback; a confirmed pairing is stored, and is `active` only once its VDC grant is issued and stored
 * (#1060 finding 19).
 */
import type { AccessEntry, AgentAccessPort } from '../carriage'
import { AgentConnectDriver, ConnectionRecords, type DriverPorts, personaSigningKeyId, unservedOob } from '../driver'
import { isContactStatus, statusOf } from '../status'
import { deriveHandle } from '../handle'
import type { LockoutStore } from '../lockout'
import {
  NOT_FINISHED_AFTER_MS,
  TEMPORARY_GRANT_MS,
  type AgentConnectChoice,
  type PairingLink,
  type SpentRequestStore,
} from '../pairing'
import { agentRecord, refusalError, vtaGrantRefusal } from '../testing/fixtures'
import type { AgentConnection } from '../types'
import { KEYS_SIGN_DOCUMENT_TASK, type VdcSignPort } from '../vdc'

jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))

const VTA = 'did:webvh:QmVta:vta.example.org'
const PERSONA = 'did:webvh:QmPersona:persona.example.org'
/** The persona's signing key as its VTA names it (VTI 3a1abb27 matches a listed key scope against this exactly). */
const PERSONA_KEY_ID = "m/26'/2'/2'/1'"
const K_T = 'did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK'
const K_A = 'did:key:z6MkiTBz1ymuepAQ4HEHYSF1H8quG5GLVVQR3djdX3mDooWp'
const ID = 'q3Vn7Zk2Xo9Rt1LwPb4HdA'
const T0 = Date.parse('2026-11-26T12:00:00Z')
const MEMORY = 'keyring-memory-aaaaaaaaaa'

const choice = (): AgentConnectChoice => ({
  name: 'Notes helper',
  ownerPersonaDid: PERSONA,
  memoryContexts: [MEMORY],
  purposes: ['personalisation', 'taskExecution'],
})

const fallbackLink = (): PairingLink => ({
  kind: 'fallback',
  agentDid: K_T,
  requestId: ID,
  exp: Math.floor(T0 / 1000) + 300,
})

class MemoryRecords implements ConnectionRecords {
  public records = new Map<string, AgentConnection>()
  public async list() {
    return [...this.records.values()]
  }
  public async get(id: string) {
    return this.records.get(id)
  }
  private queue: Promise<unknown> = Promise.resolve()
  /** Called once, by the next findByKey, before it answers: lets a test land another writer's change just then. */
  public beforeNextFind?: () => void
  // One queue for every write of the fake, as the store has one lock per record.
  private locked<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work)
    this.queue = next.catch(() => undefined)
    return next
  }
  public put(record: AgentConnection) {
    return this.locked(async () => {
      this.records.set(record.id, JSON.parse(JSON.stringify(record)))
    })
  }
  public update(id: string, change: (r: AgentConnection) => AgentConnection) {
    return this.upsert(id, (r) => (r ? change(r) : undefined))
  }
  public upsert(id: string, decide: (r: AgentConnection | undefined) => AgentConnection | undefined) {
    return this.locked(async () => {
      const stored = this.records.get(id)
      const current = stored ? (JSON.parse(JSON.stringify(stored)) as AgentConnection) : undefined
      const next = decide(current)
      if (next === undefined || next === current) return current
      this.records.set(id, JSON.parse(JSON.stringify(next)))
      return next
    })
  }
  public remove(id: string) {
    return this.locked(async () => {
      this.records.delete(id)
    })
  }
  public async findByKey(did: string) {
    const hook = this.beforeNextFind
    this.beforeNextFind = undefined
    hook?.()
    return [...this.records.values()].find((r) => r.id === did || r.agentDid === did)
  }
}

class MemorySpent implements SpentRequestStore {
  public ids = new Set<string>()
  public async has(id: string) {
    return this.ids.has(id)
  }
  public async add(id: string) {
    this.ids.add(id)
  }
}

class MemoryLockout implements LockoutStore {
  public times: number[] = []
  public async load() {
    return [...this.times]
  }
  public async save(times: number[]) {
    this.times = [...times]
  }
}

/** The owner's VTA: the access list (the entry the test makes the agent rotate to) and the persona's signer. */
function fakeVta() {
  const grants: Parameters<AgentAccessPort['grantApplication']>[0][] = []
  let listed: { entry: AccessEntry; deviceId?: string; kind?: string } | undefined
  let signing: 'ok' | 'fail' = 'ok'
  let grantAnswers = true
  let duringSign: () => Promise<void> = async () => undefined
  const signed: Record<string, unknown>[] = []
  const access: AgentAccessPort = {
    async grantApplication(grant) {
      // A VTA that does not answer: the grant may or may not have been written.
      if (!grantAnswers) throw new Error('no answer')
      // As a VTA: an entry it cannot hold is refused, not taken.
      const refusal = vtaGrantRefusal(grant)
      if (refusal) throw refusalError(refusal)
      grants.push(grant)
      return { entry: {} }
    },
    async findAgentEntries() {
      return { complete: true, matches: listed ? [listed] : [] }
    },
    async narrowOrWidenCapabilities() {
      return {}
    },
  }
  const vdcSign: VdcSignPort = {
    async task(type, payload) {
      expect(type).toBe(KEYS_SIGN_DOCUMENT_TASK)
      if (signing === 'fail') throw new Error('unreachable')
      await duringSign()
      signed.push(payload)
      const document = payload.document as Record<string, unknown>
      const proof = { type: 'DataIntegrityProof', cryptosuite: 'eddsa-jcs-2022', verificationMethod: payload.keyId }
      return { keyId: payload.keyId, signerDid: document.issuer, document: { ...document, proof }, proof }
    },
  }
  return {
    access,
    vdcSign,
    grants,
    signed,
    /** The agent registered, then swapped K_t for K_a: the entry as the VTA lists it now, with what was granted. */
    rotate: (over: Partial<AccessEntry> = {}) => {
      const g = grants[grants.length - 1]
      listed = {
        entry: {
          subject: K_A,
          role: 'application',
          act: { stated: 'contexts', contexts: [...g.contexts] },
          capabilityScope: { stated: 'listed', capabilities: [...g.capabilities] },
          purposes: { scope: 'listed', purposes: [...g.purposes] },
          keys: { scope: 'none' },
          expiresAt: g.expiresAt,
          ...over,
        },
        deviceId: 'dev-1',
        kind: 'ai-agent',
      }
    },
    /** The next grants get no answer. */
    silenceGrants: () => {
      grantAnswers = false
    },
    failSigning: () => {
      signing = 'fail'
    },
    restoreSigning: () => {
      signing = 'ok'
    },
    whileSigning: (f: () => Promise<void>) => {
      duringSign = f
    },
  }
}

async function setup(
  existing: AgentConnection[] = [],
  removeLeftover?: (id: string) => Promise<{ ok: boolean }>,
  // As `connectedAgentsServices` passes it: the persona record's VTA keyId. `null`: the port is not given.
  signingKeyIdOf: DriverPorts['signingKeyIdOf'] | null = async (did) => {
    if (did !== PERSONA) throw new Error(`no VTA signing keyId recorded for persona ${did}`)
    return PERSONA_KEY_ID
  }
) {
  let now = T0
  const vta = fakeVta()
  const connections = new MemoryRecords()
  for (const r of existing) await connections.put(r)
  const phases: string[] = []
  const driver = await AgentConnectDriver.create(
    {
      ...(removeLeftover ? { removeLeftover } : {}),
      ...(signingKeyIdOf ? { signingKeyIdOf } : {}),
      clock: () => now,
      vtaDid: VTA,
      access: vta.access,
      vdcSign: vta.vdcSign,
      verify: async () => true,
      administrator: { did: 'did:peer:2.admin', sign: async (d) => d },
      connections,
      lockoutStore: new MemoryLockout(),
      spent: new MemorySpent(),
    },
    (s) => phases.push(s.phase)
  )
  return {
    driver,
    vta,
    connections,
    phases,
    advance: (ms: number) => {
      now += ms
    },
  }
}

async function pairToConfirmed(t: Awaited<ReturnType<typeof setup>>, chosen: AgentConnectChoice = choice()) {
  await t.driver.start(chosen)
  await t.driver.scan(fallbackLink())
  expect(t.driver.state.phase).toBe('awaitingApproval')
  await t.driver.approve()
  expect(t.driver.state.phase).toBe('awaitingEnrolment')
  t.vta.rotate()
  expect((await t.driver.poll()).phase).toBe('confirmed')
  return t.driver.settled()
}

describe('the P0 fallback through the driver', () => {
  it('grants for K_t, confirms on the rotated entry, stores the record and its VDC grant, and only then is active', async () => {
    const t = await setup()
    expect(await pairToConfirmed(t)).toEqual({ state: 'active' })
    expect(t.vta.grants).toHaveLength(1)
    expect(t.vta.grants[0]).toMatchObject({
      subject: K_T,
      contexts: [MEMORY],
      purposes: ['personalisation', 'taskExecution'],
    })
    const record = t.connections.records.get(K_A)
    expect(record).toMatchObject({
      id: K_A,
      agentDid: K_A,
      deviceId: 'dev-1',
      vtaDid: VTA,
      ownerPersonaDid: PERSONA,
      memoryContexts: [MEMORY],
      contexts: [MEMORY],
      pendingContexts: [],
      capabilities: ['memory-read', 'memory-write'],
      grantType: 'temporary',
      state: 'active',
      keyChanged: false,
      answersOthers: false,
    })
    expect(record?.handle).toBe(
      deriveHandle('Notes helper', K_A, []).ok && (deriveHandle('Notes helper', K_A, []) as { handle: string }).handle
    )
    const grant = record?.vdcGrant as { issuer?: string; credentialSubject?: { id?: string }; proof?: unknown }
    expect(grant.issuer).toBe(PERSONA)
    expect(grant.credentialSubject?.id).toBe(K_A)
    expect(grant.proof).toBeDefined()
    expect(t.vta.signed[0].keyId).toBe(PERSONA_KEY_ID)
  })

  it("the handle check knows the owner's other agents", async () => {
    const first = deriveHandle('Notes helper', K_A, [])
    if (!first.ok) throw new Error('no handle')
    const other: AgentConnection = {
      id: 'did:key:z6MkOther',
      name: 'Notes helper',
      handle: first.handle,
      agentDid: 'did:key:z6MkOther',
      deviceId: 'dev-0',
      ownerPersonaDid: PERSONA,
      vtaDid: VTA,
      contexts: [],
      memoryContexts: [],
      pendingContexts: [],
      capabilities: [],
      purposes: ['personalisation'],
      grantType: 'persistent',
      answersOthers: false,
      state: 'active',
      keyChanged: false,
      createdAt: new Date(T0).toISOString(),
    }
    const t = await setup([other])
    await pairToConfirmed(t)
    const handle = t.connections.records.get(K_A)?.handle
    expect(handle).not.toBe(first.handle)
    expect(handle).toBe((deriveHandle('Notes helper', K_A, [first.handle]) as { handle: string }).handle)
  })
})

describe('a grant that cannot be issued (#1060 finding 19)', () => {
  it('leaves the record pairing, not listed; a later reconcile issues it and makes it active', async () => {
    const t = await setup()
    t.vta.failSigning()
    expect(await pairToConfirmed(t)).toEqual({ state: 'pairing', reason: 'vdc' })
    expect(t.connections.records.get(K_A)?.state).toBe('pairing')
    expect(t.connections.records.get(K_A)?.vdcGrant).toBeUndefined()
    t.vta.restoreSigning()
    await t.driver.reconcilePairing()
    expect(t.connections.records.get(K_A)?.state).toBe('active')
  })

  // Brendan's side (Notes 01:54Z): the catch said nothing, so an agent left `pairing` was never introduced, silently.
  it("a grant that cannot be issued is said, by the error's name only", async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const t = await setup()
      t.vta.failSigning()
      await pairToConfirmed(t)
      const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('the grant was not issued'))
      expect(lines).toEqual(['[ConnectedAgents:Pairing] the grant was not issued: Error'])
      // Never the error's words.
      expect(lines.join('\n')).not.toContain('unreachable')
    } finally {
      warn.mockRestore()
    }
  })

  it('ten minutes after the pairing, a grant still not issued is Not finished', async () => {
    const t = await setup()
    t.vta.failSigning()
    await pairToConfirmed(t)
    t.advance(NOT_FINISHED_AFTER_MS - 1)
    await t.driver.reconcilePairing()
    expect(t.connections.records.get(K_A)?.state).toBe('pairing')
    t.advance(1)
    await t.driver.reconcilePairing()
    expect(t.connections.records.get(K_A)?.state).toBe('notFinished')
  })
})

describe('a pairing row made through another VTA than the one linked now', () => {
  const row = (over: Partial<AgentConnection> = {}) =>
    agentRecord({
      id: K_A,
      agentDid: K_A,
      state: 'pairing',
      ownerPersonaDid: PERSONA,
      vtaDid: 'did:webvh:vta.example:elsewhere',
      createdAt: new Date(T0).toISOString(),
      ...over,
    })

  it('is not issued a grant and is not marked "Not finished", past the ten minutes too', async () => {
    const { vdcGrant: _none, ...pairing } = row()
    const t = await setup([pairing as AgentConnection])
    await t.driver.reconcilePairing()
    t.advance(NOT_FINISHED_AFTER_MS + 1)
    expect(await t.driver.reconcilePairing()).toEqual({ endsNotWritten: 0 })
    expect(t.vta.signed).toEqual([])
    expect(t.connections.records.get(K_A)).toMatchObject({ state: 'pairing' })
    expect(t.connections.records.get(K_A)?.vdcGrant).toBeUndefined()
  })

  it('control: the same row made through the linked VTA is issued its grant', async () => {
    const { vdcGrant: _none, ...pairing } = row({ vtaDid: VTA })
    const t = await setup([pairing as AgentConnection])
    await t.driver.reconcilePairing()
    expect(t.connections.records.get(K_A)?.state).toBe('active')
  })
})

describe('auth/oob while no VTA serves it (P0)', () => {
  it('an auth/oob code ends as unsupported, and nothing is written', async () => {
    const t = await setup()
    await t.driver.start(choice())
    const end = await t.driver.scan({ kind: 'oob', vtaDid: VTA, requestId: ID, exp: Math.floor(T0 / 1000) + 300 })
    expect(end).toMatchObject({ phase: 'failed', reason: 'unsupported' })
    expect(t.connections.records.size).toBe(0)
    expect(t.vta.grants).toHaveLength(0)
    expect(await unservedOob.send(VTA, {})).toEqual({ refused: 'auth/oob/claim:unsupportedType' })
  })

  it('control: a code for a VTA this phone does not administer is refused before any call', async () => {
    const t = await setup()
    await t.driver.start(choice())
    const end = await t.driver.scan({
      kind: 'oob',
      vtaDid: 'did:webvh:QmOther:other.example.org',
      requestId: ID,
      exp: Math.floor(T0 / 1000) + 300,
    })
    expect(end).toMatchObject({ phase: 'failed', reason: 'foreign-vta' })
  })
})

describe('what an ended pairing leaves at the VTA is recorded as Not finished (§3.10)', () => {
  async function toEnrolment(t: Awaited<ReturnType<typeof setup>>) {
    await t.driver.start(choice())
    await t.driver.scan(fallbackLink())
    await t.driver.approve()
    expect(t.driver.state.phase).toBe('awaitingEnrolment')
  }

  it("a cancel after the grant: K_t's entry is a Not finished row, never a contact", async () => {
    const t = await setup()
    await toEnrolment(t)
    expect((await t.driver.cancel()).phase).toBe('cancelled')
    expect(await t.driver.settled()).toEqual({ state: 'notFinished', subject: K_T })
    const record = t.connections.records.get(K_T)
    expect(record).toMatchObject({ id: K_T, name: 'Notes helper', vtaDid: VTA, state: 'notFinished', handle: '' })
    // the entry's expiry as the grant set it, so Remove can drop the row once it has passed (#1060 finding 24, 3A)
    expect(Date.parse(record?.expiresAt ?? '')).toBe(T0 + TEMPORARY_GRANT_MS)
    expect(statusOf(record as AgentConnection, T0)).toBe('notFinished')
    expect(isContactStatus(statusOf(record as AgentConnection, T0))).toBe(false)
  })

  // al-8, finding 4: a grant with no answer may have been written, and its entry would then sit at the VTA with no row
  // here. The row is Not finished under K_t, with the expiry the grant asked for, so Remove and the sweep reach it.
  it('a grant that gets no answer leaves a Not finished row under K_t', async () => {
    const t = await setup()
    t.vta.silenceGrants()
    await t.driver.start(choice())
    await t.driver.scan(fallbackLink())
    await t.driver.approve()
    expect(t.driver.state).toMatchObject({ phase: 'failed', reason: 'vta-unreachable' })
    expect(await t.driver.settled()).toEqual({ state: 'notFinished', subject: K_T })
    const record = t.connections.records.get(K_T)
    expect(record).toMatchObject({ id: K_T, name: 'Notes helper', vtaDid: VTA, state: 'notFinished', handle: '' })
    expect(Date.parse(record?.expiresAt ?? '')).toBe(T0 + TEMPORARY_GRANT_MS)
    expect(isContactStatus(statusOf(record as AgentConnection, T0))).toBe(false)
  })

  it("a rotation that lost a limit: K_a's entry, with its deviceId, is recorded", async () => {
    const t = await setup()
    await toEnrolment(t)
    t.vta.rotate({ expiresAt: new Date(T0 + 99 * 60 * 60 * 1000).toISOString() })
    expect(await t.driver.poll()).toMatchObject({ phase: 'failed', reason: 'rotation-lost-limits' })
    expect(await t.driver.settled()).toEqual({ state: 'notFinished', subject: K_A })
    expect(t.connections.records.get(K_A)).toMatchObject({ state: 'notFinished', deviceId: 'dev-1' })
  })

  // An entry that differs from the grant may hold more than the owner approved, so it does not wait for the owner's
  // Remove or the ten-minute sweep: it is recorded, then removed at once.
  it('a rotated entry that differs from the grant is removed at once, after it is recorded', async () => {
    const asked: { id: string; recordedFirst: boolean }[] = []
    const holder: { t?: Awaited<ReturnType<typeof setup>> } = {}
    const t = await setup([], async (id) => {
      asked.push({ id, recordedFirst: holder.t?.connections.records.get(id)?.state === 'notFinished' })
      holder.t?.connections.records.delete(id)
      return { ok: true }
    })
    holder.t = t
    await toEnrolment(t)
    t.vta.rotate({ expiresAt: new Date(T0 + 99 * 60 * 60 * 1000).toISOString() })
    expect(await t.driver.poll()).toMatchObject({ phase: 'failed', reason: 'rotation-lost-limits' })
    expect(await t.driver.settled()).toEqual({ state: 'notFinished', subject: K_A, removed: true })
    expect(asked).toEqual([{ id: K_A, recordedFirst: true }])
  })

  it.each([
    ['answers that it could not', async () => ({ ok: false })],
    [
      'throws',
      async () => {
        throw new Error('unreachable')
      },
    ],
  ])(
    'CONTROL: a removal that %s leaves the Not finished row for Remove and the sweep',
    async (_how, removeLeftover) => {
      const t = await setup([], removeLeftover)
      await toEnrolment(t)
      t.vta.rotate({ expiresAt: new Date(T0 + 99 * 60 * 60 * 1000).toISOString() })
      await t.driver.poll()
      expect(await t.driver.settled()).toEqual({ state: 'notFinished', subject: K_A })
      expect(t.connections.records.get(K_A)).toMatchObject({ state: 'notFinished', deviceId: 'dev-1' })
    }
  )

  // The removal is the leftover's own: when the row is not a leftover's (a record already kept for that key, a
  // connected agent's), nothing was recorded, and nothing is removed.
  it('CONTROL: a changed entry whose key already has a connected record is not removed from here', async () => {
    const removeLeftover = jest.fn(async () => ({ ok: true }))
    const connected: AgentConnection = {
      id: K_A,
      name: 'Notes helper',
      handle: 'notes-helper',
      agentDid: K_A,
      deviceId: 'dev-1',
      ownerPersonaDid: PERSONA,
      vtaDid: VTA,
      contexts: [MEMORY],
      memoryContexts: [MEMORY],
      pendingContexts: [],
      capabilities: ['memory-read', 'memory-write'],
      purposes: ['personalisation', 'taskExecution'],
      grantType: 'temporary',
      answersOthers: false,
      state: 'active',
      keyChanged: false,
      createdAt: new Date(T0).toISOString(),
    }
    const t = await setup([connected], removeLeftover)
    await toEnrolment(t)
    t.vta.rotate({ expiresAt: new Date(T0 + 99 * 60 * 60 * 1000).toISOString() })
    expect(await t.driver.poll()).toMatchObject({ phase: 'failed', reason: 'rotation-lost-limits' })
    expect(await t.driver.settled()).toEqual({ state: 'kept', subject: K_A })
    expect(removeLeftover).not.toHaveBeenCalled()
    expect(t.connections.records.get(K_A)).toMatchObject({ state: 'active' })
  })

  it('CONTROL: a pairing that only did not finish is not removed at once: it keeps its ten minutes', async () => {
    const removeLeftover = jest.fn(async () => ({ ok: true }))
    const t = await setup([], removeLeftover)
    await toEnrolment(t)
    expect((await t.driver.cancel()).phase).toBe('cancelled')
    expect(await t.driver.settled()).toEqual({ state: 'notFinished', subject: K_T })
    expect(removeLeftover).not.toHaveBeenCalled()
  })

  it("the driver gives the machine the persona's signing key: a rotated entry listing exactly it is confirmed", async () => {
    const t = await setup()
    await toEnrolment(t)
    t.vta.rotate({ keys: { scope: 'listed', keys: [PERSONA_KEY_ID] } })
    expect((await t.driver.poll()).phase).toBe('confirmed')
  })

  it("control: the persona's key is the VTA's keyId, not a `#key-0` fragment of its DID (lab run, #1328)", async () => {
    // control: giving the machine `personaSigningKeyId` whatever `signingKeyIdOf` says makes this fail (confirmed).
    const t = await setup()
    await toEnrolment(t)
    t.vta.rotate({ keys: { scope: 'listed', keys: [personaSigningKeyId(PERSONA)] } })
    expect(await t.driver.poll()).toMatchObject({ phase: 'failed', reason: 'rotation-lost-limits' })
  })

  it('a keyId that cannot be read decides nothing: the pairing waits, and nothing is removed', async () => {
    const removeLeftover = jest.fn(async () => ({ ok: true }))
    const t = await setup([], removeLeftover, async () => {
      throw new Error('persona store unreadable')
    })
    await toEnrolment(t)
    t.vta.rotate({ keys: { scope: 'listed', keys: [PERSONA_KEY_ID] } })
    expect((await t.driver.poll()).phase).toBe('awaitingEnrolment')
    expect(removeLeftover).not.toHaveBeenCalled()
  })

  it('with no signingKeyIdOf the fallback is still `<persona>#key-0` (ports built without the persona store)', async () => {
    const t = await setup([], undefined, null)
    await toEnrolment(t)
    t.vta.rotate({ keys: { scope: 'listed', keys: [personaSigningKeyId(PERSONA)] } })
    expect((await t.driver.poll()).phase).toBe('confirmed')
  })

  it('control: a rotated entry listing a different key id is rotation-lost-limits', async () => {
    const t = await setup()
    await toEnrolment(t)
    t.vta.rotate({ keys: { scope: 'listed', keys: ["m/26'/2'/2'/2'"] } })
    expect(await t.driver.poll()).toMatchObject({ phase: 'failed', reason: 'rotation-lost-limits' })
  })

  it('a pairing still not enrolled after ten minutes is recorded under K_t', async () => {
    const t = await setup()
    await toEnrolment(t)
    t.advance(NOT_FINISHED_AFTER_MS)
    expect((await t.driver.poll()).phase).toBe('notFinished')
    expect(await t.driver.settled()).toEqual({ state: 'notFinished', subject: K_T })
    expect(t.connections.records.get(K_T)?.state).toBe('notFinished')
  })

  it('control: a cancel before any grant leaves nothing to record', async () => {
    const t = await setup()
    await t.driver.start(choice())
    await t.driver.scan(fallbackLink())
    await t.driver.cancel()
    expect(await t.driver.settled()).toBeUndefined()
    expect(t.connections.records.size).toBe(0)
  })

  it("control: a leftover never writes over a connected agent's record", async () => {
    const t = await setup()
    await toEnrolment(t)
    await t.connections.put({
      id: K_T,
      name: 'Already connected',
      handle: 'already-k3qa',
      agentDid: K_T,
      deviceId: 'dev-0',
      ownerPersonaDid: PERSONA,
      vtaDid: VTA,
      contexts: [],
      memoryContexts: [],
      pendingContexts: [],
      capabilities: [],
      purposes: ['personalisation'],
      grantType: 'persistent',
      answersOthers: false,
      state: 'active',
      keyChanged: false,
      createdAt: new Date(T0).toISOString(),
    })
    await t.driver.cancel()
    expect(await t.driver.settled()).toEqual({ state: 'kept', subject: K_T })
    expect(t.connections.records.get(K_T)?.state).toBe('active')
  })
})

describe('two writers of one record at app start (step 7.10 and the driver)', () => {
  it("a changed key 7.10 records while the grant is being signed survives the grant's write", async () => {
    const t = await setup()
    t.vta.failSigning()
    await pairToConfirmed(t)
    t.vta.restoreSigning()
    t.vta.whileSigning(async () => {
      await t.connections.update(K_A, (r) => ({ ...r, keyChanged: true, agentDid: 'did:key:z6MkRotatedByReconcile' }))
    })
    await t.driver.reconcilePairing()
    expect(t.connections.records.get(K_A)).toMatchObject({
      id: K_A,
      state: 'active',
      keyChanged: true,
      agentDid: 'did:key:z6MkRotatedByReconcile',
    })
  })

  it("a record that becomes active between the leftover's read and its write is kept, grant and all", async () => {
    const t = await setup()
    await t.connections.put({
      id: K_T,
      name: 'Being granted',
      handle: 'granted-k3qa',
      agentDid: K_T,
      deviceId: 'dev-0',
      ownerPersonaDid: PERSONA,
      vtaDid: VTA,
      contexts: [],
      memoryContexts: [],
      pendingContexts: [],
      capabilities: [],
      purposes: ['personalisation'],
      grantType: 'persistent',
      answersOthers: false,
      state: 'pairing',
      keyChanged: false,
      createdAt: new Date(T0).toISOString(),
    })
    await t.driver.start(choice())
    await t.driver.scan(fallbackLink())
    await t.driver.approve()
    // Another writer stores the grant just after the leftover's lookup has read "pairing".
    let granting: Promise<unknown> = Promise.resolve()
    t.connections.beforeNextFind = () => {
      granting = t.connections.update(K_T, (r) => ({ ...r, state: 'active', vdcGrant: { issuer: PERSONA } }))
    }
    await t.driver.cancel()
    expect(await t.driver.settled()).toEqual({ state: 'kept', subject: K_T })
    await granting
    expect(t.connections.records.get(K_T)).toMatchObject({ state: 'active', vdcGrant: { issuer: PERSONA } })
  })

  it("a leftover naming a connected agent's CURRENT key is not written beside it (Remove would revoke it)", async () => {
    const t = await setup()
    await t.connections.put({
      id: 'did:key:z6MkFirstKey',
      name: 'Rotated agent',
      handle: 'rotated-k3qa',
      agentDid: K_T,
      deviceId: 'dev-0',
      ownerPersonaDid: PERSONA,
      vtaDid: VTA,
      contexts: [],
      memoryContexts: [],
      pendingContexts: [],
      capabilities: [],
      purposes: ['personalisation'],
      grantType: 'persistent',
      answersOthers: false,
      state: 'active',
      keyChanged: true,
      createdAt: new Date(T0).toISOString(),
    })
    await t.driver.start(choice())
    await t.driver.scan(fallbackLink())
    await t.driver.approve()
    await t.driver.cancel()
    expect(await t.driver.settled()).toEqual({ state: 'kept', subject: K_T })
    expect(t.connections.records.has(K_T)).toBe(false)
  })
})

// "Connect again" on a revoked agent: the pairing runs in full, and the record it makes starts fresh. Only when the old
// access ended is kept, as `previousRevokedAt`.
describe('Connect again on a revoked agent', () => {
  const OLD = 'did:key:z6MkOldNotesHelperKey'
  const REVOKED_AT = '2026-11-20T09:15:00.000Z'
  const freshHandle = (deriveHandle('Notes helper', K_A, []) as { handle: string }).handle
  /** A revoked record with every member of `AgentConnection` filled, none of which a new pairing may keep. */
  const revoked = (id: string, over: Partial<AgentConnection> = {}): AgentConnection => ({
    id,
    name: 'Old notes helper',
    // The handle the new pairing derives for K_A: a revoked agent's handle is no collision for its own key.
    handle: freshHandle,
    agentDid: id,
    deviceId: 'dev-old',
    ownerPersonaDid: 'did:webvh:QmOldPersona:persona.example.org',
    vtaDid: VTA,
    contexts: ['keyring-memory-old', 'keyring-persona-old'],
    memoryContexts: ['keyring-memory-old'],
    pendingContexts: ['keyring-memory-pending'],
    capabilities: ['memory-read'],
    purposes: ['personalisation'],
    grantType: 'persistent',
    persistentElectedAt: '2026-11-10T08:00:00.000Z',
    answersOthers: true,
    state: 'revoked',
    keyChanged: true,
    lastReconciledAt: REVOKED_AT,
    lastSeenAt: '2026-11-19T10:00:00.000Z',
    createdAt: '2026-11-01T08:00:00.000Z',
    chatDid: 'did:peer:2.oldchat',
    mediatorDid: 'did:web:old-mediator.example',
    chatConnectionId: 'conn-old',
    vdcGrant: { old: 'grant' },
    vdcAcceptance: { old: 'acceptance' },
    rooms: [
      {
        roomId: 'room-old',
        hostDid: 'did:web:host.example',
        name: 'Old room',
        tier: 'open',
        addedAt: '2026-11-11T08:00:00.000Z',
        personaDid: PERSONA,
        personaContext: 'keyring-persona-old',
      },
    ],
    introduction: { old: 'introduction' },
    firstSent: { grantAt: '2026-11-01T08:05:00.000Z', settingsAt: '2026-11-01T08:06:00.000Z' },
    pairingId: 'did:key:z6MkOldTemporary|1',
    clearOwnContext: true,
    hcpLink: { hcpId: 'hcp-old', boundAt: '2026-11-12T08:00:00.000Z' },
    ...over,
  })
  const connected = (id: string, over: Partial<AgentConnection> = {}): AgentConnection =>
    revoked(id, { state: 'active', expiresAt: undefined, grantType: 'persistent', handle: 'connected-k3qa', ...over })

  /** The record a pairing makes with nothing stored before it: what every re-pair must equal, but for its history. */
  async function brandNew(): Promise<AgentConnection> {
    const t = await setup()
    await pairToConfirmed(t)
    return t.connections.records.get(K_A) as AgentConnection
  }
  const withoutGrant = ({ vdcGrant: _grant, ...rest }: AgentConnection) => rest
  /** What of a replaced record a new pairing's record never carries. */
  const GONE = [
    'persistentElectedAt',
    'chatDid',
    'mediatorDid',
    'chatConnectionId',
    'vdcAcceptance',
    'rooms',
    'introduction',
    'firstSent',
    'clearOwnContext',
    'hcpLink',
    'lastSeenAt',
    'pairingInFlight',
  ]

  it('same key: the new pairing replaces the revoked record, starts fresh, and keeps only previousRevokedAt', async () => {
    const control = await brandNew()
    const t = await setup([revoked(K_A)])
    expect(await pairToConfirmed(t)).toEqual({ state: 'active' })
    const record = t.connections.records.get(K_A) as AgentConnection
    // Every member is the new pairing's, as for an agent never seen before; the one addition is the history.
    expect(withoutGrant(record)).toEqual({ ...withoutGrant(control), previousRevokedAt: REVOKED_AT })
    expect(record).toMatchObject({ state: 'active', answersOthers: false, grantType: 'temporary', keyChanged: false })
    for (const gone of GONE) expect(record).not.toHaveProperty(gone)
    // A new grant, issued to the new pairing; not the old one.
    expect(record.vdcGrant).not.toHaveProperty('old')
    expect((record.vdcGrant as { credentialSubject?: { id?: string } }).credentialSubject?.id).toBe(K_A)
    expect(t.connections.records.size).toBe(1)
  })

  it('same key as the waiting row: the revoked record is replaced by it, and its time reaches the new record', async () => {
    const t = await setup([revoked(K_T)])
    await t.driver.start(choice())
    await t.driver.scan(fallbackLink())
    await t.driver.approve()
    await t.driver.settled()
    const waiting = t.connections.records.get(K_T) as AgentConnection
    expect(waiting).toMatchObject({ state: 'notFinished', previousRevokedAt: REVOKED_AT })
    expect(waiting.pairingInFlight).toBeDefined()
    expect(waiting).not.toHaveProperty('rooms')
    expect(waiting).not.toHaveProperty('chatDid')
    t.vta.rotate()
    await t.driver.poll()
    expect(await t.driver.settled()).toEqual({ state: 'active' })
    expect([...t.connections.records.keys()]).toEqual([K_A])
    expect(t.connections.records.get(K_A)?.previousRevokedAt).toBe(REVOKED_AT)
  })

  it('new key with againFrom: the old revoked row goes, the new record has previousRevokedAt, and one row is left', async () => {
    const control = await brandNew()
    const t = await setup([revoked(OLD, { handle: 'old-notes-helper-zzzz' })])
    expect(await pairToConfirmed(t, { ...choice(), againFrom: OLD })).toEqual({ state: 'active' })
    expect([...t.connections.records.keys()]).toEqual([K_A])
    const record = t.connections.records.get(K_A) as AgentConnection
    expect(withoutGrant(record)).toEqual({ ...withoutGrant(control), previousRevokedAt: REVOKED_AT })
  })

  it('new key with againFrom an expired row: it goes too, its handle is kept, and no previousRevokedAt (an expiry is not a revoke)', async () => {
    const expiredAt = new Date(T0 - 60_000).toISOString()
    const old = revoked(OLD, { state: 'active', grantType: 'temporary', expiresAt: expiredAt })
    const t = await setup([old])
    await pairToConfirmed(t, { ...choice(), againFrom: OLD })
    expect([...t.connections.records.keys()]).toEqual([K_A])
    expect(t.connections.records.get(K_A)).not.toHaveProperty('previousRevokedAt')
    expect(t.connections.records.get(K_A)?.handle).toBe(freshHandle)
  })

  // 12-05: an active record whose entry the reconcile found gone (`entryGoneAt`) offers Connect again, as Expired does.
  it('new key with againFrom an access-ended row: it goes too, its handle is kept, and no previousRevokedAt', async () => {
    const old = connected(OLD, { entryGoneAt: new Date(T0 - 60_000).toISOString(), handle: freshHandle })
    const t = await setup([old])
    expect(await pairToConfirmed(t, { ...choice(), againFrom: OLD })).toEqual({ state: 'active' })
    expect([...t.connections.records.keys()]).toEqual([K_A])
    expect(t.connections.records.get(K_A)).not.toHaveProperty('previousRevokedAt')
    expect(t.connections.records.get(K_A)?.handle).toBe(freshHandle)
  })

  it('CONTROL: the same row with no mark is connected, and againFrom naming it never removes it', async () => {
    const before = connected(OLD, { handle: 'old-k3qa' })
    const t = await setup([before])
    expect(await pairToConfirmed(t, { ...choice(), againFrom: OLD })).toEqual({ state: 'active' })
    expect(t.connections.records.get(OLD)).toEqual(before)
    expect([...t.connections.records.keys()].sort()).toEqual([K_A, OLD].sort())
  })

  it('the old row stays while the new record is pairing, and goes once it is active', async () => {
    const before = revoked(OLD, { handle: 'old-k3qa' })
    const t = await setup([before])
    t.vta.failSigning()
    expect(await pairToConfirmed(t, { ...choice(), againFrom: OLD })).toEqual({ state: 'pairing', reason: 'vdc' })
    expect(t.connections.records.get(K_A)?.state).toBe('pairing')
    expect(t.connections.records.get(OLD)).toEqual(before)
    t.vta.restoreSigning()
    await t.driver.reconcilePairing()
    expect(t.connections.records.get(K_A)).toMatchObject({ state: 'active', previousRevokedAt: REVOKED_AT })
    expect([...t.connections.records.keys()]).toEqual([K_A])
  })

  it('CONTROL: a new record that never becomes active ends Not finished, and the old revoked row stays', async () => {
    const before = revoked(OLD, { handle: 'old-k3qa' })
    const t = await setup([before])
    t.vta.failSigning()
    await pairToConfirmed(t, { ...choice(), againFrom: OLD })
    t.advance(NOT_FINISHED_AFTER_MS)
    await t.driver.reconcilePairing()
    expect(t.connections.records.get(K_A)?.state).toBe('notFinished')
    expect(t.connections.records.get(OLD)).toEqual(before)
  })

  // 12-05: the handle of any agent whose access has ended (revoked, expired by its state or by the driver's clock, or
  // its entry gone) is free for its own pairing again, as a revoked one's was; for any other agent it stays taken.
  describe("an ended agent's handle is free only for its own pairing again", () => {
    const extended = (deriveHandle('Notes helper', K_A, [freshHandle]) as { handle: string }).handle
    const past = new Date(T0 - 60_000).toISOString()
    // After the driver's clock, but long before the wall clock: only the driver's clock reads it as still connected.
    const toCome = new Date(T0 + 60 * 60_000).toISOString()
    const ended: Array<[string, string, (id: string) => AgentConnection]> = [
      ['revoked', 'revoked', (id) => revoked(id)],
      [
        'expired by its state',
        'expired',
        (id) => revoked(id, { state: 'expired', grantType: 'temporary', expiresAt: past }),
      ],
      [
        'expired by the clock',
        'expired',
        (id) => connected(id, { grantType: 'temporary', expiresAt: past, handle: freshHandle }),
      ],
      [
        'access ended (its entry gone)',
        'accessEnded',
        (id) => connected(id, { entryGoneAt: past, handle: freshHandle }),
      ],
    ]
    const notEnded: Array<[string, (id: string) => AgentConnection]> = [
      ['connected', (id) => connected(id, { handle: freshHandle })],
      [
        "connected until a time to come by the driver's clock",
        (id) => connected(id, { grantType: 'temporary', expiresAt: toCome, handle: freshHandle }),
      ],
      ['revoking (revoke not confirmed)', (id) => revoked(id, { state: 'revoking' })],
    ]

    it.each(ended)(
      'the same key, a record that is %s: the new record keeps the old handle',
      async (_, status, make) => {
        const before = make(K_A)
        expect(statusOf(before, T0)).toBe(status)
        expect(before.handle).toBe(freshHandle)
        const t = await setup([before])
        expect(await pairToConfirmed(t)).toEqual({ state: 'active' })
        expect(t.connections.records.get(K_A)?.handle).toBe(freshHandle)
      }
    )

    it.each(ended)(
      'Connect again (againFrom) from a row that is %s: the new record keeps its handle',
      async (_, status, make) => {
        const before = make(OLD)
        expect(statusOf(before, T0)).toBe(status)
        const t = await setup([before])
        expect(await pairToConfirmed(t, { ...choice(), againFrom: OLD })).toEqual({ state: 'active' })
        expect(t.connections.records.get(K_A)?.handle).toBe(freshHandle)
      }
    )

    it.each(ended)(
      'CONTROL: another agent with the same name, beside a row that is %s, finds the handle taken and gets a longer one',
      async (_, status, make) => {
        const before = make(OLD)
        expect(statusOf(before, T0)).toBe(status)
        const t = await setup([before])
        expect(await pairToConfirmed(t)).toEqual({ state: 'active' })
        expect(extended).not.toBe(freshHandle)
        expect(t.connections.records.get(K_A)?.handle).toBe(extended)
        expect(t.connections.records.get(OLD)).toEqual(before)
      }
    )

    it.each(notEnded)(
      'CONTROL: a row that is %s never frees its handle, even for Connect again from it',
      async (_, make) => {
        const before = make(OLD)
        expect(isContactStatus(statusOf(before, T0))).toBe(true)
        expect(before.handle).toBe(freshHandle)
        const t = await setup([before])
        expect(await pairToConfirmed(t, { ...choice(), againFrom: OLD })).toEqual({ state: 'active' })
        expect(t.connections.records.get(K_A)?.handle).toBe(extended)
        expect(t.connections.records.get(OLD)).toEqual(before)
      }
    )
  })

  it('CONTROL: without againFrom, a new key leaves the revoked row beside the new record, and keeps no history', async () => {
    const t = await setup([revoked(OLD, { handle: 'old-k3qa' })])
    await pairToConfirmed(t)
    expect([...t.connections.records.keys()].sort()).toEqual([K_A, OLD].sort())
    expect(t.connections.records.get(K_A)).not.toHaveProperty('previousRevokedAt')
  })

  it.each([
    ['connected', () => connected(OLD)],
    ['connected until a time', () => connected(OLD, { grantType: 'temporary', expiresAt: '2099-01-01T00:00:00.000Z' })],
    ['revoke not confirmed', () => revoked(OLD, { state: 'revoking', handle: 'old-k3qa' })],
  ])('CONTROL: againFrom naming a %s row never removes it, and gives no history', async (_, row) => {
    const before = row()
    const t = await setup([before])
    expect(await pairToConfirmed(t, { ...choice(), againFrom: OLD })).toEqual({ state: 'active' })
    expect(t.connections.records.get(OLD)).toEqual(before)
    expect(t.connections.records.size).toBe(2)
    expect(t.connections.records.get(K_A)).not.toHaveProperty('previousRevokedAt')
  })

  it('CONTROL: a connected record with the same key is never replaced by a pairing', async () => {
    const before = connected(K_A)
    const t = await setup([before])
    expect(await pairToConfirmed(t, { ...choice(), againFrom: K_A })).toEqual({ state: 'kept', subject: K_A })
    expect(t.connections.records.get(K_A)).toEqual(before)
    expect(t.connections.records.size).toBe(1)
  })

  it("the full pairing still runs: the scan, the owner's approval and the agent's rotation, nothing skipped", async () => {
    const before = revoked(K_A)
    const t = await setup([before])
    await t.driver.start({ ...choice(), againFrom: K_A })
    expect(t.driver.state.phase).toBe('awaitingScan')
    await t.driver.scan(fallbackLink())
    expect(t.driver.state.phase).toBe('awaitingApproval')
    // Known or not, nothing is granted or written until the owner approves.
    await t.driver.poll()
    expect(t.driver.state.phase).toBe('awaitingApproval')
    expect(t.vta.grants).toHaveLength(0)
    expect(t.connections.records.get(K_A)).toEqual(before)
    await t.driver.approve()
    expect(t.driver.state.phase).toBe('awaitingEnrolment')
    expect(t.vta.grants).toHaveLength(1)
    // Until the agent registers and rotates, the revoked record stands as it was.
    await t.driver.poll()
    expect(t.driver.state.phase).toBe('awaitingEnrolment')
    expect(t.connections.records.get(K_A)).toEqual(before)
    t.vta.rotate()
    await t.driver.poll()
    expect(await t.driver.settled()).toEqual({ state: 'active' })
    expect(t.phases).toEqual(['awaitingScan', 'awaitingApproval', 'awaitingEnrolment', 'confirmed'])
    expect(t.vta.signed).toHaveLength(1)
  })

  it('CONTROL: an owner who does not approve leaves the revoked record as it was', async () => {
    const before = revoked(K_A)
    const t = await setup([before])
    await t.driver.start({ ...choice(), againFrom: K_A })
    await t.driver.scan(fallbackLink())
    await t.driver.cancel()
    await t.driver.settled()
    expect(t.vta.grants).toHaveLength(0)
    expect([...t.connections.records.values()]).toEqual([before])
  })

  // 12-05: a new pairing under a key that already has a record writes over it exactly when that record's access has
  // ended, as the list reads it (`accessEnded`: revoked, expired by its state or by the clock, or its entry gone), or
  // when it is Not finished, or `pairing` (the waiting row's write only). Never over an active, reachable record.
  describe('the same key: a record is written over only when its access has ended', () => {
    const past = new Date(T0 - 60_000).toISOString()
    // After the driver's clock, but long before the wall clock: only the driver's clock reads it as still connected.
    const toCome = new Date(T0 + 60 * 60_000).toISOString()
    const EARLIER_REVOKE = '2026-11-02T08:00:00.000Z'
    /** A filled record, with a revoke time of its own from an earlier revoke, which only a revoked record passes on. */
    const old = (id: string, over: Partial<AgentConnection>) =>
      revoked(id, { handle: 'old-k3qa', previousRevokedAt: EARLIER_REVOKE, ...over })
    const replaced: Array<[string, string | undefined, (id: string) => AgentConnection]> = [
      ['revoked', 'revoked', (id) => old(id, {})],
      [
        'expired by its state',
        'expired',
        (id) => old(id, { state: 'expired', grantType: 'temporary', expiresAt: past }),
      ],
      [
        'active but expired by the clock',
        'expired',
        (id) => old(id, { state: 'active', grantType: 'temporary', expiresAt: past }),
      ],
      ['active with its entry gone', 'accessEnded', (id) => old(id, { state: 'active', entryGoneAt: past })],
      ['Not finished', 'notFinished', (id) => old(id, { state: 'notFinished', previousRevokedAt: undefined })],
    ]
    const historyFor = (status: string | undefined) => (status === 'revoked' ? REVOKED_AT : undefined)
    const expectFresh = (record: AgentConnection, control: AgentConnection, history: string | undefined) => {
      expect(withoutGrant(record)).toEqual(
        history ? { ...withoutGrant(control), previousRevokedAt: history } : withoutGrant(control)
      )
      for (const gone of GONE) expect(record).not.toHaveProperty(gone)
      expect(record.vdcGrant).not.toHaveProperty('old')
      expect(record.vdcGrant).toMatchObject({ credentialSubject: { id: K_A } })
    }
    /** The record stored under `id`, which the test expects to be there. */
    const stored = (t: Awaited<ReturnType<typeof setup>>, id: string): AgentConnection => {
      const record = t.connections.records.get(id)
      if (!record) throw new Error(`no record under ${id}`)
      return record
    }
    async function toWaiting(t: Awaited<ReturnType<typeof setup>>) {
      await t.driver.start(choice())
      await t.driver.scan(fallbackLink())
      await t.driver.approve()
      return t.driver.settled()
    }

    it.each(replaced)('the confirmed write replaces a record that is %s, starting fresh', async (_, status, make) => {
      // An ended record under the agent's own key carries the handle its pairing derives: it is free for that pairing,
      // so the new record equals a brand-new one, handle and all. A Not finished row has none (a leftover's).
      const before = { ...make(K_A), handle: status === 'notFinished' ? '' : freshHandle }
      expect(statusOf(before, T0)).toBe(status)
      const control = await brandNew()
      const t = await setup([before])
      expect(await pairToConfirmed(t)).toEqual({ state: 'active' })
      expectFresh(stored(t, K_A), control, historyFor(status))
      expect(t.connections.records.size).toBe(1)
    })

    // The waiting row's write may also write over a `pairing` record, as before; the confirmed write keeps one (it is
    // this pairing's own record, taken up again after a stop, which must not start over).
    const replacedByTheWaitingRow: typeof replaced = [
      ...replaced,
      ['pairing', undefined, (id) => old(id, { state: 'pairing', previousRevokedAt: undefined })],
    ]

    it.each(replacedByTheWaitingRow)(
      "the waiting row's write replaces a record that is %s, and the pairing ends as one fresh record",
      async (_, status, make) => {
        const before = make(K_T)
        expect(statusOf(before, T0)).toBe(status)
        const control = await brandNew()
        const t = await setup([before])
        expect(await toWaiting(t)).toEqual({ state: 'waiting', subject: K_T })
        const waiting = stored(t, K_T)
        expect(waiting.state).toBe('notFinished')
        expect(waiting.previousRevokedAt).toBe(historyFor(status))
        expect(waiting.pairingInFlight).toBeDefined()
        for (const gone of GONE.filter((g) => g !== 'pairingInFlight')) expect(waiting).not.toHaveProperty(gone)
        t.vta.rotate()
        await t.driver.poll()
        expect(await t.driver.settled()).toEqual({ state: 'active' })
        expect([...t.connections.records.keys()]).toEqual([K_A])
        expectFresh(stored(t, K_A), control, historyFor(status))
      }
    )

    it.each([
      ['expired by its state', (id: string) => old(id, { state: 'expired', grantType: 'temporary', expiresAt: past })],
      ['active with its entry gone', (id: string) => old(id, { state: 'active', entryGoneAt: past })],
    ])('a record replaced while %s leaves no previousRevokedAt, even one it carried', async (_, make) => {
      const t = await setup([make(K_A)])
      expect(await pairToConfirmed(t)).toEqual({ state: 'active' })
      const record = stored(t, K_A)
      expect(record).not.toHaveProperty('previousRevokedAt')
      for (const gone of GONE) expect(record).not.toHaveProperty(gone)
    })

    const standing: Array<[string, (id: string) => AgentConnection]> = [
      ['connected', (id) => connected(id)],
      ['connected until a time to come', (id) => connected(id, { grantType: 'temporary', expiresAt: toCome })],
      ['revoking (revoke not confirmed)', (id) => old(id, { state: 'revoking' })],
    ]

    it.each(standing)(
      'CONTROL: the confirmed write never writes over a record that is %s, and the pairing is kept',
      async (_, make) => {
        const before = make(K_A)
        expect(isContactStatus(statusOf(before, T0))).toBe(true)
        const t = await setup([before])
        expect(await pairToConfirmed(t)).toEqual({ state: 'kept', subject: K_A })
        expect(t.connections.records.get(K_A)).toEqual(before)
        expect(t.connections.records.size).toBe(1)
      }
    )

    it.each(standing)("CONTROL: the waiting row's write never writes over a record that is %s", async (_, make) => {
      const before = make(K_T)
      const t = await setup([before])
      expect(await toWaiting(t)).toEqual({ state: 'kept', subject: K_T })
      expect(t.connections.records.get(K_T)).toEqual(before)
      t.vta.rotate()
      await t.driver.poll()
      await t.driver.settled()
      expect(t.connections.records.get(K_T)).toEqual(before)
    })
  })
})
