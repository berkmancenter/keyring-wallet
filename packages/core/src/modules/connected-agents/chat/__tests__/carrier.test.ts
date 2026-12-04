import type { Agent } from '@credo-ts/core'
import type { DidCommV2PlaintextMessage } from '@credo-ts/didcomm'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import {
  VtiMediatorSession,
  type VtiClientIdentity,
  type SettledSend,
  type VtiMediatorEndpoints,
} from '../../../trust-tasks/module/VtiMediatorTransport'
import { mailboxAccountKey, MEDIATOR_ACCOUNT_UPDATE } from '../../../trust-tasks/module/walletMailbox'
import { AgentConnectionStore } from '../../store'
import { agentRecord, FIXTURE_NOW } from '../../testing/fixtures'
import type { AgentConnection } from '../../types'
import {
  AgentChatCarrier,
  type AgentChatCarrierDeps,
  type ChatMediatorSession,
  classifySendFailure,
  DEFAULT_RETRY_AFTER_SECONDS,
  MediatorRefusalError,
  mediatorRefusalOf,
  SAID_MESSAGES_KEPT,
  sendOfferedAgain,
  sendOutcomeName,
} from '../carrier'
import type { ChatIdentityKms } from '../chatIdentity'
import { agentLabel } from '../agentLabel'

// The real session packs keys through Credo; here only the shape of what it packs is read.
jest.mock('@credo-ts/core', () => ({
  ...jest.requireActual('@credo-ts/core'),
  getPublicJwkFromVerificationMethod: (vm: { id: string }) => ({ fromVm: vm.id }),
}))

// fb-C1 (§3.5, §2.4, §2.5): the chat carrier. A fake session plays the mediator for the results; the real
// VtiMediatorSession, with its socket and Credo's envelope service stood in, shows what goes on the wire.

const MEDIATOR = 'did:peer:2.owners-mediator'
const FORWARD = 'https://didcomm.org/routing/2.0/forward'
const CHAT = 'https://didcomm.org/basicmessage/2.0/message'
const logger = { info: () => undefined, debug: () => undefined, warn: () => undefined, error: () => undefined }

const mediatorEndpoints: VtiMediatorEndpoints = {
  did: MEDIATOR,
  authEndpoint: 'https://mediator.example/mediator/v1',
  wsEndpoint: 'wss://mediator.example/mediator/v1/ws',
  publicJwk: { kty: 'OKP', crv: 'X25519', x: 'mediator' } as never,
  kid: `${MEDIATOR}#key-2`,
}

/** The self-grant's answer, with the rights it shows on: both, unless a test says otherwise. */
const grantedAnswer = (
  acl: Record<string, boolean> = { sendForwarded: true, receiveForwarded: true }
): DidCommV2PlaintextMessage => ({
  id: 'answer-1',
  type: 'https://trusttasks.org/binding/didcomm/0.1/envelope',
  from: MEDIATOR,
  body: { type: `${MEDIATOR_ACCOUNT_UPDATE}#response`, payload: { account: { acl } } },
})

/** A mediator session the test drives: every call is logged in order. */
function fakeSession() {
  const calls: string[] = []
  const sent: { peer: string; plaintext: DidCommV2PlaintextMessage }[] = []
  const asked: Record<string, unknown>[] = []
  const session = {
    start: jest.fn(async () => {
      calls.push('start')
    }),
    stop: jest.fn(async () => {
      calls.push('stop')
    }),
    ask: jest.fn(async (document: Record<string, unknown>) => {
      calls.push('ask')
      asked.push(document)
      return grantedAnswer()
    }),
    // `sendToSettled` (#1118): fenced unless a test sets otherwise; a refusal rejects with the mediator's words.
    sendToSettled: jest.fn(async (peer: string, plaintext: DidCommV2PlaintextMessage): Promise<SettledSend> => {
      calls.push('sendTo')
      sent.push({ peer, plaintext })
      return { id: 'urn:uuid:forward', settled: 'fenced' }
    }),
  }
  return { session, calls, sent, asked }
}

function setup(overrides: Partial<AgentChatCarrierDeps> = {}) {
  const genericRecords = memoryGenericRecords()
  const agent = { genericRecords, config: { logger } } as unknown as Agent
  const store = new AgentConnectionStore(agent)
  let n = 0
  const kms: ChatIdentityKms = { createDidKey: jest.fn(async () => `did:key:z6MkChat${++n}`) }
  const fake = fakeSession()
  let inbound: ((plaintext: DidCommV2PlaintextMessage) => Promise<void>) | undefined
  let now = FIXTURE_NOW
  const makeSession = jest.fn(
    (
      _agent: Agent,
      _identity: VtiClientIdentity,
      _mediator: VtiMediatorEndpoints,
      onMessage: (plaintext: DidCommV2PlaintextMessage) => Promise<void>
    ) => {
      inbound = onMessage
      return fake.session as ChatMediatorSession
    }
  )
  const deps: AgentChatCarrierDeps = {
    agent,
    store,
    kms,
    mediatorFor: async () => MEDIATOR,
    resolveMediator: async () => mediatorEndpoints,
    identityOf: async (_agent, did) => ({ did, kid: `${did}#x25519`, senderKey: {} as never }),
    makeSession,
    signForMediator: async (document) => ({ ...document, proof: { type: 'DataIntegrityProof' } }),
    now: () => now,
    ...overrides,
  }
  const carrier = new AgentChatCarrier(deps)
  return {
    carrier,
    store,
    kms,
    fake,
    makeSession,
    deps,
    inbound: (plaintext: DidCommV2PlaintextMessage) => inbound!(plaintext),
    advance: (ms: number) => {
      now += ms
    },
  }
}

