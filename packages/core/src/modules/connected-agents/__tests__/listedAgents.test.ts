import type { Agent } from '@credo-ts/core'

import { memoryGenericRecords } from '../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { type AgentDevice, devicesOfTheOwner } from '../../trust-tasks/module/vtaDevices'
import { setAgentConnectEnabled } from '../agentConnectFlag'
import { listedAiAgents } from '../listedAgents'
import { statusOf } from '../status'
import { AgentConnectionStore } from '../store'
import { agentRecord } from '../testing/fixtures'

const agent = () => ({ genericRecords: memoryGenericRecords() }) as unknown as Agent

afterEach(() => setAgentConnectEnabled(false))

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

  it('a record the AI agents screen draws no row for is not listed, so its device stays on My devices', async () => {
    setAgentConnectEnabled(true)
    const a = agent()
    const store = new AgentConnectionStore(a)
    // Written when the agent is confirmed, with its key and its device; it stays so while its grant cannot be stored.
    const pairing = agentRecord({ id: 'did:key:zK', agentDid: 'did:key:zK', deviceId: 'dev-9', state: 'pairing' })
    await store.put(pairing)
    expect(statusOf(pairing, Date.now())).toBeUndefined()
    const listed = await listedAiAgents(a)
    expect(listed.deviceIds.size).toBe(0)
    expect(listed.dids.size).toBe(0)
    // The whole rule, as My devices applies it: the row is still there.
    const row = { did: 'did:key:zK', deviceId: 'dev-9', aiAgent: true } as AgentDevice
    expect(devicesOfTheOwner([row], listed)).toEqual([row])

    // CONTROL: the same record once it has a row ("Not finished", "Connected", …) is listed, and the row is left out.
    for (const state of ['notFinished', 'active', 'revoking', 'revoked', 'expired'] as const) {
      await store.put({ ...pairing, state })
      const now = await listedAiAgents(a)
      expect([state, [...now.deviceIds], [...now.dids]]).toEqual([state, ['dev-9'], ['did:key:zK']])
      expect(devicesOfTheOwner([row], now)).toEqual([])
    }
  })

  it("the rule is the list's own: every record is listed exactly when it has a status there", async () => {
    setAgentConnectEnabled(true)
    const a = agent()
    const store = new AgentConnectionStore(a)
    const states = ['pairing', 'notFinished', 'active', 'revoking', 'revoked', 'expired'] as const
    for (const [i, state] of states.entries())
      await store.put(agentRecord({ id: `did:key:z${i}`, agentDid: `did:key:z${i}`, deviceId: `dev-${i}`, state }))
    const now = Date.now()
    const listed = await listedAiAgents(a, now)
    for (const record of await store.list())
      expect([record.state, listed.deviceIds.has(record.deviceId)]).toEqual([
        record.state,
        statusOf(record, now) !== undefined,
      ])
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
