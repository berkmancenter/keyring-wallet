/**
 * The room screen when nobody answers: the kept posts stay on it, said as saved messages that may be old, with "Try
 * again". Any other failure takes them off. One line about it at a time.
 */
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import { VtaNoAnswer } from '../../trust-tasks/module/VtaClient'
import { VtiRefusal } from '../../trust-tasks/module/vtiAgent'
import { keepRoomPosts, resetMessageCache, ROOMS_MESSAGE_CACHE, setMessageCacheBiometryGate } from '../messageCache'
import { createSampleRoomsService } from '../sample/sampleRooms'
import { type NoteList, type Room as RoomOf, RoomsNoAnswer, type RoomsService } from '../types'
import { resetRoomRows } from '../useRoomRows'
import { cacheWallet } from './fixtures/cacheWallet'

let mockService: RoomsService | undefined
const mockNoNames = new Map<string, string>()
jest.mock('../usePetname', () => ({
  usePetname: () => ({ name: undefined, loaded: true, set: jest.fn() }),
  usePetnames: () => mockNoNames,
}))
const ROOM = 'did:webvh:sample:planning'
jest.mock('../useRoomsService', () => ({ useRoomsService: () => mockService }))
jest.mock('@react-navigation/elements', () => ({ useHeaderHeight: () => 100 }))
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('../../../../__mocks__/@react-navigation/native'),
  useRoute: () => ({ params: { roomId: 'did:webvh:sample:planning' } }),
}))

// eslint-disable-next-line @typescript-eslint/no-var-requires
const Room = require('../screens/Room').default

const id = (key: string) => testIdWithKey(key)
const NOW = Date.now()
const TASK = 'https://trusttasks.org/spec/rooms/keys/browse/0.6'
const NOBODY = () => new VtaNoAnswer(TASK, 30_000)
const REFUSED = () => new VtiRefusal('rooms/keys/browse:notAMember', 'x')
const LINES = ['RoomSaved', 'RoomFromLastTime', 'RoomPollFailed']

interface Asked<T> {
  answer: (value: T) => Promise<void>
  fail: (e: Error) => Promise<void>
}

/** The room screen over a kept copy, its room and its listing answered by hand, each time they are asked for. */
async function opened() {
  const sample = createSampleRoomsService()
  const known = await sample.getRoom(ROOM)
  const wallet = cacheWallet()
  const post = (key: string, version: number, body: string) => ({
    key,
    version,
    author: 'did:peer:them',
    writtenAt: new Date(NOW - 60_000).toISOString(),
    body,
  })
  await keepRoomPosts(
    wallet,
    { personaDid: known.actingAs.did, roomId: ROOM, communityDid: known.communityDid! },
    [post('k1', 1, 'kept one'), post('k2', 2, 'kept two')],
    NOW
  )
  const byHand = <T,>() => {
    const asked: Asked<T>[] = []
    return {
      asked,
      ask: () =>
        new Promise<T>((resolve, reject) =>
          asked.push({
            answer: (value) => act(async () => resolve(value)),
            fail: (e) => act(async () => reject(e)),
          })
        ),
    }
  }
  const rooms = byHand<RoomOf>()
  const listings = byHand<NoteList>()
  mockService = {
    ...sample,
    runsOn: wallet,
    note: () => undefined,
    localCommunities: async () => [{ did: known.communityDid!, personaDid: known.actingAs.did }],
    getRoom: () => rooms.ask(),
    listNotes: () => listings.ask(),
    listMyRooms: () => new Promise(() => undefined),
  } as RoomsService
  const tree = render(
    <BasicAppContext>
      <Room />
    </BasicAppContext>
  )
  await waitFor(() => expect(tree.getByText('kept two')).toBeTruthy())
  const lines = () => LINES.filter((key) => tree.queryByTestId(id(key)))
  const press = () => act(async () => void fireEvent.press(tree.getByTestId(id('RoomSavedTryAgain'))))
  return { tree, rooms, listings, known, lines, press, kept: () => !!tree.queryByText('kept two') }
}

const SHIPPED = { ...ROOMS_MESSAGE_CACHE }
beforeEach(() => {
  resetRoomRows()
  setMessageCacheBiometryGate(async () => true)
  resetMessageCache()
  Object.assign(ROOMS_MESSAGE_CACHE, { on: true, remoteOff: false })
})
afterEach(() => {
  Object.assign(ROOMS_MESSAGE_CACHE, SHIPPED)
})