async function connected(store: AgentConnectionStore, overrides: Partial<AgentConnection> = {}) {
  const record = agentRecord(overrides)
  await store.put(record)
  return record
}

const text = (words: string, id?: string) => ({ ...(id ? { id } : {}), type: CHAT, body: { content: words } })

describe('sending (§3.5)', () => {
  it('sends from chatDid to the agent’s current key, at the owner’s mediator, and answers sent with the id', async () => {
    const { carrier, store, fake, makeSession } = setup()
    const record = await connected(store, { agentDid: 'did:key:z6MkAgentNow' })

    const result = await carrier.send(record, text('hello'))

    expect(result).toEqual({ result: 'sent', id: expect.stringMatching(/^urn:uuid:/), settled: 'fenced' })
    const chatDid = (await store.get(record.id))?.chatDid
    expect(chatDid).toBe('did:key:z6MkChat1')
    expect(makeSession.mock.calls[0][1].did).toBe(chatDid)
    expect(makeSession.mock.calls[0][2].did).toBe(MEDIATOR)
    expect(fake.sent).toHaveLength(1)
    expect(fake.sent[0].peer).toBe('did:key:z6MkAgentNow')
    expect(fake.sent[0].plaintext).toMatchObject({
      id: (result as { id: string }).id,
      type: CHAT,
      from: chatDid,
      to: ['did:key:z6MkAgentNow'],
      body: { content: 'hello' },
    })
  })

  it('the self-grant precedes the first send, once per session, signed by chatDid for its own account', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)

    await carrier.send(record, text('one'))
    await carrier.send(record, text('two'))

    expect(fake.calls).toEqual(['start', 'ask', 'sendTo', 'sendTo'])
    const chatDid = (await store.get(record.id))!.chatDid!
    expect(fake.asked[0]).toMatchObject({
      type: MEDIATOR_ACCOUNT_UPDATE,
      issuer: chatDid,
      recipient: MEDIATOR,
      payload: { did: mailboxAccountKey(chatDid), acl: { sendForwarded: true, receiveForwarded: true } },
      proof: { type: 'DataIntegrityProof' },
    })
  })

  it('two first sends at once ask for the grant once', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    await Promise.all([carrier.send(record, text('a')), carrier.send(record, text('b'))])
    expect(fake.calls.filter((c) => c === 'ask')).toHaveLength(1)
    expect(fake.calls.filter((c) => c === 'start')).toHaveLength(1)
    expect(fake.calls.indexOf('ask')).toBeLessThan(fake.calls.indexOf('sendTo'))
    expect(fake.sent).toHaveLength(2)
  })

  it('a resend keeps its id', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    await carrier.send(record, text('again', 'urn:uuid:kept'))
    await carrier.send(record, text('again', 'urn:uuid:kept'))
    expect(fake.sent.map((s) => s.plaintext.id)).toEqual(['urn:uuid:kept', 'urn:uuid:kept'])
  })

  it('no mediator for the chat is unreachable, and nothing signs in', async () => {
    const { carrier, store, makeSession } = setup({ mediatorFor: async () => undefined })
    const record = await connected(store)
    expect(await carrier.send(record, text('x'))).toEqual({
      result: 'unreachable',
      reason: 'noMediator',
      step: 'mediator',
    })
    expect(makeSession).not.toHaveBeenCalled()
  })

  it('a failed sign-in is unreachable (signIn), and the next send signs in afresh', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    fake.session.start.mockRejectedValueOnce(new Error('authenticate refused (401)'))

    expect(await carrier.send(record, text('x'))).toMatchObject({ result: 'unreachable', reason: 'signIn' })
    expect(fake.session.stop).toHaveBeenCalled()
    expect(await carrier.send(record, text('y'))).toMatchObject({ result: 'sent' })
  })
})

describe('the self-grant asks to send AND to receive forwarded messages (run 2 on 283)', () => {
  // The agent's replies reach chatDid only if its account takes forwards (RECEIVE_FORWARDED); a mediator whose
  // default lacks it refuses them 403 e.p.delivery.refused while Keyring's own sends go through.
  const acl = (document: Record<string, unknown>) => (document.payload as { acl: Record<string, unknown> }).acl

  it('asks for both rights; an answer showing both on is granted, and the send goes', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    expect(await carrier.send(record, text('x'))).toMatchObject({ result: 'sent' })
    expect(acl(fake.asked[0])).toEqual({ sendForwarded: true, receiveForwarded: true })
    expect(fake.sent).toHaveLength(1)
  })

  it("CONTROL: the request is not today's single-bit one", async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    await carrier.send(record, text('x'))
    expect(acl(fake.asked[0])).not.toEqual({ sendForwarded: true })
    expect(acl(fake.asked[0]).receiveForwarded).toBe(true)
  })

  it('an answer showing only the send right on is not granted: closedMediator, nothing sent, asked again next send', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    fake.session.ask.mockResolvedValueOnce(grantedAnswer({ sendForwarded: true }))
    const result = await carrier.send(record, text('x'))
    expect(result).toMatchObject({ result: 'closedMediator', refused: 'selfGrant' })
    // The line kept with the message: the closed-mediator one, as for any self-grant not confirmed.
    expect(sendOutcomeName(result)).toMatch(/^closedMediator\/selfGrant/)
    expect(sendOfferedAgain(result)).toBe(false)
    expect(fake.sent).toHaveLength(0)
    // Not latched: the next send asks again, and a full answer lets it go.
    expect(await carrier.send(record, text('y'))).toMatchObject({ result: 'sent' })
    expect(fake.session.ask).toHaveBeenCalledTimes(2)
  })

  it('an answer showing only the receive right on is not granted either', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    fake.session.ask.mockResolvedValueOnce(grantedAnswer({ receiveForwarded: true }))
    expect(await carrier.send(record, text('x'))).toMatchObject({ result: 'closedMediator', refused: 'selfGrant' })
    expect(fake.sent).toHaveLength(0)
  })

  it('a mediator that does not let the account manage either right (not_self_manageable) keeps the closed-mediator line', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    fake.session.ask.mockRejectedValueOnce(
      new Error('[TrustTasks:VtiMediator] mediator refused: authorization.acl.not_self_manageable (thread x)')
    )
    const result = await carrier.send(record, text('x'))
    expect(result).toEqual({
      result: 'closedMediator',
      refused: 'selfGrant',
      code: 'authorization.acl.not_self_manageable',
    })
    expect(sendOutcomeName(result)).toBe('closedMediator/selfGrant/authorization.acl.not_self_manageable')
    expect(fake.sent).toHaveLength(0)
  })
})

