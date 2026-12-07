/**
 * Replies and reactions, as the writer's rule allows them (`real/recordWrites.ts`, `sendRecord`): nothing is sealed or
 * sent unless the room's profile lists what a body uses, and a build where sending isn't switched on sends nothing.
 */
import AsyncStorage from '@react-native-async-storage/async-storage'
import { readFileSync } from 'fs'
import { join } from 'path'

import { AgentRoomsService, postKey, type RoomsBackend, type RoomsCommunity } from '../real/agentRoomsService'
import { RecordMembersNotPermitted, RecordSendingOff, type RecordWrite } from '../real/recordWrites'
import { ROOMS_TASK } from '../real/wire'
import { RECORDS_ON_KEPT_KEY, resetRecordsOnKept } from '../recordsWereOn'
import { setAgentConnectEnabled } from '../../connected-agents/agentConnectFlag'
import { setAgentRoomsEnabled } from '../../connected-agents/agentRoomsFlag'
import { setRoomReadsEnabled } from '../../connected-agents/roomReadsFlag'
import { NOTE_BODY_MAX, RoomsHostRefused, RoomsRefused, RoomsUnavailable } from '../types'

const COMMUNITY: RoomsCommunity = { did: 'did:webvh:community:a', name: 'Garden club', personaDid: 'did:key:persona-a' }
const HOST = COMMUNITY.did
const ROOM = 'did:webvh:room:attributed1'
const OPEN_ROOM = 'did:webvh:room:open1'
const PRIVATE_ROOM = 'did:webvh:room:private1'
const ME = COMMUNITY.personaDid
const SOMEONE = 'did:key:someone-else'
const NOW = 1_800_000_000_000
const NOW_ISO = new Date(NOW).toISOString()
const EARLIER = '2026-11-01T10:00:00.000Z'

const b64url = (s: string) => Buffer.from(s, 'utf8').toString('base64url')
const unb64 = (s: string) => Buffer.from(s, 'base64url').toString('utf8')

const ALL = ['kind', 'inReplyTo', 'writtenAt', 'editedAt']
const SERVED = [
  ROOMS_TASK.keysList02,
  ROOMS_TASK.keysBrowse,
  ROOMS_TASK.keysRead,
  ROOMS_TASK.keysAct06,
  ROOMS_TASK.keysSeal02,
  ROOMS_TASK.keysSeal03,
  ROOMS_TASK.keysProfileRead,
]

interface Prior {
  version: number
  author?: string
  status?: string
  body: Record<string, unknown>
}

interface Setup {
  served?: string[]
  /** What the room's profile lists; `undefined`: no profile. */
  listed?: string[]
  /** Overrides the profile task's answer. */
  profile?: () => unknown
  records?: Record<string, Prior>
  head?: number
  recordSending?: boolean
  /** Overrides the listing's answer. */
  browse?: () => unknown
}

function setup(o: Setup = {}) {
  const state = { epoch: 3 }
  const agentTask = jest.fn(async (type: string, payload: Record<string, unknown>): Promise<unknown> => {
    switch (type) {
      case ROOMS_TASK.keysList02:
        return { rooms: [{ roomId: ROOM, epoch: state.epoch, earliestReadableEpoch: 0, member: ME }] }
      case ROOMS_TASK.keysBrowse:
        if (o.browse) return o.browse()
        return { records: o.head ? [{ key: 'note/older', version: o.head }] : [] }
      case ROOMS_TASK.keysProfileRead:
        if (o.profile) return o.profile()
        return o.listed
          ? { roomId: ROOM, status: 'found', profile: { name: 'Room', recordMembers: o.listed } }
          : { roomId: ROOM, status: 'absent' }
      case ROOMS_TASK.keysSeal02:
      case ROOMS_TASK.keysSeal03:
        return { sealed: { ciphertext: `sealed:${String(payload.plaintext)}`, nonce: 'nonce', epoch: state.epoch } }
      case ROOMS_TASK.keysRead: {
        const record = o.records?.[String(payload.key)]
        if (!record) throw new Error('notFound')
        return {
          key: payload.key,
          version: record.version,
          status: record.status ?? 'active',
          author: record.author ?? ME,
          plaintext: b64url(JSON.stringify(record.body)),
        }
      }
      case ROOMS_TASK.keysAct06:
      case ROOMS_TASK.keysAct11: {
        const document = payload.document as Record<string, unknown>
        return {
          principal: ME,
          document: {
            ...document,
            issuer: ME,
            payload: { ...(document.payload as Record<string, unknown>), presentation: { type: 'presentation' } },
            proof: { type: 'DataIntegrityProof' },
          },
        }
      }
      default:
        throw new Error(`unexpected agent task ${type}`)
    }
  })
  const communityTask = jest.fn(
    async (): Promise<unknown> => ({
      items: [
        { roomId: ROOM, host: HOST, visibility: 'attributed', actions: ['read', 'write'], state: 'admitted' },
        { roomId: OPEN_ROOM, host: HOST, visibility: 'open', actions: ['read', 'write'], state: 'admitted' },
        { roomId: PRIVATE_ROOM, host: HOST, visibility: 'private', actions: ['read', 'write'], state: 'admitted' },
      ],
    })
  )
  const sendCompleted = jest.fn(async (_did: string, _to: string, document: Record<string, unknown>) => {
    const payload = document.payload as { key: string; sealed?: { ciphertext: string } }
    return { key: payload.key, version: (o.head ?? 0) + 1, epoch: state.epoch }
  })
  let ids = 0
  const b = {
    agentLinked: () => true,
    agentServedTypes: async () => o.served ?? SERVED,
    agentTask,
    communities: async () => [COMMUNITY],
    communityTask,
    sendCompleted,
    newId: () => `opaque-${++ids}`,
    leaveCommunity: jest.fn(async () => undefined),
    decodeBase64Url: unb64,
    encodeBase64Url: b64url,
    hiddenOffers: async () => [],
    hideOffer: jest.fn(async () => undefined),
    warn: jest.fn(),
    recordSending: o.recordSending ?? true,
  } as unknown as RoomsBackend
  const service = new AgentRoomsService(b, undefined, { now: () => NOW })
  const tasks = (type: string) => agentTask.mock.calls.filter(([t]) => t === type)
  const sealedBody = () => {
    const [[type, payload]] = agentTask.mock.calls.filter(
      ([t]) => t === ROOMS_TASK.keysSeal02 || t === ROOMS_TASK.keysSeal03
    )
    return { type, body: JSON.parse(unb64(String(payload.plaintext))) as Record<string, unknown> }
  }
  return { service, agentTask, sendCompleted, state, tasks, sealedBody, warn: b.warn as unknown as jest.Mock }
}

const expectNothingWritten = (s: ReturnType<typeof setup>) => {
  expect(s.tasks(ROOMS_TASK.keysSeal02)).toHaveLength(0)
  expect(s.tasks(ROOMS_TASK.keysSeal03)).toHaveLength(0)
  expect(s.sendCompleted).not.toHaveBeenCalled()
}

const send = (s: ReturnType<typeof setup>, write: RecordWrite) => s.service.sendRecord(ROOM, write)

// What this phone saw on (`recordsWereOn`) is kept across services, as across launches: each test starts with none.
beforeEach(async () => {
  await AsyncStorage.setItem(RECORDS_ON_KEPT_KEY, '{}')
  resetRecordsOnKept()
})

