/**
 * The agent's suggested note (plugin #110, `suggest_note`): the payload is read as the plugin sends it, the envelope
 * check holds it to the connected agent's own key on its own chat DID, the control hands it on only when it reads
 * `ok`, the chat service keeps it apart from the chat's events and once per envelope, and what the person did with it
 * is kept and never undone by a copy.
 */
import { DidKey, TypedArrayEncoder, type Agent } from '@credo-ts/core'
import type { DidCommV2PlaintextMessage } from '@credo-ts/didcomm'
import { ed25519 } from '@noble/curves/ed25519.js'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { HCP_MEMORY_MAX_CHARS } from '../../hcp/newMemory'
import { AgentConnectionStore } from '../../store'
import { agentRecord, FIXTURE_NOW } from '../../testing/fixtures'
import type { AgentChatInbound } from '../carrier'
import { AgentControl, type ControlReceipt, type LiveAgentConnection } from '../control'
import { buildEnvelope, ENVELOPE_TYPE, signEnvelope } from '../envelope'
import { MemorySeenIdStore } from '../seenIds'
import {
  KeyedSuggestedNoteStore,
  MemorySuggestedNoteStore,
  parseSuggestNote,
  SUGGEST_NOTE_TEXT_MAX,
  SUGGESTED_NOTES_KEPT,
  type SuggestedNoteStore,
} from '../suggestNote'
import { AgentChatService, type AgentChatEvents } from '../useAgentChat'

const logger = { info: () => undefined, debug: () => undefined, warn: () => undefined, error: () => undefined }

/** An agent that resolves any did:key locally and signs with one Ed25519 key (as the envelope's tests). */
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

/** A suggestion envelope from `from` to `to` at `payload.version`, signed by `from`, as plugin #110 sends it. */
async function signedSuggestion(
  from: ReturnType<typeof didKeySigner>,
  to: string,
  payload: Record<string, unknown>,
  at = FIXTURE_NOW
) {
  const version = typeof payload.version === 'string' ? payload.version : '1.0'
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { version: _v, ...members } = payload
  const unsigned = buildEnvelope({
    type: ENVELOPE_TYPE.suggestNote,
    recipient: to,
    payload: members,
    now: new Date(at),
  })
  const doc = { ...unsigned, type: `keyring/agent/suggest-note/${version}`, payload: { ...unsigned.payload, version } }
  return signEnvelope(from.agent as never, doc, from.did)
}

describe('the payload, as plugin #110 sends it', () => {
  it('reads the text, trimmed, and ignores memoryKey', () => {
    expect(
      parseSuggestNote({ version: '1.0', text: '  Prefers short answers.\n', memoryKey: 'prefs/answers' })
    ).toEqual({ ok: true, note: { text: 'Prefers short answers.' } })
  })

  it('reads a later minor, and ignores members it does not know', () => {
    expect(parseSuggestNote({ version: '1.3', text: 'Likes maps.', tone: 'warm' })).toEqual({
      ok: true,
      note: { text: 'Likes maps.' },
    })
  })

  it.each([
    ['not a payload', 'text', 'missing'],
    ['another major', { version: '2.0', text: 'x' }, 'version'],
    ['a version that is not a string', { version: 1, text: 'x' }, 'version'],
    ['no text', { version: '1.0' }, 'missing'],
    ['a text that is not a string', { version: '1.0', text: 42 }, 'text'],
    ['an empty text', { version: '1.0', text: '' }, 'text'],
    ['a text of white space only', { version: '1.0', text: ' \n\t ' }, 'text'],
  ])('refuses %s', (_name, payload, reason) => {
    expect(parseSuggestNote(payload)).toEqual({ ok: false, reason })
  })

  it("cuts a text over the note's limit to it, never refuses it; at the limit it is kept whole", () => {
    expect(SUGGEST_NOTE_TEXT_MAX).toBe(HCP_MEMORY_MAX_CHARS)
    const atLimit = 'a'.repeat(SUGGEST_NOTE_TEXT_MAX)
    expect(parseSuggestNote({ version: '1.0', text: atLimit })).toEqual({ ok: true, note: { text: atLimit } })
    const over = parseSuggestNote({ version: '1.0', text: 'b'.repeat(SUGGEST_NOTE_TEXT_MAX + 500) })
    expect(over.ok && [...over.note.text].length).toBe(SUGGEST_NOTE_TEXT_MAX)
  })

  it('counts characters, not UTF-16 units: an emoji counts once, and none is split at the cut', () => {
    const emoji = '\u{1F600}'
    const over = parseSuggestNote({ version: '1.0', text: emoji.repeat(SUGGEST_NOTE_TEXT_MAX + 1) })
    expect(over.ok && over.note.text).toBe(emoji.repeat(SUGGEST_NOTE_TEXT_MAX))
  })
})

