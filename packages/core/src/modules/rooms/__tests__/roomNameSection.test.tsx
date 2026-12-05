/**
 * The member's own name in a room, in their own sheet: add, change or remove it, each shown once more before it is
 * sent, with who will see it. And when it is offered at all (`useRoomNameWrite`).
 */
import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import { PetnamesProvider } from '../components/memberWords'
import { RoomIdentitySheet } from '../components/RoomIdentitySheet'
import { RoomNameSection } from '../components/RoomNameSection'
import { setRoomNameWritingEnabled } from '../roomNameWritingSwitch'
import type { RecordFeatures, RoomsService } from '../types'
import { type RoomNameWrite, useRoomNameWrite } from '../useRoomNameWrite'

const id = (key: string) => testIdWithKey(key)
const ME = { did: 'did:key:persona-a' }
const ROOM = 'did:webvh:room:attributed1'

const write = (over: Partial<Omit<RoomNameWrite, 'send'>> & { send?: jest.Mock } = {}) => ({
  open: false,
  ...over,
  send: over.send ?? jest.fn(async () => undefined),
})
const section = (w: RoomNameWrite, profileName?: string) =>
  render(
    <BasicAppContext>
      <RoomNameSection write={w} profileName={profileName} />
    </BasicAppContext>
  )

describe('the name section', () => {
  // The editor starts empty (ROOM_NAME_EDITOR_STARTS_EMPTY), never with the profile name.
  test('adding: the editor starts empty; the name is shown once more with who sees it, then sent', async () => {
    const w = write()
    const tree = section(w, 'Ada Profile')
    expect(tree.getByTestId(id('RoomNameCurrent'))).toHaveTextContent('Rooms.RoomNameNone')
    fireEvent.press(tree.getByTestId(id('RoomNameAdd')))
    expect(tree.getByTestId(id('RoomNameInput')).props.value).toBe('')
    fireEvent.changeText(tree.getByTestId(id('RoomNameInput')), 'River')
    fireEvent.press(tree.getByTestId(id('RoomNameContinue')))
    // control: sending at Continue (no confirm step) calls send here, and this fails.
    expect(w.send).not.toHaveBeenCalled()
    expect(tree.getByTestId(id('RoomNameConfirmName'))).toHaveTextContent('River')
    expect(tree.getByTestId(id('RoomNameWhoSees'))).toHaveTextContent('Rooms.RoomNameWhoSees')
    await act(async () => fireEvent.press(tree.getByTestId(id('RoomNameSend'))))
    expect(w.send).toHaveBeenCalledWith('River')
  })

  // control: one line for every room says nothing of the host, and this fails.
  test('an open room: the confirm step says its host sees the name too', () => {
    const tree = section(write({ open: true }))
    fireEvent.press(tree.getByTestId(id('RoomNameAdd')))
    fireEvent.changeText(tree.getByTestId(id('RoomNameInput')), 'River')
    fireEvent.press(tree.getByTestId(id('RoomNameContinue')))
    expect(tree.getByTestId(id('RoomNameWhoSees'))).toHaveTextContent('Rooms.RoomNameWhoSeesOpen')
  })

  test('removing: confirmed, then an empty name is sent', async () => {
    const w = write({ current: 'River' })
    const tree = section(w)
    expect(tree.getByTestId(id('RoomNameCurrent'))).toHaveTextContent('River')
    fireEvent.press(tree.getByTestId(id('RoomNameRemove')))
    expect(tree.getByTestId(id('RoomNameWhoSees'))).toHaveTextContent('Rooms.RoomNameRemoveConfirm')
    await act(async () => fireEvent.press(tree.getByTestId(id('RoomNameSend'))))
    expect(w.send).toHaveBeenCalledWith('')
  })

  test('a send that fails says so, and stays on the confirm step to try again', async () => {
    const w = write({ send: jest.fn(async () => Promise.reject(new Error('no answer'))) })
    const tree = section(w)
    fireEvent.press(tree.getByTestId(id('RoomNameAdd')))
    fireEvent.changeText(tree.getByTestId(id('RoomNameInput')), 'River')
    fireEvent.press(tree.getByTestId(id('RoomNameContinue')))
    await act(async () => fireEvent.press(tree.getByTestId(id('RoomNameSend'))))
    expect(tree.getByTestId(id('RoomNameFailed'))).toHaveTextContent('Rooms.RoomNameSendFailed')
    expect(tree.getByTestId(id('RoomNameSend'))).toBeTruthy()
  })

  test('nothing that is not a name can be sent: Continue stays off for an empty or blank one', () => {
    const tree = section(write())
    fireEvent.press(tree.getByTestId(id('RoomNameAdd')))
    fireEvent.changeText(tree.getByTestId(id('RoomNameInput')), '   ')
    expect(tree.getByTestId(id('RoomNameContinue')).props.accessibilityState).toMatchObject({ disabled: true })
  })
})

