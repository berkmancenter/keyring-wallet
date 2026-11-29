/**
 * "Answers other people" on the base path (plan §3.13, step 7.14; backlog 3, fb-P1e).
 *
 * The setting flips only `answersOthers` in the plugin's settings document (`keyring/agent/settings/1.0`, payload
 * `{ version, answersOthers, locale, handle }`), and every send carries all four members: a settings document is the
 * whole state, never a delta.
 *
 * **The rules.** The record is written first (`update`), then the settings are sent through the control's intent per
 * agent (`AgentControl.sendSettings`), which holds the newest payload and is sent again by `resendPending` (the
 * services' reconcile) until it is `sent`. Off needs no confirmation and On does (§6): the confirmation is the view's.
 *
 * **Base path only.** An HCP agent has its own "Answers on" (`hcp/answersOn`, companion 2026-11-27-al-2, finding 1)
 * and its own store (`HcpConnectionStore`), so it has no record here: `noRecord`, never this setting. **Differs from
 * the brief**, which says `notOffered`: this store cannot see an HCP agent to say so, and the hook answers
 * `'notSaved'` either way.
 *
 * @module connected-agents/answersOthers
 */
import type { ActionRecords } from './actions'
import type { AgentControl, SettingsLocale } from './chat/control'
import { statusOf } from './status'
import type { AgentConnection } from './types'

/**
 * Step 0.3(f), measured 2026-11-26 (D23): the plugin's hook check passed, so the switch is offered. False hides it
 * (the branch is built and tested).
 */
export const OTHERS_HOOK_CHECK_PASSED = true

/**
 * **Differs from the brief:** `delivery` can also be `'refused'`: the agent's chat refused the document, which is spent
 * there (fb-P1b) and never sent again, so neither "sent" nor "pending" would be true. The record keeps the choice.
 */
export type AnswersOthersResult =
  | { ok: true; delivery: 'sent' | 'pending' | 'refused' }
  | { ok: false; code: 'noRecord' | 'notOffered' }

export type AnswersOthersPorts = {
  clock: () => number
  connections: Pick<ActionRecords, 'get' | 'update'>
  /** The chat's control; absent while none is bound, when the change waits ({@link AnswersOthersPorts.untold}). */
  control?: Pick<AgentControl, 'sendSettings'>
  /** The app's language, as the settings document names it. */
  locale: () => SettingsLocale
  /** Note an agent whose change could not be handed to a control yet: the services send it once one is bound. */
  untold?: (agentId: string) => void
}

/**
 * Whether the switch is offered for this record: the hook check passed (`checkPassed`, which only a test sets), and
 * an `active`, unexpired agent.
 */
export function answersOthersOffered(
  record: AgentConnection | undefined,
  now: number,
  checkPassed: boolean = OTHERS_HOOK_CHECK_PASSED
): boolean {
  return checkPassed && !!record && record.state === 'active' && statusOf(record, now) !== 'expired'
}

/**
 * Set "Answers other people" for one agent: the record first, then the settings to the agent. `sent` when the carrier
 * took them; `pending` when they wait in the control's intent (unreachable, paced, or no control yet), which the repair
 * sends; `refused` when the agent's chat refused them (spent at the control, fb-P1b), with the record keeping the
 * owner's choice.
 */
export async function setAnswersOthers(
  ports: AnswersOthersPorts,
  agentId: string,
  on: boolean
): Promise<AnswersOthersResult> {
  const record = await ports.connections.get(agentId)
  if (!record) return { ok: false, code: 'noRecord' }
  if (!answersOthersOffered(record, ports.clock())) return { ok: false, code: 'notOffered' }
  const written = await ports.connections.update(agentId, (r) =>
    r.answersOthers === on ? r : { ...r, answersOthers: on }
  )
  if (!written) return { ok: false, code: 'noRecord' }
  if (!ports.control) {
    ports.untold?.(agentId)
    return { ok: true, delivery: 'pending' }
  }
  try {
    const sent = await ports.control.sendSettings(agentId, { locale: ports.locale() })
    if (sent.result === 'refused' || sent.result === 'closedMediator') return { ok: true, delivery: 'refused' }
    return { ok: true, delivery: sent.result === 'sent' ? 'sent' : 'pending' }
  } catch {
    // The intent, once written, is sent again by the repair.
    return { ok: true, delivery: 'pending' }
  }
}
