/**
 * Whether the VTA this phone administers serves the HCP lane (Alberto, 2026-12-02: "HCP only where the VTA serves
 * it"). HCP is on in every build (`hcpFlag.ts`); which list the AI agents tab draws is decided here, by the agent's own
 * task list (`vtaAgent.servedTypes`, Trust Task discovery):
 *
 * - **served:** it lists both of the lane's tasks (`HCP_LANE_TASKS`): the tab draws the HCP list, as it did with the
 *   Developer switch on.
 * - **notServed:** it answered with a list that lacks them: the tab draws the base list and its Connect, exactly as with
 *   HCP off. A definite answer, kept for that VTA.
 * - **failed:** no list (nothing listed, cannot be asked, an error, or no answer within `HCP_DISCOVERY_TIMEOUT_MS`): the
 *   tab draws the base list too, so it fails closed and is never stuck. Not kept as an answer: the next ask (the tab
 *   shown again) asks again, up to `HCP_DISCOVERY_MAX_ASKS` asks per VTA per run.
 * - **checking:** asked, no answer yet: the tab shows a neutral loading state, so it never draws one list and then the
 *   other.
 *
 * One answer is kept, for the VTA it was asked about. A different VTA (or none) is asked again; an answer that comes
 * back for a VTA the phone no longer administers is dropped.
 *
 * @module connected-agents/hcp/hcpServed
 */
import { HCP_GRANTS_REQUEST, HCP_GRANTS_REVOKE } from './types'

/** The tasks the lane cannot work without: the grant the person approves, and its revoke. */
export const HCP_LANE_TASKS: readonly string[] = [HCP_GRANTS_REQUEST, HCP_GRANTS_REVOKE]

/** How long the tab waits for the agent's task list before it draws the base list. */
export const HCP_DISCOVERY_TIMEOUT_MS = 10 * 1000

/** How many times one VTA is asked in a run while it gives no list: then the base list stays, unasked. */
export const HCP_DISCOVERY_MAX_ASKS = 3

export type HcpServed = 'checking' | 'served' | 'notServed' | 'failed'

type Known = { vtaDid: string | undefined; served: HcpServed; asks: number }

let known: Known = { vtaDid: undefined, served: 'notServed', asks: 0 }
let asked = 0
const listeners = new Set<() => void>()

const set = (next: Known) => {
  known = next
  for (const listener of listeners) listener()
}

/** The answer kept, and for which VTA (`useSyncExternalStore`'s snapshot: the same object until it changes). */
export const hcpServedKnown = (): Known => known

export function subscribeHcpServed(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Whether the answer kept says the lane is served, for this VTA. */
export const isHcpServedFor = (vtaDid: string | undefined): boolean =>
  !!vtaDid && known.vtaDid === vtaDid && known.served === 'served'

/** Whether the answer kept says the lane is served, whichever VTA it was asked about (for code with no VTA at hand). */
export const isHcpServedNow = (): boolean => known.served === 'served'

/**
 * Ask whether `vtaDid` serves the lane, through `listTypes` (the agent's task list), unless a definite answer for it is
 * kept, or it has been asked `HCP_DISCOVERY_MAX_ASKS` times with no list. No VTA: not served, nothing asked. No list, an
 * error or a timeout answers "failed".
 */
export async function checkHcpServed(
  vtaDid: string | undefined,
  listTypes: () => Promise<readonly string[] | undefined>,
  timeoutMs: number = HCP_DISCOVERY_TIMEOUT_MS
): Promise<HcpServed> {
  if (!vtaDid) {
    if (known.vtaDid !== undefined || known.served !== 'notServed')
      set({ vtaDid: undefined, served: 'notServed', asks: 0 })
    return 'notServed'
  }
  const same = known.vtaDid === vtaDid
  if (same && (known.served === 'served' || known.served === 'notServed' || known.served === 'checking')) {
    return known.served
  }
  const asks = same ? known.asks : 0
  if (same && known.served === 'failed' && asks >= HCP_DISCOVERY_MAX_ASKS) return 'failed'
  const mine = ++asked
  set({ vtaDid, served: 'checking', asks: asks + 1 })
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<HcpServed>((resolve) => {
    timer = setTimeout(() => resolve('failed'), timeoutMs)
  })
  const listed = listTypes().then(
    (types): HcpServed =>
      !types || types.length === 0 ? 'failed' : HCP_LANE_TASKS.every((t) => types.includes(t)) ? 'served' : 'notServed',
    (): HcpServed => 'failed'
  )
  const served = await Promise.race([listed, late])
  if (timer) clearTimeout(timer)
  // Only the latest ask, for the VTA still asked about, may set the answer.
  if (mine === asked && known.vtaDid === vtaDid) set({ vtaDid, served, asks: known.asks })
  return served
}

/** Tests only: forget the answer kept. */
export function resetHcpServedForTests(): void {
  asked++
  known = { vtaDid: undefined, served: 'notServed', asks: 0 }
}
