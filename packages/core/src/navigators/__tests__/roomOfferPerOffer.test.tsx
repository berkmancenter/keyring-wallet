/**
 * An offer's screen starts new for each offer, in the REAL stack (an offer opened while another is on top takes its
 * route: the navigator keeps one, and changes its params, as a notice's tap does).
 */
import { createNavigationContainerRef, NavigationContainer } from '@react-navigation/native'
import { createStackNavigator } from '@react-navigation/stack'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../__tests__/helpers/app'
import { sampleCapabilities } from '../../modules/rooms/capabilities'
import { toInertText } from '../../modules/rooms/inertText'
import type { OfferPreview, RoomsService } from '../../modules/rooms/types'
import { Screens } from '../../types/navigators'
import { testIdWithKey } from '../../utils/testable'
import MessageStack from '../MessageStack'

jest.unmock('@react-navigation/native')
jest.unmock('@react-navigation/core')
jest.mock('@bifold/credo-tsp-adapter', () => ({}))
jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))
let mockService: unknown
jest.mock('../../modules/rooms/useRoomsService', () => ({ useRoomsService: () => mockService }))
jest.mock('../../screens/Messages', () => ({ __esModule: true, default: () => null }))
jest.mock('../../modules/vrc/vrc-biometric', () => ({
  requestOwnerConfirmationWithUI: jest.fn(async () => ({ success: true, reason: 'confirmed' })),
}))

const id = (key: string) => testIdWithKey(key)
const A = 'offer-a'
const B = 'offer-b'

const byHand = <T,>() => {
  let answer: (value: T) => void = () => undefined
  let fail: (e: Error) => void = () => undefined
  const asked = new Promise<T>((resolve, reject) => {
    answer = resolve
    fail = reject
  })
  asked.catch(() => undefined)
  return {
    asked,
    answer: (value: T) => act(async () => answer(value)),
    fail: () => act(async () => fail(new Error('x'))),
  }
}

/** Two offers; B is read by hand, and a join or a "Not now" ends by hand. */
function twoOffers() {
  const bRead = byHand<void>()
  const joined = byHand<{ roomId: string }>()
  const hidden = byHand<void>()
  const preview = (offerId: string): OfferPreview =>
    ({
      token: `token-${offerId}`,
      offer: {
        offerId,
        roomId: `did:webvh:r:${offerId}`,
        roomName: toInertText(offerId === A ? 'Room A' : 'Room B'),
        communityDid: 'did:webvh:c',
        communityName: toInertText('C'),
        tier: 'attributed',
        verbs: ['read', 'write'],
      },
      actingAs: { did: 'did:peer:2.me' },
    }) as unknown as OfferPreview
  const acceptOffer = jest.fn((_token: string) => joined.asked)
  const hideOffer = jest.fn((_offerId: string) => hidden.asked)
  const reads: string[] = []
  mockService = {
    isSample: false,
    capabilities: async () => ({
      ...sampleCapabilities(),
      acceptOffer: { status: 'available', detail: '' },
      hideOffer: { status: 'available', detail: '' },
    }),
    previewOffer: async (offerId: string) => {
      reads.push(offerId)
      if (offerId === B) await bRead.asked
      return preview(offerId)
    },
    acceptOffer,
    hideOffer,
    listMyRooms: async () => [],
  } as unknown as RoomsService
  return { bRead, joined, hidden, acceptOffer, hideOffer, reads }
}

const Outer = createStackNavigator()
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 600)))

