/**
 * "Memory saved." shows once a memory is saved, also when the person left the screen before the save finished.
 */
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import Toast from 'react-native-toast-message'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import type { HcpAddMemoryResult } from '../../../modules/connected-agents/hcp/newMemory'
import { testIdWithKey } from '../../../utils/testable'
import HcpNewMemoryScreen from '../HcpNewMemoryScreen'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
let mockSave: (input: unknown) => Promise<HcpAddMemoryResult>
jest.mock('../../../modules/connected-agents/hcp/hooks', () => ({
  useHcpActions: () => ({ newMemory: (input: unknown) => mockSave(input) }),
}))
jest.mock('../../../modules/trust-tasks/screens/aboveTabBar', () => ({ useToastAboveTabBar: () => 0 }))

const id = testIdWithKey
const SAVED: HcpAddMemoryResult = { ok: true, entry: {} }
const NOT_SAVED: HcpAddMemoryResult = { ok: false, unreachable: true, message: { key: 'MemoryNotSaved' } }

/** A save that answers only when the test says. */
const held = () => {
  let answer: (result: HcpAddMemoryResult) => void = () => undefined
  mockSave = () => new Promise((resolve) => (answer = resolve))
  return (result: HcpAddMemoryResult) => act(async () => answer(result))
}

const open = () => {
  const navigation = { goBack: jest.fn() }
  const tree = render(
    <BasicAppContext>
      <HcpNewMemoryScreen
        navigation={navigation as never}
        route={{ key: 'r', name: 'r', params: { id: 'did:key:z6MkNotes', name: 'Notes helper' } } as never}
      />
    </BasicAppContext>
  )
  fireEvent.changeText(tree.getByTestId(id('HcpNewMemoryField')), 'I prefer short answers.')
  fireEvent.press(tree.getByTestId(id('HcpNewMemorySave')))
  return { tree, navigation }
}
const saidSaved = () => (Toast.show as jest.Mock).mock.calls.filter(([o]) => /Memory saved/.test(o?.text1 ?? '')).length

beforeEach(() => {
  jest.spyOn(Toast, 'show').mockImplementation(() => undefined)
})
afterEach(() => jest.restoreAllMocks())

it('saved after the person left: "Memory saved." shows once', async () => {
  const answer = held()
  const { tree } = open()
  tree.unmount()
  await answer(SAVED)
  expect(saidSaved()).toBe(1)
})

it('CONTROL: saved while the screen is shown: "Memory saved." shows once, and the screen goes back', async () => {
  const answer = held()
  const { navigation } = open()
  await answer(SAVED)
  expect(saidSaved()).toBe(1)
  expect(navigation.goBack).toHaveBeenCalledTimes(1)
})

it('CONTROL: not saved after the person left: nothing says it was', async () => {
  const answer = held()
  const { tree } = open()
  tree.unmount()
  await answer(NOT_SAVED)
  expect(saidSaved()).toBe(0)
})
