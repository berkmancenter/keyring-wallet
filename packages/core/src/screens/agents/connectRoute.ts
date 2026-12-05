/**
 * One "Connect an agent" for both kinds of agent (283.9, C12's one entry; Alberto: "Show both, route by code"): the
 * code scanned or pasted decides the path. An HCP connect link goes to the HCP path (`HcpConnect`); anything else to the
 * base path (`ConnectAgent`, with the link), whose own checks say what is wrong with a code that is neither (expired, or
 * not a pairing code). Before this, on a VTA serving HCP every code went to the HCP path, which refused a base code as
 * "not a code for connecting an agent".
 *
 * @module screens/agents/connectRoute
 */
import { takeAgentCode } from '../../modules/connected-agents/agentCode'
import { readHcpConnectLink } from '../../modules/connected-agents/hcp/connectLink'
import type { StackNavigationProp } from '@react-navigation/stack'

import { MyAgentStackParams, Screens } from '../../types/navigators'

export type ConnectRoute = 'hcp' | 'base'

/** The path a scanned or pasted code takes. */
export const connectRouteOf = (text: string): ConnectRoute => (readHcpConnectLink(text) ? 'hcp' : 'base')

/** A My Agent stack screen's navigation, where both connect screens are registered. */
type Navigates = Pick<StackNavigationProp<MyAgentStackParams>, 'navigate'>

/**
 * Open the path for `text` from a screen of the My Agent stack, where both are registered. A code that still waits for
 * the tab (`agentCode.ts`) is dropped: this one is what was asked for last.
 *
 * `fromOwnScan` is given only by the AI agents camera, for a code the person scanned on this phone: an HCP connect then
 * carries it (HcpConnect's route), and its approve screen folds the "Only continue if…" warning under Details. Every
 * other caller leaves it out, and the route is `{ link }` alone, as before.
 */
export function openConnectFor(navigation: Navigates, text: string, fromOwnScan?: true): void {
  takeAgentCode()
  if (connectRouteOf(text) === 'hcp')
    navigation.navigate(Screens.HcpConnect, fromOwnScan ? { link: text, fromOwnScan } : { link: text })
  else navigation.navigate(Screens.ConnectAgent, { link: text })
}
