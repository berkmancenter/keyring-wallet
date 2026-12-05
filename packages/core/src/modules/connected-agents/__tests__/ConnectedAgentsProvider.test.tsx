import { act, renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'

import {
  ConnectedAgentsProvider,
  ENROLMENT_POLL_MS,
  agentP1Lines,
  useAgentConnection,
  sharedMemoryNames,
  LIST_LOG_PREFIX,
  MEMORY_NAMES_REUSE_MS,
  useAgentConnections,
  useAgentContacts,
  useAgentPairing,
  useConnectGuard,
  useAgentActions,
  useDeleteMemory,
  useKeepConnectedOffered,
  useListedMemories,
  useMemories,
  useMemoryCounts,
  useMemoryNamesFailed,
  usePersonaList,
  usePersonas,
  useRevokeDeps,
  type ConnectedAgentsServices,
  type PairingDriver,
} from '../ConnectedAgentsProvider'
import type { PairingState } from '../pairing'
import { FIXTURE_MEMORIES, FIXTURE_NOW, RECORD_FOR_STATUS, agentRecord } from '../testing/fixtures'
import { AGENT_STATUSES } from '../types'

function fakeServices(over: Partial<ConnectedAgentsServices> = {}) {
  const reconciled: number[] = []
  const saved: { agentId: string; contextId: string; count: number }[] = []
  const services: ConnectedAgentsServices = {
    clock: () => FIXTURE_NOW,
    listConnections: async () => [
      ...AGENT_STATUSES.map((s) => RECORD_FOR_STATUS[s].record),
      agentRecord({ id: 'did:key:z6MkStillPairing', name: 'Still pairing', state: 'pairing' }),
    ],
    memoryNames: async () => FIXTURE_MEMORIES,
    pickerMemories: async () => [{ id: 'keyring-memory-educat1on', name: 'Education', containsOthers: false }],
    createMemory: async (name) => ({ ok: true, memory: { id: 'keyring-memory-newnewnewn', name } }),
    countMemory: async (contextId) =>
      contextId === 'keyring-memory-hea1thcar'
        ? { ok: true, count: 1240, lastChange: '2026-11-26T10:00:00Z', complete: true }
        : { ok: false },
    lastCount: async () => 410,
    saveCount: async (agentId, contextId, count) => {
      saved.push({ agentId, contextId, count })
    },
    connectGuard: async () => 'ok',
    personas: async () => [{ did: 'did:webvh:persona.example:ada', name: 'Ada' }],
    reconcile: async () => {
      reconciled.push(1)
    },
    previewDelete: async () => ({ ok: false, code: 'unreachable' }),
    deleteMemory: async () => ({ ok: false, code: 'unreachable' }),
    keepConnectedOffered: async () => false,
    driver: async () => {
      throw new Error('no driver in this test')
    },
    actions: {
      widen: async () => ({ ok: true }),
      narrow: async () => ({ ok: true }),
      restore: async () => ({ ok: true }),
      retryPending: async () => ({ ok: true }),
      extend: async () => ({ ok: true }),
      remove: async () => ({ ok: true }),
      keepConnected: async () => ({ ok: false, code: 'notOffered' }),
    },
    revokeDeps: {
      store: {
        list: async () => [],
        get: async () => undefined,
        update: async () => undefined,
        remove: async () => {},
      },
      vta: { findAgentEntries: async () => ({ complete: true, matches: [] }), revokeSubject: async () => ({}) },
    } as unknown as ConnectedAgentsServices['revokeDeps'],
    reachability: (id) => (id === RECORD_FOR_STATUS.unreachable.record.id ? { reachable: false } : undefined),
    ...over,
  }
  return { services, reconciled, saved }
}

const wrap =
  (services: ConnectedAgentsServices) =>
  ({ children }: { children: React.ReactNode }) => (
    <ConnectedAgentsProvider services={services}>{children}</ConnectedAgentsProvider>
  )

describe('useAgentConnections', () => {
  it('reconciles first, then gives one view per agent, each status, and never a pairing in progress', async () => {
    const { services, reconciled } = fakeServices()
    const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(reconciled).toHaveLength(1)
    expect(result.current.agents.map((a) => a.status).sort()).toEqual([...AGENT_STATUSES].sort())
    expect(result.current.agents.some((a) => a.name === 'Still pairing')).toBe(false)
    expect(result.current.read).toBe(true)
  })

  // #1271's review: a list that cannot be read is not an empty one, so the screen never says "No agents connected yet."
  it('a listing that throws leaves the list unread, with no agents, never read and empty', async () => {
    const { services } = fakeServices({
      listConnections: async () => {
        throw new Error('the connection store could not be read')
      },
    })
    const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current).toMatchObject({ agents: [], read: false })
  })

  it('a later listing that throws keeps the agents last read, still read', async () => {
    let fail = false
    const { services } = fakeServices()
    const list = services.listConnections
    services.listConnections = async () => {
      if (fail) throw new Error('not this time')
      return list()
    }
    const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.read).toBe(true))
    const before = result.current.agents.length
    expect(before).toBeGreaterThan(0)
    fail = true
    await act(() => result.current.refresh())
    expect(result.current.read).toBe(true)
    expect(result.current.agents).toHaveLength(before)
  })

  // The reconciled reads' answers, in order: each listing that follows a reconcile takes the next one. Any other listing
  // (the stored read at mount, M2; a refresh's redraw first, 283.13) is the store as the last reconciled read found it,
  // none before the first. So each script below is the reconciled reads' alone, as it was before either was added.
  const routed = (answers: Array<() => Promise<ReturnType<typeof agentRecord>[]>>) => {
    let afterReconcile = 0
    // The store as the newest answered read found it: an older read that answers late does not change it.
    let last: ReturnType<typeof agentRecord>[] = []
    let lastAt = -1
    let asked = 0
    return {
      // Counted once it has answered: the listing that follows it is that read's. A refresh's redraw lists at once,
      // before any reconcile it started has answered.
      reconcile: async () => {
        await Promise.resolve()
        afterReconcile += 1
      },
      listConnections: async () => {
        if (afterReconcile === 0) return last
        afterReconcile -= 1
        const at = asked++
        const answered = await answers.shift()!()
        if (at > lastAt) {
          last = answered
          lastAt = at
        }
        return answered
      },
    }
  }

  // #1271's second review: a slower, older read that lands after a newer one is not shown (useLoaded keeps the newest),
  // so a read that throws next must answer with what is shown, never with that late one.
  it('a read that throws after an older read landed late answers with what is shown, not with the late read', async () => {
    const one = [agentRecord({ id: 'did:key:z6MkOneAgent', name: 'One' })]
    let releaseA: (records: typeof one) => void = () => undefined
    const { services } = fakeServices(
      routed([
        async () => one, // the first read: one agent, shown
        () => new Promise((resolve) => (releaseA = resolve)), // refresh A: held
        async () => [], // refresh B: none, shown
        async () => {
          throw new Error('refresh C cannot read')
        },
      ])
    )
    const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.agents).toHaveLength(1))
    let a: Promise<void> = Promise.resolve()
    await act(async () => {
      a = result.current.refresh()
      await result.current.refresh()
    })
    expect(result.current).toMatchObject({ agents: [], read: true })
    await act(async () => {
      releaseA(one)
      await a
    })
    // A landed late and is not shown.
    expect(result.current).toMatchObject({ agents: [], read: true })
    await act(() => result.current.refresh())
    expect(result.current).toMatchObject({ agents: [], read: true })
  })

  // #1271's third review: a read that throws in the same act as a successful one, before React draws the success,
  // must not bring back what was shown before it. A failed read answers KEEP_LOADED, so there is no fallback copy.
  // The stored read at mount (run 1 on 283, M2) and a refresh's redraw (283.13) see the store as the last reconciled
  // read found it (`routed`), so each script below is the reconciled reads' alone.
  const scripted = (answers: Array<() => Promise<ReturnType<typeof agentRecord>[]>>) => fakeServices(routed(answers))
  const throwing = async (): Promise<ReturnType<typeof agentRecord>[]> => {
    throw new Error('cannot read now')
  }
  const oneAgent = [agentRecord({ id: 'did:key:z6MkOneAgent', name: 'One' })]

  it('a read answering none, then at once a read that throws (one act): none, read', async () => {
    const { services } = scripted([async () => oneAgent, async () => [], throwing])
    const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.agents).toHaveLength(1))
    await act(async () => {
      await result.current.refresh()
      await result.current.refresh()
    })
    expect(result.current).toMatchObject({ agents: [], read: true })
  })

  it('// control: the same throw after the none was drawn also leaves none, read', async () => {
    const { services } = scripted([async () => oneAgent, async () => [], throwing])
    const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.agents).toHaveLength(1))
    await act(() => result.current.refresh())
    expect(result.current.agents).toEqual([])
    await act(() => result.current.refresh())
    expect(result.current).toMatchObject({ agents: [], read: true })
  })

  it('a Remove, then a re-read and at once a re-read that throws (one act): the removed agent never comes back', async () => {
    let held = [...oneAgent]
    let fail = false
    const { services } = fakeServices({
      listConnections: async () => {
        if (fail) throw new Error('cannot read now')
        return held
      },
    })
    const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.agents).toHaveLength(1))
    held = [] // the Remove
    await act(async () => {
      await result.current.refresh()
      fail = true
      await result.current.refresh()
    })
    expect(result.current).toMatchObject({ agents: [], read: true })
  })

  it('// control: with no throw after the Remove, the re-read shows none', async () => {
    let held = [...oneAgent]
    const { services } = fakeServices({ listConnections: async () => held })
    const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.agents).toHaveLength(1))
    held = []
    await act(() => result.current.refresh())
    expect(result.current).toMatchObject({ agents: [], read: true })
  })

  it('a first read answering none, then a throw before it is drawn: read, never back to unread', async () => {
    let releaseFirst: ((records: ReturnType<typeof agentRecord>[]) => void) | undefined
    const { services } = scripted([() => new Promise((resolve) => (releaseFirst = resolve)), throwing])
    const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
    // The first read is holding its listing before anything else happens.
    await waitFor(() => expect(releaseFirst).toBeDefined())
    await act(async () => {
      releaseFirst!([])
      // Let the first read finish (its answer handed to useLoaded, not yet drawn) before the next read starts, all in
      // this one act: a macrotask lets its whole chain (reconcile, then the listing) settle.
      await new Promise((resolve) => setTimeout(resolve, 0))
      await result.current.refresh()
    })
    expect(result.current).toMatchObject({ agents: [], read: true })
  })

  it('// control: a first read answering none, with nothing after it, is read and empty', async () => {
    const { services } = scripted([async () => []])
    const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current).toMatchObject({ agents: [], read: true })
  })

  it('an older read still pending when the newest answers KEEP_LOADED never lands when it resolves late', async () => {
    let releaseA: (records: ReturnType<typeof agentRecord>[]) => void = () => undefined
    const stale = [agentRecord({ id: 'did:key:z6MkStaleAgent', name: 'Stale' })]
    const { services } = scripted([
      async () => oneAgent, // the first read: one agent, shown
      () => new Promise((resolve) => (releaseA = resolve)), // refresh A: held
      throwing, // refresh B, the newest: KEEP_LOADED
    ])
    const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.agents).toHaveLength(1))
    let a: Promise<void> = Promise.resolve()
    await act(async () => {
      a = result.current.refresh()
      await result.current.refresh()
    })
    expect(result.current.agents.map((v) => v.name)).toEqual(['One'])
    await act(async () => {
      releaseA(stale)
      await a
    })
    // A was overtaken by B: its stale answer never lands, and what was shown stays.
    expect(result.current.agents.map((v) => v.name)).toEqual(['One'])
    expect(result.current.read).toBe(true)
  })

  it('// control: a listing that answers none is read and empty', async () => {
    const { services } = fakeServices({ listConnections: async () => [] })
    const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current).toMatchObject({ agents: [], read: true })
  })

  it("useAgentConnection finds one agent's view by id", async () => {
    const { services } = fakeServices()
    const id = RECORD_FOR_STATUS.connectedUntil.record.id
    const { result } = renderHook(() => useAgentConnection(id), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.agent).toBeDefined())
    expect(result.current.agent?.memories.map((m) => m.name)).toEqual(['Education', 'Healthcare'])
  })

  it("drift reaches the details: the entry's contexts as the last reconcile read them, by record id", async () => {
    const id = RECORD_FOR_STATUS.connectedUntil.record.id
    const asked: string[] = []
    const { services } = fakeServices({
      entryContexts: (agentId) => {
        asked.push(agentId)
        // The entry holds Travel, which the owner never bound, and no longer holds Healthcare.
        return agentId === id ? ['keyring-memory-educat1on', 'keyring-memory-trave1abc'] : undefined
      },
    })
    const { result } = renderHook(() => useAgentConnection(id), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.agent).toBeDefined())
    expect(result.current.agent?.drift).toEqual({
      extra: [{ id: 'keyring-memory-trave1abc', name: 'Travel' }],
      missing: [{ id: 'keyring-memory-hea1thcar', name: 'Healthcare' }],
    })
    expect(asked).toContain(id)
  })

  it('control: with no entryContexts, no view shows drift', async () => {
    // control: passing `entryContexts: []` for every record instead of `services.entryContexts?.(r.id)` in
    // useAgentConnections makes this fail (every bound memory shows as missing).
    const { services } = fakeServices()
    const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.agents.length).toBeGreaterThan(0)
    expect(result.current.agents.filter((a) => a.drift !== undefined)).toEqual([])
  })

  it('outside a provider, a hook says so', () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(() => renderHook(() => useAgentConnections())).toThrow(/ConnectedAgentsProvider/)
  })
})

