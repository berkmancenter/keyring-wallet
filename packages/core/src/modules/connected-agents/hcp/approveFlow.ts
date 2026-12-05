/**
 * The HCP approval, as a small state machine (step 7.27 track C, part 2, "The flow, decided"):
 *
 * 1. The person names the agent (the name is Keyring's, never the request's) and scans the link: {@link start}. A link
 *    whose grant was already approved (`threadApproved`) says so: `alreadyApproved`. One whose thread Keyring holds
 *    another record for (`threadInUse`) is not approved twice: `expired`.
 * 2. Keyring waits for the VTA's consent request for that link ({@link findHcpApproval}).
 * 3. It waits at most {@link HCP_SCAN_WAIT_MS} from the scan, then `expired`.
 * 4. An approval whose own `expiresAt` has passed is `expired` too.
 * 5. The person types the four digits from their terminal: one try. A mismatch denies the request and counts one
 *    wrong number on `../lockout.ts`, as the base path's pairing does; while locked out, scanning gives `locked`
 *    before any wait.
 * 6. A match shows the approve view. A request that names no purpose shows the purposes approving allows (no picker:
 *    VTI has not defined how a choice reaches the VTA);
 * 7. Approve declines (denies) a request Keyring cannot approve in V0: a `persistence` other than `temporary`, or a
 *    grant `expiresAt` not in the future or more than {@link HCP_MAX_GRANT_TERM_MS} ahead (HCP 6.1.3). Otherwise it first writes part 3's approval in flight (`beforeApprove`, naming the
 *    grant), then calls `decide(id, 'approve')`, which runs the phone's owner check itself; 8. on `approved`,
 *    `onApproved` makes it part 3's connection; 9. Cancel before Approve denies the request if one was found, and
 *    otherwise sends nothing.
 *
 * The match number is never kept: not in a state, a view, a call or a log. The typed digits are compared and dropped.
 *
 * @module connected-agents/hcp/approveFlow
 */
import type { PairingLockout } from '../lockout'
import {
  findHcpApproval,
  hcpApprovalExpired,
  isHcpApprovalFor,
  readHcpEffects,
  type HcpApprovalSource,
} from './approvals'
import { hcpApproveView } from './approveView'
import { hcpNumberMatches } from './matchNumber'
import { isHcpEnabled } from './hcpFlag'
import type { HcpApprovalView, HcpConnectLink } from './types'

/** How long Keyring waits for the consent request after the scan: the same bound as the request's `expiresAt`. */
export const HCP_SCAN_WAIT_MS = 5 * 60 * 1000

/** The longest grant term Keyring approves: HCP 6.1.3's 24 hours for a temporary grant. */
export const HCP_MAX_GRANT_TERM_MS = 24 * 60 * 60 * 1000
/** The reasons sent with the deny when Keyring cannot approve the request's terms in V0. */
export const HCP_NOT_TEMPORARY_REASON = 'only a temporary grant can be approved'
export const HCP_BAD_TERM_REASON = 'the grant expiry is not within the next 24 hours'

/** The reason sent with the deny when the typed number does not match. */
export const HCP_WRONG_NUMBER_REASON = 'the number did not match'
/** The reason sent with the deny when the person cancels. */
export const HCP_CANCEL_REASON = 'cancelled'

/** Where the flow is. Messages are copy keys (`./copy.ts`); no state holds the match number. */
export type HcpApproveState =
  | { state: 'idle' }
  | { state: 'locked'; minutes: number; message: { key: 'Locked'; params: { n: string } } }
  | { state: 'waiting' }
  | { state: 'expired'; message: { key: 'CodeExpiredStartAgain' } }
  | { state: 'alreadyApproved'; message: { key: 'AlreadyApproved' } }
  | { state: 'wrongNumber'; message: { key: 'WrongNumberWhereStarted' } }
  | { state: 'numberEntry' }
  | { state: 'approve'; view: HcpApprovalView }
  | { state: 'approving'; view: HcpApprovalView }
  | { state: 'approved'; view: HcpApprovalView }
  | { state: 'failed'; error: string; message: HcpApproveFailure }
  | { state: 'cancelled'; message: { key: 'ApproveCancelled' } }

