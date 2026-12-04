/**
 * The first chat message goes once the introduction is sent (IN-1286): from a fresh pairing, through the real control,
 * the real introduction and the real chat service. Only the carrier, the VTA's answers and the storage are faked, and
 * the agent is the one the plugin is: it answers nothing to an introduction and speaks only in reply.
 */
import { type Agent, DidKey, TypedArrayEncoder } from '@credo-ts/core'
import type { DidCommV2PlaintextMessage } from '@credo-ts/didcomm'
import { ed25519 } from '@noble/curves/ed25519.js'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { newEventId } from '../../../chat/eventId'
import { ChatEventRecord } from '../../../chat/records/ChatEventRecord'
import { AgentConnectionStore } from '../../store'
import { agentRecord, FIXTURE_NOW } from '../../testing/fixtures'
import type { AgentConnection } from '../../types'
import { agentLabel } from '../agentLabel'
import type { AgentChatPlaintext, CarrierResult } from '../carrier'
import { AgentControl, type AgentControlDeps, type ControlReceipt } from '../control'
import {
  buildEnvelope,
  ENVELOPE_TYPE,
  type EnvelopeType,
  newEnvelopeId,
  signEnvelope,
  verifyEnvelope,
} from '../envelope'
import { confirmedKey, introductionSent } from '../introduce'
import { INTRODUCTION_TYPE } from '../introduction'
import { MemorySeenIdStore } from '../seenIds'
import {
  type AgentChatEvents,
  AgentChatService,
  DELIVERY_REASON_TAG,
  AGENT_CHAT_STOP_AFTER,
  DELIVERY_TAG,
  ENVELOPE_ID_TAG,
  HELD_BACK_TRIES,
  HELD_FOR_TAG,
  HELD_MESSAGE_MAX_AGE_MS,
  LOG_PREFIX,
  NOT_BY_ITSELF,
  WRITTEN_FOR_TAG,
} from '../useAgentChat'

const VTA = 'did:webvh:QmVta:vta.example.org'
const MEDIATOR = 'did:peer:2.owners-mediator'
const SECOND = 1000

function didKey() {
  const secret = ed25519.utils.randomSecretKey()
  const did = `did:key:z${TypedArrayEncoder.toBase58(new Uint8Array([0xed, 0x01, ...ed25519.getPublicKey(secret)]))}`
  return { did, secret }
}

/** An agent that resolves any did:key locally and signs as whichever of `keys` was asked for last. */
function signer(keys: { did: string; secret: Uint8Array }[], more: object = {}) {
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
    ...more,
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

/** A pairing just finished: an active record under the key it confirmed, never introduced and never heard from. */
async function freshPairing(over: Partial<AgentConnection> = {}, linked: string | null = VTA) {
  const administrator = didKey()
  const chat = didKey()
  const theAgent = didKey()
  const keys = [administrator, chat]
  const phone = signer(keys, {
    genericRecords: memoryGenericRecords(),
    config: { logger: { info: () => undefined, warn: () => undefined, debug: () => undefined } },
  })
  const agentSide = signer([theAgent])
  const store = new AgentConnectionStore(phone)
  const record = agentRecord({ id: theAgent.did, agentDid: theAgent.did, vtaDid: VTA, ...over })
  expect(record).not.toHaveProperty('introduction')
  await store.put(record)
  const clock = { now: FIXTURE_NOW }
  const sent: { to: string; plaintext: AgentChatPlaintext }[] = []
  const carried: AgentConnection[] = []
  const answer: { next: () => CarrierResult | undefined } = { next: () => undefined }
  const carrier = {
    send: jest.fn(async (to: AgentConnection, plaintext: AgentChatPlaintext): Promise<CarrierResult> => {
      const refused = answer.next()
      if (refused) return refused
      sent.push({ to: to.agentDid, plaintext })
      carried.push(to)
      return { result: 'sent', id: plaintext.id as string, settled: 'fenced' }
    }),
    onMessage: jest.fn(() => () => undefined),
  }
  const control = new AgentControl({
    agent: phone,
    store,
    kms: { createDidKey: async () => chat.did },
    carrier: carrier as unknown as AgentControlDeps['carrier'],
    seen: new MemorySeenIdStore(),
    lines: { list: async () => [], save: async () => undefined },
    now: () => clock.now,
  })
  const events = memoryEvents()
  const lines: string[] = []
  const service = new AgentChatService({
    control,
    store,
    events,
    now: () => clock.now,
    ...(linked === null ? {} : { vtaDid: linked }),
    logger: { info: (line) => lines.push(line) },
    setTimer: () => 0,
    clearTimer: () => undefined,
  })
  service.start()
  const introduce = () =>
    control.sendIntroduction(record.id, {
      administratorDid: administrator.did,
      granterDid: async () => administrator.did,
      mediatorDid: async () => MEDIATOR,
    })
  /** What the agent was sent of the chat, read by its own rules. */
  const agentReads = async () => {
    const read: unknown[] = []
    for (const { plaintext } of sent.filter((s) => s.plaintext.type === ENVELOPE_TYPE.chat)) {
      const check = await verifyEnvelope(agentSide, plaintext.body, {
        receiver: theAgent.did,
        issuer: chat.did,
        seen: new MemorySeenIdStore(),
        now: new Date(clock.now),
      })
      read.push(check.result === 'ok' ? (check.envelope.payload.content as { text?: string })?.text : check.result)
    }
    return read
  }
  /** The agent sends a document; what the control made of it. */
  const fromAgent = async (
    type: EnvelopeType,
    payload: Record<string, unknown>,
    options: { at?: number; as?: ReturnType<typeof didKey>; id?: string } = {}
  ): Promise<ControlReceipt> => {
    const by = options.as ?? theAgent
    const unsigned = buildEnvelope({
      type,
      recipient: chat.did,
      payload,
      id: options.id,
      now: new Date(options.at ?? clock.now),
    })
    const envelope = await signEnvelope(signer([by]), unsigned, by.did)
    return control.receive({
      chatDid: chat.did,
      record: await store.get(record.id),
      plaintext: { id: envelope.id, type: envelope.type, body: envelope } as unknown as DidCommV2PlaintextMessage,
    })
  }
  const reply = (text: string) =>
    fromAgent(ENVELOPE_TYPE.chat, {
      profile: 'keyring.chat/1',
      eventId: newEventId(),
      type: 'message',
      clientTs: new Date(clock.now).toISOString(),
      content: { format: 'text/plain', text },
    })
  return {
    administrator,
    chat,
    theAgent,
    store,
    record,
    clock,
    sent,
    answer,
    control,
    service,
    events,
    lines,
    introduce,
    agentReads,
    carried,
    keys,
    /** `change` happens once, after the chat service has read the record and before the control reads it. */
    betweenReads: async (change: () => Promise<unknown>) => {
      const get = store.get.bind(store)
      let reads = 0
      jest.spyOn(store, 'get').mockImplementation(async (id: string) => {
        const found = await get(id)
        if (++reads === 1) await change()
        return found
      })
    },
    fromAgent,
    reply,
    kinds: () => sent.map((s) => s.plaintext.type),
    set: (change: Partial<AgentConnection>) => store.update(record.id, (r) => ({ ...r, ...change })),
    current: async () => (await store.get(record.id)) as AgentConnection,
    messages: async () =>
      (await events.list((await store.get(record.id))?.chatConnectionId ?? ''))
        .filter((e) => e.role === 'sent')
        .map((e) => [e.getTag(DELIVERY_TAG), e.getTag(DELIVERY_REASON_TAG)]),
  }
}

const NOT_YET = { result: 'notSent' }
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve))
}

