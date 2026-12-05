import type { Agent } from '@credo-ts/core'

import { memoryGenericRecords } from '../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { taskDigestMultibase } from '@bifold/trust-tasks'

import { AgentActions, allowedBesideMemories, heldContexts } from '../actions'
import type { AccessEntry, AgentAccessPort } from '../carriage'
import { MEMORY_DELETE_TASK, MEMORY_LIST_TASK } from '../memories'
import { NOT_FINISHED_AFTER_MS, TEMPORARY_GRANT_MS } from '../pairing'
import { AgentConnectionStore } from '../store'
import { agentRecord, FIXTURE_NOW, vtaListedExpiry } from '../testing/fixtures'
import type { AgentConnection } from '../types'
import { KEYS_SIGN_DOCUMENT_TASK, type VdcSignPort } from '../vdc'

const EDU = 'keyring-memory-educat1on'
const HEALTH = 'keyring-memory-hea1thcar'
const OTHER = 'keyring-memory-0therpers'

/** The owner's VTA: one access list, the writes it was sent, and switches for the ways it can fail. */
class FakeVta implements AgentAccessPort {
  public entries = new Map<string, { entry: AccessEntry; deviceId?: string }>()
  public writes: Parameters<AgentAccessPort['narrowOrWidenCapabilities']>[0][] = []
  /**
   * `half`: as a real VTA client sends a change that both narrows and changes capabilities, in two writes, the
   * narrowing first (`agentAccessWrites`): the narrowing lands and the capability write is refused.
   * `ignoreCapabilities`: the contexts are written and the capability change is not.
   * `lost`: the write lands whole and its answer is lost. `dropped`: the write is refused and nothing lands, while the
   * entry can still be listed.
   */
  public mode: 'ok' | 'ignore' | 'refuse' | 'partial' | 'half' | 'ignoreCapabilities' | 'lost' | 'dropped' = 'ok'
  public grantApplication = async () => undefined
  public put(subject: string, contexts: string[], extra: Partial<AccessEntry> = {}, deviceId?: string) {
    // As a VTA lists it: an expiry in whole seconds.
    const listed = extra.expiresAt ? { ...extra, expiresAt: vtaListedExpiry(extra.expiresAt) } : extra
    this.entries.set(subject, {
      entry: { subject, role: 'application', act: { stated: 'contexts', contexts }, ...listed },
      deviceId,
    })
  }
  public async findAgentEntries(query: { deviceId?: string; subject?: string }) {
    if (this.mode === 'refuse') throw new Error('unreachable')
    const matches = [...this.entries.values()].filter(
      (e) => (query.deviceId && e.deviceId === query.deviceId) || e.entry.subject === query.subject
    )
    return { complete: this.mode !== 'partial', matches: JSON.parse(JSON.stringify(matches)) }
  }
  public async narrowOrWidenCapabilities(change: Parameters<AgentAccessPort['narrowOrWidenCapabilities']>[0]) {
    if (this.mode === 'refuse' || this.mode === 'dropped') throw new Error('refused')
    this.writes.push(change)
    if (this.mode === 'ignore') return undefined
    const held = this.entries.get(change.subject)
    if (!held) throw new Error('notFound')
    if (change.act) held.entry.act = { stated: 'contexts', contexts: [...change.act.to] }
    if (change.capabilities && this.mode === 'half') throw new Error('refused')
    if (change.capabilities && this.mode !== 'ignoreCapabilities')
      held.entry.capabilityScope = { stated: 'listed', capabilities: [...change.capabilities] }
    if (change.expiresAt) held.entry.expiresAt = vtaListedExpiry(change.expiresAt)
    if (this.mode === 'lost') throw new Error('no answer')
    return undefined
  }
}

function setup(record: AgentConnection = agentRecord(), now = FIXTURE_NOW) {
  const genericRecords = memoryGenericRecords()
  const connections = new AgentConnectionStore({ genericRecords } as unknown as Agent)
  const vta = new FakeVta()
  const signed: Record<string, unknown>[] = []
  const vdcSign: VdcSignPort = {
    async task(type, payload) {
      expect(type).toBe(KEYS_SIGN_DOCUMENT_TASK)
      if (vta.mode === 'refuse') throw new Error('unreachable')
      signed.push(payload)
      const document = payload.document as Record<string, unknown>
      const proof = { type: 'DataIntegrityProof', cryptosuite: 'eddsa-jcs-2022', verificationMethod: payload.keyId }
      return { keyId: payload.keyId, signerDid: document.issuer, document: { ...document, proof }, proof }
    },
  }
  const clock = { now }
  const revoked: string[] = []
  const revokedRecords: AgentConnection[] = []
  let revokeAnswer: { gone: boolean } = { gone: true }
  const ports = {
    clock: () => clock.now,
    access: vta,
    connections,
    vdcSign,
    revokeEntry: async (r: AgentConnection) => {
      revoked.push(r.agentDid)
      revokedRecords.push(r)
      if (revokeAnswer.gone) vta.entries.delete(r.agentDid)
      return revokeAnswer
    },
  }
  const actions = new AgentActions(ports)
  return {
    actions,
    vta,
    connections,
    signed,
    clock,
    revoked,
    revokedRecords,
    ports,
    answerRevoke: (a: { gone: boolean }) => (revokeAnswer = a),
    ready: async () => {
      await connections.put(record)
      vta.put(record.agentDid, [...record.contexts], { expiresAt: record.expiresAt }, record.deviceId)
    },
  }
}

