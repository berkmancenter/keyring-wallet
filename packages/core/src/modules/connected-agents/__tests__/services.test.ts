import { taskDigestMultibase } from '@bifold/trust-tasks'
import type { Agent } from '@credo-ts/core'

import { memoryGenericRecords } from '../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { VTA_TASK } from '../../trust-tasks/module/VtaClient'
import { AgentActions } from '../actions'
import { setAgentConnectEnabled } from '../agentConnectFlag'
import { accessEntryReader } from '../carriage'
import { INTRODUCTION_LOG_PREFIX, type IntroduceInput } from '../chat/introduce'
import { isAgentRoomsEnabled, setAgentRoomsEnabled } from '../agentRoomsFlag'
import { GIVEN_STATUS_FILTERS, isFilteredQuery } from '../credentials/reconcile'
import { AgentConnectDriver } from '../driver'
import { ACL_UPDATE_03, KeepConnectedIntentStore } from '../keepConnected'
import type { HcpApprovalSource } from '../hcp/approvals'
import { setHcpEnabled } from '../hcp/hcpFlag'
import { hcpPorts } from '../hcp/hooks'
import { adoptListedHcpGrants, HCP_LISTED_EVERY_MS } from '../hcp/listedGrants'
import { reconcileHcpApprovals } from '../hcp/reconcile'
import { readAgentEntries } from '../entryRead'
import { MEMORY_LIST_TASK } from '../memories'
import { NOT_FINISHED_AFTER_MS } from '../pairing'
import { pairingIdOf } from '../pairingFacts'
import { revokeAgentConnection, type RevokeVta } from '../revoke'
import { addAgentToRoom } from '../rooms/addToRoom'
import { KeyedRoomAddIntentStore, ROOM_ADD_RECORD_TYPE } from '../rooms/roomIntent'
import {
  CONTEXT_SWEEP_EVERY_MS,
  PAIRING_LOG_PREFIX,
  RECONCILE_LOG_PREFIX,
  administratorSigner,
  connectedAgentsServices,
  personaKeyIdFrom,
  revokeEntryPort,
  vtaPorts,
  type VtaSession,
} from '../services'
import { AgentConnectionStore } from '../store'
import { agentRecord, answeredIntroduction, FIXTURE_NOW } from '../testing/fixtures'
import { reissueDueGrants } from '../vdcReissue'
import type { VdcSignPort } from '../vdc'

jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))

// The reconcile's steps that are plain functions, recorded in the order they run and failed on demand; each otherwise
// runs as it is.
const mockSteps: string[] = []
const mockFailing = new Set<string>()
function mockStep<A extends unknown[], R>(name: string, actual: (...args: A) => Promise<R>) {
  return jest.fn(async (...args: A) => {
    mockSteps.push(name)
    if (mockFailing.has(name)) throw new Error(`${name} failed`)
    return actual(...args)
  })
}
jest.mock('../revoke', () => {
  const actual = jest.requireActual('../revoke')
  return { ...actual, reconcileAgents: mockStep('reconcileAgents', actual.reconcileAgents) }
})
jest.mock('../hcp/reconcile', () => {
  const actual = jest.requireActual('../hcp/reconcile')
  return { ...actual, reconcileHcpApprovals: mockStep('reconcileHcpApprovals', actual.reconcileHcpApprovals) }
})
jest.mock('../hcp/listedGrants', () => {
  const actual = jest.requireActual('../hcp/listedGrants')
  return { ...actual, adoptListedHcpGrants: mockStep('adoptListedHcpGrants', actual.adoptListedHcpGrants) }
})
jest.mock('../entryRead', () => {
  const actual = jest.requireActual('../entryRead')
  return { ...actual, readAgentEntries: mockStep('readAgentEntries', actual.readAgentEntries) }
})
jest.mock('../keepConnected', () => {
  const actual = jest.requireActual('../keepConnected')
  return { ...actual, settleKeepConnected: mockStep('settleKeepConnected', actual.settleKeepConnected) }
})
jest.mock('../agentContextSweep', () => {
  const actual = jest.requireActual('../agentContextSweep')
  return { ...actual, sweepAgentContexts: mockStep('sweepAgentContexts', actual.sweepAgentContexts) }
})
jest.mock('../vdcReissue', () => {
  const actual = jest.requireActual('../vdcReissue')
  return { ...actual, reissueDueGrants: mockStep('reissueDueGrants', actual.reissueDueGrants) }
})
jest.mock('../rooms/addToRoom', () => {
  const actual = jest.requireActual('../rooms/addToRoom')
  return {
    ...actual,
    settleRoomAdds: mockStep('settleRoomAdds', actual.settleRoomAdds),
    // Recorded, not counted as a reconcile step: the ports the room add is given are read back below.
    addAgentToRoom: jest.fn(actual.addAgentToRoom),
  }
})
jest.mock('../../trust-tasks/documentProof', () => ({
  signDocumentProof: jest.fn(async (_agent: unknown, doc: Record<string, unknown>, did: string, opts: unknown) => ({
    ...doc,
    proof: { by: did, opts },
  })),
  verifyDocumentProof: jest.fn(async () => true),
}))

const VTA = 'did:webvh:vta.example:owner'

// P1's service steps run only with its switch on (the final review of backlog 3's fb track): on here, off in the
// case that says so.
beforeEach(() => {
  setAgentConnectEnabled(true)
  setAgentRoomsEnabled(true)
})
afterEach(() => {
  setAgentRoomsEnabled(false)
  setAgentConnectEnabled(false)
})

const mockReadAgentEntries = readAgentEntries as jest.MockedFunction<typeof readAgentEntries>
const mockReconcileHcpApprovals = reconcileHcpApprovals as jest.MockedFunction<typeof reconcileHcpApprovals>
const mockAdoptListedHcpGrants = adoptListedHcpGrants as jest.MockedFunction<typeof adoptListedHcpGrants>

const fakeApprovalSource = (): HcpApprovalSource => ({
  list: () => [],
  subscribe: () => () => undefined,
  decide: async () => undefined,
})

type Answer = (...args: unknown[]) => unknown

function fakeSession(managerDid?: string, answers: Record<string, Answer> = {}) {
  const calls: { vtaDid: string; method: string; args: unknown[] }[] = []
  const client = new Proxy(
    {},
    {
      get:
        (_t, method: string) =>
        async (...args: unknown[]) => {
          calls.push({ vtaDid: '', method, args })
          if (answers[method]) return answers[method](...args)
          if (method === 'listContexts') return [{ id: 'keyring-memory-educat1on', name: 'Education' }, { id: 'vta' }]
          if (method === 'findAgentEntries') return { complete: true, matches: [] }
          if (method === 'listAcl') return []
          return {}
        },
    }
  )
  const session: VtaSession = {
    async withAgentSession(_agent, vtaDid, use) {
      const out = await use(client as never)
      calls[calls.length - 1].vtaDid = vtaDid
      return out
    },
    getState: () => ({ managerDid }),
  }
  return { session, calls }
}

const agent = () =>
  ({
    genericRecords: memoryGenericRecords(),
    kms: { randomBytes: ({ length }: { length: number }) => new Uint8Array(length).fill(7) },
  }) as unknown as Agent

describe('vtaPorts: every call on a signed-in session to the administered VTA', () => {
  it('routes the access, signing and memory calls through withAgentSession for that VTA', async () => {
    const { session, calls } = fakeSession('did:peer:2.admin')
    const ports = vtaPorts(agent(), VTA, session)
    await ports.access.grantApplication({ subject: 'did:key:z', contexts: [], capabilities: [], purposes: [] })
    await ports.access.findAgentEntries({ subject: 'did:key:z' })
    await ports.vdcSign.task('t', {})
    await ports.memory.whoAmI()
    expect(calls.map((c) => `${c.method}@${c.vtaDid}`)).toEqual([
      `grantApplication@${VTA}`,
      `findAgentEntries@${VTA}`,
      `task@${VTA}`,
      `whoAmI@${VTA}`,
    ])
  })

  // The pairing finds a moved entry only through this (plan §3.2 step 10): the port must offer the whole-list read,
  // on the same session, and hand back what the client listed, its completeness included.
  it("offers the pairing's whole-list read, routed to the client's listAgentEntries", async () => {
    const listing = { complete: false, matches: [{ entry: { subject: 'did:key:z', role: 'application' } }] }
    const { session, calls } = fakeSession('did:peer:2.admin', { listAgentEntries: () => listing })
    const ports = vtaPorts(agent(), VTA, session)
    expect(typeof ports.access.listAgentEntries).toBe('function')
    expect(await ports.access.listAgentEntries?.()).toEqual(listing)
    expect(calls.map((c) => `${c.method}@${c.vtaDid}`)).toEqual([`listAgentEntries@${VTA}`])
    // And through the reader the pairing machine is given: reachable, with that listing's own word on completeness.
    expect(await accessEntryReader(ports.access).all?.()).toMatchObject({ reachable: true, complete: false })
  })

  it("writes the listed keys (#1174): hands the change's keys to VtaClient as given", async () => {
    const { session, calls } = fakeSession('did:peer:2.admin')
    const ports = vtaPorts(agent(), VTA, session)
    const change = { subject: 'did:key:z', capabilities: ['room-present'], keys: ['did:webvh:p#key-0'] }
    await ports.access.narrowOrWidenCapabilities(change)
    expect(calls.map((c) => [c.method, c.args])).toEqual([['narrowOrWidenCapabilities', [change]]])
  })
})

describe('step 7.31 part 3: "Add a memory", Edit and Delete reach VtaClient\'s own 0.3 calls on this VTA', () => {
  it("a new key is user/note- and 10 base32 from the wallet's generator; the put and the delete go to that VTA", async () => {
    const { session, calls } = fakeSession('did:peer:2.admin', {
      memoryPut: () => ({ version: 5 }),
      memoryDelete: () => ({ existed: true }),
    })
    const services = connectedAgentsServices(agent(), VTA, session, async () => [])
    const key = services.newMemoryNoteKey?.()
    // The fake generator fills every byte with 7: 'h' in lowercase base32.
    expect(key).toBe('user/note-hhhhhhhhhh')
    expect(
      await services.saveMemoryItem?.({
        contextId: 'keyring-memory-educat1on',
        key: key as string,
        text: ' Bus on Tuesdays ',
        expectedVersion: 0,
      })
    ).toEqual({ ok: true, version: 5 })
    expect(await services.deleteMemoryItem?.({ contextId: 'keyring-memory-educat1on', key: 'user/diet' })).toEqual({
      ok: true,
    })
    expect(calls.map((c) => [c.method, c.vtaDid, c.args])).toEqual([
      [
        'memoryPut',
        VTA,
        [
          {
            contextId: 'keyring-memory-educat1on',
            key: 'user/note-hhhhhhhhhh',
            value: 'Bus on Tuesdays',
            expectedVersion: 0,
          },
        ],
      ],
      ['memoryDelete', VTA, [{ contextId: 'keyring-memory-educat1on', key: 'user/diet' }]],
    ])
  })

  it('CONTROL: a key not of the note shape is never put, and a credential/ key never deleted', async () => {
    const { session, calls } = fakeSession('did:peer:2.admin')
    const services = connectedAgentsServices(agent(), VTA, session, async () => [])
    expect(
      await services.saveMemoryItem?.({ contextId: 'm', key: 'user/diet', text: 'x', expectedVersion: 3 })
    ).toEqual({ ok: false, reason: 'invalid' })
    expect(await services.deleteMemoryItem?.({ contextId: 'm', key: 'credential/urn%3Auuid%3A1' })).toEqual({
      ok: false,
      reason: 'invalid',
    })
    expect(calls).toEqual([])
  })
})

describe('connectedAgentsServices', () => {
  it("names memories by their context's name, never a context with none", async () => {
    const { session } = fakeSession('did:peer:2.admin')
    const services = connectedAgentsServices(agent(), VTA, session, async () => [])
    expect(await services.memoryNames()).toEqual({ 'keyring-memory-educat1on': 'Education' })
  })

  it('"Your memories" lists the unnamed memory the names leave out, never by its id (§3.19)', async () => {
    const { session } = fakeSession('did:peer:2.admin', {
      listContexts: () => [
        { id: 'keyring-memory-educat1on', name: 'Education' },
        { id: 'keyring-memory-n0nameyet' },
        { id: 'keyring-memory-asitsid00', name: 'keyring-memory-asitsid00' },
        { id: 'vta' },
      ],
    })
    const services = connectedAgentsServices(agent(), VTA, session, async () => [])
    expect(await services.listedMemories?.()).toEqual([
      { id: 'keyring-memory-educat1on', name: 'Education' },
      { id: 'keyring-memory-asitsid00' },
      { id: 'keyring-memory-n0nameyet' },
    ])
    // Control: the picker over the same session still offers named memories only.
    expect((await services.pickerMemories()).map((m) => m.id)).toEqual([
      'keyring-memory-educat1on',
      'keyring-memory-asitsid00',
    ])
  })

  it('"Your memories" lists a D68 agent\'s own memory; CONTROL: not a context an agent can only read', async () => {
    const { session } = fakeSession('did:peer:2.admin', {
      listContexts: () => [
        { id: 'keyring-memory-educat1on', name: 'Education' },
        { id: 'keyring-agent-tut0rmem00', name: "Tutor's memory" },
        { id: 'keyring-agent-chat0nly00', name: 'Notes helper' },
      ],
    })
    const a = agent()
    const store = new AgentConnectionStore(a)
    await store.put(
      agentRecord({
        id: 'did:key:z6MkTutor',
        agentDid: 'did:key:z6MkTutor',
        memoryContexts: ['keyring-agent-tut0rmem00'],
      })
    )
    await store.put(
      agentRecord({
        id: 'did:key:z6MkChat',
        agentDid: 'did:key:z6MkChat',
        memoryContexts: [],
      })
    )
    const services = connectedAgentsServices(a, VTA, session, async () => [])
    expect(await services.listedMemories?.()).toEqual([
      { id: 'keyring-memory-educat1on', name: 'Education' },
      { id: 'keyring-agent-tut0rmem00', name: "Tutor's memory" },
    ])
  })

  // The pairing's driver is given the actions' own Remove for an entry that came back differing from the grant: the
  // port is there, and it is that Remove (found by the id it is asked for), not a stand-in.
  it("gives the pairing's driver the actions' Remove, for a changed entry to be removed at once", async () => {
    const { session } = fakeSession('did:peer:2.admin')
    const create = jest.spyOn(AgentConnectDriver, 'create')
    const remove = jest.spyOn(AgentActions.prototype, 'remove').mockResolvedValue({ ok: true })
    try {
      const services = connectedAgentsServices(agent(), VTA, session, async () => [])
      await services.driver(() => undefined)
      const ports = create.mock.calls[0][0]
      expect(typeof ports.removeLeftover).toBe('function')
      expect(await ports.removeLeftover?.('did:key:zChanged')).toEqual({ ok: true })
      expect(remove.mock.calls).toEqual([['did:key:zChanged']])
    } finally {
      create.mockRestore()
      remove.mockRestore()
    }
  })

  it('keeps the count of the last opening per agent and memory', async () => {
    const { session } = fakeSession('did:peer:2.admin')
    const services = connectedAgentsServices(agent(), VTA, session, async () => [])
    expect(await services.lastCount('a', 'm')).toBeUndefined()
    await services.saveCount('a', 'm', 12)
    await services.saveCount('a', 'm', 15)
    expect(await services.lastCount('a', 'm')).toBe(15)
    expect(await services.lastCount('b', 'm')).toBeUndefined()
  })

  it("offers only this VTA's personas, named by their label", async () => {
    const { session } = fakeSession('did:peer:2.admin')
    const services = connectedAgentsServices(agent(), VTA, session, async () => [
      { did: 'did:p:1', vtaDid: VTA, label: 'Ada at work' },
      { did: 'did:p:2', vtaDid: 'did:webvh:other', label: 'Elsewhere' },
      { did: 'did:p:3', label: 'No VTA named' },
    ])
    expect(await services.personas()).toEqual([
      { did: 'did:p:1', name: 'Ada at work' },
      { did: 'did:p:3', name: 'No VTA named' },
    ])
  })

  it('reconcile also sweeps unfinished pairings 10 minutes old that the VTA no longer lists (§3.10)', async () => {
    const { session } = fakeSession('did:peer:2.admin') // its VTA lists no entry
    const a = agent()
    const store = new AgentConnectionStore(a)
    const at = (msAgo: number) => new Date(FIXTURE_NOW - msAgo).toISOString()
    await store.put(
      agentRecord({
        id: 'did:key:z6MkOld',
        agentDid: 'did:key:z6MkOld',
        state: 'notFinished',
        createdAt: at(NOT_FINISHED_AFTER_MS),
        // Asked by its key alone, an empty listing proves it gone only once its recorded expiry has passed.
        expiresAt: at(1),
      })
    )
    await store.put(
      agentRecord({ id: 'did:key:z6MkYoung', agentDid: 'did:key:z6MkYoung', state: 'notFinished', createdAt: at(1000) })
    )
    const services = connectedAgentsServices(
      a,
      VTA,
      session,
      async () => [],
      () => FIXTURE_NOW
    )
    await services.reconcile()
    expect((await store.list()).map((r) => r.id)).toEqual(['did:key:z6MkYoung'])
  })

  it('a driver is made over these services, idle until started', async () => {
    const { session } = fakeSession('did:peer:2.admin')
    const services = connectedAgentsServices(agent(), VTA, session, async () => [])
    expect((await services.driver(() => undefined)).state.phase).toBe('idle')
  })
})

