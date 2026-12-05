/**
 * A consent request that comes before this phone's identity at its agent is known (a start from a notification: the
 * request is delivered while the sign-in is still loading the identity) is kept in memory, and checked once the
 * sign-in finishes. Before, it was dropped for good with "no identity … to check it against", and the person never
 * saw it. Each case below has its control.
 */
import { MAX_HELD_CONSENT_REQUESTS, VtaAgentController } from '../module/vtaAgent'
import { VTA_TASK } from '../module/VtaClient'
import type { VtaLink } from '../module/VtaLinkStore'
import { memoryGenericRecords } from '../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const AGENT_A = 'did:webvh:agent-a.example'
const AGENT_B = 'did:webvh:agent-b.example'
const ENVELOPE = 'https://didcomm.org/trust-task/2.0/envelope'
const START = Date.parse('2030-01-01T00:00:00Z')
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve))
}

/** This phone's identity at an agent, once its sign-in has loaded it. */
const phoneAt = (vtaDid: string) => `did:peer:2.phone-at-${vtaDid.slice(-17)}`

/**
 * A client of one agent: its sign-in waits until the test opens it (loading this phone's identity there) or fails it,
 * and a message the agent sends reaches the controller through the client's inbound, as a live session's does.
 */
class MockClient {
  identity: string | undefined = undefined
  isConnected = false
  failNext = false
  private gate: { resolve: () => void; reject: (error: Error) => void } | undefined = undefined
  constructor(
    readonly vtaDid: string,
    private readonly onInbound: (plaintext: unknown) => void
  ) {}
  get managerDid() {
    return this.identity
  }
  connect = jest.fn(
    () =>
      new Promise<void>((resolve, reject) => {
        this.gate = { resolve, reject }
      })
  )
  open() {
    this.identity = phoneAt(this.vtaDid)
    this.isConnected = true
    this.gate?.resolve()
  }
  fail() {
    this.gate?.reject(new Error('the agent did not answer'))
  }
  deliver(plaintext: unknown) {
    this.onInbound(plaintext)
  }
  disconnect = jest.fn(async () => {
    this.isConnected = false
  })
  whoAmI = jest.fn(async () => ({ roles: [] }))
  agentLabel = jest.fn(async () => undefined)
  supportedTypes = jest.fn(async () => [])
  holdPersonaKeys = jest.fn(async () => false)
  listContexts = jest.fn(async () => [])
  task = jest.fn(async () => ({}))
}

const mockMade: MockClient[] = []
jest.mock('../module/VtaClient', () => ({
  ...jest.requireActual('../module/VtaClient'),
  VtaClient: jest.fn(
    (_agent: unknown, vtaDid: string, _store: unknown, options: { onInbound: (plaintext: unknown) => void }) => {
      const client = new MockClient(vtaDid, options.onInbound)
      mockMade.push(client)
      return client
    }
  ),
}))

/** The newest client made for `vtaDid`. */
const clientOf = (vtaDid: string) => {
  const found = mockMade.filter((c) => c.vtaDid === vtaDid).pop()
  if (!found) throw new Error(`no client for ${vtaDid}`)
  return found
}

/** A consent request from `vtaDid`, to this phone there, expiring at `expiresAt`. */
function request(id: string, vtaDid: string, expiresAt = '2099-01-01T00:00:00Z') {
  return {
    id: `m-${id}`,
    type: ENVELOPE,
    from: vtaDid,
    body: {
      id,
      type: VTA_TASK.consentRequest,
      issuer: vtaDid,
      recipient: phoneAt(vtaDid),
      payload: {
        challenge: `${id}-`.padEnd(32, 'c'),
        taskType: 'https://trusttasks.org/spec/vault/credentials/present/0.1',
        payloadDigest: `zQm${id}`,
        requester: 'did:peer:2.other-device',
        expiresAt,
      },
    },
  }
}