describe('Change memories (§3.15 item 4)', () => {
  it('widen: the entry is written from what it holds, read back, and the record follows', async () => {
    const t = setup()
    await t.ready()
    expect(await t.actions.widen(agentRecord().id, OTHER)).toEqual({ ok: true })
    expect(t.vta.writes).toEqual([
      { subject: agentRecord().agentDid, act: { from: [EDU, HEALTH], to: [EDU, HEALTH, OTHER] } },
    ])
    expect(await t.connections.get(agentRecord().id)).toMatchObject({
      memoryContexts: [EDU, HEALTH, OTHER],
      contexts: [EDU, HEALTH, OTHER],
    })
  })

  describe('an agent connected with no memory: its own context, and memory-read alone', () => {
    const OWN = 'keyring-agent-aaaaaaaaaa'
    const noMemory = agentRecord({ contexts: [OWN], memoryContexts: [], capabilities: ['memory-read'] })
    /** The record, and the entry as the VTA lists it, with the capabilities given. */
    const withEntry = async (capabilities: string[] | undefined, record = noMemory) => {
      const t = setup(record)
      await t.ready()
      t.vta.put(
        record.agentDid,
        [...record.contexts],
        {
          expiresAt: record.expiresAt,
          ...(capabilities ? { capabilityScope: { stated: 'listed', capabilities } } : {}),
        },
        record.deviceId
      )
      return t
    }

    it('its first memory gives it exactly memory-write, in the same write, and the record follows', async () => {
      const t = await withEntry(['memory-read'])
      expect(await t.actions.widen(noMemory.id, OTHER)).toEqual({ ok: true })
      expect(t.vta.writes).toEqual([
        {
          subject: noMemory.agentDid,
          act: { from: [OWN], to: [OWN, OTHER] },
          capabilities: ['memory-read', 'memory-write'],
        },
      ])
      expect(await t.connections.get(noMemory.id)).toMatchObject({
        memoryContexts: [OTHER],
        capabilities: ['memory-read', 'memory-write'],
      })
    })

    it('nothing but memory-write is added: a capability it already holds stays, and none other appears', async () => {
      const t = await withEntry(['memory-read', 'room-present'])
      await t.actions.widen(noMemory.id, OTHER)
      expect(t.vta.writes[0].capabilities).toEqual(['memory-read', 'room-present', 'memory-write'])
    })

    it('taking its last memory away takes memory-write back, and leaves it on its own context', async () => {
      const t = await withEntry(['memory-read'])
      await t.actions.widen(noMemory.id, OTHER)
      expect(await t.actions.narrow(noMemory.id, OTHER)).toEqual({ ok: true })
      expect(t.vta.writes[1]).toEqual({
        subject: noMemory.agentDid,
        act: { from: [OWN, OTHER], to: [OWN] },
        capabilities: ['memory-read'],
      })
      expect(await t.connections.get(noMemory.id)).toMatchObject({ memoryContexts: [], capabilities: ['memory-read'] })
    })

    it('CONTROL: with two memories, taking one away leaves memory-write', async () => {
      const t = await withEntry(['memory-read'])
      await t.actions.widen(noMemory.id, OTHER)
      await t.actions.widen(noMemory.id, EDU)
      expect(await t.actions.narrow(noMemory.id, OTHER)).toEqual({ ok: true })
      expect(t.vta.writes[2]).toEqual({ subject: noMemory.agentDid, act: { from: [OWN, OTHER, EDU], to: [OWN, EDU] } })
      expect(await t.connections.get(noMemory.id)).toMatchObject({ capabilities: ['memory-read', 'memory-write'] })
    })

    // The take-back is two writes on a real VTA, the narrowing first. If the first lands and the second does not, the
    // answer says so apart from a change that did not land: the memory is gone at the VTA and the record says so, with
    // the capabilities the entry still lists, so the record never says less than the entry holds. The take-back is
    // then finished by the next change of the agent's memories and by the reconcile.
    it('a take-back whose capability write failed answers capabilitiesNotApplied, and the record follows the entry', async () => {
      const t = await withEntry(['memory-read'])
      await t.actions.widen(noMemory.id, OTHER)
      t.vta.mode = 'half'
      expect(await t.actions.narrow(noMemory.id, OTHER)).toEqual({ ok: false, code: 'capabilitiesNotApplied' })
      // The narrowing landed, the capability did not, and the record takes both as the VTA lists them.
      expect(t.vta.entries.get(noMemory.agentDid)?.entry).toMatchObject({
        act: { stated: 'contexts', contexts: [OWN] },
        capabilityScope: { stated: 'listed', capabilities: ['memory-read', 'memory-write'] },
      })
      expect(await t.connections.get(noMemory.id)).toMatchObject({
        memoryContexts: [],
        contexts: [OWN],
        capabilities: ['memory-read', 'memory-write'],
      })
      t.vta.mode = 'ok'
      t.vta.writes = []
      // The same change asked again finishes it: the contexts need no write; the capability does, and it alone is sent.
      expect(await t.actions.narrow(noMemory.id, OTHER)).toEqual({ ok: true })
      expect(t.vta.writes).toEqual([{ subject: noMemory.agentDid, capabilities: ['memory-read'] }])
      expect(t.vta.entries.get(noMemory.agentDid)?.entry.capabilityScope).toEqual({
        stated: 'listed',
        capabilities: ['memory-read'],
      })
      expect(await t.connections.get(noMemory.id)).toMatchObject({ memoryContexts: [], capabilities: ['memory-read'] })
    })

    it('the reconcile finishes a take-back left in part, and sends nothing once it is done', async () => {
      const t = await withEntry(['memory-read'])
      await t.actions.widen(noMemory.id, OTHER)
      t.vta.mode = 'half'
      await t.actions.narrow(noMemory.id, OTHER)
      t.vta.mode = 'ok'
      t.vta.writes = []
      expect(await t.actions.finishTakeBacks()).toEqual([noMemory.id])
      expect(t.vta.writes).toEqual([{ subject: noMemory.agentDid, capabilities: ['memory-read'] }])
      expect(await t.connections.get(noMemory.id)).toMatchObject({ memoryContexts: [], capabilities: ['memory-read'] })
      t.vta.writes = []
      expect(await t.actions.finishTakeBacks()).toEqual([])
      expect(t.vta.writes).toEqual([])
    })

    it.each([
      ['an agent with a memory', { memoryContexts: [OTHER], contexts: [OWN, OTHER] }],
      ['an agent recorded read-only', { capabilities: ['memory-read'] }],
      ['an agent whose record lists no memory-read', { capabilities: ['memory-write'] }],
      ['an agent still pairing', { state: 'pairing' as const }],
    ])('CONTROL: the reconcile takes nothing back from %s', async (_what, over) => {
      const record = agentRecord({ ...noMemory, capabilities: ['memory-read', 'memory-write'], ...over })
      const t = await withEntry(['memory-read', 'memory-write'], record)
      expect(await t.actions.finishTakeBacks()).toEqual([])
      expect(t.vta.writes).toEqual([])
    })

    it('a change whose answer was lost and that landed whole is ok, and recorded', async () => {
      const t = await withEntry(['memory-read'])
      t.vta.mode = 'lost'
      expect(await t.actions.widen(noMemory.id, OTHER)).toEqual({ ok: true })
      expect(await t.connections.get(noMemory.id)).toMatchObject({
        memoryContexts: [OTHER],
        capabilities: ['memory-read', 'memory-write'],
      })
    })

    it('CONTROL: a change refused with nothing landed is unreachable, and the record is unchanged', async () => {
      const t = await withEntry(['memory-read'])
      const before = await t.connections.get(noMemory.id)
      t.vta.mode = 'dropped'
      expect(await t.actions.widen(noMemory.id, OTHER)).toEqual({ ok: false, code: 'unreachable' })
      expect(await t.connections.get(noMemory.id)).toEqual(before)
    })

    it('CONTROL: a retry with nothing left to do sends nothing and still answers ok', async () => {
      const t = await withEntry(['memory-read'])
      await t.actions.widen(noMemory.id, OTHER)
      await t.actions.narrow(noMemory.id, OTHER)
      t.vta.writes = []
      // The record is put back as if its write had been lost, so the same change is asked again.
      await t.connections.update(noMemory.id, (r) => ({ ...r, memoryContexts: [OTHER] }))
      expect(await t.actions.narrow(noMemory.id, OTHER)).toEqual({ ok: true })
      expect(t.vta.writes).toEqual([])
      expect(await t.connections.get(noMemory.id)).toMatchObject({ memoryContexts: [], capabilities: ['memory-read'] })
    })

    it.each([
      ['giving the first memory', 'widen' as const, ['memory-read'], [OTHER]],
      ['taking the last memory away', 'narrow' as const, ['memory-read', 'memory-write'], []],
    ])(
      'a capability change the entry read back does not show is told apart from the memories: %s',
      async (_what, change, before, memories) => {
        const t = await withEntry(['memory-read'])
        if (change === 'narrow') await t.actions.widen(noMemory.id, OTHER)
        t.vta.mode = 'ignoreCapabilities'
        expect(await t.actions[change](noMemory.id, OTHER)).toEqual({ ok: false, code: 'capabilitiesNotApplied' })
        expect(t.vta.entries.get(noMemory.agentDid)?.entry.capabilityScope).toEqual({
          stated: 'listed',
          capabilities: before,
        })
        // The memory shown is the one the VTA applies; the capabilities recorded are the ones it lists.
        expect(await t.connections.get(noMemory.id)).toMatchObject({ memoryContexts: memories, capabilities: before })
      }
    )

    it('a change that landed on an earlier try is recorded as the VTA lists it now', async () => {
      const t = await withEntry(['memory-read'])
      await t.actions.widen(noMemory.id, OTHER)
      // The first memory's write landed and its record was lost: the phone still records no memory, read-only.
      await t.connections.update(noMemory.id, (r) => ({
        ...r,
        memoryContexts: [],
        contexts: [OWN],
        capabilities: ['memory-read'],
      }))
      t.vta.writes = []
      expect(await t.actions.widen(noMemory.id, OTHER)).toEqual({ ok: true })
      expect(t.vta.writes).toEqual([])
      expect(await t.connections.get(noMemory.id)).toMatchObject({
        memoryContexts: [OTHER],
        capabilities: ['memory-read', 'memory-write'],
      })
    })

    // The give is for an agent this phone records with no memory, and for no other entry that happens to list
    // memory-read alone (another administrator narrowed it: that is drift, shown elsewhere, not widened here).
    it('CONTROL: an agent that already has a memory, on an entry narrowed to memory-read, is not given memory-write', async () => {
      const withOne = agentRecord({ contexts: [OWN, EDU], memoryContexts: [EDU], capabilities: ['memory-read'] })
      const t = await withEntry(['memory-read'], withOne)
      expect(await t.actions.widen(withOne.id, OTHER)).toEqual({ ok: true })
      expect(t.vta.writes).toEqual([{ subject: withOne.agentDid, act: { from: [OWN, EDU], to: [OWN, EDU, OTHER] } }])
      expect(await t.connections.get(withOne.id)).toMatchObject({ capabilities: ['memory-read'] })
    })

    describe("its own context, once its last memory is gone (Alberto's third follow-up)", () => {
      /** The owner's VTA's memories: items by context and key, two to a page, and every call in order. */
      const memoryStore = () => {
        const items = new Map<string, Map<string, { deleted?: true }>>()
        const calls: { type: string; payload: Record<string, unknown> }[] = []
        const fails = { list: false, delete: false }
        const task = async (type: string, payload: Record<string, unknown>): Promise<unknown> => {
          calls.push({ type, payload })
          const contextId = payload.contextId as string
          const held = items.get(contextId) ?? new Map<string, { deleted?: true }>()
          if (type === MEMORY_LIST_TASK) {
            if (fails.list) throw new Error('unreachable')
            expect(payload.includeValues).toBe(false)
            const all = [...held.entries()].map(([key, v]) => ({ contextId, key, ...v }))
            const start = payload.cursor ? Number(payload.cursor) : 0
            const next = start + 2 < all.length ? String(start + 2) : undefined
            return { items: all.slice(start, start + 2), ...(next ? { nextCursor: next } : {}) }
          }
          if (type === MEMORY_DELETE_TASK) {
            if (fails.delete) throw new Error('refused')
            const key = payload.key as string
            const existed = !!held.get(key) && !held.get(key)?.deleted
            held.set(key, { deleted: true })
            items.set(contextId, held)
            return { existed }
          }
          throw new Error(`unexpected task ${type}`)
        }
        const fill = (contextId: string, keys: string[]) =>
          items.set(contextId, new Map(keys.map((k) => [k, {}] as [string, { deleted?: true }])))
        const live = (contextId: string) =>
          [...(items.get(contextId) ?? new Map<string, { deleted?: true }>()).entries()]
            .filter(([, v]) => !v.deleted)
            .map(([k]) => k)
        const deletes = () => calls.filter((c) => c.type === MEMORY_DELETE_TASK)
        return { task, fill, live, calls, deletes, fails }
      }

      /** An agent connected with no memory that was given one and wrote into its own context while it had it. */
      const given = async (capabilities: string[] | null = ['memory-read'], withPort = true) => {
        const t = await withEntry(capabilities ?? undefined)
        const memory = memoryStore()
        const actions = new AgentActions({ ...t.ports, ...(withPort ? { memoryTask: memory.task } : {}) })
        await actions.widen(noMemory.id, OTHER)
        memory.fill(OWN, ['a', 'b', 'c'])
        memory.fill(OTHER, ['kept'])
        memory.calls.length = 0
        return { ...t, actions, memory }
      }

      it('taking its last memory away clears its own context, listed in full before any delete', async () => {
        const t = await given()
        expect(await t.actions.narrow(noMemory.id, OTHER)).toEqual({ ok: true })
        expect(t.memory.live(OWN)).toEqual([])
        // Two pages listed first, then one delete per item: no delete moves the listing's cursor.
        expect(t.memory.calls.map((c) => c.type)).toEqual([
          MEMORY_LIST_TASK,
          MEMORY_LIST_TASK,
          MEMORY_DELETE_TASK,
          MEMORY_DELETE_TASK,
          MEMORY_DELETE_TASK,
        ])
        // Only the agent's own context: the memory it no longer holds keeps what is in it.
        expect(t.memory.deletes().every((c) => c.payload.contextId === OWN)).toBe(true)
        expect(t.memory.live(OTHER)).toEqual(['kept'])
        expect((await t.connections.get(noMemory.id))?.clearOwnContext).toBeUndefined()
      })

      it('an item already deleted (a tombstone) is not deleted again', async () => {
        const t = await given()
        await t.actions.clearOwnContext(noMemory.id)
        t.memory.fill(OWN, ['a'])
        await t.memory.task(MEMORY_DELETE_TASK, { contextId: OWN, key: 'a' })
        t.memory.calls.length = 0
        await t.actions.narrow(noMemory.id, OTHER)
        expect(t.memory.deletes()).toEqual([])
      })

      it('CONTROL: with two memories, taking one away clears nothing and leaves no flag', async () => {
        const t = await given()
        await t.actions.widen(noMemory.id, EDU)
        expect(await t.actions.narrow(noMemory.id, OTHER)).toEqual({ ok: true })
        expect(t.memory.deletes()).toEqual([])
        expect(t.memory.live(OWN)).toEqual(['a', 'b', 'c'])
        expect((await t.connections.get(noMemory.id))?.clearOwnContext).toBeUndefined()
      })

      it('never while the VTA lists memory-write: a take-back left in part keeps it due, and the reconcile ends both', async () => {
        const t = await given()
        t.vta.mode = 'half'
        expect(await t.actions.narrow(noMemory.id, OTHER)).toEqual({ ok: false, code: 'capabilitiesNotApplied' })
        expect(t.memory.calls).toEqual([])
        expect(await t.connections.get(noMemory.id)).toMatchObject({ clearOwnContext: true })
        t.vta.mode = 'ok'
        expect(await t.actions.finishTakeBacks()).toEqual([noMemory.id])
        expect(t.vta.entries.get(noMemory.agentDid)?.entry.capabilityScope).toEqual({
          stated: 'listed',
          capabilities: ['memory-read'],
        })
        expect(t.memory.live(OWN)).toEqual([])
        expect((await t.connections.get(noMemory.id))?.clearOwnContext).toBeUndefined()
        t.memory.calls.length = 0
        expect(await t.actions.finishTakeBacks()).toEqual([])
        expect(t.memory.calls).toEqual([])
      })

      it.each([
        ['a listing that fails', 'list' as const],
        ['a delete that fails', 'delete' as const],
      ])(
        "%s keeps the flag, the owner's answer is unchanged, and the reconcile finishes it",
        async (_what, failing) => {
          const t = await given()
          t.memory.fails[failing] = true
          expect(await t.actions.narrow(noMemory.id, OTHER)).toEqual({ ok: true })
          expect(t.memory.live(OWN)).toEqual(['a', 'b', 'c'])
          expect(await t.connections.get(noMemory.id)).toMatchObject({ memoryContexts: [], clearOwnContext: true })
          t.memory.fails[failing] = false
          expect(await t.actions.finishTakeBacks()).toEqual([noMemory.id])
          expect(t.memory.live(OWN)).toEqual([])
          expect((await t.connections.get(noMemory.id))?.clearOwnContext).toBeUndefined()
        }
      )

      it('CONTROL: an entry that does not state its capabilities is not cleared', async () => {
        const t = await given(null)
        expect(await t.actions.narrow(noMemory.id, OTHER)).toEqual({ ok: true })
        expect(t.memory.calls).toEqual([])
        expect(await t.actions.clearOwnContext(noMemory.id)).toBe('notYet')
        expect(t.memory.live(OWN)).toEqual(['a', 'b', 'c'])
      })

      it('an entry past its own expiry is cleared even while it lists memory-write', async () => {
        const t = await given()
        t.vta.mode = 'half'
        await t.actions.narrow(noMemory.id, OTHER)
        t.vta.mode = 'ok'
        t.clock.now = Date.parse(noMemory.expiresAt as string) + 1000
        expect(await t.actions.clearOwnContext(noMemory.id)).toBe('cleared')
        expect(t.memory.live(OWN)).toEqual([])
      })

      it('a memory given back before the clear drops the flag and clears nothing', async () => {
        const t = await given()
        t.memory.fails.list = true
        await t.actions.narrow(noMemory.id, OTHER)
        t.memory.fails.list = false
        await t.actions.widen(noMemory.id, EDU)
        expect(t.memory.deletes()).toEqual([])
        expect((await t.connections.get(noMemory.id))?.clearOwnContext).toBeUndefined()
        expect(t.memory.live(OWN)).toEqual(['a', 'b', 'c'])
      })

      it('CONTROL: without the memory port the change is still ok, and the clear stays due', async () => {
        const t = await given(['memory-read'], false)
        expect(await t.actions.narrow(noMemory.id, OTHER)).toEqual({ ok: true })
        expect(await t.connections.get(noMemory.id)).toMatchObject({ clearOwnContext: true })
      })
    })

    // Any agent left with no memory loses memory-write, one connected with a memory included, when its entry keeps
    // another context (a room's persona context here). It only narrows.
    it('an agent connected with a memory that keeps a room context loses memory-write with its last memory', async () => {
      const PERSONA = 'keyring-persona-ctx'
      const inRoom = agentRecord({
        contexts: [EDU, PERSONA],
        memoryContexts: [EDU],
        capabilities: ['memory-read', 'memory-write', 'room-present'],
      })
      const t = await withEntry(['memory-read', 'memory-write', 'room-present'], inRoom)
      expect(await t.actions.narrow(inRoom.id, EDU)).toEqual({ ok: true })
      expect(t.vta.writes).toEqual([
        {
          subject: inRoom.agentDid,
          act: { from: [EDU, PERSONA], to: [PERSONA] },
          capabilities: ['memory-read', 'room-present'],
        },
      ])
      expect(await t.connections.get(inRoom.id)).toMatchObject({
        memoryContexts: [],
        capabilities: ['memory-read', 'room-present'],
      })
    })

    it.each([
      ['an entry that already reads and writes', ['memory-read', 'memory-write']],
      ['an entry that lists no memory-read', ['room-present']],
      ['an entry whose listing does not state its capabilities', undefined],
    ])('CONTROL: %s is given a memory with no capability change', async (_what, capabilities) => {
      const t = await withEntry(capabilities)
      expect(await t.actions.widen(noMemory.id, OTHER)).toEqual({ ok: true })
      expect(t.vta.writes).toEqual([{ subject: noMemory.agentDid, act: { from: [OWN], to: [OWN, OTHER] } }])
    })
  })

  it('narrow: one memory leaves the entry and the record', async () => {
    const t = setup()
    await t.ready()
    expect(await t.actions.narrow(agentRecord().id, HEALTH)).toEqual({ ok: true })
    expect(t.vta.writes).toEqual([{ subject: agentRecord().agentDid, act: { from: [EDU, HEALTH], to: [EDU] } }])
    expect(await t.connections.get(agentRecord().id)).toMatchObject({ memoryContexts: [EDU], contexts: [EDU] })
  })

  it('computes from the entry as the VTA holds it now, not from the record', async () => {
    const t = setup()
    await t.ready()
    t.vta.put(agentRecord().agentDid, [EDU], {}, agentRecord().deviceId) // another administrator narrowed it
    expect(await t.actions.widen(agentRecord().id, OTHER)).toEqual({ ok: true })
    expect(t.vta.writes[0].act).toEqual({ from: [EDU], to: [EDU, OTHER] })
  })

  it('a write the entry read back does not show is notApplied, and the record is unchanged', async () => {
    const t = setup()
    await t.ready()
    t.vta.mode = 'ignore'
    expect(await t.actions.widen(agentRecord().id, OTHER)).toEqual({ ok: false, code: 'notApplied' })
    expect((await t.connections.get(agentRecord().id))?.memoryContexts).toEqual([EDU, HEALTH])
    // control: the same widening, applied, is ok
    t.vta.mode = 'ok'
    expect(await t.actions.widen(agentRecord().id, OTHER)).toEqual({ ok: true })
  })

  it('the last memory cannot be narrowed away: an entry names at least one context', async () => {
    const t = setup(agentRecord({ contexts: [EDU], memoryContexts: [EDU] }))
    await t.ready()
    expect(await t.actions.narrow(agentRecord().id, EDU)).toEqual({ ok: false, code: 'lastMemory' })
    expect(t.vta.writes).toEqual([])
  })

  it('unreachable, not listed, no record, and an ended agent are each said, and nothing is written', async () => {
    const t = setup()
    await t.ready()
    t.vta.mode = 'refuse'
    expect(await t.actions.widen(agentRecord().id, OTHER)).toEqual({ ok: false, code: 'unreachable' })
    t.vta.mode = 'ok'
    t.vta.entries.clear()
    expect(await t.actions.widen(agentRecord().id, OTHER)).toEqual({ ok: false, code: 'notListed' })
    expect(await t.actions.widen('did:key:z6MkNoSuchAgent', OTHER)).toEqual({ ok: false, code: 'noRecord' })
    t.clock.now = FIXTURE_NOW + 3 * 60 * 60 * 1000 // past the fixture's expiry
    expect(await t.actions.widen(agentRecord().id, OTHER)).toEqual({ ok: false, code: 'notOffered' })
    expect(t.vta.writes).toEqual([])
  })

  it('finds the entry by the current key after a rotation (§3.9): the record keeps its first key as id', async () => {
    const rotated = agentRecord({ agentDid: 'did:key:z6MkRotatedKey', keyChanged: true })
    const t = setup(rotated)
    await t.ready()
    expect(await t.actions.narrow(rotated.id, HEALTH)).toEqual({ ok: true })
    expect(t.vta.writes[0].subject).toBe('did:key:z6MkRotatedKey')
  })
})

