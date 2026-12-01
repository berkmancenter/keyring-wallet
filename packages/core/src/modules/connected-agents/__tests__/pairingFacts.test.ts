/**
 * What is known of a pairing as a whole (`pairingFacts.ts`), on the store the wallet keeps it in: whichever of "the
 * owner ended it" and "a confirmation claimed it" is decided first stands.
 */
import type { Agent } from '@credo-ts/core'

import { memoryGenericRecords } from '../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import {
  KeyedPairingFacts,
  PAIRING_FACT_KEPT_MS,
  type PairingFacts,
  endPairing,
  giveUp,
  mayBecomeActive,
  pairingIdOf,
  pairingIdOfRecord,
  recordConfirmed,
  writeActive,
} from '../pairingFacts'
import { agentRecord } from '../testing/fixtures'
import type { AgentConnection } from '../types'

/** The confirmed write's gate with no record of the pairing anywhere: `ended`, or the record written. */
const NO_RECORDS = { list: async (): Promise<AgentConnection[]> => [] }
const writeIfNotEnded = async <T>(kept: PairingFacts | undefined, id: string | undefined, write: () => Promise<T>) => {
  const decided = await recordConfirmed(kept, id, NO_RECORDS, 'did:key:z6MkTheNewKey', write)
  return decided.outcome === 'written' ? { ended: false as const, written: decided.written } : { ended: true as const }
}

/** The confirmed write's gate alone: claimed (true) or ended (false), with nothing to write. */
const mayRecordConnected = async (kept: PairingFacts | undefined, id: string | undefined) =>
  !(await writeIfNotEnded(kept, id, async () => undefined)).ended
/** The driver giving a pairing up with no record of it alive. */
const recordNeverBecameActive = async (kept: PairingFacts | undefined, id: string | undefined) =>
  void (await giveUp(kept, id, async () => false))

const K_T = 'did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK'
const T0 = Date.parse('2026-11-26T12:00:00Z')
const ID = pairingIdOf(K_T, T0)

function facts() {
  const clock = { now: T0 }
  const agent = { genericRecords: memoryGenericRecords() } as unknown as Agent
  return { clock, agent, kept: new KeyedPairingFacts(agent, () => clock.now) }
}

describe('whichever is decided first stands', () => {
  it('a confirmation first: it may record, and the owner is then told the agent is connected', async () => {
    const f = facts()
    expect(await mayRecordConnected(f.kept, ID)).toBe(true)
    expect(await endPairing(f.kept, ID, true)).toBe('confirmed')
    expect(await f.kept.get(ID)).toBe('confirmed')
    // Asked again, as a pairing taken up a second time asks: the same answer.
    expect(await mayRecordConnected(f.kept, ID)).toBe(true)
  })

  it('the owner first: nothing may be recorded as connected, then or later', async () => {
    const f = facts()
    expect(await endPairing(f.kept, ID, true)).toBe('ended')
    expect(await mayRecordConnected(f.kept, ID)).toBe(false)
    expect(await mayRecordConnected(f.kept, ID)).toBe(false)
    expect(await f.kept.get(ID)).toBe('ended')
  })

  it('both at once, in either order of asking: one answer, and they agree', async () => {
    for (const ownerAsksFirst of [true, false]) {
      const f = facts()
      const asks = ownerAsksFirst
        ? [endPairing(f.kept, ID, true), mayRecordConnected(f.kept, ID)]
        : [mayRecordConnected(f.kept, ID), endPairing(f.kept, ID, true)]
      const [first, second] = await Promise.all(asks)
      const owner = ownerAsksFirst ? first : second
      const confirmation = ownerAsksFirst ? second : first
      // Never "ended" for the owner and "may record" for the confirmation.
      expect([owner, confirmation]).toEqual(ownerAsksFirst ? ['ended', false] : ['confirmed', true])
      expect(await f.kept.get(ID)).toBe(owner)
    }
  })

  it("a claim past the pairing's ten minutes does not stand: the owner can end it; CONTROL: inside them it stands", async () => {
    const f = facts()
    await mayRecordConnected(f.kept, ID)
    expect(await endPairing(f.kept, ID, true)).toBe('confirmed')
    expect(await endPairing(f.kept, ID, false)).toBe('ended')
    expect(await mayRecordConnected(f.kept, ID)).toBe(false)
  })

  it('one pairing says nothing of another', async () => {
    const f = facts()
    await endPairing(f.kept, ID, true)
    expect(await mayRecordConnected(f.kept, pairingIdOf(K_T, T0 + 1))).toBe(true)
    expect(await f.kept.get(ID)).toBe('ended')
  })

  it('a pairing with no identity, or a phone that keeps no facts, has nothing to ask: it may record', async () => {
    const f = facts()
    expect(await mayRecordConnected(undefined, ID)).toBe(true)
    expect(await mayRecordConnected(f.kept, undefined)).toBe(true)
    expect((f.agent.genericRecords as unknown as { records: unknown[] }).records).toEqual([])
  })

  it('a stored value that is not one of the two is read as none', async () => {
    const f = facts()
    const records = f.agent.genericRecords as unknown as {
      save(r: { content: unknown; tags: unknown }): Promise<unknown>
    }
    await endPairing(f.kept, ID, true)
    const stored = (f.agent.genericRecords as unknown as { records: { content: { fact: unknown } }[] }).records
    expect(stored).toHaveLength(1)
    stored[0].content.fact = 'somethingElse'
    expect(await f.kept.get(ID)).toBeUndefined()
    expect(records).toBeDefined()
  })
})

