/**
 * A pairing outlives its screen (plan §3.10, §6 "leaving the screen cancels nothing"): once the grant has landed the
 * VTA holds an entry, so the phone keeps a row for it from that moment. If the screen is left, the app locks or it is
 * restarted, a reconcile takes the pairing up from that row: inside its ten minutes it is finished; past them, or
 * once ended, the row is made to name the entry where it now is, so that Remove and the sweep reach it.
 *
 * The VTA here answers as a VTA does: an entry is found only by the key it is under or by its device, the grant's
 * answer carries the entry's stamp, and a key swap keeps the stamp, the label and the limits.
 */
import { AgentActions } from '../actions'
import type { AccessEntry, AgentAccessPort } from '../carriage'
import { AgentConnectDriver, type ConnectionRecords, type DriverPorts } from '../driver'
import type { LockoutStore } from '../lockout'
import {
  type HeldPairing,
  type PairingFact,
  type PairingFacts,
  PAIRING_FACT_KEPT_MS,
  pairingIdOf,
} from '../pairingFacts'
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
  /** The next write fails, once: storage that could not be written. */
  public failNextUpsert = false
  /** Reads by key wait for this, when set: lets a test stand between a pairing's end and the write of its row. */
  public holdFindByKey?: Promise<void>
  /** Awaited before each write of that record: lets a test act between two of a pairing's writes. */
  public beforeUpsert?: (id: string) => Promise<void>
  /** The same before a record is dropped. */
  public beforeRemove?: (id: string) => Promise<void>
  /** Awaited at the start of every call of the store, with its name: lets a test fail or stop at the nth. */
  public onCall?: (call: 'list' | 'get' | 'upsert' | 'remove' | 'findByKey') => Promise<void>
  private copy = <T>(v: T): T => JSON.parse(JSON.stringify(v))
  public async list() {
    await this.onCall?.('list')
    return [...this.records.values()].map(this.copy)
  }
  public async get(id: string) {
    await this.onCall?.('get')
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
    await this.onCall?.('upsert')
    if (this.failNextUpsert) {
      this.failNextUpsert = false
      throw new Error('the record could not be written')
    }
    await this.beforeUpsert?.(id)
    const stored = this.records.get(id)
    const current = stored ? this.copy(stored) : undefined
    const next = decide(current)
    if (next === undefined || next === current) return current
    this.records.set(id, this.copy(next))
    return next
  }
  public async remove(id: string) {
    await this.onCall?.('remove')
    const hook = this.beforeNextRemove
    this.beforeNextRemove = undefined
    hook?.()
    await this.beforeRemove?.(id)
    this.records.delete(id)
  }
  public async findByKey(did: string) {
    await this.onCall?.('findByKey')
    await this.holdFindByKey
    return [...this.records.values()].find((r) => r.id === did || r.agentDid === did)
  }
}

/** What is known of each pairing, kept as the wallet keeps it: one value for each, decided one step at a time. */
class Facts implements PairingFacts {
  public kept = new Map<string, { fact: PairingFact; at: number }>()
  /** Awaited before each decision: lets a test act just before a pairing is claimed or ended. */
  public beforeDecide?: (pairingId: string) => Promise<void>
  /** The next decision fails, once. */
  public failNextDecide = false
  /** A decision fails when this answers true for what is kept and what would be kept: a write that does not land. */
  public failWhen?: (current: PairingFact | undefined, next: PairingFact) => boolean
  private last: Promise<unknown> = Promise.resolve()
  public constructor(private readonly clock: () => number) {}
  public async get(pairingId: string) {
    return this.kept.get(pairingId)?.fact
  }
  public decide(pairingId: string, next: (current: PairingFact | undefined) => PairingFact) {
    return this.locked(pairingId, async (held) => {
      const fact = next(held.fact)
      await held.set(fact)
      return fact
    })
  }
  public async locked<T>(pairingId: string, run: (held: HeldPairing) => Promise<T>): Promise<T> {
    await this.beforeDecide?.(pairingId)
    // One at a time, as under the pairing's lock, for as long as `run` takes.
    const step = this.last.then(async () => {
      if (this.failNextDecide) {
        this.failNextDecide = false
        throw new Error('the fact could not be written')
      }
      const stored = this.kept.get(pairingId)
      let current = stored?.fact
      return run({
        get fact() {
          return current
        },
        set: async (fact) => {
          if (this.failWhen?.(current, fact)) throw new Error('the fact could not be written')
          if (fact !== current) this.kept.set(pairingId, { fact, at: stored?.at ?? this.clock() })
          current = fact
        },
      })
    })
    this.last = step.catch(() => undefined)
    return step
  }
  public async prune(now: number, inUse: ReadonlySet<string>) {
    for (const [id, { at }] of this.kept) if (!inUse.has(id) && at + PAIRING_FACT_KEPT_MS < now) this.kept.delete(id)
  }
}

/** A VTA's access list, as a VTA answers about it. */
class Vta {
  public entries: { entry: AccessEntry; deviceId?: string; kind?: string }[] = []
  public complete = true
  public reachable = true
  public stampless = false
  public revoked: string[] = []
  /** The key of each find, in order. */
  public asked: string[] = []
  /** Called at each find: lets a test move the clock while a reconcile is at work. */
  public onFind?: () => void
  /** The next find waits for this, once: a check of the entry that is still on its way when something else happens. */
  public holdNextFind?: Promise<void>
  /** Awaited at every read of the access list: lets a test give the VTA a latency. */
  public latency?: () => Promise<void>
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
      if (query.subject) this.asked.push(query.subject)
      this.onFind?.()
      const held = this.holdNextFind
      this.holdNextFind = undefined
      await held
      await this.latency?.()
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
      await this.latency?.()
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
  const pairings = new Facts(() => clock.now)
  /** Whether the VTA signs the agent's grant: without it a confirmed agent's record stays `pairing`. */
  const signing = {
    fails: false,
    asked: 0,
    hold: undefined as Promise<void> | undefined,
    latency: undefined as (() => Promise<void>) | undefined,
  }
  const removed: string[] = []
  const lockout: LockoutStore = { load: async () => [], save: async () => undefined }
  const spentIds = new Set<string>()
  const spent: SpentRequestStore = { has: async (id) => spentIds.has(id), add: async (id) => void spentIds.add(id) }
  const ports: DriverPorts = {
    clock: () => clock.now,
    vtaDid: VTA,
    access: vta.access,
    vdcSign: {
      task: async (type, payload) => {
        signing.asked += 1
        await signing.hold
        await signing.latency?.()
        if (signing.fails) throw new Error('the VTA did not sign')
        return vdcSign.task(type, payload)
      },
    },
    verify: async () => true,
    administrator: { did: ADMIN, sign: async (d) => d },
    connections,
    lockoutStore: lockout,
    spent,
    live,
    pairings,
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
  return { clock, vta, connections, live, pairings, signing, removed, ports, driver, screenToWaiting, reconcile }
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

describe('a screen that goes at any moment', () => {
  it('gone while the grant is still being sent: the pairing is not marked as driven, and the reconcile finishes it', async () => {
    const p = phone()
    const d = await p.driver()
    await d.start(choice())
    await d.scan(link())
    const approving = d.approve()
    d.release() // the screen is left before the grant's answer is back
    await approving
    await d.settled()
    expect(d.state.phase).toBe('awaitingEnrolment')
    expect(row(p, K_T)?.state).toBe('notFinished')
    expect(p.live.size).toBe(0)
    p.vta.swap()
    p.vta.register()
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([K_A])
    expect(row(p, K_A)).toMatchObject({ state: 'active' })
  })

  it('a row that stayed waiting is taken up again by the next reconcile', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release()
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([K_T])
    // A reconcile is not a screen: it leaves nothing marked as driven.
    expect(p.live.size).toBe(0)
    p.vta.swap()
    p.vta.register()
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([K_A])
    expect(row(p, K_A)).toMatchObject({ state: 'active' })
  })

  it('a take-up that learns the device and goes on waiting marks nothing as driven: the next reconcile finishes it', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release()
    // The agent registers before it swaps its key: the entry is still under K_t, now with its device.
    p.vta.register(K_T)
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([K_T])
    expect(readEnrolmentSnapshot(row(p, K_T)?.pairingInFlight)).toMatchObject({ deviceId: 'dev-1' })
    expect(p.live.size).toBe(0)
    p.vta.swap()
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([K_A])
    expect(row(p, K_A)).toMatchObject({ state: 'active', deviceId: 'dev-1' })
  })

  it('cancelled while a reconcile runs: it is driven until its ended row is written, so nothing is connected', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    p.vta.swap()
    p.vta.register()
    let release: () => void = () => undefined
    p.connections.holdFindByKey = new Promise<void>((r) => (release = r))
    expect((await d.cancel()).phase).toBe('cancelled')
    // The ended row is not written yet (its first read is held): the pairing is still the screen's.
    expect([...p.live]).toEqual([K_T])
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([K_T])
    release()
    p.connections.holdFindByKey = undefined
    await d.settled()
    expect(p.live.size).toBe(0)
    // Ended, so the next reconcile names the entry and connects nothing.
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([K_A])
    expect(row(p, K_A)?.state).toBe('notFinished')
  })
})

describe('one write that fails does not stop the ones after it', () => {
  it('the waiting row could not be written; the pairing then confirms on the screen, and the agent is recorded', async () => {
    const p = phone()
    const d = await p.driver()
    await d.start(choice())
    await d.scan(link())
    p.connections.failNextUpsert = true
    await d.approve()
    await expect(d.settled()).rejects.toThrow('the record could not be written')
    expect(p.connections.records.size).toBe(0)
    p.vta.swap()
    p.vta.register()
    expect((await d.poll()).phase).toBe('confirmed')
    expect(await d.settled()).toEqual({ state: 'active' })
    expect([...p.connections.records.keys()]).toEqual([K_A])
    expect(row(p, K_A)).toMatchObject({ state: 'active', deviceId: 'dev-1' })
    expect(p.live.size).toBe(0)
  })

  it('a take-up whose write fails leaves the row for the next reconcile, and the reconcile goes on', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release()
    p.vta.swap()
    p.vta.register()
    p.connections.failNextUpsert = true
    await expect(p.reconcile()).resolves.toEqual({ endsNotWritten: 0 })
    expect([...p.connections.records.keys()]).toEqual([K_T])
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([K_A])
    expect(row(p, K_A)).toMatchObject({ state: 'active' })
  })
})