describe('useAgentContacts (#1060 finding 10)', () => {
  it('only the agents with access, by name', async () => {
    const { services } = fakeServices()
    const { result } = renderHook(() => useAgentContacts(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.length).toBeGreaterThan(0))
    expect(result.current.map((c) => c.name)).toEqual(['Inbox triage', 'Not confirmed', 'Notes helper', 'Travel agent'])
  })
})

describe('useAgentPairing', () => {
  it('forwards each step, follows the driver state, and re-lists while waiting for the agent', async () => {
    jest.useFakeTimers()
    let emit: (s: PairingState) => void = () => undefined
    const polls: number[] = []
    const driver: PairingDriver = {
      state: { phase: 'idle' },
      start: jest.fn(async () => ({ phase: 'idle' }) as PairingState),
      scan: jest.fn(async () => ({ phase: 'idle' }) as PairingState),
      enterNumber: jest.fn(async () => ({ sent: true }) as const),
      approve: jest.fn(async () => ({ phase: 'idle' }) as PairingState),
      cancel: jest.fn(async () => ({ phase: 'cancelled' }) as PairingState),
      poll: jest.fn(async () => {
        polls.push(1)
        return { phase: 'idle' } as PairingState
      }),
      settled: async () => undefined,
    }
    const { services } = fakeServices({
      driver: async (onState) => {
        emit = onState
        return driver
      },
    })
    const { result } = renderHook(() => useAgentPairing(), { wrapper: wrap(services) })
    await act(async () => {
      await result.current.approve()
    })
    expect(driver.approve).toHaveBeenCalledTimes(1)
    act(() => emit({ phase: 'awaitingEnrolment' } as unknown as PairingState))
    expect(result.current.state.phase).toBe('awaitingEnrolment')
    await act(async () => {
      jest.advanceTimersByTime(ENROLMENT_POLL_MS * 2)
    })
    expect(polls).toHaveLength(2)
    act(() => emit({ phase: 'cancelled' }))
    await act(async () => {
      jest.advanceTimersByTime(ENROLMENT_POLL_MS * 2)
    })
    expect(polls).toHaveLength(2)
    jest.useRealTimers()
  })

  // Leaving the screen stops its polling. The driver is told, so that a pairing still waiting for its agent is
  // taken up by the reconcile (its row was written when the grant landed).
  it('leaving the screen releases the pairing it was driving; CONTROL: a screen that never used the driver releases nothing', async () => {
    const release = jest.fn()
    const made = jest.fn()
    const driver = {
      state: { phase: 'idle' },
      approve: jest.fn(async () => ({ phase: 'awaitingEnrolment' }) as unknown as PairingState),
      release,
    } as unknown as PairingDriver
    const { services } = fakeServices({
      driver: async () => {
        made()
        return driver
      },
    })
    const used = renderHook(() => useAgentPairing(), { wrapper: wrap(services) })
    await act(async () => {
      await used.result.current.approve()
    })
    expect(release).not.toHaveBeenCalled()
    used.unmount()
    await act(async () => undefined)
    expect(release).toHaveBeenCalledTimes(1)

    const unused = renderHook(() => useAgentPairing(), { wrapper: wrap(services) })
    unused.unmount()
    await act(async () => undefined)
    expect(made).toHaveBeenCalledTimes(1)
    expect(release).toHaveBeenCalledTimes(1)
  })
})

