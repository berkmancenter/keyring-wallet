/**
 * The reconcile of given credentials and telling the agent (7.23 brief, part K23-d): the vault's status read, ruling
 * 4's marker written at the item's version, ruling 5's line through the control (intent first), ruling 6's changed
 * item flagged and never overwritten, every step re-runnable, and no message to a revoked agent. Each case has its
 * control.
 *
 * Mutation (recorded in the PR): with the removal intent's `put` dropped from `reconcileGivenCredentials`, "a crash
 * after the marker and before the message" goes red (the agent is never told).
 */
import { AGENT_CARD_QUERIES } from '../../../trust-tasks/module/vtiCardVault'
import { agentRecord, FIXTURE_NOW } from '../../testing/fixtures'
import type { AgentConnection } from '../../types'
import { buildEnvelope, readEnvelope } from '../envelope'
import { credentialItemKey } from '../give'
import { type GivenCredential, type GivenStore, valueDigest } from '../givenStore'
import {
  descriptorsOf,
  GIVEN_STATUS_FILTERS,
  isFilteredQuery,
  queryDescriptors,
  reconcileGivenCredentials,
  type ReconcileGivenPorts,
  removalIntentKey,
  type RemovalIntent,
  type RemovalIntentStore,
  removalReason,
  removedLineText,
  type TellAgent,
  type VaultDescriptor,
  type VaultQueryFilter,
} from '../reconcile'

const AGENT = agentRecord()
const EDUCATION = 'keyring-memory-educat1on'
const ISSUER = 'did:webvh:QmIssuer:issuer.example'
const CREDENTIAL = 'urn:uuid:membership-did-key'
const KEY = credentialItemKey(CREDENTIAL)
const DAY = 24 * 60 * 60 * 1000

/** The envelope K23-c wrote for the credential: a Data Integrity presentation disclosing its two claims. */
function givenText(audience = AGENT.agentDid): string {
  const built = buildEnvelope({
    credentialId: CREDENTIAL,
    name: 'Member',
    format: 'eddsa-jcs-2022',
    issuer: ISSUER,
    presentation: {
      type: ['VerifiablePresentation'],
      verifiableCredential: [
        { credentialSubject: { id: 'did:key:z6MkHeldByTheVta', givenName: 'Ada', memberOf: 'Lab community' } },
      ],
    },
    disclosed: ['givenName', 'memberOf'],
    audience,
    givenAt: new Date(FIXTURE_NOW - DAY).toISOString(),
    givenFor: 'Sign me up for the lab meetings',
  })
  if ('tooLarge' in built) throw new Error('fixture too large')
  return built.text
}

const recordFor = (agent: AgentConnection, overrides: Partial<GivenCredential> = {}): GivenCredential => ({
  agentId: agent.id,
  memoryId: EDUCATION,
  key: KEY,
  credentialId: CREDENTIAL,
  name: 'Member',
  givenAt: new Date(FIXTURE_NOW - DAY).toISOString(),
  digest: valueDigest(givenText(agent.agentDid)),
  format: 'eddsa-jcs-2022',
  issuer: ISSUER,
  givenFor: 'Sign me up for the lab meetings',
  audience: agent.agentDid,
  ...overrides,
})

type Item = { value: string; version: number }

