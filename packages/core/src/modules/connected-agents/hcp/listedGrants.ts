/**
 * Rows for the live grants the phone has no record of, read from the VTA's own grant list (`hcp/grants/list/0.1`).
 *
 * The AI agents list draws only the records this phone keeps (`./store.ts`), and a record is written only when a grant
 * is approved here: by the scan (`./approveFlow.ts`) or by the Requests hook (`./requestsHook.ts`), which runs only
 * while an agent screen is open. A grant approved before the phone kept records, from Requests while no agent screen
 * was open, or by another Management Client, had no row and could not be revoked from the phone.
 * {@link adoptListedHcpGrants} asks the VTA for its active grants and keeps one record for each grant whose client has
 * no record of any kind here, marked `unchecked` and `listed` (no number was checked on this phone).
 *
 * The rules:
 * - Every page is read before anything is written. Any failure (a VTA that does not list the task, a refusal, no
 *   answer, an answer that is not the task's shape), a cursor seen before, or more pages than
 *   {@link HCP_LISTED_MAX_PAGES} writes nothing.
 * - Adds only. A client with any record here (a connection, an approval in flight or a retiring grant, of any VTA) is
 *   left alone, checked again under the client's lock (`HcpConnectionStore.addListedGrants`). Nothing is removed,
 *   retired or replaced.
 * - Only `active` grants are kept, whatever the VTA answered to the filter. A grant the phone revoked is listed
 *   `revoked` by the VTA, so it is never added back.
 * - A row is skipped when it names no client (or a client with `|`, which record keys use), no grant id (or one with
 *   `|`), no readable `issuedAt`, no expiry at all, or an expiry that is unreadable or already past.
 * - A grant with no end (`expiresAt` null: kept connected) is kept as a kept-connected row, `persistence:
 *   'persistent'`, which the HCP screens read as "Connected" (`hcpStatusKept`). Its `expiresAt`, which every record
 *   must have, is {@link HCP_LISTED_NO_END}, so no code that reads only the date takes it as expired.
 *
 * Nothing here logs; the caller (`../services.ts`) says once, with no ids, that the list could not be read.
 *
 * @module connected-agents/hcp/listedGrants
 */
import { hcpText } from './copy'
import { isHcpEnabled } from './hcpFlag'
import { HCP_PERSISTENT } from './keepConnected'
import type { HcpGrantSummary, HcpManagementFailure, HcpManagementPort } from './memories/managementPort'
import { hcpLanguageOf } from './screens/useHcpCopy'
import type { HcpConnectionStore } from './store'
import type { HcpConnection } from './types'

/** The page size asked for: the task's maximum. */
export const HCP_LISTED_PAGE_LIMIT = 1000

/** The most pages read: a list still going after this many is cut, and nothing is written. */
export const HCP_LISTED_MAX_PAGES = 5

/** How often the reconcile asks at most (a pull to refresh asks anyway): `../services.ts`. */
export const HCP_LISTED_EVERY_MS = 5 * 60 * 1000

/**
 * The start of the thread kept for a grant the list gives no `requestThreadId` for (VTA before 0.94.0). It never
 * equals a scanned request's thread (`urn:uuid:…`), so a scan of a new link is never taken as already approved.
 */
export const HCP_LISTED_THREAD_PREFIX = 'listed:'

/**
 * The `expiresAt` kept for a listed grant that has no end. A grant made persistent on this phone keeps its old end
 * date (`./keepConnected.ts`), but a listed one never had one; a date far in the future means that code reading only
 * the date (not `persistence`) still sees the grant as live. Screens read `persistence` first and show no end time.
 */
export const HCP_LISTED_NO_END = '9999-12-31T23:59:59.000Z'

export interface HcpListedDeps {
  management: Pick<HcpManagementPort, 'listGrants'>
  store: Pick<HcpConnectionStore, 'addListedGrants'>
  clock: () => Date
  /** The VTA of the session: every record written names it. */
  vtaDid: string
  /** The app's language now (an i18next tag), for the name kept when the list gives none. English without it. */
  language?: () => string
}

/** `cut`: a cursor came back twice, or the list went on past {@link HCP_LISTED_MAX_PAGES}. */
export type HcpListedOutcome = { ok: true; added: number } | { ok: false; kind: HcpManagementFailure['kind'] | 'cut' }