function setup() {
  const keyring = didKeySigner()
  const theAgent = didKeySigner()
  const agent = { ...keyring.agent, genericRecords: memoryGenericRecords(), config: { logger } } as unknown as Agent
  const store = new AgentConnectionStore(agent)
  const carrier = { send: jest.fn(), onMessage: jest.fn(() => () => undefined) }
  const control = new AgentControl({
    agent,
    store,
    kms: { createDidKey: jest.fn(async () => keyring.did) },
    carrier: carrier as never,
    seen: new MemorySeenIdStore(),
    now: () => FIXTURE_NOW,
  })
  const record = agentRecord({ id: theAgent.did, agentDid: theAgent.did, chatDid: keyring.did })
  const inbound = async (
    payload: Record<string, unknown>,
    signer: ReturnType<typeof didKeySigner> = theAgent
  ): Promise<AgentChatInbound> => {
    const envelope = await signedSuggestion(signer, keyring.did, payload)
    return {
      chatDid: keyring.did,
      record: await store.get(record.id),
      plaintext: { id: envelope.id, type: envelope.type, body: envelope } as unknown as DidCommV2PlaintextMessage,
    }
  }
  return { agent, store, control, record, inbound, carrier }
}

const VALID = { version: '1.0', text: 'Prefers short answers.', memoryKey: 'prefs/answers' }

describe('the control', () => {
  it('hands a suggestion read ok to its listeners, and counts it as a reply', async () => {
    const t = setup()
    await t.store.put(t.record)
    const heard: unknown[] = []
    t.control.onSuggestNote(({ agentId, note }) => {
      heard.push({ agentId, note })
    })
    const receipt = await t.control.receive(await t.inbound(VALID))
    expect(receipt).toEqual<ControlReceipt>({ result: 'suggestNote', agentId: t.record.id })
    expect(heard).toEqual([{ agentId: t.record.id, note: { text: 'Prefers short answers.' } }])
    expect(((await t.store.get(t.record.id)) as LiveAgentConnection).lastReplyAt).toBeDefined()
  })

  it('CONTROL: one signed by another key is refused by the envelope check, and nothing is handed on', async () => {
    const t = setup()
    await t.store.put(t.record)
    const listener = jest.fn()
    t.control.onSuggestNote(listener)
    expect(await t.control.receive(await t.inbound(VALID, didKeySigner()))).toMatchObject({ result: 'refused' })
    expect(listener).not.toHaveBeenCalled()
  })

  it('CONTROL: one that arrives on a chat DID other than the agent record’s is not acted on', async () => {
    const t = setup()
    await t.store.put(t.record)
    const listener = jest.fn()
    t.control.onSuggestNote(listener)
    const inbound = await t.inbound(VALID)
    expect(await t.control.receive({ ...inbound, chatDid: 'did:key:zSomeoneElse' })).toMatchObject({
      result: 'noRecord',
    })
    expect(listener).not.toHaveBeenCalled()
  })

  it('a text that is empty once trimmed is refused: nothing is handed on, the record is unchanged, its copy spent', async () => {
    const t = setup()
    await t.store.put(t.record)
    const listener = jest.fn()
    t.control.onSuggestNote(listener)
    const before = await t.store.get(t.record.id)
    const inbound = await t.inbound({ version: '1.0', text: '   ' })
    expect(await t.control.receive(inbound)).toEqual({
      result: 'suggestNoteRefused',
      agentId: t.record.id,
      reason: 'text',
    })
    expect(listener).not.toHaveBeenCalled()
    expect(await t.store.get(t.record.id)).toEqual(before)
    expect(await t.control.receive(inbound)).toMatchObject({ result: 'refused', refusal: 'repeated' })
  })

  it('no text is refused by the envelope as malformed at 1.0, and as versionMismatch at a later minor', async () => {
    const t = setup()
    await t.store.put(t.record)
    const listener = jest.fn()
    t.control.onSuggestNote(listener)
    expect(await t.control.receive(await t.inbound({ version: '1.0' }))).toMatchObject({ refusal: 'malformed' })
    expect(await t.control.receive(await t.inbound({ version: '1.1' }))).toMatchObject({ refusal: 'versionMismatch' })
    expect(listener).not.toHaveBeenCalled()
  })

  it('another major is never acted on: versionMismatch', async () => {
    const t = setup()
    await t.store.put(t.record)
    const listener = jest.fn()
    t.control.onSuggestNote(listener)
    expect(await t.control.receive(await t.inbound({ ...VALID, version: '2.0' }))).toMatchObject({
      result: 'refused',
      refusal: 'versionMismatch',
    })
    expect(listener).not.toHaveBeenCalled()
  })

  it('with no listener throws, so the suggestion stays queued, and its next copy is acted on', async () => {
    const t = setup()
    await t.store.put(t.record)
    const inbound = await t.inbound(VALID)
    await expect(t.control.receive(inbound)).rejects.toThrow(/no suggested note listener/)
    t.control.onSuggestNote(() => undefined)
    expect(await t.control.receive(inbound)).toMatchObject({ result: 'suggestNote' })
  })

  it('never hands a suggestion to the chat or mention report listeners', async () => {
    const t = setup()
    await t.store.put(t.record)
    const chat = jest.fn()
    const report = jest.fn()
    t.control.onChat(chat)
    t.control.onMentionReport(report)
    t.control.onSuggestNote(() => undefined)
    await t.control.receive(await t.inbound(VALID))
    expect(chat).not.toHaveBeenCalled()
    expect(report).not.toHaveBeenCalled()
  })

  it('CONTROL: sends nothing back to the agent', async () => {
    const t = setup()
    await t.store.put(t.record)
    t.control.onSuggestNote(() => undefined)
    await t.control.receive(await t.inbound(VALID))
    expect(t.carrier.send).not.toHaveBeenCalled()
  })
})

