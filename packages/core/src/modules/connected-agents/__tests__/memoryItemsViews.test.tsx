/**
 * A memory's screen, read only, and the "Add to my profile?" sheet (plan §3.19, §6; step 7.31 part 2). The test
 * translation answers the key (`__mocks__/react-i18next.ts`), so the views are checked by key and testID.
 *
 * - The memory: its items' words, "Nothing saved here yet." when empty, "Couldn't load what's saved here. Try again."
 *   with "Try again" when it failed, and "Add to my profile" only where the caller offers it, never on an
 *   `archive/` or `credential/` key.
 * - The sheet: the field starts with the item's words and can be changed; nothing is sent before "Add"; "Add" sends
 *   the words as changed; "Don't add" sends nothing; over the limit "Add" is off and the sheet says it is too long;
 *   and each answer has its own line.
 */
import { act, fireEvent, render, within } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import { type HcpAddMemoryResult, HCP_MEMORY_MAX_CHARS } from '../hcp/newMemory'
import { MEMORY_VALUE_MAX_BYTES, type MemoryItemView } from '../memoryItems'
import AddToProfileSheet, { addToProfileOutcome } from '../screens/AddToProfileSheet'
import { MemoryItemDeleteSheet, MemoryItemEditSheet, memoryItemSaveOutcome } from '../screens/MemoryItemSheets'
import MemoryItemsView from '../screens/MemoryItemsView'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const id = (key: string) => testIdWithKey(key)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)

const DIET: MemoryItemView = {
  key: 'user/diet',
  title: 'Diet',
  text: 'Vegetarian since 2019',
  record: true,
  profileText: 'Vegetarian since 2019',
}
const NOTE: MemoryItemView = { key: 'user/note-abcdefghij', text: 'I prefer mornings.' }
const FEEDBACK: MemoryItemView = {
  key: 'feedback/terse-replies',
  title: 'Terse replies',
  text: 'Keep replies short.',
  record: true,
  profileText: 'Keep replies short.',
}
const PROJECT: MemoryItemView = {
  key: 'project/launch',
  title: 'Launch',
  text: 'Ships in spring.',
  record: true,
  profileText: 'Ships in spring.',
}
const PLAIN: MemoryItemView = { key: 'note-abcdefghij', text: 'Plain words someone saved.' }
const CREDENTIAL: MemoryItemView = { key: 'credential/urn%3Auuid%3A1', text: '{"vc":"…"}' }
const ARCHIVE: MemoryItemView = { key: 'archive/user/diet/v1', text: 'An old copy' }

