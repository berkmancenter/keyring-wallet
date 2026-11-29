/**
 * Keep it connected's question (plan §6, step 7.28, D42; canvas frame 5c), as a view: the containers open it only while
 * the agent is temporary and pass the phone's face or fingerprint check as `confirm`, the one biometric of the flow
 * (the act itself takes none). Sheet → "Keep connected" → one biometric → the act; "Not now" sends nothing.
 */
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import en from '../../../localization/en/en.json'
import { testIdWithKey } from '../../../utils/testable'
import { PROPOSED_COPY } from '../proposedCopy'
import KeepConnectedSheet, { KeepConnectedSheetProps } from '../screens/KeepConnectedSheet'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const id = (key: string) => testIdWithKey(key)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)

const sheet = (over: Partial<KeepConnectedSheetProps> = {}) => {
  const props: KeepConnectedSheetProps = {
    name: 'Notes helper',
    confirm: jest.fn(async () => true),
    onConfirmed: jest.fn(),
    onNotNow: jest.fn(),
    ...over,
  }
  return { props, tree: show(<KeepConnectedSheet {...props} />) }
}
const keep = async (tree: ReturnType<typeof show>) => {
  await act(async () => {
    fireEvent.press(tree.getByTestId(id('KeepConnectedSheetConfirm')))
  })
}

describe('KeepConnectedSheet', () => {
  it("draws §6's words: the title with the name, the body, Keep connected and Not now, none of them proposed", () => {
    const { tree } = sheet()
    expect(tree.getByText('ConnectedAgents.KeepConnectedTitle')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.KeepConnectedBody')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.KeepConnectedConfirm')).toBeTruthy()
    expect(tree.getByText('Global.NotNow')).toBeTruthy()
    // Settled words (§6 quotes them), so none is listed as proposed.
    for (const key of ['KeepConnectedTitle', 'KeepConnectedBody', 'KeepConnectedConfirm']) {
      expect([key, key in PROPOSED_COPY]).toEqual([key, false])
      expect([key, typeof (en.ConnectedAgents as Record<string, string>)[key]]).toEqual([key, 'string'])
    }
  })

  it('Keep connected asks the biometric exactly once, then hands on once', async () => {
    const { props, tree } = sheet()
    await keep(tree)
    expect(props.confirm).toHaveBeenCalledTimes(1)
    expect(props.onConfirmed).toHaveBeenCalledTimes(1)
    expect(props.onNotNow).not.toHaveBeenCalled()
    // Once confirmed, a second press asks nothing more and hands on nothing more.
    await keep(tree)
    expect(props.confirm).toHaveBeenCalledTimes(1)
    expect(props.onConfirmed).toHaveBeenCalledTimes(1)
  })

  // A press while the check is still open (the biometric prompt up, not answered) must not ask a second time: the
  // first answer is the only one, and it hands on once.
  it('a second press while the biometric is still asking asks nothing more: one check, one hand-on', async () => {
    let answer: (passed: boolean) => void = () => undefined
    const confirm = jest.fn(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve
        })
    )
    const { props, tree } = sheet({ confirm })
    fireEvent.press(tree.getByTestId(id('KeepConnectedSheetConfirm')))
    fireEvent.press(tree.getByTestId(id('KeepConnectedSheetConfirm')))
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(props.onConfirmed).not.toHaveBeenCalled()
    await act(async () => {
      answer(true)
    })
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(props.onConfirmed).toHaveBeenCalledTimes(1)
  })

  it('a declined check hands on nothing and leaves the question open; a check that throws is declined', async () => {
    const declined = sheet({ confirm: jest.fn(async () => false) })
    await keep(declined.tree)
    expect(declined.props.onConfirmed).not.toHaveBeenCalled()
    expect(declined.tree.getByTestId(id('KeepConnectedSheetConfirm'))).toBeTruthy()
    const threw = sheet({
      confirm: jest.fn(async () => {
        throw new Error('biometric unavailable')
      }),
    })
    await keep(threw.tree)
    expect(threw.props.onConfirmed).not.toHaveBeenCalled()
  })

  it('// control: Not now sends nothing: no biometric, no hand-on, only onNotNow', () => {
    const { props, tree } = sheet()
    fireEvent.press(tree.getByTestId(id('KeepConnectedSheetNotNow')))
    expect(props.onNotNow).toHaveBeenCalledTimes(1)
    expect(props.confirm).not.toHaveBeenCalled()
    expect(props.onConfirmed).not.toHaveBeenCalled()
  })

  it("the act's line spends Keep connected: drawn in its place, and Not now still closes", () => {
    const { props, tree } = sheet({ line: { key: 'KeepNotSaved', name: 'Notes helper' } })
    expect(tree.getByTestId(id('KeepConnectedSheetLine'))).toBeTruthy()
    expect(tree.queryByTestId(id('KeepConnectedSheetConfirm'))).toBeNull()
    fireEvent.press(tree.getByTestId(id('KeepConnectedSheetNotNow')))
    expect(props.onNotNow).toHaveBeenCalledTimes(1)
    expect(props.confirm).not.toHaveBeenCalled()
  })
})
