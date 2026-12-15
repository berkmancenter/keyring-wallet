/**
 * Agent connect, "Change memories" as a view (plan §6; §3.15 step 4, D34; canvas frames K20 and K20b) in its P0
 * no-room form: ticking a memory asks first and takes the phone's face or fingerprint check; unticking asks once;
 * nothing changes until the person answers. A view only: nothing reaches it yet.
 */
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import { PickerMemory } from '../components/MemoryPicker'
import ChangeMemoriesView, { ChangeMemoriesViewProps, MemoryChangeResult } from '../screens/ChangeMemoriesView'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const id = (key: string) => testIdWithKey(key)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)

const MEMORIES: PickerMemory[] = [
  { id: 'keyring-memory-aaaa', name: 'Education', containsOthers: false },
  { id: 'keyring-memory-bbbb', name: 'Healthcare', containsOthers: false },
  { id: 'keyring-memory-cccc', name: 'Housing', containsOthers: false },
]

const view = (over: Partial<ChangeMemoriesViewProps> = {}) => {
  const props: ChangeMemoriesViewProps = {
    agentName: 'Notes helper',
    memories: MEMORIES,
    current: ['keyring-memory-aaaa', 'keyring-memory-bbbb'],
    onCreateMemory: jest.fn(),
    confirm: jest.fn(async () => true),
    onWiden: jest.fn(async () => ({ ok: true as const })),
    onNarrow: jest.fn(async () => ({ ok: true as const })),
    ...over,
  }
  return { props, tree: show(<ChangeMemoriesView {...props} />) }
}
const rowFor = (tree: ReturnType<typeof show>, name: string) =>
  // Hidden elements included: with a question open, the sheet hides the rows from a screen reader, not from a finger.
  tree
    .getAllByTestId(id('MemoryPickerRow'), { includeHiddenElements: true })
    .find((r) => r.props.accessibilityLabel === name)!

