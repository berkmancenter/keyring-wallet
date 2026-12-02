/**
 * Agent connect, "Answers other people" on an HCP agent as views (step 7.29, C5; backlog 4 part 11; canvas frames 14
 * and 15 for the base row and sheet). Views only: nothing here sends a directive or reads the store.
 */
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../../../utils/testable'
import { ANSWERS_NAME, answersDone, answersView } from '../../../__tests__/fixtures/screenStatesHcpAnswers'
import { answersText, type AnswersCopyKey } from '../../answersOn/copy'
import type { HcpAnswersChange } from '../../answersOn/view'
import HcpAnswersRow from '../HcpAnswersRow'
import HcpAnswersSheet, { ANSWERS_SHEET_OUTCOMES, answersFailureCase } from '../HcpAnswersSheet'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
// "Turn on" asks for the phone's lock first (`confirmOwner`): it confirms here unless a test says otherwise.
const mockConfirmOwner = jest.fn(async (_reason: string): Promise<{ ok: boolean; reason?: string }> => ({ ok: true }))
jest.mock('../../../../trust-tasks/module/ownerConfirm', () => ({
  ...jest.requireActual('../../../../trust-tasks/module/ownerConfirm'),
  confirmOwner: (reason: string) => mockConfirmOwner(reason),
}))

const id = (key: string) => testIdWithKey(key)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)
const en = (key: AnswersCopyKey, params?: Record<string, string>) => answersText(key, 'en', params)
const name = { name: ANSWERS_NAME }
const settle = () => act(async () => undefined)

const switchOf = (tree: ReturnType<typeof show>) => tree.getByTestId(id('HcpAnswersSwitch'))
const sheetOpen = (tree: ReturnType<typeof show>) =>
  tree.queryByTestId(id('HcpAnswersSheet'), { includeHiddenElements: true }) !== null
const disabled = (tree: ReturnType<typeof show>, key: string) =>
  tree.getByTestId(id(key), { includeHiddenElements: true }).props.accessibilityState.disabled

