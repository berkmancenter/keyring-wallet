/**
 * The combined Revoke (plan §11 Q11; 2026-12-01-bam-3.md section 1.2, tests T21 to T25): the grant before the entry,
 * the entry always tried, each half's answer as a `HalfState`, "Try again" sending only a half that has not ended, an
 * unlinked record revoked by its own function only, and one Revoke per agent at a time. Both revoke functions are the
 * real ones, over fake VTAs and stores in memory (`./fixtures/fakes.ts`).
 */
import type { HcpRevokeResult } from '../../hcp/revoke'
import type { RevokeOutcome } from '../../revoke'

import { agentRecord, FIXTURE_NOW } from '../../testing/fixtures'
import { setLinkedAgentsEnabled } from '../linkedFlag'
import { halfState, lastLinkedTry, revokeLinkedAgent } from '../revoke'
import { linkedStatus } from '../rows'
import { hcpConnection, HCP_ID, lab, linkedPair } from './fixtures/fakes'

jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))

const NOW = new Date(FIXTURE_NOW)

beforeEach(() => setLinkedAgentsEnabled(true))
afterEach(() => setLinkedAgentsEnabled(false))

/** Let pending promise steps run. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

describe('each half answered as where it stands', () => {
  const name = { name: 'Notes helper' }
  it.each<[string, HcpRevokeResult | RevokeOutcome | undefined, string]>([
    ['the grant revoked', { ok: true, connection: hcpConnection({ revokedAt: NOW.toISOString() }) }, 'ended'],
    [
      'the grant refused',
      { ok: false, refused: 'hcp:forbidden', message: { key: 'RevokeRefused', params: name } },
      'refused',
    ],
    [
      'the VTA unreachable for the grant',
      { ok: false, unreachable: true, message: { key: 'RevokeUnreachable', params: name } },
      'unreachable',
    ],
    [
      'the grant not yet issued (nothing sent)',
      { ok: false, refused: 'grantNotIssued', message: { key: 'RevokeNotYetIssued', params: name } },
      'pending',
    ],
    [
      'the grant ambiguous (nothing sent)',
      { ok: false, refused: 'grantAmbiguous', message: { key: 'RevokeGrantAmbiguous', params: name } },
      'pending',
    ],
    ['no HCP record', { ok: false, missing: true }, 'pending'],
    ['HCP off', { ok: false, off: true }, 'pending'],
    ['an HCP record of another VTA', { ok: false, otherVta: true }, 'pending'],
    ['the entry revoked', { kind: 'revoked' }, 'ended'],
    ['the VTA unreachable for the entry', { kind: 'unreachable' }, 'unreachable'],
    ['the entry not confirmed', { kind: 'notConfirmed', reason: 'entryRemains' }, 'pending'],
    ['the entry of another VTA', { kind: 'notConfirmed', reason: 'otherVta' }, 'pending'],
    ['a call that threw', undefined, 'pending'],
  ])('%s', (_name, answer, expected) => {
    expect(halfState(answer)).toBe(expected)
  })
})

describe('the grant first, then the entry (T21)', () => {
  it('sends the grant revoke, waits for its answer, and only then the entry revoke', async () => {
    const { record, connection } = linkedPair()
    const l = lab([record], [connection])
    l.mode.grant = 'held'
    const answer = revokeLinkedAgent(l.deps, record.id)
    await settle()
    // The grant is out and has not answered: the entry has not been touched.
    expect(l.sent).toEqual(['grant'])
    expect(l.vta.findAgentEntries).not.toHaveBeenCalled()
    l.release()
    await expect(answer).resolves.toEqual({ grant: 'ended', entry: 'ended' })
    expect(l.sent).toEqual(['grant', 'entry'])
    const stored = l.stored(record.id)
    expect(stored.connection.revokedAt).toBeDefined()
    expect(stored.record.state).toBe('revoked')
    expect(linkedStatus(stored.record, stored.connection, NOW)).toEqual({ state: 'revoked' })
  })
})

describe('the entry is always tried (T22, T23)', () => {
  it('the grant refused: the entry is still revoked and ends; the grant half reads refused', async () => {
    const { record, connection } = linkedPair()
    const l = lab([record], [connection])
    l.mode.grant = 'refused'
    await expect(revokeLinkedAgent(l.deps, record.id)).resolves.toEqual({ grant: 'refused', entry: 'ended' })
    expect(l.sent).toEqual(['grant', 'entry'])
    const stored = l.stored(record.id)
    expect(stored.connection.revokedAt).toBeUndefined()
    expect(stored.record.state).toBe('revoked')
    // The answer is kept for the details, until a restart.
    expect(lastLinkedTry(l.deps.base.store, record.id)).toEqual({ grant: 'refused', entry: 'ended' })
    expect(linkedStatus(stored.record, stored.connection, NOW, lastLinkedTry(l.deps.base.store, record.id))).toEqual({
      state: 'revoking',
      grant: 'refused',
      entry: 'ended',
    })
  })

  it('the VTA unreachable on the grant: the entry is still tried; after a restart each half reads as it stands', async () => {
    const { record, connection } = linkedPair()
    const l = lab([record], [connection])
    l.mode.grant = 'down'
    await expect(revokeLinkedAgent(l.deps, record.id)).resolves.toEqual({ grant: 'unreachable', entry: 'ended' })
    expect(l.vta.findAgentEntries).toHaveBeenCalled()
    expect(l.sent).toEqual(['grant', 'entry'])
    // A restart: no answer in memory, only the records.
    const stored = l.stored(record.id)
    expect(linkedStatus(stored.record, stored.connection, NOW)).toEqual({
      state: 'revoking',
      grant: 'pending',
      entry: 'ended',
    })
  })

  it('the VTA unreachable for both: each half reads unreachable; after a restart both read pending, not revoked', async () => {
    const { record, connection } = linkedPair()
    const l = lab([record], [connection])
    l.mode.grant = 'down'
    l.mode.entry = 'down'
    await expect(revokeLinkedAgent(l.deps, record.id)).resolves.toEqual({ grant: 'unreachable', entry: 'unreachable' })
    expect(l.vta.findAgentEntries).toHaveBeenCalled()
    const stored = l.stored(record.id)
    expect(stored.record.state).toBe('revoking')
    expect(linkedStatus(stored.record, stored.connection, NOW)).toEqual({
      state: 'revoking',
      grant: 'pending',
      entry: 'pending',
    })
  })

  it('the grant call throws: the entry is still revoked; the grant half reads pending', async () => {
    const { record, connection } = linkedPair()
    const l = lab([record], [connection])
    l.hcpStore.update = async () => {
      throw new Error('the store could not write')
    }
    await expect(revokeLinkedAgent(l.deps, record.id)).resolves.toEqual({ grant: 'pending', entry: 'ended' })
    expect(l.sent).toEqual(['grant', 'entry'])
  })

  it('no agent-connect record of that id: it throws and sends nothing', async () => {
    const { record, connection } = linkedPair()
    const l = lab([record], [connection])
    await expect(revokeLinkedAgent(l.deps, 'did:key:z6MkNobody')).rejects.toThrow('no agent connection')
    expect(l.sent).toEqual([])
  })
})

describe('"Try again" sends only a half that has not ended (T24)', () => {
  it('the grant was refused and the entry ended: only the grant is sent again', async () => {
    const { record, connection } = linkedPair()
    const l = lab([record], [connection])
    l.mode.grant = 'refused'
    await revokeLinkedAgent(l.deps, record.id)
    expect(l.sent).toEqual(['grant', 'entry'])
    const listings = l.vta.findAgentEntries.mock.calls.length
    l.mode.grant = 'ok'
    await expect(revokeLinkedAgent(l.deps, record.id)).resolves.toEqual({ grant: 'ended', entry: 'ended' })
    expect(l.sent).toEqual(['grant', 'entry', 'grant'])
    // The entry was not asked about again either.
    expect(l.vta.findAgentEntries).toHaveBeenCalledTimes(listings)
  })

  it('the grant ended and the entry was unreachable: only the entry is tried again', async () => {
    const { record, connection } = linkedPair()
    const l = lab([record], [connection])
    l.mode.entry = 'down'
    await expect(revokeLinkedAgent(l.deps, record.id)).resolves.toEqual({ grant: 'ended', entry: 'unreachable' })
    l.mode.entry = 'ok'
    await expect(revokeLinkedAgent(l.deps, record.id)).resolves.toEqual({ grant: 'ended', entry: 'ended' })
    expect(l.port.task).toHaveBeenCalledTimes(1)
    expect(l.sent).toEqual(['grant', 'entry'])
  })

  it('both ended: a third press sends nothing', async () => {
    const { record, connection } = linkedPair()
    const l = lab([record], [connection])
    await revokeLinkedAgent(l.deps, record.id)
    const listings = l.vta.findAgentEntries.mock.calls.length
    await expect(revokeLinkedAgent(l.deps, record.id)).resolves.toEqual({ grant: 'ended', entry: 'ended' })
    expect(l.sent).toEqual(['grant', 'entry'])
    expect(l.vta.findAgentEntries).toHaveBeenCalledTimes(listings)
  })
})

describe('an unlinked record is revoked by its own function only (T25)', () => {
  it('a record whose HCP connection does not name it back: only the entry is revoked', async () => {
    const { record } = linkedPair()
    // The connection exists but names another agent: one side only is not a link.
    const l = lab(
      [record],
      [hcpConnection({ agentLink: { agentId: 'did:key:z6MkOther', boundAt: NOW.toISOString() } })]
    )
    await expect(revokeLinkedAgent(l.deps, record.id)).resolves.toEqual({ grant: 'ended', entry: 'ended' })
    expect(l.port.task).not.toHaveBeenCalled()
    expect(l.sent).toEqual(['entry'])
    expect(l.stored(record.id).connection.revokedAt).toBeUndefined()
  })

  it('a record with no link at all: only the entry is revoked', async () => {
    const record = agentRecord()
    const l = lab([record], [hcpConnection()])
    await revokeLinkedAgent(l.deps, record.id)
    expect(l.sent).toEqual(['entry'])
  })

  it('with the linked switch off, a linked pair is two records: only the entry is revoked', async () => {
    setLinkedAgentsEnabled(false)
    const { record, connection } = linkedPair()
    const l = lab([record], [connection])
    await revokeLinkedAgent(l.deps, record.id)
    expect(l.sent).toEqual(['entry'])
  })

  it('with HCP off (no HCP deps): only the entry is revoked', async () => {
    const { record, connection } = linkedPair()
    const l = lab([record], [connection])
    await revokeLinkedAgent({ base: l.deps.base }, record.id)
    expect(l.sent).toEqual(['entry'])
  })

  it('control: the same pair, linked, with the switch on, sends the grant too', async () => {
    const { record, connection } = linkedPair()
    const l = lab([record], [connection])
    await revokeLinkedAgent(l.deps, record.id)
    expect(l.sent).toEqual(['grant', 'entry'])
    expect(l.stored(record.id, HCP_ID).connection.revokedAt).toBeDefined()
  })
})

describe('one combined Revoke per agent at a time', () => {
  it('a second call while one runs gets the running one, and nothing is sent twice', async () => {
    const { record, connection } = linkedPair()
    const l = lab([record], [connection])
    l.mode.grant = 'held'
    const first = revokeLinkedAgent(l.deps, record.id)
    await settle()
    const second = revokeLinkedAgent(l.deps, record.id)
    expect(second).toBe(first)
    l.release()
    await expect(second).resolves.toEqual({ grant: 'ended', entry: 'ended' })
    expect(l.port.task).toHaveBeenCalledTimes(1)
    expect(l.vta.revokeSubject).toHaveBeenCalledTimes(1)
    expect(l.sent).toEqual(['grant', 'entry'])
  })

  it('control: once it has ended, the next call is a new Revoke', async () => {
    const { record, connection } = linkedPair()
    const l = lab([record], [connection])
    l.mode.grant = 'refused'
    const first = revokeLinkedAgent(l.deps, record.id)
    await first
    l.mode.grant = 'ok'
    const next = revokeLinkedAgent(l.deps, record.id)
    expect(next).not.toBe(first)
    await expect(next).resolves.toEqual({ grant: 'ended', entry: 'ended' })
    expect(l.sent).toEqual(['grant', 'entry', 'grant'])
  })

  it('a Revoke of another agent is not joined to it', async () => {
    const { record, connection } = linkedPair()
    const other = agentRecord({ id: 'did:key:z6MkOtherAgent', agentDid: 'did:key:z6MkOtherAgent' })
    const l = lab([record, other], [connection])
    l.mode.grant = 'held'
    const first = revokeLinkedAgent(l.deps, record.id)
    await settle()
    const second = revokeLinkedAgent(l.deps, other.id)
    expect(second).not.toBe(first)
    await expect(second).resolves.toEqual({ grant: 'ended', entry: 'ended' })
    l.release()
    await first
  })
})
