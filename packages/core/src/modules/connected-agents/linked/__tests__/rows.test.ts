/**
 * One agent, one row (plan §11 Q11; 2026-12-01-bam-3.md sections 1.1 and 4.2): which records join, where a joined pair
 * is drawn, and the one status it shows.
 */
import type { HcpConnection } from '../../hcp/types'
import type { AgentConnection } from '../../types'

import { agentRecord, FIXTURE_NOW } from '../../testing/fixtures'
import { isLinkedAgentsEnabled, setLinkedAgentsEnabled } from '../linkedFlag'
import { aiAgentRows, boundRecordOf, isJoinedToAgent, isLinkedPair, linkedStatus, profileAccessOf } from '../rows'

const NOW = new Date(FIXTURE_NOW)
const HOUR = 3600_000
const BOUND_AT = new Date(FIXTURE_NOW - HOUR).toISOString()

function hcpConnection(overrides: Partial<HcpConnection> = {}): HcpConnection {
  return {
    id: 'did:key:z6MkNotesHelperHcp',
    vtaDid: 'did:webvh:vta.example:owner',
    name: 'Notes helper',
    threadId: 'thread-1',
    approvedAt: new Date(FIXTURE_NOW - HOUR).toISOString(),
    expiresAt: new Date(FIXTURE_NOW + 3 * HOUR).toISOString(),
    persistence: 'temporary',
    ...overrides,
  }
}

/** An agent-connect record and an HCP connection, each naming the other. */
function linkedPair() {
  const record = agentRecord({ hcpLink: { hcpId: 'did:key:z6MkNotesHelperHcp', boundAt: BOUND_AT } })
  const connection = hcpConnection({ agentLink: { agentId: record.id, boundAt: BOUND_AT } })
  return { record, connection }
}

describe('which records are one agent', () => {
  it('two records that name each other are linked', () => {
    const { record, connection } = linkedPair()
    expect(isLinkedPair(record, connection)).toBe(true)
  })

  it.each([
    ['only the agent-connect record names the other', { connection: { agentLink: undefined } }],
    ['only the HCP connection names the other', { record: { hcpLink: undefined } }],
    [
      'the HCP connection names another agent',
      { connection: { agentLink: { agentId: 'did:key:z6MkOther', boundAt: BOUND_AT } } },
    ],
    [
      'the agent-connect record names another connection',
      { record: { hcpLink: { hcpId: 'did:key:z6MkOther', boundAt: BOUND_AT } } },
    ],
    ['the two are on different VTAs', { connection: { vtaDid: 'did:webvh:vta.example:someone-else' } }],
  ] as const)('not linked when %s', (_name, change) => {
    const pair = linkedPair()
    const record = { ...pair.record, ...('record' in change ? change.record : {}) }
    const connection = { ...pair.connection, ...('connection' in change ? change.connection : {}) }
    expect(isLinkedPair(record, connection)).toBe(false)
  })

  it('a second grant for the same client is linked by its own handle, not by the client id', () => {
    const record = agentRecord({ hcpLink: { hcpId: 'second-grant-key', boundAt: BOUND_AT } })
    const first = hcpConnection({ agentLink: { agentId: record.id, boundAt: BOUND_AT } })
    const second = hcpConnection({ key: 'second-grant-key', agentLink: { agentId: record.id, boundAt: BOUND_AT } })
    expect(isLinkedPair(record, first)).toBe(false)
    expect(isLinkedPair(record, second)).toBe(true)
  })

  it('a link survives a key swap: it names the record by id, not by its current key', () => {
    const { record, connection } = linkedPair()
    const swapped = { ...record, agentDid: 'did:key:z6MkRotatedKey', keyChanged: true }
    expect(isLinkedPair(swapped, connection)).toBe(true)
  })

  it('an HCP connection that does not say its VTA is read as on the record VTA', () => {
    const { record, connection } = linkedPair()
    expect(isLinkedPair(record, { ...connection, vtaDid: undefined })).toBe(true)
  })
})

