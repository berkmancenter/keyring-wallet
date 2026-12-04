/**
 * The agent chat, built and run as one (backlog 3, fb-C5): the control starts before the chat (whose start resends a
 * crash's `sending` messages), the teardown runs the other way, and nothing built here announces `chatDid`: a real
 * carrier, control and service over a fake mediator session.
 */
import { DidKey, TypedArrayEncoder, type Agent } from '@credo-ts/core'
import type { DidCommV2PlaintextMessage } from '@credo-ts/didcomm'
import { ed25519 } from '@noble/curves/ed25519.js'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import type { ChatEventRecord } from '../../../chat/records/ChatEventRecord'
import type { SettledSend, VtiMediatorEndpoints } from '../../../trust-tasks/module/VtiMediatorTransport'
import { MEDIATOR_ACCOUNT_UPDATE } from '../../../trust-tasks/module/walletMailbox'
import { AgentConnectionStore } from '../../store'
import { agentRecord, answeredIntroduction, FIXTURE_NOW } from '../../testing/fixtures'
import { AgentChatCarrier, type ChatMediatorSession } from '../carrier'
import { AgentControl, type LiveAgentConnection } from '../control'
import { buildEnvelope, ENVELOPE_TYPE, signEnvelope, type SignedEnvelope } from '../envelope'
import { createAgentChat } from '../mountChat'
import { MemorySeenIdStore } from '../seenIds'
import { type AgentChatEvents, AgentChatService } from '../useAgentChat'

const logger = { info: () => undefined, debug: () => undefined, warn: () => undefined, error: () => undefined }
const MEDIATOR = 'did:peer:2.owners-mediator'
const NONE: ChatEventRecord[] = []
const LINKED = agentRecord().vtaDid

function didKeySigner() {
  const secret = ed25519.utils.randomSecretKey()
  const publicKey = ed25519.getPublicKey(secret)
  const did = `did:key:z${TypedArrayEncoder.toBase58(new Uint8Array([0xed, 0x01, ...publicKey]))}`
  const agent = {
    dids: { resolveDidDocument: async (d: string) => DidKey.fromDid(d).didDocument, getCreatedDids: async () => [] },
    dependencyManager: {
      resolve: () => ({ sign: async ({ data }: { data: Uint8Array }) => ({ signature: ed25519.sign(data, secret) }) }),
    },
  }
  return { did, agent }
}

function memoryEvents(): AgentChatEvents {
  let byConnection = new Map<string, ChatEventRecord[]>()
  const listeners = new Set<() => void>()
  const put = async (record: ChatEventRecord) => {
    const kept = (byConnection.get(record.connectionId) ?? []).filter((e) => e.id !== record.id)
    byConnection = new Map(byConnection)
    byConnection.set(record.connectionId, [...kept, record])
    listeners.forEach((l) => l())
  }
  return {
    snapshot: (connectionId) => byConnection.get(connectionId) ?? NONE,
    all: () => byConnection,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    list: async (connectionId) => [...(byConnection.get(connectionId) ?? [])],
    save: put,
    update: put,
  }
}

const mediatorEndpoints: VtiMediatorEndpoints = {
  did: MEDIATOR,
  authEndpoint: 'https://mediator.example/mediator/v1',
  wsEndpoint: 'wss://mediator.example/mediator/v1/ws',
  publicJwk: { kty: 'OKP', crv: 'X25519', x: 'mediator' } as never,
  kid: `${MEDIATOR}#key-2`,
}

