import type { ParamListBase, RouteProp } from '@react-navigation/native'
import { createStackNavigator, type StackNavigationProp } from '@react-navigation/stack'
import React, { useEffect, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'

import { TOKENS, useServices } from '../container-api'
import { isAgentConnectEnabled } from '../modules/connected-agents/agentConnectFlag'
import AgentChatScreen from '../screens/agents/AgentChatScreen'
import { isHcpEnabled } from '../modules/connected-agents/hcp/hcpFlag'
import { hcpLanguageOf } from '../modules/connected-agents/hcp/screens/useHcpCopy'
import { hcpWhatItSawText } from '../modules/connected-agents/hcp/whatItSaw/view'
import AgentDetailsScreen from '../screens/agents/AgentDetailsScreen'
import AgentMemoriesScreen from '../screens/agents/AgentMemoriesScreen'
import AiAgentsWithRequests from '../screens/agents/AiAgentsWithRequests'
import MemoryItemsScreen from '../screens/agents/MemoryItemsScreen'
import ConnectAgentScreen from '../screens/agents/ConnectAgentScreen'
import HcpAgentDetailsScreen from '../screens/agents/HcpAgentDetailsScreen'
import HcpConnectScreen from '../screens/agents/HcpConnectScreen'
import HcpNewMemoryScreen from '../screens/agents/HcpNewMemoryScreen'
import HcpWhatItSawScreen from '../screens/agents/HcpWhatItSawScreen'
import YourProfileScreen from '../screens/agents/YourProfileScreen'
import { vtaAgent } from '../modules/trust-tasks/module/vtaAgent'
import { agentHomeScreen } from '../modules/trust-tasks/screens/agentHome'
import VtaRequests from '../modules/trust-tasks/screens/VtaRequests'
import { useTheme } from '../contexts/theme'
import { MyAgentStackParams, Screens } from '../types/navigators'

import { useDefaultStackOptions } from './defaultStackOptions'
import { holdingAgentCode } from './holdingAgentCode'
import { inConnectedAgentsRoot } from './inConnectedAgentsRoot'
import { roomScreens, vtaScreens } from './VtaStack'

interface MyAgentStackProps {
  route?: RouteProp<ParamListBase>
  navigation?: StackNavigationProp<ParamListBase>
}

// The AI agents, with the Requests row above them while anything waits (the tab badge's target).
const AiAgents = inConnectedAgentsRoot(AiAgentsWithRequests)
const AgentDetails = inConnectedAgentsRoot(holdingAgentCode(AgentDetailsScreen))
const ConnectAgent = inConnectedAgentsRoot(ConnectAgentScreen)
const AgentMemories = inConnectedAgentsRoot(holdingAgentCode(AgentMemoriesScreen))
const MemoryItems = inConnectedAgentsRoot(holdingAgentCode(MemoryItemsScreen))
const AgentChat = inConnectedAgentsRoot(holdingAgentCode(AgentChatScreen))
const HcpConnect = inConnectedAgentsRoot(HcpConnectScreen)
const HcpNewMemory = inConnectedAgentsRoot(holdingAgentCode(HcpNewMemoryScreen))
const HcpWhatItSaw = inConnectedAgentsRoot(holdingAgentCode(HcpWhatItSawScreen))
const HcpAgentDetails = inConnectedAgentsRoot(holdingAgentCode(HcpAgentDetailsScreen))
const YourProfile = inConnectedAgentsRoot(holdingAgentCode(YourProfileScreen))
// Requests inside the root: approving an HCP grant there runs the grant's record hook, which the root registers.
const Requests = inConnectedAgentsRoot(VtaRequests)

/**
 * The My Agent tab. With agent connect's developer switch off, the VTA's screens (`VtaStack.tsx`'s lists), as always.
 * With it on (§7.8), the tab opens on the AI agents, with the rooms beside them, and the VTA's screens move under
 * Settings as "My VTA" (`VtaStack`), all but Requests: the tab's badge counts what waits, so Requests is here, opened
 * from the AI agents' row, a notification and My VTA's card (`requestsRoute`).
 */
/** The ConnectAgent screen's id: one per persona it is opened for, else one shared by every other way in. */
export const connectAgentScreenId = (params: MyAgentStackParams[Screens.ConnectAgent]): string =>
  params?.actingAs ? `actingAs:${params.actingAs}` : 'connect'

const MyAgentStack: React.FC<MyAgentStackProps> = ({ route, navigation }) => {
  const Stack = createStackNavigator<MyAgentStackParams>()
  // A link reaches this stack as the tab route's `{ screen: … }`. React
  // Navigation keeps that param on the tab, and a later tab press (which
  // navigates with merge) hands it to this stack again, so "Linked ✓", a
  // ticket or an invitation reopened on every return to the tab. The stack
  // has acted on it by the time this effect runs, so it is dropped here.
  const routedScreen = (route?.params as { screen?: string } | undefined)?.screen
  useEffect(() => {
    if (routedScreen) navigation?.setParams({ screen: undefined, params: undefined })
  }, [routedScreen, navigation])
  /**
   * Where the tab lands. Every tab unmounts when it loses focus
   * (`TabStack.tsx`, `unmountOnBlur: true`), so coming back rebuilds this
   * stack at its initial route — and a phone that had just linked was left on
   * the agent home, while the same phone returning through the tab arrived at
   * the operator panel. Two screens for one state, depending only on how you
   * got there, which is what a tester reported (#11).
   *
   * A linked phone therefore starts at the agent home, always. The panel is
   * still reachable from it; making the panel's content part of that screen is
   * the redesign, and is deliberately not this.
   */
  const { link } = useSyncExternalStore(vtaAgent.subscribe, vtaAgent.getState)
  const landsOn = agentHomeScreen(link)
  const theme = useTheme()
  const { t, i18n } = useTranslation()
  const defaultStackOptions = useDefaultStackOptions(theme)
  const [ScreenOptionsDictionary, config] = useServices([TOKENS.OBJECT_SCREEN_CONFIG, TOKENS.CONFIG])
  // Agent connect's developer switch, read once when the stack mounts: a change applies on the next launch.
  const [agentConnect] = useState(isAgentConnectEnabled)
  // The HCP demo's switch (it needs agent connect's too), read the same way. Off, HcpConnect, HcpNewMemory,
  // HcpWhatItSaw, HcpAgentDetails and YourProfile are not registered, so the stack is as it was before the HCP lane had
  // a route.
  const [hcp] = useState(isHcpEnabled)

  if (!agentConnect)
    return (
      <Stack.Navigator initialRouteName={landsOn} screenOptions={{ ...defaultStackOptions }}>
        {vtaScreens(Stack, { title: t, options: ScreenOptionsDictionary, config })}
        {roomScreens(Stack, { t, options: ScreenOptionsDictionary })}
      </Stack.Navigator>
    )

  // Agent connect (docs/plans/agent-connect-plan.md §6, §7.8): the AI agents first, and the rooms registered here
  // too, so a room opened from this tab still shows here.
  return (
    <Stack.Navigator initialRouteName={Screens.AiAgents} screenOptions={{ ...defaultStackOptions }}>
      <Stack.Screen
        name={Screens.AiAgents}
        component={AiAgents}
        options={{ title: t('ConnectedAgents.AiAgents'), ...ScreenOptionsDictionary[Screens.AiAgents] }}
      />
      <Stack.Screen
        name={Screens.AgentDetails}
        component={AgentDetails}
        // The agent's own name (#1060 finding 9).
        options={({ route }) => ({ title: route.params.name, ...ScreenOptionsDictionary[Screens.AgentDetails] })}
      />
      <Stack.Screen
        name={Screens.ConnectAgent}
        component={ConnectAgent}
        // One screen per persona it is opened for (283.9): a room's "Connect an agent for <persona>" starts fresh with
        // that persona chosen, rather than returning to a Connect left open for another. Opened for none, one shared screen.
        getId={({ params }) => connectAgentScreenId(params)}
        options={{ title: t('ConnectedAgents.ConnectAnAgent'), ...ScreenOptionsDictionary[Screens.ConnectAgent] }}
      />
      <Stack.Screen
        name={Screens.AgentMemories}
        component={AgentMemories}
        options={{ title: t('ConnectedAgents.MemoriesTitle'), ...ScreenOptionsDictionary[Screens.AgentMemories] }}
      />
      {/* One memory, opened from its row: titled with its name, or "Unnamed memory" (§3.19), never its id. */}
      <Stack.Screen
        name={Screens.MemoryItems}
        component={MemoryItems}
        options={({ route }) => ({
          title: route.params.name ?? t('ConnectedAgents.UnnamedMemory'),
          ...ScreenOptionsDictionary[Screens.MemoryItems],
        })}
      />
      {/* The chat is under the stack's header: AgentChatScreen sets its title (the robot, the name, "AI agent") (F3). */}
      <Stack.Screen
        name={Screens.AgentChat}
        component={AgentChat}
        options={{ ...ScreenOptionsDictionary[Screens.AgentChat] }}
      />
      {hcp ? (
        <Stack.Screen
          name={Screens.HcpConnect}
          component={HcpConnect}
          // Neutral: what was scanned may be a site, never called an agent here.
          options={{ title: t('ConnectedAgents.HcpConnectHeader'), ...ScreenOptionsDictionary[Screens.HcpConnect] }}
        />
      ) : null}
      {hcp ? (
        <Stack.Screen
          name={Screens.HcpNewMemory}
          component={HcpNewMemory}
          options={{ title: t('ConnectedAgents.HcpAddNote'), ...ScreenOptionsDictionary[Screens.HcpNewMemory] }}
        />
      ) : null}
      {/* The header says "What it read"; the view draws its own heading, "What "<name>" saw", under it. */}
      {hcp ? (
        <Stack.Screen
          name={Screens.HcpWhatItSaw}
          component={HcpWhatItSaw}
          options={{
            title: hcpWhatItSawText({ key: 'WhatItSawAction' }, hcpLanguageOf(i18n?.language ?? 'en')),
            ...ScreenOptionsDictionary[Screens.HcpWhatItSaw],
          }}
        />
      ) : null}
      {hcp ? (
        <Stack.Screen
          name={Screens.HcpAgentDetails}
          component={HcpAgentDetails}
          // The agent's own name, as the base details.
          options={({ route }) => ({ title: route.params.name, ...ScreenOptionsDictionary[Screens.HcpAgentDetails] })}
        />
      ) : null}
      {/* What is on the person's profile and who can read it (12-05): every HCP reader, never in the AI agents. */}
      {hcp ? (
        <Stack.Screen
          name={Screens.YourProfile}
          component={YourProfile}
          options={{ title: t('ConnectedAgents.YourProfile'), ...ScreenOptionsDictionary[Screens.YourProfile] }}
        />
      ) : null}
      {/* What waits for this phone's decision, where the tab's badge points: over the AI agents, so Back reaches them. */}
      <Stack.Screen
        name={Screens.VtaRequests}
        component={Requests}
        options={{ title: t('Screens.VtaRequests'), ...ScreenOptionsDictionary[Screens.VtaRequests] }}
      />
      {roomScreens(Stack, { t, options: ScreenOptionsDictionary })}
    </Stack.Navigator>
  )
}

export default MyAgentStack