function phone(options: { refuse?: string[]; link?: string } = {}) {
  let clock = START
  const info = jest.fn()
  const warn = jest.fn()
  const agent = {
    config: { logger: { info, warn, debug: jest.fn(), error: jest.fn() } },
    genericRecords: memoryGenericRecords(),
  }
  // Passes when the request is from the agent it is checked against, addressed to this phone there, and not refused.
  const check = jest.fn(
    async (_agent: unknown, doc: Record<string, unknown>, expect: { vtaDid: string; approver: string }) =>
      doc.issuer === expect.vtaDid && doc.recipient === expect.approver && !options.refuse?.includes(String(doc.id))
        ? { ok: true as const }
        : { ok: false as const, reason: 'proof' as const }
  )
  let link: VtaLink | undefined = options.link
    ? { vtaDid: options.link, label: 'Lab agent', linkedAt: new Date(START).toISOString() }
    : undefined
  const vta = new VtaAgentController()
  vta.configure({
    now: () => clock,
    checkConsentRequest: check,
    identityStore: () => ({}) as never,
    linkStore: () => ({
      get: async () => link,
      set: async () => undefined,
      clear: async () => undefined,
      list: async () => (link ? [link] : []),
      use: async (vtaDid: string) => {
        link = { vtaDid, label: 'Lab agent', linkedAt: new Date(START).toISOString() }
      },
    }),
  })
  const listed = () => vta.getState().approvals.map((a) => a.id)
  const lines = () => [...info.mock.calls, ...warn.mock.calls].map(([line]) => String(line))
  return {
    vta,
    agent: agent as never,
    check,
    listed,
    lines,
    later: (ms: number) => {
      clock += ms
    },
  }
}

beforeEach(() => {
  mockMade.length = 0
})

describe('a consent request that comes before the identity is known', () => {
  it('is kept, and listed once the sign-in finishes and it passes the check (the cold start)', async () => {
    const { vta, agent, check, listed, lines } = phone()
    const signIn = vta.connect(agent, AGENT_A)
    const a = clientOf(AGENT_A)
    expect(a.managerDid).toBeUndefined()

    a.deliver(request('req-1', AGENT_A))
    await flush()
    // Not shown, and not checked, while there is nothing to check it against.
    expect(listed()).toEqual([])
    expect(check).not.toHaveBeenCalled()

    a.open()
    await signIn
    await flush()
    expect(vta.getState().approvals).toEqual([expect.objectContaining({ id: 'req-1', requestCheck: 'verified' })])
    expect(check).toHaveBeenCalledTimes(1)
    expect(check).toHaveBeenCalledWith(agent, expect.objectContaining({ id: 'req-1' }), {
      vtaDid: AGENT_A,
      approver: phoneAt(AGENT_A),
    })
    // The line said while it waits names nothing: no request id, no DID.
    const kept = lines().filter((l) => l.includes('kept until it is'))
    expect(kept).toHaveLength(1)
    expect(kept[0]).not.toMatch(/did:|req-1/)
    expect(lines().some((l) => l.includes('no identity at'))).toBe(false)
  })

  it('control: with the identity known when it comes, it is checked and listed at once, and nothing is held', async () => {
    const { vta, agent, check, listed, lines } = phone()
    const signIn = vta.connect(agent, AGENT_A)
    const a = clientOf(AGENT_A)
    a.open()
    await signIn
    await flush()

    a.deliver(request('req-1', AGENT_A))
    await flush()
    expect(listed()).toEqual(['req-1'])
    expect(check).toHaveBeenCalledTimes(1)
    expect(lines().some((l) => l.includes('kept until it is'))).toBe(false)
  })

  it('is not listed when it fails the check (control: a held one that passes, beside it, is)', async () => {
    const { vta, agent, listed } = phone({ refuse: ['bad'] })
    const signIn = vta.connect(agent, AGENT_A)
    const a = clientOf(AGENT_A)
    a.deliver(request('bad', AGENT_A))
    a.deliver(request('good', AGENT_A))
    a.open()
    await signIn
    await flush()
    expect(listed()).toEqual(['good'])
  })

  it('is dropped unshown when its own expiry passes before the sign-in finishes (control: a later one is listed)', async () => {
    const { vta, agent, check, listed, later, lines } = phone()
    const signIn = vta.connect(agent, AGENT_A)
    const a = clientOf(AGENT_A)
    a.deliver(request('soon', AGENT_A, new Date(START + 60_000).toISOString()))
    a.deliver(request('later', AGENT_A, new Date(START + 600_000).toISOString()))
    later(120_000)
    a.open()
    await signIn
    await flush()
    expect(listed()).toEqual(['later'])
    expect(check).toHaveBeenCalledTimes(1)
    const expired = lines().filter((l) => l.includes('expired while it waited'))
    expect(expired).toHaveLength(1)
    expect(expired[0]).not.toMatch(/did:|soon/)
  })

  it('is checked once, not again at the next sign-in (control: one that comes later is checked on its own)', async () => {
    // Refused, so it is never listed: only the held list could bring it back for a second check.
    const { vta, agent, check, listed } = phone({ refuse: ['req-1'] })
    const signIn = vta.connect(agent, AGENT_A)
    const a = clientOf(AGENT_A)
    a.deliver(request('req-1', AGENT_A))
    a.open()
    await signIn
    await flush()
    expect(check).toHaveBeenCalledTimes(1)
    expect(listed()).toEqual([])

    // The session drops and signs in again: nothing held is left to check again.
    a.isConnected = false
    const again = vta.connect(agent, AGENT_A)
    a.open()
    await again
    await flush()
    expect(check).toHaveBeenCalledTimes(1)

    a.deliver(request('req-2', AGENT_A))
    await flush()
    expect(check).toHaveBeenCalledTimes(2)
    expect(listed()).toEqual(['req-2'])
  })
})