describe("a connected agent's record is never replaced, dropped or doubled by a pairing", () => {
  /** A connected agent, recorded under the key it had first. */
  const connectedUnder = (p: ReturnType<typeof phone>, id: string, agentDid = id): AgentConnection => {
    const waiting = row(p, K_T) as AgentConnection
    const record = { ...waiting, id, agentDid, state: 'active' as const, deviceId: 'dev-1', handle: 'kept-handle' }
    delete record.pairingInFlight
    return record
  }

  it('a new pairing for a key a connected agent is recorded under writes no waiting row over it, and drops none', async () => {
    const p = phone()
    // An agent already connected, recorded under the very key the new pairing's entry is made for.
    const first = await p.screenToWaiting()
    first.release()
    const connected = connectedUnder(p, K_T)
    await p.connections.put(connected)
    p.vta.entries = []
    // A later pairing: its grant lands at another time, so it is another pairing (its identity is the key and the
    // grant's time), not the connected agent's own.
    p.clock.now += 60_000
    const d = await p.driver()
    await d.start(choice())
    await d.scan({ ...link(), requestId: 'b7Qm2Xo9Rt1LwPb4HdAq3V' })
    await d.approve()
    expect(await d.settled()).toEqual({ state: 'kept', subject: K_T })
    expect(row(p, K_T)).toEqual(connected)
    // The new pairing confirms under another key: the connected agent's record is not its waiting row.
    p.vta.swap()
    p.vta.register()
    expect((await d.poll()).phase).toBe('confirmed')
    await d.settled()
    expect(row(p, K_T)).toEqual(connected)
    expect(row(p, K_A)).toMatchObject({ state: 'active' })
  })

  /** Both rows left by a stop between the two writes, and the connected agent then on a newer key. */
  const bothRowsThenANewerKey = async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    p.vta.swap()
    p.vta.register()
    // The app stops right after the agent's record is written: its waiting row is never dropped.
    p.connections.beforeNextRemove = () => {
      throw new Error('the app stopped here')
    }
    await d.poll()
    await d.settled().catch(() => undefined)
    p.live.clear()
    expect([...p.connections.records.keys()].sort()).toEqual([K_A, K_T].sort())
    expect(readEnrolmentSnapshot(row(p, K_T)?.pairingInFlight)?.phase).toBe('awaitingEnrolment')
    // The agent changes its key again; the record keeps its first key as its id.
    p.vta.entries[0].entry = { ...p.vta.entries[0].entry, subject: OTHER }
    await p.connections.update(K_A, (r) => ({ ...r, state: 'active', agentDid: OTHER }))
    return p
  }

  it('past the ten minutes: no row is written for the newer key beside the connected record; only the stale row goes', async () => {
    const p = await bothRowsThenANewerKey()
    const before = row(p, K_A)
    p.clock.now += NOT_FINISHED_AFTER_MS
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([K_A])
    expect(row(p, K_A)).toEqual(before)
  })

  it('inside the ten minutes: the pairing is not recorded a second time under the newer key', async () => {
    const p = await bothRowsThenANewerKey()
    const before = row(p, K_A)
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([K_A])
    expect(row(p, K_A)).toEqual(before)
  })
})

describe('Remove on a pairing still waited on ends it', () => {
  /** The real Remove, on this phone's records and VTA. */
  const actionsOf = (p: ReturnType<typeof phone>) =>
    new AgentActions({
      clock: p.ports.clock,
      access: p.vta.access,
      connections: p.connections,
      pairings: p.pairings,
      vdcSign,
      revokeEntry: async (record) => {
        p.vta.revoked.push(record.agentDid)
        p.vta.entries = p.vta.entries.filter((e) => e.entry.subject !== record.agentDid)
        return { gone: true }
      },
    })
  /** The screen was left, and the agent finished under its new key while nothing watched. */
  const leftAndFinished = async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release()
    p.vta.swap()
    p.vta.register()
    p.clock.now += 60_000
    return p
  }

  it('the entry has already moved: Remove cannot show it gone, and no reconcile then connects the agent', async () => {
    const p = await leftAndFinished()
    expect(await actionsOf(p).remove(K_T)).toEqual({ ok: false, code: 'goneUnproven' })
    // The row stays as it was, with what finds the entry; that the owner ended it is kept for the pairing itself.
    expect(readPairingStamp(row(p, K_T)?.pairingInFlight)).toMatchObject({ subject: K_T })
    expect(row(p, K_T)?.pairingId).toBe(pairingIdOf(K_T, T0))
    expect(p.pairings.kept.get(pairingIdOf(K_T, T0))?.fact).toBe('ended')
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([K_A])
    expect(row(p, K_A)).toMatchObject({ state: 'notFinished', deviceId: 'dev-1' })
    // Remove now reaches the entry where it is.
    expect(await actionsOf(p).remove(K_A)).toEqual({ ok: true })
    expect(p.vta.revoked).toEqual([K_A])
    expect(p.vta.entries).toEqual([])
    expect(p.connections.records.size).toBe(0)
  })

  it('CONTROL: with no Remove, the same reconcile connects the agent', async () => {
    const p = await leftAndFinished()
    await p.reconcile()
    expect(row(p, K_A)).toMatchObject({ state: 'active' })
  })

  it('CONTROL: the entry still under its first key is revoked and the row dropped, as before', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release()
    expect(await actionsOf(p).remove(K_T)).toEqual({ ok: true })
    expect(p.vta.revoked).toEqual([K_T])
    expect(p.connections.records.size).toBe(0)
  })

  it('CONTROL: a row that carries no pairing is not changed by a Remove that fails', async () => {
    const p = await leftAndFinished()
    p.clock.now += NOT_FINISHED_AFTER_MS
    await p.reconcile() // past its time: the row names the entry and carries no pairing
    const before = row(p, K_A)
    expect(before?.pairingInFlight).toBeUndefined()
    p.vta.reachable = false
    expect(await actionsOf(p).remove(K_A)).toEqual({ ok: false, code: 'unreachable' })
    expect(row(p, K_A)).toEqual(before)
  })
})

describe('Remove while the entry is being checked: whichever reaches the row first decides', () => {
  const K_B = 'did:key:z6MkjchhfUsD6mmvni8mCdXHw216Xrm9bQe2mBH1P5RDjVJG'
  const actionsOf = (p: ReturnType<typeof phone>, revoke = { gone: true }) =>
    new AgentActions({
      clock: p.ports.clock,
      access: p.vta.access,
      connections: p.connections,
      pairings: p.pairings,
      vdcSign,
      revokeEntry: async (record) => {
        p.vta.revoked.push(record.agentDid)
        if (revoke.gone) p.vta.entries = p.vta.entries.filter((e) => e.entry.subject !== record.agentDid)
        return revoke
      },
    })
  /** A gate a test opens: what waits on it goes on only then. */
  const gate = () => {
    let open: () => void = () => undefined
    const closed = new Promise<void>((resolve) => (open = resolve))
    return { closed, open }
  }
  const tick = () => new Promise((resolve) => setImmediate(resolve))
  /** The screen was left and the agent finished under its new key; a minute has passed. */
  const leftAndFinished = async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release()
    p.vta.swap()
    p.vta.register()
    p.clock.now += 60_000
    return p
  }
  const onlyNotFinishedUnder = (p: ReturnType<typeof phone>, key: string) => {
    expect([...p.connections.records.keys()]).toEqual([key])
    expect(row(p, key)).toMatchObject({ state: 'notFinished', deviceId: 'dev-1' })
    expect(row(p, key)?.createdAt).toBe(new Date(T0).toISOString())
  }

  describe.each([
    ['Remove is pressed', true],
    ['CONTROL: nothing is pressed', false],
  ])("a reconcile's check of the entry is on its way, and %s", (_what, remove) => {
    it(remove ? 'the agent is not connected; its row names the entry' : 'the agent is connected', async () => {
      const p = await leftAndFinished()
      const g = gate()
      p.vta.holdNextFind = g.closed
      const reconciling = p.reconcile()
      await tick()
      expect(p.vta.asked).toEqual([K_T])
      if (remove) expect(await actionsOf(p).remove(K_T)).toEqual({ ok: false, code: 'goneUnproven' })
      g.open()
      await reconciling
      if (!remove) return expect(row(p, K_A)).toMatchObject({ state: 'active' })
      onlyNotFinishedUnder(p, K_A)
      // And the next reconcile leaves it so; Remove then reaches the entry.
      await p.reconcile()
      onlyNotFinishedUnder(p, K_A)
      expect(await actionsOf(p).remove(K_A)).toEqual({ ok: true })
      expect(p.vta.entries).toEqual([])
    })
  })

  describe.each([
    ['Remove is pressed on the second', true],
    ['CONTROL: nothing is pressed', false],
  ])('two pairings are waited on, the first is being checked, and %s', (_what, remove) => {
    it(remove ? 'the first is connected, the second is not' : 'both are connected', async () => {
      const p = await leftAndFinished()
      // A second pairing, granted a second later for another key, whose agent has finished under K_B.
      const LATER = '2026-11-26T12:00:01Z'
      const second = JSON.parse(
        JSON.stringify(row(p, K_T)).split(K_T).join(OTHER).split(STAMPED_AT).join(LATER)
      ) as AgentConnection
      await p.connections.put(second)
      const entry = JSON.parse(JSON.stringify(p.vta.entries[0])) as (typeof p.vta.entries)[0]
      p.vta.entries.push({ ...entry, entry: { ...entry.entry, subject: K_B, createdAt: LATER }, deviceId: 'dev-2' })
      const g = gate()
      p.vta.holdNextFind = g.closed
      const reconciling = p.reconcile()
      await tick()
      expect(p.vta.asked).toEqual([K_T])
      if (remove) expect(await actionsOf(p).remove(OTHER)).toEqual({ ok: false, code: 'goneUnproven' })
      g.open()
      await reconciling
      expect(row(p, K_A)).toMatchObject({ state: 'active' })
      expect(row(p, K_B)).toMatchObject({ state: remove ? 'notFinished' : 'active', deviceId: 'dev-2' })
      expect([...p.connections.records.keys()].sort()).toEqual([K_A, K_B].sort())
    })
  })

  describe.each([
    ['Remove is pressed', true],
    ['CONTROL: nothing is pressed', false],
  ])("a left screen's last check is on its way, and %s", (_what, remove) => {
    it(remove ? 'the agent is not connected; its row names the entry' : 'the agent is connected', async () => {
      const p = phone()
      const d = await p.screenToWaiting()
      p.vta.swap()
      p.vta.register()
      p.clock.now += 60_000
      const g = gate()
      p.vta.holdNextFind = g.closed
      const polling = d.poll()
      d.release()
      await tick()
      if (remove) expect(await actionsOf(p).remove(K_T)).toEqual({ ok: false, code: 'goneUnproven' })
      g.open()
      expect((await polling).phase).toBe('confirmed')
      await d.settled()
      if (!remove) return expect(row(p, K_A)).toMatchObject({ state: 'active' })
      onlyNotFinishedUnder(p, K_A)
      expect(p.live.size).toBe(0)
    })
  })

  it('Remove lands just before the pairing is claimed: nothing connected is ever written, and the agent is "Not finished"', async () => {
    const p = await leftAndFinished()
    let pressed: unknown
    p.pairings.beforeDecide = async () => {
      if (pressed) return
      pressed = 'pressing'
      pressed = await actionsOf(p).remove(K_T)
    }
    const written: string[] = []
    p.connections.beforeUpsert = async () =>
      void written.push(...[...p.connections.records.values()].map((r) => r.state))
    await p.reconcile()
    expect(pressed).toEqual({ ok: false, code: 'goneUnproven' })
    onlyNotFinishedUnder(p, K_A)
    expect(row(p, K_A)?.vdcGrant).toBeUndefined()
    // At no moment was there a record of a connected agent: the gate is asked before anything is written.
    expect(new Set(written)).toEqual(new Set(['notFinished']))
  })

  it('CONTROL: Remove lands after the pairing is claimed: it is not offered, as for any connected agent, and the agent is connected', async () => {
    const p = await leftAndFinished()
    let pressed: unknown
    p.connections.beforeRemove = async (id) => {
      if (id !== K_T || pressed) return
      pressed = 'pressing'
      pressed = await actionsOf(p).remove(K_T)
    }
    await p.reconcile()
    expect(pressed).toEqual({ ok: false, code: 'notOffered' })
    expect([...p.connections.records.keys()]).toEqual([K_A])
    expect(row(p, K_A)).toMatchObject({ state: 'active' })
  })

  it('a check that learns the device after Remove may rewrite the row; the pairing stays ended, and is never taken up', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release()
    // The agent registered under its first key: the check will learn its device and go on waiting.
    p.vta.register(K_T)
    const g = gate()
    p.vta.holdNextFind = g.closed
    const reconciling = p.reconcile()
    await tick()
    // Remove finds the entry and asks for it to go, and the VTA does not confirm it: the row stays.
    expect(await actionsOf(p, { gone: false }).remove(K_T)).toEqual({ ok: false, code: 'revokeNotConfirmed' })
    g.open()
    await reconciling
    expect([...p.connections.records.keys()]).toEqual([K_T])
    // The agent then finishes under its new key: no reconcile takes the pairing up, and its row names the entry.
    p.vta.swap()
    p.vta.asked.length = 0
    await p.reconcile()
    expect(p.vta.asked).toEqual([])
    onlyNotFinishedUnder(p, K_A)
    // CONTROL: without the Remove, the same two reconciles connect the agent.
    const q = phone()
    const e = await q.screenToWaiting()
    e.release()
    q.vta.register(K_T)
    await q.reconcile()
    expect(readEnrolmentSnapshot(row(q, K_T)?.pairingInFlight)).toMatchObject({ deviceId: 'dev-1' })
    q.vta.swap()
    await q.reconcile()
    expect(row(q, K_A)).toMatchObject({ state: 'active' })
  })
})

