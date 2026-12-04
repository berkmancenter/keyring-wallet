/**
 * A refused read drops the room's kept copy: the refusal as the rooms service gives it, from the agent's own answer
 * (`vtaTaskRefusal`) through the real `AgentRoomsService` to the room's chat. Only the agent and the community are faked.
 */
import { act, renderHook } from '@testing-library/react-native'
import { AppState } from 'react-native'

import { VtaNoAnswer, vtaTaskRefusal } from '../../trust-tasks/module/VtaClient'
import { resetKeptListings } from '../keptListings'
import { keepRoomPosts, resetMessageCache, setMessageCacheBiometryGate } from '../messageCache'
import { saysMayNotRead } from '../readRefused'
import { AgentRoomsService, type RoomsBackend } from '../real/agentRoomsService'
import { ROOMS_TASK } from '../real/wire'
import { RoomsRefused, type RoomsService } from '../types'
import { MESSAGE_KEEP_DELAY_MS, ROOM_POLL_MS, useRoomPosts } from '../useRoomPosts'
import { cacheWallet } from './fixtures/cacheWallet'

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('../../../../__mocks__/@react-navigation/native'),
  useIsFocused: () => true,
}))
jest.mock('../useRoomRows', () => ({
  onRoomsListed: jest.fn(),
  dropRowPreviews: jest.fn(),
  readRowPreviewsWith: jest.fn(),
}))

const LAB = 'did:webvh:lab'
const ME = { did: 'did:key:persona-a' }
const ROOM = 'did:webvh:room:0123456789abcdef'
const OTHER_ROOM = 'did:webvh:room:fedcba9876543210'
const NOW = Date.now()
/** A code no build knows: put together here, so it is not read as one this module names (roomsLogWordsGuard). */
const UNKNOWN = ['rooms/keys/browse', 'somethingNew'].join(':')

/** The agent's `trust-task-error` answer to the listing, read as the client reads it. */
const refusal = (code: string, details?: unknown) =>
  vtaTaskRefusal(
    { type: 'https://trusttasks.org/spec/trust-task-error/0.2', payload: { code, message: 'refused', details } },
    ROOMS_TASK.keysBrowse
  ) as Error

/** A room listing as the agent answers it: one record. */
const ONE_RECORD = {
  records: [{ key: 'a', version: 1, status: 'active', author: 'did:peer:them', updatedAt: '2026-12-03' }],
  complete: true,
  verification: { priorRoots: 'agree', anchor: 'agrees', trace: 'verified', count: 'agrees' },
}

/** The real rooms service on an agent that answers the room's listings with `answers` in turn, the last one for good. */
function serviceAnswering(...answers: unknown[]) {
  let listed = 0
  return serviceListing(async () => {
    const answer = answers[Math.min(listed++, answers.length - 1)]
    if (answer instanceof Error) throw answer
    return answer
  })
}

/** The real rooms service on an agent that answers each listing of the room with `list`. */
function serviceListing(
  list: (payload: Record<string, unknown>) => Promise<unknown>,
  browse: string = ROOMS_TASK.keysBrowse
) {
  const wallet = cacheWallet()
  /** Who the member is in the community: what the room acts as from the next rooms listing on. */
  const member = { did: ME.did }
  const agentTask = jest.fn(async (type: string, payload: Record<string, unknown>): Promise<unknown> => {
    if (type === ROOMS_TASK.keysList02) return { rooms: [{ roomId: ROOM, epoch: 1, member: member.did }] }
    if (type === ROOMS_TASK.keysRead)
      return {
        key: 'a',
        version: 1,
        status: 'active',
        plaintext: Buffer.from(JSON.stringify({ title: 'a', body: 'the words of a' })).toString('base64url'),
        verification: { priorRoots: 'noneHeld', anchor: 'none' },
      }
    return list(payload)
  })
  const backend = {
    runsOn: wallet,
    agentLinked: () => true,
    agentServedTypes: async () => [ROOMS_TASK.keysList02, browse, ROOMS_TASK.keysRead],
    agentTask,
    communities: async () => [{ did: LAB, name: 'Lab', personaDid: member.did }],
    communityTask: async () => ({
      items: [ROOM, OTHER_ROOM].map((roomId) => ({
        roomId,
        host: LAB,
        label: 'Room',
        visibility: 'open',
        actions: ['read'],
        state: 'admitted',
      })),
    }),
    sendCompleted: async () => ({}),
    newId: () => 'id-1',
    leaveCommunity: async () => undefined,
    decodeBase64Url: (s: string) => Buffer.from(s, 'base64url').toString('utf8'),
    encodeBase64Url: (s: string) => Buffer.from(s, 'utf8').toString('base64url'),
    hiddenOffers: async () => [],
    hideOffer: async () => undefined,
    warn: jest.fn(),
  } as unknown as RoomsBackend
  return { wallet, agentTask, member, service: new AgentRoomsService(backend) }
}

