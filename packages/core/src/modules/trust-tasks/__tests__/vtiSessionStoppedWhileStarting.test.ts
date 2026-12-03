/**
 * A session stopped while it was starting stays stopped. `start` checked `stopped` nowhere: a session its owner
 * stopped during the login, the socket's open or the first delivery ask still kept the socket that opened, armed its
 * poll and its renewal, and lived on beside the session that replaced it, as a second socket of the same DID.
 */
import { VtiMediatorSession, type VtiClientIdentity, type VtiMediatorEndpoints } from '../module/VtiMediatorTransport'

const identity: VtiClientIdentity = {
  did: 'did:peer:2:member',
  kid: 'did:peer:2:member#key-2',
  senderKey: {} as never,
}
const mediator: VtiMediatorEndpoints = {
  did: 'did:peer:2:mediator',
  authEndpoint: 'https://mediator.example/mediator/v1',
  wsEndpoint: 'wss://mediator.example/mediator/v1/ws',
  publicJwk: {} as never,
  kid: 'did:peer:2:mediator#key-1',
}
const agent = {
  config: { logger: { info: () => undefined, debug: () => undefined, warn: () => undefined, error: () => undefined } },
} as never

/** A WebSocket that opens 10 ms after it is made. */
class OpeningSocket {
  static made: OpeningSocket[] = []
  /** The first socket made is closed at its handshake (a refused token), as the mediator does. */
  static refuseFirst = false
  readyState = 0
  closed = false
  onmessage?: unknown
  private listeners: Record<string, Array<(e?: unknown) => void>> = {}
  constructor() {
    OpeningSocket.made.push(this)
    const refuse = OpeningSocket.refuseFirst && OpeningSocket.made.length === 1
    setTimeout(() => {
      if (refuse) {
        for (const fn of [...(this.listeners.close ?? [])]) fn({ code: 1008, reason: 'token refused' })
        return
      }
      this.readyState = 1
      for (const fn of [...(this.listeners.open ?? [])]) fn()
    }, 10)
  }
  addEventListener(type: string, fn: (e?: unknown) => void) {
    this.listeners[type] = [...(this.listeners[type] ?? []), fn]
  }
  removeEventListener(type: string, fn: (e?: unknown) => void) {
    this.listeners[type] = (this.listeners[type] ?? []).filter((f) => f !== fn)
  }
  close() {
    this.closed = true
    this.readyState = 3
  }
}

type Internals = {
  accessToken?: string
  socket?: OpeningSocket
  pollTimer?: unknown
  renewTimer?: unknown
  ensureAccessToken: () => Promise<void>
  sendOnSocket: (m: unknown) => Promise<void>
  requestDelivery: (onSocketOnly?: boolean, id?: string) => Promise<void>
  reopen: () => Promise<void>
}

/** A session whose login, live-delivery ask and first delivery ask are each scripted. */
function session(
  script: {
    login?: () => Promise<void>
    firstAsk?: () => Promise<void>
    cachedToken?: boolean
  } = {}
) {
  const s = new VtiMediatorSession(agent, identity, mediator, {})
  const internals = s as unknown as Internals
  // A token that renews in an hour: `scheduleRenewal` arms a timer for it.
  const exp = Math.floor(Date.now() / 1000) + 3600
  const jwt = `x.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.y`
  if (script.cachedToken) internals.accessToken = jwt
  const login = jest.fn(async () => {
    await (script.login ?? (async () => undefined))()
    internals.accessToken = jwt
  })
  internals.ensureAccessToken = login
  internals.sendOnSocket = jest.fn(async () => undefined)
  internals.requestDelivery = jest.fn(script.firstAsk ?? (async () => undefined))
  return { s, internals, login }
}

const outcomeOf = (p: Promise<void>) =>
  p.then(
    () => 'started',
    (e: Error) => e.message
  )

