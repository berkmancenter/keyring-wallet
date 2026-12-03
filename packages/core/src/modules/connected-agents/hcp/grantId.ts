/**
 * Learning a grant's id after approval. VTI hcp.md §5.1 puts no `grantId` in the consent request (the VTA assigns it
 * when the grant is issued), so Keyring matches its pending grant by the request's thread and learns the id here, when
 * it first needs it (to revoke): from the client's `grant.issued` audit event (HCP 8.1, "Any new grant"), read as
 * Management Client with `hcp/audit/read`.
 *
 * A VTA that has the thread on the event (VTI main, after vta-service 0.92.0; spec PR trustoverip/dtgwg-trust-tasks-tf
 * #1487 and question 63) puts the held request's `threadId`, which the consent request names as `parentThreadId`, in
 * `grant.issued`'s `data.requestThreadId`, so the match is exact:
 * - an event of the client (a thread id is only a SHOULD be fresh, so the thread is matched together with the client)
 *   whose `data.requestThreadId` (or `data.threadId`, the name the first draft of this code guessed) is the
 *   record's thread is taken at once, whatever else is in the log and whether or not another record's window overlaps:
 *   an exact match is not a guess. A grant Keyring already holds for another record is still never taken. Two such
 *   events naming different grants for one record should not happen, and are `ambiguous` rather than a pick;
 * - an event that names another thread belongs to another request, and is never taken by the fallback below: the
 *   fallback is for an event with no thread member at all, never one that has it.
 *
 * Only an event that names no thread at all (an older VTA) falls back to a heuristic, so Keyring refuses to guess
 * rather than risk revoking another grant:
 * - the grant is the one such `grant.issued` for the client inside the record's issue window ({@link
 *   hcpIssueWindow}: from the approval's start to the latest it can have been decided, plus
 *   {@link HCP_GRANT_ISSUE_WINDOW_MS}, each widened by {@link HCP_AUDIT_SKEW_MS}), whose `grantId` is not one Keyring
 *   already holds for the client (connection, approval in flight, retiring grant);
 * - more than one such event (two approvals answered at once, or a grant another Management Client approved for the
 *   same client), or another record of the client with no `grantId` whose window overlaps this one, is `ambiguous`:
 *   nothing is learnt, so nothing is revoked, and the caller keeps the record and tries later.
 *
 * Residual risk, for events with no thread only: a grant another Management Client approved for the same client inside
 * the window, issued before Keyring's own and alone in the log at the time, is taken as Keyring's.
 *
 * TODO(vti): once a VTA release carrying `requestThreadId` is the minimum Keyring supports, drop the window fallback.
 *
 * Nothing here logs a payload or a response.
 *
 * @module connected-agents/hcp/grantId
 */
import { isInstant, readHcpAudit } from './whatItSaw/audit'
import type { HcpCallFailure, HcpVtaPort } from './vtaPort'

/** HCP 8.1's event for a new grant. */
export const HCP_GRANT_ISSUED_EVENT = 'grant.issued'

/** The refusal given, with nothing sent, when the grant's id is not yet learnt: no `grant.issued` event for it yet. */
export const HCP_GRANT_NOT_ISSUED = 'grantNotIssued'

/** The refusal given, with nothing sent, when Keyring cannot tell which `grant.issued` is this record's. */
export const HCP_GRANT_AMBIGUOUS = 'grantAmbiguous'

/** Slack on the phone's and the VTA's clocks when reading events by time. */
export const HCP_AUDIT_SKEW_MS = 60 * 1000

/**
 * How long after the consent decision the grant can still be issued: the client resubmits within the consent grant
 * (600 s), plus a margin. An assumption pending VTA confirmation.
 */
export const HCP_GRANT_ISSUE_WINDOW_MS = 15 * 60 * 1000

/** A record's approval, as far as learning its grant needs. Times are ISO-8601 instants. */
export interface HcpHeldApproval {
  threadId: string
  grantId?: string
  /** When the approval started. */
  since?: string
  /** The latest the approval can have been decided: `approvedAt`, or the consent request's own `expiresAt`. */
  decidedBy?: string
}

export interface HcpGrantIdQuery {
  /** The client's VID. */
  clientVid: string
  /** The record whose grant is looked for. */
  record: HcpHeldApproval
  /** Every other record Keyring holds for the client: their grant ids are excluded, and their windows compared. */
  held?: HcpHeldApproval[]
}

/** The learnt grant, `notIssued` when no event for it is in the log yet, or `ambiguous`; a failed read gives its failure. */
export type HcpGrantIdOutcome =
  | { ok: true; grantId: string; issuedAt: string; expiresAt?: string }
  | { ok: true; notIssued: true }
  | { ok: true; ambiguous: true }
  | HcpCallFailure

