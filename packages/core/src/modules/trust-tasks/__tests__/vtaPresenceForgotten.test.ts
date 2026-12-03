/**
 * What this phone registered with an agent (vtaPresence's pairs) is forgotten on an unlink, a revoke and a new link,
 * so the next presence tick registers again. Here: the controller's three places; vtaPresence.test.ts has the rest.
 */
import { AGENT_DEVICE_TASK, type AgentDevicePort } from '../module/vtaDevices'
import { AgentPresence, presenceRegisteredForTests, presenceRegistryForTests } from '../module/vtaPresence'
import { VtaAgentController } from '../module/vtaAgent'

const WORK = 'did:webvh:agent:work'

/** One presence tick against `vtaDid`: the pair is recorded as registered. */
async function registeredWith(vtaDid: string) {
  const port: AgentDevicePort = {
    managerDid: 'did:peer:2.this-phone',
    vtaDid,
    task: async <T>(type: string) =>
      (type === AGENT_DEVICE_TASK.list || type === AGENT_DEVICE_TASK.list03 ? { devices: [] } : {}) as T,
  }
  await new AgentPresence({ port: async () => port, platform: 'ios', onSiblingSeen: () => undefined }).tick()
  expect(presenceRegisteredForTests()).toContain(vtaDid)
}

/** A controller whose look at another agent cannot connect: the unlink goes on at once (vtaUnlinkingEvent.test.ts). */
function offline(): VtaAgentController {
  const controller = new VtaAgentController()
  controller.configure({
    lookClient: () => ({
      connect: async () => {
        throw new Error('offline')
      },
      disconnect: async () => undefined,
      task: async () => {
        throw new Error('offline')
      },
    }),
    linkStore: () =>
      ({
        get: async () => undefined,
        list: async () => [],
        set: async () => undefined,
        clear: async () => undefined,
        remove: async () => undefined,
      }) as never,
    identityStore: () => ({ forgetManager: async () => undefined }) as never,
  })
  return controller
}

beforeEach(() => presenceRegistryForTests())

describe('what this phone registered with an agent', () => {
  it('is forgotten when that agent is unlinked; CONTROL: another agent stays registered', async () => {
    await registeredWith(WORK)
    await registeredWith('did:webvh:agent:home')
    jest.useFakeTimers()
    try {
      const unlinking = offline()
        .unlinkAgent({} as never, WORK)
        .catch(() => undefined)
      await jest.runAllTimersAsync()
      await unlinking
    } finally {
      jest.useRealTimers()
    }
    expect(presenceRegisteredForTests()).toEqual(['did:webvh:agent:home'])
  })

  it("is forgotten when this phone's own agent is unlinked", async () => {
    await registeredWith(WORK)
    const controller = offline()
    ;(controller as unknown as { state: { link: unknown } }).state.link = {
      kind: 'linked',
      vtaDid: WORK,
      label: 'Work',
      linkedAt: '2026-11-01T00:00:00.000Z',
      connection: { kind: 'online' },
    }
    jest.useFakeTimers()
    try {
      const unlinking = controller.unlink({} as never).catch(() => undefined)
      await jest.runAllTimersAsync()
      await unlinking
    } finally {
      jest.useRealTimers()
    }
    expect(presenceRegisteredForTests()).toEqual([])
  })

  it('is forgotten on a revoke, and on a new link', async () => {
    const vta = new VtaAgentController() as unknown as { state: { link: unknown }; dispatch(event: unknown): void }
    await registeredWith(WORK)
    vta.state.link = {
      kind: 'linked',
      vtaDid: WORK,
      label: 'Work',
      linkedAt: '2026-11-01T00:00:00.000Z',
      connection: { kind: 'online' },
    }
    vta.dispatch({ type: 'accessRevoked', reason: 'not in ACL' })
    expect(presenceRegisteredForTests()).toEqual([])

    await registeredWith(WORK)
    vta.state.link = { kind: 'linking', vtaDid: WORK, label: 'Work' }
    vta.dispatch({ type: 'linked', linkedAt: '2026-12-03T00:00:00.000Z' })
    expect(presenceRegisteredForTests()).toEqual([])
  })
})
