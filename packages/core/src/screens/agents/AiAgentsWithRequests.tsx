/**
 * The My Agent tab's first screen: the Requests row (`RequestsWaitingRow`), then the AI agents (`AiAgentsScreen`).
 * The tab's badge counts the requests waiting for this phone's decision, and this row opens them, in Requests in the
 * same stack, so the badge, the row and Requests agree. The row is drawn only while something waits.
 *
 * Kept outside `AiAgentsScreen`, which reads no requests: the agent screens read nothing of the VTA's requests with
 * the HCP switch off (p1HcpOff.test.tsx).
 *
 * @module screens/agents/AiAgentsWithRequests
 */
import type { StackScreenProps } from '@react-navigation/stack'
import React from 'react'
import { View } from 'react-native'

import RequestsWaitingRow from '../../modules/connected-agents/components/RequestsWaitingRow'
import { useWaitingRequestsCount } from '../../modules/trust-tasks/module/waitingRequests'
import { MyAgentStackParams, Screens } from '../../types/navigators'

import AiAgentsScreen from './AiAgentsScreen'

type AiAgentsWithRequestsProps = StackScreenProps<MyAgentStackParams, Screens.AiAgents>

const AiAgentsWithRequests: React.FC<AiAgentsWithRequestsProps> = (props) => {
  // The tab badge's own count.
  const waiting = useWaitingRequestsCount()
  return (
    <View style={{ flex: 1 }}>
      <RequestsWaitingRow count={waiting} onOpen={() => props.navigation.navigate(Screens.VtaRequests)} />
      <AiAgentsScreen {...props} />
    </View>
  )
}

export default AiAgentsWithRequests
