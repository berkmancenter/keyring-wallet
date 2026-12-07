/**
 * Step R5 (room reads proposal 2026-12-07-bam.md section 10): the owner's switch, against fakes for the room and the
 * agent's chat. A plugin with no capability gets no `recentPosts`; the grant's `notBefore` equals the read-back
 * `createdAt`; no switch where the notice could not be written or read back, or in a class room; the notice text
 * matches the grant; off at expiry; the labels.
 */
import type { RecordFeatures, RecordWrite } from '../../../rooms/types'
import type { ControlSendResult, RoomOffer } from '../../chat/control'
import { isRoomOffer14 } from '../../chat/control'
import { agentRecord, FIXTURE_NOW } from '../../testing/fixtures'
import type { AgentConnection, AgentRoom } from '../../types'
import { readRoomReadGrant } from '../readGrant'
import { optedOutOf, type OptOutRecord } from '../roomOptOut'
import {
  endEndedRoomReads,
  endsAtFor,
  optOutState,
  readCapabilities,
  roomReadAvailability,
  roomReadBadge,
  roomReadLabelKeys,
  type RoomReadNoticeWords,
  type RoomReadPorts,
  resendOffersForOptOut,
  setOptOut,
  turnOffRoomReads,
  turnOnRoomReads,
  writeDueOfferNotices,
  writeOfferNotice,
} from '../roomReadSwitch'

const ROOM = 'did:webvh:host.example:room-b'
const PERSONA = 'did:webvh:persona.example:ada'
const AGENT_DID = 'did:key:z6MkAgentTutor'
const GRANT_ID = '6f1c2a9e-4b7d-4c1e-9a53-2f8d0b7e1c44'
const CREATED_AT = '2026-11-26T12:00:03Z'
const LISTED = ['kind', 'agentRecentPosts', 'agent', 'grantId', 'scope', 'window', 'endsAt', 'state']

const row = (over: Partial<AgentRoom> = {}): AgentRoom => ({
  roomId: ROOM,
  hostDid: 'did:webvh:host.example',
  name: 'Biology',
  tier: 'open',
  addedAt: new Date(FIXTURE_NOW - 1000).toISOString(),
  personaDid: PERSONA,
  personaContext: 'persona-ctx-ada',
  ...over,
})

type Fakes = {
  ports: RoomReadPorts
  records: Map<string, AgentConnection>
  offers: RoomOffer[]
  notices: { roomId: string; write: Extract<RecordWrite, { type: 'agentNotice' }> }[]
  now: { ms: number }
}

function fakes(
  record: AgentConnection,
  opts: {
    listed?: string[]
    createdAt?: string | null
    writeFails?: boolean
    offerResult?: ControlSendResult['result']
    optedOut?: string[]
  } = {}
): Fakes {
  const records = new Map([[record.id, record]])
  const offers: RoomOffer[] = []
  const notices: Fakes['notices'] = []
  const now = { ms: FIXTURE_NOW }
  const ports: RoomReadPorts = {
    clock: () => now.ms,
    connections: {
      get: async (id) => records.get(id),
      update: async (id, change) => {
        const r = records.get(id)
        if (r) records.set(id, change(r))
      },
      list: async () => [...records.values()],
    },
    control: {
      sendRoomOffer: async (_id, offer) => {
        offers.push(offer)
        return { result: opts.offerResult ?? 'sent', id: 'x', settled: 'fenced', envelopeId: 'e' } as ControlSendResult
      },
    },
    features: async () => ({ listed: opts.listed ?? LISTED, canSeal: true, unresolved: false }) as RecordFeatures,
    writeNotice: async (roomId, write) => {
      if (opts.writeFails) throw new Error('refused')
      notices.push({ roomId, write })
      return { key: `k${notices.length}`, version: 410 + notices.length }
    },
    readBack: async (_roomId, key) => ({
      ...(opts.createdAt === null ? {} : { createdAt: opts.createdAt ?? CREATED_AT }),
      version: 410 + Number(key.slice(1)),
    }),
    newGrantId: () => GRANT_ID,
    noticeText: (w: RoomReadNoticeWords) =>
      w.state === 'on'
        ? `${w.owner}'s agent can now read the last ${w.maxPosts} messages here, until ${w.endsAt?.toISOString() ?? 'off'}.`
        : `${w.owner}'s agent no longer reads messages here.`,
    ownerName: async () => 'Ada',
    ...(opts.optedOut ? { optedOut: async () => opts.optedOut ?? [] } : {}),
    offerNoticeText: ({ owner, agent }) =>
      `${owner} added their agent ${agent}. ${owner} can ask ${agent} about this room's posts in a private chat.`,
  }
  return { ports, records, offers, notices, now }
}

