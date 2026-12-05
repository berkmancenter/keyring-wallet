import { ParamListBase, RouteProp } from '@react-navigation/native'
import { createStackNavigator, StackNavigationProp } from '@react-navigation/stack'
import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useTheme } from '../contexts/theme'
import { isAgentConnectEnabled } from '../modules/connected-agents/agentConnectFlag'
import AgentChatScreen from '../screens/agents/AgentChatScreen'
import AgentDetailsScreen from '../screens/agents/AgentDetailsScreen'
import Messages from '../screens/Messages'
import NewMessage from '../screens/NewMessage'
import WhatAreConnections from '../modules/vrc/screens/WhatAreConnections'
import RoomOffer from '../modules/rooms/screens/RoomOffer'
import { roomPartTitle } from '../modules/rooms/screens/RoomPart'
import { MessageStackParams, Screens } from '../types/navigators'

import { useDefaultStackOptions } from './defaultStackOptions'
import { inConnectedAgentsRoot } from './inConnectedAgentsRoot'
import { RoomInfoWithAgents, RoomPartWithAgents, RoomWithAgents } from './roomsWithAgents'
import { withAgentChats } from './withAgentChats'
import { TOKENS, useServices } from '../container-api'

// Messages lists the agent chats among its rows, so it is inside the agent-connect root when there is one (283.5: no
// agent was listed). The chat it opens carries its own root, as My Agent's does: the build is shared.
const MessagesWithAgentChats = withAgentChats(Messages)
const AgentChat = inConnectedAgentsRoot(AgentChatScreen)
// The agent's details, opened from its chat here (its title and Details), so Back returns to the chat.
const AgentDetails = inConnectedAgentsRoot(AgentDetailsScreen)

interface MessageStackProps {
  route?: RouteProp<ParamListBase>
  navigation?: StackNavigationProp<ParamListBase>
}

const MessageStack: React.FC<MessageStackProps> = ({ route, navigation }) => {
  const Stack = createStackNavigator<MessageStackParams>()
  const theme = useTheme()
  const { t } = useTranslation()
  const defaultStackOptions = useDefaultStackOptions(theme)
  const [ScreenOptionsDictionary] = useServices([TOKENS.OBJECT_SCREEN_CONFIG])
  // A notice reaches this stack as the tab route's `{ screen: … }`. React Navigation keeps that param on the tab, and
  // the tab unmounts on blur (`TabStack.tsx`), so each return rebuilt this stack and opened the notice's screen again:
  // an offer long gone said it couldn't be read, on every return to Messages. The stack has acted on it by the time
  // this effect runs, so it is dropped here, as in MyAgentStack.
  const routedScreen = (route?.params as { screen?: string } | undefined)?.screen
  useEffect(() => {
    if (routedScreen) navigation?.setParams({ screen: undefined, params: undefined })
  }, [routedScreen, navigation])
  // Agent connect's developer switch, read once when the stack mounts (as MyAgentStack does): with it off, no agent
  // route is registered.
  const [agentConnect] = useState(isAgentConnectEnabled)

  return (
    <Stack.Navigator screenOptions={{ ...defaultStackOptions }}>
      <Stack.Screen
        name={Screens.Messages}
        component={MessagesWithAgentChats}
        options={{ title: t('Screens.Messages'), ...ScreenOptionsDictionary[Screens.Messages] }}
      />
      <Stack.Screen
        name={Screens.NewMessage}
        component={NewMessage}
        options={{ title: t('MessagesList.NewMessage'), ...ScreenOptionsDictionary[Screens.NewMessage] }}
      />
      <Stack.Screen
        name={Screens.WhatAreConnections}
        component={WhatAreConnections}
        options={{
          title: '',
          ...ScreenOptionsDictionary[Screens.WhatAreConnections],
        }}
      />
      {/* A room opens here from its row in Messages, so Back comes back to Messages (rooms in Messages, R2). Each room
          screen inside the agent-connect root, as in roomScreens (283.12, `roomsWithAgents`). */}
      <Stack.Screen
        name={Screens.Room}
        component={RoomWithAgents}
        options={{ title: t('Rooms.Room'), ...ScreenOptionsDictionary[Screens.Room] }}
      />
      <Stack.Screen
        name={Screens.RoomInfo}
        component={RoomInfoWithAgents}
        options={{ title: t('Rooms.Details'), ...ScreenOptionsDictionary[Screens.RoomInfo] }}
      />
      <Stack.Screen
        name={Screens.RoomPart}
        component={RoomPartWithAgents}
        options={({ route }) => ({
          title: roomPartTitle(t, route.params?.part),
          ...ScreenOptionsDictionary[Screens.RoomPart],
        })}
      />
      <Stack.Screen
        name={Screens.RoomOffer}
        component={RoomOffer}
        options={{ title: t('Rooms.Offer'), ...ScreenOptionsDictionary[Screens.RoomOffer] }}
      />
      {/* An agent's chat opens here from its row in Messages (§7.9), under the stack's header (F3, AgentChatScreen). */}
      {agentConnect ? (
        <Stack.Screen
          name={Screens.AgentChat}
          component={AgentChat}
          options={{ ...ScreenOptionsDictionary[Screens.AgentChat] }}
        />
      ) : null}
      {/* Its details, from the chat's title and Details: in this stack, so Back returns to the chat. */}
      {agentConnect ? (
        <Stack.Screen
          name={Screens.AgentDetails}
          component={AgentDetails}
          // The agent's own name, as in My Agent.
          options={({ route }) => ({ title: route.params.name, ...ScreenOptionsDictionary[Screens.AgentDetails] })}
        />
      ) : null}
    </Stack.Navigator>
  )
}

export default MessageStack