describe('what a room lets its member write', () => {
  it('says in the log which part of the rule decided, by the spec’s words only (control: each way it can go)', async () => {
    const warnings = (s: ReturnType<typeof setup>) =>
      (s.warn.mock.calls as string[][]).map(([line]) => line).filter((line) => line.includes('record members'))

    const read = setup({ listed: ['kind', 'writtenAt', 'mood'] })
    await read.service.recordFeaturesIn(ROOM)
    await read.service.recordFeaturesIn(ROOM)
    expect(warnings(read)).toEqual([
      expect.stringMatching(/^rooms: \S+ record members read: lists kind,writtenAt \(\+1 other\); agent seals yes$/),
      expect.stringMatching(
        /^rooms: \S+ record members kept from this epoch: lists kind,writtenAt \(\+1 other\); agent seals yes$/
      ),
    ])
    // A word the community chose is counted, never written out.
    expect(warnings(read).join('\n')).not.toContain('mood')

    const none = setup({ listed: undefined })
    await none.service.recordFeaturesIn(ROOM)
    expect(warnings(none)).toEqual([expect.stringMatching(/record members read: lists none; agent seals yes$/)])

    const failed = setup({ profile: () => Promise.reject(new Error('timed out')) })
    await failed.service.recordFeaturesIn(ROOM)
    expect(warnings(failed)).toEqual([expect.stringMatching(/record members not read \([a-zA-Z]+\): lists none;/)])
    expect(warnings(failed).join('\n')).not.toContain('timed out')

    const noSeal = setup({ served: SERVED.filter((t) => t !== ROOMS_TASK.keysSeal03) })
    await noSeal.service.recordFeaturesIn(ROOM)
    expect(warnings(noSeal)).toEqual([expect.stringMatching(/; agent seals no$/)])

    const noProfile = setup({ served: SERVED.filter((t) => t !== ROOMS_TASK.keysProfileRead) })
    await noProfile.service.recordFeaturesIn(ROOM)
    expect(warnings(noProfile)).toEqual([
      expect.stringMatching(/record members not asked \(the agent reads no profile\): lists none;/),
    ])
  })

  // So a tester's log says which rooms let members give themselves a name. Control: before, it was counted as "+1 other".
  it('names memberProfile in the log line when the room lists it', async () => {
    const s = setup({ listed: ['kind', 'memberProfile', 'mood'] })
    await s.service.recordFeaturesIn(ROOM)
    const lines = (s.warn.mock.calls as string[][]).map(([line]) => line).filter((l) => l.includes('record members'))
    expect(lines).toEqual([
      expect.stringMatching(/record members read: lists kind,memberProfile \(\+1 other\); agent seals yes$/),
    ])
  })

  it('control: reads what the profile lists, and that the agent seals it', async () => {
    const s = setup({ listed: ['kind', 'writtenAt'] })
    expect(await s.service.recordFeaturesIn(ROOM)).toEqual({
      listed: ['kind', 'writtenAt'],
      canSeal: true,
      unresolved: false,
    })
  })

  it.each([
    ['no profile', { roomId: ROOM, status: 'absent' }],
    ['a cleared profile', { roomId: ROOM, status: 'cleared' }],
    ['a profile listing none', { roomId: ROOM, status: 'found', profile: { name: 'Room' } }],
    ['an answer that does not read', { status: 'found', profile: { recordMembers: 'kind' } }],
    // The whole listing is void, as the plugin reads it (room-offer-1.2 vector): never only its strings.
    ['a listing with a number in it', { roomId: ROOM, status: 'found', profile: { recordMembers: ['kind', 7] } }],
    ['a listing with null in it', { roomId: ROOM, status: 'found', profile: { recordMembers: ['kind', null] } }],
    [
      'a listing with an object in it',
      { roomId: ROOM, status: 'found', profile: { recordMembers: ['kind', { name: 'memberProfile' }] } },
    ],
    ['a cleared profile that still names members', { status: 'cleared', profile: { recordMembers: ['kind'] } }],
    ['an absent profile that still names members', { status: 'absent', profile: { recordMembers: ['kind'] } }],
  ])('%s lists nothing', async (_, answer) => {
    const s = setup({ profile: () => answer })
    expect((await s.service.recordFeaturesIn(ROOM)).listed).toEqual([])
  })

  // Since IN-776 a write learns the room's epoch from a key list read in the last few minutes (HELD_FRESH_MS) rather
  // than asking each time, so a move is seen at the next key list asked for any reason: here, the rooms listed again.
  it('reads the profile once per room epoch, and again when the epoch moves and a key list says so', async () => {
    const s = setup({ listed: ['kind'] })
    await s.service.recordFeaturesIn(ROOM)
    await s.service.recordFeaturesIn(ROOM)
    expect(s.tasks(ROOMS_TASK.keysProfileRead)).toHaveLength(1)
    s.state.epoch = 4
    // Not yet: the key list in hand still says epoch 3.
    await s.service.recordFeaturesIn(ROOM)
    expect(s.tasks(ROOMS_TASK.keysProfileRead)).toHaveLength(1)
    await s.service.listMyRooms()
    await s.service.recordFeaturesIn(ROOM)
    expect(s.tasks(ROOMS_TASK.keysProfileRead)).toHaveLength(2)
  })

  it('a lock forgets what it read', async () => {
    const s = setup({ listed: ['kind'] })
    await s.service.recordFeaturesIn(ROOM)
    s.service.dropOpenedRecords()
    await s.service.recordFeaturesIn(ROOM)
    expect(s.tasks(ROOMS_TASK.keysProfileRead)).toHaveLength(2)
  })

  it('a profile that could not be read permits none, says so, and is asked again', async () => {
    let fail = true
    const s = setup({
      profile: () => {
        if (fail) throw new Error('hostUnreachable')
        return { roomId: ROOM, status: 'found', profile: { name: 'Room', recordMembers: ['kind'] } }
      },
    })
    expect(await s.service.recordFeaturesIn(ROOM)).toEqual({ listed: [], canSeal: true, unresolved: true })
    fail = false
    expect((await s.service.recordFeaturesIn(ROOM)).listed).toEqual(['kind'])
  })

  it('a profile not found yet is not kept: one written later in the same epoch is read at the next ask', async () => {
    let answer: unknown = { roomId: ROOM, status: 'absent' }
    const s = setup({ profile: () => answer })
    expect((await s.service.recordFeaturesIn(ROOM)).listed).toEqual([])
    answer = { roomId: ROOM, status: 'found', profile: { name: 'Room', recordMembers: ['kind', 'memberProfile'] } }
    expect((await s.service.recordFeaturesIn(ROOM)).listed).toEqual(['kind', 'memberProfile'])
    expect(s.tasks(ROOMS_TASK.keysProfileRead)).toHaveLength(2)
  })

  it('control: a profile found is kept for the epoch, and asked once', async () => {
    const s = setup({ listed: ['kind', 'memberProfile'] })
    expect((await s.service.recordFeaturesIn(ROOM)).listed).toEqual(['kind', 'memberProfile'])
    expect((await s.service.recordFeaturesIn(ROOM)).listed).toEqual(['kind', 'memberProfile'])
    expect(s.tasks(ROOMS_TASK.keysProfileRead)).toHaveLength(1)
  })

  it('an agent that serves neither says so, and is asked nothing', async () => {
    const s = setup({ served: SERVED.filter((t) => t !== ROOMS_TASK.keysSeal03 && t !== ROOMS_TASK.keysProfileRead) })
    expect(await s.service.recordFeaturesIn(ROOM)).toEqual({ listed: [], canSeal: false, unresolved: false })
    expect(s.tasks(ROOMS_TASK.keysProfileRead)).toHaveLength(0)
  })
})

