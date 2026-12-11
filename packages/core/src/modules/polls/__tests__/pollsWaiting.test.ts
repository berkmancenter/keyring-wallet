/**
 * The polls waiting for the member: which ones count, how Not now hides one and brings it back once at a random time
 * before its close, what is kept (never the question), and when the check asks: on opening, on coming back to the
 * foreground and hourly, never in the background and never on a screen's focus; and that a community left takes its
 * cards with it at once, even from a check under way.
 */
import type { Agent } from '@credo-ts/core'
import { act, renderHook } from '@testing-library/react-native'
import { AppState, DeviceEventEmitter } from 'react-native'

import { ROOMS_LEFT_EVENT } from '../../rooms/useMyRooms'
import { COMMUNITY_CHANGED_EVENT } from '../../trust-tasks/module/communityChanged'

import {
  POLLS_CHECK_FLOOR_MS,
  POLLS_CHECK_MS,
  dropVotedPolls,
  findPollsWaiting,
  hideOnce,
  hidePollCard,
  isHidden,
  loadHiddenPolls,
  publishPollsWaiting,
  resetPollsCheckFloor,
  resetPollsWaiting,
  returnTime,
  usePollsWaiting,
  usePollsWaitingCheck,
  type PollWaiting,
} from '../pollsWaiting'

const A = 'did:webvh:QmCommunityA:vtc.example.org'
const B = 'did:webvh:QmCommunityB:vtc.example.org'
const HOUR = 3600_000
// jestSetup fixes Date.now() at 2024-01-01.
const NOW = Date.now()
const iso = (ms: number) => new Date(ms).toISOString()
const QUESTION = 'Should we merge with the other community?'

const listed = (electionId: string, over: Record<string, unknown> = {}) => ({
  electionId,
  title: QUESTION,
  state: 'voting',
  votingOpensAt: iso(NOW - HOUR),
  votingClosesAt: iso(NOW + 100 * HOUR),
  binding: false,
  ticketHeld: false,
  ...over,
})

const waitingOn = (electionId: string, closesIn = 100 * HOUR, communityDid = A): PollWaiting => ({
  communityDid,
  electionId,
  votingClosesAt: iso(NOW + closesIn),
})

/** The agent's generic records, as this module uses them. It has no delete: hiding never deletes. */
function fakeAgent() {
  const records = new Map<string, { id: string; content: Record<string, unknown>; tags: Record<string, unknown> }>()
  const genericRecords = {
    findById: jest.fn(async (id: string) => records.get(id) ?? null),
    save: jest.fn(async (r: { id: string; content: Record<string, unknown>; tags: Record<string, unknown> }) => {
      records.set(r.id, { ...r })
    }),
    update: jest.fn(async (r: { id: string; content: Record<string, unknown>; tags: Record<string, unknown> }) => {
      records.set(r.id, { ...r })
    }),
  }
  return { agent: { genericRecords } as unknown as Agent, records }
}

beforeEach(() => {
  resetPollsWaiting()
  resetPollsCheckFloor()
})

describe('which polls wait', () => {
  test('an open poll not voted in waits; voted, on its way, closed, not open yet, not voting or hidden do not', async () => {
    const records: Record<string, object> = {
      voted: { votedAt: NOW - HOUR },
      sending: { pending: { stage: 'cast' } },
    }
    const service = {
      readPolls: jest.fn(async () => [
        listed('open'),
        listed('voted'),
        listed('sending'),
        listed('closed', { votingClosesAt: iso(NOW - 1) }),
        listed('later', { votingOpensAt: iso(NOW + HOUR) }),
        listed('tallied', { state: 'tallied' }),
        listed('hidden'),
      ]),
      record: jest.fn(async (_c: string, electionId: string) => records[electionId]),
    }
    const hidden = { [`${A} hidden`]: { closesAt: NOW + 100 * HOUR, returnAt: NOW + HOUR } }
    const found = await findPollsWaiting(service as never, [A], hidden, NOW)
    expect(found.map((p) => p.electionId)).toEqual(['open'])
    // Asked only for the polls open for voting.
    expect(service.readPolls).toHaveBeenCalledWith(A, { state: 'voting' })
  })

  test('a community that cannot be read is skipped; the others still count (control)', async () => {
    const service = {
      readPolls: jest.fn(async (c: string) => {
        if (c === A) throw new Error('not reachable')
        return [listed('open')]
      }),
      record: jest.fn(async () => undefined),
    }
    const found = await findPollsWaiting(service as never, [A, B], {}, NOW)
    expect(found).toEqual([{ communityDid: B, electionId: 'open', votingClosesAt: listed('open').votingClosesAt }])
  })

  test('what waits names the community, the poll and its close: never the question', async () => {
    const service = { readPolls: jest.fn(async () => [listed('open')]), record: jest.fn(async () => undefined) }
    const found = await findPollsWaiting(service as never, [A], {}, NOW)
    expect(JSON.stringify(found)).not.toContain(QUESTION)
  })
})

