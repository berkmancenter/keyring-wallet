import { DeviceEventEmitter } from 'react-native'
import type { EnrolmentOffer } from '@bifold/trust-tasks'

import { AGENT_NOT_FOUND_CONFIRM_MS } from '../module/agentGone'
import {
  GONE_OTHER_RECHECK_MS,
  GRANT_HOLD_MS,
  MAX_RECONNECT_TRIES,
  SESSION_CONNECT_DEADLINE_MS,
  UNLINK_TELL_DEADLINE_MS,
  UNLINK_TELL_QUEUE_MS,
  agentTransition,
  VtaAgentController,
  keepManagerMessage,
} from '../module/vtaAgent'
import { currentAgentDid } from '../module/currentAgent'
import { vtiAgent } from '../module/vtiAgent'
import { EnrolmentError } from '../module/vtaEnrolment'
import { VTI_PERSONA_KEYS_HELD_EVENT } from '../module/communityChanged'
import { VTA_UNLINKING_EVENT } from '../module/unlinkEvent'

// The controller runs the whole link — submit, wait for the admin, sign in as
// the temporary key, rotate onto a long-lived one, remember the agent — and
// every step moves the one state the screens read (plan §4.2).

const mockClient = {
  connect: jest.fn(async () => undefined),
  disconnect: jest.fn(async () => undefined),
  whoAmI: jest.fn(async (_timeoutMs?: number, _onSent?: () => void) => ({ roles: ['admin'] })),
  rotateManagerKey: jest.fn(async () => 'did:peer:2.permanent'),
  agentLabel: jest.fn(async (): Promise<{ label: string; source: string } | undefined> => undefined),
  managerDid: 'did:peer:2.permanent',
  isConnected: false,
  holdPersonaKeys: jest.fn(async () => false),
  borrowKey: jest.fn(async () => ({ keyId: 'k', curve: 'Ed25519' as const, publicKeyMultibase: 'z' })),
  /** Trust tasks sent through the client; unlink uses it to tell the agent. */
  task: jest.fn(
    async (
      _type: string,
      _payload: Record<string, unknown>,
      _timeoutMs?: number,
      _extras?: Record<string, unknown>,
      onSent?: () => void
    ): Promise<unknown> => {
      onSent?.()
      return {}
    }
  ),
  /** Drops the tasks queued and not yet sent; unlink calls it before telling the agent. */
  dropQueued: jest.fn(),
  /** What the agent holds; a community's own agent holds its VTC. */
  listContexts: jest.fn(async (): Promise<{ id: string; name?: string; did?: string }[]> => []),
}

jest.mock('../module/VtaClient', () => ({
  VTA_TASK: jest.requireActual('../module/VtaClient').VTA_TASK,
  refusedAsNotOnAcl: jest.requireActual('../module/VtaClient').refusedAsNotOnAcl,
  TspReplyBreaker: jest.requireActual('../module/VtaClient').TspReplyBreaker,
  consentPendingOf: jest.requireActual('../module/VtaClient').consentPendingOf,
  ManagerKeyUnresolved: jest.requireActual('../module/VtaClient').ManagerKeyUnresolved,
  SwapDoneSignInFailed: jest.requireActual('../module/VtaClient').SwapDoneSignInFailed,
  VtaClient: jest.fn(() => mockClient),
  resolveVtaMediator: jest.fn(async () => ({ did: 'did:peer:2.mediator' })),
}))
jest.mock('../module/VtiMediatorTransport', () => ({
  createVtiClientDid: jest.fn(async () => 'did:peer:2.temporary'),
  createVtiTemporaryDidKey: jest.fn(async () => 'did:key:z6Mktemporary'),
}))

const offer: EnrolmentOffer = {
  v: 1,
  t: 'vta-enrol',
  vta: 'did:webvh:Qm:alice',
  label: 'Lab agent',
  url: 'http://page/api/offers/n',
  n: 'NONCE0123456789ABCD',
  exp: 2_000_000_000,
}

function controller(
  overrides: { submit?: jest.Mock; waitForGrant?: jest.Mock; linked?: unknown; grantCheckDeadlineMs?: number } = {}
) {
  const saved: unknown[] = []
  let stored = overrides.linked as never
  const vta = new VtaAgentController()
  const current = () => stored as unknown
  const submit = overrides.submit ?? jest.fn(async () => ({ did: 'did:peer:2.temp', code: 'ABCD-EFGH' }))
  const waitForGrant = overrides.waitForGrant ?? jest.fn(async () => undefined)
  vta.configure({
    now: () => 1_000,
    linkStore: () => ({
      get: async () => stored,
      set: async (link) => {
        saved.push(link)
        stored = link as never
      },
      clear: async () => {
        stored = undefined as never
      },
    }),
    identityStore: () => ({ setManager: async () => undefined }) as never,
    enrol: { submit: submit as never, waitForGrant: waitForGrant as never },
    ...(overrides.grantCheckDeadlineMs ? { grantCheckDeadlineMs: overrides.grantCheckDeadlineMs } : {}),
  })
  return { vta, saved, submit, waitForGrant, current }
}

beforeEach(() => {
  jest.clearAllMocks()
  mockClient.listContexts.mockImplementation(async () => [])
  mockClient.connect.mockImplementation(async () => undefined)
  mockClient.whoAmI.mockImplementation(async () => ({ roles: ['admin'] }))
  mockClient.agentLabel.mockImplementation(async () => undefined)
})

// Alberto, 10-05: "block it". A full_stack agent's DID advertises only
// VTARest (keyring-test), so the agent is asked, once signed in, before the
// link is saved.
describe("a community's own agent", () => {
  const COMMUNITY = 'did:webvh:QmC:dids-keyring-test.ic3.dev:keyring-lab-community-vtc'
  const resolving = (docs: Record<string, string[]>) =>
    ({
      dids: {
        resolve: jest.fn(async (did: string) => ({
          didDocument: { id: did, service: (docs[did] ?? []).map((type) => ({ type })) },
        })),
      },
    }) as never

  it('holding a context named "VTC": refused before anything is kept', async () => {
    mockClient.listContexts.mockResolvedValue([
      { id: 'vta', name: 'Verifiable Trust Agent', did: offer.vta },
      { id: 'keyring-lab-community', name: 'VTC', did: COMMUNITY },
    ])
    const { vta, saved } = controller()
    vta.scanOffer(offer)
    await vta.confirmOffer({} as never)
    expect(vta.getState().link).toMatchObject({ kind: 'notLinked', lastError: { reason: 'communityAgent' } })
    expect(saved).toEqual([])
    expect(mockClient.rotateManagerKey).not.toHaveBeenCalled()
    expect(mockClient.disconnect).toHaveBeenCalled()
  })

  it("holding a context whose DID is a community's, whatever its name: refused", async () => {
    mockClient.listContexts.mockResolvedValue([{ id: 'lab', name: 'Lab', did: COMMUNITY }])
    const { vta, saved } = controller()
    vta.scanOffer(offer)
    await vta.confirmOffer(resolving({ [offer.vta]: ['VTARest'], [COMMUNITY]: ['VTCRest', 'VTCStatusList'] }))
    expect(vta.getState().link).toMatchObject({ kind: 'notLinked', lastError: { reason: 'communityAgent' } })
    expect(saved).toEqual([])
  })

  it("a person's own agent, holding their identities, links as before", async () => {
    mockClient.listContexts.mockResolvedValue([
      { id: 'vta', name: 'Verifiable Trust Agent', did: offer.vta },
      { id: 'p1', name: 'Keyring Lab Community', did: 'did:webvh:QmP:dids.ic3.dev:p1' },
    ])
    const { vta, saved } = controller()
    vta.scanOffer(offer)
    await vta.confirmOffer(
      resolving({ [offer.vta]: ['VTARest'], 'did:webvh:QmP:dids.ic3.dev:p1': ['DIDCommMessaging'] })
    )
    expect(vta.getState().link.kind).toBe('linked')
    expect(saved).toHaveLength(1)
  })

  it('an agent that cannot say what it holds is not refused for it', async () => {
    mockClient.listContexts.mockRejectedValue(new Error('the VTA did not answer'))
    const { vta } = controller()
    vta.scanOffer(offer)
    await vta.confirmOffer({} as never)
    expect(vta.getState().link.kind).toBe('linked')
  })
})

describe('linking through the controller', () => {
  it('asks before anything is minted, then links and remembers the agent', async () => {
    const { vta, saved, submit } = controller()
    vta.scanOffer(offer)
    expect(vta.getState().link.kind).toBe('confirming')
    expect(submit).not.toHaveBeenCalled()

    await vta.confirmOffer({} as never)
    expect(mockClient.connect).toHaveBeenCalled()
    expect(mockClient.rotateManagerKey).toHaveBeenCalled()
    expect(saved).toEqual([{ vtaDid: offer.vta, label: offer.label, linkedAt: new Date(1_000).toISOString() }])
    expect(vta.getState().link).toMatchObject({ kind: 'linked', vtaDid: offer.vta, connection: { kind: 'online' } })
    expect(vta.getState().status).toBe('connected')
  })

  it('shows the code while the admin decides', async () => {
    let release: () => void = () => undefined
    const waitForGrant = jest.fn(() => new Promise<void>((resolve) => (release = resolve)))
    const { vta } = controller({ waitForGrant })
    vta.scanOffer(offer)
    const done = vta.confirmOffer({} as never)
    await new Promise((resolve) => setImmediate(resolve))
    expect(vta.getState().link).toMatchObject({ kind: 'awaitingGrant', code: 'ABCD-EFGH' })
    release()
    await done
    expect(vta.getState().link.kind).toBe('linked')
  })

  it('a refusal ends the attempt with its reason, and nothing is remembered', async () => {
    const waitForGrant = jest.fn(async () => {
      throw new EnrolmentError('the admin refused this phone', 'refused')
    })
    const { vta, saved } = controller({ waitForGrant })
    vta.scanOffer(offer)
    await vta.confirmOffer({} as never)
    expect(vta.getState().link).toMatchObject({ kind: 'notLinked', lastError: { reason: 'refused' } })
    expect(saved).toEqual([])
    expect(mockClient.rotateManagerKey).not.toHaveBeenCalled()
  })

  it('a cancel while waiting wins over a grant that arrives late', async () => {
    let release: () => void = () => undefined
    const waitForGrant = jest.fn(() => new Promise<void>((resolve) => (release = resolve)))
    const { vta, saved } = controller({ waitForGrant })
    vta.scanOffer(offer)
    const done = vta.confirmOffer({} as never)
    await new Promise((resolve) => setImmediate(resolve))
    vta.cancelLink()
    release()
    await done
    expect(vta.getState().link.kind).toBe('notLinked')
    expect(mockClient.connect).not.toHaveBeenCalled()
    expect(saved).toEqual([])
  })

  // The 227 iOS link failure: the agent took the swap and the phone stored the
  // new key, but signing in as it stalled — and the whole link was reported as
  // failed. The swap is done; only the sign-in is outstanding, and that is the
  // ordinary one, retried.
  it('a swap that went through but whose new sign-in failed is a link, reconnecting, not a failure', async () => {
    jest.useFakeTimers()
    try {
      const { SwapDoneSignInFailed } = jest.requireActual('../module/VtaClient')
      mockClient.rotateManagerKey.mockImplementationOnce(async () => {
        throw new SwapDoneSignInFailed('did:peer:2.permanent', new Error('the mediator authenticate did not answer'))
      })
      const { vta, current } = controller()
      vta.scanOffer(offer)
      const before = mockClient.connect.mock.calls.length
      await vta.confirmOffer({} as never)
      await jest.advanceTimersByTimeAsync(2_000)
      // Linked, not failed; remembered, since the agent holds this phone's new key…
      expect(vta.getState().link).toMatchObject({ kind: 'linked', vtaDid: offer.vta })
      expect(current()).toMatchObject({ vtaDid: offer.vta })
      // …and it signed in again by itself, and is online.
      expect(mockClient.connect.mock.calls.length).toBeGreaterThan(before + 1)
      expect(vta.getState().link).toMatchObject({ kind: 'linked', connection: { kind: 'online' } })
    } finally {
      jest.useRealTimers()
    }
  })

  it('a rotation that fails leaves the phone unlinked, not half-linked', async () => {
    mockClient.rotateManagerKey.mockImplementationOnce(async () => {
      throw new Error('acl/swap-key refused')
    })
    const { vta, current } = controller()
    vta.scanOffer(offer)
    await vta.confirmOffer({} as never)
    expect(vta.getState().link).toMatchObject({ kind: 'notLinked', lastError: { reason: 'failed' } })
    // Remembered while the swap was in flight, forgotten once it settled as not done.
    expect(current()).toBeUndefined()
  })
})

