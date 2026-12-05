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
import type { MemoryItemView } from '../memoryItems'
import AddToProfileSheet, { addToProfileOutcome } from '../screens/AddToProfileSheet'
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
