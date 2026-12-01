/**
 * A pairing outlives its screen (plan §3.10, §6 "leaving the screen cancels nothing"): once the grant has landed the
 * VTA holds an entry, so the phone keeps a row for it from that moment. If the screen is left, the app locks or it is
 * restarted, a reconcile takes the pairing up from that row: inside its ten minutes it is finished; past them, or
 * once ended, the row is made to name the entry where it now is, so that Remove and the sweep reach it.
 *
 * The VTA here answers as a VTA does: an entry is found only by the key it is under or by its device, the grant's
 * answer carries the entry's stamp, and a key swap keeps the stamp, the label and the limits.
 */
import type { AccessEntry, AgentAccessPort } from '../carriage'
import { AgentConnectDriver, type ConnectionRecords, type DriverPorts } from '../driver'
import type { LockoutStore } from '../lockout'
import {
  NOT_FINISHED_AFTER_MS,
  PairingMachine,
  readEnrolmentSnapshot,
  readPairingStamp,
  stampedEntries,
  type AgentConnectChoice,
  type ListedEntry,
  type PairingLink,
  type SpentRequestStore,
} from '../pairing'
import { vtaListedExpiry } from '../testing/fixtures'
import type { AgentConnection } from '../types'
import { KEYS_SIGN_DOCUMENT_TASK, type VdcSignPort } from '../vdc'

jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))

const VTA = 'did:webvh:QmVta:vta.example.org'
const PERSONA = 'did:webvh:QmPersona:persona.example.org'
const K_T = 'did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK'
const K_A = 'did:key:z6MkiTBz1ymuepAQ4HEHYSF1H8quG5GLVVQR3djdX3mDooWp'
const OTHER = 'did:key:z6MkpTHR8VNsBxYAAWHut2Geadd9jSwuBV8xRoAnwWsdvktH'
const ADMIN = 'did:peer:2.Vz6MkThePhone.SeyJ0IjoiZG0ifQ'
const T0 = Date.parse('2026-11-26T12:00:00Z')
const STAMPED_AT = '2026-11-26T12:00:00Z'
const MEMORY = 'keyring-memory-aaaaaaaaaa'

const choice = (): AgentConnectChoice => ({
  name: 'Notes helper',
  ownerPersonaDid: PERSONA,
  memoryContexts: [MEMORY],
  purposes: ['personalisation', 'taskExecution'],
})
const link = (): PairingLink => ({
  kind: 'fallback',
  agentDid: K_T,
  requestId: 'q3Vn7Zk2Xo9Rt1LwPb4HdA',
  exp: T0 / 1000 + 300,
})

class Records implements ConnectionRecords {
  public records = new Map<string, AgentConnection>()
  /** Called once, before the next remove: lets a test stop the app between two writes. */
  public beforeNextRemove?: () => void
  private copy = <T>(v: T): T => JSON.parse(JSON.stringify(v))
  public async list() {
    return [...this.records.values()].map(this.copy)
  }
  public async get(id: string) {
    const r = this.records.get(id)
    return r ? this.copy(r) : undefined
  }
  public async put(record: AgentConnection) {
    this.records.set(record.id, this.copy(record))
  }
  public async update(id: string, change: (r: AgentConnection) => AgentConnection) {
    return this.upsert(id, (r) => (r ? change(r) : undefined))
  }
  public async upsert(id: string, decide: (r: AgentConnection | undefined) => AgentConnection | undefined) {
    const stored = this.records.get(id)
    const current = stored ? this.copy(stored) : undefined
    const next = decide(current)
    if (next === undefined || next === current) return current
    this.records.set(id, this.copy(next))
    return next
  }
  public async remove(id: string) {
    const hook = this.beforeNextRemove
    this.beforeNextRemove = undefined
    hook?.()
    this.records.delete(id)
  }
  public async findByKey(did: string) {
    return [...this.records.values()].find((r) => r.id === did || r.agentDid === did)
  }
}

