/**
 * The agent chat (backlog 2, fb-C4; plan §3.5, §7.9): the record before the send, the stop at 20 and its reset on a
 * reply, a paced send that waits and resumes, the refusal that spends the action, `versionMismatch` from fb-C2's
 * refusals, and replies and reactions as `keyring.chat/1` events stored under the chat's connection id.
 */
import { act, renderHook, waitFor } from '@testing-library/react-native'
import type { Agent } from '@credo-ts/core'
import React from 'react'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { isUnreadKeyringChatEvent } from '../../../../hooks/useUnreadMessages'
import { newEventId } from '../../../chat/eventId'
import { ChatEventRecord } from '../../../chat/records/ChatEventRecord'
import { setAgentConnectEnabled } from '../../agentConnectFlag'
import { setAgentRoomsEnabled } from '../../agentRoomsFlag'
import { AgentConnectionStore } from '../../store'
import { agentRecord, FIXTURE_NOW } from '../../testing/fixtures'
import type { AgentConnection } from '../../types'
import type { CarrierResult } from '../carrier'
import {
  type AgentChatListener,
  type ControlListener,
  type ControlReceipt,
  KEYRING_LINE_TAG,
  type LiveAgentConnection,
} from '../control'
import { ENVELOPE_TYPE, type SignedEnvelope } from '../envelope'
import {
  AGENT_CHAT_STOP_AFTER,
  type AgentChatEvents,
  AgentChatProvider,
  AgentChatService,
  agentChatView,
  CHAT_STRIP_GRACE_MS,
  CHAT_STRIP_UNANSWERED_MS,
  DELIVERY_REASON_TAG,
  WRITTEN_FOR_TAG,
  DELIVERY_TAG,
  ENVELOPE_ID_TAG,
  useAgentChat,
} from '../useAgentChat'

const MINUTE = 60 * 1000
const K_C = 'did:key:z6MkKeyringChat'
const CONNECTION = 'agent-chat:did:key:z6MkNotesHelperFixture'

const NONE: ChatEventRecord[] = []

/** The chat module's storage, in memory: one array per chat, replaced when it changes. */
function memoryEvents(): AgentChatEvents & { byConnection: () => Map<string, ChatEventRecord[]> } {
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
    byConnection: () => byConnection,
  }
}

function setup() {
  const agent = { genericRecords: memoryGenericRecords() } as unknown as Agent
  const store = new AgentConnectionStore(agent)
  const events = memoryEvents()
  const chatListeners = new Set<AgentChatListener>()
  const receiptListeners = new Set<ControlListener>()
  const calls: string[] = []
  let answer: () => CarrierResult = () => ({ result: 'sent', id: 'x', settled: 'fenced' })
  const sendEnvelope = jest.fn(
    async (_record: AgentConnection, _type: string, payload: Record<string, unknown>, options?: { id?: string }) => {
      // What is stored at the moment of the send.
      const stored = (await events.list(CONNECTION)).find((e) => e.eventId === payload.eventId)
      calls.push(`send ${String(payload.eventId)} stored:${stored?.getTag(DELIVERY_TAG) ?? 'no'}`)
      return { ...answer(), envelopeId: options?.id ?? 'none' }
    }
  )
  const control = {
    sendEnvelope,
    onChat: (listener: AgentChatListener) => {
      chatListeners.add(listener)
      return () => chatListeners.delete(listener)
    },
    onReceipt: (listener: ControlListener) => {
      receiptListeners.add(listener)
      return () => receiptListeners.delete(listener)
    },
  }
  const timers: { run: () => void; ms: number }[] = []
  let now = FIXTURE_NOW
  const service = new AgentChatService({
    control: control as never,
    store,
    events,
    vtaDid: agentRecord().vtaDid,
    now: () => now,
    setTimer: (run, ms) => {
      timers.push({ run, ms })
      return timers.length
    },
    clearTimer: () => undefined,
  })
  const record = agentRecord({ chatDid: K_C, chatConnectionId: CONNECTION })

  /** The agent sends a `keyring.chat/1` event, as fb-C3 hands it over once checked. */
  const fromAgent = async (event: Record<string, unknown>) => {
    const current = ((await store.get(record.id)) ?? record) as LiveAgentConnection
    const envelope = { type: ENVELOPE_TYPE.chat, payload: { version: '1.0', profile: 'keyring.chat/1', ...event } }
    for (const listener of chatListeners) {
      await listener({ agentId: record.id, record: current, envelope: envelope as unknown as SignedEnvelope })
    }
  }
  const receipt = (r: ControlReceipt) => receiptListeners.forEach((l) => l(r))

  return {
    service,
    store,
    events,
    record,
    sendEnvelope,
    /** How many listeners the service holds on the control: chat and receipts. */
    listening: () => chatListeners.size + receiptListeners.size,
    calls,
    timers,
    fromAgent,
    receipt,
    answerWith: (next: () => CarrierResult) => {
      answer = next
    },
    advance: (ms: number) => {
      now += ms
    },
    now: () => now,
    stored: () => events.list(CONNECTION),
  }
}

async function started(t: ReturnType<typeof setup>, overrides: Partial<AgentConnection> = {}) {
  await t.store.put({ ...t.record, ...overrides })
  await t.service.start()
  return t
}

const reply = (text = 'noted', extra: Record<string, unknown> = {}) => ({
  eventId: newEventId(),
  type: 'message',
  content: { format: 'text/plain', text },
  ...extra,
})

