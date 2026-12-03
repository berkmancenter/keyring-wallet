/**
 * Learning the grant id of a connection that has none, and keeping it on the record (`./grantId.ts` does the
 * learning). The 0.92 consent request names no grant (VTI hcp.md §5.1), so a clean approval records none; the id is
 * learnt here when it is first needed to read what the agent saw, and once right after the approval.
 *
 * The audit read is read-only. A learnt id is written to the record before the caller uses it, so the answer cannot
 * change from one look to the next (as `./revoke.ts` does before it sends a revoke).
 *
 * @module connected-agents/hcp/learnConnectionGrant
 */
import { type HcpGrantIdOutcome, learnHcpGrantId, learntGrantFields } from './grantId'
import { hcpHandle, heldOfConnection, type HcpConnectionStore } from './store'
import type { HcpConnection } from './types'
import type { HcpVtaPort } from './vtaPort'

export interface HcpLearnConnectionDeps {
  port: HcpVtaPort
  store: Pick<HcpConnectionStore, 'heldFor' | 'update'>
}

/**
 * Learn connection `c`'s grant and keep it on its record. A learnt id is returned only once it is saved; if the save
 * throws, so does this. `notIssued` and `ambiguous` save nothing. A record that already names a grant is returned as
 * it is, with no read.
 */
export async function learnHcpConnectionGrant(
  deps: HcpLearnConnectionDeps,
  c: HcpConnection
): Promise<HcpGrantIdOutcome> {
  if (c.grantId) return { ok: true, grantId: c.grantId, issuedAt: c.grantIssuedAt ?? c.approvedAt }
  const held = await deps.store.heldFor(c.id)
  const learnt = await learnHcpGrantId(deps.port, { clientVid: c.id, record: heldOfConnection(c), held })
  if (!learnt.ok || !('grantId' in learnt)) return learnt
  const fields = learntGrantFields(learnt)
  const saved = await deps.store.update(hcpHandle(c), (r) =>
    r.grantId || r.threadId !== c.threadId ? r : { ...r, ...fields }
  )
  if (!saved || saved.threadId !== c.threadId || !saved.grantId) return { ok: true, notIssued: true }
  return saved.grantId === learnt.grantId
    ? learnt
    : { ok: true, grantId: saved.grantId, issuedAt: saved.grantIssuedAt ?? learnt.issuedAt }
}

/**
 * Right after an approval is recorded: try to learn the grant of client `id`'s connection. Never rejects and never
 * matters to the approval: no grant issued yet (the usual answer this early), an ambiguous log, an unreachable VTA or
 * a failed save all leave the record as it is, and the first look at what the agent saw tries again.
 */
export async function learnHcpGrantAfterApproval(
  deps: HcpLearnConnectionDeps & { store: Pick<HcpConnectionStore, 'get'> },
  id: string
): Promise<void> {
  try {
    const c = await deps.store.get(id)
    if (c && !c.grantId) await learnHcpConnectionGrant(deps, c)
  } catch {
    // Not learnt now; learnt when first needed.
  }
}
