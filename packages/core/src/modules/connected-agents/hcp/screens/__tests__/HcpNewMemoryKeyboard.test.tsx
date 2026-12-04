/**
 * The HCP new memory above the keyboard (Alberto and d3: the keyboard covered Save): the HCP name step's way (#1447).
 * keyboard-controller's view, padding, offset by where it starts on screen, measured.
 */
import { HeaderHeightContext } from '@react-navigation/elements'
import { act, fireEvent, render, within } from '@testing-library/react-native'
import React from 'react'
import { type LayoutChangeEvent, Platform, ScrollView, View } from 'react-native'

import { BasicAppContext } from '../../../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../../../utils/testable'
import HcpNewMemoryView from '../HcpNewMemoryView'

const id = (key: string) => testIdWithKey(key)
const HEADER = 91
// Where the avoider starts on screen: below the status bar and the header.
const ON_SCREEN = 153
type Measured = {
  measureInWindow?: (cb: (x: number, y: number) => void) => void
  measure?: (cb: (x: number, y: number, w: number, h: number, pageX: number, pageY: number) => void) => void
}
const show = (onSave = jest.fn(async () => ({ ok: true as const, entry: {} }))) =>
  render(
    <BasicAppContext>
      <HeaderHeightContext.Provider value={HEADER}>
        <HcpNewMemoryView name="Notes helper" onSave={onSave} onDone={jest.fn()} />
      </HeaderHeightContext.Provider>
    </BasicAppContext>
  )
// keyboard-controller's avoider is a plain View under its jest mock: the View that carries the screen's testID.
const avoiderOf = (tree: ReturnType<typeof render>) => {
  const views = tree.UNSAFE_queryAllByType(View).filter((v) => v.props.testID === id('HcpNewMemory'))
  expect(views).toHaveLength(1)
  return views[0]
}
// The avoider answers ON_SCREEN, every other View 0: a measurement of the wrong view gives 0, none leaves the header's.
const layOut = (tree: ReturnType<typeof render>) => {
  const avoider = avoiderOf(tree)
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

describe('the HCP new memory', () => {
  it('Save is inside a keyboard avoider that pads, with the field, and is not in what scrolls', () => {
    const tree = show()
    const avoider = avoiderOf(tree)
    expect(avoider.props.behavior).toBe('padding')
    expect(within(avoider).getByTestId(id('HcpNewMemoryField'))).toBeTruthy()
    expect(within(avoider).getByTestId(id('HcpNewMemorySave'))).toBeTruthy()
    const [scroll] = tree.UNSAFE_queryAllByType(ScrollView)
    expect(within(scroll).getByTestId(id('HcpNewMemoryField'))).toBeTruthy()
    expect(within(scroll).queryByTestId(id('HcpNewMemorySave'))).toBeNull()
  })

  it("once laid out, offset by where it starts on screen, measured, not by the header's height", () => {
    const tree = show()
    layOut(tree)
    expect(avoiderOf(tree).props.keyboardVerticalOffset).toBe(ON_SCREEN)
  })

  it("CONTROL: until it is laid out, by the header's height", () => {
    expect(avoiderOf(show()).props.keyboardVerticalOffset).toBe(HEADER)
  })

  it('on Android too: pads, offset as measured', () => {
    const os = Platform.OS
    Platform.OS = 'android'
    try {
      const tree = show()
      expect(avoiderOf(tree).props.behavior).toBe('padding')
      layOut(tree)
      expect(avoiderOf(tree).props.keyboardVerticalOffset).toBe(ON_SCREEN)
    } finally {
      Platform.OS = os
    }
  })

  it('still saves what was typed', async () => {
    const onSave = jest.fn(async () => ({ ok: true as const, entry: {} }))
    const tree = show(onSave)
    fireEvent.changeText(tree.getByTestId(id('HcpNewMemoryField')), 'Prefers a window seat')
    await act(async () => fireEvent.press(tree.getByTestId(id('HcpNewMemorySave'))))
    expect(onSave).toHaveBeenCalledWith('Prefers a window seat')
  })
})