describe('sending', () => {
  it('stores the event, marked sending, before the send; marks it sent after; the payload is a keyring.chat/1 message', async () => {
    const t = await started(setup())
    const result = await t.service.send(t.record.id, 'What did I save about the trip?')
    expect(result).toMatchObject({ result: 'sent' })
    const [stored] = await t.stored()
    expect(t.calls).toEqual([`send ${stored.eventId} stored:sending`])
    expect(stored.getTag(DELIVERY_TAG)).toBe('sent')
    expect(stored.role).toBe('sent')
    expect(stored.connectionId).toBe(CONNECTION)
    const [record, type, payload, options] = t.sendEnvelope.mock.calls[0]
    expect(record.id).toBe(t.record.id)
    expect(type).toBe(ENVELOPE_TYPE.chat)
    expect(payload).toEqual({
      profile: 'keyring.chat/1',
      eventId: stored.eventId,
      type: 'message',
      clientTs: new Date(FIXTURE_NOW).toISOString(),
      content: { format: 'text/plain', text: 'What did I save about the trip?' },
    })
    expect(options).toEqual({ id: stored.getTag(ENVELOPE_ID_TAG), ownersMessage: true })
  })

  it('a reply carries inReplyTo; a reaction and its removal are events of their own', async () => {
    const t = await started(setup())
    const target = newEventId()
    await t.service.send(t.record.id, 'yes', { inReplyTo: target })
    await t.service.react(t.record.id, target, '👍')
    const reactionId = (await t.stored())[1].eventId
    await t.service.removeReaction(t.record.id, reactionId)
    const payloads = t.sendEnvelope.mock.calls.map((c) => c[2])
    expect(payloads[0]).toMatchObject({ type: 'message', inReplyTo: target })
    expect(payloads[1]).toMatchObject({ type: 'reaction', target, emoji: '👍' })
    expect(payloads[2]).toMatchObject({ type: 'redaction', target: reactionId })
  })

  it('refuses an empty message, and a reaction that is not one emoji of the set', async () => {
    const t = await started(setup())
    expect(() => t.service.send(t.record.id, '')).toThrow(/empty/)
    expect(() => t.service.react(t.record.id, newEventId(), 'not an emoji')).toThrow(/emoji/)
  })

  it('a send for an agent with no record is noRecord, and stores nothing', async () => {
    const t = setup()
    await t.service.start()
    expect(await t.service.send('did:key:z6MkGone', 'hello')).toEqual({ result: 'noRecord' })
    expect(t.events.byConnection().size).toBe(0)
  })

  it("the carrier's own `refused` (a refusal with no case, fb-P1a) is refused too, and never offered again", async () => {
    const t = await started(setup())
    t.answerWith(() => ({ result: 'refused', code: 'w.m.message.anonymous' }))
    const result = await t.service.send(t.record.id, 'hello')
    expect(result).toMatchObject({ result: 'refused' })
    const { eventId } = result as { eventId: string }
    await expect(t.service.retry(t.record.id, eventId)).rejects.toThrow(/not a message to send again/)
    expect(t.sendEnvelope).toHaveBeenCalledTimes(1)
  })

  it('CONTROL: a session that stopped before the send settled is notSent, and is offered again', async () => {
    const t = await started(setup())
    t.answerWith(() => ({ result: 'unreachable', reason: 'unsettled' }))
    expect(await t.service.send(t.record.id, 'hello')).toMatchObject({ result: 'notSent' })
  })

  it('a refused send (closed mediator) is refused, and is never offered again', async () => {
    const t = await started(setup())
    t.answerWith(() => ({ result: 'closedMediator', refused: 'send' }))
    const result = await t.service.send(t.record.id, 'hello')
    expect(result).toMatchObject({ result: 'refused' })
    const eventId = (result as { eventId: string }).eventId
    await expect(t.service.retry(t.record.id, eventId)).rejects.toThrow(/not a message to send again/)
    expect(t.sendEnvelope).toHaveBeenCalledTimes(1)
  })

  it('an unreachable send is notSent, and retry sends it again with the same envelope id', async () => {
    const t = await started(setup())
    t.answerWith(() => ({ result: 'unreachable', reason: 'transport' }))
    const first = await t.service.send(t.record.id, 'hello')
    expect(first).toMatchObject({ result: 'notSent' })
    t.answerWith(() => ({ result: 'sent', id: 'x', settled: 'fenced' }))
    expect(await t.service.retry(t.record.id, (first as { eventId: string }).eventId)).toMatchObject({ result: 'sent' })
    const [a, b] = t.sendEnvelope.mock.calls
    expect(b[3]).toEqual(a[3])
    expect((await t.stored())[0].getTag(DELIVERY_TAG)).toBe('sent')
  })

  it('a send that throws before the carrier is notSent, not left sending', async () => {
    const t = await started(setup())
    t.sendEnvelope.mockRejectedValueOnce(new Error('the KMS is locked'))
    expect(await t.service.send(t.record.id, 'hello')).toMatchObject({ result: 'notSent' })
    expect((await t.stored())[0].getTag(DELIVERY_TAG)).toBe('notSent')
    // Why, by name: it never reached the carrier. Not the error's words.
    expect((await t.stored())[0].getTag(DELIVERY_REASON_TAG)).toBe('beforeCarrier')
  })

  // A message that did not go keeps why, by name, and a later try that goes replaces it.
  it.each([
    [{ result: 'unreachable', reason: 'noMediator', step: 'mediator' }, 'unreachable/noMediator@mediator'],
    [{ result: 'unreachable', reason: 'transport', step: 'selfGrant' }, 'unreachable/transport@selfGrant'],
    [
      { result: 'closedMediator', refused: 'selfGrant', code: 'authorization.acl.not_self_manageable' },
      'closedMediator/selfGrant/authorization.acl.not_self_manageable',
    ],
    [{ result: 'refused', code: 'http 401' }, 'refused/http 401'],
    [{ result: 'sent', id: 'x', settled: 'fenced' }, 'sent/fenced'],
  ])('the message keeps what its send came to: %j', async (answer, name) => {
    const t = await started(setup())
    t.answerWith(() => answer as never)
    await t.service.send(t.record.id, 'hello')
    expect((await t.stored())[0].getTag(DELIVERY_REASON_TAG)).toBe(name)
  })

  it('CONTROL: a message that did not go and then goes says so: the earlier reason is replaced', async () => {
    const t = await started(setup())
    t.answerWith(() => ({ result: 'unreachable', reason: 'noMediator', step: 'mediator' }) as never)
    const first = await t.service.send(t.record.id, 'hello')
    expect((await t.stored())[0].getTag(DELIVERY_REASON_TAG)).toBe('unreachable/noMediator@mediator')
    t.answerWith(() => ({ result: 'sent', id: 'x', settled: 'fenced' }))
    await t.service.retry(t.record.id, (first as { eventId: string }).eventId)
    expect((await t.stored())[0].getTag(DELIVERY_REASON_TAG)).toBe('sent/fenced')
  })
})

