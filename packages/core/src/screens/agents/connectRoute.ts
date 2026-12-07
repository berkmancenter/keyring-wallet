/**
 * One "Connect an agent" for both kinds of agent (283.9, C12's one entry; Alberto: "Show both, route by code"): the
 * code scanned or pasted decides the path. An HCP connect link goes to the HCP path (`HcpConnect`); a site's "which
 * VTA?" code to the screen the main scanner opens for it (`VtaAsk`), through the main scanner's own entry
 * (`routeKeyringAgentLink`); anything else to the base path (`ConnectAgent`, with the link), whose own checks say what
 * is wrong with a code that is none of these (expired, or not a pairing code). Before this, on a VTA serving HCP every
 * code went to the HCP path, which refused a base code as "not a code for connecting an agent"; and a site's "which
 * VTA?" code was refused the same way on the base path.
 *
 * @module screens/agents/connectRoute
 */
import type { Agent } from '@credo-ts/core'
import type { StackNavigationProp } from '@react-navigation/stack'

import { takeAgentCode } from '../../modules/connected-agents/agentCode'
import { readHcpConnectLink } from '../../modules/connected-agents/hcp/connectLink'
import { myAgentLinkRoute, routeKeyringAgentLink, vtaAskToOpen } from '../../modules/trust-tasks/module/vtiLinks'
import { MyAgentStackParams, Screens } from '../../types/navigators'

export type ConnectRoute = 'hcp' | 'vtaAsk' | 'base'

/** The path a scanned or pasted code takes. */
export const connectRouteOf = (text: string): ConnectRoute =>
  readHcpConnectLink(text) ? 'hcp' : vtaAskToOpen(text.trim()) ? 'vtaAsk' : 'base'

/** A My Agent stack screen's navigation, where both connect screens are registered. */
type Navigates = Pick<StackNavigationProp<MyAgentStackParams>, 'navigate'>

/**
 * Open the path for `text` from a screen of the My Agent stack, where both are registered. A code that still waits for
 * the tab (`agentCode.ts`) is dropped: this one is what was asked for last.
 *
 * `fromOwnScan` is given only by the AI agents camera, for a code the person scanned on this phone: an HCP connect then
 * carries it (HcpConnect's route), and its approve screen folds the "Only continue if…" warning under Details. Every
 * other caller leaves it out, and the route is `{ link }` alone, as before.
 *
 * `agent`: the app's agent, for a "which VTA?" code, which goes through the main scanner's entry
 * (`routeKeyringAgentLink`, with the main scanner's route to the screen, `myAgentLinkRoute`): the same screen, with
 * the same params, and the same once-per-code answer. Without one, such a code takes the base path, as before.
 */
export function openConnectFor(
  navigation: Navigates,
  text: string,
  { fromOwnScan, agent }: { fromOwnScan?: true; agent?: Agent } = {}
): void {
  takeAgentCode()
  const route = connectRouteOf(text)
  if (route === 'hcp')
    navigation.navigate(Screens.HcpConnect, fromOwnScan ? { link: text, fromOwnScan } : { link: text })
  else if (route === 'vtaAsk' && agent)
    void routeKeyringAgentLink(text, agent, (destination) => {
      // Through the main stack, as the main scanner does (utils/helpers.ts): the screen is in another tab's stack.
      const { name, params } = myAgentLinkRoute(destination)
      ;(navigation as unknown as { navigate: (name: string, params?: object) => void }).navigate(name, params)
    }).catch(() => undefined)
  else navigation.navigate(Screens.ConnectAgent, { link: text })
}