const announcing = (over: Partial<AgentConnection> = {}) =>
  agentRecord({ agentDid: AGENT_DID, rooms: [row()], announces: ['roomReadGrant/1'], ...over })

describe('turning the switch on', () => {
  it('sends a plugin that announced no capability no recentPosts, and writes nothing to the room', async () => {
    const f = fakes(agentRecord({ agentDid: AGENT_DID, rooms: [row()] }))
    const out = await turnOnRoomReads(f.ports, { agentId: agentRecord().id, roomId: ROOM, end: 'sevenDays' })
    expect(out).toEqual({ ok: false, code: 'agentNotUpdated' })
    expect(f.offers).toEqual([])
    expect(f.notices).toEqual([])
  })

  it("takes the grant's notBefore from the notice's read-back createdAt and sends it in offer 1.4", async () => {
    const f = fakes(announcing())
    const out = await turnOnRoomReads(f.ports, { agentId: agentRecord().id, roomId: ROOM, end: 'sevenDays' })
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.grant.notBefore).toBe(CREATED_AT)
    expect(out.grant.notBeforeVersion).toBe(411)
    expect(out.grant.endsAt).toBe('2026-12-03T12:00:00Z')
    expect(out.grant.grantor).toBe(PERSONA)
    expect(f.offers).toHaveLength(1)
    expect(f.offers[0].readGrant).toEqual(out.grant)
    expect(f.offers[0].recentPosts).toBe(true)
    expect(isRoomOffer14(f.offers[0])).toBe(true)
    // The plugin's own reading takes it.
    expect(readRoomReadGrant(f.offers[0].readGrant, ROOM, AGENT_DID, new Date(FIXTURE_NOW)).ok).toBe(true)
    // Kept on the row with the notice's key.
    expect(f.records.get(agentRecord().id)?.rooms?.[0]).toMatchObject({ readGrant: out.grant, readNoticeKey: 'k1' })
  })

  it('writes a notice whose text and members match the grant', async () => {
    const f = fakes(announcing())
    const out = await turnOnRoomReads(f.ports, { agentId: agentRecord().id, roomId: ROOM, end: 'oneDay' })
    if (!out.ok) throw new Error('not on')
    const { write } = f.notices[0]
    expect(write.kind).toBe('agentRecentPosts')
    expect(write.body).toBe(`Ada's agent can now read the last 20 messages here, until 2026-11-27T12:00:00.000Z.`)
    expect(write.members).toEqual({
      agent: AGENT_DID,
      grantId: out.grant.grantId,
      scope: 'recentPosts',
      window: out.grant.window,
      endsAt: out.grant.endsAt,
      state: 'on',
    })
  })

  it('makes no grant where the notice cannot be written', async () => {
    const f = fakes(announcing(), { writeFails: true })
    const out = await turnOnRoomReads(f.ports, { agentId: agentRecord().id, roomId: ROOM, end: 'sevenDays' })
    expect(out).toEqual({ ok: false, code: 'noticeNotWritten' })
    expect(f.offers).toEqual([])
  })

  it('makes no grant where the profile does not list the notice', async () => {
    const f = fakes(announcing(), { listed: ['kind', 'inReplyTo'] })
    const out = await turnOnRoomReads(f.ports, { agentId: agentRecord().id, roomId: ROOM, end: 'sevenDays' })
    expect(out).toEqual({ ok: false, code: 'noNotice' })
    expect(f.notices).toEqual([])
  })

  it('makes no grant when the notice reads back without createdAt, and says it is off again', async () => {
    const f = fakes(announcing(), { createdAt: null })
    const out = await turnOnRoomReads(f.ports, { agentId: agentRecord().id, roomId: ROOM, end: 'sevenDays' })
    expect(out).toEqual({ ok: false, code: 'noticeNotReadBack' })
    expect(f.offers).toEqual([])
    expect(f.notices.map((n) => n.write.members?.state)).toEqual(['on', 'off'])
  })

  it('withdraws the notice when the agent refuses the offer', async () => {
    const f = fakes(announcing(), { offerResult: 'refused' })
    const out = await turnOnRoomReads(f.ports, { agentId: agentRecord().id, roomId: ROOM, end: 'sevenDays' })
    expect(out).toEqual({ ok: false, code: 'offerRefused' })
    expect(f.notices.map((n) => n.write.members?.state)).toEqual(['on', 'off'])
    expect(f.records.get(agentRecord().id)?.rooms?.[0].readGrant).toBeUndefined()
  })
})