describe('a linked phone after a restart', () => {
  const linked = { vtaDid: offer.vta, label: offer.label, linkedAt: 't0' }

  // 233: until the saved link is read, "not linked" is not an answer yet.
  it('says when the saved link has been read, whether or not there was one', async () => {
    const withLink = controller({ linked }).vta
    expect(withLink.getState().linkRestored).toBe(false)
    expect(withLink.getState().link.kind).toBe('notLinked')
    await withLink.restore({} as never)
    expect(withLink.getState()).toMatchObject({ linkRestored: true, link: { kind: 'linked' } })

    const none = controller({}).vta
    await none.restore({} as never)
    expect(none.getState()).toMatchObject({ linkRestored: true, link: { kind: 'notLinked' } })
  })

  it('comes back offline and reconnects on its own', async () => {
    const { vta } = controller({ linked })
    await vta.restore({} as never)
    await new Promise((resolve) => setImmediate(resolve))
    expect(mockClient.connect).toHaveBeenCalled()
    expect(vta.getState().link).toMatchObject({ kind: 'linked', connection: { kind: 'online' } })
  })

  // IN-53 (226): a sign-in that never settled kept the "already reconnecting"
  // guard set, so every later attempt (foreground, unlock, retry) returned at
  // once and the phone never reached its agent again, with nothing in the log.
  it('a sign-in that never finishes does not block the next: past its deadline it retries and comes online', async () => {
    jest.useFakeTimers()
    try {
      mockClient.connect.mockImplementationOnce(() => new Promise<undefined>(() => undefined))
      const { vta } = controller({ linked })
      await vta.restore({} as never)
      await Promise.resolve()
      expect(mockClient.connect).toHaveBeenCalledTimes(1)
      // Past the deadline, and the first backoff: a second sign-in, which answers.
      await jest.advanceTimersByTimeAsync(SESSION_CONNECT_DEADLINE_MS + 2_000)
      expect(mockClient.connect).toHaveBeenCalledTimes(2)
      expect(vta.getState().link).toMatchObject({ kind: 'linked', connection: { kind: 'online' } })
    } finally {
      jest.useRealTimers()
    }
  })

  // A reconnect that can never succeed must not loop for ever out of sight:
  // after its tries, it stops and the agent screen says so, with Try again.
  it('stops after its tries and says so; Try again starts afresh', async () => {
    jest.useFakeTimers()
    try {
      mockClient.connect.mockImplementation(async () => {
        throw new Error('the mediator authenticate did not answer within 15000 ms')
      })
      const { vta } = controller({ linked })
      await vta.restore({} as never)
      await jest.advanceTimersByTimeAsync(10 * 60_000)
      expect(mockClient.connect).toHaveBeenCalledTimes(1 + MAX_RECONNECT_TRIES)
      expect(vta.getState().reconnectGaveUp).toBe(true)
      // Nothing more by itself…
      await jest.advanceTimersByTimeAsync(10 * 60_000)
      expect(mockClient.connect).toHaveBeenCalledTimes(1 + MAX_RECONNECT_TRIES)
      // …until the person asks; this time the agent answers.
      mockClient.connect.mockImplementation(async () => undefined)
      await vta.tryAgainNow({} as never)
      expect(vta.getState().reconnectGaveUp).toBe(false)
      expect(vta.getState().link).toMatchObject({ kind: 'linked', connection: { kind: 'online' } })
    } finally {
      jest.useRealTimers()
    }
  })

  // The #183 lesson: tries must never stack into parallel sign-ins.
  it('never runs two sign-ins at once: Try again and an unlock wait on the one in flight', async () => {
    jest.useFakeTimers()
    try {
      mockClient.connect.mockImplementation(() => new Promise<undefined>(() => undefined))
      const { vta } = controller({ linked })
      await vta.restore({} as never)
      await jest.advanceTimersByTimeAsync(1_000)
      void vta.tryAgainNow({} as never)
      void vta.tryAgainNow({} as never)
      void vta.restore({ tag: 'unlocked' } as never)
      await jest.advanceTimersByTimeAsync(5_000)
      expect(mockClient.connect).toHaveBeenCalledTimes(1)
    } finally {
      mockClient.connect.mockImplementation(async () => undefined)
      jest.useRealTimers()
    }
  })

  it('schedules a quiet retry when the agent cannot be reached', async () => {
    jest.useFakeTimers()
    try {
      mockClient.connect.mockImplementation(async () => {
        throw new Error('socket closed')
      })
      const { vta } = controller({ linked })
      await vta.restore({} as never)
      // Let the failed first sign-in settle (no timer is due yet: the retry is 1 s away).
      await jest.advanceTimersByTimeAsync(0)
      // Still connecting (IN-48: a start-up failure is not shown as offline yet)…
      expect(vta.getState().link).toMatchObject({
        connection: { kind: 'connecting', since: 1_000, reason: 'socket closed' },
      })
      // …with a retry scheduled: after the first backoff it tries again.
      const attempts = mockClient.connect.mock.calls.length
      await jest.advanceTimersByTimeAsync(1_000)
      expect(mockClient.connect.mock.calls).toHaveLength(attempts + 1)
    } finally {
      jest.useRealTimers()
    }
  })

  it('ends the link when the agent no longer accepts this phone', async () => {
    mockClient.connect.mockImplementation(async () => {
      throw new Error('refusing trust task: DID not in ACL')
    })
    const { vta } = controller({ linked })
    await vta.restore({} as never)
    await new Promise((resolve) => setImmediate(resolve))
    expect(vta.getState().link).toMatchObject({ kind: 'revoked', reason: expect.stringMatching(/not in ACL/) })
  })

  // a2's finding on #1130: a phone revoked from another device (lost) loses what it keeps, as an unlink does.
  it('says the phone has lost its agent when the agent no longer accepts it', async () => {
    const said: unknown[] = []
    const sub = DeviceEventEmitter.addListener(VTA_UNLINKING_EVENT, (e) => said.push(e))
    try {
      mockClient.connect.mockImplementation(async () => {
        throw new Error('refusing trust task: DID not in ACL')
      })
      const { vta } = controller({ linked })
      await vta.restore({} as never)
      await new Promise((resolve) => setImmediate(resolve))
      expect(vta.getState().link.kind).toBe('revoked')
      expect(said).toEqual([{ vtaDid: expect.any(String), revoked: true }])
    } finally {
      sub.remove()
    }
  })

  it('control: a linked phone whose agent answers says nothing of losing it', async () => {
    const said: unknown[] = []
    const sub = DeviceEventEmitter.addListener(VTA_UNLINKING_EVENT, (e) => said.push(e))
    try {
      const { vta } = controller({ linked })
      await vta.restore({} as never)
      await new Promise((resolve) => setImmediate(resolve))
      expect(vta.getState().link.kind).toBe('linked')
      expect(said).toEqual([])
    } finally {
      sub.remove()
    }
  })
})

describe('linking without a QR through the controller', () => {
  // Pasted, scanned as a bare DID, or from Create agent: all end in the same
  // grant check, which asks the agent what it holds before keeping the link.
  it("a community's own agent is refused once the grant is seen: nothing kept, the person told why", async () => {
    mockClient.listContexts.mockResolvedValue([{ id: 'lab', name: 'VTC', did: 'did:webvh:QmC:host:lab-vtc' }])
    const { vta, saved } = controller()
    await vta.startManualLink({} as never, offer.vta, 'alice host')
    await vta.checkManualGrant({} as never)
    expect(vta.getState().link).toMatchObject({ kind: 'notLinked', lastError: { reason: 'communityAgent' } })
    expect(saved).toEqual([])
    expect(mockClient.rotateManagerKey).not.toHaveBeenCalled()
  })

  it('shows the key, reports "not yet" while the agent refuses it, then links and rotates', async () => {
    const { vta, saved } = controller()
    await vta.startManualLink({} as never, offer.vta, 'alice host')
    // The Farm's Admin DID field takes only a did:key.
    expect(vta.getState().link).toMatchObject({ kind: 'showingKey', did: 'did:key:z6Mktemporary' })
    expect(jest.requireMock('../module/VtiMediatorTransport').createVtiClientDid).not.toHaveBeenCalled()

    mockClient.whoAmI.mockImplementationOnce(async () => {
      throw new Error('refusing trust task: DID not in ACL')
    })
    await vta.checkManualGrant({} as never)
    expect(vta.getState().link).toMatchObject({ kind: 'showingKey', notYet: true, checking: false })
    expect(mockClient.rotateManagerKey).not.toHaveBeenCalled()

    await vta.checkManualGrant({} as never)
    expect(mockClient.rotateManagerKey).toHaveBeenCalledTimes(1)
    expect(saved).toEqual([{ vtaDid: offer.vta, label: 'alice host', linkedAt: new Date(1_000).toISOString() }])
    expect(vta.getState().link).toMatchObject({ kind: 'linked', connection: { kind: 'online' } })
  })

  /**
   * An agent can fail to answer at all rather than refuse: its reply is lost
   * when it is produced before the transport's relationship can carry it (seen
   * on a lab VTA, 2026-09-22). Nothing else ever settles the attempt, so the
   * deadline has to, or the person watches a spinner for as long as they can
   * bear it.
   */
  it('says so when the agent does not answer, and keeps the key on screen', async () => {
    const { vta } = controller({ grantCheckDeadlineMs: 20 })
    await vta.startManualLink({} as never, offer.vta, 'alice host')
    let answer: (value: { roles: string[] }) => void = () => undefined
    mockClient.whoAmI.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))

    await vta.checkManualGrant({} as never)
    expect(vta.getState().link).toMatchObject({
      kind: 'showingKey',
      did: 'did:key:z6Mktemporary',
      checking: false,
      noAnswer: true,
      notYet: false,
    })

    // The answer we gave up on arrives late: it must not link the phone behind
    // the person's back.
    answer({ roles: ['admin'] })
    await new Promise((resolve) => setImmediate(resolve))
    expect(vta.getState().link).toMatchObject({ kind: 'showingKey', noAnswer: true })
    expect(mockClient.rotateManagerKey).not.toHaveBeenCalled()

    // Trying again takes the answer that arrived late, and links as usual.
    await vta.checkManualGrant({} as never)
    expect(mockClient.rotateManagerKey).toHaveBeenCalledTimes(1)
    expect(vta.getState().link).toMatchObject({ kind: 'linked' })
  })

  /**
   * Android, 2026-09-24: signing in took about 5.5 s on a slow emulator and the
   * agent answered about 4.3 s after the question, so one shared 10 s budget ran
   * out 0.1 s before the answer arrived. The check gave up, disconnected, and
   * threw the answer away. Signing in has its own bound; the agent's time to
   * answer starts when the question is sent.
   */
  it('a slow sign-in does not use up the time the agent has to answer', async () => {
    const { vta } = controller({ grantCheckDeadlineMs: 30 })
    await vta.startManualLink({} as never, offer.vta, 'alice host')
    mockClient.connect.mockImplementationOnce(() => new Promise<undefined>((resolve) => setTimeout(resolve, 80)))

    await vta.checkManualGrant({} as never)
    expect(mockClient.whoAmI.mock.calls[0][0]).toBe(GRANT_HOLD_MS)
    expect(vta.getState().link).toMatchObject({ kind: 'linked' })
  })

  /**
   * On a slow link the answer can arrive after the deadline. It is kept, and
   * the next "I've been added" settles from it at once: no second sign-in, no
   * second question, both of which would be just as slow.
   */
  it('an answer that arrives after the deadline settles the next tap at once', async () => {
    const { vta } = controller({ grantCheckDeadlineMs: 20 })
    await vta.startManualLink({} as never, offer.vta, 'alice host')
    let refuse: (error: Error) => void = () => undefined
    mockClient.whoAmI.mockImplementationOnce((_timeoutMs?: number, onSent?: () => void) => {
      onSent?.()
      return new Promise((_resolve, reject) => (refuse = reject))
    })

    await vta.checkManualGrant({} as never)
    expect(vta.getState().link).toMatchObject({ kind: 'showingKey', noAnswer: true })

    refuse(new Error('refusing trust task: DID not in ACL'))
    await vta.checkManualGrant({} as never)
    expect(vta.getState().link).toMatchObject({ kind: 'showingKey', notYet: true, noAnswer: false })
    expect(mockClient.connect).toHaveBeenCalledTimes(1)
    expect(mockClient.whoAmI).toHaveBeenCalledTimes(1)
  })

  it('the client giving up on an answer reads as no answer, not as a failure', async () => {
    const { vta } = controller({ grantCheckDeadlineMs: 20 })
    await vta.startManualLink({} as never, offer.vta, 'alice host')
    mockClient.whoAmI.mockImplementationOnce(async () => {
      throw new Error('[TrustTasks:VtaClient] the VTA did not answer https://trusttasks.org/spec/auth/whoami/0.1')
    })

    await vta.checkManualGrant({} as never)
    expect(vta.getState().link).toMatchObject({ kind: 'showingKey', checking: false, noAnswer: true })
  })

  // IN-135: a check cut short before the agent took the key (a sleep closed
  // the socket, a lock shut the agent down) is passing. The key stays, marked
  // unanswered, and the next check uses the same key: the host may already
  // have added it. It used to end the attempt, and the next one made a new key.
  it('a check cut short before the key was taken leaves the same key showing, unanswered', async () => {
    const { vta } = controller()
    await vta.startManualLink({} as never, offer.vta, 'alice host')
    const shown = vta.getState().link
    mockClient.connect.mockImplementationOnce(async () => {
      throw new Error('the mediator refused the socket')
    })
    await vta.checkManualGrant({} as never)
    expect(vta.getState().link).toMatchObject({ kind: 'showingKey', noAnswer: true, checking: false })
    expect((vta.getState().link as { did?: string }).did).toBe((shown as { did?: string }).did)
    // The next check goes on with that key, and links.
    await vta.checkManualGrant({} as never)
    expect(vta.getState().link.kind).toBe('linked')
  })

  it("a community's own agent still ends the attempt", async () => {
    const { vta } = controller()
    await vta.startManualLink({} as never, offer.vta, 'alice host')
    mockClient.listContexts.mockImplementationOnce(async () => [{ id: 'vtc', name: 'VTC' }])
    await vta.checkManualGrant({} as never)
    expect(vta.getState().link).toMatchObject({ kind: 'notLinked', lastError: { reason: 'communityAgent' } })
  })
})

