/**
 * The pairing machine (plan §3.2, §3.10, §7.2) with every dependency faked: the clock, the resolver, the
 * `auth/oob` transport (a fake until VTI serves `deviceEnrol`, ledger AC-36; the real one is step 7.5), the
 * VTA's listing, the spent-request store and the lockout's store.
 */
import { LOCKOUT_THRESHOLD, LockoutStore, PairingLockout } from '../lockout'
import {
  AgentAclScope,
  AgentConnectChoice,
  ClaimOutcome,
  EntryReader,
  GrantOutcome,
  ListedEntry,
  NO_MEMORY_CAPABILITIES,
  MATCH_NUMBER_DIGITS,
  NOT_FINISHED_AFTER_MS,
  PAIRING_FAILURE_COPY,
  PairingLink,
  PairingMachine,
  PairingState,
  PairingTransport,
  ProveOutcome,
  SpentRequestStore,
  TEMPORARY_GRANT_MS,
  aclScopeFor,
  lockedCopy,
} from '../pairing'
import { handleWithSuffix } from '../handle'
import { personaSigningKeyId } from '../driver'

const VTA = 'did:webvh:QmVtaScid:vta.example.org'
const OTHER_VTA = 'did:webvh:QmOtherScid:vta.other.example'
const PERSONA = 'did:webvh:QmPersona:persona.example.org'
/** The persona's signing key as its VTA names it (the persona record's `vtaKeyIds.signing`), as a room add lists it. */
const PERSONA_KEY_ID = "m/26'/2'/2'/1'"
/** The persona's VTA keyId, as `AgentConnectDriver` passes it from `connectedAgentsServices` (the persona record). */
const personaKeyIdOfRecord = async (did: string): Promise<string> => {
  if (did !== PERSONA) throw new Error(`no VTA signing keyId recorded for persona ${did}`)
  return PERSONA_KEY_ID
}
const K_T = 'did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK'
const K_A = 'did:key:z6MkiTBz1ymuepAQ4HEHYSF1H8quG5GLVVQR3djdX3mDooWp'
const ID = 'q3Vn7Zk2Xo9Rt1LwPb4HdA'
const MIN = 60 * 1000
const T0 = Date.parse('2026-11-25T12:00:00Z')
/** The entry's expiry as every grant here sets it (approved at T0): carried by each cleanup (#1060 finding 24, 3A). */
const GRANTED_UNTIL = new Date(T0 + TEMPORARY_GRANT_MS).toISOString()
/** What the fakes put where a careless machine would copy it: it must never reach a state. */
const NUMBER_SENTINEL = '7391'

const choice = (over: Partial<AgentConnectChoice> = {}): AgentConnectChoice => ({
  name: 'Notes helper',
  ownerPersonaDid: PERSONA,
  memoryContexts: ['keyring-memory-abcdefghij'],
  purposes: ['personalisation', 'taskExecution'],
  ...over,
})

const oobLink = (over: Partial<Extract<PairingLink, { kind: 'oob' }>> = {}): PairingLink => ({
  kind: 'oob',
  vtaDid: VTA,
  requestId: ID,
  exp: Math.floor(T0 / 1000) + 300,
  ...over,
})

const fallbackLink = (): PairingLink => ({
  kind: 'fallback',
  agentDid: K_T,
  requestId: ID,
  exp: Math.floor(T0 / 1000) + 300,
})

class FakeTransport implements PairingTransport {
  public calls: string[] = []
  public grants: AgentAclScope[] = []
  public claimAnswer: ClaimOutcome = {
    ok: true,
    vtaDid: VTA,
    purpose: 'deviceEnrol',
    decisionDeadline: T0 + 5 * MIN,
    // a member the specification does not give the approver: must be ignored
    ...({ matchNumber: NUMBER_SENTINEL } as object),
  } as ClaimOutcome
  public proveAnswer: ProveOutcome = {
    ok: true,
    disclosure: {
      requester: 'Claude Code on laptop',
      sameNetwork: true,
      starterDid: K_T,
      ...({ number: NUMBER_SENTINEL } as object),
    },
  }
  public grantAnswer: GrantOutcome = { ok: true }
  public async claim(vtaDid: string, requestId: string) {
    this.calls.push(`claim ${vtaDid} ${requestId}`)
    return this.claimAnswer
  }
  public async prove(_v: string, _r: string, digits: string) {
    this.calls.push(`prove ${digits}`)
    return this.proveAnswer
  }
  public async grant(_v: string, _r: string, scope: AgentAclScope) {
    this.calls.push('grant')
    this.grants.push(scope)
    return this.grantAnswer
  }
  public async decline(_v: string, requestId: string) {
    this.calls.push(`decline ${requestId}`)
  }
  public async grantFallback(_v: string, subject: string, scope: AgentAclScope) {
    this.calls.push(`grantFallback ${subject}`)
    this.grants.push(scope)
    return this.grantAnswer
  }
}

/**
 * A reader over a whole listing, as a VTA answers one. An entry is found only by its subject, or by a deviceId the
 * asker already knows; `all` gives every entry and whether every page was read. Unlike {@link FakeEntries}, it never
 * hands over an entry it was not asked for, so it shows whether Keyring can find an entry at all.
 */
class ListingEntries implements EntryReader {
  public entries: ListedEntry[] = []
  public complete = true
  public reachable = true
  public allAsked = 0
  /** A subject the query by key does not find though the whole list shows it: the two reads disagree. */
  public unseenByFind?: string
  public async find(query: { subject: string; deviceId?: string }) {
    if (!this.reachable) return { reachable: false as const }
    if (query.subject === this.unseenByFind && !query.deviceId) return { reachable: true as const, entry: undefined }
    const entry =
      (query.deviceId ? this.entries.find((e) => e.deviceId === query.deviceId) : undefined) ??
      this.entries.find((e) => e.subject === query.subject)
    return { reachable: true as const, entry }
  }
  public async all() {
    this.allAsked += 1
    if (!this.reachable) return { reachable: false as const }
    return { reachable: true as const, complete: this.complete, entries: [...this.entries] }
  }
}

/**
 * The entry Keyring can already find: handed over whatever is asked, as when its deviceId was learned while it was
 * still under `K_t`. It does not model the lookup; {@link ListingEntries} does.
 */
class FakeEntries implements EntryReader {
  public entry?: ListedEntry
  public reachable = true
  public async find() {
    return this.reachable ? { reachable: true as const, entry: this.entry } : { reachable: false as const }
  }
}