describe('turning it off', () => {
  it('sends the offer with no grant first, then the off notice, and keeps the room offered', async () => {
    const f = fakes(announcing())
    await turnOnRoomReads(f.ports, { agentId: agentRecord().id, roomId: ROOM, end: 'untilOff' })
    const out = await turnOffRoomReads(f.ports, { agentId: agentRecord().id, roomId: ROOM })
    expect(out).toEqual({ ok: true, noticeWritten: true })
    expect(f.offers[1].readGrant).toBeUndefined()
    expect(f.offers[1].recentPosts).toBeUndefined()
    expect(f.notices[1].write.members?.state).toBe('off')
    const kept = f.records.get(agentRecord().id)?.rooms?.[0]
    expect(kept?.roomId).toBe(ROOM)
    expect(kept?.readGrant).toBeUndefined()
    expect(kept?.readOffNoticeDue).toBeUndefined()
  })

  it('ends a grant at its end time, and writes an off notice left due on the next pass', async () => {
    const f = fakes(announcing())
    await turnOnRoomReads(f.ports, { agentId: agentRecord().id, roomId: ROOM, end: 'oneDay' })
    f.now.ms = FIXTURE_NOW + 24 * 60 * 60 * 1000 - 1
    expect(await endEndedRoomReads(f.ports)).toBe(0)
    f.now.ms += 1
    // The phone was offline at the end: the badge is drawn as ended from endsAt.
    expect(roomReadBadge(f.records.get(agentRecord().id)!.rooms![0], f.now.ms)).toEqual({ state: 'ended' })
    const write = f.ports.writeNotice
    f.ports.writeNotice = async () => {
      throw new Error('offline')
    }
    expect(await endEndedRoomReads(f.ports)).toBe(1)
    expect(f.records.get(agentRecord().id)?.rooms?.[0].readOffNoticeDue?.grantId).toBe(GRANT_ID)
    f.ports.writeNotice = write
    await endEndedRoomReads(f.ports)
    expect(f.records.get(agentRecord().id)?.rooms?.[0].readOffNoticeDue).toBeUndefined()
    expect(f.notices.at(-1)?.write.members?.state).toBe('off')
  })
})

