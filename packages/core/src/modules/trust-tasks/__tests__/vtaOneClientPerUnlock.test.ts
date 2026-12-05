/**
 * One client, and so one session of this phone's DID, per unlock. The app shuts its agent down at a lock and hands
 * over a new one at the unlock; a screen's effect (the presence loop) can build the new agent's client before
 * `restore` hands the agent over. The client of the agent before was never closed: it lived on beside the new one,
 * with its socket and timers, and the mediator closed one of the two as a duplicate channel.
 */
import { VtaClient } from '../module/VtaClient'
import { SESSION_CONNECT_DEADLINE_MS, VtaAgentController } from '../module/vtaAgent'

type FakeClient = {
  connect: jest.Mock
  disconnect: jest.Mock
  whoAmI: jest.Mock
  agentLabel: jest.Mock
  managerDid: string
  isConnected: boolean
  holdPersonaKeys: jest.Mock
  borrowKey: jest.Mock
  checkAlive: jest.Mock
}
const mockMade: FakeClient[] = []
const mockNextConnect: Array<() => Promise<void>> = []
jest.mock('../module/VtaClient', () => ({
  VTA_TASK: jest.requireActual('../module/VtaClient').VTA_TASK,
  refusedAsNotOnAcl: jest.requireActual('../module/VtaClient').refusedAsNotOnAcl,
  TspReplyBreaker: jest.requireActual('../module/VtaClient').TspReplyBreaker,
  consentPendingOf: jest.requireActual('../module/VtaClient').consentPendingOf,
  ManagerKeyUnresolved: jest.requireActual('../module/VtaClient').ManagerKeyUnresolved,
  SwapDoneSignInFailed: jest.requireActual('../module/VtaClient').SwapDoneSignInFailed,
  VtaClient: jest.fn(() => {
    const connect = mockNextConnect.shift() ?? (async () => undefined)
    const client: FakeClient = {
      // Closed until its connect opens it, as a real client.
      connect: jest.fn(async () => {
        await connect()
        client.isConnected = true
      }),
      disconnect: jest.fn(async () => undefined),
      whoAmI: jest.fn(async () => ({ roles: ['admin'] })),
      agentLabel: jest.fn(async () => undefined),
      managerDid: 'did:peer:2.permanent',
      isConnected: false,
      holdPersonaKeys: jest.fn(async () => false),
      borrowKey: jest.fn(async () => ({ keyId: 'k', curve: 'Ed25519' as const, publicKeyMultibase: 'z' })),
      checkAlive: jest.fn(),
    }
    mockMade.push(client)
    return client
  }),
  resolveVtaMediator: jest.fn(async () => ({ did: 'did:peer:2.mediator' })),
}))
jest.mock('../module/VtiMediatorTransport', () => ({
  createVtiClientDid: jest.fn(async () => 'did:peer:2.temporary'),
  createVtiTemporaryDidKey: jest.fn(async () => 'did:key:z6Mktemporary'),
}))

const VTA = 'did:webvh:QmAgent:host'
const OTHER_VTA = 'did:webvh:QmOther:host'
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve))
}