class MemorySpent implements SpentRequestStore {
  public ids = new Set<string>()
  public async has(id: string) {
    return this.ids.has(id)
  }
  public async add(id: string) {
    this.ids.add(id)
  }
}

class MemoryLockoutStore implements LockoutStore {
  public times: number[] = []
  public async load() {
    return [...this.times]
  }
  public async save(t: number[]) {
    this.times = [...t]
  }
}

function setup(
  over: {
    administers?: string[]
    taken?: string[]
    ownVta?: string | undefined
    createAgentContext?: ConstructorParameters<typeof PairingMachine>[0]['createAgentContext']
    /** A reader in place of {@link FakeEntries}; the test keeps its own reference to it. */
    reader?: EntryReader
    removeAgentContext?: ConstructorParameters<typeof PairingMachine>[0]['removeAgentContext']
    /** Absent: the persona record's VTA keyId, as the app's driver passes it. `null`: no dep at all. */
    personaKeyIdOf?: ((personaDid: string) => string | Promise<string>) | null
  } = {}
) {
  let now = T0
  const clock = () => now
  const transport = new FakeTransport()
  const entries = new FakeEntries()
  const spent = new MemorySpent()
  const lockoutStore = new MemoryLockoutStore()
  const history: PairingState[] = []
  const administered = over.administers ?? [VTA]
  const build = () =>
    new PairingMachine({
      clock,
      resolver: {
        administers: (did) => administered.includes(did),
        ownVta: () => ('ownVta' in over ? over.ownVta : VTA),
      },
      transport,
      entries: over.reader ?? entries,
      spent,
      lockout: new PairingLockout(lockoutStore, clock),
      takenHandles: () => over.taken ?? [],
      createAgentContext: over.createAgentContext,
      removeAgentContext: over.removeAgentContext,
      ...(over.personaKeyIdOf === null ? {} : { personaKeyIdOf: over.personaKeyIdOf ?? personaKeyIdOfRecord }),
      onTransition: (s) => history.push(s),
    })
  return {
    machine: build(),
    rebuild: build,
    transport,
    entries,
    spent,
    lockoutStore,
    history,
    advance: (ms: number) => {
      now += ms
    },
    now: () => now,
  }
}

/** The entry as the VTA lists it after a clean rotation to K_a, for the grant the machine sent. */
const rotated = (scope: AgentAclScope, over: Partial<ListedEntry> = {}): ListedEntry => ({
  subject: K_A,
  deviceId: 'dev-1',
  consumerKind: 'ai-agent',
  role: scope.role,
  contexts: [...scope.contexts],
  capabilities: scope.capabilities,
  keys: { scope: 'none' },
  purposes: [...scope.purposes],
  expiresAt: scope.expiresAt,
  ...over,
})

async function toApproval(t: ReturnType<typeof setup>, link: PairingLink = oobLink()) {
  await t.machine.start(choice())
  await t.machine.scan(link)
  if (link.kind === 'oob') await t.machine.enterNumber('42')
  expect(t.machine.state.phase).toBe('awaitingApproval')
}

describe('the auth/oob path, step by step', () => {
  it('start → scan (claim) → number (prove) → approve (grant) → enrolment confirmed', async () => {
    const t = setup()
    expect((await t.machine.start(choice())).phase).toBe('awaitingScan')
    expect((await t.machine.scan(oobLink())).phase).toBe('awaitingNumber')
    expect(t.transport.calls).toEqual([`claim ${VTA} ${ID}`])
    expect(await t.machine.enterNumber('42')).toEqual({ sent: true })
    expect(t.machine.state).toMatchObject({
      phase: 'awaitingApproval',
      disclosure: { requester: 'Claude Code on laptop', sameNetwork: true, starterDid: K_T },
    })
    expect((await t.machine.approve()).phase).toBe('awaitingEnrolment')

    // the entry of §3.3, temporary for 4 hours from the approval
    expect(t.transport.grants).toEqual([
      {
        role: 'application',
        contexts: ['keyring-memory-abcdefghij'],
        capabilities: { scope: 'listed', listed: ['memory-read', 'memory-write'] },
        keys: { scope: 'none' },
        purposes: ['personalisation', 'taskExecution'],
        expiresAt: new Date(T0 + TEMPORARY_GRANT_MS).toISOString(),
        label: 'Notes helper',
        consumerKind: 'ai-agent',
      },
    ])

    // step 10: still under K_t: waiting, and the deviceId is kept once listed
    t.entries.entry = { ...rotated(t.transport.grants[0]), subject: K_T }
    expect(await t.machine.checkEnrolment()).toMatchObject({ phase: 'awaitingEnrolment', deviceId: 'dev-1' })
    // rotated to K_a with every limit kept: confirmed, with the handle fixed now
    t.entries.entry = rotated(t.transport.grants[0])
    expect(await t.machine.checkEnrolment()).toEqual({
      phase: 'confirmed',
      agent: {
        name: 'Notes helper',
        handle: handleWithSuffix('Notes helper', K_A, 4),
        agentDid: K_A,
        deviceId: 'dev-1',
        vtaDid: VTA,
        ownerPersonaDid: PERSONA,
        contexts: ['keyring-memory-abcdefghij'],
        memoryContexts: ['keyring-memory-abcdefghij'],
        capabilities: { scope: 'listed', listed: ['memory-read', 'memory-write'] },
        purposes: ['personalisation', 'taskExecution'],
        expiresAt: new Date(T0 + TEMPORARY_GRANT_MS).toISOString(),
        grantType: 'temporary',
        contextsToAdd: [],
      },
    })
  })

  it('never holds the match number: nothing the VTA sends beyond the disclosure reaches any state', async () => {
    const t = setup()
    await toApproval(t)
    expect(JSON.stringify(t.history)).not.toContain(NUMBER_SENTINEL)
    // control: the sentinel is in what the fakes answered
    expect(JSON.stringify([t.transport.claimAnswer, t.transport.proveAnswer])).toContain(NUMBER_SENTINEL)
  })

  it('with no memory chosen: the agent context alone, and the least a VTA can hold (memory-read)', async () => {
    const t = setup()
    await t.machine.start(choice({ memoryContexts: [], agentContext: 'keyring-memory-zzzzzzzzzz' }))
    await t.machine.scan(oobLink())
    await t.machine.enterNumber('42')
    await t.machine.approve()
    expect(t.transport.grants[0]).toMatchObject({
      contexts: ['keyring-memory-zzzzzzzzzz'],
      capabilities: { scope: 'listed', listed: ['memory-read'] },
    })
  })
})

