/**
 * Whether the VTA this phone administers serves the HCP lane (Alberto, 2026-12-02: "HCP only where the VTA serves
 * it"). HCP is on in every build (`hcpFlag.ts`); which list the AI agents tab draws is decided here, by the agent's own
 * task list (`vtaAgent.servedTypes`, Trust Task discovery):
 *
 * - **served:** it lists both of the lane's tasks (`HCP_LANE_TASKS`): the tab draws the HCP list, as it did with the
 *   Developer switch on.
 * - **notServed:** it answered with a list that lacks them: the tab draws the base list and its Connect, exactly as with
 *   HCP off. Kept for that VTA, but not trusted when a Memory access code arrives: the list may be one kept from
 *   before the VTA was upgraded, so the VTA is asked once more, live, before the person is told it lacks the lane
 *   (`recheckHcpServed`). A pull to refresh on the tab asks once more too, keeping the list shown meanwhile.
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
 * Ask `listTypes`, and keep the answer: no list counts as `noList`. Shown as "checking" meanwhile, unless `keepShown`:
 * then the answer kept stays as it is until the new one is in.
 */
async function ask(
  vtaDid: string,
  listTypes: () => Promise<readonly string[] | undefined>,
  timeoutMs: number,
  asks: number,
  noList: HcpServed,
  keepShown = false
): Promise<HcpServed> {
  const mine = ++asked
  if (!keepShown) set({ vtaDid, served: 'checking', asks })
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<HcpServed>((resolve) => {
    timer = setTimeout(() => resolve(noList), timeoutMs)
  })
  // A list that throws at once, or gives no promise, is no list too: the ask never stays "checking".
  const listed = Promise.resolve()
    .then(listTypes)
    .then(
      (types): HcpServed =>
        !types || types.length === 0 ? noList : HCP_LANE_TASKS.every((t) => types.includes(t)) ? 'served' : 'notServed',
      (): HcpServed => noList
    )
  const served = await Promise.race([listed, late])
  if (timer) clearTimeout(timer)
  // Only the latest ask, for the VTA still asked about, may set the answer.
  if (mine === asked && known.vtaDid === vtaDid) set({ vtaDid, served, asks: known.asks })
  return served
}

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
  return ask(vtaDid, listTypes, timeoutMs, asks + 1, 'failed')
}

/**
 * Ask once more about a VTA kept as "notServed", because a Memory access code just arrived for it: the kept answer may
 * come from a list the phone kept from before the VTA was upgraded. Shown as "checking" meanwhile. Only a list with
 * both of the lane's tasks makes it "served"; no list, an error or a timeout leaves it "notServed", as it was before
 * this ask. Any other answer kept, or one for another VTA, is left alone and nothing is asked.
 *
 * `keepShown` (a pull to refresh): "notServed" stays shown while the VTA is asked, so the tab keeps its list.
 */
export async function recheckHcpServed(
  vtaDid: string,
  listTypes: () => Promise<readonly string[] | undefined>,
  timeoutMs: number = HCP_DISCOVERY_TIMEOUT_MS,
  { keepShown = false }: { keepShown?: boolean } = {}
): Promise<HcpServed> {
  if (known.vtaDid !== vtaDid || known.served !== 'notServed') return known.vtaDid === vtaDid ? known.served : 'failed'
  return ask(vtaDid, listTypes, timeoutMs, known.asks, 'notServed', keepShown)
}

/** Tests only: forget the answer kept. */
export function resetHcpServedForTests(): void {
  asked++
  known = { vtaDid: undefined, served: 'notServed', asks: 0 }
}
