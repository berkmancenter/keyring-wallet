/**
 * New posts appear while a room is open: every ten seconds while it is in view and the app is in the foreground,
 * the room is listed from the newest version held, and only what is new or changed is read. A poll never queues
 * behind a listing still being asked, a failed one waits two ticks, and one that finds nothing redraws nothing.
 * Timers are stepped one interval at a time, and each test counts the asks.
 */
import { act, renderHook } from '@testing-library/react-native'
import React from 'react'
import { AppState } from 'react-native'

import { setAgentConnectEnabled } from '../../connected-agents/agentConnectFlag'
import { setAgentRoomsEnabled } from '../../connected-agents/agentRoomsFlag'
import { ConnectedAgentsProvider, type ConnectedAgentsServices } from '../../connected-agents/ConnectedAgentsProvider'
import { agentRecord } from '../../connected-agents/testing/fixtures'

import { toInertText } from '../inertText'
import { PENDING_WRITE_MAX_MS } from '../pendingRecordWrites'
import { isChatPost, readMarkerOf, type RoomPost } from '../roomPosts'
import { logRef } from '../roomsLogWords'
import { RoomsRefused, type Note, type NoteList, type NoteSummary, type RoomsService } from '../types'
import { useInViewAndActive } from '../useInViewAndActive'
import {
  mergeNewer,
  newestVersion,
  POLL_SKIPS_AFTER_FAILURE,
  POSTS_PAGE,
  ROOM_POLL_MS,
  ROOM_WATCHED_POLL_MS,
  type RoomPosts,
  useRoomPosts,
} from '../useRoomPosts'

let mockFocused = true
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('../../../../__mocks__/@react-navigation/native'),
  useIsFocused: () => mockFocused,
}))

const ROOM = 'did:webvh:r:one'
const ME = { did: 'did:peer:2.me' }
const CONSISTENT = { verdict: 'consistent' as const, detail: '' }

const note = (key: string, version: number, over: Partial<Note> = {}): Note => ({
  key,
  version,
  status: 'active',
  pinned: false,
  updatedAt: `2026-10-29T09:${String(version).padStart(2, '0')}:00Z`,
  author: { did: 'did:peer:them' },
  body: toInertText(`post ${key} v${version}`),
  flags: { containsLink: false, looksLikeInstruction: false },
  check: CONSISTENT,
  ...over,
})
const summaryOf = ({ body: _b, flags: _f, check: _c, ...summary }: Note): NoteSummary => summary

/** A room whose records the test changes; listing honours `sinceVersion` as the host does. */
const roomWith = (initial: Note[]) => {
  const records = new Map(initial.map((n) => [n.key, n]))
  // The room's last prune, as browse 0.3 passes it on: every answer carries it, the full listing and a poll alike.
  let lastPrune: NoteList['lastPrune']
  const service = {
    listNotes: jest.fn(async (_roomId: string, options: { sinceVersion?: number } = {}): Promise<NoteList> => {
      const since = options.sinceVersion ?? 0
      return {
        notes: [...records.values()].filter((n) => n.version > since).map(summaryOf),
        complete: true,
        check: CONSISTENT,
        ...(lastPrune ? { lastPrune } : {}),
      }
    }),
    readNote: jest.fn(async (_roomId: string, key: string) => {
      const found = records.get(key)
      if (!found) throw new Error('no such post')
      return found
    }),
  }
  return {
    service: service as unknown as RoomsService & { listNotes: jest.Mock; readNote: jest.Mock },
    write: (n: Note) => records.set(n.key, n),
    /** The host removes these records outright, tombstones included, at room version `version`. */
    prune: (keys: string[], version: number) => {
      for (const key of keys) records.delete(key)
      lastPrune = { version, prunedAt: '2026-10-30T12:00:00Z', removed: keys.length }
    },
  }
}

/** The polls only: the listings asked with a version to start from. */
const polls = (service: { listNotes: jest.Mock }) =>
  service.listNotes.mock.calls.filter(([, options]) => options?.sinceVersion !== undefined)

let onAppState: ((state: string) => void) | undefined
beforeEach(() => {
  jest.useFakeTimers()
  mockFocused = true
  onAppState = undefined
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, listener: (s: string) => void) => {
    onAppState = listener
    return { remove: jest.fn() }
  }) as never)
})
afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
})

const flush = () => act(async () => undefined)
/** One poll interval, then the promises it started. */
const tick = async () => {
  await act(async () => jest.advanceTimersByTime(ROOM_POLL_MS))
  await flush()
}

const open = async (service: RoomsService, live = true) => {
  const hook = renderHook<RoomPosts, { inView: boolean }>(
    ({ inView }) => useRoomPosts(service, ROOM, ME, true, inView),
    {
      initialProps: { inView: live },
    }
  )
  await flush()
  await flush()
  return hook
}

describe('a page of reads', () => {
  test('goes to a service that can batch as one ask, each post from its own answer, and one failure holds only itself', async () => {
    const { service } = roomWith([note('a', 1), note('b', 2), note('c', 3)])
    const readNotes = jest.fn((_roomId: string, keys: readonly string[]) =>
      keys.map((key) => (key === 'b' ? Promise.reject(new Error('not read')) : service.readNote(ROOM, key)))
    )
    service.readNote.mockClear()
    const { result } = await open(Object.assign(service, { readNotes }))
    expect(readNotes).toHaveBeenCalledTimes(1)
    expect(readNotes.mock.calls[0][1]).toEqual(['c', 'b', 'a'])
    // Only the two the batching service passed on: the page asked for no read of its own.
    expect(service.readNote.mock.calls.map(([, key]) => key)).toEqual(['c', 'a'])
    const posts = result.current.posts ?? []
    expect(posts.map((p) => p.key)).toEqual(['c', 'b', 'a'])
    expect(posts.find((p) => p.key === 'a')?.text).toBeTruthy()
  })

  test('a service that cannot batch is asked one read per post, as before (control)', async () => {
    const { service } = roomWith([note('a', 1), note('b', 2)])
    expect((service as { readNotes?: unknown }).readNotes).toBeUndefined()
    await open(service)
    expect(service.readNote).toHaveBeenCalledTimes(2)
  })
})

