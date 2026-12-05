/**
 * Steps 7.13 and 7.14's composer views (docs/plans/agent-connect-plan.md §3.6, §3.8, §3.15, D28; canvas frames 31 to
 * 33): the "+" sheet with "Add a file" and "Add my agent", and the mention insert.
 *
 * Built views-first (backlog 3, Section B, Part T2): RoomComposer is drawn here with the props Room passes, from
 * fixtures typed with the seam's own types. The last block draws Room itself, wired to fb's `useRoomAgents` and
 * `useRoomMentionables` (mocked), which it reads only with `isAgentRoomsEnabled()`.
 *
 * The test translation answers the key (`__mocks__/react-i18next.ts`), so the views are checked by key and testID.
 */
import { BottomTabBarHeightContext } from '@react-navigation/bottom-tabs'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { useNavigation as navigationOf } from '@react-navigation/native'
import React from 'react'
import { Modal, Platform } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { Screens, Stacks, TabStacks } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import {
  INBOX_TRIAGE_MENTION,
  NOTES_HELPER_MENTION,
} from '../../connected-agents/__tests__/fixtures/screenStatesComposer'
import type { RoomAgentsSetting, RoomAgentsTier } from '../components/AgentRoomSection'
import ComposerMoreSheet from '../components/ComposerMoreSheet'
import { insertMention, matchingMentions, mentionQuery } from '../components/MentionSuggestions'
import { RoomComposer, type RoomComposerProps } from '../components/RoomComposer'
import { inertFlags, toInertText } from '../inertText'
import { pickRoomFile } from '../pickRoomFile'
import { createSampleRoomsService } from '../sample/sampleRooms'
import type { Note, RoomsService } from '../types'
import { setAgentConnectEnabled } from '../../connected-agents/agentConnectFlag'
import { setAgentRoomsEnabled } from '../../connected-agents/agentRoomsFlag'
import type { AgentRow, RoomAgents, RoomMentionable } from '../../connected-agents/rooms/hooks'
import { ROOM_AGENTS } from '../../connected-agents/__tests__/fixtures/screenStatesRooms'

jest.mock('../pickRoomFile', () => ({ pickRoomFile: jest.fn(async () => undefined) }))
jest.mock('../real/files/tempCopies', () => ({ removeRoomFileCopy: jest.fn(async () => undefined) }))

// For Room, wired (below): the rooms service, the route, and fb's room hooks, which each test sets and counts.
let mockService: RoomsService | undefined
let mockParams: Record<string, string> | undefined
let mockRoomAgents: RoomAgents & { refresh: () => Promise<void> }
let mockMentionables: RoomMentionable[]
// Other members' agents in the room (283.14), as the members tab's Agents section gives them.
let mockMemberAgents: { own: AgentRow[]; others: AgentRow[] } = { own: [], others: [] }
// The member's own names for the room's authors (283.14's people in "@").
let mockPetnames = new Map<string, string>()
jest.mock('../usePetname', () => ({
  ...jest.requireActual('../usePetname'),
  usePetnames: () => mockPetnames,
}))
const mockHookCalls = jest.fn()
jest.mock('../useRoomsService', () => ({ useRoomsService: () => mockService }))
// Each persona as the person sees it (283.9, `usePersonaNames`), as a fake: Ada's work identity by name and community.
jest.mock('../../connected-agents/usePersonaNames', () => {
  const display = (did: string) => (did === 'did:web:ada-at-work' ? { did, name: 'Ada', community: 'Work' } : undefined)
  const names = {
    ready: true,
    failed: false,
    displayOf: display,
    displaysOf: (dids: string[]) => dids.map(display).filter(Boolean),
    vtaOf: () => undefined,
  }
  return { usePersonaNames: () => names }
})
jest.mock('@react-navigation/elements', () => ({ useHeaderHeight: () => 100 }))
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('../../../../__mocks__/@react-navigation/native'),
  useRoute: () => ({ params: mockParams }),
}))
jest.mock('../../connected-agents/rooms/hooks', () => ({
  ...jest.requireActual('../../connected-agents/rooms/hooks'),
  useRoomAgents: (roomId: string) => {
    mockHookCalls('useRoomAgents', roomId)
    return mockRoomAgents
  },
  useRoomMentionables: (roomId: string) => {
    mockHookCalls('useRoomMentionables', roomId)
    return mockMentionables
  },
  useAddAgentToRoom: () => ({ add: jest.fn(async () => 'added') }),
  useMemberListAgents: () => mockMemberAgents,
}))

const id = (key: string) => testIdWithKey(key)
const picker = pickRoomFile as jest.MockedFunction<typeof pickRoomFile>
const MENTIONABLES = [NOTES_HELPER_MENTION, INBOX_TRIAGE_MENTION].map(({ name, handle }) => ({ name, handle }))

const drawComposer = (over: Partial<RoomComposerProps> = {}) => {
  const props: RoomComposerProps = { onSend: jest.fn(() => true), canAttach: true, ...over }
  return { props, tree: render(<BasicAppContext>{<RoomComposer {...props} />}</BasicAppContext>) }
}
const moreSheet = (setting: RoomAgentsSetting = 'yes', tier: RoomAgentsTier = 'open', showAddAgent = true) => ({
  showAddAgent,
  setting,
  tier,
  onAddAgent: jest.fn(),
})
const field = (tree: ReturnType<typeof render>) => tree.getByTestId(id('RoomComposerInput'))
const type = (tree: ReturnType<typeof render>, text: string) => fireEvent.changeText(field(tree), text)