describe('the step to active is the point of no return', () => {
  it('decided from nothing, from a claim, or again: connected, and the owner cannot end it, however old the pairing', async () => {
    for (const before of ['none', 'confirmed', 'connected'] as const) {
      const f = facts()
      if (before !== 'none') await mayRecordConnected(f.kept, ID)
      if (before === 'connected') await mayBecomeActive(f.kept, ID)
      expect(await mayBecomeActive(f.kept, ID)).toBe(true)
      expect(await f.kept.get(ID)).toBe('connected')
      expect(await endPairing(f.kept, ID, true)).toBe('connected')
      expect(await endPairing(f.kept, ID, false)).toBe('connected')
      expect(await mayRecordConnected(f.kept, ID)).toBe(true)
      expect(await f.kept.get(ID)).toBe('connected')
    }
  })

  it('the owner was first: it may not become active, and stays ended', async () => {
    const f = facts()
    await mayRecordConnected(f.kept, ID)
    expect(await endPairing(f.kept, ID, false)).toBe('ended')
    expect(await mayBecomeActive(f.kept, ID)).toBe(false)
    expect(await f.kept.get(ID)).toBe('ended')
  })

  it('a stale claim and the step to active at once, in either order of asking: never "ended" for the owner and active for the record', async () => {
    for (const ownerAsksFirst of [true, false]) {
      const f = facts()
      await mayRecordConnected(f.kept, ID)
      const asks = ownerAsksFirst
        ? [endPairing(f.kept, ID, false), mayBecomeActive(f.kept, ID)]
        : [mayBecomeActive(f.kept, ID), endPairing(f.kept, ID, false)]
      const [first, second] = await Promise.all(asks)
      const owner = ownerAsksFirst ? first : second
      const active = ownerAsksFirst ? second : first
      expect([owner, active]).toEqual(ownerAsksFirst ? ['ended', false] : ['connected', true])
    }
  })

  it('the record itself was written "Not finished": the driver ends the pairing, whatever it said', async () => {
    const f = facts()
    await mayBecomeActive(f.kept, ID)
    await recordNeverBecameActive(f.kept, ID)
    expect(await f.kept.get(ID)).toBe('ended')
    expect(await endPairing(f.kept, ID, true)).toBe('ended')
    await recordNeverBecameActive(undefined, ID)
    await recordNeverBecameActive(f.kept, undefined)
  })

  it('deciding what is already kept writes nothing', async () => {
    const f = facts()
    await mayRecordConnected(f.kept, ID)
    const records = f.agent.genericRecords as unknown as { save: jest.Mock; update: jest.Mock }
    const writes = () => records.save.mock.calls.length + records.update.mock.calls.length
    const before = writes()
    await mayRecordConnected(f.kept, ID)
    await endPairing(f.kept, ID, true)
    expect(writes()).toBe(before)
    // CONTROL: a change is one write.
    await mayBecomeActive(f.kept, ID)
    expect(writes()).toBe(before + 1)
  })
})

