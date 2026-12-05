/**
 * Rooms as Messages rows: each room the member holds, with its newest post (who and what), when, and the posts by
 * others after the newest one the member has seen. A room met for the first time starts seen; the member's own posts
 * never count; what the room screen shows is seen, and stays seen after a relaunch. The rooms are read by one poll,
 * gently: each room asked only for what is new, its newest post read only when it changed, every two minutes only
 * while Messages is in view, and at once when the agent is back or a skipped community can be read. Messages' badge
 * adds the rows' unread.
 */
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useFocusEffect } from '@react-navigation/native'
import { act, renderHook } from '@testing-library/react-native'
import { AppState } from 'react-native'

import { newEventId } from '../../chat/eventId'
import { RUN_STARTED_AT } from '../../../utils/runStart'
import { sampleCapabilities } from '../capabilities'
import { toInertText } from '../inertText'
import { ROOMS_ROWS_AT_START } from '../rowsAtStart'
import { ROOMS_OFFERS_ON_MESSAGES } from '../offersOnMessagesSwitch'
import { OFFERS_REFRESH_FLOOR_MS, useRoomOffersCount } from '../useRoomOffersCount'
import { chatMessageBody } from '../roomPosts'
import {
  RoomsRefused,
  type Identity,
  type Note,
  type NoteList,
  type NoteSummary,
  type RoomsService,
  type RoomSummary,
} from '../types'
import {
  canHideRoom,
  hideRoom,
  isRoomHidden,
  markRoomSeen,
  ROOMS_HIDDEN_KEY,
  resetRoomRows,
  ROOMS_SEEN_KEY,
  ROWS_KEEP_DELAY_MS,
  ROWS_POLL_MS,
  ROWS_RETRY_MS,
  ROWS_RETURN_FLOOR_MS,
  refreshRoomRows,
  showRoom,
  useHiddenRoomCount,
  useRoomRows,
  useRoomRowsPoll,
  useRoomsUnreadCount,
} from '../useRoomRows'

// The agent's session, without the agent: only what the poll is told.
let mockSession: { sessionOpenedAt?: number } = {}
const mockSessionListeners = new Set<() => void>()
jest.mock('../../trust-tasks/module/vtaAgent', () => ({
  vtaAgent: {
    subscribe: (listener: () => void) => {
      mockSessionListeners.add(listener)
      return () => mockSessionListeners.delete(listener)
    },
    getState: () => mockSession,
  },
}))

const ME = { did: 'did:key:z6MkMe' }
const SAM = { did: 'did:key:z6MkSaddle', identityWords: 'Sam' }
const LAB = 'did:webvh:QmLab:lab.example'

const room = (roomId: string, over: Partial<RoomSummary> = {}): RoomSummary => ({
  roomId,
  name: toInertText(roomId),
  nameFrom: 'community',
  source: 'community',
  communityDid: LAB,
  communityName: toInertText('Keyring Lab'),
  tier: 'open',
  standing: 'member',
  ...over,
})
const note = (key: string, version: number, author: Identity = SAM, over: Partial<NoteSummary> = {}): NoteSummary => ({
  key,
  version,
  author,
  updatedAt: new Date(Date.UTC(2026, 9, 30, 9, version)).toISOString(),
  status: 'active',
  pinned: false,
  ...over,
})
const chat = (text: string) => chatMessageBody(text, newEventId(), new Date())

/** A service whose rooms hold `notes`; listNotes honours sinceVersion, as the real one does. */
function serviceWith(rooms: RoomSummary[], notes: Record<string, NoteSummary[]>, bodies: Record<string, string> = {}) {
  const service = {
    isSample: false,
    listMyRooms: jest.fn(async () => rooms),
    getRoom: jest.fn(async (roomId: string) => ({ ...rooms.find((r) => r.roomId === roomId)!, actingAs: ME })),
    listNotes: jest.fn(
      async (roomId: string, options?: { sinceVersion?: number }): Promise<NoteList> => ({
        notes: (notes[roomId] ?? []).filter(
          (n) => options?.sinceVersion === undefined || n.version > options.sinceVersion
        ),
        complete: true,
        check: { verdict: 'consistent', detail: '' },
      })
    ),
    readNote: jest.fn(async (roomId: string, key: string): Promise<Note> => {
      const summary = (notes[roomId] ?? []).find((n) => n.key === key)!
      return {
        ...summary,
        body: toInertText(bodies[key] ?? chat(key)),
        flags: { containsLink: false, looksLikeInstruction: false },
        check: { verdict: 'consistent', detail: '' },
      }
    }),
  }
  return service as unknown as RoomsService & { [K in keyof typeof service]: (typeof service)[K] }
}

let focus: (() => (() => void) | void) | undefined
let onAppState: ((s: string) => void) | undefined
beforeEach(async () => {
  jest.useFakeTimers()
  resetRoomRows()
  await AsyncStorage.setItem(ROOMS_SEEN_KEY, '{}')
  await AsyncStorage.setItem(ROOMS_HIDDEN_KEY, '{}')
  focus = undefined
  mockSession = {}
  mockSessionListeners.clear()
  ;(useFocusEffect as jest.Mock).mockImplementation((effect: () => (() => void) | void) => {
    focus = effect
  })
  Object.defineProperty(AppState, 'currentState', { value: 'active', writable: true, configurable: true })
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (s: string) => void) => {
    onAppState = listener
    return { remove: jest.fn() }
  }) as never)
})
afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
})

const flush = () => act(async () => undefined)
const step = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)))

const sessionOpens = (at: number) =>
  act(async () => {
    mockSession = { sessionOpenedAt: at }
    mockSessionListeners.forEach((listener) => listener())
  })

const mount = (service: RoomsService) => {
  const poll = renderHook(() => useRoomRowsPoll(service, true))
  const list = renderHook(() => ({ rows: useRoomRows(), unread: useRoomsUnreadCount() }))
  return { poll, list }
}

