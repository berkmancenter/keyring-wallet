/**
 * "Keep it connected" on the HCP path (step 7.29, C12; companion `2026-12-01-bam-1.md` §3 "The persistent act on the
 * HCP path", assumption 7, tests T9 and T10): the same act and sheet as the base path's step 7.28, sent as the
 * person's Management Client, offered only once the VTA shows it serves H1's persistence act.
 *
 * The screens get one port, {@link HcpKeepConnectedPort}, with two functions:
 * - `supported()`: does this VTA serve the act. Read from the VTA's `trust-task-discovery/0.4` listing (VTI hcp.md
 *   decision 26: the `hcp/*` tasks are advertised there), asked once and cached for the port's life, which is one
 *   session (`hcpPorts` builds one port per `ConnectedAgentsRoot`). A conclusive answer is cached; a failed ask is not,
 *   so the next call asks again. Absent, pending or failed: no button.
 * - `keepConnected(id, confirm)`: the act. The owner check (`confirm`) is asked first; anything but `true` sends
 *   nothing. Failures reuse the base path's codes (`../keepConnected.ts`, `KeepConnectedResult`).
 *
 * **Pending VTI H1.** At VTI main `280ad920c` H1 serves the context plane only; "persistent grants as a separate act"
 * is "still to do" (VTI `hcp-plan.md` §V1), and the hcp suite pin (4e2dd42fa) names no persistence task. So
 * {@link HCP_PERSIST_TASK} is a placeholder no VTA lists, which keeps `supported()` false and the act unoffered, and the
 * wire call is {@link hcpPersistWireStub}, which sends nothing. When H1 ships: set the task's Type URI and replace the
 * stub with the real call (TODO(VTI H1) below). The port's shape does not change.
 *
 * **The intent goes first**, as on the base path: once the VTA has answered, the grant is persistent and cannot be
 * made temporary again from here, and a record left temporary would read Expired at its old `expiresAt` while the
 * grant keeps working. So a {@link HcpKeepConnectedIntent} is written before the send and removed once the record is
 * persistent; {@link settleHcpKeepConnected} finishes one whose answer came back but whose record write failed.
 *
 * Approve never elects persistence (HCP 6.1.4; `./approveFlow.ts` declines a request whose `persistence` is not
 * `temporary`); this act exists only after the grant is approved and recorded.
 *
 * Nothing here logs a payload, a response or a grant id.
 *
 * @module connected-agents/hcp/keepConnected
 */
import type { Agent } from '@credo-ts/core'

import { deleteKeyed, listKeyed, putKeyed } from '../../trust-tasks/module/keyedRecords'
import type { KeepConnectedResult } from '../keepConnected'
import type { HcpConnectionStore } from './store'
import type { HcpConnection } from './types'
import { callHcp, onHcpFailure, type HcpCallOutcome, type HcpVtaPort } from './vtaPort'

// version-pinned: discovery 0.4 is the listing VTI advertises the hcp/* tasks through (hcp.md decision 26)
export const HCP_DISCOVERY_04 = 'https://trusttasks.org/spec/trust-task-discovery/0.4'

/**
 * TODO(VTI H1): H1's persistence act. Not in the hcp suite at 4e2dd42fa and not served by VTI main (`280ad920c`), so
 * this is a placeholder, chosen so that no VTA lists it: `supported()` stays false until it is replaced by the Type
 * URI H1 ships.
 */
export const HCP_PERSIST_TASK = 'urn:keyring:pending-vti-h1:hcp-grant-persistence'

/** The grant's `persistence` once the act has been answered. */
export const HCP_PERSISTENT = 'persistent'

/** The H1 wire call: elect persistence for one grant. Its outcome as `callHcp` gives it. */
export type HcpPersistWire = (port: HcpVtaPort, grantId: string) => Promise<HcpCallOutcome<unknown>>

/**
 * TODO(VTI H1): the stub of the wire call. It sends nothing and answers a refusal, so even a fake `supported()` could
 * not make the act appear to succeed. Replace with `callHcp(port, HCP_PERSIST_TASK, { grantId })` (or H1's payload)
 * once H1 ships the task.
 */
export const hcpPersistWireStub: HcpPersistWire = async () => ({ ok: false, refused: 'pendingVtiH1' })

/**
 * Why the act did not finish: the base path's codes (`KeepConnectedResult`), those that apply to an HCP grant.
 * - `noRecord`: no record by that id.
 * - `notOffered`: the VTA does not serve the act, or the record is not a temporary, unrevoked, unexpired grant whose id
 *   Keyring knows (also when it left that state while the act was sent).
 * - `notSaved`: the intent could not be written, so nothing was sent.
 * - `unreachable`: the act was sent and not answered. The intent stays, since the grant may be persistent.
 * - `notApplied`: the VTA refused the act. The record and grant are as they were; the intent is removed.
 * - `notRecorded`: the VTA answered, but the record could not be made persistent. The intent stays, and
 *   {@link settleHcpKeepConnected} makes the record persistent later.
 */
