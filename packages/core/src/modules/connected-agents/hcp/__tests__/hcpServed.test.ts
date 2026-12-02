/**
 * HCP only where the VTA serves it (Alberto, 2026-12-02): the answer `useHcpLane` reads. Served only when the agent
 * lists both of the lane's tasks; every other answer, a failure and a timeout are "not served", so the tab draws the
 * base list and is never stuck.
 */
import {
  checkHcpServed,
  HCP_DISCOVERY_TIMEOUT_MS,
  HCP_LANE_TASKS,
  hcpServedKnown,
  isHcpServedFor,
  isHcpServedNow,
  resetHcpServedForTests,
  subscribeHcpServed,
} from '../hcpServed'
import { HCP_GRANTS_REQUEST, HCP_GRANTS_REVOKE } from '../types'

const VTA = 'did:webvh:abc:vta.example'
const OTHER = 'did:webvh:def:other.example'
const BASE = ['https://trusttasks.org/spec/auth/whoami/0.1', 'https://trusttasks.org/spec/acl/grant/0.1']

beforeEach(() => resetHcpServedForTests())

describe('which VTAs serve the HCP lane', () => {
  it('the lane is the grant request and its revoke', () => {
    expect(HCP_LANE_TASKS).toEqual([HCP_GRANTS_REQUEST, HCP_GRANTS_REVOKE])
  })

  it('an agent listing both of the lane tasks serves it', async () => {
    expect(await checkHcpServed(VTA, async () => [...BASE, ...HCP_LANE_TASKS])).toBe('served')
    expect(isHcpServedFor(VTA)).toBe(true)
    expect(isHcpServedNow()).toBe(true)
  })

  it('an agent without them does not (a Farm VTA built without hcp)', async () => {
    expect(await checkHcpServed(VTA, async () => BASE)).toBe('notServed')
    expect(isHcpServedFor(VTA)).toBe(false)
  })

  it('listing only one of the two is not enough', async () => {
    expect(await checkHcpServed(VTA, async () => [...BASE, HCP_GRANTS_REQUEST])).toBe('notServed')
  })

  it('no list, a failure, or no answer in time: not served (fail closed to the base list)', async () => {
    expect(await checkHcpServed(VTA, async () => undefined)).toBe('notServed')
    resetHcpServedForTests()
    expect(await checkHcpServed(VTA, () => Promise.reject(new Error('no session')))).toBe('notServed')
    resetHcpServedForTests()
    jest.useFakeTimers()
    try {
      const answer = checkHcpServed(VTA, () => new Promise<string[]>(() => undefined))
      expect(hcpServedKnown()).toEqual({ vtaDid: VTA, served: 'checking' })
      jest.advanceTimersByTime(HCP_DISCOVERY_TIMEOUT_MS)
      expect(await answer).toBe('notServed')
      expect(hcpServedKnown()).toEqual({ vtaDid: VTA, served: 'notServed' })
    } finally {
      jest.useRealTimers()
    }
  })

  it('CONTROL: an answer inside the wait is the answer, not the timeout', async () => {
    jest.useFakeTimers()
    try {
      const answer = checkHcpServed(VTA, async () => HCP_LANE_TASKS)
      jest.advanceTimersByTime(HCP_DISCOVERY_TIMEOUT_MS - 1)
      expect(await answer).toBe('served')
    } finally {
      jest.useRealTimers()
    }
  })

  it('checking while asked, and listeners hear each change', async () => {
    const heard: string[] = []
    const stop = subscribeHcpServed(() => heard.push(hcpServedKnown().served))
    await checkHcpServed(VTA, async () => HCP_LANE_TASKS)
    stop()
    expect(heard).toEqual(['checking', 'served'])
  })

  it('the answer is kept for its VTA: asked once', async () => {
    const list = jest.fn(async () => HCP_LANE_TASKS)
    await checkHcpServed(VTA, list)
    await checkHcpServed(VTA, list)
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('another VTA is asked again, and an answer for the VTA left behind is dropped', async () => {
    let answerFirst: (types: string[]) => void = () => undefined
    const first = checkHcpServed(VTA, () => new Promise<string[]>((resolve) => (answerFirst = resolve)))
    await checkHcpServed(OTHER, async () => BASE)
    answerFirst([...HCP_LANE_TASKS])
    await first
    expect(hcpServedKnown()).toEqual({ vtaDid: OTHER, served: 'notServed' })
    expect(isHcpServedFor(VTA)).toBe(false)
  })

  it('no VTA administered: not served, and nothing is asked', async () => {
    const list = jest.fn(async () => HCP_LANE_TASKS)
    expect(await checkHcpServed(undefined, list)).toBe('notServed')
    expect(list).not.toHaveBeenCalled()
  })
})
