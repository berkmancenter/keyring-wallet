/**
 * A sign-in that never answers is abandoned at its deadline: every caller waiting on it fails, its client is closed
 * and dropped, and the next call signs in afresh instead of joining the dead one.
 */
import { AGENT_SIGN_IN_DEADLINE_MS, SESSION_WAIT_LOG_MS, VtaAgentController } from '../module/vtaAgent'

const AGENT = 'did:webvh:Qm:alice'

function fakeClient(connect: () => Promise<void>) {
  const client = {
    isConnected: false,
    logName: 'client 7',
    managerDid: 'did:peer:2.permanent',
    connect: jest.fn(async () => {
      await connect()
      client.isConnected = true
    }),
    disconnect: jest.fn(async () => {
      client.isConnected = false
    }),
    whoAmI: jest.fn(async () => ({ roles: ['admin'] })),
    agentLabel: jest.fn(async () => undefined),
    supportedTypes: jest.fn(async () => undefined),
  }
  return client
}

const clients: ReturnType<typeof fakeClient>[] = []
/** The callbacks the controller gave each client it built, in order. */
const built: Record<string, (...args: never[]) => unknown>[] = []

jest.mock('../module/VtaClient', () => ({
  VTA_TASK: jest.requireActual('../module/VtaClient').VTA_TASK,
  refusedAsNotOnAcl: jest.requireActual('../module/VtaClient').refusedAsNotOnAcl,
  TspReplyBreaker: jest.requireActual('../module/VtaClient').TspReplyBreaker,
  consentPendingOf: jest.requireActual('../module/VtaClient').consentPendingOf,
  ManagerKeyUnresolved: jest.requireActual('../module/VtaClient').ManagerKeyUnresolved,
  SwapDoneSignInFailed: jest.requireActual('../module/VtaClient').SwapDoneSignInFailed,
  VtaClient: jest.fn((_agent: unknown, _did: unknown, _store: unknown, options: (typeof built)[number]) => {
    built.push(options)
    const next = clients.shift()
    if (!next) throw new Error('no client queued')
    return next
  }),
  resolveVtaMediator: jest.fn(async () => ({ did: 'did:peer:2.mediator' })),
}))

const agent = {} as never
const DEADLINE = 1000

type Internals = {
  signedIn(agent: unknown, vtaDid: string): Promise<{ isConnected: boolean }>
  signInWithin(agent: unknown, vtaDid: string): Promise<void>
  abandonedClients: WeakSet<object>
  state: Record<string, unknown>
  inbound(plaintext: unknown): void
  dropped(reason: string): void
  scheduleReconnect(agent: unknown): void
}

function controller(deadline = DEADLINE) {
  const vta = new VtaAgentController()
  vta.configure({
    signInDeadlineMs: deadline,
    identityStore: () => ({ setManager: async () => undefined, forgetManager: async () => undefined }) as never,
  })
  return { vta, signedIn: () => (vta as unknown as Internals).signedIn(agent, AGENT) }
}

/** A connect that settles only when told: `open` resolves it. */
function held() {
  let open: () => void = () => undefined
  const connect = () => new Promise<void>((resolve) => (open = resolve))
  return { connect, open: () => open() }
}

beforeEach(() => {
  jest.useFakeTimers()
  clients.length = 0
  built.length = 0
})
afterEach(() => jest.useRealTimers())