describe('the reconcile (§3.4, §3.9, §3.10)', () => {
  let pairing: jest.SpyInstance
  let sweep: jest.SpyInstance
  beforeEach(() => {
    mockSteps.length = 0
    mockFailing.clear()
    const reconcilePairing = AgentConnectDriver.prototype.reconcilePairing
    pairing = jest.spyOn(AgentConnectDriver.prototype, 'reconcilePairing').mockImplementation(async function (
      this: AgentConnectDriver
    ) {
      mockSteps.push('reconcilePairing')
      if (mockFailing.has('reconcilePairing')) throw new Error('reconcilePairing failed')
      return reconcilePairing.call(this)
    })
    const sweepNotFinished = AgentActions.prototype.sweepNotFinished
    sweep = jest.spyOn(AgentActions.prototype, 'sweepNotFinished').mockImplementation(async function (
      this: AgentActions
    ) {
      mockSteps.push('sweepNotFinished')
      if (mockFailing.has('sweepNotFinished')) throw new Error('sweepNotFinished failed')
      return sweepNotFinished.call(this)
    })
  })
  afterEach(() => {
    pairing.mockRestore()
    sweep.mockRestore()
  })

  const ORDER = [
    'reconcilePairing',
    'reconcileAgents',
    'sweepNotFinished',
    'sweepAgentContexts',
    'settleKeepConnected',
    'readAgentEntries',
    'reissueDueGrants',
  ]
  const HCP_ORDER = [ORDER[0], ORDER[1], 'reconcileHcpApprovals', 'adoptListedHcpGrants', ...ORDER.slice(2)]

  it('runs the pairing, the revoke reconcile, the sweep, the Keep it connected settle, the entry reads and the VDC re-issue, in that order', async () => {
    const { session } = fakeSession('did:peer:2.admin')
    await connectedAgentsServices(agent(), VTA, session, async () => []).reconcile()
    expect(mockSteps).toEqual(ORDER)
  })

  it('one step failing still runs the rest, and the reconcile itself does not fail', async () => {
    // control: awaiting each step without `step`'s catch makes this fail (the reconcile rejects at the first step).
    for (const failing of ORDER) {
      mockSteps.length = 0
      mockFailing.clear()
      mockFailing.add(failing)
      const { session } = fakeSession('did:peer:2.admin')
      await expect(connectedAgentsServices(agent(), VTA, session, async () => []).reconcile()).resolves.toBeUndefined()
      expect(mockSteps).toEqual(ORDER)
    }
  })

  it("with the chat's control bound, settles room adds as its own step, right after reconcileAgents (fb-P1c)", async () => {
    const { session } = fakeSession('did:peer:2.admin')
    let now = FIXTURE_NOW
    const services = connectedAgentsServices(
      agent(),
      VTA,
      session,
      async () => [],
      () => now
    )
    const unbind = services.bindControl!({ sendRoomOffer: jest.fn(), sendVdcGrant: jest.fn() } as never)
    await services.reconcile()
    expect(mockSteps).toEqual([ORDER[0], ORDER[1], 'settleRoomAdds', ...ORDER.slice(2)])
    // control: unbound, the step is not run (the intents wait for a reconcile with the control).
    mockSteps.length = 0
    unbind()
    // Past the sweep's own wait, so this reconcile runs every other step.
    now += CONTEXT_SWEEP_EVERY_MS
    await services.reconcile()
    expect(mockSteps).toEqual(ORDER)
  })

  it("sends each re-issued grant through the chat's control, the vdc repair's last step (fb-P1c)", async () => {
    // The VTA still lists the agent's entry: with none, the reconcile would mark it "Access ended" (12-05).
    const listed = { entry: { subject: 'did:key:z6MkA', role: 'application' }, deviceId: agentRecord().deviceId }
    const vta = { matches: [listed] }
    const { session } = fakeSession('did:peer:2.admin', {
      findAgentEntries: () => ({ complete: true, matches: vta.matches }),
    })
    const a = agent()
    // The re-issued agent has taken its introduction: a grant send asks that first (IN-1230).
    await new AgentConnectionStore(a).put(agentRecord({ id: 'did:key:z6MkA', ...answeredIntroduction() }))
    const services = connectedAgentsServices(
      a,
      VTA,
      session,
      async () => [],
      () => FIXTURE_NOW
    )
    const sendVdcGrant = jest.fn(async () => ({ result: 'sent' }))
    services.bindControl!({ sendRoomOffer: jest.fn(), sendVdcGrant } as never)
    ;(reissueDueGrants as jest.Mock).mockImplementationOnce(async () => ({ reissued: ['did:key:z6MkA'], failed: [] }))
    await services.reconcile()
    expect(sendVdcGrant).toHaveBeenCalledWith('did:key:z6MkA')
    // control: with nothing re-issued, nothing is sent.
    sendVdcGrant.mockClear()
    await services.reconcile()
    expect(sendVdcGrant).not.toHaveBeenCalled()
    // 12-05: once a full listing no longer shows the entry, the agent is marked "Access ended", and a grant re-issued
    // for it is not sent.
    vta.matches = []
    ;(reissueDueGrants as jest.Mock).mockImplementationOnce(async () => ({ reissued: ['did:key:z6MkA'], failed: [] }))
    await services.reconcile()
    expect(await new AgentConnectionStore(a).get('did:key:z6MkA')).toHaveProperty('entryGoneAt')
    expect(sendVdcGrant).not.toHaveBeenCalled()
  })

  it("runs the control's repair, resendPending, in the reconcile once a control is bound (fb-P1e)", async () => {
    const { session } = fakeSession('did:peer:2.admin')
    const services = connectedAgentsServices(agent(), VTA, session, async () => [])
    const resendPending = jest.fn(async () => ({ sent: [], pending: [], dropped: [] }))
    const unbind = services.bindControl!({ sendRoomOffer: jest.fn(), sendVdcGrant: jest.fn(), resendPending } as never)
    await services.reconcile()
    expect(resendPending).toHaveBeenCalledTimes(1)
    // control: unbound, the reconcile does not ask it.
    unbind()
    await services.reconcile()
    expect(resendPending).toHaveBeenCalledTimes(1)
  })

  it('with the P1 switch off: no room add, no Answers other people change, no settle and no settings sync', async () => {
    setAgentRoomsEnabled(false)
    const { session } = fakeSession('did:peer:2.admin')
    const a = agent()
    await new AgentConnectionStore(a).put(agentRecord({ answersOthers: true }))
    const services = connectedAgentsServices(
      a,
      VTA,
      session,
      async () => [],
      () => FIXTURE_NOW
    )
    const sendSettings = jest.fn(async () => ({ result: 'sent' }))
    const resendPending = jest.fn(async () => ({ sent: [], pending: [], dropped: [] }))
    services.bindControl!({ sendSettings, resendPending, intentFor: jest.fn(async () => undefined) } as never)
    mockSteps.length = 0
    await services.reconcile()
    expect(mockSteps).not.toContain('settleRoomAdds')
    expect(sendSettings).not.toHaveBeenCalled()
    // The control's own repair is not P1's, and still runs.
    expect(resendPending).toHaveBeenCalled()
    expect(await services.actions.setAnswersOthers!(agentRecord().id, false)).toEqual({ ok: false, code: 'notOffered' })
    const input = { agentId: agentRecord().id, room: { roomId: 'r', tier: 'open' as const }, actingAs: 'did:webvh:p' }
    expect(await services.rooms!.add(input)).toEqual({ ok: false, code: 'notOffered' })
    // control: switched on, the sync sends the stored On.
    setAgentRoomsEnabled(true)
    await services.reconcile()
    expect(sendSettings).toHaveBeenCalledWith(agentRecord().id, { locale: 'en' })
  })

  describe('settings name the memories (settings 1.0 memories, the plugin recall)', () => {
    const EDU = 'keyring-memory-educat1on'
    const HEALTH = 'keyring-memory-hea1thcar'
    const setupWith = async (told: unknown) => {
      const { session } = fakeSession('did:peer:2.admin')
      const a = agent()
      const record = agentRecord({ memoryContexts: [EDU, HEALTH] })
      await new AgentConnectionStore(a).put(record)
      const services = connectedAgentsServices(
        a,
        VTA,
        session,
        async () => [],
        () => FIXTURE_NOW
      )
      const sendSettings = jest.fn(async () => ({ result: 'sent' }))
      const intentFor = jest.fn(async () =>
        told === undefined
          ? undefined
          : { payload: { answersOthers: record.answersOthers, locale: 'en', handle: record.handle, memories: told } }
      )
      services.bindControl!({ sendSettings, intentFor } as never)
      await new Promise((r) => setTimeout(r, 10))
      sendSettings.mockClear()
      return { services, record, sendSettings }
    }

    it('after a memory action, settings go when the memories differ from what the agent was last told', async () => {
      const t = await setupWith([EDU])
      // The VTA lists no entry, so the action itself fails; the memories on the record still differ from the told.
      await t.services.actions.narrow(t.record.id, HEALTH)
      await new Promise((r) => setTimeout(r, 10))
      expect(t.sendSettings).toHaveBeenCalledWith(t.record.id, { locale: 'en' })
    })

    it('CONTROL: after a memory action that leaves the memories as told, nothing is sent', async () => {
      const t = await setupWith([EDU, HEALTH])
      await t.services.actions.narrow(t.record.id, HEALTH)
      await t.services.actions.widen(t.record.id, 'keyring-memory-n3wmemory')
      await new Promise((r) => setTimeout(r, 10))
      expect(t.sendSettings).not.toHaveBeenCalled()
    })

    it('the reconcile sends settings whose memories differ from the told, as it does a changed setting', async () => {
      const t = await setupWith([EDU])
      await t.services.reconcile()
      expect(t.sendSettings).toHaveBeenCalledWith(t.record.id, { locale: 'en' })
      // control: told the same memories, the reconcile sends nothing.
      const same = await setupWith([EDU, HEALTH])
      await same.services.reconcile()
      expect(same.sendSettings).not.toHaveBeenCalled()
    })
  })

  it('a change stored and lost before its intent (a crash) is sent by the next bind (fb-P1e)', async () => {
    const { session } = fakeSession('did:peer:2.admin')
    const a = agent()
    await new AgentConnectionStore(a).put(agentRecord({ answersOthers: true }))
    const services = connectedAgentsServices(
      a,
      VTA,
      session,
      async () => [],
      () => FIXTURE_NOW
    )
    const sendSettings = jest.fn(async () => ({ result: 'sent' }))
    // The intent still carries the Off sent before the crash.
    const intentFor = jest.fn(async () => ({ payload: { answersOthers: false, locale: 'en' }, sentAt: 'x' }))
    services.bindControl!({ sendSettings, intentFor } as never)
    await new Promise((r) => setTimeout(r, 10))
    expect(sendSettings).toHaveBeenCalledWith(agentRecord().id, { locale: 'en' })
  })

  it('an Answers other people change stored with no control is sent once one is bound (fb-P1e)', async () => {
    const { session } = fakeSession('did:peer:2.admin')
    const a = agent()
    const record = agentRecord()
    await new AgentConnectionStore(a).put(record)
    const services = connectedAgentsServices(
      a,
      VTA,
      session,
      async () => [],
      () => FIXTURE_NOW
    )
    expect(await services.actions.setAnswersOthers!(record.id, true)).toEqual({ ok: true, delivery: 'pending' })
    expect(await services.settingsPending!(record.id)).toBe(true)
    expect((await new AgentConnectionStore(a).get(record.id))?.answersOthers).toBe(true)
    const sendSettings = jest.fn(async () => ({ result: 'sent' }))
    services.bindControl!({ sendSettings, intentFor: jest.fn(async () => undefined) } as never)
    await new Promise((r) => setTimeout(r, 10))
    expect(sendSettings).toHaveBeenCalledWith(record.id, { locale: 'en' })
    // control: once handed over, it is the control's intent that says pending, and this one has none.
    expect(await services.settingsPending!(record.id)).toBe(false)
  })

  it('a language change resends settings only to active agents whose last settings named another locale', async () => {
    const { session } = fakeSession('did:peer:2.admin')
    const a = agent()
    const store = new AgentConnectionStore(a)
    await store.put(agentRecord({ id: 'did:key:z6MkFr' }))
    await store.put(agentRecord({ id: 'did:key:z6MkEn' }))
    await store.put(agentRecord({ id: 'did:key:z6MkNone' }))
    await store.put(agentRecord({ id: 'did:key:z6MkGone', state: 'revoked' }))
    const services = connectedAgentsServices(
      a,
      VTA,
      session,
      async () => [],
      () => FIXTURE_NOW
    )
    const sendSettings = jest.fn(async () => ({ result: 'sent' }))
    const intentFor = jest.fn(async (id: string) =>
      id === 'did:key:z6MkNone'
        ? undefined
        : // The handle each was last sent, as the control's settings payload carries it.
          {
            payload: {
              answersOthers: false,
              locale: id === 'did:key:z6MkFr' ? 'fr' : 'en',
              handle: agentRecord().handle,
              // As the control's settings now carry them: the same memories, so only the locale differs.
              memories: agentRecord().memoryContexts,
            },
          }
    )
    services.bindControl!({ sendSettings, intentFor } as never)
    // The bind's own pass (in the app's locale, still en) is not what this test is about.
    await new Promise((r) => setTimeout(r, 10))
    sendSettings.mockClear()
    await services.setSettingsLocale!('fr')
    // control: the agent already in fr, and the one never sent settings, are not sent anything.
    expect(sendSettings.mock.calls).toEqual([['did:key:z6MkEn', { locale: 'fr' }]])
  })

  it('a changed handle resends the settings; CONTROL: the same handle, locale and setting send nothing (01:54Z)', async () => {
    const { session } = fakeSession('did:peer:2.admin')
    const a = agent()
    await new AgentConnectionStore(a).put(agentRecord({ id: 'did:key:z6MkRenamed', handle: 'new-name' } as never))
    await new AgentConnectionStore(a).put(agentRecord({ id: 'did:key:z6MkSame', handle: 'same-name' } as never))
    const services = connectedAgentsServices(
      a,
      VTA,
      session,
      async () => [],
      () => FIXTURE_NOW
    )
    const sendSettings = jest.fn(async () => ({ result: 'sent' }))
    const intentFor = jest.fn(async (id: string) => ({
      payload: {
        answersOthers: false,
        locale: 'en',
        handle: id === 'did:key:z6MkRenamed' ? 'old-name' : 'same-name',
        memories: agentRecord().memoryContexts,
      },
    }))
    services.bindControl!({ sendSettings, intentFor } as never)
    await new Promise((r) => setTimeout(r, 10))
    expect(sendSettings.mock.calls).toEqual([['did:key:z6MkRenamed', { locale: 'en' }]])
  })

  it('the room add answers unreachable and asks the VTA nothing while no control is bound (fb-P1c)', async () => {
    const { session, calls } = fakeSession('did:peer:2.admin')
    const services = connectedAgentsServices(agent(), VTA, session, async () => [])
    const input = {
      agentId: 'did:key:z6MkNobody',
      room: { roomId: 'r', tier: 'open' as const, host: 'did:web:h', communityDid: 'did:web:c' },
      actingAs: 'did:webvh:p',
    }
    expect(await services.rooms!.add(input)).toEqual({ ok: false, code: 'unreachable' })
    expect(calls).toHaveLength(0)
    // control: bound, the add runs (and refuses an unknown agent itself).
    services.bindControl!({ sendRoomOffer: jest.fn(), sendVdcGrant: jest.fn() } as never)
    expect(await services.rooms!.add(input)).toEqual({ ok: false, code: 'noRecord' })
  })

  // The lab run (#1328): VTI 3a1abb27 matches a listed key scope against the VTA's keyId exactly, so a room add that
  // listed `<persona>#key-0` left the agent unable to present. The key is the persona record's VTA keyId.
  describe("the persona's signing key, named by the VTA's keyId from the persona record", () => {
    const PERSONA = 'did:key:z6MkPersona'
    const KEY_ID = "m/26'/2'/2'/1'"
    const personas = async () => [{ did: PERSONA, contextId: 'ctx-p', vtaKeyIds: { signing: KEY_ID } }]

    it("personaKeyIdFrom answers the record's keyId, and throws for a persona with none rather than guess", async () => {
      const keyIdOf = personaKeyIdFrom(async () => [
        ...(await personas()),
        { did: 'did:webvh:nokey', contextId: 'ctx-n' },
      ])
      expect(await keyIdOf(PERSONA)).toBe(KEY_ID)
      await expect(keyIdOf('did:webvh:nokey')).rejects.toThrow(/no VTA signing keyId/)
      await expect(keyIdOf('did:webvh:unknown')).rejects.toThrow(/no VTA signing keyId/)
    })

    it("the pairing's driver is given it (the key a rotated entry may list, and the grant's signer)", async () => {
      // control: building the driver without `signingKeyIdOf` (the `#key-0` fallback) makes this fail.
      const { session } = fakeSession('did:peer:2.admin')
      const create = jest.spyOn(AgentConnectDriver, 'create')
      try {
        await connectedAgentsServices(agent(), VTA, session, personas).driver(() => undefined)
        expect(await create.mock.calls[0][0].signingKeyIdOf?.(PERSONA)).toBe(KEY_ID)
      } finally {
        create.mockRestore()
      }
    })

    it('the room add is given it: the key it lists on the entry', async () => {
      // control: building the room ports without `signingKeyIdOf` (the `#key-0` fallback) makes this fail.
      const { session } = fakeSession('did:peer:2.admin')
      const services = connectedAgentsServices(agent(), VTA, session, personas)
      services.bindControl!({ sendRoomOffer: jest.fn(), sendVdcGrant: jest.fn() } as never)
      const add = addAgentToRoom as jest.MockedFunction<typeof addAgentToRoom>
      add.mockClear()
      await services.rooms!.add({
        agentId: 'did:key:z6MkNobody',
        room: { roomId: 'r', tier: 'open' as const, host: 'did:web:h', communityDid: 'did:web:c' },
        actingAs: PERSONA,
      })
      expect(await add.mock.calls[0][0].signingKeyIdOf?.(PERSONA)).toBe(KEY_ID)
    })
  })

  it("reads the persona's context from the persona store, and every room's setting as not stated (ruling 7)", async () => {
    const { session } = fakeSession('did:peer:2.admin')
    const services = connectedAgentsServices(agent(), VTA, session, async () => [
      { did: 'did:webvh:p', contextId: 'ctx-p' },
    ])
    expect(await services.rooms!.personaContextOf('did:webvh:p')).toBe('ctx-p')
    expect(await services.rooms!.personaContextOf('did:webvh:other')).toBeUndefined()
    expect(await services.rooms!.communitySetting('did:web:c', 'r')).toBe('notStated')
  })

  it('with the HCP ports, runs reconcileHcpApprovals as its own step, right after reconcileAgents (fb-W1)', async () => {
    const { session } = fakeSession('did:peer:2.admin')
    const a = agent()
    const ports = hcpPorts(a, VTA, session, () => FIXTURE_NOW, fakeApprovalSource())
    await connectedAgentsServices(a, VTA, session, async () => [], Date.now, ports).reconcile()
    expect(mockSteps).toEqual(HCP_ORDER)
    // The step is given the ports through the reconcile's guard (`reconcileGuard`): the same members, and calls
    // through them reach the real ports. The session's VTA goes with them, so a record of another VTA is left alone.
    expect(mockReconcileHcpApprovals).toHaveBeenCalledTimes(1)
    const given = mockReconcileHcpApprovals.mock.calls[0][0]
    expect(Object.keys(given).sort()).toEqual(['clock', 'port', 'source', 'store', 'vtaDid'])
    expect(given.vtaDid).toBe(VTA)
    // Typed as the members this test calls: the ports' declared types are narrower (`Pick`s) than what they hold.
    type Called = {
      store: { list(): Promise<unknown> }
      source: { decide(id: string, decision: string): Promise<void> }
      port: { supportedTypes(): Promise<unknown> }
      clock(): unknown
    }
    const real = ports as unknown as Called
    const through = given as unknown as Called
    const list = jest.spyOn(real.store, 'list')
    const decide = jest.spyOn(real.source, 'decide')
    const supported = jest.spyOn(real.port, 'supportedTypes').mockResolvedValue([])
    await through.store.list()
    await through.source.decide('x', 'approve')
    await through.port.supportedTypes()
    expect(list).toHaveBeenCalledTimes(1)
    expect(decide).toHaveBeenCalledTimes(1)
    expect(supported).toHaveBeenCalledTimes(1)
    expect(given.clock()).toEqual(ports.clock())
  })

  it('with the HCP ports, one step failing (the HCP one included) still runs the rest', async () => {
    for (const failing of HCP_ORDER) {
      mockSteps.length = 0
      mockFailing.clear()
      mockFailing.add(failing)
      const { session } = fakeSession('did:peer:2.admin')
      const a = agent()
      const ports = hcpPorts(a, VTA, session, () => FIXTURE_NOW, fakeApprovalSource())
      await expect(
        connectedAgentsServices(a, VTA, session, async () => [], Date.now, ports).reconcile()
      ).resolves.toBeUndefined()
      expect(mockSteps).toEqual(HCP_ORDER)
    }
  })

  it('control: without the HCP ports there is no HCP step', async () => {
    // control: running reconcileHcpApprovals whatever `hcp` is (with ports built in services.ts) makes this fail.
    const { session } = fakeSession('did:peer:2.admin')
    await connectedAgentsServices(agent(), VTA, session, async () => []).reconcile()
    expect(mockSteps).not.toContain('reconcileHcpApprovals')
    expect(mockSteps).not.toContain('adoptListedHcpGrants')
  })

  it("with the HCP ports, the VTA's grant list step gets the ports' grant list, store and clock, and the session's VTA", async () => {
    const { session } = fakeSession('did:peer:2.admin')
    const a = agent()
    const ports = hcpPorts(a, VTA, session, () => FIXTURE_NOW, fakeApprovalSource())
    mockAdoptListedHcpGrants.mockClear()
    await connectedAgentsServices(a, VTA, session, async () => [], Date.now, ports).reconcile()
    expect(mockAdoptListedHcpGrants).toHaveBeenCalledTimes(1)
    const given = mockAdoptListedHcpGrants.mock.calls[0][0]
    expect(Object.keys(given).sort()).toEqual(['clock', 'language', 'management', 'store', 'vtaDid'])
    expect(given.vtaDid).toBe(VTA)
    const listGrants = jest.spyOn(ports.management!, 'listGrants').mockResolvedValue({ ok: false, kind: 'unsupported' })
    expect(await given.management.listGrants()).toEqual({ ok: false, kind: 'unsupported' })
    expect(listGrants).toHaveBeenCalledTimes(1)
    expect(typeof given.language?.()).toBe('string')
  })

  it("asks the VTA's grant list at most once per 5 minutes, unless a pull to refresh asked for it", async () => {
    const { session } = fakeSession('did:peer:2.admin')
    const a = agent()
    const ports = hcpPorts(a, VTA, session, () => FIXTURE_NOW, fakeApprovalSource())
    let now = FIXTURE_NOW
    const services = connectedAgentsServices(
      a,
      VTA,
      session,
      async () => [],
      () => now,
      ports
    )
    const asks = () => mockSteps.filter((s) => s === 'adoptListedHcpGrants').length
    const reconciles = () => mockSteps.filter((s) => s === 'reconcileHcpApprovals').length
    await services.reconcile()
    await services.reconcile()
    expect(asks()).toBe(1)
    // control: the HCP step beside it ran both times, so the second run did reach this point.
    expect(reconciles()).toBe(2)
    // A pull asks at once, once.
    services.askListedGrantsNow?.()
    await services.reconcile()
    await services.reconcile()
    expect(asks()).toBe(2)
    // Just short of 5 minutes after the last ask: not yet; at 5 minutes: again.
    now += HCP_LISTED_EVERY_MS - 1
    await services.reconcile()
    expect(asks()).toBe(2)
    now += 1
    await services.reconcile()
    expect(asks()).toBe(3)
    expect(reconciles()).toBe(6)
  })

  it("says once, with no ids, that the VTA's grant list was not read; silent for a VTA that does not list the task", async () => {
    setHcpEnabled(true)
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const { session } = fakeSession('did:peer:2.admin')
      const a = agent()
      const ports = hcpPorts(a, VTA, session, () => FIXTURE_NOW, fakeApprovalSource())
      const listGrants = jest.spyOn(ports.management!, 'listGrants')
      const services = connectedAgentsServices(
        a,
        VTA,
        session,
        async () => [],
        () => FIXTURE_NOW,
        ports
      )
      const lines = () =>
        warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('grant list') || l.includes('hcpListed'))
      // An old VTA (0.90.0): the step runs and says nothing.
      listGrants.mockResolvedValue({ ok: false, kind: 'unsupported' })
      await services.reconcile()
      expect(listGrants).toHaveBeenCalledTimes(1)
      expect(lines()).toEqual([])
      // control: a VTA that does not answer is said, as one fixed line naming no VTA, grant or client.
      listGrants.mockResolvedValue({ ok: false, kind: 'unreachable' })
      services.askListedGrantsNow?.()
      await services.reconcile()
      expect(lines()).toEqual([`${RECONCILE_LOG_PREFIX} the VTA's grant list was not read`])
      expect(lines().join(' ')).not.toMatch(/did:|urn:/)
      // Once per build: a second failure adds no line.
      listGrants.mockResolvedValue({ ok: false, kind: 'error', code: 'did:key:zLeak' })
      services.askListedGrantsNow?.()
      await services.reconcile()
      expect(listGrants).toHaveBeenCalledTimes(3)
      expect(lines()).toHaveLength(1)
    } finally {
      warn.mockRestore()
      setHcpEnabled(false)
    }
  })

  it('a reconcile asked while one runs joins it: each step runs once', async () => {
    // control: returning `reconcileOnce()` from `reconcile` each time makes this fail (every step but the context sweep,
    // which waits 5 minutes, runs twice).
    const { session } = fakeSession('did:peer:2.admin')
    let now = FIXTURE_NOW
    const services = connectedAgentsServices(
      agent(),
      VTA,
      session,
      async () => [],
      () => now
    )
    await Promise.all([services.reconcile(), services.reconcile()])
    expect(mockSteps).toEqual(ORDER)
    mockSteps.length = 0
    // Past the sweep's own wait, so the next reconcile runs every step again.
    now += CONTEXT_SWEEP_EVERY_MS
    await services.reconcile()
    expect(mockSteps).toEqual(ORDER)
  })

  it("keeps each agent's entry as read, and answers its contexts for drift; none before a reconcile", async () => {
    const record = agentRecord()
    const { session } = fakeSession('did:peer:2.admin', {
      findAgentEntries: () => ({
        complete: true,
        matches: [
          {
            deviceId: record.deviceId,
            entry: { subject: record.agentDid, act: { stated: 'contexts', contexts: ['keyring-memory-trave1abc'] } },
          },
        ],
      }),
    })
    const a = agent()
    await new AgentConnectionStore(a).put(record)
    const services = connectedAgentsServices(
      a,
      VTA,
      session,
      async () => [],
      () => FIXTURE_NOW
    )
    expect(services.entryContexts?.(record.id)).toBeUndefined()
    await services.reconcile()
    expect(services.entryContexts?.(record.id)).toEqual(['keyring-memory-trave1abc'])
    expect(services.entryContexts?.('did:key:z6MkNoSuchAgent')).toBeUndefined()
  })

  it('settles a Keep it connected intent left behind: the record is made persistent and the intent removed', async () => {
    const record = agentRecord()
    const startedAt = new Date(FIXTURE_NOW - 60_000).toISOString()
    // The entry no longer expires: the update took, but its record write never happened.
    const { session } = fakeSession('did:peer:2.admin', {
      findAgentEntries: () => ({
        complete: true,
        matches: [{ deviceId: record.deviceId, entry: { subject: record.agentDid } }],
      }),
    })
    const a = agent()
    const store = new AgentConnectionStore(a)
    await store.put(record)
    const intents = new KeepConnectedIntentStore(a)
    await intents.put({ id: record.id, subject: record.agentDid, startedAt })
    await connectedAgentsServices(
      a,
      VTA,
      session,
      async () => [],
      () => FIXTURE_NOW
    ).reconcile()
    expect(await store.get(record.id)).toMatchObject({ grantType: 'persistent', persistentElectedAt: startedAt })
    expect(await intents.list()).toEqual([])
  })

  it('hands its VTA to the entry reads and the keep settle: a record of another VTA is not asked about, and its intent stays', async () => {
    const record = agentRecord({ vtaDid: 'did:webvh:vta.example:elsewhere' })
    const startedAt = new Date(FIXTURE_NOW - 60_000).toISOString()
    const { session, calls } = fakeSession('did:peer:2.admin', {
      findAgentEntries: () => ({
        complete: true,
        matches: [{ deviceId: record.deviceId, entry: { subject: record.agentDid } }],
      }),
    })
    const a = agent()
    const store = new AgentConnectionStore(a)
    await store.put(record)
    const intents = new KeepConnectedIntentStore(a)
    await intents.put({ id: record.id, subject: record.agentDid, startedAt })
    const services = connectedAgentsServices(
      a,
      VTA,
      session,
      async () => [],
      () => FIXTURE_NOW
    )
    await services.reconcile()
    expect(await store.get(record.id)).toEqual(record)
    expect(await intents.list()).toHaveLength(1)
    // The same goes for Keep it connected itself: its first read asks nothing, and nothing is sent.
    expect(await services.actions.keepConnected(record.id)).toEqual({ ok: false, code: 'unreachable' })
    expect(calls.filter((c) => c.method === 'findAgentEntries')).toEqual([])
    expect(calls.filter((c) => c.method === 'task' && c.args[0] === ACL_UPDATE_03)).toEqual([])
  })
})