export type HcpKeepConnectedCode = Extract<
  Extract<KeepConnectedResult, { ok: false }>['code'],
  'noRecord' | 'notOffered' | 'notSaved' | 'unreachable' | 'notApplied' | 'notRecorded'
>

/**
 * The act's result. `notConfirmed`: the owner check was cancelled, failed or threw, and nothing was read, written or
 * sent; the screen draws no line for it (as "Not now").
 */
export type HcpKeepConnectedResult =
  | { ok: true }
  | { ok: false; code: HcpKeepConnectedCode }
  | { ok: false; notConfirmed: true }

/** The one port the HCP screens use for "Keep it connected". */
export interface HcpKeepConnectedPort {
  /** Whether this VTA serves H1's persistence act. False when it is absent, not yet known, or could not be asked. */
  supported(): Promise<boolean>
  /**
   * Keep HCP connection `id` connected: ask `confirm` (the owner's face or fingerprint) first, then send the act.
   * Call it only from the sheet, after its text (`KeepConnectedTitle`, `KeepConnectedBody`) has been shown.
   */
  keepConnected(id: string, confirm: () => Promise<boolean>): Promise<HcpKeepConnectedResult>
}

/** The port, plus what the app runs beside the screens: {@link settleHcpKeepConnected} over the same stores. */
export interface HcpKeepConnectedService extends HcpKeepConnectedPort {
  settle(): Promise<number>
}

export const HCP_KEEP_CONNECTED_RECORD_TYPE = 'keyring/hcp-keep-connected'
export const HCP_KEEP_CONNECTED_INTENT_KIND = 'intent'

/** An act about to be sent, or sent with its outcome not yet recorded. One per record, keyed by the record's `id`. */
export type HcpKeepConnectedIntent = {
  /** The record's `id` (the client's VID): the intent's key. */
  id: string
  grantId: string
  /** When the intent was written, just before the send; the record's `persistentElectedAt` once completed. */
  startedAt: string
  /** Set once the VTA answered the act: the grant is persistent, and only the record is left to write. */
  answeredAt?: string
}

/** The intents, as generic keyed records under {@link HCP_KEEP_CONNECTED_RECORD_TYPE}. */
export class HcpKeepConnectedIntentStore {
  public constructor(private readonly agent: Agent) {}

  public list(): Promise<HcpKeepConnectedIntent[]> {
    return listKeyed<HcpKeepConnectedIntent>(this.agent, HCP_KEEP_CONNECTED_RECORD_TYPE, HCP_KEEP_CONNECTED_INTENT_KIND)
  }

  public put(intent: HcpKeepConnectedIntent): Promise<void> {
    return putKeyed(
      this.agent,
      HCP_KEEP_CONNECTED_RECORD_TYPE,
      HCP_KEEP_CONNECTED_INTENT_KIND,
      intent.id,
      intent as unknown as Record<string, unknown>
    )
  }

  public remove(id: string): Promise<void> {
    return deleteKeyed(this.agent, HCP_KEEP_CONNECTED_RECORD_TYPE, HCP_KEEP_CONNECTED_INTENT_KIND, id)
  }
}

export type HcpKeepConnectedDeps = {
  port: HcpVtaPort
  store: Pick<HcpConnectionStore, 'get' | 'update'>
  intents: Pick<HcpKeepConnectedIntentStore, 'list' | 'put' | 'remove'>
  clock: () => Date
  /** The wire call; {@link hcpPersistWireStub} until VTI H1. */
  persist?: HcpPersistWire
}

/** An HCP record whose grant is persistent: the act was answered and recorded. */
export const hcpIsPersistent = (c: HcpConnection): boolean => c.persistence === HCP_PERSISTENT

/**
 * Whether a record may be offered the act at `now`, the VTA's support aside: not revoked, temporary (a record with no
 * `persistence` is from V0, where only temporary grants were approved), not past `expiresAt`, and its grant id known.
 */
export function hcpKeepConnectedEligible(c: HcpConnection, now: Date): boolean {
  if (c.revokedAt) return false
  if (c.persistence !== undefined && c.persistence !== 'temporary') return false
  if (now.getTime() >= Date.parse(c.expiresAt)) return false
  return typeof c.grantId === 'string' && c.grantId !== ''
}

/** The record made persistent, elected at `electedAt`; any record not eligible is returned as it is. */
function madePersistent(c: HcpConnection, electedAt: string): HcpConnection {
  if (c.revokedAt || hcpIsPersistent(c)) return c
  return { ...c, persistence: HCP_PERSISTENT, persistentElectedAt: electedAt }
}

/** Whether a discovery 0.4 answer lists `type`. Entries are a bare URI or `{type}` (discovery 0.1 onward). */
export function discoveryLists(answer: unknown, type: string): boolean {
  const types = (answer as { supportedTypes?: unknown } | undefined)?.supportedTypes
  if (!Array.isArray(types)) return false
  return types.some((t) =>
    typeof t === 'string' ? t === type : typeof t === 'object' && t !== null && (t as { type?: unknown }).type === type
  )
}