/** A VTA's access list, as a VTA answers about it. */
class Vta {
  public entries: { entry: AccessEntry; deviceId?: string; kind?: string }[] = []
  public complete = true
  public reachable = true
  public stampless = false
  public revoked: string[] = []
  public readonly access: AgentAccessPort = {
    grantApplication: async (grant) => {
      const entry: AccessEntry = {
        subject: grant.subject,
        role: 'application',
        act: { stated: 'contexts', contexts: [...grant.contexts] },
        capabilityScope: { stated: 'listed', capabilities: [...grant.capabilities] },
        purposes: { scope: 'listed', purposes: [...grant.purposes] },
        keys: { scope: 'none' },
        // As a VTA lists it: a whole second.
        expiresAt: grant.expiresAt ? vtaListedExpiry(grant.expiresAt) : undefined,
        label: grant.label,
        createdBy: ADMIN,
        createdAt: STAMPED_AT,
      }
      this.entries.push({ entry })
      return this.stampless ? {} : { createdBy: ADMIN, createdAt: STAMPED_AT }
    },
    findAgentEntries: async (query) => {
      if (!this.reachable) throw new Error('unreachable')
      return {
        complete: this.complete,
        matches: this.copy(
          this.entries.filter(
            (e) => (query.deviceId && e.deviceId === query.deviceId) || e.entry.subject === query.subject
          )
        ),
      }
    },
    listAgentEntries: async () => {
      if (!this.reachable) throw new Error('unreachable')
      return { complete: this.complete, matches: this.copy(this.entries) }
    },
    narrowOrWidenCapabilities: async () => ({}),
  }
  private copy = <T>(v: T): T => JSON.parse(JSON.stringify(v))
  /** The agent swaps its key: the entry moves, with its stamp, its label and its limits. */
  public swap(to = K_A, over: Partial<AccessEntry> = {}) {
    const e = this.entries.find((x) => x.entry.subject === K_T)
    if (!e) throw new Error('nothing under K_t')
    e.entry = { ...e.entry, subject: to, ...over }
  }
  /** The agent registers its device, as an AI agent. */
  public register(subject = K_A) {
    const e = this.entries.find((x) => x.entry.subject === subject)
    if (!e) throw new Error('no such entry')
    e.deviceId = 'dev-1'
    e.kind = 'ai-agent'
  }
}

const vdcSign: VdcSignPort = {
  async task(type, payload) {
    expect(type).toBe(KEYS_SIGN_DOCUMENT_TASK)
    const document = payload.document as Record<string, unknown>
    const proof = { type: 'DataIntegrityProof', cryptosuite: 'eddsa-jcs-2022', verificationMethod: payload.keyId }
    return { keyId: payload.keyId, signerDid: document.issuer, document: { ...document, proof }, proof }
  },
}

/** One phone: its VTA, its records, and the pairings a screen is driving. A driver is a screen or a reconcile. */
function phone() {
  const clock = { now: T0 }
  const vta = new Vta()
  const connections = new Records()
  const live = new Set<string>()
  const removed: string[] = []
  const lockout: LockoutStore = { load: async () => [], save: async () => undefined }
  const spentIds = new Set<string>()
  const spent: SpentRequestStore = { has: async (id) => spentIds.has(id), add: async (id) => void spentIds.add(id) }
  const ports: DriverPorts = {
    clock: () => clock.now,
    vtaDid: VTA,
    access: vta.access,
    vdcSign,
    verify: async () => true,
    administrator: { did: ADMIN, sign: async (d) => d },
    connections,
    lockoutStore: lockout,
    spent,
    live,
    // The actions' Remove, as far as these tests need it: the entry revoked and the row dropped.
    removeLeftover: async (id) => {
      removed.push(id)
      vta.entries = vta.entries.filter((e) => e.entry.subject !== id)
      connections.records.delete(id)
      return { ok: true }
    },
  }
  const driver = () => AgentConnectDriver.create(ports)
  /** A Connect screen that reaches "Connecting…": the grant has landed and the agent is awaited. */
  const screenToWaiting = async () => {
    const d = await driver()
    await d.start(choice())
    await d.scan(link())
    await d.approve()
    expect(d.state.phase).toBe('awaitingEnrolment')
    await d.settled()
    return d
  }
  /** What an app start, or opening the list, runs. */
  const reconcile = async () => (await driver()).reconcilePairing()
  return { clock, vta, connections, live, removed, ports, driver, screenToWaiting, reconcile }
}

const row = (p: ReturnType<typeof phone>, id: string) => p.connections.records.get(id)