describe('held for one agent', () => {
  it("is not let go by another agent's identity, only by its own", async () => {
    const { vta, agent, check, listed } = phone()
    void vta.connect(agent, AGENT_A).catch(() => undefined)
    clientOf(AGENT_A).deliver(request('from-a', AGENT_A))
    await flush()

    // Agent B's identity loads: A's request stays held, unchecked and unlisted.
    const toB = vta.connect(agent, AGENT_B)
    clientOf(AGENT_B).open()
    await toB
    await flush()
    expect(listed()).toEqual([])
    expect(check).not.toHaveBeenCalled()

    // Control: A's own identity loads, and A's request is checked and listed.
    const backToA = vta.connect(agent, AGENT_A)
    clientOf(AGENT_A).open()
    await backToA
    await flush()
    expect(listed()).toEqual(['from-a'])
    expect(check).toHaveBeenCalledTimes(1)
  })

  it('is dropped when the phone switches to another agent before the identity loads (control: no switch, listed)', async () => {
    const { vta, agent, check, listed } = phone({ link: AGENT_A })
    void vta.connect(agent, AGENT_A).catch(() => undefined)
    clientOf(AGENT_A).deliver(request('from-a', AGENT_A))
    await flush()

    // The switch signs in to B in the background, after it returns.
    await vta.useAgent(agent, AGENT_B)
    await flush()
    clientOf(AGENT_B).open()
    await flush()
    expect(vta.getState().vtaDid).toBe(AGENT_B)

    // Back to A, signed in this time: the request held before the switch is gone.
    const backToA = vta.connect(agent, AGENT_A)
    clientOf(AGENT_A).open()
    await backToA
    await flush()
    expect(listed()).toEqual([])
    expect(check).not.toHaveBeenCalled()

    // Control: the same, with no switch, is listed.
    const control = phone({ link: AGENT_A })
    const signIn = control.vta.connect(control.agent, AGENT_A)
    clientOf(AGENT_A).deliver(request('from-a', AGENT_A))
    clientOf(AGENT_A).open()
    await signIn
    await flush()
    expect(control.listed()).toEqual(['from-a'])
  })

  it('just expires when the sign-in fails: no retry, and never shown (control: before its expiry, the next sign-in lists it)', async () => {
    for (const wait of [600_000, 30_000]) {
      mockMade.length = 0
      const { vta, agent, check, listed, later } = phone()
      const signIn = vta.connect(agent, AGENT_A)
      const a = clientOf(AGENT_A)
      a.deliver(request('req-1', AGENT_A, new Date(START + 60_000).toISOString()))
      a.fail()
      await expect(signIn).rejects.toThrow('the agent did not answer')
      await flush()
      // Nothing tries again by itself.
      expect(a.connect).toHaveBeenCalledTimes(1)
      expect(mockMade).toHaveLength(1)
      expect(check).not.toHaveBeenCalled()

      later(wait)
      const next = vta.connect(agent, AGENT_A)
      a.open()
      await next
      await flush()
      expect(listed()).toEqual(wait > 60_000 ? [] : ['req-1'])
    }
  })

  it(`never holds more than ${MAX_HELD_CONSENT_REQUESTS}: the oldest goes, with one line that names nothing`, async () => {
    const { vta, agent, listed, lines } = phone()
    const signIn = vta.connect(agent, AGENT_A)
    const a = clientOf(AGENT_A)
    const ids = Array.from({ length: MAX_HELD_CONSENT_REQUESTS + 1 }, (_, i) => `req-${i}`)
    for (const id of ids) a.deliver(request(id, AGENT_A))
    await flush()
    const dropped = lines().filter((l) => l.includes('the oldest is dropped'))
    expect(dropped).toHaveLength(1)
    expect(dropped[0]).not.toMatch(/did:|req-/)

    a.open()
    await signIn
    await flush()
    // Control: every one but the oldest is still held, and listed.
    expect(listed()).toHaveLength(MAX_HELD_CONSENT_REQUESTS)
    expect(listed()).not.toContain('req-0')
    expect(listed()).toEqual(expect.arrayContaining(ids.slice(1)))
  })
})

