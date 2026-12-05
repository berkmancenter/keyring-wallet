/**
 * The member's own name in a room (`RecordWrite` `memberName`, a `memberProfile` record, `rooms/_shared/0.3`): sent
 * only with the switch on and where the room's profile lists `kind` and `memberProfile`; created once, then a new
 * version of the same record; an empty name removes it; and sent again on its own under the spec's two rules.
 */
import AsyncStorage from '@react-native-async-storage/async-storage'

import { AgentRoomsService, type RoomsBackend, type RoomsCommunity } from '../real/agentRoomsService'
import { RecordMembersNotPermitted, RecordSendingOff } from '../real/recordWrites'
import { ROOMS_TASK } from '../real/wire'
import { RECORDS_ON_KEPT_KEY, resetRecordsOnKept } from '../recordsWereOn'
import {
  isRoomNameWritingOn,
  ROOM_NAME_EDITOR_STARTS_EMPTY,
  ROOM_NAME_RESEND_DISTANCE,
  ROOM_NAME_RESENDS_ON_ITS_OWN,
  ROOM_NAMES_IN_OPEN_ROOMS,
  ROOMS_NAME_WRITING,
  setRoomNameWritingEnabled,
} from '../roomNameWritingSwitch'
import { RoomsRefused } from '../types'

const COMMUNITY: RoomsCommunity = { did: 'did:webvh:community:a', name: 'Garden club', personaDid: 'did:key:persona-a' }
const HOST = COMMUNITY.did
const ROOM = 'did:webvh:room:attributed1'
const OPEN_ROOM = 'did:webvh:room:open1'
const ME = COMMUNITY.personaDid
const SOMEONE = 'did:key:someone-else'
const NOW = 1_800_000_000_000
const NOW_ISO = new Date(NOW).toISOString()
const EARLIER = '2026-11-01T10:00:00.000Z'
const NAMES = ['kind', 'memberProfile', 'inReplyTo', 'writtenAt', 'editedAt']

const b64url = (s: string) => Buffer.from(s, 'utf8').toString('base64url')
const unb64 = (s: string) => Buffer.from(s, 'base64url').toString('utf8')

const SERVED = [
  ROOMS_TASK.keysList02,
  ROOMS_TASK.keysBrowse,
  ROOMS_TASK.keysRead,
  ROOMS_TASK.keysAct06,
  ROOMS_TASK.keysAct11,
  ROOMS_TASK.keysSeal02,
  ROOMS_TASK.keysSeal03,
  ROOMS_TASK.keysProfileRead,
]

/** The member's name record as the room holds it. */
interface Held {
  version: number
  title: string
  epoch?: number
  editedAt?: string
}

function setup(o: { listed?: string[]; name?: Held; head?: number; epoch?: number; recordSending?: boolean } = {}) {
  const state = { head: o.head ?? 5, epoch: o.epoch ?? 3 }
  const nameBody = o.name
    ? {
        roomId: ROOM,
        key: 'name-me',
        version: o.name.version,
        author: ME,
        kind: 'memberProfile',
        title: o.name.title,
        writtenAt: EARLIER,
        ...(o.name.editedAt ? { editedAt: o.name.editedAt } : {}),
      }
    : undefined
  const agentTask = jest.fn(async (type: string, payload: Record<string, unknown>): Promise<unknown> => {
    switch (type) {
      case ROOMS_TASK.keysList02:
        return { rooms: [{ roomId: ROOM, epoch: state.epoch, earliestReadableEpoch: 0, member: ME }] }
      case ROOMS_TASK.keysBrowse:
        return {
          records: [
            { key: 'head', version: state.head, author: SOMEONE, status: 'active' },
            ...(o.name
              ? [{ key: 'name-me', version: o.name.version, author: ME, status: 'active', epoch: o.name.epoch }]
              : []),
          ],
        }
      case ROOMS_TASK.keysProfileRead:
        return { roomId: payload.roomId, status: 'found', profile: { name: 'Room', recordMembers: o.listed ?? NAMES } }
      case ROOMS_TASK.keysSeal02:
      case ROOMS_TASK.keysSeal03:
        return { sealed: { ciphertext: `sealed:${String(payload.plaintext)}`, nonce: 'nonce', epoch: state.epoch } }
      case ROOMS_TASK.keysRead:
        if (payload.key !== 'name-me' || !nameBody) throw new Error('notFound')
        return {
          key: 'name-me',
          version: nameBody.version,
          status: 'active',
          author: ME,
          plaintext: b64url(JSON.stringify(nameBody)),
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
      ],
    })
  )
  // The host stores each write at the next version.
  const sendCompleted = jest.fn(async (_did: string, _to: string, document: Record<string, unknown>) => {
    const payload = document.payload as { key: string }
    state.head += 1
    return { key: payload.key, version: state.head, epoch: state.epoch }
  })
  let ids = 0
  const b = {
    agentLinked: () => true,
    agentServedTypes: async () => SERVED,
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
  const seals = () =>
    agentTask.mock.calls
      .filter(([t]) => t === ROOMS_TASK.keysSeal03 || t === ROOMS_TASK.keysSeal02)
      .map(([, p]) => JSON.parse(unb64(String(p.plaintext))) as Record<string, unknown>)
  const puts = () => sendCompleted.mock.calls.map(([, , d]) => d as { type: string; payload: Record<string, unknown> })
  return { service, state, seals, puts, sendCompleted, warn: b.warn as unknown as jest.Mock }
}

const setName = (s: ReturnType<typeof setup>, name: string, room = ROOM) =>
  s.service.sendRecord(room, { type: 'memberName', name })
const reply = (s: ReturnType<typeof setup>) =>
  s.service.sendRecord(ROOM, { type: 'message', body: 'Yes', inReplyTo: { key: 'head' } })
// The re-send check runs after a write and is never waited for: let it finish.
const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((resolve) => setImmediate(resolve))
}

