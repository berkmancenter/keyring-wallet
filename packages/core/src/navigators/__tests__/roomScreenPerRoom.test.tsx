/**
 * A room's screens start new for each room, in the REAL stack (a room opened while another is on top takes its route:
 * the navigator keeps one, and changes its params, as a notice's tap does).
 */
import { createNavigationContainerRef, NavigationContainer } from '@react-navigation/native'
import { createStackNavigator } from '@react-navigation/stack'
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native'
import React from 'react'
import { pick } from 'react-native-document-picker'

import { BasicAppContext } from '../../../__tests__/helpers/app'
import { deriveRoomCapabilities, sampleCapabilities } from '../../modules/rooms/capabilities'
import { roomHandle } from '../../modules/rooms/components/RoomRow'
import { toInertText } from '../../modules/rooms/inertText'
import { resetKeptListings } from '../../modules/rooms/keptListings'
import type { Note, RecordWrite, Room as RoomRecord, RoomsService } from '../../modules/rooms/types'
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
jest.mock('react-native-fs', () => ({
  __esModule: true,
  default: {
    CachesDirectoryPath: '/caches',
    TemporaryDirectoryPath: '/tmp-app/',
    readDir: async () => [],
    unlink: async () => undefined,
    mkdir: async () => undefined,
    writeFile: async () => undefined,
    moveFile: async () => undefined,
    copyFile: async () => undefined,
  },
}))
// The kept drafts, one per room (chat/draft): in memory here.
const mockDrafts = new Map<string, string>()
jest.mock('../../modules/chat/draft', () => ({
  ...jest.requireActual('../../modules/chat/draft'),
  loadDraft: async (_agent: unknown, kind: string, roomId: string) => mockDrafts.get(`${kind} ${roomId}`) ?? '',
  saveDraft: async (_agent: unknown, kind: string, roomId: string, text: string) =>
    void mockDrafts.set(`${kind} ${roomId}`, text),
}))

const id = (key: string) => testIdWithKey(key)
const A = 'did:webvh:r:a'
const B = 'did:webvh:r:b'
const ME: Record<string, { did: string }> = { [A]: { did: 'did:peer:2.me-in-a' }, [B]: { did: 'did:peer:2.me-in-b' } }
const NOOR = { did: 'did:peer:noor' }
const ALL = { listed: ['kind', 'inReplyTo', 'writtenAt', 'editedAt'], canSeal: true, unresolved: false }

const post = (key: string, body: string, over: Partial<Note> = {}): Note => ({
  key,
  version: 1,
  status: 'active',
  pinned: false,
  updatedAt: '2026-10-26T09:00:00Z',
  author: NOOR,
  body: toInertText(body),
  flags: { containsLink: false, looksLikeInstruction: false },
  check: { verdict: 'consistent', detail: '' },
  kind: 'message',
  ...over,
})

/** Two rooms the member may write to; B is read by hand, so its screen can be looked at before it is. */
function twoRooms() {
  const posts: Record<string, Note[]> = {
    [A]: [post('a1', 'words of A'), post('a2', 'my words in A', { author: ME[A] })],
    [B]: [post('b1', 'words of B')],
  }
  const roomOf = (roomId: string): RoomRecord => ({
    roomId,
    name: toInertText(roomId === A ? 'Room A' : 'Room B'),
    nameFrom: 'community',
    source: 'community',
    communityDid: 'did:webvh:c',
    communityName: toInertText('C'),
    tier: 'attributed',
    verbs: ['read', 'write'],
    standing: 'member',
    actingAs: ME[roomId],
  })
  let readB: () => void = () => undefined
  let failB: () => void = () => undefined
  const bRead = new Promise<void>((resolve, reject) => {
    readB = resolve
    failB = () => reject(new Error('b'))
  })
  bRead.catch(() => undefined)
  const sendRecord = jest.fn(async (_roomId: string, _write: RecordWrite) => ({ key: 'new', version: 9 }))
  const prepareWrite = jest.fn(async (_roomId: string) => ({ token: 't' }))
  mockService = {
    isSample: false,
    capabilities: async () => sampleCapabilities(),
    getRoom: async (roomId: string) => {
      if (roomId === B) await bRead
      return roomOf(roomId)
    },
    roomCapabilities: async (roomId: string) => {
      if (roomId === B) await bRead
      const derived = deriveRoomCapabilities(sampleCapabilities(), roomOf(roomId))
      return { ...derived, write: { status: 'available', detail: '' } }
    },
    listNotes: async (roomId: string) => ({
      notes: posts[roomId],
      complete: true,
      check: { verdict: 'consistent', detail: '' },
    }),
    readNote: async (roomId: string, key: string) => posts[roomId].find((p) => p.key === key),
    listFiles: async () => [],
    listMyRooms: async () => [],
    prepareWrite,
    confirmWrite: async () => ({ key: 'plain', version: 9 }),
    recordSendingOn: () => true,
    recordFeaturesIn: async () => ALL,
    sendRecord,
  } as unknown as RoomsService
  return {
    sendRecord,
    prepareWrite,
    readB: () => act(async () => readB()),
    failB: () => act(async () => failB()),
    /** The rooms anything was sent to. */
    sentTo: () => [...sendRecord.mock.calls.map(([room]) => room), ...prepareWrite.mock.calls.map(([room]) => room)],
  }
}