describe("the leftover agent-context sweep's ports (#1143's repair)", () => {
  const ORPHAN = 'keyring-agent-abcdefghij'
  const sweepSession = (entries: unknown[] = []) =>
    fakeSession('did:peer:2.admin', {
      listContexts: () => [{ id: ORPHAN, name: 'Notes helper' }, { id: 'vta' }],
      listAclChecked: () => ({ entries, partial: false }),
      // vta/memory/list/0.3: no items
      task: (type) => (type === VTA_TASK.contextsDelete12 ? {} : { items: [] }),
    })

  it('deletes an orphan past the grace with contexts/delete 1.2, without force and never waiting for consent', async () => {
    const { session, calls } = sweepSession()
    let now = FIXTURE_NOW
    const services = connectedAgentsServices(
      agent(),
      VTA,
      session,
      async () => [],
      () => now
    )
    await services.reconcile()
    const deletes = () => calls.filter((c) => c.method === 'task' && c.args[0] === VTA_TASK.contextsDelete12)
    expect(deletes()).toHaveLength(0)
    now += 24 * 60 * 60 * 1000
    await services.reconcile()
    expect(deletes()).toHaveLength(1)
    const [, payload, , , , options] = deletes()[0].args
    expect(payload).toEqual({ id: ORPHAN, force: false })
    expect(options).toEqual({ waitForConsent: false })
  })

  it('runs at most once per CONTEXT_SWEEP_EVERY_MS, and lists afresh each time it runs', async () => {
    const { session, calls } = sweepSession()
    let now = FIXTURE_NOW
    const services = connectedAgentsServices(
      agent(),
      VTA,
      session,
      async () => [],
      () => now
    )
    const lists = () => calls.filter((c) => c.method === 'listContexts').length
    await services.reconcile()
    expect(lists()).toBe(1)
    now += CONTEXT_SWEEP_EVERY_MS - 1
    await services.reconcile()
    expect(lists()).toBe(1)
    now += 1
    await services.reconcile()
    expect(lists()).toBe(2)
  })

  it('CONTROL: an orphan an entry names is never deleted, past the grace too', async () => {
    const { session, calls } = sweepSession([
      { subject: 'did:key:z6MkAgent', act: { stated: 'contexts', contexts: [ORPHAN] } },
    ])
    let now = FIXTURE_NOW
    const services = connectedAgentsServices(
      agent(),
      VTA,
      session,
      async () => [],
      () => now
    )
    await services.reconcile()
    now += 48 * 60 * 60 * 1000
    await services.reconcile()
    expect(calls.filter((c) => c.method === 'task' && c.args[0] === VTA_TASK.contextsDelete12)).toHaveLength(0)
  })
})

describe("the routed revoke's deps (step 7.10, fb-W1)", () => {
  it("revokeAgentConnection over services.revokeDeps revokes on this VTA and writes the services' own store", async () => {
    const record = agentRecord()
    let revoked = false
    const { session, calls } = fakeSession('did:peer:2.admin', {
      // The entry is listed until its subject is revoked.
      findAgentEntries: () => ({
        complete: true,
        matches: revoked ? [] : [{ deviceId: record.deviceId, entry: { subject: record.agentDid } }],
      }),
      revokeSubject: () => {
        revoked = true
        return {}
      },
    })
    const a = agent()
    await new AgentConnectionStore(a).put(record)
    const services = connectedAgentsServices(
      a,
      VTA,
      session,
      async () => [],
      () => FIXTURE_NOW
    )
    expect(services.revokeDeps.tellAgent).toBeUndefined()
    expect(await revokeAgentConnection(services.revokeDeps, record.id)).toEqual({ kind: 'revoked' })
    expect(calls.filter((c) => c.method === 'revokeSubject').map((c) => `${c.args[0]}@${c.vtaDid}`)).toEqual([
      `${record.agentDid}@${VTA}`,
    ])
    expect((await new AgentConnectionStore(a).get(record.id))?.state).toBe('revoked')
  })
})