describe('HcpAnswersRow', () => {
  it('off: "Off", the switch off and enabled, and the Off help', () => {
    const tree = show(<HcpAnswersRow view={answersView('off')} onChange={jest.fn()} />)
    expect(tree.getByText(en('AnswersRow'))).toBeTruthy()
    expect(tree.getByText(en('AnswersValueOff'))).toBeTruthy()
    expect(tree.getByTestId(id('HcpAnswersHelp')).props.children).toBe(en('AnswersHelpOff', name))
    expect(switchOf(tree).props.accessibilityState).toEqual({ checked: false, disabled: false })
    expect(switchOf(tree).props.accessibilityRole).toBe('switch')
  })

  it('on: "On", the switch on, and the On help', () => {
    const tree = show(<HcpAnswersRow view={answersView('on')} onChange={jest.fn()} />)
    expect(tree.getByText(en('AnswersValueOn'))).toBeTruthy()
    expect(tree.getByTestId(id('HcpAnswersHelp')).props.children).toBe(en('AnswersHelpOn', name))
    expect(switchOf(tree).props.accessibilityState).toEqual({ checked: true, disabled: false })
  })

  it('off for good: "Off", the switch off and disabled, the locked line, and a tap asks nothing', () => {
    const onChange = jest.fn()
    const tree = show(<HcpAnswersRow view={answersView('offForGood')} onChange={onChange} />)
    expect(tree.getByText(en('AnswersValueOff'))).toBeTruthy()
    expect(tree.getByTestId(id('HcpAnswersHelp')).props.children).toBe(en('AnswersLocked'))
    expect(switchOf(tree).props.accessibilityState).toEqual({ checked: false, disabled: true })
    fireEvent.press(switchOf(tree))
    expect(sheetOpen(tree)).toBe(false)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('a tap on Off asks first, with the turn-on sheet; "Keep it off" changes nothing', () => {
    const onChange = jest.fn()
    const tree = show(<HcpAnswersRow view={answersView('off')} onChange={onChange} />)
    expect(sheetOpen(tree)).toBe(false)
    fireEvent.press(switchOf(tree))
    expect(sheetOpen(tree)).toBe(true)
    expect(tree.getByText(en('AnswersOnTitle', name))).toBeTruthy()
    expect(tree.getByText(en('AnswersOnBody'))).toBeTruthy()
    expect(tree.getByText(en('AnswersOnDirectiveText'))).toBeTruthy()
    fireEvent.press(tree.getByTestId(id('HcpAnswersKeep')))
    expect(sheetOpen(tree)).toBe(false)
    expect(onChange).not.toHaveBeenCalled()
    expect(tree.getByText(en('AnswersValueOff'))).toBeTruthy()
  })

  it('"Turn on" sends on, once, closes the sheet and shows On', async () => {
    const onChange = jest.fn(async () => answersDone('on'))
    const tree = show(<HcpAnswersRow view={answersView('off')} onChange={onChange} />)
    fireEvent.press(switchOf(tree))
    fireEvent.press(tree.getByTestId(id('HcpAnswersConfirm')))
    await waitFor(() => expect(sheetOpen(tree)).toBe(false))
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('on')
    expect(tree.getByText(en('AnswersValueOn'))).toBeTruthy()
  })

  it('a tap on On asks first too, since Off is final, and then the row shows locked', async () => {
    const onChange = jest.fn(async () => answersDone('offForGood'))
    const tree = show(<HcpAnswersRow view={answersView('on')} onChange={onChange} />)
    fireEvent.press(switchOf(tree))
    expect(tree.getByText(en('AnswersOffConfirm', name))).toBeTruthy()
    expect(tree.getByText(en('AnswersOffDirectiveText'))).toBeTruthy()
    expect(tree.getByText(en('AnswersOffTurnOff'))).toBeTruthy()
    expect(tree.getByText(en('AnswersOffKeep'))).toBeTruthy()
    // No risk box on the turn-off sheet.
    expect(tree.queryByText(en('AnswersOnBody'))).toBeNull()
    fireEvent.press(tree.getByTestId(id('HcpAnswersConfirm')))
    await waitFor(() => expect(sheetOpen(tree)).toBe(false))
    expect(onChange).toHaveBeenCalledWith('off')
    expect(tree.getByTestId(id('HcpAnswersHelp')).props.children).toBe(en('AnswersLocked'))
    expect(switchOf(tree).props.accessibilityState).toEqual({ checked: false, disabled: true })
  })

  // control: once locked, a tap neither asks nor sends: on after off is never produced from the row.
  it('control: after turning off, a tap on the switch sends nothing more', async () => {
    const onChange = jest.fn(async () => answersDone('offForGood'))
    const tree = show(<HcpAnswersRow view={answersView('on')} onChange={onChange} />)
    fireEvent.press(switchOf(tree))
    fireEvent.press(tree.getByTestId(id('HcpAnswersConfirm')))
    await waitFor(() => expect(sheetOpen(tree)).toBe(false))
    fireEvent.press(switchOf(tree))
    await settle()
    expect(sheetOpen(tree)).toBe(false)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange.mock.calls.map((c) => c)).not.toContainEqual(['on'])
  })

  it('a new view from the caller replaces what the last change answered', async () => {
    const onChange = jest.fn(async () => answersDone('on'))
    const tree = show(<HcpAnswersRow view={answersView('off')} onChange={onChange} />)
    fireEvent.press(switchOf(tree))
    fireEvent.press(tree.getByTestId(id('HcpAnswersConfirm')))
    await waitFor(() => expect(tree.getByText(en('AnswersValueOn'))).toBeTruthy())
    tree.rerender(
      <BasicAppContext>
        <HcpAnswersRow view={answersView('offForGood')} onChange={onChange} />
      </BasicAppContext>
    )
    expect(tree.getByTestId(id('HcpAnswersHelp')).props.children).toBe(en('AnswersLocked'))
  })

  it('a directive sent with no answer known: the line and "Try again", which sends it again without asking', async () => {
    const onChange = jest.fn(async () => answersDone('offForGood'))
    const tree = show(<HcpAnswersRow view={answersView('offForGood', { on: false })} onChange={onChange} />)
    expect(tree.getByTestId(id('HcpAnswersUnconfirmed')).props.accessibilityLabel).toBe(en('AnswersUnreachable'))
    fireEvent.press(tree.getByTestId(id('HcpAnswersRetry')))
    await waitFor(() => expect(tree.queryByTestId(id('HcpAnswersUnconfirmed'))).toBeNull())
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('off')
    expect(sheetOpen(tree)).toBe(false)
  })

  it('"Try again" refused: the refusal under the row', async () => {
    const onChange = jest.fn(
      async (): Promise<HcpAnswersChange> => ({
        ok: false,
        refused: 'forbidden',
        view: answersView('on', { on: true }),
        message: { key: 'AnswersRefused' },
      })
    )
    const tree = show(<HcpAnswersRow view={answersView('on', { on: true })} onChange={onChange} />)
    fireEvent.press(tree.getByTestId(id('HcpAnswersRetry')))
    await waitFor(() => expect(tree.getByTestId(id('HcpAnswersRowOutcome'))).toBeTruthy())
    expect(tree.getByTestId(id('HcpAnswersRowOutcome')).props.accessibilityLabel).toBe(en('AnswersRefused'))
    expect(onChange).toHaveBeenCalledWith('on')
  })

  // control: with no unconfirmed directive there is no "Try again" to press.
  it('control: a settled row has no "Try again"', () => {
    const tree = show(<HcpAnswersRow view={answersView('on')} onChange={jest.fn()} />)
    expect(tree.queryByTestId(id('HcpAnswersRetry'))).toBeNull()
    expect(tree.queryByTestId(id('HcpAnswersUnconfirmed'))).toBeNull()
  })

  it('the sheet keeps the confirmation it asked, even when an unreachable answer turns the row On', async () => {
    const onChange = jest.fn(
      async (): Promise<HcpAnswersChange> => ({
        ok: false,
        unreachable: true,
        view: answersView('on', { on: true }),
        message: { key: 'AnswersUnreachable' },
      })
    )
    const tree = show(<HcpAnswersRow view={answersView('off')} onChange={onChange} />)
    fireEvent.press(switchOf(tree))
    fireEvent.press(tree.getByTestId(id('HcpAnswersConfirm')))
    await waitFor(() => expect(tree.getByTestId(id('HcpAnswersOutcome'))).toBeTruthy())
    // Still the turn-on sheet, and pressing again sends on again.
    expect(tree.getByText(en('AnswersOnTitle', name))).toBeTruthy()
    fireEvent.press(tree.getByTestId(id('HcpAnswersConfirm')))
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(2))
    expect(onChange.mock.calls).toEqual([['on'], ['on']])
    fireEvent.press(tree.getByTestId(id('HcpAnswersKeep')))
    expect(tree.getByTestId(id('HcpAnswersUnconfirmed'))).toBeTruthy()
  })
})

