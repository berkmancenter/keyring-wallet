/**
 * The mention report (backlog 3 B2 = (a); plan §3.6, PLAN:761, §6), against the shared vector
 * (`vectors/mention-report.json`): every valid payload reads as its report and every refused one for its reason, the
 * envelope check refuses the missing members first, the control hands a report on only when it reads `ok`, the chat
 * service keeps it apart from the chat's events, and Keyring draws it in the owner's language, never as the member's.
 */
import { readFileSync } from 'fs'
import { join } from 'path'

import { DidKey, TypedArrayEncoder, type Agent } from '@credo-ts/core'
import type { DidCommV2PlaintextMessage } from '@credo-ts/didcomm'
import { ed25519 } from '@noble/curves/ed25519.js'
import i18n, { type TFunction } from 'i18next'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { AgentConnectionStore } from '../../store'
import { agentRecord, FIXTURE_NOW } from '../../testing/fixtures'
import { PROPOSED_COPY } from '../../proposedCopy'
import type { AgentChatInbound } from '../carrier'
import { AgentControl, type ControlReceipt, type LiveAgentConnection } from '../control'
import { buildEnvelope, ENVELOPE_TYPE, signEnvelope, verifyEnvelope } from '../envelope'
import {
  isDrawableName,
  KeyedMentionReportStore,
  MENTION_REPORT_NAME_MAX,
  MENTION_REPORTS_KEPT,
  type MentionReport,
  type MentionReportStore,
  mentionReportLines,
  MemoryMentionReportStore,
  NAME_WHITE_SPACE,
  parseMentionReport,
  type ReceivedMentionReport,
} from '../mentionReport'
import { MemorySeenIdStore } from '../seenIds'
import { AgentChatService, type AgentChatEvents } from '../useAgentChat'

type Case = { name: string; payload: Record<string, unknown> }
type Vector = {
  version: number
  type: string
  rules: Record<string, string>
  valid: (Case & { report: MentionReport })[]
  refuse: (Case & { reason: string })[]
}

const readJson = (...parts: string[]) => JSON.parse(readFileSync(join(__dirname, ...parts), 'utf8'))
const vector = readJson('..', '..', 'vectors', 'mention-report.json') as Vector
type Locale = 'en' | 'fr' | 'pt-br'
const localeFile = (locale: Locale) =>
  readJson('..', '..', '..', '..', 'localization', locale, `${locale}.json`) as {
    ConnectedAgents: Record<string, string>
  }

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

/** A report envelope from the agent to Keyring at `payload.version`, signed by the agent. */
async function signedReport(
  from: ReturnType<typeof didKeySigner>,
  to: string,
  payload: Record<string, unknown>,
  at = FIXTURE_NOW
) {
  const version = typeof payload.version === 'string' ? payload.version : '1.0'
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { version: _v, ...members } = payload
  const unsigned = buildEnvelope({
    type: ENVELOPE_TYPE.mentionReport,
    recipient: to,
    payload: members,
    now: new Date(at),
  })
  const doc = {
    ...unsigned,
    type: `keyring/agent/mention-report/${version}`,
    payload: { ...unsigned.payload, version },
  }
  return signEnvelope(from.agent as never, doc, from.did)
}

