/**
 * Nothing is sent to an agent whose key changed (`keyChanged`), until the owner decides (Revoke, or connect again).
 *
 * Every send this phone makes to an agent, one per path: the owner's chat message, the room offer, the VDC grant, the
 * settings, Keyring's credential-removed line, the revoke notice, the introduction, and the repair that sends again.
 * Each runs through the real control, the real introduction and the real chat carrier; only the mediator session is a
 * fake, so the test sees exactly what would go on the wire.
 *
 * For each path: marked before the send, nothing goes; marked while the carrier signs in at the mediator (after the
 * last read of the record and before the send), nothing goes either; and, as the control, the same send to a record
 * that is not marked goes out as before.
 */
import { type Agent, DidKey, TypedArrayEncoder } from '@credo-ts/core'
import type { DidCommV2PlaintextMessage } from '@credo-ts/didcomm'
import { ed25519 } from '@noble/curves/ed25519.js'

import { memoryGenericRecords } from '../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import type { SettledSend, VtiMediatorEndpoints } from '../../trust-tasks/module/VtiMediatorTransport'
import { MEDIATOR_ACCOUNT_UPDATE } from '../../trust-tasks/module/walletMailbox'
import { AgentChatCarrier, type ChatMediatorSession, sendOutcomeName } from '../chat/carrier'
import { agentChatConnectionId } from '../chat/chatIdentity'
import { AgentControl, type AgentControlDeps } from '../chat/control'
import { ENVELOPE_TYPE } from '../chat/envelope'
import { MemorySeenIdStore } from '../chat/seenIds'
import { type AgentChatEvents, AgentChatService } from '../chat/useAgentChat'
import { ChatEventRecord } from '../../chat/records/ChatEventRecord'
import { revokeAgentConnection, type RevokeVta } from '../revoke'
import { AgentConnectionStore } from '../store'
import { agentRecord, answeredIntroduction, FIXTURE_NOW } from '../testing/fixtures'
import type { AgentConnection } from '../types'

const MEDIATOR = 'did:peer:2.owners-mediator'
const logger = { info: () => undefined, debug: () => undefined, warn: () => undefined, error: () => undefined }

const mediatorEndpoints: VtiMediatorEndpoints = {
  did: MEDIATOR,
  authEndpoint: 'https://mediator.example/mediator/v1',
  wsEndpoint: 'wss://mediator.example/mediator/v1/ws',
  publicJwk: { kty: 'OKP', crv: 'X25519', x: 'mediator' } as never,
  kid: `${MEDIATOR}#key-2`,
}

function didKey() {
  const secret = ed25519.utils.randomSecretKey()
  const did = `did:key:z${TypedArrayEncoder.toBase58(new Uint8Array([0xed, 0x01, ...ed25519.getPublicKey(secret)]))}`
  return { did, secret }
}

/** The phone: resolves any did:key locally and signs as whichever of `keys` was asked for last. */
function phoneAgent(keys: { did: string; secret: Uint8Array }[]): Agent {
  let signing = keys[0].secret
  return {
    dids: {
      resolveDidDocument: async (d: string) => DidKey.fromDid(d).didDocument,
      getCreatedDids: async ({ did }: { did: string }) => {
        const key = keys.find((k) => k.did === did)
        if (key) signing = key.secret
        return key ? [{ did }] : []
      },
    },
    dependencyManager: {
      resolve: () => ({
        sign: async ({ data }: { data: Uint8Array }) => ({ signature: ed25519.sign(data, signing) }),
      }),
    },
    genericRecords: memoryGenericRecords(),
    config: { logger },
  } as unknown as Agent
}

function memoryEvents(): AgentChatEvents {
  const byConnection = new Map<string, ChatEventRecord[]>()
  const put = async (record: ChatEventRecord) => {
    const kept = (byConnection.get(record.connectionId) ?? []).filter((e) => e.id !== record.id)
    byConnection.set(record.connectionId, [...kept, record])
  }
  return {
    snapshot: (id) => byConnection.get(id) ?? [],
    all: () => byConnection,
    subscribe: () => () => undefined,
    list: async (id) => [...(byConnection.get(id) ?? [])],
    save: put,
    update: put,
  }
}

