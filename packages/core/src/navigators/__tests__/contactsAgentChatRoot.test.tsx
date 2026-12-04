/**
 * The agent chat's route in Contacts is inside the agent-connect root, with the REAL wrapper (a mocked one hides a route
 * registered without it: 283.5's Messages, and the rooms after it). As Messages' test in agentChat.test.tsx.
 */
import { render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../__tests__/helpers/app'
import { setAgentConnectEnabled } from '../../modules/connected-agents/agentConnectFlag'
import { Screens } from '../../types/navigators'
import ContactStack from '../ContactStack'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))
jest.mock('@react-navigation/stack', () => {
  const R = jest.requireActual('react')
  return {
    createStackNavigator: () => ({
      Navigator: ({ children }: { children: React.ReactNode }) => R.createElement(R.Fragment, null, children),
      Screen: () => null,
    }),
  }
})

afterEach(() => setAgentConnectEnabled(false))

const registered = () => {
  const tree = render(
    <BasicAppContext>
      <ContactStack />
    </BasicAppContext>
  )
  const components = new Map<string, string | undefined>()
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return
    const props = (node as { props?: Record<string, unknown> }).props
    if (props && typeof props.name === 'string')
      components.set(props.name, (props.component as { displayName?: string } | undefined)?.displayName)
    for (const child of (node as { children?: unknown[] }).children ?? []) walk(child)
  }
  walk(tree.UNSAFE_root)
  tree.unmount()
  return components
}

it('the AgentChat route in Contacts is inside its own root', () => {
  setAgentConnectEnabled(true)
  const components = registered()
  expect(components.has(Screens.Contacts)).toBe(true)
  expect(components.get(Screens.AgentChat)).toMatch(/^InConnectedAgentsRoot\(/)
})

it('CONTROL: with agent connect off, it is not registered', () => {
  setAgentConnectEnabled(false)
  const components = registered()
  expect(components.has(Screens.Contacts)).toBe(true)
  expect(components.has(Screens.AgentChat)).toBe(false)
})