describe('Not now', () => {
  test('the first hides it until a random time before the close; it comes back then, and only then', () => {
    const poll = waitingOn('p')
    const once = hideOnce({}, poll, NOW, () => 0.5)
    const back = once[`${A} p`].returnAt as number
    expect(back).toBeGreaterThan(NOW)
    expect(back).toBeLessThan(Date.parse(poll.votingClosesAt))
    expect(isHidden(once, A, 'p', back - 1)).toBe(true)
    expect(isHidden(once, A, 'p', back)).toBe(false)
  })

  test('once it has come back, Not now hides it until the close: it comes back only once', () => {
    const poll = waitingOn('p')
    const once = hideOnce({}, poll, NOW, () => 0.5)
    const back = once[`${A} p`].returnAt as number
    const twice = hideOnce(once, poll, back + 1, () => 0.5)
    expect(twice[`${A} p`].returnAt).toBeUndefined()
    expect(isHidden(twice, A, 'p', Date.parse(poll.votingClosesAt) - 1)).toBe(true)
  })

  test('the return is never at once and never at the close, whatever the draw', () => {
    const close = NOW + 10 * HOUR
    expect(returnTime(NOW, close, () => 0)).toBe(NOW + 2 * HOUR)
    expect(returnTime(NOW, close, () => 0.999999)).toBeLessThan(NOW + 8 * HOUR + 1)
    expect(returnTime(NOW, NOW - 1, () => 0.5)).toBeUndefined()
  })

  test('a poll never hidden is not hidden (control)', () => {
    expect(isHidden({}, A, 'p', NOW)).toBe(false)
  })

  test('hidden polls that have closed drop out of the record on the next Not now', () => {
    const old = { [`${A} gone`]: { closesAt: NOW - 1 } }
    expect(Object.keys(hideOnce(old, waitingOn('p'), NOW))).toEqual([`${A} p`])
  })

  test('Not now takes the card away at once and keeps only the close and the return; undo puts both back', async () => {
    const { agent, records } = fakeAgent()
    const { result } = renderHook(() => usePollsWaiting())
    act(() => publishPollsWaiting([waitingOn('p'), waitingOn('q')]))
    expect(result.current.map((p) => p.electionId)).toEqual(['p', 'q'])
    let hide: Awaited<ReturnType<typeof hidePollCard>> | undefined
    await act(async () => {
      hide = await hidePollCard(agent, waitingOn('p'), NOW, () => 0.5)
    })
    expect(result.current.map((p) => p.electionId)).toEqual(['q'])
    expect(hide?.comesBack).toBe(true)
    const kept = (records.get('polls-card-hidden')?.content.hidden ?? {}) as Record<string, object>
    expect(Object.keys(kept)).toEqual([`${A} p`])
    expect(Object.keys(kept[`${A} p`]).sort()).toEqual(['closesAt', 'returnAt'])
    await act(async () => hide?.undo())
    expect(result.current.map((p) => p.electionId)).toEqual(['p', 'q'])
    expect(await loadHiddenPolls(agent)).toEqual({})
  })

  test('a second Not now, after it came back, says it stays hidden until the close', async () => {
    const { agent } = fakeAgent()
    const first = await hidePollCard(agent, waitingOn('p'), NOW, () => 0)
    expect(first.comesBack).toBe(true)
    const back = NOW + 20 * HOUR
    const second = await hidePollCard(agent, waitingOn('p'), back + 1, () => 0)
    expect(second.comesBack).toBe(false)
  })
})

