/**
 * The routes this change adds are inside the agent-connect root, with the REAL wrapper (a mocked one hides a route
 * registered without it): Requests in the My Agent tab, whose root registers the record hook an HCP grant approved there
 * needs, and the agent's details in Messages and Contacts. As contactsAgentChatRoot.test.tsx does for the chat.
 */
import { render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../__tests__/helpers/app'
import { setAgentConnectEnabled } from '../../modules/connected-agents/agentConnectFlag'
import { Screens } from '../../types/navigators'
import ContactStack from '../ContactStack'
import MessageStack from '../MessageStack'
import MyAgentStack from '../MyAgentStack'
import VtaStack from '../VtaStack'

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

/** Each route the stack registers, by name, with its component's display name. */
const registered = (stack: React.ReactElement) => {
  const tree = render(<BasicAppContext>{stack}</BasicAppContext>)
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

it('Requests in the My Agent tab is inside its own root', () => {
  setAgentConnectEnabled(true)
  const components = registered(<MyAgentStack />)
  expect(components.has(Screens.AiAgents)).toBe(true)
  expect(components.get(Screens.VtaRequests)).toBe('InConnectedAgentsRoot(VtaRequests)')
})

it('"My VTA" registers no Requests of its own: there is one Requests screen', () => {
  setAgentConnectEnabled(true)
  const components = registered(<VtaStack />)
  expect(components.has(Screens.VtaAgent)).toBe(true)
  expect(components.has(Screens.VtaRequests)).toBe(false)
})

it('CONTROL: with agent connect off, the My Agent tab registers the VTA screens, Requests among them, with no root', () => {
  setAgentConnectEnabled(false)
  const components = registered(<MyAgentStack />)
  expect(components.has(Screens.VtaRequests)).toBe(true)
  expect(components.get(Screens.VtaRequests)).not.toBe('InConnectedAgentsRoot(VtaRequests)')
})

it.each([
  ['Messages', <MessageStack key="m" />],
  ['Contacts', <ContactStack key="c" />],
])('the agent details in %s are inside their own root', (_, stack) => {
  setAgentConnectEnabled(true)
  expect(registered(stack).get(Screens.AgentDetails)).toBe('InConnectedAgentsRoot(AgentDetailsScreen)')
})

it.each([
  ['Messages', <MessageStack key="m" />],
  ['Contacts', <ContactStack key="c" />],
])('CONTROL: with agent connect off, %s registers no agent details', (_, stack) => {
  setAgentConnectEnabled(false)
  expect(registered(stack).has(Screens.AgentDetails)).toBe(false)
})