const Outer = createStackNavigator()
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 600)))

async function openA(screen: string = Screens.Room, params: object = {}) {
  const rooms = twoRooms()
  const nav = createNavigationContainerRef()
  const initialState = {
    routes: [
      {
        name: 'messages',
        state: { index: 1, routes: [{ name: Screens.Messages }, { name: screen, params: { roomId: A, ...params } }] },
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
  /** As a room's notice opens it (`roomNotices` `openInMessages`). */
  const notice = async (roomId: string) => {
    await act(async () =>
      (nav as unknown as { navigate: (name: string, params: object) => void }).navigate('messages', {
        screen,
        initial: false,
        params: { roomId, ...params },
      })
    )
    await settle()
  }
  const routes = () => {
    const inner = nav.getRootState()?.routes[0].state as unknown as {
      routes: { key: string; name: string; params?: { roomId?: string } }[]
    }
    return inner.routes
  }
  const bubble = (key: string) =>
    within(tree.getByTestId(id(`RoomPost_${roomHandle(key)}`))).getByTestId(id('RoomPostBubble'))
  const hold = async (key: string) => {
    await waitFor(() => bubble(key), { timeout: 8000 })
    await waitFor(() => {
      fireEvent(bubble(key), 'longPress')
      tree.getByTestId(id('ChatReactionBar'))
    })
  }
  const press = async (key: string) => act(async () => void fireEvent.press(tree.getByTestId(id(key))))
  const type = async (text: string) => {
    fireEvent.changeText(tree.getByTestId(id('RoomComposerInput')), text)
    await press('RoomComposerSend')
    await settle()
  }
  return { ...rooms, tree, nav, notice, routes, hold, press, type }
}

beforeEach(() => {
  resetKeptListings()
  mockDrafts.clear()
})

describe('a room opened while another is on top', () => {
  it('takes its route: one room route, with the same key and the new params', async () => {
    const t = await openA()
    const before = t.routes()
    await t.notice(B)
    const after = t.routes()
    expect(after.map((r) => r.name)).toEqual(before.map((r) => r.name))
    expect(after[1].key).toBe(before[1].key)
    expect(after[1].params?.roomId).toBe(B)
    t.tree.unmount()
  })

  it('holds Send until it is read', async () => {
    const t = await openA()
    await waitFor(() => t.tree.getByText('words of A'), { timeout: 8000 })
    await t.notice(B)
    expect(t.tree.queryByText('words of A')).toBeNull()
    const send = t.tree.queryByTestId(id('RoomComposerSend'))
    if (send) expect(send.props.accessibilityState).toEqual({ disabled: true })
    await t.readB()
    await waitFor(() => t.tree.getByText('words of B'), { timeout: 8000 })
    expect(t.tree.queryByText('words of A')).toBeNull()
    t.tree.unmount()
  })

  it('that cannot be read says so', async () => {
    const t = await openA()
    await waitFor(() => t.tree.getByText('words of A'), { timeout: 8000 })
    await t.notice(B)
    await t.failB()
    await waitFor(() => t.tree.getByTestId(id('RoomReadFailed')), { timeout: 8000 })
    expect(t.tree.queryByText('words of A')).toBeNull()
    t.tree.unmount()
  })

  it('starts with no edit', async () => {
    const t = await openA()
    await t.hold('a2')
    await t.press('ChatActionEdit')
    await t.notice(B)
    await t.readB()
    await waitFor(() => t.tree.getByText('words of B'), { timeout: 8000 })
    await t.type('typed in B')
    expect(t.sendRecord.mock.calls.map(([, write]) => write.type)).not.toContain('edit')
    expect(new Set(t.sentTo())).toEqual(new Set([B]))
    t.tree.unmount()
  })

  it('starts with no reply', async () => {
    const t = await openA()
    await t.hold('a1')
    await t.press('ChatActionReply')
    await t.notice(B)
    await t.readB()
    await waitFor(() => t.tree.getByText('words of B'), { timeout: 8000 })
    await t.type('typed in B')
    expect(t.sentTo()).toEqual([B])
    expect(t.sendRecord.mock.calls.map(([, write]) => (write as { inReplyTo?: unknown }).inReplyTo)).toEqual([
      undefined,
    ])
    t.tree.unmount()
  })

  it('starts with no actions open', async () => {
    const t = await openA()
    await t.hold('a1')
    await t.notice(B)
    expect(t.tree.queryByTestId(id('ChatReactionBar'))).toBeNull()
    expect(t.sentTo()).toEqual([])
    t.tree.unmount()
  })

  it('starts with no reaction', async () => {
    const t = await openA()
    await t.hold('a1')
    await t.notice(B)
    const first = t.tree.queryByTestId(id('ChatReaction-0'))
    if (first) await act(async () => void fireEvent.press(first))
    await settle()
    expect(t.sentTo()).toEqual([])
    t.tree.unmount()
  })

  it('starts with no withdrawal', async () => {
    const t = await openA()
    await t.hold('a2')
    await t.press('ChatActionWithdraw')
    await t.notice(B)
    expect(t.tree.queryByTestId(id('RoomWithdrawConfirm'))).toBeNull()
    expect(t.sentTo()).toEqual([])
    t.tree.unmount()
  })

  it('and the first one again', async () => {
    const t = await openA()
    await waitFor(() => t.tree.getByText('words of A'), { timeout: 8000 })
    await t.notice(B)
    await t.readB()
    await waitFor(() => t.tree.getByText('words of B'), { timeout: 8000 })
    await t.notice(A)
    await waitFor(() => t.tree.getByText('words of A'), { timeout: 8000 })
    expect(t.tree.queryByText('words of B')).toBeNull()
    await t.type('typed in A')
    expect(new Set(t.sentTo())).toEqual(new Set([A]))
    t.tree.unmount()
  })

  it("keeps each room's draft to itself, and gives it back", async () => {
    const t = await openA()
    await waitFor(() => t.tree.getByText('words of A'), { timeout: 8000 })
    fireEvent.changeText(t.tree.getByTestId(id('RoomComposerInput')), 'half written in A')
    await settle()
    await t.notice(B)
    await t.readB()
    await waitFor(() => t.tree.getByText('words of B'), { timeout: 8000 })
    expect(t.tree.getByTestId(id('RoomComposerInput')).props.value).toBe('')
    expect(mockDrafts.get(`room ${B}`) ?? '').toBe('')
    await t.notice(A)
    await waitFor(() => expect(t.tree.getByTestId(id('RoomComposerInput')).props.value).toBe('half written in A'), {
      timeout: 8000,
    })
    t.tree.unmount()
  })

  it('starts with no file', async () => {
    const PICKED = {
      uri: 'content://p/f.pdf',
      fileCopyUri: 'file:///caches/f.pdf',
      name: 'f.pdf',
      type: 'application/pdf',
    }
    ;(pick as jest.Mock).mockResolvedValueOnce([{ ...PICKED, size: 10 }])
    const t = await openA()
    await waitFor(() => t.tree.getByTestId(id('RoomComposerAttach')), { timeout: 8000 })
    await t.press('RoomComposerAttach')
    await waitFor(() => t.tree.getByTestId(id('RoomComposerFile')), { timeout: 8000 })
    await t.notice(B)
    expect(t.tree.queryByTestId(id('RoomComposerFile'))).toBeNull()
    await t.readB()
    await waitFor(() => t.tree.getByText('words of B'), { timeout: 8000 })
    expect(t.tree.queryByTestId(id('RoomComposerFile'))).toBeNull()
    expect(t.sentTo()).toEqual([])
    t.tree.unmount()
  })

  it('CONTROL: the same room again keeps its reply', async () => {
    const t = await openA()
    await t.hold('a1')
    await t.press('ChatActionReply')
    await t.notice(A)
    await t.type('an answer')
    expect(t.sendRecord.mock.calls).toEqual([
      [A, expect.objectContaining({ type: 'message', inReplyTo: expect.objectContaining({ key: 'a1' }) })],
    ])
    t.tree.unmount()
  })
})

describe("a room's other screens", () => {
  it('its details start new', async () => {
    const t = await openA(Screens.RoomInfo)
    await waitFor(() => t.tree.getByTestId(id('RoomHeader')), { timeout: 8000 })
    await t.notice(B)
    expect(t.tree.queryByTestId(id('RoomHeader'))).toBeNull()
    await t.readB()
    await waitFor(() => t.tree.getByTestId(id('RoomHeader')), { timeout: 8000 })
    t.tree.unmount()
  })

  it('a part of it starts new: a note being written is closed', async () => {
    const t = await openA(Screens.RoomPart, { part: 'notes' })
    await waitFor(() => t.tree.getByTestId(id('RoomNoteNew')), { timeout: 8000 })
    await t.press('RoomNoteNew')
    await waitFor(() => t.tree.getByTestId(id('RoomNoteEditor')))
    await t.notice(B)
    expect(t.tree.queryByTestId(id('RoomNoteEditor'))).toBeNull()
    await t.readB()
    await settle()
    expect(t.tree.queryByTestId(id('RoomNoteEditor'))).toBeNull()
    expect(t.sentTo()).toEqual([])
    t.tree.unmount()
  })
})
