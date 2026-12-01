/**
 * The leftover agent-context sweep (#1143's repair): an unnamed `keyring-agent-*` context is deleted only after the
 * grace, with an intent written first; a context an entry, a record or a sub-context names, or one holding items, is
 * never deleted; nothing is decided on a failed or partial listing; a held delete is never resent.
 */
import type { Agent } from '@credo-ts/core'

import { memoryGenericRecords } from '../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { getKeyed } from '../../trust-tasks/module/keyedRecords'
import {
  type AgentContextSweepPorts,
  SWEEP_GRACE_MS,
  type SweepAclEntry,
  removeRefusedAgentContext,
  sweepAgentContexts,
} from '../agentContextSweep'
import type { MemoryCount } from '../memories'
import { FIXTURE_NOW } from '../testing/fixtures'

const ORPHAN = 'keyring-agent-abcdefghij'
const OTHER = 'keyring-agent-klmnopqrst'
const HELD_ERROR = new Error('held for consent')

function setup() {
  const agent = { genericRecords: memoryGenericRecords() } as unknown as Agent
  const state = {
    now: FIXTURE_NOW,
    contexts: [{ id: ORPHAN }, { id: 'keyring-memory-educat1on' }, { id: 'keyring' }, { id: 'vta' }],
    entries: [] as SweepAclEntry[],
    partial: false,
    records: [] as { contexts?: string[]; memoryContexts: string[] }[],
    counts: new Map<string, MemoryCount>(),
    failList: undefined as undefined | 'contexts' | 'entries' | 'records',
    deleteAnswer: 'ok' as 'ok' | 'held' | 'fail',
  }
  const intentsAtDelete: unknown[] = []
  const ports: AgentContextSweepPorts = {
    agent,
    listContexts: async () => {
      if (state.failList === 'contexts') throw new Error('no answer')
      return state.contexts
    },
    listEntries: async () => {
      if (state.failList === 'entries') throw new Error('no answer')
      return { entries: state.entries, partial: state.partial }
    },
    records: async () => {
      if (state.failList === 'records') throw new Error('cannot read')
      return state.records as never
    },
    countItems: jest.fn(async (id: string) => state.counts.get(id) ?? { ok: true, count: 0, complete: true }),
    deleteContext: jest.fn(async (id: string) => {
      intentsAtDelete.push(await getKeyed(agent, 'keyring/agent-context-sweep', 'intent', id))
      if (state.deleteAnswer === 'held') throw HELD_ERROR
      if (state.deleteAnswer === 'fail') throw new Error('refused')
      state.contexts = state.contexts.filter((c) => c.id !== id)
    }),
    isHeld: (error) => error === HELD_ERROR,
    clock: () => state.now,
  }
  const sweep = () => sweepAgentContexts(ports)
  const afterGrace = () => {
    state.now += SWEEP_GRACE_MS
  }
  return { state, ports, sweep, afterGrace, intentsAtDelete, deleted: ports.deleteContext as jest.Mock }
}

describe('an unnamed agent context', () => {
  it('waits out the grace, then is deleted with its intent written first, and leaves no record behind', async () => {
    const t = setup()
    expect(await t.sweep()).toMatchObject({ waiting: [ORPHAN], deleted: [] })
    t.state.now += SWEEP_GRACE_MS - 1
    expect(await t.sweep()).toMatchObject({ waiting: [ORPHAN], deleted: [] })
    t.state.now += 1
    expect(await t.sweep()).toMatchObject({ deleted: [ORPHAN] })
    expect(t.deleted).toHaveBeenCalledTimes(1)
    expect(t.intentsAtDelete[0]).toMatchObject({ id: ORPHAN, writtenAt: expect.any(String) })
    // Nothing left: the next sweep has nothing to do.
    expect(await t.sweep()).toEqual({ deleted: [], waiting: [], kept: [], held: [], failed: [] })
  })

  it('touches only top-level keyring-agent-* contexts: memories, the persona context, the default and sub-contexts never', async () => {
    const t = setup()
    t.state.contexts = [{ id: 'keyring-memory-educat1on' }, { id: 'keyring' }, { id: 'vta' }, { id: `${ORPHAN}/x` }]
    await t.sweep()
    t.afterGrace()
    expect(await t.sweep()).toEqual({ deleted: [], waiting: [], kept: [], held: [], failed: [] })
    expect(t.ports.countItems).not.toHaveBeenCalled()
  })
})

