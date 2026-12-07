/**
 * fb-P1c: adding an agent to a room (backlog 3, Section A). Each case has its control; the mutations the brief names
 * were run by hand against this file and are recorded in the PR.
 */
import { agentAccessWrites, keyScopeAllows, VTA_TASK } from '../../../trust-tasks/module/VtaClient'
import { type ActionRecords, AgentActions } from '../../actions'
import type { AccessEntry, AgentAccessPort } from '../../carriage'
import type { ControlSendResult, ControlSendSkipped, RoomOffer } from '../../chat/control'
import type { EntryRead } from '../../entryRead'
import { AI_AGENT_KIND } from '../../pairing'
import { viewOf } from '../../status'
import {
  agentRecord,
  FIXTURE_NOW,
  fixtureNames,
  LONGEST_ROOM_NAME,
  NOT_DRAWABLE_ROOM_NAMES,
} from '../../testing/fixtures'
import type { AgentConnection } from '../../types'
import { AGENT_VDC_SCOPE, grantScopeOf, type VdcSignPort } from '../../vdc'
import { reissueDueGrants } from '../../vdcReissue'
import {
  addAgentToRoom,
  requireAiAgentKind,
  ROOM_PRESENT,
  type RoomAddPorts,
  type RoomToAdd,
  ROOM_ADD_SETTLE_AFTER_MS,
  settleRoomAdds,
} from '../addToRoom'
import type { CommunityAgentsSetting } from '../communitySetting'
import type { RoomAddIntent, RoomAddIntentStore } from '../roomIntent'

const PERSONA = 'did:webvh:persona.example:ada'
/** The persona's signing key as its VTA names it (the persona record's `vtaKeyIds.signing`), as VTI 3a1abb27 matches it. */
const PERSONA_KEY = "m/26'/2'/2'/1'"
/** What the add listed before: a DID fragment the VTA does not name the key by, so the agent could not present. */
const GUESSED_KEY = `${PERSONA}#key-0`
const PERSONA_CONTEXT = 'persona-ctx-ada'
const EDU = 'keyring-memory-educat1on'
const HEALTH = 'keyring-memory-hea1thcar'
const DEVICE = 'device-notes-helper'

const room = (overrides: Partial<RoomToAdd> = {}): RoomToAdd => ({
  roomId: 'room-book-club',
  tier: 'open',
  host: 'did:web:host.example',
  communityDid: 'did:web:community.example',
  name: 'Book club',
  ...overrides,
})

type Match = { entry: AccessEntry; deviceId?: string; kind?: string }

/** A VTA holding one entry, which applies each write as asked; `tamper` changes what the listing shows after it. */
function fakeVta(options: {
  subject?: string
  deviceId?: string | null
  kind?: string | null
  entry?: Partial<AccessEntry>
  refuse?: boolean
  throwOnWrite?: boolean
  tamper?: (entry: AccessEntry) => AccessEntry
}) {
  const subject = options.subject ?? agentRecord().agentDid
  let entry: AccessEntry = {
    subject,
    role: 'application',
    act: { stated: 'contexts', contexts: [EDU, HEALTH] },
    capabilityScope: { stated: 'listed', capabilities: ['memory-read', 'memory-write'] },
    keys: { scope: 'none' },
    ...options.entry,
  }
  const writes: Parameters<AgentAccessPort['narrowOrWidenCapabilities']>[0][] = []
  let written = false
  const match = (): Match => ({
    entry: written && options.tamper ? options.tamper(entry) : entry,
    ...(options.deviceId === null ? {} : { deviceId: options.deviceId ?? DEVICE }),
    ...(options.kind === null ? {} : { kind: options.kind ?? AI_AGENT_KIND }),
  })
  const queries: { deviceId?: string; subject?: string }[] = []
  const access: AgentAccessPort = {
    grantApplication: async () => undefined,
    // As VtaClient's: the entry under the device's current key is found by the device, never by the stored key.
    findAgentEntries: async (query) => {
      queries.push(query)
      const m = match()
      const byDevice = query.deviceId !== undefined && m.deviceId === query.deviceId
      return { complete: true, matches: byDevice || m.entry.subject === query.subject ? [m] : [] }
    },
    narrowOrWidenCapabilities: async (change) => {
      writes.push(change)
      if (options.refuse) throw Object.assign(new Error('acl:refused'), { name: 'VtiRefusal' })
      if (options.throwOnWrite) throw new Error('network')
      // As #1174's `keyScopeOf`: an empty list is refused, never written as a listed scope with no key.
      if (Array.isArray(change.keys) && change.keys.length === 0) throw new Error("ask for 'none' instead")
      written = true
      entry = {
        ...entry,
        ...(change.act ? { act: { stated: 'contexts', contexts: [...change.act.to] } } : {}),
        ...(change.capabilities
          ? { capabilityScope: { stated: 'listed' as const, capabilities: [...change.capabilities] } }
          : {}),
        // As #1174's `keyScopeOf`: a list replaces the entry's key scope wholesale, `'none'` empties it.
        ...(change.keys === 'none'
          ? { keys: { scope: 'none' } }
          : change.keys
            ? { keys: { scope: 'listed', keys: [...new Set(change.keys)] } }
            : {}),
      }
    },
  }
  return { access, writes, queries, current: () => match().entry }
}

function signer(fail = false) {
  const signed: Record<string, unknown>[] = []
  const vdcSign: VdcSignPort = {
    async task(_type, payload) {
      if (fail) throw new Error('keys:notFound')
      const document = payload.document as Record<string, unknown>
      signed.push(document)
      return { keyId: payload.keyId, signerDid: document.issuer, document: { ...document, proof: { sig: 'z' } } }
    },
  }
  return { vdcSign, signed }
}

function store(records: AgentConnection[]) {
  const byId = new Map(records.map((r) => [r.id, r]))
  const connections: RoomAddPorts['connections'] = {
    get: async (id) => byId.get(id),
    update: async (id, change) => {
      const current = byId.get(id)
      if (!current) return undefined
      const next = change(current)
      byId.set(id, next)
      return next
    },
  }
  return { connections, byId }
}

function intentStore(initial: RoomAddIntent[] = []) {
  const byKey = new Map(initial.map((i) => [`${i.agentId}|${i.roomId}`, i]))
  const written: RoomAddIntent[] = []
  const intents: RoomAddIntentStore = {
    list: async () => [...byKey.values()],
    put: async (intent) => {
      written.push(intent)
      byKey.set(`${intent.agentId}|${intent.roomId}`, intent)
    },
    remove: async (agentId, roomId) => {
      byKey.delete(`${agentId}|${roomId}`)
    },
  }
  return { intents, byKey, written }
}

const sent = (): ControlSendResult => ({ result: 'sent', id: 'env', settled: 'fenced', envelopeId: 'env' })

function control(offerResult: () => ControlSendResult | ControlSendSkipped = sent) {
  const offers: { id: string; offer: RoomOffer }[] = []
  const grants: string[] = []
  return {
    offers,
    grants,
    port: {
      sendRoomOffer: async (id: string, offer: RoomOffer) => {
        offers.push({ id, offer })
        return offerResult()
      },
      sendVdcGrant: async (id: string) => {
        grants.push(id)
        return sent()
      },
    } as RoomAddPorts['control'],
  }
}

