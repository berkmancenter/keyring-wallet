/**
 * The name on the member's own community card in a room's name box: offered as one tap only where the card shows it
 * to the public, read once when the editor opens, and only filling the box (Continue and the confirm step follow).
 * And in another member's sheet, shown by the name they gave themselves in the room: their card's name, when it is a
 * different one.
 */
import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import type { CardField, DirectoryAudience, MyCard } from '../../directory/types'
import { PetnamesProvider } from '../components/memberWords'
import { RoomIdentitySheet } from '../components/RoomIdentitySheet'
import { RoomNameSection } from '../components/RoomNameSection'
import { toInertText } from '../inertText'
import { publicCardNameOf, sameNameKey } from '../publicCardName'
import { setRoomNameWritingEnabled } from '../roomNameWritingSwitch'
import type { RecordFeatures, RoomsService } from '../types'
import { type RoomNameWrite, useRoomNameWrite } from '../useRoomNameWrite'

// The words with the name they carry, so a test can tell which name a line was given.
jest.mock('react-i18next', () => {
  const t = (key: string, o?: { name?: string }) => (o?.name ? `${key}:${o.name}` : key)
  return {
    ...jest.requireActual('react-i18next'),
    useTranslation: () => ({ t, i18n: { language: 'en', t, changeLanguage: async () => undefined } }),
  }
})
let mockPetnames = new Map<string, string>()
jest.mock('../usePetname', () => ({
  usePetname: (communityDid?: string, memberDid?: string) => ({
    name: communityDid && memberDid ? mockPetnames.get(memberDid) : undefined,
    loaded: !!(communityDid && memberDid),
    set: jest.fn(),
  }),
  usePetnames: () => mockPetnames,
}))

const id = (key: string) => testIdWithKey(key)
const COMMUNITY = 'did:webvh:lab'

const card = (name: string | undefined, chosen?: DirectoryAudience): MyCard => ({
  entryId: 'e1',
  revision: 1,
  name: name === undefined ? undefined : toInertText(name),
  visibility: chosen ? { displayName: chosen } : {},
  missingRequired: [],
  updatedAt: '2026-12-05T00:00:00Z',
})
const nameField = (audience: DirectoryAudience): CardField => ({
  key: 'displayName',
  label: toInertText('Name'),
  audience,
  ceiling: 'public',
  writable: true,
  required: false,
})
const directory = (shown: MyCard, fieldAudience: DirectoryAudience = 'members') => ({
  showMyCard: jest.fn(async () => shown),
  cardFields: jest.fn(async (_c: string, c: MyCard) => [
    nameField(c.visibility.displayName ?? fieldAudience),
    { ...nameField('members'), key: 'role' },
  ]),
})

describe('publicCardNameOf', () => {
  test("the member's own choice of public gives the name, without reading the fields", async () => {
    const d = directory(card('River Card', 'public'))
    await expect(publicCardNameOf(d, COMMUNITY)).resolves.toBe('River Card')
    expect(d.cardFields).not.toHaveBeenCalled()
  })

  test("with no choice, the community's default for the name decides: public gives it", async () => {
    const d = directory(card('River Card'), 'public')
    await expect(publicCardNameOf(d, COMMUNITY)).resolves.toBe('River Card')
    expect(d.cardFields).toHaveBeenCalledWith(COMMUNITY, expect.objectContaining({ entryId: 'e1' }))
  })

  // control: offering any name the card shows to members (the room's open host may not be one) gives it here.
  test.each(['members', 'connections', 'groups', 'admins'] as const)(
    'control: a name shown to %s only is never given',
    async (audience) => {
      await expect(publicCardNameOf(directory(card('River Card', audience)), COMMUNITY)).resolves.toBeUndefined()
      await expect(publicCardNameOf(directory(card('River Card'), audience), COMMUNITY)).resolves.toBeUndefined()
    }
  )

  test('no name on the card, or one a room would not take, gives nothing', async () => {
    await expect(publicCardNameOf(directory(card(undefined, 'public')), COMMUNITY)).resolves.toBeUndefined()
    await expect(publicCardNameOf(directory(card('   ', 'public')), COMMUNITY)).resolves.toBeUndefined()
    await expect(publicCardNameOf(directory(card('x'.repeat(65), 'public')), COMMUNITY)).resolves.toBeUndefined()
  })

  test('a failed read rejects', async () => {
    const d = { showMyCard: jest.fn(async () => Promise.reject(new Error('no answer'))), cardFields: jest.fn() }
    await expect(publicCardNameOf(d, COMMUNITY)).rejects.toThrow('no answer')
  })

  test('two names are the same whatever their case or spacing', () => {
    expect(sameNameKey('  River   Card ')).toBe(sameNameKey('river card'))
    expect(sameNameKey('River Card')).not.toBe(sameNameKey('River Cart'))
  })
})