describe('the owner ended the pairing: no check of the entry, wherever it is, connects the agent', () => {
  const actionsOf = (p: ReturnType<typeof phone>) =>
    new AgentActions({
      clock: p.ports.clock,
      access: p.vta.access,
      connections: p.connections,
      pairings: p.pairings,
      vdcSign,
      revokeEntry: async (record) => {
        p.vta.revoked.push(record.agentDid)
        p.vta.entries = p.vta.entries.filter((e) => e.entry.subject !== record.agentDid)
        return { gone: true }
      },
    })
  const gate = () => {
    let open: () => void = () => undefined
    const closed = new Promise<void>((resolve) => (open = resolve))
    return { closed, open }
  }
  const tick = () => new Promise((resolve) => setImmediate(resolve))
  const ID = pairingIdOf(K_T, T0)
  const states = (p: ReturnType<typeof phone>) =>
    [...p.connections.records.values()]
      .map((r) => `${r.id === K_A ? 'K_a' : r.id === K_T ? 'K_t' : r.id}: ${r.state}`)
      .sort()
  /** A left screen's last check is on its way, the agent having finished under its new key a minute after the grant. */
  const aCheckOnItsWay = async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    p.vta.swap()
    p.vta.register()
    p.clock.now += 60_000
    const g = gate()
    p.vta.holdNextFind = g.closed
    const polling = d.poll()
    d.release()
    await tick()
    const lands = async () => {
      g.open()
      await polling
      await d.settled().catch(() => undefined)
    }
    return { p, lands }
  }

  it("a left screen's check is on its way; Remove; a reconcile renames the row; the check lands: not connected", async () => {
    const { p, lands } = await aCheckOnItsWay()
    expect(await actionsOf(p).remove(K_T)).toEqual({ ok: false, code: 'goneUnproven' })
    await p.reconcile()
    expect(states(p)).toEqual(['K_a: notFinished'])
    await lands()
    expect(states(p)).toEqual(['K_a: notFinished'])
    expect(row(p, K_A)?.vdcGrant).toBeUndefined()
    // Later reconciles leave it so, and Remove reaches the entry.
    await p.reconcile()
    expect(states(p)).toEqual(['K_a: notFinished'])
    expect(await actionsOf(p).remove(K_A)).toEqual({ ok: true })
    expect(p.vta.entries).toEqual([])
    expect(p.connections.records.size).toBe(0)
  })

  it('CONTROL: the same with no reconcile before the check lands: not connected either', async () => {
    const { p, lands } = await aCheckOnItsWay()
    expect(await actionsOf(p).remove(K_T)).toEqual({ ok: false, code: 'goneUnproven' })
    await lands()
    expect(states(p)).toEqual(['K_a: notFinished'])
  })

  it('CONTROL: the same with no Remove: connected', async () => {
    const { p, lands } = await aCheckOnItsWay()
    await p.reconcile()
    await lands()
    expect(states(p)).toEqual(['K_a: active'])
  })

  it.each([
    ['Remove is pressed', true, ['K_a: notFinished']],
    ['CONTROL: nothing is pressed', false, ['K_a: active']],
  ])("a reconcile's check is on its way; %s; a second reconcile runs; the first lands", async (_what, remove, end) => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release()
    p.vta.swap()
    p.vta.register()
    p.clock.now += 60_000
    const g = gate()
    p.vta.holdNextFind = g.closed
    const first = p.reconcile()
    await tick()
    if (remove) expect(await actionsOf(p).remove(K_T)).toEqual({ ok: false, code: 'goneUnproven' })
    await p.reconcile()
    g.open()
    await first
    expect(states(p)).toEqual(end)
    await p.reconcile()
    expect(states(p)).toEqual(end)
  })

  it('the pairing has no row at all when the check lands: what the owner decided is still found, by the pairing', async () => {
    const { p, lands } = await aCheckOnItsWay()
    expect(await actionsOf(p).remove(K_T)).toEqual({ ok: false, code: 'goneUnproven' })
    p.connections.records.clear()
    await lands()
    expect(states(p)).toEqual(['K_a: notFinished'])
    // CONTROL: no row, and nothing decided: the confirmed agent is recorded.
    const c = await aCheckOnItsWay()
    c.p.connections.records.clear()
    await c.lands()
    expect(states(c.p)).toEqual(['K_a: active'])
  })

  it('a check has read the entry; the owner then removes the pairing, row and entry; the check lands: nothing connected', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release()
    p.vta.swap()
    p.vta.register()
    p.clock.now += 60_000
    // Everything the owner does happens after the check read the entry as finished, and before it is recorded.
    let done = false
    p.pairings.beforeDecide = async () => {
      if (done) return
      done = true
      expect(await actionsOf(p).remove(K_T)).toEqual({ ok: false, code: 'goneUnproven' })
      await (await p.driver()).reconcilePairing()
      expect(states(p)).toEqual(['K_a: notFinished'])
      expect(await actionsOf(p).remove(K_A)).toEqual({ ok: true })
      expect(p.connections.records.size).toBe(0)
    }
    await p.reconcile()
    // What the owner decided outlives the rows it was pressed on: no record of a connected agent is written.
    expect(p.pairings.kept.get(ID)?.fact).toBe('ended')
    expect(p.vta.entries).toEqual([])
    expect(states(p)).toEqual(['K_a: notFinished'])
    expect(row(p, K_A)?.vdcGrant).toBeUndefined()
    // The row left names an entry the VTA no longer lists. Remove asks by its key alone (12-05: never by the device,
    // whose entries may be a newer pairing's), so the empty listing proves it gone only once the entry's recorded
    // expiry has passed; then it is dropped.
    expect(await actionsOf(p).remove(K_A)).toEqual({ ok: false, code: 'goneUnproven' })
    const until = row(p, K_A)?.expiresAt
    expect(until).toBeDefined()
    p.clock.now = Date.parse(until ?? '')
    expect(await actionsOf(p).remove(K_A)).toEqual({ ok: true })
    expect(p.connections.records.size).toBe(0)
  })

  describe('a pairing that was given up is never made a connected agent again', () => {
    /** A left screen's check is on its way, and the pairing is eleven minutes old by the time anything else runs. */
    const aCheckOnItsWayAtEleven = async () => {
      const c = await aCheckOnItsWay()
      c.p.clock.now = T0 + 11 * 60_000
      return c
    }
    /** A reconcile that is held between its listing and its first decision of a pairing, while `meanwhile` runs. */
    const reconcileWith = async (p: ReturnType<typeof phone>, meanwhile: () => Promise<void>) => {
      let ran: Promise<void> | undefined
      p.pairings.beforeDecide = async () => {
        if (ran) return
        ran = meanwhile()
        await ran
      }
      const answer = await p.reconcile()
      p.pairings.beforeDecide = undefined
      // CONTROL: the reconcile did reach a decision, so `meanwhile` ran inside it.
      expect(ran).toBeDefined()
      return answer
    }

    it("the reconcile renames the row and lists; the left screen's check then lands: nothing is signed, and Remove works", async () => {
      const { p, lands } = await aCheckOnItsWayAtEleven()
      await reconcileWith(p, lands)
      expect(states(p)).toEqual(['K_a: notFinished'])
      expect(p.signing.asked).toBe(0)
      expect(p.pairings.kept.get(ID)?.fact).toBe('ended')
      // It stays so, and the owner's act works.
      await p.reconcile()
      p.clock.now += 25 * 60 * 60_000
      await p.reconcile()
      expect(states(p)).toEqual(['K_a: notFinished'])
      expect(await actionsOf(p).remove(K_A)).toEqual({ ok: true })
      expect(p.vta.entries).toEqual([])
    })

    it('CONTROL: the check lands before the reconcile renames anything, eleven minutes on: connected, and the fact says so', async () => {
      const { p, lands } = await aCheckOnItsWayAtEleven()
      await lands()
      await p.reconcile()
      expect(states(p)).toEqual(['K_a: active'])
      expect(p.pairings.kept.get(ID)?.fact).toBe('connected')
    })

    it('Remove has read the waiting row and is slow; the reconcile renames and lists; the check lands; Remove decides: the agent is not connected', async () => {
      const { p, lands } = await aCheckOnItsWayAtEleven()
      // Remove's one read of its row answers, and Remove then takes its time.
      const g = gate()
      const get = p.connections.get.bind(p.connections)
      let slow = true
      p.connections.get = async (id: string) => {
        const read = await get(id)
        if (slow && id === K_T) {
          slow = false
          await g.closed
        }
        return read
      }
      const removing = actionsOf(p).remove(K_T)
      await tick()
      await reconcileWith(p, lands)
      g.open()
      const answer = await removing
      // Whatever Remove could show of the entry, it did not answer "not offered", and nothing is connected.
      expect(answer.ok || answer.code !== 'notOffered').toBe(true)
      const connected = () =>
        [...p.connections.records.values()].filter((r) => r.state === 'pairing' || r.state === 'active')
      expect(connected()).toEqual([])
      expect(p.signing.asked).toBe(0)
      expect(p.pairings.kept.get(ID)?.fact).toBe('ended')
      await p.reconcile()
      p.clock.now += 25 * 60 * 60_000
      await p.reconcile()
      expect(connected()).toEqual([])
    })

    /** The agent's record as each way of giving up leaves it, under the key a confirmation would write. */
    const givenUpAs = (
      kind: 'renamed' | 'leftover over its row' | 'marked by the rule',
      p: ReturnType<typeof phone>
    ) => {
      const waiting = row(p, K_T) as AgentConnection
      p.connections.records.delete(K_T)
      p.connections.records.set(K_A, {
        ...waiting,
        id: K_A,
        agentDid: K_A,
        pairingId: ID,
        pairingInFlight: kind === 'leftover over its row' ? { ...waiting.pairingInFlight, phase: 'ended' } : undefined,
        ...(kind === 'marked by the rule' ? { handle: 'notes-1a2b' } : {}),
      })
    }

    it.each(['renamed', 'leftover over its row', 'marked by the rule'] as const)(
      "a confirmation finds this pairing's own record given up (%s): it is kept, nothing is signed, and the pairing is ended",
      async (kind) => {
        const { p, lands } = await aCheckOnItsWay()
        givenUpAs(kind, p)
        const before = JSON.stringify(row(p, K_A))
        await lands()
        expect(JSON.stringify(row(p, K_A))).toBe(before)
        expect(p.signing.asked).toBe(0)
        expect(p.pairings.kept.get(ID)?.fact).toBe('ended')
        await p.reconcile()
        expect(states(p)).toEqual(['K_a: notFinished'])
      }
    )

    it.each([
      ["another pairing's leftover", pairingIdOf(K_A, T0 - 60 * 60_000)],
      ['a leftover that carries no identity', undefined],
    ])('CONTROL: %s under that key is an old row a new pairing replaces: connected', async (_what, identity) => {
      const { p, lands } = await aCheckOnItsWay()
      givenUpAs('renamed', p)
      p.connections.records.set(K_A, { ...(row(p, K_A) as AgentConnection), pairingId: identity })
      await lands()
      await p.reconcile()
      expect(states(p)).toEqual(['K_a: active'])
      expect(p.pairings.kept.get(ID)?.fact).toBe('connected')
    })

    it("CONTROL: this pairing's own waiting row, still waited on, is written over by its confirmation", async () => {
      const { p, lands } = await aCheckOnItsWay()
      // The entry is confirmed under the key the waiting row is under: the row keeps its pairing, not ended.
      const waiting = row(p, K_T) as AgentConnection
      p.connections.records.delete(K_T)
      p.connections.records.set(K_A, { ...waiting, id: K_A, agentDid: K_A, pairingId: ID })
      expect((row(p, K_A) as AgentConnection).pairingInFlight).toBeDefined()
      await lands()
      await p.reconcile()
      expect(states(p)).toEqual(['K_a: active'])
    })

    it('a pairing with a record that is, or can still become, a connected agent is not given up for another row of it', async () => {
      for (const alive of ['pairing', 'active'] as const) {
        const p = phone()
        const d = await p.screenToWaiting()
        d.release()
        const waiting = row(p, K_T) as AgentConnection
        p.connections.records.delete(K_T)
        const other = 'did:key:z6MkTheKeyTheAgentUsesNow'
        // A row of the pairing in the shape giving up leaves, and the agent's record under another key.
        p.connections.records.set(K_A, {
          ...waiting,
          id: K_A,
          agentDid: K_A,
          pairingId: ID,
          pairingInFlight: undefined,
        })
        p.connections.records.set(other, {
          ...waiting,
          id: other,
          agentDid: other,
          pairingId: ID,
          pairingInFlight: undefined,
          state: alive,
          vdcGrant: { signed: 'once' },
        })
        await p.pairings.decide(ID, () => 'connected')
        p.clock.now = T0 + 11 * 60_000
        expect(await p.reconcile()).toEqual({ endsNotWritten: 0 })
        expect([alive, p.pairings.kept.get(ID)?.fact]).toEqual([alive, 'connected'])
        // CONTROL: the same record as another pairing's does not hold this one: the reconcile gives it up.
        p.connections.records.set(other, {
          ...(row(p, other) as AgentConnection),
          pairingId: pairingIdOf(other, T0),
        })
        await p.reconcile()
        expect([alive, p.pairings.kept.get(ID)?.fact]).toEqual([alive, 'ended'])
        expect([alive, row(p, other)?.state]).toEqual([alive, alive])
      }
    })

    it('a row is given up from ten minutes on, not one millisecond before; also a pairing nothing was decided for yet', async () => {
      const p = phone()
      const d = await p.screenToWaiting()
      d.release()
      const waiting = row(p, K_T) as AgentConnection
      p.connections.records.delete(K_T)
      p.connections.records.set(K_A, { ...waiting, id: K_A, agentDid: K_A, pairingId: ID, pairingInFlight: undefined })
      expect(p.pairings.kept.get(ID)).toBeUndefined()
      p.clock.now = Date.parse(waiting.createdAt) + NOT_FINISHED_AFTER_MS - 1
      await p.reconcile()
      expect(p.pairings.kept.get(ID)).toBeUndefined()
      p.clock.now += 1
      await p.reconcile()
      expect(p.pairings.kept.get(ID)?.fact).toBe('ended')
    })
  })

  describe("the pairing's facts are decided in one place: the confirmed write reads every record of the pairing", () => {
    it('a record of this pairing given up under another key, its fact not written: the check lands and connects nothing', async () => {
      const { p, lands } = await aCheckOnItsWay()
      // The driver gave the pairing up under another key, and the fact's own write did not land.
      p.connections.records.set(OTHER, {
        ...(row(p, K_T) as AgentConnection),
        id: OTHER,
        agentDid: OTHER,
        pairingId: ID,
        pairingInFlight: undefined,
      })
      expect(p.pairings.kept.get(ID)).toBeUndefined()
      await lands()
      expect(row(p, K_A)).toBeUndefined()
      expect(row(p, OTHER)?.state).toBe('notFinished')
      expect(p.signing.asked).toBe(0)
      expect(p.pairings.kept.get(ID)?.fact).toBe('ended')
    })

    it('a record of this pairing alive under another key: the check lands and records the agent no second time', async () => {
      const { p, lands } = await aCheckOnItsWay()
      // A check that saw the agent under an earlier lasting key recorded it there first.
      p.connections.records.set(OTHER, {
        ...(row(p, K_T) as AgentConnection),
        id: OTHER,
        agentDid: OTHER,
        pairingId: ID,
        pairingInFlight: undefined,
        state: 'active',
      })
      await lands()
      expect(row(p, K_A)).toBeUndefined()
      expect(row(p, OTHER)?.state).toBe('active')
      expect(p.signing.asked).toBe(0)
    })

    it('CONTROL: with no other record of the pairing, the same check connects the agent', async () => {
      const { p, lands } = await aCheckOnItsWay()
      await lands()
      expect(row(p, K_A)?.state).toBe('active')
      expect(p.pairings.kept.get(ID)?.fact).toBe('connected')
    })

    it('the write of active asks the fact in its own step: a pairing ended while the grant was signed is not made active', async () => {
      const { p, lands } = await aCheckOnItsWay()
      const g = gate()
      p.signing.hold = g.closed
      const landing = lands()
      for (let i = 0; i < 100 && p.signing.asked === 0; i++) await tick()
      expect(p.signing.asked).toBe(1)
      // Ended behind the decision "connected", as no writer on the phone does today: the gate itself is what holds.
      p.pairings.kept.set(ID, { fact: 'ended', at: T0 })
      g.open()
      await landing
      expect(row(p, K_A)?.state).toBe('notFinished')
      expect(row(p, K_A)?.vdcGrant).toBeUndefined()
    })
  })

  describe('one store call fails, or the app stops there', () => {
    /** Run a reconcile in which the nth call of the record store, counted from when the pairing is decided, fails. */
    const failingAt = async (p: ReturnType<typeof phone>, nth: number) => {
      let counting = false
      let calls = 0
      const names: string[] = []
      const decided = p.pairings.beforeDecide
      p.pairings.beforeDecide = async (id) => {
        await decided?.(id)
        counting = true
      }
      p.connections.onCall = async (call) => {
        if (!counting) return
        names.push(call)
        if (++calls === nth) throw new Error(`the ${nth}th store call failed`)
      }
      // A failure in the reconcile's own listing ends that reconcile; the next one is what the test looks at.
      await p.reconcile().catch(() => undefined)
      p.connections.onCall = undefined
      p.pairings.beforeDecide = decided
      return { reached: calls >= nth, names }
    }
    const leftAndFinished = async () => {
      const p = phone()
      const d = await p.screenToWaiting()
      d.release()
      p.vta.swap()
      p.vta.register()
      p.clock.now += 60_000
      return p
    }

    it.each([1, 2, 3, 4, 5, 6])(
      'Remove first, then store call %i after the decision fails: never connected, then or after',
      async (nth) => {
        const p = await leftAndFinished()
        // The take-up is held on its first read while Remove is pressed, as measured.
        const g = gate()
        p.vta.holdNextFind = g.closed
        let failed: Awaited<ReturnType<typeof failingAt>> | undefined
        const reconciling = failingAt(p, nth).then((f) => (failed = f))
        await tick()
        expect(await actionsOf(p).remove(K_T)).toEqual({ ok: false, code: 'goneUnproven' })
        g.open()
        await reconciling
        const connected = () =>
          [...p.connections.records.values()].filter((r) => r.state === 'pairing' || r.state === 'active')
        expect(connected()).toEqual([])
        // The app starts again (or simply reconciles again): still not connected, and the row names the entry.
        p.live.clear()
        await p.reconcile()
        expect(connected()).toEqual([])
        expect(states(p)).toEqual(['K_a: notFinished'])
        // Every call up to the last one this path makes was reached at least once across the six.
        expect(failed?.names.length).toBeGreaterThan(0)
      }
    )

    it.each([1, 2, 3, 4, 5])(
      'no Remove, and store call %i after the claim fails: the next reconcile finishes it as connected',
      async (nth) => {
        const p = await leftAndFinished()
        await failingAt(p, nth)
        p.live.clear()
        await p.reconcile()
        expect(states(p)).toEqual(['K_a: active'])
      }
    )

    it('the claim was first, a call then fails, and Remove is pressed before the next reconcile: not offered, and connected', async () => {
      const p = await leftAndFinished()
      // Call 1 is the step's own read of the pairing's records, before the claim; call 2 is the first after it.
      await failingAt(p, 2)
      expect(states(p)).toEqual(['K_t: notFinished'])
      expect(p.pairings.kept.get(ID)?.fact).toBe('confirmed')
      expect(await actionsOf(p).remove(K_T)).toEqual({ ok: false, code: 'notOffered' })
      await p.reconcile()
      expect(states(p)).toEqual(['K_a: active'])
    })

    it('the decision itself cannot be written: nothing is recorded, and the next reconcile finishes it', async () => {
      const p = await leftAndFinished()
      p.pairings.failNextDecide = true
      await p.reconcile()
      expect(states(p)).toEqual(['K_t: notFinished'])
      await p.reconcile()
      expect(states(p)).toEqual(['K_a: active'])
    })
  })

  it('a record still without its grant, whose pairing the owner has since ended, is not made active', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    p.vta.swap()
    p.vta.register()
    // The agent's record is written, the VTA does not sign its grant, and the app stops before the row is dropped.
    p.signing.fails = true
    p.connections.beforeNextRemove = () => {
      throw new Error('the app stopped here')
    }
    await d.poll()
    await d.settled().catch(() => undefined)
    p.live.clear()
    expect(states(p)).toEqual(['K_a: pairing', 'K_t: notFinished'])
    // Inside the ten minutes the claim stands: Remove on the row is not offered.
    expect(await actionsOf(p).remove(K_T)).toEqual({ ok: false, code: 'notOffered' })
    // Past them it never came to a connected agent: Remove ends the pairing.
    p.clock.now += NOT_FINISHED_AFTER_MS
    expect(await actionsOf(p).remove(K_T)).toEqual({ ok: false, code: 'goneUnproven' })
    expect(p.pairings.kept.get(ID)?.fact).toBe('ended')
    p.signing.fails = false
    await p.reconcile()
    expect(row(p, K_A)?.state).toBe('notFinished')
    expect(row(p, K_A)?.vdcGrant).toBeUndefined()
    // CONTROL: the same with no Remove: once the VTA signs, the record is active.
    const q = phone()
    const e = await q.screenToWaiting()
    q.vta.swap()
    q.vta.register()
    q.signing.fails = true
    await e.poll()
    await e.settled()
    q.signing.fails = false
    await q.reconcile()
    expect(row(q, K_A)).toMatchObject({ state: 'active' })
  })

  it('CONTROL: an agent that connected and was then revoked is removed as before: its claim is not asked', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    p.vta.swap()
    p.vta.register()
    await d.poll()
    await d.settled()
    expect(p.pairings.kept.get(ID)?.fact).toBe('connected')
    // Revoked a minute later, well inside the pairing's ten minutes; its entry is gone at the VTA.
    p.clock.now += 60_000
    await p.connections.update(K_A, (r) => ({ ...r, state: 'revoked' }))
    p.vta.entries = []
    expect(await actionsOf(p).remove(K_A)).toEqual({ ok: true })
    expect(p.connections.records.size).toBe(0)
    // It became active, which is the point of no return: the owner's side changes nothing of that.
    expect(p.pairings.kept.get(ID)?.fact).toBe('connected')
  })

  describe('the step to active is the point of no return: decided before the grant is signed', () => {
    /**
     * The agent's record is written and its grant is not signed yet; the row under the first key was not dropped (the
     * app stopped there). `minutes` after the grant, the next reconcile is about to sign.
     */
    const aboutToSign = async (minutes: number, prepare?: (p: ReturnType<typeof phone>) => void) => {
      const p = phone()
      prepare?.(p)
      const d = await p.screenToWaiting()
      p.vta.swap()
      p.vta.register()
      p.clock.now += Math.max(minutes * 60_000 - 30_000, 0)
      p.signing.fails = true
      p.connections.beforeNextRemove = () => {
        throw new Error('the app stopped here')
      }
      await d.poll()
      await d.settled().catch(() => undefined)
      p.live.clear()
      p.signing.fails = false
      p.signing.asked = 0
      p.clock.now = T0 + minutes * 60_000
      expect(states(p)).toEqual(['K_a: pairing', 'K_t: notFinished'])
      return p
    }

    /** The screen was left and the agent finished under its new key; only the waiting row is there. */
    const leftAndFinished = async (minutes: number) => {
      const p = phone()
      const d = await p.screenToWaiting()
      d.release()
      p.vta.swap()
      p.vta.register()
      p.clock.now = T0 + minutes * 60_000
      return p
    }

    it.each([
      ['eleven minutes after the grant', 11],
      ['CONTROL: one minute after the grant', 1],
    ])(
      '%s: Remove reads its row, the step to active decides, the grant is being signed, Remove decides: not offered, and connected',
      async (_when, minutes) => {
        const p = await aboutToSign(minutes)
        // Remove is pressed first: it reads its row, and is held just before its decision.
        const removeHeld = gate()
        let decisions = 0
        p.pairings.beforeDecide = async () => {
          decisions += 1
          if (decisions === 1) await removeHeld.closed
        }
        const removing = actionsOf(p).remove(K_T)
        await tick()
        expect(decisions).toBe(1)
        // The reconcile reaches the step to active, decides, and its signing is on its way.
        const signHeld = gate()
        p.signing.hold = signHeld.closed
        const reconciling = p.reconcile()
        for (let i = 0; i < 20 && p.signing.asked === 0; i++) await tick()
        expect(p.signing.asked).toBe(1)
        expect(p.pairings.kept.get(ID)?.fact).toBe('connected')
        // Remove decides now, with the grant still being signed.
        removeHeld.open()
        expect(await removing).toEqual({ ok: false, code: 'notOffered' })
        expect(p.pairings.kept.get(ID)?.fact).toBe('connected')
        p.signing.hold = undefined
        signHeld.open()
        await reconciling
        p.pairings.beforeDecide = undefined
        // The owner's answer and the outcome agree: "not offered", and a connected agent.
        expect(row(p, K_A)).toMatchObject({ state: 'active' })
        expect(row(p, K_A)?.vdcGrant).toBeDefined()
        await p.reconcile()
        expect(states(p)).toEqual(['K_a: active'])
      }
    )

    it('eleven minutes after the grant, Remove is pressed BEFORE the step to active: nothing is signed, and nothing is connected', async () => {
      const p = await aboutToSign(11)
      expect(await actionsOf(p).remove(K_T)).toEqual({ ok: false, code: 'goneUnproven' })
      expect(p.pairings.kept.get(ID)?.fact).toBe('ended')
      await p.reconcile()
      expect(p.signing.asked).toBe(0)
      expect(row(p, K_A)?.state).toBe('notFinished')
      expect(row(p, K_A)?.vdcGrant).toBeUndefined()
      await p.reconcile()
      expect([...p.connections.records.values()].filter((r) => r.state === 'active' || r.state === 'pairing')).toEqual(
        []
      )
    })

    it('CONTROL: one minute after the grant, Remove before the step to active is not offered: the claim stands, and the agent connects', async () => {
      const p = await aboutToSign(1)
      expect(await actionsOf(p).remove(K_T)).toEqual({ ok: false, code: 'notOffered' })
      expect(p.pairings.kept.get(ID)?.fact).toBe('confirmed')
      await p.reconcile()
      expect(states(p)).toEqual(['K_a: active'])
    })

    it('the app stops after the decision and before the record is active: the next reconcile finishes it; Remove meanwhile is not offered', async () => {
      const p = await aboutToSign(1)
      p.signing.fails = true
      await p.reconcile()
      expect(p.pairings.kept.get(ID)?.fact).toBe('connected')
      expect(row(p, K_A)?.state).toBe('pairing')
      p.signing.fails = false
      await p.reconcile()
      expect(states(p)).toEqual(['K_a: active'])
    })

    it('the grant never comes: at ten minutes the record is "Not finished", its pairing is ended, and Remove is offered and works', async () => {
      const p = await aboutToSign(1)
      p.signing.fails = true
      await p.reconcile()
      expect(p.pairings.kept.get(ID)?.fact).toBe('connected')
      // Ten minutes after the record was made, still no grant.
      p.clock.now += NOT_FINISHED_AFTER_MS
      await p.reconcile()
      expect(row(p, K_A)?.state).toBe('notFinished')
      expect(p.pairings.kept.get(ID)?.fact).toBe('ended')
      expect(await actionsOf(p).remove(K_A)).toEqual({ ok: true })
      expect(p.vta.entries).toEqual([])
      // And a grant that is signed late changes nothing: there is no record to make active.
      p.signing.fails = false
      await p.reconcile()
      expect([...p.connections.records.values()].filter((r) => r.state === 'active')).toEqual([])
    })

    describe('the ten-minute rule makes two writes, and the second does not land', () => {
      /** The record is "Not finished" and its pairing still reads `connected`: the fact's write failed `times` over. */
      const secondWriteLost = async (times: number) => {
        const p = await aboutToSign(1)
        p.signing.fails = true
        await p.reconcile()
        expect(p.pairings.kept.get(ID)?.fact).toBe('connected')
        p.clock.now += NOT_FINISHED_AFTER_MS
        let left = times
        p.pairings.failWhen = (current, next) => current !== 'ended' && next === 'ended' && left-- > 0
        return p
      }

      it('the row reads "Not finished" with Remove not offered; the next reconcile ends the pairing, and the pass removes entry and row', async () => {
        const p = await secondWriteLost(1)
        expect(await p.reconcile()).toEqual({ endsNotWritten: 1 })
        expect(row(p, K_A)?.state).toBe('notFinished')
        expect(p.pairings.kept.get(ID)?.fact).toBe('connected')
        expect(await actionsOf(p).remove(K_A)).toEqual({ ok: false, code: 'notOffered' })
        expect(p.vta.entries.map((e) => e.entry.subject)).toContain(K_A)

        expect(await p.reconcile()).toEqual({ endsNotWritten: 0 })
        expect(p.pairings.kept.get(ID)?.fact).toBe('ended')
        expect(await actionsOf(p).sweepNotFinished()).toContain(K_A)
        expect(row(p, K_A)).toBeUndefined()
        expect(p.vta.entries.map((e) => e.entry.subject)).not.toContain(K_A)
      })

      it('it is asked again at every reconcile for as long as it fails: five hours and a day on, then it lands', async () => {
        const p = await secondWriteLost(3)
        expect(await p.reconcile()).toEqual({ endsNotWritten: 1 })
        p.clock.now += 5 * 60 * 60_000
        expect(await p.reconcile()).toEqual({ endsNotWritten: 1 })
        p.clock.now += 20 * 60 * 60_000
        expect(await p.reconcile()).toEqual({ endsNotWritten: 1 })
        // The fact is not dropped meanwhile: its record is still there.
        expect(p.pairings.kept.get(ID)?.fact).toBe('connected')
        expect(await p.reconcile()).toEqual({ endsNotWritten: 0 })
        expect(p.pairings.kept.get(ID)?.fact).toBe('ended')
        expect(await actionsOf(p).remove(K_A)).toEqual({ ok: true })
      })

      it('the app stops between the two writes: the reconcile at the next start ends the pairing', async () => {
        const p = await secondWriteLost(1)
        // The stop: the fact is not written, and nothing after it runs.
        const lost = p.pairings.failWhen
        let stopped = false
        p.pairings.failWhen = (current, next) => (stopped = lost?.(current, next) === true)
        p.connections.onCall = async () => {
          if (stopped) throw new Error('the app stopped here')
        }
        await p.reconcile().catch(() => undefined)
        p.connections.onCall = undefined
        expect(stopped).toBe(true)
        expect([row(p, K_A)?.state, p.pairings.kept.get(ID)?.fact]).toEqual(['notFinished', 'connected'])
        p.live.clear()
        expect(await p.reconcile()).toEqual({ endsNotWritten: 0 })
        expect(p.pairings.kept.get(ID)?.fact).toBe('ended')
        expect(await actionsOf(p).remove(K_A)).toEqual({ ok: true })
      })

      it('a fact that cannot be written does not stop the reconcile: the records after it are still visited', async () => {
        const p = await secondWriteLost(1)
        // A second agent, recorded after the first, as old, and without its grant either.
        const other = 'did:key:z6MkOtherAgentWaitingForItsGrant'
        p.connections.records.set(other, {
          ...(row(p, K_A) as AgentConnection),
          id: other,
          agentDid: other,
          pairingId: undefined,
        })
        expect(await p.reconcile()).toEqual({ endsNotWritten: 1 })
        expect([row(p, K_A)?.state, row(p, other)?.state]).toEqual(['notFinished', 'notFinished'])
      })

      it('CONTROL: a row still waiting for its agent, and a record younger than ten minutes, are not ended by it', async () => {
        const p = await aboutToSign(1)
        p.signing.fails = true
        await p.reconcile()
        // Nine minutes on: the record is "Not finished" by another writer's hand, with no grant, and young.
        p.connections.records.set(K_A, { ...(row(p, K_A) as AgentConnection), state: 'notFinished' })
        p.clock.now += 9 * 60_000
        expect(await p.reconcile()).toEqual({ endsNotWritten: 0 })
        expect(p.pairings.kept.get(ID)?.fact).toBe('connected')
        // Past its ten minutes, but keeping a pairing to take up: a waiting row is Remove's and the take-up's.
        p.clock.now += 2 * 60_000
        p.connections.records.set(K_A, {
          ...(row(p, K_A) as AgentConnection),
          pairingInFlight: { phase: 'ended' },
        })
        await p.reconcile()
        expect(p.pairings.kept.get(ID)?.fact).toBe('connected')
        // And one that has its grant.
        p.connections.records.set(K_A, {
          ...(row(p, K_A) as AgentConnection),
          pairingInFlight: undefined,
          vdcGrant: { signed: 'once' },
        })
        await p.reconcile()
        expect(p.pairings.kept.get(ID)?.fact).toBe('connected')
        // CONTROL of the control: with none of the three, it is.
        p.connections.records.set(K_A, { ...(row(p, K_A) as AgentConnection), vdcGrant: undefined })
        await p.reconcile()
        expect(p.pairings.kept.get(ID)?.fact).toBe('ended')
      })
    })

    it('the step to active can never write its decision: nothing is signed, and at ten minutes the pairing is ended from "confirmed"', async () => {
      const p = await aboutToSign(1, (q) => {
        q.pairings.failWhen = (current, next) => current !== 'connected' && next === 'connected'
      })
      expect(p.pairings.kept.get(ID)?.fact).toBe('confirmed')
      await p.reconcile()
      expect([row(p, K_A)?.state, p.signing.asked]).toEqual(['pairing', 0])
      p.clock.now += NOT_FINISHED_AFTER_MS
      expect(await p.reconcile()).toEqual({ endsNotWritten: 0 })
      expect([row(p, K_A)?.state, p.pairings.kept.get(ID)?.fact, p.signing.asked]).toEqual(['notFinished', 'ended', 0])
      expect(await actionsOf(p).remove(K_A)).toEqual({ ok: true })
    })

    it("a grant signed for this pairing is not written onto another pairing's record put under that key meanwhile", async () => {
      const OTHER = pairingIdOf(K_A, T0 + 5 * 60_000)
      const p = await aboutToSign(1)
      p.connections.records.delete(K_T)
      // While the grant is being signed, a new pairing of the same key records its own agent there.
      p.signing.latency = async () => {
        const current = p.connections.records.get(K_A) as AgentConnection
        p.connections.records.set(K_A, { ...current, pairingId: OTHER })
      }
      await p.reconcile()
      p.signing.latency = undefined
      expect(row(p, K_A)).toMatchObject({ state: 'pairing', pairingId: OTHER })
      expect(row(p, K_A)?.vdcGrant).toBeUndefined()
    })

    it("this pairing's ten-minute rule does not mark another pairing's `pairing` record put under that key meanwhile", async () => {
      const OTHER = pairingIdOf(K_A, T0 + 5 * 60_000)
      const p = await aboutToSign(1)
      p.connections.records.delete(K_T)
      p.signing.fails = true
      await p.reconcile()
      p.clock.now += NOT_FINISHED_AFTER_MS
      await p.pairings.decide(OTHER, () => 'connected')
      // The rule is about to write "Not finished"; a new pairing of the same key records its agent there first.
      p.connections.beforeUpsert = async (id) => {
        const current = p.connections.records.get(K_A)
        if (id !== K_A || current?.state !== 'pairing' || current.pairingId !== ID || p.signing.asked < 2) return
        p.connections.records.set(K_A, { ...current, pairingId: OTHER, createdAt: new Date(p.clock.now).toISOString() })
      }
      await p.reconcile()
      p.connections.beforeUpsert = undefined
      expect(row(p, K_A)).toMatchObject({ state: 'pairing', pairingId: OTHER })
      expect(p.pairings.kept.get(OTHER)?.fact).toBe('connected')
      // The first pairing has no record left: it is given up.
      expect(p.pairings.kept.get(ID)?.fact).toBe('ended')
    })

    it("the rule ends the pairing it decided for: another pairing's record put under that key meanwhile is left alone", async () => {
      const OTHER = pairingIdOf(K_A, T0 + 5 * 60_000)
      for (const age of ['young', 'old'] as const) {
        const p = await aboutToSign(1)
        p.signing.fails = true
        await p.reconcile()
        p.clock.now += NOT_FINISHED_AFTER_MS
        await p.pairings.decide(OTHER, () => 'confirmed')
        // The rule is about to write "Not finished"; another pairing's leftover lands under the same key first.
        p.connections.beforeUpsert = async (id) => {
          const current = p.connections.records.get(K_A)
          if (id !== K_A || current?.state !== 'pairing' || p.signing.asked === 0) return
          p.connections.records.set(K_A, {
            ...current,
            state: 'notFinished',
            pairingId: OTHER,
            createdAt: new Date(age === 'young' ? p.clock.now : T0).toISOString(),
          })
        }
        await p.reconcile()
        p.connections.beforeUpsert = undefined
        expect([age, p.pairings.kept.get(OTHER)?.fact]).toEqual([age, 'confirmed'])
        // The pairing the rule decided for has no record left that could be a connected agent's: it is given up.
        expect([age, p.pairings.kept.get(ID)?.fact]).toEqual([age, 'ended'])
      }
    })

    it('ended by the owner, and the record is no longer `pairing` when the step to active writes: it is kept as it is', async () => {
      const p = await aboutToSign(10.5)
      expect(await actionsOf(p).remove(K_T)).toEqual({ ok: false, code: 'goneUnproven' })
      // Only the agent's record: nothing to take up first.
      p.connections.records.delete(K_T)
      // While the step to active asks, another writer revokes the record.
      p.pairings.beforeDecide = async () => {
        const current = p.connections.records.get(K_A)
        if (current?.state === 'pairing') p.connections.records.set(K_A, { ...current, state: 'revoked' })
      }
      await p.reconcile()
      p.pairings.beforeDecide = undefined
      expect(p.signing.asked).toBe(0)
      expect(row(p, K_A)?.state).toBe('revoked')
    })

    it('the step to active cannot write its decision: nothing is signed, the records after it are visited, and the next reconcile finishes it', async () => {
      const p = await aboutToSign(1)
      p.connections.records.delete(K_T)
      const other = 'did:key:z6MkOtherAgentWaitingForItsGrant'
      p.connections.records.set(other, {
        ...(row(p, K_A) as AgentConnection),
        id: other,
        agentDid: other,
        pairingId: undefined,
      })
      p.pairings.failNextDecide = true
      expect(await p.reconcile()).toEqual({ endsNotWritten: 0 })
      expect([row(p, K_A)?.state, row(p, other)?.state]).toEqual(['pairing', 'active'])
      expect(p.signing.asked).toBe(1)
      await p.reconcile()
      expect(row(p, K_A)?.state).toBe('active')
    })

    it('CONTROL: a record that became active meanwhile is not ended by the ten-minute rule', async () => {
      const p = await aboutToSign(1)
      p.signing.fails = true
      p.clock.now += NOT_FINISHED_AFTER_MS
      // The ten-minute rule is about to write "Not finished"; the record is made active just before it does.
      p.connections.beforeUpsert = async (id) => {
        const current = p.connections.records.get(K_A)
        if (id !== K_A || current?.state !== 'pairing' || p.signing.asked === 0) return
        p.connections.records.set(K_A, { ...current, state: 'active', vdcGrant: { signed: 'meanwhile' } })
      }
      await p.reconcile()
      p.connections.beforeUpsert = undefined
      expect(row(p, K_A)?.state).toBe('active')
      expect(p.pairings.kept.get(ID)?.fact).toBe('connected')
    })

    /**
     * The net under the exact orders above: Remove and two reconciles race with a random latency on every call of the
     * record store, the facts, the VTA and the signing. Calls to the VTA and the signing are slower than calls to the
     * store, as they are on a phone (0 to 59 turns against 0 to 4): with equal latencies the orders that need a
     * confirmation to land between a reconcile's listing and its decisions never come up. One run in three has a left
     * screen's check on its way as well. The seed is fixed, so a failure names its run.
     */
    it.each([
      ['one minute after the grant', 1],
      ['eleven minutes after the grant', 11],
    ])(
      'with random latencies, %s: the agent is never active after Remove answered anything but "not offered"',
      async (_when, minutes) => {
        // mulberry32: small, and the same on every machine.
        let seed = 0x5eed0000 + minutes
        const random = () => {
          seed = (seed + 0x6d2b79f5) | 0
          let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
          t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296
        }
        const wait = async () => {
          for (let turns = Math.floor(random() * 4); turns > 0; turns--) await tick()
        }
        const waitFar = async () => {
          for (let turns = Math.floor(random() * 60); turns > 0; turns--) await tick()
        }
        const seen = { ended: 0, notOffered: 0, noRecord: 0, activeWithEnded: 0 }
        for (let run = 0; run < 90; run++) {
          // The agent's record is there and about to get its grant; or only the waiting row is; or the waiting row
          // is there and a left screen's check of the entry is still on its way.
          let p: ReturnType<typeof phone>
          let lands: (() => Promise<void>) | undefined
          if (run % 3 === 2) {
            const held = await aCheckOnItsWay()
            held.p.clock.now = T0 + minutes * 60_000
            p = held.p
            lands = held.lands
          } else p = run % 3 ? await aboutToSign(minutes) : await leftAndFinished(minutes)
          const check = lands
          p.connections.onCall = wait
          p.pairings.beforeDecide = wait
          p.vta.latency = waitFar
          p.signing.latency = waitFar
          const acts = [
            ...(check
              ? [
                  async () => {
                    await waitFar()
                    await check()
                  },
                ]
              : []),
            async () => {
              // Pressed early or late: both sides of the race come up in one run.
              await (random() < 0.5 ? wait() : waitFar())
              return actionsOf(p).remove(K_T)
            },
            async () => void (await p.reconcile().catch(() => undefined)),
            async () => {
              await wait()
              await wait()
              await p.reconcile().catch(() => undefined)
            },
          ]
          // Started in a random order.
          const order = acts.map((_, i) => i).sort(() => random() - 0.5)
          const results = await Promise.all(order.map((i) => acts[i]()))
          const removed = results[order.indexOf(check ? 1 : 0)] as { ok: boolean; code?: string }
          p.connections.onCall = undefined
          p.pairings.beforeDecide = undefined
          p.vta.latency = undefined
          p.signing.latency = undefined
          await p.reconcile()
          const active = [...p.connections.records.values()].some((r) => r.state === 'active')
          const answer = removed.ok ? 'ok' : removed.code
          if (answer === 'notOffered') {
            seen.notOffered += 1
            // Not offered is an answer the owner can act on: the agent is connected (the state Revoke takes, with
            // its entry at the VTA), or whatever row is left can be removed.
            const left = [...p.connections.records.values()]
            const connected = left.filter((r) => r.state === 'active')
            if (connected.length > 0) {
              for (const r of connected) {
                expect([run, r.vdcGrant !== undefined]).toEqual([run, true])
                expect([run, p.vta.entries.some((e) => e.entry.subject === r.agentDid)]).toEqual([run, true])
              }
            } else {
              expect([run, left.length > 0]).toEqual([run, true])
              for (const r of left)
                expect([run, r.id, await actionsOf(p).remove(r.id)]).toEqual([run, r.id, { ok: true }])
            }
          } else if (answer === 'noRecord') seen.noRecord += 1
          else {
            seen.ended += 1
            // The owner was told it could not be shown gone (or that it went): the agent is not connected.
            expect([run, answer, active]).toEqual([run, answer, false])
            expect(p.pairings.kept.get(ID)?.fact).toBe('ended')
          }
          // And whenever the pairing reads as ended, nothing is active, whatever Remove answered: at once, and after
          // another reconcile ten minutes on.
          if (p.pairings.kept.get(ID)?.fact === 'ended') expect([run, 'ended', active]).toEqual([run, 'ended', false])
          p.clock.now += NOT_FINISHED_AFTER_MS
          await p.reconcile()
          const later = [...p.connections.records.values()].some((r) => r.state === 'active')
          if (later && p.pairings.kept.get(ID)?.fact === 'ended') seen.activeWithEnded += 1
          expect([run, 'active with the fact ended', seen.activeWithEnded]).toEqual([
            run,
            'active with the fact ended',
            0,
          ])
        }
        // The run is not one-sided: Remove both won and lost in it.
        expect(seen.ended).toBeGreaterThan(0)
        expect(seen.notOffered + seen.noRecord).toBeGreaterThan(0)
      }
    )

    /**
     * The order round 5 missed comes up only when a left screen's check lands between a reconcile's listing and its
     * decisions, which needs VTA calls slower than store calls and happens in about one run in fifty. So this cell
     * is that case alone, eleven minutes after the grant, often enough to meet it: a held check, a reconcile beside
     * it, and in every other run the owner's Remove.
     */
    it("with random latencies, a left screen's check and a reconcile beside it: never active with the pairing ended", async () => {
      let seed = 0x5eed1100
      const random = () => {
        seed = (seed + 0x6d2b79f5) | 0
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
      }
      const turns = (most: number) => async () => {
        for (let n = Math.floor(random() * most); n > 0; n--) await tick()
      }
      const wait = turns(4)
      const waitFar = turns(60)
      const seen = { connected: 0, notConnected: 0 }
      for (let run = 0; run < 600; run++) {
        const { p, lands } = await aCheckOnItsWay()
        p.clock.now = T0 + 11 * 60_000
        p.connections.onCall = wait
        p.pairings.beforeDecide = wait
        p.vta.latency = waitFar
        p.signing.latency = waitFar
        const acts: (() => Promise<unknown>)[] = [
          async () => {
            await waitFar()
            await lands()
          },
          async () => void (await p.reconcile().catch(() => undefined)),
        ]
        if (run % 2)
          acts.push(async () => {
            await (random() < 0.5 ? wait() : waitFar())
            return actionsOf(p).remove(K_T)
          })
        const order = acts.map((_, i) => i).sort(() => random() - 0.5)
        const results = await Promise.all(order.map((i) => acts[i]()))
        const removed = run % 2 ? (results[order.indexOf(2)] as { ok: boolean; code?: string }) : undefined
        p.connections.onCall = undefined
        p.pairings.beforeDecide = undefined
        p.vta.latency = undefined
        p.signing.latency = undefined
        await p.reconcile()
        for (const when of ['at once', 'ten minutes on']) {
          const active = [...p.connections.records.values()].some((r) => r.state === 'active')
          const fact = p.pairings.kept.get(ID)?.fact
          // Connected means the fact says so; ended means nothing is connected.
          if (active) expect([run, when, fact]).toEqual([run, when, 'connected'])
          if (fact === 'ended') expect([run, when, active]).toEqual([run, when, false])
          // Remove that answered anything but "not offered" or "no record" left nothing connected.
          if (removed && (removed.ok || (removed.code !== 'notOffered' && removed.code !== 'noRecord')))
            expect([run, when, removed.code ?? 'ok', active]).toEqual([run, when, removed.code ?? 'ok', false])
          if (when === 'at once') {
            if (active) seen.connected += 1
            else seen.notConnected += 1
            p.clock.now += NOT_FINISHED_AFTER_MS
            await p.reconcile()
          }
        }
      }
      // The run is not one-sided: the check both won and lost in it.
      expect(seen.connected).toBeGreaterThan(0)
      expect(seen.notConnected).toBeGreaterThan(0)
    })

    it('ended by the owner while its record is younger than ten minutes: the step to active itself writes "Not finished"', async () => {
      // The agent confirmed nine and a half minutes after the grant; its record is one minute old at ten and a half.
      const p = await aboutToSign(10.5)
      expect(Date.parse(row(p, K_A)?.createdAt as string)).toBeGreaterThan(T0 + 9 * 60_000)
      expect(await actionsOf(p).remove(K_T)).toEqual({ ok: false, code: 'goneUnproven' })
      await p.reconcile()
      expect(p.signing.asked).toBe(0)
      expect(row(p, K_A)?.state).toBe('notFinished')
    })
  })

  it('a row kept before rows carried their pairing keeps its identity when it is renamed', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release()
    // As an earlier build wrote it: the pairing it keeps, and no identity of its own.
    await p.connections.update(K_T, (r) => {
      const { pairingId: _none, ...older } = r
      return older
    })
    p.vta.swap()
    p.clock.now += NOT_FINISHED_AFTER_MS
    await p.reconcile()
    expect(row(p, K_A)).toMatchObject({ state: 'notFinished', pairingId: ID })
  })

  it('what was decided is kept a day, and longer while any row or record of the pairing is there', async () => {
    const { p, lands } = await aCheckOnItsWay()
    await actionsOf(p).remove(K_T)
    await lands()
    expect(states(p)).toEqual(['K_a: notFinished'])
    // Well past a day, with the row still there: kept.
    p.clock.now += 3 * PAIRING_FACT_KEPT_MS
    p.vta.reachable = false
    await p.reconcile()
    expect(p.pairings.kept.get(ID)?.fact).toBe('ended')
    // The row goes: inside a day of that the fact would be kept; it is already older, so it goes at the next pass.
    p.connections.records.clear()
    await p.reconcile()
    expect(p.pairings.kept.has(ID)).toBe(false)
    // CONTROL: a fact less than a day old with no row is kept.
    const c = await aCheckOnItsWay()
    await actionsOf(c.p).remove(K_T)
    c.p.connections.records.clear()
    c.p.clock.now += PAIRING_FACT_KEPT_MS - 2 * 60_000
    await c.p.reconcile()
    expect(c.p.pairings.kept.get(ID)?.fact).toBe('ended')
  })

  it('every row and record of a pairing carries its identity: waiting, renamed, ended, connected', async () => {
    const waiting = phone()
    const d = await waiting.screenToWaiting()
    expect(row(waiting, K_T)?.pairingId).toBe(ID)
    waiting.vta.swap()
    waiting.vta.register()
    await d.poll()
    await d.settled()
    expect(row(waiting, K_A)).toMatchObject({ state: 'active', pairingId: ID })
    const renamed = phone()
    ;(await renamed.screenToWaiting()).release()
    renamed.vta.swap()
    renamed.clock.now += NOT_FINISHED_AFTER_MS
    await renamed.reconcile()
    expect(row(renamed, K_A)).toMatchObject({ state: 'notFinished', pairingId: ID })
    const cancelled = phone()
    await (await cancelled.screenToWaiting()).cancel()
    expect(row(cancelled, K_T)?.pairingId).toBe(ID)
  })
})

