/**
 * What is known of a pairing as a whole, whatever row or record stands for it at the moment (plan §3.2 step 10,
 * §3.10): whether the owner ended it, or a confirmation claimed it.
 *
 * A pairing's rows change: its waiting row is under the key the entry was made for, a row made to name a moved entry
 * is under another, and the connected record under a third id. A fact kept on one of them is lost when that row is
 * renamed or dropped while a check of the entry is still on its way. So the fact is kept by the pairing's own
 * identity, in one small record, and decided in one step under that pairing's lock:
 *
 * - **`ended`:** the owner asked for it to go ("Remove", or the 10-minute pass). Nothing is recorded as connected for
 *   it afterwards, under whatever key its entry has by then.
 * - **`confirmed`:** a confirmation claimed it first. "Remove" is then answered as for any connected agent.
 * - **`connected`:** the step that makes the agent's record active has begun: decided before the agent's grant is
 *   signed. From here the owner's side changes nothing: the agent is, or is about to be, a connected agent, and
 *   Revoke is the act for it.
 *
 * Every change but pruning is one decision under the pairing's lock, so of two sides deciding at once one is first:
 *
 * | Who decides | From | To | When |
 * |---|---|---|---|
 * | The confirmed write | none | `confirmed` | a check of the entry confirmed it |
 * | The confirmed write | `confirmed`, `connected` | the same | the pairing is taken up again after a stop |
 * | The confirmed write | `ended` | `ended` | the owner was first: recorded "Not finished", nothing connected |
 * | The step to active | none, `confirmed`, `connected` | `connected` | before the grant is signed |
 * | The step to active | `ended` | `ended` | the owner was first: the record becomes "Not finished", nothing signed |
 * | Remove, the 10-minute pass | none, `ended` | `ended` | always |
 * | Remove, the 10-minute pass | `confirmed` | `confirmed` | inside the row's ten minutes: answered "not offered" |
 * | Remove, the 10-minute pass | `confirmed` | `ended` | past them: the claim has not reached the step to active |
 * | Remove, the 10-minute pass | `connected` | `connected` | always: answered "not offered" |
 * | The ten-minute rule for a record with no grant | any | `ended` | the record reads "Not finished" for this pairing, with no grant and no pairing kept on it, past its ten minutes: no step makes such a record active. Decided when the rule writes the record, and again at every reconcile that finds such a record, until the fact says `ended` |
 * | Pruning | any | none | a day old, and no row or record of the pairing is left; not under the pairing's lock |
 *
 * "The row's ten minutes" are counted from the row's own `createdAt`: the grant's time for a waiting row and for a
 * leftover written over one, and the leftover's own write when there was no waiting row to take it from.
 *
 * @module connected-agents/pairingFacts
 */
import type { Agent } from '@credo-ts/core'

import { deleteKeyed, getKeyed, putKeyed, withKeyLock } from '../trust-tasks/module/keyedRecords'
import type { AgentConnection } from './types'

export type PairingFact = 'ended' | 'confirmed' | 'connected'

export interface PairingFacts {
  get(pairingId: string): Promise<PairingFact | undefined>
  /**
   * One step, under the pairing's lock: the fact becomes what `next` answers for the one kept now, and the fact kept
   * afterwards is returned. Answering the same fact writes nothing.
   */
  decide(pairingId: string, next: (current: PairingFact | undefined) => PairingFact): Promise<PairingFact>
  /**
   * Drop the facts first kept more than {@link PAIRING_FACT_KEPT_MS} before `now`, except those of the pairings in
   * `inUse`: a fact is never dropped while a row or record of its pairing is still there.
   */
  prune(now: number, inUse: ReadonlySet<string>): Promise<void>
}

/** A fact is kept a day from when it was first decided: an entry made by a pairing lives four hours. */
export const PAIRING_FACT_KEPT_MS = 24 * 60 * 60 * 1000

/** A pairing's identity: the key its entry was made for, and when this phone's grant landed. */
export const pairingIdOf = (subject: string, grantedAt: number): string => `${subject}|${grantedAt}`

/**
 * The pairing a row or record belongs to: the id it carries, or, for a waiting row kept before rows carried one, the
 * same identity read from the pairing it keeps. Undefined for a row no pairing is known for.
 */
export function pairingIdOfRecord(record: Pick<AgentConnection, 'pairingId' | 'pairingInFlight'>): string | undefined {
  if (typeof record.pairingId === 'string' && record.pairingId) return record.pairingId
  const kept = record.pairingInFlight as { subject?: unknown; grantedAt?: unknown } | undefined
  return typeof kept?.subject === 'string' && typeof kept.grantedAt === 'number' && Number.isFinite(kept.grantedAt)
    ? pairingIdOf(kept.subject, kept.grantedAt)
    : undefined
}

