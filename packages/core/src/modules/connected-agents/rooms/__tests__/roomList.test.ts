/**
 * Step R5a (room reads proposal 2026-12-07-bam.md sections 4.2 and 10): the agent entry's room list, against a fake VTA
 * that keeps `ext["org.openvtc.rooms"]` as VTI #3135 does. The write order (list, read-back, then the offer; list, then
 * the withdrawal), a refused write stopping an offer and a withdrawal's refused write retried on the next start, the
 * backfill writing each list once, a list with `{ roomId, until }` items read, every write re-sending those items and
 * never the cap member, and an older VTA (the member not kept) stopping the offer.
 */
import {
  aclLifetimeCapFrom,
  aclRoomListFrom,
  aclRoomListToWire,
  type AclRoomItem,
  agentAccessWrites,
  parseAclEntries,
  VTA_TASK,
} from '../../../trust-tasks/module/VtaClient'
import type { AccessEntry, AgentAccessPort } from '../../carriage'
import type { ControlSendResult, RoomOffer } from '../../chat/control'
import { AI_AGENT_KIND } from '../../pairing'
import { agentRecord, FIXTURE_NOW } from '../../testing/fixtures'
import type { AgentConnection, AgentRoom } from '../../types'
import type { VdcSignPort } from '../../vdc'
import { addAgentToRoom, type RoomAddPorts, type RoomToAdd } from '../addToRoom'
import type { RoomAddIntent, RoomAddIntentStore } from '../roomIntent'
import {
  offeredRoomIds,
  type RoomListPorts,
  roomListToWrite,
  sameRoomList,
  syncRoomList,
  syncRoomLists,
  withdrawRoomFromList,
} from '../roomList'

const PERSONA = 'did:webvh:persona.example:ada'
const PERSONA_KEY = "m/26'/2'/2'/1'"
const PERSONA_CONTEXT = 'persona-ctx-ada'
const EDU = 'keyring-memory-educat1on'
const HEALTH = 'keyring-memory-hea1thcar'
const DEVICE = 'device-notes-helper'
const UNTIL = '2026-12-14T00:00:00Z'
const CAP = 'org.openvtc.presentation-lifetime-secs'

const row = (roomId: string, over: Partial<AgentRoom> = {}): AgentRoom => ({
  roomId,
  hostDid: 'did:web:host.example',
  communityDid: 'did:web:community.example',
  name: roomId,
  tier: 'open',
  personaDid: PERSONA,
  personaContext: PERSONA_CONTEXT,
  addedAt: new Date(FIXTURE_NOW - 60_000).toISOString(),
  ...over,
})

/**
 * A VTA holding one agent entry. A room list write replaces the stored list wholesale (VTI #3135) and leaves the cap as
 * stored; `refuseRooms` refuses list writes, `oldVta` accepts them and keeps no list (as a VTA before 0.93.0 might).
 * `log` records each read, write and send in order, with the offer and withdrawal pushed by the tests' own ports.
 */
function fakeVta(options: { rooms?: AclRoomItem[]; cap?: number; refuseRooms?: boolean; oldVta?: boolean } = {}) {
  const log: string[] = []
  let entry: AccessEntry = {
    subject: agentRecord().agentDid,
    role: 'application',
    act: { stated: 'contexts', contexts: [EDU, HEALTH] },
    capabilityScope: { stated: 'listed', capabilities: ['memory-read', 'memory-write'] },
    keys: { scope: 'none' },
    ...(options.rooms ? { rooms: options.rooms } : {}),
  }
  let cap = options.cap
  const writes: Parameters<AgentAccessPort['narrowOrWidenCapabilities']>[0][] = []
  const access: AgentAccessPort = {
    grantApplication: async () => undefined,
    findAgentEntries: async () => {
      log.push('read')
      return { complete: true, matches: [{ entry, deviceId: DEVICE, kind: AI_AGENT_KIND }] }
    },
    narrowOrWidenCapabilities: async (change) => {
      writes.push(change)
      log.push(change.rooms ? 'write:rooms' : 'write:access')
      if (change.rooms && options.refuseRooms)
        throw Object.assign(new Error('permissionDenied'), { name: 'VtiRefusal' })
      // What the wire carries: the cap member is never in it, so the stored cap stays.
      const payload = agentAccessWrites(change).at(-1)?.payload ?? {}
      const ext = payload.ext as Record<string, unknown> | undefined
      if (ext && CAP in ext) cap = ext[CAP] as number
      entry = {
        ...entry,
        ...(change.act ? { act: { stated: 'contexts', contexts: [...change.act.to] } } : {}),
        ...(change.capabilities
          ? { capabilityScope: { stated: 'listed' as const, capabilities: [...change.capabilities] } }
          : {}),
        ...(Array.isArray(change.keys) ? { keys: { scope: 'listed', keys: [...change.keys] } } : {}),
        // Read back through the real parser, from what the wire carried.
        ...(ext && !options.oldVta ? aclRoomListFrom(ext) : {}),
      }
    },
  }
  return { access, writes, log, entry: () => entry, cap: () => cap }
}

