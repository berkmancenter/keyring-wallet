/**
 * When nobody answers a room's first listing, the posts kept on the phone stay on the screen, said as saved: only for a
 * failure named as no answer, only while the wallet still gives the copy, and never past its age or the room's end.
 */
import { act, renderHook } from '@testing-library/react-native'
import { AppState } from 'react-native'

import { VtaNoAnswer, VtaTaskDropped } from '../../trust-tasks/module/VtaClient'
import { VtiRefusal, VtiSentNoAnswer } from '../../trust-tasks/module/vtiAgent'
import { DeviceActionRefused } from '../../trust-tasks/module/vtaOwner'
import { keepListing, resetKeptListings } from '../keptListings'
import * as messageCache from '../messageCache'
import {
  emptyMessageCache,
  keepRoomPosts,
  MSG_CACHE_DAYS,
  resetMessageCache,
  ROOMS_MESSAGE_CACHE,
  setMessageCacheBiometryGate,
} from '../messageCache'
import { nobodyAnswered } from '../readNoAnswer'
import { RoomsNoAnswer, RoomsRefused, RoomsUnavailable, type RoomsService } from '../types'
import { ROOM_POLL_MS, useRoomPosts } from '../useRoomPosts'
import { cacheWallet } from './fixtures/cacheWallet'

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('../../../../__mocks__/@react-navigation/native'),
  useIsFocused: () => true,
}))
let mockSession: { reconnecting: boolean; openedAt?: number } = { reconnecting: false, openedAt: 1 }
jest.mock('../agentSession', () => ({ ...jest.requireActual('../agentSession'), useAgentSession: () => mockSession }))
jest.mock('../useRoomRows', () => ({
  onRoomsListed: jest.fn(),
  dropRowPreviews: jest.fn(),
  readRowPreviewsWith: jest.fn(),
}))

const LAB = 'did:webvh:lab'
const ME = { did: 'did:key:me' }
const ROOM = 'did:webvh:room'
const NOW = Date.now()
const DAY = 24 * 60 * 60 * 1000
const TASK = 'https://trusttasks.org/spec/rooms/keys/browse/0.6'

const NO_ANSWER: [string, Error][] = [
  ['the agent did not answer', new VtaNoAnswer(TASK, 30_000)],
  ['the task was dropped before it was sent', new VtaTaskDropped(TASK)],
  ['the community did not answer', new VtiSentNoAnswer(TASK, undefined, undefined)],
  ['the rooms were listed short of silent communities', new RoomsNoAnswer('x', ['did:webvh:lab'])],
  ['no community answered', new RoomsUnavailable('listMyRooms', 'communityUnreachable', 'x', true)],
]
const ANY_OTHER: [string, unknown][] = [
  ['a plain error', new Error('VtaNoAnswer')],
  ['an error that says it timed out', new Error('the VTA did not answer within 30 s')],
  ['a network error', new TypeError('Network request failed')],
  ['an unknown refusal', new VtiRefusal(['rooms/keys/browse', 'somethingNew'].join(':'), 'x')],
  ['the host unreachable, as the agent says', new VtiRefusal('rooms/keys/browse:hostUnreachable', 'x')],
  ['a refusal whose code is the name', new VtiRefusal('VtaNoAnswer', 'x')],
  ['the agent refusing the act', new DeviceActionRefused('refused')],
  ['no agent linked', new DeviceActionRefused('notLinked')],
  ['the agent could not be reached', new DeviceActionRefused('unreachable')],
  ['the rooms unavailable for another reason', new RoomsUnavailable('listMyRooms', 'communityUnreachable', 'x')],
  ['something thrown that is no error', 'VtaNoAnswer'],
]

describe('who answered', () => {
  it.each(NO_ANSWER)('nobody: %s', (_name, e) => expect(nobodyAnswered(e)).toBe(true))
  it.each(ANY_OTHER)('CONTROL: not said of %s', (_name, e) => expect(nobodyAnswered(e)).toBe(false))
})

const flush = async () => {
  for (let i = 0; i < 20; i++) await act(async () => undefined)
}

