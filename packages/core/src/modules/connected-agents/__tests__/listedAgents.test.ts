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
    { name: 'Revoked', stored: { state: 'revoked' }, offers: [], hides: false },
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
              const expected = offers.includes('revoke') || offers.includes('remove')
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
      expect(await hidden(record({ state: 'revoked', grantType: 'persistent', keyChanged: true }))).toBe(true)
      expect(offered).toHaveBeenCalledWith(
        expect.objectContaining({ id: KEY, status: 'revoked', temporary: false, keyChanged: true })
      )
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

  // With the HCP switch on and a VTA that serves the lane, the AI agents screen draws the HCP list in place of these
  // records (AiAgentsScreen.tsx): a record's row is on no screen, so no record may hide a device.
  describe('with the HCP switch on as well, and a VTA that serves the lane', () => {
    beforeEach(async () => {
      await checkHcpServed('did:webvh:abc:vta.example', async () => HCP_LANE_TASKS)
    })
    afterEach(() => resetHcpServedForTests())

    it('CONTROL: on a VTA without the lane the base list is drawn, and its records hide their devices', async () => {
      setAgentConnectEnabled(true)
      setHcpEnabled(true)
      const a = agent()
      await new AgentConnectionStore(a).put(agentRecord({ deviceId: 'dev-1' }))
      resetHcpServedForTests()
      await checkHcpServed('did:webvh:abc:vta.example', async () => [])
      expect((await listedAiAgents(a, NOW)).deviceIds.has('dev-1')).toBe(true)
    })

    const STORED: Array<[string, Partial<AgentConnection>]> = [
      ['Connected', { state: 'active', grantType: 'persistent' }],
      ['Connected until', { state: 'active' }],
      ['Not finished', { state: 'notFinished' }],
      ['Expired', { state: 'expired', expiresAt: past }],
      ['Expired by the clock', { state: 'active', expiresAt: past }],
    ]
    it.each(STORED)('a "%s" record hides no device; CONTROL: with that switch off, it does', async (_name, stored) => {
      setAgentConnectEnabled(true)
      const a = agent()
      await new AgentConnectionStore(a).put(record(stored))
      setHcpEnabled(true)
      const listed = await listedAiAgents(a, NOW)
      expect([listed.deviceIds.size, listed.dids.size]).toEqual([0, 0])
      expect(devicesOfTheOwner([row], listed)).toEqual([row])
      // CONTROL: the same store, the same clock, that switch off.
      setHcpEnabled(false)
      expect(devicesOfTheOwner([row], await listedAiAgents(a, NOW))).toEqual([])
    })

    it('the records are not even read', async () => {
      setAgentConnectEnabled(true)
      setHcpEnabled(true)
      const reads = jest.fn(() => {
        throw new Error('read')
      })
      const unread = { genericRecords: new Proxy({}, { get: () => reads }) } as unknown as Agent
      expect((await listedAiAgents(unread, NOW)).dids.size).toBe(0)
      expect(reads).not.toHaveBeenCalled()
      // CONTROL: with that switch off they are.
      setHcpEnabled(false)
      await listedAiAgents(unread, NOW)
      expect(reads).toHaveBeenCalled()
    })

    it('CONTROL: that switch on with agent connect off is agent connect off: nothing is listed either way', async () => {
      const a = agent()
      await new AgentConnectionStore(a).put(record({ state: 'active' }))
      setHcpEnabled(true)
      setAgentConnectEnabled(false)
      expect(devicesOfTheOwner([row], await listedAiAgents(a, NOW))).toEqual([row])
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