describe('the closed mediator (§2.4, §2.5)', () => {
  it('a self-grant the mediator refuses (not_self_manageable) is closedMediator, and nothing is sent', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    fake.session.ask.mockRejectedValueOnce(
      new Error('[TrustTasks:VtiMediator] mediator refused: authorization.acl.not_self_manageable (thread x)')
    )

    expect(await carrier.send(record, text('x'))).toEqual({
      result: 'closedMediator',
      refused: 'selfGrant',
      code: 'authorization.acl.not_self_manageable',
    })
    expect(fake.sent).toHaveLength(0)
  })

  it.each([
    ['a code this file knows', 'authorization.permission', 'authorization.permission'],
    ['any other text', 'no route to did:key:z6MkSecret at 10.0.0.5', 'other'],
  ])("a self-grant's answer is logged by a known code only: %s", async (_name, code, printed) => {
    const info = jest.spyOn(logger, 'info')
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    fake.session.ask.mockResolvedValueOnce({
      id: 'e-1',
      type: 'https://trusttasks.org/binding/didcomm/0.1/envelope',
      body: { type: 'https://trusttasks.org/spec/trust-task-error/0.1', payload: { code } },
    })
    await carrier.send(record, text('x'))
    const lines = (info.mock.calls as unknown[][]).map((c) => String(c[0])).filter((l) => l.includes('self-grant'))
    info.mockRestore()
    expect(lines).toEqual([expect.stringMatching(new RegExp(`: ${printed}$`))])
    expect(lines[0]).not.toMatch(/did:|10\.0\.0\.5/)
  })

  it('a self-grant answered without the right on (a trust-task-error document) is closedMediator', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    fake.session.ask.mockResolvedValueOnce({
      id: 'e-1',
      type: 'https://trusttasks.org/binding/didcomm/0.1/envelope',
      body: { type: 'https://trusttasks.org/spec/trust-task-error/0.1', payload: { code: 'authorization.permission' } },
    })

    expect(await carrier.send(record, text('x'))).toMatchObject({ result: 'closedMediator', refused: 'selfGrant' })
    expect(fake.sent).toHaveLength(0)
  })

  it('a self-grant with no answer in time is unreachable (transport), not closed, and is asked again next send', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    fake.session.ask.mockRejectedValueOnce(new Error('the mediator did not answer within 15000 ms'))

    expect(await carrier.send(record, text('x'))).toMatchObject({ result: 'unreachable', reason: 'transport' })
    expect(await carrier.send(record, text('y'))).toMatchObject({ result: 'sent' })
    expect(fake.session.ask).toHaveBeenCalledTimes(2)
    expect(fake.session.sendToSettled).toHaveBeenCalledTimes(1)
  })

  it('HTTP 403 e.p.authorization.send is closedMediator', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    fake.session.sendToSettled.mockRejectedValueOnce(new MediatorRefusalError('refused', 403, 'e.p.authorization.send'))
    expect(await carrier.send(record, text('x'))).toEqual({
      result: 'closedMediator',
      refused: 'send',
      code: 'e.p.authorization.send',
    })
  })

  it('HTTP 403 e.p.authorization.send_forwarded is closedMediator, and the next send asks for the grant again', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    fake.session.sendToSettled.mockRejectedValueOnce(
      new MediatorRefusalError('refused', 403, 'e.p.authorization.send_forwarded')
    )

    expect(await carrier.send(record, text('x'))).toMatchObject({
      result: 'closedMediator',
      code: 'e.p.authorization.send_forwarded',
    })
    expect(await carrier.send(record, text('y'))).toMatchObject({ result: 'sent' })
    // The refused send is not in `calls`: its implementation was replaced for that one call.
    expect(fake.calls).toEqual(['start', 'ask', 'ask', 'sendTo'])
    expect(fake.session.sendToSettled).toHaveBeenCalledTimes(2)
  })

  it('the refusal read from a problem-report’s words maps the same way', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    fake.session.sendToSettled.mockRejectedValueOnce(
      new Error('mediator refused: e.p.authorization.send — not allowed (thread abc)')
    )
    expect(await carrier.send(record, text('x'))).toMatchObject({ result: 'closedMediator', refused: 'send' })
  })

  it.each([
    [
      '400 w.m.message.anonymous (the refusal the authcrypt outer forward exists to avoid)',
      new MediatorRefusalError('anonymous', 400, 'w.m.message.anonymous'),
      'w.m.message.anonymous',
    ],
    ['401 Missing credentials (a status alone)', new MediatorRefusalError('Missing credentials', 401), 'http 401'],
    [
      'a 403 with a code this carrier has no case for',
      new MediatorRefusalError('refused', 403, 'e.p.authorization.something_new'),
      'e.p.authorization.something_new',
    ],
    [
      'a problem-report’s words with a code this carrier has no case for',
      new Error('[TrustTasks:VtiMediator] mediator refused: w.m.message.anonymous — anonymous (thread abc)'),
      'w.m.message.anonymous',
    ],
  ])('an unrecognised refusal, %s, is refused (not closedMediator) and spends the action', async (_, error, code) => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    fake.session.sendToSettled.mockRejectedValueOnce(error)

    const result = await carrier.send(record, text('x'))
    // fb-P1a: closedMediator's words ("Your mediator doesn't allow this phone") would be false for an unknown refusal.
    expect(result).toEqual({ result: 'refused', code })
    expect(sendOfferedAgain(result)).toBe(false)
  })

  it('a send the session settled without a fence is sent, notRefusedWithin', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    fake.session.sendToSettled.mockResolvedValueOnce({ id: 'urn:uuid:f', settled: 'notRefusedWithin', withinMs: 5000 })
    expect(await carrier.send(record, text('x'))).toMatchObject({ result: 'sent', settled: 'notRefusedWithin' })
  })

  it('a session that stopped before the send settled is unreachable (unsettled) and offered again', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    fake.session.sendToSettled.mockResolvedValueOnce({ id: 'urn:uuid:f', settled: 'stopped', afterMs: 120 })
    const result = await carrier.send(record, text('x'))
    expect(result).toMatchObject({ result: 'unreachable', reason: 'unsettled' })
    expect(sendOfferedAgain(result)).toBe(true)
  })

  it('CONTROL: a session that fenced the send is sent and not offered again', async () => {
    const { carrier, store } = setup()
    const record = await connected(store)
    const result = await carrier.send(record, text('x'))
    expect(result).toMatchObject({ result: 'sent', settled: 'fenced' })
    expect(sendOfferedAgain(result)).toBe(false)
  })

  it('a self-grant refused with a code this carrier has no case for is closedMediator, and nothing is sent', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    fake.session.ask.mockRejectedValueOnce(
      new Error('[TrustTasks:VtiMediator] mediator refused: e.p.authorization.unknown — no (thread x)')
    )

    const result = await carrier.send(record, text('x'))
    expect(result).toEqual({ result: 'closedMediator', refused: 'selfGrant', code: 'e.p.authorization.unknown' })
    expect(sendOfferedAgain(result)).toBe(false)
    expect(fake.sent).toHaveLength(0)
  })
})