describe('a room whose replies and reactions were on', () => {
  const found = (listed: string[], extra: Record<string, unknown> = {}) => ({
    roomId: ROOM,
    status: 'found',
    profile: { name: 'Room', recordMembers: listed },
    ...extra,
  })
  const dropped = (s: ReturnType<typeof setup>) =>
    (s.warn.mock.calls as string[][]).map(([line]) => line).filter((line) => line.includes('dropped'))

  /** A room seen taking them at epoch 3, then answering `next` at epoch 4. */
  const seenOnThen = (next: () => unknown, o: Setup = {}) => {
    let answer: () => unknown = () => found(ALL)
    const s = setup({ ...o, profile: () => answer() })
    return {
      s,
      next: async () => {
        await s.service.recordFeaturesIn(ROOM)
        s.state.epoch = 4
        answer = next
        // The phone learns the move at its next key list (HELD_FRESH_MS).
        await s.service.listMyRooms()
        return s.service.recordFeaturesIn(ROOM)
      },
    }
  }

  it('says they were on, at the epoch they were seen on, and logs it once by epoch alone', async () => {
    const { s, next } = seenOnThen(() => found([]))
    expect(await next()).toEqual({ listed: [], canSeal: true, unresolved: false, wereOn: { epoch: 3 } })
    // The same epoch again is the profile already held: still said, logged once.
    expect((await s.service.recordFeaturesIn(ROOM)).wereOn).toEqual({ epoch: 3 })
    expect(dropped(s)).toEqual([expect.stringMatching(/^rooms: \S+ record members dropped since epoch 3$/)])
  })

  it('remembers it across a relaunch, and a lock logs it again', async () => {
    const first = setup({ listed: ALL })
    await first.service.recordFeaturesIn(ROOM)
    resetRecordsOnKept()
    const later = setup({ listed: [] })
    expect((await later.service.recordFeaturesIn(ROOM)).wereOn).toEqual({ epoch: 3 })
    later.service.dropOpenedRecords()
    await later.service.recordFeaturesIn(ROOM)
    expect(dropped(later)).toHaveLength(2)
  })

  it('a room seen with replies alone counts as seen on (control: the same rule the sheet uses)', async () => {
    await setup({ listed: ['inReplyTo'] }).service.recordFeaturesIn(ROOM)
    expect((await setup({ listed: [] }).service.recordFeaturesIn(ROOM)).wereOn).toEqual({ epoch: 3 })
  })

  it('a room seen listing only what neither needs is not seen on (control)', async () => {
    await setup({ listed: ['kind', 'writtenAt'] }).service.recordFeaturesIn(ROOM)
    expect((await setup({ listed: [] }).service.recordFeaturesIn(ROOM)).wereOn).toBeUndefined()
  })

  it.each([
    ['a stale profile', () => found([], { stale: true })],
    ['no profile', () => ({ roomId: ROOM, status: 'absent' })],
    ['a cleared profile', () => ({ roomId: ROOM, status: 'cleared' })],
    ['an answer with no status', () => ({ roomId: ROOM, profile: { recordMembers: [] } })],
    [
      'a profile that cannot be read',
      () => {
        throw new Error('hostUnreachable')
      },
    ],
    ['a profile that still permits them', () => found(['inReplyTo'])],
  ])('%s keeps the words of today, and logs nothing of it (control)', async (_what, next) => {
    const { s, next: then } = seenOnThen(next)
    expect((await then()).wereOn).toBeUndefined()
    expect(dropped(s)).toEqual([])
  })

  it('an agent that stops sealing keeps the words of today (control)', async () => {
    await setup({ listed: ALL }).service.recordFeaturesIn(ROOM)
    const noSeal = setup({ listed: [], served: SERVED.filter((t) => t !== ROOMS_TASK.keysSeal03) })
    expect((await noSeal.service.recordFeaturesIn(ROOM)).wereOn).toBeUndefined()
  })

  it('a room never seen on keeps the words of today (control)', async () => {
    const s = setup({ listed: [] })
    expect((await s.service.recordFeaturesIn(ROOM)).wereOn).toBeUndefined()
    expect(dropped(s)).toEqual([])
  })

  it('still sends nothing it would not have: a reply in such a room is refused, saying they were on', async () => {
    const { s, next } = seenOnThen(() => found([]))
    await next()
    const error = await send(s, { type: 'message', body: 'yes', inReplyTo: { key: 'm1', version: 2 } }).catch(
      (e: unknown) => e
    )
    expect(error).toBeInstanceOf(RecordMembersNotPermitted)
    expect((error as RecordMembersNotPermitted).features.wereOn).toEqual({ epoch: 3 })
    expectNothingWritten(s)
  })
})