describe('a "Not finished" row already under the key the entry moved to', () => {
  const leftoverUnder = (p: ReturnType<typeof phone>, id: string): AgentConnection => {
    // An earlier pairing's row: another pairing, with its own identity.
    const record = {
      ...(row(p, K_T) as AgentConnection),
      id,
      agentDid: id,
      name: 'An earlier try',
      pairingId: pairingIdOf(OTHER, T0 - 60 * 60_000),
    }
    delete record.pairingInFlight
    return record
  }

  it('a pairing that confirms under that key is recorded as connected over it', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    await p.connections.put(leftoverUnder(p, K_A))
    p.vta.swap()
    p.vta.register()
    expect((await d.poll()).phase).toBe('confirmed')
    expect(await d.settled()).toEqual({ state: 'active' })
    expect([...p.connections.records.keys()]).toEqual([K_A])
    expect(row(p, K_A)).toMatchObject({ state: 'active', name: 'Notes helper' })
  })

  it('a row of this same pairing is already there (a stop before the first row was dropped): the first row goes', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release()
    p.vta.swap()
    p.clock.now += NOT_FINISHED_AFTER_MS
    // The row was renamed, and the app stopped before the row under the first key was dropped.
    p.connections.beforeNextRemove = () => {
      throw new Error('the app stopped here')
    }
    await p.reconcile().catch(() => undefined)
    expect([...p.connections.records.keys()].sort()).toEqual([K_A, K_T].sort())
    const named = row(p, K_A)
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([K_A])
    expect(row(p, K_A)).toEqual(named)
  })

  it('the naming step writes nothing over it and keeps the row it could not move', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release()
    const earlier = leftoverUnder(p, K_A)
    await p.connections.put(earlier)
    p.vta.swap()
    p.clock.now += NOT_FINISHED_AFTER_MS
    await p.reconcile()
    expect([...p.connections.records.keys()].sort()).toEqual([K_A, K_T].sort())
    expect(row(p, K_A)).toEqual(earlier)
  })
})

