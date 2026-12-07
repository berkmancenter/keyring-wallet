/**
 * The control messages and the acceptance (backlog 2, fb-C3; plan §3.4, §3.9, §7.9): each of the vectors' six types
 * goes through fb-C2's envelope, Keyring's four out and the agent's two in; the acceptance is checked with
 * `verifyVdcPair` and stored only on `ok`; the revoked message and the grant write their intent before the send; and
 * the heartbeat moves the liveness state.
 */
import { readFileSync } from 'fs'
import { join } from 'path'

import { taskDigestMultibase } from '@bifold/trust-tasks'
import { type Agent, type BaseEvent, DidKey, EventEmitter, InjectionSymbols, TypedArrayEncoder } from '@credo-ts/core'
import type { DidCommV2PlaintextMessage } from '@credo-ts/didcomm'
import { ed25519 } from '@noble/curves/ed25519.js'
import { filter, Subject } from 'rxjs'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { parseChatEvent } from '../../../chat/chatEvent'
import { chatEventsStore } from '../../../chat/chatEventsStore'
import { ChatEventRecord } from '../../../chat/records/ChatEventRecord'
import { setAgentConnectEnabled } from '../../agentConnectFlag'
import { setAgentRoomsEnabled } from '../../agentRoomsFlag'
import { setRoomReadsEnabled } from '../../roomReadsFlag'
import type { RevokeDeps } from '../../revoke'
import { AgentConnectionStore } from '../../store'
import {
  agentRecord,
  answeredIntroduction,
  FIXTURE_NOW,
  LONGEST_ROOM_NAME,
  NOT_DRAWABLE_ROOM_NAMES,
} from '../../testing/fixtures'
import type { AgentConnection } from '../../types'
import { buildVdcAcceptance, buildVdcGrant, type SignedVdc, vdcScopeFor } from '../../vdc'
import type { AgentChatHandler, AgentChatInbound, AgentChatPlaintext, CarrierResult } from '../carrier'
import {
  AgentControl,
  type AgentControlDeps,
  buildRoomOffer,
  connectionState,
  type ControlReceipt,
  KEYRING_LINE_TAG,
  type KeyringLineEvents,
  LIVENESS_WINDOW_MS,
  type LiveAgentConnection,
  type RoomOffer,
  settingsLocaleOf,
  VDC_ACCEPTANCE_TYPE,
} from '../control'
import {
  buildEnvelope,
  ENVELOPE_TYPE,
  envelopeBaseType,
  type EnvelopeType,
  signEnvelope,
  type SignedEnvelope,
  verifyEnvelope,
} from '../envelope'
import { isDrawableName } from '../mentionReport'
import { MemoryRoomReadLogStore } from '../../rooms/roomReadLog'
import { parseProfileRead } from '../../../rooms/real/wire'
import { MemorySeenIdStore } from '../seenIds'
import { sendStoredGrant } from '../../grantSend'

const logger = { info: () => undefined, debug: () => undefined, warn: () => undefined, error: () => undefined }
const MINUTE = 60 * 1000

/** An agent that resolves any did:key locally and signs with one Ed25519 key (as fb-C2's tests). */
function didKeySigner() {
  const secret = ed25519.utils.randomSecretKey()
  const publicKey = ed25519.getPublicKey(secret)
  const did = `did:key:z${TypedArrayEncoder.toBase58(new Uint8Array([0xed, 0x01, ...publicKey]))}`
  const agent = {
    dids: {
      resolveDidDocument: async (d: string) => DidKey.fromDid(d).didDocument,
      getCreatedDids: async () => [],
    },
    dependencyManager: {
      resolve: () => ({
        sign: async ({ data }: { data: Uint8Array }) => ({ signature: ed25519.sign(data, secret) }),
      }),
    },
  }
  return { did, agent }
}

/** A VDC proof the test's verifier reads: who signed it. */
const signedBy = <T extends object>(vc: T, by: string) => ({ ...vc, proof: { by } }) as unknown as SignedVdc
const verifyVdc = async (credential: Record<string, unknown>, controller: string) =>
  (credential.proof as { by?: string } | undefined)?.by === controller

function setup(overrides: Partial<AgentControlDeps> = {}) {
  const keyring = didKeySigner()
  const theAgent = didKeySigner()
  const agent = { ...keyring.agent, genericRecords: memoryGenericRecords(), config: { logger } } as unknown as Agent
  const store = new AgentConnectionStore(agent)
  const sent: { record: AgentConnection; plaintext: AgentChatPlaintext }[] = []
  const handlers = new Set<AgentChatHandler>()
  let answer: (plaintext: AgentChatPlaintext) => Promise<CarrierResult> = async (plaintext) => ({
    result: 'sent',
    id: plaintext.id!,
    settled: 'fenced',
  })
  const carrier = {
    send: jest.fn(async (record: AgentConnection, plaintext: AgentChatPlaintext) => {
      sent.push({ record, plaintext })
      return answer(plaintext)
    }),
    onMessage: jest.fn((handler: AgentChatHandler) => {
      handlers.add(handler)
      return () => handlers.delete(handler)
    }),
  }
  let now = FIXTURE_NOW
  const seen = new MemorySeenIdStore()
  const deps: AgentControlDeps = {
    agent,
    store,
    kms: { createDidKey: jest.fn(async () => keyring.did) },
    carrier: carrier as unknown as AgentControlDeps['carrier'],
    seen,
    verifyVdc,
    now: () => now,
    ...overrides,
  }
  const control = new AgentControl(deps)
  const record = agentRecord({ id: theAgent.did, agentDid: theAgent.did })

  /** The agent's side: verify what Keyring sent, as the plugin does. */
  const agentReads = (plaintext: AgentChatPlaintext, agentSeen = new MemorySeenIdStore()) =>
    verifyEnvelope(theAgent.agent as never, plaintext.body, {
      receiver: theAgent.did,
      issuer: keyring.did,
      seen: agentSeen,
      now: new Date(now),
    })

  /** The agent sends Keyring a document of `type`, signed by `signer` (the agent's own key by default). */
  const fromAgent = async (
    type: EnvelopeType,
    payload: Record<string, unknown>,
    options: { at?: number; signer?: ReturnType<typeof didKeySigner>; id?: string } = {}
  ): Promise<AgentChatInbound> => {
    const signer = options.signer ?? theAgent
    const unsigned = buildEnvelope({
      type,
      recipient: keyring.did,
      payload,
      id: options.id,
      now: new Date(options.at ?? now),
    })
    const envelope = await signEnvelope(signer.agent as never, unsigned, signer.did)
    const stored = await store.get(record.id)
    return {
      chatDid: keyring.did,
      record: stored,
      plaintext: { id: envelope.id, type: envelope.type, body: envelope } as unknown as DidCommV2PlaintextMessage,
    }
  }

  return {
    control,
    store,
    sent,
    carrier,
    handlers,
    seen,
    record,
    keyring,
    theAgent,
    agentReads,
    fromAgent,
    deps,
    advance: (ms: number) => {
      now += ms
    },
    now: () => now,
    answerWith: (next: typeof answer) => {
      answer = next
    },
  }
}

/** Keyring's own lines, kept in memory: what `AgentControl` keeps in the agent's chat (`deps.lines`). */
function fakeLines() {
  const saved: ChatEventRecord[] = []
  let fail = false
  const lines: KeyringLineEvents = {
    list: async (connectionId) => saved.filter((e) => e.connectionId === connectionId),
    save: async (record) => {
      if (fail) throw new Error('storage failed')
      saved.push(record)
    },
  }
  return {
    lines,
    saved,
    failSave: (on: boolean) => {
      fail = on
    },
  }
}

/** A connected record with a chat identity and a grant from its persona. */
async function connectedWithGrant(t: ReturnType<typeof setup>, overrides: Partial<AgentConnection> = {}) {
  // The introduction answered for this chat identity: sends go only to a key that has (confirmedKey).
  const base = {
    ...t.record,
    ...answeredIntroduction(t.keyring.did),
    chatConnectionId: `agent-chat:${t.record.id}`,
    ...overrides,
  }
  const grant = signedBy(
    buildVdcGrant({
      personaDid: base.ownerPersonaDid,
      agentDid: base.agentDid,
      scope: vdcScopeFor({ memory: true, roomAdded: false }),
      now: t.now(),
      entryExpiresAt: base.expiresAt,
    }),
    base.ownerPersonaDid
  )
  const record: AgentConnection = { ...base, vdcGrant: grant as unknown as Record<string, unknown> }
  await t.store.put(record)
  return { record, grant }
}

const body = (plaintext: AgentChatPlaintext) => plaintext.body as unknown as SignedEnvelope