function setup(
  options: {
    record?: Partial<AgentConnection>
    vta?: Parameters<typeof fakeVta>[0]
    setting?: CommunityAgentsSetting
    offer?: () => ControlSendResult | ControlSendSkipped
    signFails?: boolean
    intents?: RoomAddIntent[]
    signingKeyIdOf?: RoomAddPorts['signingKeyIdOf']
    recordMembersOf?: RoomAddPorts['recordMembersOf']
  } = {}
) {
  const record = agentRecord(options.record)
  const vta = fakeVta(options.vta ?? {})
  const { connections, byId } = store([record])
  const { intents, byKey, written } = intentStore(options.intents)
  const chat = control(options.offer)
  const { vdcSign, signed } = signer(options.signFails)
  const settingCalls: string[] = []
  const ports: RoomAddPorts = {
    clock: () => FIXTURE_NOW,
    access: vta.access,
    connections,
    vdcSign,
    // The persona record's keyId, as `connectedAgentsServices` reads it (`personaKeyIdFrom`).
    signingKeyIdOf:
      options.signingKeyIdOf ??
      (async (did) => {
        if (did !== PERSONA) throw new Error(`no VTA signing keyId recorded for persona ${did}`)
        return PERSONA_KEY
      }),
    intents,
    control: chat.port,
    communitySetting: async (communityDid) => {
      settingCalls.push(communityDid)
      return options.setting ?? 'allowed'
    },
    personaContextOf: async (did) => (did === PERSONA ? PERSONA_CONTEXT : undefined),
    ...(options.recordMembersOf ? { recordMembersOf: options.recordMembersOf } : {}),
  }
  const add = (r: RoomToAdd = room(), actingAs = PERSONA) =>
    addAgentToRoom(ports, { agentId: record.id, room: r, actingAs })
  return { ports, add, vta, byId, record, intents: byKey, written, chat, signed, settingCalls }
}

const sorted = (xs: readonly string[] | undefined) => [...(xs ?? [])].sort()

/** One read of the entry as `reissueDueGrants` takes it (#1194's `EntryRead`): listed, with no expiry of its own. */
const LISTED_ENTRY: AccessEntry = { subject: agentRecord().agentDid, role: 'application' }
const LISTED_LIVE: EntryRead = { kind: 'listed', entry: LISTED_ENTRY }

describe("the offer carries the room profile's recordMembers as this phone reads them (room-offer 1.2)", () => {
  const LISTED = ['kind', 'memberProfile', 'inReplyTo']

  it('the listing this phone read goes with the offer, read for that room', async () => {
    const asked: string[] = []
    const s = setup({
      recordMembersOf: async (roomId) => {
        asked.push(roomId)
        return LISTED
      },
    })
    expect(await s.add()).toEqual({ ok: true, offer: 'sent' })
    expect(asked).toEqual(['room-book-club'])
    expect(s.chat.offers).toHaveLength(1)
    expect(s.chat.offers[0].offer.recordMembers).toEqual(LISTED)
  })

  it.each([
    ['the profile was not read (undefined)', async () => undefined],
    ['the read gave an empty list', async () => []],
    [
      'the read failed',
      async () => {
        throw new Error('no roomOpen here')
      },
    ],
  ])('CONTROL: %s, so the offer carries no recordMembers and the add still goes through', async (_what, read) => {
    const s = setup({ recordMembersOf: read })
    expect(await s.add()).toEqual({ ok: true, offer: 'sent' })
    expect(s.chat.offers).toHaveLength(1)
    expect(s.chat.offers[0].offer).not.toHaveProperty('recordMembers')
  })

  it('CONTROL: with no port for it, no recordMembers is ever sent', async () => {
    const s = setup()
    expect(await s.add()).toEqual({ ok: true, offer: 'sent' })
    expect(s.chat.offers[0].offer).not.toHaveProperty('recordMembers')
  })
})