describe('rooms as Messages rows', () => {
  test('each room the member holds, with its newest post and who wrote it; a room met first starts seen', async () => {
    const s = serviceWith(
      [
        room('planning'),
        room('custody', { source: 'custody', communityDid: undefined }),
        room('gone', { standing: 'lapsed' }),
      ],
      { planning: [note('n1', 1), note('n2', 2)] },
      { n2: chat('The agenda is in Notes') }
    )
    const { list } = mount(s)
    await flush()
    expect(list.result.current.rows.rows.map((r) => r.roomId)).toEqual(['planning'])
    const row = list.result.current.rows.rows[0]
    expect(row).toMatchObject({
      key: 'planning',
      communityDid: LAB,
      unread: 0,
      lastPost: { by: SAM, mine: false, text: 'The agenda is in Notes', kind: 'chat' },
    })
    expect(row.lastActivityAt?.toISOString()).toBe(note('n2', 2).updatedAt)
    // Only the newest post is read in full.
    expect(s.readNote).toHaveBeenCalledTimes(1)
  })

  test("posts by others after the newest seen count; the member's own don't; the room screen showing them clears them", async () => {
    const notes: Record<string, NoteSummary[]> = { planning: [note('n1', 1)] }
    const s = serviceWith([room('planning')], notes)
    const { list } = mount(s)
    await flush()
    notes.planning.push(note('n2', 2), note('mine', 3, ME), note('n4', 4))
    await act(async () => refreshRoomRows())
    expect(list.result.current.rows.rows[0].unread).toBe(2)
    expect(list.result.current.unread).toBe(2)
    // Asked only for what came after the newest post already read.
    expect(s.listNotes).toHaveBeenLastCalledWith('planning', { sinceVersion: 1 })
    act(() => markRoomSeen(s, 'planning', 4))
    expect(list.result.current.rows.rows[0].unread).toBe(0)
    expect(list.result.current.unread).toBe(0)
  })

  test('seen stays seen after a relaunch: only what came after it counts', async () => {
    const notes: Record<string, NoteSummary[]> = { planning: [note('n1', 1), note('n2', 2)] }
    const s = serviceWith([room('planning')], notes)
    const first = mount(s)
    await flush()
    // Past what first sight kept: the room screen shows a newer post.
    notes.planning.push(note('n3', 3))
    await act(async () => refreshRoomRows())
    act(() => markRoomSeen(s, 'planning', 3))
    first.poll.unmount()
    first.list.unmount()
    // A relaunch: memory gone, the kept versions read back; two posts arrived meanwhile.
    resetRoomRows()
    notes.planning.push(note('n4', 4), note('n5', 5))
    const again = mount(s)
    await flush()
    expect(again.list.result.current.rows.rows[0].unread).toBe(2)
    // Kept as a short hash of the room's ID, never the ID.
    const kept = (await AsyncStorage.getItem(ROOMS_SEEN_KEY)) as string
    expect(kept).not.toContain('planning')
    expect(Object.keys(JSON.parse(kept))).toEqual([expect.stringMatching(/^[0-9a-f]{16}$/)])
  })

  test('nothing new reads nothing; an edit to an older post never takes the row back', async () => {
    const notes: Record<string, NoteSummary[]> = { planning: [note('n1', 1), note('n2', 2)] }
    const s = serviceWith([room('planning')], notes, { n2: chat('Newest') })
    const { list } = mount(s)
    await flush()
    await act(async () => refreshRoomRows())
    expect(s.listNotes).toHaveBeenCalledTimes(2)
    expect(s.readNote).toHaveBeenCalledTimes(1)
    // n1 edited: a higher version, its own (earlier) time.
    notes.planning[0] = note('n1', 3, SAM, { updatedAt: note('n1', 1).updatedAt })
    await act(async () => refreshRoomRows())
    expect(s.readNote).toHaveBeenCalledTimes(1)
    expect(list.result.current.rows.rows[0].lastPost?.text).toBe('Newest')
    expect(list.result.current.rows.rows[0].lastActivityAt?.toISOString()).toBe(note('n2', 2).updatedAt)
  })

  describe('a record shown nowhere is not what the row says', () => {
    const reaction = (key: string, version: number) =>
      ({ ...note(key, version), kind: 'reaction', inReplyTo: { key: 'n1' }, updatedAt: at(version) }) as NoteSummary
    const at = (version: number) => new Date(Date.UTC(2026, 10, 4, 9, version)).toISOString()
    const message = (key: string, version: number, over: object = {}) =>
      ({ ...note(key, version), updatedAt: at(version), ...over }) as NoteSummary

    test('a newest reaction: the row says the last thing that is not one, at its time', async () => {
      const notes = { planning: [message('n1', 1), reaction('r1', 2), reaction('r2', 3)] }
      const s = serviceWith([room('planning')], notes, { n1: chat('Hello'), r1: '👍', r2: '🎉' })
      const { list } = mount(s)
      await flush()
      expect(list.result.current.rows.rows[0].lastPost?.text).toBe('Hello')
      expect(list.result.current.rows.rows[0].lastActivityAt?.toISOString()).toBe(at(1))
      expect(s.readNote).toHaveBeenCalledTimes(3)
    })

    test('only reactions: the row says nothing of them', async () => {
      const notes = { planning: [reaction('r1', 1)] }
      const s = serviceWith([room('planning')], notes, { r1: '👍' })
      const { list } = mount(s)
      await flush()
      expect(list.result.current.rows.rows[0].lastPost).toBeUndefined()
    })

    test('a reaction after a message read before leaves the row as it was', async () => {
      const notes: Record<string, NoteSummary[]> = { planning: [message('n1', 1)] }
      const s = serviceWith([room('planning')], notes, { n1: chat('Hello'), r1: '👍' })
      const { list } = mount(s)
      await flush()
      notes.planning.push(reaction('r1', 2))
      await act(async () => refreshRoomRows())
      expect(list.result.current.rows.rows[0].lastPost?.text).toBe('Hello')
      expect(list.result.current.rows.rows[0].lastActivityAt?.toISOString()).toBe(at(1))
    })

    test('the message the row quotes, taken back: the row stops quoting it', async () => {
      const notes: Record<string, NoteSummary[]> = { planning: [message('n1', 1)] }
      const bodies: Record<string, string> = { n1: chat('Taken back') }
      const s = serviceWith([room('planning')], notes, bodies)
      const { list } = mount(s)
      await flush()
      expect(list.result.current.rows.rows[0].lastPost?.text).toBe('Taken back')
      notes.planning[0] = message('n1', 2, { kind: 'message' })
      bodies.n1 = ''
      await act(async () => refreshRoomRows())
      expect(list.result.current.rows.rows[0].lastPost).toBeUndefined()
    })

    test('reads a few records at most to find it (ten)', async () => {
      const notes = { planning: Array.from({ length: 14 }, (_, i) => reaction(`r${i}`, i + 1)) }
      const s = serviceWith([room('planning')], notes, {})
      mount(s)
      await flush()
      expect(s.readNote).toHaveBeenCalledTimes(10)
    })

    // 283.7 ("Member …ss-vtc: Message", a badge of 1, and nothing new in the room): the row quoted a record it had
    // not read, or one with nothing to show, as an empty chat post.
    test('a newest record whose read fails: never quoted as "Message"; the row keeps the last post read; still counted', async () => {
      const notes: Record<string, NoteSummary[]> = { planning: [message('n1', 1)] }
      const s = serviceWith([room('planning')], notes, { n1: chat('Hello') })
      const { list } = mount(s)
      await flush()
      notes.planning.push(message('n2', 2))
      const read = s.readNote.getMockImplementation()!
      s.readNote.mockImplementation(async (roomId: string, key: string) => {
        if (key === 'n2') throw new Error('VtaNoAnswer')
        return read(roomId, key)
      })
      await act(async () => refreshRoomRows())
      const row = list.result.current.rows.rows[0]
      expect(row.lastPost?.text).toBe('Hello')
      expect(row.lastPost?.text).not.toBe('')
      // By design: likely a real post not opened yet.
      expect(row.unread).toBe(1)
      // Opening the room clears it, as it does any unread: seen moves past it.
      act(() => markRoomSeen(s, 'planning', 2))
      expect(list.result.current.rows.rows[0].unread).toBe(0)
      expect(list.result.current.unread).toBe(0)
    })

    // Review of #1451: on a cold start every read failing left "No posts yet" for good (later reads ask only what came
    // after), and a failing agent cost ten waits.
    describe('a read that fails', () => {
      const failingFor = (s: ReturnType<typeof serviceWith>, keys: Set<string>) => {
        const read = s.readNote.getMockImplementation()!
        s.readNote.mockImplementation(async (roomId: string, key: string) => {
          if (keys.has(key)) throw new Error('VtaNoAnswer')
          return read(roomId, key)
        })
      }

      test('on a cold start: one read, not ten; the row is still reading, never "No posts yet"', async () => {
        const notes = { planning: [message('n1', 1), message('n2', 2), message('n3', 3)] }
        const s = serviceWith([room('planning')], notes, { n1: chat('One'), n2: chat('Two'), n3: chat('Three') })
        failingFor(s, new Set(['n1', 'n2', 'n3']))
        const { list } = mount(s)
        await flush()
        expect(s.readNote).toHaveBeenCalledTimes(1)
        const row = list.result.current.rows.rows[0]
        expect(row.reading).toBe(true)
        expect(row.lastPost).toBeUndefined()
      })

      test('read again at the next read, though nothing new is listed; then quoted, and no longer reading', async () => {
        const notes = { planning: [message('n1', 1), message('n2', 2), message('n3', 3)] }
        const s = serviceWith([room('planning')], notes, { n1: chat('One'), n2: chat('Two'), n3: chat('Three') })
        const down = new Set(['n1', 'n2', 'n3'])
        failingFor(s, down)
        const { list } = mount(s)
        await flush()
        down.clear()
        await act(async () => refreshRoomRows())
        // The listing asked only after version 3, so it listed nothing; the kept record was read anyway.
        expect(s.listNotes).toHaveBeenLastCalledWith('planning', { sinceVersion: 3 })
        const row = list.result.current.rows.rows[0]
        expect(row.lastPost?.text).toBe('Three')
        expect(row.reading).toBeUndefined()
        // Read now, so nothing is kept to read again: the next read reads nothing.
        const reads = s.readNote.mock.calls.length
        await act(async () => refreshRoomRows())
        expect(s.readNote.mock.calls).toHaveLength(reads)
      })

      test('the record read again shows nowhere: the older ones not tried before are read next', async () => {
        const notes = { planning: [message('n1', 1), reaction('r2', 2)] }
        const s = serviceWith([room('planning')], notes, { n1: chat('Hello'), r2: '👍' })
        const down = new Set(['n1', 'r2'])
        failingFor(s, down)
        const { list } = mount(s)
        await flush()
        expect(s.readNote).toHaveBeenCalledTimes(1)
        down.clear()
        await act(async () => refreshRoomRows())
        expect(list.result.current.rows.rows[0].lastPost?.text).toBe('Hello')
      })

      test('CONTROL: a record shown nowhere does not stop the reads; the failed one after it does', async () => {
        const notes = { planning: [message('n1', 1), message('n2', 2), reaction('r3', 3)] }
        const s = serviceWith([room('planning')], notes, { n1: chat('Hello'), n2: chat('Later'), r3: '👍' })
        failingFor(s, new Set(['n2']))
        const { list } = mount(s)
        await flush()
        // r3 read and passed over; n2 fails, so n1 waits for the next read.
        expect(s.readNote.mock.calls.map(([, key]) => key)).toEqual(['r3', 'n2'])
        expect(list.result.current.rows.rows[0].reading).toBe(true)
      })

      // Review of #1451: a record that can never be opened was kept to read again for ever, and the row stayed reading.
      test('a record refused for good is passed over: the older ones are read and quoted, and it is not read again', async () => {
        const notes = { planning: [message('n1', 1), message('n2', 2), message('n3', 3)] }
        const s = serviceWith([room('planning')], notes, { n1: chat('One'), n2: chat('Two'), n3: chat('Three') })
        const read = s.readNote.getMockImplementation()!
        s.readNote.mockImplementation(async (roomId: string, key: string) => {
          if (key === 'n3') throw new RoomsRefused('readNote', 'beyondChain', false)
          return read(roomId, key)
        })
        const { list } = mount(s)
        await flush()
        const row = list.result.current.rows.rows[0]
        expect(row.lastPost?.text).toBe('Two')
        expect(row.reading).toBeUndefined()
        const reads = s.readNote.mock.calls.length
        await act(async () => refreshRoomRows())
        expect(s.readNote.mock.calls).toHaveLength(reads)
      })

      test('CONTROL: a refusal that may pass (notDelivered) stops the reads, and the record is read again next time', async () => {
        const notes = { planning: [message('n1', 1), message('n2', 2), message('n3', 3)] }
        const s = serviceWith([room('planning')], notes, { n1: chat('One'), n2: chat('Two'), n3: chat('Three') })
        const read = s.readNote.getMockImplementation()!
        let refuse = true
        s.readNote.mockImplementation(async (roomId: string, key: string) => {
          if (key === 'n3' && refuse) throw new RoomsRefused('readNote', 'notDelivered', true)
          return read(roomId, key)
        })
        const { list } = mount(s)
        await flush()
        expect(s.readNote.mock.calls.map(([, key]) => key)).toEqual(['n3'])
        expect(list.result.current.rows.rows[0].reading).toBe(true)
        refuse = false
        await act(async () => refreshRoomRows())
        expect(list.result.current.rows.rows[0].lastPost?.text).toBe('Three')
      })

      test('with a post quoted before, the row keeps it while the newer one is read again', async () => {
        const notes: Record<string, NoteSummary[]> = { planning: [message('n1', 1)] }
        const s = serviceWith([room('planning')], notes, { n1: chat('Hello'), n2: chat('Later') })
        const { list } = mount(s)
        await flush()
        notes.planning.push(message('n2', 2))
        const down = new Set(['n2'])
        failingFor(s, down)
        await act(async () => refreshRoomRows())
        expect(list.result.current.rows.rows[0].lastPost?.text).toBe('Hello')
        expect(list.result.current.rows.rows[0].reading).toBeUndefined()
        down.clear()
        await act(async () => refreshRoomRows())
        expect(list.result.current.rows.rows[0].lastPost?.text).toBe('Later')
      })
    })

    test('a post with a file and no words is quoted and counted', async () => {
      const notes: Record<string, NoteSummary[]> = { planning: [message('n1', 1)] }
      const bodies: Record<string, string> = { n1: chat('Hello') }
      const s = serviceWith([room('planning')], notes, bodies)
      const { list } = mount(s)
      await flush()
      const agenda = { fileId: 'file-agenda', name: toInertText('agenda.pdf'), mediaType: 'application/pdf' }
      notes.planning.push(message('n2', 2, { files: [agenda] }))
      bodies.n2 = ''
      await act(async () => refreshRoomRows())
      const row = list.result.current.rows.rows[0]
      expect(row.unread).toBe(1)
      expect(row.lastPost).toBeDefined()
      expect(row.lastPost?.text).not.toBe('Hello')
    })

    test('a record that reads with nothing to show (no words, no file): not quoted, and not counted', async () => {
      const notes: Record<string, NoteSummary[]> = { planning: [message('n1', 1)] }
      const bodies: Record<string, string> = { n1: chat('Hello') }
      const s = serviceWith([room('planning')], notes, bodies)
      const { list } = mount(s)
      await flush()
      // A record that opens to an empty body, with no kind and no title: placed in the chat, with nothing in it.
      notes.planning.push(message('n2', 2))
      bodies.n2 = ''
      await act(async () => refreshRoomRows())
      const row = list.result.current.rows.rows[0]
      expect(row.lastPost?.text).toBe('Hello')
      expect(row.unread).toBe(0)
    })

    test('a newest reaction is not counted either', async () => {
      const notes: Record<string, NoteSummary[]> = { planning: [message('n1', 1)] }
      const s = serviceWith([room('planning')], notes, { n1: chat('Hello'), r1: '👍' })
      const { list } = mount(s)
      await flush()
      notes.planning.push(reaction('r1', 2))
      await act(async () => refreshRoomRows())
      expect(list.result.current.rows.rows[0].unread).toBe(0)
    })

    test('CONTROL: a new post with words is quoted and counted', async () => {
      const notes: Record<string, NoteSummary[]> = { planning: [message('n1', 1)] }
      const s = serviceWith([room('planning')], notes, { n1: chat('Hello'), n2: chat('See you at noon') })
      const { list } = mount(s)
      await flush()
      notes.planning.push(message('n2', 2))
      await act(async () => refreshRoomRows())
      const row = list.result.current.rows.rows[0]
      expect(row.lastPost?.text).toBe('See you at noon')
      expect(row.unread).toBe(1)
    })
  })

  test('every two minutes only while Messages is in view; on coming back to the app, not within a minute', async () => {
    const s = serviceWith([room('planning')], { planning: [note('n1', 1)] })
    mount(s)
    await flush()
    expect(s.listMyRooms).toHaveBeenCalledTimes(1)
    await step(ROWS_POLL_MS)
    expect(s.listMyRooms).toHaveBeenCalledTimes(1)
    // Messages comes into view: it reads (past the focus floor) and the poll runs.
    let leave: (() => void) | void
    await act(async () => {
      leave = focus?.()
    })
    expect(s.listMyRooms).toHaveBeenCalledTimes(2)
    await step(ROWS_POLL_MS)
    expect(s.listMyRooms).toHaveBeenCalledTimes(3)
    // Back to the app within a minute of the last read: nothing; after it: a read.
    await act(async () => onAppState?.('active'))
    expect(s.listMyRooms).toHaveBeenCalledTimes(3)
    await step(ROWS_RETURN_FLOOR_MS)
    await act(async () => onAppState?.('active'))
    expect(s.listMyRooms).toHaveBeenCalledTimes(4)
    // Messages out of view: the two-minute tick reads nothing.
    act(() => leave?.())
    await step(ROWS_POLL_MS)
    expect(s.listMyRooms).toHaveBeenCalledTimes(4)
  })

  test('Hide takes a room off Messages and the badge until someone posts; Undo puts back exactly what was there', async () => {
    const notes: Record<string, NoteSummary[]> = { planning: [note('n1', 1)], desk: [note('d1', 1)] }
    const s = serviceWith([room('planning'), room('desk')], notes)
    const first = mount(s)
    await flush()
    notes.planning.push(note('n2', 2))
    await act(async () => refreshRoomRows())
    expect(first.list.result.current.unread).toBe(1)

    let undo: (() => void) | undefined
    act(() => {
      undo = hideRoom('planning')
    })
    expect(first.list.result.current.rows.rows.map((r) => r.roomId)).toEqual(['desk'])
    expect(first.list.result.current.unread).toBe(0)
    act(() => undo?.())
    expect(first.list.result.current.rows.rows.map((r) => r.roomId)).toEqual(['planning', 'desk'])
    expect(first.list.result.current.unread).toBe(1)

    // Hidden again, and still hidden after a relaunch.
    act(() => void hideRoom('planning'))
    first.poll.unmount()
    first.list.unmount()
    resetRoomRows()
    const again = mount(s)
    await flush()
    expect(again.list.result.current.rows.rows.map((r) => r.roomId)).toEqual(['desk'])
    const kept = (await AsyncStorage.getItem(ROOMS_HIDDEN_KEY)) as string
    expect(kept).not.toContain('planning')

    // Someone posts: it's back, and only what came after the hide counts (n2 was put away as read).
    notes.planning.push(note('n3', 3))
    await act(async () => refreshRoomRows())
    expect(again.list.result.current.rows.rows.map((r) => r.roomId)).toEqual(['planning', 'desk'])
    expect(again.list.result.current.unread).toBe(1)
  })

  test('Show puts a hidden room back on Messages at once, still read, and it stays shown after a relaunch', async () => {
    const notes: Record<string, NoteSummary[]> = { planning: [note('n1', 1)], desk: [note('d1', 1)] }
    const s = serviceWith([room('planning'), room('desk')], notes)
    const first = mount(s)
    const hidden = renderHook(() => useHiddenRoomCount())
    await flush()
    notes.planning.push(note('n2', 2))
    await act(async () => refreshRoomRows())
    // Control: nothing hidden, nothing to show.
    expect(hidden.result.current).toBe(0)
    expect(showRoom('planning')).toBe(false)

    act(() => void hideRoom('planning'))
    expect(isRoomHidden('planning')).toBe(true)
    expect(hidden.result.current).toBe(1)
    expect(first.list.result.current.rows.rows.map((r) => r.roomId)).toEqual(['desk'])

    act(() => void showRoom('planning'))
    expect(isRoomHidden('planning')).toBe(false)
    expect(hidden.result.current).toBe(0)
    expect(first.list.result.current.rows.rows.map((r) => r.roomId)).toEqual(['planning', 'desk'])
    // What was put away as read when it was hidden stays read.
    expect(first.list.result.current.unread).toBe(0)

    first.poll.unmount()
    first.list.unmount()
    hidden.unmount()
    // Its writes land before the app is relaunched: a relaunch loses only what is still in memory.
    await flush()
    resetRoomRows()
    const again = mount(s)
    await flush()
    expect(again.list.result.current.rows.rows.map((r) => r.roomId)).toEqual(['planning', 'desk'])
  })

  test("a room's details offer Hide only for a room Messages has as a row (control: one it hasn't read)", async () => {
    expect(canHideRoom('planning')).toBe(false)
    mount(serviceWith([room('planning')], { planning: [note('n1', 1)] }))
    await flush()
    expect(canHideRoom('planning')).toBe(true)
    expect(canHideRoom('elsewhere')).toBe(false)
  })

  test('a read that fails says so and keeps the rows; no agent linked, no rows and nothing asked', async () => {
    const s = serviceWith([room('planning')], { planning: [note('n1', 1)] })
    const { list } = mount(s)
    await flush()
    s.listMyRooms.mockRejectedValueOnce(new Error('agent unreachable'))
    await act(async () => refreshRoomRows())
    expect(list.result.current.rows.failed).toBe(true)
    expect(list.result.current.rows.rows).toHaveLength(1)

    resetRoomRows()
    const unlinked = serviceWith([room('planning')], {})
    renderHook(() => useRoomRowsPoll(unlinked, false))
    await flush()
    expect(unlinked.listMyRooms).not.toHaveBeenCalled()
  })
})