beforeEach(async () => {
  await AsyncStorage.setItem(RECORDS_ON_KEPT_KEY, '{}')
  resetRecordsOnKept()
  setRoomNameWritingEnabled(true)
})
afterEach(() => {
  setRoomNameWritingEnabled(false)
  ROOMS_NAME_WRITING.on = false
  ROOMS_NAME_WRITING.remoteOff = false
})

describe('the switch', () => {
  test('off by default; the Developer toggle or the release turns it on; the release can turn it off for everyone', () => {
    setRoomNameWritingEnabled(false)
    expect(ROOMS_NAME_WRITING.on).toBe(false)
    expect(isRoomNameWritingOn()).toBe(false)
    setRoomNameWritingEnabled(true)
    expect(isRoomNameWritingOn()).toBe(true)
    setRoomNameWritingEnabled(false)
    ROOMS_NAME_WRITING.on = true
    expect(isRoomNameWritingOn()).toBe(true)
    ROOMS_NAME_WRITING.remoteOff = true
    setRoomNameWritingEnabled(true)
    expect(isRoomNameWritingOn()).toBe(false)
  })

  // Three defaults that may change: each is pinned here, so a change is a decision, made on purpose.
  test('the defaults: re-sends on its own at 500, the editor starts empty, open rooms take names', () => {
    expect(ROOM_NAME_RESENDS_ON_ITS_OWN).toBe(true)
    expect(ROOM_NAME_RESEND_DISTANCE).toBe(500)
    expect(ROOM_NAME_EDITOR_STARTS_EMPTY).toBe(true)
    expect(ROOM_NAMES_IN_OPEN_ROOMS).toBe(true)
  })

  // control: dropping the switch check in writeName sends the name, and this fails.
  test('switched off, nothing is sealed or sent', async () => {
    setRoomNameWritingEnabled(false)
    const s = setup()
    await expect(setName(s, 'River')).rejects.toMatchObject({ name: 'RoomsRefused', code: 'namesOff' })
    expect(s.seals()).toHaveLength(0)
    expect(s.sendCompleted).not.toHaveBeenCalled()
  })

  test('it shares the record-sending switch: with that off, nothing is sent', async () => {
    const s = setup({ recordSending: false })
    await expect(setName(s, 'River')).rejects.toBeInstanceOf(RecordSendingOff)
    expect(s.sendCompleted).not.toHaveBeenCalled()
  })
})