describe('the shared vector (mention-report.json, version 1)', () => {
  it('is the version and the type this reader knows', () => {
    expect(vector.version).toBe(1)
    expect(vector.type).toBe(ENVELOPE_TYPE.mentionReport)
    expect(vector.valid.length).toBeGreaterThan(0)
    expect(vector.refuse.length).toBeGreaterThan(0)
  })

  it.each(vector.valid.map((c) => [c.name, c] as const))('valid: %s', (_name, c) => {
    expect(parseMentionReport(c.payload)).toEqual({ ok: true, report: c.report })
  })

  it.each(vector.refuse.map((c) => [c.name, c] as const))('refuse: %s', (_name, c) => {
    expect(parseMentionReport(c.payload)).toEqual({ ok: false, reason: c.reason })
  })

  it('holds its names at the edge: 200 characters is a name, 201 is not, an emoji counts once', () => {
    const at200 = vector.valid.find((c) => c.name.includes('exactly 200'))
    const at201 = vector.refuse.find((c) => c.name.includes('201'))
    expect([...(at200?.payload.member as string)]).toHaveLength(MENTION_REPORT_NAME_MAX)
    expect([...(at201?.payload.member as string)]).toHaveLength(MENTION_REPORT_NAME_MAX + 1)
    expect(isDrawableName('🌻'.repeat(MENTION_REPORT_NAME_MAX))).toBe(true)
    expect('🌻'.repeat(MENTION_REPORT_NAME_MAX)).toHaveLength(2 * MENTION_REPORT_NAME_MAX)
  })

  it('holds no invisible character as itself: each is written as an escape in the file', () => {
    const raw = readFileSync(join(__dirname, '..', '..', 'vectors', 'mention-report.json'), 'utf8')
    const invisible = [...raw].filter((ch) => {
      const code = ch.codePointAt(0) as number
      return code !== 0x0a && !isDrawableName(`a${ch}a`)
    })
    expect(invisible).toEqual([])
  })

  // control: one character that could reorder the line makes a valid payload a refused one, and names its member.
  it('control: a right-to-left override added to a valid room refuses it as room', () => {
    const c = vector.valid[0]
    const room = `${String(c.payload.room)}${String.fromCodePoint(0x202e)}`
    expect(parseMentionReport({ ...c.payload, room })).toEqual({ ok: false, reason: 'room' })
    expect(parseMentionReport(c.payload).ok).toBe(true)
  })

  it('refuses what is not a payload, and a version of another major', () => {
    expect(parseMentionReport(null)).toEqual({ ok: false, reason: 'missing' })
    expect(parseMentionReport([])).toEqual({ ok: false, reason: 'missing' })
    expect(parseMentionReport({ ...vector.valid[0].payload, version: '2.0' })).toEqual({ ok: false, reason: 'version' })
    expect(parseMentionReport({ ...vector.valid[0].payload, version: 1 })).toEqual({ ok: false, reason: 'version' })
  })
})

describe("a name's white space and its length", () => {
  const codePoints = (ranges: readonly (readonly [number, number])[]) =>
    ranges.flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, i) => from + i))
  const hex = (code: number) => `U+${code.toString(16).toUpperCase().padStart(4, '0')}`
  /** Every scalar value, surrogates left out. */
  const everyCharacter = Array.from({ length: 0x110000 }, (_, code) => code).filter(
    (code) => code < 0xd800 || code > 0xdfff
  )
  const whiteSpace = new Set(codePoints(NAME_WHITE_SPACE))
  const isWhiteSpace = (code: number) => whiteSpace.has(code)
  const trimmedByJs = (code: number) => `a${String.fromCodePoint(code)}`.trim() !== `a${String.fromCodePoint(code)}`

  it("is the vector's named set: Unicode White_Space, the 25 characters Rust's str::trim strips", () => {
    // The set is the list before the rule's first colon; what follows names the characters it is not.
    const list = vector.rules.whiteSpace.slice(0, vector.rules.whiteSpace.indexOf(':'))
    const named = [...list.matchAll(/U\+([0-9A-F]{4})(?:-U\+([0-9A-F]{4}))?/g)].map(
      ([, from, to]) => [parseInt(from, 16), parseInt(to ?? from, 16)] as const
    )
    expect(codePoints(named).map(hex)).toEqual(codePoints(NAME_WHITE_SPACE).map(hex))
    expect(codePoints(NAME_WHITE_SPACE)).toHaveLength(25)
  })

  // control: JavaScript's trim() is a different set, so the rule cannot be trim(): exactly U+0085 and U+FEFF differ.
  it('control: trim() and the set differ on exactly U+0085 and U+FEFF, and both are refused anywhere', () => {
    const differ = everyCharacter.filter((code) => trimmedByJs(code) !== isWhiteSpace(code))
    expect(differ.map(hex)).toEqual(['U+0085', 'U+FEFF'])
    for (const code of differ) {
      const ch = String.fromCodePoint(code)
      expect([hex(code), isDrawableName(`a${ch}`), isDrawableName(`${ch}a`), isDrawableName(`a${ch}a`)]).toEqual([
        hex(code),
        false,
        false,
        false,
      ])
    }
    // Each has its vector cases.
    for (const escape of ['\u0085', '\ufeff'])
      expect(
        vector.refuse.filter((c) => `${c.payload.member}${c.payload.room}`.includes(escape)).length
      ).toBeGreaterThan(1)
  })

  it('refuses every white space character at either end of a name, and keeps it inside one', () => {
    for (const code of codePoints(NAME_WHITE_SPACE)) {
      const ch = String.fromCodePoint(code)
      expect([hex(code), isDrawableName(`${ch}Dana`), isDrawableName(`Dana${ch}`)]).toEqual([hex(code), false, false])
    }
    expect(isDrawableName('Dana\u3000Reyes')).toBe(true)
    expect(isDrawableName('Dana\u00a0Reyes')).toBe(true)
  })

  it('checks the length first: an oversized name is refused before any of it is read', () => {
    const iterate = jest.spyOn(String.prototype, Symbol.iterator)
    try {
      expect(isDrawableName('M'.repeat(2 * MENTION_REPORT_NAME_MAX + 1))).toBe(false)
      expect(isDrawableName(`${'M'.repeat(1_000_000)}\u202e`)).toBe(false)
      expect(iterate).not.toHaveBeenCalled()
      // control: a name within the UTF-16 bound is read, so the spy does see the work.
      expect(isDrawableName('M'.repeat(MENTION_REPORT_NAME_MAX + 1))).toBe(false)
      expect(iterate).toHaveBeenCalled()
    } finally {
      iterate.mockRestore()
    }
  })

  it('keeps the bound safe: 200 characters of two UTF-16 units each is the longest a name can be, and is a name', () => {
    const longest = '🌻'.repeat(MENTION_REPORT_NAME_MAX)
    expect(longest).toHaveLength(2 * MENTION_REPORT_NAME_MAX)
    expect(isDrawableName(longest)).toBe(true)
    expect(isDrawableName(`${longest}a`)).toBe(false)
  })
})