describe('HcpAnswersSheet', () => {
  const confirmOn = answersView('off').confirm!
  const props = (onChange: () => Promise<HcpAnswersChange>) => ({
    confirm: confirmOn,
    onChange: jest.fn(onChange),
    onSettled: jest.fn(),
    onKeep: jest.fn(),
    onDone: jest.fn(),
  })

  it('ok: calls onDone once, and both buttons stay off', async () => {
    const p = props(async () => answersDone('on'))
    const tree = show(<HcpAnswersSheet {...p} />)
    fireEvent.press(tree.getByTestId(id('HcpAnswersConfirm')))
    await waitFor(() => expect(p.onDone).toHaveBeenCalledTimes(1))
    expect(p.onSettled).toHaveBeenCalledWith(answersDone('on'))
    expect(disabled(tree, 'HcpAnswersConfirm')).toBe(true)
    expect(disabled(tree, 'HcpAnswersKeep')).toBe(true)
    expect(tree.queryByTestId(id('HcpAnswersOutcome'))).toBeNull()
  })

  it.each<[string, Exclude<HcpAnswersChange, { ok: true }> | 'throw', AnswersCopyKey, boolean]>([
    [
      'locked',
      { ok: false, locked: true, view: answersView('offForGood'), message: { key: 'AnswersLocked' } },
      'AnswersLocked',
      true,
    ],
    [
      'refused',
      { ok: false, refused: 'forbidden', view: answersView('off'), message: { key: 'AnswersRefused' } },
      'AnswersRefused',
      true,
    ],
    [
      'not saved',
      { ok: false, notSaved: true, view: answersView('off'), message: { key: 'AnswersNotSaved' } },
      'AnswersNotSaved',
      false,
    ],
    [
      'unreachable',
      { ok: false, unreachable: true, view: answersView('on', { on: true }), message: { key: 'AnswersUnreachable' } },
      'AnswersUnreachable',
      false,
    ],
    ['off', { ok: false, off: true }, 'AnswersUnreachable', false],
    ['a throw', 'throw', 'AnswersUnreachable', false],
  ])('%s: its line, and the change button %s', async (_, answer, key, spent) => {
    const p = props(async () => {
      if (answer === 'throw') throw new Error('store failed')
      return answer
    })
    const tree = show(<HcpAnswersSheet {...p} />)
    fireEvent.press(tree.getByTestId(id('HcpAnswersConfirm')))
    await waitFor(() => expect(tree.getByTestId(id('HcpAnswersOutcome'))).toBeTruthy())
    expect(tree.getByTestId(id('HcpAnswersOutcome')).props.accessibilityLabel).toBe(en(key))
    expect(disabled(tree, 'HcpAnswersConfirm')).toBe(spent)
    expect(disabled(tree, 'HcpAnswersKeep')).toBe(false)
    expect(p.onDone).not.toHaveBeenCalled()
  })

  it('once while a change is open: a second press sends nothing, and both buttons are disabled', async () => {
    let answer: (c: HcpAnswersChange) => void = () => undefined
    const p = props(() => new Promise<HcpAnswersChange>((resolve) => (answer = resolve)))
    const tree = show(<HcpAnswersSheet {...p} />)
    fireEvent.press(tree.getByTestId(id('HcpAnswersConfirm')))
    fireEvent.press(tree.getByTestId(id('HcpAnswersConfirm')))
    await settle()
    expect(p.onChange).toHaveBeenCalledTimes(1)
    expect(disabled(tree, 'HcpAnswersConfirm')).toBe(true)
    expect(disabled(tree, 'HcpAnswersKeep')).toBe(true)
    await act(async () => answer(answersDone('on')))
    expect(p.onDone).toHaveBeenCalledTimes(1)
  })

  // control: once the open change answers unreachable, the button can be pressed again: "once while open", not "once".
  it('control: after an unreachable answer, a second press does send', async () => {
    const p = props(async () => ({
      ok: false,
      unreachable: true,
      view: answersView('on', { on: true }),
      message: { key: 'AnswersUnreachable' },
    }))
    const tree = show(<HcpAnswersSheet {...p} />)
    fireEvent.press(tree.getByTestId(id('HcpAnswersConfirm')))
    await waitFor(() => expect(tree.getByTestId(id('HcpAnswersOutcome'))).toBeTruthy())
    fireEvent.press(tree.getByTestId(id('HcpAnswersConfirm')))
    await waitFor(() => expect(p.onChange).toHaveBeenCalledTimes(2))
  })

  it('names a line for every case that is not ok, and only refusals and locks are final', () => {
    expect(answersFailureCase(undefined)).toBe('threw')
    expect(answersFailureCase({ ok: false, off: true })).toBe('off')
    expect(
      Object.entries(ANSWERS_SHEET_OUTCOMES)
        .filter(([, o]) => o.spent)
        .map(([k]) => k)
    ).toEqual(['locked', 'refused'])
  })
})