/** A room over a kept copy, its listings answered by hand. */
function room(options: { keptAt?: number; validUntil?: string; copy?: boolean } = {}) {
  const wallet = cacheWallet()
  const check = { verdict: 'consistent', detail: '' }
  const note = { key: 'a', version: 6, status: 'active', pinned: false, author: { did: 'did:peer:them' } }
  const asked: { answer: () => void; fail: (e: unknown) => void }[] = []
  const service = {
    runsOn: wallet,
    localCommunities: async () => [{ did: LAB, personaDid: ME.did }],
    listNotes: jest.fn(
      () =>
        new Promise((resolve, reject) =>
          asked.push({ answer: () => resolve({ notes: [note], complete: true, check }), fail: reject })
        )
    ),
    readNote: jest.fn(async () => ({ ...note, body: 'the words of a', flags: {}, check })),
  } as unknown as RoomsService & { listNotes: jest.Mock }
  const keep = () =>
    keepRoomPosts(
      wallet,
      { personaDid: ME.did, roomId: ROOM, communityDid: LAB, validUntil: options.validUntil },
      [{ key: 'a', version: 5, author: 'did:peer:them', writtenAt: new Date(NOW).toISOString(), body: 'kept a' }],
      options.keptAt ?? NOW
    )
  type Props = {
    enabled: boolean
    noAnswer: boolean
    notRead: boolean
    me?: { did: string }
    silent?: readonly string[]
    /** The community the room keeps copies for; null: the room keeps none. */
    community?: string | null
  }
  const open = async (props: Partial<Props> = {}) => {
    if (options.copy !== false) await keep()
    const view = renderHook<ReturnType<typeof useRoomPosts>, Props>(
      (p) =>
        useRoomPosts(service, ROOM, p.me, p.enabled, true, undefined, {
          ...(p.enabled && p.community !== null
            ? { messageCache: { communityDid: p.community ?? LAB, validUntil: options.validUntil } }
            : {}),
          seedBeforeRoom: true,
          roomNotRead: p.notRead,
          roomNoAnswer: p.noAnswer,
          roomNoAnswerOf: p.silent,
        }),
      { initialProps: { enabled: true, noAnswer: false, notRead: false, me: ME, ...props } }
    )
    await flush()
    return view
  }
  const fail = async (n: number, e: unknown) => {
    await act(async () => asked[n].fail(e))
    await flush()
  }
  const answer = async (n: number) => {
    await act(async () => asked[n].answer())
    await flush()
  }
  return { wallet, service, asked, open, fail, answer, emptied: () => wallet.copies().map((c) => c.emptied === true) }
}
const words = (view: { result: { current: ReturnType<typeof useRoomPosts> } }) =>
  view.result.current.posts?.map((p) => p.text)

beforeEach(() => {
  mockSession = { reconnecting: false, openedAt: 1 }
  jest.useFakeTimers({ now: NOW })
  jest.spyOn(AppState, 'addEventListener').mockImplementation((() => ({ remove: jest.fn() })) as never)
  setMessageCacheBiometryGate(async () => true)
  resetMessageCache()
  resetKeptListings()
  ROOMS_MESSAGE_CACHE.on = true
})
afterEach(() => {
  ROOMS_MESSAGE_CACHE.on = true
  jest.useRealTimers()
  jest.restoreAllMocks()
})

