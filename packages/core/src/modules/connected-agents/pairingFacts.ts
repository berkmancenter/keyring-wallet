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
 * Every change but pruning is one decision under the pairing's lock, so of two sides deciding at once one is first.
 * Two of them also write a record inside that same step (`locked`): the confirmed write, and the driver giving up.
 *
 * | Who decides | From | To | When |
 * |---|---|---|---|
 * | The confirmed write | none | `confirmed` | a check of the entry confirmed it; the record with the state `pairing` is written in the same step |
 * | The confirmed write | `confirmed`, `connected` | the same | the pairing is taken up again after a stop |
 * | The confirmed write | `ended` | `ended` | the owner was first: recorded "Not finished", nothing connected |
 * | The step to active | none, `confirmed`, `connected` | `connected` | before the grant is signed |
 * | The step to active | `ended` | `ended` | the owner was first: the record becomes "Not finished", nothing signed |
 * | Remove, the 10-minute pass | none, `ended` | `ended` | always |
 * | Remove, the 10-minute pass | `confirmed` | `confirmed` | inside the row's ten minutes: answered "not offered" |
 * | Remove, the 10-minute pass | `confirmed` | `ended` | past them: the claim has not reached the step to active |
 * | Remove, the 10-minute pass | `connected` | `connected` | always: answered "not offered" |
 * | The driver gives the pairing up | any | `ended` | no record of the pairing reads `pairing` or `active` at that moment, read afresh inside the step. Asked after the ten-minute rule marks a record with no grant "Not finished" (that write is part of the step), at every reconcile that finds a record that rule left, and when a confirmation finds its own record given up |
 * | The driver gives the pairing up | any | the same | a record of the pairing reads `pairing` or `active`: nothing is decided |
 * | Pruning | any | none | a day old, and no row or record of the pairing is left; not under the pairing's lock |
 *
 * Giving up is final because of where a record can become a connected agent's: a record gets the state `pairing`
 * only in the confirmed write, which asks this fact in the same locked step, and becomes `active` only from
 * `pairing`. And a "Not finished" record of a pairing that is not its waiting row is never rewritten by that
 * pairing's confirmation (`driver.ts` `givenUpUnder`), so giving up holds from the record's write on.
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
   * One step under the pairing's lock that also writes records: `run` is given the fact kept now and may change it,
   * and no other decision or step of this pairing runs until it has returned. So what `run` writes is written while
   * the fact it read still stands.
   */
  locked<T>(pairingId: string, run: (held: HeldPairing) => Promise<T>): Promise<T>
  /**
   * Drop the facts first kept more than {@link PAIRING_FACT_KEPT_MS} before `now`, except those of the pairings in
   * `inUse`: a fact is never dropped while a row or record of its pairing is still there.
   */
  prune(now: number, inUse: ReadonlySet<string>): Promise<void>
}

/** A pairing held under its lock: the fact kept now, and the way to change it before the lock is let go. */
export interface HeldPairing {
  readonly fact: PairingFact | undefined
  set(fact: PairingFact): Promise<void>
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
 * The gate every record of a connected agent passes, and its write, in one step under the pairing's lock: a
 * confirmation claims the pairing unless it is ended, and `write` (the record with the state `pairing`) runs while
 * that still stands. `ended` when the owner ended the pairing or the driver gave it up: nothing was written.
 * A pairing with no identity, or a phone that keeps no facts, has nothing to ask.
 */
export async function writeIfNotEnded<T>(
  facts: PairingFacts | undefined,
  pairingId: string | undefined,
  write: () => Promise<T>
): Promise<{ ended: true } | { ended: false; written: T }> {
  if (!facts || !pairingId) return { ended: false, written: await write() }
  return facts.locked(pairingId, async (held) => {
    if (held.fact === 'ended') return { ended: true as const }
    if (held.fact === undefined) await held.set('confirmed')
    return { ended: false as const, written: await write() }
  })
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
 * The driver gives a pairing up: its grant never came, or a confirmation found the pairing already given up. Under
 * the pairing's lock, `stillAlive` first does what the caller has to write (the record "Not finished") and then
 * answers whether any record of this pairing reads `pairing` or `active` now. If none does, the fact becomes
 * `ended`, whatever it said, `connected` included. That is safe because of where it is decided: a record of this
 * pairing gets the state `pairing` only in {@link writeIfNotEnded}, under this same lock and after asking the fact,
 * and a record becomes `active` only from `pairing`. So if none reads `pairing` or `active` now, none ever will
 * once the fact says `ended`. `alive` when a record of the pairing can still become, or is, a connected agent's:
 * nothing is decided.
 */
export async function giveUp(
  facts: PairingFacts | undefined,
  pairingId: string | undefined,
  stillAlive: () => Promise<boolean>
): Promise<'ended' | 'alive'> {
  if (!facts || !pairingId) return (await stillAlive()) ? 'alive' : 'ended'
  return facts.locked(pairingId, async (held) => {
    if (await stillAlive()) return 'alive'
    await held.set('ended')
    return 'ended'
  })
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
    return this.locked(pairingId, async (held) => {
      const fact = next(held.fact)
      await held.set(fact)
      return fact
    })
  }

  public locked<T>(pairingId: string, run: (held: HeldPairing) => Promise<T>): Promise<T> {
    return withKeyLock(`connected-agents|pairing|${pairingId}`, async () => {
      const stored = await getKeyed<Stored>(this.agent, RECORD_TYPE, FACT, pairingId)
      // The time a fact was first decided stays: it is what pruning counts from.
      const at = typeof stored?.at === 'number' ? stored.at : this.clock()
      let current = read(stored)
      return run({
        get fact() {
          return current
        },
        set: async (fact) => {
          if (fact === current) return
          await putKeyed(this.agent, RECORD_TYPE, FACT, pairingId, { fact, at })
          current = fact
        },
      })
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