describe('a consent request that comes while no client is current (the app is handing over its agent)', () => {
  /**
   * A phone signed in to A, then to B (A's client is left, not closed), then given a new agent by the app (an unlock):
   * for a moment no client is current. A late request then comes through A's old client.
   */
  async function handingOver() {
    const p = phone()
    await p.vta.restore(p.agent)
    const toA = p.vta.connect(p.agent, AGENT_A)
    clientOf(AGENT_A).open()
    await toA
    const oldA = clientOf(AGENT_A)
    const toB = p.vta.connect(p.agent, AGENT_B)
    clientOf(AGENT_B).open()
    await toB
    const next = phone()
    await p.vta.restore(next.agent)
    oldA.deliver(request('from-a', AGENT_A))
    await flush()
    expect(p.listed()).toEqual([])
    return { ...p, newAgent: next.agent }
  }

  it('is kept for the agent it came from, and listed once a client for that agent signs in', async () => {
    const { vta, check, listed, newAgent } = await handingOver()
    expect(check).not.toHaveBeenCalled()
    const signIn = vta.connect(newAgent, AGENT_A)
    clientOf(AGENT_A).open()
    await signIn
    await flush()
    expect(listed()).toEqual(['from-a'])
    expect(check).toHaveBeenCalledTimes(1)
    expect(check).toHaveBeenCalledWith(newAgent, expect.objectContaining({ id: 'from-a' }), {
      vtaDid: AGENT_A,
      approver: phoneAt(AGENT_A),
    })
  })

  it('control: a client for another agent signing in does not let it go', async () => {
    const { vta, check, listed, newAgent } = await handingOver()
    const signIn = vta.connect(newAgent, AGENT_B)
    clientOf(AGENT_B).open()
    await signIn
    await flush()
    expect(listed()).toEqual([])
    expect(check).not.toHaveBeenCalled()
  })

  it('control: one that comes through the current client, signed in, is checked and listed at once', async () => {
    const { vta, agent, check, listed, lines } = phone()
    await vta.restore(agent)
    const signIn = vta.connect(agent, AGENT_A)
    const a = clientOf(AGENT_A)
    a.open()
    await signIn
    a.deliver(request('req-1', AGENT_A))
    await flush()
    expect(listed()).toEqual(['req-1'])
    expect(check).toHaveBeenCalledTimes(1)
    expect(lines().some((l) => l.includes('kept until it is'))).toBe(false)
  })
})

