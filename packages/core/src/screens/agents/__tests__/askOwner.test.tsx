/**
 * The owner's confirmation as the agent screens ask it (`askOwner.ts`), and the line a screen draws for a check that
 * did not confirm (`OwnerCheckLine`). Three outcomes are kept apart: a cancel (nothing), a check that ran and did not
 * confirm (its words), and a check that threw (shown, and logged by the error's name).
 */
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { Alert } from 'react-native'

import OwnerCheckLine, {
  ownerCheckFailureOf,
  ownerCheckLineKey,
} from '../../../modules/connected-agents/components/OwnerCheckLine'
import ApproveView from '../../../modules/connected-agents/screens/ApproveView'
import ChangeMemoriesView from '../../../modules/connected-agents/screens/ChangeMemoriesView'
import ExtendSheet from '../../../modules/connected-agents/screens/ExtendSheet'
import KeepConnectedSheet from '../../../modules/connected-agents/screens/KeepConnectedSheet'
import { confirmOwner } from '../../../modules/trust-tasks/module/ownerConfirm'
import { testIdWithKey } from '../../../utils/testable'
import { OWNER_CHECK_LOG_PREFIX, askOwner, askOwnerQuietly } from '../askOwner'

jest.mock('../../../modules/trust-tasks/module/ownerConfirm', () => ({ confirmOwner: jest.fn() }))

const phone = confirmOwner as jest.Mock
const t = ((key: string) => key) as never
let alert: jest.SpyInstance
let warned: jest.SpyInstance

beforeEach(() => {
  phone.mockReset()
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
  warned = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
  alert.mockRestore()
  warned.mockRestore()
})

/** What the phone's check can come to, and what each is for a screen. */
const CASES: Array<[string, () => void, boolean | string, string | undefined]> = [
  ['confirmed', () => phone.mockResolvedValue({ ok: true }), true, undefined],
  ['cancelled', () => phone.mockResolvedValue({ ok: false, reason: 'cancelled' }), false, undefined],
  [
    'failed',
    () => phone.mockResolvedValue({ ok: false, reason: 'failed' }),
    'notConfirmed',
    'CreateAgent.NotConfirmed',
  ],
  [
    'no screen lock',
    () => phone.mockResolvedValue({ ok: false, reason: 'unavailable' }),
    'noScreenLock',
    'ConnectedAgents.NeedsScreenLockIos',
  ],
  ['no answer', () => phone.mockResolvedValue(undefined), 'notConfirmed', 'CreateAgent.NotConfirmed'],
  ['ok that is not true', () => phone.mockResolvedValue({ ok: 'true' }), 'notConfirmed', 'CreateAgent.NotConfirmed'],
  ['a bare true', () => phone.mockResolvedValue(true), 'notConfirmed', 'CreateAgent.NotConfirmed'],
  [
    'a check that throws',
    () => phone.mockRejectedValue(Object.assign(new Error('item 7 of account alice'), { name: 'KeychainError' })),
    'checkError',
    'CreateAgent.NotConfirmed',
  ],
]

describe('askOwnerQuietly: the answer a view draws', () => {
  it.each(CASES)('%s', async (_name, set, answer) => {
    set()
    expect(await askOwnerQuietly('Connect "Notes helper"?')()).toBe(answer)
    // The phone is asked once, with the words the prompt shows, and nothing is said here.
    expect(phone.mock.calls).toEqual([['Connect "Notes helper"?']])
    expect(alert).not.toHaveBeenCalled()
  })

  it('only a check that throws is logged, by its name and never by its message', async () => {
    for (const [name, set] of CASES) {
      warned.mockClear()
      phone.mockReset()
      set()
      await askOwnerQuietly('reason')()
      expect([name, warned.mock.calls]).toEqual([
        name,
        name === 'a check that throws' ? [[`${OWNER_CHECK_LOG_PREFIX} the check threw: KeychainError`]] : [],
      ])
    }
    expect(OWNER_CHECK_LOG_PREFIX).toBe('[ConnectedAgents:OwnerCheck]')
  })

  it('a thrown value that is not an error is logged by its kind', async () => {
    phone.mockRejectedValue('a string')
    expect(await askOwnerQuietly('reason')()).toBe('checkError')
    expect(warned.mock.calls).toEqual([[`${OWNER_CHECK_LOG_PREFIX} the check threw: string`]])
  })
})