describe('Restore (§3.15 item 5)', () => {
  it('narrows a drifted entry back to the bound set, and leaves a lost memory to a widening', async () => {
    const t = setup()
    await t.ready()
    t.vta.put(agentRecord().agentDid, [EDU, OTHER], {}, agentRecord().deviceId) // HEALTH lost, OTHER added
    expect(await t.actions.restore(agentRecord().id)).toEqual({ ok: true })
    expect(t.vta.writes).toEqual([{ subject: agentRecord().agentDid, act: { from: [EDU, OTHER], to: [EDU] } }])
  })

  it("keeps the agent's own context and its rooms' persona contexts, which are not drift", async () => {
    const memoryless = agentRecord({ contexts: ['keyring-agent-own'], memoryContexts: [] })
    const t = setup(memoryless)
    await t.ready()
    t.vta.put(memoryless.agentDid, ['keyring-agent-own', 'room-persona', OTHER], {}, memoryless.deviceId)
    const actions = new AgentActions({ ...t.ports, roomContextsOf: () => ['room-persona'] })
    expect(await actions.restore(memoryless.id)).toEqual({ ok: true })
    expect(t.vta.writes[0].act).toEqual({
      from: ['keyring-agent-own', 'room-persona', OTHER],
      to: ['keyring-agent-own', 'room-persona'],
    })
    expect(allowedBesideMemories(memoryless, ['room-persona'])).toEqual(['keyring-agent-own', 'room-persona'])
  })

  it('no drift writes nothing', async () => {
    const t = setup()
    await t.ready()
    expect(await t.actions.restore(agentRecord().id)).toEqual({ ok: true })
    expect(t.vta.writes).toEqual([])
  })
})

