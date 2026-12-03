/**
 * IN-1240 (a maintainer on 283.15): from the My Agent tab's "Open My VTA" the phone was stuck, with no back and no tab
 * bar. Every route to "My VTA" from outside Settings went to the main stack's own Settings stack, above the tabs, with
 * My VTA its only route and its header hidden, so My VTA's first screen had no back. They now go to the Settings TAB,
 * with Settings under My VTA (`myVtaInSettingsTab`).
 *
 * Real navigators, shaped as the app's (`MainStack`, `TabStack`, `SettingStack`, `VtaStack`): a root stack with no
 * headers over the tabs and the root's Settings stack; the tabs; the Settings stack, whose My VTA screen hides its
 * header; and My VTA's own stack, which draws the headers. Read: where the navigation leaves the phone (the tabs on
 * top, Settings under My VTA) and whether My VTA's first screen draws a back ("Settings, back").
 */
jest.unmock('@react-navigation/native')
jest.unmock('@react-navigation/core')
jest.mock('@bifold/credo-tsp-adapter', () => ({}))

import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { NavigationContainer, createNavigationContainerRef, useNavigation } from '@react-navigation/native'
import { createStackNavigator } from '@react-navigation/stack'
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { Text } from 'react-native'

import { BasicAppContext } from '../../../__tests__/helpers/app'
import { setAgentConnectEnabled } from '../../modules/connected-agents/agentConnectFlag'
import { openInMyAgent } from '../../modules/rooms/roomLinks'
import { myAgentLinkRoute, myVtaRoute } from '../../modules/trust-tasks/module/vtiLinks'
import { openCommunityFrom } from '../../modules/trust-tasks/screens/CommunityCardDetails'
import AgentNoVta, { useOpenJoinCommunity } from '../../screens/agents/AgentNoVta'
import { Screens, Stacks, TabStacks } from '../../types/navigators'
import { testIdWithKey } from '../../utils/testable'

type State = { index?: number; routes: { name: string; state?: State }[] }
type Navigates = { navigate: (name: string, params?: object) => void }

const Root = createStackNavigator()
const Tabs = createBottomTabNavigator()
const SettingsStack = createStackNavigator()
const MyVtaStack = createStackNavigator()
const AgentsStack = createStackNavigator()
const WalletStack = createStackNavigator()

let agentsNavigation: Navigates
let settingsNavigation: Navigates
// The AI agents' tab with no VTA: the real AgentNoVta ("Open My VTA"), and the persona view's "Join a community" (the
// AI agents' and Connect's no-persona view calls the same two hooks).
const NoVtaPage = () => {
  agentsNavigation = useNavigation() as unknown as Navigates
  const openJoin = useOpenJoinCommunity()
  return (
    <>
      <AgentNoVta />
      <Text testID="join" onPress={openJoin}>
        join
      </Text>
    </>
  )
}
const SettingsPage = () => {
  settingsNavigation = useNavigation() as unknown as Navigates
  return <Text>settings</Text>
}
const Page = (name: string) => () => <Text>{name}</Text>
// A Wallet card's details: "Open Community" (CommunityCardDetails' onOpenCommunity) calls openCommunityFrom, as
// OpenIDCredentialDetails and the Wallet list do.
const CardPage = () => {
  const navigation = useNavigation()
  return (
    <Text testID="open-community" onPress={() => openCommunityFrom(navigation, 'did:webvh:sample:community')}>
      card
    </Text>
  )
}
// The community, with its Members (VtiCommunity's members row opens CommunityMembers in the same stack).
const CommunityPage = () => {
  const navigation = useNavigation() as unknown as Navigates
  return (
    <Text testID="members" onPress={() => navigation.navigate(Screens.CommunityMembers)}>
      community
    </Text>
  )
}