async function openA() {
  const offers = twoOffers()
  const nav = createNavigationContainerRef()
  const initialState = {
    routes: [
      {
        name: 'messages',
        state: { index: 1, routes: [{ name: Screens.Messages }, { name: Screens.RoomOffer, params: { offerRef: A } }] },
      },
    ],
  }
  const tree = render(
    <BasicAppContext>
      <NavigationContainer ref={nav} initialState={initialState as never}>
        <Outer.Navigator screenOptions={{ headerShown: false }}>
          <Outer.Screen name="messages" component={MessageStack as never} />
        </Outer.Navigator>
      </NavigationContainer>
    </BasicAppContext>
  )
  await waitFor(() => tree.getByText('Room A'), { timeout: 8000 })
  /** As an offer's notice opens it (`roomNotices` `openInMessages`). */
  const notice = async (offerRef: string) => {
    await act(async () =>
      (nav as unknown as { navigate: (name: string, params: object) => void }).navigate('messages', {
        screen: Screens.RoomOffer,
        initial: false,
        params: { offerRef },
      })
    )
    await settle()
  }
  const routes = () => {
    const inner = nav.getRootState()?.routes[0].state as unknown as {
      routes: { key: string; name: string; params?: { offerRef?: string } }[]
    }
    return inner.routes
  }
  const press = async (key: string) => {
    await act(async () => void fireEvent.press(tree.getByTestId(id(key))))
    await settle()
  }
  return { ...offers, tree, notice, routes, press }
}

describe('an offer opened while another is on top', () => {
  it('takes its route: one offer route, with the same key and the new params', async () => {
    const t = await openA()
    const before = t.routes()
    await t.notice(B)
    const after = t.routes()
    expect(after.map((r) => r.name)).toEqual(before.map((r) => r.name))
    expect(after[1].key).toBe(before[1].key)
    expect(after[1].params?.offerRef).toBe(B)
    t.tree.unmount()
  })

  it('is read on its own screen', async () => {
    const t = await openA()
    await t.notice(B)
    expect(t.tree.queryByText('Room A')).toBeNull()
    expect(t.tree.getByTestId(id('RoomOfferReading'))).toBeTruthy()
    expect(t.tree.queryByTestId(id('RoomOfferNotNow'))).toBeNull()
    expect(t.tree.queryByTestId(id('RoomOfferAccept'))).toBeNull()
    await t.bRead.answer()
    await waitFor(() => t.tree.getByText('Room B'), { timeout: 8000 })
    t.tree.unmount()
  })

  it('stays on screen (a late answer, hidden)', async () => {
    const t = await openA()
    await t.press('RoomOfferNotNow')
    expect(t.hideOffer.mock.calls).toEqual([[A]])
    await t.notice(B)
    await t.hidden.answer()
    await settle()
    expect(t.routes()[1].params?.offerRef).toBe(B)
    t.tree.unmount()
  })

  it('stays on screen (a late answer, joined)', async () => {
    const t = await openA()
    await t.press('RoomOfferAccept')
    expect(t.acceptOffer.mock.calls).toEqual([[`token-${A}`]])
    await t.notice(B)
    await t.joined.answer({ roomId: 'did:webvh:r:offer-a' })
    await settle()
    expect(t.routes()[1]).toMatchObject({ name: Screens.RoomOffer, params: { offerRef: B } })
    t.tree.unmount()
  })
})

describe('CONTROL: an offer with no other on top', () => {
  it('closes when it is hidden', async () => {
    const t = await openA()
    await t.press('RoomOfferNotNow')
    await t.hidden.answer()
    await settle()
    expect(t.routes().map((r) => r.name)).toEqual([Screens.Messages])
    t.tree.unmount()
  })

  it('opens its room when it is joined', async () => {
    const t = await openA()
    await t.press('RoomOfferAccept')
    await t.joined.answer({ roomId: 'did:webvh:r:offer-a' })
    await settle()
    expect(t.routes()[1]).toMatchObject({ name: Screens.Room, params: { roomId: 'did:webvh:r:offer-a' } })
    t.tree.unmount()
  })

  it('and the same one again keeps its screen', async () => {
    const t = await openA()
    const read = t.reads.length
    await t.notice(A)
    expect(t.reads).toHaveLength(read)
    expect(t.tree.getByText('Room A')).toBeTruthy()
    expect(t.tree.queryByTestId(id('RoomOfferReading'))).toBeNull()
    t.tree.unmount()
  })
})