describe('voted since the last check', () => {
  test('leaves the stack when Messages comes into focus, from this phone’s records alone', async () => {
    const { result } = renderHook(() => usePollsWaiting())
    act(() => publishPollsWaiting([waitingOn('a'), waitingOn('b')]))
    const readPolls = jest.fn()
    await act(async () =>
      dropVotedPolls({
        readPolls,
        record: async (_c: string, e: string) => (e === 'a' ? { votedAt: NOW } : undefined),
      } as never)
    )
    expect(result.current.map((p) => p.electionId)).toEqual(['b'])
    expect(readPolls).not.toHaveBeenCalled()
  })
})

describe('a community left', () => {
  const C = 'did:webvh:QmCommunityC:vtc.example.org'
  const shown = () => {
    const { result } = renderHook(() => usePollsWaiting())
    act(() => publishPollsWaiting([waitingOn('a1'), waitingOn('b1', 100 * HOUR, B), waitingOn('a2')]))
    return result
  }

  test('its cards leave the stack as soon as the leave is done; another community’s stay', () => {
    const result = shown()
    act(() => void DeviceEventEmitter.emit(ROOMS_LEFT_EVENT, A))
    expect(result.current.map((p) => p.electionId)).toEqual(['b1'])
  })

  test('leaving a community with no cards leaves every card where it was (control)', () => {
    const result = shown()
    act(() => void DeviceEventEmitter.emit(ROOMS_LEFT_EVENT, C))
    expect(result.current.map((p) => p.electionId)).toEqual(['a1', 'b1', 'a2'])
  })
})

// ---- when the check asks ----

const mockAgent = { current: undefined as Agent | undefined }
const mockService = { readPolls: jest.fn(), record: jest.fn(async () => undefined) }
const mockLinked = { current: true }
const mockMemberships: { current: Array<{ communityDid: string; personaDid?: string }> } = { current: [] }
jest.mock('@bifold/react-hooks', () => ({ useAgent: () => ({ agent: mockAgent.current }) }))
jest.mock('../usePolls', () => ({ usePollService: () => mockService }))
jest.mock('../../trust-tasks/module/vtaAgent', () => ({
  vtaAgent: {
    subscribe: () => () => undefined,
    getState: () => ({ link: { kind: mockLinked.current ? 'linked' : 'none' } }),
  },
}))
jest.mock('../../trust-tasks/module/VtiCommunityStore', () => ({
  isCurrentMembership: () => true,
  GenericRecordsCommunityStore: class {
    async listMemberships() {
      return mockMemberships.current
    }
  },
}))