describe('a connection refused is transport, not a refusal (ECONNREFUSED)', () => {
  const econnrefused = () =>
    Object.assign(new Error('connect ECONNREFUSED 10.0.2.2:3010: connection refused'), {
      code: 'ECONNREFUSED',
      errno: -111,
      syscall: 'connect',
    })

  it('a self-grant whose ask fails with ECONNREFUSED is unreachable (transport), offered again, and asked again', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    fake.session.ask.mockRejectedValueOnce(econnrefused())

    const result = await carrier.send(record, text('x'))
    expect(result).toMatchObject({ result: 'unreachable', reason: 'transport' })
    expect(sendOfferedAgain(result)).toBe(true)
    expect(await carrier.send(record, text('y'))).toMatchObject({ result: 'sent' })
    expect(fake.session.ask).toHaveBeenCalledTimes(2)
  })

  it('control: the mediator’s own refusal of the self-grant, in the session’s words, is closedMediator', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    fake.session.ask.mockRejectedValueOnce(
      new Error('[TrustTasks:VtiMediator] mediator refused: e.p.authorization.send_forwarded — no (thread x)')
    )
    expect(await carrier.send(record, text('x'))).toEqual({
      result: 'closedMediator',
      refused: 'selfGrant',
      code: 'e.p.authorization.send_forwarded',
    })
  })

  it('a send that fails with ECONNREFUSED (its words, or a Node error’s own code) is unreachable (transport)', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    fake.session.sendToSettled.mockRejectedValueOnce(econnrefused())
    const result = await carrier.send(record, text('x'))
    expect(result).toMatchObject({ result: 'unreachable', reason: 'transport' })
    expect(sendOfferedAgain(result)).toBe(true)

    expect(mediatorRefusalOf(econnrefused())).toBeUndefined()
    expect(mediatorRefusalOf(new Error('connect ECONNREFUSED 10.0.2.2:3010: connection refused'))).toBeUndefined()
    expect(mediatorRefusalOf(Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }))).toBeUndefined()
  })
})

describe('pacing (§3.5: 503 e.p.limits.queue.peer)', () => {
  it('a 503 waits its Retry-After: sends before then are paced without touching the network, never retried at once', async () => {
    const { carrier, store, fake, advance } = setup()
    const record = await connected(store)
    fake.session.sendToSettled.mockRejectedValueOnce(
      new MediatorRefusalError('queue full', 503, 'e.p.limits.queue.peer', 30)
    )

    expect(await carrier.send(record, text('51st'))).toEqual({
      result: 'paced',
      retryAt: FIXTURE_NOW + 30_000,
      retryAfterMs: 30_000,
    })
    expect(fake.session.sendToSettled).toHaveBeenCalledTimes(1)

    advance(10_000)
    expect(await carrier.send(record, text('too soon'))).toEqual({
      result: 'paced',
      retryAt: FIXTURE_NOW + 30_000,
      retryAfterMs: 20_000,
    })
    expect(fake.session.sendToSettled).toHaveBeenCalledTimes(1)

    advance(20_000)
    expect(await carrier.send(record, text('now'))).toMatchObject({ result: 'sent' })
    expect(fake.session.sendToSettled).toHaveBeenCalledTimes(2)
  })

  it('a Retry-After in a response header is honoured', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    const error = Object.assign(new Error('503'), { status: 503, headers: { 'retry-after': '45' } })
    fake.session.sendToSettled.mockRejectedValueOnce(error)
    expect(await carrier.send(record, text('x'))).toMatchObject({ result: 'paced', retryAfterMs: 45_000 })
  })

  it(`a 503 with no Retry-After waits ${DEFAULT_RETRY_AFTER_SECONDS} s`, async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    fake.session.sendToSettled.mockRejectedValueOnce(
      new MediatorRefusalError('queue full', 503, 'e.p.limits.queue.peer')
    )
    expect(await carrier.send(record, text('x'))).toMatchObject({
      result: 'paced',
      retryAfterMs: DEFAULT_RETRY_AFTER_SECONDS * 1000,
    })
  })

  it('pacing is per agent: another agent is not held back', async () => {
    const { carrier, store, fake } = setup()
    const one = await connected(store)
    const two = await connected(store, { id: 'did:key:z6MkOtherAgent' })
    fake.session.sendToSettled.mockRejectedValueOnce(
      new MediatorRefusalError('queue full', 503, 'e.p.limits.queue.peer', 30)
    )
    expect(await carrier.send(one, text('x'))).toMatchObject({ result: 'paced' })
    expect(await carrier.send(two, text('y'))).toMatchObject({ result: 'sent' })
  })
})