describe('the chat service', () => {
  const events = (): AgentChatEvents => ({
    snapshot: () => [],
    all: () => new Map(),
    subscribe: () => () => undefined,
    list: async () => [],
    save: jest.fn(async () => undefined),
    update: jest.fn(async () => undefined),
  })

  it("keeps it apart from the chat's events, once per envelope, oldest first, and keeps what was done with it", async () => {
    const t = setup()
    await t.store.put(t.record)
    const chatEvents = events()
    let now = FIXTURE_NOW
    const service = new AgentChatService({
      control: t.control,
      store: t.store,
      events: chatEvents,
      suggestions: new KeyedSuggestedNoteStore(t.agent),
      now: () => now,
    })
    await service.start()
    const changed = jest.fn()
    service.subscribe(changed)
    const first = await t.inbound(VALID)
    await t.control.receive(first)
    now += 60_000
    await t.control.receive(await t.inbound({ version: '1.0', text: 'Studies at night.' }))
    const firstId = (first.plaintext.body as { id: string }).id
    expect(await service.suggestions(t.record.id)).toEqual([
      { id: firstId, at: new Date(FIXTURE_NOW).toISOString(), text: 'Prefers short answers.' },
      expect.objectContaining({ at: new Date(FIXTURE_NOW + 60_000).toISOString(), text: 'Studies at night.' }),
    ])
    expect(chatEvents.save).not.toHaveBeenCalled()
    expect(changed).toHaveBeenCalled()

    await service.settleSuggestion(t.record.id, firstId, 'added')
    // A copy of the first: refused as repeated by the envelope, kept once, and still added.
    await t.control.receive(first)
    const kept = await service.suggestions(t.record.id)
    expect(kept).toHaveLength(2)
    expect(kept[0]).toMatchObject({ id: firstId, settled: 'added' })
    expect(kept[1].settled).toBeUndefined()
    expect(await service.suggestions('another-agent')).toEqual([])
    service.stop()
  })

  const stores: [string, (agent: Agent) => SuggestedNoteStore][] = [
    ['keyed', (agent) => new KeyedSuggestedNoteStore(agent)],
    ['memory', () => new MemorySuggestedNoteStore()],
  ]

  it.each(stores)('%s: a copy added again never replaces it nor undoes what was done with it', async (_n, make) => {
    const s = make(setup().agent)
    const n = { text: 'One.', agentId: 'a', envelopeId: 'urn:uuid:1', at: '2026-12-05T10:00:00.000Z' }
    await s.add(n)
    await s.settle('a', 'urn:uuid:1', 'dismissed')
    await s.add({ ...n, text: 'Changed.' })
    expect(await s.list('a')).toEqual([{ ...n, settled: 'dismissed' }])
  })

  it.each(stores)('%s: settling one no longer kept leaves nothing behind', async (_n, make) => {
    const s = make(setup().agent)
    await s.settle('a', 'urn:uuid:gone', 'added')
    expect(await s.list('a')).toEqual([])
  })

  it.each(stores)(`%s: keeps the newest ${SUGGESTED_NOTES_KEPT} per agent, and only that agent's`, async (_n, make) => {
    const s = make(setup().agent)
    const at = (i: number) => new Date(FIXTURE_NOW + i * 1000).toISOString()
    for (let i = 0; i <= SUGGESTED_NOTES_KEPT; i++) {
      await s.add({ text: `n${i}`, agentId: 'a', envelopeId: `urn:uuid:${i}`, at: at(i) })
    }
    await s.add({ text: 'other', agentId: 'b', envelopeId: 'urn:uuid:b', at: at(0) })
    const kept = await s.list('a')
    expect(kept).toHaveLength(SUGGESTED_NOTES_KEPT)
    expect(kept[0].envelopeId).toBe('urn:uuid:1')
    expect(await s.list('b')).toHaveLength(1)
  })
})
