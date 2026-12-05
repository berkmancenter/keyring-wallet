/**
 * scanHeldRequests — the one request a site's one-scan code is about to bring, kept off Requests while its own screen
 * answers it.
 *
 * A "Which VTA?" code that also names an agent (vtaAsk.ts) goes on, after Yes, to "Connect an agent" (HcpConnect),
 * where the person names the agent, types the number and approves. The agent's consent request reaches the phone
 * meanwhile, and Requests would list it too, with a badge and a row: a second way into the same request, which led a
 * person away from the screen that was answering it. So, from Yes until that screen closes, that one request is not
 * shown or counted (`shownApprovals`, waitingRequests.ts). The flow itself reads `vtaAgent`'s approvals directly
 * (`vtaAgentApprovalSource`), so it still finds it.
 *
 * - One hold at a time: `{ link, until }`, set by the "Which VTA?" screen just before the hand-off, `until` being
 *   the flow's own longest wait from there (`HCP_SCAN_WAIT_MS`).
 * - Only that request: an HCP grant request from the link's client, answering the link's thread
 *   (`urn:uuid:<the code's id>`), as the flow matches it (`isHcpApprovalFor`). Any other request shows as always.
 * - Released when "Connect an agent" closes, for any reason (done, cancelled, failed, left), and at `until` at the
 *   latest: a request not answered there shows in Requests again.
 *
 * @module trust-tasks/module/scanHeldRequests
 */
import { useSyncExternalStore } from 'react'

import { isHcpApprovalFor } from '../../connected-agents/hcp/approvals'
import type { HcpConnectLink } from '../../connected-agents/hcp/types'

import type { VtiApproval } from './vtaAgent'

interface Hold {
  link: HcpConnectLink
  /** Epoch ms after which the hold no longer hides anything. */
  until: number
}

let held: Hold | undefined
let version = 0
let expiry: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

const changed = () => {
  version += 1
  for (const listener of listeners) listener()
}

const clearExpiry = () => {
  if (expiry !== undefined) clearTimeout(expiry)
  expiry = undefined
}

/** The longest a timer can be set for. */
const MAX_TIMER_MS = 2 ** 31 - 1

/**
 * Keep the request the link names off Requests until `until` (epoch ms), or until {@link releaseScanHold}. Replaces
 * any hold before it: one scan at a time.
 */
export function holdForScan(link: HcpConnectLink, until: number, now: number = Date.now()): void {
  clearExpiry()
  held = { link, until }
  // Told at `until`, so a count shown meanwhile comes back by itself.
  if (until > now) {
    expiry = setTimeout(
      () => {
        expiry = undefined
        if (held?.until === until) {
          held = undefined
          changed()
        }
      },
      Math.min(until - now, MAX_TIMER_MS)
    )
  }
  changed()
}

/**
 * End the hold: the request shows in Requests again if it still waits. With a link, only a hold for that same link
 * ends (another scan's hold is left as it is); without one, any hold.
 */
export function releaseScanHold(link?: HcpConnectLink): void {
  if (!held) return
  if (link && (held.link.threadId !== link.threadId || held.link.clientVid !== link.clientVid)) return
  held = undefined
  clearExpiry()
  changed()
}

/** Told on every hold and release. */
export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Whether `approval` is the request the current scan brings, kept off Requests at `now`. Takes the partial shapes the
 * lists are typed with: `isHcpApprovalFor` reads each field it needs as possibly absent, and one missing never matches.
 */
export function isHeldForScan(approval: Partial<VtiApproval>, now: number = Date.now()): boolean {
  if (!held || held.until <= now) return false
  return isHcpApprovalFor(approval as VtiApproval, held.link)
}

/** Re-renders the caller on every hold and release, so what it shows through `shownApprovals` follows the hold. */
export function useScanHold(): number {
  return useSyncExternalStore(subscribe, () => version)
}
