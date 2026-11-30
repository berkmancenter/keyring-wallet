import React from 'react'

import { ConnectedAgentsRoot } from '../modules/connected-agents/ConnectedAgentsRoot'
import AgentNoVta from '../screens/agents/AgentNoVta'

/**
 * An agent-connect screen inside `ConnectedAgentsRoot`, which builds the services its hooks read. While no VTA is
 * administered it draws `AgentNoVta` instead: what is missing, and "Open My VTA" (the 7.11 walk found it blank). A
 * stack's children can only be screens, so each screen carries the root itself.
 *
 * Shared by the two stacks that register agent screens: `MyAgentStack` (the AI agents) and `VtaStack` ("My VTA",
 * which registers "Your memories" for its own entrance, step 7.16).
 */
export function inConnectedAgentsRoot<P extends object>(Screen: React.ComponentType<P>): React.FC<P> {
  const Rooted: React.FC<P> = (props) => (
    <ConnectedAgentsRoot noVta={<AgentNoVta />}>
      <Screen {...props} />
    </ConnectedAgentsRoot>
  )
  Rooted.displayName = `InConnectedAgentsRoot(${Screen.displayName ?? Screen.name ?? 'Screen'})`
  return Rooted
}