const MyVta = () => (
  <MyVtaStack.Navigator initialRouteName={Screens.MyAgent}>
    <MyVtaStack.Screen name={Screens.MyAgent} component={Page('my vta home')} options={{ title: 'My VTA' }} />
    <MyVtaStack.Screen name={Screens.VtiJoin} component={Page('join')} />
    <MyVtaStack.Screen name={Screens.VtiCommunity} component={CommunityPage} options={{ title: 'Community' }} />
    <MyVtaStack.Screen name={Screens.CommunityMembers} component={Page('members')} />
    <MyVtaStack.Screen name={Screens.VtaDevices} component={Page('devices')} />
  </MyVtaStack.Navigator>
)
// SettingStack: Settings first, then My VTA, whose own stack draws the headers (headerShown false here).
const SettingStack = () => (
  <SettingsStack.Navigator initialRouteName={Screens.Settings}>
    <SettingsStack.Screen name={Screens.Settings} component={SettingsPage} options={{ title: 'Settings' }} />
    <SettingsStack.Screen name={Screens.MyVta} component={MyVta} options={{ headerShown: false }} />
  </SettingsStack.Navigator>
)
const AgentsTab = () => (
  <AgentsStack.Navigator>
    <AgentsStack.Screen name={Screens.AiAgents} component={NoVtaPage} />
  </AgentsStack.Navigator>
)
const WalletTab = () => (
  <WalletStack.Navigator>
    <WalletStack.Screen name={Screens.CredentialDetails} component={CardPage} />
  </WalletStack.Navigator>
)
const TabStack = () => (
  <Tabs.Navigator screenOptions={{ headerShown: false }}>
    <Tabs.Screen name={TabStacks.MyAgentStack} component={AgentsTab} />
    <Tabs.Screen name={TabStacks.CredentialStack} component={WalletTab} />
    <Tabs.Screen name={TabStacks.SettingStack} component={SettingStack} />
  </Tabs.Navigator>
)

const showApp = () => {
  const ref = createNavigationContainerRef()
  const view = render(
    <BasicAppContext>
      <NavigationContainer ref={ref}>
        <Root.Navigator screenOptions={{ headerShown: false }}>
          <Root.Screen name={Stacks.TabStack} component={TabStack} />
          <Root.Screen name={Stacks.SettingStack} component={SettingStack} />
        </Root.Navigator>
      </NavigationContainer>
    </BasicAppContext>
  )
  return { ref, view }
}

const focused = (state: State | undefined): State['routes'][number] | undefined =>
  state ? state.routes[state.index ?? state.routes.length - 1] : undefined
// Where the phone is: the root's top route, then (on the tabs) the tab shown and its Settings stack's routes.
const where = (ref: ReturnType<typeof createNavigationContainerRef>) => {
  const root = ref.getRootState() as unknown as State
  const top = focused(root)
  const tab = top?.name === Stacks.TabStack ? focused(top.state) : undefined
  const settings = tab?.name === TabStacks.SettingStack ? tab.state?.routes.map((r) => r.name) : undefined
  const myVta = tab?.state?.routes.find((r) => r.name === Screens.MyVta)?.state?.routes.map((r) => r.name)
  return { top: top?.name, tab: tab?.name, settings, myVta }
}

// What a person sees on My VTA's first screen: the stack's back, labelled with Settings' title.
const BACK = 'Settings, back'

beforeEach(() => setAgentConnectEnabled(true))
afterEach(() => setAgentConnectEnabled(false))