/** The whole chat over a fake mediator session that logs every plaintext it is given to send. */
function setup(linked: string | null = LINKED) {
  const keyring = didKeySigner()
  const theAgent = didKeySigner()
  const agent = { ...keyring.agent, genericRecords: memoryGenericRecords(), config: { logger } } as unknown as Agent
  const store = new AgentConnectionStore(agent)
  const outbound: DidCommV2PlaintextMessage[] = []
  let inbound: ((plaintext: DidCommV2PlaintextMessage) => Promise<void>) | undefined
  const session = {
    start: jest.fn(async () => undefined),
    stop: jest.fn(async () => undefined),
    ask: jest.fn(
      async (): Promise<DidCommV2PlaintextMessage> => ({
        id: 'answer-1',
        type: 'https://trusttasks.org/binding/didcomm/0.1/envelope',
        from: MEDIATOR,
        body: {
          type: `${MEDIATOR_ACCOUNT_UPDATE}#response`,
          payload: { account: { acl: { sendForwarded: true, receiveForwarded: true } } },
        },
      })
    ),
    sendToSettled: jest.fn(async (_peer: string, plaintext: DidCommV2PlaintextMessage): Promise<SettledSend> => {
      outbound.push(plaintext)
      return { id: 'urn:uuid:forward', settled: 'fenced' }
    }),
  }
  const now = FIXTURE_NOW
  const mounted = createAgentChat({
    agent,
    store,
    kms: { createDidKey: async () => keyring.did },
    events: memoryEvents(),
    seen: new MemorySeenIdStore(),
    mediatorFor: async () => MEDIATOR,
    resolveMediator: async () => mediatorEndpoints,
    identityOf: async (_agent, did) => ({ did, kid: `${did}#x25519`, senderKey: {} as never }),
    ...(linked === null ? {} : { vtaDid: linked }),
    makeSession: (_agent, _identity, _mediator, onMessage) => {
      inbound = onMessage
      return session as unknown as ChatMediatorSession
    },
    signForMediator: async (document) => ({ ...document, proof: { type: 'DataIntegrityProof' } }),
    now: () => now,
  })
  // The introduction answered for the chat identity the chat makes (sends go only to a confirmed key); no chatDid yet.
  const { introduction } = answeredIntroduction(keyring.did)
  const record = agentRecord({ id: theAgent.did, agentDid: theAgent.did, introduction } as never)

  /** The agent's own signed envelope to Keyring's chat identity, as its session delivers it. */
  const fromAgent = async (
    type: (typeof ENVELOPE_TYPE)[keyof typeof ENVELOPE_TYPE],
    payload: Record<string, unknown>
  ) => {
    const chatDid = (await store.get(record.id))!.chatDid!
    const unsigned = buildEnvelope({ type, recipient: chatDid, payload, now: new Date(now) })
    const envelope = await signEnvelope(theAgent.agent as never, unsigned, theAgent.did)
    await inbound!({ id: envelope.id, type: envelope.type, from: theAgent.did, to: [chatDid], body: envelope } as never)
  }
  return { mounted, store, record, outbound, session, keyring, fromAgent }
}

afterEach(() => jest.restoreAllMocks())

describe('start and stop', () => {
  it('starts the control, and only once it has started, the chat', async () => {
    const order: string[] = []
    let started!: () => void
    jest.spyOn(AgentControl.prototype, 'start').mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          order.push('control.start')
          started = () => {
            order.push('control.started')
            resolve()
          }
        }) as never
    )
    const chatStart = jest.spyOn(AgentChatService.prototype, 'start').mockImplementation(async () => {
      order.push('chat.start')
    })
    const { mounted } = setup()
    const running = mounted.start()
    await Promise.resolve()
    expect(chatStart).not.toHaveBeenCalled()
    started()
    await running
    expect(order).toEqual(['control.start', 'control.started', 'chat.start'])
  })

  it('stops the chat, then the control, then closes the carrier', async () => {
    const order: string[] = []
    jest.spyOn(AgentChatService.prototype, 'stop').mockImplementation(() => void order.push('chat.stop'))
    jest.spyOn(AgentControl.prototype, 'stop').mockImplementation(() => void order.push('control.stop'))
    jest.spyOn(AgentChatCarrier.prototype, 'close').mockImplementation(async () => void order.push('carrier.close'))
    const { mounted } = setup()
    await mounted.start()
    mounted.stop()
    expect(order).toEqual(['chat.stop', 'control.stop', 'carrier.close'])
  })

  it('a stop before the start has finished leaves the chat unstarted', async () => {
    let started!: () => void
    jest
      .spyOn(AgentControl.prototype, 'start')
      .mockImplementation(() => new Promise<void>((resolve) => (started = resolve)) as never)
    const chatStart = jest.spyOn(AgentChatService.prototype, 'start')
    const { mounted } = setup()
    const running = mounted.start()
    mounted.stop()
    started()
    await running
    expect(chatStart).not.toHaveBeenCalled()
  })

  it("CONTROL: with no stop, the chat's start runs once the control has started", async () => {
    const chatStart = jest.spyOn(AgentChatService.prototype, 'start')
    const { mounted } = setup()
    await mounted.start()
    expect(chatStart).toHaveBeenCalledTimes(1)
    mounted.stop()
  })
})

describe('chatDid is not announced (§11 Q7: the introduction is its own document)', () => {
  it('a chat message, a settings change and a heartbeat carry chatDid in no payload; it is only the signer', async () => {
    const t = setup()
    await t.store.put(t.record)
    await t.mounted.start()

    await t.mounted.chat.send(t.record.id, 'a message the scan must see')
    const chatDid = (await t.store.get(t.record.id))!.chatDid!
    expect(chatDid).toBe(t.keyring.did)
    await t.store.update(t.record.id, (r) => ({ ...r, answersOthers: true }))
    await t.mounted.control.sendSettings(t.record.id)
    await t.fromAgent(ENVELOPE_TYPE.heartbeat, { at: new Date(FIXTURE_NOW).toISOString() })

    // The heartbeat went the whole inbound way: the record has it.
    expect(((await t.store.get(t.record.id)) as LiveAgentConnection).lastHeartbeatAt).toBeDefined()
    const envelopes = t.outbound.map((p) => p.body as unknown as SignedEnvelope)
    expect(envelopes.map((e) => e.type)).toEqual([ENVELOPE_TYPE.chat, ENVELOPE_TYPE.settings])
    for (const envelope of envelopes) expect(JSON.stringify(envelope.payload)).not.toContain(chatDid)

    // CONTROL: the scan reads the real documents. The message's own text is in its payload, and chatDid is there as
    // the signer, so a payload naming it would have been seen.
    expect(JSON.stringify(envelopes[0].payload)).toContain('a message the scan must see')
    for (const envelope of envelopes) expect(envelope.issuer).toBe(chatDid)
    t.mounted.stop()
  })
})