const readable = (t: unknown): t is string => typeof t === 'string' && !Number.isNaN(Date.parse(t))

/** Every active grant the VTA lists, all pages, or why not. */
async function readActiveGrants(
  management: Pick<HcpManagementPort, 'listGrants'>
): Promise<{ ok: true; grants: HcpGrantSummary[] } | { ok: false; kind: HcpManagementFailure['kind'] | 'cut' }> {
  const grants: HcpGrantSummary[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  for (let page = 0; page < HCP_LISTED_MAX_PAGES; page++) {
    const answer = await management.listGrants({
      status: 'active',
      limit: HCP_LISTED_PAGE_LIMIT,
      ...(cursor ? { cursor } : {}),
    })
    if (!answer.ok) return { ok: false, kind: answer.kind }
    grants.push(...answer.value.grants)
    const next = answer.value.nextCursor
    if (!next) return { ok: true, grants }
    if (seen.has(next)) return { ok: false, kind: 'cut' }
    seen.add(next)
    cursor = next
  }
  return { ok: false, kind: 'cut' }
}

/**
 * The record for one listed grant, or undefined when the row cannot make one (see the module comment). Its times are
 * the grant's own: `approvedAt` and `approvalStartedAt` are the issue time, so the notice poll reads the audit log
 * from the grant's start, and both expiries are the grant's expiry. A grant with no end is kept connected (see the
 * module comment).
 */
export function hcpConnectionFromListedGrant(
  grant: HcpGrantSummary,
  options: { vtaDid: string; now: Date; unnamed: string }
): HcpConnection | undefined {
  const { grantId, clientId, issuedAt, expiresAt } = grant
  if (grant.status !== 'active') return undefined
  if (!clientId || clientId.includes('|') || !grantId || grantId.includes('|')) return undefined
  if (!readable(issuedAt)) return undefined
  // `ends` is the grant's end; undefined only for a grant with no end (null), which is kept connected.
  const ends = readable(expiresAt) ? expiresAt : undefined
  if (expiresAt !== null && (ends === undefined || Date.parse(ends) <= options.now.getTime())) return undefined
  const thread = grant.requestThreadId
  const name = grant.clientName?.trim()
  return {
    id: clientId,
    vtaDid: options.vtaDid,
    unchecked: true,
    listed: true,
    name: name ? name : options.unnamed,
    grantId,
    grantIssuedAt: issuedAt,
    ...(ends === undefined ? { persistence: HCP_PERSISTENT } : { grantExpiresAt: ends }),
    threadId: thread && !thread.includes('|') ? thread : `${HCP_LISTED_THREAD_PREFIX}${grantId}`,
    approvalStartedAt: issuedAt,
    approvedAt: issuedAt,
    expiresAt: ends ?? HCP_LISTED_NO_END,
  }
}

/**
 * Ask the VTA for its active grants and keep a record for each grant whose client has no record on this phone. With
 * the HCP flags off it asks nothing. Store errors are not caught: the caller's step stands alone.
 */
export async function adoptListedHcpGrants(deps: HcpListedDeps): Promise<HcpListedOutcome> {
  if (!isHcpEnabled()) return { ok: true, added: 0 }
  const read = await readActiveGrants(deps.management)
  if (!read.ok) return read
  const now = deps.clock()
  const unnamed = hcpText('UnnamedAgent', hcpLanguageOf(deps.language?.() ?? 'en'))
  const byClient = new Map<string, HcpConnection[]>()
  const threads = new Set<string>()
  const grantIds = new Set<string>()
  for (const grant of read.grants) {
    const record = hcpConnectionFromListedGrant(grant, { vtaDid: deps.vtaDid, now, unnamed })
    // A grant or thread listed twice is kept once: two records under one key would overwrite each other.
    if (!record || grantIds.has(record.grantId as string) || threads.has(record.threadId)) continue
    grantIds.add(record.grantId as string)
    threads.add(record.threadId)
    byClient.set(record.id, [...(byClient.get(record.id) ?? []), record])
  }
  let added = 0
  for (const [clientId, records] of byClient) {
    // The oldest grant is the client's connection; any later one is kept beside it.
    const ordered = [...records].sort((a, b) => Date.parse(a.approvedAt) - Date.parse(b.approvedAt))
    added += await deps.store.addListedGrants(clientId, ordered)
  }
  return { ok: true, added }
}