describe('the number: typed, exactly MATCH_NUMBER_DIGITS digits, one attempt', () => {
  it(`is ${MATCH_NUMBER_DIGITS} digits today (auth/oob MatchNumber)`, () => {
    expect(MATCH_NUMBER_DIGITS).toBe(2)
  })

  it.each(['4', '423', '4a', ' 42', ''])('%j is not sent and uses no attempt', async (digits) => {
    const t = setup()
    await t.machine.start(choice())
    await t.machine.scan(oobLink())
    expect(await t.machine.enterNumber(digits)).toEqual({ sent: false, reason: 'needs-digits', digits: 2 })
    expect(t.transport.calls.filter((c) => c.startsWith('prove'))).toEqual([])
    expect(t.machine.state.phase).toBe('awaitingNumber')
    // control: the right length is sent
    await t.machine.enterNumber('07')
    expect(t.transport.calls).toContain('prove 07')
  })

  it('a wrong number ends the pairing, counts toward the lockout, spends the request, and allows no second try', async () => {
    const t = setup()
    t.transport.proveAnswer = { ok: false, refused: 'numberMismatch' }
    await t.machine.start(choice())
    await t.machine.scan(oobLink())
    await t.machine.enterNumber('42')
    expect(t.machine.state).toMatchObject({ phase: 'failed', reason: 'wrong-number', lockout: { locked: false } })
    expect(t.lockoutStore.times).toHaveLength(1)
    expect(t.spent.ids.has(ID)).toBe(true)
    await expect(t.machine.enterNumber('43')).rejects.toThrow('enterNumber in phase failed')
  })
})

describe('the lockout', () => {
  async function wrongOnce(t: ReturnType<typeof setup>, id: string) {
    const machine = t.rebuild()
    await machine.start(choice())
    await machine.scan(oobLink({ requestId: id }))
    await machine.enterNumber('42')
    return machine
  }
  const ids = ['AAAAAAAAAAAAAAAAAAAAAA', 'BBBBBBBBBBBBBBBBBBBBBA', 'CCCCCCCCCCCCCCCCCCCCCA', 'DDDDDDDDDDDDDDDDDDDDDA']

  it('three wrong numbers within 60 minutes lock "Connect an agent" for 15 minutes, across a restart', async () => {
    const t = setup()
    t.transport.proveAnswer = { ok: false, refused: 'numberMismatch' }
    await wrongOnce(t, ids[0])
    t.advance(MIN)
    await wrongOnce(t, ids[1])
    t.advance(MIN)
    const third = await wrongOnce(t, ids[2])
    expect(third.state).toMatchObject({ phase: 'failed', lockout: { locked: true, minutesLeft: 15 } })
    // a fresh machine (a restart) over the same store is locked at start
    const after = t.rebuild()
    expect(await after.start(choice())).toMatchObject({ phase: 'locked', lockout: { minutesLeft: 15 } })
    expect(lockedCopy(15)).toBe('Too many wrong numbers. Try again in 15 minutes.')
    // and free once the 15 minutes are over
    t.advance(15 * MIN)
    expect((await t.rebuild().start(choice())).phase).toBe('awaitingScan')
  })

  it('a cancel, a decline and a foreign VTA do not count', async () => {
    const t = setup()
    await t.machine.start(choice())
    await t.machine.scan(oobLink())
    await t.machine.cancel()
    const foreign = t.rebuild()
    await foreign.start(choice())
    await foreign.scan(oobLink({ vtaDid: OTHER_VTA, requestId: ids[3] }))
    expect(t.lockoutStore.times).toEqual([])
  })
})

describe('the VTA must be one this Keyring administers', () => {
  it('a link whose _from is another VTA is refused and not claimed', async () => {
    const t = setup()
    await t.machine.start(choice())
    expect(await t.machine.scan(oobLink({ vtaDid: OTHER_VTA }))).toMatchObject({
      phase: 'failed',
      reason: 'foreign-vta',
    })
    expect(t.transport.calls).toEqual([])
    expect(PAIRING_FAILURE_COPY['foreign-vta']).toBe("This code is for a VTA you don't manage. Nothing was connected.")
  })

  it('a claim that names another VTA stops after the claim, with the decline sent', async () => {
    const t = setup({ administers: [VTA, OTHER_VTA] })
    t.transport.claimAnswer = { ok: true, vtaDid: OTHER_VTA, purpose: 'deviceEnrol', decisionDeadline: T0 + 5 * MIN }
    await t.machine.start(choice())
    expect(await t.machine.scan(oobLink())).toMatchObject({ phase: 'failed', reason: 'foreign-vta' })
    expect(t.transport.calls).toEqual([`claim ${VTA} ${ID}`, `decline ${ID}`])
  })

  it('a request for another purpose (a sign-in) is never approved as an enrolment', async () => {
    const t = setup()
    t.transport.claimAnswer = { ok: true, vtaDid: VTA, purpose: 'login', decisionDeadline: T0 + 5 * MIN }
    await t.machine.start(choice())
    expect(await t.machine.scan(oobLink())).toMatchObject({ phase: 'failed', reason: 'not-a-pairing-code' })
    expect(t.transport.calls).toContain(`decline ${ID}`)
  })
})

describe('a request is spent on first claim, cancel, wrong number and expiry, and never claimed twice', () => {
  it.each([
    ['first claim', async (t: ReturnType<typeof setup>) => t.machine.scan(oobLink())],
    [
      'cancel',
      async (t: ReturnType<typeof setup>) => {
        await t.machine.scan(oobLink())
        await t.machine.cancel()
      },
    ],
    [
      'expiry before the claim',
      async (t: ReturnType<typeof setup>) => {
        t.advance(10 * MIN)
        await t.machine.scan(oobLink())
      },
    ],
  ])('%s', async (_, act) => {
    const t = setup()
    await t.machine.start(choice())
    await act(t)
    expect(t.spent.ids.has(ID)).toBe(true)
    const again = t.rebuild()
    await again.start(choice())
    const claimsBefore = t.transport.calls.filter((c) => c.startsWith('claim')).length
    const result = await again.scan(oobLink({ exp: Math.floor(t.now() / 1000) + 300 }))
    expect(result).toMatchObject({ phase: 'failed', reason: 'spent' })
    expect(t.transport.calls.filter((c) => c.startsWith('claim'))).toHaveLength(claimsBefore)
  })

  it('control: an unused request is claimed', async () => {
    const t = setup()
    await t.machine.start(choice())
    expect((await t.machine.scan(oobLink())).phase).toBe('awaitingNumber')
  })
})

