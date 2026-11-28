/**
 * Steps 7.13 and 7.14's composer views (docs/plans/agent-connect-plan.md §3.6, §3.8, §3.15, D28; canvas frames 31 to
 * 33): the "+" sheet with "Add a file" and "Add my agent", and the mention insert.
 *
 * Built views-first (backlog 3, Section B, Part T2): fb's `useRoomAgents` and `useRoomMentionables` have not merged, so
 * RoomComposer is drawn here with the props Room will pass, from fixtures typed with the seam's own types, with no
 * hook, fake or container. Room passing them, only with `isAgentRoomsEnabled()`, comes with that container.
 *
 * The test translation answers the key (`__mocks__/react-i18next.ts`), so the views are checked by key and testID.
 */
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { Modal, Platform } from 'react-native'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import {
  INBOX_TRIAGE_MENTION,
  NOTES_HELPER_MENTION,
} from '../../connected-agents/__tests__/fixtures/screenStatesComposer'
import type { RoomAgentsSetting, RoomAgentsTier } from '../components/AgentRoomSection'
import ComposerMoreSheet from '../components/ComposerMoreSheet'
import { insertMention, matchingMentions, mentionQuery } from '../components/MentionSuggestions'
import { RoomComposer, type RoomComposerProps } from '../components/RoomComposer'
import { pickRoomFile } from '../pickRoomFile'

jest.mock('../pickRoomFile', () => ({ pickRoomFile: jest.fn(async () => undefined) }))
jest.mock('../real/files/tempCopies', () => ({ removeRoomFileCopy: jest.fn(async () => undefined) }))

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
    ['notStated', 'ConnectedAgents.CommunityNotStated'],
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