describe('a pairing is recorded as soon as its grant lands', () => {
  it('a "Not finished" row under the key the entry was made for, from the grant\'s time, with the pairing as it stands', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    expect(await d.settled()).toEqual({ state: 'waiting', subject: K_T })
    const kept = row(p, K_T)
    expect(kept).toMatchObject({ id: K_T, agentDid: K_T, state: 'notFinished', name: 'Notes helper', vtaDid: VTA })
    expect(kept?.createdAt).toBe(new Date(T0).toISOString())
    const snapshot = readEnrolmentSnapshot(kept?.pairingInFlight)
    expect(snapshot).toMatchObject({ phase: 'awaitingEnrolment', subject: K_T, grantedAt: T0 })
    expect(snapshot?.granted).toEqual({ createdBy: ADMIN, createdAt: STAMPED_AT })
    // The screen is driving it.
    expect([...p.live]).toEqual([K_T])
  })

  it('CONTROL: before the grant nothing is recorded', async () => {
    const p = phone()
    const d = await p.driver()
    await d.start(choice())
    await d.scan(link())
    expect(d.state.phase).toBe('awaitingApproval')
    expect(p.connections.records.size).toBe(0)
    expect(p.live.size).toBe(0)
  })

  it('confirmed from the screen: the agent is recorded under its new key and the waiting row is gone', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    p.vta.swap()
    p.vta.register()
    expect((await d.poll()).phase).toBe('confirmed')
    expect(await d.settled()).toEqual({ state: 'active' })
    expect([...p.connections.records.keys()]).toEqual([K_A])
    expect(row(p, K_A)).toMatchObject({ state: 'active', deviceId: 'dev-1' })
    expect(row(p, K_A)?.pairingInFlight).toBeUndefined()
    expect(p.live.size).toBe(0)
  })
})

describe('a pairing whose screen is gone is taken up by the reconcile', () => {
  it('the agent finished while nothing watched: inside the ten minutes it is recorded as connected', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release() // the screen was left, or the app is locking
    p.vta.swap()
    p.vta.register()
    p.clock.now += 5 * 60_000
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([K_A])
    expect(row(p, K_A)).toMatchObject({ state: 'active', deviceId: 'dev-1', name: 'Notes helper' })
  })

  it('the same after a restart: nothing in memory, only the row', async () => {
    const p = phone()
    await p.screenToWaiting()
    p.live.clear() // a new process: no screen is driving anything
    p.vta.swap()
    p.vta.register()
    await p.reconcile()
    expect(row(p, K_A)).toMatchObject({ state: 'active' })
    expect(row(p, K_T)).toBeUndefined()
  })

  it('an entry whose device the VTA refuses is not a registered agent: it is waited on, never connected', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release()
    p.vta.swap()
    // As the client hands a disabled or wiped device on: its id, and no kind.
    p.vta.entries[0].deviceId = 'dev-1'
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([K_T])
    expect(row(p, K_T)?.state).toBe('notFinished')
  })

  it('CONTROL: a pairing a screen is still driving is left alone', async () => {
    const p = phone()
    await p.screenToWaiting()
    p.vta.swap()
    p.vta.register()
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([K_T])
    expect(row(p, K_T)?.state).toBe('notFinished')
  })

  it('CONTROL: still waited on, the row stays as it is', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release()
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([K_T])
    expect(readEnrolmentSnapshot(row(p, K_T)?.pairingInFlight)?.phase).toBe('awaitingEnrolment')
  })

  it('an entry that came back changed is removed at once, and no row is left for the old key', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release()
    p.vta.swap(K_A, { expiresAt: new Date(T0 + 99 * 60 * 60 * 1000).toISOString() })
    p.vta.register()
    await p.reconcile()
    expect(p.removed).toEqual([K_A])
    expect(p.connections.records.size).toBe(0)
    expect(p.vta.entries).toEqual([])
  })

  it('taken up twice (the app stopped between recording the agent and dropping the row): the agent is kept as it was', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    p.vta.swap()
    p.vta.register()
    // The app stops right after the confirmed record is written: the waiting row is never dropped.
    p.connections.beforeNextRemove = () => {
      throw new Error('the app stopped here')
    }
    await d.poll()
    await d.settled().catch(() => undefined)
    p.live.clear()
    const first = row(p, K_A)
    expect(first).toBeDefined()
    expect(row(p, K_T)).toBeDefined()
    const handle = first?.handle
    // Something else happened to the record meanwhile; a second take-up must not start it over.
    await p.connections.update(K_A, (r) => ({ ...r, state: 'active', lastSeenAt: 'kept' }))
    await p.reconcile()
    expect(row(p, K_T)).toBeUndefined()
    expect(row(p, K_A)).toMatchObject({ state: 'active', lastSeenAt: 'kept', handle })
  })
})