describe("Keyring's four types round-trip through the envelope", () => {
  it('settings: answersOthers and the handle, signed by chatDid to agentDid, and the agent accepts it', async () => {
    const t = setup()
    await connectedWithGrant(t, { answersOthers: true })
    const result = await t.control.sendSettings(t.record.id, { locale: 'en' })
    expect(result).toMatchObject({ result: 'sent' })
    const [{ plaintext }] = t.sent
    expect(plaintext.type).toBe(ENVELOPE_TYPE.settings)
    expect(plaintext.id).toBe(body(plaintext).id)
    const check = await t.agentReads(plaintext)
    expect(check.result).toBe('ok')
    expect(body(plaintext).payload).toEqual({
      version: '1.0',
      answersOthers: true,
      handle: t.record.handle,
      locale: 'en',
      memories: ['keyring-memory-educat1on', 'keyring-memory-hea1thcar'],
    })
  })

  it('settings: an agent with its own memory names it as defaultMemory, whatever else it may use (12-05)', async () => {
    const t = setup()
    await connectedWithGrant(t, { memoryContexts: ['keyring-memory-aaaaaaaaaa', 'keyring-agent-bbbbbbbbbb'] })
    await t.control.sendSettings(t.record.id, { locale: 'en' })
    const [{ plaintext }] = t.sent
    expect((await t.agentReads(plaintext)).result).toBe('ok')
    expect(body(plaintext).payload).toMatchObject({ defaultMemory: 'keyring-agent-bbbbbbbbbb' })
  })

  it('settings: memories lists every memory the record holds, its own and any granted later, in order', async () => {
    const t = setup()
    await connectedWithGrant(t, { memoryContexts: ['keyring-agent-bbbbbbbbbb', 'keyring-memory-aaaaaaaaaa'] })
    await t.control.sendSettings(t.record.id, { locale: 'en' })
    const [{ plaintext }] = t.sent
    expect((await t.agentReads(plaintext)).result).toBe('ok')
    expect(body(plaintext).payload).toMatchObject({
      memories: ['keyring-agent-bbbbbbbbbb', 'keyring-memory-aaaaaaaaaa'],
    })
  })

  it('settings, CONTROL: a room persona context on the entry is never in memories, nor the persona or VTA context', async () => {
    const t = setup()
    const room = {
      roomId: 'did:webvh:QmRoom:rooms.example',
      hostDid: 'did:webvh:QmHost:h.example',
      name: 'Book club',
      tier: 'open' as const,
      addedAt: '2026-12-05T08:00:00.000Z',
      personaDid: 'did:webvh:QmAda:ada.example',
      // A persona's context can be whatever the VTA lists first, so it is excluded by name, not only by its form.
      personaContext: 'did-git-sign',
    }
    await connectedWithGrant(t, {
      rooms: [room],
      contexts: ['keyring-memory-aaaaaaaaaa', 'did-git-sign', 'keyring'],
      // Contexts that must never reach the plugin's recall, even were they on the record's memories.
      memoryContexts: ['keyring-memory-aaaaaaaaaa', 'did-git-sign', 'keyring', 'keyring/child', 'vta'],
    })
    await t.control.sendSettings(t.record.id, { locale: 'en' })
    const [{ plaintext }] = t.sent
    expect(body(plaintext).payload).toMatchObject({ memories: ['keyring-memory-aaaaaaaaaa'] })
  })

  it('settings, CONTROL: an agent with no memory gets an empty list, so the plugin recalls nothing it was not given', async () => {
    const t = setup()
    await connectedWithGrant(t, { memoryContexts: [] })
    await t.control.sendSettings(t.record.id, { locale: 'en' })
    const [{ plaintext }] = t.sent
    expect(body(plaintext).payload).toMatchObject({ memories: [] })
  })

  it('settings, control: an agent with no memory of its own (paired before) gets no defaultMemory', async () => {
    const t = setup()
    await connectedWithGrant(t, { memoryContexts: ['keyring-memory-aaaaaaaaaa'] })
    await t.control.sendSettings(t.record.id, { locale: 'en' })
    const [{ plaintext }] = t.sent
    expect(Object.keys(body(plaintext).payload)).not.toContain('defaultMemory')
  })

  it('room offer: the offer as given (P1, no caller yet)', async () => {
    const t = setup()
    await connectedWithGrant(t)
    const offer = {
      roomId: 'did:webvh:QmRoom:rooms.example',
      hostDid: 'did:webvh:QmHost:h.example',
      tier: 'attributed',
    }
    expect(await t.control.sendRoomOffer(t.record.id, offer)).toMatchObject({ result: 'sent' })
    const [{ plaintext }] = t.sent
    expect((await t.agentReads(plaintext)).result).toBe('ok')
    expect(body(plaintext)).toMatchObject({
      type: 'keyring/agent/room-offer/1.2',
      payload: { ...offer, version: '1.2' },
    })
    expect(body(plaintext).payload).not.toHaveProperty('roomName')
  })

  describe('room offer 1.4 and heartbeat 1.2 (room reads R5)', () => {
    const grantOffer = {
      roomId: 'did:webvh:QmRoom:rooms.example',
      hostDid: 'did:webvh:QmHost:h.example',
      tier: 'open',
      // The members only; the switch builds a real grant (`roomReadSwitch.test.ts`).
      readGrant: { grantId: 'g' } as unknown as NonNullable<RoomOffer['readGrant']>,
      recentPosts: true as const,
      optedOut: ['did:example:member'],
      offerNoticeAt: '2026-11-26T12:00:03Z',
    }
    const on = () => {
      setAgentConnectEnabled(true)
      setAgentRoomsEnabled(true)
      setRoomReadsEnabled(true)
    }
    afterEach(() => {
      setRoomReadsEnabled(false)
      setAgentRoomsEnabled(false)
      setAgentConnectEnabled(false)
    })

    it('with the room reads switch off, an offer carrying a grant goes at 1.2 with none of it', async () => {
      const t = setup()
      await connectedWithGrant(t)
      await t.control.sendRoomOffer(t.record.id, grantOffer)
      const [{ plaintext }] = t.sent
      expect(body(plaintext).type).toBe('keyring/agent/room-offer/1.2')
      const payload = body(plaintext).payload
      expect(payload).not.toHaveProperty('readGrant')
      expect(payload).not.toHaveProperty('recentPosts')
      expect(payload).not.toHaveProperty('optedOut')
      expect(payload).not.toHaveProperty('offerNoticeAt')
    })

    it('with it on, the offer goes at 1.4 with the grant', async () => {
      on()
      const t = setup()
      await connectedWithGrant(t)
      await t.control.sendRoomOffer(t.record.id, grantOffer)
      const [{ plaintext }] = t.sent
      expect(body(plaintext)).toMatchObject({
        type: 'keyring/agent/room-offer/1.4',
        payload: {
          readGrant: { grantId: 'g' },
          recentPosts: true,
          optedOut: ['did:example:member'],
          offerNoticeAt: '2026-11-26T12:00:03Z',
          version: '1.4',
        },
      })
    })

    it("stores a 1.2 heartbeat's capabilities only with the switch on", async () => {
      const t = setup()
      await connectedWithGrant(t)
      const beat = { at: 'x', capabilities: ['roomReadGrant/1'], host: { product: 'P' } }
      await t.control.receive(await t.fromAgent(ENVELOPE_TYPE.heartbeat12, beat))
      expect((await t.store.get(t.record.id))?.announces).toBeUndefined()
      on()
      t.advance(1000)
      await t.control.receive(await t.fromAgent(ENVELOPE_TYPE.heartbeat12, beat))
      const stored = (await t.store.get(t.record.id)) as LiveAgentConnection
      expect(stored.announces).toEqual(['roomReadGrant/1'])
      expect(stored.hostClaim).toEqual({ product: 'P' })
    })

    // R6 "Posts it was shown here": the plugin's room-read-report/1.0 (`room_read_log.rs`), kept with the switch on.
    const REPORT = {
      entries: [
        {
          roomId: 'room-1',
          shownAt: '2026-11-26T12:00:00Z',
          grantId: 'g',
          mentionKey: 'm1',
          records: [{ key: 'k1', version: 1, author: 'did:example:member' }],
        },
      ],
    }

    it('keeps a room read report only with the switch on, once per envelope', async () => {
      const roomReads = new MemoryRoomReadLogStore()
      const t = setup({ roomReads })
      await connectedWithGrant(t)
      const off = await t.control.receive(await t.fromAgent(ENVELOPE_TYPE.roomReadReport, REPORT))
      expect(off.result).toBe('notForKeyring')
      expect(await roomReads.list(t.record.id, 'room-1')).toEqual([])
      on()
      t.advance(1000)
      const inbound = await t.fromAgent(ENVELOPE_TYPE.roomReadReport, REPORT, {
        id: 'urn:uuid:3f1c2a4e-1b2c-4d5e-8f90-123456789abc',
      })
      expect((await t.control.receive(inbound)).result).toBe('roomReadReport')
      // The same batch again (a stop before the plugin's cursor moved): the same envelope id, kept once.
      expect((await t.control.receive(inbound)).result).toBe('refused')
      expect(await roomReads.list(t.record.id, 'room-1')).toEqual([
        { key: 'k1', version: 1, author: 'did:example:member', shownAt: '2026-11-26T12:00:00Z', mentionKey: 'm1' },
      ])
    })

    it('refuses a malformed room read report and keeps nothing', async () => {
      const roomReads = new MemoryRoomReadLogStore()
      const t = setup({ roomReads })
      await connectedWithGrant(t)
      on()
      const receipt = await t.control.receive(await t.fromAgent(ENVELOPE_TYPE.roomReadReport, { entries: [] }))
      expect(receipt).toMatchObject({ result: 'roomReadReportRefused', reason: 'entries' })
      expect(await roomReads.list(t.record.id, 'room-1')).toEqual([])
    })
  })

  it("room offer 1.2: the room profile's recordMembers go with the offer, and the agent accepts it", async () => {
    const t = setup()
    await connectedWithGrant(t)
    const offer = {
      roomId: 'did:webvh:QmRoom:rooms.example',
      hostDid: 'did:webvh:QmHost:h.example',
      tier: 'open',
      recordMembers: ['kind', 'memberProfile'],
    }
    expect(await t.control.sendRoomOffer(t.record.id, offer)).toMatchObject({ result: 'sent' })
    const [{ plaintext }] = t.sent
    expect((await t.agentReads(plaintext)).result).toBe('ok')
    expect(body(plaintext)).toMatchObject({
      type: 'keyring/agent/room-offer/1.2',
      payload: { ...offer, version: '1.2' },
    })
  })

  it('room offer 1.1: an offer from a room with a name carries it as roomName, and the agent accepts it', async () => {
    const t = setup()
    await connectedWithGrant(t)
    const offer = {
      roomId: 'did:webvh:QmRoom:rooms.example',
      hostDid: 'did:webvh:QmHost:h.example',
      tier: 'attributed',
      roomName: 'Book club',
    }
    expect(await t.control.sendRoomOffer(t.record.id, offer)).toMatchObject({ result: 'sent' })
    const [{ plaintext }] = t.sent
    expect((await t.agentReads(plaintext)).result).toBe('ok')
    expect(body(plaintext)).toMatchObject({
      type: 'keyring/agent/room-offer/1.2',
      payload: { ...offer, version: '1.2' },
    })
  })

  it.each([
    ['absent', undefined],
    ['empty', ''],
    ['only white space', '  '],
  ])('CONTROL, room offer 1.1: a room name %s gives no roomName key, never an empty string', async (_what, name) => {
    const t = setup()
    await connectedWithGrant(t)
    const offer = { roomId: 'did:webvh:QmRoom:rooms.example', hostDid: 'did:webvh:QmHost:h.example', tier: 'open' }
    expect(await t.control.sendRoomOffer(t.record.id, { ...offer, roomName: name })).toMatchObject({ result: 'sent' })
    const [{ plaintext }] = t.sent
    expect((await t.agentReads(plaintext)).result).toBe('ok')
    expect(body(plaintext).payload).toEqual({ ...offer, version: '1.2' })
    expect(body(plaintext).payload).not.toHaveProperty('roomName')
  })

  it.each(NOT_DRAWABLE_ROOM_NAMES)(
    'CONTROL, room offer 1.1: a room name with %s is not a name by the mention report, so no roomName key',
    async (_what, name) => {
      const t = setup()
      await connectedWithGrant(t)
      const offer = { roomId: 'did:webvh:QmRoom:rooms.example', hostDid: 'did:webvh:QmHost:h.example', tier: 'open' }
      expect(await t.control.sendRoomOffer(t.record.id, { ...offer, roomName: name })).toMatchObject({ result: 'sent' })
      const [{ plaintext }] = t.sent
      expect((await t.agentReads(plaintext)).result).toBe('ok')
      expect(body(plaintext).payload).toEqual({ ...offer, version: '1.2' })
    }
  )

  it('room offer 1.1: a room name of 200 code points is a name by the mention report, sent unchanged', async () => {
    const t = setup()
    await connectedWithGrant(t)
    const offer = { roomId: 'did:webvh:QmRoom:rooms.example', hostDid: 'did:webvh:QmHost:h.example', tier: 'open' }
    expect(await t.control.sendRoomOffer(t.record.id, { ...offer, roomName: LONGEST_ROOM_NAME })).toMatchObject({
      result: 'sent',
    })
    const [{ plaintext }] = t.sent
    expect((await t.agentReads(plaintext)).result).toBe('ok')
    expect(body(plaintext).payload).toEqual({ ...offer, version: '1.2', roomName: LONGEST_ROOM_NAME })
  })

  it('revoked: revokedAt, and the agent accepts it', async () => {
    const t = setup()
    await connectedWithGrant(t, { state: 'revoking' })
    await t.control.tellAgent({ id: t.record.id })
    const [{ plaintext }] = t.sent
    expect((await t.agentReads(plaintext)).result).toBe('ok')
    expect(body(plaintext)).toMatchObject({
      type: ENVELOPE_TYPE.revoked,
      payload: { revokedAt: new Date(FIXTURE_NOW).toISOString() },
    })
  })

  describe('the revoke notice goes only to the key the pairing confirmed (the record id)', () => {
    it('under that key: sent to it', async () => {
      const t = setup()
      await connectedWithGrant(t, { state: 'revoking' })
      expect(await t.control.sendRevoked(t.record.id)).toMatchObject({ result: 'sent' })
      expect(t.sent).toHaveLength(1)
      expect(body(t.sent[0].plaintext).recipient).toBe(t.record.id)
    })

    it.each([
      ['marked changed', { keyChanged: true }],
      ['under another key', { agentDid: 'did:key:z6MkAnotherAgentKey' }],
    ])('%s: not sent, to either key, and no intent is written', async (_what, over) => {
      const t = setup()
      await connectedWithGrant(t, { state: 'revoking', ...over })
      expect(await t.control.sendRevoked(t.record.id)).toEqual({ result: 'notPairingKey' })
      expect(t.sent).toHaveLength(0)
      expect(await t.control.intentFor(t.record.id, ENVELOPE_TYPE.revoked)).toBeUndefined()
    })

    it('is sent only under the pairing key: otherwise not sent, and the repair drops it', async () => {
      const t = setup()
      const { record } = await connectedWithGrant(t, { state: 'revoking' })
      // At the send, this record is under another key.
      const get = t.store.get.bind(t.store)
      let reads = 0
      jest.spyOn(t.store, 'get').mockImplementation(async (id: string) => {
        const found = await get(id)
        return ++reads === 1 || !found ? found : { ...found, keyChanged: true }
      })
      expect(await t.control.sendRevoked(record.id)).toEqual({ result: 'notConfirmed' })
      expect(t.sent).toHaveLength(0)
      expect((await t.control.resendPending()).dropped).toEqual([`${record.id} ${ENVELOPE_TYPE.revoked}`])
      expect(t.sent).toHaveLength(0)
    })

    it('an intent written before the key changed is dropped by the repair, unsent', async () => {
      const t = setup()
      await connectedWithGrant(t, { state: 'revoking' })
      t.answerWith(async () => ({ result: 'unreachable', reason: 'transport' }))
      await t.control.sendRevoked(t.record.id)
      expect(await t.control.intentFor(t.record.id, ENVELOPE_TYPE.revoked)).toBeDefined()
      await t.store.update(t.record.id, (r) => ({ ...r, keyChanged: true }))
      const sentBefore = t.sent.length
      expect((await t.control.resendPending()).dropped).toEqual([`${t.record.id} ${ENVELOPE_TYPE.revoked}`])
      expect(t.sent).toHaveLength(sentBefore)
      expect(await t.control.intentFor(t.record.id, ENVELOPE_TYPE.revoked)).toBeUndefined()
    })
  })

  it('the grant: the stored vdcGrant, and the agent accepts it', async () => {
    const t = setup()
    const { grant } = await connectedWithGrant(t)
    expect(await t.control.sendVdcGrant(t.record.id)).toMatchObject({ result: 'sent' })
    const [{ plaintext }] = t.sent
    expect((await t.agentReads(plaintext)).result).toBe('ok')
    expect(body(plaintext)).toMatchObject({ type: ENVELOPE_TYPE.vdcGrant, payload: { vdc: grant } })
  })

  it('makes the chat identity when the record has none, and signs with it', async () => {
    const t = setup()
    // The introduction answered for the identity the control makes: no chatDid on the record yet.
    const { introduction } = answeredIntroduction(t.keyring.did)
    await t.store.put({ ...t.record, introduction } as AgentConnection)
    await t.control.sendSettings(t.record.id)
    expect(t.deps.kms.createDidKey).toHaveBeenCalledTimes(1)
    expect((await t.store.get(t.record.id))?.chatDid).toBe(t.keyring.did)
    expect(body(t.sent[0].plaintext).issuer).toBe(t.keyring.did)
  })

  it('tellAgent fits revokeAgentConnection’s deps', () => {
    const t = setup()
    const deps: RevokeDeps = { store: t.store as never, vta: {} as never, tellAgent: t.control.tellAgent }
    expect(deps.tellAgent).toBe(t.control.tellAgent)
  })
})