describe('askOwner: the same check for a caller whose view draws no line', () => {
  it.each(CASES)('%s', async (_name, set, answer, words) => {
    set()
    expect(await askOwner(t, 'reason')()).toBe(answer === true)
    // A failure is told in an alert with the line's own words (the iPhone form here); a cancel and a yes say nothing.
    expect(alert.mock.calls).toEqual(words ? [[words === 'ConnectedAgents.NeedsScreenLockIos' ? NO_LOCK : words]] : [])
  })
  const NO_LOCK = ownerCheckLineKey('noScreenLock')
})

describe('the line', () => {
  it('names its words by the failure and the platform', () => {
    expect(ownerCheckLineKey('notConfirmed', 'ios')).toBe('CreateAgent.NotConfirmed')
    expect(ownerCheckLineKey('notConfirmed', 'android')).toBe('CreateAgent.NotConfirmed')
    expect(ownerCheckLineKey('checkError', 'android')).toBe('CreateAgent.NotConfirmed')
    expect(ownerCheckLineKey('noScreenLock', 'ios')).toBe('ConnectedAgents.NeedsScreenLockIos')
    expect(ownerCheckLineKey('noScreenLock', 'android')).toBe('ConnectedAgents.NeedsScreenLockAndroid')
  })

  it('reads a failure out of an answer, and nothing out of true, false or anything else', () => {
    expect(['notConfirmed', 'noScreenLock', 'checkError'].map(ownerCheckFailureOf)).toEqual([
      'notConfirmed',
      'noScreenLock',
      'checkError',
    ])
    for (const other of [true, false, undefined, null, 'cancelled', 'failed', '', {}, 1])
      expect(ownerCheckFailureOf(other)).toBeUndefined()
  })

  it('draws nothing without a failure, and the words with one, announced as an alert', () => {
    const none = render(<OwnerCheckLine />)
    expect(none.toJSON()).toBeNull()
    const line = render(<OwnerCheckLine failure="notConfirmed" />).getByTestId(testIdWithKey('OwnerCheckLine'))
    expect(line).toHaveTextContent('CreateAgent.NotConfirmed', { exact: false })
    expect(line.props.accessibilityRole).toBe('alert')
  })

  it('the new sentences are in the three languages, each naming the phone and how to set a lock', () => {
    for (const lang of ['en', 'fr', 'pt-br'] as const) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const words = require(`../../../localization/${lang}/${lang}.json`).ConnectedAgents as Record<string, string>
      expect(words.NeedsScreenLockIos).toMatch(/Face ID.*Touch ID/)
      expect(words.NeedsScreenLockAndroid).not.toMatch(/Face ID|Touch ID/)
      expect(words.NeedsScreenLockIos).not.toBe(words.NeedsScreenLockAndroid)
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const en = require('../../../localization/en/en.json').ConnectedAgents as Record<string, string>
    expect(en.NeedsScreenLockIos).toBe(
      "Keyring checks it's you with your phone's lock before an AI agent gets access. Turn on Face ID, Touch ID or a passcode in Settings first."
    )
    expect(en.NeedsScreenLockAndroid).toBe(
      "Keyring checks it's you with your phone's lock before an AI agent gets access. Turn on a fingerprint, face unlock or a screen lock in Settings first."
    )
  })
})

