/**
 * Sending a record's stored grant to its agent after an act stored a new one (Extend, Keep it connected; GTZW-ARKP),
 * shared by both acts. The act's answer never waits on the carrier (Brendan's side, IN-1230): the send is started and
 * left to run, and whatever it does, nothing is thrown. A send not taken leaves the control's intent, which
 * `resendPending` sends again; one never started (no control bound, or a stop before the intent was written) is found
 * by the reconcile's re-issue step, which sends a stored grant whose digest is not the intent's.
 *
 * @module connected-agents/grantSend
 */
import type { AgentConnection } from './types'

/**
 * Whether the agent has taken its introduction (`chat/introduce.ts` keeps `answeredAt` on the record's
 * `introduction`). Before it, the agent drops anything else (`NotIntroduced`), so no grant is sent; `firstSends` sends
 * the stored one once it has.
 */
export const introduced = (record: Pick<AgentConnection, 'introduction'>): boolean =>
  typeof (record.introduction as { answeredAt?: unknown } | undefined)?.answeredAt === 'string'

/** The stored grant, sent through the port if there is one: started, not waited for, and never throwing. */
export function sendStoredGrant(send: ((id: string) => Promise<unknown>) | undefined, id: string): void {
  if (!send) return
  try {
    void send(id).catch(() => undefined)
  } catch {
    // The grant stays stored; the reconcile's re-issue step finds it.
  }
}