describe('expiry', () => {
  it('an unclaimed code past its deadline has expired, and is not claimed', async () => {
    const t = setup()
    await t.machine.start(choice())
    t.advance(5 * MIN)
    expect(await t.machine.scan(oobLink())).toEqual({ phase: 'expired' })
    expect(t.transport.calls).toEqual([])
    expect(PAIRING_FAILURE_COPY.expired).toBe('This code has expired. Run the command again.')
  })

  it('a claimed code past the decision window expires: the number is not sent', async () => {
    const t = setup()
    await t.machine.start(choice())
    await t.machine.scan(oobLink())
    t.advance(5 * MIN)
    await t.machine.enterNumber('42')
    expect(t.machine.state).toEqual({ phase: 'expired' })
    expect(t.transport.calls.some((c) => c.startsWith('prove'))).toBe(false)
  })

  it('tick ends a pairing whose window passed on Approve', async () => {
    const t = setup()
    await toApproval(t)
    t.advance(4 * MIN)
    expect((await t.machine.tick()).phase).toBe('awaitingApproval')
    t.advance(MIN)
    expect(await t.machine.tick()).toEqual({ phase: 'expired' })
  })
})

describe('refusals from the VTA (§3.10)', () => {
  it.each([
    ['expired', { phase: 'expired' }],
    ['spent', { phase: 'failed', reason: 'spent' }],
    ['unsupported', { phase: 'failed', reason: 'unsupported' }],
    ['unreachable', { phase: 'failed', reason: 'vta-unreachable' }],
  ] as const)('claim refused %s', async (refused, expected) => {
    const t = setup()
    t.transport.claimAnswer = { ok: false, refused }
    await t.machine.start(choice())
    expect(await t.machine.scan(oobLink())).toEqual(expected)
  })

  // A grant that got no answer may have been written: the entry it may have made is named for removal (al-8,
  // finding 4), unlike a refusal, which wrote none.
  it('grant unreachable: the entry it may have made is named for removal', async () => {
    const t = setup()
    await toApproval(t)
    t.transport.grantAnswer = { ok: false, refused: 'unreachable' }
    expect(await t.machine.approve()).toEqual({
      phase: 'failed',
      reason: 'vta-unreachable',
      cleanup: { vtaDid: VTA, subject: K_T, expiresAt: GRANTED_UNTIL },
    })
  })

  it('grant unreachable on the fallback: named the same, by the key the agent showed', async () => {
    const t = setup()
    await toApproval(t, fallbackLink())
    t.transport.grantAnswer = { ok: false, refused: 'unreachable' }
    expect(await t.machine.approve()).toMatchObject({ cleanup: { subject: K_T } })
  })

  it.each([
    ['outsideScope', 'grant-refused'],
    ['notAdministrator', 'grant-refused'],
  ] as const)('grant refused %s: no entry, "nothing changed"', async (refused, reason) => {
    const t = setup()
    await toApproval(t)
    t.transport.grantAnswer = { ok: false, refused }
    expect(await t.machine.approve()).toEqual({ phase: 'failed', reason })
    expect(PAIRING_FAILURE_COPY[reason]).toBe("We couldn't reach your VTA, so nothing changed.")
  })

  it('prove unreachable', async () => {
    const t = setup()
    t.transport.proveAnswer = { ok: false, refused: 'unreachable' }
    await t.machine.start(choice())
    await t.machine.scan(oobLink())
    await t.machine.enterNumber('42')
    expect(t.machine.state).toEqual({ phase: 'failed', reason: 'vta-unreachable' })
  })
})

describe('cancel and decline', () => {
  it('after the claim: the decline is sent and nothing is granted', async () => {
    const t = setup()
    await toApproval(t)
    expect(await t.machine.cancel()).toEqual({ phase: 'cancelled' })
    expect(t.transport.calls).toContain(`decline ${ID}`)
    expect(t.transport.grants).toEqual([])
  })

  it('after the grant: the entry made is named for removal', async () => {
    const t = setup()
    await toApproval(t)
    await t.machine.approve()
    expect(await t.machine.cancel()).toEqual({
      phase: 'cancelled',
      cleanup: { vtaDid: VTA, subject: K_T, expiresAt: GRANTED_UNTIL },
    })
  })
})

describe('the P0 fallback: scan the agent did:key, then acl/grant', () => {
  it('needs no claim and no number, grants for K_t, and confirms as the auth/oob path does', async () => {
    const t = setup()
    await toApproval(t, fallbackLink())
    expect(t.transport.calls).toEqual([])
    await t.machine.approve()
    expect(t.transport.calls).toEqual([`grantFallback ${K_T}`])
    expect(t.spent.ids.has(ID)).toBe(true)
    t.entries.entry = rotated(t.transport.grants[0])
    expect((await t.machine.checkEnrolment()).phase).toBe('confirmed')
  })

  it('with no VTA administered, it cannot grant', async () => {
    const t = setup({ ownVta: undefined })
    await t.machine.start(choice())
    expect(await t.machine.scan(fallbackLink())).toEqual({ phase: 'failed', reason: 'vta-unreachable' })
  })
})

describe('a grant that reports contexts the owner did not choose', () => {
  it('is refused, with the entry named for removal', async () => {
    const t = setup()
    await toApproval(t)
    t.transport.grantAnswer = { ok: true, subject: K_T, grantedContexts: ['keyring-memory-zzzzzzzzzz'] }
    expect(await t.machine.approve()).toEqual({
      phase: 'failed',
      reason: 'grant-refused',
      cleanup: { vtaDid: VTA, subject: K_T, expiresAt: GRANTED_UNTIL },
    })
  })

  it('an empty list of granted contexts is refused too, here and not later at step 10', async () => {
    const t = setup()
    await toApproval(t)
    t.transport.grantAnswer = { ok: true, subject: K_T, grantedContexts: [] }
    expect(await t.machine.approve()).toEqual({
      phase: 'failed',
      reason: 'grant-refused',
      cleanup: { vtaDid: VTA, subject: K_T, expiresAt: GRANTED_UNTIL },
    })
  })

  it('control: a subset of the choice is taken', async () => {
    const t = setup()
    await toApproval(t)
    t.transport.grantAnswer = { ok: true, subject: K_T, grantedContexts: ['keyring-memory-abcdefghij'] }
    expect((await t.machine.approve()).phase).toBe('awaitingEnrolment')
  })
})