// On a cold launch the agent may not be ready, and a room's first read fails (276.9, once).
describe('a room not read yet', () => {
  const rowOf = (list: { result: { current: { rows: { rows: readonly unknown[] } } } }) =>
    list.result.current.rows.rows[0] as { reading?: boolean; lastPost?: { text: string } }

  test('is reading, not empty, and is read again soon without waiting for a return or Messages', async () => {
    const s = serviceWith([room('planning')], { planning: [note('n1', 1)] })
    s.listNotes.mockRejectedValueOnce(new Error('agent not ready'))
    const { list } = mount(s)
    await flush()
    expect(rowOf(list)).toMatchObject({ reading: true })
    expect(rowOf(list).lastPost).toBeUndefined()

    await step(ROWS_RETRY_MS[0])
    expect(s.listMyRooms).toHaveBeenCalledTimes(2)
    expect(rowOf(list).reading).toBeUndefined()
    expect(rowOf(list).lastPost?.text).toBe('n1')
    // Every room read: no more reads until the usual moments.
    await step(ROWS_RETRY_MS[2] * 2)
    expect(s.listMyRooms).toHaveBeenCalledTimes(2)
  })

  test('a first listing that stopped early with nothing in it is still reading; a complete empty one has no posts', async () => {
    const s = serviceWith([room('planning'), room('quiet')], { planning: [note('n1', 1)] })
    s.listNotes.mockImplementationOnce(async () => ({
      notes: [],
      complete: false,
      check: { verdict: 'consistent', detail: '' },
    }))
    const { list } = mount(s)
    await flush()
    const { rows } = list.result.current.rows
    expect(rows.find((r) => r.roomId === 'planning')?.reading).toBe(true)
    expect(rows.find((r) => r.roomId === 'quiet')?.reading).toBeUndefined()
  })

  test('tries again three times, sooner then later, then waits for the usual moments; a read that fails entirely too', async () => {
    const s = serviceWith([room('planning')], { planning: [note('n1', 1)] })
    s.listNotes.mockRejectedValue(new Error('agent not ready'))
    mount(s)
    await flush()
    expect(s.listMyRooms).toHaveBeenCalledTimes(1)
    for (const [i, ms] of ROWS_RETRY_MS.entries()) {
      await step(ms - 1)
      expect(s.listMyRooms).toHaveBeenCalledTimes(i + 1)
      await step(1)
      expect(s.listMyRooms).toHaveBeenCalledTimes(i + 2)
    }
    await step(ROWS_RETRY_MS[2] * 3)
    expect(s.listMyRooms).toHaveBeenCalledTimes(ROWS_RETRY_MS.length + 1)

    resetRoomRows()
    const down = serviceWith([room('planning')], { planning: [note('n1', 1)] })
    down.listMyRooms.mockRejectedValueOnce(new Error('agent unreachable'))
    const { list } = mount(down)
    await flush()
    expect(list.result.current.rows.failed).toBe(true)
    await step(ROWS_RETRY_MS[0])
    expect(down.listMyRooms).toHaveBeenCalledTimes(2)
    expect(list.result.current.rows.failed).toBe(false)
  })

  test('away from the app, a retry due reads nothing and keeps no timer; coming back reads at once and counts it', async () => {
    const s = serviceWith([room('planning')], { planning: [note('n1', 1)] })
    s.listNotes.mockRejectedValue(new Error('agent not ready'))
    mount(s)
    await flush()
    Object.defineProperty(AppState, 'currentState', { value: 'background', writable: true, configurable: true })
    await step(ROWS_RETRY_MS[0])
    // Nothing read, and no retry armed again: nothing wakes the app while it is away.
    expect(s.listMyRooms).toHaveBeenCalledTimes(1)
    const armed = jest.spyOn(global, 'setTimeout')
    await step(ROWS_RETRY_MS[2] * 10)
    expect(armed.mock.calls.filter(([, ms]) => (ROWS_RETRY_MS as readonly unknown[]).includes(ms))).toHaveLength(0)
    armed.mockRestore()
    expect(s.listMyRooms).toHaveBeenCalledTimes(1)
    // Back within the return floor: it reads at once all the same, and the rest of the retries follow.
    Object.defineProperty(AppState, 'currentState', { value: 'active', writable: true, configurable: true })
    await act(async () => onAppState?.('active'))
    expect(s.listMyRooms).toHaveBeenCalledTimes(2)
    await step(ROWS_RETRY_MS[1] + ROWS_RETRY_MS[2])
    expect(s.listMyRooms).toHaveBeenCalledTimes(ROWS_RETRY_MS.length + 1)
    await step(ROWS_RETRY_MS[2] * 3)
    expect(s.listMyRooms).toHaveBeenCalledTimes(ROWS_RETRY_MS.length + 1)
  })

  test('a retry armed when the poll unmounts never runs, and leaves no timer', async () => {
    const s = serviceWith([room('planning')], { planning: [note('n1', 1)] })
    s.listNotes.mockRejectedValue(new Error('agent not ready'))
    const { poll, list } = mount(s)
    await flush()
    expect(s.listMyRooms).toHaveBeenCalledTimes(1)
    const armed = jest.spyOn(global, 'setTimeout')
    list.unmount()
    poll.unmount()
    await step(ROWS_RETRY_MS[2] * 3)
    expect(s.listMyRooms).toHaveBeenCalledTimes(1)
    expect(armed.mock.calls.filter(([, ms]) => (ROWS_RETRY_MS as readonly unknown[]).includes(ms))).toHaveLength(0)
    armed.mockRestore()
    expect(jest.getTimerCount()).toBe(0)
  })
})

