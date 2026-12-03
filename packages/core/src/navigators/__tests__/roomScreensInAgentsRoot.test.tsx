/**
 * A room, its details and its parts get the agent-connect services (283.11: every room said nothing of agents). The
 * agents-in-rooms hooks read the services from a provider above the screen (`useOptionalConnectedAgentsServices`), and
 * a screen pushed on a stack is under no other screen's root, so `roomScreens` puts each inside one, as Messages is.
 * With REAL navigators and the real `roomScreens`; the root is a fake that provides fake services, and each room screen
 * is a probe that says whether it has them. That one root's build is shared with every other root (one chat, one
 * mediator session) is `ConnectedAgentsRoot`'s own, and its tests say so ("two roots mounted at once").
 */
import { NavigationContainer } from '@react-navigation/native'
import { createStackNavigator } from '@react-navigation/stack'
import { act, render } from '@testing-library/react-native'
import { readdirSync, readFileSync } from 'fs'
import path from 'path'
import React from 'react'

import { BasicAppContext } from '../../../__tests__/helpers/app'
import { setAgentConnectEnabled } from '../../modules/connected-agents/agentConnectFlag'
import { Screens } from '../../types/navigators'
import { roomScreens } from '../VtaStack'

jest.unmock('@react-navigation/native')
jest.unmock('@react-navigation/core')
jest.mock('@bifold/credo-tsp-adapter', () => ({}))
jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))

// The root, as a provider of fake services; a VTA administered.
jest.mock('../../modules/connected-agents/ConnectedAgentsRoot', () => {
  const R = jest.requireActual('react')
  const { ConnectedAgentsProvider } = jest.requireActual('../../modules/connected-agents/ConnectedAgentsProvider')
  const services = { reconcile: async () => undefined, listConnections: async () => [] }
  return {
    __esModule: true,
    administeredVtaDid: () => 'did:vta:administered',
    ConnectedAgentsRoot: ({ children }: { children: React.ReactNode }) =>
      R.createElement(ConnectedAgentsProvider, { services }, children),
  }
})
// Each room screen: says whether the agent-connect services are above it.
const probe = (name: string) => () => {
  const R = jest.requireActual('react')
  const { Text } = jest.requireActual('react-native')
  const { useOptionalConnectedAgentsServices } = jest.requireActual(
    '../../modules/connected-agents/ConnectedAgentsProvider'
  )
  const Probe = () =>
    R.createElement(Text, { testID: `probe-${name}` }, useOptionalConnectedAgentsServices() ? 'services' : 'none')
  return { __esModule: true, default: Probe, roomPartTitle: () => 'Part' }
}
jest.mock('../../modules/rooms/screens/Room', () => probe('Room')())
jest.mock('../../modules/rooms/screens/RoomInfo', () => probe('RoomInfo')())
jest.mock('../../modules/rooms/screens/RoomPart', () => probe('RoomPart')())

const Stack = createStackNavigator()
const show = (initial: Screens) =>
  render(
    <BasicAppContext>
      <NavigationContainer>
        <Stack.Navigator initialRouteName={initial}>
          {roomScreens(Stack as never, { t: (key: string) => key, options: {} as never })}
        </Stack.Navigator>
      </NavigationContainer>
    </BasicAppContext>
  )

afterEach(() => setAgentConnectEnabled(false))

describe('the room screens and the agent-connect services', () => {
  it.each([
    [Screens.Room, 'Room'],
    [Screens.RoomInfo, 'RoomInfo'],
    [Screens.RoomPart, 'RoomPart'],
  ])('%s, opened with agent connect on: under the root, with the services', async (screen, name) => {
    setAgentConnectEnabled(true)
    const tree = show(screen)
    await act(async () => undefined)
    expect(tree.getByTestId(`probe-${name}`)).toHaveTextContent('services')
  })

  it.each([
    [Screens.Room, 'Room'],
    [Screens.RoomInfo, 'RoomInfo'],
    [Screens.RoomPart, 'RoomPart'],
  ])('CONTROL: %s with agent connect off: the plain screen, no root', async (screen, name) => {
    setAgentConnectEnabled(false)
    const tree = show(screen)
    await act(async () => undefined)
    expect(tree.getByTestId(`probe-${name}`)).toHaveTextContent('none')
  })
})

// Every stack that registers a room screen (283.12: MessageStack registers its own beside roomScreens): none bare.
describe('where the room screens are registered', () => {
  const dir = path.resolve(__dirname, '..')
  const stacks = readdirSync(dir)
    .filter((name) => name.endsWith('.tsx'))
    .map((name) => ({ name, source: readFileSync(path.join(dir, name), 'utf8') }))

  it('no stack registers Room, RoomInfo or RoomPart bare', () => {
    const bare = stacks.filter(({ source }) => /component=\{(Room|RoomInfo|RoomPart)\}/.test(source)).map((s) => s.name)
    expect(bare).toEqual([])
  })

  it('CONTROL: VtaStack (roomScreens) and MessageStack register the wrapped ones', () => {
    const wrapped = stacks
      .filter(({ source }) => /component=\{RoomInfoWithAgents\}/.test(source))
      .map((s) => s.name)
      .sort()
    expect(wrapped).toEqual(['MessageStack.tsx', 'VtaStack.tsx'])
  })
})