describe('step 10: the entry as the VTA lists it', () => {
  async function granted() {
    const t = setup()
    await toApproval(t)
    await t.machine.approve()
    return t
  }

  it.each([
    ['lost its expiry', { expiresAt: undefined }],
    ['a later expiry', { expiresAt: new Date(T0 + 2 * TEMPORARY_GRANT_MS).toISOString() }],
    [
      'a wider capability',
      { capabilities: { scope: 'listed' as const, listed: ['memory-read', 'memory-write', 'room-present'] } },
    ],
    ['no consumer kind', { consumerKind: undefined }],
    ['another consumer kind', { consumerKind: 'application' }],
    ['another context', { contexts: ['keyring'] }],
    ['a signing scope', { keys: { scope: 'all' } }],
    ['another purpose', { purposes: ['personalisation', 'modelTraining'] }],
    ['no deviceId', { deviceId: undefined }],
  ])('a rotated entry that %s is failed and named for removal', async (_, over) => {
    const t = await granted()
    t.entries.entry = rotated(t.transport.grants[0], over as Partial<ListedEntry>)
    const s = await t.machine.checkEnrolment()
    expect(s).toMatchObject({ phase: 'failed', reason: 'rotation-lost-limits', cleanup: { vtaDid: VTA, subject: K_A } })
    // the rotated entry's own expiry, exactly: none when it lost it, the later one when moved, the grant's otherwise
    const expected = 'expiresAt' in over ? (over as { expiresAt?: string }).expiresAt : GRANTED_UNTIL
    expect((s as { cleanup?: { expiresAt?: string } }).cleanup?.expiresAt).toBe(expected)
  })

  it('control: the same entry with every limit kept is confirmed', async () => {
    const t = await granted()
    t.entries.entry = rotated(t.transport.grants[0])
    expect((await t.machine.checkEnrolment()).phase).toBe('confirmed')
  })

  describe("the room-added key set rule (fb-P1c): keys none, or listed as exactly the persona's signing key", () => {
    const PERSONA_KEY = PERSONA_KEY_ID
    const listedAs = (keys?: string[]) => ({ keys: { scope: 'listed', ...(keys ? { keys } : {}) } })

    it("a rotated entry whose keys are listed as exactly the persona's signing key is confirmed", async () => {
      const t = await granted()
      t.entries.entry = rotated(t.transport.grants[0], listedAs([PERSONA_KEY]))
      expect((await t.machine.checkEnrolment()).phase).toBe('confirmed')
    })

    it("control: `<persona>#key-0`, a fragment of its DID and not the VTA's keyId, is refused (lab run, #1328)", async () => {
      // control: taking `personaSigningKeyId(PERSONA)` as the persona's key makes this fail (confirmed).
      const t = await granted()
      t.entries.entry = rotated(t.transport.grants[0], listedAs([personaSigningKeyId(PERSONA)]))
      expect(await t.machine.checkEnrolment()).toMatchObject({ phase: 'failed', reason: 'rotation-lost-limits' })
    })

    it('a keyId that cannot be read decides nothing: the pairing keeps waiting, then is Not finished', async () => {
      const t = setup({
        personaKeyIdOf: async () => {
          throw new Error('persona store unreadable')
        },
      })
      await toApproval(t)
      await t.machine.approve()
      t.entries.entry = rotated(t.transport.grants[0], listedAs([PERSONA_KEY]))
      expect((await t.machine.checkEnrolment()).phase).toBe('awaitingEnrolment')
      t.advance(NOT_FINISHED_AFTER_MS)
      expect((await t.machine.checkEnrolment()).phase).toBe('notFinished')
    })

    it('control: a different key id is refused as rotation-lost-limits', async () => {
      const t = await granted()
      t.entries.entry = rotated(t.transport.grants[0], listedAs([`${PERSONA}#key-1`]))
      expect(await t.machine.checkEnrolment()).toMatchObject({
        phase: 'failed',
        reason: 'rotation-lost-limits',
        cleanup: { vtaDid: VTA, subject: K_A },
      })
    })

    it("the persona's key listed twice is still exactly it (a set, as the VTA reads a listed scope)", async () => {
      const t = await granted()
      t.entries.entry = rotated(t.transport.grants[0], listedAs([PERSONA_KEY, PERSONA_KEY]))
      expect((await t.machine.checkEnrolment()).phase).toBe('confirmed')
    })

    it.each([
      ["another persona's signing key", ['did:webvh:QmOther:other.example.org#key-0']],
      ["the persona's key beside another", [PERSONA_KEY, `${PERSONA}#key-1`]],
      ['no key ids (a malformed listed scope)', []],
      ['ids the listing did not carry', undefined],
    ])('control: keys listed as %s are refused as rotation-lost-limits', async (_, keys) => {
      const t = await granted()
      t.entries.entry = rotated(t.transport.grants[0], listedAs(keys))
      expect(await t.machine.checkEnrolment()).toMatchObject({ phase: 'failed', reason: 'rotation-lost-limits' })
    })

    it.each([[{ scope: 'all' }], [{ scope: 'unknown' }]])('control: keys %j are refused', async (keys) => {
      const t = await granted()
      t.entries.entry = rotated(t.transport.grants[0], { keys })
      expect(await t.machine.checkEnrolment()).toMatchObject({ phase: 'failed', reason: 'rotation-lost-limits' })
    })

    it("a machine given no persona key id keeps only keys none: the persona's key is refused", async () => {
      const t = setup({ personaKeyIdOf: null })
      await toApproval(t)
      await t.machine.approve()
      t.entries.entry = rotated(t.transport.grants[0], listedAs([PERSONA_KEY]))
      expect(await t.machine.checkEnrolment()).toMatchObject({ phase: 'failed', reason: 'rotation-lost-limits' })
      // control: keys none is still confirmed without it
      const u = setup({ personaKeyIdOf: null })
      await toApproval(u)
      await u.machine.approve()
      u.entries.entry = rotated(u.transport.grants[0])
      expect((await u.machine.checkEnrolment()).phase).toBe('confirmed')
    })
  })

  it('still under K_t after 10 minutes: Not finished, with the entry to remove', async () => {
    const t = await granted()
    t.entries.entry = { ...rotated(t.transport.grants[0]), subject: K_T }
    t.advance(NOT_FINISHED_AFTER_MS - 1)
    expect((await t.machine.checkEnrolment()).phase).toBe('awaitingEnrolment')
    t.advance(1)
    expect(await t.machine.checkEnrolment()).toEqual({
      phase: 'notFinished',
      cleanup: { vtaDid: VTA, subject: K_T, deviceId: 'dev-1', expiresAt: GRANTED_UNTIL },
    })
  })

  it('the VTA unreachable: keep waiting, never confirm', async () => {
    const t = await granted()
    t.entries.reachable = false
    expect((await t.machine.checkEnrolment()).phase).toBe('awaitingEnrolment')
    // still unreachable 10 minutes on: Not finished, with the entry named for removal and the grant's expiry
    t.advance(NOT_FINISHED_AFTER_MS)
    expect(await t.machine.checkEnrolment()).toEqual({
      phase: 'notFinished',
      cleanup: { vtaDid: VTA, subject: K_T, expiresAt: GRANTED_UNTIL },
    })
  })

  it('a handle collision at six characters fails the pairing with the entry to remove', async () => {
    const taken = [handleWithSuffix('Notes helper', K_A, 4), handleWithSuffix('Notes helper', K_A, 6)]
    const t = setup({ taken })
    await toApproval(t)
    await t.machine.approve()
    t.entries.entry = rotated(t.transport.grants[0])
    expect(await t.machine.checkEnrolment()).toMatchObject({
      phase: 'failed',
      reason: 'handle-collision',
      cleanup: { subject: K_A, expiresAt: GRANTED_UNTIL },
    })
  })
})