describe("the room's first listing", () => {
  it.each(NO_ANSWER)('%s: the kept posts stay, said as saved', async (_name, e) => {
    const r = room()
    const view = await r.open()
    expect(words(view)).toEqual(['kept a'])
    expect(view.result.current.saved).toBe(false)
    await r.fail(0, e)
    expect(words(view)).toEqual(['kept a'])
    expect(view.result.current).toMatchObject({ saved: true, unconfirmed: true, failed: true })
    expect(r.emptied()).toEqual([false])
  })

  it.each(ANY_OTHER)('CONTROL: %s: they come off, and the copy is not emptied', async (_name, e) => {
    const r = room()
    const view = await r.open()
    await r.fail(0, e)
    expect(view.result.current.posts).toBeUndefined()
    expect(view.result.current.saved).toBe(false)
    expect(r.emptied()).toEqual([false])
  })

  it('CONTROL: a refusal after no answer takes them off and drops the copy', async () => {
    const r = room()
    const view = await r.open()
    await r.fail(0, NO_ANSWER[0][1])
    await act(async () => view.result.current.pollNow())
    await flush()
    await r.fail(1, new VtiRefusal('rooms/keys/browse:notAMember', 'x'))
    expect(view.result.current.posts).toBeUndefined()
    expect(view.result.current.saved).toBe(false)
    expect(r.emptied()).toEqual([true])
  })

  it('CONTROL: an answer not known after no answer takes them off', async () => {
    const r = room()
    const view = await r.open()
    await r.fail(0, NO_ANSWER[0][1])
    await act(async () => view.result.current.pollNow())
    await flush()
    await r.fail(1, new RoomsRefused('listNotes', 'hostRefused', false))
    expect(view.result.current.posts).toBeUndefined()
    expect(r.emptied()).toEqual([false])
  })

  it("CONTROL: with no copy there is nothing to keep, and this run's listing alone does not stay", async () => {
    const r = room({ copy: false })
    const none = await r.open()
    await r.fail(0, NO_ANSWER[0][1])
    expect(none.result.current.posts).toBeUndefined()
    const s = room({ copy: false })
    keepListing(s.service, ROOM, {
      notes: [{ key: 'a', version: 5, status: 'active', pinned: false }],
      complete: true,
      check: { verdict: 'consistent', detail: '' },
    })
    const view = await s.open()
    await s.fail(0, NO_ANSWER[0][1])
    expect(view.result.current.posts).toBeUndefined()
  })

  it('CONTROL: without biometric unlock at that moment they come off', async () => {
    const r = room()
    const view = await r.open()
    setMessageCacheBiometryGate(async () => false)
    await r.fail(0, NO_ANSWER[0][1])
    expect(view.result.current.posts).toBeUndefined()
  })

  it('a copy read only after the listing failed is drawn then', async () => {
    const r = room()
    let read: () => void = () => undefined
    const held = new Promise<void>((resolve) => (read = resolve))
    const find = r.wallet.genericRecords.findById.getMockImplementation()!
    r.wallet.genericRecords.findById.mockImplementation(async (id: string) => {
      await held
      return find(id)
    })
    void r.open
    const opening = r.open()
    await act(async () => read())
    const view = await opening
    await r.fail(0, NO_ANSWER[0][1])
    expect(words(view)).toEqual(['kept a'])
  })
})

it.each([
  ['of its own community', [LAB], true],
  ["CONTROL: of another one only, so the room's own has answered", ['did:webvh:other'], false],
])('the first listing not answered, %s', async (_name, silent, stays) => {
  const r = room()
  const view = await r.open()
  await r.fail(0, new RoomsNoAnswer('x', silent))
  expect(words(view)).toEqual(stays ? ['kept a'] : undefined)
})

describe('a copy that arrives after the room changed', () => {
  afterEach(() => jest.restoreAllMocks())

  /** Copy reads from the `from`-th on wait until `arrive`. */
  const holdCopyReads = (from: number) => {
    const real = messageCache.readRoomPosts
    let n = 0
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    jest.spyOn(messageCache, 'readRoomPosts').mockImplementation(async (...args) => {
      if (n++ >= from) await gate
      return real(...args)
    })
    return async () => {
      release()
      await flush()
    }
  }
  const OTHER = { did: 'did:key:other' }
  const changes: [string, { me?: { did: string }; community?: string | null }, boolean][] = [
    ['who acts in it', { me: OTHER }, false],
    ['its community', { community: 'did:webvh:other' }, false],
    ['whether it keeps copies', { community: null }, false],
    ['CONTROL: nothing', {}, true],
  ]

  it.each(changes)('at the opening, %s: drawn only if nothing changed', async (_name, change, drawn) => {
    const arrive = holdCopyReads(0)
    const r = room()
    const view = await r.open()
    expect(view.result.current.posts).toBeUndefined()
    view.rerender({ enabled: true, noAnswer: false, notRead: false, me: ME, ...change })
    await arrive()
    expect(words(view)).toEqual(drawn ? ['kept a'] : undefined)
  })

  it.each(changes)('after nobody answered, %s: kept only if nothing changed', async (_name, change, kept) => {
    const arrive = holdCopyReads(1)
    const r = room()
    const view = await r.open()
    expect(words(view)).toEqual(['kept a'])
    await r.fail(0, NO_ANSWER[0][1])
    view.rerender({ enabled: true, noAnswer: false, notRead: false, me: ME, ...change })
    await arrive()
    expect(words(view)).toEqual(kept ? ['kept a'] : undefined)
    expect(view.result.current.saved).toBe(kept)
  })

  it.each([
    ["a copy kept for another community's room of the same id: never drawn", 'did:webvh:other', false],
    ["CONTROL: a copy kept for the room's own community: drawn", LAB, true],
  ])('%s, at the opening or after nobody answered', async (_name, keptFor, drawn) => {
    const r = room({ copy: false })
    await keepRoomPosts(
      r.wallet,
      { personaDid: ME.did, roomId: ROOM, communityDid: keptFor },
      [{ key: 'a', version: 5, author: 'did:peer:them', writtenAt: new Date(NOW).toISOString(), body: 'kept a' }],
      NOW
    )
    const view = await r.open()
    expect(words(view)).toEqual(drawn ? ['kept a'] : undefined)
    await r.fail(0, NO_ANSWER[0][1])
    expect(words(view)).toEqual(drawn ? ['kept a'] : undefined)
    expect(view.result.current.saved).toBe(drawn)
  })
})