describe('the stop at 20 (§3.5)', () => {
  it(`stops after ${AGENT_CHAT_STOP_AFTER} messages with no reply: the next is neither stored nor sent`, async () => {
    const t = await started(setup())
    for (let i = 0; i < AGENT_CHAT_STOP_AFTER; i++) {
      expect(await t.service.send(t.record.id, `m${i}`)).toMatchObject({ result: 'sent' })
    }
    expect(await t.service.send(t.record.id, 'one more')).toEqual({ result: 'stopped' })
    expect(await t.service.react(t.record.id, (await t.stored())[0].eventId, '👍')).toEqual({ result: 'stopped' })
    expect(t.sendEnvelope).toHaveBeenCalledTimes(AGENT_CHAT_STOP_AFTER)
    expect(await t.stored()).toHaveLength(AGENT_CHAT_STOP_AFTER)
    const view = agentChatView(await t.store.get(t.record.id), await t.stored(), {
      now: t.now(),
      versionMismatch: false,
    })
    expect(view).toMatchObject({ unanswered: AGENT_CHAT_STOP_AFTER, stopped: true, state: 'waiting' })
  })

  it('a reply resets it, and sending goes on', async () => {
    const t = await started(setup())
    for (let i = 0; i < AGENT_CHAT_STOP_AFTER; i++) await t.service.send(t.record.id, `m${i}`)
    t.advance(1000)
    await t.fromAgent(reply())
    const view = agentChatView(await t.store.get(t.record.id), await t.stored(), {
      now: t.now(),
      versionMismatch: false,
    })
    expect(view).toMatchObject({ unanswered: 0, stopped: false })
    t.advance(1000)
    expect(await t.service.send(t.record.id, 'thanks')).toMatchObject({ result: 'sent' })
  })

  it('control: one reply clears unanswered', async () => {
    const t = await started(setup())
    await t.service.send(t.record.id, 'a')
    await t.service.send(t.record.id, 'b')
    const before = agentChatView(undefined, await t.stored(), { now: t.now(), versionMismatch: false })
    expect(before.unanswered).toBe(2)
    t.advance(1000)
    await t.fromAgent(reply())
    expect(agentChatView(undefined, await t.stored(), { now: t.now(), versionMismatch: false }).unanswered).toBe(0)
  })

  it('a message that did not reach the mediator does not count', async () => {
    const t = await started(setup())
    t.answerWith(() => ({ result: 'unreachable', reason: 'transport' }))
    for (let i = 0; i < AGENT_CHAT_STOP_AFTER; i++) await t.service.send(t.record.id, `m${i}`)
    expect(agentChatView(undefined, await t.stored(), { now: t.now(), versionMismatch: false }).unanswered).toBe(0)
  })
})

describe("Keyring's own line in the chat (7.23): by Keyring, never the owner's, and only with the P1 switch on", () => {
  /** A credential-removed line as AgentControl.keepLine stores it: sent, no delivery tag, tagged as Keyring's. */
  const keyringLine = (at: number) =>
    new ChatEventRecord({
      connectionId: CONNECTION,
      role: 'sent',
      eventId: newEventId(),
      eventType: 'message',
      clientTs: new Date(at).toISOString(),
      sentTime: new Date(at),
      content: { format: 'text/plain', text: 'Keyring: "Degree" was revoked, so it has been removed.' },
      tags: { [KEYRING_LINE_TAG]: 'credentialRemoved' },
    })
  const view = (events: ChatEventRecord[], now: number) =>
    agentChatView(undefined, events, { now, versionMismatch: false })

  afterEach(() => {
    setAgentRoomsEnabled(false)
    setAgentConnectEnabled(false)
  })

  it('with the switch on, the line reads as byKeyring with no delivery; the owner and the agent are unchanged', async () => {
    setAgentConnectEnabled(true)
    setAgentRoomsEnabled(true)
    const t = await started(setup())
    await t.service.send(t.record.id, 'hello')
    t.advance(1000)
    await t.fromAgent(reply())
    const line = keyringLine(t.now() + 1000)
    const { messages } = view([...(await t.stored()), line], t.now() + 2000)
    const mine = messages?.find((m) => m.eventId === line.eventId)
    expect(mine).toMatchObject({ role: 'sent', byKeyring: true, text: line.content?.text })
    expect(mine).not.toHaveProperty('delivery')
    // control: the owner's message keeps its delivery and is not Keyring's; the agent's reply is neither
    const owner = messages?.find((m) => m.text === 'hello')
    expect(owner).toMatchObject({ role: 'sent', delivery: 'sent' })
    expect(owner).not.toHaveProperty('byKeyring')
    expect(messages?.find((m) => m.role === 'received')).not.toHaveProperty('byKeyring')
  })

  it('with the switch off, the line is left out of the chat; CONTROL: everything else is as it was', async () => {
    setAgentConnectEnabled(true)
    setAgentRoomsEnabled(false)
    const t = await started(setup())
    await t.service.send(t.record.id, 'hello')
    const line = keyringLine(t.now() + 1000)
    const withLine = view([...(await t.stored()), line], t.now() + 2000)
    const without = view(await t.stored(), t.now() + 2000)
    expect(withLine.messages?.some((m) => m.eventId === line.eventId)).toBe(false)
    expect(withLine.messages).toEqual(without.messages)
  })

  it("never counts toward the stop at 20, with the switch on or off; CONTROL: the owner's own message does", async () => {
    setAgentConnectEnabled(true)
    const t = await started(setup())
    const lines = Array.from({ length: AGENT_CHAT_STOP_AFTER }, (_, i) => keyringLine(t.now() + i))
    await t.service.send(t.record.id, 'hello')
    for (const on of [true, false]) {
      setAgentRoomsEnabled(on)
      expect(view(lines, t.now() + 100)).toMatchObject({ unanswered: 0, stopped: false })
      expect(view([...lines, ...(await t.stored())], t.now() + 100).unanswered).toBe(1)
    }
  })
})