/**
 * One port over `deps`. The discovery answer is cached for the port's life once conclusive: listed, or a listing that
 * does not name the act. An ask that fails (refused, unreachable, HCP off) is not cached.
 */
export function hcpKeepConnectedPort(deps: HcpKeepConnectedDeps): HcpKeepConnectedService {
  let known: boolean | undefined
  let asking: Promise<boolean> | undefined

  const supported = (): Promise<boolean> => {
    if (known !== undefined) return Promise.resolve(known)
    if (!asking) {
      asking = callHcp<unknown>(deps.port, HCP_DISCOVERY_04, {})
        .then((outcome) => {
          if (!outcome.ok) return false
          known = discoveryLists(outcome.value, HCP_PERSIST_TASK)
          return known
        })
        .finally(() => {
          asking = undefined
        })
    }
    return asking
  }

  return {
    supported,
    keepConnected: (id, confirm) => keepHcpConnected(deps, supported, id, confirm),
    settle: () => settleHcpKeepConnected(deps),
  }
}

async function keepHcpConnected(
  deps: HcpKeepConnectedDeps,
  supported: () => Promise<boolean>,
  id: string,
  confirm: () => Promise<boolean>
): Promise<HcpKeepConnectedResult> {
  let confirmed: unknown
  try {
    confirmed = await confirm()
  } catch {
    confirmed = false
  }
  if (confirmed !== true) return { ok: false, notConfirmed: true }

  const fail = (code: HcpKeepConnectedCode): HcpKeepConnectedResult => ({ ok: false, code })
  const record = await deps.store.get(id).catch(() => undefined)
  if (!record) return fail('noRecord')
  const startedAt = deps.clock()
  if (!hcpKeepConnectedEligible(record, startedAt)) return fail('notOffered')
  if (!(await supported().catch(() => false))) return fail('notOffered')
  const grantId = record.grantId as string

  const intent: HcpKeepConnectedIntent = { id, grantId, startedAt: startedAt.toISOString() }
  try {
    await deps.intents.put(intent)
  } catch {
    return fail('notSaved')
  }

  const outcome = await (deps.persist ?? hcpPersistWireStub)(deps.port, grantId)
  if (!outcome.ok) {
    // No answer: the grant may be persistent, so the intent stays. A refusal or HCP off: nothing changed at the VTA.
    const unanswered = onHcpFailure(outcome, { unreachable: () => true, refused: () => false, off: () => false })
    if (unanswered) return fail('unreachable')
    await deps.intents.remove(id).catch(() => undefined)
    return fail('notApplied')
  }

  await deps.intents.put({ ...intent, answeredAt: deps.clock().toISOString() }).catch(() => undefined)
  return completeIntent(deps, intent)
}

/** Make the record persistent and remove the intent. `notRecorded` (intent kept) when the record write fails. */
async function completeIntent(
  deps: Pick<HcpKeepConnectedDeps, 'store' | 'intents'>,
  intent: HcpKeepConnectedIntent
): Promise<HcpKeepConnectedResult> {
  let written: HcpConnection | undefined
  try {
    written = await deps.store.update(intent.id, (c) =>
      c.grantId === intent.grantId ? madePersistent(c, intent.startedAt) : c
    )
  } catch {
    return { ok: false, code: 'notRecorded' }
  }
  if (!written || !hcpIsPersistent(written)) {
    // The record is gone, revoked or holds another grant: there is nothing left to make persistent.
    await deps.intents.remove(intent.id).catch(() => undefined)
    return { ok: false, code: 'notOffered' }
  }
  await deps.intents.remove(intent.id).catch(() => undefined)
  return { ok: true }
}

/**
 * Finish the intents left behind (run beside the reconcile, or on opening the list). One the VTA answered is completed
 * (the record made persistent). One never answered stays while its record is still eligible, since the grant may be
 * persistent: TODO(VTI H1): read the grant back (a Management Client read of the grant's persistence) and settle it;
 * until then it is kept. One whose record is gone, revoked or past `expiresAt` is removed.
 * Returns how many intents are left.
 */
export async function settleHcpKeepConnected(
  deps: Pick<HcpKeepConnectedDeps, 'store' | 'intents' | 'clock'>
): Promise<number> {
  let left = 0
  for (const intent of await deps.intents.list()) {
    if (intent.answeredAt) {
      const result = await completeIntent(deps, intent)
      if (!result.ok && 'code' in result && result.code === 'notRecorded') left += 1
      continue
    }
    const record = await deps.store.get(intent.id).catch(() => undefined)
    if (record && record.grantId === intent.grantId && hcpKeepConnectedEligible(record, deps.clock())) {
      left += 1
      continue
    }
    await deps.intents.remove(intent.id).catch(() => undefined)
  }
  return left
}