describe('sending a name in a sealed room', () => {
  // control: dropping the profile check sends it, and this fails.
  test("only where the room's profile lists kind and memberProfile", async () => {
    const s = setup({ listed: ['kind', 'writtenAt'] })
    await expect(setName(s, 'River')).rejects.toBeInstanceOf(RecordMembersNotPermitted)
    expect(s.sendCompleted).not.toHaveBeenCalled()
  })

  test('a first name is a new record, create-only, with its kind and title and no body', async () => {
    const s = setup()
    await setName(s, '  River  ')
    const [body] = s.seals()
    expect(body).toMatchObject({ roomId: ROOM, author: ME, kind: 'memberProfile', title: 'River', writtenAt: NOW_ISO })
    expect(body).not.toHaveProperty('body')
    expect(s.puts()[0].payload).toMatchObject({ expectedVersion: 0, key: 'opaque-1' })
  })

  // control: always making a new record (no lookup) gives a new key and expectedVersion 0, and this fails.
  test('a change is a new version of the same record: its first writtenAt kept, editedAt now', async () => {
    const s = setup({ name: { version: 4, title: 'River' } })
    await setName(s, 'River Stone')
    const [body] = s.seals()
    expect(body).toMatchObject({
      key: 'name-me',
      kind: 'memberProfile',
      title: 'River Stone',
      writtenAt: EARLIER,
      editedAt: NOW_ISO,
    })
    expect(s.puts()[0].payload).toMatchObject({ key: 'name-me', expectedVersion: 4 })
  })

  // control: leaving an empty title out (as notes do) sends a record with no title, and this fails.
  test('an empty name removes it: the new version carries an empty title', async () => {
    const s = setup({ name: { version: 4, title: 'River' } })
    await setName(s, '')
    expect(s.seals()[0]).toMatchObject({ key: 'name-me', kind: 'memberProfile', title: '' })
  })

  test('a name with a line break, or over 64 characters, is not sent', async () => {
    const s = setup()
    await expect(setName(s, 'Riv\ner')).rejects.toMatchObject({ code: 'notAName' })
    await expect(setName(s, 'a'.repeat(65))).rejects.toBeInstanceOf(RoomsRefused)
    expect(s.sendCompleted).not.toHaveBeenCalled()
  })
})

describe('sending a name in an open room', () => {
  test('a put 0.5 whose cleartext is the name, an empty body and its kind', async () => {
    const s = setup()
    await setName(s, 'River', OPEN_ROOM)
    const [put] = s.puts()
    expect(put.type).toBe(ROOMS_TASK.recordsPut05)
    expect(put.payload).toMatchObject({
      roomId: OPEN_ROOM,
      expectedVersion: 0,
      cleartext: { body: '', title: 'River', kind: 'memberProfile', writtenAt: NOW_ISO },
    })
  })
})

describe('sent again on its own', () => {
  // control: no re-send check after a write (or ROOM_NAME_RESENDS_ON_ITS_OWN false) sends it once, and this fails.
  test('a write more than 500 versions after the name record sends the same name again, with no new editedAt', async () => {
    const s = setup({ name: { version: 10, title: 'River', epoch: 3 }, head: 10 + ROOM_NAME_RESEND_DISTANCE })
    await reply(s)
    await settle()
    const names = s.seals().filter((b) => b.kind === 'memberProfile')
    expect(names).toHaveLength(1)
    expect(names[0]).toMatchObject({ key: 'name-me', title: 'River', writtenAt: EARLIER })
    expect(names[0]).not.toHaveProperty('editedAt')
    expect(s.warn).toHaveBeenCalledWith(expect.stringMatching(/name sent again \(far from the head\)$/))
  })

  test('control: a write exactly 500 versions after it sends nothing more', async () => {
    const s = setup({ name: { version: 10, title: 'River', epoch: 3 }, head: 10 + ROOM_NAME_RESEND_DISTANCE - 1 })
    await reply(s)
    await settle()
    expect(s.seals().filter((b) => b.kind === 'memberProfile')).toHaveLength(0)
  })

  // control: not comparing epochs sends nothing here, and this fails.
  test('after the epoch moves past the one the name was sealed under, the next write sends it again', async () => {
    const s = setup({ name: { version: 10, title: 'River', epoch: 2 }, head: 20, epoch: 3 })
    await reply(s)
    await settle()
    expect(s.seals().filter((b) => b.kind === 'memberProfile')).toHaveLength(1)
    expect(s.warn).toHaveBeenCalledWith(expect.stringMatching(/name sent again \(new epoch\)$/))
  })

  test('control: under the same epoch, nothing more is sent', async () => {
    const s = setup({ name: { version: 10, title: 'River', epoch: 3 }, head: 20, epoch: 3 })
    await reply(s)
    await settle()
    expect(s.seals().filter((b) => b.kind === 'memberProfile')).toHaveLength(0)
  })

  test('a removed name is never sent again', async () => {
    const s = setup({ name: { version: 10, title: '', epoch: 2 }, head: 10 + ROOM_NAME_RESEND_DISTANCE, epoch: 3 })
    await reply(s)
    await settle()
    expect(s.seals().filter((b) => b.kind === 'memberProfile')).toHaveLength(0)
  })

  test('with the switch off, nothing is sent again', async () => {
    setRoomNameWritingEnabled(false)
    const s = setup({ name: { version: 10, title: 'River', epoch: 2 }, head: 10 + ROOM_NAME_RESEND_DISTANCE, epoch: 3 })
    await reply(s)
    await settle()
    expect(s.seals().filter((b) => b.kind === 'memberProfile')).toHaveLength(0)
  })
})