describe("the member's own sheet", () => {
  const sheet = (o: { mine?: boolean; roomName?: RoomNameWrite; names?: Map<string, string> } = {}) =>
    render(
      <BasicAppContext>
        <PetnamesProvider names={new Map()} roomNames={o.names}>
          <RoomIdentitySheet
            identity={ME}
            mine={o.mine ?? true}
            me={{ name: 'Ada' }}
            onClose={jest.fn()}
            onOpenProfile={jest.fn()}
            roomName={o.roomName}
          />
        </PetnamesProvider>
      </BasicAppContext>
    )

  test('draws the name section only in their own sheet, and only where a name can be sent', () => {
    expect(sheet({ roomName: write() }).getByTestId(id('RoomNameSection'))).toBeTruthy()
    // control: not offered (the switch off, or a room that takes no names).
    expect(sheet({ roomName: undefined }).queryByTestId(id('RoomNameSection'))).toBeNull()
  })

  // control: always saying "not your name" fails the named case.
  test('"what others see" changes only when they have a name in the room', () => {
    expect(sheet().getByTestId(id('RoomIdentityOthersSee'))).toHaveTextContent('Rooms.OthersSeeId')
    expect(sheet({ names: new Map([[ME.did, 'River']]) }).getByTestId(id('RoomIdentityOthersSee'))).toHaveTextContent(
      'Rooms.OthersSeeIdAndName'
    )
  })
})

describe('when a name is offered (useRoomNameWrite)', () => {
  const service = (listed: string[], canSeal = true) =>
    ({
      sendRecord: jest.fn(async () => ({ key: 'k', version: 1 })),
      recordSendingOn: () => true,
      recordFeaturesIn: jest.fn(async (): Promise<RecordFeatures> => ({ listed, canSeal, unresolved: false })),
    }) as unknown as RoomsService
  const NAMES = ['kind', 'memberProfile']
  afterEach(() => setRoomNameWritingEnabled(false))

  test('switched on, in a room whose profile lists kind and memberProfile', async () => {
    setRoomNameWritingEnabled(true)
    const s = service(NAMES)
    const hook = renderHook(() => useRoomNameWrite(s, ROOM, 'attributed', 'River'))
    await waitFor(() => expect(hook.result.current).toMatchObject({ current: 'River', open: false }))
    await act(async () => hook.result.current?.send('River R'))
    expect(s.sendRecord).toHaveBeenCalledWith(ROOM, { type: 'memberName', name: 'River R' })
  })

  test('control: switched off, nothing is offered and the profile is not read', async () => {
    const s = service(NAMES)
    const hook = renderHook(() => useRoomNameWrite(s, ROOM, 'attributed', undefined))
    await act(async () => undefined)
    expect(hook.result.current).toBeUndefined()
    expect(s.recordFeaturesIn).not.toHaveBeenCalled()
  })

  test("control: a room whose profile doesn't list memberProfile, or an agent that doesn't seal, offers nothing", async () => {
    setRoomNameWritingEnabled(true)
    const noNames = renderHook(() => useRoomNameWrite(service(['kind']), ROOM, 'attributed', undefined))
    const noSeal = renderHook(() => useRoomNameWrite(service(NAMES, false), ROOM, 'attributed', undefined))
    await act(async () => undefined)
    expect(noNames.result.current).toBeUndefined()
    expect(noSeal.result.current).toBeUndefined()
  })

  // Open rooms take names (ROOM_NAMES_IN_OPEN_ROOMS), and say so: the host reads them too.
  test('an open room offers a name, marked open; a private one does not', async () => {
    setRoomNameWritingEnabled(true)
    const open = renderHook(() => useRoomNameWrite(service(NAMES, false), ROOM, 'open', undefined))
    const privateRoom = renderHook(() => useRoomNameWrite(service(NAMES), ROOM, 'private', undefined))
    await waitFor(() => expect(open.result.current).toMatchObject({ open: true }))
    expect(privateRoom.result.current).toBeUndefined()
  })
})