describe('addAgentToRoom: the write and its read-back (fb-P1c steps 3 to 5)', () => {
  it("leaves the entry's act exactly the memories, the agent's own context and the persona's context", async () => {
    const s = setup({
      record: { contexts: [EDU, HEALTH, 'own-ctx'] },
      vta: { entry: { act: { stated: 'contexts', contexts: [EDU, HEALTH, 'own-ctx'] } } },
    })
    expect(await s.add()).toEqual({ ok: true, offer: 'sent' })
    expect(sorted(s.vta.current().act?.contexts)).toEqual(sorted([EDU, HEALTH, 'own-ctx', PERSONA_CONTEXT]))
    expect(s.vta.writes).toHaveLength(1)
    expect(s.vta.writes[0].act).toEqual({
      from: [EDU, HEALTH, 'own-ctx'],
      to: [EDU, HEALTH, 'own-ctx', PERSONA_CONTEXT],
    })
    const stored = s.byId.get(s.record.id)!
    expect(stored.rooms).toEqual([
      {
        roomId: 'room-book-club',
        hostDid: 'did:web:host.example',
        communityDid: 'did:web:community.example',
        name: 'Book club',
        tier: 'open',
        addedAt: new Date(FIXTURE_NOW).toISOString(),
        personaDid: PERSONA,
        personaContext: PERSONA_CONTEXT,
      },
    ])
    expect(stored.contexts).toContain(PERSONA_CONTEXT)
    expect(stored.capabilities).toEqual(['memory-read', 'memory-write', ROOM_PRESENT])
    expect(s.intents.size).toBe(0)
  })

  it('control: an entry read back with one extra context is notApplied, and the intent is dropped', async () => {
    const s = setup({
      vta: { tamper: (e) => ({ ...e, act: { stated: 'contexts', contexts: [...(e.act?.contexts ?? []), 'stray'] } }) },
    })
    expect(await s.add()).toEqual({ ok: false, code: 'notApplied' })
    expect(s.byId.get(s.record.id)!.rooms).toBeUndefined()
    expect(s.intents.size).toBe(0)
    expect(s.chat.offers).toHaveLength(0)
  })

  it('Rule A: capabilities stay listed with exactly those before plus room-present; keys listed as the persona key', async () => {
    const s = setup()
    expect(await s.add()).toEqual({ ok: true, offer: 'sent' })
    expect(s.vta.current().capabilityScope).toEqual({
      stated: 'listed',
      capabilities: ['memory-read', 'memory-write', ROOM_PRESENT],
    })
    expect(s.vta.current().keys).toEqual({ scope: 'listed', keys: [PERSONA_KEY] })
    expect(s.vta.writes[0].capabilities).toEqual(['memory-read', 'memory-write', ROOM_PRESENT])
    // #1174's `AgentAccessChange.keys`: the whole set of key ids wanted, as a plain list.
    expect(s.vta.writes[0].keys).toEqual([PERSONA_KEY])
  })

  it("keys listed as the VTA's keyId for the persona's key, never a `#key-0` fragment of its DID (lab run, #1328)", async () => {
    // control: listing `personaSigningKeyId(actingAs)` instead of `signingKeyIdOf`'s answer makes this fail.
    const s = setup()
    expect(await s.add()).toEqual({ ok: true, offer: 'sent' })
    expect(s.vta.writes[0].keys).toEqual(["m/26'/2'/2'/1'"])
    expect(s.vta.writes[0].keys).not.toContain(GUESSED_KEY)
    expect(keyScopeAllows(s.vta.current().keys, GUESSED_KEY)).toBe(false)
  })

  it("the first room's grant is signed with that same keyId", async () => {
    const keyIds: string[] = []
    const s = setup()
    const sign = s.ports.vdcSign.task
    s.ports.vdcSign.task = async (type, payload) => {
      keyIds.push(payload.keyId as string)
      return sign(type, payload)
    }
    expect(await s.add()).toEqual({ ok: true, offer: 'sent' })
    expect(keyIds).toEqual([PERSONA_KEY])
  })

  it('a persona whose keyId cannot be read is unreachable: nothing written, no intent, nothing guessed', async () => {
    const s = setup({
      signingKeyIdOf: async () => {
        throw new Error('persona store unreadable')
      },
    })
    expect(await s.add()).toEqual({ ok: false, code: 'unreachable' })
    expect(s.vta.writes).toHaveLength(0)
    expect(s.intents.size).toBe(0)
    expect(s.chat.offers).toHaveLength(0)
  })

  it('control: an entry read back with one more capability is notApplied', async () => {
    const s = setup({
      vta: {
        tamper: (e) => ({
          ...e,
          capabilityScope: {
            stated: 'listed',
            capabilities: ['memory-read', 'memory-write', ROOM_PRESENT, 'memory-delete'],
          },
        }),
      },
    })
    expect(await s.add()).toEqual({ ok: false, code: 'notApplied' })
    expect(s.byId.get(s.record.id)!.capabilities).not.toContain(ROOM_PRESENT)
  })

  it('control: an entry read back with unrestricted keys is notApplied', async () => {
    const s = setup({ vta: { tamper: (e) => ({ ...e, keys: { scope: 'all' } }) } })
    expect(await s.add()).toEqual({ ok: false, code: 'notApplied' })
  })

  it('control: the listed keys read back without their ids (a malformed listed scope) is notApplied', async () => {
    const s = setup({ vta: { tamper: (e) => ({ ...e, keys: { scope: 'listed' } }) } })
    expect(await s.add()).toEqual({ ok: false, code: 'notApplied' })
  })

  it('never names room-open: absent after the add and in the write the VTA received', async () => {
    const s = setup()
    expect((await s.add()).ok).toBe(true)
    const caps = s.vta.current().capabilityScope
    expect(caps?.stated === 'listed' && caps.capabilities).not.toContain('room-open')
    expect(JSON.stringify(s.vta.writes)).not.toMatch(/room-?open/i)
    expect(s.byId.get(s.record.id)!.capabilities).not.toContain('room-open')
  })

  it('control: an entry read back holding room-open is notApplied, and the record does not gain it', async () => {
    const s = setup({
      vta: {
        tamper: (e) => ({
          ...e,
          capabilityScope: {
            stated: 'listed',
            capabilities: ['memory-read', 'memory-write', ROOM_PRESENT, 'room-open'],
          },
        }),
      },
    })
    expect(await s.add()).toEqual({ ok: false, code: 'notApplied' })
    expect(s.byId.get(s.record.id)!.capabilities).not.toContain('room-open')
    expect(s.byId.get(s.record.id)!.rooms).toBeUndefined()
  })

  it.each([['room-open'], ['roomOpen'], ['roomPresent']])(
    'an entry already holding %s is not widened: notApplied, with nothing written',
    async (held) => {
      const s = setup({
        vta: { entry: { capabilityScope: { stated: 'listed', capabilities: ['memory-read', held] } } },
      })
      expect(await s.add()).toEqual({ ok: false, code: 'notApplied' })
      expect(s.vta.writes).toHaveLength(0)
    }
  )

  it('an entry whose capabilities are not stated as listed is notApplied, with nothing written', async () => {
    const s = setup({ vta: { entry: { capabilityScope: { stated: 'ceiling' } } } })
    expect(await s.add()).toEqual({ ok: false, code: 'notApplied' })
    expect(s.vta.writes).toHaveLength(0)
  })

  it('a second room of the same persona makes no VTA write, and is offered', async () => {
    const s = setup()
    expect((await s.add()).ok).toBe(true)
    expect(s.vta.writes).toHaveLength(1) // control: the first room does
    expect(await s.add(room({ roomId: 'room-second', name: 'Second' }))).toEqual({ ok: true, offer: 'sent' })
    expect(s.vta.writes).toHaveLength(1)
    expect(s.byId.get(s.record.id)!.rooms?.map((r) => r.roomId)).toEqual(['room-book-club', 'room-second'])
    expect(s.chat.offers.map((o) => o.offer.roomId)).toEqual(['room-book-club', 'room-second'])
    // Only the first room's grant is new.
    expect(s.chat.grants).toHaveLength(1)
  })

  it('a refusal from the VTA is refused and drops the intent; a throw without one is unreachable and keeps it', async () => {
    const refused = setup({ vta: { refuse: true } })
    expect(await refused.add()).toEqual({ ok: false, code: 'refused' })
    expect(refused.intents.size).toBe(0)
    const lost = setup({ vta: { throwOnWrite: true } })
    expect(await lost.add()).toEqual({ ok: false, code: 'unreachable' })
    expect(lost.intents.size).toBe(1)
  })

  it('writes the intent before the VTA write', async () => {
    const s = setup()
    const order: string[] = []
    const put = s.ports.intents.put
    s.ports.intents.put = async (i) => {
      order.push('intent')
      return put(i)
    }
    const write = s.ports.access.narrowOrWidenCapabilities
    s.ports.access.narrowOrWidenCapabilities = async (c) => {
      order.push('write')
      return write(c)
    }
    await s.add()
    expect(order).toEqual(['intent', 'write'])
  })

  describe("the listed key (WO-30, #1174): the add writes the persona's signing key, the whole set", () => {
    it("an entry paired with keys none gets ONE acl/update 0.3 listing exactly the persona's key, beside act and capabilities", async () => {
      const s = setup()
      expect(s.vta.current().keys).toEqual({ scope: 'none' })
      expect(await s.add()).toEqual({ ok: true, offer: 'sent' })
      expect(s.vta.writes).toEqual([
        {
          subject: s.record.agentDid,
          act: { from: [EDU, HEALTH], to: [EDU, HEALTH, PERSONA_CONTEXT] },
          capabilities: ['memory-read', 'memory-write', ROOM_PRESENT],
          keys: [PERSONA_KEY],
        },
      ])
      // As `vtaPorts` sends it: VtaClient's `agentAccessWrites` makes it one acl/update 0.3, keys listed.
      const wire = agentAccessWrites(s.vta.writes[0])
      expect(wire).toHaveLength(1)
      expect(wire[0].type).toBe(VTA_TASK.aclUpdate03)
      expect(wire[0].payload.keys).toEqual({ scope: 'listed', keys: [PERSONA_KEY] })
      expect(keyScopeAllows(s.vta.current().keys, PERSONA_KEY)).toBe(true)
      expect(s.byId.get(s.record.id)!.rooms).toHaveLength(1)
    })

    it('an entry listed with no key yet that already holds the room access gets a keys-only write, the whole set', async () => {
      const s = setup({
        vta: {
          entry: {
            act: { stated: 'contexts', contexts: [EDU, HEALTH, PERSONA_CONTEXT] },
            capabilityScope: { stated: 'listed', capabilities: ['memory-read', 'memory-write', ROOM_PRESENT] },
          },
        },
        record: {
          contexts: [EDU, HEALTH, PERSONA_CONTEXT],
          capabilities: ['memory-read', 'memory-write', ROOM_PRESENT],
        },
      })
      expect(await s.add()).toEqual({ ok: true, offer: 'sent' })
      expect(s.vta.writes).toEqual([{ subject: s.record.agentDid, keys: [PERSONA_KEY] }])
    })

    it.each([
      ['a different key id', [`${PERSONA}#key-1`]],
      ["the persona's key beside another (keyScopeAllows holds, but not exactly)", [PERSONA_KEY, `${PERSONA}#key-1`]],
    ])('the keys read back listed as %s are notApplied: no room recorded, no offer', async (_label, keys) => {
      const s = setup({ vta: { tamper: (e) => ({ ...e, keys: { scope: 'listed', keys } }) } })
      expect(await s.add()).toEqual({ ok: false, code: 'notApplied' })
      expect(s.vta.writes).toHaveLength(1)
      expect(s.vta.writes[0].keys).toEqual([PERSONA_KEY])
      expect(s.byId.get(s.record.id)!.rooms).toBeUndefined()
      expect(s.intents.size).toBe(0)
      expect(s.chat.offers).toHaveLength(0)
      expect(s.chat.grants).toHaveLength(0)
    })

    it("control: the keys read back as the VTA lists them, exactly the persona's key, are added", async () => {
      const s = setup({ vta: { tamper: (e) => ({ ...e, keys: { scope: 'listed', keys: [PERSONA_KEY] } }) } })
      expect(await s.add()).toEqual({ ok: true, offer: 'sent' })
    })

    describe('the rotation case: the agent swapped its key, and the entry is found by its device under the new one', () => {
      const SWAPPED = 'did:key:z6MkSwappedKey'
      const roomAccess = {
        act: { stated: 'contexts' as const, contexts: [EDU, HEALTH, PERSONA_CONTEXT] },
        capabilityScope: { stated: 'listed' as const, capabilities: ['memory-read', 'memory-write', ROOM_PRESENT] },
      }
      const inFirstRoom = {
        contexts: [EDU, HEALTH, PERSONA_CONTEXT],
        capabilities: ['memory-read', 'memory-write', ROOM_PRESENT],
        rooms: [
          {
            roomId: 'room-first',
            hostDid: 'did:web:host.example',
            name: 'First',
            tier: 'open' as const,
            addedAt: new Date(FIXTURE_NOW).toISOString(),
            personaDid: PERSONA,
            personaContext: PERSONA_CONTEXT,
          },
        ],
      }

      it('a rotation that kept the listed key: a second room writes nothing to the VTA and is added', async () => {
        const s = setup({
          record: inFirstRoom,
          vta: { subject: SWAPPED, entry: { ...roomAccess, keys: { scope: 'listed', keys: [PERSONA_KEY] } } },
        })
        expect(await s.add()).toEqual({ ok: true, offer: 'sent' })
        expect(s.vta.writes).toHaveLength(0)
        expect(s.byId.get(s.record.id)!.rooms?.map((r) => r.roomId)).toEqual(['room-first', 'room-book-club'])
      })

      it("a rotation that left the keys none: the whole set is written again, to the entry's new key", async () => {
        const s = setup({
          record: inFirstRoom,
          vta: { subject: SWAPPED, entry: { ...roomAccess, keys: { scope: 'none' } } },
        })
        expect(await s.add()).toEqual({ ok: true, offer: 'sent' })
        expect(s.vta.writes).toEqual([{ subject: SWAPPED, keys: [PERSONA_KEY] }])
        expect(s.vta.current().keys).toEqual({ scope: 'listed', keys: [PERSONA_KEY] })
      })

      it("control: a rotated entry whose keys list another persona's key is otherPersona, never rewritten", async () => {
        const other = 'did:webvh:persona.example:bea#key-0'
        const s = setup({
          record: inFirstRoom,
          vta: { subject: SWAPPED, entry: { ...roomAccess, keys: { scope: 'listed', keys: [other] } } },
        })
        expect(await s.add()).toEqual({ ok: false, code: 'otherPersona' })
        expect(s.vta.writes).toHaveLength(0)
      })
    })
  })

  it("keyScopeListsExactly (#1174): the persona's key listed twice is already exactly it, so no keys are written", async () => {
    const s = setup({ vta: { entry: { keys: { scope: 'listed', keys: [PERSONA_KEY, PERSONA_KEY] } } } })
    expect(await s.add()).toEqual({ ok: true, offer: 'sent' })
    expect(s.vta.writes).toHaveLength(1)
    expect(s.vta.writes[0].keys).toBeUndefined()
    // control: keys `none` (the fixture's default) are written as the persona's key, in "Rule A" above.
  })

  it('an entry that has drifted already is not widened: notApplied, with no intent and no write', async () => {
    const s = setup({ vta: { entry: { act: { stated: 'contexts', contexts: [EDU, HEALTH, 'stray'] } } } })
    expect(await s.add()).toEqual({ ok: false, code: 'notApplied' })
    expect(s.written).toHaveLength(0)
    expect(s.vta.writes).toHaveLength(0)
    // control: without the stray context it writes (every other case here).
  })

  describe('listed is not live (#1194): an entry past its own expiresAt is not widened', () => {
    const at = (ms: number) => new Date(ms).toISOString()

    it('an entry listed past its own expiresAt is entryExpired: no write, no intent, no grant, no offer', async () => {
      // The record's own expiry is still ahead (the fixture's), so only the entry's says it has lapsed.
      const s = setup({ vta: { entry: { expiresAt: at(FIXTURE_NOW - 1000) } } })
      expect(await s.add()).toEqual({ ok: false, code: 'entryExpired' })
      expect(s.vta.writes).toHaveLength(0)
      expect(s.written).toHaveLength(0)
      expect(s.intents.size).toBe(0)
      expect(s.chat.grants).toHaveLength(0)
      expect(s.chat.offers).toHaveLength(0)
      expect(s.byId.get(s.record.id)!.rooms).toBeUndefined()
    })

    it('an entry whose expiresAt is exactly now is not live either', async () => {
      const s = setup({ vta: { entry: { expiresAt: at(FIXTURE_NOW) } } })
      expect(await s.add()).toEqual({ ok: false, code: 'entryExpired' })
      expect(s.vta.writes).toHaveLength(0)
    })

    it.each([
      ['a future expiresAt', { expiresAt: at(FIXTURE_NOW + 60_000) }],
      ['no expiresAt', {}],
    ])('control: an entry with %s is added, written once and offered', async (_label, entry) => {
      const s = setup({ vta: { entry } })
      expect(await s.add()).toEqual({ ok: true, offer: 'sent' })
      expect(s.vta.writes).toHaveLength(1)
      expect(s.chat.offers).toHaveLength(1)
    })

    it('an entry read back past its expiry after the write is notApplied: no room recorded, no offer', async () => {
      const s = setup({ vta: { tamper: (e) => ({ ...e, expiresAt: at(FIXTURE_NOW - 1000) }) } })
      expect(await s.add()).toEqual({ ok: false, code: 'notApplied' })
      expect(s.byId.get(s.record.id)!.rooms).toBeUndefined()
      expect(s.intents.size).toBe(0)
      expect(s.chat.offers).toHaveLength(0)
    })
  })

  it('a revoke that starts during the add records no room, sends nothing and is notOffered', async () => {
    const s = setup()
    s.ports.access.narrowOrWidenCapabilities = ((write) => async (change) => {
      await write(change)
      s.byId.set(s.record.id, { ...s.byId.get(s.record.id)!, state: 'revoking' })
    })(s.ports.access.narrowOrWidenCapabilities)
    expect(await s.add()).toEqual({ ok: false, code: 'notOffered' })
    expect(s.byId.get(s.record.id)!.rooms).toBeUndefined()
    expect(s.chat.offers).toHaveLength(0)
    expect(s.chat.grants).toHaveLength(0)
  })
})