function setup(
  options: {
    agents?: AgentConnection[]
    given?: GivenCredential[]
    status?: VaultDescriptor | 'noAnswer'
    item?: string | null
    tell?: boolean
  } = {}
) {
  const agents = options.agents ?? [AGENT]
  const items = new Map<string, Item>()
  let version = 0
  const seed = (contextId: string, key: string, value: string) =>
    items.set(`${contextId}|${key}`, { value, version: ++version })
  if (options.item !== null) seed(EDUCATION, KEY, options.item ?? givenText())
  const puts: { contextId: string; key: string; value: string; expectedVersion?: number }[] = []
  let putFails = false

  const givenMap = new Map<string, GivenCredential>()
  const k = (a: string, m: string, c: string) => `${a}|${m}|${c}`
  for (const g of options.given ?? agents.map((a) => recordFor(a)))
    givenMap.set(k(g.agentId, g.memoryId, g.credentialId), g)
  const given: GivenStore = {
    list: async () => [...givenMap.values()],
    get: async (a, m, c) => givenMap.get(k(a, m, c)),
    put: async (r) => void givenMap.set(k(r.agentId, r.memoryId, r.credentialId), r),
  }

  const intentMap = new Map<string, RemovalIntent>()
  const intents: RemovalIntentStore = {
    list: async () => [...intentMap.values()],
    put: async (i) => void intentMap.set(removalIntentKey(i.agentId, i.memoryId, i.key), i),
    remove: async (a, m, key) => void intentMap.delete(removalIntentKey(a, m, key)),
  }

  const told: { agentId: string; text: string; item: { memoryId: string; itemKey: string } }[] = []
  let tellFails = false
  const tell: TellAgent = async (agentId, text, item) => {
    if (tellFails) throw new Error('the app stopped before the line was handed over')
    told.push({ agentId, text, item })
    return { result: 'sent' }
  }

  let status = options.status ?? { status: 'valid', lifecycle: 'active' }
  const queries: string[][] = []
  const ports: ReconcileGivenPorts = {
    clock: () => FIXTURE_NOW,
    connections: { list: async () => agents },
    given,
    descriptors: async (ids) => {
      queries.push(ids)
      if (status === 'noAnswer') throw new Error('no answer')
      return new Map(ids.map((id) => [id, status as VaultDescriptor]))
    },
    memory: {
      get: async ({ contextId, key }) => items.get(`${contextId}|${key}`),
      put: async (item) => {
        puts.push(item)
        if (putFails) throw new Error('no answer')
        const at = `${item.contextId}|${item.key}`
        if (item.expectedVersion !== undefined && items.get(at)?.version !== item.expectedVersion)
          throw new Error('vta/memory/put:versionConflict')
        items.set(at, { value: item.value, version: ++version })
        return { version }
      },
    },
    memoryName: async (id) => (id === EDUCATION ? 'Education' : undefined),
    intents,
    ...(options.tell === false ? {} : { tell }),
  }
  return {
    ports,
    items,
    puts,
    seed,
    givenMap,
    intentMap,
    told,
    queries,
    item: () => items.get(`${EDUCATION}|${KEY}`),
    setStatus: (next: VaultDescriptor | 'noAnswer') => {
      status = next
    },
    failTell: (on: boolean) => {
      tellFails = on
    },
    failPut: (on: boolean) => {
      putFails = on
    },
    withTell: () => {
      ports.tell = tell
    },
  }
}

const REVOKED: VaultDescriptor = { status: 'revoked', lifecycle: 'active' }
const REVOKED_LINE = removedLineText('Member', 'Education', 'revoked')

describe('a revoked credential (ruling 4: the marker; ruling 5: the line)', () => {
  it("its item becomes the marker at the item's version, and one chat line is sent", async () => {
    const t = setup({ status: REVOKED })
    const versionBefore = t.item()!.version
    const outcome = await reconcileGivenCredentials(t.ports)
    expect(t.puts).toEqual([
      { contextId: EDUCATION, key: KEY, value: expect.any(String), expectedVersion: versionBefore },
    ])
    const read = readEnvelope(t.item()!.value)
    expect(read).toMatchObject({ ok: true, state: 'revoked' })
    expect(read.ok && read.envelope).toMatchObject({
      credentialId: CREDENTIAL,
      name: 'Member',
      audience: AGENT.agentDid,
      claims: {},
      revoked: { at: new Date(FIXTURE_NOW).toISOString(), reason: 'revoked' },
    })
    expect(read.ok && read.envelope.presentation).toBeUndefined()
    // The marker holds no claim value.
    expect(t.item()!.value).not.toContain('Ada')
    expect(t.told).toEqual([{ agentId: AGENT.id, text: REVOKED_LINE, item: { memoryId: EDUCATION, itemKey: KEY } }])
    const record = t.givenMap.values().next().value as GivenCredential
    expect(record.removed).toEqual({ at: new Date(FIXTURE_NOW).toISOString(), reason: 'revoked' })
    expect(record.digest).toBe(valueDigest(t.item()!.value))
    expect(t.intentMap.size).toBe(0)
    expect(outcome).toMatchObject({ marked: [`${AGENT.id}|${EDUCATION}|${CREDENTIAL}`], told: [expect.any(String)] })
  })

  it('control: a valid credential writes nothing and sends nothing', async () => {
    const t = setup({ status: { status: 'valid', lifecycle: 'active' } })
    const before = t.item()!.value
    const outcome = await reconcileGivenCredentials(t.ports)
    expect(t.puts).toEqual([])
    expect(t.told).toEqual([])
    expect(t.item()!.value).toBe(before)
    expect(outcome).toEqual({ marked: [], changed: [], told: [], waiting: [] })
  })

  it('the line is the words of §6, naming the credential and the memory', () => {
    expect(REVOKED_LINE).toBe(
      'Keyring: "Member" was revoked, so it has been removed from the memory "Education". Stop using what it said.'
    )
    // control: an expired credential has its own (PROPOSED) line.
    expect(removedLineText('Member', 'Education', 'expired')).toContain('has expired')
  })
})

