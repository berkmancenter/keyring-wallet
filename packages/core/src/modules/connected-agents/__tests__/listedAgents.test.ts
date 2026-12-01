import type { Agent } from '@credo-ts/core'

import { memoryGenericRecords } from '../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { setAgentConnectEnabled } from '../agentConnectFlag'
import { listedAiAgents } from '../listedAgents'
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