describe('asking again', () => {
  it('"Try again" asks the first listing again: updating meanwhile, and said as saved again if nobody answers', async () => {
    const r = room()
    const view = await r.open()
    await r.fail(0, NO_ANSWER[0][1])
    await act(async () => view.result.current.pollNow())
    await flush()
    expect(r.asked).toHaveLength(2)
    expect(r.service.listNotes.mock.calls[1][1] ?? {}).not.toHaveProperty('sinceVersion')
    expect(view.result.current).toMatchObject({ saved: false, unconfirmed: true })
    await r.fail(1, NO_ANSWER[0][1])
    expect(view.result.current.saved).toBe(true)
    expect(words(view)).toEqual(['kept a'])
  })

  it('a good answer replaces them and ends it', async () => {
    const r = room()
    const view = await r.open()
    await r.fail(0, NO_ANSWER[0][1])
    await act(async () => view.result.current.pollNow())
    await flush()
    await r.answer(1)
    expect(words(view)).toEqual(['the words of a'])
    expect(view.result.current).toMatchObject({ saved: false, unconfirmed: false, failed: false })
  })

  it('it is asked again by itself, and the line stays meanwhile', async () => {
    const r = room()
    const view = await r.open()
    await r.fail(0, NO_ANSWER[0][1])
    for (let i = 0; i < 4 && r.asked.length === 1; i++) {
      await act(async () => jest.advanceTimersByTime(ROOM_POLL_MS))
      await flush()
    }
    expect(r.asked).toHaveLength(2)
    expect(view.result.current.saved).toBe(true)
    await r.fail(1, NO_ANSWER[0][1])
    expect(view.result.current.saved).toBe(true)
  })
})

describe('the agent comes back', () => {
  const back = async (r: ReturnType<typeof room>, openedAt: number) => {
    const view = await r.open()
    await r.fail(0, NO_ANSWER[0][1])
    expect(view.result.current.saved).toBe(true)
    mockSession = { reconnecting: false, openedAt }
    view.rerender({ enabled: true, noAnswer: false, notRead: false, me: ME })
    await flush()
    return view
  }

  it("the room's first listing is asked again at once, with the saved posts still on the screen", async () => {
    const r = room()
    const view = await back(r, 2)
    expect(r.asked).toHaveLength(2)
    expect(words(view)).toEqual(['kept a'])
    await r.answer(1)
    expect(words(view)).toEqual(['the words of a'])
    expect(view.result.current.saved).toBe(false)
  })

  it('CONTROL: the same session asks nothing again', async () => {
    const r = room()
    await back(r, 1)
    expect(r.asked).toHaveLength(1)
  })
})

