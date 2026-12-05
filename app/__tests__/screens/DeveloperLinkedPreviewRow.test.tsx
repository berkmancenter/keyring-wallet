/**
 * Developer options open the linked agents preview (plan §11 Q11): the example views, reached only from here.
 */
import { AuthProvider, MainContainer, ContainerProvider, Screens, StoreProvider, ThemeProvider } from '@bifold/core'
import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { container } from 'tsyringe'

import { KeyRingThemeNames } from '@/constants'
import { initialState, reducer } from '@/store'
import { themes } from '@/theme'
import Developer from '../../src/screens/Developer'

const mockNavigate = jest.fn()
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => ({ navigate: mockNavigate }),
}))

const id = (key: string) => `com.ariesbifold:id/${key}`

const show = () => {
  const context = new MainContainer(container.createChildContainer()).init()
  return render(
    <ContainerProvider value={context}>
      <StoreProvider initialState={initialState} reducer={reducer}>
        <ThemeProvider themes={themes} defaultThemeName={KeyRingThemeNames.KeyRing}>
          <AuthProvider>
            <Developer />
          </AuthProvider>
        </ThemeProvider>
      </StoreProvider>
    </ContainerProvider>,
  )
}

describe('the linked agents preview row', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => null)
  })
  afterEach(() => {
    jest.restoreAllMocks()
    mockNavigate.mockClear()
  })

  test('the row opens the preview, and nothing opens before it is pressed', () => {
    const tree = show()
    const row = tree.getByTestId(id('DeveloperLinkedAgentsPreview'))
    expect(mockNavigate).not.toHaveBeenCalled()
    fireEvent.press(row)
    expect(mockNavigate).toHaveBeenCalledTimes(1)
    expect(mockNavigate).toHaveBeenCalledWith(Screens.LinkedAgentsPreview)
  })
})