/**
 * What a `failed` state shows, chosen by case, never from the error: `error` is the raw text (a thrown message, the
 * VTA's own error or status) for logs and tests, and is never what the person reads.
 * - `ApproveNotApprovedStartAgain`: nothing was approved (no name, or the record before `decide` failed); another try is safe.
 * - `ApproveNotRecorded`: approved, the grant exists, only the record failed; the reconcile completes it, and no other
 *   try may be offered (a second approval creates a second grant).
 * - `ApproveDeclined`: the VTA did not approve (`decide` failed, or the request settled other than approved).
 * - `ApproveAnsweredElsewhere`: approved outside this flow while it waited.
 * - `ApproveNotTemporary`, `ApproveBadTerm`: Keyring declined terms it cannot approve in V0 (and denied the request).
 */
export type HcpApproveFailure =
  | { key: 'ApproveNotApprovedStartAgain' }
  | { key: 'ApproveNotRecorded'; params: { name: string } }
  | { key: 'ApproveDeclined' }
  | { key: 'ApproveAnsweredElsewhere' }
  | { key: 'ApproveNotTemporary'; params: { name: string } }
  | { key: 'ApproveBadTerm'; params: { name: string } }

export interface HcpApproveFlowDeps {
  source: HcpApprovalSource
  /** The base path's lockout (`../lockout.ts`), shared with pairing: the same wrong-number count. */
  lockout: Pick<PairingLockout, 'state' | 'recordWrongNumber'>
  clock: () => Date
  /**
   * Part 3 writes the approval in flight here, BEFORE `decide(approve)` (`./store.ts`, `beginHcpApproval`): it names
   * the grant the approval would create, so a failure or a stop from here on leaves a record for the reconcile rather
   * than a grant with none. If it fails, nothing is approved. `startedAt` is the clock just before the write.
   */
  beforeApprove: (
    view: HcpApprovalView,
    approval: { id: string; expiresAt: string },
    startedAt: Date
  ) => Promise<void> | void
  /**
   * Part 3 makes the approval in flight the connection here (`recordHcpApproval`). `approvedAt` is the clock when
   * `decide(approve)` resolved. If it fails, the approval in flight stays and the reconcile completes it.
   */
  onApproved: (view: HcpApprovalView, approvedAt: Date) => Promise<void> | void
  /**
   * Whether Keyring already holds a record for the thread (`HcpConnectionStore.hasThread`): such a link is never
   * approved again. Absent: nothing is checked.
   */
  threadInUse?: (threadId: string) => Promise<boolean>
  /**
   * Whether a grant for the thread was already approved (a connection or a retiring grant names it): scanning its link
   * again says so, rather than that the code expired. Checked before `threadInUse`. Absent: nothing is checked.
   */
  threadApproved?: (threadId: string) => Promise<boolean>
  /** A timer, for the waits; `setTimeout` by default. Returns its cancel. */
  setTimer?: (run: () => void, ms: number) => () => void
}

export interface HcpApproveFlow {
  /** `site`: the scanned code said `_c=site`; the view, and so the records, then say `kind: 'site'`. */
  start(input: { name: string; link: HcpConnectLink; site?: boolean }): Promise<HcpApproveState>
  typeNumber(digits: string): Promise<HcpApproveState>
  approve(): Promise<HcpApproveState>
  cancel(): Promise<HcpApproveState>
  state(): HcpApproveState
  subscribe(listener: () => void): () => void
}

const TERMINAL = new Set<HcpApproveState['state']>([
  'locked',
  'expired',
  'alreadyApproved',
  'wrongNumber',
  'approved',
  'failed',
  'cancelled',
])

const EXPIRED: HcpApproveState = { state: 'expired', message: { key: 'CodeExpiredStartAgain' } }
const ALREADY_APPROVED: HcpApproveState = { state: 'alreadyApproved', message: { key: 'AlreadyApproved' } }