let warn: jest.SpyInstance
beforeEach(() => {
  mockMade.length = 0
  mockNextConnect.length = 0
  ;(VtaClient as unknown as jest.Mock).mockClear()
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => warn.mockRestore())

const replacedLines = () =>
  warn.mock.calls.map((c) => String(c[0])).filter((line) => line.includes('the app replaced its agent'))

/** Linked and online on agent `before`, as at start-up. */
async function onlineOn(before: object) {
  const vta = new VtaAgentController()
  vta.configure({
    now: () => Date.parse('2026-12-03T06:00:00.000Z'),
    linkStore: () => ({
      get: async () => ({ vtaDid: VTA, label: 'Farm', linkedAt: '2026-11-01T00:00:00.000Z' }),
      set: async () => undefined,
      clear: async () => undefined,
    }),
    identityStore: () => ({ setManager: async () => undefined, listPersonas: async () => [] }) as never,
    agentAddress: jest.fn(async () => 'found' as const),
  })
  await vta.restore(before as never)
  await settle()
  expect(vta.getState().link).toMatchObject({ kind: 'linked', connection: { kind: 'online' } })
  expect(mockMade).toHaveLength(1)
  return vta
}

describe('the client of the agent before an unlock', () => {
  it('is closed when a screen builds the new agent’s client first, and the handover keeps the new one', async () => {
    const before = {}
    const after = {}
    const vta = await onlineOn(before)
    const old = mockMade[0]

    const fresh = vta.client(after as never, VTA)
    expect(mockMade).toHaveLength(2)
    expect(fresh).toBe(mockMade[1])
    expect(old.disconnect).toHaveBeenCalledTimes(1)
    expect(replacedLines()).toEqual(['[VTA] the app replaced its agent: the session of the one before is closed'])

    // The unlock hands the agent over: the client a screen built for it is the one kept, and opened.
    await vta.restore(after as never)
    await settle()
    expect(mockMade).toHaveLength(2)
    expect(fresh.disconnect).not.toHaveBeenCalled()
    expect(vta.client(after as never, VTA)).toBe(fresh)
    expect(vta.getState().link).toMatchObject({ kind: 'linked', connection: { kind: 'online' } })
  })

  it('a caller still holding the agent before is given the client now in use, and closes nothing', async () => {
    const before = {}
    const after = {}
    const vta = await onlineOn(before)
    const fresh = vta.client(after as never, VTA)

    expect(vta.client(before as never, VTA)).toBe(fresh)
    expect(mockMade).toHaveLength(2)
    expect(fresh.disconnect).not.toHaveBeenCalled()
    // Also once the agent was handed over: the one before is never given a session of its own again.
    await vta.restore(after as never)
    await settle()
    expect(vta.client(before as never, VTA)).toBe(fresh)
    expect(mockMade).toHaveLength(2)
    expect(fresh.disconnect).not.toHaveBeenCalled()
  })

  it('for another agent, the agent before is given a client that is not kept and closes nothing', async () => {
    const before = {}
    const after = {}
    const vta = await onlineOn(before)
    const fresh = vta.client(after as never, VTA)

    const stray = vta.client(before as never, OTHER_VTA)
    expect(stray).not.toBe(fresh)
    expect(fresh.disconnect).not.toHaveBeenCalled()
    expect(vta.client(after as never, VTA)).toBe(fresh)
    expect(mockMade).toHaveLength(3)
  })

  it('an old client whose connect fails late, after it was replaced, does not fail the link', async () => {
    let failOld: (e: Error) => void = () => undefined
    mockNextConnect.push(
      () =>
        new Promise<void>((_, reject) => {
          failOld = reject
        })
    )
    const before = {}
    const after = {}
    const vta = new VtaAgentController()
    vta.configure({
      now: () => Date.parse('2026-12-03T06:00:00.000Z'),
      linkStore: () => ({
        get: async () => ({ vtaDid: VTA, label: 'Farm', linkedAt: '2026-11-01T00:00:00.000Z' }),
        set: async () => undefined,
        clear: async () => undefined,
      }),
      identityStore: () => ({ setManager: async () => undefined, listPersonas: async () => [] }) as never,
      agentAddress: jest.fn(async () => 'found' as const),
    })
    const connecting = vta.connect(before as never, VTA).catch((e: Error) => e.message)
    await settle()
    expect(vta.getState().status).toBe('connecting')

    vta.client(after as never, VTA)
    failOld(new Error('socket closed during handshake (1000)'))
    expect(await connecting).toBe('socket closed during handshake (1000)')
    expect(vta.getState().status).not.toBe('failed')
    expect(vta.getState().error).toBeUndefined()
  })

  it('an old client whose connect opens late, after it was replaced, is closed and never shown connected', async () => {
    let openOld: () => void = () => undefined
    mockNextConnect.push(
      () =>
        new Promise<void>((resolve) => {
          openOld = resolve
        })
    )
    const before = {}
    const after = {}
    const vta = new VtaAgentController()
    vta.configure({
      now: () => Date.parse('2026-12-03T06:00:00.000Z'),
      linkStore: () => ({
        get: async () => ({ vtaDid: VTA, label: 'Farm', linkedAt: '2026-11-01T00:00:00.000Z' }),
        set: async () => undefined,
        clear: async () => undefined,
      }),
      identityStore: () => ({ setManager: async () => undefined, listPersonas: async () => [] }) as never,
      agentAddress: jest.fn(async () => 'found' as const),
    })
    const connecting = vta.connect(before as never, VTA)
    await settle()
    const old = mockMade[0]
    vta.client(after as never, VTA)
    expect(old.disconnect).toHaveBeenCalledTimes(1)

    openOld()
    await connecting
    expect(old.disconnect).toHaveBeenCalledTimes(2)
    expect(old.whoAmI).not.toHaveBeenCalled()
    expect(vta.getState().status).not.toBe('connected')
  })

  describe('a reconnect still running on the agent before', () => {
    function controller() {
      const vta = new VtaAgentController()
      vta.configure({
        now: () => Date.parse('2026-12-03T06:00:00.000Z'),
        linkStore: () => ({
          get: async () => ({ vtaDid: VTA, label: 'Farm', linkedAt: '2026-11-01T00:00:00.000Z' }),
          set: async () => undefined,
          clear: async () => undefined,
        }),
        identityStore: () => ({ setManager: async () => undefined, listPersonas: async () => [] }) as never,
        agentAddress: jest.fn(async () => 'found' as const),
      })
      return vta
    }
    const dropLines = () =>
      warn.mock.calls
        .map((c) => String(c[0]))
        .filter((line) => /reconnect try|session dropped|sign-in failed|reconnect failed/.test(line))

    it('ends without a drop when its client is closed, and the handover brings the new agent online', async () => {
      let failOld: (e: Error) => void = () => undefined
      mockNextConnect.push(() => new Promise<void>((_, reject) => (failOld = reject)))
      const before = {}
      const after = {}
      const vta = controller()
      void vta.restore(before as never)
      await settle()
      expect(mockMade).toHaveLength(1)

      vta.client(after as never, VTA)
      failOld(new Error('socket closed during handshake (1000)'))
      await settle()
      expect(dropLines()).toEqual([])
      expect(vta.getState().status).not.toBe('failed')

      await vta.restore(after as never)
      await settle()
      expect(vta.getState().link).toMatchObject({ kind: 'linked', connection: { kind: 'online' } })
      expect(mockMade).toHaveLength(2)
      expect(dropLines()).toEqual([])
    })

    it('handed over while it still ran: the new agent signs in once it ends', async () => {
      let failOld: (e: Error) => void = () => undefined
      mockNextConnect.push(() => new Promise<void>((_, reject) => (failOld = reject)))
      const before = {}
      const after = {}
      const vta = controller()
      void vta.restore(before as never)
      await settle()
      const fresh = vta.client(after as never, VTA)
      // The handover's own sign-in finds the reconnect running and is dropped.
      void vta.restore(after as never)
      await settle()
      expect(fresh.connect).not.toHaveBeenCalled()

      failOld(new Error('socket closed during handshake (1000)'))
      await settle()
      expect(fresh.connect).toHaveBeenCalledTimes(1)
      expect(vta.getState().link).toMatchObject({ kind: 'linked', connection: { kind: 'online' } })
      expect(dropLines()).toEqual([])
    })
  })

  describe('timers set for the agent before', () => {
    function linkedController() {
      const vta = new VtaAgentController()
      vta.configure({
        now: () => Date.parse('2026-12-03T06:00:00.000Z'),
        linkStore: () => ({
          // Reached recently: a link unreached for long reads as gone, which ends its retries (agentGone.ts).
          get: async () => ({ vtaDid: VTA, label: 'Farm', linkedAt: '2026-12-03T05:00:00.000Z' }),
          set: async () => undefined,
          clear: async () => undefined,
        }),
        identityStore: () => ({ setManager: async () => undefined, listPersonas: async () => [] }) as never,
        agentAddress: jest.fn(async () => 'found' as const),
      })
      return vta
    }
    const turns = async () => {
      for (let i = 0; i < 8; i++) await jest.advanceTimersByTimeAsync(0)
    }
    beforeEach(() => jest.useFakeTimers())
    afterEach(() => jest.useRealTimers())

    it(`its ${SESSION_CONNECT_DEADLINE_MS / 1000} s sign-in deadline lets go of its own sign-in only, never the next agent's`, async () => {
      let openNew: () => void = () => undefined
      // The sign-in on the agent before never ends, closed or not; the next agent's waits for the test.
      mockNextConnect.push(() => new Promise<void>(() => undefined))
      mockNextConnect.push(() => new Promise<void>((resolve) => (openNew = resolve)))
      const before = {}
      const after = {}
      const vta = linkedController()
      void vta.restore(before as never)
      await turns()
      const fresh = vta.client(after as never, VTA)
      const connectingNew = vta.connect(after as never, VTA)
      await jest.advanceTimersByTimeAsync(SESSION_CONNECT_DEADLINE_MS + 1)
      expect(fresh.disconnect).not.toHaveBeenCalled()
      openNew()
      await connectingNew
      expect(vta.getState().status).toBe('connected')
    })

    it('a reconnect it scheduled signs in with the client now in use, and builds none for it', async () => {
      mockNextConnect.push(async () => {
        throw new Error('socket failed to open')
      })
      const before = {}
      const after = {}
      const vta = linkedController()
      void vta.restore(before as never)
      await turns()
      expect(mockMade).toHaveLength(1)
      const fresh = vta.client(after as never, VTA)
      await jest.advanceTimersByTimeAsync(60_000)
      await turns()
      expect(mockMade).toHaveLength(2)
      expect(fresh.connect).toHaveBeenCalledTimes(1)
      expect(vta.getState().link).toMatchObject({ kind: 'linked', connection: { kind: 'online' } })
    })
  })

  it('an agent handed over again after it was replaced is in use again: its client is kept', async () => {
    const before = {}
    const after = {}
    const vta = await onlineOn(before)
    vta.client(after as never, VTA)
    await vta.restore(after as never)
    await settle()

    await vta.restore(before as never)
    await settle()
    const again = vta.client(before as never, VTA)
    expect(mockMade).toHaveLength(3)
    expect(again).toBe(mockMade[2])
    expect(again.disconnect).not.toHaveBeenCalled()
    expect(vta.getState().link).toMatchObject({ kind: 'linked', connection: { kind: 'online' } })
  })

  it('handed over with no client built for it first: a caller still holding the agent before is given the one in use', async () => {
    const before = {}
    const after = {}
    const vta = await onlineOn(before)
    await vta.restore(after as never)
    await settle()
    expect(mockMade).toHaveLength(2)
    const inUse = mockMade[1]
    expect(vta.client(before as never, VTA)).toBe(inUse)
    expect(mockMade).toHaveLength(2)
    expect(inUse.disconnect).not.toHaveBeenCalled()
  })

  it('CONTROL: the same agent asking for another agent DID builds a client for it and closes none', async () => {
    const agent = {}
    const vta = await onlineOn(agent)
    vta.client(agent as never, OTHER_VTA)
    expect(mockMade).toHaveLength(2)
    expect(mockMade[0].disconnect).not.toHaveBeenCalled()
    expect(replacedLines()).toEqual([])
  })

  describe('what a replaced client still reports', () => {
    type Options = {
      onError(e: Error): void
      onInbound(m: unknown): void
      onConsentPending(p: { taskType: string; payloadDigest: string }): void
      onConsentNotGiven(p: { taskType: string }): void
      onStepUp(r: unknown, c: unknown): Promise<'approve' | 'deny'>
    }
    const optionsOf = (i: number) => (VtaClient as unknown as jest.Mock).mock.calls[i][3] as Options
    const replaced = async () => {
      const vta = await onlineOn({})
      vta.client({} as never, VTA)
      return { vta, old: optionsOf(0), inUse: optionsOf(1), before: vta.getState() }
    }
    const message = { type: 't', body: { type: 'https://example.org/unknown/0.1' } }

    it('a late message is refused, so its session leaves it queued', async () => {
      const { old } = await replaced()
      expect(() => old.onInbound(message)).toThrow(/abandoned/)
    })

    it('an error, a consent wait, its end and a step-up change nothing, and the step-up is not asked', async () => {
      const { vta, old, before } = await replaced()
      old.onError(new Error('late'))
      old.onConsentPending({ taskType: 't', payloadDigest: 'z' })
      old.onConsentNotGiven({ taskType: 't' })
      await expect(old.onStepUp({}, {})).rejects.toThrow(/abandoned/)
      expect(vta.getState()).toBe(before)
    })

    it('CONTROL: the client in use is heard: its message, its error and its consent end', async () => {
      const { vta, inUse } = await replaced()
      expect(() => inUse.onInbound(message)).not.toThrow()
      inUse.onConsentNotGiven({ taskType: 't' })
      expect(vta.getState().consentNotGiven).toMatchObject({ taskType: 't' })
      // Its drop asks for a reconnect: not started here, or its timer would outlive the test.
      const reconnect = jest
        .spyOn(vta as unknown as { scheduleReconnect: () => void }, 'scheduleReconnect')
        .mockImplementation(() => undefined)
      inUse.onError(new Error('now'))
      expect(vta.getState().error).toBe('now')
      expect(reconnect).toHaveBeenCalledTimes(1)
    })
  })

  it('control: the same agent asking again is given its own client, and nothing is closed', async () => {
    const agent = {}
    const vta = await onlineOn(agent)
    expect(vta.client(agent as never, VTA)).toBe(mockMade[0])
    expect(mockMade).toHaveLength(1)
    expect(mockMade[0].disconnect).not.toHaveBeenCalled()
    expect(replacedLines()).toEqual([])
  })
})