describe('signing in with a deadline', () => {
  it('ships a deadline well above the 30 s the app gives the hello', () => {
    expect(AGENT_SIGN_IN_DEADLINE_MS).toBeGreaterThanOrEqual(90000)
  })

  it('an ordinary sign-in is unchanged: one connect, one hello, connected', async () => {
    const ok = fakeClient(async () => undefined)
    clients.push(ok)
    const { vta, signedIn } = controller()
    await expect(signedIn()).resolves.toBe(ok)
    expect(ok.connect).toHaveBeenCalledTimes(1)
    expect(ok.whoAmI).toHaveBeenCalledTimes(1)
    expect(ok.disconnect).not.toHaveBeenCalled()
    expect(vta.getState().status).toBe('connected')
  })

  it('a connect that never settles is abandoned at the deadline, and the next call signs in afresh', async () => {
    const stuck = fakeClient(() => new Promise<void>(() => undefined))
    const fresh = fakeClient(async () => undefined)
    clients.push(stuck, fresh)
    const { vta, signedIn } = controller()
    const first = signedIn()
    const failed = first.catch((e: Error) => e)
    await jest.advanceTimersByTimeAsync(DEADLINE - 1)
    expect(vta.getState().status).toBe('connecting')
    await jest.advanceTimersByTimeAsync(1)
    expect(await failed).toMatchObject({ reason: 'unreachable', detail: expect.stringContaining('did not answer') })
    expect(stuck.disconnect).toHaveBeenCalled()
    expect(vta.getState().status).toBe('failed')
    expect(vta.getState().error).toContain('did not answer')
    expect(vta.getState().sessionOpening).toBeFalsy()
    await expect(signedIn()).resolves.toBe(fresh)
    expect(fresh.connect).toHaveBeenCalledTimes(1)
    expect(vta.getState().status).toBe('connected')
  })

  it('a hello that never answers is abandoned the same way', async () => {
    const stuck = fakeClient(async () => undefined)
    stuck.whoAmI.mockImplementation(() => new Promise<never>(() => undefined))
    const fresh = fakeClient(async () => undefined)
    clients.push(stuck, fresh)
    const { signedIn } = controller()
    const failed = signedIn().catch((e: Error) => e)
    await jest.advanceTimersByTimeAsync(DEADLINE)
    expect(await failed).toBeInstanceOf(Error)
    await expect(signedIn()).resolves.toBe(fresh)
  })

  it('a late success of the abandoned attempt installs nothing and is closed', async () => {
    const late = held()
    const stuck = fakeClient(late.connect)
    const fresh = fakeClient(async () => undefined)
    clients.push(stuck, fresh)
    const { vta, signedIn } = controller()
    const failed = signedIn().catch((e: Error) => e)
    await jest.advanceTimersByTimeAsync(DEADLINE)
    await failed
    await expect(signedIn()).resolves.toBe(fresh)
    const opened = vta.getState().sessionOpenedAt
    stuck.disconnect.mockClear()
    late.open()
    await jest.advanceTimersByTimeAsync(0)
    expect(stuck.whoAmI).not.toHaveBeenCalled()
    expect(stuck.disconnect).toHaveBeenCalled()
    expect(stuck.isConnected).toBe(false)
    expect(vta.getState().status).toBe('connected')
    expect(vta.getState().sessionOpenedAt).toBe(opened)
    await expect(signedIn()).resolves.toBe(fresh)
    expect(fresh.connect).toHaveBeenCalledTimes(1)
  })

  it('callers share one attempt while it is live, and all fail together when it is abandoned', async () => {
    const stuck = fakeClient(() => new Promise<void>(() => undefined))
    clients.push(stuck)
    const { signedIn } = controller()
    const a = signedIn().catch((e: Error) => e)
    await jest.advanceTimersByTimeAsync(DEADLINE / 2)
    const b = signedIn().catch((e: Error) => e)
    await jest.advanceTimersByTimeAsync(0)
    expect(stuck.connect).toHaveBeenCalledTimes(1)
    await jest.advanceTimersByTimeAsync(DEADLINE / 2)
    expect(await a).toBeInstanceOf(Error)
    expect(await b).toBeInstanceOf(Error)
    expect(stuck.connect).toHaveBeenCalledTimes(1)
  })

  it('callers that join a live attempt get its session', async () => {
    const slow = held()
    const one = fakeClient(slow.connect)
    clients.push(one)
    const { signedIn } = controller()
    const a = signedIn()
    const b = signedIn()
    await jest.advanceTimersByTimeAsync(DEADLINE / 2)
    slow.open()
    await expect(Promise.all([a, b])).resolves.toEqual([one, one])
    expect(one.connect).toHaveBeenCalledTimes(1)
  })
})

describe("the reconnect path's own 30 s bound", () => {
  it('cuts an early joiner loose too: it fails as unreachable, the client is abandoned and its drop schedules nothing', async () => {
    const stuck = fakeClient(() => new Promise<void>(() => undefined))
    const fresh = fakeClient(async () => undefined)
    clients.push(stuck, fresh)
    const { vta, signedIn } = controller(AGENT_SIGN_IN_DEADLINE_MS)
    const internals = vta as unknown as Internals
    const early = signedIn().catch((e: Error) => e)
    await jest.advanceTimersByTimeAsync(0)
    const reconnect = internals.signInWithin(agent, AGENT).catch((e: Error) => e)
    await jest.advanceTimersByTimeAsync(30000)
    expect(await reconnect).toBeInstanceOf(Error)
    expect(await early).toMatchObject({ reason: 'unreachable' })
    expect(internals.abandonedClients.has(stuck)).toBe(true)
    expect(stuck.disconnect).toHaveBeenCalled()
    // Linked and offline, its socket error is not a drop of this phone's session.
    internals.state = { ...internals.state, link: { kind: 'linked', vtaDid: AGENT } }
    const dropped = jest.spyOn(internals, 'dropped').mockImplementation(() => undefined)
    const schedule = jest.spyOn(internals, 'scheduleReconnect').mockImplementation(() => undefined)
    built[0].onError(new Error('socket closed') as never)
    expect(dropped).not.toHaveBeenCalled()
    expect(schedule).not.toHaveBeenCalled()
    await expect(signedIn()).resolves.toBe(fresh)
    // Control: a live client's socket error still is a drop.
    fresh.isConnected = false
    built[1].onError(new Error('socket closed') as never)
    expect(schedule).toHaveBeenCalledTimes(1)
  })
})