describe("Remove's revoke (step 7.10, #1077)", () => {
  const refusal = () => Object.assign(new Error('subjectNotPresent'), { name: 'VtiRefusal' })
  const vta = (listings: Awaited<ReturnType<RevokeVta['findAgentEntries']>>[] | Error) => {
    const asked: { method: string; arg: unknown }[] = []
    const port: RevokeVta = {
      findAgentEntries: async (query) => {
        asked.push({ method: 'findAgentEntries', arg: query })
        if (listings instanceof Error) throw listings
        return listings.shift() ?? { complete: true, matches: [] }
      },
      revokeSubject: async (did) => {
        asked.push({ method: 'revokeSubject', arg: did })
        throw refusal()
      },
    }
    return { port, asked }
  }
  const listed = (subject: string) => ({ complete: true, matches: [{ entry: { subject } as never }] })

  it('with no deviceId: revokes the stored key (a refusal ignored), then lists by that key alone', async () => {
    const record = agentRecord({ deviceId: '' })
    const { port, asked } = vta([{ complete: true, matches: [] }])
    expect(await revokeEntryPort(port)(record)).toEqual({ gone: true })
    expect(asked).toEqual([
      { method: 'revokeSubject', arg: record.agentDid },
      { method: 'findAgentEntries', arg: { subject: record.agentDid } },
    ])
  })

  it('with no deviceId: an entry still listed, or a partial listing, is not gone; no answer throws', async () => {
    const record = agentRecord({ deviceId: '' })
    expect(await revokeEntryPort(vta([listed(record.agentDid)]).port)(record)).toEqual({ gone: false })
    expect(await revokeEntryPort(vta([{ complete: false, matches: [] }]).port)(record)).toEqual({ gone: false })
    await expect(revokeEntryPort(vta(new Error('timeout')).port)(record)).rejects.toThrow()
  })

  it('with a deviceId: removeAgentEntries decides, and a VTA that never answered throws', async () => {
    const record = agentRecord()
    const { port, asked } = vta([listed(record.agentDid), { complete: true, matches: [] }])
    expect(await revokeEntryPort(port)(record)).toEqual({ gone: true })
    expect(asked[0]).toEqual({
      method: 'findAgentEntries',
      arg: { deviceId: record.deviceId, subject: record.agentDid },
    })
    await expect(revokeEntryPort(vta(new Error('timeout')).port)(record)).rejects.toThrow(/did not answer/)
  })

  // 12-05: what the VTA lists for an ended row's device or key may be a newer pairing's, so Remove of an expired row
  // is this phone's record alone.
  it('Remove of an expired agent whose entry is listed: the record is dropped, and no VTA is asked', async () => {
    const record = agentRecord({ expiresAt: new Date(FIXTURE_NOW - 60_000).toISOString() })
    const { session, calls } = fakeSession('did:peer:2.admin', {
      findAgentEntries: () => listed(record.agentDid),
    })
    const a = agent()
    const store = new AgentConnectionStore(a)
    await store.put(record)
    const services = connectedAgentsServices(
      a,
      VTA,
      session,
      async () => [],
      () => FIXTURE_NOW
    )
    expect(await services.actions.remove(record.id)).toEqual({ ok: true })
    expect(await store.get(record.id)).toBeUndefined()
    expect(calls).toEqual([])
  })

  it('Remove of an unfinished pairing with a deviceId: asked and revoked by its own key only, never by the device', async () => {
    const record = agentRecord({ state: 'notFinished' })
    let revoked = false
    const { session, calls } = fakeSession('did:peer:2.admin', {
      findAgentEntries: () => (revoked ? { complete: true, matches: [] } : listed(record.agentDid)),
      revokeSubject: () => {
        revoked = true
        return { subject: record.agentDid }
      },
    })
    const a = agent()
    const store = new AgentConnectionStore(a)
    await store.put(record)
    const services = connectedAgentsServices(
      a,
      VTA,
      session,
      async () => [],
      () => FIXTURE_NOW
    )
    expect(await services.actions.remove(record.id)).toEqual({ ok: true })
    expect(await store.get(record.id)).toBeUndefined()
    expect(calls.filter((c) => c.method === 'revokeSubject').map((c) => c.args)).toEqual([[record.agentDid]])
    // Every lookup by that key alone: the device is never named.
    const lookups = calls.filter((c) => c.method === 'findAgentEntries').map((c) => c.args)
    expect(lookups.length).toBeGreaterThan(0)
    expect(lookups).toEqual(lookups.map(() => [{ subject: record.agentDid }]))
    expect([...new Set(calls.map((c) => c.method))].sort()).toEqual(['findAgentEntries', 'revokeSubject'])
  })

  it('a record of another VTA than the one these services ask is not asked about or revoked; an expired row stays and a revoked one is just dropped', async () => {
    const record = agentRecord({
      vtaDid: 'did:webvh:vta.example:other',
      expiresAt: new Date(FIXTURE_NOW - 60_000).toISOString(),
    })
    const { session, calls } = fakeSession('did:peer:2.admin', {
      findAgentEntries: () => ({ complete: true, matches: [] }),
      revokeSubject: () => ({ subject: record.agentDid }),
    })
    const a = agent()
    const store = new AgentConnectionStore(a)
    await store.put(record)
    const services = connectedAgentsServices(
      a,
      VTA,
      session,
      async () => [],
      () => FIXTURE_NOW
    )
    expect(services.vtaDid).toBe(VTA)
    expect(await revokeAgentConnection(services.revokeDeps, record.id)).toEqual({
      kind: 'notConfirmed',
      reason: 'otherVta',
    })
    expect(calls).toEqual([])
    await services.reconcile()
    expect(await store.get(record.id)).toMatchObject({ state: 'active' })
    expect(calls.filter((c) => c.method === 'revokeSubject')).toEqual([])
    // An expired row is only this phone's record and clock: it stays.
    const before = calls.length
    expect(await services.actions.remove(record.id)).toEqual({ ok: false, code: 'otherVta' })
    expect(await store.get(record.id)).toBeDefined()
    // A row already recorded as revoked has nothing left to conclude: it is dropped, and no VTA is asked.
    await store.update(record.id, (r) => ({ ...r, state: 'revoked' }))
    expect(await services.actions.remove(record.id)).toEqual({ ok: true })
    expect(await store.get(record.id)).toBeUndefined()
    expect(calls).toHaveLength(before)
  })
})

describe('tasks this phone sends about its own VTA: never waited on for consent', () => {
  it('deleting a memory sends vta/contexts/delete/1.2 with force, and waitForConsent: false', async () => {
    const { session, calls } = fakeSession('did:peer:2.admin')
    const services = connectedAgentsServices(agent(), VTA, session, async () => [])
    expect(await services.deleteMemory('keyring-memory-trave1abc', true)).toEqual({ ok: true, recordsNotUpdated: 0 })
    const sent = calls.filter((c) => c.method === 'task')
    expect(sent.map((c) => c.args)).toEqual([
      [
        VTA_TASK.contextsDelete12,
        { id: 'keyring-memory-trave1abc', force: true },
        30000,
        {},
        undefined,
        { waitForConsent: false },
      ],
    ])
    expect(sent[0].vtaDid).toBe(VTA)
  })

  it('a delete held for approval is heldForApproval, by the client classifier', async () => {
    const { VtiRefusal } = jest.requireActual('../../trust-tasks/module/vtiAgent') as {
      VtiRefusal: new (code: string, message: string, details?: unknown) => Error
    }
    const { session } = fakeSession('did:peer:2.admin', {
      task: () => {
        throw new VtiRefusal('auth:consent_required', 'held', { reason: 'auth:consent_required', consentRequests: [] })
      },
    })
    const services = connectedAgentsServices(agent(), VTA, session, async () => [])
    expect(await services.deleteMemory('keyring-memory-trave1abc', true)).toEqual({
      ok: false,
      code: 'heldForApproval',
    })
  })

  it('Keep it connected sends acl/update/0.3 with { subject, expiresAt: null }, and waitForConsent: false', async () => {
    const record = agentRecord()
    let updated = false
    const entry = () => ({
      complete: true,
      matches: [
        {
          deviceId: record.deviceId,
          entry: updated ? { subject: record.agentDid } : { subject: record.agentDid, expiresAt: record.expiresAt },
        },
      ],
    })
    const { session, calls } = fakeSession('did:peer:2.admin', {
      findAgentEntries: entry,
      task: (type) => {
        if (type === ACL_UPDATE_03) updated = true
        return {}
      },
    })
    const a = agent()
    await new AgentConnectionStore(a).put(record)
    const services = connectedAgentsServices(
      a,
      VTA,
      session,
      async () => [],
      () => FIXTURE_NOW
    )
    await services.actions.keepConnected(record.id)
    // Its intent was written under `keyring/keep-connected` and removed once the record was made persistent. (This
    // fake VTA signs no grant, so the act itself ends `vdc`, after both.)
    expect(await new AgentConnectionStore(a).get(record.id)).toMatchObject({ grantType: 'persistent' })
    expect(await new KeepConnectedIntentStore(a).list()).toEqual([])
    const update = calls.filter((c) => c.method === 'task' && c.args[0] === ACL_UPDATE_03)
    expect(update.map((c) => c.args)).toEqual([
      [ACL_UPDATE_03, { subject: record.agentDid, expiresAt: null }, 30000, {}, undefined, { waitForConsent: false }],
    ])
  })

  // GTZW-ARKP: the grant the act stores goes to the agent through the control bound now.
  it('Keep it connected, through the services: the stored grant is sent once by the bound control', async () => {
    const record = agentRecord(answeredIntroduction())
    let updated = false
    const { session } = fakeSession('did:peer:2.admin', {
      findAgentEntries: () => ({
        complete: true,
        matches: [
          {
            deviceId: record.deviceId,
            entry: updated ? { subject: record.agentDid } : { subject: record.agentDid, expiresAt: record.expiresAt },
          },
        ],
      }),
      task: (type, payload) => {
        if (type === ACL_UPDATE_03) updated = true
        // The VTA signs the grant: the document back with a proof.
        const p = payload as { document?: Record<string, unknown>; keyId?: string }
        if (p?.document) {
          const proof = { type: 'DataIntegrityProof', cryptosuite: 'eddsa-jcs-2022', verificationMethod: p.keyId }
          return { keyId: p.keyId, signerDid: p.document.issuer, document: { ...p.document, proof }, proof }
        }
        return {}
      },
    })
    const a = agent()
    await new AgentConnectionStore(a).put(record)
    const personas = async () => [{ did: record.ownerPersonaDid, name: 'Ada', vtaKeyIds: { signing: 'm/1' } }]
    const services = connectedAgentsServices(a, VTA, session, personas as never, () => FIXTURE_NOW)
    const sent: unknown[] = []
    const sendVdcGrant = jest.fn(async (id: string) => {
      sent.push((await new AgentConnectionStore(a).get(id))?.vdcGrant)
      return { result: 'sent' }
    })
    services.bindControl!({ sendVdcGrant, intentFor: jest.fn(async () => undefined) } as never)
    expect(await services.actions.keepConnected(record.id)).toEqual({ ok: true })
    // Started, not waited for (IN-1230): it goes once the act has answered.
    await new Promise((r) => setTimeout(r, 10))
    expect(sendVdcGrant.mock.calls).toEqual([[record.id]])
    expect(sent).toEqual([(await new AgentConnectionStore(a).get(record.id))?.vdcGrant])
  })

  it('Extend, through the services: the stored grant is sent once by the bound control', async () => {
    const record = agentRecord(answeredIntroduction())
    let expiresAt: string | undefined = record.expiresAt
    const { session } = fakeSession('did:peer:2.admin', {
      findAgentEntries: () => ({
        complete: true,
        matches: [{ deviceId: record.deviceId, entry: { subject: record.agentDid, expiresAt } }],
      }),
      // Extend's write: the entry ends at the time asked.
      narrowOrWidenCapabilities: (change) => {
        expiresAt = (change as { expiresAt?: string }).expiresAt
        return {}
      },
      task: (_type, payload) => {
        const p = payload as { document?: Record<string, unknown>; keyId?: string }
        if (p?.document) {
          const proof = { type: 'DataIntegrityProof', cryptosuite: 'eddsa-jcs-2022', verificationMethod: p.keyId }
          return { keyId: p.keyId, signerDid: p.document.issuer, document: { ...p.document, proof }, proof }
        }
        return {}
      },
    })
    const a = agent()
    await new AgentConnectionStore(a).put(record)
    const personas = async () => [{ did: record.ownerPersonaDid, name: 'Ada', vtaKeyIds: { signing: 'm/1' } }]
    const services = connectedAgentsServices(a, VTA, session, personas as never, () => FIXTURE_NOW)
    const sent: unknown[] = []
    const sendVdcGrant = jest.fn(async (id: string) => {
      sent.push((await new AgentConnectionStore(a).get(id))?.vdcGrant)
      return { result: 'sent' }
    })
    services.bindControl!({ sendVdcGrant, intentFor: jest.fn(async () => undefined) } as never)
    expect(await services.actions.extend(record.id)).toEqual({ ok: true })
    await new Promise((r) => setTimeout(r, 10))
    expect(sendVdcGrant.mock.calls).toEqual([[record.id]])
    expect(sent).toEqual([(await new AgentConnectionStore(a).get(record.id))?.vdcGrant])
  })

  // Brendan's side's standing request (IN-1230): nothing to an agent not yet introduced, and no double send with a
  // first-sends run. Services over a VTA that extends and signs, with a control that keeps each grant's digest.
  const extendable = (record: ReturnType<typeof agentRecord>) => {
    let expiresAt: string | undefined = record.expiresAt
    const { session } = fakeSession('did:peer:2.admin', {
      findAgentEntries: () => ({
        complete: true,
        matches: [{ deviceId: record.deviceId, entry: { subject: record.agentDid, expiresAt } }],
      }),
      narrowOrWidenCapabilities: (change) => {
        expiresAt = (change as { expiresAt?: string }).expiresAt
        return {}
      },
      task: (_type, payload) => {
        const p = payload as { document?: Record<string, unknown>; keyId?: string }
        if (p?.document) {
          const proof = { type: 'DataIntegrityProof', cryptosuite: 'eddsa-jcs-2022', verificationMethod: p.keyId }
          return { keyId: p.keyId, signerDid: p.document.issuer, document: { ...p.document, proof }, proof }
        }
        return {}
      },
    })
    const a = agent()
    const personas = async () => [{ did: record.ownerPersonaDid, name: 'Ada', vtaKeyIds: { signing: 'm/1' } }]
    const services = connectedAgentsServices(a, VTA, session, personas as never, () => FIXTURE_NOW)
    // The digests the carrier took, by agent: what the control's intent would say.
    const taken = new Map<string, string>()
    const sentDigests: string[] = []
    const sendVdcGrant = jest.fn(async (id: string) => {
      const grant = (await new AgentConnectionStore(a).get(id))?.vdcGrant
      const digest = taskDigestMultibase(grant as Record<string, unknown>)
      sentDigests.push(digest)
      taken.set(id, digest)
      return { result: 'sent' }
    })
    const intentFor = jest.fn(async (id: string) => (taken.has(id) ? { grantDigest: taken.get(id) } : undefined))
    return { a, services, sendVdcGrant, intentFor, sentDigests, store: new AgentConnectionStore(a) }
  }
  const settle = () => new Promise((r) => setTimeout(r, 10))

  // Under a changed key Extend is not offered: nothing is written, nor any grant issued. For another chat identity it
  // extends, and the grant waits for the introduction.
  it.each([
    ['under a key changed since its pairing', { keyChanged: true }, { ok: false, code: 'notOffered' }],
    ['with an introduction kept for another chat identity', { chatDid: 'did:key:z6MkAnotherChat' }, { ok: true }],
  ])(
    'CONTROL: Extend for an agent %s sends nothing (the same check as every grant send)',
    async (_what, over, answer) => {
      const record = agentRecord({ ...answeredIntroduction(), ...over })
      const t = extendable(record)
      await t.store.put(record)
      t.services.bindControl!({ sendVdcGrant: t.sendVdcGrant, intentFor: t.intentFor } as never)
      expect(await t.services.actions.extend(record.id)).toEqual(answer)
      await settle()
      expect(t.sendVdcGrant).not.toHaveBeenCalled()
    }
  )

  it('CONTROL: Extend for an agent that has not taken its introduction sends nothing', async () => {
    const record = agentRecord()
    const t = extendable(record)
    await t.store.put(record)
    t.services.bindControl!({ sendVdcGrant: t.sendVdcGrant, intentFor: t.intentFor } as never)
    expect(await t.services.actions.extend(record.id)).toEqual({ ok: true })
    await settle()
    expect(t.sendVdcGrant).not.toHaveBeenCalled()
  })

  it('Extend during a first-sends run sends nothing itself; the reconcile then sends the new grant, once', async () => {
    const record = agentRecord({ ...answeredIntroduction(), vdcGrant: { old: true } })
    const t = extendable(record)
    await t.store.put(record)
    // The first-sends run's grant send is held: the run is going when Extend stores its grant.
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => (release = resolve))
    const sendVdcGrant = jest.fn(async (id: string) => {
      const result = await t.sendVdcGrant(id)
      await held
      return result
    })
    t.services.bindControl!({
      sendIntroduction: jest.fn(async () => ({ result: 'answered' })),
      sendVdcGrant,
      intentFor: t.intentFor,
      resendPending: jest.fn(async () => ({ sent: [], pending: [], dropped: [] })),
    } as never)
    await settle()
    expect(sendVdcGrant).toHaveBeenCalledTimes(1)
    expect(await t.services.actions.extend(record.id)).toEqual({ ok: true })
    await settle()
    // Only the run's send: Extend's was not started beside it.
    expect(sendVdcGrant).toHaveBeenCalledTimes(1)
    release()
    await settle()
    // The run sent the grant it read (the old one); the reconcile's repair finds the stored one differs, and sends it.
    await t.services.reconcile()
    const stored = (await t.store.get(record.id))?.vdcGrant as Record<string, unknown>
    expect(t.sentDigests).toEqual([taskDigestMultibase({ old: true }), taskDigestMultibase(stored)])
    // And not again.
    await t.services.reconcile()
    expect(t.sentDigests).toHaveLength(2)
  })

  it('a grant the re-issue renews during a first-sends run is not sent beside it; the next reconcile sends it, once', async () => {
    const record = agentRecord({
      ...answeredIntroduction(),
      grantType: 'persistent',
      expiresAt: undefined,
      vdcGrant: { validUntil: new Date(FIXTURE_NOW + 60 * 60 * 1000).toISOString() },
    } as never)
    const t = extendable(record)
    await t.store.put(record)
    // The first-sends run's grant send is held: the run is going when the reconcile re-issues the grant.
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => (release = resolve))
    const sendVdcGrant = jest.fn(async (id: string) => {
      const result = await t.sendVdcGrant(id)
      await held
      return result
    })
    t.services.bindControl!({
      sendIntroduction: jest.fn(async () => ({ result: 'answered' })),
      sendVdcGrant,
      intentFor: t.intentFor,
      resendPending: jest.fn(async () => ({ sent: [], pending: [], dropped: [] })),
    } as never)
    await settle()
    expect(sendVdcGrant).toHaveBeenCalledTimes(1)
    await t.services.reconcile()
    const renewed = (await t.store.get(record.id))?.vdcGrant as Record<string, unknown>
    // CONTROL: the reconcile did re-issue it; only its send waits for the run.
    expect(renewed).not.toEqual(record.vdcGrant)
    expect(sendVdcGrant).toHaveBeenCalledTimes(1)
    release()
    await settle()
    await t.services.reconcile()
    expect(t.sentDigests).toEqual([taskDigestMultibase(record.vdcGrant!), taskDigestMultibase(renewed)])
    await t.services.reconcile()
    expect(t.sentDigests).toHaveLength(2)
  })

  it('Keep it connected, a send not taken: still ok, the grant stored', async () => {
    const record = agentRecord({ ...answeredIntroduction(), vdcGrant: { old: true } })
    let updated = false
    const { session } = fakeSession('did:peer:2.admin', {
      findAgentEntries: () => ({
        complete: true,
        matches: [
          {
            deviceId: record.deviceId,
            entry: updated ? { subject: record.agentDid } : { subject: record.agentDid, expiresAt: record.expiresAt },
          },
        ],
      }),
      task: (type, payload) => {
        if (type === ACL_UPDATE_03) updated = true
        const p = payload as { document?: Record<string, unknown>; keyId?: string }
        if (p?.document) {
          const proof = { type: 'DataIntegrityProof', cryptosuite: 'eddsa-jcs-2022', verificationMethod: p.keyId }
          return { keyId: p.keyId, signerDid: p.document.issuer, document: { ...p.document, proof }, proof }
        }
        return {}
      },
    })
    const a = agent()
    await new AgentConnectionStore(a).put(record)
    const personas = async () => [{ did: record.ownerPersonaDid, name: 'Ada', vtaKeyIds: { signing: 'm/1' } }]
    const services = connectedAgentsServices(a, VTA, session, personas as never, () => FIXTURE_NOW)
    const sendVdcGrant = jest.fn(async () => ({ result: 'unreachable', reason: 'transport' }))
    services.bindControl!({ sendVdcGrant, intentFor: jest.fn(async () => undefined) } as never)
    expect(await services.actions.keepConnected(record.id)).toEqual({ ok: true })
    await settle()
    expect(sendVdcGrant).toHaveBeenCalledTimes(1)
    const stored = await new AgentConnectionStore(a).get(record.id)
    expect(stored).toMatchObject({ grantType: 'persistent' })
    expect(stored?.vdcGrant).not.toEqual({ old: true })
  })

  // IN-1230 item 1: the reconcile's re-issue step sends a stored grant whose digest is not its intent's.
  describe('the re-issue step sends a stored grant the carrier was never handed', () => {
    const repairOf = async (over: Record<string, unknown>, bound = true) => {
      const record = agentRecord({ ...answeredIntroduction(), vdcGrant: { current: true }, ...over } as never)
      const t = extendable(record)
      await t.store.put(record)
      if (bound) t.services.bindControl!({ sendVdcGrant: t.sendVdcGrant, intentFor: t.intentFor } as never)
      await settle()
      await t.services.reconcile()
      return t
    }

    it("no intent at all (an act's send with no control bound): sent once, then not again", async () => {
      const t = await repairOf({})
      expect(t.sentDigests).toEqual([taskDigestMultibase({ current: true })])
      await t.services.reconcile()
      expect(t.sentDigests).toHaveLength(1)
    })

    it('an intent for an older grant (a stop between the store and the intent): the stored grant is sent', async () => {
      const record = agentRecord({ ...answeredIntroduction(), vdcGrant: { current: true } } as never)
      const t = extendable(record)
      await t.store.put(record)
      const intentFor = jest.fn(async () => ({ grantDigest: taskDigestMultibase({ older: true }) }))
      t.services.bindControl!({ sendVdcGrant: t.sendVdcGrant, intentFor } as never)
      await t.services.reconcile()
      expect(t.sentDigests).toEqual([taskDigestMultibase({ current: true })])
    })

    it('CONTROL: an intent for the stored grant: nothing sent', async () => {
      const record = agentRecord({ ...answeredIntroduction(), vdcGrant: { current: true } } as never)
      const t = extendable(record)
      await t.store.put(record)
      const intentFor = jest.fn(async () => ({ grantDigest: taskDigestMultibase({ current: true }) }))
      t.services.bindControl!({ sendVdcGrant: t.sendVdcGrant, intentFor } as never)
      await t.services.reconcile()
      expect(t.sendVdcGrant).not.toHaveBeenCalled()
    })

    it.each([
      ['not introduced', { introduction: undefined }],
      // The same check as every grant send (introductionAnswered).
      ['under a key changed since its pairing', { keyChanged: true }],
      ['under another agent key', { agentDid: 'did:key:z6MkAnotherAgentKey' }],
      ['an introduction kept for another chat identity', { chatDid: 'did:key:z6MkAnotherChat' }],
      ['revoked', { state: 'revoked' }],
      ['no grant stored', { vdcGrant: undefined }],
    ])('CONTROL: %s: nothing sent', async (_what, over) => {
      const t = await repairOf(over)
      expect(t.sendVdcGrant).not.toHaveBeenCalled()
    })

    // The re-issue's own send asks the same check: a grant re-issued for an agent whose introduction is not answered
    // waits in the record. Under a changed key no grant is issued at all: grants are issued only for the confirmed key.
    it.each([
      ['answered', {}, true, 1],
      ['CONTROL: under a key changed since its pairing', { keyChanged: true }, false, 0],
      ['CONTROL: not introduced', { introduction: undefined }, true, 0],
    ])(
      'a grant the re-issue renews (%s): sent only where the introduction is answered',
      async (_what, over, renewed, sends) => {
        const record = agentRecord({
          ...answeredIntroduction(),
          grantType: 'persistent',
          expiresAt: undefined,
          vdcGrant: { validUntil: new Date(FIXTURE_NOW + 60 * 60 * 1000).toISOString() },
          ...over,
        } as never)
        const t = extendable(record)
        await t.store.put(record)
        t.services.bindControl!({ sendVdcGrant: t.sendVdcGrant, intentFor: t.intentFor } as never)
        await settle()
        await t.services.reconcile()
        // Renewed only for the confirmed key; the send also waits on the introduction.
        const stored = (await t.store.get(record.id))?.vdcGrant
        if (renewed) expect(stored).not.toEqual(record.vdcGrant)
        else expect(stored).toEqual(record.vdcGrant)
        expect(t.sendVdcGrant).toHaveBeenCalledTimes(sends)
      }
    )

    it('no control bound: nothing; bound, the next reconcile sends it', async () => {
      const t = await repairOf({}, false)
      expect(t.sendVdcGrant).not.toHaveBeenCalled()
      t.services.bindControl!({ sendVdcGrant: t.sendVdcGrant, intentFor: t.intentFor } as never)
      await settle()
      await t.services.reconcile()
      expect(t.sentDigests).toEqual([taskDigestMultibase({ current: true })])
    })
  })

  it('Keep it connected has one path: actions.keepConnected; the services carry no keepConnected of their own', () => {
    // control: putting `keepConnected` back on the object connectedAgentsServices returns makes this fail.
    const services = connectedAgentsServices(agent(), VTA, fakeSession().session, async () => [])
    expect(typeof services.actions.keepConnected).toBe('function')
    expect(typeof services.keepConnectedOffered).toBe('function')
    expect(Object.keys(services)).not.toContain('keepConnected')
  })

  it('Keep it connected is offered for an agent its record allows; CONTROL: not for no record, nor an expired one', async () => {
    const record = agentRecord()
    const a = agent()
    await new AgentConnectionStore(a).put(record)
    const services = connectedAgentsServices(
      a,
      VTA,
      fakeSession().session,
      async () => [],
      () => FIXTURE_NOW
    )
    expect(await services.keepConnectedOffered(record.id)).toBe(true)
    expect(await services.keepConnectedOffered('did:key:z6MkNoSuchAgent')).toBe(false)
    const expired = agentRecord({ id: 'did:key:z6MkExpired', expiresAt: new Date(FIXTURE_NOW - 60_000).toISOString() })
    await new AgentConnectionStore(a).put(expired)
    expect(await services.keepConnectedOffered(expired.id)).toBe(false)
  })
})