describe('what it never deletes', () => {
  const keptPastGrace = async (arrange: (t: ReturnType<typeof setup>) => void) => {
    const t = setup()
    arrange(t)
    await t.sweep()
    t.afterGrace()
    const outcome = await t.sweep()
    return { t, outcome }
  }

  it('a context an ACL entry names in act.contexts (a live grant)', async () => {
    const { t, outcome } = await keptPastGrace((t) => {
      t.state.entries = [{ act: { stated: 'contexts', contexts: [ORPHAN] } }]
    })
    expect(outcome.kept).toEqual([ORPHAN])
    expect(t.deleted).not.toHaveBeenCalled()
  })

  it('a context a 0.1 entry names in its scopes', async () => {
    const { t } = await keptPastGrace((t) => {
      t.state.entries = [{ scopes: [ORPHAN] }]
    })
    expect(t.deleted).not.toHaveBeenCalled()
  })

  it("a context this phone's agent record names, even with no entry (a drifted record)", async () => {
    const { t } = await keptPastGrace((t) => {
      t.state.records = [{ contexts: [ORPHAN], memoryContexts: [] }]
    })
    expect(t.deleted).not.toHaveBeenCalled()
    const { t: t2 } = await keptPastGrace((t) => {
      t.state.records = [{ memoryContexts: [ORPHAN] }]
    })
    expect(t2.deleted).not.toHaveBeenCalled()
  })

  it('a context with another under it', async () => {
    const { t } = await keptPastGrace((t) => {
      t.state.contexts = [{ id: ORPHAN }, { id: `${ORPHAN}/notes` }]
    })
    expect(t.deleted).not.toHaveBeenCalled()
  })

  it('a context holding items (a memory), or whose items cannot be counted, or were counted only in part', async () => {
    for (const count of [
      { ok: true, count: 3, complete: true },
      { ok: true, count: 0, complete: false },
      // A count that is not exactly none is never read as none.
      { ok: true, count: Number.NaN, complete: true },
      { ok: true, count: undefined, complete: true },
      { ok: true, count: -1, complete: true },
      { ok: false },
    ] as MemoryCount[]) {
      const { t, outcome } = await keptPastGrace((t) => {
        t.state.counts.set(ORPHAN, count)
      })
      expect(outcome.kept).toEqual([ORPHAN])
      expect(t.deleted).not.toHaveBeenCalled()
    }
  })

  it('CONTROL: the same context, unnamed and empty, is deleted (so each keep above is the rule, not the fixture)', async () => {
    const { t, outcome } = await keptPastGrace(() => undefined)
    expect(outcome.deleted).toEqual([ORPHAN])
    expect(t.deleted).toHaveBeenCalledWith(ORPHAN)
  })
})

describe('a pairing in flight', () => {
  it('two reconciles during one pairing, before its grant: the context is not deleted', async () => {
    const t = setup()
    expect(await t.sweep()).toMatchObject({ waiting: [ORPHAN] })
    // The person opens the list again five minutes in; the grant has not been written yet.
    t.state.now += 5 * 60 * 1000
    expect(await t.sweep()).toMatchObject({ waiting: [ORPHAN], deleted: [] })
    expect(t.deleted).not.toHaveBeenCalled()
  })

  it('a context seen unnamed mid-pairing, then granted, is kept, and its clock starts again if it is ever unnamed', async () => {
    const t = setup()
    // The context exists, the grant does not yet: the sweep sees it unnamed.
    expect(await t.sweep()).toMatchObject({ waiting: [ORPHAN] })
    // The pairing finishes within the grace: the entry names it.
    t.state.entries = [{ act: { stated: 'contexts', contexts: [ORPHAN] } }]
    t.afterGrace()
    expect(await t.sweep()).toMatchObject({ kept: [ORPHAN] })
    // Revoked later: unnamed again, and the grace counts from now, not from the first sighting.
    t.state.entries = []
    expect(await t.sweep()).toMatchObject({ waiting: [ORPHAN], deleted: [] })
    expect(t.deleted).not.toHaveBeenCalled()
  })
})

describe('nothing is decided on a listing it cannot trust', () => {
  it.each(['contexts', 'entries', 'records'] as const)(
    'a %s listing that fails: no record written, nothing deleted',
    async (which) => {
      const t = setup()
      await t.sweep()
      t.afterGrace()
      t.state.failList = which
      const outcome = await t.sweep()
      expect(outcome.skipped).toBe(which)
      expect(t.deleted).not.toHaveBeenCalled()
    }
  )

  it('a partial access list: nothing is deleted, however long the context has been unnamed', async () => {
    const t = setup()
    await t.sweep()
    t.afterGrace()
    t.state.partial = true
    expect(await t.sweep()).toMatchObject({ skipped: 'partialEntries', deleted: [] })
    expect(t.deleted).not.toHaveBeenCalled()
    // CONTROL: the same sweep on the whole list deletes it.
    t.state.partial = false
    expect(await t.sweep()).toMatchObject({ deleted: [ORPHAN] })
  })
})