/** What the reconcile writes when it finds the agent's entry under a key the phone never saw (revoke.ts). */
const NEW_KEY = 'did:key:z6MkNewKeyThePhoneNeverSaw'
const markChanged = (r: AgentConnection): AgentConnection => ({ ...r, agentDid: NEW_KEY, keyChanged: true })

async function setup(over: Partial<AgentConnection> = {}) {
  const administrator = didKey()
  const chat = didKey()
  const theAgent = didKey()
  const phone = phoneAgent([administrator, chat])
  const store = new AgentConnectionStore(phone)
  const record = agentRecord({
    id: theAgent.did,
    agentDid: theAgent.did,
    ...answeredIntroduction(chat.did),
    chatConnectionId: agentChatConnectionId(theAgent.did),
    vdcGrant: { type: ['VerifiableCredential'], id: 'urn:uuid:grant-1' },
    ...over,
  })
  await store.put(record)

  // The mediator session: what reaches `sendToSettled` is what goes on the wire to the agent.
  const wire: { peer: string; plaintext: DidCommV2PlaintextMessage }[] = []
  let whileSigningIn: (() => Promise<unknown>) | undefined
  let signInFails = false
  const session: ChatMediatorSession = {
    start: jest.fn(async () => {
      if (signInFails) {
        signInFails = false
        throw new Error('authenticate refused (401)')
      }
      const run = whileSigningIn
      whileSigningIn = undefined
      if (run) await run()
    }),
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
    sendToSettled: jest.fn(async (peer: string, plaintext: DidCommV2PlaintextMessage): Promise<SettledSend> => {
      wire.push({ peer, plaintext })
      return { id: 'urn:uuid:forward', settled: 'fenced' }
    }),
  }
  const kms = { createDidKey: async () => chat.did }
  const carrier = new AgentChatCarrier({
    agent: phone,
    store,
    kms,
    mediatorFor: async () => MEDIATOR,
    resolveMediator: async () => mediatorEndpoints,
    identityOf: async (_agent, did) => ({ did, kid: `${did}#x25519`, senderKey: {} as never }),
    makeSession: () => session,
    signForMediator: async (document) => ({ ...document, proof: { type: 'DataIntegrityProof' } }),
    now: () => FIXTURE_NOW,
  })
  const carried = jest.spyOn(carrier, 'send')
  const control = new AgentControl({
    agent: phone,
    store,
    kms,
    carrier: carrier as unknown as AgentControlDeps['carrier'],
    seen: new MemorySeenIdStore(),
    lines: { list: async () => [], save: async () => undefined },
    now: () => FIXTURE_NOW,
  })
  const service = new AgentChatService({
    control,
    store,
    events: memoryEvents(),
    vtaDid: record.vtaDid,
    now: () => FIXTURE_NOW,
    setTimer: () => 0,
    clearTimer: () => undefined,
  })
  const introduce = () =>
    control.sendIntroduction(record.id, {
      administratorDid: administrator.did,
      granterDid: async () => administrator.did,
      mediatorDid: async () => MEDIATOR,
    })
  return {
    store,
    record,
    id: record.id,
    carrier,
    carried,
    control,
    service,
    introduce,
    wire,
    session,
    /** Mark the record's key changed while the carrier signs in at the mediator: after the last read, before the send. */
    markWhileSigningIn: () => {
      whileSigningIn = () => store.update(record.id, markChanged)
    },
    failNextSignIn: () => {
      signInFails = true
    },
  }
}

type T = Awaited<ReturnType<typeof setup>>

const OFFER = { roomId: 'did:webvh:QmRoom:rooms.example', hostDid: 'did:webvh:QmHost:h.example', tier: 'open' }
const ITEM = { memoryId: 'keyring-memory-educat1on', itemKey: 'credential-1' }

/**
 * Each path: its send, the record it needs, and the answer it gives when the record is marked before the send. Marked
 * while the carrier signs in, every path that reaches the carrier is answered `keyChanged` (the chat: `notSent`).
 */