describe('a room in view', () => {
  test('asks every ten seconds from the newest version held, and a new post appears on top, the only one read', async () => {
    const { service, write } = roomWith([note('a', 1), note('b', 2)])
    const { result } = await open(service)
    expect(result.current.posts?.map((p) => p.key)).toEqual(['b', 'a'])
    expect(service.readNote).toHaveBeenCalledTimes(2)

    await tick()
    expect(polls(service)).toHaveLength(1)
    expect(polls(service)[0][1]).toEqual({ sinceVersion: 2 })

    write(note('c', 3))
    await tick()
    expect(polls(service)).toHaveLength(2)
    expect(result.current.posts?.map((p) => p.key)).toEqual(['c', 'b', 'a'])
    expect(service.readNote).toHaveBeenCalledTimes(3)
    expect(service.readNote).toHaveBeenLastCalledWith(ROOM, 'c')

    await tick()
    expect(polls(service)).toHaveLength(3)
    expect(polls(service)[2][1]).toEqual({ sinceVersion: 3 })
  })

  test('a poll that finds nothing new reads nothing and redraws nothing', async () => {
    const { service } = roomWith([note('a', 1)])
    const { result } = await open(service)
    const before = result.current.posts
    await tick()
    await tick()
    expect(polls(service)).toHaveLength(2)
    expect(service.readNote).toHaveBeenCalledTimes(1)
    expect(result.current.posts).toBe(before)
  })

  test('a retract arrives as a newer version of the same post, which shows removed and is not read', async () => {
    const { service, write } = roomWith([note('a', 1), note('b', 2)])
    const { result } = await open(service)
    write(note('a', 3, { status: 'retracted', body: toInertText('') }))
    await tick()
    expect(result.current.posts?.map((p) => [p.key, p.retracted])).toEqual([
      ['a', true],
      ['b', false],
    ])
    expect(service.readNote).toHaveBeenCalledTimes(2)
  })

  test('a poll is skipped while one is still being asked: one ask in flight, however many ticks pass', async () => {
    const { service, write } = roomWith([note('a', 1)])
    await open(service)
    let answer: () => void = () => undefined
    service.listNotes.mockImplementationOnce(
      () =>
        new Promise<NoteList>((resolve) => {
          answer = () => resolve({ notes: [], complete: true, check: CONSISTENT })
        })
    )
    await tick()
    await tick()
    await tick()
    expect(polls(service)).toHaveLength(1)

    await act(async () => answer())
    write(note('b', 2))
    await tick()
    expect(polls(service)).toHaveLength(2)
  })

  test('a poll is skipped while the first listing or a refresh is still being asked', async () => {
    const { service } = roomWith([note('a', 1)])
    const { result } = await open(service)
    service.listNotes.mockImplementationOnce(() => new Promise<NoteList>(() => undefined))
    await act(async () => result.current.refresh())
    await tick()
    await tick()
    expect(service.listNotes).toHaveBeenCalledTimes(2) // the first listing and the refresh
    expect(polls(service)).toHaveLength(0)
  })

  test('a failed poll keeps the posts shown and waits two ticks before the next', async () => {
    const { service, write } = roomWith([note('a', 1)])
    const { result } = await open(service)
    const before = result.current.posts
    service.listNotes.mockRejectedValueOnce(new Error('the agent did not answer'))
    await tick()
    expect(polls(service)).toHaveLength(1)
    expect(result.current.failed).toBe(false)
    expect(result.current.posts).toBe(before)

    for (let i = 0; i < POLL_SKIPS_AFTER_FAILURE; i++) await tick()
    expect(polls(service)).toHaveLength(1)
    write(note('b', 2))
    await tick()
    expect(polls(service)).toHaveLength(2)
    expect(result.current.posts?.map((p) => p.key)).toEqual(['b', 'a'])
  })

  test('a failed poll is said once: more failures redraw nothing, and the next success clears it with one redraw', async () => {
    const { service } = roomWith([note('a', 1)])
    let renders = 0
    const { result } = renderHook(() => {
      renders++
      return useRoomPosts(service, ROOM, ME, true, true)
    })
    await flush()
    await flush()
    expect(result.current.pollFailed).toBe(false)
    service.listNotes.mockRejectedValueOnce(new Error('the agent did not answer'))
    await tick()
    expect(result.current.pollFailed).toBe(true)
    const afterFirst = renders

    // The skipped ticks, then a second failure: still failed, and nothing redrawn.
    for (let i = 0; i < POLL_SKIPS_AFTER_FAILURE; i++) await tick()
    service.listNotes.mockRejectedValueOnce(new Error('still not answering'))
    await tick()
    expect(polls(service)).toHaveLength(2)
    expect(result.current.pollFailed).toBe(true)
    expect(renders).toBe(afterFirst)

    // A success with nothing new clears it: one redraw, for the flip alone.
    for (let i = 0; i < POLL_SKIPS_AFTER_FAILURE; i++) await tick()
    await tick()
    expect(polls(service)).toHaveLength(3)
    expect(result.current.pollFailed).toBe(false)
    expect(renders).toBe(afterFirst + 1)

    // And a success while none is said redraws nothing.
    await tick()
    expect(polls(service)).toHaveLength(4)
    expect(renders).toBe(afterFirst + 1)
  })

  test('pollNow asks at once, without waiting out the skipped ticks; a success clears the failure', async () => {
    const { service, write } = roomWith([note('a', 1)])
    const { result } = await open(service)
    service.listNotes.mockRejectedValueOnce(new Error('the agent did not answer'))
    await tick()
    expect(result.current.pollFailed).toBe(true)
    write(note('b', 2))
    await act(async () => result.current.pollNow())
    await flush()
    expect(polls(service)).toHaveLength(2)
    expect(polls(service)[1][1]).toEqual({ sinceVersion: 1 })
    expect(result.current.pollFailed).toBe(false)
    await flush()
    expect(result.current.posts?.map((p) => p.key)).toEqual(['b', 'a'])
  })

  test('pollNow keeps one ask in flight: taps while it is asked send nothing more, and a tap after it fails asks once', async () => {
    const { service } = roomWith([note('a', 1)])
    const { result } = await open(service)
    service.listNotes.mockRejectedValueOnce(new Error('the agent did not answer'))
    await tick()
    expect(result.current.pollFailed).toBe(true)
    let fail: (e: Error) => void = () => undefined
    service.listNotes.mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)))
    await act(async () => {
      for (let i = 0; i < 10; i++) result.current.pollNow()
    })
    expect(polls(service)).toHaveLength(2)
    await act(async () => fail(new Error('still not answering')))
    await flush()
    expect(result.current.pollFailed).toBe(true)
    await act(async () => result.current.pollNow())
    await flush()
    expect(polls(service)).toHaveLength(3)
  })

  test('pollNow asks nothing while the room is not polled', async () => {
    const { service } = roomWith([note('a', 1)])
    const { result } = await open(service, false)
    await act(async () => result.current.pollNow())
    await flush()
    expect(polls(service)).toHaveLength(0)
  })

  test('a standing conflict shows once, then redraws nothing tick after tick', async () => {
    const { service } = roomWith([note('a', 1)])
    const { result } = await open(service)
    const conflict = { verdict: 'conflict' as const, detail: 'the host contradicts what it served before' }
    // Each answer a fresh object, as each parse of the agent's answer is.
    service.listNotes.mockImplementation(async () => ({ notes: [], complete: true, check: { ...conflict } }))
    await tick()
    expect(result.current.check?.verdict).toBe('conflict')
    const shown = result.current.posts
    await tick()
    await tick()
    expect(polls(service)).toHaveLength(3)
    expect(result.current.posts).toBe(shown)
  })

  test('a first listing that throws before it returns a promise says so, and polling works after a refresh', async () => {
    const { service, write } = roomWith([note('a', 1)])
    service.listNotes.mockImplementationOnce(() => {
      throw new Error('no agent client')
    })
    const { result } = await open(service)
    expect(result.current.failed).toBe(true)
    await act(async () => result.current.refresh())
    await flush()
    expect(result.current.posts?.map((p) => p.key)).toEqual(['a'])
    write(note('b', 2))
    await tick()
    expect(polls(service)).toHaveLength(1)
    expect(result.current.posts?.map((p) => p.key)).toEqual(['b', 'a'])
  })

  test('a refresh lists the whole room again but reads only what changed', async () => {
    const { service, write } = roomWith([note('a', 1), note('b', 2)])
    const { result } = await open(service, false)
    write(note('c', 3))
    await act(async () => result.current.refresh())
    await flush()
    expect(result.current.posts?.map((p) => p.key)).toEqual(['c', 'b', 'a'])
    expect(service.readNote.mock.calls.map(([, key]) => key)).toEqual(['b', 'a', 'c'])
  })
})