/** Opens the room on its kept copy and lets the listing be answered; what is left of the copy. */
async function openedWith(answer: Error) {
  const { wallet, agentTask, service } = serviceAnswering(answer)
  await keepRoomPosts(
    wallet,
    { personaDid: ME.did, roomId: ROOM, communityDid: LAB },
    [{ key: 'a', version: 1, author: 'did:peer:them', writtenAt: new Date(NOW).toISOString(), body: 'kept a' }],
    NOW
  )
  const { result } = renderHook(() =>
    useRoomPosts(service, ROOM, ME, true, true, undefined, { messageCache: { communityDid: LAB } })
  )
  for (let i = 0; i < 40 && !result.current.failed; i++) await act(async () => undefined)
  for (let i = 0; i < 6; i++) await act(async () => undefined)
  expect(agentTask.mock.calls.map(([type]) => type)).toContain(ROOMS_TASK.keysBrowse)
  expect(result.current.failed).toBe(true)
  expect(result.current.posts).toBeUndefined()
  return wallet.copies().map((c) => c.emptied === true)
}

/** Opens the room, which lists and keeps its one post, then makes a later read; what is on screen and of the copy. */
async function readAgainWith(answer: unknown, again: 'poll' | 'refresh') {
  const { wallet, agentTask, service } = serviceAnswering(ONE_RECORD, answer)
  const { result } = renderHook(() =>
    useRoomPosts(service, ROOM, ME, true, true, undefined, { messageCache: { communityDid: LAB } })
  )
  for (let i = 0; i < 40 && !result.current.posts?.length; i++) await act(async () => undefined)
  expect(result.current.posts?.map((p) => p.key)).toEqual(['a'])
  await act(async () => jest.advanceTimersByTime(MESSAGE_KEEP_DELAY_MS))
  for (let i = 0; i < 10; i++) await act(async () => undefined)
  expect(wallet.copies().map((c) => c.emptied === true)).toEqual([false])
  const listings = () => agentTask.mock.calls.filter(([type]) => type === ROOMS_TASK.keysBrowse).length
  const before = listings()
  if (again === 'refresh') await act(async () => result.current.refresh())
  else await act(async () => jest.advanceTimersByTime(ROOM_POLL_MS))
  for (let i = 0; i < 20; i++) await act(async () => undefined)
  expect(listings()).toBeGreaterThan(before)
  return { feed: result.current, dropped: wallet.copies().map((c) => c.emptied === true) }
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW })
  jest.spyOn(AppState, 'addEventListener').mockImplementation((() => ({ remove: jest.fn() })) as never)
  setMessageCacheBiometryGate(async () => true)
  resetMessageCache()
  resetKeptListings()
})
afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
})