describe("HcpAnswersRow: turning on always asks for the phone's lock before approving", () => {
  beforeEach(() => mockConfirmOwner.mockClear())

  const openOn = () => {
    const onChange = jest.fn(async () => answersDone('on'))
    const tree = show(<HcpAnswersRow view={answersView('off')} onChange={onChange} />)
    fireEvent.press(switchOf(tree))
    const press = () =>
      act(async () => {
        fireEvent.press(tree.getByTestId(id('HcpAnswersConfirm')))
      })
    return { tree, onChange, press }
  }

  it('"Turn on" asks for the lock, with the sheet\'s own title, and sends on when it confirms', async () => {
    mockConfirmOwner.mockResolvedValueOnce({ ok: true })
    const { tree, onChange, press } = openOn()
    await press()
    expect(mockConfirmOwner).toHaveBeenCalledWith(en('AnswersOnTitle', name))
    expect(onChange).toHaveBeenCalledWith('on')
    expect(mockConfirmOwner.mock.invocationCallOrder[0]).toBeLessThan(onChange.mock.invocationCallOrder[0])
    await waitFor(() => expect(sheetOpen(tree)).toBe(false))
  })

  it('a cancel at the lock sends nothing, says nothing, and the sheet stays with its buttons', async () => {
    mockConfirmOwner.mockResolvedValueOnce({ ok: false, reason: 'cancelled' })
    const { tree, onChange, press } = openOn()
    await press()
    expect(onChange).not.toHaveBeenCalled()
    expect(sheetOpen(tree)).toBe(true)
    expect(tree.queryByTestId(id('OwnerCheckLine'))).toBeNull()
    expect(disabled(tree, 'HcpAnswersConfirm')).toBe(false)
  })

  it('a failed check sends nothing and says so; the next try that confirms sends on', async () => {
    mockConfirmOwner.mockResolvedValueOnce({ ok: false, reason: 'failed' })
    const { tree, onChange, press } = openOn()
    await press()
    expect(onChange).not.toHaveBeenCalled()
    expect(tree.getByTestId(id('OwnerCheckLine'))).toBeTruthy()
    // control: the same sheet, the lock confirming this time.
    mockConfirmOwner.mockResolvedValueOnce({ ok: true })
    await press()
    expect(onChange).toHaveBeenCalledWith('on')
  })

  it('a phone with no screen lock sends nothing', async () => {
    mockConfirmOwner.mockResolvedValueOnce({ ok: false, reason: 'unavailable' })
    const { tree, onChange, press } = openOn()
    await press()
    expect(onChange).not.toHaveBeenCalled()
    expect(tree.getByTestId(id('OwnerCheckLine'))).toBeTruthy()
  })

  it('"Turn off" narrows what the agent may do and asks for nothing more', async () => {
    const onChange = jest.fn(async () => answersDone('offForGood'))
    const tree = show(<HcpAnswersRow view={answersView('on')} onChange={onChange} />)
    fireEvent.press(switchOf(tree))
    await act(async () => {
      fireEvent.press(tree.getByTestId(id('HcpAnswersConfirm')))
    })
    expect(onChange).toHaveBeenCalledWith('off')
    expect(mockConfirmOwner).not.toHaveBeenCalled()
  })
})