describe('Try again on a pending memory (§7.5)', () => {
  it('adds the pending memory still chosen, and never one the owner removed since', async () => {
    const record = agentRecord({ contexts: [EDU, HEALTH], memoryContexts: [EDU], pendingContexts: [HEALTH, OTHER] })
    const t = setup(record)
    await t.connections.put(record)
    t.vta.put(record.agentDid, [EDU], {}, record.deviceId)
    expect(await t.actions.retryPending(record.id)).toEqual({ ok: true })
    // HEALTH was removed from the choice (not in memoryContexts) and OTHER too: neither is added
    expect(t.vta.writes).toEqual([])
    expect((await t.connections.get(record.id))?.pendingContexts).toEqual([])
  })

  it('a pending memory still chosen is added', async () => {
    const record = agentRecord({ memoryContexts: [EDU, HEALTH], pendingContexts: [HEALTH] })
    const t = setup(record)
    await t.connections.put(record)
    t.vta.put(record.agentDid, [EDU], {}, record.deviceId)
    expect(await t.actions.retryPending(record.id)).toEqual({ ok: true })
    expect(t.vta.writes[0].act).toEqual({ from: [EDU], to: [EDU, HEALTH] })
    expect((await t.connections.get(record.id))?.pendingContexts).toEqual([])
  })
})