/**
 * The plugin's `settings-memories.json` (plugin #117), copied unchanged into `vectors/`: what the plugin keeps of the
 * settings' `memories` and `defaultMemory`, case by case, and the slot a save goes to. Its reading is written out here
 * from the vector's own description and must give every case's `expect`, so a change of rule on the plugin's side fails
 * this file when the vector is copied again. Then each payload Keyring's sender writes is read that way: the plugin
 * keeps exactly the memories Keyring sent and the default it named, and saves go to the agent's own memory.
 */
type SettingsMemoriesCase = {
  name: string
  payload: Record<string, unknown>
  expect: { defaultMemory: string | null; memories: string[] | null; defaultSlot: string }
}
const SETTINGS_MEMORIES: { version: number; own: string; bound: string[]; cases: SettingsMemoriesCase[] } = JSON.parse(
  readFileSync(join(__dirname, '..', '..', 'vectors', 'settings-memories.json'), 'utf8')
)

/** The plugin's reading, from the vector's description: trimmed, blanks and non-strings left out, sorted, each once. */
const pluginKeeps = (payload: Record<string, unknown>, bound: readonly string[], own: string) => {
  const d = typeof payload.defaultMemory === 'string' ? payload.defaultMemory.trim() : ''
  const defaultMemory = d === '' ? null : d
  const memories = Array.isArray(payload.memories)
    ? [
        ...new Set(
          payload.memories.filter((m): m is string => typeof m === 'string' && m.trim() !== '').map((m) => m.trim())
        ),
      ].sort()
    : null
  const defaultSlot = defaultMemory !== null && bound.includes(defaultMemory) ? defaultMemory : own
  return { defaultMemory, memories, defaultSlot }
}

describe("settings against the plugin's settings-memories vector (plugin #117)", () => {
  it('the vector is version 1, with its ten cases', () => {
    expect(SETTINGS_MEMORIES.version).toBe(1)
    expect(SETTINGS_MEMORIES.cases).toHaveLength(10)
  })

  it.each(SETTINGS_MEMORIES.cases.map((c) => [c.name, c] as const))(
    'the reading here gives the vector: %s',
    (_name, c) => {
      expect(pluginKeeps(c.payload, SETTINGS_MEMORIES.bound, SETTINGS_MEMORIES.own)).toEqual(c.expect)
    }
  )

  /** What the plugin keeps of what Keyring sends for `memoryContexts`; the VTA binds every memory the record holds. */
  const keyringSends = async (memoryContexts: string[]) => {
    const t = setup()
    await connectedWithGrant(t, { memoryContexts })
    await t.control.sendSettings(t.record.id, { locale: 'en' })
    const [{ plaintext }] = t.sent
    expect((await t.agentReads(plaintext)).result).toBe('ok')
    const payload = body(plaintext).payload as Record<string, unknown>
    return { payload, kept: pluginKeeps(payload, memoryContexts, SETTINGS_MEMORIES.own) }
  }

  it('an agent with its own memory and a granted one: both kept, the own one is the default and the save slot', async () => {
    const own = 'keyring-agent-bbbbbbbbbb'
    const { payload, kept } = await keyringSends(['keyring-memory-aaaaaaaaaa', own])
    expect(kept).toEqual({
      defaultMemory: own,
      memories: ['keyring-agent-bbbbbbbbbb', 'keyring-memory-aaaaaaaaaa'],
      defaultSlot: own,
    })
    // Nothing Keyring sent is dropped or changed by the plugin's reading, only its order.
    expect(kept.memories).toEqual([...(payload.memories as string[])].sort())
  })

  it('an agent with no memory of its own (paired before): no default, the memories kept, saves by the plugin rule', async () => {
    const { payload, kept } = await keyringSends(['keyring-memory-aaaaaaaaaa'])
    expect(payload).not.toHaveProperty('defaultMemory')
    expect(kept).toEqual({
      defaultMemory: null,
      memories: ['keyring-memory-aaaaaaaaaa'],
      defaultSlot: SETTINGS_MEMORIES.own,
    })
  })

  it('an agent with no memory: the empty list is said, so the plugin adds none (the vector\'s "empty list is said")', async () => {
    const { kept } = await keyringSends([])
    expect(kept).toEqual({ defaultMemory: null, memories: [], defaultSlot: SETTINGS_MEMORIES.own })
  })

  it('CONTROL: Keyring never sends a form the plugin has to repair: no blank, non-string, repeated or unlisted value', async () => {
    for (const contexts of [
      ['keyring-memory-aaaaaaaaaa', 'keyring-agent-bbbbbbbbbb'],
      ['keyring-agent-bbbbbbbbbb'],
      ['keyring-memory-aaaaaaaaaa'],
      [],
    ]) {
      const { payload } = await keyringSends(contexts)
      // `memories` is always said, as a list of distinct, trimmed, non-blank ids.
      expect(Array.isArray(payload.memories)).toBe(true)
      const memories = payload.memories as unknown[]
      expect(memories.every((m) => typeof m === 'string' && m !== '' && m === m.trim())).toBe(true)
      expect(new Set(memories).size).toBe(memories.length)
      // `defaultMemory` is absent, or one of those ids.
      if ('defaultMemory' in payload) expect(memories).toContain(payload.defaultMemory)
    }
  })
})

/**
 * The plugin's `room-offer-1.2.json` (plugin #122), copied unchanged into `vectors/`: the listing the plugin keeps of a
 * room offer's `recordMembers`, case by case, and that it reads it only from the paired Keyring chat. Its reading is
 * written out here from the vector's note and cases and must give every case's `expect`, so a change of rule on the
 * plugin's side fails this file when the vector is copied again. Then each offer Keyring builds (`buildRoomOffer`) and
 * sends in its envelope is read that way.
 */
type RoomOfferCase = {
  name: string
  from: 'owner' | 'other'
  recordMembers?: unknown
  expect: { recordMembers: string[] | null }
  why?: string
}
const ROOM_OFFER_12: {
  chatDid: string
  otherDid: string
  base: Record<string, unknown> & { roomId: string; hostDid: string; tier: string; roomName: string }
  cases: RoomOfferCase[]
} = JSON.parse(readFileSync(join(__dirname, '..', '..', 'vectors', 'room-offer-1.2.json'), 'utf8'))

/** The most entries a listing may hold, and the most UTF-8 bytes in one entry, by the vector's cases. */
const LISTING_MAX_ENTRIES = 64
const LISTING_ENTRY_MAX_BYTES = 64

/**
 * The plugin's reading, from the vector: only the paired Keyring chat's offer is read; no `recordMembers` is no listing
 * (null: the agent asks its VTA); a list of strings is trimmed, sorted and de-duplicated; anything else (not a list, more
 * than 64 entries, an entry that is not a string, empty, blank or over 64 bytes) voids the whole listing.
 */
const pluginKeepsListing = (payload: Record<string, unknown>, from: 'owner' | 'other'): string[] | null => {
  if (from !== 'owner' || !('recordMembers' in payload)) return null
  const listed = payload.recordMembers
  if (!Array.isArray(listed) || listed.length > LISTING_MAX_ENTRIES) return null
  const kept: string[] = []
  for (const entry of listed) {
    if (typeof entry !== 'string') return null
    const trimmed = entry.trim()
    if (trimmed === '' || Buffer.byteLength(trimmed, 'utf8') > LISTING_ENTRY_MAX_BYTES) return null
    kept.push(trimmed)
  }
  return [...new Set(kept)].sort()
}

/** The case's offer, as the plugin applies it: `base` plus `recordMembers`, when the case has one. */
const offerOf = (c: RoomOfferCase): Record<string, unknown> => ({
  ...ROOM_OFFER_12.base,
  ...('recordMembers' in c ? { recordMembers: c.recordMembers } : {}),
})

/** A case's listing is one Keyring's reader can give `buildRoomOffer`: absent, or a list of strings. */
const keyringCanGive = (c: RoomOfferCase): c is RoomOfferCase & { recordMembers?: string[] } =>
  !('recordMembers' in c) ||
  (Array.isArray(c.recordMembers) && c.recordMembers.every((m: unknown) => typeof m === 'string'))

describe("the room offer against the plugin's room-offer-1.2 vector (plugin #122)", () => {
  it('the vector holds its fifteen cases, one from a sender that is not the paired chat', () => {
    expect(ROOM_OFFER_12.cases).toHaveLength(15)
    expect(ROOM_OFFER_12.cases.filter((c) => c.from === 'other')).toHaveLength(1)
    expect(ROOM_OFFER_12.base.version).toBe('1.2')
    expect(ROOM_OFFER_12.chatDid).not.toBe(ROOM_OFFER_12.otherDid)
  })

  it.each(ROOM_OFFER_12.cases.map((c) => [c.name, c] as const))('the reading here gives the vector: %s', (_name, c) => {
    expect(pluginKeepsListing(offerOf(c), c.from)).toEqual(c.expect.recordMembers)
  })

  /** Keyring builds the offer for the case's room and listing, sends it, and the agent reads it as the plugin does. */
  const keyringSends = async (recordMembers?: readonly string[]) => {
    const t = setup()
    const { record } = await connectedWithGrant(t)
    const { roomId, hostDid, tier, roomName } = ROOM_OFFER_12.base
    const offer = buildRoomOffer(record, { roomId, hostDid, tier, name: roomName, recordMembers })
    expect(await t.control.sendRoomOffer(t.record.id, offer)).toMatchObject({ result: 'sent' })
    const [{ plaintext }] = t.sent
    expect((await t.agentReads(plaintext)).result).toBe('ok')
    const sent = body(plaintext)
    return { t, sent, payload: sent.payload as Record<string, unknown> }
  }

  it('with no listing: no recordMembers key, so the plugin keeps none and its agent asks its VTA', async () => {
    const { sent, payload } = await keyringSends(undefined)
    expect(sent.type).toBe(ENVELOPE_TYPE.roomOffer)
    expect(payload).toMatchObject({ version: '1.2', roomName: ROOM_OFFER_12.base.roomName })
    expect(payload).not.toHaveProperty('recordMembers')
    expect(pluginKeepsListing(payload, 'owner')).toBeNull()
  })

  it.each(
    ROOM_OFFER_12.cases
      .filter((c) => c.from === 'owner')
      .filter(keyringCanGive)
      .map((c) => [c.name, c] as const)
  )('with a listing Keyring can give, sent as given, the plugin keeps what the vector says: %s', async (_name, c) => {
    const { payload } = await keyringSends(c.recordMembers)
    if (c.recordMembers === undefined) expect(payload).not.toHaveProperty('recordMembers')
    else expect(payload.recordMembers).toEqual(c.recordMembers)
    expect(pluginKeepsListing(payload, 'owner')).toEqual(c.expect.recordMembers)
  })

  it("a malformed listing that is not a list of strings never reaches the offer: Keyring's reader keeps strings only", () => {
    const notStrings = ROOM_OFFER_12.cases.filter((c) => c.from === 'owner' && !keyringCanGive(c))
    // Not a list, an object, and a list with a number: the three forms buildRoomOffer's type cannot carry.
    expect(notStrings.map((c) => c.name)).toHaveLength(3)
    for (const c of notStrings) {
      const read = parseProfileRead({ status: 'found', profile: { recordMembers: c.recordMembers } })
      expect(read.listed.every((m) => typeof m === 'string')).toBe(true)
    }
  })

  it('the offer comes from the paired chat, which the plugin reads; the same listing from another sender is not', async () => {
    const { t, sent } = await keyringSends(['kind', 'memberProfile'])
    // Issued and signed by this pairing's chat key, the issuer the agent checks for (`agentReads`).
    expect(sent).toMatchObject({ issuer: t.keyring.did })
    const other = ROOM_OFFER_12.cases.find((c) => c.from === 'other')
    expect(other && pluginKeepsListing(offerOf(other), other.from)).toBeNull()
    // CONTROL: the same offer signed by another key is refused by the agent's check, whatever its listing.
    const unsigned = buildEnvelope({
      type: ENVELOPE_TYPE.roomOffer,
      recipient: t.theAgent.did,
      payload: sent.payload as Record<string, unknown>,
      now: new Date(t.now()),
    })
    const stranger = didKeySigner()
    const forged = await signEnvelope(stranger.agent as never, unsigned, stranger.did)
    expect((await t.agentReads({ ...t.sent[0].plaintext, body: forged } as never)).result).not.toBe('ok')
  })
})