// 34VR-Y58H (277.8, 11-03): a room listed for a re-invited identity whose keys the agent does not hold read as
// "reading" on every poll, and its read failed each time. Not joined, it is not read, and says so.
describe('a room not joined yet', () => {
  test('is never read, nor shown as reading, and is not counted as unread (control: a joined room beside it reads)', async () => {
    const s = serviceWith([room('first', { tier: 'attributed', joined: false }), room('planning')], {
      planning: [note('n1', 1)],
    })
    const { list } = mount(s)
    await flush()
    const rows = list.result.current.rows.rows as readonly { roomId: string; reading?: boolean; notJoined?: boolean }[]
    expect(rows.find((r) => r.roomId.endsWith('first'))).toMatchObject({ notJoined: true })
    expect(rows.find((r) => r.roomId.endsWith('first'))?.reading).toBeUndefined()
    expect(s.listNotes.mock.calls.map(([roomId]) => String(roomId))).toEqual([expect.stringMatching(/planning$/)])
  })
})

describe('a slow agent (X5JN-PEWP: the posts came 30 s after the listing)', () => {
  /** A promise this test settles: a room's posts the agent hasn't answered yet. */
  const held = () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    return { gate, release: () => release() }
  }

  test('the rows show as soon as the rooms are listed, reading, and each fills in as its room is read', async () => {
    const s = serviceWith([room('planning'), room('notes')], { planning: [note('n1', 1)], notes: [note('m1', 1)] })
    const first = held()
    const second = held()
    const real = s.listNotes.getMockImplementation()!
    s.listNotes.mockImplementation(async (roomId: string, options?: { sinceVersion?: number }) => {
      await (roomId === 'planning' ? first.gate : second.gate)
      return real(roomId, options)
    })
    const { list } = mount(s)
    await flush()
    const rows = () => list.result.current.rows.rows.map((r) => [r.roomId, !!r.reading, r.lastPost?.text])
    expect(rows()).toEqual([
      ['planning', true, undefined],
      ['notes', true, undefined],
    ])

    first.release()
    await flush()
    expect(rows()).toEqual([
      ['planning', false, 'n1'],
      ['notes', true, undefined],
    ])

    second.release()
    await flush()
    expect(rows()).toEqual([
      ['planning', false, 'n1'],
      ['notes', false, 'm1'],
    ])
  })

  test('a read asked for while one is out runs once it ends, once (control: none asked, none run)', async () => {
    const s = serviceWith([room('planning')], { planning: [note('n1', 1)] })
    const slow = held()
    const real = s.listNotes.getMockImplementation()!
    s.listNotes.mockImplementationOnce(async (roomId: string, options?: { sinceVersion?: number }) => {
      await slow.gate
      return real(roomId, options)
    })
    mount(s)
    await flush()
    expect(s.listMyRooms).toHaveBeenCalledTimes(1)

    // Pull to refresh twice while the first read waits on the agent: one more read, after it, not two and not none.
    refreshRoomRows()
    refreshRoomRows()
    await flush()
    expect(s.listMyRooms).toHaveBeenCalledTimes(1)
    slow.release()
    await flush()
    expect(s.listMyRooms).toHaveBeenCalledTimes(2)
    await step(ROWS_RETRY_MS[2])
    expect(s.listMyRooms).toHaveBeenCalledTimes(2)

    // Control: nothing asked while a read is out, nothing more after it.
    const t = serviceWith([room('planning')], { planning: [note('n1', 1)] })
    resetRoomRows()
    const calm = held()
    const tReal = t.listNotes.getMockImplementation()!
    t.listNotes.mockImplementationOnce(async (roomId: string, options?: { sinceVersion?: number }) => {
      await calm.gate
      return tReal(roomId, options)
    })
    mount(t)
    await flush()
    calm.release()
    await flush()
    expect(t.listMyRooms).toHaveBeenCalledTimes(1)
  })

  test('a retry due while a read is out reads nothing more: that read arms the next retry (control: none out, it reads)', async () => {
    const s = serviceWith([room('planning')], { planning: [note('n1', 1)] })
    s.listNotes.mockRejectedValueOnce(new Error('agent not ready'))
    mount(s)
    await flush()
    expect(s.listMyRooms).toHaveBeenCalledTimes(1)

    // Pull to refresh just before the retry is due, and the agent holds that read past it.
    const slow = held()
    const real = s.listNotes.getMockImplementation()!
    s.listNotes.mockImplementationOnce(async (roomId: string, options?: { sinceVersion?: number }) => {
      await slow.gate
      return real(roomId, options)
    })
    await step(ROWS_RETRY_MS[0] - 1)
    refreshRoomRows()
    await flush()
    expect(s.listMyRooms).toHaveBeenCalledTimes(2)
    await step(1)
    slow.release()
    await flush()
    await step(ROWS_RETRY_MS[2] * 2)
    // The refresh read every room: no retry, and nothing queued behind it.
    expect(s.listMyRooms).toHaveBeenCalledTimes(2)

    // Control: the same retry with no read out reads.
    const t = serviceWith([room('planning')], { planning: [note('n1', 1)] })
    resetRoomRows()
    t.listNotes.mockRejectedValueOnce(new Error('agent not ready'))
    mount(t)
    await flush()
    await step(ROWS_RETRY_MS[0])
    expect(t.listMyRooms).toHaveBeenCalledTimes(2)
  })

  test('a community that can be read again shows its rooms at once in view; out of view, away or stopped, nothing', async () => {
    const s = serviceWith([room('planning')], { planning: [note('n1', 1)] })
    // The first listing skipped the community: a step kept its session.
    s.listMyRooms.mockResolvedValueOnce([])
    const stop = jest.fn()
    let readable: (() => void) | undefined
    Object.assign(s, {
      onReadable: jest.fn((listener: () => void) => {
        readable = listener
        return stop
      }),
    })
    const { poll, list } = mount(s)
    await flush()
    expect(list.result.current.rows.rows).toEqual([])

    // Control: Messages not in view, so nothing is read, as the two-minute poll reads nothing then.
    await act(async () => readable?.())
    expect(s.listMyRooms).toHaveBeenCalledTimes(1)

    act(() => void focus?.())
    await flush()
    expect(s.listMyRooms).toHaveBeenCalledTimes(1)
    await act(async () => readable?.())
    expect(s.listMyRooms).toHaveBeenCalledTimes(2)
    expect(list.result.current.rows.rows.map((r) => r.roomId)).toEqual(['planning'])

    Object.defineProperty(AppState, 'currentState', { value: 'background', writable: true, configurable: true })
    await act(async () => readable?.())
    expect(s.listMyRooms).toHaveBeenCalledTimes(2)

    expect(stop).not.toHaveBeenCalled()
    poll.unmount()
    expect(stop).toHaveBeenCalledTimes(1)
  })

  test('the agent back reads a failed read at once, not at its retry (control: rows all read ask nothing)', async () => {
    const s = serviceWith([room('planning')], { planning: [note('n1', 1)] })
    s.listMyRooms.mockRejectedValueOnce(new Error('agent not back yet'))
    const { list } = mount(s)
    await flush()
    expect(list.result.current.rows.failed).toBe(true)
    expect(s.listMyRooms).toHaveBeenCalledTimes(1)

    await sessionOpens(1_000)
    expect(s.listMyRooms).toHaveBeenCalledTimes(2)
    expect(list.result.current.rows.failed).toBe(false)
    expect(list.result.current.rows.rows.map((r) => r.roomId)).toEqual(['planning'])

    await sessionOpens(2_000)
    expect(s.listMyRooms).toHaveBeenCalledTimes(2)
  })

  test('the agent back reads a room left unread; away it reads nothing and the retry stays', async () => {
    const s = serviceWith([room('planning')], { planning: [note('n1', 1)] })
    s.listNotes.mockRejectedValueOnce(new Error('agent not back yet'))
    s.listNotes.mockRejectedValueOnce(new Error('agent not back yet'))
    const { list } = mount(s)
    await flush()
    expect(list.result.current.rows.rows[0]).toMatchObject({ reading: true })

    Object.defineProperty(AppState, 'currentState', { value: 'background', writable: true, configurable: true })
    await sessionOpens(1_000)
    expect(s.listMyRooms).toHaveBeenCalledTimes(1)

    Object.defineProperty(AppState, 'currentState', { value: 'active', writable: true, configurable: true })
    await sessionOpens(2_000)
    expect(s.listMyRooms).toHaveBeenCalledTimes(2)
    expect(list.result.current.rows.rows[0]).toMatchObject({ reading: true })
    await sessionOpens(3_000)
    expect(s.listMyRooms).toHaveBeenCalledTimes(3)
    expect(list.result.current.rows.rows[0].reading).toBeUndefined()
  })

  test('the agent back while a read is out reads once more when it ends, once', async () => {
    const s = serviceWith([room('planning')], { planning: [note('n1', 1)] })
    const slow = held()
    const real = s.listNotes.getMockImplementation()!
    s.listNotes.mockImplementationOnce(async (roomId: string, options?: { sinceVersion?: number }) => {
      await slow.gate
      return real(roomId, options)
    })
    mount(s)
    await flush()
    expect(s.listMyRooms).toHaveBeenCalledTimes(1)

    await sessionOpens(1_000)
    expect(s.listMyRooms).toHaveBeenCalledTimes(1)

    await act(async () => slow.release())
    expect(s.listMyRooms).toHaveBeenCalledTimes(2)
    await flush()
    expect(s.listMyRooms).toHaveBeenCalledTimes(2)
  })

  test('the agent back while a read is out over rows already read reads once more; with none out, nothing', async () => {
    const s = serviceWith([room('planning')], { planning: [note('n1', 1)] })
    mount(s)
    await flush()
    expect(s.listMyRooms).toHaveBeenCalledTimes(1)

    const slow = held()
    const real = s.listMyRooms.getMockImplementation()!
    s.listMyRooms.mockImplementationOnce(async () => {
      await slow.gate
      return real()
    })
    await act(async () => refreshRoomRows())
    expect(s.listMyRooms).toHaveBeenCalledTimes(2)

    await sessionOpens(1_000)
    await act(async () => slow.release())
    await flush()
    expect(s.listMyRooms).toHaveBeenCalledTimes(3)

    await sessionOpens(2_000)
    expect(s.listMyRooms).toHaveBeenCalledTimes(3)
  })

  test('a read that changes no row publishes no new rows: Messages and the badge do not re-render (control: a new post does)', async () => {
    const notes = { planning: [note('n1', 1)], board: [note('b1', 1)] }
    const s = serviceWith([room('planning'), room('board')], notes)
    const { list } = mount(s)
    await flush()
    const before = list.result.current.rows.rows
    expect(before.map((r) => r.lastPost?.text)).toEqual(['n1', 'b1'])

    refreshRoomRows()
    await flush()
    expect(list.result.current.rows.rows).toBe(before)

    notes.board.push(note('b2', 2))
    refreshRoomRows()
    await flush()
    expect(list.result.current.rows.rows).not.toBe(before)
    expect(list.result.current.rows.rows.map((r) => r.lastPost?.text)).toEqual(['n1', 'b2'])
  })

  test('a room whose community changes publishes, even with every other field the same (both communities unnamed)', async () => {
    const OTHER = 'did:webvh:QmOther:other.example'
    const rooms = [room('planning', { communityName: undefined })]
    const s = serviceWith(rooms, { planning: [note('n1', 1)] })
    const { list } = mount(s)
    await flush()
    const before = list.result.current.rows.rows
    expect(before[0].communityDid).toBe(LAB)

    rooms[0] = room('planning', { communityName: undefined, communityDid: OTHER })
    refreshRoomRows()
    await flush()
    expect(list.result.current.rows.rows).not.toBe(before)
    expect(list.result.current.rows.rows[0].communityDid).toBe(OTHER)
  })

  test("each read says in the app's log how many rooms it listed, how many aren't read yet, and how long it took", async () => {
    const s = serviceWith([room('planning')], { planning: [note('n1', 1)] })
    s.listNotes.mockRejectedValueOnce(new Error('agent not ready'))
    const lines: string[] = []
    renderHook(() => useRoomRowsPoll(s, true, (line) => lines.push(line)))
    await flush()
    // Why the room did not read, by kind: a row "reading" for a whole report said nothing of why (34VR-Y58H, 11-03).
    expect(lines).toEqual([
      expect.stringMatching(
        /^\[Rooms:rows\] first rows shown: 1, 1 reading, \d+ ms after launch \(\d+ ms into this read\)$/
      ),
      expect.stringMatching(/^\[Rooms:rows\] .+ of .+ not read: failed$/),
      expect.stringMatching(/^\[Rooms:rows\] 1 rooms listed, 1 not read yet, in \d+ ms$/),
    ])
    expect(lines[0]).not.toContain('agent not ready')

    s.listMyRooms.mockRejectedValueOnce(new Error('community unreachable'))
    await step(ROWS_RETRY_MS[0])
    // Found by what it says, not where it sits: a line added before it must not move this test.
    const notListed = lines.find((line) => line.includes('the rooms were not listed'))
    expect(notListed).toMatch(/^\[Rooms:rows\] the rooms were not listed \(\d+ ms\); the rows read before stay$/)
    // The cause is the service's own line; this one never repeats the error's words.
    expect(notListed).not.toContain('unreachable')
  })
})