describe("a step under the pairing's lock writes while the fact it read still stands", () => {
  const tick = () => new Promise((resolve) => setImmediate(resolve))
  const gate = () => {
    let open: () => void = () => undefined
    const closed = new Promise<void>((resolve) => (open = resolve))
    return { closed, open }
  }

  it('the confirmed write runs inside the step: Remove pressed while it is being written decides after it', async () => {
    const f = facts()
    const g = gate()
    const order: string[] = []
    const writing = writeIfNotEnded(f.kept, ID, async () => {
      order.push('the write began')
      await g.closed
      order.push('the write ended')
      return 'written'
    })
    await tick()
    const removing = endPairing(f.kept, ID, true).then((fact) => {
      order.push(`Remove decided: ${fact}`)
      return fact
    })
    await tick()
    // CONTROL: Remove has not decided while the write is under way.
    expect(order).toEqual(['the write began'])
    g.open()
    expect(await writing).toEqual({ ended: false, written: 'written' })
    expect(await removing).toBe('confirmed')
    expect(order).toEqual(['the write began', 'the write ended', 'Remove decided: confirmed'])
  })

  it('an ended pairing: the confirmed write is not run at all', async () => {
    const f = facts()
    await endPairing(f.kept, ID, false)
    const write = jest.fn(async () => 'written')
    expect(await writeIfNotEnded(f.kept, ID, write)).toEqual({ ended: true })
    expect(write).not.toHaveBeenCalled()
  })

  it.each(['none', 'confirmed', 'connected', 'ended'] as const)(
    'giving up from %s: ended when no record of the pairing is alive, untouched when one is',
    async (fact) => {
      for (const alive of [true, false]) {
        const f = facts()
        if (fact !== 'none') await f.kept.decide(ID, () => fact)
        expect(await giveUp(f.kept, ID, async () => alive)).toBe(alive ? 'alive' : 'ended')
        expect(await f.kept.get(ID)).toBe(alive ? (fact === 'none' ? undefined : fact) : 'ended')
      }
    }
  )

  it('giving up asks about the records under the lock: a confirmed write beside it waits, and is then refused', async () => {
    const f = facts()
    await mayBecomeActive(f.kept, ID)
    const g = gate()
    const givingUp = giveUp(f.kept, ID, async () => {
      await g.closed
      return false
    })
    await tick()
    const write = jest.fn(async () => 'pairing')
    const confirming = writeIfNotEnded(f.kept, ID, write)
    await tick()
    // CONTROL: the write has not run while the records are being asked about.
    expect(write).not.toHaveBeenCalled()
    g.open()
    expect(await givingUp).toBe('ended')
    expect(await confirming).toEqual({ ended: true })
    expect(write).not.toHaveBeenCalled()
  })

  it('CONTROL: the other order: the confirmed write is under way, giving up waits and then finds the record alive', async () => {
    const f = facts()
    const g = gate()
    const record = { state: 'notFinished' }
    const confirming = writeIfNotEnded(f.kept, ID, async () => {
      await g.closed
      record.state = 'pairing'
      return 'pairing'
    })
    await tick()
    const givingUp = giveUp(f.kept, ID, async () => record.state === 'pairing' || record.state === 'active')
    await tick()
    g.open()
    expect(await confirming).toEqual({ ended: false, written: 'pairing' })
    expect(await givingUp).toBe('alive')
    expect(await f.kept.get(ID)).toBe('confirmed')
  })

  it("one pairing's step does not hold another's", async () => {
    const f = facts()
    const other = pairingIdOf(K_T, T0 + 1)
    const g = gate()
    const held = writeIfNotEnded(f.kept, ID, async () => g.closed)
    await tick()
    expect(await endPairing(f.kept, other, false)).toBe('ended')
    g.open()
    await held
  })

  it('a step that throws lets the lock go, and what it had set stays', async () => {
    const f = facts()
    await expect(
      writeIfNotEnded(f.kept, ID, async () => {
        throw new Error('the record could not be written')
      })
    ).rejects.toThrow('the record could not be written')
    // The claim was made before the write, and stands: the next try finds it.
    expect(await f.kept.get(ID)).toBe('confirmed')
    expect(await mayRecordConnected(f.kept, ID)).toBe(true)
  })
})

describe("the confirmed write reads the pairing's records inside its step", () => {
  const K_NEW = 'did:key:z6MkTheNewKey'
  const K_OLD = 'did:key:z6MkTheOldKey'
  const ofPairing = (over: Partial<AgentConnection>) =>
    agentRecord({ id: K_OLD, agentDid: K_OLD, pairingId: ID, pairingInFlight: undefined, ...over })
  const with_ = (records: AgentConnection[]) => ({ list: async () => records })

  it('a record the pairing was given up under, under another key, ends it even with no fact kept: nothing is written', async () => {
    const f = facts()
    const write = jest.fn(async () => 'written')
    const decided = await recordConfirmed(f.kept, ID, with_([ofPairing({ state: 'notFinished' })]), K_NEW, write)
    expect(decided).toEqual({ outcome: 'givenUp', id: K_OLD })
    expect(write).not.toHaveBeenCalled()
    expect(await f.kept.get(ID)).toBe('ended')
  })

  it.each(['pairing', 'active'] as const)(
    'a record of the pairing that reads %s under another key is kept: nothing is written, nothing decided',
    async (state) => {
      const f = facts()
      const write = jest.fn(async () => 'written')
      const decided = await recordConfirmed(f.kept, ID, with_([ofPairing({ state })]), K_NEW, write)
      expect(decided).toEqual({ outcome: 'kept', id: K_OLD })
      expect(write).not.toHaveBeenCalled()
      expect(await f.kept.get(ID)).toBeUndefined()
    }
  )

  it('a record under another id that uses this key now is kept', async () => {
    const f = facts()
    const write = jest.fn(async () => 'written')
    const other = agentRecord({ id: K_OLD, agentDid: K_NEW, pairingId: undefined, state: 'active' })
    expect(await recordConfirmed(f.kept, ID, with_([other]), K_NEW, write)).toEqual({ outcome: 'kept', id: K_OLD })
    expect(write).not.toHaveBeenCalled()
  })

  it.each([
    [
      "the pairing's own waiting row",
      () => ofPairing({ state: 'notFinished', pairingInFlight: { phase: 'awaitingEnrolment' } }),
    ],
    ["another pairing's leftover", () => ofPairing({ state: 'notFinished', pairingId: pairingIdOf(K_T, T0 + 1) })],
    ['a leftover with no identity', () => ofPairing({ state: 'notFinished', pairingId: undefined })],
    ["another pairing's connected agent", () => ofPairing({ state: 'active', pairingId: pairingIdOf(K_T, T0 + 1) })],
  ])('CONTROL: %s does not stop the write, and the pairing is claimed', async (_what, make) => {
    const f = facts()
    const decided = await recordConfirmed(f.kept, ID, with_([make()]), K_NEW, async () => 'written')
    expect(decided).toEqual({ outcome: 'written', written: 'written' })
    expect(await f.kept.get(ID)).toBe('confirmed')
  })
})