describe("settings and the room offer: newest wins at the agent's side", () => {
  it('two settings sent within one second are stamped a second apart, so the second is not olderState', async () => {
    const t = setup()
    await connectedWithGrant(t)
    await t.control.sendSettings(t.record.id)
    await t.store.update(t.record.id, (r) => ({ ...r, answersOthers: true }))
    t.advance(200)
    await t.control.sendSettings(t.record.id)
    const [first, second] = t.sent.map((s) => body(s.plaintext))
    expect(Date.parse(second.issuedAt) - Date.parse(first.issuedAt)).toBe(1000)

    // The agent applies them in order, as fb-C2's receiver does.
    const agentSeen = new MemorySeenIdStore()
    const apply = async (plaintext: AgentChatPlaintext) => {
      const check = await t.agentReads(plaintext, agentSeen)
      if (check.result === 'ok')
        await agentSeen.markApplied(t.theAgent.did, 'keyring/agent/settings', check.envelope.issuedAt)
      return check.result
    }
    expect(await apply(t.sent[0].plaintext)).toBe('ok')
    expect(await apply(t.sent[1].plaintext)).toBe('ok')
    expect(second.payload.answersOthers).toBe(true)
  })

  it('control: settings sent a minute apart keep their own times', async () => {
    const t = setup()
    await connectedWithGrant(t)
    await t.control.sendSettings(t.record.id)
    t.advance(MINUTE)
    await t.control.sendSettings(t.record.id)
    const [first, second] = t.sent.map((s) => body(s.plaintext))
    expect(Date.parse(second.issuedAt) - Date.parse(first.issuedAt)).toBe(MINUTE)
  })

  it('a send for a record that is gone is noRecord and sends nothing', async () => {
    const t = setup()
    expect(await t.control.sendSettings('did:key:z6MkGone')).toEqual({ result: 'noRecord' })
    expect(t.sent).toHaveLength(0)
  })
})

describe('the intent before an irreversible send', () => {
  it('revoked writes its intent before sending, and marks it sent after', async () => {
    const t = setup()
    await connectedWithGrant(t, { state: 'revoking' })
    let intentAtSend: unknown
    t.answerWith(async (plaintext) => {
      intentAtSend = await t.control.intentFor(t.record.id, ENVELOPE_TYPE.revoked)
      return { result: 'sent', id: plaintext.id!, settled: 'fenced' as const }
    })
    await t.control.tellAgent({ id: t.record.id })
    const id = body(t.sent[0].plaintext).id
    expect(intentAtSend).toMatchObject({ agentId: t.record.id, type: ENVELOPE_TYPE.revoked, id })
    expect(intentAtSend).not.toHaveProperty('sentAt')
    expect(await t.control.intentFor(t.record.id, ENVELOPE_TYPE.revoked)).toMatchObject({
      id,
      sentAt: expect.any(String),
    })
  })

  it('a revoked message the carrier did not take is resent by the repair, with the same id and revokedAt', async () => {
    const t = setup()
    await connectedWithGrant(t, { state: 'revoking' })
    t.answerWith(async () => ({ result: 'unreachable', reason: 'transport' }))
    await t.control.tellAgent({ id: t.record.id })
    // revokeAgentConnection moves on to revoked; the record is still there.
    await t.store.update(t.record.id, (r) => ({ ...r, state: 'revoked' }))

    t.answerWith(async (plaintext) => ({ result: 'sent', id: plaintext.id!, settled: 'fenced' as const }))
    t.advance(5 * MINUTE)
    expect(await t.control.resendPending()).toEqual({
      sent: [`${t.record.id} ${ENVELOPE_TYPE.revoked}`],
      pending: [],
      dropped: [],
    })
    const [first, again] = t.sent.map((s) => body(s.plaintext))
    expect(again.id).toBe(first.id)
    expect(again.payload.revokedAt).toBe(first.payload.revokedAt)
    // Once sent, the repair has nothing left.
    expect(await t.control.resendPending()).toEqual({ sent: [], pending: [], dropped: [] })
  })

  it('a send that throws (a crash in the send) leaves the intent for the repair', async () => {
    const t = setup()
    await connectedWithGrant(t)
    t.answerWith(async () => {
      throw new Error('crashed mid-send')
    })
    await expect(t.control.sendVdcGrant(t.record.id)).rejects.toThrow('crashed mid-send')
    const intent = await t.control.intentFor(t.record.id, ENVELOPE_TYPE.vdcGrant)
    expect(intent).toBeDefined()
    expect(intent).not.toHaveProperty('sentAt')

    t.answerWith(async (plaintext) => ({ result: 'sent', id: plaintext.id!, settled: 'fenced' as const }))
    expect((await t.control.resendPending()).sent).toEqual([`${t.record.id} ${ENVELOPE_TYPE.vdcGrant}`])
    expect(body(t.sent[1].plaintext).id).toBe(intent!.id)
  })

  it('the grant re-sent after a re-issue keeps its new id', async () => {
    const t = setup()
    // Connected past the re-issue, six days on: sends go only to an agent connected now.
    const { record } = await connectedWithGrant(t, {
      expiresAt: new Date(t.now() + 30 * 24 * 60 * MINUTE).toISOString(),
    })
    await t.control.sendVdcGrant(record.id)
    await t.control.sendVdcGrant(record.id) // a resend of the same grant
    const [first, resend] = t.sent.map((s) => body(s.plaintext))
    expect(resend.id).toBe(first.id)

    // The re-issue: a new grant, stored as reissueDueGrants stores it.
    t.advance(6 * 24 * 60 * MINUTE)
    const reissued = signedBy(
      buildVdcGrant({
        personaDid: record.ownerPersonaDid,
        agentDid: record.agentDid,
        scope: vdcScopeFor({ memory: true, roomAdded: false }),
        now: t.now(),
      }),
      record.ownerPersonaDid
    )
    await t.store.update(record.id, (r) => ({ ...r, vdcGrant: reissued as unknown as Record<string, unknown> }))
    await t.control.sendVdcGrant(record.id)
    await t.control.sendVdcGrant(record.id)
    const [, , afterReissue, resendAfter] = t.sent.map((s) => body(s.plaintext))
    expect(afterReissue.id).not.toBe(first.id)
    expect(afterReissue.payload.vdc).toEqual(reissued)
    expect(resendAfter.id).toBe(afterReissue.id)
  })

  // IN-1230 item 3: Extend's (and Keep it connected's) send, through the real control. A send not taken leaves the
  // intent, with the new grant's digest, and the repair sends the new grant.
  it("an act's send not taken leaves an intent for the new grant, and resendPending sends that grant", async () => {
    const t = setup()
    const { record } = await connectedWithGrant(t)
    await t.control.sendVdcGrant(record.id)
    // The act stores its new grant (a later end), then starts the send, which the carrier does not take.
    const extended = signedBy({ ...(record.vdcGrant as object), validUntil: '2026-11-26T03:00:00Z' }, 'x')
    await t.store.update(record.id, (r) => ({ ...r, vdcGrant: extended as unknown as Record<string, unknown> }))
    t.answerWith(async () => ({ result: 'unreachable', reason: 'transport' }))
    sendStoredGrant((id) => t.control.sendVdcGrant(id), record.id)
    await new Promise((r) => setTimeout(r, 0))
    const intent = await t.control.intentFor(record.id, ENVELOPE_TYPE.vdcGrant)
    expect(intent?.grantDigest).toBe(taskDigestMultibase(extended))
    expect(intent).not.toHaveProperty('sentAt')
    t.answerWith(async (plaintext) => ({ result: 'sent', id: plaintext.id!, settled: 'fenced' as const }))
    expect((await t.control.resendPending()).sent).toEqual([`${record.id} ${ENVELOPE_TYPE.vdcGrant}`])
    expect(body(t.sent[t.sent.length - 1].plaintext).payload.vdc).toEqual(extended)
  })

  it('a pending grant intent whose grant was re-issued since sends the current grant, under a new id', async () => {
    const t = setup()
    const { record } = await connectedWithGrant(t)
    t.answerWith(async () => ({ result: 'paced', retryAt: t.now() + 30_000, retryAfterMs: 30_000 }))
    await t.control.sendVdcGrant(record.id)
    const reissued = signedBy({ ...(record.vdcGrant as object), validFrom: '2026-11-27T00:00:00Z' }, 'x')
    await t.store.update(record.id, (r) => ({ ...r, vdcGrant: reissued as unknown as Record<string, unknown> }))
    t.answerWith(async (plaintext) => ({ result: 'sent', id: plaintext.id!, settled: 'fenced' as const }))
    await t.control.resendPending()
    const [first, current] = t.sent.map((s) => body(s.plaintext))
    expect(current.payload.vdc).toEqual(reissued)
    expect(current.id).not.toBe(first.id)
  })

  it('no grant goes to an agent that is not active, and the repair drops its intent', async () => {
    const t = setup()
    const { record } = await connectedWithGrant(t)
    t.answerWith(async () => ({ result: 'unreachable', reason: 'transport' }))
    await t.control.sendVdcGrant(record.id)
    await t.store.update(record.id, (r) => ({ ...r, state: 'revoking' }))
    expect(await t.control.sendVdcGrant(record.id)).toEqual({ result: 'notActive' })
    expect((await t.control.resendPending()).dropped).toEqual([`${record.id} ${ENVELOPE_TYPE.vdcGrant}`])
    expect(t.sent).toHaveLength(1)
    expect(await t.control.intentFor(record.id, ENVELOPE_TYPE.vdcGrant)).toBeUndefined()
  })

  it('a refusal spends the intent: a refused grant or revoked message is never sent again by the repair', async () => {
    const t = setup()
    await connectedWithGrant(t)
    t.answerWith(async () => ({ result: 'refused', code: 'policy' }))
    expect(await t.control.sendVdcGrant(t.record.id)).toMatchObject({ result: 'refused' })
    await t.store.update(t.record.id, (r) => ({ ...r, state: 'revoking' }))
    t.answerWith(async () => ({ result: 'closedMediator', refused: 'send' }) as CarrierResult)
    await t.control.tellAgent({ id: t.record.id })
    expect(t.sent).toHaveLength(2)
    expect(await t.control.intentFor(t.record.id, ENVELOPE_TYPE.vdcGrant)).toMatchObject({
      refusedAt: expect.any(String),
      refusal: { result: 'refused', code: 'policy' },
    })
    expect(await t.control.intentFor(t.record.id, ENVELOPE_TYPE.revoked)).toMatchObject({
      refusal: { result: 'closedMediator' },
    })
    // Every app start runs the repair; a refused intent is not among what it sends.
    t.answerWith(async (plaintext) => ({ result: 'sent', id: plaintext.id!, settled: 'fenced' as const }))
    for (let start = 0; start < 3; start++)
      expect(await t.control.resendPending()).toEqual({ sent: [], pending: [], dropped: [] })
    expect(t.sent).toHaveLength(2)
  })

  it('a refused revoked notice is not sent again by a second tellAgent (a retried revoke), which gets the refusal back', async () => {
    const t = setup()
    await connectedWithGrant(t, { state: 'revoking' })
    t.answerWith(async () => ({ result: 'refused', code: 'policy' }))
    await t.control.tellAgent({ id: t.record.id })
    await t.control.tellAgent({ id: t.record.id })
    expect(t.sent).toHaveLength(1)
    expect(await t.control.sendRevoked(t.record.id)).toMatchObject({
      result: 'refused',
      code: 'policy',
      envelopeId: body(t.sent[0].plaintext).id,
    })
    expect(t.sent).toHaveLength(1)
    expect(await t.control.intentFor(t.record.id, ENVELOPE_TYPE.revoked)).toMatchObject({
      refusedAt: expect.any(String),
    })
  })

  it('a second tellAgent after a refusal, then an unreachable carrier: still settled, and the repair sends nothing', async () => {
    const t = setup()
    await connectedWithGrant(t, { state: 'revoking' })
    t.answerWith(async () => ({ result: 'refused', code: 'policy' }))
    await t.control.tellAgent({ id: t.record.id })
    t.answerWith(async () => ({ result: 'unreachable', reason: 'transport' }))
    await t.control.tellAgent({ id: t.record.id })
    expect(await t.control.intentFor(t.record.id, ENVELOPE_TYPE.revoked)).toMatchObject({
      refusedAt: expect.any(String),
    })
    t.answerWith(async (plaintext) => ({ result: 'sent', id: plaintext.id!, settled: 'fenced' as const }))
    expect(await t.control.resendPending()).toEqual({ sent: [], pending: [], dropped: [] })
    expect(t.sent).toHaveLength(1)
  })

  it('CONTROL: an unreachable revoked notice is sent again by a second tellAgent, with the same id', async () => {
    const t = setup()
    await connectedWithGrant(t, { state: 'revoking' })
    t.answerWith(async () => ({ result: 'unreachable', reason: 'transport' }))
    await t.control.tellAgent({ id: t.record.id })
    await t.control.tellAgent({ id: t.record.id })
    expect(t.sent).toHaveLength(2)
    expect(body(t.sent[1].plaintext).id).toBe(body(t.sent[0].plaintext).id)
  })

  it('a refused grant is not sent again for the same grant; CONTROL: a re-issued grant (a new document) is sent', async () => {
    const t = setup()
    const { record } = await connectedWithGrant(t)
    t.answerWith(async () => ({ result: 'refused', code: 'policy' }))
    await t.control.sendVdcGrant(record.id)
    expect(await t.control.sendVdcGrant(record.id)).toMatchObject({ result: 'refused' })
    expect(t.sent).toHaveLength(1)
    const reissued = signedBy({ ...(record.vdcGrant as object), validFrom: '2026-11-27T00:00:00Z' }, 'x')
    await t.store.update(record.id, (r) => ({ ...r, vdcGrant: reissued as unknown as Record<string, unknown> }))
    t.answerWith(async (plaintext) => ({ result: 'sent', id: plaintext.id!, settled: 'fenced' as const }))
    expect(await t.control.sendVdcGrant(record.id)).toMatchObject({ result: 'sent' })
    expect(t.sent).toHaveLength(2)
    expect(body(t.sent[1].plaintext).id).not.toBe(body(t.sent[0].plaintext).id)
  })

  it('CONTROL: an unreachable grant is kept and resent by the repair, once', async () => {
    const t = setup()
    await connectedWithGrant(t)
    t.answerWith(async () => ({ result: 'unreachable', reason: 'transport' }))
    await t.control.sendVdcGrant(t.record.id)
    expect(await t.control.intentFor(t.record.id, ENVELOPE_TYPE.vdcGrant)).not.toHaveProperty('refusedAt')
    t.answerWith(async (plaintext) => ({ result: 'sent', id: plaintext.id!, settled: 'fenced' as const }))
    expect((await t.control.resendPending()).sent).toEqual([`${t.record.id} ${ENVELOPE_TYPE.vdcGrant}`])
    expect(await t.control.resendPending()).toEqual({ sent: [], pending: [], dropped: [] })
    expect(t.sent).toHaveLength(2)
  })

  it('control: a record with no grant has nothing to send', async () => {
    const t = setup()
    await t.store.put(t.record)
    expect(await t.control.sendVdcGrant(t.record.id)).toEqual({ result: 'noGrant' })
    expect(t.sent).toHaveLength(0)
  })
})

