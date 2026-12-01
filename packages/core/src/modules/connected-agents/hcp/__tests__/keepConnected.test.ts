/**
 * "Keep it connected" on the HCP path (companion 2026-12-01-bam-1.md §3, T9 and T10), over a real
 * `HcpConnectionStore` and intent store on in-memory records, a fake VTA port and a fake H1 wire call.
 *
 * T9 (H1 absent): the VTA's discovery listing does not name the act, so `supported()` is false and nothing is offered
 * or sent; the stub wire call never succeeds. Approve declining a non-`temporary` request is approveFlow.test.ts's
 * "persistence other than temporary" case.
 * T10 (H1 present, stubbed): offered only while temporary and active; the owner check comes first and a cancel sends
 * nothing; on an answer the record is persistent and reads "Connected"; failures keep the base path's codes.
 */
import type { Agent } from '@credo-ts/core'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import {
  HCP_PERSIST_TASK,
  hcpKeepConnectedEligible,
  HcpKeepConnectedIntentStore,
  hcpKeepConnectedPort,
  hcpPersistWireStub,
  settleHcpKeepConnected,
  type HcpPersistWire,
} from '../keepConnected'
import { hcpStatus, hcpStatusKept } from '../status'
import { HcpConnectionStore } from '../store'
import type { HcpConnection } from '../types'
import type { HcpCallOutcome } from '../vtaPort'

const NOW = Date.parse('2026-12-01T12:00:00Z')
const ID = 'did:key:z6MkClient'
const GRANT = 'urn:uuid:3f1c0e8a-5b2d-4c7e-9a1f-6d8e2b4c0a91'

const record = (change: Partial<HcpConnection> = {}): HcpConnection => ({
  id: ID,
  name: 'Notes',
  grantId: GRANT,
  threadId: 'thread-1',
  approvedAt: '2026-12-01T11:00:00Z',
  expiresAt: '2026-12-01T15:00:00Z',
  persistence: 'temporary',
  ...change,
})

const QUERY = 'https://trusttasks.org/spec/hcp/entries/query/0.1'
const LISTED = [QUERY, HCP_PERSIST_TASK]
const NOT_LISTED = [QUERY]

async function setup(
  opts: { discovery?: () => string[] | undefined; persist?: HcpPersistWire; records?: HcpConnection[] } = {}
) {
  const agent = { genericRecords: memoryGenericRecords() } as unknown as Agent
  const store = new HcpConnectionStore(agent)
  const intents = new HcpKeepConnectedIntentStore(agent)
  for (const r of opts.records ?? [record()]) await store.put(r)
  const sent: string[] = []
  const port = {
    task: jest.fn(async (type: string) => {
      sent.push(type)
      throw new Error(`unexpected task ${type}`)
    }),
    supportedTypes: jest.fn(async () => (opts.discovery ?? (() => LISTED))()),
  }
  const wire: string[] = []
  const persist: HcpPersistWire =
    opts.persist ??
    (async (_port, grantId) => {
      wire.push(grantId)
      return { ok: true, value: {} }
    })
  const clock = () => new Date(NOW)
  const kc = hcpKeepConnectedPort({ port, store, intents, clock, persist })
  return { store, intents, port, sent, wire, kc, clock }
}

const yes = async () => true

describe('discovery', () => {
  it('is asked once per port through the VTA client, and a listing is cached', async () => {
    const t = await setup()
    await expect(Promise.all([t.kc.supported(), t.kc.supported()])).resolves.toEqual([true, true])
    await t.kc.supported()
    expect(t.port.supportedTypes).toHaveBeenCalledTimes(1)
    expect(t.port.task).not.toHaveBeenCalled()
  })

  it('a listing that does not name the act is cached as false', async () => {
    const t = await setup({ discovery: () => NOT_LISTED })
    await expect(t.kc.supported()).resolves.toBe(false)
    await expect(t.kc.supported()).resolves.toBe(false)
    expect(t.port.supportedTypes).toHaveBeenCalledTimes(1)
  })

  it('nothing listed is inconclusive: false, and asked again', async () => {
    const answer: { types?: string[] } = {}
    const t = await setup({ discovery: () => answer.types })
    await expect(t.kc.supported()).resolves.toBe(false)
    answer.types = LISTED
    await expect(t.kc.supported()).resolves.toBe(true)
    expect(t.port.supportedTypes).toHaveBeenCalledTimes(2)
  })

  it('a port that cannot ask: never supported', async () => {
    const agent = { genericRecords: memoryGenericRecords() } as unknown as Agent
    const kc = hcpKeepConnectedPort({
      port: { task: jest.fn() },
      store: new HcpConnectionStore(agent),
      intents: new HcpKeepConnectedIntentStore(agent),
      clock: () => new Date(NOW),
    })
    await expect(kc.supported()).resolves.toBe(false)
  })

  it('a failed ask is false and not cached', async () => {
    let fail = true
    const t = await setup({
      discovery: () => {
        if (fail) throw new Error('timeout')
        return LISTED
      },
    })
    await expect(t.kc.supported()).resolves.toBe(false)
    fail = false
    await expect(t.kc.supported()).resolves.toBe(true)
    expect(t.port.supportedTypes).toHaveBeenCalledTimes(2)
  })
})