describe('Extend (§7.7)', () => {
  it('sets the entry 4 hours ahead, reads it back, then issues and stores a new VDC ending then', async () => {
    const t = setup()
    await t.ready()
    expect(await t.actions.extend(agentRecord().id)).toEqual({ ok: true })
    const at = new Date(FIXTURE_NOW + TEMPORARY_GRANT_MS).toISOString()
    expect(t.vta.writes).toEqual([{ subject: agentRecord().agentDid, expiresAt: at }])
    const record = await t.connections.get(agentRecord().id)
    expect(record?.expiresAt).toBe(at)
    // the credential writes its times without milliseconds: the same instant
    expect(Date.parse((record?.vdcGrant as { validUntil: string }).validUntil)).toBe(Date.parse(at))
    expect(t.signed).toHaveLength(1)
  })

  // A VTA holds an expiry in whole seconds (the fake lists it so), and the read back is exact: an Extend asked at
  // any millisecond sends a whole second, never later than 4 hours from now, or the read back would never match.
  it.each([1, 499, 537, 999])('asked %i ms past a second, it sends a whole second and is applied', async (ms) => {
    const t = setup(agentRecord(), FIXTURE_NOW + ms)
    await t.ready()
    expect(await t.actions.extend(agentRecord().id)).toEqual({ ok: true })
    const sent = t.vta.writes[0].expiresAt as string
    expect(sent).toBe(new Date(FIXTURE_NOW + TEMPORARY_GRANT_MS).toISOString())
    expect(Date.parse(sent) % 1000).toBe(0)
    expect(Date.parse(sent)).toBeLessThanOrEqual(FIXTURE_NOW + ms + TEMPORARY_GRANT_MS)
    expect((await t.connections.get(agentRecord().id))?.expiresAt).toBe(sent)
  })

  it('a persistent agent and an expired one are not offered Extend', async () => {
    const persistent = setup(agentRecord({ grantType: 'persistent', expiresAt: undefined }))
    await persistent.ready()
    expect(await persistent.actions.extend(agentRecord().id)).toEqual({ ok: false, code: 'notOffered' })
    const expired = setup(agentRecord(), FIXTURE_NOW + 3 * 60 * 60 * 1000)
    await expired.ready()
    expect(await expired.actions.extend(agentRecord().id)).toEqual({ ok: false, code: 'notOffered' })
    expect([...persistent.vta.writes, ...expired.vta.writes]).toEqual([])
  })

  it('an extension the VTA did not apply is notApplied, and the record keeps its old expiry', async () => {
    const t = setup()
    await t.ready()
    t.vta.mode = 'ignore'
    expect(await t.actions.extend(agentRecord().id)).toEqual({ ok: false, code: 'notApplied' })
    expect((await t.connections.get(agentRecord().id))?.expiresAt).toBe(agentRecord().expiresAt)
    expect(t.signed).toEqual([])
  })

  it('the entry extended but the VDC not issued: the record has the new expiry and its old grant, and says vdc', async () => {
    const t = setup(agentRecord({ vdcGrant: { old: true } }))
    await t.ready()
    t.ports.vdcSign.task = async () => {
      throw new Error('unreachable')
    }
    expect(await t.actions.extend(agentRecord().id)).toEqual({ ok: false, code: 'vdc' })
    const record = await t.connections.get(agentRecord().id)
    expect(record?.expiresAt).toBe(new Date(FIXTURE_NOW + TEMPORARY_GRANT_MS).toISOString())
    expect(record?.vdcGrant).toEqual({ old: true })
  })
})

// GTZW-ARKP: Extend stored its new grant and nothing sent it, so the agent kept the one ending at the old time.
describe('Extend sends the new grant', () => {
  // IN-1230: Extend's answer does not wait on the carrier.
  it('answers before the send settles', async () => {
    const t = setup()
    await t.ready()
    const send = jest.fn(() => new Promise<never>(() => undefined))
    const actions = new AgentActions({ ...t.ports, sendVdcGrant: send })
    expect(await actions.extend(agentRecord().id)).toEqual({ ok: true })
    expect(send).toHaveBeenCalledTimes(1)
  })

  const OLD = { old: true }
  // The send, as the control would make it: the record's stored grant at that moment, by its digest.
  const sender = (t: ReturnType<typeof setup>, answer?: () => Promise<unknown>) => {
    const digests: string[] = []
    const send = jest.fn(async (id: string) => {
      const grant = (await t.connections.get(id))?.vdcGrant
      if (grant) digests.push(taskDigestMultibase(grant))
      return answer ? answer() : { result: 'sent' }
    })
    return { send, digests, actions: new AgentActions({ ...t.ports, sendVdcGrant: send }) }
  }

  it("once, after the new grant is stored: the send carries the new grant's digest", async () => {
    const t = setup(agentRecord({ vdcGrant: OLD }))
    await t.ready()
    const s = sender(t)
    expect(await s.actions.extend(agentRecord().id)).toEqual({ ok: true })
    // Started, not waited for (IN-1230): it runs once Extend has answered.
    await new Promise((r) => setTimeout(r, 0))
    const stored = (await t.connections.get(agentRecord().id))?.vdcGrant as Record<string, unknown>
    expect(s.send.mock.calls).toEqual([[agentRecord().id]])
    expect(s.digests).toEqual([taskDigestMultibase(stored)])
    expect(s.digests[0]).not.toBe(taskDigestMultibase(OLD))
  })

  it.each([
    ['throws', async () => Promise.reject(new Error('the carrier closed'))],
    ['is not taken', async () => ({ result: 'unreachable', reason: 'transport' })],
  ])('a send that %s: Extend is still ok, nothing is thrown, and the new grant stays stored', async (_what, answer) => {
    const t = setup(agentRecord({ vdcGrant: OLD }))
    await t.ready()
    const s = sender(t, answer)
    await expect(s.actions.extend(agentRecord().id)).resolves.toEqual({ ok: true })
    await new Promise((r) => setTimeout(r, 0))
    expect(s.send).toHaveBeenCalledTimes(1)
    const stored = (await t.connections.get(agentRecord().id))?.vdcGrant
    expect(stored).not.toEqual(OLD)
    expect(stored).toEqual(expect.objectContaining({ validUntil: expect.any(String) }))
  })

  it('CONTROL: an Extend that changes nothing sends nothing (not offered, not applied, or no new grant)', async () => {
    const persistent = setup(agentRecord({ grantType: 'persistent', expiresAt: undefined }))
    await persistent.ready()
    const p = sender(persistent)
    expect(await p.actions.extend(agentRecord().id)).toEqual({ ok: false, code: 'notOffered' })
    const ignored = setup()
    await ignored.ready()
    ignored.vta.mode = 'ignore'
    const i = sender(ignored)
    expect(await i.actions.extend(agentRecord().id)).toEqual({ ok: false, code: 'notApplied' })
    const unsigned = setup(agentRecord({ vdcGrant: OLD }))
    await unsigned.ready()
    unsigned.ports.vdcSign.task = async () => {
      throw new Error('unreachable')
    }
    const u = sender(unsigned)
    expect(await u.actions.extend(agentRecord().id)).toEqual({ ok: false, code: 'vdc' })
    expect([...p.send.mock.calls, ...i.send.mock.calls, ...u.send.mock.calls]).toEqual([])
  })

  it('with no send port, Extend is as before', async () => {
    const t = setup()
    await t.ready()
    expect(await t.actions.extend(agentRecord().id)).toEqual({ ok: true })
  })
})

describe('Extend under a key its pairing did not confirm', () => {
  it.each([
    ['marked changed', { keyChanged: true }],
    ['under another key than its first', { agentDid: 'did:key:z6MkRotatedKey' }],
  ])('%s: not offered, and nothing changes on the VTA or in the record', async (_what, over) => {
    const record = agentRecord({ ...over, vdcGrant: { old: true } })
    const t = setup(record)
    await t.ready()
    expect(await t.actions.extend(record.id)).toEqual({ ok: false, code: 'notOffered' })
    expect(t.vta.writes).toEqual([])
    expect(t.signed).toEqual([])
    expect(await t.connections.get(record.id)).toEqual(record)
  })

  it('CONTROL: under its confirmed key, the entry is extended and the record says so', async () => {
    const record = agentRecord({ vdcGrant: { old: true } })
    const t = setup(record)
    await t.ready()
    expect(await t.actions.extend(record.id)).toEqual({ ok: true })
    expect(t.vta.writes).toHaveLength(1)
    expect((await t.connections.get(record.id))?.expiresAt).not.toEqual(record.expiresAt)
  })
})