/**
 * The gate every record of a connected agent passes before it is written: a confirmation claims the pairing unless
 * the owner ended it. False when the owner did: nothing with the state `pairing` or `active` is then written for it.
 * A pairing with no identity, or a phone that keeps no facts, has nothing to ask.
 */
export async function mayRecordConnected(
  facts: PairingFacts | undefined,
  pairingId: string | undefined
): Promise<boolean> {
  if (!facts || !pairingId) return true
  return (await facts.decide(pairingId, (current) => current ?? 'confirmed')) !== 'ended'
}

/**
 * The second gate, before a record becomes `active`: the point of no return. Decided, not read, and before the
 * agent's grant is signed: from `connected` on the owner's side changes nothing, so a Remove that comes while the
 * grant is being signed is answered "not offered" and cannot end what is then made active. False when the owner ended
 * the pairing first: nothing is signed, and the record is not made active.
 */
export async function mayBecomeActive(
  facts: PairingFacts | undefined,
  pairingId: string | undefined
): Promise<boolean> {
  if (!facts || !pairingId) return true
  return (await facts.decide(pairingId, (current) => (current === 'ended' ? 'ended' : 'connected'))) !== 'ended'
}

/**
 * The owner's side (Remove, the 10-minute pass): end the pairing unless it is past the point of no return
 * (`connected`), or a confirmation claimed it and the claim still stands. `claimStands` is false once the pairing's
 * ten minutes are over: a claim that old has not reached the step to active, which would have made it `connected`.
 * The fact kept afterwards is returned: anything but `ended` means the pairing was not ended.
 */
export function endPairing(facts: PairingFacts, pairingId: string, claimStands: boolean): Promise<PairingFact> {
  return facts.decide(pairingId, (current) =>
    current === 'connected' || (current === 'confirmed' && claimStands) ? current : 'ended'
  )
}

/**
 * The driver's own end of a pairing whose record reads "Not finished" because its grant never came: called only for
 * a record in the state that write leaves, which no step makes active. So the fact can say `ended` whatever it said,
 * and Remove is offered for the row. The driver asks at every reconcile until it is written (`reconcilePairing`).
 */
export async function recordNeverBecameActive(
  facts: PairingFacts | undefined,
  pairingId: string | undefined
): Promise<void> {
  if (facts && pairingId) await facts.decide(pairingId, () => 'ended')
}

const RECORD_TYPE = 'keyring/agent-pairing'
const FACT = 'fact'
type Stored = { fact?: unknown; at?: unknown }
const read = (stored: Stored | undefined): PairingFact | undefined =>
  stored?.fact === 'ended' || stored?.fact === 'confirmed' || stored?.fact === 'connected' ? stored.fact : undefined

/** The facts, in the wallet, one keyed record for each pairing. */
export class KeyedPairingFacts implements PairingFacts {
  public constructor(
    private readonly agent: Agent,
    private readonly clock: () => number = Date.now
  ) {}

  public async get(pairingId: string): Promise<PairingFact | undefined> {
    return read(await getKeyed<Stored>(this.agent, RECORD_TYPE, FACT, pairingId))
  }

  public decide(pairingId: string, next: (current: PairingFact | undefined) => PairingFact): Promise<PairingFact> {
    return withKeyLock(`connected-agents|pairing|${pairingId}`, async () => {
      const stored = await getKeyed<Stored>(this.agent, RECORD_TYPE, FACT, pairingId)
      const current = read(stored)
      const fact = next(current)
      if (fact !== current) {
        const at = typeof stored?.at === 'number' ? stored.at : this.clock()
        await putKeyed(this.agent, RECORD_TYPE, FACT, pairingId, { fact, at })
      }
      return fact
    })
  }

  public async prune(now: number, inUse: ReadonlySet<string>): Promise<void> {
    const records = await this.agent.genericRecords.findAllByQuery({ recordType: RECORD_TYPE, kind: FACT })
    for (const record of records) {
      const at = (record.content as Stored).at
      const key = (record.getTags ? record.getTags() : (record as unknown as { tags: Record<string, unknown> }).tags)
        .key
      if (typeof key !== 'string' || inUse.has(key)) continue
      if (typeof at === 'number' && at + PAIRING_FACT_KEPT_MS < now)
        await deleteKeyed(this.agent, RECORD_TYPE, FACT, key)
    }
  }
}