describe('pacing (503 e.p.limits.queue.peer)', () => {
  it('a paced send waits for Retry-After, then resumes: every paced message goes, in order, with its envelope id', async () => {
    const t = await started(setup())
    t.answerWith(() => ({ result: 'paced', retryAt: t.now() + 30_000, retryAfterMs: 30_000 }))
    expect(await t.service.send(t.record.id, 'first')).toMatchObject({ result: 'paced' })
    t.advance(1000)
    expect(await t.service.send(t.record.id, 'second')).toMatchObject({ result: 'paced' })
    expect(t.timers).toHaveLength(1)
    expect(t.timers[0].ms).toBe(30_000)

    t.answerWith(() => ({ result: 'sent', id: 'x', settled: 'fenced' }))
    t.advance(30_000)
    await act(async () => {
      t.timers[0].run()
    })
    await waitFor(async () => expect((await t.stored()).every((e) => e.getTag(DELIVERY_TAG) === 'sent')).toBe(true))
    const calls = t.sendEnvelope.mock.calls
    expect(calls.map((c) => (c[2].content as { text: string }).text)).toEqual(['first', 'second', 'first', 'second'])
    expect(calls[2][3]).toEqual(calls[0][3])
    expect(calls[3][3]).toEqual(calls[1][3])
  })

  it('control: a send that was not paced schedules nothing', async () => {
    const t = await started(setup())
    await t.service.send(t.record.id, 'hello')
    expect(t.timers).toHaveLength(0)
  })
})

describe('start: the repair after a crash', () => {
  it('a message left sending (a crash between the record and the send) is sent again with its envelope id', async () => {
    const t = setup()
    await t.store.put(t.record)
    // As a crash leaves it: stored, marked sending, never answered.
    const left = new ChatEventRecord({
      connectionId: CONNECTION,
      role: 'sent',
      eventId: newEventId(),
      eventType: 'message',
      content: { format: 'text/plain', text: 'lost?' },
      sentTime: new Date(FIXTURE_NOW),
      tags: {
        [DELIVERY_TAG]: 'sending',
        [ENVELOPE_ID_TAG]: 'urn:uuid:00000000-0000-4000-8000-0000000000aa',
        [WRITTEN_FOR_TAG]: JSON.stringify([K_C, t.record.ownerPersonaDid, t.record.vtaDid]),
      },
    })
    await t.events.save(left)
    expect(left.getTag(DELIVERY_TAG)).toBe('sending')

    await t.service.start()
    await waitFor(async () => expect((await t.stored())[0].getTag(DELIVERY_TAG)).toBe('sent'))
    expect(t.sendEnvelope.mock.calls[0][3]).toEqual({ id: left.getTag(ENVELOPE_ID_TAG), ownersMessage: true })
  })
})