describe('sending is off', () => {
  it('sends nothing, reads nothing, until it is switched on', async () => {
    const s = setup({ listed: ALL, recordSending: false })
    await expect(send(s, { type: 'message', body: 'hello' })).rejects.toBeInstanceOf(RecordSendingOff)
    await expect(send(s, { type: 'reaction', value: '👍', target: { key: 'm1' } })).rejects.toBeInstanceOf(
      RecordSendingOff
    )
    expect(s.agentTask).not.toHaveBeenCalled()
    expect(s.sendCompleted).not.toHaveBeenCalled()
  })

  it('says so up front, so a screen asks nothing of the room; on only where the backend says (control)', () => {
    const off = setup({ listed: ALL, recordSending: false })
    expect(off.service.recordSendingOn()).toBe(false)
    expect(off.agentTask).not.toHaveBeenCalled()
    expect(setup({ listed: ALL }).service.recordSendingOn()).toBe(true)
  })

  it('the real backend takes it from the release’s switch on each ask, never from a value of its own', () => {
    const source = readFileSync(join(__dirname, '../real/agentRoomsBackend.ts'), 'utf8')
    expect(source).toContain('resolveSender') // control: this is the file that builds the real backend
    expect(source).toMatch(/get recordSending\(\)\s*\{\s*return isRoomRecordSendingOn\(\)/)
    expect(source).not.toMatch(/recordSending:/)
  })
})

describe('a message', () => {
  const PLAIN = { roomId: ROOM, key: 'opaque-1', version: 1, author: ME, body: 'hello' }

  // IN-736: the outbox clears a post the room lists by the key said ahead (useRoomSend), and an attributed room's message
  // goes by this path, not the note's. Its key must be the one said ahead too.
  it('with an idempotency key, takes the key the service says ahead, before anything is sent', async () => {
    const s = setup()
    const ahead = s.service.postKeyFor('post-7')
    expect(s.sendCompleted).not.toHaveBeenCalled()
    expect(ahead).toBe(postKey('post-7'))
    expect((await send(s, { type: 'message', body: 'hello', idempotencyKey: 'post-7' })).key).toBe(ahead)
    expect(s.sealedBody().body).toMatchObject({ key: ahead })
  })

  it('with nothing listed is exactly today’s sealed post', async () => {
    const s = setup()
    await send(s, { type: 'message', body: 'hello' })
    expect(s.sealedBody().body).toEqual(PLAIN)
  })

  // P1, fb-P1d: the owner's agents a message mentions.
  it('with mentions the profile does not list, is byte-identical to today’s sealed post', async () => {
    const s = setup({ listed: ['kind'] })
    const today = setup({ listed: ['kind'] })
    await send(s, { type: 'message', body: 'hello @notes-helper-7f3k', mentions: ['did:key:z6MkHelper'] })
    await send(today, { type: 'message', body: 'hello @notes-helper-7f3k' })
    expect(JSON.stringify(s.sealedBody())).toBe(JSON.stringify(today.sealedBody()))
    expect(s.sealedBody().body.mentions).toBeUndefined()
  })

  it('control: a profile that lists mentions adds exactly that member', async () => {
    const s = setup({ listed: ['kind', 'mentions'] })
    const today = setup({ listed: ['kind', 'mentions'] })
    await send(s, { type: 'message', body: 'hello @notes-helper-7f3k', mentions: ['did:key:z6MkHelper'] })
    await send(today, { type: 'message', body: 'hello @notes-helper-7f3k' })
    expect(s.sealedBody().body).toEqual({ ...today.sealedBody().body, mentions: ['did:key:z6MkHelper'] })
  })

  it('a plain body goes at seal 0.2 wherever the agent serves it, as today, and is refused where it serves no 0.2', async () => {
    const both = setup()
    await send(both, { type: 'message', body: 'hello' })
    expect(both.sealedBody()).toEqual({ type: ROOMS_TASK.keysSeal02, body: PLAIN })

    const older = setup({ served: SERVED.filter((t) => t !== ROOMS_TASK.keysSeal03) })
    await send(older, { type: 'message', body: 'hello' })
    expect(older.sealedBody()).toEqual({ type: ROOMS_TASK.keysSeal02, body: PLAIN })

    // As main refuses it: never written at 0.3 unwatched, and the version it needs is named.
    const only03 = setup({ served: SERVED.filter((t) => t !== ROOMS_TASK.keysSeal02) })
    await expect(send(only03, { type: 'message', body: 'hello' })).rejects.toBeInstanceOf(RoomsUnavailable)
    expectNothingWritten(only03)
    const caps = await only03.service.roomCapabilities(ROOM)
    expect(caps.write).toEqual({
      status: 'unavailable',
      reason: 'agentDoesNotServe',
      detail: `the agent does not serve ${ROOMS_TASK.keysSeal02}`,
    })
  })

  it('a note written the existing way still goes at seal 0.2 on an agent serving both, its body unchanged', async () => {
    const s = setup({ recordSending: false })
    const preview = await s.service.prepareWrite(ROOM, { title: 'Agenda', body: 'Bring seeds' })
    await s.service.confirmWrite(preview.token)
    expect(s.sealedBody().type).toBe(ROOMS_TASK.keysSeal02)
    expect(s.sealedBody().body).toEqual({
      roomId: ROOM,
      key: 'opaque-1',
      version: 1,
      author: ME,
      title: 'Agenda',
      body: 'Bring seeds',
    })
  })

  it('an agent serving no seal that signs as the member can’t write at all', async () => {
    const s = setup({ served: SERVED.filter((t) => t !== ROOMS_TASK.keysSeal02 && t !== ROOMS_TASK.keysSeal03) })
    await expect(send(s, { type: 'message', body: 'hello' })).rejects.toBeInstanceOf(RoomsUnavailable)
    expectNothingWritten(s)
  })

  it('carries what the room lists, and only that', async () => {
    const s = setup({ listed: ['kind'] })
    await send(s, { type: 'message', body: 'hello' })
    expect(s.sealedBody().body).toEqual({
      roomId: ROOM,
      key: 'opaque-1',
      version: 1,
      author: ME,
      body: 'hello',
      kind: 'message',
    })
    expect(s.sealedBody().type).toBe(ROOMS_TASK.keysSeal03)
  })

  it('carries when it was written, in the schema’s form', async () => {
    const s = setup({ listed: ['kind', 'writtenAt'] })
    await send(s, { type: 'message', body: 'hello' })
    expect(s.sealedBody().body.writtenAt).toBe(NOW_ISO)
    expect(NOW_ISO).toMatch(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,9})?Z$/)
  })

  it('an agent that can’t seal the members sends it plain, even in a room that lists them', async () => {
    const s = setup({ listed: ALL, served: SERVED.filter((t) => t !== ROOMS_TASK.keysSeal03) })
    await send(s, { type: 'message', body: 'hello' })
    expect(s.sealedBody().type).toBe(ROOMS_TASK.keysSeal02)
    expect(s.sealedBody().body).not.toHaveProperty('kind')
  })

  it('a profile that can’t be read sends it plain', async () => {
    const s = setup({
      profile: () => {
        throw new Error('hostUnreachable')
      },
    })
    await send(s, { type: 'message', body: 'hello' })
    expect(s.sealedBody().body).not.toHaveProperty('kind')
  })
})

describe("a message's words", () => {
  // An empty message reads as a withdrawn one; a post's own path refuses both of these, and so does this one.
  it.each([
    ['empty', 'message', 'no text', ''],
    ['empty', 'message', 'only spaces and a line break', '  \n '],
    ['tooLong', 'message', 'one character over the limit', 'x'.repeat(NOTE_BODY_MAX + 1)],
    ['empty', 'edit', 'only a space', ' '],
    ['tooLong', 'edit', 'one character over the limit', 'x'.repeat(NOTE_BODY_MAX + 1)],
  ])('refused as %s: the %s, with %s, sends nothing', async (reason, type, _what, body) => {
    const s = setup({ listed: ALL })
    const write = (type === 'edit' ? { type, key: 'm9', body } : { type, body }) as RecordWrite
    await expect(send(s, write)).rejects.toMatchObject({ name: 'RoomsRefused', code: reason })
    expectNothingWritten(s)
    expect(s.agentTask).not.toHaveBeenCalled()
  })

  it('control: a message at exactly the limit goes', async () => {
    const s = setup({ listed: ALL })
    await send(s, { type: 'message', body: 'x'.repeat(NOTE_BODY_MAX) })
    expect(s.sendCompleted).toHaveBeenCalledTimes(1)
  })
})

describe('a reply', () => {
  const reply: RecordWrite = { type: 'message', body: 'yes', inReplyTo: { key: 'm1', version: 2 } }

  it('names what it answers when the room lists it', async () => {
    const s = setup({ listed: ALL })
    await send(s, reply)
    expect(s.sealedBody().body).toMatchObject({ kind: 'message', inReplyTo: { key: 'm1', version: 2 }, body: 'yes' })
    expect(s.sealedBody().type).toBe(ROOMS_TASK.keysSeal03)
  })

  it('is refused, not sent without its target, when the room does not list it', async () => {
    const s = setup({ listed: ['kind', 'writtenAt'] })
    const error = await send(s, reply).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RecordMembersNotPermitted)
    expect((error as RecordMembersNotPermitted).refused).toEqual(['inReplyTo'])
    expectNothingWritten(s)
  })

  it('is refused by an agent that can’t seal it', async () => {
    const s = setup({ listed: ALL, served: SERVED.filter((t) => t !== ROOMS_TASK.keysSeal03) })
    await expect(send(s, reply)).rejects.toBeInstanceOf(RecordMembersNotPermitted)
    expectNothingWritten(s)
  })
})