describe('Remove (§3.10, §7.7)', () => {
  const ENDED = FIXTURE_NOW + 3 * 60 * 60 * 1000

  // 12-05: one plugin on one computer keeps its device, and can keep its key, across pairings. What the VTA lists for
  // an ended row's device or key may be a newer, connected pairing's: Remove of a revoked or expired row is this
  // phone's record alone.
  it('an expired agent still listed: only the record is dropped; no VTA is asked and nothing is revoked', async () => {
    const t = setup(agentRecord(), ENDED)
    await t.ready()
    const asked = jest.spyOn(t.vta, 'findAgentEntries')
    expect(await t.actions.remove(agentRecord().id)).toEqual({ ok: true })
    expect(asked).not.toHaveBeenCalled()
    expect(t.revoked).toEqual([])
    expect(await t.connections.get(agentRecord().id)).toBeUndefined()
    expect(t.vta.entries.has(agentRecord().agentDid)).toBe(true)
  })

  describe('an old ended row and a newer connected agent from the same computer (same deviceId)', () => {
    const NEW_KEY = 'did:key:z6MkNewerPairing'
    const ended = {
      revoked: (agentDid: string) => ({ record: agentRecord({ agentDid, state: 'revoked' }), now: FIXTURE_NOW }),
      expired: (agentDid: string) => ({ record: agentRecord({ agentDid }), now: ENDED }),
      // 12-05: its entry went without a Revoke from this phone, and the reconcile marked it.
      accessEnded: (agentDid: string) => ({
        record: agentRecord({ agentDid, entryGoneAt: new Date(FIXTURE_NOW - 60_000).toISOString() }),
        now: FIXTURE_NOW,
      }),
    }
    for (const [status, make] of Object.entries(ended))
      for (const [keys, oldKey] of [
        ['another key', agentRecord().agentDid],
        ['the same key', NEW_KEY],
      ] as const)
        it(`Remove on the ${status} one (${keys}): it is gone, the newer one and its entry are untouched, no VTA call`, async () => {
          const { record: old, now } = make(oldKey)
          const newer = agentRecord({
            id: 'did:key:z6MkNewerId',
            agentDid: NEW_KEY,
            deviceId: old.deviceId,
            grantType: 'persistent',
            expiresAt: undefined,
          })
          const t = setup(old, now)
          await t.connections.put(old)
          await t.connections.put(newer)
          t.vta.put(NEW_KEY, [...newer.contexts], {}, newer.deviceId)
          const asked = jest.spyOn(t.vta, 'findAgentEntries')
          expect(await t.actions.remove(old.id)).toEqual({ ok: true })
          expect(await t.connections.get(old.id)).toBeUndefined()
          expect(asked).not.toHaveBeenCalled()
          expect(t.revoked).toEqual([])
          // Control: the newer agent is still connected, and its entry still listed.
          expect(await t.connections.get(newer.id)).toEqual(newer)
          expect((await t.vta.findAgentEntries({ deviceId: newer.deviceId })).matches).toHaveLength(1)
        })
  })

  it('no longer listed (the VTA swept it): the record is dropped, and nothing is revoked', async () => {
    const t = setup(agentRecord(), ENDED)
    await t.connections.put(agentRecord())
    expect(await t.actions.remove(agentRecord().id)).toEqual({ ok: true })
    expect(t.revoked).toEqual([])
    expect(await t.connections.get(agentRecord().id)).toBeUndefined()
  })

  it('until step 7.10 is here, a listed entry is not removed: revokeUnavailable, and the record stays', async () => {
    const t = setup(agentRecord({ state: 'notFinished' }))
    await t.ready()
    const { revokeEntry: _none, ...withoutRevoke } = t.ports
    expect(await new AgentActions(withoutRevoke).remove(agentRecord().id)).toEqual({
      ok: false,
      code: 'revokeUnavailable',
    })
    expect(await t.connections.get(agentRecord().id)).toBeDefined()
  })

  it('a revoke not confirmed, or a partial listing, keeps the record', async () => {
    const t = setup(agentRecord({ state: 'notFinished' }))
    await t.ready()
    t.answerRevoke({ gone: false })
    expect(await t.actions.remove(agentRecord().id)).toEqual({ ok: false, code: 'revokeNotConfirmed' })
    expect(await t.connections.get(agentRecord().id)).toBeDefined()
    // a partial listing that shows nothing is not "gone": it is treated as listed, so it goes through the revoke
    t.vta.entries.clear()
    t.vta.mode = 'partial'
    expect(await t.actions.remove(agentRecord().id)).toEqual({ ok: false, code: 'revokeNotConfirmed' })
    expect(await t.connections.get(agentRecord().id)).toBeDefined()
  })

  it('a connected agent is not removed here: that is Revoke', async () => {
    const t = setup()
    await t.ready()
    expect(await t.actions.remove(agentRecord().id)).toEqual({ ok: false, code: 'notOffered' })
    expect(t.revoked).toEqual([])
  })

  it('no deviceId and nothing listed by its key: it may have rotated, so the record is kept (goneUnproven)', async () => {
    const leftover = agentRecord({
      id: 'did:key:z6MkLeftover',
      agentDid: 'did:key:z6MkLeftover',
      deviceId: '',
      state: 'notFinished',
    })
    const t = setup(leftover)
    await t.connections.put(leftover)
    // the entry registered and rotated to another key: listed by key alone, it is not found
    t.vta.put('did:key:z6MkRotatedAway', ['keyring-agent-own'], {}, 'device-registered-later')
    expect(await t.actions.remove(leftover.id)).toEqual({ ok: false, code: 'goneUnproven' })
    expect(await t.connections.get(leftover.id)).toBeDefined()
    // 12-05: with its deviceId known too, the device is never asked (its entries may be a newer pairing's), so the
    // same empty listing by key still proves nothing; and the entry on the other key is left alone.
    const known = agentRecord({ ...leftover, deviceId: 'device-registered-later' })
    await t.connections.put(known)
    expect(await t.actions.remove(known.id)).toEqual({ ok: false, code: 'goneUnproven' })
    expect(t.revoked).toEqual([])
    expect(t.vta.entries.has('did:key:z6MkRotatedAway')).toBe(true)
  })

  it('an unfinished pairing is looked up and revoked by its own key only, never by its device', async () => {
    const record = agentRecord({ state: 'notFinished' })
    const t = setup(record)
    await t.ready()
    // Control: an entry under another key on the same device (a newer pairing from the same computer).
    t.vta.put('did:key:z6MkNewerPairing', ['keyring-agent-own'], {}, record.deviceId)
    const asked = jest.spyOn(t.vta, 'findAgentEntries')
    expect(await t.actions.remove(record.id)).toEqual({ ok: true })
    expect(asked.mock.calls).toEqual([[{ subject: record.agentDid }]])
    expect(t.revoked).toEqual([record.agentDid])
    // The revoke is given no device, so it goes by that one key (`revokeEntryPort`).
    expect(t.revokedRecords.map((r) => [r.agentDid, r.deviceId])).toEqual([[record.agentDid, '']])
    expect(await t.connections.get(record.id)).toBeUndefined()
    expect(t.vta.entries.has('did:key:z6MkNewerPairing')).toBe(true)
  })

  it("no deviceId: once its entry's recorded expiry has passed, it is gone under any key, and the record is dropped", async () => {
    const until = new Date(FIXTURE_NOW + 60 * 60 * 1000).toISOString()
    const leftover = agentRecord({
      id: 'did:key:z6MkLeftover',
      agentDid: 'did:key:z6MkLeftover',
      deviceId: '',
      state: 'notFinished',
      expiresAt: until,
    })
    const t = setup(leftover)
    await t.connections.put(leftover)
    // before the expiry: still unproven
    expect(await t.actions.remove(leftover.id)).toEqual({ ok: false, code: 'goneUnproven' })
    // after it: dropped, with nothing revoked
    t.clock.now = Date.parse(until)
    expect(await t.actions.remove(leftover.id)).toEqual({ ok: true })
    expect(t.revoked).toEqual([])
    expect(await t.connections.get(leftover.id)).toBeUndefined()
    // control: with no expiry recorded, it stays unproven however late
    const unrecorded = agentRecord({ ...leftover, expiresAt: undefined })
    await t.connections.put(unrecorded)
    t.clock.now = FIXTURE_NOW + 365 * 24 * 60 * 60 * 1000
    expect(await t.actions.remove(unrecorded.id)).toEqual({ ok: false, code: 'goneUnproven' })
  })

  it('a leftover with no deviceId is found by its subject', async () => {
    const leftover = agentRecord({
      id: 'did:key:z6MkLeftover',
      agentDid: 'did:key:z6MkLeftover',
      deviceId: '',
      state: 'notFinished',
    })
    const t = setup(leftover)
    await t.ready()
    expect(await t.actions.remove(leftover.id)).toEqual({ ok: true })
    expect(t.revoked).toEqual(['did:key:z6MkLeftover'])
  })
})