describe('the AI agents list', () => {
  const alone = agentRecord({ id: 'did:key:z6MkAloneAgent', name: 'Alone' })
  const loneHcp = hcpConnection({ id: 'did:key:z6MkLoneHcp', name: 'Lone' })

  it('with the switch on, a linked pair is one row, in its agent-connect record place', () => {
    const { record, connection } = linkedPair()
    const rows = aiAgentRows([alone, record], [loneHcp, connection], true, FIXTURE_NOW)
    expect(rows.map((r) => r.kind)).toEqual(['base', 'linked', 'hcp'])
    expect(rows[1]).toEqual({ kind: 'linked', record, connection })
    expect(rows[2]).toEqual({ kind: 'hcp', connection: loneHcp })
  })

  it('CONTROL: with the switch off, the same records are four rows, agent-connect first', () => {
    const { record, connection } = linkedPair()
    const rows = aiAgentRows([alone, record], [loneHcp, connection], false, FIXTURE_NOW)
    expect(rows.map((r) => r.kind)).toEqual(['base', 'base', 'hcp', 'hcp'])
  })

  it('a pair that is not linked stays two rows, with the switch on', () => {
    const { record, connection } = linkedPair()
    const rows = aiAgentRows([{ ...record, hcpLink: undefined }], [connection], true, FIXTURE_NOW)
    expect(rows.map((r) => r.kind)).toEqual(['base', 'hcp'])
  })

  it('an HCP connection is joined to one record only, even if two records name it', () => {
    const { record, connection } = linkedPair()
    const copy = { ...record, id: 'did:key:z6MkCopy' }
    const rows = aiAgentRows([record, copy], [connection], true, FIXTURE_NOW)
    expect(rows.map((r) => r.kind)).toEqual(['linked', 'base'])
  })

  it('no records, no rows', () => {
    expect(aiAgentRows([], [], true, FIXTURE_NOW)).toEqual([])
  })
})

/**
 * The binding (12-05): an agent names its own HCP identity in a signed message, stored as `hcpBinding`; the HCP
 * connection of that client, on the same VTA, is that agent's row. Joined at read time, for everyone.
 */