describe('unreachable', () => {
  it('403 e.p.delivery.refused (the agent has no account there yet) is unreachable, recipientUnknown', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    fake.session.sendToSettled.mockRejectedValueOnce(new MediatorRefusalError('refused', 403, 'e.p.delivery.refused'))
    expect(await carrier.send(record, text('x'))).toMatchObject({ result: 'unreachable', reason: 'recipientUnknown' })
  })

  it('a closed socket is unreachable, transport', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    fake.session.sendToSettled.mockRejectedValueOnce(new Error('socket closed while the message was packed'))
    expect(await carrier.send(record, text('x'))).toMatchObject({ result: 'unreachable', reason: 'transport' })
  })
})

describe('a refusal spends the action', () => {
  it('only unreachable leaves the send offered again; a refusal (closed, paced) does not, and sent is done', () => {
    expect(sendOfferedAgain({ result: 'unreachable', reason: 'transport' })).toBe(true)
    expect(sendOfferedAgain({ result: 'unreachable', reason: 'recipientUnknown' })).toBe(true)
    expect(sendOfferedAgain({ result: 'closedMediator', refused: 'send' })).toBe(false)
    expect(sendOfferedAgain({ result: 'closedMediator', refused: 'selfGrant' })).toBe(false)
    expect(sendOfferedAgain({ result: 'paced', retryAt: 1, retryAfterMs: 1 })).toBe(false)
    expect(sendOfferedAgain({ result: 'sent', id: 'urn:uuid:x', settled: 'fenced' })).toBe(false)
    expect(sendOfferedAgain({ result: 'refused', code: 'w.m.message.anonymous' })).toBe(false)
    expect(sendOfferedAgain({ result: 'unreachable', reason: 'unsettled' })).toBe(true)
  })
})

describe('reading a refusal', () => {
  it('send is not mistaken for send_forwarded, nor the other way round', () => {
    expect(mediatorRefusalOf(new Error('refused: e.p.authorization.send_forwarded'))?.code).toBe(
      'e.p.authorization.send_forwarded'
    )
    expect(mediatorRefusalOf(new Error('refused: e.p.authorization.send (thread t)'))?.code).toBe(
      'e.p.authorization.send'
    )
  })

  it('an error with neither a status nor a code is no refusal, and is a transport failure', () => {
    expect(mediatorRefusalOf(new Error('boom'))).toBeUndefined()
    expect(classifySendFailure(new Error('boom'))).toEqual({ result: 'unreachable', reason: 'transport' })
  })
})

describe('receiving', () => {
  it('delivers what arrives for chatDid to every handler, with the record that holds that chatDid', async () => {
    const { carrier, store, inbound } = setup()
    const record = await connected(store)
    expect(await carrier.open(record)).toBe('open')
    const chatDid = (await store.get(record.id))!.chatDid!
    const handler = jest.fn()
    carrier.onMessage(handler)

    const plaintext = { id: 'm-1', type: CHAT, from: record.agentDid, to: [chatDid], body: { content: 'hi' } }
    await inbound(plaintext)

    expect(handler).toHaveBeenCalledWith({
      chatDid,
      record: expect.objectContaining({ id: record.id }),
      plaintext,
    })
  })

  it('a handler that throws rejects the delivery, so the session leaves the message queued', async () => {
    const { carrier, store, inbound } = setup()
    const record = await connected(store)
    await carrier.open(record)
    carrier.onMessage(() => {
      throw new Error('could not store it')
    })
    await expect(inbound({ id: 'm-1', type: CHAT, body: {} })).rejects.toThrow('could not store it')
  })

  it('with no handler listening, nothing takes the message: it stays queued', async () => {
    const { carrier, store, inbound } = setup()
    const record = await connected(store)
    await carrier.open(record)
    const off = carrier.onMessage(jest.fn())
    off()
    await expect(inbound({ id: 'm-1', type: CHAT, body: {} })).rejects.toThrow(/no handler/)
  })

  it('open signs in without the self-grant or any send', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    await carrier.open(record)
    expect(fake.calls).toEqual(['start'])
  })

  it('close signs out, and a closed carrier opens nothing again', async () => {
    const { carrier, store, fake } = setup()
    const record = await connected(store)
    await carrier.send(record, text('x'))
    await carrier.close()
    expect(fake.session.stop).toHaveBeenCalled()
    expect(await carrier.send(record, text('y'))).toMatchObject({ result: 'unreachable', reason: 'signIn' })
  })
})