const defaultTimer = (run: () => void, ms: number) => {
  const t = setTimeout(run, ms)
  return () => clearTimeout(t)
}

const CANCELLED: HcpApproveState = { state: 'cancelled', message: { key: 'ApproveCancelled' } }

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const failed = (error: string, message: HcpApproveFailure): HcpApproveState => ({ state: 'failed', error, message })

/** Why Keyring cannot approve the view's terms in V0 at `now`, with the deny's reason; undefined when it can. */
export function unapprovable(
  view: HcpApprovalView,
  now: Date
): { reason: string; message: HcpApproveFailure } | undefined {
  const params = { name: view.title.params.name }
  if (view.persistence !== 'temporary') {
    return { reason: HCP_NOT_TEMPORARY_REASON, message: { key: 'ApproveNotTemporary', params } }
  }
  const ends = Date.parse(view.expiresAt) - now.getTime()
  if (!(ends > 0) || ends > HCP_MAX_GRANT_TERM_MS) {
    return { reason: HCP_BAD_TERM_REASON, message: { key: 'ApproveBadTerm', params } }
  }
  return undefined
}

export function createHcpApproveFlow(deps: HcpApproveFlowDeps): HcpApproveFlow {
  const setTimer = deps.setTimer ?? defaultTimer
  const listeners = new Set<() => void>()
  let current: HcpApproveState = { state: 'idle' }
  let starting = false
  let name = ''
  let link: HcpConnectLink | undefined
  let site = false
  let scanAt = 0
  /** The approval found for the link: its id and what Approve shows. */
  let found: { id: string; view: HcpApprovalView } | undefined
  let stopSource: (() => void) | undefined
  let stopTimer: (() => void) | undefined

  const teardown = () => {
    stopSource?.()
    stopSource = undefined
    stopTimer?.()
    stopTimer = undefined
  }

  const set = (next: HcpApproveState): HcpApproveState => {
    current = next
    if (TERMINAL.has(next.state)) teardown()
    listeners.forEach((l) => l())
    return current
  }

  const armAt = (at: number) => {
    stopTimer?.()
    stopTimer = setTimer(refresh, Math.max(0, at - deps.clock().getTime()))
  }

  /** Look again at the approvals and the time: on every change of the source, and when a wait runs out. */
  function refresh(): void {
    if (!link) return
    const now = deps.clock()
    const approvals = deps.source.list()
    if (current.state === 'waiting') {
      const approval = findHcpApproval(approvals, link, now)
      if (approval) {
        const effects = readHcpEffects(approval)
        if (!effects) return
        const view = hcpApproveView(name, effects, link.threadId)
        found = { id: approval.id, view: site ? { ...view, kind: 'site' } : view }
        set({ state: 'numberEntry' })
        armAt(Date.parse(approval.expiresAt))
        return
      }
      const lapsed = approvals.some(
        (a) =>
          isHcpApprovalFor(a, link as HcpConnectLink) &&
          (a.status === 'expired' || (a.status === 'pending' && hcpApprovalExpired(a, now)))
      )
      if (lapsed || now.getTime() - scanAt >= HCP_SCAN_WAIT_MS) set(EXPIRED)
      return
    }
    if ((current.state === 'numberEntry' || current.state === 'approve') && found) {
      const approval = approvals.find((a) => a.id === found?.id)
      if (!approval || approval.status === 'expired' || hcpApprovalExpired(approval, now)) {
        set(EXPIRED)
      } else if (approval.status !== 'pending') {
        // Decided somewhere else (the ordinary Requests screen): this flow has nothing left to approve.
        set(
          failed(
            approval.error ?? approval.status,
            approval.status === 'approved' ? { key: 'ApproveAnsweredElsewhere' } : { key: 'ApproveDeclined' }
          )
        )
      }
    }
  }

  const deny = async (id: string, reason: string) => {
    await deps.source.decide(id, 'deny', reason).catch(() => undefined)
  }

  return {
    state: () => current,

    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    async start(input) {
      if (current.state !== 'idle' || starting) return current
      // Nothing runs unless both flags are on.
      if (!isHcpEnabled()) return current
      const given = input.name.trim()
      if (!given) return set(failed('invalid-name', { key: 'ApproveNotApprovedStartAgain' }))
      starting = true
      try {
        const lock = await deps.lockout.state()
        if (current.state !== 'idle') return current
        if (lock.locked) {
          return set({
            state: 'locked',
            minutes: lock.minutesLeft,
            message: { key: 'Locked', params: { n: String(lock.minutesLeft) } },
          })
        }
        // A link is approved once: say so when it was (from here or from Requests), else a held thread is spent.
        if (await deps.threadApproved?.(input.link.threadId)) return set(ALREADY_APPROVED)
        if (current.state !== 'idle') return current
        if (await deps.threadInUse?.(input.link.threadId)) return set(EXPIRED)
        if (current.state !== 'idle') return current
        name = given
        link = input.link
        site = input.site === true
        scanAt = deps.clock().getTime()
        set({ state: 'waiting' })
        stopSource = deps.source.subscribe(refresh)
        armAt(scanAt + HCP_SCAN_WAIT_MS)
        refresh()
        return current
      } finally {
        starting = false
      }
    },

    async typeNumber(digits) {
      if (current.state !== 'numberEntry' || !found || !link) return current
      // Exactly four ASCII digits, or nothing is sent and the one try is not used (as pairing does).
      if (typeof digits !== 'string' || !/^[0-9]{4}$/.test(digits)) return current
      refresh()
      if (current.state !== 'numberEntry') return current
      if (hcpNumberMatches(digits, link.threadId, link.clientVid)) return set({ state: 'approve', view: found.view })
      // One try (plan §6): a mismatch ends the flow, denies the request and counts toward the lockout.
      const id = found.id
      set({ state: 'wrongNumber', message: { key: 'WrongNumberWhereStarted' } })
      await deny(id, HCP_WRONG_NUMBER_REASON)
      await deps.lockout.recordWrongNumber()
      return current
    },

    async approve() {
      if (current.state !== 'approve' || !found) return current
      refresh()
      if (current.state !== 'approve') return current
      const { id, view } = found
      const refusal = unapprovable(view, deps.clock())
      if (refusal) {
        set(failed(refusal.reason, refusal.message))
        await deny(id, refusal.reason)
        return current
      }
      set({ state: 'approving', view })
      const listed = () => deps.source.list().find((a) => a.id === id)
      const approval = listed()
      if (!approval) return set(EXPIRED)
      try {
        // The record first, then the approval: from here on a failure leaves a record naming the grant, not a gap.
        await deps.beforeApprove(view, { id, expiresAt: approval.expiresAt }, deps.clock())
      } catch (error) {
        return set(
          failed(`not recorded, so not approved: ${errorText(error)}`, { key: 'ApproveNotApprovedStartAgain' })
        )
      }
      try {
        // `decide` runs the phone's owner check (face or fingerprint) itself; none is added here.
        await deps.source.decide(id, 'approve', undefined, { skipHook: true })
      } catch (error) {
        return set(failed(listed()?.error ?? errorText(error), { key: 'ApproveDeclined' }))
      }
      const after = listed()
      if (after?.status !== 'approved') return set(failed(after?.error ?? 'not approved', { key: 'ApproveDeclined' }))
      const approvedAt = deps.clock()
      try {
        await deps.onApproved(view, approvedAt)
      } catch (error) {
        return set(
          failed(`approved, but not recorded: ${errorText(error)}`, {
            key: 'ApproveNotRecorded',
            params: { name: view.title.params.name },
          })
        )
      }
      return set({ state: 'approved', view })
    },

    async cancel() {
      const s = current.state
      if (s === 'idle' || s === 'waiting') return set(CANCELLED)
      if ((s === 'numberEntry' || s === 'approve') && found) {
        const id = found.id
        set(CANCELLED)
        await deny(id, HCP_CANCEL_REASON)
      }
      return current
    },
  }
}