describe('addAgentToRoom: Rule B, the kind read back on every add', () => {
  it.each([
    ['a kind that is not an AI agent', 'daemon'],
    ['an absent kind', null],
  ])('%s is notAiAgent: no intent, no VTA write, no grant, no offer', async (_label, kind) => {
    const s = setup({ vta: { kind } })
    expect(await s.add()).toEqual({ ok: false, code: 'notAiAgent' })
    expect(s.written).toHaveLength(0)
    expect(s.vta.writes).toHaveLength(0)
    expect(s.signed).toHaveLength(0)
    expect(s.chat.grants).toHaveLength(0)
    expect(s.chat.offers).toHaveLength(0)
  })

  it('control: an AI agent writes once', async () => {
    const s = setup()
    expect((await s.add()).ok).toBe(true)
    expect(s.vta.writes).toHaveLength(1)
  })

  it('an entry with no device registered is notAiAgent, and nothing is written or sent', async () => {
    const s = setup({ vta: { deviceId: null, kind: null } })
    expect(await s.add()).toEqual({ ok: false, code: 'notAiAgent' })
    expect(s.written).toHaveLength(0)
    expect(s.vta.writes).toHaveLength(0)
    expect(s.chat.offers).toHaveLength(0)
  })

  it('control: the same entry with its device registered as an AI agent writes once', async () => {
    const s = setup({ vta: { deviceId: DEVICE, kind: AI_AGENT_KIND } })
    expect((await s.add()).ok).toBe(true)
    expect(s.vta.writes).toHaveLength(1)
  })

  it("reads the kind after a key swap: by deviceId, from the entry's new key, and writes to that key", async () => {
    const swapped = 'did:key:z6MkSwappedKey'
    const s = setup({ vta: { subject: swapped } })
    expect((await s.add()).ok).toBe(true)
    expect(s.vta.writes[0].subject).toBe(swapped)
    // Found by the record's device: the stored key no longer names the entry.
    expect(s.vta.queries[0]).toEqual({ deviceId: DEVICE, subject: s.record.agentDid })
  })

  it('control: after the swap, a record with no deviceId cannot find the entry by its old key (notListed)', async () => {
    const s = setup({ record: { deviceId: '' }, vta: { subject: 'did:key:z6MkSwappedKey' } })
    expect(await s.add()).toEqual({ ok: false, code: 'notListed' })
  })

  it('control: after the swap, the device registered with another kind is notAiAgent', async () => {
    const s = setup({ vta: { subject: 'did:key:z6MkSwappedKey', kind: 'companion' } })
    expect(await s.add()).toEqual({ ok: false, code: 'notAiAgent' })
    expect(s.vta.writes).toHaveLength(0)
  })

  it('requireAiAgentKind is true only for the AI agent kind', () => {
    expect(requireAiAgentKind({ kind: AI_AGENT_KIND })).toBe(true)
    expect(requireAiAgentKind({ kind: 'mediator' })).toBe(false)
    expect(requireAiAgentKind({})).toBe(false)
  })

  it('a listing that does not show the entry is notListed; one that throws is unreachable', async () => {
    const s = setup()
    s.ports.access.findAgentEntries = async () => ({ complete: true, matches: [] })
    expect(await s.add()).toEqual({ ok: false, code: 'notListed' })
    s.ports.access.findAgentEntries = async () => {
      throw new Error('down')
    }
    expect(await s.add()).toEqual({ ok: false, code: 'unreachable' })
  })
})