describe('the binding joins an HCP connection to its agent', () => {
  const HCP = 'did:key:z6MkNotesHelperHcp'
  const VTA = 'did:webvh:vta.example:owner'
  const bound = (id: string, boundAt: string, over: Partial<AgentConnection> = {}) =>
    agentRecord({ id, agentDid: id, vtaDid: VTA, hcpBinding: { hcpDid: HCP, boundAt }, ...over })
  const older = bound('did:key:z6MkOlderAgent', new Date(FIXTURE_NOW - 2 * HOUR).toISOString())
  const newer = bound('did:key:z6MkNewerAgent', new Date(FIXTURE_NOW - HOUR).toISOString())
  const connection = hcpConnection({ id: HCP, vtaDid: VTA })

  it("a connection whose client is a record's bound hcpDid, on the same VTA, is one row: the agent's", () => {
    const rows = aiAgentRows([newer], [connection], false, FIXTURE_NOW)
    expect(rows).toEqual([{ kind: 'base', record: newer, bound: [connection] }])
    expect(isJoinedToAgent(connection, [newer], FIXTURE_NOW)).toBe(true)
  })

  it('CONTROL: an unbound connection stays its own row', () => {
    const other = hcpConnection({ id: 'did:key:z6MkSomeoneElse', vtaDid: VTA })
    const rows = aiAgentRows([newer], [other], false, FIXTURE_NOW)
    expect(rows).toEqual([
      { kind: 'base', record: newer },
      { kind: 'hcp', connection: other },
    ])
    expect(isJoinedToAgent(other, [newer], FIXTURE_NOW)).toBe(false)
  })

  it('CONTROL: a connection on another VTA does not join', () => {
    const elsewhere = { ...connection, vtaDid: 'did:webvh:vta.example:someone-else' }
    expect(aiAgentRows([newer], [elsewhere], false, FIXTURE_NOW).map((r) => r.kind)).toEqual(['base', 'hcp'])
    expect(isJoinedToAgent(elsewhere, [newer], FIXTURE_NOW)).toBe(false)
    // A connection that does not say its VTA is read as on the record's, as for a linked pair.
    expect(isJoinedToAgent({ ...connection, vtaDid: undefined }, [newer], FIXTURE_NOW)).toBe(true)
  })

  it('the binding joins with the linked switch off and on alike', () => {
    expect(aiAgentRows([newer], [connection], true, FIXTURE_NOW)).toEqual(
      aiAgentRows([newer], [connection], false, FIXTURE_NOW)
    )
  })

  describe('two agents bound to the same hcpDid (one HCP identity per VTA on a computer)', () => {
    it('the connection joins only the newest active binding', () => {
      for (const records of [
        [older, newer],
        [newer, older],
      ]) {
        expect(boundRecordOf(connection, records, FIXTURE_NOW)).toBe(newer)
        const rows = aiAgentRows(records, [connection], false, FIXTURE_NOW)
        expect(rows.filter((r) => r.kind === 'base' && r.bound)).toEqual([
          { kind: 'base', record: newer, bound: [connection] },
        ])
        expect(rows.map((r) => r.kind)).toEqual(['base', 'base'])
      }
    })

    it.each([
      ['revoked', { state: 'revoked' as const }],
      ['being revoked', { state: 'revoking' as const }],
      ['expired', { state: 'expired' as const }],
      ['past its term', { expiresAt: new Date(FIXTURE_NOW - 1).toISOString() }],
      ['access ended', { entryGoneAt: new Date(FIXTURE_NOW - HOUR).toISOString() }],
      ['not finished', { state: 'notFinished' as const }],
      ['still pairing', { state: 'pairing' as const }],
    ])('CONTROL: the newest %s, it joins the older active one', (_name, change) => {
      const ended = { ...newer, ...change }
      expect(boundRecordOf(connection, [older, ended], FIXTURE_NOW)).toBe(older)
      expect(aiAgentRows([older, ended], [connection], false, FIXTURE_NOW)[0]).toEqual({
        kind: 'base',
        record: older,
        bound: [connection],
      })
    })

    it('CONTROL: both ended, it joins none and stays its own row', () => {
      const records = [
        { ...older, state: 'revoked' as const },
        { ...newer, entryGoneAt: new Date(FIXTURE_NOW).toISOString() },
      ]
      expect(boundRecordOf(connection, records, FIXTURE_NOW)).toBeUndefined()
      expect(isJoinedToAgent(connection, records, FIXTURE_NOW)).toBe(false)
      expect(aiAgentRows(records, [connection], false, FIXTURE_NOW)).toEqual([
        { kind: 'base', record: records[0] },
        { kind: 'base', record: records[1] },
        { kind: 'hcp', connection },
      ])
    })
  })

  describe('isJoinedToAgent mirrors the join', () => {
    const cases: [string, AgentConnection[], HcpConnection][] = [
      ['bound, same VTA', [newer], connection],
      ['two bound, one active', [older, { ...newer, state: 'revoked' }], connection],
      [
        'both ended',
        [
          { ...older, state: 'revoked' },
          { ...newer, state: 'expired' },
        ],
        connection,
      ],
      ['another VTA', [newer], { ...connection, vtaDid: 'did:webvh:elsewhere' }],
      ['unbound', [agentRecord()], connection],
      ['no records', [], connection],
    ]
    it.each(cases)('%s', (_name, records, c) => {
      const drawnAlone = aiAgentRows(records, [c], false, FIXTURE_NOW).some((r) => r.kind === 'hcp')
      expect(isJoinedToAgent(c, records, FIXTURE_NOW)).toBe(!drawnAlone)
    })
  })

  describe("the agent's profile access, for its details", () => {
    it('a live joined connection gives access until its end', () => {
      expect(profileAccessOf(newer.id, [newer], [connection], FIXTURE_NOW)).toEqual({
        connection,
        until: connection.expiresAt,
      })
    })

    it('a kept-connected grant gives access with no end', () => {
      const kept = { ...connection, persistence: 'persistent' }
      expect(profileAccessOf(newer.id, [newer], [kept], FIXTURE_NOW)).toEqual({ connection: kept })
    })

    it('CONTROL: none once the grant is revoked or expired, none for an unbound agent or another agent', () => {
      const revoked = { ...connection, revokedAt: BOUND_AT }
      const expired = { ...connection, expiresAt: new Date(FIXTURE_NOW - 1).toISOString() }
      expect(profileAccessOf(newer.id, [newer], [revoked], FIXTURE_NOW)).toBeUndefined()
      expect(profileAccessOf(newer.id, [newer], [expired], FIXTURE_NOW)).toBeUndefined()
      expect(profileAccessOf(older.id, [older, newer], [connection], FIXTURE_NOW)).toBeUndefined()
      expect(profileAccessOf('did:key:z6MkNobody', [newer], [connection], FIXTURE_NOW)).toBeUndefined()
    })
  })
})