// Brief backlog 7 part 3 (ACC-MEM), #1175's "none" 7. Plan §7.16: the delete is "stand-alone: it needs no wipe and no
// room". Every other test here turns the rooms switch on, so this one runs the delete with it off: no rooms service
// (`services.rooms` answers `notOffered`, and the delete is called on the services with `rooms` taken away), no
// room-add intent and no `rooms` on any record. Only the services are under test; the UI entrances stay #1214's,
// behind the P1 switch.
describe('deleting a memory with no rooms service and no room record (7.16, ACC-MEM)', () => {
  const MEMORY = 'keyring-memory-educat1on'
  const notes = agentRecord()
  const travel = agentRecord({
    id: 'did:key:z6MkTravelAgent',
    agentDid: 'did:key:z6MkTravelAgent',
    name: 'Travel agent',
  })
  const ROOM = {
    roomId: 'room-1',
    hostDid: 'did:web:h',
    communityDid: 'did:web:c',
    name: 'Lab',
    tier: 'open' as const,
    personaDid: 'did:webvh:p',
    personaContext: 'ctx-p',
  }

  // The owner's VTA: two entries name the memory, one with `all` names nothing; three items, one of them deleted.
  const deleteSession = () =>
    fakeSession('did:peer:2.admin', {
      listAcl: () => [
        { subject: notes.agentDid, act: { stated: 'contexts', contexts: [MEMORY] } },
        { subject: travel.agentDid, act: { stated: 'byShape', contexts: [MEMORY, 'keyring-memory-hea1thcar'] } },
        { subject: 'did:key:z6MkEverything', label: 'Everything', act: { stated: 'all' } },
      ],
      task: (type) =>
        type === MEMORY_LIST_TASK
          ? {
              items: [
                { key: 'a', updatedAt: '2026-11-29T10:00:00.000Z' },
                { key: 'b', updatedAt: '2026-11-30T09:00:00.000Z' },
                { key: 'c', deleted: true },
              ],
            }
          : {},
    })

  // The whole path, as the sheet takes it: the count and the bound agents named, a delete not confirmed (refused,
  // nothing sent), then the confirmed delete with force. `withRooms`: the rooms switch on, the chat's control bound,
  // a room-add intent stored and the agent's record carrying the room.
  async function runDelete(withRooms: boolean) {
    setAgentRoomsEnabled(withRooms)
    const { session, calls } = deleteSession()
    const a = agent()
    const store = new AgentConnectionStore(a)
    await store.put(withRooms ? { ...notes, rooms: [{ ...ROOM, addedAt: notes.createdAt }] } : notes)
    await store.put(travel)
    if (withRooms) {
      await new KeyedRoomAddIntentStore(a).put({
        agentId: notes.id,
        roomId: ROOM.roomId,
        personaContext: ROOM.personaContext,
        at: notes.createdAt,
        room: {
          roomId: ROOM.roomId,
          hostDid: ROOM.hostDid,
          name: ROOM.name,
          tier: ROOM.tier,
          personaDid: ROOM.personaDid,
          personaContext: ROOM.personaContext,
        },
      })
    }
    const built = connectedAgentsServices(
      a,
      VTA,
      session,
      async () => [],
      () => FIXTURE_NOW
    )
    if (withRooms) built.bindControl!({ sendRoomOffer: jest.fn(), sendVdcGrant: jest.fn() } as never)
    // With no rooms: the rooms port refuses (asked only then: an add that ran would write), and the delete runs on
    // services with no `rooms` at all.
    const input = { agentId: notes.id, room: { roomId: 'r', tier: 'open' as const }, actingAs: 'did:webvh:p' }
    const roomsAnswer = withRooms ? { switchOn: isAgentRoomsEnabled() } : await built.rooms!.add(input)
    const { rooms: _rooms, ...noRooms } = built
    const services = withRooms ? built : noRooms
    const roomRecords = () =>
      (a.genericRecords as unknown as ReturnType<typeof memoryGenericRecords>).records.filter(
        (r) => r.tags.recordType === ROOM_ADD_RECORD_TYPE
      )
    const roomsBefore = {
      intents: (await new KeyedRoomAddIntentStore(a).list()).length,
      records: roomRecords().length,
      onRecords: (await store.list()).filter((r) => (r.rooms ?? []).length > 0).length,
    }
    calls.length = 0

    const preview = await services.previewDelete(MEMORY)
    const deletes = () => calls.filter((c) => c.method === 'task' && c.args[0] === VTA_TASK.contextsDelete12)
    const previewSent = deletes().length
    await expect(services.deleteMemory(MEMORY, false as unknown as true)).rejects.toThrow(/owner confirms/)
    const unconfirmedSent = deletes().length
    const result = await services.deleteMemory(MEMORY, true)
    const after = (await store.list()).map((r) => ({
      id: r.id,
      memoryContexts: r.memoryContexts,
      contexts: r.contexts,
    }))
    return {
      roomsAnswer,
      roomsBefore,
      preview,
      previewSent,
      unconfirmedSent,
      result,
      sent: deletes().map((c) => c.args.slice(0, 2)),
      after,
      hasRooms: 'rooms' in services,
    }
  }

  it('the delete completes and names the bound agents, with no rooms service and no room record', async () => {
    const run = await runDelete(false)
    // No rooms service and no room record: the precondition this test is about.
    expect(run.roomsAnswer).toEqual({ ok: false, code: 'notOffered' })
    expect(run.hasRooms).toBe(false)
    expect(run.roomsBefore).toEqual({ intents: 0, records: 0, onRecords: 0 })
    // The count (the deleted item left out) and the bound agents, named by their records.
    expect(run.preview).toEqual({
      ok: true,
      count: { ok: true, count: 2, lastChange: '2026-11-30T09:00:00.000Z', complete: true },
      overWarning: false,
      agents: [
        { subject: notes.agentDid, name: 'Notes helper' },
        { subject: travel.agentDid, name: 'Travel agent' },
      ],
    })
    // The preview sends no delete, and neither does a delete not confirmed.
    expect(run.previewSent).toBe(0)
    expect(run.unconfirmedSent).toBe(0)
    // Confirmed: one delete, with force, and both records lose the memory.
    expect(run.result).toEqual({ ok: true, recordsNotUpdated: 0 })
    expect(run.sent).toEqual([[VTA_TASK.contextsDelete12, { id: MEMORY, force: true }]])
    expect(run.after).toEqual([
      { id: notes.id, memoryContexts: ['keyring-memory-hea1thcar'], contexts: ['keyring-memory-hea1thcar'] },
      { id: travel.id, memoryContexts: ['keyring-memory-hea1thcar'], contexts: ['keyring-memory-hea1thcar'] },
    ])
  })

  it('CONTROL: the same delete with the rooms service present and a room record gives the same answer', async () => {
    const without = await runDelete(false)
    const withRooms = await runDelete(true)
    // The rooms are really there in the control.
    expect(withRooms.roomsAnswer).toEqual({ switchOn: true })
    expect(withRooms.hasRooms).toBe(true)
    expect(withRooms.roomsBefore).toEqual({ intents: 1, records: 1, onRecords: 1 })
    const { roomsAnswer: _a, roomsBefore: _b, hasRooms: _c, ...answerWithout } = without
    const { roomsAnswer: _d, roomsBefore: _e, hasRooms: _f, ...answerWith } = withRooms
    expect(answerWith).toEqual(answerWithout)
  })
})

describe('a memory create an approval rule holds (#1060 finding 20)', () => {
  it("is heldForApproval with the client's own consent classifier; any other refusal is failed", async () => {
    const { VtiRefusal } = jest.requireActual('../../trust-tasks/module/vtiAgent') as {
      VtiRefusal: new (code: string, message: string, details?: unknown) => Error
    }
    const run = async (refusal: Error) => {
      const { session } = fakeSession('did:peer:2.admin')
      const wrapped: VtaSession = {
        ...session,
        withAgentSession: async (a, did, use) =>
          session.withAgentSession(a, did, (client) =>
            use(
              new Proxy(client, {
                get: (target, method: string) =>
                  method === 'createContext'
                    ? async () => {
                        throw refusal
                      }
                    : (target as unknown as Record<string, unknown>)[method],
              })
            )
          ),
      }
      return connectedAgentsServices(agent(), VTA, wrapped, async () => []).createMemory('Travel')
    }
    const held = new VtiRefusal('auth:consent_required', 'held', {
      reason: 'auth:consent_required',
      consentRequests: [],
    })
    expect(await run(held)).toEqual({ ok: false, code: 'heldForApproval' })
    expect(await run(new VtiRefusal('permissionDenied', 'no'))).toEqual({ ok: false, code: 'failed' })
  })
})

describe('administratorSigner (§7.5): the phone signs as its administrator DID', () => {
  it("signs as the session's manager DID, read at each signature, so a rotated key is followed", async () => {
    let manager: string | undefined = 'did:peer:2.first'
    const signer = administratorSigner(agent(), { getState: () => ({ managerDid: manager }) })
    expect(signer.did).toBe('did:peer:2.first')
    const first = await signer.sign({ a: 1 }, 'authentication')
    manager = 'did:peer:2.rotated'
    const second = await signer.sign({ a: 2 }, 'assertionMethod')
    expect(first.proof).toEqual({ by: 'did:peer:2.first', opts: { proofPurpose: 'authentication' } })
    expect(second.proof).toEqual({ by: 'did:peer:2.rotated', opts: { proofPurpose: 'assertionMethod' } })
  })

  it('with no administrator key it refuses, rather than sign as anyone else', async () => {
    const signer = administratorSigner(agent(), { getState: () => ({}) })
    expect(() => signer.did).toThrow(/no administrator key/)
    await expect(signer.sign({ a: 1 }, 'authentication')).rejects.toThrow(/no administrator key/)
  })
})