describe('a record of another VTA than the one linked now', () => {
  const ENDED = FIXTURE_NOW + 3 * 60 * 60 * 1000
  const OTHER = { vtaDid: 'did:webvh:vta.example:other' }
  const withSession = (t: ReturnType<typeof setup>, vtaDid: string | undefined) =>
    new AgentActions({ ...t.ports, vtaDid })

  it('Remove keeps an expired row of that record, and asks no VTA', async () => {
    const t = setup(agentRecord(), ENDED)
    await t.connections.put(agentRecord())
    const asked = jest.spyOn(t.vta, 'findAgentEntries')
    const actions = withSession(t, 'did:webvh:vta.example:owner-2')
    expect(await actions.remove(agentRecord().id)).toEqual({ ok: false, code: 'otherVta' })
    expect(asked).not.toHaveBeenCalled()
    expect(t.revoked).toEqual([])
    expect(await t.connections.get(agentRecord().id)).toEqual(agentRecord())
  })

  it('Remove drops a row already recorded as revoked without asking any VTA', async () => {
    const record = agentRecord({ state: 'revoked' })
    const t = setup(record)
    await t.connections.put(record)
    const asked = jest.spyOn(t.vta, 'findAgentEntries')
    expect(await withSession(t, 'did:webvh:vta.example:owner-2').remove(record.id)).toEqual({ ok: true })
    expect(asked).not.toHaveBeenCalled()
    expect(t.revoked).toEqual([])
    expect(await t.connections.get(record.id)).toBeUndefined()
  })

  it('Remove keeps a row that is still revoking', async () => {
    const record = agentRecord({ state: 'revoking' })
    const t = setup(record)
    await t.connections.put(record)
    expect((await withSession(t, 'did:webvh:vta.example:owner-2').remove(record.id)).ok).toBe(false)
    expect(await t.connections.get(record.id)).toBeDefined()
  })

  it('Extend, Restore, a memory change, a retry and the take-back ask nothing and write nothing', async () => {
    const record = agentRecord({ grantType: 'temporary', pendingContexts: ['ctx-p'], memoryContexts: [] })
    const t = setup(record)
    await t.connections.put(record)
    const asked = jest.spyOn(t.vta, 'findAgentEntries')
    const actions = withSession(t, 'did:webvh:vta.example:owner-2')
    for (const run of [
      () => actions.extend(record.id),
      () => actions.restore(record.id),
      () => actions.widen(record.id, 'ctx-new'),
      () => actions.narrow(record.id, 'ctx-new'),
      () => actions.retryPending(record.id),
    ]) {
      const done = await run()
      expect(done.ok).toBe(false)
    }
    expect(await actions.finishTakeBacks()).toEqual([])
    expect(asked).not.toHaveBeenCalled()
    expect(await t.connections.get(record.id)).toEqual(record)
  })

  it('clearing the own context of that record asks nothing, deletes nothing and keeps the flag', async () => {
    const record = agentRecord({ memoryContexts: [], clearOwnContext: true })
    const t = setup(record)
    await t.connections.put(record)
    const asked = jest.spyOn(t.vta, 'findAgentEntries')
    const memoryTask = jest.fn(async () => ({}))
    const actions = new AgentActions({ ...t.ports, memoryTask, vtaDid: 'did:webvh:vta.example:owner-2' })
    expect(await actions.clearOwnContext(record.id)).toBe('notYet')
    expect(asked).not.toHaveBeenCalled()
    expect(memoryTask).not.toHaveBeenCalled()
    expect(await t.connections.get(record.id)).toEqual(record)
  })

  it('Remove keeps an unfinished row of that record, and does not end its pairing', async () => {
    const record = agentRecord({
      state: 'notFinished',
      createdAt: new Date(FIXTURE_NOW - NOT_FINISHED_AFTER_MS).toISOString(),
    })
    const t = setup(record, ENDED)
    await t.connections.put(record)
    const ended = jest.fn()
    const actions = new AgentActions({
      ...t.ports,
      vtaDid: 'did:webvh:vta.example:owner-2',
      pairings: { decide: ended } as never,
    })
    expect(await actions.remove(record.id)).toEqual({ ok: false, code: 'otherVta' })
    expect(ended).not.toHaveBeenCalled()
    expect(await t.connections.get(record.id)).toBeDefined()
  })

  it('the cleanup of unfinished pairings leaves it', async () => {
    const old = agentRecord({
      state: 'notFinished',
      createdAt: new Date(FIXTURE_NOW - NOT_FINISHED_AFTER_MS).toISOString(),
      ...OTHER,
    })
    const t = setup(old)
    await t.connections.put(old)
    expect(await withSession(t, 'did:webvh:vta.example:owner').sweepNotFinished()).toEqual([])
    expect(await t.connections.get(old.id)).toBeDefined()
  })

  it('a record of the linked VTA is removed as before, and so is one with no vtaDid', async () => {
    const t = setup(agentRecord(), ENDED)
    await t.connections.put(agentRecord())
    expect(await withSession(t, agentRecord().vtaDid).remove(agentRecord().id)).toEqual({ ok: true })
    const { vtaDid: _none, ...older } = agentRecord({ id: 'did:key:z6MkOlder', agentDid: 'did:key:z6MkOlder' })
    await t.connections.put(older as AgentConnection)
    expect(await withSession(t, 'did:webvh:vta.example:owner-2').remove('did:key:z6MkOlder')).toEqual({ ok: true })
  })
})

describe('Remove of an unfinished pairing whose key a connected agent holds (12-05)', () => {
  const SHARED = 'did:key:z6MkSharedKey'
  const unfinished = agentRecord({
    id: 'did:key:z6MkUnfinished',
    agentDid: SHARED,
    deviceId: '',
    state: 'notFinished',
    createdAt: new Date(FIXTURE_NOW - NOT_FINISHED_AFTER_MS).toISOString(),
  })
  const connected = (over: Partial<AgentConnection> = {}) =>
    agentRecord({ id: 'did:key:z6MkConnectedFirst', agentDid: SHARED, deviceId: 'dev-shared', ...over })

  /** The unfinished row and another record, and the entry under the shared key, listed as the connected agent's. */
  const withOther = async (other: AgentConnection | undefined) => {
    const t = setup(unfinished)
    await t.connections.put(unfinished)
    if (other) await t.connections.put(other)
    t.vta.put(SHARED, ['keyring-agent-own'], {}, 'dev-shared')
    return t
  }

  for (const [how, other] of [
    ['as its current key', connected()],
    ['as its first key (the record id), after a rotation', connected({ id: SHARED, agentDid: 'did:key:z6MkRotated' })],
    ['persistent', connected({ grantType: 'persistent', expiresAt: undefined })],
  ] as const)
    it(`a connected record holds the key ${how}: only the unfinished row goes, and nothing is revoked`, async () => {
      const t = await withOther(other)
      expect(await t.actions.remove(unfinished.id)).toEqual({ ok: true })
      expect(await t.connections.get(unfinished.id)).toBeUndefined()
      expect(t.revoked).toEqual([])
      // The connected agent and its entry are untouched.
      expect(await t.connections.get(other.id)).toEqual(other)
      expect(t.vta.entries.has(SHARED)).toBe(true)
    })

  it('CONTROL: with no other record on that key, the entry is revoked as before', async () => {
    const t = await withOther(undefined)
    expect(await t.actions.remove(unfinished.id)).toEqual({ ok: true })
    expect(t.revoked).toEqual([SHARED])
    expect(await t.connections.get(unfinished.id)).toBeUndefined()
  })

  for (const [how, other] of [
    ['revoked', connected({ state: 'revoked' })],
    ['expired', connected({ state: 'expired', expiresAt: new Date(FIXTURE_NOW - 60_000).toISOString() })],
    ['access ended', connected({ entryGoneAt: new Date(FIXTURE_NOW - 60_000).toISOString() })],
    ['on another key', connected({ id: 'did:key:z6MkElse', agentDid: 'did:key:z6MkElse' })],
  ] as const)
    it(`CONTROL: another record on that key that is ${how} does not stop the revoke`, async () => {
      const t = await withOther(other)
      expect(await t.actions.remove(unfinished.id)).toEqual({ ok: true })
      expect(t.revoked).toEqual([SHARED])
    })

  it('the records cannot be read for the check: nothing is revoked, and the row stays', async () => {
    const t = await withOther(connected())
    let reads = 0
    jest.spyOn(t.connections, 'list').mockImplementation(async () => {
      reads += 1
      throw new Error('the store could not be read')
    })
    expect(await t.actions.remove(unfinished.id)).toEqual({ ok: false, code: 'revokeNotConfirmed' })
    expect(reads).toBe(1)
    expect(t.revoked).toEqual([])
    expect(t.vta.entries.has(SHARED)).toBe(true)
    // CONTROL: the same Remove with the records read drops the row, still with no revoke.
    jest.restoreAllMocks()
    expect(await t.actions.remove(unfinished.id)).toEqual({ ok: true })
    expect(await t.connections.get(unfinished.id)).toBeUndefined()
    expect(t.revoked).toEqual([])
  })

  it('nothing listed under the key: the records are not read, and the row is kept as before (goneUnproven)', async () => {
    const t = await withOther(connected())
    t.vta.entries.clear()
    const read = jest.spyOn(t.connections, 'list')
    // Its recorded expiry has not passed, so an empty listing by key alone proves nothing.
    expect(Date.parse(unfinished.expiresAt ?? '')).toBeGreaterThan(FIXTURE_NOW)
    expect(await t.actions.remove(unfinished.id)).toEqual({ ok: false, code: 'goneUnproven' })
    expect(read).not.toHaveBeenCalled()
    expect(t.revoked).toEqual([])
  })

  it('the sweep of unfinished pairings goes through the same Remove: no revoke of the connected key', async () => {
    const t = await withOther(connected())
    expect(await t.actions.sweepNotFinished()).toEqual([unfinished.id])
    expect(t.revoked).toEqual([])
    expect(t.vta.entries.has(SHARED)).toBe(true)
    // CONTROL: alone, the sweep revokes it.
    const alone = await withOther(undefined)
    expect(await alone.actions.sweepNotFinished()).toEqual([unfinished.id])
    expect(alone.revoked).toEqual([SHARED])
  })
})