// 11-17: a cold start is felt by when Messages first has rows, and no line said it: the listed line comes only once
// every room's posts are read.
describe("the first rows of a run, in the app's log", () => {
  const firstLines = (lines: string[]) => lines.filter((l) => l.startsWith('[Rooms:rows] first rows shown'))

  test('are said once, as soon as the rooms are listed, before any room is read', async () => {
    const s = serviceWith([room('planning'), room('garden')], { planning: [note('n1', 1)], garden: [] })
    const lines: string[] = []
    renderHook(() => useRoomRowsPoll(s, true, (line) => lines.push(line)))
    await flush()

    expect(firstLines(lines)).toEqual([
      expect.stringMatching(
        /^\[Rooms:rows\] first rows shown: 2, 2 reading, \d+ ms after launch \(\d+ ms into this read\)$/
      ),
    ])
    expect(lines.indexOf(firstLines(lines)[0])).toBe(0)

    refreshRoomRows()
    await flush()
    expect(firstLines(lines)).toHaveLength(1)
  })

  test('count from launch, so the wait before the read is in the number (ac, 11-17)', async () => {
    // Seven seconds after launch before the rooms are asked, as a cold start's sign-ins take.
    const now = jest.spyOn(Date, 'now').mockReturnValue(RUN_STARTED_AT + 7000)
    try {
      const s = serviceWith([room('planning')], { planning: [] })
      const lines: string[] = []
      renderHook(() => useRoomRowsPoll(s, true, (line) => lines.push(line)))
      await flush()
      expect(firstLines(lines)).toEqual([
        '[Rooms:rows] first rows shown: 1, 1 reading, 7000 ms after launch (0 ms into this read)',
      ])
    } finally {
      now.mockRestore()
    }
  })

  test('control: a listing with no rooms says nothing, and the first one with rooms does', async () => {
    const rooms: RoomSummary[] = []
    const s = serviceWith(rooms, { planning: [] })
    const lines: string[] = []
    renderHook(() => useRoomRowsPoll(s, true, (line) => lines.push(line)))
    await flush()
    expect(firstLines(lines)).toEqual([])

    rooms.push(room('planning'))
    refreshRoomRows()
    await flush()
    expect(firstLines(lines)).toEqual([expect.stringMatching(/first rows shown: 1, 1 reading/)])
  })
})