describe("step 7.23's give port (K23-c): the services' credentials.give over the same VTA session", () => {
  const CREDENTIAL = 'urn:uuid:membership-did-key'
  const record = agentRecord()
  const GET_02 = 'https://trusttasks.org/spec/vault/credentials/get/0.2'
  const answers = (): Record<string, Answer> => ({
    findAgentEntries: () => ({
      complete: true,
      matches: [
        {
          deviceId: record.deviceId,
          entry: {
            subject: record.agentDid,
            role: 'application',
            act: { stated: 'contexts', contexts: record.contexts },
          },
        },
      ],
    }),
    task: (type) =>
      type === GET_02
        ? {
            format: 'ldp_vc',
            credential: {
              id: CREDENTIAL,
              type: ['VerifiableCredential', 'MembershipCredential'],
              issuer: 'did:webvh:QmIssuer:issuer.example',
              credentialSubject: { id: 'did:key:z6MkHeld', memberOf: 'Lab' },
              proof: { cryptosuite: 'eddsa-jcs-2022' },
            },
          }
        : {},
    presentCredential: () => ({
      presentation: { verifiableCredential: [{ credentialSubject: { id: 'did:key:z6MkHeld', memberOf: 'Lab' } }] },
      disclosed: ['memberOf'],
    }),
    memoryGet: () => undefined,
    memoryPut: () => ({ version: 1 }),
  })
  const input = {
    credentialId: CREDENTIAL,
    agentId: record.id,
    memoryId: record.memoryContexts[0],
    claims: ['memberOf'],
    purpose: 'Show the lab I am a member',
  }

  it('reads the facts with vault/credentials/get/0.2 never waiting for consent, presents, and puts, on this VTA', async () => {
    const { session, calls } = fakeSession('did:peer:2.admin', answers())
    const a = agent()
    await new AgentConnectionStore(a).put(record)
    const services = connectedAgentsServices(
      a,
      VTA,
      session,
      async () => [],
      () => FIXTURE_NOW
    )
    expect(await services.credentials.give(input)).toEqual({
      result: 'given',
      key: 'credential/urn%3Auuid%3Amembership-did-key',
      storedAs: 'presentation',
    })
    expect(calls.map((c) => c.method)).toEqual([
      'findAgentEntries',
      'task',
      'presentCredential',
      'memoryGet',
      'memoryPut',
      'findAgentEntries',
    ])
    expect(calls.every((c) => c.vtaDid === VTA)).toBe(true)
    expect(calls[1].args).toEqual([GET_02, { id: CREDENTIAL }, 30000, {}, undefined, { waitForConsent: false }])
    expect(calls[2].args[0]).toMatchObject({ id: CREDENTIAL, audience: record.agentDid, claims: ['memberOf'] })
    expect(calls[4].args[0]).toMatchObject({
      contextId: record.memoryContexts[0],
      key: 'credential/urn%3Auuid%3Amembership-did-key',
    })
    expect(await services.credentials.pendingGives()).toEqual([])
  })

  it('with the P1 switch off (ruling 9 interim) it sends nothing and answers notActive; control: on, it gives', async () => {
    setAgentRoomsEnabled(false)
    const { session, calls } = fakeSession('did:peer:2.admin', answers())
    const a = agent()
    await new AgentConnectionStore(a).put(record)
    const services = connectedAgentsServices(
      a,
      VTA,
      session,
      async () => [],
      () => FIXTURE_NOW
    )
    expect(await services.credentials.give(input)).toEqual({ result: 'refused', code: 'notActive' })
    expect(await services.credentials.pendingGives()).toEqual([])
    expect(calls).toEqual([])
    setAgentRoomsEnabled(true)
    expect((await services.credentials.give(input)).result).toBe('given')
  })

  it("K23-e's reads: with the switch off none sends anything (control: on, the pinned vault get and the item)", async () => {
    setAgentRoomsEnabled(false)
    const { session, calls } = fakeSession('did:peer:2.admin', answers())
    const a = agent()
    const services = connectedAgentsServices(
      a,
      VTA,
      session,
      async () => [],
      () => FIXTURE_NOW
    )
    const item = { contextId: record.memoryContexts[0], key: 'credential/x' }
    expect(await services.credentials.vaultCards()).toEqual([])
    expect(await services.credentials.vaultCredential(CREDENTIAL)).toBeUndefined()
    expect(await services.credentials.given()).toEqual([])
    expect(await services.credentials.memoryItem(item)).toBeUndefined()
    expect(calls).toEqual([])
    // control:
    setAgentRoomsEnabled(true)
    expect(await services.credentials.vaultCredential(CREDENTIAL)).toMatchObject({ format: 'ldp_vc' })
    await services.credentials.memoryItem(item)
    expect(calls.map((c) => c.method)).toEqual(['task', 'memoryGet'])
    expect(calls[0].args).toEqual([GET_02, { id: CREDENTIAL }, 30000, {}, undefined, { waitForConsent: false }])
    expect(calls[1].args[0]).toEqual(item)
    // The cards are the phone's own records: no VTA call.
    expect(await services.credentials.vaultCards()).toEqual([])
    expect(calls).toHaveLength(2)
  })

  it('a present with no answer leaves the give pending, offered again', async () => {
    const { session } = fakeSession('did:peer:2.admin', {
      ...answers(),
      presentCredential: () => {
        throw new Error('timed out')
      },
    })
    const a = agent()
    await new AgentConnectionStore(a).put(record)
    const services = connectedAgentsServices(
      a,
      VTA,
      session,
      async () => [],
      () => FIXTURE_NOW
    )
    expect(await services.credentials.give(input)).toEqual({ result: 'unreachable' })
    expect(await services.credentials.pendingGives()).toMatchObject([{ agentId: record.id, credentialId: CREDENTIAL }])
  })

  describe("the reconcile's step for given credentials (K23-d)", () => {
    const QUERY_01 = 'https://trusttasks.org/spec/vault/credentials/query/0.1'
    const revokedAnswers = (): Record<string, Answer> => {
      const base = answers()
      return {
        ...base,
        task: (type, payload) =>
          type === QUERY_01
            ? { credentials: [{ id: CREDENTIAL, status: 'revoked', lifecycle: 'active' }] }
            : base.task(type, payload),
      }
    }

    async function givenThenRevoked() {
      const { session, calls } = fakeSession('did:peer:2.admin', revokedAnswers())
      const a = agent()
      await new AgentConnectionStore(a).put(record)
      const services = connectedAgentsServices(
        a,
        VTA,
        session,
        async () => [],
        () => FIXTURE_NOW
      )
      expect((await services.credentials.give(input)).result).toBe('given')
      calls.length = 0
      const sendCredentialRemoved = jest.fn(async () => ({ result: 'sent' as const }))
      services.bindControl!({
        sendSettings: jest.fn(),
        resendPending: jest.fn(async () => ({ sent: [], pending: [], dropped: [] })),
        intentFor: jest.fn(async () => undefined),
        sendVdcGrant: jest.fn(),
        sendCredentialRemoved,
      } as never)
      return { services, calls, sendCredentialRemoved }
    }

    it("reads the vault's status never waiting for consent, writes the marker, and tells the agent once", async () => {
      const { services, calls, sendCredentialRemoved } = await givenThenRevoked()
      await services.reconcile()
      // K23-d-Q: one query per AGENT_CARD_QUERIES filter, never an empty one (vta 0.87.2 refuses it).
      const queries = calls.filter((c) => c.method === 'task' && c.args[0] === QUERY_01)
      expect(queries).toHaveLength(4)
      expect(queries.map((c) => c.args)).toEqual(
        GIVEN_STATUS_FILTERS.map((filter) => [
          QUERY_01,
          { ...filter, includeArchived: true, includeDeleted: true },
          30000,
          {},
          undefined,
          { waitForConsent: false },
        ])
      )
      expect(queries.every((c) => isFilteredQuery(c.args[1] as Record<string, unknown>))).toBe(true)
      const put = calls.find((c) => c.method === 'memoryPut')
      expect(put?.args[0]).toMatchObject({
        contextId: record.memoryContexts[0],
        key: 'credential/urn%3Auuid%3Amembership-did-key',
      })
      expect(JSON.parse((put?.args[0] as { value: string }).value)).toMatchObject({
        revoked: { reason: 'revoked' },
        claims: {},
      })
      expect(sendCredentialRemoved).toHaveBeenCalledTimes(1)
      expect(sendCredentialRemoved).toHaveBeenCalledWith(
        record.id,
        'Keyring: "MembershipCredential" was revoked, so it has been removed from the memory "Education". Stop using what it said.',
        { memoryId: record.memoryContexts[0], itemKey: 'credential/urn%3Auuid%3Amembership-did-key' }
      )
      await services.reconcile()
      expect(sendCredentialRemoved).toHaveBeenCalledTimes(1)
    })

    it('with the P1 switch off it reads no status, writes nothing and tells nobody; control: on, it does', async () => {
      const { services, calls, sendCredentialRemoved } = await givenThenRevoked()
      setAgentRoomsEnabled(false)
      await services.reconcile()
      expect(calls.some((c) => c.method === 'task' && c.args[0] === QUERY_01)).toBe(false)
      expect(calls.some((c) => c.method === 'memoryPut')).toBe(false)
      expect(sendCredentialRemoved).not.toHaveBeenCalled()
      setAgentRoomsEnabled(true)
      await services.reconcile()
      expect(sendCredentialRemoved).toHaveBeenCalledTimes(1)
    })
  })
})