describe("at a start, the agents' mailboxes are opened", () => {
  const flush = async () => {
    for (let i = 0; i < 30; i++) await new Promise((resolve) => setImmediate(resolve))
  }
  const started = async (over: Record<string, unknown>, linked: string | null = LINKED) => {
    const t = setup(linked)
    const { introduction } = answeredIntroduction(t.keyring.did)
    await t.store.put({ ...t.record, chatDid: t.keyring.did, introduction, ...over } as never)
    await t.mounted.start()
    await flush()
    return t
  }
  const { answeredAt: _answered, ...unanswered } = answeredIntroduction().introduction as Record<string, unknown>

  it('an agent that answered: its mailbox opens, what waited arrives, and nothing is sent', async () => {
    const t = await started({})
    expect(t.session.start).toHaveBeenCalledTimes(1)
    expect(t.outbound).toEqual([])
    const receipts: unknown[] = []
    t.mounted.control.onReceipt((r) => receipts.push(r))
    await t.fromAgent(ENVELOPE_TYPE.heartbeat, { at: new Date(FIXTURE_NOW).toISOString() })
    expect(receipts).toEqual([expect.objectContaining({ result: 'heartbeat' })])
  })

  it('an agent introduced and not answered yet: the same', async () => {
    const t = setup()
    const document = (answeredIntroduction(t.keyring.did).introduction as { document: Record<string, unknown> })
      .document
    await t.store.put({
      ...t.record,
      chatDid: t.keyring.did,
      introduction: {
        document: { ...document, recipient: t.record.id },
        lastSentAt: new Date(FIXTURE_NOW - 1000).toISOString(),
      },
    } as never)
    await t.mounted.start()
    await flush()
    expect(t.session.start).toHaveBeenCalledTimes(1)
    expect(t.outbound).toEqual([])
  })

  it.each<[string, Record<string, unknown>]>([
    ['never introduced', { introduction: undefined }],
    ['introduced, the introduction not taken', { introduction: unanswered }],
    ['with no chat identity', { chatDid: undefined }],
    ['marked changed', { keyChanged: true }],
    ['revoked', { state: 'revoked' }],
    ['being revoked', { state: 'revoking' }],
    ['expired', { state: 'expired' }],
  ])('CONTROL: an agent %s: none is opened', async (_name, over) => {
    const t = await started(over)
    expect(t.session.start).not.toHaveBeenCalled()
    expect(t.outbound).toEqual([])
  })

  it('CONTROL: an agent of another VTA: none is opened; of the VTA linked now, it is', async () => {
    const other = await started({ vtaDid: 'did:webvh:other' }, 'did:webvh:linked')
    expect(other.session.start).not.toHaveBeenCalled()
    const linked = await started({ vtaDid: 'did:webvh:linked' }, 'did:webvh:linked')
    expect(linked.session.start).toHaveBeenCalledTimes(1)
    const unknown = await started({}, null)
    expect(unknown.session.start).not.toHaveBeenCalled()
    const neither = await started({ vtaDid: undefined }, null)
    expect(neither.session.start).not.toHaveBeenCalled()
  })

  it('the chat is told the VTA linked now, and nothing when it is not known', () => {
    expect(setup().mounted.chat.deps.vtaDid).toBe(LINKED)
    expect(setup(null).mounted.chat.deps.vtaDid).toBeUndefined()
  })

  it('a send after it uses the mailbox that is open', async () => {
    const t = await started({})
    expect(t.session.start).toHaveBeenCalledTimes(1)
    await t.mounted.chat.send(t.record.id, 'Hi')
    expect(t.session.start).toHaveBeenCalledTimes(1)
    expect(t.outbound).toHaveLength(1)
  })

  it('one that cannot open does not keep the next one closed', async () => {
    const t = setup()
    const second = didKeySigner().did
    const { introduction } = answeredIntroduction(t.keyring.did)
    await t.store.put({ ...t.record, chatDid: t.keyring.did, introduction } as never)
    await t.store.put({ ...t.record, id: second, agentDid: second, chatDid: t.keyring.did, introduction } as never)
    const open = jest.spyOn(AgentChatCarrier.prototype, 'open').mockRejectedValueOnce(new Error('no mediator'))
    await t.mounted.start()
    await flush()
    expect(open).toHaveBeenCalledTimes(2)
    expect(t.session.start).toHaveBeenCalledTimes(1)
  })

  it.each<[string, Record<string, unknown> | undefined, number]>([
    ['revoked', { state: 'revoked' }, 1],
    ['being revoked', { state: 'revoking' }, 1],
    ['marked changed', { keyChanged: true }, 1],
    ["another VTA's", { vtaDid: 'did:webvh:other' }, 1],
    ['removed', undefined, 1],
    ['CONTROL: unchanged', {}, 2],
  ])('the second %s while the first is opening', async (_name, change, opens) => {
    const t = setup()
    const second = didKeySigner().did
    const { introduction } = answeredIntroduction(t.keyring.did)
    await t.store.put({ ...t.record, chatDid: t.keyring.did, introduction } as never)
    await t.store.put({ ...t.record, id: second, agentDid: second, chatDid: t.keyring.did, introduction } as never)
    let opened: () => void = () => undefined
    const open = jest
      .spyOn(AgentChatCarrier.prototype, 'open')
      .mockImplementationOnce(() => new Promise((resolve) => (opened = () => resolve('open'))))
    await t.mounted.start()
    await flush()
    const first = open.mock.calls[0][0].id
    const next = first === second ? t.record.id : second
    if (change) await t.store.update(next, (r) => ({ ...r, ...change }) as never)
    else await t.store.remove(next)
    opened()
    await flush()
    expect(open).toHaveBeenCalledTimes(opens)
  })

  it('one that cannot be read does not keep the next one closed', async () => {
    const t = setup()
    const second = didKeySigner().did
    const { introduction } = answeredIntroduction(t.keyring.did)
    for (const id of [t.record.id, second])
      await t.store.put({ ...t.record, id, agentDid: id, chatDid: t.keyring.did, introduction } as never)
    const [first, next] = (await t.store.list()).map((r) => r.id)
    const get = t.store.get.bind(t.store)
    jest.spyOn(t.store, 'get').mockImplementation(async (id) => {
      if (id === first) throw new Error('storage')
      return get(id)
    })
    const open = jest.spyOn(AgentChatCarrier.prototype, 'open')
    await t.mounted.start()
    await flush()
    expect(open.mock.calls.map(([r]) => r.id)).toEqual([next])
  })

  it('one removed meanwhile does not keep the one after it closed', async () => {
    const t = setup()
    const { introduction } = answeredIntroduction(t.keyring.did)
    for (const id of [t.record.id, didKeySigner().did, didKeySigner().did])
      await t.store.put({ ...t.record, id, agentDid: id, chatDid: t.keyring.did, introduction } as never)
    const [, second, third] = (await t.store.list()).map((r) => r.id)
    let opened: () => void = () => undefined
    const open = jest
      .spyOn(AgentChatCarrier.prototype, 'open')
      .mockImplementationOnce(() => new Promise((resolve) => (opened = () => resolve('open'))))
    await t.mounted.start()
    await flush()
    await t.store.remove(second)
    opened()
    await flush()
    expect(open.mock.calls.map(([r]) => r.id).slice(1)).toEqual([third])
  })

  it('CONTROL: a stop while the first is opening opens no second', async () => {
    const t = setup()
    const second = didKeySigner().did
    const { introduction } = answeredIntroduction(t.keyring.did)
    await t.store.put({ ...t.record, chatDid: t.keyring.did, introduction } as never)
    await t.store.put({ ...t.record, id: second, agentDid: second, chatDid: t.keyring.did, introduction } as never)
    let opened: () => void = () => undefined
    const open = jest
      .spyOn(AgentChatCarrier.prototype, 'open')
      .mockImplementationOnce(() => new Promise((resolve) => (opened = () => resolve('open'))))
    await t.mounted.start()
    await flush()
    t.mounted.stop()
    opened()
    await flush()
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('CONTROL: one that cannot open does not stop the start, and a stop meanwhile opens no more', async () => {
    const t = setup()
    t.session.start.mockRejectedValueOnce(new Error('no mediator'))
    const { introduction } = answeredIntroduction(t.keyring.did)
    await t.store.put({ ...t.record, chatDid: t.keyring.did, introduction } as never)
    await expect(t.mounted.start()).resolves.toBeUndefined()
    await flush()
    const u = setup()
    await u.store.put({ ...u.record, chatDid: u.keyring.did, introduction } as never)
    const starting = u.mounted.start()
    u.mounted.stop()
    await starting
    await flush()
    expect(u.session.start).not.toHaveBeenCalled()
  })
})