describe("the agent screen's state", () => {
  it('a fresh link plays the introduction once, and dismissing it is remembered', async () => {
    const { vta, saved } = controller()
    vta.scanOffer(offer)
    await vta.confirmOffer({} as never)
    expect(vta.getState().introSeen).toBe(false)
    expect(vta.getState().activity.map((a) => a.kind)).toEqual(['linked'])
    await vta.markIntroSeen({} as never)
    expect(vta.getState().introSeen).toBe(true)
    expect(saved[saved.length - 1]).toMatchObject({ introSeenAt: new Date(1_000).toISOString() })
    vta.showIntro()
    expect(vta.getState().introSeen).toBe(false)
  })

  it('a restored link that already saw the introduction does not show it again', async () => {
    const { vta } = controller({ linked: { vtaDid: offer.vta, label: 'x', linkedAt: 't0', introSeenAt: 't1' } })
    await vta.restore({} as never)
    expect(vta.getState().introSeen).toBe(true)
  })

  it('records going offline and coming back, not every retry', async () => {
    const { vta } = controller({ linked: { vtaDid: offer.vta, label: 'x', linkedAt: 't0', introSeenAt: 't1' } })
    await vta.restore({} as never)
    await new Promise((resolve) => setImmediate(resolve))
    expect(vta.getState().link).toMatchObject({ connection: { kind: 'online' } })
    // restored → online is the first connect of the session, noted as back online
    expect(vta.getState().activity.map((a) => a.kind)).toEqual(['reconnected'])
  })
})

describe("the agent's own name", () => {
  const linked = { vtaDid: offer.vta, label: offer.label, linkedAt: 't0', introSeenAt: 't1' }
  const settle = () => new Promise((resolve) => setImmediate(resolve))

  it('is read once linked, and arrives after the link: nothing waits for it', async () => {
    let answer: (label: { label: string; source: string }) => void = () => undefined
    mockClient.agentLabel.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    const { vta } = controller()
    vta.scanOffer(offer)
    await vta.confirmOffer({} as never)
    // Linked while the name is still on its way: the screen shows the host meanwhile.
    expect(vta.getState().link).toMatchObject({ kind: 'linked' })
    expect(vta.getState().agentNames?.[offer.vta]).toBeUndefined()
    answer({ label: 'Alberto’s agent', source: 'agentName' })
    await settle()
    expect(vta.getState().agentNames).toEqual({ [offer.vta]: { label: 'Alberto’s agent', source: 'agentName' } })
  })

  it('is asked once per agent per app run, not on every reconnect', async () => {
    mockClient.agentLabel.mockImplementation(async () => ({ label: 'runner', source: 'vtaName' }))
    const { vta } = controller({ linked })
    await vta.restore({} as never)
    await settle()
    await vta.connect({} as never, offer.vta)
    await settle()
    expect(mockClient.agentLabel).toHaveBeenCalledTimes(1)
    expect(vta.getState().agentNames).toEqual({ [offer.vta]: { label: 'runner', source: 'vtaName' } })
  })

  it('no name is no name — and asked again next session, as "none" can mean unreachable', async () => {
    mockClient.agentLabel.mockImplementation(async () => {
      throw new Error('never happens: agentLabel does not throw, but a bug must not break linking')
    })
    const { vta } = controller({ linked })
    // One agent for the session: another would be the app replacing its agent, whose client is closed.
    const agent = {} as never
    await vta.restore(agent)
    await settle()
    expect(vta.getState().link).toMatchObject({ kind: 'linked', connection: { kind: 'online' } })
    expect(vta.getState().agentNames).toBeUndefined()
    mockClient.agentLabel.mockImplementation(async () => undefined)
    await vta.connect(agent, offer.vta)
    await settle()
    expect(mockClient.agentLabel).toHaveBeenCalledTimes(2)
    expect(vta.getState().agentNames).toBeUndefined()
  })
})