describe('a reply in an open room', () => {
  const reply: RecordWrite = { type: 'message', body: 'yes', inReplyTo: { key: 'm1', version: 2 } }
  const OPEN_SERVED = [...SERVED, ROOMS_TASK.keysAct11]
  const sendOpen = (s: ReturnType<typeof setup>, write: RecordWrite) => s.service.sendRecord(OPEN_ROOM, write)
  /** A refusal as the host's leg throws it (`VtiRefusal`), the task's own code in `details`. */
  const refusal = (code: string) =>
    Object.assign(new Error(`refused: ${code}`), { name: 'VtiRefusal', code: 'taskFailed', details: { code } })
  const sentDocument = (s: ReturnType<typeof setup>) => {
    const [[, to, document]] = s.sendCompleted.mock.calls
    return { to, document: document as { type: string; payload: Record<string, unknown> } }
  }

  it('goes as rooms/records/put/0.5, completed at act 0.11, its body and what it answers in the clear', async () => {
    const s = setup({ served: OPEN_SERVED, listed: ['inReplyTo'] })
    const { key } = await sendOpen(s, reply)
    expect(s.tasks(ROOMS_TASK.keysAct11)).toHaveLength(1)
    expect(s.tasks(ROOMS_TASK.keysAct06)).toHaveLength(0)
    const { to, document } = sentDocument(s)
    expect(to).toBe(HOST)
    expect(document.type).toBe(ROOMS_TASK.recordsPut05)
    expect(document.payload).toMatchObject({ roomId: OPEN_ROOM, key, expectedVersion: 0 })
    // Exactly these, nothing else in the clear.
    expect(document.payload.cleartext).toEqual({ body: 'yes', inReplyTo: { key: 'm1', version: 2 } })
    // Nothing is sealed in an open room.
    expect(s.tasks(ROOMS_TASK.keysSeal02)).toHaveLength(0)
    expect(s.tasks(ROOMS_TASK.keysSeal03)).toHaveLength(0)
  })

  it('says it is a message, and when it was written, where the room lists those (as an attributed room does)', async () => {
    const s = setup({ served: OPEN_SERVED, listed: ALL })
    await sendOpen(s, reply)
    expect(sentDocument(s).document.payload.cleartext).toEqual({
      kind: 'message',
      body: 'yes',
      inReplyTo: { key: 'm1', version: 2 },
      writtenAt: NOW_ISO,
    })
  })

  it('with an idempotency key, goes under the key said ahead', async () => {
    const s = setup({ served: OPEN_SERVED, listed: ALL })
    const { key } = await sendOpen(s, { ...reply, idempotencyKey: 'post-7' })
    expect(key).toBe(postKey('post-7'))
    expect(sentDocument(s).document.payload.key).toBe(postKey('post-7'))
  })

  it('sent again after its answer was lost: the record already under its own key is this reply', async () => {
    const key = postKey('post-7')
    const s = setup({
      served: OPEN_SERVED,
      listed: ALL,
      records: { [key]: { version: 1, body: { roomId: OPEN_ROOM, key, version: 1, author: ME, body: 'yes' } } },
    })
    s.sendCompleted.mockRejectedValueOnce(refusal('rooms/records/put:versionConflict'))
    expect(await sendOpen(s, { ...reply, idempotencyKey: 'post-7' })).toEqual({ key, version: 1 })
  })

  it('CONTROL: the same refusal with nothing under its key is a refusal', async () => {
    const s = setup({ served: OPEN_SERVED, listed: ALL })
    s.sendCompleted.mockRejectedValueOnce(refusal('rooms/records/put:versionConflict'))
    await expect(sendOpen(s, { ...reply, idempotencyKey: 'post-7' })).rejects.toBeInstanceOf(RoomsRefused)
  })

  it('is refused, not sent, when the room does not list inReplyTo', async () => {
    const s = setup({ served: OPEN_SERVED, listed: ['kind', 'writtenAt'] })
    const error = await sendOpen(s, reply).catch((e: unknown) => e)
    expect((error as RecordMembersNotPermitted).refused).toEqual(['inReplyTo'])
    expect(s.tasks(ROOMS_TASK.keysAct11)).toHaveLength(0)
    expect(s.sendCompleted).not.toHaveBeenCalled()
  })

  it('an agent that does not serve act 0.11 cannot send it, and says so up front (control: one that does)', async () => {
    const without = setup({ listed: ALL })
    expect((await without.service.recordFeaturesIn(OPEN_ROOM)).canSeal).toBe(false)
    const error = await sendOpen(without, reply).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RecordMembersNotPermitted)
    expect((error as RecordMembersNotPermitted).features.canSeal).toBe(false)
    expect(without.sendCompleted).not.toHaveBeenCalled()

    const withIt = setup({ served: OPEN_SERVED, listed: ALL })
    expect((await withIt.service.recordFeaturesIn(OPEN_ROOM)).canSeal).toBe(true)
  })

  it('an attributed room seals its reply, and puts it as any write: nothing in the clear (control)', async () => {
    const s = setup({ served: OPEN_SERVED, listed: ALL })
    await send(s, reply)
    expect(s.sealedBody().type).toBe(ROOMS_TASK.keysSeal03)
    const [[, , document]] = s.sendCompleted.mock.calls
    const payload = (document as { payload: Record<string, unknown> }).payload
    expect(payload).toHaveProperty('sealed')
    expect(payload).not.toHaveProperty('cleartext')
  })

  it.each(['unsupportedVersion', 'unsupportedType'])(
    'a host that answers %s cannot take replies: refused, not offered again, and said to be the host',
    async (code) => {
      const s = setup({ served: OPEN_SERVED, listed: ALL })
      s.sendCompleted.mockRejectedValueOnce(refusal(`rooms/records/put:${code}`))
      const error = await sendOpen(s, reply).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(RecordMembersNotPermitted)
      expect((error as RecordMembersNotPermitted).features.hostTakesNone).toBe(true)
      expect(await s.service.recordFeaturesIn(OPEN_ROOM)).toMatchObject({ canSeal: false, hostTakesNone: true })
      await expect(sendOpen(s, reply)).rejects.toBeInstanceOf(RecordMembersNotPermitted)
      expect(s.sendCompleted).toHaveBeenCalledTimes(1)
    }
  )

  it('an agent that will not complete it (typeNotActable) is not asked again, and it is the agent, not the host', async () => {
    const s = setup({ served: OPEN_SERVED, listed: ALL })
    const real = s.agentTask.getMockImplementation()!
    s.agentTask.mockImplementation(async (type: string, payload: Record<string, unknown>) => {
      if (type === ROOMS_TASK.keysAct11) throw refusal('rooms/keys/act:typeNotActable')
      return real(type, payload)
    })
    const error = await sendOpen(s, reply).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RecordMembersNotPermitted)
    expect((error as RecordMembersNotPermitted).features.hostTakesNone).toBeUndefined()
    const after = await s.service.recordFeaturesIn(OPEN_ROOM)
    expect(after.canSeal).toBe(false)
    expect(after.hostTakesNone).toBeUndefined()
    await expect(sendOpen(s, reply)).rejects.toBeInstanceOf(RecordMembersNotPermitted)
    expect(s.tasks(ROOMS_TASK.keysAct11)).toHaveLength(1)
    expect(s.sendCompleted).not.toHaveBeenCalled()
  })

  it.each(['notAMember', 'unsupportedType'])(
    'CONTROL: the agent refusing with %s is about this reply only, and is not the host’s',
    async (code) => {
      const s = setup({ served: OPEN_SERVED, listed: ALL })
      const real = s.agentTask.getMockImplementation()!
      s.agentTask.mockImplementation(async (type: string, payload: Record<string, unknown>) => {
        if (type === ROOMS_TASK.keysAct11) throw refusal(`rooms/keys/act:${code}`)
        return real(type, payload)
      })
      const error = await sendOpen(s, reply).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(RoomsRefused)
      expect(error).not.toBeInstanceOf(RoomsHostRefused)
      const after = await s.service.recordFeaturesIn(OPEN_ROOM)
      expect(after.canSeal).toBe(true)
      expect(after.hostTakesNone).toBeUndefined()
    }
  )

  it('CONTROL: any other refusal is the host’s answer to this reply only', async () => {
    const s = setup({ served: OPEN_SERVED, listed: ALL })
    s.sendCompleted.mockRejectedValueOnce(refusal('rooms/records/put:forbidden'))
    const error = await sendOpen(s, reply).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RoomsHostRefused)
    expect((error as RoomsRefused).code).toBe('forbidden')
    expect((await s.service.recordFeaturesIn(OPEN_ROOM)).canSeal).toBe(true)
  })

  it.each<[string, RecordWrite]>([
    ['a message that answers nothing', { type: 'message', body: 'hello' }],
    ['a reply that names someone', { ...reply, mentions: [SOMEONE] }],
    ['an edit of a message', { type: 'edit', key: 'm9', body: 'changed' }],
  ])('%s is not sent in an open room, nor anything in its place', async (_, write) => {
    const s = setup({ served: OPEN_SERVED, listed: ALL })
    const error = await sendOpen(s, write).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RoomsRefused)
    // Keyring's own refusal, not the host's.
    expect(error).not.toBeInstanceOf(RoomsHostRefused)
    expect(s.tasks(ROOMS_TASK.keysAct11)).toHaveLength(0)
    expect(s.sendCompleted).not.toHaveBeenCalled()
  })
})