describe('useAgentContacts', () => {
  it('reads when mounted, and again on each return to the screen; what was read is kept meanwhile', async () => {
    const listConnections = jest.fn(async () => [])
    const { services } = fakeServices({ listConnections })
    const { rerender } = renderHook(({ on }: { on: boolean }) => useAgentContacts(on), {
      initialProps: { on: true },
      wrapper: wrap(services),
    })
    await waitFor(() => expect(listConnections).toHaveBeenCalledTimes(1))
    // The chat is over the list, and then the list is back.
    rerender({ on: false })
    await act(async () => undefined)
    expect(listConnections).toHaveBeenCalledTimes(1)
    rerender({ on: true })
    await waitFor(() => expect(listConnections).toHaveBeenCalledTimes(2))
    // CONTROL: drawn again while shown, it is not read again.
    rerender({ on: true })
    await act(async () => undefined)
    expect(listConnections).toHaveBeenCalledTimes(2)
  })

  it('a read that fails on return keeps what was shown', async () => {
    const { services } = fakeServices()
    const before = services.listConnections
    const { result, rerender } = renderHook(({ on }: { on: boolean }) => useAgentContacts(on), {
      initialProps: { on: true },
      wrapper: wrap(services),
    })
    await waitFor(() => expect(result.current.length).toBeGreaterThan(0))
    const shown = result.current
    expect(shown[0]).toEqual(expect.objectContaining({ agentId: expect.any(String), name: expect.any(String) }))
    services.listConnections = async () => {
      throw new Error('not read')
    }
    rerender({ on: false })
    rerender({ on: true })
    await act(async () => undefined)
    expect(result.current).toEqual(shown)
    services.listConnections = before
  })
})