describe('an abandoned client', () => {
  async function abandoned() {
    const stuck = fakeClient(() => new Promise<void>(() => undefined))
    const fresh = fakeClient(async () => undefined)
    clients.push(stuck, fresh)
    const { vta, signedIn } = controller()
    const failed = signedIn().catch((e: Error) => e)
    await jest.advanceTimersByTimeAsync(DEADLINE)
    await failed
    await signedIn()
    return { vta, internals: vta as unknown as Internals }
  }

  it('delivers nothing: a late message is refused so it stays queued, consent is ignored, a step-up is not asked, a live one still acts', async () => {
    const { vta, internals } = await abandoned()
    const inbound = jest.spyOn(internals, 'inbound').mockImplementation(() => undefined)
    expect(() => built[0].onInbound({} as never)).toThrow(/abandoned/)
    expect(inbound).not.toHaveBeenCalled()
    built[0].onConsentPending({ taskType: 'x', payloadDigest: 'd' } as never)
    expect(vta.getState().awaitingConsentFor).toBeUndefined()
    built[0].onConsentNotGiven({ taskType: 'x' } as never)
    expect(vta.getState().consentNotGiven).toBeUndefined()
    await expect(built[0].onStepUp({} as never)).rejects.toThrow(/abandoned/)
    built[1].onInbound({} as never)
    expect(inbound).toHaveBeenCalledTimes(1)
    built[1].onConsentPending({ taskType: 'x', payloadDigest: 'd' } as never)
    expect(vta.getState().awaitingConsentFor).toBe('x')
  })

  it('does not take a connected screen over: a reopen behind it that is abandoned leaves it connected', async () => {
    const stuck = fakeClient(() => new Promise<void>(() => undefined))
    clients.push(stuck)
    const { vta, signedIn } = controller()
    vta.client(agent, AGENT)
    ;(vta as unknown as Internals).state = { ...vta.getState(), status: 'connected' }
    const failed = signedIn().catch((e: Error) => e)
    await jest.advanceTimersByTimeAsync(DEADLINE)
    expect(await failed).toMatchObject({ reason: 'unreachable' })
    expect(vta.getState().status).toBe('connected')
    expect(stuck.disconnect).toHaveBeenCalled()
  })
})

describe('a call that waits for the session says so (8SGA-SEZ8)', () => {
  const logger = { info: jest.fn(), warn: jest.fn(), debug: jest.fn() }
  const logging = { config: { logger } } as never
  const waits = () => logger.info.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('for the session'))
  const signedInLogging = (vta: VtaAgentController) => (vta as unknown as Internals).signedIn(logging, AGENT)

  beforeEach(() => logger.info.mockClear())

  it('a call that waited on a sign-in says how long, and for which client by its number only', async () => {
    const late = held()
    clients.push(fakeClient(late.connect))
    const { vta } = controller()
    const call = signedInLogging(vta)
    await jest.advanceTimersByTimeAsync(250)
    late.open()
    await call
    expect(waits()).toEqual([expect.stringMatching(/a call waited \d+ ms for the session \(client 7\)$/)])
    const [line] = waits()
    expect(Number(/waited (\d+) ms/.exec(line)?.[1])).toBeGreaterThanOrEqual(250)
    expect(line).not.toMatch(/did:/)
  })

  it('control: a call on a session already open, or one that opens at once, says nothing', async () => {
    clients.push(fakeClient(async () => undefined))
    const { vta } = controller()
    await signedInLogging(vta)
    await signedInLogging(vta)
    expect(waits()).toEqual([])
  })

  it(`control: a wait under ${SESSION_WAIT_LOG_MS} ms says nothing`, async () => {
    const late = held()
    clients.push(fakeClient(late.connect))
    const { vta } = controller()
    const call = signedInLogging(vta)
    await jest.advanceTimersByTimeAsync(SESSION_WAIT_LOG_MS - 1)
    late.open()
    await call
    expect(waits()).toEqual([])
  })
})