describe('where the switch is offered (P1)', () => {
  const base = {
    enabled: true,
    ownerCurates: true,
    markedClassRoom: false,
    features: { listed: LISTED, unresolved: false },
    agent: { announces: ['roomReadGrant/1'] },
  }
  it('shows it in a room the owner curates', () => expect(roomReadAvailability(base)).toEqual({ show: true }))
  it('draws nothing with the room reads switch off', () =>
    expect(roomReadAvailability({ ...base, enabled: false })).toEqual({ show: false, why: 'hidden' }))
  it('draws nothing in a room another person curates', () =>
    expect(roomReadAvailability({ ...base, ownerCurates: false })).toEqual({ show: false, why: 'hidden' }))
  it('shows it in a room another person curates only under "May read recent messages" (R6)', () => {
    const other = { ...base, ownerCurates: false }
    expect(roomReadAvailability({ ...other, roomRecord: { agentReads: 'recentPosts' } })).toEqual({ show: true })
    expect(roomReadAvailability({ ...other, roomRecord: { agentReads: 'mentionsOnly' } }).show).toBe(false)
    expect(roomReadAvailability({ ...other, roomRecord: { agentReads: 'RecentPosts' } }).show).toBe(false)
    expect(
      roomReadAvailability({ ...other, roomRecord: { agents: 'notAllowed', agentReads: 'recentPosts' } }).show
    ).toBe(false)
    expect(roomReadAvailability({ ...other, roomRecord: {} }).show).toBe(false)
  })
  it('keeps a class room to mentions only whatever the ceiling says (R6)', () => {
    const recent = { agentReads: 'recentPosts' }
    expect(
      roomReadAvailability({ ...base, ownerCurates: false, roomRecord: { ...recent, agentReadsAudience: 'minors' } })
    ).toEqual({ show: false, why: 'classRoom' })
    expect(
      roomReadAvailability({ ...base, ownerCurates: false, roomRecord: { ...recent, agentReadsAudience: 'x' } }).show
    ).toBe(false)
  })
  it("draws nothing in the owner's own room once its governance states a lower ceiling (R6)", () => {
    expect(roomReadAvailability({ ...base, roomRecord: { agentReads: 'mentionsOnly' } }).show).toBe(false)
    expect(roomReadAvailability({ ...base, roomRecord: { agents: 'notAllowed' } }).show).toBe(false)
    expect(roomReadAvailability({ ...base, roomRecord: { agentReads: 'recentPosts' } })).toEqual({ show: true })
  })
  it('offers none in a class room, marked on this phone, on the record, or unreadably', () => {
    expect(roomReadAvailability({ ...base, markedClassRoom: true }).show).toBe(false)
    expect(roomReadAvailability({ ...base, roomRecord: { agentReadsAudience: 'minors' } })).toEqual({
      show: false,
      why: 'classRoom',
    })
    expect(roomReadAvailability({ ...base, roomRecord: { agentReadsAudience: 7 } }).show).toBe(false)
  })
  it('offers none where the notice cannot be written', () => {
    expect(roomReadAvailability({ ...base, features: { listed: ['kind'], unresolved: false } })).toEqual({
      show: false,
      why: 'noNotice',
    })
    expect(roomReadAvailability({ ...base, features: undefined }).show).toBe(false)
  })
  it('asks for an update for an agent that announced nothing', () =>
    expect(roomReadAvailability({ ...base, agent: {} })).toEqual({ show: false, why: 'agentNotUpdated' }))
})

describe('the smaller rules', () => {
  it('reads capabilities strictly', () => {
    expect(readCapabilities(['roomReadGrant/1', 'roomReadGrant/1', 7, '', 'a b'])).toEqual(['roomReadGrant/1'])
    expect(readCapabilities('roomReadGrant/1')).toEqual([])
  })
  it('ends after 1 day, 7 days, or never', () => {
    expect(endsAtFor('oneDay', 0)?.getTime()).toBe(86400000)
    expect(endsAtFor('sevenDays', 0)?.getTime()).toBe(7 * 86400000)
    expect(endsAtFor('untilOff', 0)).toBeNull()
  })
  it('labels by what the VTA was read back holding', () => {
    expect(roomReadLabelKeys(undefined)).toEqual(['ConnectedAgents.RoomReadLabelAgent'])
    expect(roomReadLabelKeys({ listHeld: true })).toEqual([
      'ConnectedAgents.RoomReadLabelVta',
      'ConnectedAgents.RoomReadLabelVtaDetail',
    ])
    expect(roomReadLabelKeys({ listHeld: true, lifetimeCapSecs: 3600 })).toContain(
      'ConnectedAgents.RoomReadLabelWithinHour'
    )
    expect(roomReadLabelKeys({ listHeld: true, lifetimeCapSecs: 14400 })).not.toContain(
      'ConnectedAgents.RoomReadLabelWithinHour'
    )
  })
})