describe('the room offer: one intent per room, resent newer than the last applied (fb-P1b)', () => {
  const roomA = { roomId: 'did:webvh:QmRoomA:rooms.example', hostDid: 'did:webvh:QmHost:h.example', tier: 'attributed' }
  const roomB = { roomId: 'did:webvh:QmRoomB:rooms.example', hostDid: 'did:webvh:QmHost:h.example', tier: 'open' }
  const ROOM_OFFER = envelopeBaseType(ENVELOPE_TYPE.roomOffer)
  const label = (t: ReturnType<typeof setup>) => `${t.record.id} ${ENVELOPE_TYPE.roomOffer}`

  /** The agent's receiver for room offers: verify, and on ok mark it the last applied, as fb-C2's receiver does. */
  const agentApplies = (t: ReturnType<typeof setup>, agentSeen = new MemorySeenIdStore()) => {
    const apply = async (plaintext: AgentChatPlaintext) => {
      const check = await t.agentReads(plaintext, agentSeen)
      if (check.result === 'ok') await agentSeen.markApplied(t.theAgent.did, ROOM_OFFER, check.envelope.issuedAt)
      return check.result
    }
    return apply
  }

  it('buildRoomOffer names the room, its host and tier, the handle to mention and the memories', () => {
    const record = agentRecord({ handle: '@helper', memoryContexts: ['keyring-agent-abc'] })
    expect(buildRoomOffer(record, roomA)).toEqual({
      ...roomA,
      handleToMention: '@helper',
      contexts: ['keyring-agent-abc'],
    })
    // Control: no handle, no handleToMention; the contexts are a copy, not the record's own array.
    const bare = agentRecord({ handle: '', memoryContexts: [] })
    const offer = buildRoomOffer(bare, roomA)
    expect(offer).not.toHaveProperty('handleToMention')
    expect(offer.contexts).not.toBe(bare.memoryContexts)
  })

  it('buildRoomOffer: the recordMembers this phone read go as a copy (1.2); CONTROL: none read gives no key', () => {
    const record = agentRecord({ handle: '@helper', memoryContexts: [] })
    const listed = ['kind', 'memberProfile']
    const offer = buildRoomOffer(record, { ...roomA, recordMembers: listed })
    expect(offer.recordMembers).toEqual(listed)
    expect(offer.recordMembers).not.toBe(listed)
    expect(buildRoomOffer(record, roomA)).not.toHaveProperty('recordMembers')
  })

  it('buildRoomOffer: a room with a name gives its roomName (1.1); CONTROL: a room with no name gives no roomName key', () => {
    const record = agentRecord({ handle: '@helper', memoryContexts: [] })
    expect(buildRoomOffer(record, { ...roomA, name: 'Book club' })).toMatchObject({ roomName: 'Book club' })
    expect(buildRoomOffer(record, roomA)).not.toHaveProperty('roomName')
    expect(buildRoomOffer(record, { ...roomA, name: '' })).not.toHaveProperty('roomName')
    expect(buildRoomOffer(record, { ...roomA, name: ' \t' })).not.toHaveProperty('roomName')
  })

  it.each(NOT_DRAWABLE_ROOM_NAMES)(
    'CONTROL, buildRoomOffer: a room name with %s is not a name by the mention report, so no roomName key',
    (_what, name) => {
      expect(isDrawableName(name)).toBe(false)
      const offer = buildRoomOffer(agentRecord({ handle: '@helper', memoryContexts: [] }), { ...roomA, name })
      expect(offer).not.toHaveProperty('roomName')
      expect(offer).toMatchObject(roomA)
    }
  )

  it('buildRoomOffer: a room name of 200 code points is a name by the mention report, given unchanged', () => {
    expect(isDrawableName(LONGEST_ROOM_NAME)).toBe(true)
    const record = agentRecord({ handle: '@helper', memoryContexts: [] })
    expect(buildRoomOffer(record, { ...roomA, name: LONGEST_ROOM_NAME }).roomName).toBe(LONGEST_ROOM_NAME)
  })

  it('offer A lost, offer B applied: the repair resends A with its first id, newer than B, and the agent applies it', async () => {
    const t = setup()
    await connectedWithGrant(t)
    const apply = agentApplies(t)
    t.answerWith(async () => ({ result: 'unreachable', reason: 'transport' }))
    await t.control.sendRoomOffer(t.record.id, roomA) // lost: the carrier did not take it
    t.answerWith(async (plaintext) => ({ result: 'sent', id: plaintext.id!, settled: 'fenced' as const }))
    t.advance(200)
    await t.control.sendRoomOffer(t.record.id, roomB)
    const [lostA, b] = t.sent.map((s) => s.plaintext)
    expect(await apply(b)).toBe('ok')

    t.advance(200)
    expect(await t.control.resendPending()).toEqual({ sent: [label(t)], pending: [], dropped: [] })
    const resentA = t.sent[2].plaintext
    expect(body(resentA).id).toBe(body(lostA).id)
    expect(body(resentA).payload.roomId).toBe(roomA.roomId)
    expect(Date.parse(body(resentA).issuedAt)).toBeGreaterThan(Date.parse(body(b).issuedAt))
    expect(await apply(resentA)).toBe('ok')
    // Both rooms are now sent: the repair has nothing left.
    expect(await t.control.resendPending()).toEqual({ sent: [], pending: [], dropped: [] })
  })

  it("CONTROL: A's first copy, arriving after B was applied, is olderState", async () => {
    const t = setup()
    await connectedWithGrant(t)
    const apply = agentApplies(t)
    await t.control.sendRoomOffer(t.record.id, roomA)
    t.advance(200)
    await t.control.sendRoomOffer(t.record.id, roomB)
    const [a, b] = t.sent.map((s) => s.plaintext)
    expect(await apply(b)).toBe('ok')
    expect(await apply(a)).toBe('olderState')
  })

  it('two offers pending for two rooms: both are kept, and both resent', async () => {
    const t = setup()
    await connectedWithGrant(t)
    t.answerWith(async () => ({ result: 'unreachable', reason: 'transport' }))
    await t.control.sendRoomOffer(t.record.id, roomA)
    await t.control.sendRoomOffer(t.record.id, roomB)
    expect(await t.control.intentFor(t.record.id, ENVELOPE_TYPE.roomOffer, roomA.roomId)).toMatchObject({
      roomId: roomA.roomId,
    })
    expect(await t.control.intentFor(t.record.id, ENVELOPE_TYPE.roomOffer, roomB.roomId)).toMatchObject({
      roomId: roomB.roomId,
    })
    t.answerWith(async (plaintext) => ({ result: 'sent', id: plaintext.id!, settled: 'fenced' as const }))
    expect(await t.control.resendPending()).toEqual({ sent: [label(t), label(t)], pending: [], dropped: [] })
    const resent = t.sent.slice(2).map((s) => body(s.plaintext).payload.roomId)
    expect(resent.sort()).toEqual([roomA.roomId, roomB.roomId].sort())
  })

  it('the same offer keeps its id; the same room offered differently is a new document', async () => {
    const t = setup()
    await connectedWithGrant(t)
    await t.control.sendRoomOffer(t.record.id, roomA)
    // The same offer, its members written in another order.
    const { tier, roomId, hostDid } = roomA
    await t.control.sendRoomOffer(t.record.id, { tier, hostDid, roomId })
    await t.control.sendRoomOffer(t.record.id, { ...roomA, tier: 'open' })
    const [first, same, changed] = t.sent.map((s) => body(s.plaintext))
    expect(same.id).toBe(first.id)
    expect(changed.id).not.toBe(first.id)
    // Every send is stamped by the state rule, the resend of the same document too.
    expect(Date.parse(same.issuedAt) - Date.parse(first.issuedAt)).toBe(1000)
    expect(Date.parse(changed.issuedAt) - Date.parse(same.issuedAt)).toBe(1000)
  })

  it('a refused offer is settled and returned, never resent; CONTROL: an unreachable one is kept', async () => {
    const t = setup()
    await connectedWithGrant(t)
    t.answerWith(async () => ({ result: 'refused', code: 'room.closed' }))
    expect(await t.control.sendRoomOffer(t.record.id, roomA)).toMatchObject({ result: 'refused', code: 'room.closed' })
    expect(await t.control.intentFor(t.record.id, ENVELOPE_TYPE.roomOffer, roomA.roomId)).toMatchObject({
      refusedAt: expect.any(String),
      refusal: { result: 'refused', code: 'room.closed' },
    })
    t.answerWith(async () => ({ result: 'unreachable', reason: 'transport' }))
    expect(await t.control.sendRoomOffer(t.record.id, roomB)).toMatchObject({ result: 'unreachable' })
    expect(await t.control.intentFor(t.record.id, ENVELOPE_TYPE.roomOffer, roomB.roomId)).toBeDefined()
    t.answerWith(async (plaintext) => ({ result: 'sent', id: plaintext.id!, settled: 'fenced' as const }))
    await t.control.resendPending()
    expect(t.sent.map((s) => body(s.plaintext).payload.roomId)).toEqual([roomA.roomId, roomB.roomId, roomB.roomId])
  })

  it('the same offer, refused, is not sent again by a repeated sendRoomOffer; CONTROL: a changed offer for that room is', async () => {
    const t = setup()
    await connectedWithGrant(t)
    t.answerWith(async () => ({ result: 'refused', code: 'room.closed' }))
    await t.control.sendRoomOffer(t.record.id, roomA)
    expect(await t.control.sendRoomOffer(t.record.id, { ...roomA })).toMatchObject({
      result: 'refused',
      code: 'room.closed',
      envelopeId: body(t.sent[0].plaintext).id,
    })
    expect(t.sent).toHaveLength(1)
    t.answerWith(async (plaintext) => ({ result: 'sent', id: plaintext.id!, settled: 'fenced' as const }))
    expect(await t.control.sendRoomOffer(t.record.id, { ...roomA, tier: 'open' })).toMatchObject({ result: 'sent' })
    expect(t.sent).toHaveLength(2)
    expect(body(t.sent[1].plaintext).id).not.toBe(body(t.sent[0].plaintext).id)
  })

  it('a resend refused by a closed mediator is settled by the repair, and leaves it', async () => {
    const t = setup()
    await connectedWithGrant(t)
    t.answerWith(async () => ({ result: 'paced', retryAt: t.now() + 30_000, retryAfterMs: 30_000 }))
    await t.control.sendRoomOffer(t.record.id, roomA)
    t.answerWith(async () => ({ result: 'closedMediator', refused: 'send' }) as CarrierResult)
    expect(await t.control.resendPending()).toEqual({ sent: [], pending: [], dropped: [label(t)] })
    expect(await t.control.intentFor(t.record.id, ENVELOPE_TYPE.roomOffer, roomA.roomId)).toMatchObject({
      refusal: { result: 'closedMediator' },
    })
    expect(await t.control.resendPending()).toEqual({ sent: [], pending: [], dropped: [] })
    expect(t.sent).toHaveLength(2)
  })
})