describe('the identity', () => {
  it('the first send makes the chat identity, and sends announce nothing: only the chat message goes out', async () => {
    const { carrier, store, fake, kms } = setup()
    const record = await connected(store)
    await carrier.send(record, text('x'))
    expect(kms.createDidKey).toHaveBeenCalledTimes(1)
    // §11 Q7 is open: no message names chatDid or the mediator to the agent.
    expect(fake.sent).toHaveLength(1)
    expect(fake.sent[0].plaintext.type).toBe(CHAT)
  })

  // control: an existing chatDid is kept: the carrier sends from it, and makes no new key.
  it('control: an existing chatDid is kept', async () => {
    const { carrier, store, fake, kms } = setup()
    const record = await connected(store, {
      chatDid: 'did:key:z6MkExisting',
      chatConnectionId: 'agent-chat:did:key:z6MkNotesHelperFixture',
    })
    await carrier.send(record, text('x'))
    expect(kms.createDidKey).not.toHaveBeenCalled()
    expect(fake.sent[0].plaintext.from).toBe('did:key:z6MkExisting')
    expect((await store.get(record.id))?.chatDid).toBe('did:key:z6MkExisting')
  })
})

describe('on the wire, through the real VtiMediatorSession', () => {
  it('the forward is authcrypt to the mediator, with next = K_a, around an authcrypt inner message from chatDid', async () => {
    const packs: { plaintext: DidCommV2PlaintextMessage; options: Record<string, unknown> }[] = []
    const envelopeService = {
      pack: jest.fn(async (_ctx: unknown, plaintext: DidCommV2PlaintextMessage, options: Record<string, unknown>) => {
        packs.push({ plaintext, options })
        return { protected: 'e30', ciphertext: plaintext.type }
      }),
    }
    const agentDid = 'did:key:z6MkAgentKa'
    const genericRecords = memoryGenericRecords()
    const agent = {
      genericRecords,
      config: { logger },
      context: {},
      dependencyManager: { resolve: () => envelopeService },
      dids: {
        // A did:key: one keyAgreement method, no service.
        resolveDidDocument: async (did: string) => ({
          id: did,
          keyAgreement: [{ id: `${did}#x25519`, type: 'X25519KeyAgreementKey2020', controller: did }],
          service: [],
        }),
      },
    } as unknown as Agent
    const socket = { readyState: 1, send: jest.fn() }
    let real: VtiMediatorSession | undefined
    const { carrier, store } = setup({
      agent,
      makeSession: (a, identity, mediator, onMessage) => {
        const session = new VtiMediatorSession(a, identity, mediator, { onMessage })
        real = session
        const s = session as unknown as Record<string, unknown>
        s.start = async () => {
          s.socket = socket
        }
        s.ensureOpen = async () => undefined
        s.ask = async () => grantedAnswer()
        return session
      },
    })
    const record = await connected(store, { agentDid })

    const sending = carrier.send(record, text('hello'))
    // The forward, then the fence (#1118): the mediator answers the fence's status-request, as it does on the wire.
    for (let i = 0; i < 50 && packs.length < 3; i++) await new Promise((r) => setImmediate(r))
    const fence = packs[2]?.plaintext
    expect(fence).toMatchObject({ type: 'https://didcomm.org/messagepickup/3.0/status-request', to: [MEDIATOR] })
    await (real as unknown as { handleFrame(raw: string): Promise<void> }).handleFrame(
      JSON.stringify({ type: 'https://didcomm.org/messagepickup/3.0/status', thid: fence.id, body: {} })
    )
    expect(await sending).toMatchObject({ result: 'sent', settled: 'fenced' })

    const chatDid = (await store.get(record.id))!.chatDid!
    expect(packs).toHaveLength(3)
    const [inner, outer] = packs
    // Inner: from chatDid to K_a, authcrypt (a sender key and its skid).
    expect(inner.plaintext).toMatchObject({ from: chatDid, to: [agentDid], type: CHAT })
    expect(inner.options.recipientKey).toMatchObject({ keyId: `${agentDid}#x25519` })
    expect(inner.options.senderKey).toBeDefined()
    expect(inner.options.senderKeySkid).toBe(`${chatDid}#x25519`)
    // Outer: a routing/2.0 forward to the owner's mediator, next = K_a, authcrypt from chatDid: never anoncrypt.
    expect(outer.plaintext).toMatchObject({
      type: FORWARD,
      from: chatDid,
      to: [MEDIATOR],
      body: { next: agentDid },
    })
    expect(outer.options.senderKey).toBeDefined()
    expect(outer.options.senderKeySkid).toBe(`${chatDid}#x25519`)
    expect(outer.options.recipientKey).toMatchObject({ keyId: mediatorEndpoints.kid })
    // The fence asks for this chat identity's own status, from it.
    expect(fence).toMatchObject({ from: chatDid, body: { recipient_did: chatDid } })
    expect(socket.send).toHaveBeenCalledTimes(2)
  })
})