const listPorts = (vta: ReturnType<typeof fakeVta>): RoomListPorts => ({
  clock: () => FIXTURE_NOW,
  access: vta.access,
  vtaDid: agentRecord().vtaDid,
})
const roomWrites = (vta: ReturnType<typeof fakeVta>) => vta.writes.filter((w) => w.rooms).map((w) => w.rooms)

describe("the entry's room list as Keyring reads it (acl/show, acl/list)", () => {
  test('room ids and { roomId, until } objects both read, the end time kept', () => {
    const [entry] = parseAclEntries([
      {
        subject: 'did:key:z',
        role: 'application',
        ext: { 'org.openvtc.rooms': ['room-a', { roomId: 'room-b', until: UNTIL }] },
      },
    ])
    expect(entry.rooms).toEqual([{ roomId: 'room-a' }, { roomId: 'room-b', until: UNTIL }])
  })
  test('absent or null is every room (no list); an empty array is none', () => {
    expect(aclRoomListFrom({})).toEqual({})
    expect(aclRoomListFrom({ 'org.openvtc.rooms': null })).toEqual({})
    expect(aclRoomListFrom(undefined)).toEqual({})
    expect(aclRoomListFrom({ 'org.openvtc.rooms': [] })).toEqual({ rooms: [] })
  })
  test.each([
    ['not an array', 'room-a'],
    ['an object with another member', [{ roomId: 'room-a', until: UNTIL, floor: 3 }]],
    ['an until that is not a string', [{ roomId: 'room-a', until: 3 }]],
    ['an object with no roomId', [{ until: UNTIL }]],
    ['a number', ['room-a', 7]],
    ['an empty id', ['']],
  ])('a list Keyring cannot read (%s) is unreadable, never every room', (_what, value) => {
    expect(aclRoomListFrom({ 'org.openvtc.rooms': value })).toEqual({ rooms: 'unreadable' })
  })
  test('the wire form: an item with an end time as the object, any other as its id', () => {
    expect(aclRoomListToWire([{ roomId: 'room-a' }, { roomId: 'room-b', until: UNTIL }])).toEqual([
      'room-a',
      { roomId: 'room-b', until: UNTIL },
    ])
  })
  test('acl/update 0.3 carries the list under ext, and only that ext member', () => {
    const writes = agentAccessWrites({ subject: 'did:key:z', rooms: [{ roomId: 'room-a', until: UNTIL }] })
    expect(writes).toEqual([
      {
        type: VTA_TASK.aclUpdate03,
        payload: { subject: 'did:key:z', ext: { 'org.openvtc.rooms': [{ roomId: 'room-a', until: UNTIL }] } },
      },
    ])
  })
})

describe('the list to write', () => {
  test('rooms that stay are re-sent as read, new ones as plain ids, withdrawn ones left out', () => {
    const held = [{ roomId: 'a', until: UNTIL }, { roomId: 'b' }, { roomId: 'c' }]
    expect(roomListToWrite(held, ['a', 'b', 'd'])).toEqual([
      { roomId: 'a', until: UNTIL },
      { roomId: 'b' },
      { roomId: 'd' },
    ])
    expect(roomListToWrite(undefined, ['a'])).toEqual([{ roomId: 'a' }])
  })
  test('end times compare as instants; a missing end time differs from one', () => {
    expect(sameRoomList([{ roomId: 'a', until: UNTIL }], [{ roomId: 'a', until: '2026-12-14T00:00:00.000Z' }])).toBe(
      true
    )
    expect(sameRoomList([{ roomId: 'a', until: UNTIL }], [{ roomId: 'a' }])).toBe(false)
    expect(sameRoomList(undefined, [])).toBe(false)
    expect(sameRoomList([{ roomId: 'a' }, { roomId: 'b' }], [{ roomId: 'b' }, { roomId: 'a' }])).toBe(true)
  })
  test('the offered rooms leave out a refused offer', () => {
    expect(offeredRoomIds({ rooms: [row('a'), row('b', { offerRefused: true })] })).toEqual(['a'])
    expect(offeredRoomIds({})).toEqual([])
  })
})

