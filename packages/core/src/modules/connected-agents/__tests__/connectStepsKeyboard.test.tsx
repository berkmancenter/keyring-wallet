/**
 * The connect's naming form and its number step above the keyboard: the same way as the HCP name step (#1447), which the
 * two had been left out of. keyboard-controller's view, padding, offset by where it starts on screen, measured.
 */
import { HeaderHeightContext } from '@react-navigation/elements'
import { act, fireEvent, render, within } from '@testing-library/react-native'
import React from 'react'
import { type LayoutChangeEvent, Platform, ScrollView, View } from 'react-native'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import ConnectAgentForm from '../screens/ConnectAgentForm'
import ConnectNumberView from '../screens/ConnectNumberView'

const id = (key: string) => testIdWithKey(key)
const HEADER = 91
// Where the avoider starts on screen: below the status bar and the header.
const ON_SCREEN = 153
type Measured = {
  measureInWindow?: (cb: (x: number, y: number) => void) => void
  measure?: (cb: (x: number, y: number, w: number, h: number, pageX: number, pageY: number) => void) => void
}
const submit = jest.fn()
const onContinue = jest.fn()
const STEPS = {
  ConnectNumber: {
    draw: () => <ConnectNumberView cells={4} onSubmit={submit} onCancel={jest.fn()} />,
    field: 'ConnectNumberField',
    buttons: ['ConnectNumberContinue', 'ConnectNumberCancel'],
  },
  ConnectAgentForm: {
    draw: () => (
      <ConnectAgentForm
        {...({
          guard: 'ok',
          memories: [],
          personas: [],
          onContinue,
          onCreateMemory: jest.fn(),
          onClose: jest.fn(),
          onOpenMyVta: jest.fn(),
          onJoinCommunity: jest.fn(),
          onCheckAgain: jest.fn(),
        } as unknown as React.ComponentProps<typeof ConnectAgentForm>)}
      />
    ),
    field: 'ConnectAgentName',
    buttons: ['ConnectAgentContinue'],
  },
}
type Step = keyof typeof STEPS
const show = (step: Step) =>
  render(
    <BasicAppContext>
      <HeaderHeightContext.Provider value={HEADER}>{STEPS[step].draw()}</HeaderHeightContext.Provider>
    </BasicAppContext>
  )
// keyboard-controller's avoider is a plain View under its jest mock: the View that carries the step's testID.
const avoiderOf = (tree: ReturnType<typeof render>, step: Step) => {
  const views = tree.UNSAFE_queryAllByType(View).filter((v) => v.props.testID === id(step))
  expect(views).toHaveLength(1)
  return views[0]
}
// The avoider answers ON_SCREEN, every other View 0: a measurement of the wrong view gives 0, none leaves the header's.
const layOut = (tree: ReturnType<typeof render>, step: Step) => {
  const avoider = avoiderOf(tree, step)
  for (const view of tree.UNSAFE_queryAllByType(View)) {
    const instance = view.instance as Measured | null
    if (!instance) continue
    const y = view === avoider ? ON_SCREEN : 0
    instance.measureInWindow = (cb) => cb(0, y)
    instance.measure = (cb) => cb(0, 0, 400, 600, 0, y)
  }
  const { onLayout } = avoider.props as { onLayout?: (e: LayoutChangeEvent) => void }
  expect(onLayout).toBeDefined()
  act(() => onLayout?.({ nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 600 } } } as LayoutChangeEvent))
}

describe.each(Object.keys(STEPS) as Step[])('%s', (step) => {
  it('its buttons are inside a keyboard avoider that pads, with the field', () => {
    const avoider = avoiderOf(show(step), step)
    expect(avoider.props.behavior).toBe('padding')
    for (const key of [STEPS[step].field, ...STEPS[step].buttons])
      expect(within(avoider).getByTestId(id(key))).toBeTruthy()
  })

  it("once laid out, offset by where it starts on screen, measured, not by the header's height", () => {
    const tree = show(step)
    layOut(tree, step)
    expect(avoiderOf(tree, step).props.keyboardVerticalOffset).toBe(ON_SCREEN)
  })

  it("CONTROL: until it is laid out, by the header's height", () => {
    expect(avoiderOf(show(step), step).props.keyboardVerticalOffset).toBe(HEADER)
  })

  it('on Android too: pads, offset as measured', () => {
    const os = Platform.OS
    Platform.OS = 'android'
    try {
      const tree = show(step)
      expect(avoiderOf(tree, step).props.behavior).toBe('padding')
      layOut(tree, step)
      expect(avoiderOf(tree, step).props.keyboardVerticalOffset).toBe(ON_SCREEN)
    } finally {
      Platform.OS = os
    }
  })

  it('what is above the buttons scrolls, the buttons do not, and a tap there still works with the keyboard up', () => {
    const tree = show(step)
    const [scroll] = tree.UNSAFE_queryAllByType(ScrollView)
    expect(scroll.props.keyboardShouldPersistTaps).toBe('handled')
    expect(within(scroll).getByTestId(id(STEPS[step].field))).toBeTruthy()
    for (const key of STEPS[step].buttons) expect(within(scroll).queryByTestId(id(key))).toBeNull()
  })
})

it('the number step still sends the number typed', () => {
  const tree = show('ConnectNumber')
  fireEvent.changeText(tree.getByTestId(id('ConnectNumberField')), '4821')
  fireEvent.press(tree.getByTestId(id('ConnectNumberContinue')))
  expect(submit).toHaveBeenCalledWith('4821')
})

it('the naming form still continues with the name given', () => {
  const tree = show('ConnectAgentForm')
  fireEvent.changeText(tree.getByTestId(id('ConnectAgentName')), '  Notes helper ')
  fireEvent.press(tree.getByTestId(id('ConnectAgentContinue')))
  expect(onContinue).toHaveBeenCalledWith(expect.objectContaining({ name: 'Notes helper' }))
})
