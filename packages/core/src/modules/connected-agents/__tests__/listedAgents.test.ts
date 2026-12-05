import type { Agent } from '@credo-ts/core'

import { memoryGenericRecords } from '../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { type AgentDevice, devicesOfTheOwner } from '../../trust-tasks/module/vtaDevices'
import { setAgentConnectEnabled } from '../agentConnectFlag'
import { setHcpEnabled } from '../hcp/hcpFlag'
import { checkHcpServed, HCP_LANE_TASKS, resetHcpServedForTests } from '../hcp/hcpServed'
import { listedAiAgents, rowOffersItsEnd } from '../listedAgents'
import { rowActions } from '../screens/AgentListView'
import { statusOf } from '../status'
import { AgentConnectionStore } from '../store'
import { agentRecord } from '../testing/fixtures'
import type { AgentConnection, AgentStatus } from '../types'

const agent = () => ({ genericRecords: memoryGenericRecords() }) as unknown as Agent

afterEach(() => {
  setAgentConnectEnabled(false)
  setHcpEnabled(false)
})

describe('the AI agents this phone lists, as My devices needs them', () => {
  it('with agent connect on: each record by its device and by both of its keys', async () => {
    setAgentConnectEnabled(true)
    const a = agent()
    const store = new AgentConnectionStore(a)
    const rotated = agentRecord({ id: 'did:key:zFirst', agentDid: 'did:key:zNow', deviceId: 'dev-1' })
    const unfinished = agentRecord({
      id: 'did:key:zLeft',
      agentDid: 'did:key:zLeft',
      deviceId: '',
      state: 'notFinished',
    })
    await store.put(rotated)
    await store.put(unfinished)
    const listed = await listedAiAgents(a)
    expect([...listed.deviceIds]).toEqual(['dev-1'])
    expect([...listed.dids].sort()).toEqual(['did:key:zFirst', 'did:key:zLeft', 'did:key:zNow'])
  })

  // The whole rule, as My devices applies it: a device row that reads as an AI agent, under the record's key and device.
  const KEY = 'did:key:zK'
  const row = { did: KEY, deviceId: 'dev-9', aiAgent: true } as AgentDevice
  const NOW = Date.parse('2026-12-01T09:00:00Z')
  const soon = new Date(NOW + 60 * 60 * 1000).toISOString()
  const past = new Date(NOW - 60 * 1000).toISOString()
  const record = (over: Partial<AgentConnection>) =>
    agentRecord({ id: KEY, agentDid: KEY, deviceId: 'dev-9', expiresAt: soon, ...over })

  /** What the listing does with one stored record: whether the device row under its key and device is left out. */
  const hidden = async (stored: AgentConnection, now = NOW): Promise<boolean> => {
    setAgentConnectEnabled(true)
    const a = agent()
    await new AgentConnectionStore(a).put(stored)
    return devicesOfTheOwner([row], await listedAiAgents(a, now)).length === 0
  }

  it('a record the AI agents screen draws no row for is not listed, so its device stays on My devices', async () => {
    // Written when the agent is confirmed, with its key and its device; it stays so while its grant cannot be stored.
    const pairing = record({ state: 'pairing' })
    expect(statusOf(pairing, NOW)).toBeUndefined()
    expect(await hidden(pairing)).toBe(false)
  })

  // One test per state a row can be in. `offers` is what the row shows at that moment, written out here and not asked
  // of the code, so that a change to either side fails a test.
  const ROWS: Array<{ name: string; stored: Partial<AgentConnection>; offers: string[]; hides: boolean }> = [
    { name: 'Connected', stored: { state: 'active', grantType: 'persistent' }, offers: ['revoke'], hides: true },
    { name: 'Connected until', stored: { state: 'active' }, offers: ['extend', 'revoke'], hides: true },
    { name: 'Connected, key changed', stored: { state: 'active', keyChanged: true }, offers: ['revoke'], hides: true },
    {
      name: 'Expired by the clock, not yet written',
      stored: { state: 'active', expiresAt: past },
      offers: ['connectAgain', 'remove'],
      hides: true,
    },
    { name: 'Expired', stored: { state: 'expired', expiresAt: past }, offers: ['connectAgain', 'remove'], hides: true },
    { name: 'Not finished', stored: { state: 'notFinished' }, offers: ['remove'], hides: true },
    { name: 'Revoke not confirmed', stored: { state: 'revoking' }, offers: [], hides: false },
    // Remove (12-05) takes the record off the phone; its access has already ended, so the device is not hidden.
    { name: 'Revoked', stored: { state: 'revoked' }, offers: ['connectAgain', 'remove'], hides: false },
    // Access ended (12-05): the same rule as Revoked. Its Remove ends no access, so the device is not hidden.
    {
      name: 'Access ended',
      stored: { state: 'active', entryGoneAt: past },
      offers: ['connectAgain', 'remove'],
      hides: false,
    },
  ]
  it.each(ROWS)(
    'a "$name" row offers $offers, and its device is left to the AI agents screen: $hides',
    async ({ stored, offers, hides }) => {
      const r = record(stored)
      const status = statusOf(r, NOW) as AgentStatus
      const temporary = r.grantType === 'temporary'
      expect(rowActions({ id: r.id, name: r.name, status, temporary, keyChanged: r.keyChanged })).toEqual(offers)
      expect(rowOffersItsEnd(r, NOW)).toBe(hides)
      expect(await hidden(r)).toBe(hides)
    }
  )

  it('a revoked record never hides a device: by its device, by either of its keys, or by a device registered since', async () => {
    for (const state of ['revoked', 'revoking'] as const) {
      setAgentConnectEnabled(true)
      const a = agent()
      await new AgentConnectionStore(a).put(record({ id: 'did:key:zFirst', agentDid: KEY, state }))
      const listed = await listedAiAgents(a, NOW)
      expect([state, listed.deviceIds.size, listed.dids.size]).toEqual([state, 0, 0])
      const rows = [
        row,
        { did: 'did:key:zFirst', deviceId: 'dev-9', aiAgent: true },
        { did: KEY, deviceId: 'dev-new', aiAgent: true },
      ] as AgentDevice[]
      expect(devicesOfTheOwner(rows, listed)).toEqual(rows)
    }
    // CONTROL: the same record while connected: all three rows are left to the AI agents screen.
    setAgentConnectEnabled(true)
    const a = agent()
    await new AgentConnectionStore(a).put(record({ id: 'did:key:zFirst', agentDid: KEY, state: 'active' }))
    const listed = await listedAiAgents(a, NOW)
    expect(
      devicesOfTheOwner(
        [
          row,
          { did: 'did:key:zFirst', deviceId: 'dev-9', aiAgent: true },
          { did: KEY, deviceId: 'dev-new', aiAgent: true },
        ] as AgentDevice[],
        listed
      )
    ).toEqual([])
  })

  it('a revoked record beside a connected one: only the connected one hides its device', async () => {
    setAgentConnectEnabled(true)
    const a = agent()
    const store = new AgentConnectionStore(a)
    await store.put(record({ state: 'revoked' }))
    await store.put(record({ id: 'did:key:zOther', agentDid: 'did:key:zOther', deviceId: 'dev-2', state: 'active' }))
    const other = { did: 'did:key:zOther', deviceId: 'dev-2', aiAgent: true } as AgentDevice
    expect(devicesOfTheOwner([row, other], await listedAiAgents(a, NOW))).toEqual([row])
  })

  it('an access-ended record never hides its device, by its device or either key; the same record unmarked does', async () => {
    const first: AgentDevice = { ...row, did: 'did:key:zFirst' }
    const rows = [row, first]
    setAgentConnectEnabled(true)
    const a = agent()
    await new AgentConnectionStore(a).put(record({ id: 'did:key:zFirst', entryGoneAt: past }))
    const listed = await listedAiAgents(a, NOW)
    expect([listed.deviceIds.size, listed.dids.size]).toEqual([0, 0])
    expect(devicesOfTheOwner(rows, listed)).toEqual(rows)
    // CONTROL: the same record with no mark is connected, and its device is left to the AI agents screen.
    const b = agent()
    await new AgentConnectionStore(b).put(record({ id: 'did:key:zFirst' }))
    expect(devicesOfTheOwner(rows, await listedAiAgents(b, NOW))).toEqual([])
  })

  describe("the rule is the row's own (`rowActions`), so the two cannot differ", () => {
    afterEach(() => jest.restoreAllMocks())

    it('whatever the row offers decides, for every state, grant type and key change', async () => {
      const states = ['pairing', 'notFinished', 'active', 'revoking', 'revoked', 'expired'] as const
      let seen = 0
      for (const state of states)
        for (const grantType of ['temporary', 'persistent'] as const)
          for (const keyChanged of [false, true])
            for (const expiresAt of [soon, past]) {
              const r = record({ state, grantType, keyChanged, expiresAt })
              const status = statusOf(r, NOW)
              const offers =
                status === undefined
                  ? []
                  : rowActions({ id: r.id, name: r.name, status, temporary: grantType === 'temporary', keyChanged })
              // A revoked row's Remove ends no access (12-05): it never hides a device.
              const expected = status !== 'revoked' && (offers.includes('revoke') || offers.includes('remove'))
              expect([state, grantType, keyChanged, expiresAt, await hidden(r)]).toEqual([
                state,
                grantType,
                keyChanged,
                expiresAt,
                expected,
              ])
              seen += 1
            }
      expect(seen).toBe(48)
    })

    it('a row that offers nothing hides nothing, and one that comes to offer Remove or Revoke hides again', async () => {
      const view = jest.requireActual('../screens/AgentListView') as typeof import('../screens/AgentListView')
      const offered = jest.spyOn(view, 'rowActions')
      // Nothing offered on any row: no record hides a device, also a connected one.
      offered.mockReturnValue([])
      expect(await hidden(record({ state: 'active' }))).toBe(false)
      expect(await hidden(record({ state: 'notFinished' }))).toBe(false)
      // "Connect again" or "Extend" alone ends nothing: it does not count.
      offered.mockReturnValue(['connectAgain'])
      expect(await hidden(record({ state: 'expired' }))).toBe(false)
      offered.mockReturnValue(['extend'])
      expect(await hidden(record({ state: 'active' }))).toBe(false)
      // The row is asked with what the screens give it.
      offered.mockClear()
      offered.mockReturnValue(['remove'])
      expect(await hidden(record({ state: 'revoking', grantType: 'persistent', keyChanged: true }))).toBe(true)
      expect(offered).toHaveBeenCalledWith(
        expect.objectContaining({ id: KEY, status: 'revokeNotConfirmed', temporary: false, keyChanged: true })
      )
      // A revoked row's Remove (12-05) ends no access: it never hides a device.
      expect(await hidden(record({ state: 'revoked' }))).toBe(false)
      offered.mockReturnValue(['revoke'])
      expect(await hidden(record({ state: 'revoking' }))).toBe(true)
      // A temporary grant is said to be one, and a grant past its end is asked as "Expired", by the clock given.
      offered.mockClear()
      expect(await hidden(record({ state: 'active', expiresAt: past }))).toBe(true)
      expect(offered).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'expired', temporary: true, keyChanged: false })
      )
      offered.mockClear()
      expect(await hidden(record({ state: 'active', expiresAt: past }), NOW - 2 * 60 * 1000)).toBe(true)
      expect(offered).toHaveBeenCalledWith(expect.objectContaining({ status: 'connectedUntil', temporary: true }))
      // A record with no row is not asked at all.
      offered.mockClear()
      expect(await hidden(record({ state: 'pairing' }))).toBe(false)
      expect(offered).not.toHaveBeenCalled()
    })
  })

  // 283.9: on a VTA serving HCP the AI agents tab draws these records too (its "Connected" side), so they hide their
  // devices there as on any VTA. Before, the tab drew only the HCP list and these were left unlisted.
  describe('with the HCP switch on as well, and a VTA that serves the lane', () => {
    beforeEach(async () => {
      await checkHcpServed('did:webvh:abc:vta.example', async () => HCP_LANE_TASKS)
    })
    afterEach(() => resetHcpServedForTests())

    const STORED: Array<[string, Partial<AgentConnection>]> = [
      ['Connected', { state: 'active', grantType: 'persistent' }],
      ['Connected until', { state: 'active' }],
    ]
    it.each(STORED)('a "%s" record hides its device, as on a VTA without the lane', async (_name, stored) => {
      setAgentConnectEnabled(true)
      setHcpEnabled(true)
      const a = agent()
      await new AgentConnectionStore(a).put(record(stored))
      expect(devicesOfTheOwner([row], await listedAiAgents(a, NOW))).toEqual([])
    })

    it('CONTROL: the same record with HCP off hides it too: the lane changes nothing here', async () => {
      setAgentConnectEnabled(true)
      setHcpEnabled(false)
      const a = agent()
      await new AgentConnectionStore(a).put(record({ state: 'active' }))
      expect(devicesOfTheOwner([row], await listedAiAgents(a, NOW))).toEqual([])
    })
  })

  it('CONTROL: with agent connect off nothing is listed, so My devices hides nothing: there is no AI agents screen', async () => {
    const a = agent()
    await new AgentConnectionStore(a).put(agentRecord({ deviceId: 'dev-1' }))
    setAgentConnectEnabled(false)
    const listed = await listedAiAgents(a)
    expect(listed.deviceIds.size).toBe(0)
    expect(listed.dids.size).toBe(0)
  })

  it('CONTROL: records that cannot be read list nothing: a row is hidden only on a successful read that names it', async () => {
    setAgentConnectEnabled(true)
    const broken = {
      genericRecords: new Proxy(
        {},
        {
          get: () => () => {
            throw new Error('the store is closed')
          },
        }
      ),
    } as unknown as Agent
    const listed = await listedAiAgents(broken)
    expect(listed.deviceIds.size).toBe(0)
    expect(listed.dids.size).toBe(0)
  })
})