describe('memories', () => {
  it('useMemories lists, and a created memory refreshes the list', async () => {
    let listed = 0
    const { services } = fakeServices({
      pickerMemories: async () => {
        listed++
        return []
      },
    })
    const { result } = renderHook(() => useMemories(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.loading).toBe(false))
    await act(async () => {
      expect(await result.current.create('Travel')).toEqual({
        ok: true,
        memory: { id: 'keyring-memory-newnewnewn', name: 'Travel' },
      })
    })
    expect(listed).toBe(2)
  })

  const HEALTH = { id: 'keyring-memory-hea1thcar', name: 'Health', containsOthers: false }
  /** Memories whose listing answers as `answers` says, one per ask; the last answer is given again. */
  const listing = (...answers: Array<unknown[] | Error>) => {
    let n = 0
    const pickerMemories = jest.fn(async () => {
      const answer = answers[Math.min(n++, answers.length - 1)]
      if (answer instanceof Error) throw answer
      return answer as never
    })
    return { pickerMemories, services: fakeServices({ pickerMemories }).services }
  }
  const DOWN = new Error('the VTA did not answer')

  it('a listing that failed is never an empty list: it says so until one succeeds', async () => {
    const { services } = listing(DOWN, [HEALTH])
    const { result } = renderHook(() => useMemories(), { wrapper: wrap(services) })
    expect(result.current).toMatchObject({ loading: true, failed: false })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current).toMatchObject({ memories: [], failed: true })
    await act(async () => result.current.refresh())
    expect(result.current).toMatchObject({ memories: [HEALTH], failed: false, loading: false })
  })

  it('while it is read again after a failure, it is loading and has not failed', async () => {
    let answer: (memories: never) => void = () => undefined
    const pickerMemories = jest
      .fn()
      .mockRejectedValueOnce(DOWN)
      .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const { services } = fakeServices({ pickerMemories })
    const { result } = renderHook(() => useMemories(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.failed).toBe(true))
    act(() => void result.current.refresh())
    expect(result.current).toMatchObject({ loading: true, failed: false })
    await act(async () => answer([HEALTH] as never))
    expect(result.current).toMatchObject({ memories: [HEALTH], loading: false, failed: false })
  })

  it('control: a listing that answers none has not failed', async () => {
    const { services } = listing([])
    const { result } = renderHook(() => useMemories(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current).toMatchObject({ memories: [], failed: false })
  })

  it('a listing that fails after one that succeeded keeps what that one gave', async () => {
    const { services } = listing([HEALTH], DOWN)
    const { result } = renderHook(() => useMemories(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.memories).toEqual([HEALTH]))
    await act(async () => result.current.refresh())
    expect(result.current).toMatchObject({ memories: [HEALTH], failed: false, loading: false })
  })

  it('an older read that lands after a newer one changes nothing, also in what a later failure keeps', async () => {
    const TRAVEL = { id: 'keyring-memory-newnewnewn', name: 'Travel', containsOthers: false }
    let older: (memories: never) => void = () => undefined
    const pickerMemories = jest
      .fn()
      .mockImplementationOnce(() => new Promise((resolve) => (older = resolve)))
      .mockResolvedValueOnce([HEALTH, TRAVEL])
      .mockRejectedValue(DOWN)
    const { services } = fakeServices({ pickerMemories })
    const { result } = renderHook(() => useMemories(), { wrapper: wrap(services) })
    await act(async () => result.current.refresh())
    expect(result.current).toMatchObject({ memories: [HEALTH, TRAVEL], failed: false, loading: false })
    await act(async () => older([HEALTH] as never))
    expect(result.current.memories).toEqual([HEALTH, TRAVEL])
    await act(async () => result.current.refresh())
    expect(result.current).toMatchObject({ memories: [HEALTH, TRAVEL], failed: false, loading: false })
  })

  it('an older read that fails after a newer one succeeded is not said to have failed', async () => {
    let older: (error: Error) => void = () => undefined
    const pickerMemories = jest
      .fn()
      .mockImplementationOnce(() => new Promise((_resolve, reject) => (older = reject)))
      .mockResolvedValueOnce([HEALTH])
    const { services } = fakeServices({ pickerMemories })
    const { result } = renderHook(() => useMemories(), { wrapper: wrap(services) })
    await act(async () => result.current.refresh())
    await act(async () => older(DOWN))
    expect(result.current).toMatchObject({ memories: [HEALTH], failed: false, loading: false })
  })

  it('a memory that was made is made, and is shown, when the list cannot be read after it', async () => {
    const { services, pickerMemories } = listing([HEALTH], DOWN)
    const { result } = renderHook(() => useMemories(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.memories).toEqual([HEALTH]))
    let made: unknown
    await act(async () => {
      made = await result.current.create('Travel')
    })
    expect(pickerMemories).toHaveBeenCalledTimes(2)
    expect(made).toEqual({ ok: true, memory: { id: 'keyring-memory-newnewnewn', name: 'Travel' } })
    expect(result.current.failed).toBe(false)
    expect(result.current.memories).toEqual([
      HEALTH,
      { id: 'keyring-memory-newnewnewn', name: 'Travel', containsOthers: false },
    ])
  })

  it('a memory that was made is listed once, as the list then gives it', async () => {
    const TRAVEL = { id: 'keyring-memory-newnewnewn', name: 'Travel', containsOthers: false }
    const { services } = listing([HEALTH], [HEALTH, TRAVEL])
    const { result } = renderHook(() => useMemories(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.memories).toEqual([HEALTH]))
    await act(async () => {
      await result.current.create('Travel')
    })
    expect(result.current.memories).toEqual([HEALTH, TRAVEL])
  })

  it('control: a create that was refused adds nothing and reads nothing again', async () => {
    const pickerMemories = jest.fn(async () => [HEALTH])
    const { services } = fakeServices({
      pickerMemories,
      createMemory: async () => ({ ok: false, code: 'failed' }),
    })
    const { result } = renderHook(() => useMemories(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.memories).toEqual([HEALTH]))
    await act(async () => {
      expect(await result.current.create('Travel')).toEqual({ ok: false, code: 'failed' })
    })
    expect(result.current.memories).toEqual([HEALTH])
    expect(pickerMemories).toHaveBeenCalledTimes(1)
  })

  // A name stored with i18next's escaping in it (an agent's own memory, named before 12-05) reads as typed wherever the
  // names are drawn (the details, the list, "Can use memory", the lost-access line): each entity once (memoryName.ts).
  it("the names read as typed: a stored name with i18next's escaping in it, each entity undone once", async () => {
    const memoryNames = async () => ({
      'keyring-agent-aaaaaaaaaa': 'Maya&#39;s tutor&#39;s memory',
      'keyring-memory-educat1on': 'Education',
      'keyring-memory-hea1thcar': 'Tom &amp;#39; Jerry',
    })
    const { services } = fakeServices({ memoryNames })
    await expect(sharedMemoryNames(services)).resolves.toEqual({
      'keyring-agent-aaaaaaaaaa': "Maya's tutor's memory",
      // CONTROL: a plain name is as it was, and an escaped "&#39;" is undone once only.
      'keyring-memory-educat1on': 'Education',
      'keyring-memory-hea1thcar': 'Tom &#39; Jerry',
    })
  })

  it('a names listing that failed is never reused as an answer, whatever the rule says', async () => {
    const memoryNames = jest
      .fn<Promise<Record<string, string>>, []>()
      .mockRejectedValueOnce(DOWN)
      .mockResolvedValue({ [HEALTH.id]: 'Health' })
    const { services } = fakeServices({ memoryNames })
    await expect(sharedMemoryNames(services, () => true)).rejects.toBe(DOWN)
    await expect(sharedMemoryNames(services, () => true)).resolves.toEqual({ [HEALTH.id]: 'Health' })
    expect(memoryNames).toHaveBeenCalledTimes(2)
    // Control: that answer, which succeeded, is reused.
    await sharedMemoryNames(services, () => true)
    expect(memoryNames).toHaveBeenCalledTimes(2)
  })

  it('a memory made while the list cannot be read still ends the reuse of the names from before it', async () => {
    const memoryNames = jest.fn(async () => ({ [HEALTH.id]: 'Health' }))
    const pickerMemories = jest.fn(async () => [HEALTH])
    const { services } = fakeServices({ memoryNames, pickerMemories })
    await sharedMemoryNames(services)
    const { result } = renderHook(() => useMemories(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.memories).toEqual([HEALTH]))
    pickerMemories.mockRejectedValue(DOWN)
    await act(async () => {
      await result.current.create('Travel')
    })
    const before = memoryNames.mock.calls.length
    await sharedMemoryNames(services, () => true)
    expect(memoryNames).toHaveBeenCalledTimes(before + 1)
  })

  it('useConnectGuard is checking until whoami answers', async () => {
    const { services } = fakeServices({ connectGuard: async () => 'notAdministrator' })
    const { result } = renderHook(() => useConnectGuard(), { wrapper: wrap(services) })
    expect(result.current).toBe('checking')
    await waitFor(() => expect(result.current).toBe('notAdministrator'))
  })

  it('useMemoryCounts: the rise since the last opening and the warning, the new count stored, a failure kept apart', async () => {
    const { services, saved } = fakeServices()
    const { result } = renderHook(
      () => useMemoryCounts('did:key:z6MkNotes', ['keyring-memory-hea1thcar', 'keyring-memory-educat1on']),
      { wrapper: wrap(services) }
    )
    await waitFor(() => expect(result.current).toHaveLength(2))
    expect(result.current[0]).toEqual({
      contextId: 'keyring-memory-hea1thcar',
      failed: false,
      ok: true,
      count: 1240,
      lastChange: '2026-11-26T10:00:00Z',
      complete: true,
      overWarning: true,
      rose: 830,
    })
    expect(result.current[1]).toEqual({ contextId: 'keyring-memory-educat1on', failed: true })
    expect(saved).toEqual([{ agentId: 'did:key:z6MkNotes', contextId: 'keyring-memory-hea1thcar', count: 1240 }])
  })

  it("useDeleteMemory: preview and remove reach the services' step 7.16, the remove only as confirmed", async () => {
    const asked: { memoryId: string; confirmed?: true }[] = []
    const { services } = fakeServices({
      previewDelete: async (memoryId) => {
        asked.push({ memoryId })
        return { ok: true, count: { ok: true, count: 3, complete: true }, overWarning: false, agents: [] }
      },
      deleteMemory: async (memoryId, confirmed) => {
        asked.push({ memoryId, confirmed })
        return { ok: true, recordsNotUpdated: 0 }
      },
    })
    const { result } = renderHook(() => useDeleteMemory(), { wrapper: wrap(services) })
    await act(async () => {
      expect(await result.current.preview('keyring-memory-trave1abc')).toMatchObject({ ok: true, overWarning: false })
      expect(await result.current.remove('keyring-memory-trave1abc', true)).toEqual({ ok: true, recordsNotUpdated: 0 })
    })
    expect(asked).toEqual([
      { memoryId: 'keyring-memory-trave1abc' },
      { memoryId: 'keyring-memory-trave1abc', confirmed: true },
    ])
  })

  it('usePersonas gives the personas for the Acting as row', async () => {
    const { services } = fakeServices()
    const { result } = renderHook(() => usePersonas(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current).toEqual([{ did: 'did:webvh:persona.example:ada', name: 'Ada' }]))
  })
})