describe('T9: H1 absent', () => {
  it('a listing without the act: not supported, the act is notOffered and nothing is sent or written', async () => {
    const t = await setup({ discovery: () => NOT_LISTED })
    await expect(t.kc.supported()).resolves.toBe(false)
    await expect(t.kc.keepConnected(ID, yes)).resolves.toEqual({ ok: false, code: 'notOffered' })
    expect(t.wire).toEqual([])
    expect(await t.intents.list()).toEqual([])
    expect((await t.store.get(ID))?.persistence).toBe('temporary')
  })

  it('the placeholder task is not a Trust Task URI any VTA lists', () => {
    expect(HCP_PERSIST_TASK.startsWith('https://trusttasks.org/')).toBe(false)
  })

  it('the stub wire call sends nothing and never succeeds, so even a listed act is not applied', async () => {
    const t = await setup({ persist: hcpPersistWireStub })
    await expect(hcpPersistWireStub(t.port, GRANT)).resolves.toEqual({ ok: false, refused: 'pendingVtiH1' })
    await expect(t.kc.keepConnected(ID, yes)).resolves.toEqual({ ok: false, code: 'notApplied' })
    expect(t.sent).toEqual([])
    expect((await t.store.get(ID))?.persistence).toBe('temporary')
    expect(await t.intents.list()).toEqual([])
  })
})