describe('a reaction in an open room', () => {
  const OPEN_SERVED = [...SERVED, ROOMS_TASK.keysAct11]
  const like: RecordWrite = { type: 'reaction', value: '👍', target: { key: 'm1' } }
  const sendOpen = (s: ReturnType<typeof setup>, write: RecordWrite) => s.service.sendRecord(OPEN_ROOM, write)
  const sent = (s: ReturnType<typeof setup>) => {
    const [[, , document]] = s.sendCompleted.mock.calls
    return document as { type: string; payload: Record<string, unknown> }
  }
  const prior = (over: Record<string, unknown> = {}): Prior => ({
    version: 4,
    body: {
      roomId: OPEN_ROOM,
      key: 'r1',
      version: 4,
      author: ME,
      kind: 'reaction',
      inReplyTo: { key: 'm1' },
      writtenAt: EARLIER,
      body: '👍',
      ...over,
    },
  })

  it('goes as put 0.5: its kind, what it answers, when, and its value, in the clear', async () => {
    const s = setup({ served: OPEN_SERVED, listed: ALL })
    const { key } = await sendOpen(s, like)
    expect(sent(s).type).toBe(ROOMS_TASK.recordsPut05)
    expect(sent(s).payload).toMatchObject({ roomId: OPEN_ROOM, key, expectedVersion: 0 })
    expect(sent(s).payload.cleartext).toEqual({
      kind: 'reaction',
      inReplyTo: { key: 'm1' },
      writtenAt: NOW_ISO,
      body: '👍',
    })
    expect(s.tasks(ROOMS_TASK.keysSeal03)).toHaveLength(0)
  })

  it('has no fallback where the room does not list what it needs: refused, nothing sent', async () => {
    const s = setup({ served: OPEN_SERVED, listed: ['inReplyTo'] })
    const error = await sendOpen(s, like).catch((e: unknown) => e)
    expect((error as RecordMembersNotPermitted).refused).toEqual(['kind', 'writtenAt'])
    expect(s.sendCompleted).not.toHaveBeenCalled()
  })

  it('changing your own reaction is a new version of the same record, keeping its kind, target and time', async () => {
    const s = setup({ served: OPEN_SERVED, listed: ALL, records: { r1: prior() } })
    await sendOpen(s, { type: 'changeReaction', key: 'r1', value: '❤️' })
    expect(sent(s).payload).toMatchObject({ key: 'r1', expectedVersion: 4 })
    expect(sent(s).payload.cleartext).toEqual({
      kind: 'reaction',
      inReplyTo: { key: 'm1' },
      writtenAt: EARLIER,
      editedAt: NOW_ISO,
      body: '❤️',
    })
  })

  it('taking your own reaction back is a new version with an empty value', async () => {
    const s = setup({ served: OPEN_SERVED, listed: ALL, records: { r1: prior() } })
    await sendOpen(s, { type: 'withdraw', key: 'r1' })
    expect(sent(s).payload).toMatchObject({ key: 'r1', expectedVersion: 4 })
    expect(sent(s).payload.cleartext).toMatchObject({ kind: 'reaction', inReplyTo: { key: 'm1' }, body: '' })
  })

  it.each<[string, Prior, RecordWrite, string]>([
    [
      "someone else's reaction",
      { ...prior({ author: SOMEONE }), author: SOMEONE },
      { type: 'withdraw', key: 'r1' },
      'notYours',
    ],
    ['a message, taken back', prior({ kind: 'message', body: 'hi' }), { type: 'withdraw', key: 'r1' }, 'notThatKind'],
    [
      'a message, changed as a reaction',
      prior({ kind: 'message', body: 'hi' }),
      { type: 'changeReaction', key: 'r1', value: '❤️' },
      'notThatKind',
    ],
  ])('CONTROL: %s is not rewritten, and nothing is sent', async (_name, record, write, code) => {
    const s = setup({ served: OPEN_SERVED, listed: ALL, records: { r1: record } })
    await expect(sendOpen(s, write)).rejects.toMatchObject({ code })
    expect(s.sendCompleted).not.toHaveBeenCalled()
  })

  it("CONTROL: an agent whose ladder doesn't reach act 0.11 sends none", async () => {
    const s = setup({ listed: ALL })
    await expect(sendOpen(s, like)).rejects.toBeInstanceOf(RecordMembersNotPermitted)
    expect(s.sendCompleted).not.toHaveBeenCalled()
  })
})

describe('an agent notice in an open room (room reads R5)', () => {
  const OPEN_SERVED = [...SERVED, ROOMS_TASK.keysAct11]
  const notice: RecordWrite = {
    type: 'agentNotice',
    kind: 'agentRecentPosts',
    body: "Ada's agent can now read the last 20 messages here.",
    members: { agent: 'did:key:z6MkAgent', grantId: 'g', state: 'on' },
  }
  const sent = (s: ReturnType<typeof setup>) => {
    const [[, , document]] = s.sendCompleted.mock.calls
    return document as { type: string; payload: Record<string, unknown> }
  }
  const on = (enabled: boolean) => {
    setAgentConnectEnabled(enabled)
    setAgentRoomsEnabled(enabled)
    setRoomReadsEnabled(enabled)
  }
  afterEach(() => on(false))

  it('is refused with the room reads switch off, and nothing is sent', async () => {
    const s = setup({ served: OPEN_SERVED, listed: [...ALL, 'agentRecentPosts', 'agent', 'grantId', 'state'] })
    await expect(s.service.sendRecord(OPEN_ROOM, notice)).rejects.toBeInstanceOf(RoomsRefused)
    expect(s.sendCompleted).not.toHaveBeenCalled()
  })

  it('goes as put 0.5 with its kind, and each member only where the profile lists it', async () => {
    on(true)
    const s = setup({ served: OPEN_SERVED, listed: [...ALL, 'agentRecentPosts', 'agent', 'state'] })
    await s.service.sendRecord(OPEN_ROOM, notice)
    expect(sent(s).type).toBe(ROOMS_TASK.recordsPut05)
    expect(sent(s).payload.cleartext).toEqual({
      kind: 'agentRecentPosts',
      writtenAt: NOW_ISO,
      body: "Ada's agent can now read the last 20 messages here.",
      agent: 'did:key:z6MkAgent',
      state: 'on',
    })
  })

  it('is refused where the profile does not list the kind', async () => {
    on(true)
    const s = setup({ served: OPEN_SERVED, listed: ALL })
    await expect(s.service.sendRecord(OPEN_ROOM, notice)).rejects.toBeInstanceOf(RecordMembersNotPermitted)
    expect(s.sendCompleted).not.toHaveBeenCalled()
  })
})