describe('the name box', () => {
  const write = (publicCardName?: jest.Mock, current?: string): RoomNameWrite & { send: jest.Mock } => ({
    open: true,
    current,
    send: jest.fn(async () => undefined),
    publicCardName,
  })
  const section = (w: RoomNameWrite) =>
    render(
      <BasicAppContext>
        <RoomNameSection write={w} />
      </BasicAppContext>
    )
  const openEditor = async (tree: ReturnType<typeof section>, key = 'RoomNameAdd') => {
    await act(async () => fireEvent.press(tree.getByTestId(id(key))))
  }

  test('the public card name is offered; the tap fills the box, and nothing is sent before the confirm step', async () => {
    const read = jest.fn(async () => 'River Card')
    const w = write(read)
    const tree = section(w)
    // control: reading the card on drawing the box (not on opening the editor) calls it here.
    expect(read).not.toHaveBeenCalled()
    await openEditor(tree)
    expect(tree.getByTestId(id('RoomNameUseCard'))).toHaveTextContent('Rooms.RoomNameUseCard:River Card')
    fireEvent.press(tree.getByTestId(id('RoomNameUseCard')))
    expect(tree.getByTestId(id('RoomNameInput')).props.value).toBe('River Card')
    // The box holds it now: the tap is not offered again.
    expect(tree.queryByTestId(id('RoomNameUseCard'))).toBeNull()
    expect(w.send).not.toHaveBeenCalled()
    fireEvent.press(tree.getByTestId(id('RoomNameContinue')))
    expect(tree.getByTestId(id('RoomNameConfirmName'))).toHaveTextContent('River Card')
    expect(tree.getByTestId(id('RoomNameWhoSees'))).toHaveTextContent('Rooms.RoomNameWhoSeesOpen')
    await act(async () => fireEvent.press(tree.getByTestId(id('RoomNameSend'))))
    expect(w.send).toHaveBeenCalledWith('River Card')
  })

  test('the card is read once, however often the editor opens', async () => {
    const read = jest.fn(async () => 'River Card')
    const tree = section(write(read))
    await openEditor(tree)
    fireEvent.press(tree.getByTestId(id('RoomNameCancel')))
    await openEditor(tree)
    expect(tree.getByTestId(id('RoomNameUseCard'))).toBeTruthy()
    expect(read).toHaveBeenCalledTimes(1)
  })

  test('the box already holding that name, whatever its case or spacing, offers no tap', async () => {
    const tree = section(write(jest.fn(async () => 'River Card')))
    await openEditor(tree)
    fireEvent.changeText(tree.getByTestId(id('RoomNameInput')), ' river  card')
    expect(tree.queryByTestId(id('RoomNameUseCard'))).toBeNull()
    // control: another name in the box, and it is offered again.
    fireEvent.changeText(tree.getByTestId(id('RoomNameInput')), 'River')
    expect(tree.getByTestId(id('RoomNameUseCard'))).toBeTruthy()
  })

  test('renaming offers it too', async () => {
    const tree = section(
      write(
        jest.fn(async () => 'River Card'),
        'River'
      )
    )
    await openEditor(tree, 'RoomNameRename')
    expect(tree.getByTestId(id('RoomNameUseCard'))).toBeTruthy()
  })

  // control: offering the tap whenever a reader is given (not on its answer) draws it in each of these.
  test.each([
    ['no public name', () => jest.fn(async () => undefined)],
    ['a failed read', () => jest.fn(async () => Promise.reject(new Error('no answer')))],
  ])('%s: no tap, and the box works as before', async (_label, reader) => {
    const w = write(reader())
    const tree = section(w)
    await openEditor(tree)
    expect(tree.queryByTestId(id('RoomNameUseCard'))).toBeNull()
    fireEvent.changeText(tree.getByTestId(id('RoomNameInput')), 'River')
    fireEvent.press(tree.getByTestId(id('RoomNameContinue')))
    expect(tree.getByTestId(id('RoomNameConfirmName'))).toHaveTextContent('River')
  })

  test('no reader (no directory): no tap', async () => {
    const tree = section(write(undefined))
    await openEditor(tree)
    expect(tree.queryByTestId(id('RoomNameUseCard'))).toBeNull()
  })
})