beforeEach(() => picker.mockClear())

describe('with the switches off, or no active agent (no moreSheet, no mentionables)', () => {
  test('"+" picks a file at once, labelled "Attach a file", and opens no sheet', async () => {
    const { tree } = drawComposer()
    const plus = tree.getByTestId(id('RoomComposerAttach'))
    expect(plus.props.accessibilityLabel).toBe('Rooms.FileAttach')
    // control: always open the sheet (the "+"'s onPress set to open it whatever moreSheet is), and this fails.
    await act(async () => fireEvent.press(plus))
    expect(picker).toHaveBeenCalledTimes(1)
    expect(tree.UNSAFE_queryAllByType(Modal)).toHaveLength(0)
    expect(tree.queryByTestId(id('ComposerMoreSheet'))).toBeNull()
  })

  test('an "@" offers nothing: the tree is the one the same text without the "@" draws', () => {
    const drawn = (text: string) => {
      const { tree } = drawComposer()
      type(tree, text)
      expect(tree.queryByTestId(id('MentionSuggestions'))).toBeNull()
      return JSON.stringify(tree.toJSON()).replace(/"value":"[^"]*"/g, '')
    }
    // An "@" changes nothing but the field's value: no list and no other node (the send state is the same for both).
    expect(drawn('hi @no')).toBe(drawn('hi xno'))
    // And with mentionables given, the same "@" does change the tree, so the comparison above can tell.
    const { tree } = drawComposer({ mentionables: MENTIONABLES })
    type(tree, 'hi @no')
    expect(JSON.stringify(tree.toJSON()).replace(/"value":"[^"]*"/g, '')).not.toBe(drawn('hi xno'))
  })
})

describe('with an active agent (moreSheet given)', () => {
  const ios = Platform.OS
  afterEach(() => {
    Platform.OS = ios
  })

  test('"+" opens the sheet, labelled "Add", and "Add a file" still picks a file once the sheet has gone', async () => {
    Platform.OS = 'ios'
    const { tree } = drawComposer({ moreSheet: moreSheet() })
    const plus = tree.getByTestId(id('RoomComposerAttach'))
    expect(plus.props.accessibilityLabel).toBe('ConnectedAgents.ComposerAdd')
    // control: drop the moreSheet branch of the "+" (always pick at once), and this fails.
    await act(async () => fireEvent.press(plus))
    expect(picker).not.toHaveBeenCalled()
    expect(tree.getByTestId(id('ComposerMoreSheet'))).toBeTruthy()

    await act(async () => fireEvent.press(tree.getByTestId(id('ComposerMoreAddFile'))))
    expect(tree.queryByTestId(id('ComposerMoreSheet'))).toBeNull()
    // iOS: the picker waits for the sheet's modal to be dismissed, since nothing is presented over a closing modal.
    expect(picker).not.toHaveBeenCalled()
    await act(async () => tree.UNSAFE_getByType(Modal).props.onDismiss())
    expect(picker).toHaveBeenCalledTimes(1)
  })

  test('on iOS, a row whose sheet went before its dismissal never runs later, and the sheet never comes back unasked', async () => {
    Platform.OS = 'ios'
    const sheet = moreSheet()
    const reply = { kind: 'reply' as const, name: 'Noor Haddad', text: 'Did anyone write it up?', onCancel: jest.fn() }
    const { props, tree } = drawComposer({ moreSheet: sheet })
    const replyStartsAndEnds = () => {
      tree.rerender(<BasicAppContext>{<RoomComposer {...props} context={reply} />}</BasicAppContext>)
      tree.rerender(<BasicAppContext>{<RoomComposer {...props} />}</BasicAppContext>)
    }
    // The sheet open when a reply starts goes with the "+", and does not come back when the reply ends.
    await act(async () => fireEvent.press(tree.getByTestId(id('RoomComposerAttach'))))
    expect(tree.UNSAFE_getByType(Modal).props.visible).toBe(true)
    replyStartsAndEnds()
    // control: drop the effect that closes the sheet when `sheetHere` goes false, and the sheet is back here.
    expect(tree.UNSAFE_getByType(Modal).props.visible).toBe(false)

    // "Add my agent" pressed, then a reply starts before the modal says it is dismissed: the waiting row goes too.
    await act(async () => fireEvent.press(tree.getByTestId(id('RoomComposerAttach'))))
    await act(async () => fireEvent.press(tree.getByTestId(id('ComposerMoreAddAgent'))))
    replyStartsAndEnds()
    await act(async () => tree.UNSAFE_getByType(Modal).props.onDismiss())
    expect(sheet.onAddAgent).not.toHaveBeenCalled()

    // Opened again and closed with nothing chosen: the dismissal runs nothing.
    await act(async () => fireEvent.press(tree.getByTestId(id('RoomComposerAttach'))))
    await act(async () => fireEvent.press(tree.getByTestId(id('ComposerMoreBackdrop'))))
    await act(async () => tree.UNSAFE_getByType(Modal).props.onDismiss())
    expect(sheet.onAddAgent).not.toHaveBeenCalled()
    expect(picker).not.toHaveBeenCalled()
  })

  test('on iOS, "Add my agent" starts the add flow once the sheet has been dismissed, and once only', async () => {
    Platform.OS = 'ios'
    const sheet = moreSheet()
    const { tree } = drawComposer({ moreSheet: sheet })
    await act(async () => fireEvent.press(tree.getByTestId(id('RoomComposerAttach'))))
    await act(async () => fireEvent.press(tree.getByTestId(id('ComposerMoreAddAgent'))))
    expect(sheet.onAddAgent).not.toHaveBeenCalled()
    // control: run the row's action before the dismissal on iOS too (closeMoreThen calling next() at once), and this fails.
    await act(async () => tree.UNSAFE_getByType(Modal).props.onDismiss())
    await act(async () => tree.UNSAFE_getByType(Modal).props.onDismiss())
    expect(sheet.onAddAgent).toHaveBeenCalledTimes(1)
  })

  test('on Android, "Add a file" picks at once as the sheet closes', async () => {
    Platform.OS = 'android'
    const { tree } = drawComposer({ moreSheet: moreSheet() })
    await act(async () => fireEvent.press(tree.getByTestId(id('RoomComposerAttach'))))
    await act(async () => fireEvent.press(tree.getByTestId(id('ComposerMoreAddFile'))))
    expect(picker).toHaveBeenCalledTimes(1)
  })

  test('"Add my agent" closes the sheet and starts the add flow; the backdrop closes it with nothing done', async () => {
    Platform.OS = 'android'
    const sheet = moreSheet()
    const { tree } = drawComposer({ moreSheet: sheet })
    await act(async () => fireEvent.press(tree.getByTestId(id('RoomComposerAttach'))))
    await act(async () => fireEvent.press(tree.getByTestId(id('ComposerMoreBackdrop'))))
    expect(tree.queryByTestId(id('ComposerMoreSheet'))).toBeNull()
    expect(sheet.onAddAgent).not.toHaveBeenCalled()
    expect(picker).not.toHaveBeenCalled()

    await act(async () => fireEvent.press(tree.getByTestId(id('RoomComposerAttach'))))
    await act(async () => fireEvent.press(tree.getByTestId(id('ComposerMoreAddAgent'))))
    expect(tree.queryByTestId(id('ComposerMoreSheet'))).toBeNull()
    expect(sheet.onAddAgent).toHaveBeenCalledTimes(1)
  })

  test('a thread\'s composer (a reply under way) has no "+", with the sheet given or not', () => {
    const reply = { kind: 'reply' as const, name: 'Noor Haddad', text: 'Did anyone write it up?', onCancel: jest.fn() }
    expect(
      drawComposer({ context: reply, moreSheet: moreSheet() }).tree.queryByTestId(id('RoomComposerAttach'))
    ).toBeNull()
    expect(drawComposer({ context: reply }).tree.queryByTestId(id('RoomComposerAttach'))).toBeNull()
  })
})

describe('ComposerMoreSheet', () => {
  const drawSheet = (setting: RoomAgentsSetting, tier: RoomAgentsTier, showAddAgent = true) => {
    const props = { showAddAgent, setting, tier, onAddFile: jest.fn(), onAddAgent: jest.fn(), onClose: jest.fn() }
    return { props, tree: render(<BasicAppContext>{<ComposerMoreSheet {...props} />}</BasicAppContext>) }
  }

  test('"Add a file" then "Add my agent", both enabled when the community said yes in an open room', () => {
    const { props, tree } = drawSheet('yes', 'open')
    expect(tree.getByText('ConnectedAgents.AddAFile')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.AddMyAgent')).toBeTruthy()
    expect(tree.queryByTestId(id('ComposerMoreSetting'))).toBeNull()
    fireEvent.press(tree.getByTestId(id('ComposerMoreAddAgent')))
    expect(props.onAddAgent).toHaveBeenCalledTimes(1)
    fireEvent.press(tree.getByTestId(id('ComposerMoreAddFile')))
    expect(props.onAddFile).toHaveBeenCalledTimes(1)
  })

  test('"Add my agent" is absent when every agent is already in the room (showAddAgent false)', () => {
    const { tree } = drawSheet('yes', 'open', false)
    // control: draw the row whatever showAddAgent says, and this fails.
    expect(tree.queryByTestId(id('ComposerMoreAddAgent'))).toBeNull()
    expect(tree.getByTestId(id('ComposerMoreAddFile'))).toBeTruthy()
  })

  test.each([
    ['no', 'ConnectedAgents.CommunityNo'],
    // 283.11: a member who is not a curator or admin is told only they can (Alberto: curators may add).
    ['notStated', 'Rooms.OnlyCuratorsAddAgents'],
  ] as const)(
    'with the setting %s, "Add my agent" is disabled with its line, and pressing it calls nothing',
    (setting, line) => {
      const { props, tree } = drawSheet(setting, 'open')
      const row = tree.getByTestId(id('ComposerMoreAddAgent'))
      expect(row.props.accessibilityState).toEqual({ disabled: true })
      expect(tree.getByTestId(id('ComposerMoreSetting')).props.children).toBe(line)
      fireEvent.press(row)
      expect(props.onAddAgent).not.toHaveBeenCalled()
    }
  )

  test('in an attributed room, "Add my agent" is disabled with AgentsNotInAttributed, even with the setting yes', () => {
    for (const setting of ['yes', 'no', 'notStated'] as const) {
      const { props, tree } = drawSheet(setting, 'attributed')
      const row = tree.getByTestId(id('ComposerMoreAddAgent'))
      expect(row.props.accessibilityState).toEqual({ disabled: true })
      // control: drop the tier check in addAgentOffReason, and the 'yes' case fails (no line, row enabled).
      expect(tree.getByTestId(id('ComposerMoreSetting')).props.children).toBe('ConnectedAgents.AgentsNotInAttributed')
      fireEvent.press(row)
      expect(props.onAddAgent).not.toHaveBeenCalled()
      tree.unmount()
    }
  })
})

// 283.7: agents, but none of this room's persona; ruling 4 keeps them out, and the sheet now says why, with the way on.
describe('ComposerMoreSheet: agents of another persona', () => {
  const ELSEWHERE = { personaNames: ['Ada at home'], agents: 1, current: 'Ada at work', canConnect: true }
  const draw = (over: Record<string, unknown> = {}) => {
    const props = {
      showAddAgent: false,
      setting: 'yes' as const,
      tier: 'open' as const,
      onAddFile: jest.fn(),
      onAddAgent: jest.fn(),
      onClose: jest.fn(),
      elsewhere: ELSEWHERE,
      onConnectAgent: jest.fn(),
      ...over,
    }
    return { props, tree: render(<BasicAppContext>{<ComposerMoreSheet {...props} />}</BasicAppContext>) }
  }

  test('one other persona: the line naming it, and "Connect an agent for <this persona>" connects', () => {
    const { props, tree } = draw()
    expect(tree.getByText('Rooms.AgentsBelongToElsewhere')).toBeTruthy()
    expect(tree.getByText('Rooms.ConnectAgentFor')).toBeTruthy()
    fireEvent.press(tree.getByTestId(id('AgentsElsewhereConnect')))
    expect(props.onConnectAgent).toHaveBeenCalledTimes(1)
    // "Add a file" is still there.
    expect(tree.getByTestId(id('ComposerMoreAddFile'))).toBeTruthy()
  })

  test('several other personas, or one with no name: "other names", never one picked to name', () => {
    for (const personaNames of [['Ada at home', 'Ada at college'], ['']]) {
      const { tree } = draw({ elsewhere: { ...ELSEWHERE, personaNames } })
      expect(tree.getByText('Rooms.AgentsBelongToOthersElsewhere')).toBeTruthy()
      expect(tree.queryByText('Rooms.AgentsBelongToElsewhere')).toBeNull()
      tree.unmount()
    }
  })

  // #1437's review: a way on that leads to an add that is off is no way on.
  test('where an agent could not be added anyway: the line alone, with no "Connect an agent for"', () => {
    const { tree } = draw({ elsewhere: { ...ELSEWHERE, canConnect: false } })
    expect(tree.getByTestId(id('AgentsElsewhere'))).toBeTruthy()
    expect(tree.queryByTestId(id('AgentsElsewhereConnect'))).toBeNull()
  })

  test('CONTROL: with an agent to add here, "Add my agent" and no such line', () => {
    const { tree } = draw({ showAddAgent: true })
    expect(tree.getByTestId(id('ComposerMoreAddAgent'))).toBeTruthy()
    expect(tree.queryByTestId(id('AgentsElsewhere'))).toBeNull()
  })
})

// 283.7: an empty band between the composer and the tab bar. Inside a tab navigator the tab bar already stands over the
// home indicator, so the room takes no bottom safe-area edge there; outside one it keeps it.
describe("the room's bottom edge", () => {
  const roomEdgesDrawn = async (tabBarHeight?: number) => {
    mockService = createSampleRoomsService()
    mockParams = { roomId: 'did:webvh:sample:planning' }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Room = require('../screens/Room').default as React.FC
    const room = <Room />
    const tree = render(
      <BasicAppContext>
        {tabBarHeight === undefined ? (
          room
        ) : (
          <BottomTabBarHeightContext.Provider value={tabBarHeight}>{room}</BottomTabBarHeightContext.Provider>
        )}
      </BasicAppContext>
    )
    await waitFor(() => tree.getByTestId(id('RoomComposerAttach')))
    return tree.UNSAFE_getAllByType(SafeAreaView).find((v) => v.props.testID === id('RoomScreen'))?.props.edges
  }

  test('inside a tab navigator: left and right only, no band over the tab bar', async () => {
    expect(await roomEdgesDrawn(83)).toEqual(['left', 'right'])
  })

  test('CONTROL: outside one (no tab bar under it): the bottom edge, as before', async () => {
    expect(await roomEdgesDrawn()).toEqual(['left', 'right', 'bottom'])
  })
})

describe('the mention insert (mentionables given)', () => {
  test('"@no" and a pick give "@notes-helper-7f3k " in the field, never the bare name', () => {
    const onTextChange = jest.fn()
    const { tree } = drawComposer({ mentionables: MENTIONABLES, onTextChange })
    type(tree, '@no')
    const rows = tree.getAllByTestId(id('MentionSuggestionRow'))
    // "no" is in Notes helper's name and handle, and in neither of Inbox triage's.
    expect(rows).toHaveLength(1)
    expect(tree.getByText('@notes-helper-7f3k')).toBeTruthy()
    expect(tree.getByText('Rooms.AgentBadge')).toBeTruthy()
    fireEvent.press(rows[0])
    // control: pick the name instead of the handle (MentionSuggestions' onPick(item.name)), and this fails.
    expect(field(tree).props.value).toBe('@notes-helper-7f3k ')
    expect(field(tree).props.value).not.toContain('Notes helper')
    // The inserted text is part of the draft.
    expect(onTextChange).toHaveBeenLastCalledWith('@notes-helper-7f3k ')
    // The space ends the mention: the list is gone.
    expect(tree.queryByTestId(id('MentionSuggestions'))).toBeNull()
  })

  test('a second "@" in the same text works, and leaves the first mention and the words around it alone', () => {
    const { tree } = drawComposer({ mentionables: MENTIONABLES })
    type(tree, '@notes-helper-7f3k summarise, then ask @In')
    const rows = tree.getAllByTestId(id('MentionSuggestionRow'))
    expect(rows).toHaveLength(1)
    fireEvent.press(rows[0])
    expect(field(tree).props.value).toBe('@notes-helper-7f3k summarise, then ask @inbox-triage-2qa9 ')
  })

  test("the body sent is the field's text unchanged, so fb sees exactly the handle", async () => {
    const onSend = jest.fn(() => true)
    const { tree } = drawComposer({ mentionables: MENTIONABLES, onSend })
    type(tree, 'please @no')
    fireEvent.press(tree.getAllByTestId(id('MentionSuggestionRow'))[0])
    // Sent straight after the pick: the inserted text itself, as the field holds it.
    await act(async () => fireEvent.press(tree.getByTestId(id('RoomComposerSend'))))
    expect(onSend).toHaveBeenCalledWith('please @notes-helper-7f3k ', undefined)
  })

  test("in an edit, a pick changes the edit's words and leaves the kept draft alone", () => {
    const onTextChange = jest.fn()
    const edit = { kind: 'edit' as const, text: 'ask @no', onCancel: jest.fn() }
    const { tree } = drawComposer({ mentionables: MENTIONABLES, onTextChange, context: edit, draft: 'Half a post' })
    fireEvent.press(tree.getAllByTestId(id('MentionSuggestionRow'))[0])
    expect(field(tree).props.value).toBe('ask @notes-helper-7f3k ')
    expect(onTextChange).not.toHaveBeenCalled()
  })

  test('nothing is offered for an "@" inside a word, after a space, or when no agent matches', () => {
    const { tree } = drawComposer({ mentionables: MENTIONABLES })
    type(tree, 'ada@no')
    expect(tree.queryByTestId(id('MentionSuggestions'))).toBeNull()
    type(tree, '@no ')
    expect(tree.queryByTestId(id('MentionSuggestions'))).toBeNull()
    type(tree, '@zz')
    expect(tree.queryByTestId(id('MentionSuggestions'))).toBeNull()
    // A bare "@" lists every agent in the room.
    type(tree, 'hi @')
    expect(tree.getAllByTestId(id('MentionSuggestionRow'))).toHaveLength(2)
  })

  test('the helpers: the typed word, the filter on the name and the handle, and the insert', () => {
    expect(mentionQuery('@no')).toBe('no')
    expect(mentionQuery('hi @')).toBe('')
    expect(mentionQuery('hi\n@Ab')).toBe('Ab')
    expect(mentionQuery('a@b')).toBeUndefined()
    expect(mentionQuery('@no ')).toBeUndefined()
    expect(mentionQuery('')).toBeUndefined()
    expect(matchingMentions(MENTIONABLES, 'TRIAGE').map((m) => m.handle)).toEqual(['inbox-triage-2qa9'])
    expect(matchingMentions(MENTIONABLES, '7f3k').map((m) => m.handle)).toEqual(['notes-helper-7f3k'])
    expect(insertMention('ask @no', 'notes-helper-7f3k')).toBe('ask @notes-helper-7f3k ')
    expect(insertMention('ask\n@', 'notes-helper-7f3k')).toBe('ask\n@notes-helper-7f3k ')
  })
})

// 283.14 (Alberto: "Agents and people"): people this phone has a name for are offered too, as plain "@<name>" text.
describe('people in the mention insert (mentionPeople given)', () => {
  const PEOPLE = [{ name: 'Ada Lovelace' }, { name: 'Grace' }]
  test('"@" offers the people with no "AI agent" mark or handle, read aloud by name; a pick puts "@<name> "', () => {
    const { tree } = drawComposer({ mentionPeople: PEOPLE })
    type(tree, 'hi @ad')
    const rows = tree.getAllByTestId(id('MentionSuggestionRow'))
    expect(rows).toHaveLength(1)
    expect(rows[0].props.accessibilityLabel).toBe('Ada Lovelace')
    expect(rows[0]).not.toHaveTextContent(/Rooms\.AgentBadge|@/)
    fireEvent.press(rows[0])
    // control: picking `item.handle` alone (undefined for a person) leaves "@ad" or inserts "@undefined", and fails this.
    expect(field(tree).props.value).toBe('hi @Ada Lovelace ')
  })

  test('with agents too: both kinds, agents first, and the typed text filters them all', () => {
    const { tree } = drawComposer({ mentionables: MENTIONABLES, mentionPeople: PEOPLE })
    type(tree, 'hi @')
    expect(tree.getAllByTestId(id('MentionSuggestionRow')).map((r) => r.props.accessibilityLabel)).toEqual([
      expect.stringMatching(/^Notes helper, Rooms\.AgentBadge, @notes-helper-7f3k$/),
      expect.stringMatching(/, Rooms\.AgentBadge, @inbox-triage-2qa9$/),
      'Ada Lovelace',
      'Grace',
    ])
    type(tree, 'hi @gr')
    expect(tree.getAllByTestId(id('MentionSuggestionRow')).map((r) => r.props.accessibilityLabel)).toEqual(['Grace'])
  })
})

describe("Room, wired to fb's room hooks", () => {
  const ROOM = 'did:webvh:sample:planning'
  const AGENT_MENTIONS: RoomMentionable[] = [{ ...NOTES_HELPER_MENTION, agentDid: 'did:key:z6MkNotesHelper7f3k' }]
  const ios = Platform.OS
  beforeEach(() => {
    mockRoomAgents = { ...ROOM_AGENTS, refresh: jest.fn(async () => undefined) }
    mockMentionables = AGENT_MENTIONS
    mockMemberAgents = { own: [], others: [] }
    mockPetnames = new Map()
    mockHookCalls.mockClear()
    mockService = createSampleRoomsService()
    mockParams = { roomId: ROOM }
  })
  afterEach(() => {
    Platform.OS = ios
    setAgentRoomsEnabled(false)
    setAgentConnectEnabled(false)
  })
  const openRoom = async (connect = true, rooms = true) => {
    setAgentConnectEnabled(connect)
    setAgentRoomsEnabled(rooms)
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Room = require('../screens/Room').default as React.FC
    const tree = render(
      <BasicAppContext>
        <Room />
      </BasicAppContext>
    )
    await waitFor(() => tree.getByTestId(id('RoomComposerAttach')))
    return tree
  }

  test.each([
    [false, false],
    [true, false],
    [false, true],
  ])(
    'switches off (connect %s, rooms %s): "+" picks a file at once, labelled "Attach a file", and the composer reads no hook',
    async (connect, rooms) => {
      // The hooks answer an active agent here, so only Room's own gate keeps the sheet away.
      const tree = await openRoom(connect, rooms)
      const plus = tree.getByTestId(id('RoomComposerAttach'))
      // control: mount AgentRoomComposer whatever isAgentRoomsEnabled() says (Room's Composer), and this fails.
      expect(plus.props.accessibilityLabel).toBe('Rooms.FileAttach')
      await act(async () => fireEvent.press(plus))
      expect(picker).toHaveBeenCalledTimes(1)
      expect(tree.queryByTestId(id('ComposerMoreSheet'))).toBeNull()
      // The composer's hook does not run. (fb's useRoomSend reads useRoomMentionables for the `mentions` it sends, and
      // that hook answers empty itself with the switch off: hooks.ts, not this screen's gate.)
      expect(mockHookCalls).not.toHaveBeenCalledWith('useRoomAgents', expect.anything())
      type(tree, 'hi @no')
      expect(tree.queryByTestId(id('MentionSuggestions'))).toBeNull()
    }
  )

  // 283.7: Alberto's case. His agent belongs to another persona, so none is addable or in the room, and "+" picked a
  // file with nothing saying why.
  test('agents only of another persona: "+" opens the sheet, which says why, and its action opens Connect an agent for this persona', async () => {
    Platform.OS = 'android'
    mockRoomAgents = {
      ...mockRoomAgents,
      inRoom: [],
      addable: [],
      personaDid: 'did:web:ada-at-work',
      elsewhere: { personaNames: ['Ada at home'], agents: 1 },
      canPost: true,
    }
    mockMentionables = []
    const tree = await openRoom()
    const navigate = (navigationOf() as unknown as { navigate: jest.Mock }).navigate
    navigate.mockClear()
    const plus = tree.getByTestId(id('RoomComposerAttach'))
    expect(plus.props.accessibilityLabel).toBe('ConnectedAgents.ComposerAdd')
    await act(async () => fireEvent.press(plus))
    expect(picker).not.toHaveBeenCalled()
    expect(tree.getByTestId(id('AgentsElsewhere'))).toBeTruthy()
    expect(tree.queryByTestId(id('ComposerMoreAddAgent'))).toBeNull()
    await act(async () => fireEvent.press(tree.getByTestId(id('AgentsElsewhereConnect'))))
    expect(navigate).toHaveBeenCalledWith(Stacks.TabStack, {
      screen: TabStacks.MyAgentStack,
      params: { screen: Screens.ConnectAgent, params: { actingAs: 'did:web:ada-at-work' }, initial: false },
    })
  })

  test('with no active agent here (none addable, none in the room), "+" still picks a file at once', async () => {
    mockRoomAgents = { ...mockRoomAgents, inRoom: [], addable: [] }
    mockMentionables = []
    const tree = await openRoom()
    const plus = tree.getByTestId(id('RoomComposerAttach'))
    expect(plus.props.accessibilityLabel).toBe('Rooms.FileAttach')
    await act(async () => fireEvent.press(plus))
    expect(picker).toHaveBeenCalledTimes(1)
    expect(mockHookCalls).toHaveBeenCalledWith('useRoomAgents', ROOM)
  })

  test('with only an expired or revoking agent in the room (none addable, none active), "+" picks a file at once', async () => {
    // §7.13: "the "+" picks a file at once when the owner has no `active` agent". An expired or revoking agent is in
    // `inRoom` (IN_ROOM_STATES) but never in `useRoomMentionables`, which lists active agents only.
    mockRoomAgents = { ...mockRoomAgents, addable: [] }
    mockMentionables = []
    expect(mockRoomAgents.inRoom.length).toBeGreaterThan(0)
    const tree = await openRoom()
    const plus = tree.getByTestId(id('RoomComposerAttach'))
    expect(plus.props.accessibilityLabel).toBe('Rooms.FileAttach')
    await act(async () => fireEvent.press(plus))
    expect(picker).toHaveBeenCalledTimes(1)
    expect(tree.queryByTestId(id('ComposerMoreSheet'))).toBeNull()
  })

  test('control: the same room with that agent active opens the sheet', async () => {
    mockRoomAgents = { ...mockRoomAgents, addable: [] }
    const tree = await openRoom()
    expect(tree.getByTestId(id('RoomComposerAttach')).props.accessibilityLabel).toBe('ConnectedAgents.ComposerAdd')
    await act(async () => fireEvent.press(tree.getByTestId(id('RoomComposerAttach'))))
    expect(picker).not.toHaveBeenCalled()
    expect(tree.getByTestId(id('ComposerMoreSheet'))).toBeTruthy()
  })

  test('a room the hook does not offer: no sheet and no mentions, even with agents', async () => {
    mockRoomAgents = { ...mockRoomAgents, offered: false }
    const tree = await openRoom()
    expect(tree.getByTestId(id('RoomComposerAttach')).props.accessibilityLabel).toBe('Rooms.FileAttach')
    type(tree, 'hi @no')
    expect(tree.queryByTestId(id('MentionSuggestions'))).toBeNull()
  })

  test('with an active agent, "+" is "Add" and opens the sheet; "Add my agent" starts the add flow', async () => {
    Platform.OS = 'android'
    const tree = await openRoom()
    const plus = tree.getByTestId(id('RoomComposerAttach'))
    expect(plus.props.accessibilityLabel).toBe('ConnectedAgents.ComposerAdd')
    await act(async () => fireEvent.press(plus))
    expect(picker).not.toHaveBeenCalled()
    expect(tree.getByTestId(id('ComposerMoreAddAgent'))).toBeTruthy()
    await act(async () => fireEvent.press(tree.getByTestId(id('ComposerMoreAddAgent'))))
    // One agent addable (ROOM_AGENTS): the picker is skipped, and T1's add sheet opens on it.
    await waitFor(() => tree.getByTestId(id('AgentRoomSheet')))
    expect(tree.queryByTestId(id('AgentPickerSheet'))).toBeNull()
  })

  test('every agent already in the room: the sheet opens with "Add a file" and no "Add my agent"', async () => {
    mockRoomAgents = { ...mockRoomAgents, addable: [] }
    const tree = await openRoom()
    await act(async () => fireEvent.press(tree.getByTestId(id('RoomComposerAttach'))))
    expect(tree.getByTestId(id('ComposerMoreAddFile'))).toBeTruthy()
    expect(tree.queryByTestId(id('ComposerMoreAddAgent'))).toBeNull()
  })

  test.each([
    ['no', 'open', 'ConnectedAgents.CommunityNo'],
    ['notStated', 'open', 'Rooms.OnlyCuratorsAddAgents'],
    ['yes', 'attributed', 'ConnectedAgents.AgentsNotInAttributed'],
  ] as const)('setting %s in an %s room: "Add my agent" is disabled with its line', async (setting, tier, line) => {
    mockRoomAgents = { ...mockRoomAgents, setting, tier }
    const tree = await openRoom()
    await act(async () => fireEvent.press(tree.getByTestId(id('RoomComposerAttach'))))
    expect(tree.getByTestId(id('ComposerMoreAddAgent')).props.accessibilityState).toMatchObject({ disabled: true })
    expect(tree.getByTestId(id('ComposerMoreSetting')).props.children).toBe(line)
  })

  // Review of #1467 (Brendan's side, IN-1228): Room.tsx passes the role from useRoomAgents on to the "+" sheet. The
  // plain member's line, Rooms.OnlyCuratorsAddAgents with the row disabled, is the row above.
  test.each([
    ['curator', 'Rooms.CuratorMayAddAgent'],
    ['admin', 'Rooms.AdminMayAddAgent'],
  ] as const)('a %s, where the community has not said: "Add my agent" is on, with its line', async (role, line) => {
    mockRoomAgents = { ...mockRoomAgents, setting: 'notStated', tier: 'open', role }
    const tree = await openRoom()
    await act(async () => fireEvent.press(tree.getByTestId(id('RoomComposerAttach'))))
    expect(tree.getByTestId(id('ComposerMoreAddAgent')).props.accessibilityState).not.toMatchObject({ disabled: true })
    expect(tree.getByTestId(id('ComposerMoreSetting')).props.children).toBe(line)
  })

  // 283.14: Alberto's second phone. The agent in the room was another member's, so "@" offered nothing at all.
  // control: listing only useRoomMentionables (the own agents) as before fails both.
  test("another member's agent with a known handle is offered, even where the room isn't offered for adding", async () => {
    mockRoomAgents = { ...mockRoomAgents, offered: false }
    mockMemberAgents = {
      own: [],
      others: [
        { did: 'did:key:z6MkTheirs', name: 'Their helper', handle: 'their-helper-9x2b', owner: 'River' },
        { did: 'did:key:z6MkNoHandle', name: 'Unnamed', handle: '', owner: 'River' },
      ],
    }
    const tree = await openRoom()
    type(tree, 'hi @')
    // Their agent only: the room's own agents need the room offered, and one with no handle has nothing to insert.
    expect(tree.getAllByTestId(id('MentionSuggestionRow')).map((r) => r.props.accessibilityLabel)).toEqual([
      'Their helper, Rooms.AgentBadge, @their-helper-9x2b',
    ])
    await act(async () => fireEvent.press(tree.getAllByTestId(id('MentionSuggestionRow'))[0]))
    expect(field(tree).props.value).toBe('hi @their-helper-9x2b ')
  })

  test('an author this phone has a name for is offered as a person; one known only as "Member …" is not', async () => {
    mockPetnames = new Map([['did:peer:2.sample-river', 'River Q']])
    const tree = await openRoom()
    await waitFor(() => {
      type(tree, 'hi @riv')
      expect(tree.getAllByTestId(id('MentionSuggestionRow')).map((r) => r.props.accessibilityLabel)).toEqual([
        'River Q',
      ])
    })
    type(tree, 'hi @glass')
    expect(tree.queryByTestId(id('MentionSuggestions'))).toBeNull()
  })

  // People the room's listing names who are not in the posts drawn: eleven newer messages of the member's own fill the
  // first page, so a reaction and a note further up are listed but never drawn.
  describe('people beyond the posts drawn', () => {
    const PINE = 'did:peer:2.sample-pine'
    const NAMELESS = 'did:peer:2.sample-nameless'
    const RIVER = 'did:peer:2.sample-river'
    const listedRoom = async () => {
      const service = mockService as RoomsService
      const me = (await service.getRoom(ROOM)).actingAs
      const at = (n: number) => `2026-10-2${Math.floor(n / 10)}T1${n % 10}:00:00Z`
      const written: (Pick<Note, 'key' | 'version' | 'author' | 'body'> & Partial<Note>)[] = [
        // Oldest first: a message with no name the phone knows, a note, a reaction to that message.
        { key: 'x1', version: 1, author: { did: NAMELESS }, body: toInertText('Hello') },
        { key: 'x2', version: 2, author: { did: PINE }, title: toInertText('Minutes'), body: toInertText('Notes') },
        {
          key: 'x3',
          version: 3,
          author: { did: RIVER },
          kind: 'reaction',
          inReplyTo: { key: 'x1' },
          body: toInertText('👍'),
        },
        ...Array.from({ length: 11 }, (_, i) => ({
          key: `me${i}`,
          version: 4 + i,
          author: me,
          body: toInertText(`Mine ${i}`),
        })),
      ]
      const notes: Note[] = written.map((n, i) => ({
        status: 'active' as const,
        pinned: false,
        updatedAt: at(i),
        flags: inertFlags(n.body),
        check: { verdict: 'consistent' as const, detail: 'test' },
        ...n,
      }))
      jest
        .spyOn(service, 'listNotes')
        .mockImplementation(async (_roomId, { sinceVersion = 0, beforeVersion } = {}) => ({
          notes: notes
            .filter((n) => n.version > sinceVersion && (beforeVersion === undefined || n.version < beforeVersion))
            .map(({ body: _b, flags: _f, check: _c, kind: _k, inReplyTo: _r, ...summary }) => summary)
            .reverse(),
          complete: true,
          check: { verdict: 'consistent', detail: 'test' },
        }))
      const read = jest.spyOn(service, 'readNote').mockImplementation(async (_roomId, key) => {
        const note = notes.find((n) => n.key === key)
        if (!note) throw new Error(`no note ${key}`)
        return note
      })
      return read
    }

    beforeEach(() => {
      // No agent in "@": only people.
      mockRoomAgents = { ...mockRoomAgents, offered: false }
      mockMentionables = []
    })

    // control: building the people from the posts drawn alone (as before) leaves both out, and this fails.
    test('a member who only reacted, and one who only wrote a note, are offered by the names the phone has', async () => {
      const read = await listedRoom()
      mockPetnames = new Map([
        [RIVER, 'River Q'],
        [PINE, 'Pine W'],
      ])
      const tree = await openRoom()
      await waitFor(() => expect(tree.getByText('Mine 10')).toBeTruthy())
      // Neither record was read: they are only listed.
      expect(read.mock.calls.map(([, key]) => key)).not.toEqual(expect.arrayContaining(['x2', 'x3']))
      await waitFor(() => {
        type(tree, 'hi @')
        expect(tree.getAllByTestId(id('MentionSuggestionRow')).map((r) => r.props.accessibilityLabel)).toEqual([
          'River Q',
          'Pine W',
        ])
      })
    })

    test('control: with no name the phone knows for anyone, "@" offers no one', async () => {
      await listedRoom()
      const tree = await openRoom()
      await waitFor(() => expect(tree.getByText('Mine 10')).toBeTruthy())
      type(tree, 'hi @')
      expect(tree.queryByTestId(id('MentionSuggestions'))).toBeNull()
    })
  })

  test('"@no" offers the agents useRoomMentionables gives, and a pick puts the whole handle in the field', async () => {
    const tree = await openRoom()
    type(tree, 'ask @no')
    expect(mockHookCalls).toHaveBeenCalledWith('useRoomMentionables', ROOM)
    await act(async () => fireEvent.press(tree.getAllByTestId(id('MentionSuggestionRow'))[0]))
    expect(field(tree).props.value).toBe('ask @notes-helper-7f3k ')
  })
})