/** The window in which a record's `grant.issued` can fall, in ms, or undefined when its times are unreadable. */
export function hcpIssueWindow(record: HcpHeldApproval): { from: number; to: number } | undefined {
  const since = record.since ? Date.parse(record.since) : NaN
  const decidedBy = record.decidedBy ? Date.parse(record.decidedBy) : NaN
  if (Number.isNaN(since) || Number.isNaN(decidedBy)) return undefined
  return {
    from: since - HCP_AUDIT_SKEW_MS,
    to: Math.max(since, decidedBy) + HCP_GRANT_ISSUE_WINDOW_MS + HCP_AUDIT_SKEW_MS,
  }
}

/** The thread an event names: `data.requestThreadId`, else the placeholder `data.threadId`; undefined when neither. */
function threadOf(e: { data?: Record<string, unknown> }): string | undefined {
  for (const key of ['requestThreadId', 'threadId']) {
    const v = e.data?.[key]
    if (typeof v === 'string' && v !== '') return v
  }
  return undefined
}

export async function learnHcpGrantId(port: HcpVtaPort, query: HcpGrantIdQuery): Promise<HcpGrantIdOutcome> {
  const window = hcpIssueWindow(query.record)
  if (!window) return { ok: true, notIssued: true }
  const others = (query.held ?? []).filter((h) => h.threadId !== query.record.threadId)
  // Every grant Keyring holds for the client is another record's, even one on this record's own thread (a connection
  // and a retiring grant or an approval in flight on a reused thread): only the record's own grant is not excluded.
  const exclude = new Set(
    (query.held ?? []).flatMap((h) => (h.grantId && h.grantId !== query.record.grantId ? [h.grantId] : []))
  )
  const read = await readHcpAudit(port, {
    client: query.clientVid,
    eventType: HCP_GRANT_ISSUED_EVENT,
    from: new Date(window.from).toISOString(),
  })
  if (read.failure) return read.failure
  // A thread id is only a SHOULD be fresh, so a thread alone is not enough: the event must also be the client's (the
  // read is filtered by client, and an event that names a different Context Client as its initiator is not taken).
  // A redacted initiator names no client (the reader leaves its id out), so such an event is the read's own client's.
  const ofClient = (e: { initiatorRole?: string; initiatorId?: string }) =>
    !(e.initiatorRole === 'context-client' && e.initiatorId !== undefined && e.initiatorId !== query.clientVid)
  const issued = read.events.filter(
    (e) => e.eventType === HCP_GRANT_ISSUED_EVENT && e.grantId !== null && !exclude.has(e.grantId) && ofClient(e)
  )
  // An exact match needs no window and no comparison with other records.
  const exact = issued.filter((e) => threadOf(e) === query.record.threadId)
  if (exact.length > 0) {
    if (new Set(exact.map((e) => e.grantId)).size > 1) return { ok: true, ambiguous: true }
    return learntFrom(exact[0])
  }
  // Another unlearnt approval of the client whose window overlaps: either could own either grant.
  const overlapping = others.some((h) => {
    if (h.grantId) return false
    const w = hcpIssueWindow(h)
    return !w || (w.from <= window.to && window.from <= w.to)
  })
  if (overlapping) return { ok: true, ambiguous: true }
  // Fallback, only for events that name no thread: one naming another thread is another request's.
  const inWindow = issued.filter((e) => {
    const at = Date.parse(e.timestamp)
    return at >= window.from && at <= window.to && threadOf(e) === undefined
  })
  if (inWindow.length === 1) return learntFrom(inWindow[0])
  return inWindow.length > 1 || read.cut ? { ok: true, ambiguous: true } : { ok: true, notIssued: true }
}

function learntFrom(found: { grantId: string | null; timestamp: string; data?: Record<string, unknown> }) {
  const expiresAt = found.data?.expiresAt
  return {
    ok: true as const,
    grantId: found.grantId as string,
    issuedAt: found.timestamp,
    ...(isInstant(expiresAt) ? { expiresAt } : {}),
  }
}

/** The fields a record keeps once its grant is learnt. */
export function learntGrantFields(learnt: { grantId: string; issuedAt: string; expiresAt?: string }): {
  grantId: string
  grantIssuedAt: string
  grantExpiresAt?: string
} {
  return {
    grantId: learnt.grantId,
    grantIssuedAt: learnt.issuedAt,
    ...(learnt.expiresAt ? { grantExpiresAt: learnt.expiresAt } : {}),
  }
}
