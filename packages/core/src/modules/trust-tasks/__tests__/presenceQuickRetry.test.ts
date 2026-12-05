/**
 * Presence after a failed tick, and one presence loop at a time (as seen on a phone): back in the foreground the link
 * read online while the agent client was not connected yet, so the start-up steps failed with "not connected", and
 * nothing tried again until the loop happened to restart; the loop had also started twice, 30 ms apart.
 *
 * A tick that fails for a passing reason (not a refusal from the agent) is tried once more 15 s later: once per failure
 * streak, never closer than 15 s to the tick before it, and not after a stop. A second start of the loop stops the
 * running one, so there is never more than one.
 */
import { renderHook } from '@testing-library/react-native'

import { forgetAllVersions } from '../module/taskVersions'
import { AGENT_DEVICE_TASK, type AgentDevicePort } from '../module/vtaDevices'
import {
  AgentPresence,
  PRESENCE_QUICK_RETRY_MS,
  presenceLoopRunningForTests,
  presenceRegistryForTests,
  useAgentPresence,
} from '../module/vtaPresence'
import { VtiRefusal } from '../module/vtiAgent'

const ME = 'did:peer:2.this-phone'
const T0 = Date.parse('2026-12-04T21:36:37Z')

/** An agent that answers every device task, or fails each with `fail` while it is set. */
function world() {
  let now = T0
  let fail: (() => Error) | undefined
  const asked: string[] = []
  const port: AgentDevicePort = {
    managerDid: ME,
    vtaDid: 'did:webvh:agent',
    task: async <T>(type: string) => {
      asked.push(type)
      if (fail) throw fail()
      if (type === AGENT_DEVICE_TASK.list03) return { devices: [] } as T
      return {} as T
    },
  }
  const scheduled: { fn: () => void; ms: number; cancelled: boolean }[] = []
  const presence = new AgentPresence({
    port: async () => port,
    platform: 'ios',
    now: () => new Date(now),
    onSiblingSeen: () => undefined,
    schedule: (fn, ms) => {
      const job = { fn, ms, cancelled: false }
      scheduled.push(job)
      return () => {
        job.cancelled = true
      }
    },
  })
  return {
    presence,
    asked,
    scheduled,
    notConnected: () => (fail = () => new Error('[TrustTasks:VtaClient] not connected')),
    refusing: () => (fail = () => new VtiRefusal('permissionDenied', 'DID not in ACL: did:peer:2.this-phone')),
    up: () => (fail = undefined),
    later: (ms: number) => (now += ms),
    /** Run the newest scheduled job that is not cancelled, as its timer would. */
    fire: async () => {
      const job = [...scheduled].reverse().find((j) => !j.cancelled)
      job?.fn()
      await new Promise((r) => setImmediate(r))
    },
  }
}

/** The log's warnings, caught so the test can read them (releaseWarn writes through console.warn). */
let warn: jest.SpyInstance
beforeEach(() => {
  forgetAllVersions()
  presenceRegistryForTests()
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => jest.restoreAllMocks())

describe('presence after a failed tick', () => {
  it('a passing failure is tried once more, 15 s later, and that try succeeds', async () => {
    const w = world()
    w.notConnected()
    await w.presence.tick()
    expect(w.scheduled).toHaveLength(1)
    expect(w.scheduled[0].ms).toBe(PRESENCE_QUICK_RETRY_MS)
    w.up()
    w.later(PRESENCE_QUICK_RETRY_MS)
    const before = w.asked.length
    await w.fire()
    expect(w.asked.length).toBeGreaterThan(before)
    expect(w.asked).toContain(AGENT_DEVICE_TASK.register)
  })

  it('one quick try per failure streak: a second failure waits for the regular tick', async () => {
    const w = world()
    w.notConnected()
    await w.presence.tick()
    w.later(PRESENCE_QUICK_RETRY_MS)
    await w.fire()
    expect(w.scheduled).toHaveLength(1)
    // After a tick that passes, the next failure may be tried quickly again.
    w.up()
    w.later(PRESENCE_QUICK_RETRY_MS)
    await w.presence.tick()
    w.notConnected()
    w.later(PRESENCE_QUICK_RETRY_MS)
    await w.presence.tick()
    expect(w.scheduled).toHaveLength(2)
  })

  it("the agent's own refusal is not tried quickly", async () => {
    const w = world()
    w.refusing()
    await w.presence.tick()
    expect(w.scheduled).toHaveLength(0)
  })

  it('a stop cancels the quick try, and a cancelled try does not tick', async () => {
    const w = world()
    w.notConnected()
    await w.presence.tick()
    w.presence.stop()
    expect(w.scheduled[0].cancelled).toBe(true)
    const before = w.asked.length
    w.later(PRESENCE_QUICK_RETRY_MS)
    w.scheduled[0].fn()
    await new Promise((r) => setImmediate(r))
    expect(w.asked).toHaveLength(before)
  })

  it('the quick try is skipped when another tick ran less than 15 s before it', async () => {
    const w = world()
    w.notConnected()
    await w.presence.tick()
    w.later(PRESENCE_QUICK_RETRY_MS - 5000)
    await w.presence.tick()
    w.later(5000 - 1)
    const before = w.asked.length
    w.scheduled[0].fn()
    await new Promise((r) => setImmediate(r))
    expect(w.asked).toHaveLength(before)
  })
})

describe('one presence loop at a time', () => {
  it('a second start stops the running loop; each stop ends only its own', () => {
    jest.useFakeTimers()
    try {
      const port = jest.fn(async () => undefined)
      const first = renderHook(() => useAgentPresence(port))
      expect(presenceLoopRunningForTests()).toBe(true)
      const second = renderHook(() => useAgentPresence(port))
      expect(presenceLoopRunningForTests()).toBe(true)
      expect(warn.mock.calls.flat().join('\n')).toContain('a second start replaced the running loop')
      // The first one's cleanup leaves the second running.
      first.unmount()
      expect(presenceLoopRunningForTests()).toBe(true)
      second.unmount()
      expect(presenceLoopRunningForTests()).toBe(false)
    } finally {
      jest.useRealTimers()
    }
  })
})