describe('the introduction is asked for wherever an agent can have become connected (plan §3.2 step 13)', () => {
  const ADMIN = 'did:peer:2.admin'
  const A = 'did:key:z6MkIntroducedA'
  const B = 'did:key:z6MkIntroducedB'
  const flush = () => new Promise((resolve) => setImmediate(resolve))
  const nothingPending = { sent: [], pending: [], dropped: [] }

  function setup(answers: Record<string, Answer> = {}) {
    const a = agent()
    const { session, calls } = fakeSession(ADMIN, answers)
    const services = connectedAgentsServices(a, VTA, session, async () => [])
    const sendIntroduction = jest.fn(async (_id: string, _input: IntroduceInput) => ({ result: 'answered' as const }))
    const resendPending = jest.fn(async () => nothingPending)
    const bind = async () => {
      const unbind = services.bindControl!({ sendIntroduction, resendPending } as never)
      await flush()
      return unbind
    }
    return { a, store: new AgentConnectionStore(a), services, calls, sendIntroduction, resendPending, bind }
  }
  const asked = (t: ReturnType<typeof setup>) => t.sendIntroduction.mock.calls.map(([id]) => id).sort()

  it('when the control is bound: every record is handed to the sender, with the administrator DID, two lookups and nothing else', async () => {
    const t = setup()
    await t.store.put(agentRecord({ id: A }))
    // One no longer connected too: the sender signs and sends nothing for it, and drops the document it kept.
    await t.store.put(agentRecord({ id: B, state: 'revoked' }))
    await t.bind()
    expect(asked(t)).toEqual([A, B])
    for (const [, input] of t.sendIntroduction.mock.calls) {
      // No document and no type can be passed: the sender builds the one document it signs. The administrator DID
      // is the one this phone signs its grants as, from the VTA session.
      expect(Object.keys(input).sort()).toEqual(['administratorDid', 'granterDid', 'mediatorDid'])
      expect(input.administratorDid).toBe(ADMIN)
      expect(typeof input.granterDid).toBe('function')
      expect(typeof input.mediatorDid).toBe('function')
    }
  })

  it("at each reconcile, before the control's resend; CONTROL: with no control bound, nothing is asked", async () => {
    const t = setup()
    await t.store.put(agentRecord({ id: A }))
    await t.services.reconcile()
    expect(t.sendIntroduction).not.toHaveBeenCalled()
    const unbind = await t.bind()
    t.sendIntroduction.mockClear()
    await t.services.reconcile()
    expect(asked(t)).toEqual([A])
    expect(t.sendIntroduction.mock.invocationCallOrder[0]).toBeLessThan(t.resendPending.mock.invocationCallOrder[0])
    unbind()
    t.sendIntroduction.mockClear()
    await t.services.reconcile()
    expect(t.sendIntroduction).not.toHaveBeenCalled()
  })

  it('a control with no sender binds and reconciles as before', async () => {
    const t = setup()
    await t.store.put(agentRecord({ id: A }))
    t.services.bindControl!({ resendPending: t.resendPending } as never)
    await flush()
    await expect(t.services.reconcile()).resolves.toBeUndefined()
    expect(t.resendPending).toHaveBeenCalledTimes(1)
  })

  it('one agent whose introduction throws does not stop the next, the resend or the reconcile', async () => {
    const t = setup()
    await t.store.put(agentRecord({ id: A }))
    await t.store.put(agentRecord({ id: B }))
    await t.bind()
    t.sendIntroduction.mockClear()
    t.sendIntroduction.mockRejectedValueOnce(new Error('the store is closed'))
    await expect(t.services.reconcile()).resolves.toBeUndefined()
    expect(asked(t)).toEqual([A, B])
    expect(t.resendPending).toHaveBeenCalledTimes(1)
  })

  // Brendan's side's OK (Notes 01:54Z): a new agent never got its first grant or settings. Once it has taken its
  // introduction, both go, once each, marked only when the carrier took them.
  describe('the first grant and the first settings, once the introduction is taken', () => {
    const GRANT = { type: ['VerifiableCredential'], proof: { type: 'DataIntegrityProof' } }
    const taken = { result: 'sent' as const, envelopeId: 'urn:uuid:taken' }
    const notTaken = { result: 'unreachable' as const, reason: 'transport', envelopeId: 'urn:uuid:not-taken' }
    // A control bound on services over the agent `a` (a restart is new services over the same agent's records).
    const boundOn = async (
      a: Agent,
      introduction: 'answered' | 'sent' = 'answered',
      settings: unknown = taken,
      grant: unknown = taken
    ) => {
      const { session } = fakeSession(ADMIN, {})
      const services = connectedAgentsServices(a, VTA, session, async () => [])
      const sendIntroduction = jest.fn(async () => ({ result: introduction }))
      const sendVdcGrant = jest.fn(async () => grant)
      const sendSettings = jest.fn(async () => settings)
      services.bindControl!({
        sendIntroduction,
        sendVdcGrant,
        sendSettings,
        resendPending: jest.fn(async () => nothingPending),
        intentFor: jest.fn(async () => undefined),
      } as never)
      await flush()
      return { services, sendIntroduction, sendVdcGrant, sendSettings }
    }
    const withAgent = async (over: Record<string, unknown> = {}) => {
      const t = setup()
      await t.store.put(agentRecord({ id: A, vdcGrant: GRANT, ...over } as never))
      return t
    }

    it('the first answer: the grant and the settings go, each marked once taken', async () => {
      const t = await withAgent()
      const c = await boundOn(t.a)
      expect(c.sendVdcGrant.mock.calls).toEqual([[A]])
      expect(c.sendSettings.mock.calls).toEqual([[A, { locale: 'en' }]])
      expect((await t.store.get(A))?.firstSent).toEqual({ grantAt: expect.any(String), settingsAt: expect.any(String) })
    })

    it('a repeat answer, at the next reconciles, sends neither again', async () => {
      const t = await withAgent()
      const c = await boundOn(t.a)
      c.sendVdcGrant.mockClear()
      c.sendSettings.mockClear()
      await c.services.reconcile()
      await c.services.reconcile()
      expect(c.sendIntroduction.mock.calls.length).toBeGreaterThan(1)
      expect(c.sendVdcGrant).not.toHaveBeenCalled()
      expect(c.sendSettings).not.toHaveBeenCalled()
    })

    it('a restart sends only what did not go: the settings the carrier did not take, not the grant it did', async () => {
      const t = await withAgent()
      await boundOn(t.a, 'answered', notTaken)
      expect((await t.store.get(A))?.firstSent).toEqual({ grantAt: expect.any(String) })
      const again = await boundOn(t.a)
      expect(again.sendVdcGrant).not.toHaveBeenCalled()
      expect(again.sendSettings.mock.calls).toEqual([[A, { locale: 'en' }]])
      expect((await t.store.get(A))?.firstSent?.settingsAt).toEqual(expect.any(String))
    })

    it('a restart sends the grant the carrier did not take, once, and marks it then (review of #1469)', async () => {
      const t = await withAgent()
      const first = await boundOn(t.a, 'answered', taken, notTaken)
      expect(first.sendVdcGrant).toHaveBeenCalledTimes(1)
      expect((await t.store.get(A))?.firstSent).toEqual({ settingsAt: expect.any(String) })
      const again = await boundOn(t.a)
      expect(again.sendVdcGrant.mock.calls).toEqual([[A]])
      expect(again.sendSettings).not.toHaveBeenCalled()
      expect((await t.store.get(A))?.firstSent).toEqual({ grantAt: expect.any(String), settingsAt: expect.any(String) })
      await again.services.reconcile()
      expect(again.sendVdcGrant).toHaveBeenCalledTimes(1)
    })

    // Review of #1469 (IN-1228): the races and the failures.
    const bindWith = async (a: Agent, ports: Record<string, unknown>) => {
      const { session } = fakeSession(ADMIN, {})
      const services = connectedAgentsServices(a, VTA, session, async () => [])
      services.bindControl!({
        sendIntroduction: jest.fn(async () => ({ result: 'answered' })),
        sendVdcGrant: jest.fn(async () => taken),
        sendSettings: jest.fn(async () => taken),
        resendPending: jest.fn(async () => nothingPending),
        intentFor: jest.fn(async () => undefined),
        ...ports,
      } as never)
      return services
    }

    it('two answers at once (the bind and a reconcile): one grant and one settings sent', async () => {
      const t = await withAgent()
      let release: () => void = () => undefined
      const held = new Promise<void>((resolve) => (release = resolve))
      const sendVdcGrant = jest.fn(async () => {
        await held
        return taken
      })
      const sendSettings = jest.fn(async () => taken)
      const services = await bindWith(t.a, { sendVdcGrant, sendSettings })
      // The bind's run is inside the grant's send when the reconcile's answer comes.
      await flush()
      expect(sendVdcGrant).toHaveBeenCalledTimes(1)
      const reconciled = services.reconcile()
      await flush()
      release()
      await reconciled
      await flush()
      expect(sendVdcGrant).toHaveBeenCalledTimes(1)
      expect(sendSettings).toHaveBeenCalledTimes(1)
      expect((await t.store.get(A))?.firstSent).toEqual({ grantAt: expect.any(String), settingsAt: expect.any(String) })
    })

    it('a grant send that throws does not keep the settings from going, and is tried again at the next answer', async () => {
      const t = await withAgent()
      const sendVdcGrant = jest.fn(async () => taken)
      sendVdcGrant.mockRejectedValueOnce(new Error('the carrier closed'))
      const sendSettings = jest.fn(async () => taken)
      const services = await bindWith(t.a, { sendVdcGrant, sendSettings })
      await flush()
      expect(sendSettings).toHaveBeenCalledTimes(1)
      expect((await t.store.get(A))?.firstSent).toEqual({ settingsAt: expect.any(String) })
      await services.reconcile()
      expect(sendVdcGrant).toHaveBeenCalledTimes(2)
      expect(sendSettings).toHaveBeenCalledTimes(1)
      expect((await t.store.get(A))?.firstSent).toEqual({ grantAt: expect.any(String), settingsAt: expect.any(String) })
    })

    it('a grant send not taken is tried again at the next answer, and marked once taken', async () => {
      const t = await withAgent()
      const sendVdcGrant = jest.fn(async () => taken)
      sendVdcGrant.mockResolvedValueOnce(notTaken as never)
      const services = await bindWith(t.a, { sendVdcGrant })
      await flush()
      expect((await t.store.get(A))?.firstSent?.grantAt).toBeUndefined()
      await services.reconcile()
      expect(sendVdcGrant).toHaveBeenCalledTimes(2)
      expect((await t.store.get(A))?.firstSent?.grantAt).toEqual(expect.any(String))
      await services.reconcile()
      expect(sendVdcGrant).toHaveBeenCalledTimes(2)
    })

    // Review of #1469's follow-up: a run that throws before either send (the record's read) still lets the next go.
    it('a run that throws (the record cannot be read) releases the agent: the next answer sends', async () => {
      const t = await withAgent()
      const read = jest
        .spyOn(AgentConnectionStore.prototype, 'get')
        .mockRejectedValueOnce(new Error('the store is closed'))
      const sendVdcGrant = jest.fn(async () => taken)
      const sendSettings = jest.fn(async () => taken)
      try {
        const services = await bindWith(t.a, { sendVdcGrant, sendSettings })
        await flush()
        expect(read).toHaveBeenCalled()
        expect(sendVdcGrant).not.toHaveBeenCalled()
        expect(sendSettings).not.toHaveBeenCalled()
        await services.reconcile()
        expect(sendVdcGrant).toHaveBeenCalledTimes(1)
        expect(sendSettings).toHaveBeenCalledTimes(1)
        expect((await t.store.get(A))?.firstSent).toEqual({
          grantAt: expect.any(String),
          settingsAt: expect.any(String),
        })
      } finally {
        read.mockRestore()
      }
    })

    it('at the bind, the first sends come before the settings sync, so one agent is sent its settings once', async () => {
      const t = await withAgent({ answersOthers: true })
      // As the control does: once settings are sent, their intent is what the sync reads.
      let carried: { payload: Record<string, unknown> } | undefined
      const sendSettings = jest.fn(async () => {
        carried = {
          payload: {
            answersOthers: true,
            locale: 'en',
            handle: agentRecord().handle,
            memories: agentRecord().memoryContexts,
          },
        }
        return taken
      })
      const intentFor = jest.fn(async () => carried)
      await bindWith(t.a, { sendSettings, intentFor })
      await flush()
      await flush()
      expect(sendSettings).toHaveBeenCalledTimes(1)
    })

    describe('found when the agent is heard from, not at the next reconcile', () => {
      const heard = async (record: Record<string, unknown> = { introduction: { document: {} } }) => {
        const t = await withAgent(record)
        const { session } = fakeSession(ADMIN, {})
        const services = connectedAgentsServices(t.a, VTA, session, async () => [])
        let introduction: 'answered' | 'sent' = 'sent'
        const sendIntroduction = jest.fn(async () => ({ result: introduction }))
        const sendVdcGrant = jest.fn(async () => taken)
        const sendSettings = jest.fn(async () => taken)
        const listeners = new Set<(receipt: unknown) => void>()
        const unbind = services.bindControl!({
          sendIntroduction,
          sendVdcGrant,
          sendSettings,
          resendPending: jest.fn(async () => nothingPending),
          intentFor: jest.fn(async () => undefined),
          onReceipt: (listener: (receipt: unknown) => void) => {
            listeners.add(listener)
            return () => listeners.delete(listener)
          },
        } as never)
        await flush()
        sendIntroduction.mockClear()
        introduction = 'answered'
        const receive = async (receipt: unknown) => {
          listeners.forEach((l) => l(receipt))
          await flush()
          await flush()
        }
        return { t, sendIntroduction, sendVdcGrant, sendSettings, receive, unbind, listeners }
      }

      it.each(['chat', 'heartbeat', 'accepted', 'mentionReport', 'suggestNote'])(
        'a %s: that agent is looked at, and its grant and settings go',
        async (result) => {
          const c = await heard()
          await c.t.store.put(agentRecord({ id: B, introduction: { document: {} } }))
          await c.receive({ result, agentId: A })
          expect(c.sendIntroduction.mock.calls.map(([id]: unknown[]) => id)).toEqual([A])
          expect(c.sendVdcGrant.mock.calls).toEqual([[A]])
          expect(c.sendSettings.mock.calls).toEqual([[A, { locale: 'en' }]])
        }
      )

      it.each([
        'refused',
        'acceptanceRefused',
        'mentionReportRefused',
        'suggestNoteRefused',
        'notForKeyring',
        'noRecord',
      ])('CONTROL: a %s: nothing is looked at', async (result) => {
        const c = await heard()
        await c.receive({ result, agentId: A })
        expect(c.sendIntroduction).not.toHaveBeenCalled()
      })

      it.each([
        ['already known to have answered', { introduction: { document: {}, answeredAt: '2026-12-03T00:00:00Z' } }],
        ['never introduced', {}],
      ])('CONTROL: an agent %s is not looked at again', async (_name, record) => {
        const c = await heard(record)
        await c.receive({ result: 'chat', agentId: A })
        expect(c.sendIntroduction).not.toHaveBeenCalled()
      })

      it('CONTROL: an unbound control is no longer heard, and a look that fails throws nothing', async () => {
        const c = await heard()
        c.sendIntroduction.mockRejectedValueOnce(new Error('the store is closed'))
        await c.receive({ result: 'chat', agentId: A })
        expect(c.sendIntroduction).toHaveBeenCalledTimes(1)
        c.unbind()
        expect(c.listeners.size).toBe(0)
      })
    })

    it('CONTROL: an introduction not answered yet sends neither and marks nothing', async () => {
      const t = await withAgent()
      const c = await boundOn(t.a, 'sent')
      expect(c.sendVdcGrant).not.toHaveBeenCalled()
      expect(c.sendSettings).not.toHaveBeenCalled()
      expect((await t.store.get(A))?.firstSent).toBeUndefined()
    })

    it('CONTROL: an agent no longer active is sent neither', async () => {
      const t = await withAgent({ state: 'revoked' })
      const c = await boundOn(t.a)
      expect(c.sendVdcGrant).not.toHaveBeenCalled()
      expect(c.sendSettings).not.toHaveBeenCalled()
    })

    it('CONTROL: with the rooms switch off, the grant goes and the settings wait, unmarked, until it is on', async () => {
      const t = await withAgent()
      setAgentRoomsEnabled(false)
      const c = await boundOn(t.a)
      expect(c.sendVdcGrant).toHaveBeenCalledTimes(1)
      expect(c.sendSettings).not.toHaveBeenCalled()
      expect((await t.store.get(A))?.firstSent).toEqual({ grantAt: expect.any(String) })
      setAgentRoomsEnabled(true)
      await c.services.reconcile()
      expect(c.sendVdcGrant).toHaveBeenCalledTimes(1)
      expect(c.sendSettings).toHaveBeenCalledTimes(1)
    })

    it('CONTROL: no grant kept, so none is sent; the settings still go', async () => {
      const t = await withAgent({ vdcGrant: undefined })
      const c = await boundOn(t.a)
      expect(c.sendVdcGrant).not.toHaveBeenCalled()
      expect(c.sendSettings).toHaveBeenCalledTimes(1)
      expect((await t.store.get(A))?.firstSent).toEqual({ settingsAt: expect.any(String) })
    })
  })

  describe("the granter is read from the agent's entry as the VTA lists it now", () => {
    const granterFor = async (listing: unknown) => {
      const t = setup({ findAgentEntries: () => listing })
      const record = agentRecord({ id: A, agentDid: 'did:key:z6MkTheKeyItUsesNow' })
      await t.store.put(record)
      await t.bind()
      const [, input] = t.sendIntroduction.mock.calls[0]
      t.calls.length = 0
      const granter = await input.granterDid()
      return { granter, calls: t.calls, record }
    }
    const one = (entry: Record<string, unknown>) => ({ complete: true, matches: [{ entry }] })

    it('the administrator that created the entry, asked for by the device and the key the agent uses now', async () => {
      const { granter, calls, record } = await granterFor(one({ subject: 'x', createdBy: ADMIN }))
      expect(granter).toBe(ADMIN)
      expect(calls.map((c) => [c.method, c.args[0]])).toEqual([
        ['findAgentEntries', { deviceId: record.deviceId, subject: 'did:key:z6MkTheKeyItUsesNow' }],
      ])
    })

    it('a delegation names the granter before the creator does', async () => {
      const listing = one({ subject: 'x', createdBy: ADMIN, delegatedBy: 'did:peer:2.delegator' })
      expect((await granterFor(listing)).granter).toBe('did:peer:2.delegator')
    })

    it.each([
      ['a listing not read to its end', { complete: false, matches: [{ entry: { subject: 'x', createdBy: ADMIN } }] }],
      ['no entry', { complete: true, matches: [] }],
      [
        'two entries',
        {
          complete: true,
          matches: [{ entry: { subject: 'x', createdBy: ADMIN } }, { entry: { subject: 'y', createdBy: ADMIN } }],
        },
      ],
      ['an entry that names no one', one({ subject: 'x' })],
    ])('CONTROL: %s gives no granter, never a guess', async (_what, listing) => {
      expect((await granterFor(listing)).granter).toBeUndefined()
    })
  })

  it("the mediator is the record's own when it has one", async () => {
    const t = setup()
    await t.store.put({ ...agentRecord({ id: A }), mediatorDid: 'did:peer:2.the-owners-mediator' } as never)
    await t.bind()
    const [, input] = t.sendIntroduction.mock.calls[0]
    expect(await input.mediatorDid()).toBe('did:peer:2.the-owners-mediator')
  })

  describe('when no chat control is bound, the introduction not being tried is said (a line a release build keeps)', () => {
    let warn: jest.SpyInstance
    beforeEach(() => {
      warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    })
    afterEach(() => warn.mockRestore())
    const said = () =>
      warn.mock.calls.map((call) => String(call[0])).filter((line) => line.startsWith(INTRODUCTION_LOG_PREFIX))
    const NO_CONTROL = `${INTRODUCTION_LOG_PREFIX} not tried: no chat control bound`

    it('once across several reconciles, and again after a control is bound and then unbound; none with a control', async () => {
      const t = setup()
      await t.store.put(agentRecord({ id: A }))
      await t.services.reconcile()
      await t.services.reconcile()
      await t.services.reconcile()
      expect(said()).toEqual([NO_CONTROL])
      const unbind = await t.bind()
      warn.mockClear()
      await t.services.reconcile()
      await t.services.reconcile()
      expect(said()).toEqual([])
      unbind()
      await t.services.reconcile()
      await t.services.reconcile()
      expect(said()).toEqual([NO_CONTROL])
    })

    it('a confirmed pairing with no control says notTried/noControl with a shortened DID, and asks no one', async () => {
      const LONG = 'did:key:z6MkAVeryLongAgentIdentifierThatIsNotToBeLoggedInFull'
      let stateOf: ((state: never) => void) | undefined
      const create = jest.spyOn(AgentConnectDriver, 'create').mockImplementation(async (_ports, onState) => {
        stateOf = onState as never
        return { settled: async () => undefined } as never
      })
      try {
        const t = setup()
        await t.store.put(agentRecord({ id: A }))
        await t.services.driver(() => undefined)
        stateOf?.({ phase: 'confirmed', agent: { agentDid: LONG } } as never)
        await flush()
        expect(t.sendIntroduction).not.toHaveBeenCalled()
        expect(said()).toEqual([expect.stringMatching(/ to agent \d+: notTried\/noControl$/)])
        expect(said().join('')).not.toContain(LONG)
        // CONTROL: with one bound, it is introduced as before and nothing is said.
        await t.bind()
        warn.mockClear()
        t.sendIntroduction.mockClear()
        stateOf?.({ phase: 'confirmed', agent: { agentDid: A } } as never)
        await flush()
        expect(said()).toEqual([])
        expect(asked(t)).toEqual([A])
      } finally {
        create.mockRestore()
      }
    })
  })

  describe('after a pairing confirms on the screen', () => {
    let create: jest.SpyInstance
    let stateOf: ((state: never) => void) | undefined
    const settled = jest.fn(async () => undefined)
    beforeEach(() => {
      stateOf = undefined
      settled.mockClear()
      create = jest.spyOn(AgentConnectDriver, 'create').mockImplementation(async (_ports, onState) => {
        stateOf = onState as never
        return { settled } as never
      })
    })
    afterEach(() => create.mockRestore())

    it('that agent, and only that one, is introduced once its record is written', async () => {
      const t = setup()
      await t.store.put(agentRecord({ id: A }))
      await t.store.put(agentRecord({ id: B }))
      await t.bind()
      t.sendIntroduction.mockClear()
      const seen: string[] = []
      await t.services.driver((state) => void seen.push(state.phase))
      stateOf?.({ phase: 'confirmed', agent: { agentDid: B } } as never)
      await flush()
      // The screen still hears the state, and the record was waited for.
      expect(seen).toEqual(['confirmed'])
      expect(settled).toHaveBeenCalledTimes(1)
      expect(asked(t)).toEqual([B])
    })

    it('CONTROL: any other state introduces no one; and with no control bound a confirmed one waits for the bind', async () => {
      const t = setup()
      await t.store.put(agentRecord({ id: A }))
      await t.services.driver(() => undefined)
      stateOf?.({ phase: 'confirmed', agent: { agentDid: A } } as never)
      await flush()
      expect(t.sendIntroduction).not.toHaveBeenCalled()
      await t.bind()
      expect(asked(t)).toEqual([A])
      t.sendIntroduction.mockClear()
      for (const phase of ['awaitingEnrolment', 'notFinished', 'failed', 'cancelled'])
        stateOf?.({ phase, agent: { agentDid: A } } as never)
      await flush()
      expect(t.sendIntroduction).not.toHaveBeenCalled()
    })
  })
})

describe('what is known of a pairing is kept in one place, for the driver and for Remove (pairingFacts.ts)', () => {
  it("Remove on an unfinished pairing's row writes the pairing's fact where the driver's confirmation reads it", async () => {
    const a = agent()
    const { session } = fakeSession('did:peer:2.admin')
    const create = jest.spyOn(AgentConnectDriver, 'create')
    const services = connectedAgentsServices(a, VTA, session, async () => [])
    const K_T = 'did:key:z6MkWaitingRow'
    const grantedAt = Date.now() - 60_000
    await new AgentConnectionStore(a).put({
      ...agentRecord({ id: K_T, state: 'notFinished', deviceId: '' }),
      createdAt: new Date(grantedAt).toISOString(),
      expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
      pairingInFlight: { subject: K_T, grantedAt },
    })
    // The VTA lists no entry under that key (it moved): Remove cannot show it gone, and ends the pairing.
    expect(await services.actions.remove(K_T)).toEqual({ ok: false, code: 'goneUnproven' })
    await services.driver(() => undefined)
    const ports = create.mock.calls[create.mock.calls.length - 1][0]
    expect(await ports.pairings?.get(pairingIdOf(K_T, grantedAt))).toBe('ended')
    create.mockRestore()
  })

  it('a pairing end that could not be written is said in one line a release build keeps, with the count', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const reconcilePairing = jest.spyOn(AgentConnectDriver.prototype, 'reconcilePairing')
    try {
      const said = () =>
        warn.mock.calls.map((call) => String(call[0])).filter((line) => line.startsWith(PAIRING_LOG_PREFIX))
      const { session } = fakeSession('did:peer:2.admin')
      reconcilePairing.mockResolvedValueOnce({ endsNotWritten: 2 })
      await connectedAgentsServices(agent(), VTA, session, async () => []).reconcile()
      expect(said()).toEqual([`${PAIRING_LOG_PREFIX} 2 pairing end(s) not written`])
      // CONTROL: with none, nothing is said.
      warn.mockClear()
      reconcilePairing.mockResolvedValueOnce({ endsNotWritten: 0 })
      await connectedAgentsServices(agent(), VTA, session, async () => []).reconcile()
      expect(said()).toEqual([])
    } finally {
      warn.mockRestore()
      reconcilePairing.mockRestore()
    }
  })
})