describe('addAgentToRoom: the checks before any network call', () => {
  it('an attributed room is tierNotSupported: no VTA call, no intent, no offer', async () => {
    const s = setup()
    const listings = jest.spyOn(s.ports.access, 'findAgentEntries')
    expect(await s.add(room({ tier: 'attributed' }))).toEqual({ ok: false, code: 'tierNotSupported' })
    expect(listings).not.toHaveBeenCalled()
    expect(s.written).toHaveLength(0)
    expect(s.chat.offers).toHaveLength(0)
  })

  it('a record made through another VTA than the one asked is not offered: nothing is read or written', async () => {
    const s = setup({ record: { vtaDid: 'did:webvh:vta.example:one' } })
    s.ports.vtaDid = 'did:webvh:vta.example:two'
    const listings = jest.spyOn(s.ports.access, 'findAgentEntries')
    expect(await s.add()).toEqual({ ok: false, code: 'notOffered' })
    expect(listings).not.toHaveBeenCalled()
    expect(s.vta.writes).toHaveLength(0)
    expect(s.written).toHaveLength(0)
    expect(s.chat.offers).toHaveLength(0)
  })

  it('the same record on the VTA it was made through is added as before', async () => {
    const s = setup({ record: { vtaDid: 'did:webvh:vta.example:one' } })
    s.ports.vtaDid = 'did:webvh:vta.example:one'
    expect((await s.add()).ok).toBe(true)
    expect(s.vta.writes).toHaveLength(1)
  })

  it('control: the same agent in an open room writes once', async () => {
    const s = setup()
    expect((await s.add(room({ tier: 'open' }))).ok).toBe(true)
    expect(s.vta.writes).toHaveLength(1)
  })

  it.each([
    ['notAllowed', 'communityNo'],
    ['notStated', 'communityNotStated'],
  ] as const)('a community setting %s refuses with %s and makes no VTA call', async (setting, code) => {
    const s = setup({ setting })
    const listings = jest.spyOn(s.ports.access, 'findAgentEntries')
    expect(await s.add()).toEqual({ ok: false, code })
    expect(listings).not.toHaveBeenCalled()
    expect(s.vta.writes).toHaveLength(0)
  })

  it('control: allowed proceeds', async () => {
    const s = setup({ setting: 'allowed' })
    expect((await s.add()).ok).toBe(true)
  })

  it('a room with no community reads not stated, and the setting is not asked', async () => {
    const s = setup()
    expect(await s.add(room({ communityDid: undefined }))).toEqual({ ok: false, code: 'communityNotStated' })
    expect(s.settingCalls).toHaveLength(0)
  })

  // Alberto (283.11): "Allow it for the room's curator". Where the community has not said, a room's admin or curator
  // (`curates`, from the room's verbs) may add their agent; a community that says no, a plain member, and a room with
  // no community are as before.
  describe("the room's curator or admin, where the community has not said", () => {
    it('notStated, as a curator or admin: the add goes through', async () => {
      const s = setup({ setting: 'notStated' })
      expect((await s.add(room({ curates: true }))).ok).toBe(true)
      expect(s.vta.writes).toHaveLength(1)
    })

    it('CONTROL: notStated, as a plain member: still refused, with no VTA call', async () => {
      const s = setup({ setting: 'notStated' })
      expect(await s.add(room())).toEqual({ ok: false, code: 'communityNotStated' })
      expect(s.vta.writes).toHaveLength(0)
    })

    it('CONTROL: notAllowed, even as a curator or admin: refused', async () => {
      const s = setup({ setting: 'notAllowed' })
      expect(await s.add(room({ curates: true }))).toEqual({ ok: false, code: 'communityNo' })
      expect(s.vta.writes).toHaveLength(0)
    })

    it('CONTROL: a room with no community, even as a curator or admin: refused, the setting not asked', async () => {
      const s = setup()
      expect(await s.add(room({ communityDid: undefined, curates: true }))).toEqual({
        ok: false,
        code: 'communityNotStated',
      })
      expect(s.settingCalls).toHaveLength(0)
    })
  })

  describe('one persona per agent (ruling 4/B9 interim): a second persona is refused, never replaces the key', () => {
    const OTHER = 'did:webvh:persona.example:other'
    const OTHER_CONTEXT = 'persona-ctx-other'
    const otherRoom = {
      roomId: 'room-chess',
      hostDid: 'did:web:host.example',
      name: 'Chess',
      tier: 'open' as const,
      addedAt: new Date(FIXTURE_NOW).toISOString(),
      personaDid: OTHER,
      personaContext: OTHER_CONTEXT,
    }
    const nothingDone = (s: ReturnType<typeof setup>) => {
      expect(s.written).toHaveLength(0)
      expect(s.vta.writes).toHaveLength(0)
      expect(s.signed).toHaveLength(0)
      expect(s.chat.offers).toHaveLength(0)
      expect(s.intents.size).toBe(0)
    }

    it('an add acting as a persona other than ownerPersonaDid is otherPersona: no intent, write, grant or offer', async () => {
      // Its context is known, so only the persona rule refuses it.
      const s = setup()
      s.ports.personaContextOf = async (did) => (did === OTHER ? OTHER_CONTEXT : PERSONA_CONTEXT)
      expect(await s.add(room(), OTHER)).toEqual({ ok: false, code: 'otherPersona' })
      nothingDone(s)
      expect(s.vta.queries).toHaveLength(0)
      // Asked again, the answer is the same: a refusal, not a retry.
      expect(await s.add(room(), OTHER)).toEqual({ ok: false, code: 'otherPersona' })
      nothingDone(s)
    })

    it('a record already in a room under another persona is otherPersona, its keys never rewritten', async () => {
      // The entry shows that room's access with keys not yet listed, so only the record's room row refuses the add:
      // without it, the add would pass every other check and list this persona's key over the other persona's room.
      const s = setup({
        record: { rooms: [otherRoom], contexts: [...agentRecord().contexts, OTHER_CONTEXT] },
        vta: {
          entry: {
            act: { stated: 'contexts', contexts: [EDU, HEALTH, OTHER_CONTEXT] },
            capabilityScope: { stated: 'listed', capabilities: ['memory-read', 'memory-write', ROOM_PRESENT] },
            keys: { scope: 'none' },
          },
        },
      })
      expect(await s.add()).toEqual({ ok: false, code: 'otherPersona' })
      nothingDone(s)
      expect(s.vta.current().keys).toEqual({ scope: 'none' })
    })

    it('an entry whose keys list another key is otherPersona, with nothing written (the wholesale keys write)', async () => {
      const s = setup({ vta: { entry: { keys: { scope: 'listed', keys: [`${OTHER}#key-0`] } } } })
      expect(await s.add()).toEqual({ ok: false, code: 'otherPersona' })
      nothingDone(s)
      expect(s.vta.current().keys).toEqual({ scope: 'listed', keys: [`${OTHER}#key-0`] })
    })

    it('control: the same agent, under ownerPersonaDid, with a room of that persona or its key listed, is added', async () => {
      const ownRoom = { ...otherRoom, personaDid: PERSONA, personaContext: PERSONA_CONTEXT }
      const listed = setup({
        record: { rooms: [ownRoom], contexts: [...agentRecord().contexts, PERSONA_CONTEXT] },
        vta: {
          entry: {
            act: { stated: 'contexts', contexts: [EDU, HEALTH, PERSONA_CONTEXT] },
            capabilityScope: { stated: 'listed', capabilities: ['memory-read', 'memory-write', ROOM_PRESENT] },
            keys: { scope: 'listed', keys: [PERSONA_KEY] },
          },
        },
      })
      expect(await listed.add()).toEqual({ ok: true, offer: 'sent' })
      expect(listed.vta.writes).toHaveLength(0)
      const first = setup()
      expect(await first.add()).toEqual({ ok: true, offer: 'sent' })
      expect(first.vta.writes[0].keys).toEqual([PERSONA_KEY])
    })

    it('a persona whose context the phone does not know is noPersonaContext, not otherPersona; nothing written', async () => {
      const s = setup()
      s.ports.personaContextOf = async () => undefined
      expect(await s.add()).toEqual({ ok: false, code: 'noPersonaContext' })
      nothingDone(s)
    })
  })

  it('refuses another persona, an agent already in the room, a record not active, and none', async () => {
    const s = setup()
    expect(await s.add(room(), 'did:webvh:persona.example:other')).toEqual({ ok: false, code: 'otherPersona' })
    expect((await s.add()).ok).toBe(true)
    expect(await s.add()).toEqual({ ok: false, code: 'alreadyInRoom' })
    const revoking = setup({ record: { state: 'revoking' } })
    expect(await revoking.add()).toEqual({ ok: false, code: 'notOffered' })
    expect(await addAgentToRoom(s.ports, { agentId: 'nobody', room: room(), actingAs: PERSONA })).toEqual({
      ok: false,
      code: 'noRecord',
    })
  })
})