describe('the offer notice (R5, section 5.4)', () => {
  const OFFER_LISTED = ['kind', 'agentOffered', 'agent']

  it('writes the agentOffered line naming the agent, and reads its createdAt back', async () => {
    const record = announcing()
    const f = fakes(record, { listed: OFFER_LISTED })
    const out = await writeOfferNotice(f.ports, record, row())
    expect(out).toEqual({ key: 'k1', at: CREATED_AT })
    expect(f.notices).toEqual([
      {
        roomId: ROOM,
        write: {
          type: 'agentNotice',
          kind: 'agentOffered',
          body: `Ada added their agent ${record.name}. Ada can ask ${record.name} about this room's posts in a private chat.`,
          members: { agent: AGENT_DID },
        },
      },
    ])
  })

  it('writes nothing in a room whose profile does not list agentOffered, or without words', async () => {
    const f = fakes(announcing(), { listed: LISTED })
    expect(await writeOfferNotice(f.ports, announcing(), row())).toBeUndefined()
    const g = fakes(announcing(), { listed: OFFER_LISTED })
    expect(await writeOfferNotice({ ...g.ports, offerNoticeText: undefined }, announcing(), row())).toBeUndefined()
    expect([...f.notices, ...g.notices]).toEqual([])
  })

  it('backfills rooms offered before it, then sends the offer again with offerNoticeAt to an announcing agent', async () => {
    const f = fakes(announcing(), { listed: OFFER_LISTED })
    expect(await writeDueOfferNotices(f.ports)).toBe(1)
    const stored = f.records.get(agentRecord().id)?.rooms?.[0]
    expect(stored).toMatchObject({ offerNoticeKey: 'k1', offerNoticeAt: CREATED_AT })
    expect(f.offers).toHaveLength(1)
    expect(f.offers[0].offerNoticeAt).toBe(CREATED_AT)
    expect(isRoomOffer14(f.offers[0])).toBe(true)
    // Once: the next pass writes nothing.
    expect(await writeDueOfferNotices(f.ports)).toBe(0)
    expect(f.notices).toHaveLength(1)
  })

  it('never sends offerNoticeAt to an agent that announced no capability (its offer stays 1.2)', async () => {
    const f = fakes(agentRecord({ agentDid: AGENT_DID, rooms: [row()] }), { listed: OFFER_LISTED })
    expect(await writeDueOfferNotices(f.ports)).toBe(1)
    expect(f.offers).toEqual([])
  })

  it('reads a notice written but not read back again, rather than write a second line', async () => {
    const f = fakes(announcing({ rooms: [row({ offerNoticeKey: 'k7' })] }), { listed: OFFER_LISTED })
    expect(await writeDueOfferNotices(f.ports)).toBe(1)
    expect(f.notices).toEqual([])
    expect(f.records.get(agentRecord().id)?.rooms?.[0].offerNoticeAt).toBe(CREATED_AT)
  })

  it('carries the stored offerNoticeAt in the offers the switch sends', async () => {
    const f = fakes(announcing({ rooms: [row({ offerNoticeAt: CREATED_AT, offerNoticeKey: 'k0' })] }))
    const out = await turnOnRoomReads(f.ports, { agentId: agentRecord().id, roomId: ROOM, end: 'oneDay' })
    expect(out.ok).toBe(true)
    expect(f.offers[0].offerNoticeAt).toBe(CREATED_AT)
  })
})

