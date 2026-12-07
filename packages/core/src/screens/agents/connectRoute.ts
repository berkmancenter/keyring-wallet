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
import i18next from 'i18next'
import Toast from 'react-native-toast-message'

import { takeAgentCode } from '../../modules/connected-agents/agentCode'
import { readHcpConnectLink } from '../../modules/connected-agents/hcp/connectLink'
import { linkNoticeToast } from '../../modules/trust-tasks/module/keyringLinkOpen'
import {
  KeyringLinkError,
  myAgentLinkRoute,
  routeKeyringAgentLink,
  vtaAskToOpen,
} from '../../modules/trust-tasks/module/vtiLinks'
import { MyAgentStackParams, Screens } from '../../types/navigators'

export type ConnectRoute = 'hcp' | 'vtaAsk' | 'base'

/** The path a scanned or pasted code takes. */
export const connectRouteOf = (text: string): ConnectRoute =>
  readHcpConnectLink(text) ? 'hcp' : vtaAskToOpen(text.trim()) ? 'vtaAsk' : 'base'

/** A My Agent stack screen's navigation, where both connect screens are registered. */
type Navigates = Pick<StackNavigationProp<MyAgentStackParams>, 'navigate'>

/** A "which VTA?" code read before the app's agent was ready: opened by {@link openWaitingVtaAsk} once it is. */
let waitingVtaAsk: { navigation: Navigates; text: string } | undefined

/**
 * A "which VTA?" code through the main scanner's entry (`routeKeyringAgentLink`) and its route to the screen
 * (`myAgentLinkRoute`, utils/helpers.ts): the same screen, with the same params, and the same once-per-code answer. A
 * code that entry refuses says why, in the main scanner's words for a code it cannot use (`linkNoticeToast`).
 */
function openVtaAsk(navigation: Navigates, text: string, agent: Agent): void {
  routeKeyringAgentLink(text, agent, (destination) => {
    // Through the main stack: the screen is in another tab's stack.
    const { name, params } = myAgentLinkRoute(destination)
    ;(navigation as unknown as { navigate: (name: string, params?: object) => void }).navigate(name, params)
  }).catch((error: unknown) => {
    const toast = linkNoticeToast(
      { kind: 'unusable', message: error instanceof KeyringLinkError ? error.message : undefined },
      i18next.t.bind(i18next) as never
    )
    if (toast !== 'hide') Toast.show(toast)
  })
}

/**
 * Open the path for `text` from a screen of the My Agent stack, where both are registered. A code that still waits for
 * the tab (`agentCode.ts`) is dropped: this one is what was asked for last.
 *
 * `fromOwnScan` is given only by the AI agents camera, for a code the person scanned on this phone: an HCP connect then
 * carries it (HcpConnect's route), and its approve screen folds the "Only continue if…" warning under Details. Every
 * other caller leaves it out, and the route is `{ link }` alone, as before.
 *
 * `agent`: the app's agent, for a "which VTA?" code ({@link openVtaAsk}). Without one yet, the code waits for it
 * ({@link openWaitingVtaAsk}); it never falls to the base path, which would call it "not a code for connecting an agent".
 */
export function openConnectFor(
  navigation: Navigates,
  text: string,
  { fromOwnScan, agent }: { fromOwnScan?: true; agent?: Agent } = {}
): void {
  takeAgentCode()
  waitingVtaAsk = undefined
  const route = connectRouteOf(text)
  if (route === 'hcp')
    navigation.navigate(Screens.HcpConnect, fromOwnScan ? { link: text, fromOwnScan } : { link: text })
  else if (route === 'vtaAsk') {
    if (agent) openVtaAsk(navigation, text, agent)
    else waitingVtaAsk = { navigation, text }
  } else navigation.navigate(Screens.ConnectAgent, { link: text })
}

/** Open the "which VTA?" code that waited for the app's agent, now that there is one; nothing when none waits. */
export function openWaitingVtaAsk(agent: Agent | undefined): void {
  const waiting = waitingVtaAsk
  if (!waiting || !agent) return
  waitingVtaAsk = undefined
  openVtaAsk(waiting.navigation, waiting.text, agent)
}