describe('re-running (not atomic, §3.15)', () => {
  it('a second reconcile writes no second marker and sends no second line', async () => {
    const t = setup({ status: REVOKED })
    await reconcileGivenCredentials(t.ports)
    await reconcileGivenCredentials(t.ports)
    expect(t.puts).toHaveLength(1)
    expect(t.told).toHaveLength(1)
  })

  it('control: a crash after the marker and before the message sends it once on the next run', async () => {
    const t = setup({ status: REVOKED })
    t.failTell(true)
    const first = await reconcileGivenCredentials(t.ports)
    expect(first.marked).toHaveLength(1)
    expect(first.waiting).toHaveLength(1)
    expect(t.told).toEqual([])
    expect(t.intentMap.size).toBe(1)
    t.failTell(false)
    await reconcileGivenCredentials(t.ports)
    await reconcileGivenCredentials(t.ports)
    expect(t.told).toEqual([{ agentId: AGENT.id, text: REVOKED_LINE, item: { memoryId: EDUCATION, itemKey: KEY } }])
    // The marker is not written again.
    expect(t.puts).toHaveLength(1)
  })

  it('with no control bound the line waits, and is sent by the first reconcile that has one', async () => {
    const t = setup({ status: REVOKED, tell: false })
    expect((await reconcileGivenCredentials(t.ports)).waiting).toHaveLength(1)
    expect(t.told).toEqual([])
    t.withTell()
    await reconcileGivenCredentials(t.ports)
    expect(t.told).toHaveLength(1)
  })

  it('a put that gets no answer leaves the record unmarked and the agent untold; the next run does both', async () => {
    const t = setup({ status: REVOKED })
    t.failPut(true)
    const first = await reconcileGivenCredentials(t.ports)
    expect(first.marked).toEqual([])
    // Told only once the marker is written: the intent waits.
    expect(t.told).toEqual([])
    expect(t.intentMap.size).toBe(1)
    t.failPut(false)
    await reconcileGivenCredentials(t.ports)
    expect(readEnvelope(t.item()!.value)).toMatchObject({ ok: true, state: 'revoked' })
    expect(t.told).toHaveLength(1)
  })

  it('an item already a marker for the credential is not written again; the record is marked', async () => {
    const t = setup({ status: REVOKED })
    await reconcileGivenCredentials(t.ports)
    const marker = t.item()!.value
    // The phone lost its record's mark (say, restored from before): the item already says it.
    const record = t.givenMap.values().next().value as GivenCredential
    t.givenMap.set([...t.givenMap.keys()][0], { ...recordFor(AGENT), digest: record.digest })
    await reconcileGivenCredentials(t.ports)
    expect(t.puts).toHaveLength(1)
    expect(t.item()!.value).toBe(marker)
    expect((t.givenMap.values().next().value as GivenCredential).removed?.reason).toBe('revoked')
  })
})