describe('start: a failed start is tried again (review of #1366)', () => {
  // The root starts the chat again at the next agent screen when its start failed; the only part that can fail is the
  // read of the records, which used to come after the listeners were set, and a set listener ended every later start.
  const leftSending = async (t: ReturnType<typeof setup>) => {
    const left = new ChatEventRecord({
      connectionId: CONNECTION,
      role: 'sent',
      eventId: newEventId(),
      eventType: 'message',
      content: { format: 'text/plain', text: 'lost?' },
      sentTime: new Date(FIXTURE_NOW),
      tags: {
        [DELIVERY_TAG]: 'sending',
        [ENVELOPE_ID_TAG]: 'urn:uuid:00000000-0000-4000-8000-0000000000bb',
        [WRITTEN_FOR_TAG]: JSON.stringify([K_C, t.record.ownerPersonaDid, t.record.vtaDid]),
      },
    })
    await t.events.save(left)
    return left
  }

  it('a start whose read of the records fails rejects; the next start reads again and resends what was left', async () => {
    const t = setup()
    await t.store.put(t.record)
    const left = await leftSending(t)
    const list = jest.spyOn(t.store, 'list').mockRejectedValueOnce(new Error('the store cannot be read now'))
    await expect(t.service.start()).rejects.toThrow('the store cannot be read now')
    expect(t.sendEnvelope).not.toHaveBeenCalled()
    await t.service.start()
    expect(list).toHaveBeenCalledTimes(2)
    await waitFor(async () => expect((await t.stored())[0].getTag(DELIVERY_TAG)).toBe('sent'))
    expect(t.sendEnvelope.mock.calls[0][3]).toEqual({ id: left.getTag(ENVELOPE_ID_TAG), ownersMessage: true })
  })

  it('CONTROL: once a start has succeeded, another start reads nothing again and sends nothing again', async () => {
    const t = setup()
    await t.store.put(t.record)
    await leftSending(t)
    const list = jest.spyOn(t.store, 'list')
    await t.service.start()
    await waitFor(async () => expect((await t.stored())[0].getTag(DELIVERY_TAG)).toBe('sent'))
    await t.service.start()
    expect(list).toHaveBeenCalledTimes(1)
    expect(t.sendEnvelope).toHaveBeenCalledTimes(1)
  })

  it('two starts at once read once', async () => {
    const t = setup()
    await t.store.put(t.record)
    const list = jest.spyOn(t.store, 'list')
    await Promise.all([t.service.start(), t.service.start()])
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('the listeners are set once, whatever the starts: a reply is stored once', async () => {
    const t = setup()
    await t.store.put(t.record)
    jest.spyOn(t.store, 'list').mockRejectedValueOnce(new Error('the store cannot be read now'))
    await t.service.start().catch(() => undefined)
    await t.service.start()
    await t.fromAgent(reply('once'))
    expect((await t.stored()).filter((e) => e.role === 'received')).toHaveLength(1)
  })

  // Review of #1378: a reply stored once did not pin the once-guard (receive drops a repeated eventId), so the
  // listeners themselves are counted.
  it('a failed start and the start after it leave one set of listeners; a stop leaves none, and nothing is stored', async () => {
    const t = setup()
    await t.store.put(t.record)
    jest.spyOn(t.store, 'list').mockRejectedValueOnce(new Error('the store cannot be read now'))
    await t.service.start().catch(() => undefined)
    expect(t.listening()).toBe(2)
    await t.service.start()
    expect(t.listening()).toBe(2)
    t.service.stop()
    expect(t.listening()).toBe(0)
    await t.fromAgent(reply('after the stop'))
    expect((await t.stored()).filter((e) => e.role === 'received')).toHaveLength(0)
  })

  it('after a stop, a start resends again, as a first start does', async () => {
    const t = setup()
    await t.store.put(t.record)
    const list = jest.spyOn(t.store, 'list')
    await t.service.start()
    t.service.stop()
    await t.service.start()
    expect(list).toHaveBeenCalledTimes(2)
  })
})

describe('receiving', () => {
  it('stores a reply as received under the chat’s connection id, with its inReplyTo, and a reaction folds onto its message', async () => {
    const t = await started(setup())
    await t.service.send(t.record.id, 'question')
    const [mine] = await t.stored()
    t.advance(1000)
    await t.fromAgent(reply('answer', { inReplyTo: mine.eventId }))
    await t.fromAgent({ eventId: newEventId(), type: 'reaction', target: mine.eventId, emoji: '👍' })
    const view = agentChatView(undefined, await t.stored(), { now: t.now(), versionMismatch: false })
    expect(view.messages?.map((m) => [m.role, m.text, m.inReplyTo])).toEqual([
      ['sent', 'question', undefined],
      ['received', 'answer', mine.eventId],
    ])
    expect(view.messages?.[0].reactions).toEqual([expect.objectContaining({ author: 'received', emoji: '👍' })])
    expect(view.messages?.[0].delivery).toBe('sent')
  })

  it('a photo from the agent is kept as an unsupported attachment (no photos or files in P0)', async () => {
    const t = await started(setup())
    await t.fromAgent(
      reply('look', {
        attachments: [
          { id: 'a1', mediaType: 'image/png', byteCount: 3, width: 1, height: 1, data: { base64: 'AAAA' } },
        ],
      })
    )
    const [stored] = await t.stored()
    expect(stored.attachments).toEqual([{ unsupported: 'not-saved' }])
    expect(
      agentChatView(undefined, await t.stored(), { now: t.now(), versionMismatch: false }).messages?.[0]
    ).toMatchObject({
      text: 'look',
      unsupportedAttachment: true,
    })
  })

  it('drops a duplicate, a timer change and an event that does not parse', async () => {
    const t = await started(setup())
    const event = reply()
    await t.fromAgent(event)
    await t.fromAgent(event)
    await t.fromAgent({ eventId: newEventId(), type: 'timer', timer: { expiresIn: 3600, version: 1 } })
    await t.fromAgent({ eventId: 'not-a-ulid', type: 'message', content: { format: 'text/plain', text: 'x' } })
    expect(await t.stored()).toHaveLength(1)
  })
})

// TODO(strict again once the agent-connect plugin sends ULIDs; then these become rejections): the plugin's event ids are
// 16 random bytes in base64url, 22 characters (QWF3-84FN: Claude's reply reached the phone and was dropped).
describe("an agent's opaque event ids (until the plugin sends ULIDs)", () => {
  const OPAQUE = 'q3Xh-9_aZb2LmN0pQrStUv'
  const view = async (t: ReturnType<typeof setup>) =>
    agentChatView(undefined, await t.stored(), { now: t.now(), versionMismatch: false })

  it('a reply with a 22-character base64url id is kept and shown, after the message it answers', async () => {
    const t = await started(setup())
    await t.service.send(t.record.id, 'question')
    const [mine] = await t.stored()
    // The same millisecond as the send: arrival still puts the reply after it.
    await t.fromAgent(reply('answer', { eventId: OPAQUE, inReplyTo: mine.eventId }))
    expect((await view(t)).messages?.map((m) => [m.role, m.text, m.eventId])).toEqual([
      ['sent', 'question', mine.eventId],
      ['received', 'answer', OPAQUE],
    ])
  })

  it('the same id twice is kept once', async () => {
    const t = await started(setup())
    await t.fromAgent(reply('answer', { eventId: OPAQUE }))
    t.advance(1000)
    await t.fromAgent(reply('answer again', { eventId: OPAQUE }))
    expect((await t.stored()).map((e) => e.content?.text)).toEqual(['answer'])
  })

  it('CONTROL: a malformed id is still dropped (empty, too short, too long, or not base64url)', async () => {
    const t = await started(setup())
    for (const eventId of [
      '',
      'q3Xh-9_aZb2LmN0',
      'a'.repeat(65),
      'q3Xh+9/aZb2LmN0pQrStUv',
      'q3Xh 9_aZb2LmN0pQrStUv=',
    ]) {
      await t.fromAgent(reply('x', { eventId }))
    }
    await t.fromAgent(reply('x', { eventId: 42 }))
    expect(await t.stored()).toHaveLength(0)
  })

  it('two reactions of the agent on one message: the later to arrive wins, whatever the ids sort as', async () => {
    const t = await started(setup())
    await t.service.send(t.record.id, 'question')
    const [mine] = await t.stored()
    // The later one's id sorts first as text, and both arrive in the same millisecond.
    await t.fromAgent({ eventId: 'zzzzzzzzzzzzzzzzzzzzzz', type: 'reaction', target: mine.eventId, emoji: '👍' })
    await t.fromAgent({ eventId: 'AAAAAAAAAAAAAAAAAAAAAA', type: 'reaction', target: mine.eventId, emoji: '❤️' })
    expect((await view(t)).messages?.[0].reactions).toEqual([
      expect.objectContaining({ author: 'received', emoji: '❤️', eventId: 'AAAAAAAAAAAAAAAAAAAAAA' }),
    ])
    // Stored in the order they arrived, even within one millisecond.
    const [first, second] = (await t.stored()).filter((e) => e.eventType === 'reaction')
    expect(second.sentTime.getTime()).toBeGreaterThan(first.sentTime.getTime())
  })

  // Review of #1409: the mediator's transport hands frames over concurrently. Unlocked, two receives read the chat
  // before either saved, took the same time, and their order fell to the store's listing.
  it('two frames handed over at once are stored one after the other, each at its own time, in the order they came', async () => {
    const t = await started(setup())
    await Promise.all([
      t.fromAgent(reply('one', { eventId: 'aaaaaaaaaaaaaaaaaaaaa1' })),
      t.fromAgent(reply('two', { eventId: 'AAAAAAAAAAAAAAAAAAAAA2' })),
    ])
    const stored = await t.stored()
    expect(new Set(stored.map((e) => e.sentTime.getTime())).size).toBe(2)
    expect((await view(t)).messages?.map((m) => m.text)).toEqual(['one', 'two'])
  })

  it('the same frame handed over twice at once is kept once', async () => {
    const t = await started(setup())
    const event = reply('once', { eventId: OPAQUE })
    await Promise.all([t.fromAgent(event), t.fromAgent(event)])
    expect(await t.stored()).toHaveLength(1)
  })

  it('the agent removes its own reaction, by its opaque id', async () => {
    const t = await started(setup())
    await t.service.send(t.record.id, 'question')
    const [mine] = await t.stored()
    await t.fromAgent({ eventId: OPAQUE, type: 'reaction', target: mine.eventId, emoji: '👍' })
    expect((await view(t)).messages?.[0].reactions).toHaveLength(1)
    await t.fromAgent({ eventId: 'r3dact-9_aZb2LmN0pQrSt', type: 'redaction', target: OPAQUE })
    expect((await view(t)).messages?.[0].reactions).toEqual([])
  })
})

// 283.5: the Messages tab's badge counts every chat's unread received messages (useUnreadMessages, by
// isUnreadKeyringChatEvent), the agent chat's too, and nothing marked the agent's replies seen: a badge of 3 with
// nothing to view. The screen calls markSeen while the chat is attended, from My Agent or from Messages alike
// (AgentChatScreen, the same in both stacks).
describe('seen (the Messages badge)', () => {
  const unread = async (t: ReturnType<typeof setup>) => (await t.stored()).filter(isUnreadKeyringChatEvent).length

  it("a reply counts in the badge until the chat is read, then it doesn't", async () => {
    const t = await started(setup())
    await t.service.send(t.record.id, 'question')
    await t.fromAgent(reply('one'))
    await t.fromAgent(reply('two'))
    // Only the agent's messages count: not what this phone sent, and not a reaction.
    await t.fromAgent({ eventId: newEventId(), type: 'reaction', target: (await t.stored())[0].eventId, emoji: '👍' })
    expect(await unread(t)).toBe(2)
    await t.service.markSeen(t.record.id)
    expect(await unread(t)).toBe(0)
  })

  it('a reply that arrives after the chat was read counts again, until it is read too', async () => {
    const t = await started(setup())
    await t.fromAgent(reply('one'))
    await t.service.markSeen(t.record.id)
    await t.fromAgent(reply('two'))
    expect(await unread(t)).toBe(1)
    await t.service.markSeen(t.record.id)
    expect(await unread(t)).toBe(0)
  })

  it('with nothing unread it writes nothing', async () => {
    const t = await started(setup())
    await t.fromAgent(reply('one'))
    await t.service.markSeen(t.record.id)
    const update = jest.spyOn(t.events, 'update')
    await t.service.markSeen(t.record.id)
    expect(update).not.toHaveBeenCalled()
  })
})

describe('state', () => {
  it("keyChanged is the record's: true when the record says its key changed", async () => {
    const t = await started(setup())
    const record = await t.store.get(t.record.id)
    expect(record).toBeDefined()
    const options = { now: t.now(), versionMismatch: false }
    expect(agentChatView(record && { ...record, keyChanged: true }, [], options).keyChanged).toBe(true)
    // Control: a record whose key did not change, and no record at all, are not a changed key.
    expect(agentChatView(record && { ...record, keyChanged: false }, [], options).keyChanged).toBe(false)
    expect(agentChatView(undefined, [], options).keyChanged).toBe(false)
  })

  it('versionMismatch from fb-C2’s refusal: nothing is sent; anything accepted from the agent clears it', async () => {
    const t = await started(setup())
    t.receipt({ result: 'refused', agentId: t.record.id, refusal: 'versionMismatch', detail: 'major 2' })
    expect(t.service.versionMismatch(t.record.id)).toBe(true)
    expect(await t.service.send(t.record.id, 'hello')).toEqual({ result: 'versionMismatch' })
    expect(t.sendEnvelope).not.toHaveBeenCalled()
    expect(agentChatView(undefined, [], { now: t.now(), versionMismatch: true }).state).toBe('versionMismatch')

    t.receipt({ result: 'heartbeat', agentId: t.record.id, at: new Date(t.now()).toISOString() })
    expect(t.service.versionMismatch(t.record.id)).toBe(false)
  })

  it('a chat or heartbeat receipt tells the hooks, since its liveness is on the record by then; a refusal does not', async () => {
    const t = await started(setup())
    const told = jest.fn()
    t.service.subscribe(told)
    t.receipt({ result: 'chat', agentId: t.record.id })
    t.receipt({ result: 'heartbeat', agentId: t.record.id, at: new Date(t.now()).toISOString() })
    expect(told).toHaveBeenCalledTimes(2)
    t.receipt({ result: 'refused', agentId: t.record.id, refusal: 'repeated', detail: '' })
    expect(told).toHaveBeenCalledTimes(2)
  })

  it('control: another refusal is not a version mismatch', async () => {
    const t = await started(setup())
    t.receipt({ result: 'refused', agentId: t.record.id, refusal: 'stale', detail: '' })
    expect(t.service.versionMismatch(t.record.id)).toBe(false)
  })

  it('notConnected with no heartbeat or reply for 20 minutes; connected within', () => {
    const record = agentRecord()
    const at = (ms: number) => new Date(FIXTURE_NOW - ms).toISOString()
    const opts = { now: FIXTURE_NOW, versionMismatch: false }
    expect(agentChatView(record, [], opts).state).toBe('notConnected')
    expect(agentChatView({ ...record, lastHeartbeatAt: at(10 * MINUTE) }, [], opts).state).toBe('connected')
    expect(agentChatView({ ...record, lastReplyAt: at(21 * MINUTE) }, [], opts).state).toBe('notConnected')
    expect(agentChatView(undefined, [], opts).state).toBe('notConnected')
  })
})

// Right after pairing, the agent has sent neither a heartbeat nor a reply, so it is `notConnected` at once, though it
// may be running. The view's "hasn't answered yet" strip waits while `quietGrace`: 2 minutes from the pairing, or less
// once a message has waited at the mediator for more than a minute. `state` is unchanged throughout.
describe('the "not answered" strip waits for a new pairing (quietGrace)', () => {
  const SECOND = 1000
  const opts = (now: number) => ({ now, versionMismatch: false })
  const pairedAgo = (ms: number, extra: Partial<LiveAgentConnection> = {}): LiveAgentConnection => ({
    ...agentRecord({ chatDid: K_C, chatConnectionId: CONNECTION, createdAt: new Date(FIXTURE_NOW - ms).toISOString() }),
    ...extra,
  })
  const ago = (ms: number) => new Date(FIXTURE_NOW - ms).toISOString()

  it('the numbers: 2 minutes from the pairing, 1 minute for a message at the mediator', () => {
    expect(CHAT_STRIP_GRACE_MS).toBe(2 * MINUTE)
    expect(CHAT_STRIP_UNANSWERED_MS).toBe(MINUTE)
  })

  it('freshly paired, never heard from: notConnected, and the strip waits until 2 minutes from the pairing', () => {
    expect(agentChatView(pairedAgo(0), [], opts(FIXTURE_NOW))).toMatchObject({
      state: 'notConnected',
      quietGrace: true,
      quietGraceUntil: FIXTURE_NOW + 2 * MINUTE,
    })
  })

  it('CONTROL: paired 3 minutes ago, never heard from: notConnected, and nothing held back (the "yet" strip)', () => {
    const view = agentChatView(pairedAgo(3 * MINUTE), [], opts(FIXTURE_NOW))
    expect(view).toMatchObject({ state: 'notConnected', quietGrace: false })
    expect(view.quietGraceUntil).toBeUndefined()
  })

  it('the edge: held a millisecond before 2 minutes; at 2 minutes exactly, no longer', () => {
    expect(agentChatView(pairedAgo(2 * MINUTE - 1), [], opts(FIXTURE_NOW)).quietGrace).toBe(true)
    expect(agentChatView(pairedAgo(2 * MINUTE), [], opts(FIXTURE_NOW)).quietGrace).toBe(false)
  })

  it('fresh, with a message at the mediator unanswered for 30 s: held; at 60 s still; at 61 s, no longer', async () => {
    const t = await started(setup(), { createdAt: new Date(FIXTURE_NOW).toISOString() })
    await t.service.send(t.record.id, 'Are you there?')
    const at = async () => agentChatView(await t.store.get(t.record.id), await t.stored(), opts(t.now()))
    t.advance(30 * SECOND)
    expect(await at()).toMatchObject({
      state: 'notConnected',
      quietGrace: true,
      // The first moment the message has waited more than a minute, before the pairing's 2 minutes.
      quietGraceUntil: FIXTURE_NOW + MINUTE + 1,
    })
    t.advance(30 * SECOND)
    expect((await at()).quietGrace).toBe(true)
    t.advance(SECOND)
    expect(await at()).toMatchObject({ state: 'notConnected', quietGrace: false })
  })

  it('the oldest message at the mediator is the one that counts; CONTROL: one that never reached it does not', async () => {
    const t = await started(setup(), { createdAt: new Date(FIXTURE_NOW).toISOString() })
    t.answerWith(() => ({ result: 'unreachable', reason: 'transport' }))
    await t.service.send(t.record.id, 'not sent')
    t.advance(10 * SECOND)
    t.answerWith(() => ({ result: 'sent', id: 'x', settled: 'fenced' }))
    await t.service.send(t.record.id, 'first at the mediator')
    t.advance(10 * SECOND)
    await t.service.send(t.record.id, 'second at the mediator')
    const at = async () => agentChatView(await t.store.get(t.record.id), await t.stored(), opts(t.now()))
    // 61 s after the unsent one, 51 s after the first at the mediator: still held.
    t.advance(41 * SECOND)
    expect((await at()).quietGrace).toBe(true)
    // 61 s after the first at the mediator (41 s after the second): no longer.
    t.advance(10 * SECOND)
    expect((await at()).quietGrace).toBe(false)
  })

  it('a heartbeat arrived: connected, and nothing held back', () => {
    expect(agentChatView(pairedAgo(0, { lastHeartbeatAt: ago(0) }), [], opts(FIXTURE_NOW))).toMatchObject({
      state: 'connected',
      quietGrace: false,
    })
  })

  it('CONTROL: heard from once and silent for 21 minutes: notConnected and nothing held back, as before', () => {
    const view = agentChatView(pairedAgo(30 * MINUTE, { lastReplyAt: ago(21 * MINUTE) }), [], opts(FIXTURE_NOW))
    expect(view).toMatchObject({ state: 'notConnected', quietGrace: false })
    // Heard from is what ends it, whatever the pairing's age.
    expect(agentChatView(pairedAgo(0, { lastReplyAt: ago(21 * MINUTE) }), [], opts(FIXTURE_NOW)).quietGrace).toBe(false)
    expect(agentChatView(pairedAgo(0, { lastHeartbeatAt: ago(21 * MINUTE) }), [], opts(FIXTURE_NOW)).quietGrace).toBe(
      false
    )
  })

  it('no record: nothing held back', () => {
    expect(agentChatView(undefined, [], opts(FIXTURE_NOW)).quietGrace).toBe(false)
  })

  describe('the hook draws again by itself when the grace ends', () => {
    afterEach(() => {
      jest.useRealTimers()
    })

    const flush = async () => {
      for (let i = 0; i < 5; i++) await act(async () => undefined)
    }

    it('paired 90 s ago: held; at the 2-minute edge (30 s on, before the 1-minute tick) the strip is no longer held', async () => {
      const t = await started(setup(), { createdAt: new Date(FIXTURE_NOW - 90 * SECOND).toISOString() })
      jest.useFakeTimers()
      const wrapper = ({ children }: { children: React.ReactNode }) => (
        <AgentChatProvider chat={t.service}>{children}</AgentChatProvider>
      )
      const { result, unmount } = renderHook(() => useAgentChat(t.record.id), { wrapper })
      await flush()
      expect(result.current).toMatchObject({ state: 'notConnected', quietGrace: true })
      t.advance(30 * SECOND - 1)
      act(() => jest.advanceTimersByTime(30 * SECOND - 1))
      expect(result.current.quietGrace).toBe(true)
      t.advance(1)
      act(() => jest.advanceTimersByTime(1))
      expect(result.current).toMatchObject({ state: 'notConnected', quietGrace: false })
      unmount()
      // Its timer and the tick are cleared on unmount.
      expect(jest.getTimerCount()).toBe(0)
    })
  })
})

describe('useAgentChat', () => {
  it('shows the chat, sends through the service, and its state follows', async () => {
    const t = await started(setup(), { lastHeartbeatAt: new Date(FIXTURE_NOW).toISOString() } as never)
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <AgentChatProvider chat={t.service}>{children}</AgentChatProvider>
    )
    const { result } = renderHook(() => useAgentChat(t.record.id), { wrapper })
    await waitFor(() => expect(result.current.state).toBe('connected'))
    expect(result.current.messages).toEqual([])

    await act(async () => {
      await result.current.send('hello')
    })
    await waitFor(() => expect(result.current.messages?.map((m) => [m.text, m.delivery])).toEqual([['hello', 'sent']]))
    expect(result.current).toMatchObject({ unanswered: 1, stopped: false })

    act(() => t.receipt({ result: 'refused', agentId: t.record.id, refusal: 'versionMismatch', detail: '' }))
    await waitFor(() => expect(result.current.state).toBe('versionMismatch'))
  })

  it('throws outside an AgentChatProvider', () => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
    expect(() => renderHook(() => useAgentChat('x'))).toThrow(/AgentChatProvider/)
  })
})