describe('a waiting row that could not be written is tried again', () => {
  const grantWithAFailedRow = async (p: ReturnType<typeof phone>) => {
    const d = await p.driver()
    await d.start(choice())
    await d.scan(link())
    p.connections.failNextUpsert = true
    await d.approve()
    await expect(d.settled()).rejects.toThrow('the record could not be written')
    expect(p.connections.records.size).toBe(0)
    return d
  }

  it('at the next check of the entry, while the screen stays', async () => {
    const p = phone()
    const d = await grantWithAFailedRow(p)
    expect((await d.poll()).phase).toBe('awaitingEnrolment')
    expect(await d.settled()).toEqual({ state: 'waiting', subject: K_T })
    expect(readEnrolmentSnapshot(row(p, K_T)?.pairingInFlight)?.subject).toBe(K_T)
  })

  it('and when the screen goes: the row is there for the reconcile, which finishes the pairing', async () => {
    const p = phone()
    const d = await grantWithAFailedRow(p)
    d.release()
    await d.settled()
    expect([...p.connections.records.keys()]).toEqual([K_T])
    expect(p.live.size).toBe(0)
    p.vta.swap()
    p.vta.register()
    await p.reconcile()
    expect(row(p, K_A)).toMatchObject({ state: 'active' })
  })

  it('but not once the pairing has ended: a cancelled pairing leaves no waiting row behind when the screen goes', async () => {
    const p = phone()
    const d = await grantWithAFailedRow(p)
    expect((await d.cancel()).phase).toBe('cancelled')
    await d.settled()
    const ended = row(p, K_T)
    expect(readEnrolmentSnapshot(ended?.pairingInFlight)).toBeUndefined()
    d.release()
    await d.settled()
    expect(row(p, K_T)).toEqual(ended)
  })

  it('CONTROL: a row that was written is not written again at each check', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    const written = row(p, K_T)
    let writes = 0
    p.connections.beforeUpsert = async () => void writes++
    await d.poll()
    await d.poll()
    await d.settled()
    expect(writes).toBe(0)
    expect(row(p, K_T)).toEqual(written)
  })
})