describe('past its ten minutes, or ended, nothing is confirmed: the row is made to name the entry', () => {
  it("the entry moved while nothing watched: the row names its new key, keeps the grant's time, and nothing is connected", async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release()
    p.vta.swap()
    p.vta.register()
    p.clock.now += NOT_FINISHED_AFTER_MS
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([K_A])
    const moved = row(p, K_A)
    expect(moved).toMatchObject({
      id: K_A,
      agentDid: K_A,
      deviceId: 'dev-1',
      state: 'notFinished',
      name: 'Notes helper',
    })
    expect(moved?.createdAt).toBe(new Date(T0).toISOString())
    expect(moved?.pairingInFlight).toBeUndefined()
  })

  it("the screen itself runs out of time on an entry that moved and never registered: one row, under the new key, from the grant's time", async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    p.vta.swap() // moved, with every limit kept, and no device yet
    p.clock.now += NOT_FINISHED_AFTER_MS
    expect((await d.poll()).phase).toBe('notFinished')
    expect(await d.settled()).toEqual({ state: 'notFinished', subject: K_A })
    expect([...p.connections.records.keys()]).toEqual([K_A])
    // Its ten minutes were counted from the grant and are over: the sweep may take it at once, not ten minutes on.
    expect(row(p, K_A)?.createdAt).toBe(new Date(T0).toISOString())
    expect(row(p, K_A)?.pairingInFlight).toBeUndefined()
    expect(p.live.size).toBe(0)
  })

  it('CONTROL: still under K_t, the row goes on naming K_t', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release()
    p.clock.now += NOT_FINISHED_AFTER_MS
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([K_T])
  })

  it.each([
    [
      'two entries carry the stamp',
      (p: ReturnType<typeof phone>) =>
        p.vta.entries.push(JSON.parse(JSON.stringify({ entry: { ...p.vta.entries[0].entry, subject: OTHER } }))),
    ],
    ['the list was not read to its end', (p: ReturnType<typeof phone>) => void (p.vta.complete = false)],
    ['the VTA cannot be reached', (p: ReturnType<typeof phone>) => void (p.vta.reachable = false)],
  ])('CONTROL: when %s, nothing is guessed and the row goes on naming K_t', async (_what, arrange) => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release()
    p.vta.swap()
    arrange(p)
    p.clock.now += NOT_FINISHED_AFTER_MS
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([K_T])
  })

  it('CONTROL: a grant whose answer gave no stamp leaves nothing to find the entry by', async () => {
    const p = phone()
    p.vta.stampless = true
    const d = await p.screenToWaiting()
    d.release()
    p.vta.swap()
    p.clock.now += NOT_FINISHED_AFTER_MS
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([K_T])
  })

  it('cancelled after the grant: it is never taken up again, though the agent then finishes; its row names the entry', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    p.clock.now += 30_000
    expect((await d.cancel()).phase).toBe('cancelled')
    await d.settled()
    // The row keeps what finds the entry, marked ended: not a waiting pairing any more. Its ten minutes still count
    // from the grant, not from the cancel.
    expect(readEnrolmentSnapshot(row(p, K_T)?.pairingInFlight)).toBeUndefined()
    expect(readPairingStamp(row(p, K_T)?.pairingInFlight)).toMatchObject({ subject: K_T })
    expect(row(p, K_T)?.createdAt).toBe(new Date(T0).toISOString())
    p.vta.swap()
    p.vta.register()
    p.clock.now += 30_000 // a minute after the grant: well inside the ten minutes
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([K_A])
    expect(row(p, K_A)).toMatchObject({ state: 'notFinished', deviceId: 'dev-1' })
  })

  it('the entry is already recorded as a connected agent: only the stale row goes, the agent is untouched', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release()
    p.vta.swap()
    p.vta.register()
    const connected = {
      ...(row(p, K_T) as AgentConnection),
      id: K_A,
      agentDid: K_A,
      state: 'active' as const,
      deviceId: 'dev-1',
    }
    delete connected.pairingInFlight
    await p.connections.put(connected)
    p.clock.now += NOT_FINISHED_AFTER_MS
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([K_A])
    expect(row(p, K_A)).toMatchObject({ state: 'active' })
  })
})

