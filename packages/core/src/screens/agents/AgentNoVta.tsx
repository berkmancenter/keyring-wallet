import { NavigationProp, useNavigation } from '@react-navigation/native'
import React, { useCallback, useSyncExternalStore } from 'react'

import AgentPrerequisiteView from '../../modules/connected-agents/screens/AgentPrerequisiteView'
import { vtaAgent } from '../../modules/trust-tasks/module/vtaAgent'
import { addingAnotherVta, vtaBeingLeft } from '../../modules/trust-tasks/screens/addingVta'
import { myVtaInSettingsTab } from '../../navigators/myVtaInSettingsTab'
import { RootStackParams, Screens } from '../../types/navigators'

/**
 * Settings' "My VTA" (§7.8, R2): where the VTA is linked, and where a community is joined or its identities brought
 * back. The agent screens send a person there when agent connect lacks either: under the Settings tab, with Settings
 * under it, so the tab bar shows and Back reaches Settings (IN-1240, `myVtaInSettingsTab`). Typed against the root
 * stack, where the tabs are mounted; an agent screen's own navigation hands the call up to it.
 */
export const useOpenMyVta = (): (() => void) => {
  const navigation = useNavigation<NavigationProp<RootStackParams>>()
  return useCallback(() => {
    const { name, params } = myVtaInSettingsTab()
    navigation.navigate(name, params)
  }, [navigation])
}

/**
 * Joining a community (IN-1213): My VTA's Join screen (`Screens.VtiJoin`), opened over My VTA's home, so Back reaches
 * the home, where the communities a VTA already holds are brought back. The route "Join a community" takes after a VTA
 * is set up (`VtaCreateAgent`).
 */
export const useOpenJoinCommunity = (): (() => void) => {
  const navigation = useNavigation<NavigationProp<RootStackParams>>()
  return useCallback(() => {
    const { name, params } = myVtaInSettingsTab({ screen: Screens.VtiJoin, initial: false })
    navigation.navigate(name, params)
  }, [navigation])
}

/**
 * What an agent screen draws when this phone administers no VTA: `ConnectedAgentsRoot`'s `noVta`, given by the My
 * Agent stack (the Contacts rows give none). A container: the view and its words are the module's.
 */
const AgentNoVta: React.FC = () => {
  const openMyVta = useOpenMyVta()
  // Another VTA being added: the one before is left until it ends, so "Link your VTA first" would be untrue (WJR2-5FZ8).
  const state = useSyncExternalStore(vtaAgent.subscribe, vtaAgent.getState)
  if (addingAnotherVta(state))
    return <AgentPrerequisiteView kind="addingVta" vtaName={vtaBeingLeft(state)} onOpenMyVta={openMyVta} />
  return <AgentPrerequisiteView kind="noVta" onOpenMyVta={openMyVta} />
}

export default AgentNoVta