describe('the choice', () => {
  it.each([
    ['an empty name', { name: '  ' }],
    ['no purposes', { purposes: [] }],
    ['modelTraining', { purposes: ['modelTraining' as never] }],
    ['no context at all', { memoryContexts: [], agentContext: undefined }],
  ])('%s is refused before anything starts', async (_, over) => {
    const t = setup()
    expect(await t.machine.start(choice(over))).toEqual({ phase: 'failed', reason: 'invalid-choice' })
  })
})

describe('a connect with no memory chosen (12-05: each new agent gets its own memory)', () => {
  const noMemory = { memoryContexts: [], agentContext: undefined }

  it('makes the agent its own memory, named after it, and binds it to exactly that, read and write', async () => {
    const createAgentContext = jest.fn(async () => ({ ok: true as const, id: 'keyring-agent-aaaaaaaaaa' }))
    const t = setup({ createAgentContext })
    const state = await t.machine.start(choice({ ...noMemory, name: '  Laptop agent ' }))
    expect(createAgentContext).toHaveBeenCalledWith('Laptop agent')
    // The context made is the agent's own, and its one memory.
    expect(state).toMatchObject({
      phase: 'awaitingScan',
      choice: { agentContext: 'keyring-agent-aaaaaaaaaa', memoryContexts: ['keyring-agent-aaaaaaaaaa'] },
    })
    // The entry it asks for is exactly that context, which the agent reads and changes: its own memory.
    const granted = aclScopeFor((state as Extract<PairingState, { phase: 'awaitingScan' }>).choice, T0)
    expect(granted.contexts).toEqual(['keyring-agent-aaaaaaaaaa'])
    expect(granted.capabilities).toEqual({ scope: 'listed', listed: ['memory-read', 'memory-write'] })
    // CONTROL: an agent paired before own memories (its context alone, no memory) still holds the least a VTA can
    // hold, `memory-read` and no write; never `none`, which a VTA refuses (measured on a lab VTA 0.87.2, 2026-11-30).
    const before = aclScopeFor(choice({ memoryContexts: [], agentContext: 'keyring-agent-bbbbbbbbbb' }), T0)
    expect(before.contexts).toEqual(['keyring-agent-bbbbbbbbbb'])
    expect(before.capabilities).toEqual({ scope: 'listed', listed: ['memory-read'] })
    expect(NO_MEMORY_CAPABILITIES).toEqual(['memory-read'])
    // CONTROL: with a memory chosen the entry lists read and write, on the memory, and no context is made.
    expect(aclScopeFor(choice(), T0)).toMatchObject({
      capabilities: { scope: 'listed', listed: ['memory-read', 'memory-write'] },
    })
  })

  describe('a grant the VTA refuses: the context this pairing made is removed at once', () => {
    const made = 'keyring-agent-aaaaaaaaaa'
    const refusedWith = async (refused: Extract<GrantOutcome, { ok: false }>['refused'], pick = noMemory) => {
      const removeAgentContext = jest.fn(async () => undefined)
      const t = setup({ createAgentContext: async () => ({ ok: true as const, id: made }), removeAgentContext })
      await t.machine.start(choice(pick))
      await t.machine.scan(fallbackLink())
      t.transport.grantAnswer = { ok: false, refused }
      return { state: await t.machine.approve(), removeAgentContext }
    }

    it.each(['refused', 'notAdministrator', 'outsideScope'] as const)(
      'refused as %s: removed, and the pairing ends grant-refused',
      async (refused) => {
        const { state, removeAgentContext } = await refusedWith(refused)
        expect(state).toEqual({ phase: 'failed', reason: 'grant-refused' })
        expect(removeAgentContext.mock.calls).toEqual([[made]])
      }
    )

    it('CONTROL: a grant that got no answer may have been written, so its context is left', async () => {
      const { state, removeAgentContext } = await refusedWith('unreachable')
      expect(state).toEqual({
        phase: 'failed',
        reason: 'vta-unreachable',
        cleanup: { vtaDid: VTA, subject: K_T, expiresAt: GRANTED_UNTIL },
      })
      expect(removeAgentContext).not.toHaveBeenCalled()
    })

    it('CONTROL: a code that ran out is not a refusal of the grant, and nothing is removed', async () => {
      const { state, removeAgentContext } = await refusedWith('expired')
      expect(state).toEqual({ phase: 'expired' })
      expect(removeAgentContext).not.toHaveBeenCalled()
    })

    it('CONTROL: with a memory chosen the pairing made no context, and a refused grant removes none', async () => {
      const { state, removeAgentContext } = await refusedWith('refused', {} as typeof noMemory)
      expect(state).toEqual({ phase: 'failed', reason: 'grant-refused' })
      expect(removeAgentContext).not.toHaveBeenCalled()
    })

    it("a removal that fails does not change how the pairing ends: the context is then the sweep's", async () => {
      const removeAgentContext = jest.fn(async () => {
        throw new Error('the VTA is gone')
      })
      const t = setup({ createAgentContext: async () => ({ ok: true as const, id: made }), removeAgentContext })
      await t.machine.start(choice(noMemory))
      await t.machine.scan(fallbackLink())
      t.transport.grantAnswer = { ok: false, refused: 'refused' }
      expect(await t.machine.approve()).toEqual({ phase: 'failed', reason: 'grant-refused' })
      expect(removeAgentContext).toHaveBeenCalledTimes(1)
    })
  })

  it('a context held for approval ends with the memory-held line, not the generic one', async () => {
    const t = setup({ createAgentContext: async () => ({ ok: false, code: 'heldForApproval' }) })
    expect(await t.machine.start(choice(noMemory))).toEqual({ phase: 'failed', reason: 'memory-held-for-approval' })
  })

  it('a context that could not be made ends as the VTA unreachable, not the generic one', async () => {
    const t = setup({ createAgentContext: async () => ({ ok: false, code: 'failed' }) })
    expect(await t.machine.start(choice(noMemory))).toEqual({ phase: 'failed', reason: 'vta-unreachable' })
  })

  it('CONTROL: with memories chosen, no context is made and the choice goes on as it was', async () => {
    const createAgentContext = jest.fn(async () => ({ ok: true as const, id: 'keyring-agent-aaaaaaaaaa' }))
    const t = setup({ createAgentContext })
    const state = await t.machine.start(choice())
    expect(createAgentContext).not.toHaveBeenCalled()
    expect(state).toMatchObject({ phase: 'awaitingScan' })
    expect((state as Extract<PairingState, { phase: 'awaitingScan' }>).choice.agentContext).toBeUndefined()
  })

  it('while locked, nothing is made at the VTA: the lock is read before the context is', async () => {
    const createAgentContext = jest.fn(async () => ({ ok: true as const, id: 'keyring-agent-aaaaaaaaaa' }))
    const t = setup({ createAgentContext })
    const lockout = new PairingLockout(t.lockoutStore, () => T0)
    for (let i = 0; i < LOCKOUT_THRESHOLD; i++) await lockout.recordWrongNumber()
    expect(await t.rebuild().start(choice(noMemory))).toMatchObject({ phase: 'locked' })
    // A lockout is for stopping writes at the person's VTA: a reorder that made the context first would write one here.
    expect(createAgentContext).not.toHaveBeenCalled()
  })

  it('CONTROL: without the means to make a context, a choice with no memory still ends invalid-choice', async () => {
    const t = setup()
    expect(await t.machine.start(choice(noMemory))).toEqual({ phase: 'failed', reason: 'invalid-choice' })
  })

  it('CONTROL: another problem with the choice is still refused, and nothing is made', async () => {
    const createAgentContext = jest.fn(async () => ({ ok: true as const, id: 'keyring-agent-aaaaaaaaaa' }))
    const t = setup({ createAgentContext })
    expect(await t.machine.start(choice({ ...noMemory, name: '  ' }))).toEqual({
      phase: 'failed',
      reason: 'invalid-choice',
    })
    expect(createAgentContext).not.toHaveBeenCalled()
  })
})