describe('how long they stay', () => {
  it('until the copy is seven days old, on an open screen too; then it is emptied', async () => {
    const r = room({ keptAt: NOW - (MSG_CACHE_DAYS * DAY - 60_000) })
    const view = await r.open()
    await r.fail(0, NO_ANSWER[0][1])
    expect(words(view)).toEqual(['kept a'])
    await act(async () => jest.advanceTimersByTime(59_000))
    expect(words(view)).toEqual(['kept a'])
    await act(async () => jest.advanceTimersByTime(2_000))
    await flush()
    expect(view.result.current.posts).toBeUndefined()
    expect(view.result.current.saved).toBe(false)
    expect(r.emptied()).toEqual([true])
  })

  it("until the room's end for the member", async () => {
    const r = room({ validUntil: new Date(NOW + 60_000).toISOString() })
    const view = await r.open()
    await r.fail(0, NO_ANSWER[0][1])
    expect(words(view)).toEqual(['kept a'])
    await act(async () => jest.advanceTimersByTime(61_000))
    await flush()
    expect(view.result.current.posts).toBeUndefined()
    expect(r.emptied()).toEqual([true])
  })

  it.each([
    ['the community left or removed from', { community: LAB }],
    ['the room', { room: ROOM }],
    ['everything (unlinked, biometrics off)', { all: true as const }],
  ])('until the copy is emptied: %s', async (_name, scope) => {
    const r = room()
    const view = await r.open()
    await r.fail(0, NO_ANSWER[0][1])
    await act(async () => void (await emptyMessageCache(r.wallet, scope, 'left')))
    await flush()
    expect(view.result.current.posts).toBeUndefined()
    expect(view.result.current.saved).toBe(false)
  })

  it("CONTROL: another room's copy emptied leaves them", async () => {
    const r = room()
    const view = await r.open()
    await r.fail(0, NO_ANSWER[0][1])
    await keepRoomPosts(
      r.wallet,
      { personaDid: ME.did, roomId: 'did:webvh:other', communityDid: LAB },
      [{ key: 'b', version: 1, author: 'did:peer:x', writtenAt: new Date(NOW).toISOString(), body: 'b' }],
      NOW
    )
    await act(async () => void (await emptyMessageCache(r.wallet, { room: 'did:webvh:other' }, 'left')))
    await flush()
    expect(words(view)).toEqual(['kept a'])
  })
})