describe('T10: H1 present (stubbed)', () => {
  it('eligible only while temporary, unrevoked, unexpired and with a grant id', () => {
    const now = new Date(NOW)
    expect(hcpKeepConnectedEligible(record(), now)).toBe(true)
    expect(hcpKeepConnectedEligible(record({ persistence: undefined }), now)).toBe(true)
    expect(hcpKeepConnectedEligible(record({ persistence: 'persistent' }), now)).toBe(false)
    expect(hcpKeepConnectedEligible(record({ revokedAt: '2026-12-01T11:30:00Z' }), now)).toBe(false)
    expect(hcpKeepConnectedEligible(record({ expiresAt: '2026-12-01T12:00:00Z' }), now)).toBe(false)
    expect(hcpKeepConnectedEligible(record({ grantId: undefined }), now)).toBe(false)
  })

  it('the owner check comes first: a cancel, a false or a throw sends, reads and writes nothing', async () => {
    const t = await setup()
    for (const confirm of [async () => false, async () => Promise.reject(new Error('cancelled')), async () => 'yes']) {
      await expect(t.kc.keepConnected(ID, confirm as () => Promise<boolean>)).resolves.toEqual({
        ok: false,
        notConfirmed: true,
      })
    }
    expect(t.sent).toEqual([])
    expect(t.wire).toEqual([])
    expect(await t.intents.list()).toEqual([])
    expect((await t.store.get(ID))?.persistence).toBe('temporary')
  })

  it('confirmed and answered: the grant is sent once, the record is persistent and reads Connected', async () => {
    const t = await setup()
    await expect(t.kc.keepConnected(ID, yes)).resolves.toEqual({ ok: true })
    expect(t.wire).toEqual([GRANT])
    const kept = (await t.store.get(ID)) as HcpConnection
    expect(kept).toMatchObject({ persistence: 'persistent', persistentElectedAt: new Date(NOW).toISOString() })
    expect(await t.intents.list()).toEqual([])
    expect(hcpStatusKept(kept, new Date(NOW))).toEqual({ key: 'StatusConnected' })
    expect(hcpStatusKept(kept, new Date('2026-12-02T00:00:00Z'))).toEqual({ key: 'StatusConnected' })
    // A second press: no longer temporary, so not offered and not sent again.
    await expect(t.kc.keepConnected(ID, yes)).resolves.toEqual({ ok: false, code: 'notOffered' })
    expect(t.wire).toEqual([GRANT])
  })

  it('"Not now" is the screen closing its sheet: without the act the grant stays temporary', async () => {
    const t = await setup()
    const temp = (await t.store.get(ID)) as HcpConnection
    expect(hcpStatusKept(temp, new Date(NOW))).toEqual(hcpStatus(temp, new Date(NOW)))
    expect(hcpStatusKept(temp, new Date(NOW))).toEqual({
      key: 'StatusConnectedUntil',
      params: { time: temp.expiresAt },
    })
  })

  it('a revoked persistent record still reads Revoked', () => {
    const r = record({ persistence: 'persistent', revokedAt: '2026-12-01T11:30:00Z' })
    expect(hcpStatusKept(r, new Date(NOW)).key).toBe('StatusRevoked')
  })

  it.each([
    ['no record', { records: [] }, 'noRecord'],
    ['an expired grant', { records: [record({ expiresAt: '2026-12-01T11:59:00Z' })] }, 'notOffered'],
    ['a revoked grant', { records: [record({ revokedAt: '2026-12-01T11:30:00Z' })] }, 'notOffered'],
    ['no grant id yet', { records: [record({ grantId: undefined })] }, 'notOffered'],
  ])('%s: %s, nothing sent', async (_, opts, code) => {
    const t = await setup(opts)
    await expect(t.kc.keepConnected(ID, yes)).resolves.toEqual({ ok: false, code })
    expect(t.wire).toEqual([])
  })

  it.each([
    ['a refusal', { ok: false, refused: 'hcp:permissionDenied' }, 'notApplied', 0],
    ['HCP off', { ok: false, off: true }, 'notApplied', 0],
    ['no answer', { ok: false, unreachable: true }, 'unreachable', 1],
  ] as [string, HcpCallOutcome<unknown>, string, number][])(
    '%s: %s, the record stays temporary, intents left: %s',
    async (_, outcome, code, left) => {
      const t = await setup({ persist: async () => outcome })
      await expect(t.kc.keepConnected(ID, yes)).resolves.toEqual({ ok: false, code })
      expect((await t.store.get(ID))?.persistence).toBe('temporary')
      expect(await t.intents.list()).toHaveLength(left)
    }
  )

  it('the intent is written before the send: notSaved sends nothing', async () => {
    const t = await setup()
    jest.spyOn(t.intents, 'put').mockRejectedValueOnce(new Error('disk full'))
    await expect(t.kc.keepConnected(ID, yes)).resolves.toEqual({ ok: false, code: 'notSaved' })
    expect(t.wire).toEqual([])
  })

  it('answered but not recorded: notRecorded, and settle makes the record persistent later', async () => {
    const t = await setup()
    const update = jest.spyOn(t.store, 'update').mockRejectedValueOnce(new Error('locked'))
    await expect(t.kc.keepConnected(ID, yes)).resolves.toEqual({ ok: false, code: 'notRecorded' })
    expect(await t.intents.list()).toEqual([
      expect.objectContaining({ id: ID, grantId: GRANT, answeredAt: expect.any(String) }),
    ])
    update.mockRestore()
    await expect(t.kc.settle()).resolves.toBe(0)
    expect((await t.store.get(ID))?.persistence).toBe('persistent')
    expect(await t.intents.list()).toEqual([])
  })

  it('settle keeps an unanswered intent while the grant is eligible, and drops it once revoked', async () => {
    const t = await setup({ persist: async () => ({ ok: false, unreachable: true }) })
    await t.kc.keepConnected(ID, yes)
    await expect(settleHcpKeepConnected(t)).resolves.toBe(1)
    await t.store.update(ID, (c) => ({ ...c, revokedAt: '2026-12-01T12:00:00Z' }))
    await expect(settleHcpKeepConnected(t)).resolves.toBe(0)
    expect(await t.intents.list()).toEqual([])
  })
})