describe('a changed item (ruling 6)', () => {
  it('a value that is not what Keyring wrote is changed, and is not overwritten', async () => {
    const t = setup({ item: 'the agent rewrote this' })
    const outcome = await reconcileGivenCredentials(t.ports)
    expect(outcome.changed).toEqual([`${AGENT.id}|${EDUCATION}|${CREDENTIAL}`])
    expect(t.puts).toEqual([])
    expect(t.item()!.value).toBe('the agent rewrote this')
    expect((t.givenMap.values().next().value as GivenCredential).changedAt).toBe(new Date(FIXTURE_NOW).toISOString())
    expect(t.told).toEqual([])
  })

  it('control: the same value is valid, and a changed flag left from before is cleared', async () => {
    const t = setup()
    const key = [...t.givenMap.keys()][0]
    t.givenMap.set(key, { ...recordFor(AGENT), changedAt: new Date(FIXTURE_NOW - DAY).toISOString() })
    const outcome = await reconcileGivenCredentials(t.ports)
    expect(outcome.changed).toEqual([])
    expect(t.givenMap.get(key)).not.toHaveProperty('changedAt')
    expect(t.puts).toEqual([])
  })

  it('an item the agent deleted is changed too', async () => {
    const t = setup({ item: null })
    expect((await reconcileGivenCredentials(t.ports)).changed).toHaveLength(1)
    expect(t.puts).toEqual([])
  })

  it('a revoked credential whose item was changed is still marked: removing the content wins', async () => {
    const t = setup({ status: REVOKED, item: 'the agent rewrote this, with Ada in it' })
    await reconcileGivenCredentials(t.ports)
    expect(readEnvelope(t.item()!.value)).toMatchObject({ ok: true, state: 'revoked' })
    expect(t.item()!.value).not.toContain('Ada')
    expect(t.told).toHaveLength(1)
  })

  it('a revoked credential whose item the agent deleted gets the marker, written with no expectedVersion', async () => {
    const t = setup({ status: REVOKED, item: null })
    await reconcileGivenCredentials(t.ports)
    expect(t.puts).toEqual([{ contextId: EDUCATION, key: KEY, value: expect.any(String) }])
    expect(readEnvelope(t.item()!.value)).toMatchObject({ ok: true, state: 'revoked' })
  })
})

describe('the agent (no message to a revoked one)', () => {
  it("a revoked agent's items are marked, and no message is sent to it", async () => {
    const revoked = agentRecord({ state: 'revoked' })
    const t = setup({ agents: [revoked], status: REVOKED })
    const outcome = await reconcileGivenCredentials(t.ports)
    expect(readEnvelope(t.item()!.value)).toMatchObject({ ok: true, state: 'revoked' })
    expect(outcome.marked).toHaveLength(1)
    expect(t.told).toEqual([])
    expect(t.intentMap.size).toBe(0)
  })

  it('control: an active agent is told', async () => {
    const t = setup({ agents: [AGENT], status: REVOKED })
    await reconcileGivenCredentials(t.ports)
    expect(t.told.map((c) => c.agentId)).toEqual([AGENT.id])
  })

  it('an expired agent (past its entry) has its items marked and is not told', async () => {
    const expired = agentRecord({ expiresAt: new Date(FIXTURE_NOW - DAY).toISOString() })
    const t = setup({ agents: [expired], status: REVOKED })
    await reconcileGivenCredentials(t.ports)
    expect(readEnvelope(t.item()!.value)).toMatchObject({ ok: true, state: 'revoked' })
    expect(t.told).toEqual([])
  })

  it('a line owed to an agent revoked since is dropped, never sent', async () => {
    const t = setup({ status: REVOKED })
    t.failTell(true)
    await reconcileGivenCredentials(t.ports)
    expect(t.intentMap.size).toBe(1)
    t.failTell(false)
    t.ports.connections = { list: async () => [{ ...AGENT, state: 'revoked' }] }
    await reconcileGivenCredentials(t.ports)
    expect(t.told).toEqual([])
    expect(t.intentMap.size).toBe(0)
  })

  it('a line owed for a credential given again since is dropped', async () => {
    const t = setup({ status: REVOKED })
    t.failTell(true)
    await reconcileGivenCredentials(t.ports)
    t.failTell(false)
    // K23-c's re-give overwrote the marker and wrote a fresh record.
    const key = [...t.givenMap.keys()][0]
    t.givenMap.set(key, recordFor(AGENT, { givenAt: new Date(FIXTURE_NOW + 1000).toISOString() }))
    t.setStatus({ status: 'valid', lifecycle: 'active' })
    await reconcileGivenCredentials(t.ports)
    expect(t.told).toEqual([])
    expect(t.intentMap.size).toBe(0)
  })
})