describe('when the app replaces its agent (an unlock after a lock builds a new one)', () => {
  const linked = { vtaDid: offer.vta, label: offer.label, linkedAt: 't0', introSeenAt: 't1' }
  const persona = {
    communityDid: 'did:c:x',
    vtaDid: offer.vta,
    did: 'did:webvh:Q:x',
    contextId: 'ctx',
    vtaKeyIds: { signing: 's', keyAgreement: 'ka' },
    kmsKeyIds: { signing: `vta-copy:${offer.vta}:s`, keyAgreement: `vta-copy:${offer.vta}:ka` },
    createdAt: 't0',
  }

  it("reconnects on the new agent and fetches every identity's keys into it", async () => {
    const vta = new VtaAgentController()
    vta.configure({
      now: () => 1_000,
      linkStore: () => ({ get: async () => linked as never, set: async () => undefined, clear: async () => undefined }),
      identityStore: () => ({ setManager: async () => undefined, listPersonas: async () => [persona] }) as never,
    })
    const agentA = { tag: 'A' } as never
    const agentB = { tag: 'B' } as never
    await vta.restore(agentA)
    await new Promise((resolve) => setImmediate(resolve))
    expect(vta.getState().link).toMatchObject({ kind: 'linked', connection: { kind: 'online' } })
    const VtaClientMock = jest.requireMock('../module/VtaClient').VtaClient as jest.Mock
    VtaClientMock.mockClear()
    mockClient.connect.mockClear()
    mockClient.holdPersonaKeys.mockClear()

    // Locking dropped the in-memory keys and the agent; unlocking made agent B.
    await vta.restore(agentB)
    await new Promise((resolve) => setImmediate(resolve))
    await new Promise((resolve) => setImmediate(resolve))

    expect(VtaClientMock.mock.calls.map((call) => call[0])).toContain(agentB)
    expect(mockClient.connect).toHaveBeenCalled()
    expect(mockClient.holdPersonaKeys).toHaveBeenCalledWith(persona, 'session sweep')
    expect(vta.getState().link).toMatchObject({ kind: 'linked', connection: { kind: 'online' } })
  })

  it('fetches the keys again when the SAME agent comes back from a lock (it was shut down and restarted)', async () => {
    const vta = new VtaAgentController()
    vta.configure({
      now: () => 1_000,
      linkStore: () => ({ get: async () => linked as never, set: async () => undefined, clear: async () => undefined }),
      identityStore: () => ({ setManager: async () => undefined, listPersonas: async () => [persona] }) as never,
    })
    const agent = { tag: 'same' } as never
    await vta.restore(agent)
    await new Promise((resolve) => setImmediate(resolve))
    mockClient.connect.mockClear()
    mockClient.holdPersonaKeys.mockClear()

    // Lock → unlock: the app restarts the same agent (its in-memory keys were
    // dropped at the lock) and restores the controller again.
    await vta.restore(agent)
    await new Promise((resolve) => setImmediate(resolve))
    await new Promise((resolve) => setImmediate(resolve))

    expect(mockClient.connect).toHaveBeenCalled()
    expect(mockClient.holdPersonaKeys).toHaveBeenCalledWith(persona, 'session sweep')
    expect(vta.getState().link).toMatchObject({ kind: 'linked', connection: { kind: 'online' } })
  })

  it("says when an identity's keys are back, so its inbox can sign in then", async () => {
    const vta = new VtaAgentController()
    vta.configure({
      now: () => 1_000,
      linkStore: () => ({ get: async () => linked as never, set: async () => undefined, clear: async () => undefined }),
      identityStore: () => ({ setManager: async () => undefined, listPersonas: async () => [persona] }) as never,
    })
    const held: unknown[] = []
    const sub = DeviceEventEmitter.addListener(VTI_PERSONA_KEYS_HELD_EVENT, (e) => held.push(e))
    await vta.restore({ tag: 'unlocked' } as never)
    await new Promise((resolve) => setImmediate(resolve))
    await new Promise((resolve) => setImmediate(resolve))
    sub.remove()
    expect(held).toEqual([{ did: persona.did }])
  })

  it('says nothing for an identity whose keys could not be fetched', async () => {
    const vta = new VtaAgentController()
    vta.configure({
      now: () => 1_000,
      linkStore: () => ({ get: async () => linked as never, set: async () => undefined, clear: async () => undefined }),
      identityStore: () => ({ setManager: async () => undefined, listPersonas: async () => [persona] }) as never,
    })
    mockClient.holdPersonaKeys.mockRejectedValueOnce(new Error('the VTA did not answer'))
    const held: unknown[] = []
    const sub = DeviceEventEmitter.addListener(VTI_PERSONA_KEYS_HELD_EVENT, (e) => held.push(e))
    await vta.restore({ tag: 'unlocked' } as never)
    await new Promise((resolve) => setImmediate(resolve))
    await new Promise((resolve) => setImmediate(resolve))
    sub.remove()
    expect(held).toEqual([])
  })

  /** Unlocking is the commonest thing a person does: it must not flash "Signing in" or "offline". */
  it('keeps the link shown online and connected while the new session opens, and opens only one', async () => {
    const vta = new VtaAgentController()
    vta.configure({
      now: () => 1_000,
      linkStore: () => ({ get: async () => linked as never, set: async () => undefined, clear: async () => undefined }),
      identityStore: () => ({ setManager: async () => undefined, listPersonas: async () => [persona] }) as never,
    })
    const agentA = { tag: 'A' } as never
    const agentB = { tag: 'B' } as never
    await vta.restore(agentA)
    await new Promise((resolve) => setImmediate(resolve))
    expect(vta.getState().status).toBe('connected')
    const seen: string[] = []
    const stop = vta.subscribe(() =>
      seen.push(
        `${vta.getState().status}/${(vta.getState().link as { connection?: { kind: string } }).connection?.kind}`
      )
    )
    mockClient.connect.mockClear()
    let open!: () => void
    mockClient.connect.mockImplementationOnce(
      () => new Promise<undefined>((resolve) => (open = () => resolve(undefined)))
    )

    // The screen's own effect asks for a session while the unlock reopens one.
    const restoring = vta.restore(agentB)
    await new Promise((resolve) => setImmediate(resolve))
    const screen = vta.connect(agentB, offer.vta)
    open()
    await Promise.all([restoring, screen])
    await new Promise((resolve) => setImmediate(resolve))
    stop()

    expect(mockClient.connect).toHaveBeenCalledTimes(1)
    expect(seen.every((s) => s === 'connected/online')).toBe(true)
    expect(vta.getState().link).toMatchObject({ kind: 'linked', connection: { kind: 'online' } })
  })

  /** What the link does not say: a rooms screen waits for the reopen, and reads again when it is done (#772, 276.9). */
  it('says a session is opening while the unlock reopens it, and when it opened', async () => {
    let clock = 1_000
    const vta = new VtaAgentController()
    vta.configure({
      now: () => clock,
      linkStore: () => ({ get: async () => linked as never, set: async () => undefined, clear: async () => undefined }),
      identityStore: () => ({ setManager: async () => undefined, listPersonas: async () => [persona] }) as never,
    })
    await vta.restore({ tag: 'A' } as never)
    await new Promise((resolve) => setImmediate(resolve))
    expect(vta.getState()).toMatchObject({ sessionOpening: false, sessionOpenedAt: 1_000 })
    let open!: () => void
    mockClient.connect.mockImplementationOnce(
      () => new Promise<undefined>((resolve) => (open = () => resolve(undefined)))
    )
    clock = 5_000

    const restoring = vta.restore({ tag: 'B' } as never)
    await new Promise((resolve) => setImmediate(resolve))
    expect(vta.getState()).toMatchObject({ sessionOpening: true, sessionOpenedAt: 1_000 })
    open()
    await restoring
    await new Promise((resolve) => setImmediate(resolve))

    expect(vta.getState()).toMatchObject({ sessionOpening: false, sessionOpenedAt: 5_000 })
  })

  it('a reopen that fails ends the opening and keeps when a session last opened (control)', async () => {
    let clock = 1_000
    const vta = new VtaAgentController()
    vta.configure({
      now: () => clock,
      linkStore: () => ({ get: async () => linked as never, set: async () => undefined, clear: async () => undefined }),
      identityStore: () => ({ setManager: async () => undefined, listPersonas: async () => [persona] }) as never,
    })
    await vta.restore({ tag: 'A' } as never)
    await new Promise((resolve) => setImmediate(resolve))
    mockClient.connect.mockRejectedValueOnce(new Error('mediator unreachable'))
    clock = 5_000

    await vta.restore({ tag: 'B' } as never)

    expect(vta.getState()).toMatchObject({ sessionOpening: false, sessionOpenedAt: 1_000 })
    await vta.unlink({ tag: 'B' } as never)
  })

  it('counts a reopen that fails as a drop, and retries', async () => {
    const vta = new VtaAgentController()
    vta.configure({
      now: () => 1_000,
      linkStore: () => ({ get: async () => linked as never, set: async () => undefined, clear: async () => undefined }),
      identityStore: () => ({ setManager: async () => undefined, listPersonas: async () => [persona] }) as never,
    })
    await vta.restore({ tag: 'A' } as never)
    await new Promise((resolve) => setImmediate(resolve))
    mockClient.connect.mockRejectedValueOnce(new Error('mediator unreachable'))

    await vta.restore({ tag: 'B' } as never)

    expect(vta.getState().link).toMatchObject({ kind: 'linked', connection: { kind: 'reconnecting' } })
    await vta.unlink({ tag: 'B' } as never)
  })

  it('never hands out a client built for another agent', async () => {
    const vta = new VtaAgentController()
    vta.configure({
      now: () => 1_000,
      linkStore: () => ({ get: async () => linked as never, set: async () => undefined, clear: async () => undefined }),
      identityStore: () => ({ setManager: async () => undefined, listPersonas: async () => [] }) as never,
    })
    const agentA = { tag: 'A' } as never
    const agentB = { tag: 'B' } as never
    const VtaClientMock = jest.requireMock('../module/VtaClient').VtaClient as jest.Mock
    VtaClientMock.mockClear()
    vta.client(agentA, offer.vta)
    vta.client(agentB, offer.vta)
    expect(VtaClientMock.mock.calls.map((call) => call[0])).toEqual([agentA, agentB])
  })
})

describe("erasing this phone's copy of its agent", () => {
  const linked = { vtaDid: offer.vta, label: offer.label, linkedAt: 't0', introSeenAt: 't1' }
  const persona = (communityDid: string, vtaDid: string) => ({
    communityDid,
    vtaDid,
    did: `did:webvh:Q:${communityDid}`,
    contextId: 'ctx',
    vtaKeyIds: { signing: 's', keyAgreement: 'ka' },
    kmsKeyIds: { signing: `kms-s-${communityDid}`, keyAgreement: `kms-ka-${communityDid}` },
    createdAt: 't0',
  })

  it("erases only this agent's identities, their key copies and community records, then unlinks", async () => {
    let stored: unknown = linked
    const forgetPersona = jest.fn(async () => undefined)
    const forgetManager = jest.fn(async () => undefined)
    const forgetCommunity = jest.fn(async () => undefined)
    const deleteKey = jest.fn(async () => true)
    const vta = new VtaAgentController()
    vta.configure({
      now: () => 1_000,
      linkStore: () => ({
        get: async () => stored as never,
        set: async (l) => void (stored = l),
        clear: async () => void (stored = undefined),
      }),
      identityStore: () =>
        ({
          setManager: async () => undefined,
          forgetManager,
          forgetPersona,
          listPersonas: async () => [
            persona('did:c:mine', offer.vta),
            persona('did:c:other', 'did:webvh:another-agent'),
          ],
        }) as never,
      communityStore: () => ({ forgetCommunity }),
    })
    await vta.restore({} as never)
    await new Promise((resolve) => setImmediate(resolve))

    await vta.eraseThisPhonesCopy({ kms: { deleteKey } } as never)

    expect(deleteKey.mock.calls.map(([o]) => (o as { keyId: string }).keyId).sort()).toEqual([
      'kms-ka-did:c:mine',
      'kms-s-did:c:mine',
    ])
    expect(forgetPersona).toHaveBeenCalledTimes(1)
    // Under its own agent: another agent's identity for the same community stays.
    expect(forgetPersona).toHaveBeenCalledWith('did:c:mine', 'did:webvh:Qm:alice')
    expect(forgetCommunity).toHaveBeenCalledWith('did:c:mine', 'did:webvh:Q:did:c:mine')
    expect(forgetCommunity).not.toHaveBeenCalledWith('did:c:other')
    expect(forgetManager).toHaveBeenCalledWith(offer.vta)
    expect(stored).toBeUndefined()
    expect(vta.getState().link).toEqual({ kind: 'notLinked' })
  })
})

