/**
 * The Menu's version line names an installed update (testers' IN-1205, IN-1207): "… · Update 283.4" when the app says
 * one is installed (`TOKENS.UTIL_APP_UPDATE`, which the app registers from its OTA status), and exactly as before when
 * not. The same line is the developer trigger, which must still work with the update shown.
 */
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import { TOKENS } from '../../src/container-api'
import { AuthContext } from '../../src/contexts/auth'
import { StoreContext } from '../../src/contexts/store'
import Settings from '../../src/screens/Settings'
import { Screens } from '../../src/types/navigators'
import { testIdWithKey } from '../../src/utils/testable'
import authContext from '../contexts/auth'
import { testDefaultState } from '../contexts/store'
import { BasicAppContext } from '../helpers/app'

// The developer trigger (hooks/developer-mode.ts): ten taps count, the eleventh opens Developer options.
const TAPS_TO_DEVELOPER = 11

const show = (update: (() => string | undefined) | undefined) => {
  const navigation = { navigate: jest.fn(), setOptions: jest.fn(), addListener: jest.fn(() => () => undefined) }
  const tree = render(
    <StoreContext.Provider value={[testDefaultState, () => undefined]}>
      <BasicAppContext
        configure={update ? (c) => c.container.registerInstance(TOKENS.UTIL_APP_UPDATE, update) : undefined}
      >
        <AuthContext.Provider value={authContext}>
          <Settings navigation={navigation as never} route={{} as never} />
        </AuthContext.Provider>
      </BasicAppContext>
    </StoreContext.Provider>
  )
  return { tree, navigation }
}

const versionLine = (tree: ReturnType<typeof render>) =>
  (tree.getByTestId(testIdWithKey('Version')).props.children as string[] | string).toString()

describe('the Menu version line (IN-1205, IN-1207)', () => {
  beforeEach(() => jest.clearAllMocks())

  it('with an update installed, it ends with the update: " · Update 283.4"', async () => {
    const { tree } = show(() => '283.4')
    await act(async () => undefined)
    expect(versionLine(tree)).toMatch(/^Settings\.Version .* Settings\.Build \(.*\) · Settings\.Update 283\.4$/)
  })

  it("CONTROL: with none (core's default, the store build's own code), it is exactly as before", async () => {
    const { tree } = show(undefined)
    await act(async () => undefined)
    expect(versionLine(tree)).toMatch(/^Settings\.Version .* Settings\.Build \([^)]*\)$/)
    expect(versionLine(tree)).not.toMatch(/Update/)
  })

  it('an app that cannot tell (its reader throws) shows the line as before', async () => {
    const { tree } = show(() => {
      throw new Error('the loader cannot be read')
    })
    await act(async () => undefined)
    expect(versionLine(tree)).not.toMatch(/Update/)
  })

  it('the developer trigger still works on the line with the update shown', async () => {
    const { tree, navigation } = show(() => '283.4')
    await act(async () => undefined)
    for (let i = 0; i < TAPS_TO_DEVELOPER; i++) {
      fireEvent.press(tree.getByTestId(testIdWithKey('Version')))
    }
    expect(navigation.navigate).toHaveBeenCalledWith(Screens.Developer)
  })

  it('CONTROL: one tap fewer does not open it', async () => {
    const { tree, navigation } = show(() => '283.4')
    await act(async () => undefined)
    for (let i = 0; i < TAPS_TO_DEVELOPER - 1; i++) {
      fireEvent.press(tree.getByTestId(testIdWithKey('Version')))
    }
    expect(navigation.navigate).not.toHaveBeenCalledWith(Screens.Developer)
  })
})