// Each view, given a confirmation directly: what it draws for each answer, and for a confirmation that itself throws.
describe('the four views draw the answer under their own button', () => {
  const id = testIdWithKey
  const press = async (view: ReturnType<typeof render>, testId: string) => {
    await act(async () => {
      fireEvent.press(view.getByTestId(id(testId)))
    })
  }
  const VIEWS: Array<{
    name: string
    line: string
    /** The act's own button, pressed again for another try. */
    button: string
    /** Mounts the view over `confirm`, presses its act, and hands back what the act would have called. */
    run: (confirm: () => Promise<unknown>) => Promise<{ view: ReturnType<typeof render>; acted: jest.Mock }>
  }> = [
    {
      name: 'Approve',
      line: 'ConnectApproveCheckLine',
      button: 'ConnectApproveButton',
      run: async (confirm) => {
        const acted = jest.fn()
        const view = render(
          <ApproveView
            name="Notes helper"
            memoryNames={['Work']}
            purposes={['personalisation']}
            until="2:30 pm"
            confirm={confirm as never}
            onApproved={acted}
          />
        )
        await press(view, 'ConnectApproveButton')
        return { view, acted }
      },
    },
    {
      name: 'Extend',
      line: 'ExtendSheetCheckLine',
      button: 'ExtendSheetConfirm',
      run: async (confirm) => {
        const acted = jest.fn(async () => undefined)
        const view = render(
          <ExtendSheet
            name="Notes helper"
            until="6:30 pm"
            confirm={confirm as never}
            onConfirmed={acted}
            onNotNow={jest.fn()}
          />
        )
        await press(view, 'ExtendSheetConfirm')
        return { view, acted }
      },
    },
    {
      name: 'Keep it connected',
      line: 'KeepConnectedSheetCheckLine',
      button: 'KeepConnectedSheetConfirm',
      run: async (confirm) => {
        const acted = jest.fn(async () => undefined)
        const view = render(
          <KeepConnectedSheet name="Notes helper" confirm={confirm as never} onConfirmed={acted} onNotNow={jest.fn()} />
        )
        await press(view, 'KeepConnectedSheetConfirm')
        return { view, acted }
      },
    },
    {
      name: 'Change memories, widening',
      line: 'ChangeMemoriesCheckLine',
      button: 'ChangeMemoriesYes',
      run: async (confirm) => {
        const acted = jest.fn(async () => ({ ok: true as const }))
        const view = render(
          <ChangeMemoriesView
            agentName="Notes helper"
            memories={[
              { id: 'm-a', name: 'Work', containsOthers: false },
              { id: 'm-b', name: 'Health', containsOthers: false },
            ]}
            current={['m-a']}
            onCreateMemory={jest.fn()}
            confirm={confirm as never}
            onWiden={acted}
            onNarrow={jest.fn()}
          />
        )
        await act(async () => {
          fireEvent.press(view.getAllByTestId(id('MemoryPickerRow'))[1])
        })
        await press(view, 'ChangeMemoriesYes')
        return { view, acted }
      },
    },
  ]

  it.each(VIEWS)(
    '$name: true acts and draws no line; false (a cancel) does nothing and draws none',
    async ({ run, line }) => {
      const yes = await run(async () => true)
      expect(yes.acted).toHaveBeenCalledTimes(1)
      expect(yes.view.queryByTestId(id(line))).toBeNull()
      const cancelled = await run(async () => false)
      expect(cancelled.acted).not.toHaveBeenCalled()
      expect(cancelled.view.queryByTestId(id(line))).toBeNull()
    }
  )

  it.each(VIEWS)('$name: each failure draws its own words, and nothing is done', async ({ run, line }) => {
    for (const [failure, words] of [
      ['notConfirmed', 'CreateAgent.NotConfirmed'],
      ['noScreenLock', ownerCheckLineKey('noScreenLock')],
      ['checkError', 'CreateAgent.NotConfirmed'],
    ] as const) {
      const { view, acted } = await run(async () => failure)
      expect(acted).not.toHaveBeenCalled()
      expect(view.getByTestId(id(line))).toHaveTextContent(words, { exact: false })
      view.unmount()
    }
  })

  it.each(VIEWS)(
    '$name: a confirmation that itself throws is shown, never taken for a cancel',
    async ({ run, line }) => {
      const { view, acted } = await run(async () => {
        throw new Error('the confirmation broke')
      })
      expect(acted).not.toHaveBeenCalled()
      expect(view.getByTestId(id(line))).toHaveTextContent('CreateAgent.NotConfirmed', { exact: false })
    }
  )

  it.each(VIEWS)(
    '$name: the line goes at the next press, before the phone has answered, so it is never read behind the prompt',
    async ({ run, line, button }) => {
      let answer: (value: unknown) => void = () => undefined
      const confirm = jest
        .fn<Promise<unknown>, []>()
        .mockResolvedValueOnce('notConfirmed')
        .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
      const { view, acted } = await run(confirm)
      expect(view.getByTestId(id(line))).toBeTruthy()
      await press(view, button)
      // The phone is asking now, and has not answered: the old line is already gone.
      expect(confirm).toHaveBeenCalledTimes(2)
      expect(view.queryByTestId(id(line))).toBeNull()
      expect(acted).not.toHaveBeenCalled()
      await act(async () => answer(true))
      expect(acted).toHaveBeenCalledTimes(1)
    }
  )

  it('Change memories: "Not now" after a check that did not confirm ends the question, and the next one starts with no line', async () => {
    const change = VIEWS.find((v) => v.line === 'ChangeMemoriesCheckLine') as (typeof VIEWS)[number]
    const { view, acted } = await change.run(async () => 'notConfirmed')
    expect(view.getByTestId(id(change.line))).toBeTruthy()
    await press(view, 'ChangeMemoriesNo')
    expect(view.queryByTestId(id('ChangeMemoriesSheet'))).toBeNull()
    // The same memory asked again: a new question, with nothing left over from the last.
    await act(async () => {
      fireEvent.press(view.getAllByTestId(id('MemoryPickerRow'))[1])
    })
    expect(view.getByTestId(id('ChangeMemoriesSheet'))).toBeTruthy()
    expect(view.queryByTestId(id(change.line))).toBeNull()
    expect(acted).not.toHaveBeenCalled()
  })

  it.each(VIEWS.filter((v) => v.line !== 'ChangeMemoriesCheckLine'))(
    '$name: once confirmed, the button is spent: a second press asks nothing and acts no more',
    async ({ run, button }) => {
      const confirm = jest.fn(async () => true)
      const { view, acted } = await run(confirm)
      expect(acted).toHaveBeenCalledTimes(1)
      // Two layers, each checked on its own, since either would hide the other's absence: the button is disabled...
      expect(view.getByTestId(id(button)).props.accessibilityState.disabled).toBe(true)
      await press(view, button)
      // ...and its handler, called past the disabled button, does nothing either.
      await act(async () => {
        await view.UNSAFE_getByProps({ testID: id(button) }).props.onPress()
      })
      expect(confirm).toHaveBeenCalledTimes(1)
      expect(acted).toHaveBeenCalledTimes(1)
    }
  )

  it.each(VIEWS.filter((v) => v.line !== 'ChangeMemoriesCheckLine'))(
    '$name: while the phone is asking, a second press asks nothing more, by the disabled button and by its handler alone',
    async ({ run, button }) => {
      let answer: (value: unknown) => void = () => undefined
      const confirm = jest.fn(() => new Promise((resolve) => (answer = resolve)))
      const { view, acted } = await run(confirm)
      expect(confirm).toHaveBeenCalledTimes(1)
      // Two layers, each checked on its own: the button is disabled while the prompt is up...
      expect(view.getByTestId(id(button)).props.accessibilityState.disabled).toBe(true)
      await press(view, button)
      // ...and its handler, called past the disabled button, asks nothing more either.
      await act(async () => {
        await view.UNSAFE_getByProps({ testID: id(button) }).props.onPress()
      })
      expect(confirm).toHaveBeenCalledTimes(1)
      expect(acted).not.toHaveBeenCalled()
      await act(async () => answer(true))
      expect(acted).toHaveBeenCalledTimes(1)
    }
  )

  it('Extend: its own words, with the agent and the time, and "Not now" acts on nothing', async () => {
    const onNotNow = jest.fn()
    const onConfirmed = jest.fn()
    const confirm = jest.fn(async () => true)
    const view = render(
      <ExtendSheet
        name="Notes helper"
        until="6:30 pm"
        confirm={confirm}
        onConfirmed={onConfirmed}
        onNotNow={onNotNow}
      />
    )
    const sheet = view.getByTestId(id('ExtendSheet'))
    expect(sheet).toHaveTextContent('ConnectedAgents.ExtendTitle', { exact: false })
    expect(sheet).toHaveTextContent('ConnectedAgents.ExtendBody', { exact: false })
    expect(view.getByTestId(id('ExtendSheetConfirm'))).toHaveTextContent('ConnectedAgents.Extend', { exact: false })
    await press(view, 'ExtendSheetNotNow')
    expect(onNotNow).toHaveBeenCalledTimes(1)
    expect(confirm).not.toHaveBeenCalled()
    expect(onConfirmed).not.toHaveBeenCalled()
  })

  it("the Extend sheet's words in the three languages name the agent and the time, and none is Approve's", () => {
    for (const lang of ['en', 'fr', 'pt-br']) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const words = require(`../../../localization/${lang}/${lang}.json`).ConnectedAgents as Record<string, string>
      expect(words.ExtendTitle).toContain('{{name}}')
      expect(words.ExtendBody).toContain('{{time}}')
      expect(words.ExtendBody).toMatch(/4/)
      expect(words.ExtendTitle).not.toBe(words.ApproveTitle)
    }
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const en = require('../../../localization/en/en.json').ConnectedAgents as Record<string, string>
    expect(en.ExtendTitle).toBe('Extend "{{name}}"?')
    expect(en.ExtendBody).toBe('It stays connected for 4 more hours, until {{time}}. Nothing else changes.')
  })

  it.each(VIEWS)(
    '$name: an answer that is neither true nor a failure does nothing and draws nothing',
    async ({ run, line }) => {
      for (const answer of ['yes', 1, {}, undefined, 'cancelled']) {
        const { view, acted } = await run(async () => answer)
        expect(acted).not.toHaveBeenCalled()
        expect(view.queryByTestId(id(line))).toBeNull()
        view.unmount()
      }
    }
  )
})