describe('nobody answered for the room itself', () => {
  test('the posts stay, said as saved; nothing can be sent', async () => {
    const t = await opened()
    expect(t.lines()).toEqual(['RoomFromLastTime'])
    await t.rooms.asked[0].fail(NOBODY())
    await waitFor(() => expect(t.lines()).toEqual(['RoomSaved']))
    expect(t.kept()).toBe(true)
    expect(t.tree.getByText('Rooms.SavedMayBeOld')).toBeTruthy()
    fireEvent.changeText(t.tree.getByTestId(id('RoomComposerInput')), 'words')
    expect(t.tree.getByTestId(id('RoomComposerSend')).props.accessibilityState).toEqual({ disabled: true })
  })

  test.each([
    ["the room's own community was silent: they stay", true],
    ['only another community was silent: they come off', false],
  ])('%s', async (_name, own) => {
    const t = await opened()
    const silent = own ? [t.known.communityDid!] : ['did:webvh:another']
    await t.rooms.asked[0].fail(new RoomsNoAnswer('x', silent))
    await waitFor(() => expect(t.lines()).toEqual(own ? ['RoomSaved'] : []))
    expect(t.kept()).toBe(own)
  })

  test('CONTROL: any other failure takes them off, and says nothing of saved messages', async () => {
    const t = await opened()
    await t.rooms.asked[0].fail(new Error(`no room ${ROOM} among this member's rooms`))
    await waitFor(() => expect(t.kept()).toBe(false))
    expect(t.lines()).toEqual([])
  })

  test('Try again asks for the room again, and says so until it answers', async () => {
    const t = await opened()
    await t.rooms.asked[0].fail(NOBODY())
    await waitFor(() => expect(t.lines()).toEqual(['RoomSaved']))
    await t.press()
    expect(t.rooms.asked).toHaveLength(2)
    expect(t.lines()).toEqual(['RoomFromLastTime'])
    await t.rooms.asked[1].fail(NOBODY())
    await waitFor(() => expect(t.lines()).toEqual(['RoomSaved']))
    expect(t.kept()).toBe(true)
  })

  test('then refused: the posts come off', async () => {
    const t = await opened()
    await t.rooms.asked[0].fail(NOBODY())
    await waitFor(() => expect(t.lines()).toEqual(['RoomSaved']))
    await t.press()
    await t.rooms.asked[1].fail(new Error('removed'))
    await waitFor(() => expect(t.kept()).toBe(false))
    expect(t.lines()).toEqual([])
  })

  test('then the room arrives: its listing is asked, and the line goes while it is', async () => {
    const t = await opened()
    await t.rooms.asked[0].fail(NOBODY())
    await waitFor(() => expect(t.lines()).toEqual(['RoomSaved']))
    await t.press()
    await t.rooms.asked[1].answer(t.known)
    await waitFor(() => expect(t.listings.asked).toHaveLength(1))
    expect(t.kept()).toBe(true)
    expect(t.lines()).toEqual(['RoomFromLastTime'])
  })
})

describe("nobody answered for the room's first listing", () => {
  const listingOut = async () => {
    const t = await opened()
    await t.rooms.asked[0].answer(t.known)
    await waitFor(() => expect(t.listings.asked).toHaveLength(1))
    return t
  }

  test('the posts stay, said as saved; Try again asks the listing again', async () => {
    const t = await listingOut()
    await t.listings.asked[0].fail(NOBODY())
    await waitFor(() => expect(t.lines()).toEqual(['RoomSaved']))
    expect(t.kept()).toBe(true)
    await t.press()
    await waitFor(() => expect(t.listings.asked).toHaveLength(2))
    expect(t.lines()).toEqual(['RoomFromLastTime'])
    await t.listings.asked[1].fail(NOBODY())
    await waitFor(() => expect(t.lines()).toEqual(['RoomSaved']))
    expect(t.kept()).toBe(true)
  })

  test('then answered: the line goes', async () => {
    const t = await listingOut()
    await t.listings.asked[0].fail(NOBODY())
    await waitFor(() => expect(t.lines()).toEqual(['RoomSaved']))
    await t.press()
    await waitFor(() => expect(t.listings.asked).toHaveLength(2))
    await t.listings.asked[1].answer({
      notes: [],
      complete: true,
      check: { verdict: 'consistent', detail: '' },
    } as never)
    await waitFor(() => expect(t.kept()).toBe(false))
    expect(t.lines()).toEqual([])
  })

  test('CONTROL: refused, or failed in any other way, the posts come off', async () => {
    for (const failure of [REFUSED(), new Error('anything')]) {
      const t = await listingOut()
      await t.listings.asked[0].fail(failure)
      await waitFor(() => expect(t.kept()).toBe(false))
      expect(t.lines()).not.toContain('RoomSaved')
      t.tree.unmount()
      resetMessageCache()
    }
  })
})