describe('an end time on the entry survives every write (VTI #3135)', () => {
  test('an offer of another room and a withdrawal of a third keep it, and no write sends the cap', async () => {
    const vta = fakeVta({ rooms: [{ roomId: 'a', until: UNTIL }, { roomId: 'c' }], cap: 3600 })
    const record = agentRecord({ rooms: [row('a'), row('c')] })
    expect(await syncRoomList(listPorts(vta), record, ['a', 'c', 'b'])).toBe('written')
    expect(vta.entry().rooms).toEqual([{ roomId: 'a', until: UNTIL }, { roomId: 'c' }, { roomId: 'b' }])
    const after = agentRecord({ rooms: [row('a'), row('b'), row('c')] })
    const withdrawn: string[] = []
    expect(
      await withdrawRoomFromList(listPorts(vta), after, 'c', async () => {
        withdrawn.push('c')
      })
    ).toBe('written')
    expect(vta.entry().rooms).toEqual([{ roomId: 'a', until: UNTIL }, { roomId: 'b' }])
    expect(withdrawn).toEqual(['c'])
    for (const w of vta.writes) {
      const payload = agentAccessWrites(w)[0].payload
      expect(Object.keys(payload.ext as object)).toEqual(['org.openvtc.rooms'])
    }
    expect(vta.cap()).toBe(3600)
  })
})

describe('a withdrawal: the list first, then the withdrawal', () => {
  test('the order', async () => {
    const vta = fakeVta({ rooms: [{ roomId: 'a' }, { roomId: 'b' }] })
    const record = agentRecord({ rooms: [row('a'), row('b')] })
    await withdrawRoomFromList(listPorts(vta), record, 'b', async () => {
      vta.log.push('withdraw')
    })
    expect(vta.log).toEqual(['read', 'write:rooms', 'read', 'withdraw'])
  })
  test('a refused write: the withdrawal still goes, and the next start writes the list', async () => {
    const vta = fakeVta({ rooms: [{ roomId: 'a' }, { roomId: 'b' }], refuseRooms: true })
    const records = new Map([[agentRecord().id, agentRecord({ rooms: [row('a'), row('b')] })]])
    const outcome = await withdrawRoomFromList(listPorts(vta), records.get(agentRecord().id)!, 'b', async () => {
      vta.log.push('withdraw')
      const r = records.get(agentRecord().id)!
      records.set(r.id, { ...r, rooms: (r.rooms ?? []).filter((x) => x.roomId !== 'b') })
    })
    expect(outcome).toBe('refused')
    expect(vta.log.at(-1)).toBe('withdraw')
    expect(vta.entry().rooms).toEqual([{ roomId: 'a' }, { roomId: 'b' }])
    // The VTA takes the write again: the next start's pass writes the list without the room.
    const retry = fakeVta({ rooms: vta.entry().rooms as AclRoomItem[] })
    const outcomes = await syncRoomLists({
      ...listPorts(retry),
      connections: { list: async () => [...records.values()] },
    })
    expect(outcomes).toEqual({ [agentRecord().id]: 'written' })
    expect(retry.entry().rooms).toEqual([{ roomId: 'a' }])
  })
})

describe('the start-up pass (backfill)', () => {
  test('an agent paired before R5a gets its offered rooms once; the next start writes nothing', async () => {
    const vta = fakeVta()
    const record = agentRecord({ rooms: [row('a'), row('b'), row('x', { offerRefused: true })] })
    const ports = { ...listPorts(vta), connections: { list: async () => [record] } }
    expect(await syncRoomLists(ports)).toEqual({ [record.id]: 'written' })
    expect(vta.entry().rooms).toEqual([{ roomId: 'a' }, { roomId: 'b' }])
    expect(await syncRoomLists(ports)).toEqual({ [record.id]: 'unchanged' })
    expect(roomWrites(vta)).toHaveLength(1)
  })
  test('an agent not active, or of another VTA, is not read or written', async () => {
    const vta = fakeVta()
    const records = [
      agentRecord({ id: 'did:key:z6MkGone', state: 'revoked', rooms: [row('a')] }),
      agentRecord({ id: 'did:key:z6MkOther', vtaDid: 'did:webvh:vta.example:other', rooms: [row('a')] }),
    ]
    expect(await syncRoomLists({ ...listPorts(vta), connections: { list: async () => records } })).toEqual({})
    expect(vta.log).toEqual([])
  })
  test('a list Keyring cannot read is never written over', async () => {
    const vta = fakeVta()
    const record = agentRecord({ rooms: [row('a')] })
    const unreadable = {
      ...listPorts(vta),
      access: {
        ...vta.access,
        findAgentEntries: async () => ({
          complete: true,
          matches: [{ entry: { ...vta.entry(), rooms: 'unreadable' as const }, deviceId: DEVICE }],
        }),
      },
    }
    expect(await syncRoomList(unreadable, record, ['a'])).toBe('unreadable')
    expect(vta.writes).toEqual([])
  })
})