describe('the first chat message goes once the introduction is sent', () => {
  it('a fresh pairing: introduced, then "Hi" seconds later, and the agent reads it and answers', async () => {
    const t = await freshPairing()
    // Introduced at 0 s, as after a pairing; the agent takes it and sends nothing (the plugin, v0.8.3-fork.3 and .7).
    expect(await t.introduce()).toMatchObject({ result: 'sent' })
    expect(t.kinds()).toEqual([INTRODUCTION_TYPE])
    t.clock.now += 15 * SECOND
    expect(await t.service.send(t.record.id, 'Hi')).toMatchObject({ result: 'sent' })
    expect(await t.agentReads()).toEqual(['Hi'])
    expect(t.sent.every((s) => s.to === t.theAgent.did)).toBe(true)
    // Still not answered: nothing but the chat has gone.
    expect(confirmedKey(await t.current(), t.clock.now)).toBe(false)
    t.clock.now += 5 * SECOND
    expect(await t.reply('Hello')).toMatchObject({ result: 'chat' })
    expect(await t.introduce()).toEqual({ result: 'answered' })
    expect(confirmedKey(await t.current(), t.clock.now)).toBe(true)
    expect(await t.service.send(t.record.id, 'How are you?')).toMatchObject({ result: 'sent' })
    expect(await t.agentReads()).toEqual(['Hi', 'How are you?'])
  })

  it('"Hi" before the introduction waits, and goes by itself, once, when the introduction is sent', async () => {
    const t = await freshPairing()
    expect(await t.service.send(t.record.id, 'Hi')).toMatchObject(NOT_YET)
    expect(await t.service.send(t.record.id, 'Yo')).toMatchObject(NOT_YET)
    expect(t.sent).toEqual([])
    await t.introduce()
    await settle()
    expect(t.kinds()).toEqual([INTRODUCTION_TYPE, ENVELOPE_TYPE.chat, ENVELOPE_TYPE.chat])
    expect(await t.agentReads()).toEqual(['Hi', 'Yo'])
    // Heard from, and introduced again: nothing goes twice.
    t.clock.now += 600 * SECOND
    await t.reply('Hello')
    await t.introduce()
    await settle()
    expect(await t.agentReads()).toEqual(['Hi', 'Yo'])
  })

  it('a message held before goes at the next start, and when the agent is heard from', async () => {
    const t = await freshPairing()
    await t.service.send(t.record.id, 'Hi')
    t.service.stop()
    await t.introduce()
    await settle()
    expect(await t.agentReads()).toEqual([])
    await t.service.start()
    await settle()
    expect(await t.agentReads()).toEqual(['Hi'])
    const u = await freshPairing()
    await u.introduce()
    await u.set({ keyChanged: true })
    await u.service.send(u.record.id, 'Hi')
    await u.set({ keyChanged: false })
    expect(await u.agentReads()).toEqual([])
    u.clock.now += SECOND
    await u.reply('Hello')
    await settle()
    expect(await u.agentReads()).toEqual(['Hi'])
  })

  describe('what waited goes before a new message', () => {
    /** "A" and "B" wait, and nothing has told the chat that they may go: the gate opened without a word. */
    const twoWaiting = async () => {
      const t = await freshPairing()
      for (const text of ['A', 'B']) {
        await t.service.send(t.record.id, text)
        t.clock.now += SECOND
      }
      t.service.stop()
      await t.introduce()
      await settle()
      expect(await t.agentReads()).toEqual([])
      return t
    }

    it('A and B wait, C is written once they may go: A, B, C', async () => {
      const t = await twoWaiting()
      await expect(t.service.send(t.record.id, 'C')).resolves.toMatchObject({ result: 'sent' })
      expect(await t.agentReads()).toEqual(['A', 'B', 'C'])
      await t.service.start()
      await settle()
      expect(await t.agentReads()).toEqual(['A', 'B', 'C'])
    })

    it('a reaction too goes after them', async () => {
      const t = await twoWaiting()
      const [first] = await t.events.list((await t.current()).chatConnectionId as string)
      await t.service.react(t.record.id, first.eventId, '👍')
      expect(t.sent.map(({ plaintext }) => (plaintext.body as { payload?: { type?: string } }).payload?.type)).toEqual(
        expect.arrayContaining(['message', 'message', 'reaction'])
      )
      expect((t.sent.at(-1)?.plaintext.body as { payload?: { type?: string } }).payload?.type).toBe('reaction')
      expect(await t.agentReads()).toEqual(['A', 'B', undefined])
    })

    it('one that cannot go does not hold the new one back, and goes the next time', async () => {
      const t = await twoWaiting()
      let tries = 0
      t.answer.next = () => (++tries === 1 ? { result: 'unreachable', reason: 'signIn', step: 'signIn' } : undefined)
      await t.service.send(t.record.id, 'C')
      expect(await t.agentReads()).toEqual(['C'])
      await t.service.start()
      await settle()
      expect(await t.agentReads()).toEqual(['C', 'A', 'B'])
    })

    it('stored messages that cannot be read for it do not hold the new one back', async () => {
      const t = await twoWaiting()
      const list = t.events.list.bind(t.events)
      let reads = 0
      // The first read is the new message's own (the stop at 20); the second is for what waits.
      jest.spyOn(t.events, 'list').mockImplementation(async (id) => {
        if (++reads === 2) throw new Error('storage')
        return list(id)
      })
      await expect(t.service.send(t.record.id, 'C')).resolves.toMatchObject({ result: 'sent' })
      expect(await t.agentReads()).toEqual(['C'])
    })

    it('CONTROL: while they may not go, the new one waits after them', async () => {
      const t = await freshPairing()
      for (const text of ['A', 'B', 'C']) {
        await t.service.send(t.record.id, text)
        t.clock.now += SECOND
      }
      expect(await t.agentReads()).toEqual([])
      await t.introduce()
      await settle()
      expect(await t.agentReads()).toEqual(['A', 'B', 'C'])
    })
  })

  describe('what a stop in the middle left goes in the order it was written', () => {
    type Pairing = Awaited<ReturnType<typeof freshPairing>>
    /** A message as a stop between the record and the answer leaves it. */
    const leftAs = async (
      t: Pairing,
      text: string,
      delivery: 'sending' | 'paced',
      over: Record<string, unknown> = {}
    ) => {
      const current = await t.current()
      const event = new ChatEventRecord({
        connectionId: current.chatConnectionId as string,
        role: 'sent',
        eventId: newEventId(),
        eventType: 'message',
        clientTs: new Date(t.clock.now).toISOString(),
        sentTime: new Date(t.clock.now),
        content: { format: 'text/plain', text },
        tags: {
          [DELIVERY_TAG]: delivery,
          [ENVELOPE_ID_TAG]: newEnvelopeId(),
          [WRITTEN_FOR_TAG]: JSON.stringify([current.chatDid, current.ownerPersonaDid, current.vtaDid]),
        },
        ...over,
      })
      await t.events.save(event)
      t.clock.now += SECOND
      return event
    }
    const introduced = async () => {
      const t = await freshPairing()
      await t.introduce()
      await t.service.send(t.record.id, 'first')
      t.service.stop()
      t.clock.now += SECOND
      return t
    }

    it.each(['sending', 'paced'] as const)('A and B wait, C was left %s: A, B, C', async (delivery) => {
      const t = await freshPairing()
      for (const text of ['A', 'B']) {
        await t.service.send(t.record.id, text)
        t.clock.now += SECOND
      }
      t.service.stop()
      await t.introduce()
      await leftAs(t, 'C', delivery)
      await t.service.start()
      await settle()
      expect(await t.agentReads()).toEqual(['A', 'B', 'C'])
    })

    it('one left sending before one that waits goes before it', async () => {
      const t = await introduced()
      await leftAs(t, 'A', 'sending')
      await t.set({ keyChanged: true })
      await t.service.send(t.record.id, 'B')
      await t.set({ keyChanged: false })
      await t.service.start()
      await settle()
      expect(await t.agentReads()).toEqual(['first', 'A', 'B'])
    })

    const NOT_FOR_NOW: [string, (t: Pairing) => Promise<unknown>, Record<string, unknown>?][] = [
      ["another VTA's agent", (t) => t.set({ vtaDid: 'did:webvh:other' })],
      ['another persona', (t) => t.set({ ownerPersonaDid: 'did:key:another' })],
      ['older than a day', async (t) => (t.clock.now += HELD_MESSAGE_MAX_AGE_MS)],
      ['dated ahead', async (t) => (t.clock.now -= 10 * SECOND)],
      ['not marked with whom it is for', async () => undefined, { tags: undefined }],
    ]
    it.each(
      NOT_FOR_NOW.flatMap(([name, change, over]) =>
        (['sending', 'paced'] as const).map((delivery) => [delivery, name, change, over] as const)
      )
    )('one left %s, %s: not sent by itself, and can be tried again', async (delivery, name, change, over) => {
      const t = await introduced()
      await t.set({ grantType: 'persistent', expiresAt: undefined })
      const event = await leftAs(t, 'A', delivery, {
        ...(over ? { tags: { [DELIVERY_TAG]: delivery, [ENVELOPE_ID_TAG]: newEnvelopeId() } } : {}),
      })
      await change(t)
      await t.service.start()
      await settle()
      expect(await t.agentReads()).toHaveLength(1)
      expect((await t.messages()).at(-1)).toEqual(['notSent', NOT_BY_ITSELF])
      if (name === 'not marked with whom it is for') {
        await t.service.retry(t.record.id, event.eventId)
        expect(await t.agentReads()).toEqual(['first', 'A'])
      }
    })

    it('one that never goes holds the next ones back three times; after that the next ones go before it', async () => {
      const t = await freshPairing()
      const a = (await t.service.send(t.record.id, 'A')) as { eventId: string }
      t.clock.now += SECOND
      await t.service.send(t.record.id, 'B')
      t.service.stop()
      await t.introduce()
      const tried: string[] = []
      const send = t.control.sendEnvelope.bind(t.control)
      let failing = true
      jest.spyOn(t.control, 'sendEnvelope').mockImplementation(async (record, type, payload, options) => {
        tried.push((payload.content as { text: string }).text)
        if (failing && payload.eventId === a.eventId) throw new TypeError('always')
        return send(record, type, payload, options)
      })
      for (let i = 1; i < HELD_BACK_TRIES; i++) {
        await t.service.start()
        await settle()
        t.service.stop()
        expect(await t.agentReads()).toEqual([])
      }
      await t.service.start()
      await settle()
      expect(await t.agentReads()).toEqual(['B'])
      failing = false
      t.service.stop()
      await t.service.start()
      await settle()
      expect(await t.agentReads()).toEqual(['B', 'A'])
      expect(tried).toEqual(['A', 'A', 'A', 'B', 'A'])
    })

    /** "A" waits for the agent and "C" was left behind it, with the chat started while A may not go. */
    const behind = async (delivery: 'sending' | 'paced') => {
      const t = await introduced()
      await t.set({ keyChanged: true })
      await t.service.send(t.record.id, 'A')
      t.clock.now += SECOND
      await leftAs(t, 'C', delivery)
      await t.service.start()
      await settle()
      expect(await t.agentReads()).toEqual(['first'])
      return t
    }
    const heartbeatOf = async (t: Pairing) => {
      await t.fromAgent(ENVELOPE_TYPE.heartbeat, { at: new Date(t.clock.now).toISOString() })
      await settle()
    }

    describe.each(['sending', 'paced'] as const)('one left %s behind one that waits', (delivery) => {
      it('goes after it in the same run, once it may go, and a new one after both', async () => {
        const t = await behind(delivery)
        await t.set({ keyChanged: false })
        t.clock.now += SECOND
        await heartbeatOf(t)
        expect(await t.agentReads()).toEqual(['first', 'A', 'C'])
        await t.service.send(t.record.id, 'D')
        expect(await t.agentReads()).toEqual(['first', 'A', 'C', 'D'])
      })

      it('goes before a new message, with nothing heard between', async () => {
        const t = await behind(delivery)
        await t.set({ keyChanged: false })
        await t.service.send(t.record.id, 'D')
        expect(await t.agentReads()).toEqual(['first', 'A', 'C', 'D'])
      })

      it('goes in the same run once the one before it failed its tries', async () => {
        const t = await behind(delivery)
        await t.set({ keyChanged: false })
        const send = t.control.sendEnvelope.bind(t.control)
        jest.spyOn(t.control, 'sendEnvelope').mockImplementation(async (record, type, payload, options) => {
          if ((payload.content as { text: string }).text === 'A') throw new TypeError('always')
          return send(record, type, payload, options)
        })
        for (let i = 1; i < HELD_BACK_TRIES; i++) {
          t.clock.now += SECOND
          await heartbeatOf(t)
          expect(await t.agentReads()).toEqual(['first'])
        }
        t.clock.now += SECOND
        await heartbeatOf(t)
        expect(await t.agentReads()).toEqual(['first', 'C'])
      })
    })

    it.each(['sending', 'paced'] as const)(
      'one left %s at the stop at 20 goes when a reply lifts it',
      async (delivery) => {
        const t = await freshPairing()
        await t.introduce()
        for (let i = 0; i < AGENT_CHAT_STOP_AFTER; i++) await t.service.send(t.record.id, `m${i}`)
        t.service.stop()
        t.clock.now += SECOND
        await leftAs(t, 'C', delivery)
        await t.service.start()
        await settle()
        expect(await t.agentReads()).toHaveLength(AGENT_CHAT_STOP_AFTER)
        await t.reply('Hello')
        await settle()
        expect((await t.agentReads()).at(-1)).toBe('C')
      }
    )

    /** Started, with `sent` messages at the mediator, 'first' among them. */
    const atTheMediator = async (sent: number) => {
      const t = await introduced()
      await t.service.start()
      await settle()
      for (let i = 1; i < sent; i++) await t.service.send(t.record.id, `m${i}`)
      t.clock.now += SECOND
      return t
    }

    it('around the stop at 20, one that waited for the agent goes before a newer one, and the newer one after the reply', async () => {
      const t = await atTheMediator(AGENT_CHAT_STOP_AFTER - 1)
      await t.set({ keyChanged: true })
      await t.service.send(t.record.id, 'A')
      t.clock.now += SECOND
      await t.service.send(t.record.id, 'B')
      expect(await t.agentReads()).not.toContain('A')
      await t.set({ keyChanged: false })
      await t.service.resume(t.record.id)
      await settle()
      expect((await t.agentReads()).at(-1)).toBe('A')
      await t.reply('Hello')
      await settle()
      expect((await t.agentReads()).slice(-2)).toEqual(['A', 'B'])
    })

    it('around the stop at 20, a paced one goes before a newer one paced after it', async () => {
      const t = await atTheMediator(AGENT_CHAT_STOP_AFTER - 2)
      t.answer.next = () => ({ result: 'paced', retryAt: t.clock.now + 30 * SECOND, retryAfterMs: 30 * SECOND })
      await t.service.send(t.record.id, 'A')
      t.clock.now += SECOND
      await t.service.send(t.record.id, 'B')
      t.answer.next = () => undefined
      await t.service.resume(t.record.id)
      await settle()
      expect((await t.agentReads()).slice(-2)).toEqual(['A', 'B'])
    })

    it('one whose outcome could not be stored goes the next time', async () => {
      const t = await introduced()
      await t.service.start()
      await settle()
      await heartbeatOf(t)
      jest.spyOn(t.events, 'update').mockRejectedValueOnce(new Error('storage'))
      await expect(t.service.send(t.record.id, 'A')).rejects.toThrow('storage')
      const [, a] = (await t.events.list((await t.current()).chatConnectionId as string)).filter(
        (e) => e.role === 'sent'
      )
      a.setTag(DELIVERY_TAG, 'sending')
      t.clock.now += SECOND
      await heartbeatOf(t)
      expect((await t.messages()).at(-1)).toEqual(['sent', 'sent/fenced'])
    })

    it("a paced one that can't go now is kept as not sent, with nothing marking it as waiting", async () => {
      const t = await introduced()
      const current = await t.current()
      const p = await leftAs(t, 'P', 'paced', {
        tags: {
          [DELIVERY_TAG]: 'paced',
          [ENVELOPE_ID_TAG]: newEnvelopeId(),
          [WRITTEN_FOR_TAG]: JSON.stringify([current.chatDid, 'did:key:another-persona', current.vtaDid]),
          [HELD_FOR_TAG]: JSON.stringify([current.chatDid, current.ownerPersonaDid, current.vtaDid]),
        },
      })
      await t.service.start()
      await settle()
      const [kept] = (await t.events.list(current.chatConnectionId as string)).filter((e) => e.eventId === p.eventId)
      expect([kept.getTag(DELIVERY_TAG), kept.getTag(DELIVERY_REASON_TAG)]).toEqual(['notSent', NOT_BY_ITSELF])
      expect(kept.getTag(HELD_FOR_TAG)).toBeUndefined()
      await t.service.resume(t.record.id)
      expect(await t.agentReads()).not.toContain('P')
    })

    it('each is sent on the record as it is then', async () => {
      const t = await introduced()
      await leftAs(t, 'A', 'sending')
      await leftAs(t, 'B', 'sending')
      const send = t.control.sendEnvelope.bind(t.control)
      jest.spyOn(t.control, 'sendEnvelope').mockImplementationOnce(async (...args) => {
        const result = await send(...args)
        await t.set({ ownerPersonaDid: 'did:key:another' })
        return result
      })
      await t.service.start()
      await settle()
      expect(await t.agentReads()).toEqual(['first', 'A'])
      expect((await t.messages()).at(-1)).toEqual(['notSent', NOT_BY_ITSELF])
    })

    it('a paced one is not tried again while the mediator waits, and a new one waits after it', async () => {
      const t = await introduced()
      await t.service.start()
      t.answer.next = () => ({ result: 'paced', retryAt: t.clock.now + 30 * SECOND, retryAfterMs: 30 * SECOND })
      await t.service.send(t.record.id, 'A')
      const tries = jest.spyOn(t.control, 'sendEnvelope')
      t.clock.now += SECOND
      await heartbeatOf(t)
      expect(tries).not.toHaveBeenCalled()
      await t.service.send(t.record.id, 'B')
      expect(tries).toHaveBeenCalledTimes(1)
      t.answer.next = () => undefined
      await t.service.resume(t.record.id)
      expect(await t.agentReads()).toEqual(['first', 'A', 'B'])
    })

    it('one too old to go by itself does not hold the next one back, and one that waited keeps why it waits', async () => {
      const t = await freshPairing({ grantType: 'persistent', expiresAt: undefined })
      await t.service.send(t.record.id, 'old, waiting')
      await leftAs(t, 'old, left', 'sending')
      t.service.stop()
      t.clock.now += HELD_MESSAGE_MAX_AGE_MS
      await t.introduce()
      await leftAs(t, 'new', 'sending')
      await t.service.start()
      await settle()
      expect(await t.agentReads()).toEqual(['new'])
      expect(await t.messages()).toEqual([
        ['notSent', 'notConfirmed'],
        ['notSent', NOT_BY_ITSELF],
        ['sent', 'sent/fenced'],
      ])
    })

    it('one the carrier refuses is not followed by the next one at once: that one goes the next time', async () => {
      const t = await introduced()
      await leftAs(t, 'A', 'sending')
      await leftAs(t, 'B', 'sending')
      let tries = 0
      t.answer.next = () => (++tries === 1 ? { result: 'refused', code: 'http 403' } : undefined)
      await t.service.start()
      await settle()
      expect(await t.agentReads()).toEqual(['first'])
      t.service.stop()
      await t.service.start()
      await settle()
      expect(await t.agentReads()).toEqual(['first', 'B'])
    })

    it('CONTROL: the VTA linked now not known: nothing goes by itself, also to a record that names none', async () => {
      const t = await freshPairing({}, null)
      await t.introduce()
      await t.service.send(t.record.id, 'first')
      t.service.stop()
      await t.set({ vtaDid: undefined } as never)
      t.clock.now += SECOND
      await leftAs(t, 'A', 'sending')
      await t.service.start()
      await settle()
      expect((await t.messages()).at(-1)).toEqual(['notSent', NOT_BY_ITSELF])
    })

    it('CONTROL: waiting for the mediator is no failed try, however often', async () => {
      const t = await introduced()
      await leftAs(t, 'A', 'sending')
      await leftAs(t, 'B', 'sending')
      t.answer.next = () => ({ result: 'paced', retryAt: t.clock.now + 30 * SECOND, retryAfterMs: 30 * SECOND })
      const tried: string[] = []
      const send = t.control.sendEnvelope.bind(t.control)
      jest.spyOn(t.control, 'sendEnvelope').mockImplementation(async (record, type, payload, options) => {
        tried.push((payload.content as { text: string }).text)
        return send(record, type, payload, options)
      })
      for (let i = 0; i < HELD_BACK_TRIES + 2; i++) {
        await t.service.start()
        await settle()
        t.service.stop()
      }
      expect(tried).toEqual(Array(HELD_BACK_TRIES + 2).fill('A'))
    })

    it('CONTROL: waiting for the agent is no failed try, however often', async () => {
      const t = await freshPairing()
      for (const text of ['A', 'B']) {
        await t.service.send(t.record.id, text)
        t.clock.now += SECOND
      }
      for (let i = 0; i < HELD_BACK_TRIES + 2; i++) {
        t.service.stop()
        await t.service.start()
        await settle()
      }
      const tries = jest.spyOn(t.control, 'sendEnvelope')
      t.service.stop()
      await t.service.start()
      await settle()
      expect(tries).toHaveBeenCalledTimes(1)
    })
  })

  describe('the new message is asked about again after what waited went', () => {
    const CHANGES: [string, (t: Awaited<ReturnType<typeof freshPairing>>) => unknown][] = [
      ['another persona', (t) => t.set({ ownerPersonaDid: 'did:key:another' })],
      ['the agent removed', (t) => t.store.remove(t.record.id)],
      ['the agent not readable', (t) => void jest.spyOn(t.store, 'get').mockRejectedValue(new Error('storage'))],
      [
        'the agent at another version',
        (t) =>
          t.fromAgent('https://trusttasks.org/spec/keyring/chat/9.0' as EnvelopeType, {}, {}).then((r) => {
            if (r.result !== 'refused' || r.refusal !== 'versionMismatch') throw new Error(JSON.stringify(r))
          }),
      ],
    ]
    it.each([...CHANGES, ['CONTROL: nothing changed', () => undefined] as (typeof CHANGES)[number]])(
      '%s',
      async (name, change) => {
        const t = await freshPairing()
        await t.service.send(t.record.id, 'A')
        t.clock.now += SECOND
        const connection = (await t.current()).chatConnectionId as string
        // The gate opens with nobody told, so A waits for the next message.
        t.service.stop()
        await t.introduce()
        await t.service.start()
        await settle()
        await t.set({ keyChanged: true })
        await t.service.send(t.record.id, 'B')
        await t.set({ keyChanged: false })
        t.clock.now += SECOND
        const send = t.control.sendEnvelope.bind(t.control)
        jest.spyOn(t.control, 'sendEnvelope').mockImplementationOnce(async (...args) => {
          const result = await send(...args)
          await change(t)
          return result
        })
        const result = await t.service.send(t.record.id, 'C')
        const control = name.startsWith('CONTROL')
        expect(result).toMatchObject({ result: control ? 'sent' : 'notSent' })
        expect(await t.agentReads()).toEqual(control ? ['A', 'B', 'C'] : ['A', 'B'])
        const last = (await t.events.list(connection)).filter((e) => e.role === 'sent').at(-1)
        expect(last?.getTag(DELIVERY_REASON_TAG)).toBe(control ? 'sent/fenced' : NOT_BY_ITSELF)
      }
    )
  })

  describe('a heartbeat, read by the control', () => {
    const heartbeat = (t: Awaited<ReturnType<typeof freshPairing>>) =>
      t.fromAgent(ENVELOPE_TYPE.heartbeat, { at: new Date(t.clock.now).toISOString() })

    it('sends what waited', async () => {
      const t = await freshPairing()
      await t.introduce()
      await t.set({ keyChanged: true })
      await t.service.send(t.record.id, 'Hi')
      await t.set({ keyChanged: false })
      await settle()
      expect(await t.agentReads()).toEqual([])
      t.clock.now += SECOND
      expect(await heartbeat(t)).toMatchObject({ result: 'heartbeat' })
      await settle()
      expect(await t.agentReads()).toEqual(['Hi'])
    })

    it('reads no stored message once none waits, and does again when one does', async () => {
      const t = await freshPairing()
      await t.introduce()
      await settle()
      await t.service.send(t.record.id, 'Yo')
      await heartbeat(t)
      await settle()
      const list = jest.spyOn(t.events, 'list')
      t.clock.now += SECOND
      await heartbeat(t)
      await settle()
      expect(list).not.toHaveBeenCalled()
      await t.set({ keyChanged: true })
      await t.service.send(t.record.id, 'Hi')
      await t.set({ keyChanged: false })
      t.clock.now += SECOND
      await heartbeat(t)
      await settle()
      expect(await t.agentReads()).toEqual(['Yo', 'Hi'])
    })

    it.each([
      ['one that waited has gone', undefined],
      ['one the carrier could not send is left', { result: 'unreachable', reason: 'signIn', step: 'signIn' } as const],
    ])('reads no stored message once %s', async (_name, failure) => {
      const t = await freshPairing()
      if (failure) {
        await t.introduce()
        t.answer.next = () => failure
      }
      await t.service.send(t.record.id, 'Hi')
      if (!failure) await t.introduce()
      await settle()
      t.clock.now += SECOND
      await heartbeat(t)
      await settle()
      const list = jest.spyOn(t.events, 'list')
      t.clock.now += SECOND
      await heartbeat(t)
      await settle()
      expect(list).not.toHaveBeenCalled()
    })

    it('CONTROL: one that waits and may not go yet is looked for each time', async () => {
      const t = await freshPairing()
      await t.introduce()
      await t.set({ keyChanged: true })
      await t.service.send(t.record.id, 'Hi')
      for (let i = 0; i < 2; i++) {
        t.clock.now += SECOND
        await heartbeat(t)
        await settle()
      }
      await t.set({ keyChanged: false })
      t.clock.now += SECOND
      await heartbeat(t)
      await settle()
      expect(await t.agentReads()).toEqual(['Hi'])
    })
  })

  it("what came of a send is stored even when the record can't be read again after it", async () => {
    const t = await freshPairing()
    const get = t.store.get.bind(t.store)
    let failNext = false
    const send = t.control.sendEnvelope.bind(t.control)
    jest.spyOn(t.control, 'sendEnvelope').mockImplementationOnce(async (...args) => {
      const result = await send(...args)
      failNext = true
      return result
    })
    jest.spyOn(t.store, 'get').mockImplementation(async (id: string) => {
      if (failNext) {
        failNext = false
        throw new Error('storage')
      }
      return get(id)
    })
    await expect(t.service.send(t.record.id, 'Hi')).resolves.toMatchObject({ result: 'notSent' })
    expect((await t.messages()).at(-1)).toEqual(['notSent', 'notConfirmed'])
  })

  it('a held message goes once, also when it is tried again at the same moment', async () => {
    const t = await freshPairing()
    const { eventId } = (await t.service.send(t.record.id, 'Hi')) as { eventId: string }
    const introduced = t.introduce()
    await Promise.allSettled([introduced, introduced.then(() => t.service.retry(t.record.id, eventId))])
    await settle()
    expect(await t.agentReads()).toEqual(['Hi'])
    await expect(t.service.retry(t.record.id, eventId)).rejects.toThrow()
    expect(await t.agentReads()).toEqual(['Hi'])
  })

  it.each([
    ['a day old: goes', HELD_MESSAGE_MAX_AGE_MS, ['Hi']],
    ['older: waits for its "Try again"', HELD_MESSAGE_MAX_AGE_MS + 1, []],
  ])('a held message %s', async (_name, age, read) => {
    const t = await freshPairing({ grantType: 'persistent', expiresAt: undefined })
    const { eventId } = (await t.service.send(t.record.id, 'Hi')) as { eventId: string }
    t.clock.now += age
    await t.introduce()
    await settle()
    expect(await t.agentReads()).toEqual(read)
    if (read.length === 0) {
      expect(await t.service.retry(t.record.id, eventId)).toMatchObject({ result: 'sent' })
      expect(await t.agentReads()).toEqual(['Hi'])
    }
  })

  it("the introduction sent says nothing of the agent's version: one at another version stays so", async () => {
    const t = await freshPairing()
    await t.introduce()
    t.clock.now += SECOND
    const body = { version: '2.0', profile: 'keyring.chat/1', eventId: newEventId(), type: 'message' }
    const unsigned = buildEnvelope({
      type: ENVELOPE_TYPE.chat,
      recipient: t.chat.did,
      payload: body,
      now: new Date(t.clock.now),
    })
    const other = { ...unsigned, type: 'keyring/chat/2.0', payload: { ...unsigned.payload, version: '2.0' } }
    const signed = await signEnvelope(signer([t.theAgent]), other as never, t.theAgent.did)
    const receipt = await t.control.receive({
      chatDid: t.chat.did,
      record: await t.store.get(t.record.id),
      plaintext: { id: signed.id, type: signed.type, body: signed } as unknown as DidCommV2PlaintextMessage,
    })
    expect(receipt).toMatchObject({ result: 'refused', refusal: 'versionMismatch' })
    expect(t.service.versionMismatch(t.record.id)).toBe(true)
    t.clock.now += 600 * SECOND
    expect(await t.introduce()).toMatchObject({ result: 'sent' })
    await settle()
    expect(t.service.versionMismatch(t.record.id)).toBe(true)
  })

  it.each<[string, string | null]>([
    ['of another VTA', 'did:webvh:QmOther:other.example.org'],
    ['when the VTA linked now is not known', null],
  ])('CONTROL: what waits for an agent %s is not sent by itself', async (_name, linked) => {
    const t = await freshPairing({}, linked)
    await t.service.send(t.record.id, 'Hi')
    await t.introduce()
    await settle()
    t.clock.now += SECOND
    await t.reply('Hello')
    t.service.stop()
    await t.service.start()
    await settle()
    expect(await t.agentReads()).toEqual([])
  })

  it.each<[string, (key: string) => Partial<AgentConnection>]>([
    ['another persona', () => ({ ownerPersonaDid: 'did:webvh:persona.example:other' })],
    ['another chat identity', (key) => ({ chatDid: key })],
  ])('CONTROL: what was written under an earlier pairing is not sent under %s', async (_name, change) => {
    const t = await freshPairing()
    await t.service.send(t.record.id, 'Hi')
    const another = didKey()
    t.keys.push(another)
    await t.set(change(another.did))
    expect(await t.introduce()).toMatchObject({ result: 'sent' })
    await settle()
    expect(t.kinds()).toEqual([INTRODUCTION_TYPE])
    // What is written now goes.
    expect(await t.service.send(t.record.id, 'Hi again')).toMatchObject({ result: 'sent' })
  })

  it('CONTROL: the same for another VTA, though it is the one linked now', async () => {
    const t = await freshPairing({ vtaDid: 'did:webvh:QmFirst:first.example.org' })
    await t.service.send(t.record.id, 'Hi')
    await t.set({ vtaDid: VTA })
    expect(await t.introduce()).toMatchObject({ result: 'sent' })
    await settle()
    expect(t.kinds()).toEqual([INTRODUCTION_TYPE])
  })

  it('what a message was written for is not marked again when it waits a second time', async () => {
    const t = await freshPairing()
    const { eventId } = (await t.service.send(t.record.id, 'Hi')) as { eventId: string }
    await t.set({ ownerPersonaDid: 'did:webvh:persona.example:other' })
    expect(await t.service.retry(t.record.id, eventId)).toMatchObject(NOT_YET)
    await t.introduce()
    await settle()
    expect(t.kinds()).toEqual([INTRODUCTION_TYPE])
  })

  it('the same for its first chat identity, made after it was written', async () => {
    const t = await freshPairing()
    const { eventId } = (await t.service.send(t.record.id, 'Hi')) as { eventId: string }
    const another = didKey()
    t.keys.push(another)
    await t.set({ chatDid: another.did })
    expect(await t.service.retry(t.record.id, eventId)).toMatchObject(NOT_YET)
    await t.introduce()
    await settle()
    expect(t.kinds()).toEqual([INTRODUCTION_TYPE])
  })

  it('a message changed under while it was being written waits for no one: it keeps its "Try again"', async () => {
    const t = await freshPairing()
    await t.betweenReads(() => t.set({ ownerPersonaDid: 'did:webvh:persona.example:other' }))
    const { eventId } = (await t.service.send(t.record.id, 'Hi')) as { eventId: string }
    await t.introduce()
    await settle()
    expect(t.kinds()).toEqual([INTRODUCTION_TYPE])
    expect(await t.service.retry(t.record.id, eventId)).toMatchObject({ result: 'sent' })
  })

  it('CONTROL: one an earlier bundle left not sent (283.18 to 283.20) keeps its "Try again", and is not sent by itself', async () => {
    const t = await freshPairing()
    const { eventId } = (await t.service.send(t.record.id, 'Hi')) as { eventId: string }
    const connection = (await t.current()).chatConnectionId as string
    const [event] = await t.events.list(connection)
    event.setTag(HELD_FOR_TAG, undefined as never)
    event.setTag(WRITTEN_FOR_TAG, undefined as never)
    await t.events.update(event)
    // Tried while it still waits, and at a start: it is not marked by that.
    expect(await t.service.retry(t.record.id, eventId)).toMatchObject(NOT_YET)
    t.service.stop()
    await t.service.start()
    await t.introduce()
    await settle()
    expect(t.kinds()).toEqual([INTRODUCTION_TYPE])
    expect(await t.service.retry(t.record.id, eventId)).toMatchObject({ result: 'sent' })
    expect(await t.agentReads()).toEqual(['Hi'])
  })

  it('CONTROL: a held message dated ahead of the phone is not sent by itself', async () => {
    const t = await freshPairing({ grantType: 'persistent', expiresAt: undefined })
    t.clock.now += 60 * SECOND
    await t.service.send(t.record.id, 'Hi')
    t.clock.now -= 30 * SECOND
    await t.introduce()
    await settle()
    expect(await t.agentReads()).toEqual([])
  })

  it('in order also after a try that failed: the one that failed is first again', async () => {
    const u = await freshPairing()
    await u.service.send(u.record.id, 'one')
    await u.service.send(u.record.id, 'two')
    let refused = 0
    u.answer.next = () =>
      u.sent.length === 1 && refused++ === 0 ? { result: 'unreachable', reason: 'transport' } : undefined
    await u.introduce()
    await settle()
    expect(await u.agentReads()).toEqual([])
    u.clock.now += SECOND
    await u.reply('Hello')
    await settle()
    expect(await u.agentReads()).toEqual(['one', 'two'])
  })

  describe('the record is read again at the send', () => {
    it.each<[string, Partial<AgentConnection>]>([
      ['marked changed', { keyChanged: true }],
      ['revoked', { state: 'revoked' }],
      ['another one now', { agentDid: didKey().did }],
    ])('%s between the chat and the send: nothing goes', async (_name, change) => {
      const t = await freshPairing()
      await t.introduce()
      const before = t.sent.length
      await t.betweenReads(() => t.set(change))
      expect(await t.service.send(t.record.id, 'Hi')).toMatchObject(NOT_YET)
      expect(t.sent).toHaveLength(before)
    })

    it('the same for an agent that has answered', async () => {
      const t = await freshPairing()
      await t.introduce()
      t.clock.now += SECOND
      await t.reply('Hello')
      await t.introduce()
      expect(confirmedKey(await t.current(), t.clock.now)).toBe(true)
      const before = t.sent.length
      await t.betweenReads(() => t.set({ keyChanged: true }))
      expect(await t.service.send(t.record.id, 'Hi')).toMatchObject(NOT_YET)
      expect(t.sent).toHaveLength(before)
    })

    it('removed between the chat and the send: nothing goes, to the removed one either', async () => {
      const t = await freshPairing()
      await t.introduce()
      const before = t.sent.length
      await t.betweenReads(() => t.store.remove(t.record.id))
      expect(await t.service.send(t.record.id, 'Hi')).toMatchObject(NOT_YET)
      expect(t.sent).toHaveLength(before)
    })

    it('CONTROL: the notice of its revoke still goes to a removed agent', async () => {
      const t = await freshPairing()
      await t.introduce()
      const removed = { ...(await t.current()), state: 'revoking' as const }
      await t.store.remove(t.record.id)
      const before = t.sent.length
      const sent = await t.control.sendEnvelope(removed, ENVELOPE_TYPE.revoked, {
        revokedAt: new Date(t.clock.now).toISOString(),
      })
      expect(sent).toMatchObject({ result: 'sent' })
      expect(t.sent.slice(before).map((s) => s.to)).toEqual([t.theAgent.did])
      expect(
        await t.control.sendEnvelope({ ...removed, keyChanged: true }, ENVELOPE_TYPE.revoked, { revokedAt: 'x' })
      ).toEqual({ result: 'notConfirmed' })
    })

    it('what goes is for, and is carried to, the record as it is read then', async () => {
      const t = await freshPairing()
      await t.introduce()
      await t.betweenReads(() => t.set({ name: 'Renamed meanwhile' }))
      expect(await t.service.send(t.record.id, 'Hi')).toMatchObject({ result: 'sent' })
      expect(t.carried[t.carried.length - 1].name).toBe('Renamed meanwhile')
    })
  })

  it("a send that throws is said by its error's name, and no name of anything", async () => {
    const t = await freshPairing()
    await t.introduce()
    t.answer.next = () => {
      throw new TypeError(`about ${t.theAgent.did}`)
    }
    expect(await t.service.send(t.record.id, 'Hi')).toMatchObject(NOT_YET)
    expect(t.lines).toEqual([
      `${LOG_PREFIX} a send to ${agentLabel(t.record.id)} failed: TypeError`,
      `${LOG_PREFIX} a message to ${agentLabel(t.record.id)}: notSent (beforeCarrier)`,
    ])
  })

  it('CONTROL: a message the carrier could not send, or refused, is not sent again by itself', async () => {
    for (const carrier of [
      { result: 'unreachable', reason: 'transport' },
      { result: 'refused', code: 'x' },
    ] as unknown as CarrierResult[]) {
      const t = await freshPairing()
      await t.introduce()
      t.answer.next = () => carrier
      await t.service.send(t.record.id, 'Hi')
      t.answer.next = () => undefined
      t.clock.now += SECOND
      await t.reply('Hello')
      await settle()
      expect(await t.agentReads()).toEqual([])
    }
  })

  it('CONTROL: what is held stays held while the agent is marked changed, whatever is heard', async () => {
    const t = await freshPairing()
    await t.introduce()
    await t.set({ keyChanged: true })
    await t.service.send(t.record.id, 'Hi')
    t.clock.now += SECOND
    await t.reply('Hello')
    t.service.stop()
    await t.service.start()
    await settle()
    expect(await t.agentReads()).toEqual([])
  })

  it('each outcome is said with its reason, and no name of anything', async () => {
    const t = await freshPairing()
    await t.service.send(t.record.id, 'the words of it')
    await t.introduce()
    await settle()
    expect(t.lines).toEqual([
      `${LOG_PREFIX} a message to ${agentLabel(t.record.id)}: notSent (notConfirmed)`,
      `${LOG_PREFIX} a message to ${agentLabel(t.record.id)}: sent (sent/fenced)`,
    ])
    for (const name of [t.theAgent.did, t.chat.did, t.administrator.did, VTA, 'the words'])
      expect(JSON.stringify(t.lines)).not.toContain(name)
  })

  describe('CONTROL: a chat message waits', () => {
    it('for an agent never introduced', async () => {
      const t = await freshPairing()
      expect(await t.service.send(t.record.id, 'Hi')).toMatchObject(NOT_YET)
      expect(t.sent).toEqual([])
    })

    it('while the introduction was signed but not taken by the carrier', async () => {
      const t = await freshPairing()
      t.answer.next = () => ({ result: 'unreachable', reason: 'noMediator' })
      await t.introduce()
      t.answer.next = () => undefined
      expect((await t.current()).introduction).toHaveProperty('document')
      expect(await t.service.send(t.record.id, 'Hi')).toMatchObject(NOT_YET)
      expect(t.sent).toEqual([])
    })

    it.each<[string, (t: Awaited<ReturnType<typeof freshPairing>>) => Partial<AgentConnection>]>([
      ['it is marked changed', () => ({ keyChanged: true })],
      ['it is another one now', () => ({ agentDid: didKey().did })],
      ['it has expired', (t) => ({ expiresAt: new Date(t.clock.now - SECOND).toISOString() })],
      ['it is marked expired', () => ({ state: 'expired' })],
      ['it is being revoked', () => ({ state: 'revoking' })],
      ['it is revoked', () => ({ state: 'revoked' })],
      ['its pairing is not finished', () => ({ state: 'notFinished' })],
      ['its pairing is under way', () => ({ state: 'pairing' })],
    ])('once %s', async (_name, change) => {
      const t = await freshPairing()
      await t.introduce()
      const before = t.sent.length
      await t.set(change(t))
      expect(await t.service.send(t.record.id, 'Hi')).toMatchObject(NOT_YET)
      expect(t.sent).toHaveLength(before)
      expect(introductionSent(await t.current(), t.clock.now)).toBe(false)
    })

    it('once its chat identity is another, until that one is introduced', async () => {
      const t = await freshPairing()
      await t.introduce()
      const before = t.sent.length
      await t.set({ chatDid: didKey().did })
      expect(await t.service.send(t.record.id, 'Hi')).toMatchObject(NOT_YET)
      expect(t.sent).toHaveLength(before)
    })

    it('once the introduction kept is for another agent', async () => {
      const t = await freshPairing()
      await t.introduce()
      const before = t.sent.length
      const kept = (await t.current()).introduction as { document: Record<string, unknown> }
      await t.set({ introduction: { ...kept, document: { ...kept.document, recipient: didKey().did } } })
      expect(await t.service.send(t.record.id, 'Hi')).toMatchObject(NOT_YET)
      expect(t.sent).toHaveLength(before)
    })
  })

  describe('CONTROL: everything but a chat message still waits for the answer', () => {
    const grant = { proof: {} } as unknown as AgentConnection['vdcGrant']
    const kinds: [string, (t: Awaited<ReturnType<typeof freshPairing>>) => Promise<unknown>][] = [
      ['settings', (t) => t.control.sendSettings(t.record.id)],
      ['the grant', (t) => t.control.sendVdcGrant(t.record.id)],
      [
        "Keyring's own chat line",
        (t) =>
          t.control.sendCredentialRemoved(t.record.id, 'A credential was removed', { memoryId: 'm', itemKey: 'i' }),
      ],
      [
        'a room offer',
        (t) => t.control.sendRoomOffer(t.record.id, { roomId: 'did:webvh:r', hostDid: VTA, tier: 'open' } as never),
      ],
    ]
    it.each(kinds)('%s', async (_name, send) => {
      const t = await freshPairing({ vdcGrant: grant })
      await t.introduce()
      const before = t.kinds()
      expect(await send(t)).toEqual({ result: 'notConfirmed' })
      expect(t.kinds()).toEqual(before)
      // And goes once the agent is heard from.
      t.clock.now += SECOND
      await t.reply('Hello')
      await t.introduce()
      expect(await send(t)).toMatchObject({ result: 'sent' })
    })
  })

  describe('what counts as the answer', () => {
    it.each<[string, (t: Awaited<ReturnType<typeof freshPairing>>) => Promise<ControlReceipt>]>([
      [
        'a document dated before the introduction',
        (t) => t.fromAgent(ENVELOPE_TYPE.heartbeat, { at: 'x' }, { at: FIXTURE_NOW - 60 * SECOND }),
      ],
      ['a document someone else signed', (t) => t.fromAgent(ENVELOPE_TYPE.heartbeat, { at: 'x' }, { as: didKey() })],
      [
        'a document too old to read',
        (t) => t.fromAgent(ENVELOPE_TYPE.heartbeat, { at: 'x' }, { at: FIXTURE_NOW - 8 * 24 * 3600 * SECOND }),
      ],
      [
        'a document dated ahead of the phone',
        (t) => t.fromAgent(ENVELOPE_TYPE.heartbeat, { at: 'x' }, { at: FIXTURE_NOW + 3600 * SECOND }),
      ],
    ])('not %s', async (_name, hear) => {
      const t = await freshPairing()
      await t.introduce()
      t.clock.now += SECOND
      await hear(t)
      await t.introduce()
      expect(confirmedKey(await t.current(), t.clock.now)).toBe(false)
    })

    it('a document sent twice is read once', async () => {
      const t = await freshPairing()
      await t.introduce()
      t.clock.now += SECOND
      const id = 'urn:uuid:11111111-1111-4111-8111-111111111111'
      const at = t.clock.now
      expect(await t.fromAgent(ENVELOPE_TYPE.heartbeat, { at: 'x' }, { id, at })).toMatchObject({ result: 'heartbeat' })
      expect(await t.fromAgent(ENVELOPE_TYPE.heartbeat, { at: 'x' }, { id, at })).toMatchObject({
        result: 'refused',
        refusal: 'repeated',
      })
    })
  })
})