describe('the status of a linked row', () => {
  it('connected while both halves are', () => {
    const { record, connection } = linkedPair()
    expect(linkedStatus(record, connection, NOW)).toEqual({ state: 'connected' })
  })

  it.each([
    ['the agent-connect entry', { record: { state: 'expired' as const } }],
    ['the agent-connect term', { record: { expiresAt: new Date(FIXTURE_NOW - 1).toISOString() } }],
    ['the HCP grant', { connection: { expiresAt: new Date(FIXTURE_NOW - 1).toISOString() } }],
  ])('expired when %s ran out', (_name, change) => {
    const pair = linkedPair()
    const record = { ...pair.record, ...('record' in change ? change.record : {}) }
    const connection = { ...pair.connection, ...('connection' in change ? change.connection : {}) }
    expect(linkedStatus(record, connection, NOW)).toEqual({ state: 'expired' })
  })

  it('a kept-connected HCP grant does not expire the row', () => {
    const { record, connection } = linkedPair()
    const kept = { ...connection, persistence: 'persistent', expiresAt: new Date(FIXTURE_NOW - 1).toISOString() }
    expect(linkedStatus(record, kept, NOW)).toEqual({ state: 'connected' })
  })

  it('revoked only once both halves ended', () => {
    const { record, connection } = linkedPair()
    const ended = { ...connection, revokedAt: BOUND_AT }
    expect(linkedStatus({ ...record, state: 'revoked' }, ended, NOW)).toEqual({ state: 'revoked' })
  })

  it.each([
    ['only the grant ended', { revokedAt: BOUND_AT }, 'active', { grant: 'ended', entry: 'pending' }],
    ['only the entry ended', {}, 'revoked', { grant: 'pending', entry: 'ended' }],
    ['the entry is being revoked', {}, 'revoking', { grant: 'pending', entry: 'pending' }],
  ] as const)('revoking, not revoked, when %s', (_name, connectionChange, state, halves) => {
    const { record, connection } = linkedPair()
    expect(linkedStatus({ ...record, state }, { ...connection, ...connectionChange }, NOW)).toEqual({
      state: 'revoking',
      ...halves,
    })
  })

  it.each([
    ['the entry ended', {}, 'revoked', { state: 'revoking', grant: 'refused', entry: 'ended' }],
    ['the grant ended', { revokedAt: BOUND_AT }, 'active', { state: 'revoking', grant: 'ended', entry: 'unreachable' }],
  ] as const)(
    "the last try's answer shows for the half not ended, never for the one that has (%s)",
    (_n, c, state, want) => {
      const { record, connection } = linkedPair()
      const tried = { grant: 'refused', entry: 'unreachable' } as const
      expect(linkedStatus({ ...record, state }, { ...connection, ...c }, NOW, tried)).toEqual(want)
    }
  )

  it('a Revoke that was tried shows as revoking even when neither half has ended yet', () => {
    const { record, connection } = linkedPair()
    expect(linkedStatus(record, connection, NOW, { grant: 'refused' })).toEqual({
      state: 'revoking',
      grant: 'refused',
      entry: 'pending',
    })
  })

  it('CONTROL: the same expired pair with no Revoke tried shows as expired', () => {
    const { record, connection } = linkedPair()
    const expired = { ...record, state: 'expired' as const }
    expect(linkedStatus(expired, connection, NOW)).toEqual({ state: 'expired' })
    expect(linkedStatus(expired, connection, NOW, { grant: 'refused' })).toEqual({
      state: 'revoking',
      grant: 'refused',
      entry: 'pending',
    })
  })
})

describe('the linked-agents switch', () => {
  afterEach(() => setLinkedAgentsEnabled(false))

  it('is off by default, and turns on and off', () => {
    expect(isLinkedAgentsEnabled()).toBe(false)
    setLinkedAgentsEnabled(true)
    expect(isLinkedAgentsEnabled()).toBe(true)
    setLinkedAgentsEnabled(false)
    expect(isLinkedAgentsEnabled()).toBe(false)
  })
})