describe("a refused read and the room's kept copy", () => {
  it('notAMember drops the kept copy', async () => {
    expect(await openedWith(refusal('rooms/keys/browse:notAMember'))).toEqual([true])
  })

  it("the host's permissionDenied drops the kept copy", async () => {
    const answer = refusal('rooms/keys/browse:hostRefused', { code: 'permissionDenied', reason: 'no' })
    expect(await openedWith(answer)).toEqual([true])
  })

  it.each<[string, Error]>([
    ['hostUnreachable leaves the copy', refusal('rooms/keys/browse:hostUnreachable')],
    ['a bare permissionDenied leaves the copy', refusal('permissionDenied')],
    ['a code this build does not know leaves the copy', refusal(UNKNOWN)],
    ['the host refusing for another reason leaves the copy', refusal('rooms/keys/browse:hostRefused', { code: 'x' })],
    ['the host refusing without a code leaves the copy', refusal('rooms/keys/browse:hostRefused')],
    ['the code in another refusal leaves the copy', refusal('taskFailed', { code: 'permissionDenied' })],
    ['no answer leaves the copy', new VtaNoAnswer(ROOMS_TASK.keysBrowse, 30_000)],
    ['an error that is no refusal leaves the copy', new Error('rooms/keys/browse:notAMember')],
  ])('CONTROL: %s', async (_name, answer) => {
    expect(await openedWith(answer)).toEqual([false])
  })

  describe('on a later read', () => {
    const MAY_NOT: [string, Error][] = [
      ['notAMember', refusal('rooms/keys/browse:notAMember')],
      ["the host's permissionDenied", refusal('rooms/keys/browse:hostRefused', { code: 'permissionDenied' })],
    ]
    const OTHER: [string, Error][] = [
      ['hostUnreachable', refusal('rooms/keys/browse:hostUnreachable')],
      ['a bare permissionDenied', refusal('permissionDenied')],
      ['a code this build does not know', refusal(UNKNOWN)],
      ['no answer', new VtaNoAnswer(ROOMS_TASK.keysBrowse, 30_000)],
    ]

    it.each(MAY_NOT)('a poll answered %s takes the posts off the screen and drops the copy', async (_name, answer) => {
      const { feed, dropped } = await readAgainWith(answer, 'poll')
      expect(feed.posts).toBeUndefined()
      expect(feed).toMatchObject({ failed: true, pollFailed: false, refreshing: false })
      expect(dropped).toEqual([true])
    })

    it.each(MAY_NOT)('a refresh answered %s does the same', async (_name, answer) => {
      const { feed, dropped } = await readAgainWith(answer, 'refresh')
      expect(feed.posts).toBeUndefined()
      expect(feed).toMatchObject({ failed: true, refreshing: false })
      expect(dropped).toEqual([true])
    })

    it.each(OTHER)('CONTROL: a poll answered %s leaves the posts and the copy', async (_name, answer) => {
      const { feed, dropped } = await readAgainWith(answer, 'poll')
      expect(feed.posts?.map((p) => p.key)).toEqual(['a'])
      expect(feed.pollFailed).toBe(true)
      expect(dropped).toEqual([false])
    })

    it('CONTROL: a refresh with no answer leaves the copy', async () => {
      const { feed, dropped } = await readAgainWith(new VtaNoAnswer(ROOMS_TASK.keysBrowse, 30_000), 'refresh')
      expect(feed.posts?.map((p) => p.key)).toEqual(['a'])
      expect(dropped).toEqual([false])
    })

    it('a room listed again after it draws its posts again', async () => {
      const { service } = serviceAnswering(ONE_RECORD, refusal('rooms/keys/browse:notAMember'), ONE_RECORD)
      const { result } = renderHook(() => useRoomPosts(service, ROOM, ME, true, true))
      for (let i = 0; i < 40 && !result.current.posts?.length; i++) await act(async () => undefined)
      await act(async () => jest.advanceTimersByTime(ROOM_POLL_MS))
      for (let i = 0; i < 20; i++) await act(async () => undefined)
      expect(result.current.posts).toBeUndefined()
      await act(async () => result.current.refresh())
      for (let i = 0; i < 20; i++) await act(async () => undefined)
      expect(result.current.posts?.map((p) => p.key)).toEqual(['a'])
      expect(result.current.failed).toBe(false)
    })

    // The full listing after a prune, and the window under what is held, on a service whose listings are given in turn.
    const listingIn = (...answers: unknown[]) => {
      const wallet = cacheWallet()
      const notes = [{ key: 'a', version: 5, status: 'active', pinned: false, author: { did: 'did:peer:them' } }]
      const check = { verdict: 'consistent', detail: '' }
      const list = (more: object) => ({ notes, complete: true, check, ...more })
      let asked = 0
      const service = {
        runsOn: wallet,
        listNotes: jest.fn(async () => {
          const answer = answers[Math.min(asked++, answers.length - 1)]
          if (answer instanceof Error) throw answer
          return list(answer as object)
        }),
        readNote: jest.fn(async () => ({ ...notes[0], body: 'the words of a', flags: {}, check })),
      } as unknown as RoomsService & { listNotes: jest.Mock }
      return { service, wallet }
    }
    const opened = async (service: RoomsService) => {
      const { result } = renderHook(() => useRoomPosts(service, ROOM, ME, true, true))
      for (let i = 0; i < 20; i++) await act(async () => undefined)
      return result
    }
    const PRUNED = { notes: [], lastPrune: { version: 9, prunedAt: '2026-12-03T00:00:00Z', removed: 1 } }

    it.each<[string, Error, boolean]>([
      ['notAMember takes the posts off', refusal('rooms/keys/browse:notAMember'), true],
      ['CONTROL: hostUnreachable leaves them', refusal('rooms/keys/browse:hostUnreachable'), false],
    ])('the full listing after a prune: %s', async (_name, answer, off) => {
      const { service } = listingIn({}, PRUNED, answer)
      const result = await opened(service)
      expect(result.current.posts).toHaveLength(1)
      await act(async () => jest.advanceTimersByTime(ROOM_POLL_MS))
      for (let i = 0; i < 20; i++) await act(async () => undefined)
      expect((service.listNotes as jest.Mock).mock.calls).toHaveLength(3)
      expect(result.current.posts === undefined).toBe(off)
    })

    it.each<[string, Error, boolean]>([
      ['notAMember takes the posts off', refusal('rooms/keys/browse:notAMember'), true],
      ['CONTROL: hostUnreachable leaves them', refusal('rooms/keys/browse:hostUnreachable'), false],
    ])('older posts: %s', async (_name, answer, off) => {
      const { service } = listingIn({ older: true }, answer)
      const result = await opened(service)
      for (let i = 0; i < 20; i++) await act(async () => undefined)
      expect((service.listNotes as jest.Mock).mock.calls.length).toBeGreaterThanOrEqual(2)
      expect(result.current.posts === undefined).toBe(off)
    })

    it("another room's posts under the same screen stay", async () => {
      const { service } = listingIn({}, {})
      let refuse: (e: Error) => void = () => undefined
      const listNotes = service.listNotes as jest.Mock
      const { result, rerender } = renderHook<ReturnType<typeof useRoomPosts>, { room: string }>(
        ({ room }) => useRoomPosts(service, room, ME, true, true),
        { initialProps: { room: ROOM } }
      )
      for (let i = 0; i < 20; i++) await act(async () => undefined)
      listNotes.mockImplementationOnce(() => new Promise((_resolve, reject) => (refuse = reject)))
      await act(async () => jest.advanceTimersByTime(ROOM_POLL_MS))
      rerender({ room: 'did:webvh:room:another' })
      for (let i = 0; i < 20; i++) await act(async () => undefined)
      await act(async () => refuse(refusal('rooms/keys/browse:notAMember')))
      for (let i = 0; i < 20; i++) await act(async () => undefined)
      expect(result.current.posts).toHaveLength(1)
      expect(result.current.failed).toBe(false)
    })
  })

  describe('an answer that comes late', () => {
    const NOT_A_MEMBER = () => refusal('rooms/keys/browse:notAMember')
    const flush = async () => {
      for (let i = 0; i < 20; i++) await act(async () => undefined)
    }
    /** The real service on an agent whose listings are answered by hand, in any order, over a kept copy as the room keeps it. */
    const byHand = (browse?: string) => {
      const asked: { answer: () => void; refuse: (e: Error) => void }[] = []
      const made = serviceListing(
        () =>
          new Promise((resolve, reject) => asked.push({ answer: () => resolve(ONE_RECORD), refuse: (e) => reject(e) })),
        browse
      )
      const { wallet } = made
      const kept = () =>
        keepRoomPosts(
          wallet,
          { personaDid: ME.did, roomId: ROOM, communityDid: LAB },
          [{ key: 'a', version: 1, author: 'did:peer:them', writtenAt: new Date(NOW).toISOString(), body: 'kept a' }],
          NOW
        )
      return { ...made, asked, kept, dropped: () => wallet.copies().map((c) => c.emptied === true) }
    }
    type Props = { service: RoomsService; me: { did: string } }
    const screen = (service: RoomsService) =>
      renderHook<ReturnType<typeof useRoomPosts>, Props>(
        (p) => useRoomPosts(p.service, ROOM, p.me, true, true, undefined, { messageCache: { communityDid: LAB } }),
        { initialProps: { service, me: ME } }
      )
    /** A room open and listed, with a poll out. */
    const polling = async (browse?: string) => {
      const r = byHand(browse)
      const view = screen(r.service)
      await flush()
      await act(async () => r.asked[0].answer())
      await flush()
      await r.kept()
      await act(async () => jest.advanceTimersByTime(ROOM_POLL_MS))
      expect(r.asked).toHaveLength(2)
      return { ...r, ...view }
    }

    it('a poll refused after a refresh asked later succeeded: the posts and the copy stay', async () => {
      const r = await polling()
      await act(async () => r.result.current.refresh())
      expect(r.asked).toHaveLength(3)
      await act(async () => r.asked[2].answer())
      await flush()
      await act(async () => r.asked[1].refuse(NOT_A_MEMBER()))
      await flush()
      expect(r.result.current.posts).toHaveLength(1)
      expect(r.result.current.failed).toBe(false)
      expect(r.dropped()).toEqual([false])
    })

    it('the newest answered first, then an older one: a refusal of one between them still drops nothing', async () => {
      const r = await polling()
      await act(async () => r.result.current.refresh())
      await act(async () => void r.service.listNotes(ROOM, { sinceVersion: 0 }))
      await flush()
      expect(r.asked).toHaveLength(4)
      await act(async () => r.asked[3].answer())
      await flush()
      await act(async () => r.asked[1].answer())
      await flush()
      await act(async () => r.asked[2].refuse(NOT_A_MEMBER()))
      await flush()
      expect(r.result.current.posts).toHaveLength(1)
      expect(r.dropped()).toEqual([false])
    })

    it('CONTROL: the refresh not answered yet: the refused poll drops them', async () => {
      const r = await polling()
      await act(async () => r.result.current.refresh())
      await act(async () => r.asked[1].refuse(NOT_A_MEMBER()))
      await flush()
      expect(r.result.current.posts).toBeUndefined()
      expect(r.dropped()).toEqual([true])
    })

    it('CONTROL: the newest refused, an older one answered after it: dropped, and the older answer draws nothing', async () => {
      const r = await polling()
      await act(async () => r.result.current.refresh())
      await act(async () => r.asked[2].refuse(NOT_A_MEMBER()))
      await flush()
      expect(r.dropped()).toEqual([true])
      await act(async () => r.asked[1].answer())
      await flush()
      expect(r.result.current.posts).toBeUndefined()
    })

    it('the screen opened again and listed meanwhile: a refusal of what the closed one asked drops nothing', async () => {
      const r = await polling()
      r.unmount()
      const again = screen(r.service)
      await flush()
      expect(r.asked).toHaveLength(3)
      await act(async () => r.asked[2].answer())
      await flush()
      await act(async () => r.asked[1].refuse(NOT_A_MEMBER()))
      await flush()
      expect(again.result.current.posts).toHaveLength(1)
      expect(r.dropped()).toEqual([false])
    })

    it('CONTROL: the closed screen refused, with nothing newer answered: its copy is dropped', async () => {
      const r = await polling()
      r.unmount()
      await act(async () => r.asked[1].refuse(NOT_A_MEMBER()))
      await flush()
      expect(r.dropped()).toEqual([true])
    })

    it('another service now: a refusal of the one before changes nothing on the screen or in either copy', async () => {
      const r = await polling()
      const now = byHand()
      await now.kept()
      r.rerender({ service: now.service, me: ME })
      await flush()
      await act(async () => now.asked[0].answer())
      await flush()
      await act(async () => r.asked[1].refuse(NOT_A_MEMBER()))
      await flush()
      expect(r.result.current.posts).toHaveLength(1)
      expect([r.dropped(), now.dropped()]).toEqual([[false], [false]])
    })

    it('another identity now: a refusal of what the one before asked changes nothing', async () => {
      const r = await polling()
      r.rerender({ service: r.service, me: { did: 'did:key:persona-b' } })
      await flush()
      await act(async () => r.asked[1].refuse(NOT_A_MEMBER()))
      await flush()
      expect(r.result.current.posts).toHaveLength(1)
      expect(r.dropped()).toEqual([false])
    })

    describe('callers sharing one request', () => {
      /** A room listed, then a whole listing sent (the older request) and one from what is held (the newer). */
      const sentTwo = async () => {
        const r = byHand()
        const view = screen(r.service)
        await flush()
        await act(async () => r.asked[0].answer())
        await flush()
        await r.kept()
        await act(async () => view.result.current.refresh())
        await act(async () => void r.service.listNotes(ROOM, { sinceVersion: 1 }).catch(() => undefined))
        await flush()
        expect(r.asked).toHaveLength(3)
        return { ...r, ...view, older: r.asked[1], newer: r.asked[2] }
      }
      /** The same room on a second screen, whose first listing joins the older request. */
      const joining = async (r: { service: RoomsService; asked: unknown[] }) => {
        const second = screen(r.service)
        await flush()
        expect(r.asked).toHaveLength(3)
        return second
      }

      it('one that joins an older request late is not counted as newer: its refusal drops nothing', async () => {
        const r = await sentTwo()
        await act(async () => r.newer.answer())
        await flush()
        const second = await joining(r)
        await act(async () => r.older.refuse(NOT_A_MEMBER()))
        await flush()
        expect(r.result.current.posts).toHaveLength(1)
        expect(second.result.current.posts).toBeUndefined()
        expect(r.dropped()).toEqual([false])
      })

      it('CONTROL: the newer not answered: the refusal they share drops the copy', async () => {
        const r = await sentTwo()
        await joining(r)
        await act(async () => r.older.refuse(NOT_A_MEMBER()))
        await flush()
        expect(r.result.current.posts).toBeUndefined()
        expect(r.dropped()).toEqual([true])
      })

      it('the older answered to one that joined it late does not hide the refusal of the newer', async () => {
        const r = byHand()
        const first = screen(r.service)
        await flush()
        await act(async () => r.asked[0].answer())
        await flush()
        await r.kept()
        // The older request is out, sent by no screen; the screen's poll is the newer one.
        await act(async () => void r.service.listNotes(ROOM).catch(() => undefined))
        await flush()
        await act(async () => jest.advanceTimersByTime(ROOM_POLL_MS))
        await flush()
        expect(r.asked).toHaveLength(3)
        await joining(r)
        await act(async () => r.asked[1].answer())
        await flush()
        await act(async () => r.asked[2].refuse(NOT_A_MEMBER()))
        await flush()
        expect(first.result.current.posts).toBeUndefined()
        expect(r.dropped()).toEqual([true])
      })

      it('a request is numbered when it is sent, not when it was asked for', async () => {
        const r = byHand()
        const view = screen(r.service)
        await flush()
        await act(async () => r.asked[0].answer())
        await flush()
        await r.kept()
        // Asked for first, held back before it is sent.
        let go: () => void = () => undefined
        const held = new Promise<void>((resolve) => (go = resolve))
        const inside = r.service as unknown as { requireInRoom: (...args: unknown[]) => Promise<unknown> }
        const real = inside.requireInRoom.bind(r.service)
        jest.spyOn(inside, 'requireInRoom').mockImplementationOnce(async (...args) => {
          await held
          return real(...args)
        })
        await act(async () => jest.advanceTimersByTime(ROOM_POLL_MS))
        await act(async () => void r.service.listNotes(ROOM))
        await flush()
        expect(r.asked).toHaveLength(2)
        await act(async () => go())
        await flush()
        expect(r.asked).toHaveLength(3)
        await act(async () => r.asked[1].answer())
        await flush()
        await act(async () => r.asked[2].refuse(NOT_A_MEMBER()))
        await flush()
        expect(view.result.current.posts).toBeUndefined()
        expect(r.dropped()).toEqual([true])
      })

      it("another room's newer listing says nothing of this one", async () => {
        const r = await polling()
        await act(async () => void r.service.listNotes(OTHER_ROOM))
        await flush()
        expect(r.asked).toHaveLength(3)
        await act(async () => r.asked[2].answer())
        await flush()
        await act(async () => r.asked[1].refuse(NOT_A_MEMBER()))
        await flush()
        expect(r.result.current.posts).toBeUndefined()
        expect(r.dropped()).toEqual([true])
      })

      it("another identity's newer listing says nothing of this one", async () => {
        const r = await polling()
        r.member.did = 'did:key:persona-b'
        await act(async () => void (await r.service.listMyRooms()))
        await act(async () => void r.service.listNotes(ROOM))
        await flush()
        expect(r.asked).toHaveLength(3)
        await act(async () => r.asked[2].answer())
        await flush()
        await act(async () => r.asked[1].refuse(NOT_A_MEMBER()))
        await flush()
        expect(r.result.current.posts).toBeUndefined()
        expect(r.dropped()).toEqual([true])
      })

      describe('an agent that lists newest first', () => {
        it('a window that succeeded counts: an older refusal drops nothing', async () => {
          const r = await polling(ROOMS_TASK.keysBrowse06)
          await act(async () => r.result.current.refresh())
          await flush()
          expect(r.asked).toHaveLength(3)
          await act(async () => r.asked[2].answer())
          await flush()
          await act(async () => r.asked[1].refuse(NOT_A_MEMBER()))
          await flush()
          expect(r.result.current.posts).toHaveLength(1)
          expect(r.dropped()).toEqual([false])
        })

        it('a window refused after a newer listing succeeded drops nothing', async () => {
          const r = await polling(ROOMS_TASK.keysBrowse06)
          await act(async () => r.asked[1].answer())
          await act(async () => r.result.current.refresh())
          await act(async () => void r.service.listNotes(ROOM, { sinceVersion: 1 }))
          await flush()
          expect(r.asked).toHaveLength(4)
          await act(async () => r.asked[3].answer())
          await flush()
          await act(async () => r.asked[2].refuse(NOT_A_MEMBER()))
          await flush()
          expect(r.dropped()).toEqual([false])
        })

        it('CONTROL: a window refused with nothing newer drops the copy', async () => {
          const r = await polling(ROOMS_TASK.keysBrowse06)
          await act(async () => r.asked[1].answer())
          await act(async () => r.result.current.refresh())
          await flush()
          await act(async () => r.asked[2].refuse(NOT_A_MEMBER()))
          await flush()
          expect(r.result.current.posts).toBeUndefined()
          expect(r.dropped()).toEqual([true])
        })
      })

      it('sent as the identity before, and shared by a screen of the one now: its refusal changes nothing', async () => {
        const r = byHand()
        const NOW_ME = { did: 'did:key:persona-b' }
        await r.service.listMyRooms()
        await r.kept()
        await act(async () => void r.service.listNotes(ROOM).catch(() => undefined))
        await flush()
        expect(r.asked).toHaveLength(1)
        r.member.did = NOW_ME.did
        const view = renderHook(() =>
          useRoomPosts(r.service, ROOM, NOW_ME, true, true, undefined, { messageCache: { communityDid: LAB } })
        )
        await flush()
        expect(r.asked).toHaveLength(1)
        await act(async () => r.asked[0].refuse(NOT_A_MEMBER()))
        await flush()
        expect(view.result.current.failed).toBe(true)
        expect(r.dropped()).toEqual([false])
      })
    })

    it('a post read that lands with the refusal is not drawn after it', async () => {
      const r = byHand()
      let read: (n: unknown) => void = () => undefined
      jest.spyOn(r.service, 'readNote').mockImplementation(() => new Promise((resolve) => (read = resolve as never)))
      const view = screen(r.service)
      await flush()
      await act(async () => r.asked[0].answer())
      await flush()
      await act(async () => jest.advanceTimersByTime(ROOM_POLL_MS))
      await act(async () => {
        r.asked[1].refuse(NOT_A_MEMBER())
        read({ key: 'a', version: 5, status: 'active', body: 'the words of a', flags: {} })
      })
      await flush()
      expect(view.result.current.posts).toBeUndefined()
    })
  })

  it.each([
    ['vtc/rooms/keys/browse:notAMember', undefined],
    ['rooms/keys/read:notAMember', undefined],
    ['notAMember', undefined],
    ['rooms/keys/read:hostRefused', { code: 'permissionDenied' }],
    ['hostRefused', { code: 'permissionDenied' }],
    ['rooms/keys/browse:hostRefused', { code: 'rooms/records/list:permissionDenied' }],
    ['rooms/keys/browse:hostRefused', { code: 'permission_denied' }],
  ])('CONTROL: %s is not one of the two codes', (code, details) => {
    expect(saysMayNotRead(refusal(code, details))).toBe(false)
  })

  it("reads a service's own refusal by the answer it passes on", () => {
    const passedOn = new RoomsRefused('listNotes', 'hostRefused', false, 'x', refusal('rooms/keys/browse:notAMember'))
    expect(saysMayNotRead(passedOn)).toBe(true)
    expect(saysMayNotRead(new RoomsRefused('listNotes', 'notAMember', false))).toBe(false)
    expect(saysMayNotRead(undefined)).toBe(false)
  })
})