describe('what a row keeps is read back strictly', () => {
  const listed = (over: Partial<ListedEntry> = {}): ListedEntry =>
    ({ subject: K_A, label: 'Notes helper', createdBy: ADMIN, createdAt: STAMPED_AT, ...over }) as ListedEntry

  it('a row carrying something that is not a waiting pairing is treated as carrying none, and nothing throws', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release()
    for (const bad of [{}, { phase: 'awaitingEnrolment' }, 'text', 7, null, { phase: 'confirmed', subject: K_T }]) {
      await p.connections.update(K_T, (r) => ({ ...r, pairingInFlight: bad as never }))
      p.vta.entries.forEach((e) => (e.entry.subject = K_T))
      await expect(p.reconcile()).resolves.toBeUndefined()
      expect([...p.connections.records.keys()]).toEqual([K_T])
    }
  })

  it('readEnrolmentSnapshot accepts a real one and refuses each member gone wrong', async () => {
    const p = phone()
    await p.screenToWaiting()
    const real = row(p, K_T)?.pairingInFlight as Record<string, unknown>
    expect(readEnrolmentSnapshot(real)).toBeDefined()
    const wrong: Record<string, unknown>[] = [
      { ...real, phase: 'ended' },
      { ...real, vtaDid: 7 },
      { ...real, grantedAt: 'now' },
      { ...real, grantedContexts: 'all' },
      { ...real, subject: 7 },
      { ...real, choice: undefined },
      { ...real, choice: { ...(real.choice as object), memoryContexts: 'all' } },
      { ...real, scope: { ...(real.scope as object), role: 'admin' } },
      { ...real, scope: { ...(real.scope as object), keys: { scope: 'all' } } },
      { ...real, scope: { ...(real.scope as object), capabilities: { scope: 'ceiling' } } },
      { ...real, granted: { createdBy: ADMIN } },
    ]
    for (const w of wrong) expect(readEnrolmentSnapshot(w)).toBeUndefined()
  })

  it('only a machine that has done nothing takes a waiting pairing up', async () => {
    const p = phone()
    await p.screenToWaiting()
    const snapshot = readEnrolmentSnapshot(row(p, K_T)?.pairingInFlight)
    if (!snapshot) throw new Error('no snapshot')
    const machine = new PairingMachine({} as never)
    expect(machine.resume(snapshot)).toBe(snapshot)
    expect(machine.state).toBe(snapshot)
    // CONTROL: once it is somewhere, a second one is refused.
    expect(() => machine.resume(snapshot)).toThrow(/resume in phase awaitingEnrolment/)
  })

  it('stampedEntries: K_t still listed decides nothing; otherwise only the same maker, instant and label', () => {
    const granted = { subject: K_T, stamp: { createdBy: ADMIN, createdAt: STAMPED_AT }, label: 'Notes helper' }
    expect(stampedEntries([listed({ subject: K_T }), listed()], granted)).toEqual({ stillUnderKt: true })
    const got = stampedEntries(
      [
        listed(),
        listed({ subject: OTHER, createdBy: `${ADMIN}x` }),
        listed({ subject: OTHER, createdAt: '2026-11-26T12:00:01Z' }),
        listed({ subject: OTHER, label: 'Another' }),
        listed({ subject: OTHER, createdAt: undefined }),
      ],
      granted
    )
    expect(got).toEqual({ stillUnderKt: false, candidates: [listed()] })
    // The same instant written another way is the same stamp.
    expect(stampedEntries([listed({ createdAt: '2026-11-26T12:00:00.000+00:00' })], granted)).toMatchObject({
      candidates: [{ subject: K_A }],
    })
  })
})
