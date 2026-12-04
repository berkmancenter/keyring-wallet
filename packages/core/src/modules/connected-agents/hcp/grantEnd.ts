/**
 * Whether a connection has ended, decided with the VTA's own answer where there is one, and the phone's clock only
 * where there is none.
 *
 * - {@link hcpGrantStatusFromVta} reads the grant's status (`active`, `revoked`, `expired`) from the VTA's grant list.
 *   No answer (a VTA that does not list the task, one that cannot be reached, a grant not named yet or not listed)
 *   is `undefined`, never a guess.
 * - {@link removeHcpConnection} removes an ended connection (`HcpConnectionStore.removeEnded`) with that answer: a grant
 *   the VTA lists as active is not removed even where the phone's clock reads it as past its end, and one it lists as
 *   revoked or expired is, even where the phone's clock reads it as still running. A connection made through another
 *   VTA than the session's is asked about nowhere: it is removed only once it is revoked (the record already says so),
 *   and answers `otherVta` otherwise.
 *
 * @module connected-agents/hcp/grantEnd
 */
import { belongsToOtherVta } from '../revoke'
import type { HcpManagementPort } from './memories/managementPort'
import type { HcpConnectionStore, HcpRemoveResult, HcpVtaGrantStatus } from './store'

/** Pages of each grant list read at most: a grant not found by then is "no answer". */
const MAX_PAGES = 5

const isStatus = (s: string): s is HcpVtaGrantStatus => s === 'active' || s === 'revoked' || s === 'expired'

/** One status of the grant list (none asked: the VTA's default, active), paged. `undefined` is "no answer". */
async function findInList(
  management: Pick<HcpManagementPort, 'listGrants'>,
  grantId: string,
  status: 'revoked' | 'expired' | undefined
): Promise<{ found: HcpVtaGrantStatus | undefined } | undefined> {
  let cursor: string | undefined
  for (let page = 0; page < MAX_PAGES; page++) {
    const answer = await management.listGrants({
      limit: 1000,
      ...(status ? { status } : {}),
      ...(cursor ? { cursor } : {}),
    })
    if (!answer.ok) return undefined
    const found = answer.value.grants.find((g) => g.grantId === grantId)
    if (found) return { found: isStatus(found.status) ? found.status : undefined }
    cursor = answer.value.nextCursor
    if (!cursor) return { found: undefined }
  }
  return undefined
}

/**
 * The grants lookup asks for the active grants first (the VTA's default) and, only where the grant is not among them,
 * also for the revoked and the expired ones. A VTA that cannot answer those (no filter, unreachable) leaves "no
 * answer", as before.
 */
export async function hcpGrantStatusFromVta(
  management: Pick<HcpManagementPort, 'listGrants'> | undefined,
  grantId: string | undefined
): Promise<HcpVtaGrantStatus | undefined> {
  if (!management || !grantId) return undefined
  for (const status of [undefined, 'revoked', 'expired'] as const) {
    const result = await findInList(management, grantId, status)
    if (!result) return undefined
    if (result.found) return result.found
  }
  return undefined
}

export interface HcpRemoveDeps {
  store: Pick<HcpConnectionStore, 'get' | 'removeEnded'>
  management?: Pick<HcpManagementPort, 'listGrants'>
  clock: () => Date
  /** The VTA of the session. */
  vtaDid?: string
}

export async function removeHcpConnection(
  deps: HcpRemoveDeps,
  handle: string,
  options: { discardNotice?: boolean } = {}
): Promise<HcpRemoveResult | { ok: false; code: 'otherVta' }> {
  const c = await deps.store.get(handle)
  if (!c) return { ok: false, code: 'missing' }
  let vtaStatus: HcpVtaGrantStatus | undefined
  if (!c.revokedAt) {
    if (belongsToOtherVta(c, deps.vtaDid)) return { ok: false, code: 'otherVta' }
    vtaStatus = await hcpGrantStatusFromVta(deps.management, c.grantId)
  }
  return deps.store.removeEnded(handle, deps.clock(), { ...options, ...(vtaStatus ? { vtaStatus } : {}) })
}