describe('"My VTA" from outside Settings opens under the Settings tab, with a back (IN-1240)', () => {
  it('the My Agent tab\'s "Open My VTA" (AgentNoVta): the tab bar stays, Settings is under it, and it has a back', async () => {
    const { ref, view } = showApp()
    await act(async () => {
      fireEvent.press(view.getByTestId(testIdWithKey('AgentOpenMyVta')))
    })
    expect(where(ref)).toEqual({
      top: Stacks.TabStack,
      tab: TabStacks.SettingStack,
      settings: [Screens.Settings, Screens.MyVta],
      myVta: [Screens.MyAgent],
    })
    expect(view.getByLabelText(BACK)).toBeTruthy()
  })

  it("\"Join a community\" (the AI agents' and Connect's no-persona view): Join over My VTA's home, over Settings", async () => {
    const { ref, view } = showApp()
    await act(async () => {
      fireEvent.press(view.getByTestId('join'))
    })
    expect(where(ref)).toEqual({
      top: Stacks.TabStack,
      tab: TabStacks.SettingStack,
      settings: [Screens.Settings, Screens.MyVta],
      myVta: [Screens.MyAgent, Screens.VtiJoin],
    })
  })

  it.each([
    [
      "a room's link (openInMyAgent)",
      () => openInMyAgent(agentsNavigation, Screens.VtiCommunity, { communityDid: 'c' }),
    ],
    [
      'a link or a scan (myAgentLinkRoute)',
      () => {
        const { name, params } = myAgentLinkRoute('VtiJoin')
        agentsNavigation.navigate(name, params)
      },
    ],
    [
      'the sibling notice and a card (myVtaRoute)',
      () => {
        const route = myVtaRoute(Screens.VtaDevices)
        if (route) agentsNavigation.navigate(route.name, route.params)
      },
    ],
  ])("%s: on the tabs, over My VTA's home, over Settings", async (_what, go) => {
    const { ref, view } = showApp()
    await act(async () => go())
    const at = where(ref)
    expect(at).toMatchObject({ top: Stacks.TabStack, tab: TabStacks.SettingStack })
    expect(at.settings).toEqual([Screens.Settings, Screens.MyVta])
    expect(at.myVta?.[0]).toBe(Screens.MyAgent)
    expect(at.myVta).toHaveLength(2)
    // The screen opened has its back to My VTA's home (the home, under it, draws "Settings, back": the first test).
    expect(view.getByLabelText('My VTA, back')).toBeTruthy()
  })

  // IN-1245, a maintainer's exact steps on 283.16: Wallet → a card → "Open Community" → Members → back → back. Before
  // the fix the two backs left him on My VTA's home in the root's Settings stack: no back, no tab bar.
  it('a Wallet card\'s "Open Community", then Members, back and back: My VTA\'s home, on the tabs, with its back', async () => {
    const { ref, view } = showApp()
    // The transitions end before each press: a card still opening takes no touches.
    const settle = () => act(() => new Promise((done) => setTimeout(done, 1000)))
    await act(async () => {
      agentsNavigation.navigate(TabStacks.CredentialStack)
    })
    await settle()
    await act(async () => {
      fireEvent.press(view.getByTestId('open-community'))
    })
    await settle()
    expect(where(ref).myVta).toEqual([Screens.MyAgent, Screens.VtiCommunity])
    await act(async () => {
      fireEvent.press(view.getByTestId('members'))
    })
    await settle()
    expect(where(ref).myVta).toEqual([Screens.MyAgent, Screens.VtiCommunity, Screens.CommunityMembers])
    await act(async () => {
      fireEvent.press(view.getByLabelText('Community, back'))
    })
    await settle()
    await act(async () => {
      fireEvent.press(view.getByLabelText('My VTA, back'))
    })
    await settle()
    expect(where(ref)).toEqual({
      top: Stacks.TabStack,
      tab: TabStacks.SettingStack,
      settings: [Screens.Settings, Screens.MyVta],
      myVta: [Screens.MyAgent],
    })
    expect(view.getByLabelText(BACK)).toBeTruthy()
    // The tab bar: the Wallet tab's button is there to press.
    expect(view.getByLabelText(new RegExp(`^${TabStacks.CredentialStack}, tab`))).toBeTruthy()
  })

  it('control: Settings, then My VTA, is as it was: the same place, and the same back', async () => {
    const { ref, view } = showApp()
    await act(async () => {
      agentsNavigation.navigate(TabStacks.SettingStack)
    })
    await act(async () => {
      settingsNavigation.navigate(Screens.MyVta)
    })
    expect(where(ref)).toEqual({
      top: Stacks.TabStack,
      tab: TabStacks.SettingStack,
      settings: [Screens.Settings, Screens.MyVta],
      myVta: [Screens.MyAgent],
    })
    expect(view.getByLabelText(BACK)).toBeTruthy()
  })

  it("control: the route of before (the root's Settings stack, My VTA alone) leaves the tabs and draws no back", async () => {
    const { ref, view } = showApp()
    await act(async () => {
      agentsNavigation.navigate(Stacks.SettingStack, { screen: Screens.MyVta })
    })
    expect(where(ref).top).toBe(Stacks.SettingStack)
    expect(view.queryByLabelText(BACK)).toBeNull()
    expect(view.queryByLabelText(/, back$|^Go back$/)).toBeNull()
  })
})
