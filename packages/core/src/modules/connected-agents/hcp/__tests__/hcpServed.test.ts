/**
 * HCP only where the VTA serves it (Alberto, 2026-12-02): the answer `useHcpLane` reads. Served only when the agent
 * lists both of the lane's tasks; a list without them is "not served", kept. No list, a failure and a timeout are
 * "failed": the tab draws the base list (never stuck), and the VTA is asked again later, a bounded number of times.
 */
import {
  checkHcpServed,
  HCP_DISCOVERY_MAX_ASKS,
  HCP_DISCOVERY_TIMEOUT_MS,
  HCP_LANE_TASKS,
  hcpServedKnown,
  isHcpServedFor,
  isHcpServedNow,
  recheckHcpServed,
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

  it('no list, an empty one, a failure, or no answer in time: failed (the base list, never stuck)', async () => {
    expect(await checkHcpServed(VTA, async () => undefined)).toBe('failed')
    resetHcpServedForTests()
    expect(await checkHcpServed(VTA, async () => [])).toBe('failed')
    resetHcpServedForTests()
    expect(await checkHcpServed(VTA, () => Promise.reject(new Error('no session')))).toBe('failed')
    resetHcpServedForTests()
    jest.useFakeTimers()
    try {
      const answer = checkHcpServed(VTA, () => new Promise<string[]>(() => undefined))
      expect(hcpServedKnown()).toMatchObject({ vtaDid: VTA, served: 'checking' })
      jest.advanceTimersByTime(HCP_DISCOVERY_TIMEOUT_MS)
      expect(await answer).toBe('failed')
      expect(hcpServedKnown()).toMatchObject({ vtaDid: VTA, served: 'failed' })
      expect(isHcpServedFor(VTA)).toBe(false)
    } finally {
      jest.useRealTimers()
    }
  })

  it('a failure is asked again, at most HCP_DISCOVERY_MAX_ASKS times for one VTA', async () => {
    const list = jest.fn(() => Promise.reject(new Error('offline')))
    for (let i = 0; i < HCP_DISCOVERY_MAX_ASKS + 2; i++) expect(await checkHcpServed(VTA, list)).toBe('failed')
    expect(list).toHaveBeenCalledTimes(HCP_DISCOVERY_MAX_ASKS)
  })

  it('a failure, then a list on the next ask: the answer is the list', async () => {
    const list = jest.fn<Promise<readonly string[] | undefined>, []>()
    list.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(HCP_LANE_TASKS)
    expect(await checkHcpServed(VTA, list)).toBe('failed')
    expect(await checkHcpServed(VTA, list)).toBe('served')
  })

  it('CONTROL: a definite "not served" is kept, never asked again', async () => {
    const list = jest.fn(async () => BASE)
    await checkHcpServed(VTA, list)
    await checkHcpServed(VTA, list)
    await checkHcpServed(VTA, list)
    expect(list).toHaveBeenCalledTimes(1)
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
    expect(hcpServedKnown()).toMatchObject({ vtaDid: OTHER, served: 'notServed' })
    expect(isHcpServedFor(VTA)).toBe(false)
  })

  it('no VTA administered: not served, and nothing is asked', async () => {
    const list = jest.fn(async () => HCP_LANE_TASKS)
    expect(await checkHcpServed(undefined, list)).toBe('notServed')
    expect(list).not.toHaveBeenCalled()
  })
})

describe('asking once more about a VTA kept as not serving the lane', () => {
  it('a fresh list with the lane makes it served', async () => {
    await checkHcpServed(VTA, async () => BASE)
    const fresh = jest.fn(async () => [...BASE, ...HCP_LANE_TASKS])
    expect(await recheckHcpServed(VTA, fresh)).toBe('served')
    expect(fresh).toHaveBeenCalledTimes(1)
    expect(isHcpServedFor(VTA)).toBe(true)
  })

  it('a fresh list still without it: not served', async () => {
    await checkHcpServed(VTA, async () => BASE)
    expect(await recheckHcpServed(VTA, async () => BASE)).toBe('notServed')
    expect(hcpServedKnown()).toMatchObject({ vtaDid: VTA, served: 'notServed' })
  })

  it('no list, an empty one, a failure, or no answer in time: stays not served, never served', async () => {
    await checkHcpServed(VTA, async () => BASE)
    expect(await recheckHcpServed(VTA, async () => undefined)).toBe('notServed')
    expect(await recheckHcpServed(VTA, async () => [])).toBe('notServed')
    expect(await recheckHcpServed(VTA, () => Promise.reject(new Error('offline')))).toBe('notServed')
    jest.useFakeTimers()
    try {
      const answer = recheckHcpServed(VTA, () => new Promise<string[]>(() => undefined))
      expect(hcpServedKnown()).toMatchObject({ vtaDid: VTA, served: 'checking' })
      jest.advanceTimersByTime(HCP_DISCOVERY_TIMEOUT_MS)
      expect(await answer).toBe('notServed')
    } finally {
      jest.useRealTimers()
    }
    expect(hcpServedKnown()).toMatchObject({ vtaDid: VTA, served: 'notServed', asks: 1 })
    expect(isHcpServedFor(VTA)).toBe(false)
  })

  it('CONTROL: a VTA kept as serving it, one never asked, or another VTA: nothing is asked', async () => {
    const fresh = jest.fn(async () => HCP_LANE_TASKS)
    expect(await recheckHcpServed(VTA, fresh)).toBe('failed')
    await checkHcpServed(VTA, async () => HCP_LANE_TASKS)
    expect(await recheckHcpServed(VTA, fresh)).toBe('served')
    await checkHcpServed(OTHER, async () => BASE)
    expect(await recheckHcpServed(VTA, fresh)).toBe('failed')
    expect(fresh).not.toHaveBeenCalled()
    expect(hcpServedKnown()).toMatchObject({ vtaDid: OTHER, served: 'notServed' })
  })
})