describe('the envelope around it', () => {
  const keyring = didKeySigner()
  const theAgent = didKeySigner()
  const check = async (payload: Record<string, unknown>) =>
    verifyEnvelope(theAgent.agent as never, await signedReport(theAgent, keyring.did, payload), {
      receiver: keyring.did,
      issuer: theAgent.did,
      seen: new MemorySeenIdStore(),
      now: new Date(FIXTURE_NOW),
    })

  it('accepts every valid case signed by the agent: the type is one Keyring knows', async () => {
    for (const c of vector.valid) expect([c.name, (await check(c.payload)).result]).toEqual([c.name, 'ok'])
  })

  it('refuses a missing member first, as malformed at 1.0 and as versionMismatch at a later minor', async () => {
    const missing = vector.refuse.filter((c) => c.reason === 'missing')
    expect(missing.length).toBeGreaterThan(1)
    for (const c of missing) {
      const expected = c.payload.version === '1.0' ? 'malformed' : 'versionMismatch'
      expect([c.name, (await check(c.payload)).result]).toEqual([c.name, expected])
    }
  })

  it('refuses a version that is not digits only first, as malformed: the type and payload versions do not parse', async () => {
    const versions = vector.refuse.filter((c) => c.reason === 'version')
    expect(versions.map((c) => c.payload.version)).toContain('1.+1')
    for (const c of versions) expect([c.name, (await check(c.payload)).result]).toEqual([c.name, 'malformed'])
  })

  it('leaves the rest to the report: the envelope accepts them, the parser refuses them', async () => {
    for (const c of vector.refuse.filter((r) => r.reason !== 'missing' && r.reason !== 'version')) {
      expect([c.name, (await check(c.payload)).result]).toEqual([c.name, 'ok'])
    }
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
  const inbound = async (payload: Record<string, unknown>): Promise<AgentChatInbound> => {
    const envelope = await signedReport(theAgent, keyring.did, payload)
    return {
      chatDid: keyring.did,
      record: await store.get(record.id),
      plaintext: { id: envelope.id, type: envelope.type, body: envelope } as unknown as DidCommV2PlaintextMessage,
    }
  }
  return { agent, store, control, record, inbound }
}

describe('the control and the chat service', () => {
  const VALID = vector.valid[0]
  const BAD_MEMBER = vector.refuse.find((c) => c.name.includes('line break')) as Case

  it('hands a report read ok to its listeners, and counts it as a reply', async () => {
    const t = setup()
    await t.store.put(t.record)
    const heard: unknown[] = []
    t.control.onMentionReport(({ agentId, report }) => {
      heard.push({ agentId, report })
    })
    const receipt = await t.control.receive(await t.inbound(VALID.payload))
    expect(receipt).toEqual<ControlReceipt>({ result: 'mentionReport', agentId: t.record.id })
    expect(heard).toEqual([{ agentId: t.record.id, report: VALID.report }])
    expect(((await t.store.get(t.record.id)) as LiveAgentConnection).lastReplyAt).toBeDefined()
  })

  it('refuses a malformed report: nothing is handed on, the record is unchanged, and its copy is spent', async () => {
    const t = setup()
    await t.store.put(t.record)
    const listener = jest.fn()
    t.control.onMentionReport(listener)
    const before = await t.store.get(t.record.id)
    const inbound = await t.inbound(BAD_MEMBER.payload)
    expect(await t.control.receive(inbound)).toEqual({
      result: 'mentionReportRefused',
      agentId: t.record.id,
      reason: 'member',
    })
    expect(listener).not.toHaveBeenCalled()
    expect(await t.store.get(t.record.id)).toEqual(before)
    expect(await t.control.receive(inbound)).toMatchObject({ result: 'refused', refusal: 'repeated' })
  })

  it('with no listener throws, so the report stays queued, and its next copy is acted on', async () => {
    const t = setup()
    await t.store.put(t.record)
    const inbound = await t.inbound(VALID.payload)
    await expect(t.control.receive(inbound)).rejects.toThrow(/no mention report listener/)
    t.control.onMentionReport(() => undefined)
    expect(await t.control.receive(inbound)).toMatchObject({ result: 'mentionReport' })
  })

  it('never hands a report to the chat listeners: it is not a chat event', async () => {
    const t = setup()
    await t.store.put(t.record)
    const chat = jest.fn()
    t.control.onChat(chat)
    t.control.onMentionReport(() => undefined)
    await t.control.receive(await t.inbound(VALID.payload))
    expect(chat).not.toHaveBeenCalled()
  })

  it("is kept by the chat service apart from the chat's events, once per envelope, oldest first", async () => {
    const t = setup()
    await t.store.put(t.record)
    const events: AgentChatEvents = {
      snapshot: () => [],
      all: () => new Map(),
      subscribe: () => () => undefined,
      list: async () => [],
      save: jest.fn(async () => undefined),
      update: jest.fn(async () => undefined),
    }
    let now = FIXTURE_NOW
    const service = new AgentChatService({
      control: t.control,
      store: t.store,
      events,
      reports: new KeyedMentionReportStore(t.agent),
      now: () => now,
    })
    await service.start()
    const changed = jest.fn()
    service.subscribe(changed)
    const first = await t.inbound(VALID.payload)
    await t.control.receive(first)
    now += 60_000
    const second = vector.valid[1]
    await t.control.receive(await t.inbound(second.payload))
    expect(await service.mentionReports(t.record.id)).toEqual([
      { id: (first.plaintext.body as { id: string }).id, at: new Date(FIXTURE_NOW).toISOString(), ...VALID.report },
      expect.objectContaining({ at: new Date(FIXTURE_NOW + 60_000).toISOString(), ...second.report }),
    ])
    expect(events.save).not.toHaveBeenCalled()
    expect(changed).toHaveBeenCalled()
    // A copy of the first: refused as repeated by the envelope, and kept once.
    await t.control.receive(first)
    expect(await service.mentionReports(t.record.id)).toHaveLength(2)
    expect(await service.mentionReports('another-agent')).toEqual([])
    service.stop()
  })

  it('the memory store keeps one report per envelope and agent, oldest first', async () => {
    const s = new MemoryMentionReportStore()
    const r = { ...VALID.report, agentId: 'a', envelopeId: 'urn:uuid:2', at: '2026-11-27T10:02:00.000Z' }
    await s.add(r)
    await s.add({ ...r, envelopeId: 'urn:uuid:1', at: '2026-11-27T10:01:00.000Z' })
    await s.add({ ...r, count: 5 })
    await s.add({ ...r, agentId: 'b' })
    expect((await s.list('a')).map((x) => [x.envelopeId, x.count])).toEqual([
      ['urn:uuid:1', 1],
      ['urn:uuid:2', 5],
    ])
  })
})

describe(`the stored reports: the newest ${MENTION_REPORTS_KEPT} per agent`, () => {
  const VALID = vector.valid[0]
  const minute = (n: number) => new Date(FIXTURE_NOW + n * 60_000).toISOString()
  const received = (n: number, agentId = 'a'): ReceivedMentionReport => ({
    ...VALID.report,
    agentId,
    envelopeId: `urn:uuid:${String(n).padStart(4, '0')}`,
    at: minute(n),
  })
  const stores: [string, () => MentionReportStore][] = [
    ['memory', () => new MemoryMentionReportStore()],
    [
      'keyed',
      () =>
        new KeyedMentionReportStore({ genericRecords: memoryGenericRecords(), config: { logger } } as unknown as Agent),
    ],
  ]

  it.each(stores)("%s: one past the cap drops the oldest, and only that agent's", async (_name, make) => {
    const s = make()
    for (let n = 0; n <= MENTION_REPORTS_KEPT; n++) await s.add(received(n))
    await s.add(received(0, 'b'))
    const kept = await s.list('a')
    expect(kept).toHaveLength(MENTION_REPORTS_KEPT)
    expect(kept[0].envelopeId).toBe(received(1).envelopeId)
    expect(kept[kept.length - 1].envelopeId).toBe(received(MENTION_REPORTS_KEPT).envelopeId)
    expect((await s.list('b')).map((r) => r.envelopeId)).toEqual([received(0).envelopeId])
  })

  // control: at the cap exactly nothing is dropped, so the test above is the cap and not a loss of the first report.
  it.each(stores)('control, %s: at exactly the cap every report is kept', async (_name, make) => {
    const s = make()
    for (let n = 0; n < MENTION_REPORTS_KEPT; n++) await s.add(received(n))
    expect(await s.list('a')).toHaveLength(MENTION_REPORTS_KEPT)
    expect((await s.list('a'))[0].envelopeId).toBe(received(0).envelopeId)
  })

  it.each(stores)(
    '%s: keeps by time, not by arrival: a report older than all it keeps is the one dropped',
    async (_name, make) => {
      const s = make()
      for (let n = 1; n <= MENTION_REPORTS_KEPT; n++) await s.add(received(n))
      await s.add(received(0))
      const kept = await s.list('a')
      expect(kept).toHaveLength(MENTION_REPORTS_KEPT)
      expect(kept.map((r) => r.envelopeId)).not.toContain(received(0).envelopeId)
    }
  )
})

describe("Keyring's words for it, in the owner's language", () => {
  const tFor = async (locale: Locale): Promise<TFunction> => {
    const instance = i18n.createInstance()
    // i18next's own default escaping is kept here, so the lines must turn it off themselves.
    // The app registers Portuguese as pt-BR (localization/index.ts); its file is pt-br.
    const lng = locale === 'pt-br' ? 'pt-BR' : locale
    await instance.init({ lng, resources: { [lng]: { translation: localeFile(locale) } } })
    return instance.t
  }
  const report = (over: Partial<MentionReport> = {}): MentionReport => ({
    member: 'Dana Reyes',
    room: 'Book club',
    count: 1,
    replied: true,
    ...over,
  })

  it.each([
    [
      'en',
      'Dana Reyes mentioned you in Book club.',
      'Dana Reyes mentioned you 3 times in Book club.',
      'Sent the fixed reply to Dana Reyes in Book club.',
    ],
    [
      'fr',
      'Dana Reyes vous a mentionné dans Book club.',
      'Dana Reyes vous a mentionné 3 fois dans Book club.',
      'Réponse fixe envoyée à Dana Reyes dans Book club.',
    ],
    [
      'pt-br',
      'Dana Reyes mencionou você em Book club.',
      'Dana Reyes mencionou você 3 vezes em Book club.',
      'Resposta fixa enviada a Dana Reyes em Book club.',
    ],
  ] as const)(
    '%s: one mention, several with the count, and the fixed reply only when it was sent',
    async (locale, one, three, sent) => {
      const t = await tFor(locale)
      expect(mentionReportLines(report(), t)).toEqual([one, sent])
      expect(mentionReportLines(report({ count: 3, replied: false }), t)).toEqual([three])
    }
  )

  it.each([
    ['fr', 'Dana Reyes vous a mentionné 1000000 fois dans Book club.'],
    ['pt-br', 'Dana Reyes mencionou você 1000000 vezes em Book club.'],
  ] as const)("%s: a million mentions take the language's own many form", async (locale, million) => {
    expect(new Intl.PluralRules(locale === 'pt-br' ? 'pt-BR' : locale).select(1_000_000)).toBe('many')
    const t = await tFor(locale)
    expect(mentionReportLines(report({ count: 1_000_000, replied: false }), t)).toEqual([million])
  })

  // control: without its _many form the same line is not the language's: i18next finds no key for `many`.
  it.each(['fr', 'pt-br'] as const)(
    'control, %s: without MentionedYouIn_many a million is not drawn in it',
    async (locale) => {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { MentionedYouIn_many: _many, ...rest } = localeFile(locale).ConnectedAgents
      const instance = i18n.createInstance()
      const lng = locale === 'pt-br' ? 'pt-BR' : locale
      await instance.init({ lng, resources: { [lng]: { translation: { ConnectedAgents: rest } } } })
      const [line] = mentionReportLines(report({ count: 1_000_000, replied: false }), instance.t)
      expect(line).not.toBe(mentionReportLines(report({ count: 1_000_000, replied: false }), await tFor(locale))[0])
      expect(line).not.toContain('Dana Reyes')
    }
  )

  it('draws the names as they are: not escaped, not interpolated again', async () => {
    const t = await tFor('en')
    expect(mentionReportLines(report({ member: "Zoë O'Brien & co", room: '<b>{{count}}</b>' }), t)).toEqual([
      "Zoë O'Brien & co mentioned you in <b>{{count}}</b>.",
      "Sent the fixed reply to Zoë O'Brien & co in <b>{{count}}</b>.",
    ])
  })

  // control: without its own escapeValue the line would be wrong for a name with an apostrophe.
  it('control: i18next escapes the same name when the line does not turn escaping off', async () => {
    const t = await tFor('en')
    expect(t('ConnectedAgents.MentionedYouIn', { member: "O'Brien", room: 'Book club', count: 1 })).not.toBe(
      "O'Brien mentioned you in Book club."
    )
  })

  it('has its keys in all three locales, with the same placeholders, and proposed until the plan words the count', () => {
    for (const key of ['MentionedYouIn_one', 'MentionedYouIn_other', 'SentFixedReply']) {
      const en = localeFile('en').ConnectedAgents[key]
      expect(en).toBeDefined()
      for (const locale of ['fr', 'pt-br'] as const) {
        const other = localeFile(locale).ConnectedAgents[key]
        const names = (s: string) => (s.match(/{{\w+}}/g) ?? []).sort()
        expect([key, locale, names(other)]).toEqual([key, locale, names(en)])
      }
      expect(key in PROPOSED_COPY).toBe(true)
    }
    expect(localeFile('en').ConnectedAgents.MentionedYouIn_other).toContain('{{count}}')
    // fr and pt-br's many form is their other form's words, proposed with it (PROPOSED_COPY lists en's keys only).
    for (const locale of ['fr', 'pt-br'] as const) {
      const strings = localeFile(locale).ConnectedAgents
      expect([locale, strings.MentionedYouIn_many]).toEqual([locale, strings.MentionedYouIn_other])
    }
    expect('MentionedYouIn_many' in localeFile('en').ConnectedAgents).toBe(false)
  })
})
