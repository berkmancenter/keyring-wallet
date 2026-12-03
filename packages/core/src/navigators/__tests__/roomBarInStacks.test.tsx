/**
 * A room's bar title (RoomBarTitle) in a REAL stack with the app's own bar (useDefaultStackOptions): the room screen puts
 * it there itself, in both places a room is registered (Messages' stack, and roomScreens in My Agent's), and a tap on it
 * pushes the details, with Back in the bar.
 */
import { NavigationContainer } from '@react-navigation/native'
import { createStackNavigator } from '@react-navigation/stack'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../__tests__/helpers/app'
import { useTheme } from '../../contexts/theme'
import { createSampleRoomsService } from '../../modules/rooms/sample/sampleRooms'
import { Screens } from '../../types/navigators'
import { testIdWithKey } from '../../utils/testable'
import { useDefaultStackOptions } from '../defaultStackOptions'
import MessageStack from '../MessageStack'
import { roomScreens } from '../VtaStack'

jest.unmock('@react-navigation/native')
jest.unmock('@react-navigation/core')
jest.mock('@bifold/credo-tsp-adapter', () => ({}))
jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))
let mockService: unknown
jest.mock('../../modules/rooms/useRoomsService', () => ({ useRoomsService: () => mockService }))
jest.mock('../../screens/Messages', () => ({ __esModule: true, default: () => null }))

const id = (key: string) => testIdWithKey(key)
const ROOM = 'did:webvh:sample:planning'
const Stack = createStackNavigator()
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 1000)))

// roomScreens in a stack of the app's options, as the stack My Agent shows.
const AgentRooms: React.FC = () => {
  const options = useDefaultStackOptions(useTheme() as never)
  return (
    <Stack.Navigator screenOptions={options}>
      <Stack.Screen name="Home" component={() => null} />
      {roomScreens(Stack as never, { t: (key: string) => key, options: {} as never })}
    </Stack.Navigator>
  )
}
const Outer = createStackNavigator()
const show = async (name: string, Inside: React.FC) => {
  mockService = createSampleRoomsService()
  const initialState = {
    routes: [
      {
        name,
        state: {
          index: 1,
          routes: [
            { name: name === 'messages' ? Screens.Messages : 'Home' },
            { name: Screens.Room, params: { roomId: ROOM } },
          ],
        },
      },
    ],
  }
  const tree = render(
    <BasicAppContext>
      <NavigationContainer initialState={initialState as never}>
        <Outer.Navigator screenOptions={{ headerShown: false }}>
          <Outer.Screen name={name} component={Inside as never} />
        </Outer.Navigator>
      </NavigationContainer>
    </BasicAppContext>
  )
  await waitFor(() => tree.getByTestId(id('RoomBarName')), { timeout: 8000 })
  return tree
}

describe("a room's bar title, in a real stack", () => {
  it.each([
    ['messages', MessageStack as unknown as React.FC],
    ['myAgent', AgentRooms],
  ])('%s: names the room, and a tap opens its details', async (name, Inside) => {
    const tree = await show(name, Inside)
    expect(tree.getByTestId(id('RoomBarName'))).toHaveTextContent('Planning')
    expect(tree.getByTestId(id('RoomBarWhere'))).toHaveTextContent(/ · /)
    expect(tree.queryByTestId(id('RoomHeader'))).toBeNull()
    // Beside Back, never in place of it.
    expect(tree.getAllByLabelText('Global.Back').length).toBeGreaterThan(0)
    expect(tree.queryByTestId(id('RoomInfo'))).toBeNull()
    fireEvent.press(tree.getByTestId(id('RoomDetailsOpen')))
    await settle()
    expect(tree.getByTestId(id('RoomInfo'))).toBeTruthy()
    // The details keep the card, with the end of access on it.
    expect(tree.getByTestId(id('RoomHeader'))).toBeTruthy()
    expect(tree.getByTestId(id('RoomWhere'))).toBeTruthy()
    tree.unmount()
  })
})