// ---- the offer (addToRoom.ts with writeRoomList) -------------------------------------------------------------------

function addSetup(vtaOptions: Parameters<typeof fakeVta>[0] = {}, writeRoomList = true) {
  const vta = fakeVta(vtaOptions)
  let record: AgentConnection = agentRecord()
  const intents = new Map<string, RoomAddIntent>()
  const offers: RoomOffer[] = []
  const vdcSign: VdcSignPort = {
    async task(_type, payload) {
      const document = payload.document as Record<string, unknown>
      return { keyId: payload.keyId, signerDid: document.issuer, document: { ...document, proof: { sig: 'z' } } }
    },
  }
  const intentStore: RoomAddIntentStore = {
    list: async () => [...intents.values()],
    put: async (i) => void intents.set(`${i.agentId}|${i.roomId}`, i),
    remove: async (a, r) => void intents.delete(`${a}|${r}`),
  }
  const sent: ControlSendResult = { result: 'sent', id: 'env', settled: 'fenced', envelopeId: 'env' }
  const ports: RoomAddPorts = {
    clock: () => FIXTURE_NOW,
    access: vta.access,
    connections: {
      get: async () => record,
      update: async (_id, change) => (record = change(record)),
    },
    vdcSign,
    signingKeyIdOf: async () => PERSONA_KEY,
    intents: intentStore,
    control: {
      sendRoomOffer: async (_id, offer) => {
        vta.log.push('offer')
        offers.push(offer)
        return sent
      },
      sendVdcGrant: async () => sent,
    },
    communitySetting: async () => 'allowed',
    personaContextOf: async () => PERSONA_CONTEXT,
    ...(writeRoomList ? { writeRoomList: true } : {}),
  }
  const room: RoomToAdd = {
    roomId: 'room-b',
    tier: 'open',
    host: 'did:web:host.example',
    communityDid: 'did:web:community.example',
  }
  return {
    vta,
    ports,
    offers,
    intents,
    record: () => record,
    add: () => addAgentToRoom(ports, { agentId: record.id, room, actingAs: PERSONA }),
  }
}

describe('an offer: the list first, read back, then the offer', () => {
  test('the order, and the list holds the room when the offer goes', async () => {
    const s = addSetup({ rooms: [{ roomId: 'room-a', until: UNTIL }] })
    // The record already has room-a, as offered before.
    await s.ports.connections.update(s.record().id, (r) => ({ ...r, rooms: [row('room-a')] }))
    expect(await s.add()).toEqual({ ok: true, offer: 'sent' })
    const rooms = s.vta.log.indexOf('write:rooms')
    expect(rooms).toBeGreaterThan(s.vta.log.indexOf('write:access'))
    expect(s.vta.log[rooms + 1]).toBe('read')
    expect(s.vta.log.indexOf('offer')).toBeGreaterThan(rooms + 1)
    expect(s.vta.entry().rooms).toEqual([{ roomId: 'room-a', until: UNTIL }, { roomId: 'room-b' }])
  })
  test('a refused write stops the offer: nothing recorded, no intent left, so the owner can add again', async () => {
    const s = addSetup({ refuseRooms: true })
    expect(await s.add()).toEqual({ ok: false, code: 'refused' })
    expect(s.offers).toEqual([])
    expect(s.record().rooms ?? []).toEqual([])
    expect(s.intents.size).toBe(0)
  })
  test('an older VTA that keeps no list: the read-back does not match, so no offer', async () => {
    const s = addSetup({ oldVta: true })
    expect(await s.add()).toEqual({ ok: false, code: 'notApplied' })
    expect(s.offers).toEqual([])
  })
  test('R5: the offer notice is written after the list and before the offer, which carries its time', async () => {
    const s = addSetup()
    await s.ports.connections.update(s.record().id, (r) => ({ ...r, announces: ['roomReadGrant/1'] }))
    s.ports.offerNotice = async () => {
      s.vta.log.push('notice')
      return { key: 'n1', at: '2026-11-26T12:00:03Z' }
    }
    expect(await s.add()).toEqual({ ok: true, offer: 'sent' })
    expect(s.vta.log.indexOf('notice')).toBeGreaterThan(s.vta.log.lastIndexOf('read'))
    expect(s.vta.log.indexOf('offer')).toBeGreaterThan(s.vta.log.indexOf('notice'))
    expect(s.offers[0].offerNoticeAt).toBe('2026-11-26T12:00:03Z')
    expect(s.record().rooms?.find((r) => r.roomId === 'room-b')).toMatchObject({
      offerNoticeKey: 'n1',
      offerNoticeAt: '2026-11-26T12:00:03Z',
    })
  })
  test('R5: a notice not written does not stop the add, and an agent with no capability gets no offerNoticeAt', async () => {
    const failing = addSetup()
    failing.ports.offerNotice = async () => {
      throw new Error('refused')
    }
    expect(await failing.add()).toEqual({ ok: true, offer: 'sent' })
    const old = addSetup()
    old.ports.offerNotice = async () => ({ key: 'n1', at: '2026-11-26T12:00:03Z' })
    expect(await old.add()).toEqual({ ok: true, offer: 'sent' })
    expect(old.offers[0].offerNoticeAt).toBeUndefined()
  })
  test('CONTROL: without writeRoomList (the switch off), no list is written and the offer goes as before', async () => {
    const s = addSetup({ refuseRooms: true }, false)
    expect(await s.add()).toEqual({ ok: true, offer: 'sent' })
    expect(roomWrites(s.vta)).toEqual([])
  })
})