describe('the member opt-out (R6, section 5.4)', () => {
  const MEMBER = 'did:webvh:persona.example:bo'
  const OPT_LISTED = [...LISTED, 'agentContextOptOut', 'agentContext', 'writtenAt']
  /** A room whose opt-out records are those written through the fake, read by the reading rule. */
  function optOutRoom(record: AgentConnection, listed = OPT_LISTED) {
    const kept: OptOutRecord[] = []
    const f = fakes(record, { listed })
    const ports: RoomReadPorts = { ...f.ports, optedOut: async () => optedOutOf(kept) }
    const writes: Extract<RecordWrite, { type: 'agentContextOptOut' }>[] = []
    const optPorts = {
      ...ports,
      writeOptOut: async (_roomId: string, write: Extract<RecordWrite, { type: 'agentContextOptOut' }>) => {
        writes.push(write)
        kept.push({
          key: `o${writes.length}`,
          version: 1,
          createdBy: MEMBER,
          createdAt: new Date(FIXTURE_NOW + writes.length * 1000).toISOString(),
          cleartext: { kind: 'agentContextOptOut', agentContext: write.exclude ? 'exclude' : 'include' },
        })
        return { key: `o${writes.length}`, version: 1 }
      },
      resendOffers: (roomId: string) => resendOffersForOptOut(ports, roomId),
    }
    return { ...f, ports, optPorts, writes }
  }
  const words = ({ exclude, member }: { exclude: boolean; member: string }) =>
    exclude ? `${member} asked agents to leave their messages here out.` : `${member} no longer asks that.`

  it('an opt-out reaches the next offer as optedOut', async () => {
    const r = optOutRoom(announcing())
    const out = await setOptOut(r.optPorts, { roomId: ROOM, exclude: true, member: 'Bo', words })
    expect(out).toEqual({ ok: true, key: 'o1' })
    expect(r.writes).toEqual([
      { type: 'agentContextOptOut', exclude: true, body: 'Bo asked agents to leave their messages here out.' },
    ])
    expect(r.offers).toHaveLength(1)
    expect(r.offers[0].optedOut).toEqual([MEMBER])
  })

  it('opting back in sends the offer again without the member', async () => {
    const r = optOutRoom(announcing())
    await setOptOut(r.optPorts, { roomId: ROOM, exclude: true, member: 'Bo', words })
    await setOptOut(r.optPorts, { roomId: ROOM, exclude: false, member: 'Bo', words })
    expect(r.offers.map((o) => o.optedOut)).toEqual([[MEMBER], undefined])
  })

  it('sends no offer to an agent that announced no capability', async () => {
    const r = optOutRoom(agentRecord({ agentDid: AGENT_DID, rooms: [row()] }))
    await setOptOut(r.optPorts, { roomId: ROOM, exclude: true, member: 'Bo', words })
    expect(r.writes).toHaveLength(1)
    expect(r.offers).toHaveLength(0)
  })

  it('writes nothing where the profile does not list the record, and draws no toggle', async () => {
    const r = optOutRoom(announcing(), LISTED)
    expect(await setOptOut(r.optPorts, { roomId: ROOM, exclude: true, member: 'Bo', words })).toEqual({
      ok: false,
      code: 'notListed',
    })
    expect(r.writes).toHaveLength(0)
    expect(await optOutState(r.ports, ROOM, MEMBER)).toEqual({ show: false })
  })

  it("draws the toggle with the member's current choice", async () => {
    const r = optOutRoom(announcing())
    expect(await optOutState(r.ports, ROOM, MEMBER)).toEqual({ show: true, on: false })
    await setOptOut(r.optPorts, { roomId: ROOM, exclude: true, member: 'Bo', words })
    expect(await optOutState(r.ports, ROOM, MEMBER)).toEqual({ show: true, on: true })
  })

  it('says not written when the write fails, and sends no offer', async () => {
    const r = optOutRoom(announcing())
    const failing = { ...r.optPorts, writeOptOut: async () => Promise.reject(new Error('refused')) }
    expect(await setOptOut(failing, { roomId: ROOM, exclude: true, member: 'Bo', words })).toEqual({
      ok: false,
      code: 'notWritten',
    })
    expect(r.offers).toHaveLength(0)
  })
})