// A send that did not go used to leave nothing behind in a release build: the reason was dropped, logged at a level a
// release build does not print, or (no mediator found; a self-grant that came back as an error) not logged at all.
// Every send now says what it came to, by name, on the line a release build keeps.
describe('every send says what it came to, by name, where a release build keeps it', () => {
  const AGENT = agentRecord().agentDid
  let warn: jest.SpyInstance
  beforeEach(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
  })
  afterEach(() => warn.mockRestore())
  const lines = () =>
    warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('[ConnectedAgents:ChatCarrier]'))

  type T = ReturnType<typeof setup>
  const CASES: [string, Partial<AgentChatCarrierDeps>, (t: T) => void, string][] = [
    ['sent', {}, () => undefined, 'sent/fenced'],
    [
      'sent, not refused within the bound',
      {},
      (t) =>
        t.fake.session.sendToSettled.mockResolvedValueOnce({
          id: 'f',
          settled: 'notRefusedWithin',
          afterMs: 1,
        } as never),
      'sent/notRefusedWithin',
    ],
    ['no mediator found', { mediatorFor: async () => undefined }, () => undefined, 'unreachable/noMediator@mediator'],
    [
      'the mediator could not be looked up',
      {
        mediatorFor: async () => {
          throw new Error('resolving did:webvh:QmSecret:vta.example.org failed: ENOTFOUND vta.example.org')
        },
      },
      () => undefined,
      'unreachable/noMediator@mediator',
    ],
    [
      'the sign-in failed',
      {},
      (t) =>
        t.fake.session.start.mockRejectedValueOnce(new Error('authenticate refused (401) at https://mediator.example')),
      'unreachable/signIn@signIn',
    ],
    [
      'a self-grant that came back as an error carrying a refusal',
      {},
      (t) =>
        t.fake.session.ask.mockRejectedValueOnce(
          new Error('[TrustTasks:VtiMediator] mediator refused: authorization.acl.not_self_manageable (thread x)')
        ),
      'closedMediator/selfGrant/authorization.acl.not_self_manageable',
    ],
    [
      'a self-grant answered without the right on',
      {},
      (t) =>
        t.fake.session.ask.mockResolvedValueOnce({
          id: 'e-1',
          type: 'https://trusttasks.org/binding/didcomm/0.1/envelope',
          body: {
            type: 'https://trusttasks.org/spec/trust-task-error/0.1',
            payload: { code: 'authorization.permission' },
          },
        }),
      'closedMediator/selfGrant/authorization.permission',
    ],
    [
      'a self-grant with no answer',
      {},
      (t) => t.fake.session.ask.mockRejectedValueOnce(new Error('connect ECONNREFUSED 10.0.0.5:443')),
      'unreachable/transport@selfGrant',
    ],
    [
      'the mediator refuses this phone',
      {},
      (t) =>
        t.fake.session.sendToSettled.mockRejectedValueOnce(
          new MediatorRefusalError('refused', 403, 'e.p.authorization.send')
        ),
      'closedMediator/send/e.p.authorization.send',
    ],
    [
      'a refusal with a status alone',
      {},
      (t) => t.fake.session.sendToSettled.mockRejectedValueOnce(new MediatorRefusalError('Missing credentials', 401)),
      'refused/http 401',
    ],
    [
      'the agent has no account at the mediator yet',
      {},
      (t) =>
        t.fake.session.sendToSettled.mockRejectedValueOnce(
          new MediatorRefusalError('refused', 403, 'e.p.delivery.refused')
        ),
      'unreachable/recipientUnknown@send',
    ],
    [
      'the transport failed during the send',
      {},
      (t) => t.fake.session.sendToSettled.mockRejectedValueOnce(new Error('socket closed by 10.0.0.5')),
      'unreachable/transport@send',
    ],
    [
      'the session stopped before the send settled',
      {},
      (t) => t.fake.session.sendToSettled.mockResolvedValueOnce({ id: 'f', settled: 'stopped', afterMs: 12 } as never),
      'unreachable/unsettled@send',
    ],
    [
      'the mediator paces the sender',
      {},
      (t) =>
        t.fake.session.sendToSettled.mockRejectedValueOnce(
          new MediatorRefusalError('queue full', 503, 'e.p.limits.queue.peer', 30)
        ),
      'paced',
    ],
  ]

  it.each(CASES)('%s: one line, naming exactly that', async (_what, overrides, arrange, name) => {
    const t = setup(overrides)
    const record = await connected(t.store)
    arrange(t)
    const result = await t.carrier.send(record, text('a private word'))
    expect(sendOutcomeName(result)).toBe(name)
    // The whole line: what was sent (its kind), to which agent (its number), what it came to.
    expect(lines()).toEqual([`[ConnectedAgents:ChatCarrier] send 2.0/message to ${agentLabel(AGENT)}: ${name}`])
    // Names only: no DID or a part of one, no address, not the message, not an error's words.
    for (const secret of [
      AGENT,
      MEDIATOR,
      'did:',
      'a private word',
      'ECONNREFUSED',
      '10.0.0.5',
      'mediator.example',
      'QmSecret',
      'thread x',
    ])
      expect(lines()[0]).not.toContain(secret)
  })

  it('CONTROL: each outcome has a name of its own, so one line cannot stand for another', () => {
    const names = CASES.map(([, , , name]) => name)
    // The two ways of finding no mediator share a name on purpose; every other case differs.
    expect(new Set(names).size).toBe(names.length - 1)
  })

  // A code comes from a server, so its shape proves nothing: only a code from the closed list is printed.
  it.each([
    ['a host name', 'mediator.lab.example.org'],
    ['a host name inside an error', 'w.m.example.org'],
    ['an address', '10.0.0.5'],
    ['the body of a key', 'z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK'],
    ['a type URI', 'https://trusttasks.org/spec/trust-task-error/0.1'],
    ['a sentence', 'no route to did:key:z6Mk…'],
    ['a code this file does not know', 'e.p.authorization.something_new'],
    ['a known code with more after a space', 'e.p.authorization.send mediator.example'],
    ['a known code with more on a second line', 'e.p.authorization.send\nmediator.example'],
    ['a known code with a line break before it', 'x\ne.p.authorization.send'],
    ['a status with more after it', 'http 401 at mediator.example'],
    ['a status on a second line', 'x\nhttp 401'],
    ['something that is not a status', 'http 999'],
    ['an empty string', ''],
  ])('a code that is %s is printed as "other", never as it came', (_what, code) => {
    expect(sendOutcomeName({ result: 'refused', code })).toBe('refused/other')
    expect(sendOutcomeName({ result: 'closedMediator', refused: 'selfGrant', code })).toBe(
      'closedMediator/selfGrant/other'
    )
    expect(sendOutcomeName({ result: 'closedMediator', refused: 'send', code })).toBe('closedMediator/send/other')
  })

  it('CONTROL: each code of the closed list, and an HTTP status, is printed as it is; no code prints none', () => {
    for (const code of [
      'e.p.authorization.send',
      'e.p.authorization.send_forwarded',
      'e.p.limits.queue.peer',
      'e.p.delivery.refused',
      'authorization.acl.not_self_manageable',
      'w.m.message.anonymous',
      'authorization.permission',
      'http 401',
      'http 503',
    ])
      expect(sendOutcomeName({ result: 'refused', code })).toBe(`refused/${code}`)
    expect(sendOutcomeName({ result: 'refused' })).toBe('refused')
  })

  it('a message\'s kind is two plain segments of its type, or "message"', async () => {
    const t = setup()
    const record = await connected(t.store)
    const kindOf = async (type: string) => {
      warn.mockClear()
      await t.carrier.send(record, { type, body: {} })
      return lines()[0].replace(/^.*send (.*) to .*$/, '$1')
    }
    expect(await kindOf('keyring/agent/chat/1.0')).toBe('chat/1.0')
    expect(await kindOf(CHAT)).toBe('2.0/message')
    for (const odd of [
      'chat/1.0 mediator.example',
      'chat/1.0\nmediator.example',
      'x\nchat/1.0',
      'chat//',
      'https://evil.example',
      `a/${'b'.repeat(60)}`,
      '',
    ])
      expect(await kindOf(odd)).toBe('message')
  })

  // A paced message is resent on the mediator's own clock, and a message that cannot go is resent at every
  // reconcile: a try that ends as the last one did prints nothing.
  it('a message tried again prints only when its outcome changes', async () => {
    const t = setup()
    const record = await connected(t.store)
    const paced = () =>
      t.fake.session.sendToSettled.mockRejectedValueOnce(
        new MediatorRefusalError('queue full', 503, 'e.p.limits.queue.peer', 0)
      )
    for (let i = 0; i < 5; i++) {
      paced()
      expect(await t.carrier.send(record, text('x', 'urn:uuid:one'))).toMatchObject({ result: 'paced' })
    }
    expect(lines().map((l) => l.split(': ').pop())).toEqual(['paced'])
    // It goes at last: that is a change, and is said.
    expect(await t.carrier.send(record, text('x', 'urn:uuid:one'))).toMatchObject({ result: 'sent' })
    expect(lines().map((l) => l.split(': ').pop())).toEqual(['paced', 'sent/fenced'])
    // Paced again after having gone: a change again.
    paced()
    await t.carrier.send(record, text('x', 'urn:uuid:one'))
    expect(lines().map((l) => l.split(': ').pop())).toEqual(['paced', 'sent/fenced', 'paced'])
  })

  it('CONTROL: another message says its own outcome, and a message with no id of its own says it every time', async () => {
    const t = setup({ mediatorFor: async () => undefined })
    const record = await connected(t.store)
    await t.carrier.send(record, text('x', 'urn:uuid:one'))
    await t.carrier.send(record, text('x', 'urn:uuid:one'))
    await t.carrier.send(record, text('y', 'urn:uuid:two'))
    expect(lines()).toHaveLength(2)
    await t.carrier.send(record, text('z'))
    await t.carrier.send(record, text('z'))
    expect(lines()).toHaveLength(4)
  })

  it('only the newest messages are remembered: an old one tried again says its outcome again', async () => {
    const t = setup({ mediatorFor: async () => undefined })
    const record = await connected(t.store)
    for (let i = 0; i <= SAID_MESSAGES_KEPT; i++) await t.carrier.send(record, text('x', `urn:uuid:${i}`))
    expect(lines()).toHaveLength(SAID_MESSAGES_KEPT + 1)
    warn.mockClear()
    // The newest is remembered and stays quiet; the oldest was let go and speaks again.
    await t.carrier.send(record, text('x', `urn:uuid:${SAID_MESSAGES_KEPT}`))
    expect(lines()).toHaveLength(0)
    await t.carrier.send(record, text('x', 'urn:uuid:0'))
    expect(lines()).toHaveLength(1)
  })

  it('a send that throws says so, by that one word, and still throws', async () => {
    const t = setup()
    const gone = agentRecord({ id: 'did:key:z6MkGoneRecord', agentDid: 'did:key:z6MkGoneRecord' })
    await expect(t.carrier.send(gone, text('a private word'))).rejects.toThrow()
    expect(lines()).toHaveLength(1)
    expect(lines()[0].endsWith(': threw')).toBe(true)
    expect(lines()[0]).not.toContain('a private word')
  })

  it('a chat identity that cannot listen says so too, and one that can says nothing', async () => {
    const quiet = setup()
    expect(await quiet.carrier.open(await connected(quiet.store))).toBe('open')
    expect(lines()).toEqual([])
    const t = setup({ mediatorFor: async () => undefined })
    expect(await t.carrier.open(await connected(t.store))).toMatchObject({
      result: 'unreachable',
      reason: 'noMediator',
    })
    expect(lines()).toHaveLength(1)
    expect(lines()[0].endsWith(': unreachable/noMediator@mediator')).toBe(true)
    expect(lines()[0]).toContain(`listen for ${agentLabel(AGENT)}: `)
    // By name only: no identifier of the agent's, not even the start of one.
    expect(lines()[0]).not.toContain('did:')
  })
})