describe('a community a listing skipped for now (a step kept its session: heldBack)', () => {
  // Two communities, by value: nothing below names a particular one.
  const CHOIR = 'did:webvh:QmChoir:choir.example'
  const both = () => [room('planning'), room('rehearsal', { communityDid: CHOIR, communityName: toInertText('Choir') })]
  const notes = () => ({ planning: [note('p1', 1)], rehearsal: [note('r1', 1), note('r2', 2)] })
  const withHeld = (s: ReturnType<typeof serviceWith>) => {
    const held = { now: [] as { communityDid: string }[] }
    Object.assign(s, { heldBack: jest.fn(() => held.now) })
    return held
  }
  const ids = (rows: readonly { roomId: string }[]) => rows.map((r) => r.roomId).sort()

  test('keeps its rows as read before, and so its chip, beside the community that was read', async () => {
    const n = notes()
    const s = serviceWith(both(), n)
    const held = withHeld(s)
    const { list } = mount(s)
    await flush()
    // Something new from someone else, so the kept row has an unread to keep.
    n.rehearsal.push(note('r3', 3))
    refreshRoomRows()
    await flush()
    expect(ids(list.result.current.rows.rows)).toEqual(['planning', 'rehearsal'])
    expect(list.result.current.unread).toBe(1)
    const before = list.result.current.rows.rows.find((r) => r.roomId === 'rehearsal')!

    s.listMyRooms.mockResolvedValueOnce([room('planning')])
    held.now = [{ communityDid: CHOIR }]
    refreshRoomRows()
    await flush()
    const rows = list.result.current.rows.rows
    expect(ids(rows)).toEqual(['planning', 'rehearsal'])
    // As it was: its community, its newest post and its unread, so Messages' chip for it stays.
    expect(rows.find((r) => r.roomId === 'rehearsal')).toEqual(before)
    expect(new Set(rows.map((r) => r.communityDid))).toEqual(new Set([LAB, CHOIR]))
    expect(before.lastPost?.text).toBe('r3')
    expect(list.result.current.unread).toBe(1)
  })

  test('control: a community a listing leaves out without skipping it (left, or gone) loses its rows', async () => {
    const s = serviceWith(both(), notes())
    withHeld(s)
    const { list } = mount(s)
    await flush()
    s.listMyRooms.mockResolvedValueOnce([room('planning')])
    refreshRoomRows()
    await flush()
    expect(ids(list.result.current.rows.rows)).toEqual(['planning'])
  })

  test('control: only the skipped community keeps rows, not another one the listing left out', async () => {
    const third = room('tenders', { communityDid: 'did:webvh:QmThird:third.example' })
    const s = serviceWith([...both(), third], { ...notes(), tenders: [note('t1', 1)] })
    const held = withHeld(s)
    const { list } = mount(s)
    await flush()
    expect(ids(list.result.current.rows.rows)).toEqual(['planning', 'rehearsal', 'tenders'])
    s.listMyRooms.mockResolvedValueOnce([room('planning')])
    held.now = [{ communityDid: CHOIR }]
    refreshRoomRows()
    await flush()
    expect(ids(list.result.current.rows.rows)).toEqual(['planning', 'rehearsal'])
  })

  test('a room listed anyway while its community is skipped shows once, as read now', async () => {
    const n = notes()
    const s = serviceWith(both(), n)
    const held = withHeld(s)
    const { list } = mount(s)
    await flush()
    n.rehearsal.push(note('r3', 3))
    held.now = [{ communityDid: CHOIR }]
    refreshRoomRows()
    await flush()
    const rows = list.result.current.rows.rows.filter((r) => r.roomId === 'rehearsal')
    expect(rows).toHaveLength(1)
    expect(rows[0].lastPost?.text).toBe('r3')
  })

  test('nothing is asked for a kept row: it is shown, not read', async () => {
    const s = serviceWith(both(), notes())
    const held = withHeld(s)
    mount(s)
    await flush()
    s.listNotes.mockClear()
    s.getRoom.mockClear()
    s.readNote.mockClear()
    s.listMyRooms.mockResolvedValueOnce([room('planning')])
    held.now = [{ communityDid: CHOIR }]
    refreshRoomRows()
    await flush()
    expect(s.listNotes.mock.calls.map(([roomId]) => roomId)).toEqual(['planning'])
    expect(s.getRoom).not.toHaveBeenCalledWith('rehearsal')
    expect(s.readNote).not.toHaveBeenCalledWith('rehearsal', expect.anything())
  })

  test('a kept row still reading asks no retry, nor a read when the agent is back (control: listed, it does both)', async () => {
    const s = serviceWith(both(), notes())
    const held = withHeld(s)
    // Its first read fails: the row stays reading.
    s.listNotes.mockImplementation(async (roomId: string, options?: { sinceVersion?: number }) => {
      if (roomId === 'rehearsal') throw new Error('not yet')
      return {
        notes: notes().planning.filter((n) => options?.sinceVersion === undefined || n.version > options.sinceVersion),
        complete: true,
        check: { verdict: 'consistent', detail: '' },
      }
    })
    const { list } = mount(s)
    await flush()
    expect(list.result.current.rows.rows.find((r) => r.roomId === 'rehearsal')?.reading).toBe(true)
    // Control: listed and reading, it is retried.
    await step(ROWS_RETRY_MS[0])
    expect(s.listMyRooms).toHaveBeenCalledTimes(2)

    s.listMyRooms.mockResolvedValue([room('planning')])
    held.now = [{ communityDid: CHOIR }]
    await step(ROWS_RETRY_MS[1])
    expect(s.listMyRooms).toHaveBeenCalledTimes(3)
    expect(list.result.current.rows.rows.find((r) => r.roomId === 'rehearsal')?.reading).toBe(true)
    // Kept, it asks nothing more: no retry, and the agent back reads nothing.
    await step(ROWS_RETRY_MS[2] + ROWS_RETRY_MS[1])
    await sessionOpens(5_000)
    expect(s.listMyRooms).toHaveBeenCalledTimes(3)
  })

  test('read again once a listing reads it: the kept row gives way to what is read now', async () => {
    const n = notes()
    const s = serviceWith(both(), n)
    const held = withHeld(s)
    const { list } = mount(s)
    await flush()
    s.listMyRooms.mockResolvedValueOnce([room('planning')])
    held.now = [{ communityDid: CHOIR }]
    refreshRoomRows()
    await flush()

    n.rehearsal.push(note('r3', 3))
    held.now = []
    refreshRoomRows()
    await flush()
    const row = list.result.current.rows.rows.find((r) => r.roomId === 'rehearsal')!
    expect(row.lastPost?.text).toBe('r3')
    expect(row.unread).toBe(1)
  })

  test('Hide and seen still work on a kept row', async () => {
    const n = notes()
    const s = serviceWith(both(), n)
    const held = withHeld(s)
    const { list } = mount(s)
    await flush()
    n.rehearsal.push(note('r3', 3))
    refreshRoomRows()
    await flush()
    s.listMyRooms.mockResolvedValue([room('planning')])
    held.now = [{ communityDid: CHOIR }]
    refreshRoomRows()
    await flush()
    expect(list.result.current.rows.rows.find((r) => r.roomId === 'rehearsal')?.unread).toBe(1)
    act(() => markRoomSeen(s, 'rehearsal', 3))
    expect(list.result.current.rows.rows.find((r) => r.roomId === 'rehearsal')?.unread).toBe(0)
    // Still seen after another listing that skips it.
    refreshRoomRows()
    await flush()
    expect(list.result.current.rows.rows.find((r) => r.roomId === 'rehearsal')?.unread).toBe(0)
    expect(canHideRoom('rehearsal')).toBe(true)
    act(() => void hideRoom('rehearsal'))
    expect(ids(list.result.current.rows.rows)).toEqual(['planning'])
  })

  test('the known gap: a community skipped by every listing since launch has no rows to keep', async () => {
    const s = serviceWith(both(), notes())
    const held = withHeld(s)
    s.listMyRooms.mockResolvedValueOnce([room('planning')])
    held.now = [{ communityDid: CHOIR }]
    const { list } = mount(s)
    await flush()
    expect(ids(list.result.current.rows.rows)).toEqual(['planning'])
  })

  test('another agent starts with nothing kept', async () => {
    const s = serviceWith(both(), notes())
    withHeld(s)
    const other = serviceWith([room('planning')], { planning: [note('p1', 1)] })
    Object.assign(other, { heldBack: jest.fn(() => [{ communityDid: CHOIR }]) })
    const poll = renderHook(({ service }: { service: RoomsService }) => useRoomRowsPoll(service, true), {
      initialProps: { service: s as RoomsService },
    })
    const list = renderHook(() => useRoomRows())
    await flush()
    expect(ids(list.result.current.rows)).toEqual(['planning', 'rehearsal'])
    poll.rerender({ service: other })
    await flush()
    expect(ids(list.result.current.rows)).toEqual(['planning'])
  })

  test("the app's log says how many rows were kept, and never which community", async () => {
    const s = serviceWith(both(), notes())
    const held = withHeld(s)
    const lines: string[] = []
    renderHook(() => useRoomRowsPoll(s, true, (line) => lines.push(line)))
    await flush()
    s.listMyRooms.mockResolvedValueOnce([room('planning')])
    held.now = [{ communityDid: CHOIR }]
    refreshRoomRows()
    await flush()
    const last = lines[lines.length - 1]
    expect(last).toMatch(/^\[Rooms:rows\] 1 rooms listed, 0 not read yet, 1 kept as read before, in \d+ ms$/)
    expect(lines.join('\n')).not.toContain('Choir')
  })
})