describe("the vault's status", () => {
  it('one query for every credential still in a memory, none for one already marked', async () => {
    const t = setup({ status: REVOKED })
    await reconcileGivenCredentials(t.ports)
    expect(t.queries).toEqual([[CREDENTIAL]])
    await reconcileGivenCredentials(t.ports)
    expect(t.queries).toHaveLength(1)
  })

  it('expired by the vault marks the item expired, with its own line', async () => {
    const t = setup({ status: { status: 'expired', lifecycle: 'active' } })
    await reconcileGivenCredentials(t.ports)
    expect(readEnvelope(t.item()!.value)).toMatchObject({ ok: true, state: 'expired' })
    expect(t.told[0].text).toBe(removedLineText('Member', 'Education', 'expired'))
  })

  it("a validUntil the phone's clock has passed marks it expired, even with the vault unreachable", async () => {
    const t = setup({
      given: [recordFor(AGENT, { validUntil: new Date(FIXTURE_NOW - 1000).toISOString() })],
      status: 'noAnswer',
    })
    await reconcileGivenCredentials(t.ports)
    expect(readEnvelope(t.item()!.value)).toMatchObject({ ok: true, state: 'expired' })
  })

  it('control: unknown changes nothing, nor does a vault that does not answer', async () => {
    const unknown = setup({ status: { status: 'unknown', lifecycle: 'active' } })
    await reconcileGivenCredentials(unknown.ports)
    expect(unknown.puts).toEqual([])
    const silent = setup({ status: 'noAnswer' })
    await reconcileGivenCredentials(silent.ports)
    expect(silent.puts).toEqual([])
    expect(silent.told).toEqual([])
  })

  it('removalReason: revoked, a lifecycle not active, expired, and validUntil by the clock', () => {
    const now = FIXTURE_NOW
    expect(removalReason({ status: 'revoked' }, {}, now)).toBe('revoked')
    expect(removalReason({ status: 'valid', lifecycle: 'archived' }, {}, now)).toBe('revoked')
    expect(removalReason({ status: 'valid', lifecycle: 'deleted' }, {}, now)).toBe('revoked')
    expect(removalReason({ status: 'expired' }, {}, now)).toBe('expired')
    expect(removalReason({ status: 'valid', validUntil: new Date(now - 1).toISOString() }, {}, now)).toBe('expired')
    expect(removalReason(undefined, { validUntil: new Date(now - 1).toISOString() }, now)).toBe('expired')
    // control: valid, active and in date stays; so does a credential the answer does not list.
    expect(removalReason({ status: 'valid', lifecycle: 'active' }, { validUntil: '2099-01-01T00:00:00Z' }, now)).toBe(
      undefined
    )
    expect(removalReason(undefined, {}, now)).toBeUndefined()
    expect(removalReason({ status: 'unknown' }, {}, now)).toBeUndefined()
  })

  it("descriptorsOf reads the query's descriptors by id", () => {
    expect(
      descriptorsOf({
        credentials: [
          { id: 'a', status: 'revoked', lifecycle: 'active', validUntil: '2030-01-01T00:00:00Z', other: 1 },
          { id: 'b', status: 'valid' },
          { status: 'valid' },
          'junk',
        ],
      })
    ).toEqual(
      new Map([
        ['a', { status: 'revoked', lifecycle: 'active', validUntil: '2030-01-01T00:00:00Z' }],
        ['b', { status: 'valid' }],
      ])
    )
    // control: an answer that is not a listing is no descriptor.
    expect(descriptorsOf(undefined).size).toBe(0)
    expect(descriptorsOf({ credentials: 'x' }).size).toBe(0)
  })
})

