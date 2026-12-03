/**
 * A disconnect while the client's session is starting stops that session: through the real VtaClient and the real
 * VtiMediatorSession. `openAs` made the session the client's only after its start had ended, so a disconnect during
 * the start found no session to stop, and the start went on to open a socket and keep it, beside whatever replaced it.
 */
jest.mock('@bifold/trust-tasks', () => ({
  TRUST_TASK_V2_ENVELOPE_TYPE: 'https://trusttasks.org/binding/didcomm/0.1/envelope',
  tsp: { CODEC_FORMS_RELATIONSHIPS: false },
  signDocumentProof: jest.fn(async (_a: unknown, doc: Record<string, unknown>) => doc),
  signCompactJws: jest.fn(async () => 'header.payload.sig'),
}))
jest.mock('../module/tspCapability', () => ({ chooseCarriage: jest.fn(async () => 'didcomm') }))
jest.mock('../module/vtiTsp', () => ({
  tspSessionForManager: jest.fn(async () => {
    throw new Error('no TSP in this test')
  }),
  packTrustTaskForPeer: jest.fn(),
  unpackTrustTaskFromPeer: jest.fn(),
}))
// The real session, with the mediator found without a network.
jest.mock('../module/VtiMediatorTransport', () => ({
  ...jest.requireActual('../module/VtiMediatorTransport'),
  createVtiClientDid: jest.fn(async () => 'did:peer:2.phone'),
  resolveVtiMediator: jest.fn(async (_a: unknown, did: string) => ({
    did,
    authEndpoint: 'https://mediator.example/mediator/v1',
    wsEndpoint: 'wss://mediator.example/mediator/v1/ws',
    publicJwk: {},
    kid: `${did}#key-1`,
  })),
  resolveDidDocumentRetrying: jest.fn(async () => ({
    service: [{ type: 'DIDCommMessaging', serviceEndpoint: 'did:peer:2.mediator' }],
  })),
  vtiClientIdentityFromDid: jest.fn(async (_a: unknown, did: string) => ({ did, kid: `${did}#key-2`, senderKey: {} })),
}))

import { VtaClient } from '../module/VtaClient'
import { VtiMediatorSession } from '../module/VtiMediatorTransport'

const VTA = 'did:webvh:vta'
const PHONE = 'did:peer:2.phone'

/** A WebSocket that opens 10 ms after it is made. */
class OpeningSocket {
  static made: OpeningSocket[] = []
  readyState = 0
  closed = false
  onmessage?: unknown
  private listeners: Record<string, Array<(e?: unknown) => void>> = {}
  constructor() {
    OpeningSocket.made.push(this)
    setTimeout(() => {
      if (this.closed) return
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

type SessionInternals = {
  accessToken?: string
  ensureAccessToken: () => Promise<void>
  startLiveDelivery: () => Promise<void>
}
const proto = VtiMediatorSession.prototype as unknown as SessionInternals
const real = { ensureAccessToken: proto.ensureAccessToken, startLiveDelivery: proto.startLiveDelivery }

const logger = { warn: jest.fn(), info: jest.fn(), debug: jest.fn(), error: jest.fn() }
const store = { getManager: jest.fn(async () => ({ vtaDid: VTA, did: PHONE, createdAt: 't' })) }
const newClient = () => new VtaClient({ config: { logger } } as never, VTA, store as never, { connectDrainMs: 0 })
const outcomeOf = (p: Promise<void>) =>
  p.then(
    () => 'connected',
    (e: Error) => e.message
  )

let warn: jest.SpyInstance
let loginGate: Promise<void>
let loggedIn: () => void
const realWebSocket = global.WebSocket
beforeEach(() => {
  jest.useFakeTimers()
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
  OpeningSocket.made = []
  ;(global as unknown as { WebSocket: unknown }).WebSocket = OpeningSocket
  loginGate = new Promise<void>((resolve) => (loggedIn = resolve))
  // The login waits for the test; the live-delivery ask is answered at once.
  proto.ensureAccessToken = async function (this: SessionInternals) {
    await loginGate
    this.accessToken = 'x.e30.y'
  }
  proto.startLiveDelivery = async () => undefined
})
afterEach(() => {
  proto.ensureAccessToken = real.ensureAccessToken
  proto.startLiveDelivery = real.startLiveDelivery
  ;(global as unknown as { WebSocket: unknown }).WebSocket = realWebSocket
  warn.mockRestore()
  jest.useRealTimers()
})

describe('a disconnect while the client is connecting', () => {
  it('during the login: the session opens no socket, and the connect ends unconnected', async () => {
    const client = newClient()
    const connecting = outcomeOf(client.connect())
    await jest.advanceTimersByTimeAsync(1)
    await client.disconnect()
    loggedIn()
    await jest.advanceTimersByTimeAsync(50)
    expect(await connecting).toMatch(/stopped|disconnected/)
    expect(OpeningSocket.made).toHaveLength(0)
    expect(client.isConnected).toBe(false)
  })

  it('while its socket opens: that socket is closed, and the connect ends unconnected', async () => {
    const client = newClient()
    loggedIn()
    const connecting = outcomeOf(client.connect())
    await jest.advanceTimersByTimeAsync(1)
    expect(OpeningSocket.made).toHaveLength(1)
    await client.disconnect()
    await jest.advanceTimersByTimeAsync(50)
    expect(await connecting).toMatch(/stopped|disconnected/)
    expect(OpeningSocket.made[0].closed).toBe(true)
    expect(client.isConnected).toBe(false)
  })

  it('at the end of its start: a session whose start ended although it was stopped is not kept', async () => {
    const client = newClient()
    loggedIn()
    // The disconnect comes during the session's last step, past every check of its own.
    proto.startLiveDelivery = async () => {
      await client.disconnect()
    }
    const connecting = outcomeOf(client.connect())
    await jest.advanceTimersByTimeAsync(50)
    expect(await connecting).toMatch(/disconnected while the session to the agent was starting/)
    expect(client.isConnected).toBe(false)
  })

  it('CONTROL: with no disconnect, the client connects on one open socket', async () => {
    const client = newClient()
    loggedIn()
    const connecting = outcomeOf(client.connect())
    await jest.advanceTimersByTimeAsync(50)
    expect(await connecting).toBe('connected')
    expect(OpeningSocket.made).toHaveLength(1)
    expect(OpeningSocket.made[0].closed).toBe(false)
    expect(client.isConnected).toBe(true)
    await client.disconnect()
  })
})