describe('a mediator session stopped while it was starting', () => {
  const realWebSocket = global.WebSocket
  beforeEach(() => {
    jest.useFakeTimers()
    OpeningSocket.made = []
    ;(global as unknown as { WebSocket: unknown }).WebSocket = OpeningSocket
  })
  afterEach(() => {
    jest.useRealTimers()
    ;(global as unknown as { WebSocket: unknown }).WebSocket = realWebSocket
  })

  it('stopped during the login: opens no socket', async () => {
    let loggedIn: () => void = () => undefined
    const { s, internals } = session({ login: () => new Promise<void>((resolve) => (loggedIn = resolve)) })
    const started = outcomeOf(s.start())
    await s.stop()
    loggedIn()
    await jest.advanceTimersByTimeAsync(50)
    expect(await started).toMatch(/session stopped while it was starting/)
    expect(OpeningSocket.made).toHaveLength(0)
    expect(internals.socket).toBeUndefined()
  })

  it('stopped while its socket opened: that socket is closed, never kept, and nothing is armed', async () => {
    const { s, internals } = session()
    const started = outcomeOf(s.start())
    await jest.advanceTimersByTimeAsync(1)
    expect(OpeningSocket.made).toHaveLength(1)
    await s.stop()
    await jest.advanceTimersByTimeAsync(50)
    expect(await started).toMatch(/session stopped while it was starting/)
    expect(OpeningSocket.made[0].closed).toBe(true)
    expect(internals.socket).toBeUndefined()
    expect(internals.pollTimer).toBeUndefined()
    expect(internals.renewTimer).toBeUndefined()
  })

  it('stopped while its socket opened on a cached token: no new login, no second socket', async () => {
    const { s, login } = session({ cachedToken: true })
    const started = outcomeOf(s.start())
    await jest.advanceTimersByTimeAsync(1)
    await s.stop()
    await jest.advanceTimersByTimeAsync(50)
    expect(await started).toMatch(/session stopped/)
    expect(login).toHaveBeenCalledTimes(1)
    expect(OpeningSocket.made).toHaveLength(1)
  })

  it('stopped during the login a refused cached token is retried with: no second socket (the review probe)', async () => {
    let logins = 0
    let loggedIn: () => void = () => undefined
    const { s, internals } = session({
      cachedToken: true,
      login: () => (++logins === 1 ? Promise.resolve() : new Promise<void>((resolve) => (loggedIn = resolve))),
    })
    OpeningSocket.refuseFirst = true
    try {
      const started = outcomeOf(s.start())
      await jest.advanceTimersByTimeAsync(20)
      // The first socket was refused at its handshake; the retry's login is running.
      expect(OpeningSocket.made).toHaveLength(1)
      await s.stop()
      loggedIn()
      await jest.advanceTimersByTimeAsync(50)
      expect(await started).toMatch(/session stopped/)
      expect(OpeningSocket.made).toHaveLength(1)
      expect(internals.socket).toBeUndefined()
    } finally {
      OpeningSocket.refuseFirst = false
    }
  })

  it('stopped during its first delivery ask: arms no poll and no renewal', async () => {
    let asked: () => void = () => undefined
    const { s, internals } = session({ firstAsk: () => new Promise<void>((resolve) => (asked = resolve)) })
    const started = outcomeOf(s.start())
    await jest.advanceTimersByTimeAsync(20)
    await s.stop()
    asked()
    await jest.advanceTimersByTimeAsync(50)
    expect(await started).toMatch(/session stopped while it was starting/)
    expect(internals.pollTimer).toBeUndefined()
    expect(internals.renewTimer).toBeUndefined()
  })

  it('stopped during its first delivery ask on a cached token: no new login, no second socket', async () => {
    let asked: () => void = () => undefined
    const { s, login } = session({
      cachedToken: true,
      firstAsk: () => new Promise<void>((_, reject) => (asked = () => reject(new Error('socket closed')))),
    })
    const started = outcomeOf(s.start())
    await jest.advanceTimersByTimeAsync(20)
    await s.stop()
    asked()
    await jest.advanceTimersByTimeAsync(50)
    expect(await started).toMatch(/socket closed|session stopped/)
    expect(login).toHaveBeenCalledTimes(1)
    expect(OpeningSocket.made).toHaveLength(1)
  })

  it('stopped while its login waits to be tried again: no further login', async () => {
    const s = new VtiMediatorSession(agent, identity, mediator, {})
    // The session's own login loop, with a login that does not answer the first time.
    const login = jest.fn(async () => {
      throw new Error('the mediator did not answer the login')
    })
    ;(s as unknown as { login: () => Promise<string> }).login = login
    const started = outcomeOf(s.start())
    await jest.advanceTimersByTimeAsync(1)
    expect(login).toHaveBeenCalledTimes(1)
    await s.stop()
    await jest.advanceTimersByTimeAsync(10_000)
    expect(await started).toMatch(/session stopped/)
    expect(login).toHaveBeenCalledTimes(1)
    expect(OpeningSocket.made).toHaveLength(0)
  })

  it('a stopped session does not reopen, whatever asks: no login, no socket', async () => {
    const { s, internals, login } = session()
    await s.stop()
    expect(await outcomeOf(internals.reopen())).toMatch(/session stopped/)
    await jest.advanceTimersByTimeAsync(50)
    expect(login).not.toHaveBeenCalled()
    expect(OpeningSocket.made).toHaveLength(0)
  })

  it('control: a session not stopped starts, keeps its socket, and arms its poll and renewal', async () => {
    const { s, internals } = session()
    const started = outcomeOf(s.start())
    await jest.advanceTimersByTimeAsync(50)
    expect(await started).toBe('started')
    expect(internals.socket).toBe(OpeningSocket.made[0])
    expect(OpeningSocket.made[0].closed).toBe(false)
    expect(internals.pollTimer).toBeDefined()
    expect(internals.renewTimer).toBeDefined()
    await s.stop()
  })
})