describe('the write of active asks the fact in its own step', () => {
  it('ended: the write is not run', async () => {
    const f = facts()
    await endPairing(f.kept, ID, false)
    const write = jest.fn(async () => 'active')
    expect(await writeActive(f.kept, ID, write)).toBeUndefined()
    expect(write).not.toHaveBeenCalled()
  })

  it.each(['connected', 'confirmed'] as const)('CONTROL: %s: the write runs', async (fact) => {
    const f = facts()
    await f.kept.decide(ID, () => fact)
    expect(await writeActive(f.kept, ID, async () => 'active')).toBe('active')
  })

  it('giving up waits for a write of active under way, and then finds the record alive', async () => {
    const f = facts()
    await mayBecomeActive(f.kept, ID)
    let open: () => void = () => undefined
    const closed = new Promise<void>((resolve) => (open = resolve))
    const record = { state: 'pairing' }
    const writing = writeActive(f.kept, ID, async () => {
      await closed
      record.state = 'active'
      return record.state
    })
    await new Promise((resolve) => setImmediate(resolve))
    const givingUp = giveUp(f.kept, ID, async () => record.state === 'pairing' || record.state === 'active')
    open()
    expect(await writing).toBe('active')
    expect(await givingUp).toBe('alive')
    expect(await f.kept.get(ID)).toBe('connected')
  })
})

describe('how long a fact is kept', () => {
  it('a day from when it was first decided, and never dropped while its pairing has a row or record', async () => {
    const f = facts()
    await endPairing(f.kept, ID, true)
    f.clock.now = T0 + PAIRING_FACT_KEPT_MS
    await f.kept.prune(f.clock.now, new Set())
    expect(await f.kept.get(ID)).toBe('ended')
    f.clock.now += 1
    await f.kept.prune(f.clock.now, new Set([ID]))
    expect(await f.kept.get(ID)).toBe('ended')
    await f.kept.prune(f.clock.now, new Set())
    expect(await f.kept.get(ID)).toBeUndefined()
  })

  it('the day counts from the first decision, not from a later change of it', async () => {
    const f = facts()
    await mayRecordConnected(f.kept, ID)
    f.clock.now = T0 + PAIRING_FACT_KEPT_MS - 1000
    expect(await endPairing(f.kept, ID, false)).toBe('ended')
    f.clock.now = T0 + PAIRING_FACT_KEPT_MS + 1
    await f.kept.prune(f.clock.now, new Set())
    expect(await f.kept.get(ID)).toBeUndefined()
  })
})

describe("a row's pairing", () => {
  it('the id it carries; else the one read from the pairing it keeps; else none', () => {
    expect(pairingIdOfRecord({ pairingId: 'carried', pairingInFlight: { subject: K_T, grantedAt: T0 } })).toBe(
      'carried'
    )
    expect(pairingIdOfRecord({ pairingInFlight: { subject: K_T, grantedAt: T0 } })).toBe(ID)
    for (const kept of [
      undefined,
      {},
      { subject: K_T },
      { subject: 7, grantedAt: T0 },
      { subject: K_T, grantedAt: NaN },
    ])
      expect(pairingIdOfRecord({ pairingInFlight: kept as never })).toBeUndefined()
    expect(pairingIdOfRecord({ pairingId: '' })).toBeUndefined()
  })
})