describe('unlinking this phone from its agent', () => {
  const linked = { vtaDid: offer.vta, label: offer.label, linkedAt: 't0', introSeenAt: 't1' }

  function unlinkable(overrides: { clear?: jest.Mock; forgetManager?: jest.Mock } = {}) {
    let stored: unknown = linked
    const clear = overrides.clear ?? jest.fn(async () => void (stored = undefined))
    const forgetManager = overrides.forgetManager ?? jest.fn(async () => undefined)
    const vta = new VtaAgentController()
    vta.configure({
      now: () => 1_000,
      linkStore: () => ({ get: async () => stored as never, set: async (l) => void (stored = l), clear }),
      identityStore: () => ({ setManager: async () => undefined, forgetManager }) as never,
    })
    return { vta, clear, forgetManager, stored: () => stored }
  }

  // A6 (228, upstream alignment): Unlink also tells the agent — stop waking this
  // phone, and end its sessions (auth/revoke-session/0.2, all) — best-effort,
  // bounded, and never in the way of the local unlink.
  const SET_WAKE = 'https://trusttasks.org/spec/device/set-wake/0.2'
  const REVOKE = 'https://trusttasks.org/spec/auth/revoke-session/0.2'
  const told = () => mockClient.task.mock.calls.map(([type, payload]) => ({ type, payload }))

  // 11-18: what the phone keeps for the agent's identities goes with it (rooms/messageCache listens), before anything.
  it('says it is unlinking before anything of the agent is let go', async () => {
    const said: unknown[] = []
    const sub = DeviceEventEmitter.addListener(VTA_UNLINKING_EVENT, (e) =>
      said.push([e, mockClient.task.mock.calls.length])
    )
    try {
      mockClient.task.mockClear()
      const { vta } = unlinkable()
      await vta.restore({} as never)
      await new Promise((resolve) => setImmediate(resolve))
      await vta.unlink({} as never)
      // Said once, with the agent's DID, before the agent was told anything.
      expect(said).toEqual([[{ vtaDid: expect.any(String) }, 0]])
    } finally {
      sub.remove()
    }
  })

  it('tells a reachable agent first: stop waking this phone, then end its sessions', async () => {
    mockClient.task.mockClear()
    const { vta, stored } = unlinkable()
    await vta.restore({} as never)
    await new Promise((resolve) => setImmediate(resolve))
    await vta.unlink({} as never)
    expect(told()).toEqual([
      { type: SET_WAKE, payload: {} },
      { type: REVOKE, payload: { all: true, reason: 'Unlinked on this phone' } },
    ])
    expect(stored()).toBeUndefined()
    expect(vta.getState().link).toEqual({ kind: 'notLinked' })
  })

  describe("the community session's failure", () => {
    const failed = 'Error importing key'
    const setVti = (next: Record<string, unknown>) => (vtiAgent as unknown as { set(n: unknown): void }).set(next)
    const next = { vtaDid: 'did:webvh:next', label: 'Next', linkedAt: 't1', introSeenAt: 't1' }

    afterEach(() => setVti({ status: 'disconnected', did: undefined, error: undefined }))

    it('goes with the last agent', async () => {
      const { vta } = unlinkable()
      await vta.restore({} as never)
      setVti({ status: 'failed', error: failed })
      await vta.unlink({} as never)
      expect(vta.getState().link).toEqual({ kind: 'notLinked' })
      expect(vtiAgent.getState()).toMatchObject({ status: 'disconnected', error: undefined })
    })

    it('stays while another agent comes up', async () => {
      let stored: unknown = linked
      const vta = new VtaAgentController()
      vta.configure({
        now: () => 1_000,
        linkStore: () => ({
          get: async () => stored as never,
          set: async (l) => void (stored = l),
          clear: async () => void (stored = next),
        }),
        identityStore: () => ({ setManager: async () => undefined, forgetManager: async () => undefined }) as never,
      })
      await vta.restore({} as never)
      setVti({ status: 'failed', error: failed })
      await vta.unlink({} as never)
      expect(vta.getState().link).toMatchObject({ kind: 'linked', vtaDid: next.vtaDid })
      expect(vtiAgent.getState()).toMatchObject({ status: 'failed', error: failed })
    })

    it('a session still open stays open: only its error goes', async () => {
      const { vta } = unlinkable()
      await vta.restore({} as never)
      setVti({ status: 'connected', did: 'did:webvh:persona', error: failed })
      await vta.unlink({} as never)
      expect(vtiAgent.getState()).toMatchObject({ status: 'connected', did: 'did:webvh:persona', error: undefined })
    })
  })

  it('still unlinks when the agent refuses either step', async () => {
    mockClient.task.mockClear()
    mockClient.task.mockImplementation(async () => {
      throw new Error('forbidden')
    })
    try {
      const { vta, stored } = unlinkable()
      await vta.restore({} as never)
      await new Promise((resolve) => setImmediate(resolve))
      await vta.unlink({} as never)
      expect(told().map((t) => t.type)).toEqual([SET_WAKE, REVOKE])
      expect(stored()).toBeUndefined()
      expect(vta.getState().link).toEqual({ kind: 'notLinked' })
    } finally {
      mockClient.task.mockImplementation(async (_t, _p, _x, _e, onSent) => {
        onSent?.()
        return {}
      })
    }
  })

  it('does not wait on a silent agent past its deadline', async () => {
    jest.useFakeTimers()
    mockClient.task.mockClear()
    // Told, and no answer.
    mockClient.task.mockImplementation((_t, _p, _x, _e, onSent) => {
      onSent?.()
      return new Promise(() => undefined)
    })
    try {
      const { vta, stored } = unlinkable()
      await vta.restore({} as never)
      await jest.advanceTimersByTimeAsync(0)
      const done = vta.unlink({} as never)
      await jest.advanceTimersByTimeAsync(UNLINK_TELL_DEADLINE_MS + 100)
      await done
      expect(stored()).toBeUndefined()
      expect(vta.getState().link).toEqual({ kind: 'notLinked' })
    } finally {
      mockClient.task.mockImplementation(async (_t, _p, _x, _e, onSent) => {
        onSent?.()
        return {}
      })
      jest.useRealTimers()
    }
  })

  // 227 gate U4 (09-30, lab): an unlink tapped while the phone's startup
  // tasks were still queued (whoami … device/list, ~9 s) never reached the
  // agent: the tell queued behind them and the 5 s deadline, counted from the
  // tap, ran out first; the agent's session stayed open. The queued tasks are
  // dropped (they are pointless once the phone unlinks), and the deadline
  // counts from when the tell leaves the phone.
  it('drops the tasks still queued, then tells the agent', async () => {
    mockClient.task.mockClear()
    mockClient.dropQueued.mockClear()
    const { vta } = unlinkable()
    await vta.restore({} as never)
    await new Promise((resolve) => setImmediate(resolve))
    await vta.unlink({} as never)
    expect(mockClient.dropQueued).toHaveBeenCalledTimes(1)
    expect(mockClient.dropQueued.mock.invocationCallOrder[0]).toBeLessThan(mockClient.task.mock.invocationCallOrder[0])
  })

  it('waits for the tell behind a task already in flight, past the old 5 s', async () => {
    jest.useFakeTimers()
    mockClient.task.mockClear()
    // The task in flight takes 6 s; only then does set-wake leave the phone.
    mockClient.task.mockImplementation(async (type, _p, _t, _e, onSent) => {
      if (type === SET_WAKE) await new Promise((resolve) => setTimeout(resolve, 6_000))
      onSent?.()
      return {}
    })
    try {
      const { vta, stored, clear } = unlinkable()
      await vta.restore({} as never)
      await jest.advanceTimersByTimeAsync(0)
      const done = vta.unlink({} as never)
      await jest.advanceTimersByTimeAsync(6_100)
      await done
      expect(told().map((t) => t.type)).toEqual([SET_WAKE, REVOKE])
      // Told before the phone let go of the link: the agent heard it while this phone could still say it.
      const revoked = mockClient.task.mock.invocationCallOrder[told().findIndex((t) => t.type === REVOKE)]
      expect(revoked).toBeLessThan(clear.mock.invocationCallOrder[0])
      expect(stored()).toBeUndefined()
    } finally {
      mockClient.task.mockImplementation(async (_t, _p, _x, _e, onSent) => {
        onSent?.()
        return {}
      })
      jest.useRealTimers()
    }
  })

  it('never waits past the cap in all, even for a tell sent late', async () => {
    jest.useFakeTimers()
    mockClient.task.mockClear()
    // Sent 9 s in, behind a slow task, and never answered.
    mockClient.task.mockImplementation(async (type, _p, _t, _e, onSent) => {
      if (type === SET_WAKE) await new Promise((resolve) => setTimeout(resolve, 9_000))
      onSent?.()
      return new Promise(() => undefined)
    })
    try {
      const { vta, stored } = unlinkable()
      await vta.restore({} as never)
      await jest.advanceTimersByTimeAsync(0)
      let finished = false
      const done = vta.unlink({} as never).then(() => {
        finished = true
      })
      await jest.advanceTimersByTimeAsync(UNLINK_TELL_QUEUE_MS + 100)
      expect(finished).toBe(true)
      await done
      expect(stored()).toBeUndefined()
    } finally {
      mockClient.task.mockImplementation(async (_t, _p, _x, _e, onSent) => {
        onSent?.()
        return {}
      })
      jest.useRealTimers()
    }
  })

  it('a tell that never leaves the phone is given up on: the phone unlinks', async () => {
    jest.useFakeTimers()
    mockClient.task.mockClear()
    mockClient.task.mockImplementation(() => new Promise(() => undefined))
    try {
      const { vta, stored } = unlinkable()
      await vta.restore({} as never)
      await jest.advanceTimersByTimeAsync(0)
      const done = vta.unlink({} as never)
      await jest.advanceTimersByTimeAsync(UNLINK_TELL_QUEUE_MS + 100)
      await done
      expect(stored()).toBeUndefined()
      expect(vta.getState().link).toEqual({ kind: 'notLinked' })
    } finally {
      mockClient.task.mockImplementation(async (_t, _p, _x, _e, onSent) => {
        onSent?.()
        return {}
      })
      jest.useRealTimers()
    }
  })

  // 227 gate U5: unlinking with the network off finished in 1.8 s. The link can
  // still read online while the socket is gone; the telling then fails at once
  // ("not connected") and the phone unlinks without waiting out a deadline.
  it('a telling that cannot be sent fails at once: the phone unlinks without waiting', async () => {
    jest.useFakeTimers()
    mockClient.task.mockClear()
    mockClient.task.mockImplementation(async () => {
      throw new Error('[TrustTasks:VtaClient] not connected')
    })
    try {
      const { vta, stored } = unlinkable()
      await vta.restore({} as never)
      await jest.advanceTimersByTimeAsync(0)
      let finished = false
      const done = vta.unlink({} as never).then(() => {
        finished = true
      })
      await jest.advanceTimersByTimeAsync(10)
      expect(finished).toBe(true)
      await done
      expect(stored()).toBeUndefined()
    } finally {
      mockClient.task.mockImplementation(async (_t, _p, _x, _e, onSent) => {
        onSent?.()
        return {}
      })
      jest.useRealTimers()
    }
  })

  it('offline, sends nothing and unlinks at once', async () => {
    mockClient.task.mockClear()
    mockClient.connect.mockImplementationOnce(async () => {
      throw new Error('socket closed')
    })
    const { vta, stored } = unlinkable()
    await vta.restore({} as never)
    await new Promise((resolve) => setImmediate(resolve))
    expect(vta.getState().link).not.toMatchObject({ connection: { kind: 'online' } })
    await vta.unlink({} as never)
    expect(told()).toEqual([])
    expect(stored()).toBeUndefined()
  })

  it('closes the session, forgets the link and the manager key, and lands on no agent', async () => {
    const { vta, clear, forgetManager, stored } = unlinkable()
    await vta.restore({} as never)
    await new Promise((resolve) => setImmediate(resolve))
    expect(vta.getState().link).toMatchObject({ kind: 'linked', connection: { kind: 'online' } })

    await vta.unlink({} as never)

    expect(mockClient.disconnect).toHaveBeenCalled()
    expect(clear).toHaveBeenCalled()
    expect(stored()).toBeUndefined()
    expect(forgetManager).toHaveBeenCalledWith(offer.vta)
    expect(vta.getState()).toMatchObject({
      link: { kind: 'notLinked' },
      status: 'disconnected',
      vtaDid: undefined,
      managerDid: undefined,
      approvals: [],
    })
    expect(vta.getState().activity[0]).toMatchObject({ kind: 'unlinked' })
  })

  it('stays unlinked after a restart', async () => {
    const { vta, stored } = unlinkable()
    await vta.restore({} as never)
    await new Promise((resolve) => setImmediate(resolve))
    await vta.unlink({} as never)
    // The next app start reads the same store, which unlinking cleared.
    const next = new VtaAgentController()
    next.configure({
      now: () => 2_000,
      linkStore: () => ({
        get: async () => stored() as never,
        set: async () => undefined,
        clear: async () => undefined,
      }),
      identityStore: () => ({ setManager: async () => undefined }) as never,
    })
    await next.restore({} as never)
    expect(next.getState().link).toEqual({ kind: 'notLinked' })
  })

  it('unlinks an agent that cannot be reached, and stops trying to reach it', async () => {
    jest.useFakeTimers()
    try {
      mockClient.connect.mockImplementation(async () => {
        throw new Error('socket closed')
      })
      const { vta } = unlinkable()
      await vta.restore({} as never)
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
      expect(vta.getState().link).toMatchObject({ connection: { kind: 'connecting' } })
      const attempts = mockClient.connect.mock.calls.length

      await vta.unlink({} as never)
      await jest.advanceTimersByTimeAsync(120_000)

      expect(vta.getState().link).toEqual({ kind: 'notLinked' })
      expect(mockClient.connect.mock.calls).toHaveLength(attempts)
    } finally {
      jest.useRealTimers()
    }
  })

  it('unlinks even when the stores fail', async () => {
    const failing = jest.fn(async () => {
      throw new Error('storage unavailable')
    })
    const { vta } = unlinkable({ clear: failing, forgetManager: failing })
    await vta.restore({} as never)
    await new Promise((resolve) => setImmediate(resolve))
    await expect(vta.unlink({} as never)).resolves.toBeUndefined()
    expect(vta.getState().link).toEqual({ kind: 'notLinked' })
  })

  it('can link again afterwards, to the same agent or another', async () => {
    const { vta } = unlinkable()
    await vta.restore({} as never)
    await new Promise((resolve) => setImmediate(resolve))
    await vta.unlink({} as never)
    await vta.startManualLink({} as never, 'did:webvh:Qm:another', 'another host')
    expect(vta.getState().link).toMatchObject({ kind: 'showingKey', vtaDid: 'did:webvh:Qm:another' })
  })
})