// 11-17: a cold start showed an empty Messages for the 20-55 s its first listing took. The last run's rows are kept
// in the agent's encrypted wallet (room and community names, never a post's words) and shown at once (rowsAtStart).
describe("the last run's rows at a start", () => {
  const order = (rows: readonly { roomId: string }[]) => rows.map((r) => r.roomId)
  const walletWith = (content?: Record<string, unknown>) => {
    const state: { record: { content: Record<string, unknown> } | null } = { record: content ? { content } : null }
    const genericRecords = {
      findById: jest.fn(async () => state.record),
      save: jest.fn(async ({ content: next }: { content: Record<string, unknown> }) => {
        state.record = { content: next }
      }),
      update: jest.fn(async (record: { content: Record<string, unknown> }) => {
        state.record = record
      }),
    }
    return { genericRecords, state }
  }
  const lastRun = (rows: Record<string, unknown>[]) => ({ v: 1, rows })
  const keptRow = (roomId: string, over: Record<string, unknown> = {}) => ({
    key: roomId,
    roomId,
    roomName: `Name of ${roomId}`,
    nameFrom: 'community',
    communityDid: LAB,
    communityName: 'Keyring Lab',
    lastActivityAt: '2026-11-17T20:00:00.000Z',
    unread: 2,
    ...over,
  })
  /** A service whose first listing waits until `answer`. */
  const waitingService = (rooms: RoomSummary[], wallet: ReturnType<typeof walletWith>) => {
    const s = serviceWith(rooms, { [rooms[0]?.roomId ?? 'none']: [note('n1', 1)] }, { n1: 'the words of a post' })
    let answer: () => void = () => undefined
    s.listMyRooms.mockImplementationOnce(
      () =>
        new Promise<RoomSummary[]>((resolve) => {
          answer = () => resolve(rooms)
        })
    )
    Object.assign(s, { runsOn: wallet })
    return { s, answer: () => act(async () => answer()) }
  }
  afterEach(() => {
    ROOMS_ROWS_AT_START.on = true
    ROOMS_ROWS_AT_START.remoteOff = false
  })

  test('are shown at once, each reading, and the first listing replaces them all', async () => {
    const wallet = walletWith(lastRun([keptRow('planning'), keptRow('gone')]))
    const { s, answer } = waitingService([room('garden')], wallet)
    const lines: string[] = []
    renderHook(() => useRoomRowsPoll(s, true, (line) => lines.push(line)))
    const list = renderHook(() => useRoomRows())
    await flush()

    // Before the listing answers: the last run's rows, by their kept names, each reading.
    expect(order(list.result.current.rows)).toEqual(['planning', 'gone'])
    expect(list.result.current.rows[0]).toMatchObject({ roomName: 'Name of planning', reading: true })
    expect(lines).toContainEqual(
      expect.stringMatching(/^\[Rooms:rows\] 2 rows from the last run shown, \d+ ms after launch$/)
    )

    await answer()
    await flush()
    // The listing's rooms, and none of the last run's that it did not list.
    expect(order(list.result.current.rows)).toEqual(['garden'])
  })

  // Alberto (11-18): a count kept from the last run is not this run's; none shows until the first listing reads it.
  test('show no unread count, in the rows or the tab badge, before the first listing answers', async () => {
    const wallet = walletWith(lastRun([keptRow('planning', { unread: 5 }), keptRow('garden', { unread: 3 })]))
    const { s, answer } = waitingService([room('planning')], wallet)
    renderHook(() => useRoomRowsPoll(s, true))
    const list = renderHook(() => ({ rows: useRoomRows(), unread: useRoomsUnreadCount() }))
    await flush()
    expect(order(list.result.current.rows.rows)).toEqual(['planning', 'garden'])
    expect(list.result.current.rows.rows.map((r) => r.unread)).toEqual([0, 0])
    expect(list.result.current.unread).toBe(0)

    // Once the listing reads the room, its row is this run's: read, and counted as this run counts it, never the 5 kept.
    await answer()
    await flush()
    expect(list.result.current.rows.rows.map((r) => [r.roomId, !!r.reading])).toEqual([['planning', false]])
    expect(list.result.current.unread).not.toBe(5)
  })

  test("keeps this run's rows once they settle: names, never a post's words, nor a count", async () => {
    const wallet = walletWith()
    const s = serviceWith([room('planning')], { planning: [note('n1', 1)] }, { n1: 'the words of a post' })
    Object.assign(s, { runsOn: wallet })
    renderHook(() => useRoomRowsPoll(s, true))
    await flush()
    await step(ROWS_KEEP_DELAY_MS)

    const kept = JSON.stringify(wallet.state.record?.content)
    expect(wallet.state.record?.content).toMatchObject({
      v: 1,
      rows: [expect.objectContaining({ roomId: 'planning' })],
    })
    expect(kept).toContain('planning')
    expect(kept).not.toContain('the words of a post')
    expect(kept).not.toContain('lastPost')
    expect(kept).not.toContain('unread')
  })

  test('control: with nothing kept, Messages waits for its first listing, as before', async () => {
    const wallet = walletWith()
    const { s, answer } = waitingService([room('garden')], wallet)
    renderHook(() => useRoomRowsPoll(s, true))
    const list = renderHook(() => useRoomRows())
    await flush()
    expect(list.result.current.rows).toEqual([])
    await answer()
    await flush()
    expect(order(list.result.current.rows)).toEqual(['garden'])
  })

  test.each([
    ['switched off', { on: false, remoteOff: false }],
    ['turned off remotely', { on: true, remoteOff: true }],
    ['not a boolean (fails closed)', { on: 'true' as unknown as boolean, remoteOff: false }],
  ])('control: %s, nothing is shown or kept, and what was kept is emptied (ac, 11-18)', async (_name, values) => {
    Object.assign(ROOMS_ROWS_AT_START, values)
    const wallet = walletWith(lastRun([keptRow('planning')]))
    const { s, answer } = waitingService([room('garden')], wallet)
    renderHook(() => useRoomRowsPoll(s, true))
    const list = renderHook(() => useRoomRows())
    await flush()
    expect(list.result.current.rows).toEqual([])
    await answer()
    await step(ROWS_KEEP_DELAY_MS)
    // The kill undoes the names at rest: the record names no room. Nothing new is written after it.
    expect(wallet.state.record?.content).toEqual({ v: 1, rows: [] })
    expect(JSON.stringify(wallet.state.record)).not.toContain('planning')
    expect(wallet.genericRecords.update).toHaveBeenCalledTimes(1)
    expect(wallet.genericRecords.save).not.toHaveBeenCalled()
  })

  test('control: switched off with nothing kept, nothing is written at all', async () => {
    ROOMS_ROWS_AT_START.on = false
    const wallet = walletWith()
    const s = serviceWith([room('garden')], { garden: [] })
    Object.assign(s, { runsOn: wallet })
    renderHook(() => useRoomRowsPoll(s, true))
    await flush()
    await step(ROWS_KEEP_DELAY_MS)
    expect(wallet.genericRecords.save).not.toHaveBeenCalled()
    expect(wallet.genericRecords.update).not.toHaveBeenCalled()
  })

  test('control: a listing that answered before the wallet did is never replaced by the last run', async () => {
    const wallet = walletWith(lastRun([keptRow('planning')]))
    let walletAnswers: () => void = () => undefined
    wallet.genericRecords.findById.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          walletAnswers = () => resolve({ content: lastRun([keptRow('planning')]) })
        })
    )
    const s = serviceWith([room('garden')], { garden: [] })
    Object.assign(s, { runsOn: wallet })
    renderHook(() => useRoomRowsPoll(s, true))
    const list = renderHook(() => useRoomRows())
    await flush()
    expect(order(list.result.current.rows)).toEqual(['garden'])
    await act(async () => walletAnswers())
    await flush()
    expect(order(list.result.current.rows)).toEqual(['garden'])
  })

  test('control: a kept record not shaped as rows shows nothing', async () => {
    const wallet = walletWith({ v: 1, rows: [{ roomId: 'planning' }, 'nonsense', keptRow('bad', { communityDid: 7 })] })
    const { s } = waitingService([room('garden')], wallet)
    renderHook(() => useRoomRowsPoll(s, true))
    const list = renderHook(() => useRoomRows())
    await flush()
    expect(list.result.current.rows).toEqual([])
  })

  // Alberto (11-24, 281.2): Messages spun on every row of a cold start, and the room screen had no header card until
  // the room was read. A row from the last run says so (Messages draws it quietly), and carries its room's tier and the
  // end of the member's access, which the room's header card is drawn from.
  test('are marked from last time, with the tier and access end kept; what is not as written is left off', async () => {
    const wallet = walletWith(
      lastRun([
        keptRow('planning', { tier: 'attributed', validUntil: '2027-02-01T00:00:00.000Z' }),
        keptRow('odd', { tier: 'gold', validUntil: 'soon' }),
        keptRow('older', {}),
      ])
    )
    const { s } = waitingService([room('garden')], wallet)
    renderHook(() => useRoomRowsPoll(s, true))
    const list = renderHook(() => useRoomRows())
    await flush()
    const [planning, odd, older] = list.result.current.rows
    expect(planning).toMatchObject({
      roomId: 'planning',
      reading: true,
      fromLastTime: true,
      tier: 'attributed',
      validUntil: '2027-02-01T00:00:00.000Z',
    })
    // A tier this build does not name, a date that is none, a row kept before either was: the row, without them.
    expect(odd).toMatchObject({ roomId: 'odd', fromLastTime: true })
    expect([odd.tier, odd.validUntil, older.tier, older.validUntil]).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ])
  })

  test('the listing answering leaves such a row its time and its quiet mark until its room is read', async () => {
    const wallet = walletWith(lastRun([keptRow('planning')]))
    const { s, answer } = waitingService(
      [room('planning', { tier: 'attributed', validUntil: '2027-02-01T00:00:00.000Z' }), room('garden')],
      wallet
    )
    // The rooms are listed, and their posts are still being read.
    let read: () => void = () => undefined
    const held = new Promise<void>((resolve) => {
      read = resolve
    })
    const listNotes = s.listNotes.getMockImplementation()!
    s.listNotes.mockImplementation(async (roomId, options) => {
      await held
      return listNotes(roomId, options)
    })
    renderHook(() => useRoomRowsPoll(s, true))
    const list = renderHook(() => useRoomRows())
    await flush()
    await answer()
    await flush()
    const rowOf = (roomId: string) => list.result.current.rows.find((r) => r.roomId === roomId)
    expect(rowOf('planning')).toMatchObject({
      reading: true,
      fromLastTime: true,
      lastActivityAt: new Date('2026-11-17T20:00:00.000Z'),
      tier: 'attributed',
      validUntil: '2027-02-01T00:00:00.000Z',
    })
    // Control: a room this run met for the first time has no row to keep quiet: it reads, with the spinner.
    expect(rowOf('garden')).toMatchObject({ reading: true })
    expect(rowOf('garden')?.fromLastTime).toBeUndefined()

    await act(async () => read())
    await flush()
    // Read: the row is this run's own.
    expect(rowOf('planning')?.reading).toBeUndefined()
    expect(rowOf('planning')?.fromLastTime).toBeUndefined()
    expect(rowOf('planning')?.lastPost).toBeDefined()
  })

  test("keeps a room's tier and access end for the next start", async () => {
    const wallet = walletWith()
    const s = serviceWith(
      [room('planning', { tier: 'attributed', validUntil: '2027-02-01T00:00:00.000Z' }), room('garden')],
      { planning: [note('n1', 1)] }
    )
    Object.assign(s, { runsOn: wallet })
    renderHook(() => useRoomRowsPoll(s, true))
    await flush()
    await step(ROWS_KEEP_DELAY_MS)
    const rows = wallet.state.record?.content.rows as Record<string, unknown>[]
    expect(rows.find((r) => r.roomId === 'planning')).toMatchObject({
      tier: 'attributed',
      validUntil: '2027-02-01T00:00:00.000Z',
    })
    expect(rows.find((r) => r.roomId === 'garden')).toMatchObject({ tier: 'open' })
    expect(rows.find((r) => r.roomId === 'garden')).not.toHaveProperty('validUntil')
    expect(JSON.stringify(rows)).not.toContain('fromLastTime')
  })
})