describe('addAgentToRoom: the first grant and the offer (steps 6 and 7)', () => {
  it("the first room's grant names room-present, is stored, then sent", async () => {
    const s = setup()
    expect((await s.add()).ok).toBe(true)
    expect(grantScopeOf(s.byId.get(s.record.id)!.vdcGrant)).toContain(AGENT_VDC_SCOPE.roomPresent)
    expect(s.chat.grants).toEqual([s.record.id])
  })

  it('a grant the chat refuses is spent there, not vdc: the add is added', async () => {
    const s = setup()
    s.ports.control.sendVdcGrant = async () => ({ result: 'refused', code: 'e.p.x', envelopeId: 'e' })
    expect(await s.add()).toEqual({ ok: true, offer: 'sent' })
    expect(grantScopeOf(s.byId.get(s.record.id)!.vdcGrant)).toContain(AGENT_VDC_SCOPE.roomPresent)
  })

  it('a grant that cannot be issued is vdc, with the room kept and still offered', async () => {
    const s = setup({ signFails: true })
    expect(await s.add()).toEqual({ ok: false, code: 'vdc' })
    expect(s.byId.get(s.record.id)!.rooms).toHaveLength(1)
    expect(s.chat.offers).toHaveLength(1)
  })

  it.each([
    ['marked changed', { keyChanged: true }],
    ['under another key than its first', { agentDid: 'did:key:z6MkRotatedKey' }],
  ])(
    'under a key its pairing did not confirm (%s): not offered, and nothing changes on the VTA or in the record',
    async (_what, over) => {
      const s = setup({ record: over })
      const before = s.byId.get(s.record.id)
      expect(await s.add()).toEqual({ ok: false, code: 'notOffered' })
      expect(s.vta.writes).toEqual([])
      expect(s.written).toEqual([])
      expect(s.byId.get(s.record.id)).toEqual(before)
      expect(s.chat.grants).toEqual([])
      expect(s.chat.offers).toEqual([])
    }
  )

  it('the offer carries the room, its host and tier, the handle and the memories', async () => {
    const s = setup()
    await s.add()
    expect(s.chat.offers[0]).toEqual({
      id: s.record.id,
      offer: {
        roomId: 'room-book-club',
        hostDid: 'did:web:host.example',
        tier: 'open',
        handleToMention: s.record.handle,
        contexts: [EDU, HEALTH],
      },
    })
  })

  it("room offer 1.1: a room with the community's name offers it as roomName, kept on the intent", async () => {
    const s = setup()
    await s.add(room({ name: 'Book club', nameFrom: 'community' }))
    expect(s.written[0].roomName).toBe('Book club')
    expect(s.chat.offers[0].offer).toMatchObject({ roomId: 'room-book-club', roomName: 'Book club' })
  })

  it.each([
    ["the member's own label", { name: 'My books', nameFrom: 'personal' as const }],
    ["a short form of the room's ID", { name: 'Room 3f9a…', nameFrom: 'roomId' as const }],
    ['a label of unknown origin', { name: 'Book club' }],
    ['no name', { name: undefined, nameFrom: 'community' as const }],
    ['an empty community name', { name: '', nameFrom: 'community' as const }],
  ])('CONTROL, room offer 1.1: a room with %s gives no roomName key', async (_what, label) => {
    const s = setup()
    await s.add(room(label))
    expect(s.written[0]).not.toHaveProperty('roomName')
    expect(s.chat.offers).toHaveLength(1)
    expect(s.chat.offers[0].offer).not.toHaveProperty('roomName')
  })

  it.each(NOT_DRAWABLE_ROOM_NAMES)(
    'CONTROL, room offer 1.1: a community name with %s is not a name by the mention report: no roomName key',
    async (_what, name) => {
      const s = setup()
      await s.add(room({ name, nameFrom: 'community' }))
      expect(s.written[0]).not.toHaveProperty('roomName')
      expect(s.chat.offers).toHaveLength(1)
      expect(s.chat.offers[0].offer).not.toHaveProperty('roomName')
    }
  )

  it('room offer 1.1: a community name of 200 code points is offered unchanged as roomName', async () => {
    const s = setup()
    await s.add(room({ name: LONGEST_ROOM_NAME, nameFrom: 'community' }))
    expect(s.written[0].roomName).toBe(LONGEST_ROOM_NAME)
    expect(s.chat.offers[0].offer).toMatchObject({ roomName: LONGEST_ROOM_NAME })
  })

  it('an offer not taken by the carrier is pending', async () => {
    const s = setup({ offer: () => ({ result: 'unreachable', reason: 'transport', envelopeId: 'e' }) })
    expect(await s.add()).toEqual({ ok: true, offer: 'pending' })
    expect(s.byId.get(s.record.id)!.rooms?.[0].offerRefused).toBeUndefined()
  })

  it('an offer the carrier did not send because the key changed is pending, with no refusal on the row', async () => {
    const s = setup({ offer: () => ({ result: 'keyChanged', envelopeId: 'e' }) })
    expect(await s.add()).toEqual({ ok: true, offer: 'pending' })
    expect(s.byId.get(s.record.id)!.rooms?.[0].offerRefused).toBeUndefined()
  })

  it('an agent whose key changed is not added: nothing is written on the VTA, and no grant or offer is sent', async () => {
    const s = setup({ record: { agentDid: 'did:key:z6MkNewKeyThePhoneNeverSaw', keyChanged: true } })
    expect(await s.add()).toEqual({ ok: false, code: 'notOffered' })
    expect(s.vta.writes).toHaveLength(0)
    expect(s.chat.grants).toEqual([])
    expect(s.chat.offers).toEqual([])
  })

  it('a refused offer is its own outcome, recorded on the row, and the room stays', async () => {
    const s = setup({ offer: () => ({ result: 'refused', code: 'e.p.x', envelopeId: 'e' }) })
    expect(await s.add()).toEqual({ ok: true, offer: 'refused' })
    expect(s.byId.get(s.record.id)!.rooms?.[0].offerRefused).toBe(true)
  })

  it('control: a sent offer leaves no refusal on the row', async () => {
    const s = setup()
    expect(await s.add()).toEqual({ ok: true, offer: 'sent' })
    expect(s.byId.get(s.record.id)!.rooms?.[0].offerRefused).toBeUndefined()
  })
})

