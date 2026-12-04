/**
 * A room opens on the copy kept on the phone, before the room is known. A copy that arrives after the room's own read
 * follows how that read ended.
 */
import { act, renderHook } from '@testing-library/react-native'
import { AppState } from 'react-native'

import { resetKeptListings } from '../keptListings'
import { keepRoomPosts, resetMessageCache, setMessageCacheBiometryGate } from '../messageCache'
import type { RoomsService } from '../types'
import { useRoomPosts } from '../useRoomPosts'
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
const ME = { did: 'did:key:me' }
const ROOM = 'did:webvh:room'
const NOW = Date.now()

type Props = { enabled: boolean; notRead: boolean; me?: { did: string } }

const flush = async () => {
  for (let i = 0; i < 20; i++) await act(async () => undefined)
}

/** The room opened on a copy whose read is held back until `arrive`. */
async function opened() {
  const wallet = cacheWallet()
  let arrive: () => void = () => undefined
  const waits = new Promise<void>((resolve) => (arrive = resolve))
  const service = {
    runsOn: wallet,
    localCommunities: async () => {
      await waits
      return [{ did: LAB, personaDid: ME.did }]
    },
    listNotes: () => new Promise(() => undefined),
    readNote: () => new Promise(() => undefined),
  } as unknown as RoomsService
  await keepRoomPosts(
    wallet,
    { personaDid: ME.did, roomId: ROOM, communityDid: LAB },
    [{ key: 'a', version: 1, author: 'did:peer:them', writtenAt: new Date(NOW).toISOString(), body: 'kept a' }],
    NOW
  )
  const view = renderHook<ReturnType<typeof useRoomPosts>, Props>(
    (p) =>
      useRoomPosts(service, ROOM, p.me, p.enabled, true, undefined, { seedBeforeRoom: true, roomNotRead: p.notRead }),
    { initialProps: { enabled: false, notRead: false } }
  )
  await flush()
  expect(view.result.current.posts).toBeUndefined()
  return {
    to: async (props: Props) => {
      view.rerender(props)
      await flush()
    },
    arrive: async () => {
      arrive()
      await flush()
    },
    words: () => view.result.current.posts?.map((p) => p.text),
  }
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

describe("a copy that arrives after the room's own read", () => {
  it.each<[string, Props]>([
    ['the room could not be read', { enabled: false, notRead: true }],
    ['the room was read and cannot be listed', { enabled: false, notRead: false, me: ME }],
  ])('%s: it is not drawn', async (_name, props) => {
    const t = await opened()
    await t.to(props)
    await t.arrive()
    expect(t.words()).toBeUndefined()
  })

  it('CONTROL: before the room is read, it is drawn', async () => {
    const t = await opened()
    await t.arrive()
    expect(t.words()).toEqual(['kept a'])
  })
})