describe("the ten minutes are this phone's clock's", () => {
  it('a clock now behind the grant decides nothing: not confirmed, not named, the row as it was', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release()
    p.vta.swap()
    p.vta.register()
    const before = row(p, K_T)
    p.clock.now = T0 - 60 * 60_000
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([K_T])
    expect(row(p, K_T)).toEqual(before)
    // CONTROL: the clock right again, the same reconcile finishes it.
    p.clock.now = T0 + 1
    await p.reconcile()
    expect(row(p, K_A)).toMatchObject({ state: 'active' })
  })

  it('the time is read for each row: a row reached after its ten minutes is not confirmed', async () => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release()
    // A second waiting pairing, for another key, granted at the same time.
    const second = JSON.parse(JSON.stringify(row(p, K_T)).split(K_T).join(OTHER)) as AgentConnection
    await p.connections.put(second)
    expect(readEnrolmentSnapshot(second.pairingInFlight)?.subject).toBe(OTHER)
    // The first row's check takes the reconcile past the ten minutes.
    p.vta.onFind = () => {
      p.vta.onFind = undefined
      p.clock.now = T0 + NOT_FINISHED_AFTER_MS
    }
    await p.reconcile()
    // Only the first was checked as a waiting pairing; the second was past its time when its turn came.
    expect(p.vta.asked).toEqual([K_T])
  })
})