describe('settleRoomAdds: the repair, run by the reconcile', () => {
  const intent: RoomAddIntent = {
    agentId: agentRecord().id,
    roomId: 'room-book-club',
    personaContext: PERSONA_CONTEXT,
    // Older than the settle's grace: an add that was cut short, not one still writing.
    at: new Date(FIXTURE_NOW - ROOM_ADD_SETTLE_AFTER_MS - 1000).toISOString(),
    room: {
      roomId: 'room-book-club',
      hostDid: 'did:web:host.example',
      communityDid: 'did:web:community.example',
      name: 'Book club',
      tier: 'open',
      personaDid: PERSONA,
      personaContext: PERSONA_CONTEXT,
    },
  }

  it('records an intent left by a crash whose entry was widened, and offers the room', async () => {
    const s = setup({
      intents: [intent],
      vta: {
        entry: {
          act: { stated: 'contexts', contexts: [EDU, HEALTH, PERSONA_CONTEXT] },
          capabilityScope: { stated: 'listed', capabilities: ['memory-read', 'memory-write', ROOM_PRESENT] },
          keys: { scope: 'listed', keys: [PERSONA_KEY] },
        },
      },
    })
    expect(await settleRoomAdds(s.ports)).toEqual({ settled: [`${intent.agentId}|room-book-club`], dropped: [] })
    expect(s.byId.get(s.record.id)!.rooms?.map((r) => r.roomId)).toEqual(['room-book-club'])
    expect(s.intents.size).toBe(0)
    expect(s.chat.offers).toHaveLength(1)
    // An intent from before 1.1 holds no roomName: the offer has none.
    expect(s.chat.offers[0].offer).not.toHaveProperty('roomName')
  })

  it('an intent of a record made through another VTA is kept: nothing is read, recorded or dropped', async () => {
    const s = setup({ record: { vtaDid: 'did:webvh:vta.example:one' }, intents: [intent] })
    s.ports.vtaDid = 'did:webvh:vta.example:two'
    const listings = jest.spyOn(s.ports.access, 'findAgentEntries')
    expect(await settleRoomAdds(s.ports)).toEqual({ settled: [], dropped: [] })
    expect(listings).not.toHaveBeenCalled()
    expect(s.intents.size).toBe(1)
    expect(s.byId.get(s.record.id)!.rooms).toBeUndefined()
    expect(s.chat.offers).toHaveLength(0)
  })

  it('the same intent on the VTA its record was made through, with a complete empty list, is dropped as before', async () => {
    const s = setup({ record: { vtaDid: 'did:webvh:vta.example:one' }, intents: [intent] })
    s.ports.vtaDid = 'did:webvh:vta.example:one'
    jest.spyOn(s.ports.access, 'findAgentEntries').mockResolvedValue({ complete: true, matches: [] })
    expect(await settleRoomAdds(s.ports)).toEqual({ settled: [], dropped: [`${intent.agentId}|room-book-club`] })
    expect(s.intents.size).toBe(0)
  })

  it("offers the intent's roomName (room-offer 1.1) when the repair records the room", async () => {
    const s = setup({
      intents: [{ ...intent, roomName: 'Book club' }],
      vta: {
        entry: {
          act: { stated: 'contexts', contexts: [EDU, HEALTH, PERSONA_CONTEXT] },
          capabilityScope: { stated: 'listed', capabilities: ['memory-read', 'memory-write', ROOM_PRESENT] },
          keys: { scope: 'listed', keys: [PERSONA_KEY] },
        },
      },
    })
    expect(await settleRoomAdds(s.ports)).toEqual({ settled: [`${intent.agentId}|room-book-club`], dropped: [] })
    expect(s.chat.offers[0].offer).toMatchObject({ roomName: 'Book club' })
  })

  it('drops an intent whose widened entry is past its own expiresAt (#1194): nothing recorded, no offer', async () => {
    const s = setup({
      intents: [intent],
      vta: {
        entry: {
          act: { stated: 'contexts', contexts: [EDU, HEALTH, PERSONA_CONTEXT] },
          capabilityScope: { stated: 'listed', capabilities: ['memory-read', 'memory-write', ROOM_PRESENT] },
          keys: { scope: 'listed', keys: [PERSONA_KEY] },
          expiresAt: new Date(FIXTURE_NOW - 1000).toISOString(),
        },
      },
    })
    expect(await settleRoomAdds(s.ports)).toEqual({ settled: [], dropped: [`${intent.agentId}|room-book-club`] })
    expect(s.byId.get(s.record.id)!.rooms).toBeUndefined()
    expect(s.intents.size).toBe(0)
    expect(s.chat.offers).toHaveLength(0)
    expect(s.chat.grants).toHaveLength(0)
    // control: the same entry with no expiry is settled (the first case in this block).
  })

  it('control: an intent whose entry lacks the context is dropped, and nothing is recorded', async () => {
    const s = setup({ intents: [intent] })
    expect(await settleRoomAdds(s.ports)).toEqual({ settled: [], dropped: [`${intent.agentId}|room-book-club`] })
    expect(s.byId.get(s.record.id)!.rooms).toBeUndefined()
    expect(s.intents.size).toBe(0)
    expect(s.chat.offers).toHaveLength(0)
  })

  it('an entry that cannot be read keeps the intent for the next run', async () => {
    const s = setup({ intents: [intent] })
    s.ports.access.findAgentEntries = async () => {
      throw new Error('down')
    }
    expect(await settleRoomAdds(s.ports)).toEqual({ settled: [], dropped: [] })
    expect(s.intents.size).toBe(1)
  })

  it('leaves alone an intent younger than the grace: its add may still be writing', async () => {
    const young = { ...intent, at: new Date(FIXTURE_NOW - 1000).toISOString() }
    const s = setup({ intents: [young] })
    expect(await settleRoomAdds(s.ports)).toEqual({ settled: [], dropped: [] })
    expect(s.intents.size).toBe(1)
    // control: the same intent past the grace is settled (dropped here: its entry lacks the context).
    s.ports.clock = () => FIXTURE_NOW + ROOM_ADD_SETTLE_AFTER_MS
    expect((await settleRoomAdds(s.ports)).dropped).toHaveLength(1)
  })

  it('one intent that throws does not stop the next', async () => {
    const other = { ...intent, agentId: 'did:key:z6MkMissing', roomId: 'room-two' }
    const s = setup({ intents: [intent, other] })
    const get = s.ports.connections.get
    s.ports.connections.get = async (id) => {
      if (id === intent.agentId) throw new Error('store')
      return get(id)
    }
    expect(await settleRoomAdds(s.ports)).toEqual({ settled: [], dropped: ['did:key:z6MkMissing|room-two'] })
    expect(s.intents.has(`${intent.agentId}|room-book-club`)).toBe(true)
  })
})

