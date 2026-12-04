/**
 * An agent screen that opens a screen of the AI agents tab. The agent's details are registered in Messages and Contacts
 * too, so the chat there opens them in its own stack and Back returns to the chat. From those stacks, "Connect again"
 * and "Your memories" still open in the My Agent tab, where they are registered, over the AI agents.
 *
 * @module screens/agents/agentsTabRoute
 */
import { MyAgentStackParams, Stacks, TabStacks } from '../../types/navigators'

/** What a screen needs of its navigation for {@link openInAgentsTab}. */
export interface AgentsTabNavigation {
  navigate: (name: string, params?: object) => void
  getState?: () => { routeNames?: string[] } | undefined
}

/**
 * Open `screen` in the caller's stack when it has it, else in the My Agent tab with the AI agents under it. A navigation
 * that cannot say which screens its stack has is taken to have this one, as before the details had other stacks.
 */
export function openInAgentsTab<S extends keyof MyAgentStackParams>(
  navigation: AgentsTabNavigation,
  screen: S,
  params?: MyAgentStackParams[S]
): void {
  const names = navigation.getState?.()?.routeNames
  if (!names || names.includes(screen)) {
    if (params === undefined) navigation.navigate(screen)
    else navigation.navigate(screen, params as object)
    return
  }
  navigation.navigate(Stacks.TabStack, {
    screen: TabStacks.MyAgentStack,
    params: { screen, params, initial: false },
  })
}