// 11-17: a new invite showed only at the offers poll's next two-minute ask; Messages coming into focus asks again.
describe('Messages asks for room offers again', () => {
  const offersService = () =>
    ({
      capabilities: jest.fn(async () => sampleCapabilities()),
      listOffers: jest.fn(async () => []),
    }) as unknown as RoomsService & { listOffers: jest.Mock }
  afterEach(() => {
    ROOMS_OFFERS_ON_MESSAGES.on = true
  })

  test('when it comes into focus, and when the member tries the rooms again', async () => {
    const offers = offersService()
    renderHook(() => useRoomOffersCount(offers, true))
    await flush()
    expect(offers.listOffers).toHaveBeenCalledTimes(1)
    const list = renderHook(() => useRoomRows())
    await step(OFFERS_REFRESH_FLOOR_MS)

    await act(async () => void focus?.())
    expect(offers.listOffers).toHaveBeenCalledTimes(2)
    await step(OFFERS_REFRESH_FLOOR_MS)
    await act(async () => list.result.current.reload())
    expect(offers.listOffers).toHaveBeenCalledTimes(3)
  })

  test('control: switched off, coming into focus asks nothing of the offers', async () => {
    const offers = offersService()
    renderHook(() => useRoomOffersCount(offers, true))
    await flush()
    renderHook(() => useRoomRows())
    await step(OFFERS_REFRESH_FLOOR_MS)
    ROOMS_OFFERS_ON_MESSAGES.on = false

    await act(async () => void focus?.())
    expect(offers.listOffers).toHaveBeenCalledTimes(1)
  })
})

// Where the person's agent keeps read markers (real/readMarkers.ts): what the room screen shows is told to it, and
// what it holds is taken here, so a phone and a browser count the same posts as unread.
describe("read markers kept by the person's agent", () => {
  type Heard = (roomId: string, marker: { version: number }, how: 'further' | 'moved') => void
  const withMarkers = (s: RoomsService, markers: Record<string, { version: number }> = {}) => {
    const heard: Heard[] = []
    const markRoomRead = jest.fn()
    Object.assign(s, {
      markRoomRead,
      roomReadMarker: (roomId: string) => markers[roomId],
      onRoomReadMarker: (listener: Heard) => {
        heard.push(listener)
        return () => void heard.splice(heard.indexOf(listener), 1)
      },
    })
    /** The agent says where the person has read `roomId` to. */
    const tell = (roomId: string, version: number, how: 'further' | 'moved') =>
      act(() => {
        markers[roomId] = { version }
        heard.forEach((listener) => listener(roomId, { version }, how))
      })
    return { markRoomRead, tell }
  }
  const keptSeen = async () => Object.values(JSON.parse((await AsyncStorage.getItem(ROOMS_SEEN_KEY)) ?? '{}'))

  test('what the room screen shows is told to the agent, with the time the host gave it, even when it is no news here', async () => {
    const s = serviceWith([room('planning')], { planning: [note('n1', 1), note('n2', 2)] })
    const { markRoomRead } = withMarkers(s)
    mount(s)
    await flush()
    // Met first, so seen up to 2 here already: the agent may not hold it, and is told all the same.
    act(() => markRoomSeen(s, 'planning', 2, '2026-10-30T09:02:00.000Z'))
    act(() => markRoomSeen(s, 'planning', 2))
    expect(markRoomRead.mock.calls).toEqual([
      ['planning', { version: 2, createdAt: '2026-10-30T09:02:00.000Z' }],
      ['planning', { version: 2 }],
    ])
  })

  test('a service that keeps no markers is asked nothing (control: the sample, an older backend)', async () => {
    const s = serviceWith([room('planning')], { planning: [note('n1', 1)] })
    mount(s)
    await flush()
    expect(() => act(() => markRoomSeen(s, 'planning', 1))).not.toThrow()
  })

  test('a room first met on this phone starts from where the person had read it elsewhere, not as all read', async () => {
    const posts = [note('n1', 1), note('n2', 2), note('n3', 3), note('n4', 4)]
    const s = serviceWith([room('planning'), room('other')], { planning: posts, other: posts })
    withMarkers(s, { planning: { version: 2 } })
    const { list } = mount(s)
    await flush()
    const unread = Object.fromEntries(list.result.current.rows.rows.map((r) => [r.roomId, r.unread]))
    // Control: `other` has no marker, and starts seen up to its newest post, as before.
    expect(unread).toEqual({ planning: 2, other: 0 })
  })

  test('read further on another device: the row counts from there; one behind what is seen here changes nothing', async () => {
    const notes: Record<string, NoteSummary[]> = { planning: [note('n1', 1)] }
    const s = serviceWith([room('planning')], notes)
    const { tell } = withMarkers(s)
    const { list } = mount(s)
    await flush()
    notes.planning.push(note('n2', 2), note('n3', 3), note('n4', 4))
    await act(async () => refreshRoomRows())
    expect(list.result.current.rows.rows[0].unread).toBe(3)
    tell('planning', 3, 'further')
    expect(list.result.current.rows.rows[0].unread).toBe(1)
    expect(list.result.current.unread).toBe(1)
    tell('planning', 1, 'further')
    expect(list.result.current.rows.rows[0].unread).toBe(1)
    expect(await keptSeen()).toEqual([3])
  })

  test('the marker in force, further on than here: taken as read further is', async () => {
    const notes: Record<string, NoteSummary[]> = { planning: [note('n1', 1)] }
    const s = serviceWith([room('planning')], notes)
    const { tell } = withMarkers(s)
    const { list } = mount(s)
    await flush()
    notes.planning.push(note('n2', 2), note('n3', 3))
    await act(async () => refreshRoomRows())
    tell('planning', 3, 'moved')
    expect(list.result.current.rows.rows[0].unread).toBe(0)
  })

  test('marked unread elsewhere with the room still open here: its screen does not clear the count, or tell the agent, until the room is entered again', async () => {
    const s = serviceWith([room('planning')], { planning: [note('n1', 1), note('n2', 2), note('n3', 3)] })
    const { tell, markRoomRead } = withMarkers(s)
    let held = false
    Object.assign(s, { roomMarkedUnread: () => held })
    const { list } = mount(s)
    await flush()
    held = true
    tell('planning', 1, 'moved')
    await flush()
    expect(list.result.current.rows.rows[0].unread).toBe(2)
    // The open screen's next listing says what it shows again.
    act(() => markRoomSeen(s, 'planning', 3))
    expect(list.result.current.rows.rows[0].unread).toBe(2)
    expect(markRoomRead).not.toHaveBeenCalled()
    expect(await keptSeen()).toEqual([1])
    // Entered again (control: the same call now counts).
    held = false
    act(() => markRoomSeen(s, 'planning', 3))
    expect(list.result.current.rows.rows[0].unread).toBe(0)
    expect(markRoomRead).toHaveBeenCalledWith('planning', { version: 3 })
  })

  test('marked unread on another device: seen only up to there, and the room is read afresh to count what came after', async () => {
    const s = serviceWith([room('planning')], { planning: [note('n1', 1), note('n2', 2), note('n3', 3)] })
    const { tell } = withMarkers(s)
    const { list } = mount(s)
    await flush()
    expect(list.result.current.rows.rows[0].unread).toBe(0)
    const reads = s.listNotes.mock.calls.length
    tell('planning', 1, 'moved')
    await flush()
    expect(list.result.current.rows.rows[0].unread).toBe(2)
    expect(await keptSeen()).toEqual([1])
    // Read as a room met for the first time is, not from the newest version held: those posts were never counted.
    expect(s.listNotes.mock.calls).toHaveLength(reads + 1)
    expect(s.listNotes.mock.calls[reads][1]?.sinceVersion).toBeUndefined()
  })

  // Review of #1007 (the review lane's probe): a read of the room already out when the mark arrived carried the track
  // from before it, and put back the "seen" the mark had taken away. Unread went to 0 where it should have been 2.
  const markedWhileReading = async (withRead: boolean) => {
    const s = serviceWith([room('planning')], { planning: [note('n1', 1), note('n2', 2), note('n3', 3)] })
    const { tell } = withMarkers(s)
    const { list } = mount(s)
    await flush()
    expect(list.result.current.rows.rows[0].unread).toBe(0)
    let release: () => void = () => undefined
    if (withRead) {
      // The next listing of the room, from the newest version held, is held until after the mark.
      s.listNotes.mockImplementationOnce(
        () =>
          new Promise<NoteList>(
            (resolve) =>
              (release = () => resolve({ notes: [], complete: true, check: { verdict: 'consistent', detail: '' } }))
          )
      )
      act(() => refreshRoomRows())
      await flush()
    }
    tell('planning', 1, 'moved')
    await flush()
    await act(async () => release())
    await flush()
    await flush()
    return list.result.current.rows.rows[0].unread
  }

  test('marked unread while a read of the room is out: that read does not put back what the mark took away', async () => {
    expect(await markedWhileReading(true)).toBe(2)
  })

  test('marked unread with no read out (control: the same answer either way)', async () => {
    expect(await markedWhileReading(false)).toBe(2)
  })
})

// A member's name for themselves (memberProfile) is never a post: an open room's listing says which records are one.
describe('a name record in the listing', () => {
  // control: counting it like any record makes the badge 2, and this fails.
  test('is never counted as unread, nor read for the row; a post beside it still is (control)', async () => {
    const notes: Record<string, NoteSummary[]> = { planning: [note('n1', 1)] }
    const s = serviceWith([room('planning')], notes)
    const { list } = mount(s)
    await flush()
    // The name record is the newest record, so a row that did not leave it out would read it first.
    notes.planning.push(note('n2', 2), note('p1', 3, SAM, { kind: 'memberProfile', title: toInertText('Sam') }))
    await act(async () => refreshRoomRows())
    expect(list.result.current.rows.rows[0].unread).toBe(1)
    expect(s.readNote.mock.calls.map(([, key]) => key)).not.toContain('p1')
  })
})