const PATHS: [
  name: string,
  send: (t: T) => Promise<unknown>,
  record: Partial<AgentConnection>,
  markedBefore: Record<string, unknown>,
  markedWhileSigningIn: Record<string, unknown>,
][] = [
  ["the owner's chat message", (t) => t.service.send(t.id, 'hello'), {}, { result: 'notSent' }, { result: 'notSent' }],
  [
    'the room offer',
    (t) => t.control.sendRoomOffer(t.id, OFFER),
    {},
    { result: 'notConfirmed' },
    { result: 'keyChanged' },
  ],
  ['the VDC grant', (t) => t.control.sendVdcGrant(t.id), {}, { result: 'notConfirmed' }, { result: 'keyChanged' }],
  [
    'the settings',
    (t) => t.control.sendSettings(t.id, { locale: 'en' }),
    {},
    { result: 'notConfirmed' },
    { result: 'keyChanged' },
  ],
  [
    "Keyring's credential-removed line",
    (t) => t.control.sendCredentialRemoved(t.id, 'A credential was removed from a memory.', ITEM),
    {},
    { result: 'notConfirmed' },
    { result: 'keyChanged' },
  ],
  [
    'the revoke notice',
    (t) => t.control.sendRevoked(t.id),
    { state: 'revoking' },
    { result: 'notPairingKey' },
    { result: 'keyChanged' },
  ],
  [
    'the introduction',
    (t) => t.introduce(),
    { introduction: undefined },
    { result: 'keyChanged' },
    { result: 'keyChanged' },
  ],
]

beforeEach(() => {
  jest.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
  jest.restoreAllMocks()
})

describe('nothing is sent to an agent whose key changed', () => {
  it.each(PATHS)('%s: marked before the send, nothing reaches the carrier', async (_name, send, over, before) => {
    const t = await setup({ ...over })
    await t.store.update(t.id, markChanged)
    expect(await send(t)).toMatchObject(before)
    expect(t.carried).not.toHaveBeenCalled()
    expect(t.wire).toEqual([])
  })

  it.each(PATHS)(
    '%s: marked while the carrier signs in, nothing goes on the wire',
    async (_name, send, over, _before, during) => {
      const t = await setup({ ...over })
      t.markWhileSigningIn()
      expect(await send(t)).toMatchObject(during)
      expect(t.session.start).toHaveBeenCalled()
      expect(t.wire).toEqual([])
    }
  )

  it.each(PATHS)('CONTROL: %s to a record not marked goes out as before', async (_name, send, over) => {
    const t = await setup({ ...over })
    expect(await send(t)).toMatchObject({ result: 'sent' })
    expect(t.wire).toHaveLength(1)
    expect(t.wire[0].peer).toBe(t.record.agentDid)
  })
})

describe('the carrier: the one place every send to an agent goes through', () => {
  it('a record marked changed, handed straight to the carrier, is answered keyChanged and nothing is sent', async () => {
    const t = await setup()
    const marked = (await t.store.update(t.id, markChanged))!
    const plaintext = { type: ENVELOPE_TYPE.chat, body: { text: 'x' } }
    expect(await t.carrier.send(marked, plaintext)).toEqual({ result: 'keyChanged' })
    expect(t.wire).toEqual([])
  })

  it('the stored record decides: a copy handed in from before the change is not sent either', async () => {
    const t = await setup()
    await t.store.update(t.id, markChanged)
    expect(await t.carrier.send(t.record, { type: ENVELOPE_TYPE.chat, body: { text: 'x' } })).toEqual({
      result: 'keyChanged',
    })
    expect(t.wire).toEqual([])
  })

  it('CONTROL: the same record not marked is sent, to its key', async () => {
    const t = await setup()
    expect(await t.carrier.send(t.record, { type: ENVELOPE_TYPE.chat, body: { text: 'x' } })).toMatchObject({
      result: 'sent',
    })
    expect(t.wire.map((w) => w.peer)).toEqual([t.record.agentDid])
  })

  it('the answer has its own name in the log line', () => {
    expect(sendOutcomeName({ result: 'keyChanged' })).toBe('keyChanged')
  })
})