describe('before the room itself is read', () => {
  const before = { enabled: false, me: undefined }

  it('nobody answered for the room: the copy stays, said as saved, and its first listing is asked once it is read', async () => {
    const r = room()
    const view = await r.open(before)
    expect(words(view)).toEqual(['kept a'])
    view.rerender({ enabled: false, noAnswer: true, notRead: false, me: undefined })
    await flush()
    expect(words(view)).toEqual(['kept a'])
    expect(view.result.current.saved).toBe(true)
    view.rerender({ enabled: true, noAnswer: false, notRead: false, me: ME })
    await flush()
    expect(view.result.current).toMatchObject({ saved: false, unconfirmed: true })
    await r.answer(0)
    expect(words(view)).toEqual(['the words of a'])
  })

  it('CONTROL: the room not read for any other reason: it comes off', async () => {
    const r = room()
    const view = await r.open(before)
    view.rerender({ enabled: false, noAnswer: false, notRead: true, me: undefined })
    await flush()
    expect(view.result.current.posts).toBeUndefined()
  })

  it('CONTROL: nobody answered, and the copy not given now: it comes off', async () => {
    const r = room()
    const view = await r.open(before)
    setMessageCacheBiometryGate(async () => false)
    view.rerender({ enabled: false, noAnswer: true, notRead: false, me: undefined })
    await flush()
    expect(view.result.current.posts).toBeUndefined()
  })

  it("CONTROL: nobody answered, and the copy given now is another identity's: it comes off", async () => {
    const r = room()
    const view = await r.open(before)
    const OTHER = 'did:key:other'
    await keepRoomPosts(
      r.wallet,
      { personaDid: OTHER, roomId: ROOM, communityDid: LAB },
      [{ key: 'b', version: 1, author: 'did:peer:them', writtenAt: new Date(NOW).toISOString(), body: 'kept b' }],
      NOW
    )
    Object.assign(r.service, { localCommunities: async () => [{ did: LAB, personaDid: OTHER }] })
    view.rerender({ enabled: false, noAnswer: true, notRead: false, me: undefined })
    await flush()
    expect(view.result.current.posts).toBeUndefined()
    expect(view.result.current.saved).toBe(false)
  })

  it.each([
    ["the room's own community was silent: it stays", [LAB], true],
    ['only another community was silent: it comes off', ['did:webvh:other'], false],
    ['it is not said of whom: it comes off', [], false],
    ['two others were silent, and its own answered: it comes off', ['did:webvh:other', 'did:webvh:third'], false],
    ['its own was silent among others: it stays', ['did:webvh:other', LAB], true],
  ])('%s', async (_name, silent, stays) => {
    const r = room()
    const view = await r.open(before)
    view.rerender({ enabled: false, noAnswer: true, notRead: false, me: undefined, silent })
    await flush()
    expect(words(view)).toEqual(stays ? ['kept a'] : undefined)
    expect(view.result.current.saved).toBe(stays)
  })

  describe('nobody answered, and a later read says of whom', () => {
    it('its own community answered then: it comes off', async () => {
      const r = room()
      const view = await r.open(before)
      view.rerender({ enabled: false, noAnswer: true, notRead: false, me: undefined, silent: undefined })
      await flush()
      expect(words(view)).toEqual(['kept a'])
      view.rerender({ enabled: false, noAnswer: true, notRead: false, me: undefined, silent: ['did:webvh:other'] })
      await flush()
      expect(view.result.current.posts).toBeUndefined()
      expect(view.result.current.saved).toBe(false)
    })

    it('CONTROL: its own community stayed silent: it stays', async () => {
      const r = room()
      const view = await r.open(before)
      view.rerender({ enabled: false, noAnswer: true, notRead: false, me: undefined, silent: undefined })
      await flush()
      view.rerender({ enabled: false, noAnswer: true, notRead: false, me: undefined, silent: ['did:webvh:other', LAB] })
      await flush()
      expect(words(view)).toEqual(['kept a'])
      expect(view.result.current.saved).toBe(true)
    })
  })

  describe('a copy read only after the room was', () => {
    it('only another community was silent: it is not drawn', async () => {
      const { view, arrive } = await held()
      view.rerender({ enabled: false, noAnswer: true, notRead: false, me: undefined, silent: ['did:webvh:other'] })
      await arrive()
      expect(view.result.current.posts).toBeUndefined()
    })

    /** Opens with the copy's read held back; `arrive` lets it go. */
    const held = async () => {
      const r = room()
      let arrive: () => void = () => undefined
      const waits = new Promise<void>((resolve) => (arrive = resolve))
      Object.assign(r.service, {
        localCommunities: async () => {
          await waits
          return [{ did: LAB, personaDid: ME.did }]
        },
      })
      const view = await r.open(before)
      expect(view.result.current.posts).toBeUndefined()
      return { r, view, arrive: async () => (arrive(), flush()) }
    }

    it('not read for any other reason: it is not drawn', async () => {
      const { view, arrive } = await held()
      view.rerender({ enabled: false, noAnswer: false, notRead: true, me: undefined })
      await arrive()
      expect(view.result.current.posts).toBeUndefined()
    })

    it('read, and not one that can be listed: it is not drawn', async () => {
      const { view, arrive } = await held()
      view.rerender({ enabled: false, noAnswer: false, notRead: false, me: ME })
      await arrive()
      expect(view.result.current.posts).toBeUndefined()
    })

    it('nobody answered: it is drawn, said as saved, and goes at its time', async () => {
      const { view, arrive } = await held()
      view.rerender({ enabled: false, noAnswer: true, notRead: false, me: undefined })
      await arrive()
      expect(words(view)).toEqual(['kept a'])
      expect(view.result.current.saved).toBe(true)
      await act(async () => jest.advanceTimersByTime(MSG_CACHE_DAYS * DAY + 2))
      await flush()
      expect(view.result.current.posts).toBeUndefined()
    })

    it('CONTROL: the room not read yet: it is drawn', async () => {
      const { view, arrive } = await held()
      await arrive()
      expect(words(view)).toEqual(['kept a'])
      expect(view.result.current.saved).toBe(false)
    })
  })

  it("nobody answered, and the copy's community is not known: it comes off", async () => {
    const r = room()
    const view = await r.open(before)
    Object.assign(r.service, { localCommunities: async () => [] })
    view.rerender({ enabled: false, noAnswer: true, notRead: false, me: undefined, silent: ['did:webvh:other'] })
    await flush()
    expect(view.result.current.posts).toBeUndefined()
  })

  it.each([
    ['switched off', { on: false, remoteOff: false }],
    ['turned off remotely', { on: true, remoteOff: true }],
  ])('nobody answered, and keeping copies is %s: it comes off', async (_name, switches) => {
    const r = room()
    const view = await r.open(before)
    const shipped = { ...ROOMS_MESSAGE_CACHE }
    Object.assign(ROOMS_MESSAGE_CACHE, switches)
    view.rerender({ enabled: false, noAnswer: true, notRead: false, me: undefined })
    await flush()
    Object.assign(ROOMS_MESSAGE_CACHE, shipped)
    expect(view.result.current.posts).toBeUndefined()
  })

  it('CONTROL: the room then read as another identity: it comes off', async () => {
    const r = room()
    const view = await r.open(before)
    view.rerender({ enabled: false, noAnswer: true, notRead: false, me: undefined })
    await flush()
    view.rerender({ enabled: true, noAnswer: false, notRead: false, me: { did: 'did:key:other' } })
    await flush()
    expect(view.result.current.posts).toBeUndefined()
  })
})