describe('the reconcile is bounded in time', () => {
  const never = () => new Promise<never>(() => undefined)
  const settle = (ms: number) => jest.advanceTimersByTimeAsync(ms)
  let warn: jest.SpyInstance
  beforeEach(() => {
    jest.useFakeTimers()
    mockSteps.length = 0
    mockFailing.clear()
    warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
  })
  afterEach(() => {
    warn.mockRestore()
    jest.useRealTimers()
  })
  const seed = async (a: Agent, ...records: Parameters<typeof agentRecord>[0][]) => {
    const store = new AgentConnectionStore(a)
    for (const r of records) await store.put(agentRecord(r))
    return store
  }

  it('a step that never answers ends the run, and the steps after it still run', async () => {
    // control: without the per-step bound this reconcile never settles (the test then times out).
    const a = agent()
    await seed(a, { id: 'did:key:zActive', state: 'active' })
    const { session } = fakeSession('did:peer:2.admin', { findAgentEntries: never })
    const services = connectedAgentsServices(a, VTA, session, async () => [], Date.now, undefined, undefined, {
      stepMs: 1000,
      runMs: 600_000,
    })
    let done = false
    void services.reconcile().then(() => (done = true))
    await settle(30_000)
    expect(done).toBe(true)
    expect(mockSteps).toEqual(expect.arrayContaining(['reconcileAgents', 'sweepAgentContexts', 'reissueDueGrants']))
    expect(warn.mock.calls.map((c) => String(c[0])).some((l) => l.includes('step revoke gave no answer'))).toBe(true)
  })

  it('looking for an answer when an agent is heard from ends too, and sends nothing once its time is over', async () => {
    const a = agent()
    const id = 'did:key:zHeard'
    await seed(a, { id, state: 'active', introduction: { document: {} }, vdcGrant: { type: [] } } as never)
    const { session } = fakeSession('did:peer:2.admin', {})
    const services = connectedAgentsServices(a, VTA, session, async () => [], Date.now, undefined, undefined, {
      stepMs: 1000,
      runMs: 600_000,
    })
    const answers: ((r: unknown) => void)[] = []
    const sendIntroduction = jest.fn(() => new Promise((resolve) => answers.push(resolve)))
    const sendVdcGrant = jest.fn(async () => ({ result: 'sent', envelopeId: 'x' }))
    let hear: (r: unknown) => void = () => undefined
    services.bindControl!({
      sendIntroduction,
      sendVdcGrant,
      sendSettings: jest.fn(async () => ({ result: 'sent', envelopeId: 'x' })),
      resendPending: jest.fn(async () => ({ sent: [], pending: [], dropped: [] })),
      intentFor: jest.fn(async () => undefined),
      onReceipt: (listener: (r: unknown) => void) => ((hear = listener), () => undefined),
    } as never)
    await settle(1)
    answers.splice(0).forEach((answer) => answer({ result: 'sent' }))
    await settle(1)
    hear({ result: 'chat', agentId: id })
    await settle(1)
    expect(answers).toHaveLength(1)
    await settle(1000)
    expect(warn.mock.calls.map((c) => String(c[0])).some((l) => l.includes('step heard gave no answer'))).toBe(true)
    answers[0]({ result: 'answered' })
    await settle(1)
    expect(sendVdcGrant).not.toHaveBeenCalled()
    // CONTROL: one that answers in time sends it.
    hear({ result: 'chat', agentId: id })
    await settle(1)
    answers[1]({ result: 'answered' })
    await settle(1)
    expect(sendVdcGrant).toHaveBeenCalledTimes(1)
  })

  it('a run that does not end is abandoned as a whole, and the next reconcile starts fresh instead of joining it', async () => {
    const a = agent()
    await seed(a, { id: 'did:key:zActive', state: 'active' })
    let hang = true
    const { session, calls } = fakeSession('did:peer:2.admin', {
      findAgentEntries: () => (hang ? never() : { complete: true, matches: [] }),
    })
    const services = connectedAgentsServices(a, VTA, session, async () => [], Date.now, undefined, undefined, {
      stepMs: 10 ** 9,
      runMs: 5000,
    })
    const first = services.reconcile()
    expect(services.reconcile()).toBe(first)
    await settle(5000)
    await expect(first).resolves.toBeUndefined()
    const asked = calls.filter((c) => c.method === 'findAgentEntries').length
    hang = false
    const second = services.reconcile()
    expect(second).not.toBe(first)
    await settle(1)
    await expect(second).resolves.toBeUndefined()
    expect(calls.filter((c) => c.method === 'findAgentEntries').length).toBeGreaterThan(asked)
  })

  it('a run given up before the context sweep starts counts no sweep: the next reconcile sweeps', async () => {
    const a = agent()
    await seed(a, { id: 'did:key:zActive', state: 'active' })
    let hang = true
    const { session, calls } = fakeSession('did:peer:2.admin', {
      findAgentEntries: () => (hang ? never() : { complete: true, matches: [] }),
    })
    // A fixed clock: only a sweep that started may hold off the next one.
    const services = connectedAgentsServices(
      a,
      VTA,
      session,
      async () => [],
      () => FIXTURE_NOW,
      undefined,
      undefined,
      {
        stepMs: 1000,
        runMs: 500,
      }
    )
    const first = services.reconcile()
    await settle(60_000)
    await first
    const lists = () => calls.filter((c) => c.method === 'listContexts').length
    expect(lists()).toBe(0)
    hang = false
    const second = services.reconcile()
    await settle(60_000)
    await second
    expect(lists()).toBe(1)
  })

  it('a sweep that starts and runs out of time still counts: the next one waits its 5 minutes', async () => {
    const { session, calls } = fakeSession('did:peer:2.admin', { listContexts: never })
    const services = connectedAgentsServices(
      agent(),
      VTA,
      session,
      async () => [],
      () => FIXTURE_NOW,
      undefined,
      undefined,
      {
        stepMs: 1000,
        runMs: 600_000,
      }
    )
    const first = services.reconcile()
    await settle(60_000)
    await first
    const second = services.reconcile()
    await settle(60_000)
    await second
    expect(calls.filter((c) => c.method === 'listContexts')).toHaveLength(1)
  })

  it('a step that times out revokes, removes and changes nothing', async () => {
    const a = agent()
    const store = await seed(
      a,
      { id: 'did:key:zActive', deviceId: 'd1', state: 'active' },
      { id: 'did:key:zRevoking', deviceId: 'd2', state: 'revoking' },
      { id: 'did:key:zExpired', deviceId: 'd3', state: 'expired' }
    )
    const before = JSON.stringify(await store.list())
    const { session } = fakeSession('did:peer:2.admin', { findAgentEntries: never, revokeSubject: never })
    const services = connectedAgentsServices(a, VTA, session, async () => [], Date.now, undefined, undefined, {
      stepMs: 1000,
      runMs: 600_000,
    })
    const run = services.reconcile()
    await settle(60_000)
    await run
    expect(JSON.stringify(await store.list())).toBe(before)
    expect((await store.list()).map((r) => r.state).sort()).toEqual(['active', 'expired', 'revoking'])
  })

  it('an answer that arrives after the step was abandoned writes nothing', async () => {
    const a = agent()
    const store = await seed(a, { id: 'did:key:zActive', state: 'active' })
    const hold: { late?: (v: unknown) => void } = {}
    let first = true
    const { session } = fakeSession('did:peer:2.admin', {
      findAgentEntries: () => {
        if (!first) return { complete: true, matches: [] }
        first = false
        return new Promise((resolve) => (hold.late = resolve))
      },
    })
    const services = connectedAgentsServices(a, VTA, session, async () => [], Date.now, undefined, undefined, {
      stepMs: 1000,
      runMs: 600_000,
    })
    const run = services.reconcile()
    await settle(30_000)
    await run
    expect(hold.late).toBeDefined()
    // The listing "answers" now, and would stamp the record as reconciled (the control below).
    hold.late?.({ complete: true, matches: [] })
    await settle(1000)
    expect((await store.list())[0].lastReconciledAt).toBeUndefined()

    // control: the same answer in time is written.
    const b = agent()
    const storeB = await seed(b, { id: 'did:key:zActive', state: 'active' })
    const { session: sessionB } = fakeSession('did:peer:2.admin', {
      findAgentEntries: () => ({ complete: true, matches: [] }),
    })
    const ran = connectedAgentsServices(b, VTA, sessionB, async () => []).reconcile()
    await settle(1000)
    await ran
    expect((await storeB.list())[0].lastReconciledAt).toBeDefined()
  })

  it('a revoke a step started is joined by a user revoke of the same record, and sends revokeSubject once', async () => {
    const a = agent()
    await seed(a, { id: 'did:key:zRevoking', deviceId: 'd2', state: 'revoking' })
    const hold: { release?: () => void } = {}
    const gate = new Promise<void>((resolve) => (hold.release = resolve))
    let log: () => { method: string }[] = () => []
    const { session, calls } = fakeSession('did:peer:2.admin', {
      findAgentEntries: async () => {
        await gate
        // The entry is listed until a revoke of it has been sent.
        if (log().some((c) => c.method === 'revokeSubject')) return { complete: true, matches: [] }
        return { complete: true, matches: [{ deviceId: 'd2', entry: { subject: 'did:key:zRevoking' } }] }
      },
    })
    log = () => calls
    const services = connectedAgentsServices(a, VTA, session, async () => [], Date.now, undefined, undefined, {
      stepMs: 10 ** 9,
      runMs: 10 ** 9,
    })
    const run = services.reconcile()
    await settle(10)
    // The user's Revoke on the raw store, while the reconcile's (guarded) revoke is in flight.
    const user = revokeAgentConnection(services.revokeDeps, 'did:key:zRevoking')
    // Both would now be waiting on the VTA's listing, if they were two jobs.
    await settle(10)
    hold.release?.()
    await settle(10)
    await run
    await user
    expect(calls.filter((c) => c.method === 'revokeSubject')).toHaveLength(1)
  })

  it('a revoke left in flight by an abandoned run is joined by the next one, which then revokes once itself', async () => {
    const a = agent()
    const store = await seed(a, { id: 'did:key:zRevoking', deviceId: 'd2', state: 'revoking' })
    const hold: { release?: () => void } = {}
    const gate = new Promise<void>((resolve) => (hold.release = resolve))
    let firstListed = true
    let log: () => { method: string }[] = () => []
    const { session, calls } = fakeSession('did:peer:2.admin', {
      findAgentEntries: async () => {
        if (firstListed) {
          firstListed = false
          await gate
        }
        // The entry is listed until a revoke of it has been sent.
        if (log().some((c) => c.method === 'revokeSubject')) return { complete: true, matches: [] }
        return { complete: true, matches: [{ deviceId: 'd2', entry: { subject: 'did:key:zRevoking' } }] }
      },
    })
    log = () => calls
    const services = connectedAgentsServices(a, VTA, session, async () => [], Date.now, undefined, undefined, {
      stepMs: 10 ** 9,
      runMs: 5000,
    })
    const first = services.reconcile()
    await settle(5000)
    await first
    const second = services.reconcile()
    expect(second).not.toBe(first)
    await settle(10)
    // The abandoned run's revoke wakes and ends abandoned; the next run's own revoke then goes through, once.
    hold.release?.()
    await settle(5000)
    await expect(second).resolves.toBeUndefined()
    expect(calls.filter((c) => c.method === 'revokeSubject')).toHaveLength(1)
    expect((await store.list())[0].state).toBe('revoked')
  })

  it('a Revoke asked while the only revoke in flight is an abandoned one that never answers starts its own, once', async () => {
    const a = agent()
    const store = await seed(a, { id: 'did:key:zRevoking', deviceId: 'd2', state: 'revoking' })
    let hung = false
    let log: () => { method: string }[] = () => []
    const { session, calls } = fakeSession('did:peer:2.admin', {
      findAgentEntries: async () => {
        // The first listing never answers; every later one does.
        if (!hung) {
          hung = true
          return never()
        }
        if (log().some((c) => c.method === 'revokeSubject')) return { complete: true, matches: [] }
        return { complete: true, matches: [{ deviceId: 'd2', entry: { subject: 'did:key:zRevoking' } }] }
      },
    })
    log = () => calls
    const services = connectedAgentsServices(a, VTA, session, async () => [], Date.now, undefined, undefined, {
      stepMs: 1000,
      runMs: 600_000,
    })
    const run = services.reconcile()
    await settle(30_000)
    await run
    let outcome: unknown
    void revokeAgentConnection(services.revokeDeps, 'did:key:zRevoking').then((o) => (outcome = o))
    await settle(1000)
    expect(outcome).toEqual({ kind: 'revoked' })
    expect(calls.filter((c) => c.method === 'revokeSubject')).toHaveLength(1)
    expect((await store.list())[0].state).toBe('revoked')
  })

  it('an answer to a call made before the step was abandoned is not handed to a step that makes no further call', async () => {
    const a = agent()
    await seed(a, { id: 'did:key:zActive', state: 'active' })
    const hold: { answer?: (v: unknown) => void } = {}
    const consumed = jest.fn()
    ;(reissueDueGrants as jest.Mock).mockImplementationOnce(async (ports: { vdcSign: VdcSignPort }) => {
      // The step's one port call; what it answers is consumed at once, with no port call after it.
      consumed(await ports.vdcSign.task('probe/late', {}))
      return { reissued: [] }
    })
    const { session } = fakeSession('did:peer:2.admin', {
      task: (type: unknown) => (type === 'probe/late' ? new Promise((resolve) => (hold.answer = resolve)) : {}),
    })
    const services = connectedAgentsServices(a, VTA, session, async () => [], Date.now, undefined, undefined, {
      stepMs: 1000,
      runMs: 600_000,
    })
    const run = services.reconcile()
    await settle(30_000)
    await run
    expect(hold.answer).toBeDefined()
    hold.answer?.({ secret: 'late' })
    await settle(1000)
    expect(consumed).not.toHaveBeenCalled()
  })

  it('an abandoned run that wakes later does not clobber the entry reads a newer run made', async () => {
    const a = agent()
    await seed(a, { id: 'did:key:zActive', state: 'active' })
    const listed = { kind: 'listed', entry: { act: { stated: 'contexts', contexts: ['ctx-new'] } } } as never
    const reads = mockReadAgentEntries
    reads.mockImplementationOnce(async (_access, records) => new Map(records.map((r) => [r.id, listed])))
    const hold: { release?: () => void } = {}
    let first = true
    const { session } = fakeSession('did:peer:2.admin', {
      findAgentEntries: async () => {
        if (first) {
          first = false
          await new Promise<void>((resolve) => (hold.release = resolve))
        }
        return { complete: true, matches: [] }
      },
    })
    {
      const services = connectedAgentsServices(a, VTA, session, async () => [], Date.now, undefined, undefined, {
        stepMs: 10 ** 9,
        runMs: 5000,
      })
      const one = services.reconcile()
      await settle(5000)
      await one
      const two = services.reconcile()
      await settle(10)
      await two
      expect(services.entryContexts?.('did:key:zActive')).toEqual(['ctx-new'])
      // The first run wakes now and would reset the reads on its way out (the control: remove the abandoned check).
      hold.release?.()
      await settle(1000)
      expect(services.entryContexts?.('did:key:zActive')).toEqual(['ctx-new'])
    }
  })
})

describe('listConnections', () => {
  it('logs the class and code of a failure, never its message or what it carried, and still throws', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    try {
      const a = agent()
      const failure = Object.assign(
        new TypeError('GET https://vta.example/acl?token=SECRET-TOKEN-1 failed: {"body":"SECRET-BODY-2"}'),
        { payload: { token: 'SECRET-TOKEN-1' }, code: 'ETIMEDOUT' }
      )
      jest.spyOn(a.genericRecords, 'findAllByQuery').mockRejectedValue(failure)
      const { session } = fakeSession('did:peer:2.admin')
      const services = connectedAgentsServices(a, VTA, session, async () => [])
      await expect(services.listConnections()).rejects.toBe(failure)
      const lines = warn.mock.calls.map((c) => String(c[0]))
      expect(lines).toEqual([`${RECONCILE_LOG_PREFIX} listConnections failed: TypeError ETIMEDOUT`])
      expect(JSON.stringify(warn.mock.calls)).not.toMatch(/SECRET|vta\.example/)
    } finally {
      warn.mockRestore()
    }
  })
})

describe('reconcileGuard', () => {
  it('hands back a frozen member as it is, and the same wrapper for a member read twice', () => {
    const { guardFor, rawOf } = jest.requireActual('../reconcileGuard') as typeof import('../reconcileGuard')
    const inner = { n: 1 }
    const port = Object.freeze({ inner, call: () => 'x' })
    const g = guardFor(() => false)(port)
    // A frozen member is neither configurable nor writable: a proxy that wrapped it would throw on the read.
    expect(g.inner).toBe(inner)
    expect(g.call).toBe(g.call)
    expect(g.call()).toBe('x')
    expect(rawOf(g)).toBe(port)
    // Guarded twice (a step's guard over another's): still the one raw object.
    expect(rawOf(guardFor(() => false)(g))).toBe(port)
    expect(rawOf(port)).toBe(port)
  })
})