describe('when the check asks', () => {
  let appState: (state: string) => void
  beforeEach(() => {
    jest.useFakeTimers()
    mockAgent.current = fakeAgent().agent
    mockLinked.current = true
    mockMemberships.current = [{ communityDid: A }, { communityDid: A }, { communityDid: B }]
    mockService.readPolls.mockReset().mockResolvedValue([listed('open')])
    jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, handler: (s: string) => void) => {
      appState = handler
      return { remove: () => undefined }
    }) as never)
    Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true })
  })
  // Each test's hook goes when it ends, so its hourly timer can't fire into the next test.
  const mounted: Array<() => void> = []
  const mount = () => mounted.push(renderHook(() => usePollsWaitingCheck()).unmount)
  afterEach(() => {
    mounted.splice(0).forEach((unmount) => unmount())
    jest.useRealTimers()
  })

  const flush = async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve()
  }

  test('on opening, once per community; again an hour later', async () => {
    mount()
    await act(flush)
    expect(mockService.readPolls).toHaveBeenCalledTimes(2)
    await act(async () => {
      jest.advanceTimersByTime(POLLS_CHECK_MS - 1)
      await flush()
    })
    expect(mockService.readPolls).toHaveBeenCalledTimes(2)
    await act(async () => {
      jest.advanceTimersByTime(1)
      await flush()
    })
    expect(mockService.readPolls).toHaveBeenCalledTimes(4)
  })

  test('never in the background; again on coming back to the foreground', async () => {
    mount()
    await act(flush)
    mockService.readPolls.mockClear()
    await act(async () => appState('background'))
    await act(async () => {
      jest.advanceTimersByTime(3 * POLLS_CHECK_MS)
      await flush()
    })
    expect(mockService.readPolls).not.toHaveBeenCalled()
    await act(async () => {
      appState('active')
      await flush()
    })
    expect(mockService.readPolls).toHaveBeenCalledTimes(2)
  })

  // The check read the memberships, then the leave was done while each community was still being asked. What the
  // stack shows once A has answered (B still asked), then once both have.
  const checkAcrossALeave = async (leave: boolean) => {
    const answers: Array<() => void> = []
    mockService.readPolls.mockImplementation(
      (community: string) =>
        new Promise((resolve) => answers.push(() => resolve([listed(community === A ? 'inA' : 'inB')])))
    )
    const { result } = renderHook(() => usePollsWaiting())
    mount()
    await act(flush)
    expect(answers).toHaveLength(2)
    if (leave) act(() => void DeviceEventEmitter.emit(ROOMS_LEFT_EVENT, A))
    const seen: string[][] = []
    for (const answer of answers) {
      await act(async () => {
        answer()
        await flush()
      })
      seen.push(result.current.map((p) => p.electionId))
    }
    return seen
  }

  test('a check under way when a community is left shows none of that community, not even for a moment', async () => {
    expect(await checkAcrossALeave(true)).toEqual([[], ['inB']])
  })

  test('the same check with no leave shows each community as it answers (control)', async () => {
    expect(await checkAcrossALeave(false)).toEqual([['inA'], ['inA', 'inB']])
  })

  const C = 'did:webvh:QmCommunityC:vtc.example.org'
  const membershipSaved = (communityDid: string, what = 'membership') =>
    act(async () => {
      DeviceEventEmitter.emit(COMMUNITY_CHANGED_EVENT, { communityDid, what })
      await flush()
    })
  const asked = () => mockService.readPolls.mock.calls.map(([community]) => community)
  const D = 'did:webvh:QmCommunityD:vtc.example.org'
  const E = 'did:webvh:QmCommunityE:vtc.example.org'
  // Each community lists one poll, named for it: A lists inA.
  const byCommunity = (community: string) => [listed('in' + community.split(':')[2].replace('QmCommunity', ''))]
  const checksAsked = () => asked().filter((c) => c === A).length

  test('a community just joined shows its polls at once, inside the floor, without waiting for the hour', async () => {
    mockService.readPolls.mockImplementation(async (community: string) => byCommunity(community))
    const { result } = renderHook(() => usePollsWaiting())
    mount()
    await act(flush)
    mockService.readPolls.mockClear()
    mockMemberships.current = [...mockMemberships.current, { communityDid: C }]
    await membershipSaved(C)
    expect(asked()).toContain(C)
    expect(result.current.map((p) => p.electionId)).toEqual(['inA', 'inB', 'inC'])
  })

  test('a membership written again with no community added or gone asks no one (control)', async () => {
    mount()
    await act(flush)
    mockService.readPolls.mockClear()
    mockMemberships.current = [{ communityDid: B }, { communityDid: A }]
    await membershipSaved(A)
    expect(mockService.readPolls).not.toHaveBeenCalled()
  })

  test('one community swapped for another, the count the same, still asks', async () => {
    mount()
    await act(flush)
    mockService.readPolls.mockClear()
    mockMemberships.current = [{ communityDid: A }, { communityDid: C }]
    await membershipSaved(C)
    expect(asked()).toContain(C)
  })

  test('only a membership change asks: another change to a community, even with a new membership, waits (control)', async () => {
    mount()
    await act(flush)
    mockService.readPolls.mockClear()
    mockMemberships.current = [...mockMemberships.current, { communityDid: C }]
    await membershipSaved(C, 'ticket')
    expect(mockService.readPolls).not.toHaveBeenCalled()
  })

  test('memberships written all at once, then heard one by one, ask once', async () => {
    mockService.readPolls.mockImplementation(async (community: string) => byCommunity(community))
    const { result } = renderHook(() => usePollsWaiting())
    mount()
    await act(flush)
    mockService.readPolls.mockClear()
    mockMemberships.current = [
      ...mockMemberships.current,
      { communityDid: C },
      { communityDid: D },
      { communityDid: E },
    ]
    await act(async () => {
      for (const c of [C, D, E])
        DeviceEventEmitter.emit(COMMUNITY_CHANGED_EVENT, { communityDid: c, what: 'membership' })
      await flush()
    })
    expect(checksAsked()).toBe(1)
    expect(result.current.map((p) => p.electionId)).toEqual(['inA', 'inB', 'inC', 'inD', 'inE'])
  })

  test('memberships written one by one while a check asks cost one check after it, not one each', async () => {
    const late: Array<() => void> = []
    let holdB = false
    mockService.readPolls.mockImplementation((community: string) =>
      holdB && community === B
        ? new Promise((resolve) => late.push(() => resolve(byCommunity(B))))
        : Promise.resolve(byCommunity(community))
    )
    const { result } = renderHook(() => usePollsWaiting())
    mount()
    await act(flush)
    mockService.readPolls.mockClear()
    holdB = true
    for (const c of [C, D, E]) {
      mockMemberships.current = [...mockMemberships.current, { communityDid: c }]
      await membershipSaved(c)
    }
    expect(checksAsked()).toBe(1)
    holdB = false
    await act(async () => {
      late.forEach((answer) => answer())
      await flush()
    })
    expect(checksAsked()).toBe(2)
    expect(result.current.map((p) => p.electionId)).toEqual(['inA', 'inB', 'inC', 'inD', 'inE'])
  })

  test('a join heard as the app goes to the background is asked on coming back, inside the floor', async () => {
    const late: Array<() => void> = []
    let holdB = false
    mockService.readPolls.mockImplementation((community: string) =>
      holdB && community === B
        ? new Promise((resolve) => late.push(() => resolve(byCommunity(B))))
        : Promise.resolve(byCommunity(community))
    )
    const { result } = renderHook(() => usePollsWaiting())
    mount()
    await act(flush)
    holdB = true
    mockMemberships.current = [...mockMemberships.current, { communityDid: C }]
    await membershipSaved(C)
    mockMemberships.current = [...mockMemberships.current, { communityDid: D }]
    await membershipSaved(D)
    await act(async () => appState('background'))
    holdB = false
    await act(async () => {
      late.forEach((answer) => answer())
      await flush()
    })
    mockService.readPolls.mockClear()
    await act(async () => {
      appState('active')
      await flush()
    })
    expect(asked()).toContain(D)
    expect(result.current.map((p) => p.electionId)).toEqual(['inA', 'inB', 'inC', 'inD'])
  })

  // C is joined, and the app goes to the background before (cutOff) or after the check the join started has finished;
  // then it comes back, `away` later. Who is asked on coming back, and what the stack shows.
  const joinThenSwitchApps = async (cutOff: boolean, away: number) => {
    const late: Array<() => void> = []
    let hold = false
    mockService.readPolls.mockImplementation((community: string) =>
      hold
        ? new Promise((resolve) => late.push(() => resolve(byCommunity(community))))
        : Promise.resolve(byCommunity(community))
    )
    const { result } = renderHook(() => usePollsWaiting())
    mount()
    await act(flush)
    hold = cutOff
    mockMemberships.current = [...mockMemberships.current, { communityDid: C }]
    await membershipSaved(C)
    expect(asked()).toContain(C)
    await act(async () => appState('background'))
    hold = false
    await act(async () => {
      late.forEach((answer) => answer())
      await flush()
    })
    mockService.readPolls.mockClear()
    await act(async () => void jest.advanceTimersByTime(away))
    await act(async () => {
      appState('active')
      await flush()
    })
    return { asked: asked(), shown: result.current.map((p) => p.electionId) }
  }

  test('a lone join whose check is cut off by the background is asked on coming back, inside the floor', async () => {
    expect(await joinThenSwitchApps(true, 0)).toEqual({ asked: [A, B, C], shown: ['inA', 'inB', 'inC'] })
  })

  test('the same cut-off join is asked on coming back past the floor (control)', async () => {
    expect(await joinThenSwitchApps(true, POLLS_CHECK_FLOOR_MS)).toEqual({
      asked: [A, B, C],
      shown: ['inA', 'inB', 'inC'],
    })
  })

  test('a check that finished before the background keeps the floor: coming back at once asks no one (control)', async () => {
    expect(await joinThenSwitchApps(false, 0)).toEqual({ asked: [], shown: ['inA', 'inB', 'inC'] })
  })

  // Just joined C, whose read fails in the very check the join started: the polls of A and B show, C's don't.
  const joinWithReadFailing = async (failing: { current: boolean }) => {
    mockService.readPolls.mockImplementation(async (community: string) => {
      if (community === C && failing.current) throw new Error('unreachable')
      return byCommunity(community)
    })
    const { result } = renderHook(() => usePollsWaiting())
    mount()
    await act(flush)
    mockMemberships.current = [...mockMemberships.current, { communityDid: C }]
    await membershipSaved(C)
    mockService.readPolls.mockClear()
    return result
  }
  const pass = (ms: number) => act(async () => void jest.advanceTimersByTime(ms))

  test('a community that could not be read is asked again at the next membership written, the communities unchanged', async () => {
    const failing = { current: true }
    const result = await joinWithReadFailing(failing)
    expect(result.current.map((p) => p.electionId)).toEqual(['inA', 'inB'])
    failing.current = false
    await pass(POLLS_CHECK_FLOOR_MS)
    await membershipSaved(C)
    expect(asked()).toContain(C)
    expect(result.current.map((p) => p.electionId)).toEqual(['inA', 'inB', 'inC'])
    // It has answered now, so the next membership written asks no one.
    mockService.readPolls.mockClear()
    await pass(POLLS_CHECK_FLOOR_MS)
    await membershipSaved(C)
    expect(mockService.readPolls).not.toHaveBeenCalled()
  })

  test('with every community read, the next membership written asks no one, past the floor too (control)', async () => {
    await joinWithReadFailing({ current: false })
    await pass(POLLS_CHECK_FLOOR_MS)
    await membershipSaved(C)
    expect(mockService.readPolls).not.toHaveBeenCalled()
  })

  test('a community that stays unreachable costs one check a minute at most, however many memberships are written', async () => {
    await joinWithReadFailing({ current: true })
    for (let i = 0; i < 5; i++) await membershipSaved(C)
    expect(checksAsked()).toBe(0)
    await pass(POLLS_CHECK_FLOOR_MS)
    for (let i = 0; i < 5; i++) await membershipSaved(C)
    expect(checksAsked()).toBe(1)
  })

  test("a check that could not read this phone's own records asked no one, so the next membership written asks", async () => {
    mount()
    await act(flush)
    mockService.readPolls.mockClear()
    const findById = mockAgent.current?.genericRecords.findById as unknown as jest.Mock
    findById.mockRejectedValueOnce(new Error('store closed'))
    mockMemberships.current = [...mockMemberships.current, { communityDid: C }]
    await membershipSaved(C)
    expect(mockService.readPolls).not.toHaveBeenCalled()
    await membershipSaved(C)
    expect(asked()).toContain(C)
  })

  // A phone with several agents: two identities members of A. Leaving as one drops A's cards at once (the leave);
  // the next check reads the memberships and, the other identity still a member, puts them back.
  const leaveAsOneOf = async (others: Array<{ communityDid: string; personaDid?: string }>) => {
    mockService.readPolls.mockImplementation(async (community: string) => byCommunity(community))
    mockMemberships.current = [
      { communityDid: A, personaDid: 'did:key:one' },
      { communityDid: A, personaDid: 'did:key:two' },
      { communityDid: B },
    ]
    const { result } = renderHook(() => usePollsWaiting())
    mount()
    await act(flush)
    mockMemberships.current = others
    act(() => void DeviceEventEmitter.emit(ROOMS_LEFT_EVENT, A))
    const atTheLeave = result.current.map((p) => p.electionId)
    await act(async () => {
      jest.advanceTimersByTime(POLLS_CHECK_MS)
      await flush()
    })
    return [atTheLeave, result.current.map((p) => p.electionId)]
  }

  test('two identities in one community: leaving as one drops its cards, and the next check puts them back', async () => {
    expect(await leaveAsOneOf([{ communityDid: A, personaDid: 'did:key:two' }, { communityDid: B }])).toEqual([
      ['inB'],
      ['inA', 'inB'],
    ])
  })

  test('with no identity left a member there, the next check does not put them back (control)', async () => {
    expect(await leaveAsOneOf([{ communityDid: B }])).toEqual([['inB'], ['inB']])
  })

  test('nothing is asked without a linked agent (control for the opening check)', async () => {
    mockLinked.current = false
    mount()
    await act(flush)
    expect(mockService.readPolls).not.toHaveBeenCalled()
  })
})