// A failed read is not "none" (#1173's review): the connect form says a persona is needed only once the read says so.
describe('useListedMemories: "Your memories" (§3.19, step 7.31 part 1)', () => {
  const NAMED = { id: 'keyring-memory-hea1thcar', name: 'Health' }
  const UNNAMED = { id: 'keyring-memory-n0nameyet' }

  it("lists the services' every memory, the unnamed one too, and never asks the picker's", async () => {
    const pickerMemories = jest.fn(async () => [{ ...NAMED, containsOthers: false }])
    const listedMemories = jest.fn(async () => [NAMED, UNNAMED])
    const { services } = fakeServices({ pickerMemories, listedMemories })
    const { result } = renderHook(() => useListedMemories(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current).toMatchObject({ memories: [NAMED, UNNAMED], failed: false })
    expect(pickerMemories).not.toHaveBeenCalled()
  })

  it("CONTROL: the picker's hook still lists the picker's memories only", async () => {
    const pickerMemories = jest.fn(async () => [{ ...NAMED, containsOthers: false }])
    const listedMemories = jest.fn(async () => [NAMED, UNNAMED])
    const { services } = fakeServices({ pickerMemories, listedMemories })
    const { result } = renderHook(() => useMemories(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.memories).toEqual([{ ...NAMED, containsOthers: false }])
    expect(listedMemories).not.toHaveBeenCalled()
  })

  it("services built without it list the picker's memories, by id and name only", async () => {
    const { services } = fakeServices({ pickerMemories: async () => [{ ...NAMED, containsOthers: true }] })
    const { result } = renderHook(() => useListedMemories(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.memories).toEqual([NAMED])
  })

  it('a listing that failed is never an empty list, and a later failure keeps what the last one gave', async () => {
    const DOWN = new Error('the VTA did not answer')
    const listedMemories = jest
      .fn()
      .mockRejectedValueOnce(DOWN)
      .mockResolvedValueOnce([NAMED, UNNAMED])
      .mockRejectedValue(DOWN)
    const { services } = fakeServices({ listedMemories })
    const { result } = renderHook(() => useListedMemories(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current).toMatchObject({ memories: [], failed: true })
    await act(async () => result.current.refresh())
    expect(result.current).toMatchObject({ memories: [NAMED, UNNAMED], failed: false })
    await act(async () => result.current.refresh())
    expect(result.current).toMatchObject({ memories: [NAMED, UNNAMED], failed: false, loading: false })
  })
})

describe('usePersonaList', () => {
  it('a read that fails says failed, with no personas, and never reads as loaded-empty', async () => {
    const { services } = fakeServices({
      personas: async () => {
        throw new Error('the identity store could not be read')
      },
    })
    const { result } = renderHook(() => usePersonaList(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current).toMatchObject({ personas: [], failed: true })
  })

  it('// control: a read that answers none is loaded-empty, not failed', async () => {
    const { services } = fakeServices({ personas: async () => [] })
    const { result } = renderHook(() => usePersonaList(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current).toMatchObject({ personas: [], failed: false })
  })

  it('refresh reads again: a failed read followed by one that answers gives the personas, no longer failed', async () => {
    let fail = true
    const { services } = fakeServices({
      personas: async () => {
        if (fail) throw new Error('not yet')
        return [{ did: 'did:webvh:persona.example:ada', name: 'Ada' }]
      },
    })
    const { result } = renderHook(() => usePersonaList(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.failed).toBe(true))
    fail = false
    await act(() => result.current.refresh())
    expect(result.current).toMatchObject({
      personas: [{ did: 'did:webvh:persona.example:ada', name: 'Ada' }],
      failed: false,
      loading: false,
    })
  })
})

describe('Keep it connected: one path (fb-W1)', () => {
  it('useKeepConnectedOffered is false while it loads, then what the services answer for that agent', async () => {
    let answer: (offered: boolean) => void = () => undefined
    const asked: string[] = []
    const { services } = fakeServices({
      keepConnectedOffered: (agentId) => {
        asked.push(agentId)
        return new Promise<boolean>((resolve) => (answer = resolve))
      },
    })
    const { result } = renderHook(() => useKeepConnectedOffered('did:key:z6MkNotes'), { wrapper: wrap(services) })
    expect(result.current).toBe(false)
    await act(async () => answer(true))
    expect(result.current).toBe(true)
    expect(asked).toEqual(['did:key:z6MkNotes'])
  })

  it('control: an answer that is still loading is never shown as offered, and a failed read is not offered', async () => {
    // control: dropping `value.agentId === agentId` from useKeepConnectedOffered makes this fail: the first agent's
    // true is drawn for the second, in the render before its own load starts.
    const renders: { id: string; offered: boolean }[] = []
    let calls = 0
    let second: (offered: boolean) => void = () => undefined
    const { services } = fakeServices({
      keepConnectedOffered: () => {
        calls++
        if (calls === 1) return Promise.resolve(true)
        if (calls === 2) return new Promise<boolean>((resolve) => (second = resolve))
        return Promise.reject(new Error('the store could not be read'))
      },
    })
    const { result, rerender } = renderHook(
      ({ id }: { id: string }) => {
        const offered = useKeepConnectedOffered(id)
        renders.push({ id, offered })
        return offered
      },
      { wrapper: wrap(services), initialProps: { id: 'did:key:z6MkA' } }
    )
    await waitFor(() => expect(result.current).toBe(true))
    rerender({ id: 'did:key:z6MkB' })
    expect(result.current).toBe(false)
    await act(async () => second(false))
    expect(result.current).toBe(false)
    // Every render drawn for the second agent, the first one included, said not offered.
    expect(renders.filter((r) => r.id === 'did:key:z6MkB').map((r) => r.offered)).not.toContain(true)
    rerender({ id: 'did:key:z6MkC' })
    await waitFor(() => expect(calls).toBe(3))
    expect(result.current).toBe(false)
  })

  it('the act is useAgentActions().keepConnected; the services carry no second keepConnected', async () => {
    const acted: string[] = []
    const { services } = fakeServices()
    services.actions.keepConnected = async (agentId) => {
      acted.push(agentId)
      return { ok: true }
    }
    const { result } = renderHook(() => useAgentActions(), { wrapper: wrap(services) })
    await act(async () => {
      expect(await result.current.keepConnected('did:key:z6MkNotes')).toEqual({ ok: true })
    })
    expect(acted).toEqual(['did:key:z6MkNotes'])
    expect('keepConnected' in services).toBe(false)
  })
})

describe('useRevokeDeps (step 7.10, fb-W1)', () => {
  it("is the services' revoke deps: the connection store and the VTA's revoke, with no tellAgent yet", () => {
    const { services } = fakeServices()
    const { result } = renderHook(() => useRevokeDeps(), { wrapper: wrap(services) })
    expect(result.current).toBe(services.revokeDeps)
    expect(result.current.tellAgent).toBeUndefined()
  })
})

describe('stored first, and one names listing at a time (run 1 on 283, M2)', () => {
  // The reconcile held open: the VTA reads behind the agent client's queue that took seconds on the phone.
  const heldReconcile = () => {
    let release: () => void = () => undefined
    const reconcile = jest.fn(() => new Promise<void>((resolve) => (release = resolve)))
    return { reconcile, release: () => release() }
  }

  // Run on 283.4: Remove on an expired agent left its row while the reconcile was slow, since the list's refresh
  // read only through the reconcile and the stored rows stayed as the mount read them.
  describe('a refresh while the stored rows are shown (283.4)', () => {
    const ONE = agentRecord({ id: 'did:key:z6MkOne', name: 'One' })
    const TWO = agentRecord({ id: 'did:key:z6MkTwo', name: 'Two' })

    it('Remove of one of two: its row goes at once, with no reconciled read', async () => {
      const held = heldReconcile()
      let stored = [ONE, TWO]
      const { services } = fakeServices({ reconcile: held.reconcile, listConnections: async () => stored })
      const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
      await waitFor(() => expect(result.current.agents.map((a) => a.name)).toEqual(['One', 'Two']))
      stored = [TWO] // the Remove
      await act(async () => {
        void result.current.refresh()
      })
      await waitFor(() => expect(result.current.agents.map((a) => a.name)).toEqual(['Two']))
      expect(result.current).toMatchObject({ read: true, loading: false })
      await act(async () => held.release())
    })

    it('Remove of the last one: its row goes, and the list waits for the reconciled read, never "none"', async () => {
      const held = heldReconcile()
      let stored = [ONE]
      const { services } = fakeServices({ reconcile: held.reconcile, listConnections: async () => stored })
      const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
      await waitFor(() => expect(result.current.agents).toHaveLength(1))
      stored = []
      await act(async () => {
        void result.current.refresh()
      })
      await waitFor(() => expect(result.current).toMatchObject({ agents: [], read: false, loading: true }))
      await act(async () => held.release())
      await waitFor(() => expect(result.current).toMatchObject({ agents: [], read: true, loading: false }))
    })

    // 283.7: a reconcile that never answered, with no agent stored at the mount, left the list spinning; "Try again"
    // joined the same reconcile and drew nothing. The phone's own records are read again on a refresh too.
    it('no reconciled read yet and none stored at the mount: a refresh reads the stored records again', async () => {
      const held = heldReconcile()
      let stored: (typeof ONE)[] = []
      const { services } = fakeServices({ reconcile: held.reconcile, listConnections: async () => stored })
      const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
      await act(async () => undefined)
      expect(result.current).toMatchObject({ agents: [], read: false, loading: true })
      stored = [ONE]
      await act(async () => {
        void result.current.refresh()
      })
      await waitFor(() => expect(result.current.agents.map((a) => a.name)).toEqual(['One']))
      expect(result.current).toMatchObject({ read: true, loading: false })
      await act(async () => held.release())
    })

    // eb, 283.13: this was one listing (the reconciled read's alone), so a change waited for the reconcile in flight.
    // Now the phone's records are drawn again first, then the reconciled read: two listings.
    it('once a reconciled read is shown, a refresh lists the records twice: drawn again at once, then reconciled', async () => {
      let stored = [ONE, TWO]
      const listConnections = jest.fn(async () => stored)
      const { services } = fakeServices({ listConnections })
      const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
      await waitFor(() => expect(result.current).toMatchObject({ read: true, loading: false }))
      await act(async () => undefined)
      const before = listConnections.mock.calls.length
      stored = [TWO]
      await act(async () => result.current.refresh())
      expect(result.current.agents.map((a) => a.name)).toEqual(['Two'])
      expect(listConnections.mock.calls.length - before).toBe(2)
    })
  })

  // eb, 283.13 (Alberto's phone): after Extend, then Keep it connected, the card did not change until he opened the
  // agent and came back. Both acts write the record at once; once a reconciled read had landed, a refresh read only
  // through the reconcile, which joins one already in flight. Now it draws the phone's records first.
  describe('a refresh after a reconciled read: the records drawn again at once (283.13)', () => {
    const ONE = (name: string) => agentRecord({ id: 'did:key:z6MkOne', name })
    // The first reconcile answers at once (the mount's read lands); each later one is held until released.
    const secondHeld = () => {
      let calls = 0
      let release: () => void = () => undefined
      const reconcile = jest.fn(() => {
        calls += 1
        return calls === 1 ? Promise.resolve() : new Promise<void>((resolve) => (release = resolve))
      })
      return { reconcile, release: () => release() }
    }
    const names = (r: { current: { agents: { name: string }[] } }) => r.current.agents.map((a) => a.name)

    it("eb's repro: the record changed, the reconcile held: the list shows the change at once", async () => {
      const held = secondHeld()
      let name = 'Before'
      const { services } = fakeServices({ reconcile: held.reconcile, listConnections: async () => [ONE(name)] })
      const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
      await waitFor(() => expect(names(result)).toEqual(['Before']))
      name = 'After' // the act wrote the record
      let done: Promise<void> | undefined
      await act(async () => {
        done = result.current.refresh()
      })
      await waitFor(() => expect(names(result)).toEqual(['After']))
      expect(result.current).toMatchObject({ read: true, loading: false })
      await act(async () => {
        held.release()
        await done
      })
      expect(names(result)).toEqual(['After'])
    })

    it('pull resolves once the records are drawn again, while the reconcile is still held', async () => {
      const held = secondHeld()
      let name = 'Before'
      const { services } = fakeServices({ reconcile: held.reconcile, listConnections: async () => [ONE(name)] })
      const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
      await waitFor(() => expect(names(result)).toEqual(['Before']))
      name = 'After'
      await act(async () => result.current.pull())
      expect(names(result)).toEqual(['After'])
      // The reconcile is still out.
      expect(held.reconcile).toHaveBeenCalledTimes(2)
      await act(async () => held.release())
    })

    it('newest wins: the reconciled read that lands replaces the redraw', async () => {
      const held = secondHeld()
      let name = 'Before'
      const { services } = fakeServices({ reconcile: held.reconcile, listConnections: async () => [ONE(name)] })
      const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
      await waitFor(() => expect(names(result)).toEqual(['Before']))
      name = 'After'
      let done: Promise<void> | undefined
      await act(async () => {
        done = result.current.refresh()
      })
      await waitFor(() => expect(names(result)).toEqual(['After']))
      name = 'Reconciled' // the reconcile changed it again
      await act(async () => {
        held.release()
        await done
      })
      expect(names(result)).toEqual(['Reconciled'])
    })

    it('newest wins: a redraw read before a reconciled read landed is not drawn over it', async () => {
      let name = 'Before'
      // The redraw's listing is held; the reconciled read's (after an instant reconcile) is not.
      let releaseRedraw: () => void = () => undefined
      let call = 0
      const listConnections = jest.fn(async () => {
        call += 1
        if (call === 3) {
          const stale = ONE('Stale')
          await new Promise<void>((resolve) => (releaseRedraw = resolve))
          return [stale]
        }
        return [ONE(name)]
      })
      const { services } = fakeServices({ listConnections })
      const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
      await waitFor(() => expect(names(result)).toEqual(['Before']))
      await act(async () => undefined)
      expect(call).toBe(2) // the mount's two reads: stored and reconciled
      name = 'Reconciled'
      let done: Promise<void> | undefined
      await act(async () => {
        done = result.current.refresh()
      })
      await waitFor(() => expect(names(result)).toEqual(['Reconciled']))
      await act(async () => {
        releaseRedraw()
        await done
      })
      expect(names(result)).toEqual(['Reconciled'])
    })

    it('KEEP_LOADED: a listing that fails keeps what is shown', async () => {
      const held = secondHeld()
      let fails = false
      const { services } = fakeServices({
        reconcile: held.reconcile,
        listConnections: async () => {
          if (fails) throw new Error('the store is closed')
          return [ONE('Before')]
        },
      })
      const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
      await waitFor(() => expect(names(result)).toEqual(['Before']))
      fails = true
      await act(async () => result.current.pull())
      expect(names(result)).toEqual(['Before'])
      expect(result.current.read).toBe(true)
      await act(async () => held.release())
    })

    it('none stored any more: the rows stay until the reconciled read says so, never "none" in between', async () => {
      const held = secondHeld()
      let stored = [ONE('Before')]
      const { services } = fakeServices({ reconcile: held.reconcile, listConnections: async () => stored })
      const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
      await waitFor(() => expect(names(result)).toEqual(['Before']))
      stored = []
      await act(async () => result.current.pull())
      expect(names(result)).toEqual(['Before'])
      await act(async () => held.release())
      await waitFor(() => expect(result.current).toMatchObject({ agents: [], read: true }))
    })
  })

  // 283.7: Alberto's list spun with his agent stored and connected, and the log said nothing. One record the view
  // cannot be built from (an old or half-written shape) blanked every row, silently.
  describe('one record that cannot be drawn never blanks the list, and failures are said', () => {
    const CLAUDE3 = agentRecord({ id: 'did:key:z6MkClaude3', name: 'Claude3' })
    const MALFORMED = {
      ...agentRecord({ id: 'did:key:z6MkHalf', name: 'Half' }),
      contexts: undefined,
    } as unknown as typeof CLAUDE3
    const logged = (log: jest.Mock) => log.mock.calls.map(([line]) => line as string)

    it('a malformed record beside Claude3: Claude3 is drawn from the stored read, and one count line is logged', async () => {
      const held = heldReconcile()
      const log = jest.fn()
      const { services } = fakeServices({
        reconcile: held.reconcile,
        listConnections: async () => [MALFORMED, CLAUDE3],
        log,
      })
      const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
      await waitFor(() => expect(result.current.agents.map((a) => a.name)).toEqual(['Claude3']))
      expect(result.current).toMatchObject({ read: true, loading: false })
      expect(logged(log)).toContain(`${LIST_LOG_PREFIX} 1 stored agent record(s) could not be drawn; left out`)
      // Never an id or a DID in the line.
      expect(logged(log).join('\n')).not.toMatch(/did:|z6Mk|Half|Claude3/)
      await act(async () => held.release())
    })

    it('CONTROL: with only well-formed records, nothing is logged', async () => {
      const log = jest.fn()
      const { services } = fakeServices({ listConnections: async () => [CLAUDE3], log })
      const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
      await waitFor(() => expect(result.current).toMatchObject({ read: true, loading: false }))
      expect(result.current.agents.map((a) => a.name)).toEqual(['Claude3'])
      expect(log).not.toHaveBeenCalled()
    })

    // Brendan's side (Notes, 12-03): one failure, one line. The services say a failed `listConnections` once, by class
    // and code (services.ts); the list adds nothing of its own, and still never says "none".
    it('a read that throws adds no line of the list\'s own, and still never says "none"', async () => {
      const log = jest.fn()
      const { services } = fakeServices({
        listConnections: async () => Promise.reject(new Error('storage unavailable')),
        log,
      })
      const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
      await waitFor(() => expect(result.current.loading).toBe(false))
      expect(result.current).toMatchObject({ agents: [], read: false })
      expect(logged(log).filter((l) => l.startsWith(LIST_LOG_PREFIX))).toEqual([])
    })
  })

  it('the stored agents are drawn while the reconcile is still running, read and not loading', async () => {
    const held = heldReconcile()
    const { services } = fakeServices({ reconcile: held.reconcile })
    const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.agents.length).toBeGreaterThan(0))
    expect(held.reconcile).toHaveBeenCalledTimes(1)
    expect(result.current.read).toBe(true)
    expect(result.current.loading).toBe(false)
    await act(async () => held.release())
  })

  it('CONTROL: with no agent stored, nothing is drawn and it stays loading until the reconciled read', async () => {
    const held = heldReconcile()
    const { services } = fakeServices({ reconcile: held.reconcile, listConnections: async () => [] })
    const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
    await act(async () => undefined)
    // Never "No agents connected yet." from the stored read alone.
    expect(result.current).toMatchObject({ agents: [], read: false, loading: true })
    await act(async () => held.release())
    await waitFor(() => expect(result.current).toMatchObject({ agents: [], read: true, loading: false }))
  })

  it('the reconciled read replaces the stored one when it lands: an agent the reconcile removed goes', async () => {
    const held = heldReconcile()
    let stored = [agentRecord({ id: 'did:key:z6MkOneAgent', name: 'One' })]
    const { services } = fakeServices({ reconcile: held.reconcile, listConnections: async () => stored })
    const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.agents.map((a) => a.name)).toEqual(['One']))
    stored = []
    await act(async () => held.release())
    await waitFor(() => expect(result.current).toMatchObject({ agents: [], read: true }))
  })

  it('the stored rows do not wait for the names: drawn while that listing is held, unnamed until it lands', async () => {
    const held = heldReconcile()
    let releaseNames: (names: Record<string, string>) => void = () => undefined
    const memoryNames = jest.fn(() => new Promise<Record<string, string>>((resolve) => (releaseNames = resolve)))
    const { services } = fakeServices({ reconcile: held.reconcile, memoryNames })
    const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.agents.length).toBeGreaterThan(0))
    expect(result.current.loading).toBe(false)
    const named = () => result.current.agents.flatMap((a) => a.memories.map((m) => m.name)).filter((n) => n !== '')
    expect(named()).toEqual([])
    // The names land while the reconcile still runs: the stored rows are drawn again with them.
    await act(async () => releaseNames(FIXTURE_MEMORIES))
    await waitFor(() => expect(named().length).toBeGreaterThan(0))
    await act(async () => held.release())
  })

  it('an empty list being read again is loading, as before, never "none" during the read', async () => {
    let reconcile: () => Promise<void> = jest.fn(async () => undefined)
    const { services } = fakeServices({
      listConnections: async () => [],
      reconcile: (() => reconcile()) as ConnectedAgentsServices['reconcile'],
    })
    const { result } = renderHook(() => useAgentConnections(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current).toMatchObject({ agents: [], read: true, loading: false }))
    const held = heldReconcile()
    reconcile = held.reconcile
    let refreshing: Promise<void> = Promise.resolve()
    act(() => {
      refreshing = result.current.refresh()
    })
    expect(result.current.loading).toBe(true)
    await act(async () => {
      held.release()
      await refreshing
    })
    expect(result.current.loading).toBe(false)
  })

  it('two asks for the names while one listing runs share it', async () => {
    let release: (names: Record<string, string>) => void = () => undefined
    const memoryNames = jest.fn(() => new Promise<Record<string, string>>((resolve) => (release = resolve)))
    const { services } = fakeServices({ memoryNames })
    const first = sharedMemoryNames(services)
    const second = sharedMemoryNames(services)
    expect(memoryNames).toHaveBeenCalledTimes(1)
    release({ 'keyring-memory-educat1on': 'Education' })
    expect(await first).toEqual({ 'keyring-memory-educat1on': 'Education' })
    expect(await second).toBe(await first)
  })

  it('CONTROL: an ask after the listing ended lists again; a failed listing is not kept', async () => {
    let fail = true
    const memoryNames = jest.fn(async () => {
      if (fail) throw new Error('cannot read now')
      return { 'keyring-memory-educat1on': 'Education' }
    })
    const { services } = fakeServices({ memoryNames })
    await expect(sharedMemoryNames(services)).rejects.toThrow('cannot read now')
    fail = false
    expect(await sharedMemoryNames(services)).toEqual({ 'keyring-memory-educat1on': 'Education' })
    await sharedMemoryNames(services)
    expect(memoryNames).toHaveBeenCalledTimes(3)
  })

  // IN-1275: each names listing holds up the agent's other calls, and opening the list asked twice.
  describe('the last names, reused', () => {
    const NAMES = { 'keyring-memory-educat1on': 'Education' }
    const counted = (over: Partial<ConnectedAgentsServices> = {}) => {
      const memoryNames = jest.fn(async () => NAMES as Record<string, string>)
      const time = { now: FIXTURE_NOW }
      const { services } = fakeServices({ memoryNames, clock: () => time.now, ...over })
      return { services, memoryNames, time }
    }
    const opened = async <T,>(hook: () => T, services: ConnectedAgentsServices, done: (value: T) => boolean) => {
      const { result, unmount } = renderHook(hook, { wrapper: wrap(services) })
      await waitFor(() => expect(done(result.current)).toBe(true))
      await act(async () => undefined)
      return { result, unmount }
    }
    const list = (services: ConnectedAgentsServices) =>
      opened(
        () => useAgentConnections({ namesFor: 'list' }),
        services,
        (v) => v.read && !v.loading
      )
    const AGENT_ID = RECORD_FOR_STATUS.connected.record.id
    const details = (services: ConnectedAgentsServices) =>
      opened(
        () => useAgentConnection(AGENT_ID),
        services,
        (v) => !!v.agent && !v.loading
      )

    it('the list asks once per opening, and not again within a minute', async () => {
      const { services, memoryNames, time } = counted()
      const first = await list(services)
      expect(memoryNames).toHaveBeenCalledTimes(1)
      first.unmount()
      time.now += MEMORY_NAMES_REUSE_MS - 1
      const second = await list(services)
      expect(memoryNames).toHaveBeenCalledTimes(1)
      expect(second.result.current.agents.flatMap((a) => a.memories.map((m) => m.name))).toContain('Education')
    })

    it('CONTROL: a minute on, or with the clock set back, the list asks again', async () => {
      const { services, memoryNames, time } = counted()
      ;(await list(services)).unmount()
      time.now += MEMORY_NAMES_REUSE_MS
      ;(await list(services)).unmount()
      expect(memoryNames).toHaveBeenCalledTimes(2)
      time.now -= 1
      await list(services)
      expect(memoryNames).toHaveBeenCalledTimes(3)
    })

    it('the details never reuse names asked for before they opened, then ask once', async () => {
      const { services, memoryNames } = counted()
      ;(await list(services)).unmount()
      expect(memoryNames).toHaveBeenCalledTimes(1)
      const { result } = await details(services)
      expect(memoryNames).toHaveBeenCalledTimes(2)
      expect(result.current.agent?.memories.map((m) => m.name)).toContain('Education')
    })

    it('the details that joined names asked for before they opened ask for their own after', async () => {
      const releases: (() => void)[] = []
      const memoryNames = jest.fn(
        () => new Promise<Record<string, string>>((resolve) => releases.push(() => resolve(NAMES)))
      )
      const held = heldReconcile()
      const { services } = counted({ memoryNames, reconcile: held.reconcile })
      const before = sharedMemoryNames(services)
      renderHook(() => useAgentConnection(AGENT_ID), { wrapper: wrap(services) })
      await act(async () => undefined)
      expect(memoryNames).toHaveBeenCalledTimes(1)
      await act(async () => releases[0]())
      await before
      await act(async () => held.release())
      await waitFor(() => expect(memoryNames).toHaveBeenCalledTimes(2))
      await act(async () => releases[1]())
    })

    it('the details refreshed ask again', async () => {
      const { services, memoryNames } = counted()
      const { result } = await details(services)
      expect(memoryNames).toHaveBeenCalledTimes(1)
      await act(() => result.current.refresh())
      expect(memoryNames).toHaveBeenCalledTimes(2)
    })

    it('a memory deleted or made on this phone ends the reuse, whatever the answer', async () => {
      const { services, memoryNames } = counted()
      ;(await list(services)).unmount()
      const gone = renderHook(() => useDeleteMemory(), { wrapper: wrap(services) })
      await act(async () => void (await gone.result.current.remove('keyring-memory-educat1on', true)))
      ;(await list(services)).unmount()
      expect(memoryNames).toHaveBeenCalledTimes(2)
      const made = renderHook(() => useMemories(), { wrapper: wrap(services) })
      await act(async () => void (await made.result.current.create('Travel')))
      await list(services)
      expect(memoryNames).toHaveBeenCalledTimes(3)
    })

    it('names of a listing still running when a memory is deleted are not reused, nor joined', async () => {
      const releases: ((names: Record<string, string>) => void)[] = []
      const memoryNames = jest.fn(() => new Promise<Record<string, string>>((resolve) => releases.push(resolve)))
      const { services } = counted({ memoryNames })
      const before = sharedMemoryNames(services)
      const gone = renderHook(() => useDeleteMemory(), { wrapper: wrap(services) })
      await act(async () => void (await gone.result.current.remove('keyring-memory-educat1on', true)))
      const after = sharedMemoryNames(services, () => true)
      expect(memoryNames).toHaveBeenCalledTimes(2)
      releases[1]({})
      expect(await after).toEqual({})
      releases[0](NAMES)
      await before
      expect(await sharedMemoryNames(services, () => true)).toEqual({})
    })

    it.each(['refresh', 'pull'] as const)('the list asks again when the person asks for it (%s)', async (how) => {
      const { services, memoryNames } = counted()
      const { result } = await list(services)
      expect(memoryNames).toHaveBeenCalledTimes(1)
      await act(() => result.current[how]())
      await act(async () => undefined)
      expect(memoryNames).toHaveBeenCalledTimes(2)
    })

    it('a list with a row that names a memory asks again; CONTROL: none does, and it does not', async () => {
      const lost = RECORD_FOR_STATUS.connected.record
      const { services, memoryNames } = counted({
        entryContexts: (id) => (id === lost.id ? [] : undefined),
      })
      const first = await list(services)
      expect(first.result.current.agents.find((a) => a.id === lost.id)?.drift).toBeDefined()
      expect(memoryNames).toHaveBeenCalledTimes(1)
      first.unmount()
      await list(services)
      expect(memoryNames).toHaveBeenCalledTimes(2)
      const none = counted()
      ;(await list(none.services)).unmount()
      await list(none.services)
      expect(none.memoryNames).toHaveBeenCalledTimes(1)
    })

    it('a listing ended by a delete that lands late replaces nothing newer, and fails nothing newer', async () => {
      const held: { resolve: (names: Record<string, string>) => void; reject: (e: Error) => void }[] = []
      const memoryNames = jest.fn(
        () => new Promise<Record<string, string>>((resolve, reject) => held.push({ resolve, reject }))
      )
      const { services } = counted({ memoryNames, reconcile: () => new Promise(() => undefined) })
      const failed = renderHook(() => useMemoryNamesFailed(), { wrapper: wrap(services) })
      const remove = async () => {
        const gone = renderHook(() => useDeleteMemory(), { wrapper: wrap(services) })
        await act(async () => void (await gone.result.current.remove('keyring-memory-educat1on', true)))
      }
      const shown = async () => {
        const { result, unmount } = renderHook(() => useAgentConnections({ namesFor: 'list' }), {
          wrapper: wrap(services),
        })
        await waitFor(() => expect(result.current.agents.length).toBeGreaterThan(0))
        const names = result.current.agents.flatMap((a) => a.memories.map((m) => m.name))
        unmount()
        return names
      }
      // The old answer lands after the new one: what the stored rows are drawn with stays the new one's.
      const first = sharedMemoryNames(services)
      await remove()
      const second = sharedMemoryNames(services)
      await act(async () => held[1].resolve({ 'keyring-memory-educat1on': 'Renamed' }))
      await second
      await act(async () => held[0].resolve(NAMES))
      await first
      expect(await sharedMemoryNames(services, () => true)).toEqual({ 'keyring-memory-educat1on': 'Renamed' })
      const names = await shown()
      expect(names).toContain('Renamed')
      expect(names).not.toContain('Education')
      // The old one fails after the new one answered: the names are not said to have failed.
      await act(async () => held.slice(2).forEach((h) => h.resolve({ 'keyring-memory-educat1on': 'Renamed' })))
      const from = held.length
      const third = sharedMemoryNames(services).catch(() => undefined)
      await remove()
      const fourth = sharedMemoryNames(services)
      await act(async () => held[from + 1].resolve({}))
      await fourth
      await act(async () => held[from].reject(new Error('no answer')))
      await third
      expect(failed.result.current.failed).toBe(false)
    })

    it("an agent's lines asked with no rule list again, and one VTA's names are never another's", async () => {
      const { services, memoryNames } = counted()
      await sharedMemoryNames(services)
      await agentP1Lines(services, AGENT_ID)
      expect(memoryNames).toHaveBeenCalledTimes(2)
      const other = counted({ memoryNames: jest.fn(async () => ({ 'keyring-memory-educat1on': 'Other' })) })
      expect(await sharedMemoryNames(other.services, () => true)).toEqual({ 'keyring-memory-educat1on': 'Other' })
      expect(await sharedMemoryNames(services, () => true)).toEqual(NAMES)
    })

    it('CONTROL: an ask that names no rule ("Try again", a question) always lists again', async () => {
      const { services, memoryNames } = counted()
      await sharedMemoryNames(services)
      await sharedMemoryNames(services)
      expect(memoryNames).toHaveBeenCalledTimes(2)
    })
  })

  // 283.7: a failed listing was dropped, so the details drew "Can use memory ." and blank names for good.
  describe('useMemoryNamesFailed', () => {
    it('a listing that fails is said; retry lists again, and an answer clears it', async () => {
      let fail = true
      const memoryNames = jest.fn(async () => {
        if (fail) throw new Error('cannot read now')
        return { 'keyring-memory-educat1on': 'Education' }
      })
      const { services } = fakeServices({ memoryNames })
      const { result } = renderHook(() => useMemoryNamesFailed(), { wrapper: wrap(services) })
      expect(result.current.failed).toBe(false)
      await act(async () => {
        await sharedMemoryNames(services).catch(() => undefined)
      })
      expect(result.current.failed).toBe(true)
      fail = false
      await act(() => result.current.retry())
      expect(memoryNames).toHaveBeenCalledTimes(2)
      expect(result.current.failed).toBe(false)
    })

    it('CONTROL: a listing that answers is never said to have failed, and a retry that fails again keeps it', async () => {
      const answering = fakeServices({ memoryNames: async () => ({ a: 'A' }) }).services
      const ok = renderHook(() => useMemoryNamesFailed(), { wrapper: wrap(answering) })
      await act(async () => {
        await sharedMemoryNames(answering)
      })
      expect(ok.result.current.failed).toBe(false)
      const failing = fakeServices({ memoryNames: async () => Promise.reject(new Error('no')) }).services
      const bad = renderHook(() => useMemoryNamesFailed(), { wrapper: wrap(failing) })
      await act(() => bad.result.current.retry())
      expect(bad.result.current.failed).toBe(true)
      await act(() => bad.result.current.retry())
      expect(bad.result.current.failed).toBe(true)
    })
  })
})