describe('MemoryItemsView', () => {
  it("draws each item's words, a record's name above its description", () => {
    const view = show(<MemoryItemsView items={[DIET, NOTE]} />)
    expect(view.getAllByTestId(id('MemoryItemRow'))).toHaveLength(2)
    expect(view.getByText('Diet')).toBeTruthy()
    expect(view.getByText('Vegetarian since 2019')).toBeTruthy()
    expect(view.getByText('I prefer mornings.')).toBeTruthy()
  })

  it('an empty memory says "Nothing saved here yet."', () => {
    const view = show(<MemoryItemsView items={[]} />)
    expect(view.getByTestId(id('MemoryItemsEmpty'))).toBeTruthy()
    expect(view.getByText('ConnectedAgents.SlotEmpty')).toBeTruthy()
    expect(view.queryByText('ConnectedAgents.SlotItemsFailed')).toBeNull()
  })

  it('a memory that could not be read says so, never empty, and "Try again" reads it again', () => {
    const onTryAgain = jest.fn()
    const view = show(<MemoryItemsView failed onTryAgain={onTryAgain} />)
    expect(view.getByText('ConnectedAgents.SlotItemsFailed')).toBeTruthy()
    expect(view.queryByText('ConnectedAgents.SlotEmpty')).toBeNull()
    fireEvent.press(view.getByTestId(id('MemoryItemsTryAgain')))
    expect(onTryAgain).toHaveBeenCalledTimes(1)
  })

  it('CONTROL: while it is read, neither line', () => {
    const view = show(<MemoryItemsView />)
    expect(view.queryByText('ConnectedAgents.SlotEmpty')).toBeNull()
    expect(view.queryByText('ConnectedAgents.SlotItemsFailed')).toBeNull()
  })

  it('"Add to my profile" on each item where offered, and it reports the item; it sends nothing itself', () => {
    const onAddToProfile = jest.fn()
    const view = show(<MemoryItemsView items={[DIET, NOTE]} onAddToProfile={onAddToProfile} />)
    const buttons = view.getAllByTestId(id('MemoryItemAddToProfile'))
    expect(buttons).toHaveLength(2)
    expect(view.getAllByText('ConnectedAgents.AddToProfile')).toHaveLength(2)
    fireEvent.press(buttons[1])
    expect(onAddToProfile).toHaveBeenCalledWith(NOTE)
  })

  it('CONTROL: not offered, no item has it', () => {
    const view = show(<MemoryItemsView items={[DIET, NOTE]} />)
    expect(view.queryByTestId(id('MemoryItemAddToProfile'))).toBeNull()
  })

  it('never on a credential/ or archive/ key, even where offered', () => {
    const view = show(<MemoryItemsView items={[CREDENTIAL, ARCHIVE, NOTE]} onAddToProfile={jest.fn()} />)
    expect(view.getAllByTestId(id('MemoryItemRow'))).toHaveLength(3)
    expect(view.getAllByTestId(id('MemoryItemAddToProfile'))).toHaveLength(1)
  })

  it('offered on a user/ item; never on a feedback/ or project/ item, even where offered', () => {
    const onAddToProfile = jest.fn()
    // A plain value under feedback/ too: the key alone rules it out.
    const plainFeedback: MemoryItemView = { key: 'feedback/plain', text: 'Plain feedback words' }
    const view = show(
      <MemoryItemsView items={[FEEDBACK, DIET, PROJECT, plainFeedback]} onAddToProfile={onAddToProfile} />
    )
    expect(view.getAllByTestId(id('MemoryItemRow'))).toHaveLength(4)
    // The two working notes are still listed, just not offered.
    expect(view.getByText('Terse replies')).toBeTruthy()
    expect(view.getByText('Launch')).toBeTruthy()
    const buttons = view.getAllByTestId(id('MemoryItemAddToProfile'))
    expect(buttons).toHaveLength(1)
    fireEvent.press(buttons[0])
    expect(onAddToProfile).toHaveBeenCalledWith(DIET)
  })

  it('CONTROL: a plain value (not a record) under another key is offered', () => {
    const onAddToProfile = jest.fn()
    const view = show(<MemoryItemsView items={[FEEDBACK, PLAIN]} onAddToProfile={onAddToProfile} />)
    const buttons = view.getAllByTestId(id('MemoryItemAddToProfile'))
    expect(buttons).toHaveLength(1)
    fireEvent.press(buttons[0])
    expect(onAddToProfile).toHaveBeenCalledWith(PLAIN)
  })

  it('an item added this session shows a check and "On your profile", and no "Add to my profile"', () => {
    const view = show(
      <MemoryItemsView items={[DIET, NOTE]} onAddToProfile={jest.fn()} addedKeys={new Set([DIET.key])} />
    )
    const added = view.getAllByTestId(id('MemoryItemOnProfile'))
    expect(added).toHaveLength(1)
    expect(
      within(view.getAllByTestId(id('MemoryItemRow'))[0]).getByText('ConnectedAgents.AddToProfileAdded')
    ).toBeTruthy()
    expect(within(added[0]).UNSAFE_queryAllByProps({ name: 'check-circle' }).length).toBeGreaterThan(0)
    // Only the item not added keeps the button.
    const buttons = view.getAllByTestId(id('MemoryItemAddToProfile'))
    expect(buttons).toHaveLength(1)
    expect(within(view.getAllByTestId(id('MemoryItemRow'))[0]).queryByTestId(id('MemoryItemAddToProfile'))).toBeNull()
  })

  it('CONTROL: with nothing added, no item says "On your profile"', () => {
    const view = show(<MemoryItemsView items={[DIET, NOTE]} onAddToProfile={jest.fn()} addedKeys={new Set()} />)
    expect(view.queryByTestId(id('MemoryItemOnProfile'))).toBeNull()
    expect(view.queryByText('ConnectedAgents.AddToProfileAdded')).toBeNull()
    expect(view.getAllByTestId(id('MemoryItemAddToProfile'))).toHaveLength(2)
  })
})