describe('ChangeMemoriesView', () => {
  it('shows what the agent can use now, and changes nothing until asked', () => {
    const { props, tree } = view()
    expect(rowFor(tree, 'Education').props.accessibilityState.checked).toBe(true)
    expect(rowFor(tree, 'Housing').props.accessibilityState.checked).toBe(false)
    expect(tree.queryByTestId(id('ChangeMemoriesSheet'))).toBeNull()
    expect(props.onWiden).not.toHaveBeenCalled()
    expect(props.onNarrow).not.toHaveBeenCalled()
  })

  it('asks before letting it use one more, and widens only after the face or fingerprint check passes', async () => {
    const { props, tree } = view()
    fireEvent.press(rowFor(tree, 'Housing'))
    expect(tree.getByText('ConnectedAgents.WidenTitle')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.WidenBody')).toBeTruthy()
    expect(props.onWiden).not.toHaveBeenCalled()
    fireEvent.press(tree.getByTestId(id('ChangeMemoriesYes')))
    await waitFor(() => expect(props.onWiden).toHaveBeenCalledWith('keyring-memory-cccc'))
    expect(props.confirm).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(tree.queryByTestId(id('ChangeMemoriesSheet'))).toBeNull())
  })

  it.each([
    ['declined', async () => false],
    ['an error', async () => Promise.reject(new Error('no biometrics'))],
  ])('never widens when the check is %s', async (_, confirm) => {
    const { props, tree } = view({ confirm: jest.fn(confirm) })
    fireEvent.press(rowFor(tree, 'Housing'))
    fireEvent.press(tree.getByTestId(id('ChangeMemoriesYes')))
    await waitFor(() => expect(props.confirm).toHaveBeenCalledTimes(1))
    await act(async () => undefined)
    expect(props.onWiden).not.toHaveBeenCalled()
  })

  it('asks once before it stops using one, with no face or fingerprint check, and "Keep" changes nothing', async () => {
    const { props, tree } = view()
    fireEvent.press(rowFor(tree, 'Healthcare'))
    expect(tree.getByText('ConnectedAgents.NarrowTitle')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.NarrowBody')).toBeTruthy()
    fireEvent.press(tree.getByTestId(id('ChangeMemoriesNo')))
    expect(tree.queryByTestId(id('ChangeMemoriesSheet'))).toBeNull()
    expect(props.onNarrow).not.toHaveBeenCalled()
    fireEvent.press(rowFor(tree, 'Healthcare'))
    fireEvent.press(tree.getByTestId(id('ChangeMemoriesYes')))
    await waitFor(() => expect(props.onNarrow).toHaveBeenCalledWith('keyring-memory-bbbb'))
    expect(props.confirm).not.toHaveBeenCalled()
  })

  it('says when the VTA did not make the change, with the line the caller gives, and keeps the question open', async () => {
    const onNarrow = jest.fn(async () => ({
      ok: false as const,
      code: 'unreachable',
      line: { key: 'ActionNotConfirmed' as const },
    }))
    const { tree } = view({ onNarrow })
    fireEvent.press(rowFor(tree, 'Healthcare'))
    fireEvent.press(tree.getByTestId(id('ChangeMemoriesYes')))
    await waitFor(() => expect(tree.getByTestId(id('ChangeMemoriesLine'))).toBeTruthy())
    expect(tree.getByTestId(id('ChangeMemoriesSheet'))).toBeTruthy()
  })

  // The accepted wording of 2026-12-01: after Allow or Stop using, the tick changes as soon as the VTA confirms, and
  // stays as it was on any other answer. The act's own answer is that confirmation (it reads the entry back first).
  describe("the tick follows the VTA's confirmation", () => {
    const checked = (tree: ReturnType<typeof show>, name: string) =>
      rowFor(tree, name).props.accessibilityState.checked as boolean
    const answer = async (tree: ReturnType<typeof show>, name: string) => {
      fireEvent.press(rowFor(tree, name))
      await act(async () => {
        fireEvent.press(tree.getByTestId(id('ChangeMemoriesYes')))
      })
    }

    it('Allow confirmed: the memory is ticked at once, with the list the screen was given unchanged', async () => {
      const { tree } = view()
      expect(checked(tree, 'Housing')).toBe(false)
      await answer(tree, 'Housing')
      expect(tree.queryByTestId(id('ChangeMemoriesSheet'))).toBeNull()
      expect(checked(tree, 'Housing')).toBe(true)
      // The others are as they were.
      expect([checked(tree, 'Education'), checked(tree, 'Healthcare')]).toEqual([true, true])
    })

    it('Stop using confirmed: the tick goes at once', async () => {
      const { tree } = view()
      expect(checked(tree, 'Education')).toBe(true)
      await answer(tree, 'Education')
      expect(checked(tree, 'Education')).toBe(false)
      expect(checked(tree, 'Healthcare')).toBe(true)
    })

    it('the tick does not move while the VTA has not answered', async () => {
      let done: (result: { ok: true }) => void = () => undefined
      const onWiden = jest.fn(() => new Promise<{ ok: true }>((resolve) => (done = resolve)))
      const { tree } = view({ onWiden })
      await answer(tree, 'Housing')
      expect(onWiden).toHaveBeenCalledTimes(1)
      expect(checked(tree, 'Housing')).toBe(false)
      await act(async () => done({ ok: true }))
      expect(checked(tree, 'Housing')).toBe(true)
    })

    // Allow asks the phone first. Whatever the phone answers that is not a yes, nothing is sent and the tick stays.
    const NOT_A_YES: Array<[string, ChangeMemoriesViewProps['confirm']]> = [
      ['cancelled', async () => false],
      ['a check that did not confirm', async () => 'notConfirmed'],
      ['no screen lock', async () => 'noScreenLock'],
      ['a check that could not run', async () => 'checkError'],
      ['a confirmation that throws', async () => Promise.reject(new Error('keychain'))],
    ]
    it.each(NOT_A_YES)(
      'Allow, and the phone check is %s: nothing is sent and the tick stays as it was',
      async (_name, confirm) => {
        const { props, tree } = view({ confirm: jest.fn(confirm) })
        await answer(tree, 'Housing')
        expect(props.confirm).toHaveBeenCalledTimes(1)
        expect(props.onWiden).not.toHaveBeenCalled()
        expect(checked(tree, 'Housing')).toBe(false)
        // And after the question is put away, the list is as it was given.
        fireEvent.press(tree.getByTestId(id('ChangeMemoriesNo')))
        expect([checked(tree, 'Education'), checked(tree, 'Healthcare'), checked(tree, 'Housing')]).toEqual([
          true,
          true,
          false,
        ])
      }
    )

    const NOT_CONFIRMED: Array<[string, () => Promise<MemoryChangeResult>]> = [
      [
        'an answer that is not ok',
        async () => ({ ok: false, code: 'unreachable', line: { key: 'ActionNotConfirmed' } }),
      ],
      ['a change that throws', async () => Promise.reject(new Error('the VTA did not answer'))],
    ]
    it.each(NOT_CONFIRMED)(
      '%s: the tick stays as it was, for Allow and for Stop using, and the line is drawn',
      async (_name, change) => {
        const { tree } = view({ onWiden: jest.fn(change), onNarrow: jest.fn(change) })
        await answer(tree, 'Housing')
        expect(checked(tree, 'Housing')).toBe(false)
        expect(tree.getByTestId(id('ChangeMemoriesLine'))).toBeTruthy()
        fireEvent.press(tree.getByTestId(id('ChangeMemoriesNo')))
        await answer(tree, 'Education')
        expect(checked(tree, 'Education')).toBe(true)
        expect(tree.getByTestId(id('ChangeMemoriesLine'))).toBeTruthy()
      }
    )

    it('the memories landed and the permission written with them did not: the tick follows the VTA, and the line is drawn', async () => {
      const landed = async (): Promise<MemoryChangeResult> => ({
        ok: false,
        code: 'capabilitiesNotApplied',
        line: { key: 'ActionNotApplied' },
      })
      const { tree } = view({ onWiden: jest.fn(landed), onNarrow: jest.fn(landed) })
      await answer(tree, 'Housing')
      expect(checked(tree, 'Housing')).toBe(true)
      // The sheet stays, with the shared line: not "Couldn't change its memories", since the memories did change.
      expect(tree.getByTestId(id('ChangeMemoriesSheet'))).toBeTruthy()
      expect(tree.getByTestId(id('ChangeMemoriesLine'))).toBeTruthy()
      fireEvent.press(tree.getByTestId(id('ChangeMemoriesNo')))
      await answer(tree, 'Education')
      expect(checked(tree, 'Education')).toBe(false)
    })

    it('a ticked memory is asked as "Stop using" next, and an unticked one as "Allow": the question follows the tick', async () => {
      const { props, tree } = view()
      await answer(tree, 'Housing')
      // Housing is ticked now, by the VTA's word alone: pressing it asks to stop.
      fireEvent.press(rowFor(tree, 'Housing'))
      expect(tree.getByText('ConnectedAgents.NarrowTitle')).toBeTruthy()
      await act(async () => {
        fireEvent.press(tree.getByTestId(id('ChangeMemoriesYes')))
      })
      expect(props.onNarrow).toHaveBeenCalledWith('keyring-memory-cccc')
      expect(checked(tree, 'Housing')).toBe(false)
      // And back again asks to allow.
      fireEvent.press(rowFor(tree, 'Housing'))
      expect(tree.getByText('ConnectedAgents.WidenTitle')).toBeTruthy()
    })

    it('stopped and then allowed again, a memory the agent had is ticked again: the last confirmation is what shows', async () => {
      const { props, tree } = view()
      await answer(tree, 'Education')
      expect(checked(tree, 'Education')).toBe(false)
      await answer(tree, 'Education')
      expect(props.onWiden).toHaveBeenCalledWith('keyring-memory-aaaa')
      expect(checked(tree, 'Education')).toBe(true)
      // And once more: stopped again.
      await answer(tree, 'Education')
      expect(checked(tree, 'Education')).toBe(false)
    })

    it('a newer list from the screen replaces what was noted here: the re-read is then what is shown', async () => {
      const first = view()
      await answer(first.tree, 'Housing')
      expect(checked(first.tree, 'Housing')).toBe(true)
      // The screen's re-read arrives and agrees: still ticked, now by the list itself.
      first.tree.rerender(
        <BasicAppContext>
          <ChangeMemoriesView
            {...first.props}
            current={['keyring-memory-aaaa', 'keyring-memory-bbbb', 'keyring-memory-cccc']}
          />
        </BasicAppContext>
      )
      expect(checked(first.tree, 'Housing')).toBe(true)
      // A later read that no longer holds it (it changed elsewhere) is shown as it is: nothing noted here keeps it.
      first.tree.rerender(
        <BasicAppContext>
          <ChangeMemoriesView {...first.props} current={['keyring-memory-aaaa']} />
        </BasicAppContext>
      )
      await act(async () => undefined)
      expect([
        checked(first.tree, 'Education'),
        checked(first.tree, 'Healthcare'),
        checked(first.tree, 'Housing'),
      ]).toEqual([true, false, false])
    })

    it('CONTROL: a re-render with the same list keeps what the VTA confirmed here', async () => {
      const first = view()
      await answer(first.tree, 'Housing')
      first.tree.rerender(
        <BasicAppContext>
          <ChangeMemoriesView {...first.props} current={['keyring-memory-aaaa', 'keyring-memory-bbbb']} />
        </BasicAppContext>
      )
      await act(async () => undefined)
      expect(checked(first.tree, 'Housing')).toBe(true)
    })
  })

  it('asks one change at a time: another tick while a question is open does nothing', () => {
    const { tree } = view()
    fireEvent.press(rowFor(tree, 'Housing'))
    fireEvent.press(rowFor(tree, 'Healthcare'))
    expect(tree.getByText('ConnectedAgents.WidenTitle')).toBeTruthy()
    expect(tree.queryByText('ConnectedAgents.NarrowTitle')).toBeNull()
  })

  it('asks before letting it use a memory just made here, as for any other', async () => {
    const made = { id: 'keyring-memory-dddd', name: 'Travel', containsOthers: false }
    const { props, tree } = view({ onCreateMemory: jest.fn(async () => ({ ok: true as const, memory: made })) })
    fireEvent.press(tree.getByTestId(id('MemoryPickerNew')))
    fireEvent.changeText(tree.getByTestId(id('MemoryPickerName')), 'Travel')
    fireEvent.press(tree.getByTestId(id('MemoryPickerCreate')))
    await waitFor(() => expect(tree.getByText('ConnectedAgents.WidenTitle')).toBeTruthy())
    expect(props.onWiden).not.toHaveBeenCalled()
    fireEvent.press(tree.getByTestId(id('ChangeMemoriesYes')))
    await waitFor(() => expect(props.onWiden).toHaveBeenCalledWith('keyring-memory-dddd'))
  })

  describe("the agent's own memory, and an owner with no other", () => {
    const OWN = 'ConnectedAgents.ChangeMemoriesOwn'
    const NONE = 'ConnectedAgents.ChangeMemoriesNoneYet'

    it('says the agent always keeps its own memory, which the list never shows', () => {
      const { tree } = view()
      expect(tree.getByText(OWN)).toBeTruthy()
    })

    it('says the owner has no other memory yet when the list is empty, above "New memory"', () => {
      const { tree } = view({ memories: [], current: [] })
      expect(tree.getByText(OWN)).toBeTruthy()
      expect(tree.getByText(NONE)).toBeTruthy()
      expect(tree.getByTestId(id('MemoryPickerNew'))).toBeTruthy()
    })

    it('CONTROL: with memories listed, it does not say there are none', () => {
      const { tree } = view()
      expect(tree.queryByText(NONE)).toBeNull()
    })

    it.each([
      ['still being listed', { loading: true }],
      ['could not be listed', { failed: true }],
    ])('CONTROL: an empty list that is %s is not called empty', (_, over) => {
      const { tree } = view({ memories: [], current: [], ...over })
      expect(tree.queryByText(NONE)).toBeNull()
      expect(tree.getByText(OWN)).toBeTruthy()
    })

    it('stops saying there are none once a memory is made here', async () => {
      const made = { id: 'keyring-memory-dddd', name: 'School', containsOthers: false }
      const { tree } = view({
        memories: [],
        current: [],
        onCreateMemory: jest.fn(async () => ({ ok: true as const, memory: made })),
      })
      expect(tree.getByText(NONE)).toBeTruthy()
      fireEvent.press(tree.getByTestId(id('MemoryPickerNew')))
      fireEvent.changeText(tree.getByTestId(id('MemoryPickerName')), 'School')
      fireEvent.press(tree.getByTestId(id('MemoryPickerCreate')))
      await waitFor(() => expect(tree.getByText('ConnectedAgents.WidenTitle')).toBeTruthy())
      expect(tree.queryByText(NONE, { includeHiddenElements: true })).toBeNull()
    })
  })
})