describe('the delete', () => {
  it('held by an approval rule: recorded as held, never sent again', async () => {
    const t = setup()
    t.state.deleteAnswer = 'held'
    await t.sweep()
    t.afterGrace()
    expect(await t.sweep()).toMatchObject({ held: [ORPHAN] })
    expect(await t.sweep()).toMatchObject({ held: [ORPHAN] })
    expect(t.deleted).toHaveBeenCalledTimes(1)
  })

  it('a failed delete keeps its intent, and the next sweep checks everything again before any resend', async () => {
    const t = setup()
    t.state.deleteAnswer = 'fail'
    await t.sweep()
    t.afterGrace()
    expect(await t.sweep()).toMatchObject({ failed: [ORPHAN] })
    // Meanwhile an entry names it: the intent is no permission, and nothing is resent.
    t.state.entries = [{ act: { stated: 'contexts', contexts: [ORPHAN] } }]
    t.state.deleteAnswer = 'ok'
    expect(await t.sweep()).toMatchObject({ kept: [ORPHAN] })
    expect(t.deleted).toHaveBeenCalledTimes(1)
  })

  it('an intent left by a crash after the delete is settled once the context is gone, and another orphan is still swept', async () => {
    const t = setup()
    t.state.contexts = [{ id: ORPHAN }, { id: OTHER }]
    t.state.deleteAnswer = 'fail'
    await t.sweep()
    t.afterGrace()
    await t.sweep()
    // The VTA had deleted it after all.
    t.state.contexts = [{ id: OTHER }]
    t.state.deleteAnswer = 'ok'
    await t.sweep()
    expect(await getKeyed(t.ports.agent, 'keyring/agent-context-sweep', 'intent', ORPHAN)).toBeUndefined()
    expect(await getKeyed(t.ports.agent, 'keyring/agent-context-sweep', 'seen', ORPHAN)).toBeUndefined()
    expect(t.deleted.mock.calls.map(([id]) => id)).toEqual([ORPHAN, OTHER, OTHER])
  })
})

describe("the context of a pairing whose grant the VTA refused: removed at once, under the sweep's rules", () => {
  const AGENT_CONTEXT = 'keyring-agent-aaaaaaaaaa'
  const ports = (count: Awaited<ReturnType<AgentContextSweepPorts['countItems']>> | Error) => {
    const deleted: string[] = []
    return {
      deleted,
      countItems: async () => {
        if (count instanceof Error) throw count
        return count
      },
      deleteContext: async (id: string) => {
        deleted.push(id)
      },
    }
  }

  it('an agent context that holds nothing is deleted', async () => {
    const p = ports({ ok: true, count: 0, complete: true })
    expect(await removeRefusedAgentContext(p, AGENT_CONTEXT)).toBe('removed')
    expect(p.deleted).toEqual([AGENT_CONTEXT])
  })

  it.each([
    ['holds an item', { ok: true as const, count: 1, complete: true }],
    ['was counted only in part', { ok: true as const, count: 0, complete: false }],
    ['has a count that is not a number', { ok: true as const, count: Number.NaN, complete: true }],
    ['has no count at all', { ok: true as const, count: undefined as unknown as number, complete: true }],
    ['has a count below none', { ok: true as const, count: -1, complete: true }],
    [
      'says it is complete with a word, not true',
      { ok: true as const, count: 0, complete: 'yes' as unknown as boolean },
    ],
    ['could not be counted', { ok: false as const }],
    ['could not be reached', new Error('unreachable')],
  ])('CONTROL: one that %s is kept: a context holding anything is a memory', async (_what, count) => {
    const p = ports(count)
    expect(await removeRefusedAgentContext(p, AGENT_CONTEXT)).toBe('kept')
    expect(p.deleted).toEqual([])
  })

  it.each(['keyring-memory-aaaaaaaaaa', 'keyring-agent-aaaaaaaaaa/child', 'vtc', ''])(
    'CONTROL: %s is not an agent context, and is never deleted from here',
    async (id) => {
      const p = ports({ ok: true, count: 0, complete: true })
      expect(await removeRefusedAgentContext(p, id)).toBe('kept')
      expect(p.deleted).toEqual([])
    }
  )
})