describe('the vault query is never sent with an empty filter (K23-d-Q)', () => {
  const QUERY_01 = 'https://trusttasks.org/spec/vault/credentials/query/0.1'
  const FILTERS: VaultQueryFilter[] = [{ purpose: 'membership' }, { type: 'AuthorityCredential' }]

  /** A VTA whose every query lists `listed`, recording each payload; one with no scanned member is refused. */
  function vault(listed: Record<string, unknown>[]) {
    const sent: { type: string; payload: Record<string, unknown> }[] = []
    const task = async (type: string, payload: Record<string, unknown>) => {
      sent.push({ type, payload })
      if (!isFilteredQuery(payload)) throw new Error('vault/credentials/query:filterRequired')
      return { credentials: listed }
    }
    return { sent, task }
  }

  it('sends one filtered query per filter, each with the lifecycle modifiers, and none empty', async () => {
    const v = vault([{ id: CREDENTIAL, types: ['VerifiableCredential'], status: 'valid' }])
    await queryDescriptors(v.task, FILTERS, [CREDENTIAL])
    expect(v.sent).toEqual([
      { type: QUERY_01, payload: { purpose: 'membership', includeArchived: true, includeDeleted: true } },
      { type: QUERY_01, payload: { type: 'AuthorityCredential', includeArchived: true, includeDeleted: true } },
    ])
    expect(v.sent.every((s) => isFilteredQuery(s.payload))).toBe(true)
  })

  it("the filters the services send are AGENT_CARD_QUERIES', and each names a member the VTA scans on", () => {
    expect(GIVEN_STATUS_FILTERS).toEqual(AGENT_CARD_QUERIES)
    expect(GIVEN_STATUS_FILTERS.length).toBeGreaterThan(0)
    for (const filter of GIVEN_STATUS_FILTERS) expect(isFilteredQuery(filter)).toBe(true)
  })

  it('a filter with no scanned member is refused before any query; control: none sent with no credential', async () => {
    const unfiltered: VaultQueryFilter[] = [{}, { subjectDid: 'did:key:z6MkHeldByTheVta' }, { purpose: '' }]
    for (const bad of unfiltered) {
      const v = vault([])
      await expect(queryDescriptors(v.task, [FILTERS[0], bad], [CREDENTIAL])).rejects.toThrow(/unfiltered/)
      expect(v.sent).toEqual([])
    }
    const v = vault([])
    expect((await queryDescriptors(v.task, FILTERS, [])).size).toBe(0)
    expect(v.sent).toEqual([])
  })

  it('control: a given record still reads as revoked or expired through the filtered queries', async () => {
    const listed = [
      { id: 'urn:uuid:revoked', types: [], status: 'revoked' },
      { id: 'urn:uuid:expired', types: [], status: 'expired' },
      { id: 'urn:uuid:archived', types: [], status: 'valid', lifecycle: 'archived' },
      { id: 'urn:uuid:valid', types: [], status: 'valid' },
      { id: 'urn:uuid:not-asked', types: [], status: 'revoked' },
    ]
    const asked = ['urn:uuid:revoked', 'urn:uuid:expired', 'urn:uuid:archived', 'urn:uuid:valid', 'urn:uuid:unlisted']
    const read = await queryDescriptors(vault(listed).task, FILTERS, asked)
    expect([...read.keys()]).toEqual(asked.slice(0, 4))
    const reason = (id: string) => removalReason(read.get(id), {}, FIXTURE_NOW)
    expect(reason('urn:uuid:revoked')).toBe('revoked')
    expect(reason('urn:uuid:expired')).toBe('expired')
    expect(reason('urn:uuid:archived')).toBe('revoked')
    expect(reason('urn:uuid:valid')).toBeUndefined()
    // Absence is never removal: a credential no filter lists stays.
    expect(reason('urn:uuid:unlisted')).toBeUndefined()
  })

  it('a query the VTA does not answer throws, so the reconcile falls back to the clock', async () => {
    const task = async () => {
      throw new Error('no answer')
    }
    await expect(queryDescriptors(task, FILTERS, [CREDENTIAL])).rejects.toThrow('no answer')
  })
})

describe('two agents sharing one memory item', () => {
  it('the item is marked once and each active agent is told', async () => {
    const other = agentRecord({ id: 'did:key:z6MkOtherAgent', agentDid: 'did:key:z6MkOtherAgent', name: 'Other' })
    const t = setup({ agents: [AGENT, other], status: REVOKED })
    // Both records hold the item's digest (K23-c keeps them in step).
    const digest = valueDigest(t.item()!.value)
    for (const [key, g] of t.givenMap) t.givenMap.set(key, { ...g, digest })
    await reconcileGivenCredentials(t.ports)
    expect(t.puts).toHaveLength(1)
    expect(t.told.map((c) => c.agentId).sort()).toEqual([AGENT.id, other.id].sort())
  })
})
