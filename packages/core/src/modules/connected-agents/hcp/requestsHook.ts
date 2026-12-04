/**
 * An HCP grant approved from the Requests list or a notification (`vtaAgent.decide`), not from the scan.
 *
 * The scan (`./approveFlow.ts`) finds the consent request for a link, checks the match number and the terms, and writes
 * the record around the approval. `decide` skips all of that, so this hook, registered on `vtaAgent` for
 * `hcp/grants/request`, does the part that must not be skipped:
 *
 * - `before`: the terms are checked as the scan checks them (a refusal denies the request), then the approval in flight
 *   is written. If that write fails, nothing is approved.
 * - `after`: the approval in flight becomes a connection that says no number was checked and that its name is the
 *   agent's own claim. A second live grant for the same client is kept beside the first, not instead of it.
 *
 * The match number is not involved, and none is read or kept here.
 *
 * @module connected-agents/hcp/requestsHook
 */
import type { HcpPorts } from './hooks'
import type { DecideHook, VtiApproval } from '../../trust-tasks/module/vtaAgent'

import { hcpApprovalThread, readHcpEffects } from './approvals'
import { unapprovable } from './approveFlow'
import { hcpApproveView } from './approveView'
import { learnHcpGrantAfterApproval } from './learnConnectionGrant'
import { hcpHandle, hcpApprovalInFlight, hcpConnectionFromApproval } from './store'
import { isHcpEnabled } from './hcpFlag'
import { HCP_GRANTS_REQUEST, type HcpApprovalView } from './types'

/** The view of a request approved from Requests: the name is the request's own. Throws when it cannot be read. */
function viewOf(approval: VtiApproval): HcpApprovalView {
  const effects = readHcpEffects(approval)
  const threadId = effects ? hcpApprovalThread(approval, effects) : undefined
  if (!effects || !threadId) throw new Error('the grant request could not be read, so it was not approved')
  return hcpApproveView(effects.client.name, effects, threadId)
}

/** The hook for `hcp/grants/request` over the HCP ports. */
export function hcpDecideHook(ports: Pick<HcpPorts, 'store' | 'port' | 'clock'>): DecideHook {
  return {
    async before(approval) {
      if (!isHcpEnabled()) return
      const view = viewOf(approval)
      const refusal = unapprovable(view, ports.clock())
      if (refusal) return { refuse: refusal.reason }
      await ports.store.putInFlight(
        hcpApprovalInFlight(view, { id: approval.id, expiresAt: approval.expiresAt }, ports.clock())
      )
    },
    async after(approval) {
      if (!isHcpEnabled()) return
      const view = viewOf(approval)
      const approvedAt = ports.clock()
      const written = await ports.store.addGrant(
        { ...hcpConnectionFromApproval(view, approvedAt), unchecked: true },
        approvedAt
      )
      // The grant is usually not issued yet; whatever comes of this never fails the approval (it never rejects).
      void learnHcpGrantAfterApproval({ port: ports.port, store: ports.store }, hcpHandle(written))
    },
  }
}

/** Register {@link hcpDecideHook} on `vtaAgent`; returns the way to take it away. */
export function registerHcpDecideHook(
  register: (taskType: string, hook: DecideHook) => () => void,
  ports: Pick<HcpPorts, 'store' | 'port' | 'clock'>
): () => void {
  return register(HCP_GRANTS_REQUEST, hcpDecideHook(ports))
}