describe('the repair sends nothing to an agent whose key changed', () => {
  it('a grant left unsent, then marked: the repair keeps it and sends nothing', async () => {
    const t = await setup()
    t.failNextSignIn()
    expect(await t.control.sendVdcGrant(t.id)).toMatchObject({ result: 'unreachable' })
    await t.store.update(t.id, markChanged)
    const outcome = await t.control.resendPending()
    expect(outcome.sent).toEqual([])
    expect(outcome.pending).toEqual([`${t.id} ${ENVELOPE_TYPE.vdcGrant}`])
    expect(t.wire).toEqual([])
  })

  it('a grant left unsent, marked while the repair signs in: nothing goes, and it stays unsent', async () => {
    const t = await setup()
    t.failNextSignIn()
    expect(await t.control.sendVdcGrant(t.id)).toMatchObject({ result: 'unreachable' })
    t.markWhileSigningIn()
    const outcome = await t.control.resendPending()
    expect(outcome.sent).toEqual([])
    expect(outcome.pending).toEqual([`${t.id} ${ENVELOPE_TYPE.vdcGrant}`])
    expect(t.wire).toEqual([])
    expect(await t.control.intentFor(t.id, ENVELOPE_TYPE.vdcGrant)).not.toHaveProperty('sentAt')
  })

  it('CONTROL: the same grant to a record not marked is sent by the repair', async () => {
    const t = await setup()
    t.failNextSignIn()
    expect(await t.control.sendVdcGrant(t.id)).toMatchObject({ result: 'unreachable' })
    expect((await t.control.resendPending()).sent).toEqual([`${t.id} ${ENVELOPE_TYPE.vdcGrant}`])
    expect(t.wire).toHaveLength(1)
  })
})

describe('Revoke of an agent whose key changed: the VTA call goes, the agent is told nothing', () => {
  /** A VTA holding one entry for the agent's device, under `subject`. */
  function fakeVta(subject: string) {
    const entries = new Set([subject])
    const revoked: string[] = []
    const vta = {
      findAgentEntries: async () => ({ complete: true, matches: [...entries].map((s) => ({ entry: { subject: s } })) }),
      revokeSubject: async (s: string) => {
        revoked.push(s)
        entries.delete(s)
      },
    } as unknown as RevokeVta
    return { vta, revoked }
  }

  it('marked before: the entry under the new key is revoked on the VTA, and no notice is sent', async () => {
    const t = await setup()
    await t.store.update(t.id, markChanged)
    const { vta, revoked } = fakeVta(NEW_KEY)
    expect(await revokeAgentConnection({ store: t.store, vta, tellAgent: t.control.tellAgent }, t.id)).toEqual({
      kind: 'revoked',
    })
    expect(revoked).toEqual([NEW_KEY])
    expect(t.wire).toEqual([])
    expect((await t.store.get(t.id))?.state).toBe('revoked')
  })

  it('marked while the notice signs in: the revoke ends, and no notice is sent', async () => {
    const t = await setup()
    const { vta, revoked } = fakeVta(t.record.agentDid)
    t.markWhileSigningIn()
    expect(await revokeAgentConnection({ store: t.store, vta, tellAgent: t.control.tellAgent }, t.id)).toEqual({
      kind: 'revoked',
    })
    expect(revoked).toEqual([t.record.agentDid])
    expect(t.wire).toEqual([])
  })

  it('CONTROL: an agent not marked is revoked on the VTA and told', async () => {
    const t = await setup()
    const { vta, revoked } = fakeVta(t.record.agentDid)
    expect(await revokeAgentConnection({ store: t.store, vta, tellAgent: t.control.tellAgent }, t.id)).toEqual({
      kind: 'revoked',
    })
    expect(revoked).toEqual([t.record.agentDid])
    expect(t.wire.map((w) => w.plaintext.type)).toEqual([ENVELOPE_TYPE.revoked])
  })
})
