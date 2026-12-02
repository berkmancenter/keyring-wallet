/**
 * A sign-in that never answers is abandoned at its deadline: every caller waiting on it fails, its client is closed
 * and dropped, and the next call signs in afresh instead of joining the dead one.
 */
import { AGENT_SIGN_IN_DEADLINE_MS, VtaAgentController } from '../module/vtaAgent'

const AGENT = 'did:webvh:Qm:alice'

function fakeClient(connect: () => Promise<void>) {
  const client = {
    isConnected: false,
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

jest.mock('../module/VtaClient', () => ({
  VTA_TASK: jest.requireActual('../module/VtaClient').VTA_TASK,
  refusedAsNotOnAcl: jest.requireActual('../module/VtaClient').refusedAsNotOnAcl,
  TspReplyBreaker: jest.requireActual('../module/VtaClient').TspReplyBreaker,
  consentPendingOf: jest.requireActual('../module/VtaClient').consentPendingOf,
  ManagerKeyUnresolved: jest.requireActual('../module/VtaClient').ManagerKeyUnresolved,
  SwapDoneSignInFailed: jest.requireActual('../module/VtaClient').SwapDoneSignInFailed,
  VtaClient: jest.fn(() => {
    const next = clients.shift()
    if (!next) throw new Error('no client queued')
    return next
  }),
  resolveVtaMediator: jest.fn(async () => ({ did: 'did:peer:2.mediator' })),
}))

const agent = {} as never
const DEADLINE = 1000

type Internals = { signedIn(agent: unknown, vtaDid: string): Promise<{ isConnected: boolean }> }

function controller() {
  const vta = new VtaAgentController()
  vta.configure({
    signInDeadlineMs: DEADLINE,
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
})
afterEach(() => jest.useRealTimers())

describe('signing in with a deadline', () => {
  it('ships a deadline above the 30 s the app gives the hello', () => {
    expect(AGENT_SIGN_IN_DEADLINE_MS).toBeGreaterThan(30000)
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