describe('the sweep of unfinished pairings (§3.10)', () => {
  it('removes those at least 10 minutes old, keeps younger ones and every other status', async () => {
    const created = (msAgo: number) => new Date(FIXTURE_NOW - msAgo).toISOString()
    const old = agentRecord({
      id: 'did:key:z6MkOld',
      agentDid: 'did:key:z6MkOld',
      state: 'notFinished',
      createdAt: created(NOT_FINISHED_AFTER_MS),
    })
    const young = agentRecord({
      id: 'did:key:z6MkYoung',
      agentDid: 'did:key:z6MkYoung',
      state: 'notFinished',
      createdAt: created(NOT_FINISHED_AFTER_MS - 1),
    })
    const active = agentRecord({
      id: 'did:key:z6MkActive',
      agentDid: 'did:key:z6MkActive',
      createdAt: created(NOT_FINISHED_AFTER_MS * 6),
    })
    const t = setup()
    for (const r of [old, young, active]) await t.connections.put(r)
    // Listed under its own key (by key alone, an empty listing would prove nothing before its expiry).
    t.vta.put(old.agentDid, ['keyring-agent-own'])
    expect(await t.actions.sweepNotFinished()).toEqual(['did:key:z6MkOld'])
    expect((await t.connections.list()).map((r) => r.id).sort()).toEqual(['did:key:z6MkActive', 'did:key:z6MkYoung'])
  })

  it('one row whose Remove throws does not stop the pass: the rows after it are still removed', async () => {
    const old = (id: string) =>
      agentRecord({
        id,
        agentDid: id,
        state: 'notFinished',
        createdAt: new Date(FIXTURE_NOW - NOT_FINISHED_AFTER_MS).toISOString(),
      })
    const t = setup()
    for (const id of ['did:key:z6MkFirst', 'did:key:z6MkSecond']) {
      await t.connections.put(old(id))
      t.vta.put(id, ['keyring-agent-own'])
    }
    const remove = t.actions.remove.bind(t.actions)
    jest.spyOn(t.actions, 'remove').mockImplementation(async (id: string) => {
      if (id === 'did:key:z6MkFirst') throw new Error('the fact could not be written')
      return remove(id)
    })
    expect(await t.actions.sweepNotFinished()).toEqual(['did:key:z6MkSecond'])
    expect((await t.connections.list()).map((r) => r.id)).toEqual(['did:key:z6MkFirst'])
  })
})

describe('helpers', () => {
  it('heldContexts reads only a context list', () => {
    expect(heldContexts({ subject: 's', role: 'application', act: { stated: 'contexts', contexts: ['a'] } })).toEqual([
      'a',
    ])
    expect(heldContexts({ subject: 's', role: 'application', act: { stated: 'none' } })).toEqual([])
  })
})

describe('listed is not live: an entry the VTA still lists after its own expiry (0.87.2)', () => {
  const PAST = new Date(FIXTURE_NOW - 60_000).toISOString()
  // The record says 2.5 hours left; the entry itself has already expired (a drift the record cannot see).
  const expiredEntry = async (t: ReturnType<typeof setup>) => {
    const record = agentRecord()
    await t.connections.put(record)
    t.vta.put(record.agentDid, [...record.contexts], { expiresAt: PAST }, record.deviceId)
    return record
  }

  it('Extend refuses it as expired and sends nothing, so it is not revived', async () => {
    const t = setup()
    const record = await expiredEntry(t)
    expect(await t.actions.extend(record.id)).toEqual({ ok: false, code: 'expired' })
    expect(t.vta.writes).toEqual([])
    expect(t.signed).toEqual([])
  })

  it('widen and narrow refuse it as expired and send nothing', async () => {
    const t = setup()
    const record = await expiredEntry(t)
    expect(await t.actions.widen(record.id, OTHER)).toEqual({ ok: false, code: 'expired' })
    expect(await t.actions.narrow(record.id, HEALTH)).toEqual({ ok: false, code: 'expired' })
    expect(t.vta.writes).toEqual([])
  })

  it('CONTROL: the same actions on an entry with a future expiry, or none, are sent', async () => {
    const t = setup()
    await t.ready() // the entry carries the record's future expiresAt
    expect(await t.actions.widen(agentRecord().id, OTHER)).toEqual({ ok: true })
    expect(await t.actions.extend(agentRecord().id)).toEqual({ ok: true })
    const none = setup()
    await none.connections.put(agentRecord())
    none.vta.put(agentRecord().agentDid, [...agentRecord().contexts], {}, agentRecord().deviceId)
    expect(await none.actions.narrow(agentRecord().id, HEALTH)).toEqual({ ok: true })
  })

  it('Try again does not widen an agent whose record has expired; CONTROL: before its expiry it does', async () => {
    const record = agentRecord({ memoryContexts: [EDU, HEALTH], pendingContexts: [HEALTH] })
    const late = setup(record, Date.parse(record.expiresAt as string) + 60_000)
    await late.connections.put(record)
    late.vta.put(record.agentDid, [EDU], {}, record.deviceId)
    expect(await late.actions.retryPending(record.id)).toEqual({ ok: false, code: 'notOffered' })
    expect(late.vta.writes).toEqual([])
    const inTime = setup(record)
    await inTime.connections.put(record)
    inTime.vta.put(record.agentDid, [EDU], {}, record.deviceId)
    expect(await inTime.actions.retryPending(record.id)).toEqual({ ok: true })
    expect(inTime.vta.writes).toHaveLength(1)
  })
})

describe('listed is not live: Restore and Try again on an entry past its own expiry (0.87.2)', () => {
  const PAST = new Date(FIXTURE_NOW - 60_000).toISOString()

  it('Restore refuses it as expired and sends nothing; CONTROL: a live entry is restored', async () => {
    const t = setup()
    await t.connections.put(agentRecord())
    t.vta.put(agentRecord().agentDid, [EDU, OTHER], { expiresAt: PAST }, agentRecord().deviceId)
    expect(await t.actions.restore(agentRecord().id)).toEqual({ ok: false, code: 'expired' })
    expect(t.vta.writes).toEqual([])
    const live = setup()
    await live.ready()
    live.vta.put(agentRecord().agentDid, [EDU, OTHER], {}, agentRecord().deviceId)
    expect(await live.actions.restore(agentRecord().id)).toEqual({ ok: true })
    expect(live.vta.writes).toHaveLength(1)
  })

  it('Try again on a record not yet expired whose entry has: expired, nothing sent, the pending memory kept', async () => {
    const record = agentRecord({ memoryContexts: [EDU, HEALTH], pendingContexts: [HEALTH] })
    const t = setup(record)
    await t.connections.put(record)
    t.vta.put(record.agentDid, [EDU], { expiresAt: PAST }, record.deviceId)
    expect(await t.actions.retryPending(record.id)).toEqual({ ok: false, code: 'expired' })
    expect(t.vta.writes).toEqual([])
    expect((await t.connections.get(record.id))?.pendingContexts).toEqual([HEALTH])
  })
})