describe("a member's opt-out in an open room (room reads R6)", () => {
  const OPEN_SERVED = [...SERVED, ROOMS_TASK.keysAct11]
  const OPT_LISTED = [...ALL, 'agentContextOptOut', 'agentContext']
  const optOut: RecordWrite = {
    type: 'agentContextOptOut',
    exclude: true,
    body: 'Ada asked agents to leave her messages out.',
  }
  const sent = (s: ReturnType<typeof setup>) => {
    const [[, , document]] = s.sendCompleted.mock.calls
    return document as { type: string; payload: Record<string, unknown> }
  }
  const on = (enabled: boolean) => {
    setAgentConnectEnabled(enabled)
    setAgentRoomsEnabled(enabled)
    setRoomReadsEnabled(enabled)
  }
  afterEach(() => on(false))

  it('is refused with the room reads switch off, and nothing is sent', async () => {
    const s = setup({ served: OPEN_SERVED, listed: OPT_LISTED })
    await expect(s.service.sendRecord(OPEN_ROOM, optOut)).rejects.toBeInstanceOf(RoomsRefused)
    expect(s.sendCompleted).not.toHaveBeenCalled()
  })

  it('goes as put 0.5: kind agentContextOptOut, agentContext exclude or include, writtenAt where listed', async () => {
    on(true)
    const s = setup({ served: OPEN_SERVED, listed: OPT_LISTED })
    await s.service.sendRecord(OPEN_ROOM, optOut)
    expect(sent(s).type).toBe(ROOMS_TASK.recordsPut05)
    expect(sent(s).payload.cleartext).toEqual({
      kind: 'agentContextOptOut',
      agentContext: 'exclude',
      writtenAt: NOW_ISO,
      body: 'Ada asked agents to leave her messages out.',
    })
  })

  it('is refused where the profile does not list agentContext, and nothing is sent', async () => {
    on(true)
    const s = setup({ served: OPEN_SERVED, listed: [...ALL, 'agentContextOptOut'] })
    await expect(s.service.sendRecord(OPEN_ROOM, optOut)).rejects.toBeInstanceOf(RecordMembersNotPermitted)
    expect(s.sendCompleted).not.toHaveBeenCalled()
  })

  it('is refused in an attributed room', async () => {
    on(true)
    const s = setup({ listed: OPT_LISTED })
    await expect(send(s, optOut)).rejects.toMatchObject({ code: 'tierNotYet' })
    expectNothingWritten(s)
  })

  it("reads the room's opt-out records only, with their writer, time and cleartext", async () => {
    on(true)
    const s = setup({
      served: OPEN_SERVED,
      listed: OPT_LISTED,
      browse: () => ({
        records: [
          {
            key: 'o1',
            version: 4,
            status: 'active',
            kind: 'agentContextOptOut',
            createdBy: SOMEONE,
            createdAt: EARLIER,
          },
          { key: 'm1', version: 5, status: 'active', kind: 'message', createdBy: SOMEONE },
          { key: 'o2', version: 6, status: 'retracted', kind: 'agentContextOptOut', createdBy: SOMEONE },
        ],
      }),
      records: {
        o1: { version: 4, author: SOMEONE, body: { kind: 'agentContextOptOut', agentContext: 'exclude', body: 'x' } },
        m1: { version: 5, author: SOMEONE, body: { kind: 'message', body: 'hello' } },
      },
    })
    expect(await s.service.agentContextOptOuts(OPEN_ROOM)).toEqual([
      {
        key: 'o1',
        version: 4,
        createdBy: SOMEONE,
        createdAt: EARLIER,
        cleartext: { kind: 'agentContextOptOut', agentContext: 'exclude', body: 'x' },
      },
    ])
    const reads = s.tasks(ROOMS_TASK.keysRead).map(([, p]) => p.key)
    expect(reads).not.toContain('m1')
  })

  it('reads none with the room reads switch off, or in an attributed room', async () => {
    const s = setup({ served: OPEN_SERVED, listed: OPT_LISTED })
    expect(await s.service.agentContextOptOuts(OPEN_ROOM)).toEqual([])
    on(true)
    expect(await s.service.agentContextOptOuts(ROOM)).toEqual([])
    expect(s.tasks(ROOMS_TASK.keysBrowse)).toHaveLength(0)
  })
})

describe("a post's agentContext marker (room reads R6)", () => {
  const post: RecordWrite = { type: 'message', body: 'Not for agents', agentContext: 'exclude' }
  const on = (enabled: boolean) => {
    setAgentConnectEnabled(enabled)
    setAgentRoomsEnabled(enabled)
    setRoomReadsEnabled(enabled)
  }
  afterEach(() => on(false))

  it('is sealed where the profile lists agentContext', async () => {
    on(true)
    const s = setup({ listed: [...ALL, 'agentContext'] })
    await send(s, post)
    expect(s.sealedBody().body).toMatchObject({ kind: 'message', body: 'Not for agents', agentContext: 'exclude' })
  })

  it('is dropped where the profile does not list it, and the post still goes', async () => {
    on(true)
    const s = setup({ listed: ALL })
    await send(s, post)
    expect(s.sealedBody().body).not.toHaveProperty('agentContext')
  })

  it('is dropped with the room reads switch off', async () => {
    const s = setup({ listed: [...ALL, 'agentContext'] })
    await send(s, post)
    expect(s.sealedBody().body).not.toHaveProperty('agentContext')
  })
})

describe('a reaction', () => {
  const like: RecordWrite = { type: 'reaction', value: '👍', target: { key: 'm1' } }

  it('is a record of kind reaction, its value in the body, under a key that says nothing', async () => {
    const s = setup({ listed: ALL })
    const { key } = await send(s, like)
    expect(s.sealedBody().body).toMatchObject({
      kind: 'reaction',
      inReplyTo: { key: 'm1' },
      body: '👍',
      writtenAt: NOW_ISO,
    })
    expect(key).toBe('opaque-1')
    expect(s.sealedBody().type).toBe(ROOMS_TASK.keysSeal03)
  })

  it.each([
    ['nothing listed', undefined, ['kind', 'inReplyTo', 'writtenAt']],
    ['only kind listed', ['kind'], ['inReplyTo', 'writtenAt']],
    ['all but when', ['kind', 'inReplyTo'], ['writtenAt']],
  ])('has no fallback with %s', async (_, listed, refused) => {
    const s = setup({ listed })
    const error = await send(s, like).catch((e: unknown) => e)
    expect((error as RecordMembersNotPermitted).refused).toEqual(refused)
    expectNothingWritten(s)
  })

  it('a profile that could not be read permits none', async () => {
    const s = setup({
      profile: () => {
        throw new Error('hostUnreachable')
      },
    })
    const error = await send(s, like).catch((e: unknown) => e)
    expect((error as RecordMembersNotPermitted).features.unresolved).toBe(true)
    expectNothingWritten(s)
  })

  it.each([
    ['empty', ''],
    ['white space', '   '],
    ['two lines', 'a\nb'],
    ['a form feed', 'a\fb'],
    ['over 64 code points', 'x'.repeat(65)],
  ])('a value that is %s is not sent', async (_, value) => {
    const s = setup({ listed: ALL })
    await expect(send(s, { type: 'reaction', value, target: { key: 'm1' } })).rejects.toBeInstanceOf(RangeError)
    expectNothingWritten(s)
  })
})