describe("a late request through the client of an agent that is not the current one (A's, with B current)", () => {
  /**
   * A phone signed in to A, then moved to B (A's client is left, not closed). B's sign-in is still loading its identity
   * unless `bSignedIn`. A late request can then come through A's old client.
   */
  async function movedToB(options: { bSignedIn: boolean }) {
    const p = phone()
    const toA = p.vta.connect(p.agent, AGENT_A)
    clientOf(AGENT_A).open()
    await toA
    await flush()
    const oldA = clientOf(AGENT_A)
    const toB = p.vta.connect(p.agent, AGENT_B)
    const b = clientOf(AGENT_B)
    if (options.bSignedIn) {
      b.open()
      await toB
      await flush()
    }
    expect(p.vta.getState().vtaDid).toBe(AGENT_B)
    return { ...p, oldA, b, toB }
  }

  /** A's sign-in again, with a new client for A. */
  async function backToA(p: { vta: VtaAgentController; agent: never }) {
    const signIn = p.vta.connect(p.agent, AGENT_A)
    clientOf(AGENT_A).open()
    await signIn
    await flush()
  }

  /** What the controller hears from a client it cannot name: the inbound path with no `fromVtaDid`. */
  function deliverFromUnknown(vta: VtaAgentController, plaintext: unknown) {
    const inbound: unknown = Reflect.get(vta, 'inbound')
    if (typeof inbound !== 'function') throw new Error('no inbound')
    Reflect.apply(inbound, vta, [plaintext])
  }

  it("with B's identity not loaded yet: kept for A, B's sign-in does not let it go, and A's sign-in lists it", async () => {
    const p = await movedToB({ bSignedIn: false })
    p.oldA.deliver(request('from-a', AGENT_A))
    await flush()
    expect(p.listed()).toEqual([])
    expect(p.check).not.toHaveBeenCalled()

    // Control: B's sign-in finishes, and A's request stays held: not checked against B, not listed, not dropped.
    p.b.open()
    await p.toB
    await flush()
    expect(p.listed()).toEqual([])
    expect(p.check).not.toHaveBeenCalled()

    await backToA(p)
    expect(p.listed()).toEqual(['from-a'])
    expect(p.check).toHaveBeenCalledTimes(1)
    expect(p.check).toHaveBeenCalledWith(p.agent, expect.objectContaining({ id: 'from-a' }), {
      vtaDid: AGENT_A,
      approver: phoneAt(AGENT_A),
    })
    // The line said while it waits names nothing: no request id, no DID.
    const kept = p.lines().filter((l) => l.includes('kept until it is'))
    expect(kept).toHaveLength(1)
    expect(kept[0]).not.toMatch(/did:|from-a/)
  })

  it("with B's identity loaded: kept for A, never run through B's check, and A's sign-in lists it (control: B's own is listed at once)", async () => {
    const p = await movedToB({ bSignedIn: true })
    p.oldA.deliver(request('from-a', AGENT_A))
    await flush()
    expect(p.listed()).toEqual([])
    expect(p.check).not.toHaveBeenCalled()

    // Control: one through B's own client is checked against B and listed at once.
    p.b.deliver(request('from-b', AGENT_B))
    await flush()
    expect(p.listed()).toEqual(['from-b'])
    expect(p.check).toHaveBeenCalledTimes(1)
    expect(p.check).toHaveBeenLastCalledWith(p.agent, expect.objectContaining({ id: 'from-b' }), {
      vtaDid: AGENT_B,
      approver: phoneAt(AGENT_B),
    })

    await backToA(p)
    expect(p.listed()).toEqual(['from-a'])
    expect(p.check).toHaveBeenCalledTimes(2)
    expect(p.check).toHaveBeenLastCalledWith(p.agent, expect.objectContaining({ id: 'from-a' }), {
      vtaDid: AGENT_A,
      approver: phoneAt(AGENT_A),
    })
    // A request is checked against B only when it came through B's client.
    const checkedAgainstB = p.check.mock.calls.filter(([, , against]) => against.vtaDid === AGENT_B)
    expect(checkedAgainstB.map(([, doc]) => doc.id)).toEqual(['from-b'])
  })

  it("control: one through B's own client, before B's identity loads, is kept and listed at B's sign-in, as before", async () => {
    const p = await movedToB({ bSignedIn: false })
    p.b.deliver(request('from-b', AGENT_B))
    await flush()
    expect(p.listed()).toEqual([])
    expect(p.check).not.toHaveBeenCalled()

    p.b.open()
    await p.toB
    await flush()
    expect(p.listed()).toEqual(['from-b'])
    expect(p.check).toHaveBeenCalledTimes(1)
    expect(p.check).toHaveBeenCalledWith(p.agent, expect.objectContaining({ id: 'from-b' }), {
      vtaDid: AGENT_B,
      approver: phoneAt(AGENT_B),
    })
  })

  it('control: from a client not known, with B current, it is treated as before: as B’s', async () => {
    // B's identity not loaded: kept for B, and let go by B's sign-in.
    const p = await movedToB({ bSignedIn: false })
    deliverFromUnknown(p.vta, request('unnamed-b', AGENT_B))
    await flush()
    expect(p.listed()).toEqual([])
    p.b.open()
    await p.toB
    await flush()
    expect(p.listed()).toEqual(['unnamed-b'])

    // B's identity loaded: checked against B at once, even a request from A, which B's check refuses.
    deliverFromUnknown(p.vta, request('unnamed-a', AGENT_A))
    await flush()
    expect(p.check).toHaveBeenCalledTimes(2)
    expect(p.check).toHaveBeenLastCalledWith(p.agent, expect.objectContaining({ id: 'unnamed-a' }), {
      vtaDid: AGENT_B,
      approver: phoneAt(AGENT_B),
    })
    expect(p.listed()).toEqual(['unnamed-b'])

    // Nothing of it was kept for A.
    await backToA(p)
    expect(p.listed()).toEqual([])
    expect(p.check).toHaveBeenCalledTimes(2)
  })

  it('expires unseen when A never signs in before its expiry: no retry (control: before its expiry, A’s sign-in lists it)', async () => {
    for (const wait of [600_000, 30_000]) {
      mockMade.length = 0
      const p = await movedToB({ bSignedIn: true })
      p.oldA.deliver(request('from-a', AGENT_A, new Date(START + 60_000).toISOString()))
      await flush()
      const made = mockMade.length
      const connects = p.oldA.connect.mock.calls.length

      p.later(wait)
      await flush()
      // Nothing tries again by itself: no client made, no sign-in, no check.
      expect(mockMade).toHaveLength(made)
      expect(p.oldA.connect).toHaveBeenCalledTimes(connects)
      expect(p.check).not.toHaveBeenCalled()

      await backToA(p)
      expect(p.listed()).toEqual(wait > 60_000 ? [] : ['from-a'])
      expect(p.check).toHaveBeenCalledTimes(wait > 60_000 ? 0 : 1)
      const expired = p.lines().filter((l) => l.includes('expired while it waited'))
      expect(expired).toHaveLength(wait > 60_000 ? 1 : 0)
      for (const line of expired) expect(line).not.toMatch(/did:|from-a/)
    }
  })
})