describe('useRoomNameWrite', () => {
  afterEach(() => setRoomNameWritingEnabled(false))

  test('hands the card reader to the name box as it is', async () => {
    setRoomNameWritingEnabled(true)
    const s = {
      sendRecord: jest.fn(async () => ({ key: 'k', version: 1 })),
      recordSendingOn: () => true,
      recordFeaturesIn: jest.fn(
        async (): Promise<RecordFeatures> => ({ listed: ['kind', 'memberProfile'], canSeal: true, unresolved: false })
      ),
    } as unknown as RoomsService
    const read = jest.fn(async () => 'River Card')
    const hook = renderHook(() => useRoomNameWrite(s, 'did:webvh:room:a', 'attributed', undefined, undefined, read))
    await waitFor(() => expect(hook.result.current?.publicCardName).toBe(read))
  })
})

describe("another member's sheet", () => {
  const THEM = { did: 'did:webvh:lab:persona:saddle' }
  beforeEach(() => {
    mockPetnames = new Map()
  })
  const sheet = (o: { room?: string; card?: string; mine?: boolean }) =>
    render(
      <BasicAppContext>
        <PetnamesProvider
          names={mockPetnames}
          roomNames={o.room ? new Map([[THEM.did, o.room]]) : undefined}
          directoryNames={o.card ? new Map([[THEM.did, o.card]]) : undefined}
        >
          <RoomIdentitySheet
            identity={THEM}
            communityDid={COMMUNITY}
            mine={o.mine ?? false}
            me={{ name: 'Ada' }}
            onClose={jest.fn()}
            onOpenProfile={jest.fn()}
          />
        </PetnamesProvider>
      </BasicAppContext>
    )

  // control: giving the line the room name (not the card's) shows "Saddle R" twice, and this fails.
  test('shown by their room name, with another name on their card: the card name is said too', () => {
    const tree = sheet({ room: 'Saddle R', card: 'Saddle Q' })
    expect(tree.getByTestId(id('RoomIdentityName'))).toHaveTextContent('Saddle R')
    expect(tree.getByTestId(id('RoomIdentitySource'))).toHaveTextContent('Rooms.RoomNameSource')
    expect(tree.getByTestId(id('RoomIdentityCardName'))).toHaveTextContent('Rooms.RoomNameOnCard:Saddle Q')
  })

  // control: saying the card line whenever both names exist draws it for the same name, and this fails.
  test('the same name on both, whatever its case or spacing: no line', () => {
    expect(sheet({ room: 'saddle  q', card: 'Saddle Q' }).queryByTestId(id('RoomIdentityCardName'))).toBeNull()
  })

  test('only a room name, or only a card: no line', () => {
    expect(sheet({ room: 'Saddle R' }).queryByTestId(id('RoomIdentityCardName'))).toBeNull()
    expect(sheet({ card: 'Saddle Q' }).queryByTestId(id('RoomIdentityCardName'))).toBeNull()
  })

  test("shown by the member's own name for them: no line (the room name is not what they read)", () => {
    mockPetnames = new Map([[THEM.did, 'Neighbour']])
    const tree = sheet({ room: 'Saddle R', card: 'Saddle Q' })
    expect(tree.getByTestId(id('RoomIdentityName'))).toHaveTextContent('Neighbour')
    expect(tree.queryByTestId(id('RoomIdentityCardName'))).toBeNull()
  })

  test("the member's own sheet: no line", () => {
    expect(
      sheet({ room: 'Saddle R', card: 'Saddle Q', mine: true }).queryByTestId(id('RoomIdentityCardName'))
    ).toBeNull()
  })
})