describe('AddToProfileSheet', () => {
  const sheet = (
    onAdd: (text: string) => Promise<HcpAddMemoryResult>,
    onClose = jest.fn(),
    initialText = 'Vegetarian'
  ) => show(<AddToProfileSheet initialText={initialText} onAdd={onAdd} onClose={onClose} />)

  it("opens with the item's words, who can read it, that the words can change, and Add and Don't add", () => {
    const onAdd = jest.fn()
    const view = sheet(onAdd)
    expect(view.getByText('ConnectedAgents.AddToProfileTitle')).toBeTruthy()
    expect(view.getByTestId(id('AddToProfileText')).props.value).toBe('Vegetarian')
    expect(view.getByText('ConnectedAgents.AddToProfileWhoReads')).toBeTruthy()
    expect(view.getByText('ConnectedAgents.AddToProfileCanEdit')).toBeTruthy()
    expect(view.getByText('ConnectedAgents.AddToProfileButton')).toBeTruthy()
    expect(view.getByText('ConnectedAgents.AddToProfileDontAdd')).toBeTruthy()
    // Nothing is sent before "Add".
    expect(onAdd).not.toHaveBeenCalled()
  })

  it('the words can be changed, and still nothing is sent until "Add"', () => {
    const onAdd = jest.fn()
    const view = sheet(onAdd)
    fireEvent.changeText(view.getByTestId(id('AddToProfileText')), 'Vegetarian, no fish')
    expect(view.getByTestId(id('AddToProfileText')).props.value).toBe('Vegetarian, no fish')
    expect(onAdd).not.toHaveBeenCalled()
  })

  it('"Add" sends the words as changed, once, and says it was added', async () => {
    const onAdd = jest.fn(async (): Promise<HcpAddMemoryResult> => ({ ok: true, entry: {} }))
    const onClose = jest.fn()
    const view = sheet(onAdd, onClose)
    fireEvent.changeText(view.getByTestId(id('AddToProfileText')), 'Vegetarian, no fish')
    await act(async () => {
      fireEvent.press(view.getByTestId(id('AddToProfileAdd')))
      fireEvent.press(view.getByTestId(id('AddToProfileAdd')))
    })
    expect(onAdd).toHaveBeenCalledTimes(1)
    expect(onAdd).toHaveBeenCalledWith('Vegetarian, no fish')
    expect(view.getByText('ConnectedAgents.AddToProfileDone')).toBeTruthy()
    expect(view.queryByTestId(id('AddToProfileAdd'))).toBeNull()
    fireEvent.press(view.getByTestId(id('AddToProfileDone')))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it(`"Don't add" closes and sends nothing`, () => {
    const onAdd = jest.fn()
    const onClose = jest.fn()
    const view = sheet(onAdd, onClose)
    fireEvent.press(view.getByTestId(id('AddToProfileDontAdd')))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(onAdd).not.toHaveBeenCalled()
  })

  it('over the limit, "Add" is off and the sheet says it is too long; pressing sends nothing', () => {
    const onAdd = jest.fn()
    const view = sheet(onAdd, jest.fn(), 'a'.repeat(HCP_MEMORY_MAX_CHARS + 1))
    expect(view.getByText('ConnectedAgents.AddToProfileTooLong')).toBeTruthy()
    expect(view.getByTestId(id('AddToProfileAdd')).props.accessibilityState.disabled).toBe(true)
    fireEvent.press(view.getByTestId(id('AddToProfileAdd')))
    expect(onAdd).not.toHaveBeenCalled()
  })

  it('CONTROL: at the limit exactly (spaces around it trimmed), "Add" is on and nothing says too long', () => {
    const view = sheet(jest.fn(), jest.fn(), `  ${'a'.repeat(HCP_MEMORY_MAX_CHARS)}  `)
    expect(view.queryByText('ConnectedAgents.AddToProfileTooLong')).toBeNull()
    expect(view.getByTestId(id('AddToProfileAdd')).props.accessibilityState.disabled).toBe(false)
  })

  it('empty, "Add" is off with no too-long line', () => {
    const onAdd = jest.fn()
    const view = sheet(onAdd)
    fireEvent.changeText(view.getByTestId(id('AddToProfileText')), '   ')
    expect(view.getByTestId(id('AddToProfileAdd')).props.accessibilityState.disabled).toBe(true)
    expect(view.queryByText('ConnectedAgents.AddToProfileTooLong')).toBeNull()
    fireEvent.press(view.getByTestId(id('AddToProfileAdd')))
    expect(onAdd).not.toHaveBeenCalled()
  })

  it.each([
    ['not reached', { ok: false, unreachable: true, message: { key: 'MemoryNotSaved' } }, 'AddToProfileFailed'],
    ['refused', { ok: false, refused: 'noEntry', message: { key: 'MemoryRefused' } }, 'AddToProfileFailed'],
    ['not signed in', { ok: false, noManager: true, message: { key: 'MemoryNoVta' } }, 'AddToProfileFailed'],
    ['no answer', { ok: false, unreachable: true, message: { key: 'MemoryNoAnswer' } }, 'AddToProfileNoAnswer'],
  ] as [string, HcpAddMemoryResult, string][])(
    '%s: its own line, the words kept and "Add" there again',
    async (_, result, line) => {
      const onAdd = jest.fn(async () => result)
      const view = sheet(onAdd)
      await act(async () => {
        fireEvent.press(view.getByTestId(id('AddToProfileAdd')))
      })
      expect(view.getByText(`ConnectedAgents.${line}`)).toBeTruthy()
      expect(view.queryByText('ConnectedAgents.AddToProfileDone')).toBeNull()
      expect(view.getByTestId(id('AddToProfileText')).props.value).toBe('Vegetarian')
      expect(view.getByTestId(id('AddToProfileAdd')).props.accessibilityState.disabled).toBe(false)
    }
  )

  it('a save that throws is not known, never "added" or "nothing was sent"', async () => {
    const view = sheet(jest.fn(async () => Promise.reject(new Error('lost'))))
    await act(async () => {
      fireEvent.press(view.getByTestId(id('AddToProfileAdd')))
    })
    expect(view.getByText('ConnectedAgents.AddToProfileNoAnswer')).toBeTruthy()
  })

  it('maps every answer honestly', () => {
    expect(addToProfileOutcome({ ok: true, entry: {} })).toBe('added')
    expect(addToProfileOutcome({ ok: false, unreachable: true, message: { key: 'MemoryNoAnswer' } })).toBe('noAnswer')
    expect(addToProfileOutcome({ ok: false, unreachable: true, message: { key: 'MemoryNotSaved' } })).toBe('failed')
    expect(addToProfileOutcome({ ok: false, invalid: true })).toBe('failed')
    expect(addToProfileOutcome({ ok: false, off: true })).toBe('failed')
    expect(addToProfileOutcome(undefined)).toBe('noAnswer')
  })
})

/** Every key, label and text a view draws, for "no Saved by" checks over the whole tree. */
const everyText = (view: ReturnType<typeof show>) => JSON.stringify(view.toJSON())

describe('MemoryItemsView: Add a memory, Edit and Delete (step 7.31 part 3)', () => {
  const MINE: MemoryItemView = { key: 'user/note-abcdefghij', text: 'I prefer mornings.', version: 4 }
  const RECORD_UNDER_NOTE_KEY: MemoryItemView = { ...DIET, key: 'user/note-klmnopqrst', version: 5 }
  const AGENTS: MemoryItemView = { ...DIET, version: 6 }
  const OTHER: MemoryItemView = { ...PLAIN, version: 7 }

  it('"Add a memory" is the main action, and reports the press; CONTROL: not drawn without it', () => {
    const onAddMemory = jest.fn()
    const view = show(<MemoryItemsView items={[]} onAddMemory={onAddMemory} />)
    fireEvent.press(view.getByTestId(id('MemoryItemsAddMemory')))
    expect(onAddMemory).toHaveBeenCalledTimes(1)
    expect(view.getByText('ConnectedAgents.AddAMemory')).toBeTruthy()
    expect(show(<MemoryItemsView items={[]} />).queryByTestId(id('MemoryItemsAddMemory'))).toBeNull()
    // Nor over a memory that could not be read.
    expect(
      show(<MemoryItemsView failed onAddMemory={onAddMemory} />).queryByTestId(id('MemoryItemsAddMemory'))
    ).toBeNull()
  })

  it("an item with the person's shape offers Edit and Delete, and each reports that item", () => {
    const onEdit = jest.fn()
    const onDelete = jest.fn()
    const view = show(<MemoryItemsView items={[MINE]} onEdit={onEdit} onDelete={onDelete} />)
    fireEvent.press(view.getByTestId(id('MemoryItemEdit')))
    fireEvent.press(view.getByTestId(id('MemoryItemDelete')))
    expect(onEdit).toHaveBeenCalledWith(MINE)
    expect(onDelete).toHaveBeenCalledWith(MINE)
  })

  it('CONTROL: an agent record, a plain value under another key, and a record under a note key offer Delete only', () => {
    const view = show(
      <MemoryItemsView items={[AGENTS, OTHER, RECORD_UNDER_NOTE_KEY]} onEdit={jest.fn()} onDelete={jest.fn()} />
    )
    expect(view.getAllByTestId(id('MemoryItemDelete'))).toHaveLength(3)
    expect(view.queryByTestId(id('MemoryItemEdit'))).toBeNull()
  })

  it('never a "Saved by" line from the key shape, on any item', () => {
    const view = show(
      <MemoryItemsView items={[MINE, AGENTS, OTHER]} onEdit={jest.fn()} onDelete={jest.fn()} onAddMemory={jest.fn()} />
    )
    expect(everyText(view)).not.toMatch(/SavedBy|Saved by/)
    // CONTROL: the check reads the drawn tree: the Edit word is in it.
    expect(everyText(view)).toMatch(/ConnectedAgents\.MemoryItemEdit/)
  })

  it('a notice line shows above the list as given', () => {
    const view = show(<MemoryItemsView items={[MINE]} notice="Memory saved." />)
    expect(within(view.getByTestId(id('MemoryItemsNotice'))).getByText('Memory saved.')).toBeTruthy()
    expect(show(<MemoryItemsView items={[MINE]} />).queryByTestId(id('MemoryItemsNotice'))).toBeNull()
  })
})

describe('MemoryItemEditSheet', () => {
  const sheet = (props: Partial<React.ComponentProps<typeof MemoryItemEditSheet>> = {}) => {
    const onSave = jest.fn(async () => 'saved' as const)
    const onSaved = jest.fn()
    const onClose = jest.fn()
    const view = show(
      <MemoryItemEditSheet
        mode="add"
        memoryName="Education"
        onSave={onSave}
        onSaved={onSaved}
        onClose={onClose}
        {...props}
      />
    )
    return { view, onSave, onSaved, onClose }
  }
  const saveOff = (view: ReturnType<typeof show>) =>
    view.getByTestId(id('MemoryItemSave')).props.accessibilityState?.disabled

  it('Add: the title, the field, the two lines, the note, Save and Cancel; Save off while empty', () => {
    const { view } = sheet()
    for (const key of [
      'ConnectedAgents.AddMemoryTitle',
      'ConnectedAgents.AddMemoryField',
      'ConnectedAgents.AddMemorySavesTo',
      'ConnectedAgents.AddMemoryAgentsRead',
      'ConnectedAgents.MemoryIsText',
      'Global.Save',
      'Global.Cancel',
    ])
      expect([key, view.queryAllByText(key).length > 0]).toEqual([key, true])
    expect(saveOff(view)).toBe(true)
    fireEvent.changeText(view.getByTestId(id('MemoryItemText')), 'Bus on Tuesdays')
    expect(saveOff(view)).toBe(false)
  })

  it('Save sends the text once, and a saved answer calls onSaved', async () => {
    const { view, onSave, onSaved } = sheet()
    fireEvent.changeText(view.getByTestId(id('MemoryItemText')), 'Bus on Tuesdays')
    await act(async () => {
      fireEvent.press(view.getByTestId(id('MemoryItemSave')))
      fireEvent.press(view.getByTestId(id('MemoryItemSave')))
    })
    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave).toHaveBeenCalledWith('Bus on Tuesdays')
    expect(onSaved).toHaveBeenCalledTimes(1)
  })

  it('over 64 KiB Save is off and the sheet says it is too long; CONTROL: at the limit it is on', () => {
    const { view, onSave } = sheet()
    fireEvent.changeText(view.getByTestId(id('MemoryItemText')), 'x'.repeat(MEMORY_VALUE_MAX_BYTES + 1))
    expect(saveOff(view)).toBe(true)
    expect(view.getByTestId(id('MemoryItemTooLong'))).toBeTruthy()
    fireEvent.press(view.getByTestId(id('MemoryItemSave')))
    expect(onSave).not.toHaveBeenCalled()
    fireEvent.changeText(view.getByTestId(id('MemoryItemText')), 'x'.repeat(MEMORY_VALUE_MAX_BYTES))
    expect(saveOff(view)).toBe(false)
    expect(view.queryByTestId(id('MemoryItemTooLong'))).toBeNull()
  })

  it.each([
    ['notSaved', 'ConnectedAgents.MemoryItemNotSaved'],
    ['noAnswer', 'ConnectedAgents.MemoryItemNoAnswer'],
    ['tooLong', 'ConnectedAgents.MemoryItemTooLong'],
  ] as const)('a %s answer shows its line, keeps the text and leaves Save on', async (outcome, words) => {
    const { view, onSaved } = sheet({ onSave: jest.fn(async () => outcome) })
    fireEvent.changeText(view.getByTestId(id('MemoryItemText')), 'Bus on Tuesdays')
    await act(async () => {
      fireEvent.press(view.getByTestId(id('MemoryItemSave')))
    })
    expect(within(view.getByTestId(id('MemoryItemOutcome'))).getByText(words)).toBeTruthy()
    expect(view.getByTestId(id('MemoryItemText')).props.value).toBe('Bus on Tuesdays')
    expect(saveOff(view)).toBe(false)
    expect(onSaved).not.toHaveBeenCalled()
  })

  it('Edit: titled "Memory", the text in the field, Save off until it changes', () => {
    const { view } = sheet({ mode: 'edit', initialText: 'I prefer mornings.' })
    expect(view.getByText('ConnectedAgents.MemoryItemTitle')).toBeTruthy()
    expect(view.queryByText('ConnectedAgents.AddMemoryTitle')).toBeNull()
    expect(view.getByTestId(id('MemoryItemText')).props.value).toBe('I prefer mornings.')
    expect(saveOff(view)).toBe(true)
    fireEvent.changeText(view.getByTestId(id('MemoryItemText')), 'I prefer evenings.')
    expect(saveOff(view)).toBe(false)
  })

  it('Edit: a version conflict says so and leaves Save off, even after the text changes', async () => {
    const { view } = sheet({ mode: 'edit', initialText: 'A', onSave: jest.fn(async () => 'conflict' as const) })
    fireEvent.changeText(view.getByTestId(id('MemoryItemText')), 'B')
    await act(async () => {
      fireEvent.press(view.getByTestId(id('MemoryItemSave')))
    })
    expect(view.getByText('ConnectedAgents.MemoryItemConflict')).toBeTruthy()
    expect(saveOff(view)).toBe(true)
    fireEvent.changeText(view.getByTestId(id('MemoryItemText')), 'C')
    expect(saveOff(view)).toBe(true)
  })

  it('never says who saved it', () => {
    const { view } = sheet({ mode: 'edit', initialText: 'A' })
    expect(everyText(view)).not.toMatch(/SavedBy|Saved by|EditMakesItYours/)
  })
})

describe('memoryItemSaveOutcome', () => {
  it('maps every answer honestly', () => {
    expect(memoryItemSaveOutcome({ ok: true, version: 3 }, 'add')).toBe('saved')
    expect(memoryItemSaveOutcome(undefined, 'add')).toBe('noAnswer')
    expect(memoryItemSaveOutcome({ ok: false, reason: 'noAnswer' }, 'edit')).toBe('noAnswer')
    expect(memoryItemSaveOutcome({ ok: false, reason: 'tooLong' }, 'add')).toBe('tooLong')
    for (const reason of ['unreachable', 'refused', 'invalid'] as const)
      expect([reason, memoryItemSaveOutcome({ ok: false, reason }, 'add')]).toEqual([reason, 'notSaved'])
    expect(memoryItemSaveOutcome({ ok: false, reason: 'conflict' }, 'edit')).toBe('conflict')
  })

  it('a conflict on Add is saved only after a try of the same sheet had no answer; CONTROL: otherwise not saved', () => {
    expect(memoryItemSaveOutcome({ ok: false, reason: 'conflict' }, 'add', true)).toBe('saved')
    expect(memoryItemSaveOutcome({ ok: false, reason: 'conflict' }, 'add', false)).toBe('notSaved')
    // An edit's conflict is never read as saved.
    expect(memoryItemSaveOutcome({ ok: false, reason: 'conflict' }, 'edit', true)).toBe('conflict')
  })
})

describe('MemoryItemDeleteSheet', () => {
  it('asks "Delete this memory?" with the agents body, Keep and Delete', () => {
    const view = show(<MemoryItemDeleteSheet memoryName="Education" onConfirm={jest.fn()} onKeep={jest.fn()} />)
    expect(view.getByText('ConnectedAgents.DeleteItemTitle')).toBeTruthy()
    expect(view.getByText('ConnectedAgents.DeleteItemBodyAgents')).toBeTruthy()
    expect(view.getByText('ConnectedAgents.Keep')).toBeTruthy()
    expect(view.getByText('ConnectedAgents.MemoryItemDelete')).toBeTruthy()
  })

  it('"Delete" confirms once; CONTROL: "Keep" confirms nothing', () => {
    const onConfirm = jest.fn()
    const onKeep = jest.fn()
    const view = show(<MemoryItemDeleteSheet memoryName="Education" onConfirm={onConfirm} onKeep={onKeep} />)
    fireEvent.press(view.getByTestId(id('MemoryItemDeleteKeep')))
    expect(onKeep).toHaveBeenCalledTimes(1)
    expect(onConfirm).not.toHaveBeenCalled()
    fireEvent.press(view.getByTestId(id('MemoryItemDeleteConfirm')))
    fireEvent.press(view.getByTestId(id('MemoryItemDeleteConfirm')))
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })
})
