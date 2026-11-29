import { useNavigation } from '@react-navigation/native'
import React from 'react'

import AgentPrerequisiteView from '../../modules/connected-agents/screens/AgentPrerequisiteView'
import { Screens, Stacks } from '../../types/navigators'

type Navigates = { navigate: (name: string, params?: object) => void }

/**
 * Settings' "My VTA" (§7.8, R2): where the VTA is linked, and where a community is joined or its identities brought
 * back. The agent screens send a person there when agent connect lacks either.
 */
export const openMyVta = (navigation: unknown): void =>
  (navigation as Navigates).navigate(Stacks.SettingStack, { screen: Screens.MyVta })

/**
 * What an agent screen draws when this phone administers no VTA: `ConnectedAgentsRoot`'s `noVta`, given by the My
 * Agent stack (the Contacts rows give none). A container: the view and its words are the module's.
 */
const AgentNoVta: React.FC = () => {
  const navigation = useNavigation()
  return <AgentPrerequisiteView kind="noVta" onOpenMyVta={() => openMyVta(navigation)} />
}

export default AgentNoVta
