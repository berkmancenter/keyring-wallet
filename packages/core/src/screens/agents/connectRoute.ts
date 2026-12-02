/**
 * One "Connect an agent" for both kinds of agent (283.9, C12's one entry; Alberto: "Show both, route by code"): the
 * code scanned or pasted decides the path. An HCP connect link goes to the HCP path (`HcpConnect`); anything else to the
 * base path (`ConnectAgent`, with the link), whose own checks say what is wrong with a code that is neither (expired, or
 * not a pairing code). Before this, on a VTA serving HCP every code went to the HCP path, which refused a base code as
 * "not a code for connecting an agent".
 *
 * @module screens/agents/connectRoute
 */
import { readHcpConnectLink } from '../../modules/connected-agents/hcp/connectLink'
import { Screens } from '../../types/navigators'

export type ConnectRoute = 'hcp' | 'base'

/** The path a scanned or pasted code takes. */
export const connectRouteOf = (text: string): ConnectRoute => (readHcpConnectLink(text) ? 'hcp' : 'base')

type Navigates = { navigate: (name: string, params?: object) => void }

/** Open the path for `text` from a screen of the My Agent stack, where both are registered. */
export function openConnectFor(navigation: Navigates, text: string): void {
  if (connectRouteOf(text) === 'hcp') navigation.navigate(Screens.HcpConnect, { link: text })
  else navigation.navigate(Screens.ConnectAgent, { link: text })
}
