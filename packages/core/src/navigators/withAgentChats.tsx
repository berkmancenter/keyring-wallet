import React, { useState, useSyncExternalStore } from 'react'

import { isAgentConnectEnabled } from '../modules/connected-agents/agentConnectFlag'
import { administeredVtaDid, ConnectedAgentsRoot } from '../modules/connected-agents/ConnectedAgentsRoot'
import { vtaAgent } from '../modules/trust-tasks/module/vtaAgent'

const administeredVta = () => administeredVtaDid(vtaAgent.getState())

/**
 * A screen that lists the agent chats among its own rows (Messages, §7.9), inside `ConnectedAgentsRoot`, so
 * `useAgentMessageRows` has the agent chat service. 283.5: Messages had no root above it, so the hook gave no rows and
 * no agent was listed in Messages.
 *
 * Unlike {@link inConnectedAgentsRoot}, the screen always draws: with agent connect's switch off, or no VTA
 * administered, it is the plain screen, as `ListContacts` does for the agent rows in Contacts. The root's build is shared
 * and ref-counted (`ConnectedAgentsRoot`, M2), so this root beside My Agent's opens no second chat or mediator session.
 */
export function withAgentChats<P extends object>(Screen: React.ComponentType<P>): React.FC<P> {
  const WithAgentChats: React.FC<P> = (props) => {
    // Read once when the screen mounts, as the stacks read it.
    const [agentConnect] = useState(isAgentConnectEnabled)
    const vtaDid = useSyncExternalStore(vtaAgent.subscribe, administeredVta)
    const screen = <Screen {...props} />
    return agentConnect && vtaDid ? <ConnectedAgentsRoot noVta={screen}>{screen}</ConnectedAgentsRoot> : screen
  }
  WithAgentChats.displayName = `WithAgentChats(${Screen.displayName ?? Screen.name ?? 'Screen'})`
  return WithAgentChats
}