describe("what the entry held, for the labels (R5, section 4.5 and VTI #3135's cap)", () => {
  const withCap = (vta: ReturnType<typeof fakeVta>): AgentAccessPort => ({
    ...vta.access,
    findAgentEntries: async (q) => {
      const found = await vta.access.findAgentEntries(q)
      const cap = vta.cap()
      return {
        ...found,
        matches: found.matches.map((m) => ({
          ...m,
          entry: { ...m.entry, ...(cap !== undefined ? { presentationLifetimeSecs: cap } : {}) },
        })),
      }
    },
  })

  test('the cap is read only as a positive whole number', () => {
    expect(aclLifetimeCapFrom({ [CAP]: 3600 })).toEqual({ presentationLifetimeSecs: 3600 })
    for (const bad of [0, -1, 1.5, '3600', null, true]) expect(aclLifetimeCapFrom({ [CAP]: bad })).toEqual({})
    expect(aclLifetimeCapFrom(undefined)).toEqual({})
  })

  test('a list written and read back keeps held and the cap the entry read back with', async () => {
    const vta = fakeVta({ cap: 3600 })
    const kept: unknown[] = []
    const ports = {
      ...listPorts(vta),
      access: withCap(vta),
      remember: async (id: string, st: unknown) => kept.push([id, st]),
    }
    const record = agentRecord({ rooms: [row('a')] })
    expect(await syncRoomList(ports, record, ['a'])).toBe('written')
    expect(kept).toEqual([[record.id, { held: true, lifetimeCapSecs: 3600 }]])
  })

  test('an entry with no cap (an older VTA) is held without one, so the label never says "within an hour"', async () => {
    const vta = fakeVta()
    const kept: unknown[] = []
    const ports = {
      ...listPorts(vta),
      access: withCap(vta),
      remember: async (id: string, st: unknown) => kept.push([id, st]),
    }
    await syncRoomList(ports, agentRecord({ rooms: [row('a')] }), ['a'])
    expect(kept).toEqual([[agentRecord().id, { held: true }]])
  })

  test('a list not applied is kept as not held, with no cap; an unreachable VTA keeps nothing', async () => {
    const vta = fakeVta({ cap: 3600, oldVta: true })
    const kept: unknown[] = []
    const ports = {
      ...listPorts(vta),
      access: withCap(vta),
      remember: async (id: string, st: unknown) => kept.push([id, st]),
    }
    expect(await syncRoomList(ports, agentRecord({ rooms: [row('a')] }), ['a'])).toBe('notApplied')
    expect(kept).toEqual([[agentRecord().id, { held: false }]])
    const down = {
      ...ports,
      access: {
        ...vta.access,
        findAgentEntries: async () => {
          throw new Error('offline')
        },
      },
    }
    expect(await syncRoomList(down, agentRecord({ rooms: [row('a')] }), ['a'])).toBe('unreachable')
    expect(kept).toHaveLength(1)
  })
})
