/**
 * What the HCP approve screen shows (step 7.27 track C, part 2): copy keys and parameters, never formatted text.
 *
 * The checklist rows are the effects' `summary` strings, in the order sent, a kind Keyring does not know included
 * (VTI hcp.md §5.1), each with what its effect's `detail` says (`details`). The screen words a row from its detail,
 * which hcp.md publishes so that Keyring can render a structured checklist, and shows the summary itself only where
 * no detail reads. Summaries are plain text; the screen must never interpret them as markup. The title, the warning, the "not signing in" line and
 * the button are Keyring's own strings (`./copy.ts`); the "not signing in" line is on every consent, whatever effects
 * arrive. Nothing here holds the match number.
 *
 * @module connected-agents/hcp/approveView
 */
import type { HcpEffects } from './approvals'
import type { HcpApprovalView } from './types'

/**
 * The approve screen's view model, for the name the person gave, the request's effects and the thread the request
 * answers (the scanned one, already matched by `isHcpApprovalFor`).
 */
export function hcpApproveView(name: string, effects: HcpEffects, threadId: string): HcpApprovalView {
  return {
    title: { key: 'ApproveTitle', params: { name } },
    rows: [...effects.rows],
    details: [...effects.details],
    readable: {
      client: { row: effects.rowAt.client, name: effects.client.name, clientId: effects.client.clientId },
      term: { row: effects.rowAt.term, expiresAt: effects.term.expiresAt },
    },
    warning: { key: 'ApproveStartedYourself' },
    // Keyring's own, on every consent: not an effect, so no effect (or lack of one) can drop it.
    notSignIn: { key: 'ApproveNotSignIn' },
    approve: { key: 'Approve' },
    clientVid: effects.client.clientId,
    ...(effects.client.grantId ? { grantId: effects.client.grantId } : {}),
    threadId,
    expiresAt: effects.term.expiresAt,
    operator: effects.client.operator,
    persistence: effects.term.persistence,
    ...(effects.useUntil ? { maxUseSeconds: effects.useUntil.maxUseSeconds } : {}),
    // The request names no purpose. No picker: the decision carries none, and the VTA grants the purpose its
    // `choose: true` effect names (VTI A3: its first configured purpose), so the screen states that scope by the
    // effect's own summary. Beside named purposes such an effect is an ordinary row (`./approvals.ts`).
    ...(effects.choices.length > 0
      ? {
          purposesAllowed: {
            key: 'ApproveAllowsPurposes' as const,
            params: { name },
            rows: effects.choices.map((c) => c.summary),
          },
        }
      : {}),
  }
}
