/**
 * "What <name> saw" on the HCP lane (canvas frame 53; step 7.29, C4): `HcpWhatItSawView` over `useHcpWhatItSaw`. A
 * container only: it reads hooks and passes props.
 *
 * Opened from "What <name> saw" on the agent's card in the HCP list (frame 52 draws "What it saw" on the list row).
 * The design also opens it from the agent's details, which the HCP lane does not have yet.
 *
 * Registered only when `isHcpEnabled()` (`MyAgentStack.tsx`), which is also when `ConnectedAgentsRoot` mounts the HCP
 * ports this screen's hook needs.
 */
import type { StackScreenProps } from '@react-navigation/stack'
import React from 'react'

import { useHcpWhatItSaw } from '../../modules/connected-agents/hcp/hooks'
import HcpWhatItSawView from '../../modules/connected-agents/hcp/screens/HcpWhatItSawView'
import { MyAgentStackParams, Screens } from '../../types/navigators'

import { formatAgentTime } from './AgentDetailsScreen'

type HcpWhatItSawScreenProps = StackScreenProps<MyAgentStackParams, Screens.HcpWhatItSaw>

const HcpWhatItSawScreen: React.FC<HcpWhatItSawScreenProps> = ({ route }) => {
  const { view, retry } = useHcpWhatItSaw(route.params.id, route.params.name)
  return <HcpWhatItSawView view={view} formatTime={(iso) => formatAgentTime(Date.parse(iso))} onRetry={retry} />
}

export default HcpWhatItSawScreen