describe('after an add: Extend, the details and the re-issue', () => {
  it.each([
    ['after an add keeps', true],
    ['control: with no room, does not name', false],
  ])('Extend %s keyring.agent.room-present', async (_label, added) => {
    const s = setup()
    if (added) expect((await s.add()).ok).toBe(true)
    const listing = s.ports.access.findAgentEntries
    const actions = new AgentActions({
      clock: () => FIXTURE_NOW,
      access: {
        ...s.ports.access,
        findAgentEntries: async (q) => {
          const found = await listing(q)
          return {
            ...found,
            matches: found.matches.map((m) => ({ ...m, entry: { ...m.entry, expiresAt: extendedTo } })),
          }
        },
        narrowOrWidenCapabilities: async () => undefined,
      },
      connections: {
        ...s.ports.connections,
        list: async () => [],
        put: async () => undefined,
        upsert: async () => undefined,
        remove: async () => undefined,
        // Extend reads and updates only; the rest are never called here.
      } as unknown as ActionRecords,
      vdcSign: s.ports.vdcSign,
    })
    const extendedTo = new Date(FIXTURE_NOW + 4 * 60 * 60 * 1000).toISOString()
    expect(await actions.extend(s.record.id)).toEqual({ ok: true })
    expect(grantScopeOf(s.byId.get(s.record.id)!.vdcGrant)?.includes(AGENT_VDC_SCOPE.roomPresent)).toBe(added)
  })

  it('viewOf shows no drift after the add', async () => {
    const s = setup()
    await s.add()
    const after = s.byId.get(s.record.id)!
    const view = viewOf(after, { now: FIXTURE_NOW, names: fixtureNames, entryContexts: s.vta.current().act?.contexts })
    expect(view?.drift).toBeUndefined()
  })

  it('control: without the record update, the drift extra is the persona context', () => {
    const s = setup()
    const view = viewOf(s.record, {
      now: FIXTURE_NOW,
      names: fixtureNames,
      entryContexts: [EDU, HEALTH, PERSONA_CONTEXT],
    })
    expect(view?.drift?.extra.map((m) => m.id)).toEqual([PERSONA_CONTEXT])
  })

  it("re-issues a grant whose scope is not the record's (the vdc failure's repair)", async () => {
    // Persistent, so the new grant runs 7 days and the time rule does not re-issue it again.
    const s = setup({
      signFails: true,
      record: {
        grantType: 'persistent',
        expiresAt: undefined,
        persistentElectedAt: new Date(FIXTURE_NOW).toISOString(),
      },
    })
    expect(await s.add()).toEqual({ ok: false, code: 'vdc' })
    const stale: AgentConnection = {
      ...s.byId.get(s.record.id)!,
      vdcGrant: {
        validUntil: new Date(FIXTURE_NOW + 6 * 24 * 60 * 60 * 1000).toISOString(),
        credentialSubject: {
          id: s.record.agentDid,
          delegation: { scope: [AGENT_VDC_SCOPE.chat, AGENT_VDC_SCOPE.memory] },
        },
      },
    }
    s.byId.set(stale.id, stale)
    const { vdcSign } = signer()
    const result = await reissueDueGrants(
      { clock: () => FIXTURE_NOW, vdcSign, connections: s.ports.connections },
      [stale],
      new Map([[stale.id, LISTED_LIVE]])
    )
    expect(result.reissued).toEqual([stale.id])
    expect(grantScopeOf(s.byId.get(stale.id)!.vdcGrant)).toContain(AGENT_VDC_SCOPE.roomPresent)
    // A second run re-issues nothing: the stored grant's scope is now the record's, so the repair cannot loop.
    const again = await reissueDueGrants(
      { clock: () => FIXTURE_NOW, vdcSign, connections: s.ports.connections },
      [s.byId.get(stale.id)!],
      new Map([[stale.id, LISTED_LIVE]])
    )
    expect(again.reissued).toEqual([])
  })

  it('also re-issues after a memory binding changed the scope (the same rule, for any scope the record moved)', async () => {
    const record = agentRecord({
      memoryContexts: [],
      contexts: ['own-ctx'],
      vdcGrant: {
        validUntil: new Date(FIXTURE_NOW + 6 * 24 * 60 * 60 * 1000).toISOString(),
        credentialSubject: { delegation: { scope: [AGENT_VDC_SCOPE.chat, AGENT_VDC_SCOPE.memory] } },
      },
    })
    const { connections } = store([record])
    const result = await reissueDueGrants(
      { clock: () => FIXTURE_NOW, vdcSign: signer().vdcSign, connections },
      [record],
      new Map([[record.id, LISTED_LIVE]])
    )
    expect(result.reissued).toEqual([record.id])
  })

  it('does not re-issue a moved scope for an entry listed past its own expiresAt (#1194: listed is not live)', async () => {
    const record = agentRecord({
      memoryContexts: [],
      contexts: ['own-ctx'],
      vdcGrant: {
        validUntil: new Date(FIXTURE_NOW + 6 * 24 * 60 * 60 * 1000).toISOString(),
        credentialSubject: { delegation: { scope: [AGENT_VDC_SCOPE.chat, AGENT_VDC_SCOPE.memory] } },
      },
    })
    const { connections } = store([record])
    const { vdcSign, signed } = signer()
    const lapsed: EntryRead = {
      kind: 'listed',
      entry: { ...LISTED_ENTRY, expiresAt: new Date(FIXTURE_NOW - 1000).toISOString() },
    }
    const result = await reissueDueGrants(
      { clock: () => FIXTURE_NOW, vdcSign, connections },
      [record],
      new Map([[record.id, lapsed]])
    )
    expect(result).toEqual({ reissued: [], failed: [] })
    expect(signed).toHaveLength(0)
    // control: the same record with a live entry is re-issued (the case above).
  })

  it("control: a grant whose scope is the record's, with days left, is not re-issued", async () => {
    const record = agentRecord({
      vdcGrant: {
        validUntil: new Date(FIXTURE_NOW + 6 * 24 * 60 * 60 * 1000).toISOString(),
        credentialSubject: { delegation: { scope: [AGENT_VDC_SCOPE.chat, AGENT_VDC_SCOPE.memory] } },
      },
    })
    const { connections } = store([record])
    const result = await reissueDueGrants(
      { clock: () => FIXTURE_NOW, vdcSign: signer().vdcSign, connections },
      [record],
      new Map([[record.id, LISTED_LIVE]])
    )
    expect(result.reissued).toEqual([])
  })
})