// rooms/keys/browse 0.3 passes on the room's `lastPrune`. A prune removes records outright, so a poll from the newest
// version held never mentions them: a `lastPrune.version` above what this phone has synced means rebuild from a full
// listing and drop what it no longer holds (browse 0.3 spec, "a caller that keeps its own copy of the room").
/** A service that can watch: armed by watchRoom, spent by a signal, as the agent's watches are. */
const watchable = <S extends RoomsService>(
  service: S,
  { arms = true, live = false }: { arms?: boolean; live?: boolean } = {}
) => {
  let armed = false
  const listeners = new Set<(roomId: string) => void>()
  const watchRoom = jest.fn((_roomId: string, _since: number, _options?: { live?: boolean }) => {
    if (arms) armed = true
  })
  return {
    service: Object.assign(service, {
      watchRoom,
      roomWatched: (roomId: string) => roomId === ROOM && armed,
      onRoomChanged: (listener: (roomId: string) => void) => {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
    }),
    watchRoom,
    listeners,
    /** The agent passes the host's signal on: a one-shot watch is spent; a live one is not, as RoomWatches.signal. */
    signal: async (roomId = ROOM) => {
      if (roomId === ROOM && !live) armed = false
      await act(async () => {
        for (const l of [...listeners]) l(roomId)
      })
      await flush()
    },
  }
}

describe('a room watched at its host', () => {
  test('is armed after its first listing, from the newest version held', async () => {
    const { service } = roomWith([note('a', 1), note('b', 2)])
    const w = watchable(service)
    await open(w.service)
    // On screen, so asked live: where the host has no live watch to give, the same call arms it one-shot (roomWatches).
    expect(w.watchRoom).toHaveBeenCalledWith(ROOM, 2, { live: true })
  })

  test('watched: no timed poll every ten seconds; one at two minutes, for a signal lost', async () => {
    const { service } = roomWith([note('a', 1)])
    const w = watchable(service)
    await open(w.service)
    for (let i = 0; i < ROOM_WATCHED_POLL_MS / ROOM_POLL_MS - 1; i++) await tick()
    expect(polls(service)).toHaveLength(0)
    await tick()
    expect(polls(service)).toHaveLength(1)
  })

  // IN-756 (282, First Room, signal delay none): the room was watched live, its signal arrived, and the open room did
  // not read: a live watch is not spent by a signal, so the room still read as watched and the two-minute wait held
  // the signal's tick like a timed one. The member left and came back to see the post.
  test('watched live: a signal reads the room at once and the new post shows, and so does the next one', async () => {
    const { service, write } = roomWith([note('a', 1)])
    const w = watchable(service, { live: true })
    const { result } = await open(w.service)
    await tick()
    write(note('b', 2))
    await w.signal()
    expect(w.service.roomWatched(ROOM)).toBe(true)
    expect(polls(service)).toHaveLength(1)
    expect(result.current.posts?.map((p) => p.key)).toEqual(['b', 'a'])
    write(note('c', 3))
    await w.signal()
    expect(polls(service)).toHaveLength(2)
    expect(result.current.posts?.map((p) => p.key)).toEqual(['c', 'b', 'a'])
  })

  // Probe C (review of #1024): a signal that comes while a listing is out did not list, and that listing could have been
  // asked before the change. A live watch's host signals each change once, so the post waited for the two-minute poll.
  test('watched live: a signal while a listing is out is read once that listing answers', async () => {
    const { service, write } = roomWith([note('a', 1)])
    const w = watchable(service, { live: true })
    const { result } = await open(w.service)
    const real = service.listNotes.getMockImplementation()!
    let release: () => void = () => undefined
    // The next listing is asked before the change, answered as the room was then, and held until after its signal.
    service.listNotes.mockImplementationOnce(async (roomId: string, options: { sinceVersion?: number }) => {
      const answer = await real(roomId, options)
      return new Promise((resolve) => (release = () => resolve(answer)))
    })
    await act(async () => result.current.pollNow())
    expect(polls(service)).toHaveLength(1)
    write(note('b', 2))
    await w.signal()
    // Not a second listing while one is out.
    expect(polls(service)).toHaveLength(1)
    await act(async () => release())
    await flush()
    await act(async () => void jest.advanceTimersByTime(0))
    await flush()
    expect(polls(service)).toHaveLength(2)
    expect(result.current.posts?.map((p) => p.key)).toEqual(['b', 'a'])
  })

  test('a listing out with no signal while it was out asks nothing more when it answers (control)', async () => {
    const { service } = roomWith([note('a', 1)])
    const w = watchable(service, { live: true })
    const { result } = await open(w.service)
    await act(async () => result.current.pollNow())
    await flush()
    await act(async () => void jest.advanceTimersByTime(0))
    await flush()
    expect(polls(service)).toHaveLength(1)
  })

  test('watched: "Try again" reads at once too, as a signal does', async () => {
    const { service } = roomWith([note('a', 1)])
    const w = watchable(service, { live: true })
    const { result } = await open(w.service)
    await tick()
    expect(polls(service)).toHaveLength(0)
    await act(async () => result.current.pollNow())
    await flush()
    expect(polls(service)).toHaveLength(1)
  })

  test('watched live: the timed poll still waits the two minutes (control: only a signal goes through)', async () => {
    const { service } = roomWith([note('a', 1)])
    const w = watchable(service, { live: true })
    await open(w.service)
    for (let i = 0; i < ROOM_WATCHED_POLL_MS / ROOM_POLL_MS - 1; i++) await tick()
    expect(polls(service)).toHaveLength(0)
    await tick()
    expect(polls(service)).toHaveLength(1)
  })

  test('a signal reads the room at once, a new post shows, and the watch is armed again from it', async () => {
    const { service, write } = roomWith([note('a', 1)])
    const w = watchable(service)
    const { result } = await open(w.service)
    write(note('b', 2))
    await w.signal()
    expect(polls(service)).toHaveLength(1)
    expect(polls(service)[0][1]).toEqual({ sinceVersion: 1 })
    expect(result.current.posts?.map((p) => p.key)).toEqual(['b', 'a'])
    // The read's own arming, which is what arms a one-shot watch again; the screen's follows it, still held live.
    expect(w.watchRoom).toHaveBeenCalledWith(ROOM, 2)
    expect(w.watchRoom).toHaveBeenLastCalledWith(ROOM, 2, { live: true })
  })

  // The live watch (rooms/keys/watch/0.2): the screen says when it holds the room and when it lets go, and keeps the
  // watch from lapsing. What a host gives for it, and the fall back to one signal at a time, is roomWatches' to decide.
  test('going out of view lets go of the room, once, from the newest version held; a new post never does', async () => {
    const { service, write } = roomWith([note('a', 1)])
    const w = watchable(service)
    const hook = await open(w.service)
    const letGo = () =>
      w.watchRoom.mock.calls.filter(([, , o]) => (o as { live?: boolean } | undefined)?.live === false)
    write(note('b', 2))
    await w.signal()
    // Control: the post moved the newest version, and the room is still held.
    expect(hook.result.current.posts?.map((p) => p.key)).toEqual(['b', 'a'])
    expect(letGo()).toHaveLength(0)
    hook.rerender({ inView: false })
    await flush()
    expect(letGo()).toEqual([[ROOM, 2, { live: false }]])
  })

  test('closing the room lets go of it too', async () => {
    const { service } = roomWith([note('a', 1)])
    const w = watchable(service)
    const hook = await open(w.service)
    hook.unmount()
    expect(w.watchRoom).toHaveBeenLastCalledWith(ROOM, 1, { live: false })
  })

  test('a room never in view is never let go of (control)', async () => {
    const { service } = roomWith([note('a', 1)])
    const w = watchable(service)
    const hook = await open(w.service, false)
    hook.unmount()
    expect(w.watchRoom).not.toHaveBeenCalled()
  })

  test('every tick asks for the live watch to be renewed, a tick that polls nothing included', async () => {
    const { service } = roomWith([note('a', 1)])
    const w = watchable(service)
    const renewRoomWatch = jest.fn((_roomId: string) => undefined)
    await open(Object.assign(w.service, { renewRoomWatch }))
    expect(renewRoomWatch).not.toHaveBeenCalled()
    await tick()
    await tick()
    // Watched, so neither tick polled; both still asked for the renewal.
    expect(polls(service)).toHaveLength(0)
    expect(renewRoomWatch.mock.calls).toEqual([[ROOM], [ROOM]])
  })

  test('a signal for another room reads nothing here (control)', async () => {
    const { service } = roomWith([note('a', 1)])
    const w = watchable(service)
    await open(w.service)
    await w.signal('did:webvh:r:other')
    expect(polls(service)).toHaveLength(0)
  })

  test('a watch that could not be armed: polled every ten seconds, as before (control)', async () => {
    const { service } = roomWith([note('a', 1)])
    const w = watchable(service, { arms: false })
    await open(w.service)
    expect(w.watchRoom).toHaveBeenCalled()
    await tick()
    await tick()
    expect(polls(service)).toHaveLength(2)
  })

  test("a signal's read arms the watch again, so the ten-second ticks wait again", async () => {
    const { service } = roomWith([note('a', 1)])
    const w = watchable(service, { arms: true })
    await open(w.service)
    await w.signal()
    expect(polls(service)).toHaveLength(1)
    // The read after the signal armed it again (watchRoom), so the ten-second ticks wait again.
    await tick()
    expect(polls(service)).toHaveLength(1)
  })

  test('out of view: not armed, and no signal is listened for', async () => {
    const { service } = roomWith([note('a', 1)])
    const w = watchable(service)
    await open(w.service, false)
    expect(w.watchRoom).not.toHaveBeenCalled()
    expect(w.listeners.size).toBe(0)
  })

  test('closing the room stops listening for its signals', async () => {
    const { service } = roomWith([note('a', 1)])
    const w = watchable(service)
    const hook = await open(w.service)
    expect(w.listeners.size).toBe(1)
    hook.unmount()
    expect(w.listeners.size).toBe(0)
  })
})

describe("the member's own write in a watched room (with pendingRecordWrites)", () => {
  // The overlay for the member's own write ends PENDING_WRITE_MAX_MS after it succeeds. Within that, a poll must carry
  // the write even if the host's signal for it is lost (never re-sent), so the watched room's 120 s wait is not held.
  const polledWithin = Math.floor((PENDING_WRITE_MAX_MS - 1) / ROOM_POLL_MS)

  test("awaited and its signal lost: the next 10 s poll carries it, inside the overlay's life", async () => {
    expect(polledWithin).toBeGreaterThanOrEqual(1)
    const { service, write } = roomWith([note('a', 1)])
    const w = watchable(service)
    const { result } = await open(w.service)
    expect(w.service.roomWatched(ROOM)).toBe(true)
    write(note('b', 2, { author: ME }))
    act(() => result.current.awaitWrites([{ key: 'b', version: 2 }]))
    for (let i = 0; i < polledWithin; i++) await tick()
    expect(polls(service).length).toBeGreaterThanOrEqual(1)
    expect(result.current.posts?.map((p) => p.key)).toContain('b')
  })

  test('a write that failed is not awaited: the watched room waits its 120 s as before (control)', async () => {
    const { service } = roomWith([note('a', 1)])
    const w = watchable(service)
    const { result } = await open(w.service)
    act(() => result.current.awaitWrites([]))
    for (let i = 0; i < polledWithin; i++) await tick()
    expect(polls(service)).toHaveLength(0)
  })

  test('once it has landed (nothing awaited), the wait comes back', async () => {
    const { service, write } = roomWith([note('a', 1)])
    const w = watchable(service)
    const { result } = await open(w.service)
    write(note('b', 2, { author: ME }))
    act(() => result.current.awaitWrites([{ key: 'b', version: 2 }]))
    await tick()
    expect(polls(service)).toHaveLength(1)
    act(() => result.current.awaitWrites([]))
    await tick()
    await tick()
    expect(polls(service)).toHaveLength(1)
  })
})

describe('a room pruned while it is open', () => {
  const keys = (posts?: { key: string }[]) => posts?.map((p) => p.key)

  test('a prune past what the phone holds is caught up from a full listing: the pruned posts go', async () => {
    const room = roomWith([note('a', 1), note('b', 2), note('c', 3)])
    const { result } = await open(room.service)
    expect(keys(result.current.posts)).toEqual(['c', 'b', 'a'])
    room.prune(['b'], 4)
    await tick()
    await flush()
    expect(keys(result.current.posts)).toEqual(['c', 'a'])
    // One poll, then one full listing to rebuild from.
    expect(room.service.listNotes.mock.calls.map(([, o]) => o?.sinceVersion)).toEqual([undefined, 3, undefined])
  })

  test('a prune that took the newest post: rebuilt once, not again on every poll after', async () => {
    const room = roomWith([note('a', 1), note('b', 2), note('c', 3)])
    const { result } = await open(room.service)
    room.prune(['c'], 4)
    await tick()
    await flush()
    expect(keys(result.current.posts)).toEqual(['b', 'a'])
    // The newest version held is now 2, below the prune's 4: the prune already applied is what stops a rebuild loop.
    await tick()
    await tick()
    await flush()
    const full = room.service.listNotes.mock.calls.filter(([, o]) => o?.sinceVersion === undefined)
    expect(full).toHaveLength(2)
  })

  test('a prune the first listing already reflects changes nothing', async () => {
    const room = roomWith([note('a', 1), note('b', 2), note('c', 3)])
    room.prune(['b'], 2)
    const { result } = await open(room.service)
    expect(keys(result.current.posts)).toEqual(['c', 'a'])
    await tick()
    await flush()
    expect(room.service.listNotes.mock.calls.map(([, o]) => o?.sinceVersion)).toEqual([undefined, 3])
  })

  test('a new post and a prune in the same poll: the full listing has both', async () => {
    const room = roomWith([note('a', 1), note('b', 2)])
    const { result } = await open(room.service)
    room.write(note('d', 4))
    room.prune(['a'], 5)
    await tick()
    await flush()
    expect(keys(result.current.posts)).toEqual(['d', 'b'])
  })
})

describe('a room out of view', () => {
  test('not in view: no poll, tick after tick', async () => {
    const { service } = roomWith([note('a', 1)])
    await open(service, false)
    await tick()
    await tick()
    await tick()
    expect(service.listNotes).toHaveBeenCalledTimes(1)
  })

  test('leaving stops the poll; coming back catches up at once, then every ten seconds', async () => {
    const { service, write } = roomWith([note('a', 1)])
    const hook = await open(service)
    await tick()
    expect(polls(service)).toHaveLength(1)

    hook.rerender({ inView: false })
    await tick()
    await tick()
    expect(polls(service)).toHaveLength(1)

    write(note('b', 2))
    hook.rerender({ inView: true })
    await flush()
    expect(polls(service)).toHaveLength(2)
    expect(hook.result.current.posts?.map((p) => p.key)).toEqual(['b', 'a'])
    await tick()
    expect(polls(service)).toHaveLength(3)
  })

  test("a failed poll's waiting ticks are kept across leaving and coming back: no catch-up while they are owed", async () => {
    const { service } = roomWith([note('a', 1)])
    const hook = await open(service)
    service.listNotes.mockRejectedValueOnce(new Error('the agent did not answer'))
    await tick()
    expect(polls(service)).toHaveLength(1)

    hook.rerender({ inView: false })
    hook.rerender({ inView: true })
    await flush()
    expect(polls(service)).toHaveLength(1)
    for (let i = 0; i < POLL_SKIPS_AFTER_FAILURE; i++) await tick()
    expect(polls(service)).toHaveLength(1)
    await tick()
    expect(polls(service)).toHaveLength(2)
  })

  test('a poll answered after the room left view is not shown', async () => {
    const { service } = roomWith([note('a', 1)])
    const hook = await open(service)
    let answer: () => void = () => undefined
    service.listNotes.mockImplementationOnce(
      () =>
        new Promise<NoteList>((resolve) => {
          answer = () => resolve({ notes: [summaryOf(note('b', 2))], complete: true, check: CONSISTENT })
        })
    )
    await tick()
    hook.rerender({ inView: false })
    await act(async () => answer())
    expect(hook.result.current.posts?.map((p) => p.key)).toEqual(['a'])
  })
})

describe('in view and in the foreground', () => {
  test('false in the background or while inactive, true again when active', async () => {
    const { result } = renderHook(() => useInViewAndActive())
    expect(result.current).toBe(true)
    await act(async () => onAppState?.('background'))
    expect(result.current).toBe(false)
    await act(async () => onAppState?.('active'))
    expect(result.current).toBe(true)
    await act(async () => onAppState?.('inactive'))
    expect(result.current).toBe(false)
  })

  test('false while another screen is on top', () => {
    mockFocused = false
    const { result } = renderHook(() => useInViewAndActive())
    expect(result.current).toBe(false)
  })
})

describe('merging what a poll found', () => {
  const listing = { notes: [summaryOf(note('a', 1))], check: CONSISTENT, complete: true }

  test('nothing newer: no change', () => {
    expect(mergeNewer(listing, { notes: [summaryOf(note('a', 1))], complete: true, check: CONSISTENT })).toBe(undefined)
  })

  test('a conflict the agent found shows, even with no new record; an unverified partial listing does not clear one', () => {
    const conflict = { verdict: 'conflict' as const, detail: 'the host contradicts what it served before' }
    const merged = mergeNewer(listing, { notes: [], complete: true, check: conflict })
    expect(merged?.listing.check).toBe(conflict)
    const after = mergeNewer(merged!.listing, {
      notes: [summaryOf(note('b', 2))],
      complete: true,
      check: { verdict: 'unverified', detail: '' },
    })
    expect(after?.listing.check).toBe(conflict)
    expect(after?.added).toBe(1)
  })

  test('the newest version held, 0 for an empty room', () => {
    expect(newestVersion([])).toBe(0)
    expect(newestVersion([summaryOf(note('a', 4)), summaryOf(note('b', 2))])).toBe(4)
  })
})

// Each read is one task for the person's agent, sent one at a time: a post written just after opening a room waits
// behind every read of the first page (S0.7, 10-29: 40 s from tap to sent on a first page of 30).
describe('drawing posts as their reads land', () => {
  /** A room of three posts whose reads answer when the test says: c is newest, a oldest. */
  const heldRoom = () => {
    const { service } = roomWith([note('a', 1), note('b', 2), note('c', 3)])
    const answers = new Map<string, { ok: () => void; fail: () => void }>()
    service.readNote.mockImplementation(
      (_roomId: string, key: string) =>
        new Promise<Note>((resolve, reject) =>
          answers.set(key, {
            ok: () => resolve(note(key, { a: 1, b: 2, c: 3 }[key] ?? 1)),
            fail: () => reject(new Error(`could not read ${key}`)),
          })
        )
    )
    const answer = async (key: string, how: 'ok' | 'fail' = 'ok') => {
      await act(async () => answers.get(key)?.[how]())
      await flush()
    }
    return { service, answer }
  }
  const keys = (posts?: { key: string }[]) => posts?.map((p) => p.key)

  test('newest first, each as it lands: the list grows only at its oldest end', async () => {
    const { service, answer } = heldRoom()
    const { result } = await open(service)
    expect(result.current.posts).toBeUndefined()
    await answer('c')
    expect(keys(result.current.posts)).toEqual(['c'])
    // An older post that lands before a newer one waits for it: nothing is drawn out of order.
    await answer('a')
    expect(keys(result.current.posts)).toEqual(['c'])
    await answer('b')
    expect(keys(result.current.posts)).toEqual(['c', 'b', 'a'])
  })

  test('a read that fails holds the older ones until every read has answered; then it shows as unread', async () => {
    const { service, answer } = heldRoom()
    const { result } = await open(service)
    await answer('c')
    await answer('b', 'fail')
    await answer('a')
    expect(keys(result.current.posts)).toEqual(['c', 'b', 'a'])
    expect(result.current.posts?.[1].unread).toBe(true)
  })
})

describe('the first page', () => {
  const many = () => roomWith(Array.from({ length: 31 }, (_, i) => note(`n${i}`, i + 1)))

  test('opening a room of 31 records reads ten, so a post made at once waits behind ten reads, not thirty', async () => {
    const { service } = many()
    const { result } = await open(service, false)
    expect(POSTS_PAGE).toBe(10)
    expect(service.readNote).toHaveBeenCalledTimes(10)
    expect(result.current.posts).toHaveLength(10)
    expect(result.current.hasOlder).toBe(true)
  })

  test('"Load older" reads the next ten, and only those', async () => {
    const { service } = many()
    const { result } = await open(service, false)
    await act(async () => result.current.loadOlder())
    await flush()
    expect(service.readNote).toHaveBeenCalledTimes(20)
    expect(result.current.posts).toHaveLength(20)
  })
})

// 276.9: a reopened room drew 8 of its posts and stopped, with no read slow or failed. Its newest ten records held
// notes, which the chat leaves out, so the page drew fewer than ten and filled the screen; the rest came only with a
// scroll up. A chat's page counts chat posts.
describe('a page counted in chat posts', () => {
  /** A room of `count` records, n1 oldest; the ones in `notes` have a title (notes, which the chat leaves out). */
  const roomOf = (count: number, notes: string[]) =>
    roomWith(
      Array.from({ length: count }, (_, i) =>
        note(`n${i + 1}`, i + 1, notes.includes(`n${i + 1}`) ? { title: toInertText(`note n${i + 1}`) } : {})
      )
    )
  const openCounting = async (service: RoomsService) => {
    const hook = renderHook(() => useRoomPosts(service, ROOM, ME, true, false, isChatPost))
    for (let i = 0; i < 6; i++) await flush()
    return hook
  }
  const chat = (posts?: RoomPost[]) => (posts ?? []).filter(isChatPost)

  /** The records read, by key. */
  const readKeys = (service: { readNote: jest.Mock }) => service.readNote.mock.calls.map(([, key]) => key).sort()

  test("an open room's notes, titled in its listing, are not read for the chat; the page holds ten chat posts", async () => {
    // The open tier's title is cleartext in the listing (vti-rooms metadata()), so the listing already says these are
    // notes: the chat leaves them out, and the Notes part reads them for itself.
    const { service } = roomOf(14, ['n13', 'n11'])
    const { result } = await openCounting(service)
    expect(chat(result.current.posts)).toHaveLength(10)
    expect(result.current.posts).toHaveLength(12)
    expect(service.readNote).toHaveBeenCalledTimes(10)
    expect(readKeys(service)).not.toEqual(expect.arrayContaining(['n13']))
    expect(readKeys(service)).not.toEqual(expect.arrayContaining(['n11']))
    expect(result.current.hasOlder).toBe(true)
  })

  test('a room full of notes reads only its chat posts (4WGH-FCK5: 53 reads for a page)', async () => {
    // Ten chat posts among 40 notes: before, every record down to the tenth chat post was read.
    const notes = Array.from({ length: 50 }, (_, i) => `n${i + 1}`).filter((key) => Number(key.slice(1)) % 5 !== 0)
    const { service } = roomOf(50, notes)
    const { result } = await openCounting(service)
    // About a dozen shortfall rounds (each reads on by what the last one lacked) before ten chat posts are in.
    for (let i = 0; i < 40; i++) await flush()
    expect(chat(result.current.posts)).toHaveLength(10)
    expect(service.readNote).toHaveBeenCalledTimes(10)
    expect(readKeys(service)).toEqual(['n10', 'n15', 'n20', 'n25', 'n30', 'n35', 'n40', 'n45', 'n5', 'n50'])
  })

  test('without a count (the Notes part) every record is read, titled or not', async () => {
    const { service } = roomOf(5, ['n4', 'n2'])
    renderHook(() => useRoomPosts(service, ROOM, ME, true, false))
    for (let i = 0; i < 6; i++) await flush()
    expect(readKeys(service)).toEqual(['n1', 'n2', 'n3', 'n4', 'n5'])
  })

  test("a private room's note, known as one only once read, does not count either", async () => {
    const { service } = roomOf(14, ['n13', 'n11'])
    const list = service.listNotes.getMockImplementation()!
    // Sealed: the listing does not carry the title, only the read record does.
    service.listNotes.mockImplementation(async (...args: [string, { sinceVersion?: number }?]) => {
      const listed = await list(...args)
      return { ...listed, notes: listed.notes.map(({ title: _t, ...summary }: NoteSummary) => summary) }
    })
    const { result } = await openCounting(service)
    expect(chat(result.current.posts)).toHaveLength(10)
    expect(service.readNote).toHaveBeenCalledTimes(12)
  })

  test('"Load older" reads on to the next ten chat posts', async () => {
    const { service } = roomOf(31, ['n30', 'n25', 'n18'])
    const { result } = await openCounting(service)
    expect(chat(result.current.posts)).toHaveLength(10)
    await act(async () => result.current.loadOlder())
    for (let i = 0; i < 6; i++) await flush()
    // At least ten more: with notes among the records, "load older" reads a few records ahead (olderRecordsFor), so
    // it may show one or two posts more than ten. Each record read is a chat post: a note is never read for the chat.
    const shown = chat(result.current.posts).length
    expect(shown).toBeGreaterThanOrEqual(20)
    expect(shown).toBeLessThanOrEqual(22)
    expect(service.readNote).toHaveBeenCalledTimes(shown)
    expect(result.current.loadingOlder).toBe(false)
  })

  test('a room with fewer chat posts than a page reads each chat post once and stops', async () => {
    const { service } = roomOf(5, ['n4', 'n2'])
    const { result } = await openCounting(service)
    expect(chat(result.current.posts)).toHaveLength(3)
    expect(readKeys(service)).toEqual(['n1', 'n3', 'n5'])
    expect(result.current.hasOlder).toBe(false)
  })
})

// A read refused with a reason (`RoomsRefused('readNote', reason)`, the service's): the post stays unread and says
// why; a read that later succeeds clears it. Each round's failures go to the log as counts, never which posts.
describe('a post the agent cannot open', () => {
  const cannotOpen = (reason: string) => new RoomsRefused('readNote', reason, reason === 'notDelivered')
  const failing = (refusals: Record<string, unknown>) => {
    const { service, write } = roomWith([note('a', 1), note('b', 2), note('c', 3)])
    const noteUnread = jest.fn()
    const read = service.readNote.getMockImplementation()!
    service.readNote.mockImplementation(async (roomId: string, key: string) => {
      if (refusals[key] !== undefined) throw refusals[key]
      return read(roomId, key)
    })
    return { service: Object.assign(service, { noteUnread }), noteUnread, write }
  }

  test('keeps the reason on the unread post, and logs the round once with each reason counted', async () => {
    const { service, noteUnread } = failing({ a: cannotOpen('beyondChain'), b: new Error('no answer') })
    const { result } = await open(service)
    expect(result.current.posts?.map((p) => [p.key, p.unread, p.unreadWhy])).toEqual([
      ['c', false, undefined],
      ['b', true, undefined],
      ['a', true, 'beyondChain'],
    ])
    expect(noteUnread).toHaveBeenCalledTimes(1)
    expect(noteUnread).toHaveBeenCalledWith(ROOM, { beyondChain: 1, other: 1 })
  })

  // Review of #1451: Messages still counts a record it could not read, by design; the room clears it as any, because
  // the room's own read marker (readMarkerOf over its posts, Room.tsx) reaches a post it could not open too.
  test('the newest record cannot be opened: the read marker the room sets still reaches it', async () => {
    const { service } = failing({ c: new Error('no answer') })
    const { result } = await open(service)
    expect(result.current.posts?.find((p) => p.key === 'c')?.unread).toBe(true)
    expect(readMarkerOf(result.current.posts ?? []).version).toBe(3)
  })

  test.each(['removed', 'beyondChain', 'notDelivered'])('carries %s as given', async (reason) => {
    const { service } = failing({ a: cannotOpen(reason) })
    const { result } = await open(service)
    expect(result.current.posts?.find((p) => p.key === 'a')?.unreadWhy).toBe(reason)
  })

  test('a refusal of another operation, or with a code that is not a reason, gives no reason (control)', async () => {
    const { service, noteUnread } = failing({
      a: new RoomsRefused('listNotes', 'beyondChain', false),
      b: new RoomsRefused('readNote', 'notFound', false),
    })
    const { result } = await open(service)
    expect(result.current.posts?.filter((p) => p.unread).map((p) => [p.key, p.unreadWhy])).toEqual([
      ['b', undefined],
      ['a', undefined],
    ])
    expect(noteUnread).toHaveBeenCalledWith(ROOM, { other: 2 })
  })

  test('a round where every read lands logs nothing (control)', async () => {
    const { service, noteUnread } = failing({})
    await open(service)
    expect(noteUnread).not.toHaveBeenCalled()
  })

  test('a newer version that reads drops the reason with the unread mark', async () => {
    const { service, write } = failing({ a: cannotOpen('removed') })
    const { result } = await open(service)
    expect(result.current.posts?.find((p) => p.key === 'a')?.unreadWhy).toBe('removed')
    service.readNote.mockImplementation(async (_roomId: string, key: string) => note(key, key === 'a' ? 4 : 1))
    write(note('a', 4))
    await tick()
    const a = result.current.posts?.find((p) => p.key === 'a')
    expect([a?.unread, a?.unreadWhy]).toEqual([false, undefined])
  })
})

// 11-17: how long a room took to open was in no tester's report.
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
describe("a room's opening, in the app's log", () => {
  const opened = (note: jest.Mock) => note.mock.calls.map((c) => String(c[0])).filter((l) => l.startsWith('[Room] '))

  it("is said once the screen drew the posts, by the room's short ref and how many, never their words", async () => {
    const r = roomWith([note('a', 1), note('b', 2)])
    const noteLine = jest.fn()
    const service = Object.assign(r.service, { note: noteLine })
    const hook = await open(service)
    await tick()
    await tick()
    // The posts are set, and nothing is said: only the screen knows they are on it (YJPT-6WC8).
    expect(opened(noteLine)).toEqual([])
    act(() => hook.result.current.painted())
    act(() => hook.result.current.painted())

    const lines = opened(noteLine)
    expect(lines).toHaveLength(1)
    // By the room's short ref (roomsLogWords), as every rooms line.
    expect(lines[0]).toMatch(new RegExp(`^\\[Room\\] ${escape(logRef(ROOM))} opened: 2 posts shown in \\d+ ms$`))
    expect(lines[0]).not.toContain('post a')
  })

  it('control: a room whose posts never came says nothing of opening', async () => {
    const r = roomWith([note('a', 1)])
    r.service.listNotes.mockRejectedValue(new Error('agent not ready'))
    const noteLine = jest.fn()
    const hook = await open(Object.assign(r.service, { note: noteLine }))
    await tick()
    act(() => hook.result.current.painted())

    expect(opened(noteLine)).toEqual([])
  })

  it('another room opened under the same screen is said once its own posts are shown', async () => {
    const r = roomWith([note('a', 1)])
    const noteLine = jest.fn()
    const service = Object.assign(r.service, { note: noteLine })
    const hook = renderHook<RoomPosts, { roomId: string }>(
      ({ roomId }) => useRoomPosts(service, roomId, ME, true, true),
      { initialProps: { roomId: ROOM } }
    )
    await flush()
    await flush()
    act(() => hook.result.current.painted())
    expect(opened(noteLine)).toHaveLength(1)

    let release: () => void = () => undefined
    const second = new Promise<NoteList>((resolve) => {
      release = () => resolve({ notes: [], complete: true, check: CONSISTENT })
    })
    const first = r.service.listNotes.getMockImplementation()!
    r.service.listNotes.mockImplementation((roomId: string, options?: { sinceVersion?: number }) =>
      roomId === 'did:webvh:r:two' ? second : first(roomId, options)
    )
    hook.rerender({ roomId: 'did:webvh:r:two' })
    await flush()
    // The first room's posts still on screen are not the second room's.
    act(() => hook.result.current.painted())
    expect(opened(noteLine)).toHaveLength(1)

    await act(async () => release())
    await flush()
    act(() => hook.result.current.painted())
    const lines = opened(noteLine)
    expect(lines).toHaveLength(2)
    expect(lines[1]).toMatch(/opened: 0 posts shown in \d+ ms$/)
  })
})

// 11-17: the open room's reads may go ahead of the agent's queue while it is in view (RoomsService.roomInView).
describe('the room in view', () => {
  it('says it is in view while it is, and that it is not once it goes', async () => {
    const r = roomWith([note('a', 1)])
    const roomInView = jest.fn()
    const hook = await open(Object.assign(r.service, { roomInView }), true)
    expect(roomInView.mock.calls).toEqual([[ROOM, true]])
    hook.unmount()
    expect(roomInView.mock.calls).toEqual([
      [ROOM, true],
      [ROOM, false],
    ])
  })

  it('control: out of view (behind another screen, or the app away) it says nothing', async () => {
    const r = roomWith([note('a', 1)])
    const roomInView = jest.fn()
    await open(Object.assign(r.service, { roomInView }), false)
    expect(roomInView).not.toHaveBeenCalled()
  })
})

// P1, fb-P1d: the owner's own agents' posts carry the agent mark.
describe("the agent mark on the owner's agents' posts", () => {
  const OWN_AGENT = 'did:key:z6MkOwnAgent'
  const services = {
    listConnections: async () => [agentRecord({ agentDid: OWN_AGENT })],
  } as unknown as ConnectedAgentsServices
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(ConnectedAgentsProvider, { services }, children)
  afterEach(() => {
    setAgentRoomsEnabled(false)
    setAgentConnectEnabled(false)
  })

  const open = async () => {
    const { service } = roomWith([
      note('n1', 1, { author: { did: OWN_AGENT } }),
      note('n2', 2, { author: { did: 'did:key:z6MkStranger', identityWords: 'Notes helper' } }),
      note('n3', 3, { author: { did: 'did:key:z6MkStranger' }, createdBy: { did: OWN_AGENT } }),
    ])
    const hook = renderHook(() => useRoomPosts(service, ROOM, ME, true, false), { wrapper })
    for (let i = 0; i < 6; i++) await flush()
    const byKey = (key: string) => hook.result.current.posts?.find((p) => p.key === key)?.byAgent
    return { service, byKey }
  }

  test('marks a post by an own agent, by createdBy before author; control: a stranger with the same name is not', async () => {
    setAgentConnectEnabled(true)
    setAgentRoomsEnabled(true)
    const { byKey, service } = await open()
    expect(byKey('n1')).toBe(true)
    expect(byKey('n3')).toBe(true)
    expect(byKey('n2')).toBe(false)
    // The mark is applied after the reads: the owner's agents loading reads nothing again.
    expect((service.readNote as jest.Mock).mock.calls.filter(([, key]) => key === 'n1')).toHaveLength(1)
  })

  test('marks nothing with the P1 switch off', async () => {
    const { byKey } = await open()
    expect(byKey('n1')).toBe(false)
  })
})