describe('the acceptance (step 7.9)', () => {
  it("is what the release gate's 7.9 condition reads: the type, in code, and a verifyVdcPair( call", () => {
    expect(VDC_ACCEPTANCE_TYPE).toBe(ENVELOPE_TYPE.vdcAcceptance)
    // The gate blanks comments before it looks; this strips them roughly, the same way round.
    const code = readFileSync(join(__dirname, '..', 'control.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
    expect(code).toContain(`'${ENVELOPE_TYPE.vdcAcceptance}'`)
    expect(code).toMatch(/\bverifyVdcPair\s*\(/)
  })

  it('a valid acceptance of the stored grant is verified as a pair and stored with store.update', async () => {
    const t = setup()
    const { grant } = await connectedWithGrant(t)
    const acceptance = signedBy(buildVdcAcceptance(grant, t.now()), t.theAgent.did)
    const receipt = await t.control.receive(await t.fromAgent(ENVELOPE_TYPE.vdcAcceptance, { vdc: acceptance }))
    expect(receipt).toEqual({ result: 'accepted', agentId: t.record.id })
    const stored = (await t.store.get(t.record.id)) as LiveAgentConnection
    expect(stored.vdcAcceptance).toEqual(acceptance)
    expect(stored.lastReplyAt).toBe(new Date(FIXTURE_NOW).toISOString())
    expect(await t.control.lastAcceptanceRefusal(t.record.id)).toBeUndefined()
  })

  it('a forged acceptance is refused, recorded as its reason, and leaves the record as it was', async () => {
    const t = setup()
    const { grant } = await connectedWithGrant(t)
    const forged = signedBy(buildVdcAcceptance(grant, t.now()), 'did:key:z6MkSomeoneElse')
    const before = await t.store.get(t.record.id)
    const receipt = await t.control.receive(await t.fromAgent(ENVELOPE_TYPE.vdcAcceptance, { vdc: forged }))
    expect(receipt).toEqual({ result: 'acceptanceRefused', agentId: t.record.id, reason: 'acceptance-proof' })
    const after = (await t.store.get(t.record.id)) as LiveAgentConnection
    expect(after.vdcAcceptance).toBeUndefined()
    expect(after).toEqual(before)
    expect(await t.control.lastAcceptanceRefusal(t.record.id)).toMatchObject({ reason: 'acceptance-proof' })
  })

  it('an envelope not signed by the agent is refused before anything acts', async () => {
    const t = setup()
    const { grant } = await connectedWithGrant(t)
    const acceptance = signedBy(buildVdcAcceptance(grant, t.now()), t.theAgent.did)
    const intruder = didKeySigner()
    const inbound = await t.fromAgent(ENVELOPE_TYPE.vdcAcceptance, { vdc: acceptance }, { signer: intruder })
    expect(await t.control.receive(inbound)).toMatchObject({ result: 'refused', refusal: 'proof' })
    expect((await t.store.get(t.record.id))?.vdcAcceptance).toBeUndefined()
  })

  it('control: an acceptance for another agent’s grant is refused', async () => {
    const t = setup()
    const { grant, record } = await connectedWithGrant(t)
    // The same persona's grant to another agent, to the same end.
    const otherGrant = signedBy(
      buildVdcGrant({
        personaDid: record.ownerPersonaDid,
        agentDid: 'did:key:z6MkAnotherAgent',
        scope: vdcScopeFor({ memory: true, roomAdded: false }),
        now: t.now(),
        entryExpiresAt: record.expiresAt,
      }),
      t.record.ownerPersonaDid
    )
    // Signed by this agent and naming the persona, as its own acceptance would, but accepting the other agent's grant.
    const ours = buildVdcAcceptance(grant, t.now())
    ours.credentialSubject.delegation.accepts = buildVdcAcceptance(
      otherGrant,
      t.now()
    ).credentialSubject.delegation.accepts
    const acceptance = signedBy(ours, t.theAgent.did)
    const receipt = await t.control.receive(await t.fromAgent(ENVELOPE_TYPE.vdcAcceptance, { vdc: acceptance }))
    expect(receipt).toMatchObject({ result: 'acceptanceRefused', reason: 'accepts-other-grant' })
    expect((await t.store.get(t.record.id))?.vdcAcceptance).toBeUndefined()
  })

  it('an acceptance for a record that is not active is refused as notActive', async () => {
    const t = setup()
    const { grant } = await connectedWithGrant(t, { state: 'revoking' })
    const acceptance = signedBy(buildVdcAcceptance(grant, t.now()), t.theAgent.did)
    const receipt = await t.control.receive(await t.fromAgent(ENVELOPE_TYPE.vdcAcceptance, { vdc: acceptance }))
    expect(receipt).toMatchObject({ result: 'acceptanceRefused', reason: 'notActive' })
    expect((await t.store.get(t.record.id))?.vdcAcceptance).toBeUndefined()
  })

  it('an acceptance with no grant stored is refused as noGrant', async () => {
    const t = setup()
    await t.store.put({ ...t.record, chatDid: t.keyring.did, chatConnectionId: `agent-chat:${t.record.id}` })
    const receipt = await t.control.receive(await t.fromAgent(ENVELOPE_TYPE.vdcAcceptance, { vdc: {} }))
    expect(receipt).toMatchObject({ result: 'acceptanceRefused', reason: 'noGrant' })
  })

  it('a refusal is not a throw: the same document again is repeated, not acted on', async () => {
    const t = setup()
    const { grant } = await connectedWithGrant(t)
    const forged = signedBy(buildVdcAcceptance(grant, t.now()), 'did:key:z6MkSomeoneElse')
    const inbound = await t.fromAgent(ENVELOPE_TYPE.vdcAcceptance, { vdc: forged })
    await t.control.receive(inbound)
    expect(await t.control.receive(inbound)).toMatchObject({ result: 'refused', refusal: 'repeated' })
  })
})

describe('the heartbeat and liveness (20 minutes)', () => {
  it('the heartbeat moves the state from notConnected to connected, and 20 minutes of silence back', async () => {
    const t = setup()
    await connectedWithGrant(t)
    expect(connectionState((await t.store.get(t.record.id))!, t.now())).toBe('notConnected')
    const receipt = await t.control.receive(
      await t.fromAgent(ENVELOPE_TYPE.heartbeat, { at: new Date(t.now()).toISOString() })
    )
    expect(receipt).toMatchObject({ result: 'heartbeat', agentId: t.record.id })
    const live = (await t.store.get(t.record.id)) as LiveAgentConnection
    expect(live.lastHeartbeatAt).toBe(new Date(FIXTURE_NOW).toISOString())
    expect(connectionState(live, t.now())).toBe('connected')
    expect(connectionState(live, t.now() + LIVENESS_WINDOW_MS)).toBe('connected')
    expect(connectionState(live, t.now() + LIVENESS_WINDOW_MS + 1000)).toBe('notConnected')
  })

  it('a heartbeat drained late counts from when it was issued, and never moves the time back', async () => {
    const t = setup()
    await connectedWithGrant(t)
    await t.control.receive(await t.fromAgent(ENVELOPE_TYPE.heartbeat, { at: 'x' }, { at: t.now() - 30 * MINUTE }))
    const late = (await t.store.get(t.record.id)) as LiveAgentConnection
    expect(late.lastHeartbeatAt).toBe(new Date(FIXTURE_NOW - 30 * MINUTE).toISOString())
    expect(connectionState(late, t.now())).toBe('notConnected')

    await t.control.receive(await t.fromAgent(ENVELOPE_TYPE.heartbeat, { at: 'x' }))
    await t.control.receive(await t.fromAgent(ENVELOPE_TYPE.heartbeat, { at: 'x' }, { at: t.now() - 40 * MINUTE }))
    expect(((await t.store.get(t.record.id)) as LiveAgentConnection).lastHeartbeatAt).toBe(
      new Date(FIXTURE_NOW).toISOString()
    )
  })

  describe('the heartbeat at 1.1 and the agent host claim', () => {
    const claimOf = async (t: ReturnType<typeof setup>) =>
      ((await t.store.get(t.record.id)) as LiveAgentConnection).hostClaim
    const beat = (t: ReturnType<typeof setup>, payload: Record<string, unknown>, at?: number) =>
      t.fromAgent(ENVELOPE_TYPE.heartbeat11, { at: 'x', ...payload }, { at })

    it('stores the host as hostClaim, with and without a model', async () => {
      const t = setup()
      await connectedWithGrant(t)
      expect(await t.control.receive(await beat(t, { host: { product: 'Claude Code', model: 'm-1' } }))).toMatchObject({
        result: 'heartbeat',
      })
      expect(await claimOf(t)).toEqual({ product: 'Claude Code', model: 'm-1' })
      t.advance(1000)
      await t.control.receive(await beat(t, { host: { product: 'Other', extra: 'ignored' } }))
      expect(await claimOf(t)).toEqual({ product: 'Other' })
    })

    it('a heartbeat at 1.0 stores no claim, even with a host member', async () => {
      const t = setup()
      await connectedWithGrant(t)
      await t.control.receive(await t.fromAgent(ENVELOPE_TYPE.heartbeat, { at: 'x', host: { product: 'P' } }))
      expect(await claimOf(t)).toBeUndefined()
      expect(((await t.store.get(t.record.id)) as LiveAgentConnection).lastHeartbeatAt).toBeDefined()
    })

    it('a host that is not usable stores nothing: the heartbeat counts and a stored claim is cleared', async () => {
      const t = setup()
      await connectedWithGrant(t)
      const bad = [
        'text',
        42,
        ['a'],
        {},
        { product: 7 },
        { product: '  ' },
        { product: '\u200B\u202E\u200D' },
        { product: { a: 1 } },
      ]
      for (const host of bad) {
        t.advance(1000)
        await t.control.receive(await beat(t, { host: { product: 'Kept' } }))
        expect(await claimOf(t)).toEqual({ product: 'Kept' })
        t.advance(1000)
        expect(await t.control.receive(await beat(t, { host }))).toMatchObject({ result: 'heartbeat' })
        expect(await claimOf(t)).toBeUndefined()
      }
      expect(((await t.store.get(t.record.id)) as LiveAgentConnection).lastHeartbeatAt).toBe(
        new Date(FIXTURE_NOW + bad.length * 2000).toISOString()
      )
    })

    it('stores the claim cleaned, never raw: invisible characters go and the length is capped', async () => {
      const t = setup()
      await connectedWithGrant(t)
      await t.control.receive(await beat(t, { host: { product: ' Claude\u200B Code\n', model: 'm'.repeat(5000) } }))
      const claim = await claimOf(t)
      expect(claim?.product).toBe('Claude Code')
      expect(claim?.model?.length).toBeLessThanOrEqual(60)
      expect(JSON.stringify(claim).length).toBeLessThan(200)
    })

    it('a heartbeat at 1.0 type carrying payload version 1.1 stores no claim', async () => {
      const t = setup()
      await connectedWithGrant(t)
      await t.control.receive(
        await t.fromAgent(ENVELOPE_TYPE.heartbeat, { at: 'x', version: '1.1', host: { product: 'P' } })
      )
      expect(await claimOf(t)).toBeUndefined()
    })

    it('a bad model is dropped and the product kept', async () => {
      const t = setup()
      await connectedWithGrant(t)
      await t.control.receive(await beat(t, { host: { product: 'P', model: 5 } }))
      expect(await claimOf(t)).toEqual({ product: 'P' })
    })

    it('a later heartbeat at 1.1 without host clears it; an older one drained late changes nothing', async () => {
      const t = setup()
      await connectedWithGrant(t)
      await t.control.receive(await beat(t, { host: { product: 'P' } }))
      await t.control.receive(await beat(t, {}, t.now() - 30 * MINUTE))
      expect(await claimOf(t)).toEqual({ product: 'P' })
      t.advance(1000)
      await t.control.receive(await beat(t, {}))
      expect(await claimOf(t)).toBeUndefined()
    })

    it('a later heartbeat at 1.0 clears it (the plugin sends 1.0 once reporting is off); a late 1.0 does not', async () => {
      const t = setup()
      await connectedWithGrant(t)
      await t.control.receive(await beat(t, { host: { product: 'P' } }))
      await t.control.receive(await t.fromAgent(ENVELOPE_TYPE.heartbeat, { at: 'x' }, { at: t.now() - 30 * MINUTE }))
      expect(await claimOf(t)).toEqual({ product: 'P' })
      t.advance(1000)
      await t.control.receive(await t.fromAgent(ENVELOPE_TYPE.heartbeat, { at: 'x' }))
      expect(await claimOf(t)).toBeUndefined()
    })

    it('a heartbeat at 1.1 without `at` is refused and writes nothing', async () => {
      const t = setup()
      await connectedWithGrant(t)
      const receipt = await t.control.receive(await t.fromAgent(ENVELOPE_TYPE.heartbeat11, { host: { product: 'P' } }))
      expect(receipt).toMatchObject({ result: 'refused' })
      expect(await claimOf(t)).toBeUndefined()
    })
  })

  it('a reply counts as much as a heartbeat; a time ahead of now counts as now', () => {
    const record = agentRecord()
    expect(
      connectionState({ ...record, lastReplyAt: new Date(FIXTURE_NOW - 5 * MINUTE).toISOString() }, FIXTURE_NOW)
    ).toBe('connected')
    expect(
      connectionState(
        { ...record, lastHeartbeatAt: new Date(FIXTURE_NOW + MINUTE).toISOString() },
        new Date(FIXTURE_NOW)
      )
    ).toBe('connected')
    expect(connectionState({ ...record, lastHeartbeatAt: 'not a date' }, FIXTURE_NOW)).toBe('notConnected')
  })

  it('control: the other writers of the record keep the liveness times', async () => {
    const t = setup()
    await connectedWithGrant(t)
    await t.control.receive(await t.fromAgent(ENVELOPE_TYPE.heartbeat, { at: 'x' }))
    await t.store.update(t.record.id, (r) => ({ ...r, answersOthers: true }))
    expect(((await t.store.get(t.record.id)) as LiveAgentConnection).lastHeartbeatAt).toBeDefined()
  })
})

describe('receiving', () => {
  it('start listens on the carrier once, and stop ends it', async () => {
    const t = setup()
    t.control.start()
    t.control.start()
    expect(t.handlers.size).toBe(1)
    await connectedWithGrant(t)
    const [handler] = [...t.handlers]
    await handler(await t.fromAgent(ENVELOPE_TYPE.heartbeat, { at: 'x' }))
    expect(((await t.store.get(t.record.id)) as LiveAgentConnection).lastHeartbeatAt).toBeDefined()
    t.control.stop()
    expect(t.handlers.size).toBe(0)
  })

  it('chat goes to the chat listeners and counts as a reply', async () => {
    const t = setup()
    await connectedWithGrant(t)
    const heard: string[] = []
    t.control.onChat(({ agentId, envelope }) => {
      heard.push(`${agentId} ${String(envelope.payload.eventId)}`)
    })
    const receipt = await t.control.receive(
      await t.fromAgent(ENVELOPE_TYPE.chat, { profile: 'keyring.chat/1', eventId: 'e1', type: 'message' })
    )
    expect(receipt).toEqual({ result: 'chat', agentId: t.record.id })
    expect(heard).toEqual([`${t.record.id} e1`])
    expect(((await t.store.get(t.record.id)) as LiveAgentConnection).lastReplyAt).toBeDefined()
  })

  it('chat with no listener throws, so it stays queued, and its next copy is acted on', async () => {
    const t = setup()
    await connectedWithGrant(t)
    const inbound = await t.fromAgent(ENVELOPE_TYPE.chat, { profile: 'keyring.chat/1', eventId: 'e1', type: 'message' })
    await expect(t.control.receive(inbound)).rejects.toThrow(/no chat listener/)
    t.control.onChat(() => undefined)
    expect(await t.control.receive(inbound)).toMatchObject({ result: 'chat' })
  })

  it('a type Keyring only sends is notForKeyring, and acts on nothing', async () => {
    const t = setup()
    await connectedWithGrant(t)
    const before = await t.store.get(t.record.id)
    const receipt = await t.control.receive(await t.fromAgent(ENVELOPE_TYPE.revoked, { revokedAt: 'x' }))
    expect(receipt).toEqual({ result: 'notForKeyring', agentId: t.record.id, type: ENVELOPE_TYPE.revoked })
    expect(await t.store.get(t.record.id)).toEqual(before)
  })

  it('another major is a versionMismatch receipt, and is never acted on', async () => {
    const t = setup()
    await connectedWithGrant(t)
    const receipts: ControlReceipt[] = []
    t.control.onReceipt((r) => receipts.push(r))
    const inbound = await t.fromAgent(ENVELOPE_TYPE.heartbeat, { at: 'x' })
    const envelope = inbound.plaintext.body as unknown as SignedEnvelope
    const v2 = await signEnvelope(
      t.theAgent.agent as never,
      { ...envelope, payload: { ...envelope.payload, version: '2.0' } },
      t.theAgent.did
    )
    await t.control.receive({ ...inbound, plaintext: { ...inbound.plaintext, body: v2 as never } })
    expect(receipts).toEqual([
      expect.objectContaining({ result: 'refused', refusal: 'versionMismatch', agentId: t.record.id }),
    ])
    expect(((await t.store.get(t.record.id)) as LiveAgentConnection).lastHeartbeatAt).toBeUndefined()
  })

  it('a message for a chatDid no record holds is dropped, never acted on', async () => {
    const t = setup()
    const inbound = await t.fromAgent(ENVELOPE_TYPE.heartbeat, { at: 'x' })
    expect(await t.control.receive({ ...inbound, record: undefined })).toEqual({
      result: 'noRecord',
      chatDid: t.keyring.did,
    })
  })
})

// fb-P1e: the settings go through an intent per agent, which holds the newest payload and is resent until it is sent.
describe('settings with an intent (fb-P1e)', () => {
  it('an Off sent while the agent is unreachable keeps its intent, and the repair sends it after the On', async () => {
    const t = setup()
    await connectedWithGrant(t, { answersOthers: true })
    await t.control.sendSettings(t.record.id, { locale: 'fr' })
    // control: an On delivered at once leaves its intent sent, so the repair has nothing to send.
    expect((await t.control.intentFor(t.record.id, ENVELOPE_TYPE.settings))?.sentAt).toEqual(expect.any(String))
    expect(await t.control.resendPending()).toEqual({ sent: [], pending: [], dropped: [] })

    t.answerWith(async () => ({ result: 'unreachable', reason: 'transport' }))
    await t.store.update(t.record.id, (r) => ({ ...r, answersOthers: false }))
    t.advance(200)
    await t.control.sendSettings(t.record.id)
    const off = await t.control.intentFor(t.record.id, ENVELOPE_TYPE.settings)
    expect(off?.payload).toEqual({
      answersOthers: false,
      locale: 'fr',
      handle: t.record.handle,
      memories: t.record.memoryContexts,
    })
    expect(off?.sentAt).toBeUndefined()

    t.answerWith(async (plaintext) => ({ result: 'sent', id: plaintext.id!, settled: 'fenced' as const }))
    t.advance(5 * MINUTE)
    expect((await t.control.resendPending()).sent).toEqual([`${t.record.id} ${ENVELOPE_TYPE.settings}`])
    const [on, lost, resent] = t.sent.map((s) => body(s.plaintext))
    expect(resent.id).toBe(lost.id)
    expect(resent.payload.answersOthers).toBe(false)
    expect(Date.parse(resent.issuedAt)).toBeGreaterThan(Date.parse(on.issuedAt))
    // The agent, which applied the On, applies the resent Off: it is newer state.
    const agentSeen = new MemorySeenIdStore()
    await agentSeen.markApplied(t.theAgent.did, 'keyring/agent/settings', on.issuedAt)
    expect((await t.agentReads(t.sent[2].plaintext, agentSeen)).result).toBe('ok')
    // Once sent, the repair has nothing left.
    expect(await t.control.resendPending()).toEqual({ sent: [], pending: [], dropped: [] })
  })

  it('every send carries all its members, locale always: the one given, else the one last intended, else en', async () => {
    const t = setup()
    await connectedWithGrant(t)
    await t.control.sendSettings(t.record.id)
    expect(body(t.sent[0].plaintext).payload).toEqual({
      version: '1.0',
      answersOthers: false,
      locale: 'en',
      handle: t.record.handle,
      memories: t.record.memoryContexts,
    })
    await t.control.sendSettings(t.record.id, { locale: 'pt-br' })
    t.advance(MINUTE)
    await t.control.sendSettings(t.record.id)
    expect(body(t.sent[2].plaintext).payload.locale).toBe('pt-br')
  })

  it('a locale change resends with the same answersOthers, as a new document', async () => {
    const t = setup()
    await connectedWithGrant(t, { answersOthers: true })
    await t.control.sendSettings(t.record.id, { locale: 'en' })
    t.advance(MINUTE)
    await t.control.sendSettings(t.record.id, { locale: 'fr' })
    const [first, second] = t.sent.map((s) => body(s.plaintext))
    expect(second.payload).toMatchObject({ answersOthers: true, locale: 'fr' })
    expect(second.id).not.toBe(first.id)
  })

  it('a pending settings intent for an agent revoked since is dropped by the repair, never sent', async () => {
    const t = setup()
    await connectedWithGrant(t)
    t.answerWith(async () => ({ result: 'unreachable', reason: 'transport' }))
    await t.control.sendSettings(t.record.id)
    await t.store.update(t.record.id, (r) => ({ ...r, state: 'revoked' }))
    t.answerWith(async (plaintext) => ({ result: 'sent', id: plaintext.id!, settled: 'fenced' as const }))
    expect(await t.control.resendPending()).toEqual({
      sent: [],
      pending: [],
      dropped: [`${t.record.id} ${ENVELOPE_TYPE.settings}`],
    })
    // control: only the first, unreachable, send went out.
    expect(t.sent).toHaveLength(1)
    expect(await t.control.sendSettings(t.record.id)).toEqual({ result: 'notActive' })
  })

  it('settingsLocaleOf names the app language as the document does', () => {
    expect(settingsLocaleOf('fr-CA')).toBe('fr')
    expect(settingsLocaleOf('pt-BR')).toBe('pt-br')
    expect(settingsLocaleOf('en')).toBe('en')
    // control: an unknown language is en, never itself.
    expect(settingsLocaleOf('de')).toBe('en')
    expect(settingsLocaleOf(undefined)).toBe('en')
  })
})

describe("Keyring's credential-removed line (7.23 K23-d, ruling 5's interim)", () => {
  const ITEM = { memoryId: 'keyring-memory-educat1on', itemKey: 'credential/urn%3Auuid%3Adegree' }
  const OTHER_ITEM = { memoryId: 'keyring-memory-educat1on', itemKey: 'credential/urn%3Auuid%3Amember' }
  const TEXT =
    'Keyring: "Degree" was revoked, so it has been removed from the memory "Education". Stop using what it said.'
  const lineKey = (item: typeof ITEM) => `credential-removed|${item.memoryId}|${item.itemKey}`
  // P1's (7.23): the repair resends the line only with the switch on; on here, off in the case that says so.
  beforeEach(() => {
    setAgentConnectEnabled(true)
    setAgentRoomsEnabled(true)
  })
  afterEach(() => {
    setAgentRoomsEnabled(false)
    setAgentConnectEnabled(false)
  })

  it('with the P1 switch off the repair leaves the line unsent, and sends it once the switch is on', async () => {
    const t = await lineSetup()
    t.answerWith(async () => ({ result: 'unreachable', reason: 'transport' }))
    await t.control.sendCredentialRemoved(t.record.id, TEXT, ITEM)
    t.answerWith(async (plaintext) => ({ result: 'sent', id: plaintext.id!, settled: 'fenced' as const }))
    setAgentRoomsEnabled(false)
    expect(await t.control.resendPending()).toEqual({ sent: [], pending: [], dropped: [] })
    expect(t.sent).toHaveLength(1)
    // control: the switch on, the same repair sends it.
    setAgentRoomsEnabled(true)
    expect((await t.control.resendPending()).sent).toEqual([`${t.record.id} ${ENVELOPE_TYPE.chat}`])
    expect(t.sent).toHaveLength(2)
  })

  /** The chat module's events, in memory: where the phone keeps the line. */
  async function lineSetup() {
    const store = fakeLines()
    const t = setup({ lines: store.lines })
    const { record } = await connectedWithGrant(t)
    return { ...t, ...store, record }
  }

  it('on the default path (no lines fake) the line reaches an open chat: the store hears it, with no re-read', async () => {
    // The agent as credo wires it for this: the chat module's real ChatEventRepository over a storage service, and an
    // EventEmitter whose emit feeds agent.events.observable, which chatEventsStore follows. Any other token falls back
    // to the suite's signer.
    const t = setup()
    const { record } = await connectedWithGrant(t)
    const agent = t.deps.agent as unknown as Record<string, unknown>
    const signer = (agent.dependencyManager as { resolve: (token: unknown) => unknown }).resolve
    const saved: ChatEventRecord[] = []
    const events = new Subject<BaseEvent>()
    const registrations = new Map<unknown, { useFactory: (c: unknown) => unknown }>()
    const singletons = new Map<unknown, unknown>([
      [EventEmitter, { emit: (_ctx: unknown, event: BaseEvent) => events.next(event) }],
      [
        InjectionSymbols.StorageService,
        {
          save: async (_ctx: unknown, r: ChatEventRecord) => void saved.push(r),
          getAll: async () => [...saved],
          findByQuery: async (_ctx: unknown, _cls: unknown, query: Record<string, string>) =>
            saved.filter((r) =>
              Object.entries(query).every(([k, v]) => (r.getTags() as unknown as Record<string, unknown>)[k] === v)
            ),
        },
      ],
    ])
    const container = {
      isRegistered: (token: unknown) => registrations.has(token) || singletons.has(token),
      register: (token: unknown, provider: { useFactory: (c: unknown) => unknown }) =>
        void registrations.set(token, provider),
      resolve: (token: unknown): unknown => {
        if (singletons.has(token)) return singletons.get(token)
        const registration = registrations.get(token)
        if (!registration) return signer(token)
        const instance = registration.useFactory(container)
        singletons.set(token, instance)
        return instance
      },
    }
    Object.assign(agent, {
      context: {},
      dependencyManager: { container, resolve: container.resolve },
      events: { observable: (type: string) => events.pipe(filter((e) => e.type === type)) },
    })
    chatEventsStore.attach(t.deps.agent)
    try {
      const connectionId = record.chatConnectionId as string
      // The store's first read of every event is async: wait for it, so what follows is the event path alone.
      for (let i = 0; i < 100 && chatEventsStore.chat(connectionId) === undefined; i++)
        await new Promise((r) => setTimeout(r, 5))
      expect(chatEventsStore.chat(connectionId)).toEqual([])

      // CONTROL: a record written straight to storage, with no RecordSaved, is not heard; only the event moves the store.
      saved.push(new ChatEventRecord({ connectionId, role: 'sent', eventId: 'unheard', eventType: 'message' } as never))
      expect(chatEventsStore.chat(connectionId)).toEqual([])

      expect(await t.control.sendCredentialRemoved(record.id, TEXT, ITEM)).toMatchObject({ result: 'sent' })
      const heard = chatEventsStore.chat(connectionId) ?? []
      expect(heard).toHaveLength(1)
      expect(heard[0].getTag('agentKeyringLine')).toBe('credentialRemoved')
      expect(heard[0].content?.text).toBe(TEXT)
    } finally {
      chatEventsStore.forget()
    }
  })

  it('sends one keyring/chat/1.0 message carrying the text, which the agent reads as a chat message', async () => {
    const t = await lineSetup()
    expect(await t.control.sendCredentialRemoved(t.record.id, TEXT, ITEM)).toMatchObject({ result: 'sent' })
    expect(t.sent).toHaveLength(1)
    const sent = body(t.sent[0].plaintext)
    expect(sent.type).toBe(ENVELOPE_TYPE.chat)
    expect((await t.agentReads(t.sent[0].plaintext)).result).toBe('ok')
    const parsed = parseChatEvent(sent.payload, { now: t.now() })
    expect(parsed.ok && parsed.event.type === 'message' ? parsed.event.content?.text : undefined).toBe(TEXT)
  })

  it('writes its intent before the send, and marks it sent after', async () => {
    const t = await lineSetup()
    let atSend: unknown
    t.answerWith(async (plaintext) => {
      atSend = await t.control.intentFor(t.record.id, ENVELOPE_TYPE.chat, lineKey(ITEM))
      return { result: 'sent', id: plaintext.id!, settled: 'fenced' as const }
    })
    await t.control.sendCredentialRemoved(t.record.id, TEXT, ITEM)
    expect(atSend).toMatchObject({ agentId: t.record.id, type: ENVELOPE_TYPE.chat, lineKey: lineKey(ITEM) })
    expect(atSend).not.toHaveProperty('sentAt')
    expect(await t.control.intentFor(t.record.id, ENVELOPE_TYPE.chat, lineKey(ITEM))).toMatchObject({
      sentAt: expect.any(String),
    })
  })

  it("keeps the line in the agent chat on the phone once, tagged as Keyring's", async () => {
    const t = await lineSetup()
    await t.control.sendCredentialRemoved(t.record.id, TEXT, ITEM)
    expect(t.saved).toHaveLength(1)
    const [line] = t.saved
    expect(line).toMatchObject({ connectionId: `agent-chat:${t.record.id}`, role: 'sent', eventType: 'message' })
    expect(line.content?.text).toBe(TEXT)
    expect(line.getTag(KEYRING_LINE_TAG)).toBe('credentialRemoved')
    expect(line.eventId).toBe(body(t.sent[0].plaintext).payload.eventId)
    // control: no delivery tag, so the chat neither counts it toward the stop at 20 nor resends it itself.
    expect(line.getTag('agentDelivery')).toBeUndefined()
  })

  it('a second call for the same item sends the same document and keeps no second line', async () => {
    const t = await lineSetup()
    await t.control.sendCredentialRemoved(t.record.id, TEXT, ITEM)
    await t.control.sendCredentialRemoved(t.record.id, 'other words', ITEM)
    const [first, again] = t.sent.map((s) => body(s.plaintext))
    expect(again.id).toBe(first.id)
    expect(again.payload).toEqual(first.payload)
    expect(t.saved).toHaveLength(1)
  })

  it('control: another item is its own intent and its own line', async () => {
    const t = await lineSetup()
    await t.control.sendCredentialRemoved(t.record.id, TEXT, ITEM)
    await t.control.sendCredentialRemoved(t.record.id, TEXT, OTHER_ITEM)
    const [first, second] = t.sent.map((s) => body(s.plaintext))
    expect(second.id).not.toBe(first.id)
    expect(second.payload.eventId).not.toBe(first.payload.eventId)
    expect(t.saved).toHaveLength(2)
  })

  it('a line the carrier did not take is resent by the repair, with the same envelope and event id', async () => {
    const t = await lineSetup()
    t.answerWith(async () => ({ result: 'unreachable', reason: 'transport' }))
    await t.control.sendCredentialRemoved(t.record.id, TEXT, ITEM)
    t.answerWith(async (plaintext) => ({ result: 'sent', id: plaintext.id!, settled: 'fenced' as const }))
    expect(await t.control.resendPending()).toEqual({
      sent: [`${t.record.id} ${ENVELOPE_TYPE.chat}`],
      pending: [],
      dropped: [],
    })
    const [first, again] = t.sent.map((s) => body(s.plaintext))
    expect(again.id).toBe(first.id)
    expect(again.payload).toEqual(first.payload)
    expect(t.saved).toHaveLength(1)
    // control: once sent, the repair has nothing left.
    expect(await t.control.resendPending()).toEqual({ sent: [], pending: [], dropped: [] })
  })

  it('a crash keeping the line leaves the intent; the repair keeps the line and sends it', async () => {
    const t = await lineSetup()
    t.failSave(true)
    await expect(t.control.sendCredentialRemoved(t.record.id, TEXT, ITEM)).rejects.toThrow('storage failed')
    expect(t.sent).toHaveLength(0)
    expect(await t.control.intentFor(t.record.id, ENVELOPE_TYPE.chat, lineKey(ITEM))).toBeDefined()
    t.failSave(false)
    expect((await t.control.resendPending()).sent).toEqual([`${t.record.id} ${ENVELOPE_TYPE.chat}`])
    expect(t.saved).toHaveLength(1)
    expect(t.sent).toHaveLength(1)
  })

  it('a revoked agent is never told: nothing is sent, kept or intended', async () => {
    const t = await lineSetup()
    await t.store.update(t.record.id, (r) => ({ ...r, state: 'revoked' }))
    expect(await t.control.sendCredentialRemoved(t.record.id, TEXT, ITEM)).toEqual({ result: 'notActive' })
    expect(t.sent).toHaveLength(0)
    expect(t.saved).toHaveLength(0)
    expect(await t.control.intentFor(t.record.id, ENVELOPE_TYPE.chat, lineKey(ITEM))).toBeUndefined()
  })

  it('a line intent for an agent revoked since is dropped by the repair, never sent', async () => {
    const t = await lineSetup()
    t.answerWith(async () => ({ result: 'unreachable', reason: 'transport' }))
    await t.control.sendCredentialRemoved(t.record.id, TEXT, ITEM)
    await t.store.update(t.record.id, (r) => ({ ...r, state: 'revoked' }))
    t.answerWith(async (plaintext) => ({ result: 'sent', id: plaintext.id!, settled: 'fenced' as const }))
    expect(await t.control.resendPending()).toEqual({
      sent: [],
      pending: [],
      dropped: [`${t.record.id} ${ENVELOPE_TYPE.chat}`],
    })
    expect(await t.control.intentFor(t.record.id, ENVELOPE_TYPE.chat, lineKey(ITEM))).toBeUndefined()
    // control: only the first, unreachable, send went out.
    expect(t.sent).toHaveLength(1)
  })
})

// Sends go only to the agent's confirmed key (confirmedKey, the one check introduce uses for `answered`): under a
// changed key nothing is signed or sent, the intent stays, and it goes once the key is confirmed again.
describe("sends go only to the agent's confirmed key", () => {
  const OFFER = { roomId: 'did:webvh:QmRoom:rooms.example', hostDid: 'did:webvh:QmHost:h.example', tier: 'open' }
  const REMOVED = { memoryId: 'keyring-memory-educat1on', itemKey: 'credential/urn%3Auuid%3Adegree' }
  // Keyring's own line is P1's (7.23): kept in the chat (a lines store) and resent only with the switch on.
  const lined = () => setup({ lines: fakeLines().lines })
  beforeEach(() => {
    setAgentConnectEnabled(true)
    setAgentRoomsEnabled(true)
  })
  afterEach(() => {
    setAgentRoomsEnabled(false)
    setAgentConnectEnabled(false)
  })
  // Every row has all four: a shorter row would hand jest's `done` callback in as the roomId.
  type Kind = [
    string,
    (t: ReturnType<typeof setup>, id: string) => Promise<{ result: string }>,
    EnvelopeType,
    string | undefined,
  ]
  const KINDS: Kind[] = [
    ['settings', (t, id) => t.control.sendSettings(id, { locale: 'en' }), ENVELOPE_TYPE.settings, undefined],
    ['a room offer', (t, id) => t.control.sendRoomOffer(id, OFFER), ENVELOPE_TYPE.roomOffer, OFFER.roomId],
    ['the grant', (t, id) => t.control.sendVdcGrant(id), ENVELOPE_TYPE.vdcGrant, undefined],
    [
      "Keyring's credential-removed line",
      (t, id) => t.control.sendCredentialRemoved(id, 'A credential was removed from a memory.', REMOVED),
      ENVELOPE_TYPE.chat,
      `credential-removed|${REMOVED.memoryId}|${REMOVED.itemKey}`,
    ],
  ]

  it.each(KINDS)(
    '%s under a changed key: not sent, the intent kept; once the key is confirmed again, sent once',
    async (_kind, send, type, roomId) => {
      const t = lined()
      const { record } = await connectedWithGrant(t, { keyChanged: true })
      expect(await send(t, record.id)).toEqual({ result: 'notConfirmed' })
      expect(t.sent).toHaveLength(0)
      const intent = await t.control.intentFor(record.id, type, roomId)
      expect(intent).toBeDefined()
      expect(intent).not.toHaveProperty('sentAt')
      // The repair keeps it while the key is not confirmed.
      expect((await t.control.resendPending()).sent).toEqual([])
      expect(t.sent).toHaveLength(0)
      await t.store.update(record.id, (r) => ({ ...r, keyChanged: false }))
      expect((await t.control.resendPending()).sent).toHaveLength(1)
      expect(t.sent).toHaveLength(1)
      expect((await t.control.intentFor(record.id, type, roomId))?.sentAt).toEqual(expect.any(String))
      expect((await t.control.resendPending()).sent).toEqual([])
    }
  )

  it.each([
    ['under another agent key', (r: AgentConnection) => ({ ...r, agentDid: 'did:key:z6MkAnotherAgentKey' })],
    ['with no answered introduction', (r: AgentConnection) => ({ ...r, introduction: undefined })],
    [
      'with an introduction kept for another chat identity',
      (r: AgentConnection) => ({ ...r, chatDid: 'did:key:z6MkOther' }),
    ],
  ])('the grant %s: not sent', async (_what, change) => {
    const t = lined()
    const { record } = await connectedWithGrant(t)
    await t.store.update(record.id, change as (r: AgentConnection) => AgentConnection)
    expect(await t.control.sendVdcGrant(record.id)).toEqual({ result: 'notConfirmed' })
    expect(t.sent).toHaveLength(0)
  })

  it.each(KINDS)('%s to an agent whose time has ended: not sent', async (_kind, send) => {
    const t = lined()
    const ends = new Date(t.now() + 60_000).toISOString()
    const { record } = await connectedWithGrant(t, { grantType: 'temporary', expiresAt: ends })
    t.advance(2 * 60_000)
    expect(await send(t, record.id)).toEqual({ result: 'notConfirmed' })
    expect(t.sent).toHaveLength(0)
  })

  it("the owner's chat text under a changed key: not sent, nothing signed", async () => {
    const t = lined()
    const { record } = await connectedWithGrant(t, { keyChanged: true })
    expect(await t.control.sendEnvelope(record, ENVELOPE_TYPE.chat, { text: 'hello' })).toEqual({
      result: 'notConfirmed',
    })
    expect(t.sent).toHaveLength(0)
  })

  it('CONTROL: under the confirmed key, each kind goes as before', async () => {
    for (const [, send] of KINDS) {
      const t = lined()
      const { record } = await connectedWithGrant(t)
      expect(await send(t, record.id)).toMatchObject({ result: 'sent' })
      expect(t.sent).toHaveLength(1)
    }
  })

  it('the revoke notice goes to the key the pairing confirmed only: under a changed key it is not sent', async () => {
    const t = lined()
    const { record } = await connectedWithGrant(t, { keyChanged: true })
    expect(await t.control.sendRevoked(record.id)).toEqual({ result: 'notPairingKey' })
    expect(t.sent).toHaveLength(0)
  })
})

describe('chat from a changed key waits until the person decides', () => {
  it('after a changed-key reconcile, a chat message signed by the new key is not shown', async () => {
    const t = setup()
    await connectedWithGrant(t)
    const newKey = didKeySigner()
    // What the app-start reconcile writes for an unwitnessed key change (revoke.ts): the new subject and the flag.
    await t.store.update(t.record.id, (r) => ({ ...r, agentDid: newKey.did, keyChanged: true }))
    const heard: string[] = []
    t.control.onChat(({ envelope }) => {
      heard.push(String(envelope.payload.eventId))
    })
    const receipt = await t.control.receive(
      await t.fromAgent(
        ENVELOPE_TYPE.chat,
        { profile: 'keyring.chat/1', eventId: 'e-new', type: 'message' },
        { signer: newKey }
      )
    )
    expect(heard).toEqual([])
    expect(receipt).toEqual({ result: 'keyChanged', agentId: t.record.id })
  })

  it('a message from the old key is also not shown while the flag is set', async () => {
    const t = setup()
    await connectedWithGrant(t)
    await t.store.update(t.record.id, (r) => ({ ...r, agentDid: 'did:key:z6MkAnotherAgentKey', keyChanged: true }))
    const heard: string[] = []
    t.control.onChat(({ envelope }) => {
      heard.push(String(envelope.payload.eventId))
    })
    await t.control.receive(
      await t.fromAgent(ENVELOPE_TYPE.chat, { profile: 'keyring.chat/1', eventId: 'e-old', type: 'message' })
    )
    expect(heard).toEqual([])
  })
})