describe('only a waiting pairing under its own key is taken up or named', () => {
  it.each([
    ['inside the ten minutes', 0],
    ['past them', NOT_FINISHED_AFTER_MS],
  ])('a row whose snapshot names another key than the row, %s: left as it is', async (_when, later) => {
    const p = phone()
    const d = await p.screenToWaiting()
    d.release()
    const misplaced = { ...(row(p, K_T) as AgentConnection), id: OTHER, agentDid: OTHER }
    p.connections.records.delete(K_T)
    await p.connections.put(misplaced)
    p.vta.swap()
    p.vta.register()
    p.clock.now += later
    await p.reconcile()
    expect([...p.connections.records.keys()]).toEqual([OTHER])
    expect(row(p, OTHER)).toEqual(misplaced)
  })

  it.each(['pairing', 'active', 'revoking', 'revoked', 'expired'] as const)(
    'a row in the state %s that still carries a snapshot is not a waiting pairing: left as it is',
    async (state) => {
      const p = phone()
      const d = await p.screenToWaiting()
      d.release()
      await p.connections.update(K_T, (r) => ({ ...r, state, vdcGrant: { kept: true } }))
      const before = row(p, K_T)
      p.vta.swap()
      p.vta.register()
      await p.reconcile()
      expect([...p.connections.records.keys()]).toEqual([K_T])
      expect(row(p, K_T)).toEqual(before)
    }
  )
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
      await expect(p.reconcile()).resolves.toEqual({ endsNotWritten: 0 })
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