// Several agents, step 2: the phone keeps every linked agent and acts with one.
describe('several agents', () => {
  const HOME = { vtaDid: 'did:webvh:home-vta', label: 'Home', linkedAt: '2026-10-01T00:00:00Z' }
  const WORK = { vtaDid: 'did:webvh:work-vta', label: 'Work', linkedAt: '2026-10-02T00:00:00Z' }

  /** An in-memory store of several links, one current, as GenericRecordsVtaLinkStore keeps them. */
  function twoAgents(extra: Record<string, unknown> = {}, seed?: Array<Record<string, unknown>>) {
    let links = (seed ?? [HOME, WORK]) as Array<typeof HOME & Record<string, unknown>>
    let current: string | undefined = HOME.vtaDid
    const vta = new VtaAgentController()
    vta.configure({
      ...extra,
      now: (extra.now as () => number) ?? (() => 1_000),
      linkStore: () => ({
        get: async () => links.find((l) => l.vtaDid === current) as never,
        set: async (l) => {
          links = [...links.filter((x) => x.vtaDid !== l.vtaDid), l as never]
        },
        clear: async () => {
          links = links.filter((x) => x.vtaDid !== current)
          current = links[0]?.vtaDid
        },
        list: async () => links as never,
        current: async () => current,
        use: async (did: string) => {
          current = did
        },
        remove: async (did: string) => {
          links = links.filter((x) => x.vtaDid !== did)
          if (current === did) current = links[0]?.vtaDid
        },
      }),
      identityStore:
        (extra.identityStore as never) ??
        ((() => ({ setManager: async () => undefined, forgetManager: async () => undefined })) as never),
    })
    return {
      vta,
      current: () => current,
      links: () => links.map((l) => l.vtaDid),
      stored: () => links as Array<Record<string, unknown>>,
    }
  }

  // The several-agents device check (R6): after a relaunch the other agent read
  // "your agent". Names were learned only from a live session, and only the
  // current agent has one; a name learned is now kept with the agent's link.
  it("another agent's name is kept with its link and read back at start-up", async () => {
    const work = { ...WORK, agentName: { label: 'Work agent', source: 'agentName' as const } }
    const stored: Record<string, unknown>[] = [HOME, work]
    const vta = new VtaAgentController()
    vta.configure({
      now: () => 1_000,
      linkStore: () => ({
        get: async () => stored[0] as never,
        set: async (l: Record<string, unknown>) => {
          const at = stored.findIndex((x) => x.vtaDid === l.vtaDid)
          stored[at] = l
        },
        clear: async () => undefined,
        list: async () => stored as never,
        current: async () => HOME.vtaDid,
      }),
      identityStore: (() => ({ setManager: async () => undefined, forgetManager: async () => undefined })) as never,
    })
    await vta.restore({} as never)
    // Not connected, yet named.
    expect(vta.getState().agentNames?.[WORK.vtaDid]?.label).toBe('Work agent')

    // A name learned from a session is written to that agent's link.
    await (vta as unknown as { keepAgentName(d: string, n: object): Promise<void> }).keepAgentName(HOME.vtaDid, {
      label: 'Home agent',
      source: 'vtaName',
    })
    expect(stored.find((l) => l.vtaDid === HOME.vtaDid)?.agentName).toEqual({ label: 'Home agent', source: 'vtaName' })
  })

  // Alberto, 10-06: an agent made with pnm gives no name; the person names it here.
  it("a name given on this phone is kept with the link, wins over the agent's own, and can be taken back", async () => {
    const work = { ...WORK, agentName: { label: 'Work agent', source: 'agentName' as const } }
    const stored: Record<string, unknown>[] = [HOME, work]
    const vta = new VtaAgentController()
    vta.configure({
      now: () => 1_000,
      linkStore: () => ({
        get: async () => stored[0] as never,
        set: async (l: Record<string, unknown>) => {
          const at = stored.findIndex((x) => x.vtaDid === l.vtaDid)
          stored[at] = l
        },
        clear: async () => undefined,
        list: async () => stored as never,
        current: async () => HOME.vtaDid,
      }),
      identityStore: (() => ({ setManager: async () => undefined, forgetManager: async () => undefined })) as never,
    })
    await vta.restore({} as never)

    await vta.nameAgent({} as never, WORK.vtaDid, '  al-signer  ')
    expect(stored.find((l) => l.vtaDid === WORK.vtaDid)?.nickname).toBe('al-signer')
    expect(vta.getState().agentNames?.[WORK.vtaDid]).toEqual({ label: 'al-signer', source: 'nickname' })
    // The name the agent gives itself stays with the link, under the nickname.
    expect(stored.find((l) => l.vtaDid === WORK.vtaDid)?.agentName).toEqual(work.agentName)

    // Taken back: the agent's own name again.
    await vta.nameAgent({} as never, WORK.vtaDid, '')
    expect(stored.find((l) => l.vtaDid === WORK.vtaDid)).not.toHaveProperty('nickname')
    expect(vta.getState().agentNames?.[WORK.vtaDid]).toEqual(work.agentName)
  })

  it('lists every agent and switches to another, which becomes current and connects', async () => {
    const { vta, current } = twoAgents()
    await vta.restore({} as never)
    expect(vta.getState().link).toMatchObject({ kind: 'linked', vtaDid: HOME.vtaDid })
    expect(vta.getState().agents?.map((a) => a.vtaDid)).toEqual([HOME.vtaDid, WORK.vtaDid])

    await vta.useAgent({} as never, WORK.vtaDid)
    expect(current()).toBe(WORK.vtaDid)
    expect(vta.getState().link).toMatchObject({ kind: 'linked', vtaDid: WORK.vtaDid })
    expect(currentAgentDid()).toBe(WORK.vtaDid)
    // The agent before was left, not forgotten.
    expect(vta.getState().agents).toHaveLength(2)
    await vta.useAgent({} as never, HOME.vtaDid)
    expect(vta.getState().link).toMatchObject({ kind: 'linked', vtaDid: HOME.vtaDid })
  })

  // The several-agents device check: a switch took about 20 s with nothing on
  // screen, and a second tap meanwhile was easy to make.
  it('a switch says where it is going while it lasts; a second one meanwhile starts nothing', async () => {
    const { vta } = twoAgents()
    await vta.restore({} as never)
    const seen: (string | undefined)[] = []
    const stop = vta.subscribe(() => seen.push(vta.getState().switchingTo))
    const first = vta.useAgent({} as never, WORK.vtaDid)
    expect(vta.getState().switchingTo).toBe(WORK.vtaDid)
    await vta.useAgent({} as never, HOME.vtaDid)
    await first
    stop()
    expect(vta.getState().link).toMatchObject({ kind: 'linked', vtaDid: WORK.vtaDid })
    expect(vta.getState().switchingTo).toBeUndefined()
    expect(seen).toContain(WORK.vtaDid)
    expect(seen).not.toContain(HOME.vtaDid)
  })

  // UI-smoothness plan, Phase 1: every state the store publishes is one a screen paints. A switch, an unlink and an
  // add each pass through "not linked"; while they do, the store must say which, or the screen paints "Link your
  // agent" — for a whole sign-in, on a switch.
  it('a switch, an unlink and an add never publish a bare "not linked": each says the change under way', async () => {
    const bare = (s: ReturnType<VtaAgentController['getState']>) => s.link.kind === 'notLinked' && !agentTransition(s)
    const watch = (vta: VtaAgentController) => {
      const states: ReturnType<VtaAgentController['getState']>[] = []
      const stop = vta.subscribe(() => states.push(vta.getState()))
      return { states, stop }
    }

    const switching = twoAgents()
    await switching.vta.restore({} as never)
    const s1 = watch(switching.vta)
    await switching.vta.useAgent({} as never, WORK.vtaDid)
    s1.stop()
    // The passage was seen (the control), and never bare.
    expect(s1.states.some((s) => s.link.kind === 'notLinked')).toBe(true)
    expect(s1.states.filter(bare)).toEqual([])
    expect(switching.vta.getState().link).toMatchObject({ kind: 'linked', vtaDid: WORK.vtaDid })

    const unlinking = twoAgents()
    await unlinking.vta.restore({} as never)
    const s2 = watch(unlinking.vta)
    await unlinking.vta.unlink({} as never)
    s2.stop()
    expect(s2.states.some((s) => s.link.kind === 'notLinked')).toBe(true)
    expect(s2.states.filter(bare)).toEqual([])
    expect(unlinking.vta.getState().link).toMatchObject({ kind: 'linked', vtaDid: WORK.vtaDid })

    const adding = twoAgents()
    await adding.vta.restore({} as never)
    const s3 = watch(adding.vta)
    await adding.vta.startAddingAgent()
    s3.stop()
    expect(s3.states.some((s) => s.link.kind === 'notLinked')).toBe(true)
    expect(s3.states.filter(bare)).toEqual([])
  })

  it('unlinking the current agent brings up the next one, not "no agent"', async () => {
    const { vta } = twoAgents()
    await vta.restore({} as never)
    await vta.unlink({} as never)
    expect(vta.getState().link).toMatchObject({ kind: 'linked', vtaDid: WORK.vtaDid })
    expect(vta.getState().agents?.map((a) => a.vtaDid)).toEqual([WORK.vtaDid])
  })

  it('adding another agent leaves the current one until the link ends; given up, it goes back', async () => {
    const { vta } = twoAgents()
    await vta.restore({} as never)
    await vta.startAddingAgent()
    expect(vta.getState()).toMatchObject({ addingAgent: true, link: { kind: 'notLinked' } })
    vta.scanOffer(offer)
    expect(vta.getState().link.kind).toBe('confirming')
    vta.cancelLink()
    await new Promise((resolve) => setImmediate(resolve))
    expect(vta.getState()).toMatchObject({ addingAgent: false, link: { kind: 'linked', vtaDid: HOME.vtaDid } })
  })

  // 239 gate: an "Add" whose key swap the agent held. The link is undone, and
  // back is still back to the agent before, which stays the only one listed.
  it('an add whose key swap did not happen goes back to the agent before', async () => {
    const { vta } = twoAgents()
    await vta.restore({} as never)
    await vta.startAddingAgent()
    await vta.startManualLink({} as never, 'did:webvh:Qm:dids.example:club', 'club')
    mockClient.rotateManagerKey.mockImplementationOnce(async () => {
      throw new Error('task failed: auth:consent_required')
    })
    await vta.checkManualGrant({} as never)
    expect(vta.getState()).toMatchObject({ addingAgent: true, link: { kind: 'notLinked' } })
    expect(vta.getState().addedAgent).toBeUndefined()
    expect((vta.getState().agents ?? []).map((a) => a.vtaDid)).not.toContain('did:webvh:Qm:dids.example:club')
    vta.cancelLink()
    await new Promise((resolve) => setImmediate(resolve))
    expect(vta.getState()).toMatchObject({ addingAgent: false, link: { kind: 'linked', vtaDid: HOME.vtaDid } })
  })

  // IN-251: the agent removed this phone; "Link again" left it on the list of
  // agents, so a scan of it said "This phone already has that agent" with
  // nothing to switch to. It is forgotten as a link; its identities stay.
  it('"Link again" after a removal forgets that agent, so scanning it again goes ahead', async () => {
    const forgetManager = jest.fn(async () => undefined)
    const forgetPersona = jest.fn(async () => undefined)
    const { vta, links } = twoAgents({
      identityStore: () => ({ setManager: async () => undefined, forgetManager, forgetPersona }),
    })
    await vta.restore({} as never)
    ;(vta as unknown as { agent: unknown }).agent = {}
    ;(vta as unknown as { set(next: object): void }).set({
      link: { kind: 'revoked', vtaDid: HOME.vtaDid, label: 'Home', reason: 'DID not in ACL', cause: 'removed' },
    })
    expect(vta.hasAgent(HOME.vtaDid)).toBe(false)
    vta.relink()
    // At once: a scan straight after is not refused.
    expect(vta.getState().link.kind).toBe('notLinked')
    expect(vta.hasAgent(HOME.vtaDid)).toBe(false)
    await new Promise((resolve) => setImmediate(resolve))
    expect(links()).toEqual([WORK.vtaDid])
    expect(vta.hasAgent(HOME.vtaDid)).toBe(false)
    expect(vta.hasAgent(WORK.vtaDid)).toBe(true)
    expect(forgetManager).toHaveBeenCalledWith(HOME.vtaDid)
    expect(forgetPersona).not.toHaveBeenCalled()
  })

  it('"Scan again" after a plain failure forgets nothing', async () => {
    const forgetManager = jest.fn(async () => undefined)
    const { vta, links } = twoAgents({
      identityStore: () => ({ setManager: async () => undefined, forgetManager }),
    })
    await vta.restore({} as never)
    ;(vta as unknown as { agent: unknown }).agent = {}
    ;(vta as unknown as { set(next: object): void }).set({
      link: { kind: 'notLinked', lastError: { reason: 'failed' } },
    })
    vta.relink()
    await new Promise((resolve) => setImmediate(resolve))
    expect([...links()].sort()).toEqual([HOME.vtaDid, WORK.vtaDid].sort())
    expect(forgetManager).not.toHaveBeenCalled()
  })

  // IN-138: the add failed (a community's agent, refused) and the person went back.
  it('an add that failed, then given up, goes back to the agent before', async () => {
    const { vta } = twoAgents()
    await vta.restore({} as never)
    await vta.startAddingAgent()
    ;(vta as unknown as { set(next: object): void }).set({
      link: {
        kind: 'showingKey',
        vtaDid: 'did:webvh:Qm:dids.example:club',
        label: 'club',
        did: 'did:key:z6MkT',
        checking: true,
      },
    })
    ;(vta as unknown as { dispatch(event: object): void }).dispatch({
      type: 'failed',
      failure: { reason: 'communityAgent' },
    })
    expect(vta.getState().link).toMatchObject({ kind: 'notLinked', lastError: { reason: 'communityAgent' } })
    vta.cancelLink()
    await new Promise((resolve) => setImmediate(resolve))
    expect(vta.getState()).toMatchObject({ addingAgent: false, link: { kind: 'linked', vtaDid: HOME.vtaDid } })
  })

  // Step 3: a look at the agents that are not current, for requests.
  const request = (id: string) => ({
    id: `m-${id}`,
    type: 'https://didcomm.org/x',
    body: {
      id,
      type: 'https://trusttasks.org/spec/task-consent/request/0.1',
      payload: {
        challenge: `c-${id}`,
        payloadDigest: 'd',
        taskType: 'https://trusttasks.org/spec/vta/contexts/create/1.0',
      },
    },
  })
  type Checked = { id: unknown; vtaDid: string; approver: string }
  const lookDelivering = (
    messages: unknown[],
    opts: { fail?: boolean; refuse?: (doc: Record<string, unknown>) => boolean } = {}
  ) => {
    // A look waits for quiet on the wall clock: real timers, whatever a test before left on.
    jest.useRealTimers()
    const looked: string[] = []
    const checked: Checked[] = []
    const lookClient = (_a: unknown, vtaDid: string, _s: unknown, o: { onInbound: (p: unknown) => void }) => ({
      managerDid: 'did:peer:2.this-phone',
      connect: async () => {
        looked.push(vtaDid)
        if (opts.fail) throw new Error('unreachable')
        for (const m of messages) o.onInbound(m)
      },
      disconnect: async () => undefined,
    })
    // The check a request passes before it is kept (its own suite is consentCheck.test.ts): here it records what it
    // was asked, and refuses what the test says to.
    const checkConsentRequest = async (
      _a: unknown,
      doc: Record<string, unknown>,
      expect: { vtaDid: string; approver: string }
    ) => {
      checked.push({ id: doc.id, vtaDid: expect.vtaDid, approver: expect.approver })
      return opts.refuse?.(doc) ? { ok: false as const, reason: 'wrong-issuer' as const } : { ok: true as const }
    }
    return { looked, checked, deps: { lookClient, lookQuietMs: 20, lookMaxMs: 200, checkConsentRequest } }
  }

  it("a look keeps the other agent's requests, as the live session would, and leaves the current agent alone", async () => {
    const { looked, deps } = lookDelivering([
      request('r1'),
      { id: 'x', type: 'other', body: { type: 'https://example.org/else' } },
    ])
    const { vta } = twoAgents(deps)
    await vta.restore({} as never)
    await vta.lookAtOtherAgents({} as never)
    expect(looked).toEqual([WORK.vtaDid])
    expect(vta.getState().otherRequests?.[WORK.vtaDid]).toMatchObject({ reachable: true, approvals: [{ id: 'r1' }] })
    expect(vta.getState().approvals).toEqual([])
    expect(vta.getState().link).toMatchObject({ kind: 'linked', vtaDid: HOME.vtaDid })
  })

  it('a look keeps only the requests that pass the check, checked against the agent looked at and this phone', async () => {
    const { checked, deps } = lookDelivering([request('r1'), request('r2')], { refuse: (doc) => doc.id === 'r2' })
    const { vta } = twoAgents(deps)
    await vta.restore({} as never)
    await vta.lookAtOtherAgents({} as never)
    // r1 passes (control), r2 does not and is not kept.
    expect(vta.getState().otherRequests?.[WORK.vtaDid]?.approvals.map((a) => a.id)).toEqual(['r1'])
    expect(checked).toEqual([
      { id: 'r1', vtaDid: WORK.vtaDid, approver: 'did:peer:2.this-phone' },
      { id: 'r2', vtaDid: WORK.vtaDid, approver: 'did:peer:2.this-phone' },
    ])
  })

  // A tester's 277.4 log (11-02): at a push-wake start the look ran before the stored link was read, took the current
  // agent for another, and signed in to it on a second session as the same manager key; the mediator closed one of
  // the two (1008) twice in 3 s.
  it('a look asked before the stored link is read waits for it, and never signs in to the current agent', async () => {
    const { looked, deps } = lookDelivering([])
    const { vta } = twoAgents(deps)
    const look = vta.lookAtOtherAgents({} as never)
    await new Promise((resolve) => setTimeout(resolve, 30))
    // Control: nothing looked at while the link is unread, the current agent least of all.
    expect(looked).toEqual([])
    await vta.restore({} as never)
    await look
    expect(looked).toEqual([WORK.vtaDid])
  })

  it('a link never read within the wait: no look at all, rather than one that could knock the live session off', async () => {
    const { looked, deps } = lookDelivering([])
    const { vta } = twoAgents({ ...deps, keyFetchWaitMs: 50 })
    await vta.lookAtOtherAgents({} as never)
    expect(looked).toEqual([])
    expect(vta.getState().otherRequests).toBeUndefined()
  })

  // DEAD-AGENT-LOOK (277.8, a report from 11-03): an agent deleted on its host stayed linked on the phone, and the
  // look resolved its address four times (~6 s of 404s) at start-up and on every return.
  describe('an other agent whose address no longer exists', () => {
    const answering = (answers: Record<string, 'notFound' | 'found' | 'unknown'>) => {
      const asked: string[] = []
      const agentAddress = jest.fn(async (_a: unknown, did: string) => {
        asked.push(did)
        return answers[did] ?? 'found'
      })
      return { asked, agentAddress }
    }

    // One 404 is not a verdict: a host mid-deploy or a moved path answers 404 too (classifyDid reads any 404 as
    // notFound). The first miss only skips the costly sign-in; gone takes a second miss an hour or more later.
    it('a first "not found" skips the look and is noted, not a verdict; the current agent is never checked', async () => {
      const { looked, deps } = lookDelivering([])
      const { asked, agentAddress } = answering({ [WORK.vtaDid]: 'notFound' })
      const { vta } = twoAgents({ ...deps, agentAddress })
      await vta.restore({} as never)
      await vta.lookAtOtherAgents({} as never)
      expect(looked).toEqual([])
      expect(asked).toEqual([WORK.vtaDid])
      const seen = vta.getState().otherRequests?.[WORK.vtaDid]
      expect(seen).toMatchObject({ reachable: false, approvals: [], notFoundAt: 1_000 })
      expect(seen).not.toHaveProperty('gone')
      expect(vta.getState().link).toMatchObject({ kind: 'linked', vtaDid: HOME.vtaDid })
    })

    it('"not found" again within the hour is still no verdict; an hour on it is gone, and left alone for a day', async () => {
      const { looked, deps } = lookDelivering([])
      const { asked, agentAddress } = answering({ [WORK.vtaDid]: 'notFound' })
      let clock = 1_000
      const { vta } = twoAgents({ ...deps, agentAddress, now: () => clock })
      await vta.restore({} as never)
      await vta.lookAtOtherAgents({} as never)
      clock += AGENT_NOT_FOUND_CONFIRM_MS - 1
      await vta.lookAtOtherAgents({} as never)
      expect(vta.getState().otherRequests?.[WORK.vtaDid]).not.toHaveProperty('gone')
      clock += 1
      await vta.lookAtOtherAgents({} as never)
      expect(vta.getState().otherRequests?.[WORK.vtaDid]).toMatchObject({ gone: true, notFoundAt: 1_000 })
      expect(asked).toHaveLength(3)
      // Gone: no check and no look within a day, then one check.
      const goneAt = clock
      clock = goneAt + GONE_OTHER_RECHECK_MS - 1
      await vta.lookAtOtherAgents({} as never)
      expect(asked).toHaveLength(3)
      clock = goneAt + GONE_OTHER_RECHECK_MS
      await vta.lookAtOtherAgents({} as never)
      expect(asked).toHaveLength(4)
      expect(looked).toEqual([])
    })

    it('an address found in between forgets the earlier "not found"; one that cannot be told keeps it, unconfirmed', async () => {
      const answers: Record<string, 'notFound' | 'found' | 'unknown'> = { [WORK.vtaDid]: 'notFound' }
      const { looked, deps } = lookDelivering([])
      const agentAddress = jest.fn(async (_a: unknown, did: string) => answers[did])
      let clock = 1_000
      const { vta } = twoAgents({ ...deps, agentAddress, now: () => clock })
      await vta.restore({} as never)
      await vta.lookAtOtherAgents({} as never)
      answers[WORK.vtaDid] = 'unknown'
      clock += 10
      await vta.lookAtOtherAgents({} as never)
      expect(vta.getState().otherRequests?.[WORK.vtaDid]).toMatchObject({ notFoundAt: 1_000, reachable: true })
      answers[WORK.vtaDid] = 'found'
      clock += 10
      await vta.lookAtOtherAgents({} as never)
      expect(vta.getState().otherRequests?.[WORK.vtaDid]).not.toHaveProperty('notFoundAt')
      // A "not found" an hour after the first, with a "found" between, is a first again: no verdict.
      answers[WORK.vtaDid] = 'notFound'
      clock = 1_000 + AGENT_NOT_FOUND_CONFIRM_MS
      await vta.lookAtOtherAgents({} as never)
      expect(vta.getState().otherRequests?.[WORK.vtaDid]).not.toHaveProperty('gone')
      expect(looked).toEqual([WORK.vtaDid, WORK.vtaDid])
    })

    // Review of #908: one 404 (a host mid-deploy) must not hide requests a look already found waiting.
    it('a first "not found" keeps the requests already seen waiting; the verdict an hour on clears them', async () => {
      const answers: Record<string, 'notFound' | 'found' | 'unknown'> = { [WORK.vtaDid]: 'found' }
      const { deps } = lookDelivering([request('r1'), request('r2')])
      const agentAddress = jest.fn(async (_a: unknown, did: string) => answers[did])
      let clock = 1_000
      const { vta } = twoAgents({ ...deps, agentAddress, now: () => clock })
      await vta.restore({} as never)
      await vta.lookAtOtherAgents({} as never)
      expect(vta.getState().otherRequests?.[WORK.vtaDid]?.approvals).toHaveLength(2)
      answers[WORK.vtaDid] = 'notFound'
      clock += 10
      await vta.lookAtOtherAgents({} as never)
      expect(vta.getState().otherRequests?.[WORK.vtaDid]).toMatchObject({ reachable: false, notFoundAt: 1_010 })
      expect(vta.getState().otherRequests?.[WORK.vtaDid]?.approvals).toHaveLength(2)
      // Another miss inside the hour keeps them still.
      clock += 10
      await vta.lookAtOtherAgents({} as never)
      expect(vta.getState().otherRequests?.[WORK.vtaDid]?.approvals).toHaveLength(2)
      // Control: the verdict an hour after the first miss marks it gone, and its requests with it.
      clock = 1_010 + AGENT_NOT_FOUND_CONFIRM_MS
      await vta.lookAtOtherAgents({} as never)
      expect(vta.getState().otherRequests?.[WORK.vtaDid]).toMatchObject({ gone: true, approvals: [] })
    })

    // Alberto's 12-02 offer: the first "not found" of an agent that is not current is kept with its link, so the
    // hour's confirmation survives a restart (it was in memory only, and never passed).
    describe('kept with the link, across restarts', () => {
      const notFoundOf = (links: Array<Record<string, unknown>>, did: string) =>
        links.find((l) => l.vtaDid === did)?.notFoundAt

      it('the first "not found" is written to the link, the current agent\'s untouched', async () => {
        const { deps } = lookDelivering([])
        const { agentAddress } = answering({ [WORK.vtaDid]: 'notFound' })
        const { vta, stored } = twoAgents({ ...deps, agentAddress })
        await vta.restore({} as never)
        await vta.lookAtOtherAgents({} as never)
        expect(notFoundOf(stored(), WORK.vtaDid)).toBe(1_000)
        expect(notFoundOf(stored(), HOME.vtaDid)).toBeUndefined()
        expect(stored().find((l) => l.vtaDid === WORK.vtaDid)).toMatchObject({ label: WORK.label })
      })

      it('after a restart the hour is counted from the kept first miss: gone, not a new first', async () => {
        const { deps } = lookDelivering([])
        const { agentAddress } = answering({ [WORK.vtaDid]: 'notFound' })
        const before = twoAgents({ ...deps, agentAddress })
        await before.vta.restore({} as never)
        await before.vta.lookAtOtherAgents({} as never)
        // A new controller (nothing in memory) over what the store kept.
        const after = twoAgents(
          { ...deps, agentAddress, now: () => 1_000 + AGENT_NOT_FOUND_CONFIRM_MS },
          before.stored()
        )
        await after.vta.restore({} as never)
        await after.vta.lookAtOtherAgents({} as never)
        expect(after.vta.getState().otherRequests?.[WORK.vtaDid]).toMatchObject({ gone: true, notFoundAt: 1_000 })
        expect(notFoundOf(after.stored(), WORK.vtaDid)).toBe(1_000)
      })

      it('after a restart, a second miss inside the hour is still no verdict', async () => {
        const { deps } = lookDelivering([])
        const { agentAddress } = answering({ [WORK.vtaDid]: 'notFound' })
        const before = twoAgents({ ...deps, agentAddress })
        await before.vta.restore({} as never)
        await before.vta.lookAtOtherAgents({} as never)
        const after = twoAgents(
          { ...deps, agentAddress, now: () => 1_000 + AGENT_NOT_FOUND_CONFIRM_MS - 1 },
          before.stored()
        )
        await after.vta.restore({} as never)
        await after.vta.lookAtOtherAgents({} as never)
        expect(after.vta.getState().otherRequests?.[WORK.vtaDid]).not.toHaveProperty('gone')
      })

      it('an agent that answers again has the kept miss cleared; one that cannot be told keeps it', async () => {
        const answers: Record<string, 'notFound' | 'found' | 'unknown'> = { [WORK.vtaDid]: 'notFound' }
        const { deps } = lookDelivering([])
        const agentAddress = jest.fn(async (_a: unknown, did: string) => answers[did])
        let clock = 1_000
        const { vta, stored } = twoAgents({ ...deps, agentAddress, now: () => clock })
        await vta.restore({} as never)
        await vta.lookAtOtherAgents({} as never)
        answers[WORK.vtaDid] = 'unknown'
        clock += 10
        await vta.lookAtOtherAgents({} as never)
        expect(notFoundOf(stored(), WORK.vtaDid)).toBe(1_000)
        answers[WORK.vtaDid] = 'found'
        clock += 10
        await vta.lookAtOtherAgents({} as never)
        expect(stored().find((l) => l.vtaDid === WORK.vtaDid)).not.toHaveProperty('notFoundAt')
      })

      it('the current agent keeps its own path: a look never checks or writes it', async () => {
        const { deps } = lookDelivering([])
        const { asked, agentAddress } = answering({ [HOME.vtaDid]: 'notFound' })
        const { vta, stored } = twoAgents({ ...deps, agentAddress })
        await vta.restore({} as never)
        await vta.lookAtOtherAgents({} as never)
        expect(asked).not.toContain(HOME.vtaDid)
        expect(notFoundOf(stored(), HOME.vtaDid)).toBeUndefined()
      })
    })

    // Control: an address that answers, or that cannot be told, is looked at as before.
    it.each(['found', 'unknown'] as const)('an address that is %s: looked at as before', async (answer) => {
      const { looked, deps } = lookDelivering([request('r1')])
      const { agentAddress } = answering({ [WORK.vtaDid]: answer })
      const { vta } = twoAgents({ ...deps, agentAddress })
      await vta.restore({} as never)
      await vta.lookAtOtherAgents({} as never)
      expect(looked).toEqual([WORK.vtaDid])
      expect(vta.getState().otherRequests?.[WORK.vtaDid]).toMatchObject({ reachable: true, approvals: [{ id: 'r1' }] })
      expect(vta.getState().otherRequests?.[WORK.vtaDid]).not.toHaveProperty('gone')
    })
  })

  it('an agent the look cannot reach is said unreachable, not "nothing waits"', async () => {
    const { deps } = lookDelivering([], { fail: true })
    const { vta } = twoAgents(deps)
    await vta.restore({} as never)
    await vta.lookAtOtherAgents({} as never)
    expect(vta.getState().otherRequests?.[WORK.vtaDid]).toMatchObject({ reachable: false, approvals: [] })
  })

  it('a request seen only in a look is carried over when the person switches, and the one left keeps its own', async () => {
    const { deps } = lookDelivering([request('r1')])
    const { vta } = twoAgents(deps)
    await vta.restore({} as never)
    await vta.lookAtOtherAgents({} as never)
    // Home has a request of its own, received on its live session.
    ;(vta as unknown as { set(n: object): void }).set({
      approvals: [{ id: 'h1', status: 'pending', receivedAt: 't', challenge: 'c' }],
    })
    await vta.useAgent({} as never, WORK.vtaDid)
    // The live session delivers nothing again: the look acknowledged it.
    expect(vta.getState().approvals.map((a) => a.id)).toEqual(['r1'])
    expect(vta.getState().otherRequests?.[HOME.vtaDid]?.approvals.map((a) => a.id)).toEqual(['h1'])
    expect(vta.getState().otherRequests?.[WORK.vtaDid]).toBeUndefined()
  })
  // Step 4: unlink one of several.
  const telling = (opts: { fail?: boolean } = {}) => {
    jest.useRealTimers()
    const told: string[] = []
    const lookClient = (_a: unknown, vtaDid: string) => ({
      connect: async () => {
        if (opts.fail) throw new Error('unreachable')
      },
      disconnect: async () => undefined,
      task: async (type: string) => {
        told.push(`${vtaDid} ${type}`)
        return {}
      },
    })
    return { told, lookClient }
  }

  it('unlinking another agent tells it, forgets it and what was seen there, and leaves the current one', async () => {
    const { told, lookClient } = telling()
    const forgetManager = jest.fn(async () => undefined)
    const { vta, links } = twoAgents({
      lookClient,
      identityStore: () => ({ setManager: async () => undefined, forgetManager }),
    })
    await vta.restore({} as never)
    ;(vta as unknown as { set(n: object): void }).set({
      otherRequests: { [WORK.vtaDid]: { approvals: [], reachable: true, at: 0 } },
    })
    await vta.unlinkAgent({} as never, WORK.vtaDid)
    expect(told.map((t) => t.split(' ')[1])).toEqual([
      'https://trusttasks.org/spec/device/set-wake/0.2',
      'https://trusttasks.org/spec/auth/revoke-session/0.2',
    ])
    expect(links()).toEqual([HOME.vtaDid])
    expect(forgetManager).toHaveBeenCalledWith(WORK.vtaDid)
    expect(vta.getState().otherRequests?.[WORK.vtaDid]).toBeUndefined()
    expect(vta.getState().link).toMatchObject({ kind: 'linked', vtaDid: HOME.vtaDid })
    expect(vta.getState().agents?.map((a) => a.vtaDid)).toEqual([HOME.vtaDid])
  })

  it('an agent that cannot be reached is still unlinked from this phone', async () => {
    const { lookClient } = telling({ fail: true })
    const { vta, links } = twoAgents({ lookClient })
    await vta.restore({} as never)
    await vta.unlinkAgent({} as never, WORK.vtaDid)
    expect(links()).toEqual([HOME.vtaDid])
  })

  // IN-379: the row stayed as it was for the 5–10 s the telling took.
  it('an agent being unlinked reads as unlinking from the tap until it is gone, and a second tap adds nothing', async () => {
    jest.useRealTimers()
    let signedIn!: () => void
    const connects: Array<{ connectDrainMs?: number }> = []
    const lookClient = (_a: unknown, _did: string, _s: unknown, options: { connectDrainMs?: number }) => ({
      connect: () => {
        connects.push(options)
        return new Promise<void>((resolve) => (signedIn = resolve))
      },
      disconnect: async () => undefined,
      task: async () => ({}),
    })
    const { vta, links } = twoAgents({ lookClient })
    await vta.restore({} as never)
    const unlinking = vta.unlinkAgent({} as never, WORK.vtaDid)
    await vta.unlinkAgent({} as never, WORK.vtaDid)
    expect(vta.getState().unlinkingOthers).toEqual({ [WORK.vtaDid]: 'unlinking' })
    expect(vta.getState().agents?.map((a) => a.vtaDid)).toEqual([HOME.vtaDid, WORK.vtaDid])
    // Told without the drain a session otherwise waits before its first send.
    expect(connects).toEqual([expect.objectContaining({ connectDrainMs: 0 })])
    signedIn()
    await unlinking
    expect(links()).toEqual([HOME.vtaDid])
    expect(vta.getState().unlinkingOthers).toEqual({})
  })

  it('an agent still on the list after the unlink is marked failed, and a retry clears it', async () => {
    const { lookClient } = telling()
    const { vta, links } = twoAgents({ lookClient })
    const deps = (vta as unknown as { deps: { linkStore: (a: unknown) => Record<string, unknown> } }).deps
    let refuse = true
    vta.configure({
      ...deps,
      linkStore: (a: unknown) => {
        const store = deps.linkStore(a)
        return {
          ...store,
          remove: async (did: string) => {
            if (refuse) throw new Error('store busy')
            return (store.remove as (d: string) => Promise<void>)(did)
          },
        }
      },
    } as never)
    await vta.restore({} as never)
    await vta.unlinkAgent({} as never, WORK.vtaDid)
    expect(links()).toContain(WORK.vtaDid)
    expect(vta.getState().unlinkingOthers).toEqual({ [WORK.vtaDid]: 'failed' })
    refuse = false
    await vta.unlinkAgent({} as never, WORK.vtaDid)
    expect(links()).toEqual([HOME.vtaDid])
    expect(vta.getState().unlinkingOthers).toEqual({})
  })

  it('unlinking the current agent this way brings up the next', async () => {
    const { lookClient } = telling()
    const { vta } = twoAgents({ lookClient })
    await vta.restore({} as never)
    await vta.unlinkAgent({} as never, HOME.vtaDid)
    expect(vta.getState().link).toMatchObject({ kind: 'linked', vtaDid: WORK.vtaDid })
  })
})

describe('what a manager session keeps', () => {
  it('a consent request as a request, a granted notice as granted, anything else not at all', () => {
    const consent = {
      id: 'm',
      type: 't',
      body: {
        id: 'r',
        type: 'https://trusttasks.org/spec/task-consent/request/0.1',
        payload: { challenge: 'c', payloadDigest: 'd' },
      },
    }
    expect(keepManagerMessage(consent as never, 0)).toMatchObject({ approval: { id: 'r', status: 'pending' } })
    expect(
      keepManagerMessage(
        { id: 'g', type: 't', body: { type: 'https://trusttasks.org/spec/task-consent/granted/0.1' } } as never,
        0
      )
    ).toEqual({ granted: true })
    expect(
      keepManagerMessage({ id: 'o', type: 't', body: { type: 'https://example.org/else' } } as never, 0)
    ).toBeUndefined()
  })
})
