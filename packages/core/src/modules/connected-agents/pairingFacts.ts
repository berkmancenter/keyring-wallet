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
 *
 * Whichever is decided first stands. The one exception: a claim older than the pairing's ten minutes that never came
 * to a connected record can be ended, so that no row is left that nothing can remove.
 *
 * @module connected-agents/pairingFacts
 */
import type { Agent } from '@credo-ts/core'

import { deleteKeyed, getKeyed, putKeyed, withKeyLock } from '../trust-tasks/module/keyedRecords'
import type { AgentConnection } from './types'

export type PairingFact = 'ended' | 'confirmed'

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
 * The owner's side: end the pairing unless a confirmation claimed it first. `claimStands` is false once the pairing's
 * ten minutes are over: a claim that old never came to a connected record. The fact kept afterwards is returned.
 */
export function endPairing(facts: PairingFacts, pairingId: string, claimStands: boolean): Promise<PairingFact> {
  return facts.decide(pairingId, (current) => (current === 'confirmed' && claimStands ? current : 'ended'))
}

const RECORD_TYPE = 'keyring/agent-pairing'
const FACT = 'fact'
type Stored = { fact?: unknown; at?: unknown }
const read = (stored: Stored | undefined): PairingFact | undefined =>
  stored?.fact === 'ended' || stored?.fact === 'confirmed' ? stored.fact : undefined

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