describe("the entry this phone granted, found after the agent's key swap (step 10's re-list; §11 Q7)", () => {
  // The VTA's own stamp on the entry the grant made, as the grant's answer gives it.
  const STAMP = { createdBy: 'did:peer:2.Vz6MkThePhone.SeyJ0IjoiZG0ifQ', createdAt: '2026-11-25T12:00:00Z' }
  const OTHER_KEY = 'did:key:z6MkpTHR8VNsBxYAAWHut2Geadd9jSwuBV8xRoAnwWsdvktH'

  /** A fallback pairing, granted: `K_t` holds the entry until the agent moves it. */
  async function granted(grantAnswer: GrantOutcome = { ok: true, subject: K_T, granted: STAMP }) {
    const listing = new ListingEntries()
    const t = setup({ reader: listing })
    await t.machine.start(choice())
    await t.machine.scan(fallbackLink())
    t.transport.grantAnswer = grantAnswer
    await t.machine.approve()
    const scope = t.transport.grants[0]
    /** The entry as the VTA lists it once moved to `K_a`: every limit, the label and the stamp as granted. */
    const moved = (over: Partial<ListedEntry> = {}): ListedEntry => ({
      ...rotated(scope),
      label: scope.label,
      ...STAMP,
      ...over,
    })
    const underKt = (): ListedEntry => ({ ...moved({ subject: K_T }), deviceId: undefined, consumerKind: undefined })
    return { t, listing, scope, moved, underKt }
  }

  it("the agent swapped before any poll saw its device: the one entry with this grant's stamp is the agent's", async () => {
    const { t, listing, moved } = await granted()
    listing.entries = [moved()]
    const state = await t.machine.checkEnrolment()
    // Its new key is what is stored and used from then on, with the deviceId the entry is found by next time.
    expect(state).toMatchObject({ phase: 'confirmed', agent: { agentDid: K_A, deviceId: 'dev-1' } })
    expect(listing.allAsked).toBe(1)
  })

  it('CONTROL: without the re-list the same entry is never found, and the pairing waits out its ten minutes', async () => {
    const { t, listing, moved } = await granted({ ok: true, subject: K_T })
    listing.entries = [moved()]
    expect((await t.machine.checkEnrolment()).phase).toBe('awaitingEnrolment')
    t.advance(NOT_FINISHED_AFTER_MS)
    expect((await t.machine.checkEnrolment()).phase).toBe('notFinished')
  })

  it('while the entry is still under K_t nothing is looked for, and the pairing waits', async () => {
    const { t, listing, underKt, moved } = await granted()
    // An entry with this grant's stamp under another key too: ignored while K_t is listed.
    listing.entries = [underKt(), moved({ subject: OTHER_KEY })]
    expect((await t.machine.checkEnrolment()).phase).toBe('awaitingEnrolment')
    expect(listing.allAsked).toBe(0)
  })

  // "K_t no longer listed" is the list's own word, not the first read's: if the read by key found nothing and the
  // whole list still shows an entry under K_t, the swap has not happened as far as the list says, and another entry
  // carrying this grant's stamp is not taken for the agent's. The entry under K_t is given no stamp here, so it is
  // not a second candidate: only "K_t is still listed" stands between the stamped entry and a confirmation.
  it('K_t still in the whole list decides nothing, though the read by key found nothing and one stamped entry is there', async () => {
    const { t, listing, underKt, moved } = await granted()
    listing.entries = [{ ...underKt(), createdBy: undefined, createdAt: undefined }, moved({ subject: OTHER_KEY })]
    listing.unseenByFind = K_T
    expect((await t.machine.checkEnrolment()).phase).toBe('awaitingEnrolment')
    expect(listing.allAsked).toBe(1)
    t.advance(NOT_FINISHED_AFTER_MS)
    expect((await t.machine.checkEnrolment()).phase).toBe('notFinished')
  })

  it('CONTROL: the same list without K_t confirms that stamped entry', async () => {
    const { t, listing, moved } = await granted()
    listing.entries = [moved({ subject: OTHER_KEY })]
    listing.unseenByFind = K_T
    expect(await t.machine.checkEnrolment()).toMatchObject({ phase: 'confirmed', agent: { agentDid: OTHER_KEY } })
  })

  // The stamp's time is one instant however it is written: the grant's answer and the list need not use one form.
  it.each([
    ['with an offset', '2026-11-25T12:00:00+00:00'],
    ['with milliseconds', '2026-11-25T12:00:00.000Z'],
  ])('the same createdAt written %s is the same stamp', async (_how, createdAt) => {
    const { t, listing, moved } = await granted()
    listing.entries = [moved({ createdAt })]
    expect((await t.machine.checkEnrolment()).phase).toBe('confirmed')
  })

  it.each([
    ['one second later', '2026-11-25T12:00:01Z'],
    ['one millisecond later', '2026-11-25T12:00:00.001Z'],
    ['not a time', 'yesterday'],
    ['absent', undefined],
  ])('CONTROL: a createdAt that is %s is not this grant, and nothing is decided', async (_how, createdAt) => {
    const { t, listing, moved } = await granted()
    listing.entries = [moved({ createdAt })]
    expect((await t.machine.checkEnrolment()).phase).toBe('awaitingEnrolment')
  })

  it('CONTROL: a grant answer whose createdAt is not a time gives no stamp to look by', async () => {
    const { t, listing, moved } = await granted({ ok: true, subject: K_T, granted: { ...STAMP, createdAt: 'soon' } })
    listing.entries = [moved({ createdAt: 'soon' })]
    expect((await t.machine.checkEnrolment()).phase).toBe('awaitingEnrolment')
  })

  it('a list that was not read to its end confirms nothing, however good the one entry it shows', async () => {
    const { t, listing, moved } = await granted()
    listing.entries = [moved()]
    listing.complete = false
    expect((await t.machine.checkEnrolment()).phase).toBe('awaitingEnrolment')
    t.advance(NOT_FINISHED_AFTER_MS)
    expect((await t.machine.checkEnrolment()).phase).toBe('notFinished')
    // CONTROL: the same list, read to its end, is confirmed.
    const again = await granted()
    again.listing.entries = [again.moved()]
    expect((await again.t.machine.checkEnrolment()).phase).toBe('confirmed')
  })

  it.each<[string, Partial<ListedEntry>]>([
    ['granted by another administrator', { createdBy: 'did:peer:2.Vz6MkAnotherPhone.SeyJ0IjoiZG0ifQ' }],
    ['granted by a DID one character longer', { createdBy: `${STAMP.createdBy}Q` }],
    ['made at another time: an earlier pairing of the same name and limits', { createdAt: '2026-11-25T11:00:00Z' }],
    ['under another label', { label: 'Another agent' }],
    ['with no stamp in the listing', { createdBy: undefined, createdAt: undefined }],
  ])("an entry %s is not this grant's: it is never confirmed, and never failed either", async (_what, over) => {
    const { t, listing, moved } = await granted()
    listing.entries = [moved(over)]
    expect((await t.machine.checkEnrolment()).phase).toBe('awaitingEnrolment')
    t.advance(NOT_FINISHED_AFTER_MS)
    // Not finished, with the entry under K_t to remove: the other entry is not this pairing's to touch.
    expect(await t.machine.checkEnrolment()).toMatchObject({ phase: 'notFinished', cleanup: { subject: K_T } })
  })

  it.each<[string, (scope: AgentAclScope) => Partial<ListedEntry>, string]>([
    ['a later expiry', (s) => ({ expiresAt: new Date(Date.parse(s.expiresAt) + 1000).toISOString() }), 'expiry'],
    ['no expiry', () => ({ expiresAt: undefined }), 'expiry'],
    ['one more context', (s) => ({ contexts: [...s.contexts, 'keyring-memory-0therpers'] }), 'contexts'],
    [
      'one more capability',
      () => ({ capabilities: { scope: 'listed', listed: ['memory-read', 'memory-write', 'room-open'] } }),
      'capabilities',
    ],
    ['keys other than none', () => ({ keys: { scope: 'all' } }), 'keys'],
    ['another role', () => ({ role: 'admin' }), 'role'],
    ['a device that is not an AI agent', () => ({ consumerKind: 'browser' }), 'kind'],
  ])(
    "this grant's entry with %s is a failure the person is told, with the entry to remove",
    async (_what, change, lost) => {
      const { t, listing, scope, moved } = await granted()
      listing.entries = [moved(change(scope))]
      expect(await t.machine.checkEnrolment()).toMatchObject({
        phase: 'failed',
        reason: 'rotation-lost-limits',
        lost,
        cleanup: { vtaDid: VTA, subject: K_A },
      })
    }
  )

  it("two entries with this grant's stamp: neither is taken, whatever their limits", async () => {
    const { t, listing, moved } = await granted()
    listing.entries = [moved(), moved({ subject: OTHER_KEY, deviceId: 'dev-2' })]
    expect((await t.machine.checkEnrolment()).phase).toBe('awaitingEnrolment')
    t.advance(NOT_FINISHED_AFTER_MS)
    expect((await t.machine.checkEnrolment()).phase).toBe('notFinished')
    // CONTROL: other entries in the list, without the stamp, do not stand in the way of the one that has it.
    const again = await granted()
    again.listing.entries = [
      again.moved(),
      again.moved({ subject: OTHER_KEY, deviceId: 'dev-2', createdAt: '2026-11-24T09:00:00Z' }),
    ]
    expect(await again.t.machine.checkEnrolment()).toMatchObject({ phase: 'confirmed', agent: { agentDid: K_A } })
  })

  it('moved and not yet registered as an AI agent: it waits for the device, then confirms; if none comes, the entry to remove is the moved one', async () => {
    const { t, listing, moved } = await granted()
    listing.entries = [moved({ deviceId: undefined, consumerKind: undefined })]
    expect((await t.machine.checkEnrolment()).phase).toBe('awaitingEnrolment')
    listing.entries = [moved()]
    expect((await t.machine.checkEnrolment()).phase).toBe('confirmed')
    const never = await granted()
    never.listing.entries = [never.moved({ deviceId: undefined, consumerKind: undefined })]
    never.t.advance(NOT_FINISHED_AFTER_MS)
    expect(await never.t.machine.checkEnrolment()).toMatchObject({ phase: 'notFinished', cleanup: { subject: K_A } })
  })

  it('a VTA that cannot be reached for the list decides nothing', async () => {
    const { t, listing, moved } = await granted()
    listing.entries = [moved()]
    listing.all = async () => ({ reachable: false as const })
    expect((await t.machine.checkEnrolment()).phase).toBe('awaitingEnrolment')
  })
})