describe('a new version', () => {
  const REACTION: Prior = {
    version: 4,
    body: {
      roomId: ROOM,
      key: 'r1',
      version: 4,
      author: ME,
      kind: 'reaction',
      inReplyTo: { key: 'm1' },
      writtenAt: EARLIER,
      body: '👍',
    },
  }
  const MESSAGE: Prior = {
    version: 4,
    body: {
      roomId: ROOM,
      key: 'm9',
      version: 4,
      author: ME,
      kind: 'message',
      inReplyTo: { key: 'm1' },
      writtenAt: EARLIER,
      body: 'first',
    },
  }
  const records = { r1: REACTION, m9: MESSAGE }
  /** A captioned file of mine: a message whose body also carries a file. */
  const WITH_FILE: Prior = {
    version: 4,
    body: {
      ...MESSAGE.body,
      key: 'f1',
      file: {
        fileId: 'A'.repeat(43),
        name: 'minutes.pdf',
        mediaType: 'application/pdf',
        size: 1234,
        digest: 'uEiDigest',
        epoch: 3,
        segmentSize: 65520,
        blobRef: 'uEiBlobRef',
      },
    },
  }
  const putPayload = (s: ReturnType<typeof setup>) =>
    (s.sendCompleted.mock.calls[0][2] as { payload: Record<string, unknown> }).payload

  it('changing a reaction is one write to the same key, keeping its kind, target and time', async () => {
    const s = setup({ listed: ALL, records, head: 4 })
    await send(s, { type: 'changeReaction', key: 'r1', value: '❤️' })
    expect(s.sealedBody().body).toMatchObject({
      key: 'r1',
      version: 5,
      kind: 'reaction',
      inReplyTo: { key: 'm1' },
      writtenAt: EARLIER,
      editedAt: NOW_ISO,
      body: '❤️',
    })
    expect(putPayload(s)).toMatchObject({ key: 'r1', expectedVersion: 4 })
    expect(s.sendCompleted).toHaveBeenCalledTimes(1)
  })

  it('withdrawing a reaction is an empty version that keeps its target', async () => {
    const s = setup({ listed: ALL, records, head: 4 })
    await send(s, { type: 'withdraw', key: 'r1' })
    expect(s.sealedBody().body).toMatchObject({ key: 'r1', kind: 'reaction', inReplyTo: { key: 'm1' }, body: '' })
  })

  it('withdrawing a message is an empty version with no file', async () => {
    const s = setup({ listed: ALL, records, head: 4 })
    await send(s, { type: 'withdraw', key: 'm9' })
    const { body } = s.sealedBody()
    expect(body).toMatchObject({ key: 'm9', kind: 'message', inReplyTo: { key: 'm1' }, writtenAt: EARLIER, body: '' })
    expect(body).not.toHaveProperty('file')
  })

  it('a captioned file of mine can be withdrawn, and the withdrawal carries no file', async () => {
    const s = setup({ listed: ALL, records: { ...records, f1: WITH_FILE }, head: 4 })
    await send(s, { type: 'withdraw', key: 'f1' })
    const { body } = s.sealedBody()
    expect(body).toMatchObject({ key: 'f1', kind: 'message', body: '' })
    expect(body).not.toHaveProperty('file')
  })

  it('an edit keeps when it was written and says when it was edited', async () => {
    const s = setup({ listed: ALL, records, head: 4 })
    await send(s, { type: 'edit', key: 'm9', body: 'second' })
    expect(s.sealedBody().body).toMatchObject({
      kind: 'message',
      writtenAt: EARLIER,
      editedAt: NOW_ISO,
      body: 'second',
    })
  })

  it('says it was edited only where the room lists that', async () => {
    const s = setup({ listed: ['kind', 'inReplyTo', 'writtenAt'], records, head: 4 })
    await send(s, { type: 'edit', key: 'm9', body: 'second' })
    expect(s.sealedBody().body).not.toHaveProperty('editedAt')
  })

  it('is refused when the room stopped listing what the record carries, rather than dropping it', async () => {
    const s = setup({ listed: ['kind'], records, head: 4 })
    await expect(send(s, { type: 'edit', key: 'm9', body: 'second' })).rejects.toBeInstanceOf(RecordMembersNotPermitted)
    expectNothingWritten(s)
  })

  it.each<[string, RecordWrite, string]>([
    ['someone else’s record', { type: 'edit', key: 'theirs', body: 'x' }, 'notYours'],
    ['a removed record', { type: 'withdraw', key: 'gone' }, 'retracted'],
    ['a value on a message', { type: 'changeReaction', key: 'm9', value: '👍' }, 'notThatKind'],
    ['an edit of a reaction', { type: 'edit', key: 'r1', body: 'x' }, 'notThatKind'],
    ['a withdrawal of a note', { type: 'withdraw', key: 'n1' }, 'notThatKind'],
    ['an edit of a record with no kind', { type: 'edit', key: 'n1', body: 'x' }, 'notThatKind'],
    [
      'an edit of a message that carries a file (its words alone would drop it)',
      { type: 'edit', key: 'f1', body: 'x' },
      'notThatKind',
    ],
  ])('refuses %s', async (_, write, code) => {
    const s = setup({
      listed: ALL,
      head: 4,
      records: {
        ...records,
        f1: WITH_FILE,
        theirs: { ...MESSAGE, author: SOMEONE },
        gone: { ...MESSAGE, status: 'retracted' },
        n1: { version: 4, body: { title: 'Note', body: 'text' } },
      },
    })
    const error = await send(s, write).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RoomsRefused)
    expect((error as RoomsRefused).code).toBe(code)
    expectNothingWritten(s)
  })

  it('a value that would read as a withdrawal is not a change', async () => {
    const s = setup({ listed: ALL, records, head: 4 })
    await expect(send(s, { type: 'changeReaction', key: 'r1', value: ' ' })).rejects.toBeInstanceOf(RangeError)
    expectNothingWritten(s)
  })
})

describe('where it is built', () => {
  it('an open room is refused: this path is for attributed rooms', async () => {
    const s = setup({ listed: ALL })
    const error = await s.service.sendRecord(OPEN_ROOM, { type: 'message', body: 'hello' }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(RoomsRefused)
    expect((error as RoomsRefused).code).toBe('tierNotYet')
    expectNothingWritten(s)
  })

  it('a private room is refused before that, as any write there is', async () => {
    const s = setup({ listed: ALL })
    await expect(s.service.sendRecord(PRIVATE_ROOM, { type: 'message', body: 'hello' })).rejects.toBeInstanceOf(
      RoomsUnavailable
    )
    expectNothingWritten(s)
  })
})
