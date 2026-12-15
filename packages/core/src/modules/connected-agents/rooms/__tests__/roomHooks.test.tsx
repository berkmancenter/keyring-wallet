/**
 * fb-P1c's hooks (backlog 3, "The seam with eb"): `useRoomAgents` and `useAddAgentToRoom`. Each answers empty with
 * `isAgentRoomsEnabled()` false, or outside a provider; control: the switch on.
 */
import { act, renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'

import type { Room } from '../../../rooms/types'
import { setAgentConnectEnabled } from '../../agentConnectFlag'
import { setAgentRoomsEnabled } from '../../agentRoomsFlag'
import { ConnectedAgentsProvider, type ConnectedAgentsServices } from '../../ConnectedAgentsProvider'
import { agentRecord, FIXTURE_MEMORIES, FIXTURE_NOW } from '../../testing/fixtures'
import type { AgentConnection, AgentRoom } from '../../types'
import {
  addAgentToRoom,
  type AddToRoomFailure,
  type AddToRoomResult,
  type RoomAddPorts,
  type RoomAgentsPort,
} from '../addToRoom'
import type { CommunityAgentsSetting } from '../communitySetting'
import { addRoomOutcomeOf, NO_ROOM_AGENTS, roomAgentsChanged, useAddAgentToRoom, useRoomAgents } from '../hooks'

const mockRoom: { current: Room | Error } = { current: new Error('unset') }
// One service object, as the real hook memoizes it.
const mockRoomReads: string[] = []
const mockRoomsService = {
  getRoom: async (roomId: string) => {
    mockRoomReads.push(roomId)
    if (mockRoom.current instanceof Error) throw mockRoom.current
    return mockRoom.current
  },
}
/** The owner's confirmation, given. */
const yes = async () => true
jest.mock('../../../rooms/useRoomsService', () => ({ useRoomsService: () => mockRoomsService }))

const PERSONA = 'did:webvh:persona.example:ada'
const OTHER_PERSONA = 'did:webvh:persona.example:bob'
const PERSONA_CONTEXT = 'persona-ctx-ada'

const room = (overrides: Partial<Room> = {}): Room =>
  ({
    roomId: 'room-book-club',
    name: 'Book club',
    nameFrom: 'community',
    source: 'community',
    communityDid: 'did:web:community.example',
    tier: 'open',
    host: 'did:web:host.example',
    standing: 'member',
    actingAs: { did: PERSONA },
    ...overrides,
  }) as Room

const row = (overrides: Partial<AgentRoom> = {}): AgentRoom => ({
  roomId: 'room-book-club',
  hostDid: 'did:web:host.example',
  name: 'Book club',
  tier: 'open',
  addedAt: new Date(FIXTURE_NOW).toISOString(),
  personaDid: PERSONA,
  personaContext: PERSONA_CONTEXT,
  ...overrides,
})

function fakeServices(options: {
  records: AgentConnection[]
  setting?: CommunityAgentsSetting | (() => CommunityAgentsSetting)
  add?: (input: Parameters<RoomAgentsPort['add']>[0]) => Promise<AddToRoomResult>
}) {
  const added: Parameters<RoomAgentsPort['add']>[0][] = []
  const setting = options.setting ?? 'allowed'
  const rooms: RoomAgentsPort = {
    add: async (input) => {
      added.push(input)
      return options.add ? options.add(input) : { ok: true, offer: 'sent' }
    },
    communitySetting: async () => (typeof setting === 'function' ? setting() : setting),
    personaContextOf: async (did) => (did === PERSONA ? PERSONA_CONTEXT : undefined),
  }
  const services = {
    clock: () => FIXTURE_NOW,
    listConnections: async () => options.records,
    memoryNames: async () => ({ ...FIXTURE_MEMORIES, [PERSONA_CONTEXT]: 'Ada' }),
    personas: async () => [{ did: PERSONA, name: 'Ada at work' }],
    rooms,
  } as unknown as ConnectedAgentsServices
  return { services, added }
}

const wrap =
  (services: ConnectedAgentsServices) =>
  ({ children }: { children: React.ReactNode }) => (
    <ConnectedAgentsProvider services={services}>{children}</ConnectedAgentsProvider>
  )

const fresh = agentRecord({ id: 'did:key:z6MkFresh', name: 'Fresh' })
const elsewhere = agentRecord({
  id: 'did:key:z6MkElsewhere',
  name: 'Elsewhere',
  rooms: [row({ roomId: 'room-other', name: 'Other' })],
})
const here = agentRecord({ id: 'did:key:z6MkHere', name: 'Here', rooms: [row()] })
const otherPersona = agentRecord({ id: 'did:key:z6MkBobs', name: 'Bobs', ownerPersonaDid: OTHER_PERSONA })
const widenedButNoRoom = agentRecord({
  id: 'did:key:z6MkActOnly',
  name: 'Act only',
  contexts: ['keyring-memory-educat1on', PERSONA_CONTEXT],
})

beforeEach(() => {
  setAgentConnectEnabled(true)
  setAgentRoomsEnabled(true)
  mockRoom.current = room()
  mockRoomReads.length = 0
})
afterEach(() => {
  setAgentRoomsEnabled(false)
  setAgentConnectEnabled(false)
})

describe('useRoomAgents', () => {
  // What it remembers names the agent's memories: a name stored with i18next's escaping in it reads as typed.
  it("a memory name stored with i18next's escaping in it reads as typed", async () => {
    const { services: base } = fakeServices({ records: [here] })
    const services: ConnectedAgentsServices = {
      ...base,
      memoryNames: async () => ({
        ...FIXTURE_MEMORIES,
        'keyring-memory-educat1on': 'Maya&#39;s tutor&#39;s memory',
        [PERSONA_CONTEXT]: 'Ada',
      }),
    }
    const { result } = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(services) })
    // CONTROL: the plain name beside it is as it was.
    await waitFor(() =>
      expect(result.current.inRoom.map((a) => a.memoryNames)).toEqual([["Maya's tutor's memory", 'Healthcare']])
    )
  })

  it('lists the agents in this room, and the addable ones with what each widens', async () => {
    const { services } = fakeServices({ records: [fresh, elsewhere, here, otherPersona, widenedButNoRoom] })
    const { result } = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.offered).toBe(true))
    expect(result.current.setting).toBe('yes')
    expect(result.current.persona).toBe('Ada at work')
    expect(result.current.tier).toBe('open')
    expect(result.current.inRoom).toEqual([
      // owner: the persona the agent belongs to, by its name, for the row's "Belongs to <owner>" (D55).
      // ownerPersonaDid: beside it, so a view names it for the person (283.9; additive, Brendan's OK, Notes 00:54Z).
      {
        agentId: here.id,
        name: 'Here',
        memoryNames: ['Education', 'Healthcare'],
        owner: 'Ada at work',
        ownerPersonaDid: PERSONA,
        // The persona's context its add put in its VTA access, named as the add sheet's notice names it (12-05).
        roomContext: 'Ada',
      },
    ])
    expect(result.current.addable.map((a) => [a.agentId, a.widens])).toEqual([
      [fresh.id, { context: 'Ada' }],
      // control: an agent added to another room of this persona is addable, with widens null, and not in inRoom.
      [elsewhere.id, null],
      // control: act already holding the persona's context, with no room of the persona on the record: widens set.
      [widenedButNoRoom.id, { context: 'Ada' }],
    ])
  })

  it("names no room context for an agent in the room that belongs to another persona: its access holds that persona's", async () => {
    const bobsHere = agentRecord({
      id: 'did:key:z6MkBobsHere',
      name: 'Bobs here',
      ownerPersonaDid: OTHER_PERSONA,
      rooms: [row()],
    })
    const { services } = fakeServices({ records: [here, bobsHere] })
    const { result } = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.inRoom).toHaveLength(2))
    // control: the agent of the persona acted as here carries it.
    expect(result.current.inRoom.map((a) => [a.agentId, a.roomContext])).toEqual([
      [here.id, 'Ada'],
      [bobsHere.id, undefined],
    ])
  })

  it('leaves out an agent of another persona (ruling 4) and one that is not active', async () => {
    const revoked = agentRecord({ id: 'did:key:z6MkGone', state: 'revoked' })
    const { services } = fakeServices({ records: [otherPersona, revoked] })
    const { result } = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.offered).toBe(true))
    expect(result.current.addable).toEqual([])
    // 283.7: still never addable (ruling 4), but said: one active agent of one other persona, by that persona's name.
    // The revoked one is not counted. Bob's persona is not among the phone's personas here, so it has no name.
    expect(result.current.elsewhere).toEqual({ personaNames: [''], personaDids: [OTHER_PERSONA], agents: 1 })
    expect(result.current.personaDid).toBe(PERSONA)
  })

  it('says whether the owner can post here: a member with write; a removed member, or one without write, cannot', async () => {
    const canPost = async (over: Partial<Room>) => {
      // Services of its own each time: the hook draws the last answer kept for the room at once, from the same ones.
      const { services } = fakeServices({ records: [otherPersona] })
      mockRoom.current = room(over)
      const { result, unmount } = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(services) })
      await waitFor(() => expect(result.current.offered).toBe(true))
      const answer = result.current.canPost
      unmount()
      return answer
    }
    expect(await canPost({ standing: 'member', verbs: ['read', 'write'] })).toBe(true)
    expect(await canPost({ standing: 'removed', verbs: [] })).toBe(false)
    expect(await canPost({ standing: 'member', verbs: ['read'] })).toBe(false)
    // A lapsed membership may still list its old verbs: standing decides first.
    expect(await canPost({ standing: 'lapsed', verbs: ['read', 'write'] })).toBe(false)
  })

  it('names the other persona when the phone holds it, and counts each of its active agents', async () => {
    const second = agentRecord({ id: 'did:key:z6MkBobs2', name: 'Bobs 2', ownerPersonaDid: OTHER_PERSONA })
    const { services } = fakeServices({ records: [otherPersona, second] })
    const named = {
      ...services,
      personas: async () => [
        { did: PERSONA, name: 'Ada at work' },
        { did: OTHER_PERSONA, name: 'Ada at home' },
      ],
    } as unknown as ConnectedAgentsServices
    const { result } = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(named) })
    await waitFor(() => expect(result.current.offered).toBe(true))
    expect(result.current.elsewhere).toEqual({ personaNames: ['Ada at home'], personaDids: [OTHER_PERSONA], agents: 2 })
  })

  it('CONTROL: only agents of this persona (or none active elsewhere): no elsewhere at all', async () => {
    const expired = agentRecord({ id: 'did:key:z6MkOld', ownerPersonaDid: OTHER_PERSONA, state: 'revoked' })
    const { services } = fakeServices({ records: [fresh, here, expired] })
    const { result } = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.offered).toBe(true))
    expect(result.current.elsewhere).toBeUndefined()
  })

  it('in an attributed room, computes addable as in an open room', async () => {
    mockRoom.current = room({ tier: 'attributed' })
    const { services } = fakeServices({ records: [fresh] })
    const { result } = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.offered).toBe(true))
    expect(result.current.tier).toBe('attributed')
    expect(result.current.addable.map((a) => a.agentId)).toEqual([fresh.id])
  })

  it.each(['private', 'unknown'] as const)('is not offered in a %s room', async (tier) => {
    mockRoom.current = room({ tier })
    const { services } = fakeServices({ records: [fresh] })
    const { result } = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(services) })
    await waitFor(() =>
      expect(result.current).toEqual({ ...NO_ROOM_AGENTS, refresh: expect.any(Function), status: 'loaded' })
    )
  })

  it("a room with no community reads 'notStated'; a community's no reads 'no'", async () => {
    mockRoom.current = room({ communityDid: undefined })
    const { services } = fakeServices({ records: [fresh] })
    const { result } = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.offered).toBe(true))
    expect(result.current.setting).toBe('notStated')
    mockRoom.current = room()
    const no = fakeServices({ records: [fresh], setting: 'notAllowed' })
    const second = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(no.services) })
    await waitFor(() => expect(second.result.current.setting).toBe('no'))
  })

  it('marks an in-room row whose offer was refused', async () => {
    const refused = agentRecord({ id: 'did:key:z6MkRefused', name: 'Refused', rooms: [row({ offerRefused: true })] })
    const { services } = fakeServices({ records: [refused] })
    const { result } = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.inRoom).toHaveLength(1))
    expect(result.current.inRoom[0].offerRefused).toBe(true)
  })

  it('answers nothing with the P1 switch off', async () => {
    setAgentRoomsEnabled(false)
    const { services } = fakeServices({ records: [fresh, here] })
    const { result } = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(services) })
    await new Promise((r) => setTimeout(r, 10))
    expect(result.current.offered).toBe(false)
    expect(result.current.inRoom).toEqual([])
    expect(result.current.addable).toEqual([])
  })

  it('answers nothing at once when the switch goes off after a load; control: before, it answered', async () => {
    const { services } = fakeServices({ records: [fresh] })
    const { result, rerender } = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.offered).toBe(true))
    setAgentRoomsEnabled(false)
    rerender({})
    expect(result.current.offered).toBe(false)
    expect(result.current.addable).toEqual([])
  })

  it('answers nothing outside a provider', async () => {
    const { result } = renderHook(() => useRoomAgents('room-book-club'))
    await new Promise((r) => setTimeout(r, 10))
    expect(result.current.offered).toBe(false)
  })
})

// Room info's wait (12-06): the section was absent until the answer came, and a read that failed looked like no agents.
describe('useRoomAgents: its status, the answer kept per room, and the room the caller holds', () => {
  /** A promise and its settle functions, so a test can see what the hook answers before a read comes back. */
  const deferred = <T,>() => {
    let resolve!: (value: T) => void
    let reject!: (error: unknown) => void
    const promise = new Promise<T>((res, rej) => {
      resolve = res
      reject = rej
    })
    return { promise, resolve, reject }
  }

  it("is 'loading' until its first answer, then 'loaded' with the agents", async () => {
    const records = deferred<AgentConnection[]>()
    const { services: base } = fakeServices({ records: [] })
    const services = { ...base, listConnections: () => records.promise } as ConnectedAgentsServices
    const { result } = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(services) })
    expect(result.current.status).toBe('loading')
    expect(result.current.offered).toBe(false)
    await act(async () => records.resolve([here]))
    await waitFor(() => expect(result.current.status).toBe('loaded'))
    expect(result.current.inRoom.map((a) => a.agentId)).toEqual([here.id])
  })

  it("CONTROL: an empty answer is 'loaded', not 'failed'", async () => {
    const { services } = fakeServices({ records: [] })
    const { result } = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.status).toBe('loaded'))
    expect(result.current.offered).toBe(true)
    expect(result.current.inRoom).toEqual([])
    expect(result.current.addable).toEqual([])
  })

  it("a read that fails is 'failed' with nothing in it; refresh reads again", async () => {
    const { services: base } = fakeServices({ records: [here] })
    let fail = true
    const services = {
      ...base,
      listConnections: async () => {
        if (fail) throw new Error('store not readable')
        return [here]
      },
    } as ConnectedAgentsServices
    const { result } = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.status).toBe('failed'))
    expect(result.current.offered).toBe(false)
    fail = false
    await act(() => result.current.refresh())
    expect(result.current.status).toBe('loaded')
    expect(result.current.inRoom.map((a) => a.agentId)).toEqual([here.id])
  })

  it('a read that fails after an answer keeps the answer', async () => {
    const { services: base } = fakeServices({ records: [here] })
    let fail = false
    const services = {
      ...base,
      listConnections: async () => {
        if (fail) throw new Error('store not readable')
        return [here]
      },
    } as ConnectedAgentsServices
    const { result } = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.status).toBe('loaded'))
    fail = true
    await act(() => result.current.refresh())
    expect(result.current.status).toBe('loaded')
    expect(result.current.inRoom.map((a) => a.agentId)).toEqual([here.id])
  })

  it('opened again, it answers the last answer for the room at once, and reads again behind it', async () => {
    const { services: base } = fakeServices({ records: [here] })
    const reads: ReturnType<typeof deferred<AgentConnection[]>>[] = []
    const services = {
      ...base,
      listConnections: () => {
        const read = deferred<AgentConnection[]>()
        reads.push(read)
        return read.promise
      },
    } as ConnectedAgentsServices
    const first = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(services) })
    await waitFor(() => expect(reads).toHaveLength(1))
    await act(async () => reads[0].resolve([here]))
    await waitFor(() => expect(first.result.current.status).toBe('loaded'))
    first.unmount()

    const again = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(services) })
    // Before the new read comes back: the last answer, not the wait.
    expect(again.result.current.status).toBe('loaded')
    expect(again.result.current.inRoom.map((a) => a.agentId)).toEqual([here.id])
    await waitFor(() => expect(reads).toHaveLength(2))
    // The read behind it lands: an agent added elsewhere since shows.
    await act(async () => reads[1].resolve([here, fresh]))
    await waitFor(() => expect(again.result.current.addable.map((a) => a.agentId)).toEqual([fresh.id]))

    // CONTROL: another room has no answer kept, so it waits.
    const other = renderHook(() => useRoomAgents('room-other'), { wrapper: wrap(services) })
    expect(other.result.current.status).toBe('loading')
    other.unmount()
    again.unmount()
  })

  it('an add ends the kept answers: opened again after one, the room waits for its read', async () => {
    const records = { current: Promise.resolve([here]) as Promise<AgentConnection[]> }
    const { services: base } = fakeServices({ records: [here] })
    const services = { ...base, listConnections: () => records.current } as ConnectedAgentsServices
    const first = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(services) })
    await waitFor(() => expect(first.result.current.status).toBe('loaded'))
    first.unmount()
    roomAgentsChanged()
    records.current = new Promise(() => undefined)
    const again = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(services) })
    expect(again.result.current.status).toBe('loading')
    again.unmount()
  })

  it('given the room the caller holds, it does not ask the rooms service for it (no listing of every room)', async () => {
    const { services } = fakeServices({ records: [here] })
    const { result } = renderHook(() => useRoomAgents('room-book-club', room()), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.status).toBe('loaded'))
    expect(result.current.inRoom.map((a) => a.agentId)).toEqual([here.id])
    expect(mockRoomReads).toEqual([])
    // CONTROL: without it, the room is asked for.
    const { services: again } = fakeServices({ records: [here] })
    const asked = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(again) })
    await waitFor(() => expect(asked.result.current.status).toBe('loaded'))
    expect(mockRoomReads).toEqual(['room-book-club'])
  })

  it('given a room no agent can be in, it answers nothing at once, with no wait drawn', async () => {
    const { services } = fakeServices({ records: [here] })
    const { result } = renderHook(() => useRoomAgents('room-book-club', room({ tier: 'unknown' })), {
      wrapper: wrap(services),
    })
    expect(result.current.status).toBe('loaded')
    expect(result.current.offered).toBe(false)
    // CONTROL: an open room held waits for its read.
    const { services: again } = fakeServices({ records: [here] })
    const open = renderHook(() => useRoomAgents('room-book-club', room()), { wrapper: wrap(again) })
    expect(open.result.current.status).toBe('loading')
    await waitFor(() => expect(open.result.current.status).toBe('loaded'))
  })
})

describe('useAddAgentToRoom', () => {
  it('adds with the room read at the press and the persona the owner acts as there', async () => {
    const { services, added } = fakeServices({ records: [fresh] })
    const { result } = renderHook(() => useAddAgentToRoom('room-book-club'), { wrapper: wrap(services) })
    expect(await result.current.add(fresh.id, yes)).toBe('added')
    expect(added).toEqual([
      {
        agentId: fresh.id,
        room: {
          roomId: 'room-book-club',
          tier: 'open',
          host: 'did:web:host.example',
          communityDid: 'did:web:community.example',
          name: 'Book club',
          // Which label `name` is: only a community label is offered to the agent as roomName (room-offer 1.1).
          nameFrom: 'community',
        },
        actingAs: PERSONA,
      },
    ])
  })

  it("re-reads the setting at the call: changed between the list and the press, it is 'settingNo'", async () => {
    let setting: CommunityAgentsSetting = 'allowed'
    // The real add, over ports whose community setting is read at the call; it refuses before any network call.
    const realAdd = (input: Parameters<RoomAgentsPort['add']>[0]) =>
      addAgentToRoom(
        {
          clock: () => FIXTURE_NOW,
          connections: {
            get: async (id: string) => (id === fresh.id ? fresh : undefined),
            update: async () => undefined,
          },
          communitySetting: async () => setting,
          personaContextOf: async () => PERSONA_CONTEXT,
        } as unknown as RoomAddPorts,
        input
      )
    const { services } = fakeServices({ records: [fresh], setting: () => setting, add: realAdd })
    const list = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(services) })
    await waitFor(() => expect(list.result.current.setting).toBe('yes'))
    setting = 'notAllowed'
    const { result } = renderHook(() => useAddAgentToRoom('room-book-club'), { wrapper: wrap(services) })
    expect(await result.current.add(fresh.id, yes)).toBe('settingNo')
  })

  it("is 'notAddable' with the switch off, and asks nothing", async () => {
    setAgentRoomsEnabled(false)
    const { services, added } = fakeServices({ records: [fresh] })
    const { result } = renderHook(() => useAddAgentToRoom('room-book-club'), { wrapper: wrap(services) })
    expect(await result.current.add(fresh.id, yes)).toBe('notAddable')
    expect(added).toHaveLength(0)
  })

  it("is 'unreachable' when the add throws, never a rejected promise", async () => {
    const { services } = fakeServices({
      records: [fresh],
      add: async () => {
        throw new Error('store')
      },
    })
    const { result } = renderHook(() => useAddAgentToRoom('room-book-club'), { wrapper: wrap(services) })
    expect(await result.current.add(fresh.id, yes)).toBe('unreachable')
  })

  // The owner confirms on the phone before anything else: the confirmation is the first thing asked, and without it
  // nothing is read, written or sent.
  describe("the owner's confirmation", () => {
    /** The real add, over ports that record every call: the record's read, its write, the setting, the context. */
    const recordingAdd = () => {
      const calls: string[] = []
      const ports = {
        clock: () => FIXTURE_NOW,
        connections: {
          get: async (id: string) => {
            calls.push('record read')
            return id === fresh.id ? fresh : undefined
          },
          update: async () => {
            calls.push('record written')
            return undefined
          },
        },
        communitySetting: async () => {
          calls.push('setting read')
          return 'notAllowed' as CommunityAgentsSetting
        },
        personaContextOf: async () => {
          calls.push('context read')
          return PERSONA_CONTEXT
        },
      } as unknown as RoomAddPorts
      return { calls, add: (input: Parameters<RoomAgentsPort['add']>[0]) => addAgentToRoom(ports, input) }
    }

    it('is asked first: before the room is read again and before the add', async () => {
      const order: string[] = []
      const { services } = fakeServices({
        records: [fresh],
        add: async () => {
          order.push(`add, after ${mockRoomReads.length} room read(s)`)
          return { ok: true, offer: 'sent' }
        },
      })
      const { result } = renderHook(() => useAddAgentToRoom('room-book-club'), { wrapper: wrap(services) })
      const confirm = jest.fn(async () => {
        order.push(`confirm, after ${mockRoomReads.length} room read(s)`)
        return true
      })
      expect(await result.current.add(fresh.id, confirm)).toBe('added')
      expect(order).toEqual(['confirm, after 0 room read(s)', 'add, after 1 room read(s)'])
      expect(confirm).toHaveBeenCalledTimes(1)
    })

    it.each([
      ['declined', async () => false],
      ['an answer that is not true', async () => 'yes' as unknown as boolean],
      ['an answer that is an object', async () => ({ ok: true }) as unknown as boolean],
      ['no answer', async () => undefined as unknown as boolean],
      // No confirmation given at all (a caller that left it out): there is no default that confirms.
      ['no confirmation given', undefined as unknown as () => Promise<boolean>],
      [
        'a confirmation that throws',
        async () => {
          throw new Error('keychain')
        },
      ],
    ])("%s: 'notConfirmed', and nothing is read, written or sent", async (_name, confirm) => {
      const real = recordingAdd()
      const { services, added } = fakeServices({ records: [fresh], add: real.add })
      const { result } = renderHook(() => useAddAgentToRoom('room-book-club'), { wrapper: wrap(services) })
      expect(await result.current.add(fresh.id, confirm)).toBe('notConfirmed')
      // The add was not reached, so no record of the intent to add was written, and the room was not read again.
      expect(added).toHaveLength(0)
      expect(real.calls).toEqual([])
      expect(mockRoomReads).toEqual([])
    })

    it('CONTROL: confirmed, the same add goes on: the room is read and the add asks its ports', async () => {
      const real = recordingAdd()
      const { services, added } = fakeServices({ records: [fresh], add: real.add })
      const { result } = renderHook(() => useAddAgentToRoom('room-book-club'), { wrapper: wrap(services) })
      // The community's setting says no here, so the real add stops there: after its own reads, before any write.
      expect(await result.current.add(fresh.id, yes)).toBe('settingNo')
      expect(added).toHaveLength(1)
      expect(real.calls.length).toBeGreaterThan(0)
      expect(mockRoomReads).toEqual(['room-book-club'])
    })

    it('with the switch off nothing is asked: there is no add to confirm', async () => {
      setAgentRoomsEnabled(false)
      const { services } = fakeServices({ records: [fresh] })
      const { result } = renderHook(() => useAddAgentToRoom('room-book-club'), { wrapper: wrap(services) })
      const confirm = jest.fn(async () => true)
      expect(await result.current.add(fresh.id, confirm)).toBe('notAddable')
      expect(confirm).not.toHaveBeenCalled()
    })

    it('every add asks, also one for an agent already in another room of the persona', async () => {
      const { services, added } = fakeServices({ records: [elsewhere] })
      const { result } = renderHook(() => useAddAgentToRoom('room-book-club'), { wrapper: wrap(services) })
      const declined = jest.fn(async () => false)
      expect(await result.current.add(elsewhere.id, declined)).toBe('notConfirmed')
      expect(declined).toHaveBeenCalledTimes(1)
      expect(added).toHaveLength(0)
    })
  })

  it("is 'unreachable' when the room cannot be read", async () => {
    mockRoom.current = new Error('offline')
    const { services } = fakeServices({ records: [fresh] })
    const { result } = renderHook(() => useAddAgentToRoom('room-book-club'), { wrapper: wrap(services) })
    expect(await result.current.add(fresh.id, yes)).toBe('unreachable')
  })
})

// Review of #1467 (Brendan's side, IN-1228): the wiring, end to end through the hooks. The room's own verbs give the
// owner's role (`roomAgentsFor` sets `role`), and the add passes `curates` with the room it reads at the press.
describe("a curator and a plain member, from the room's own verbs (#1467)", () => {
  it("a curator: the room's agents carry role curator, and the add passes curates: true", async () => {
    mockRoom.current = room({ verbs: ['read', 'write', 'curate'] })
    const { services, added } = fakeServices({ records: [fresh], setting: 'notStated' })
    const agents = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(services) })
    await waitFor(() => expect(agents.result.current.offered).toBe(true))
    expect(agents.result.current.role).toBe('curator')
    const { result } = renderHook(() => useAddAgentToRoom('room-book-club'), { wrapper: wrap(services) })
    expect(await result.current.add(fresh.id, yes)).toBe('added')
    expect(added.map((input) => input.room.curates)).toEqual([true])
  })

  it('CONTROL: a plain member: no role, and the add passes no curates key at all', async () => {
    mockRoom.current = room({ verbs: ['read', 'write'] })
    const { services, added } = fakeServices({ records: [fresh], setting: 'notStated' })
    const agents = renderHook(() => useRoomAgents('room-book-club'), { wrapper: wrap(services) })
    await waitFor(() => expect(agents.result.current.offered).toBe(true))
    expect(agents.result.current).not.toHaveProperty('role')
    const { result } = renderHook(() => useAddAgentToRoom('room-book-club'), { wrapper: wrap(services) })
    await result.current.add(fresh.id, yes)
    expect(added).toHaveLength(1)
    expect(added[0].room).not.toHaveProperty('curates')
  })
})

describe("addRoomOutcomeOf: fb-P1c's mapping, one case per row", () => {
  const failures: [AddToRoomFailure, string][] = [
    ['vdc', 'added'],
    ['refused', 'refused'],
    ['unreachable', 'unreachable'],
    ['notApplied', 'accessChanged'],
    ['notListed', 'accessChanged'],
    ['communityNo', 'settingNo'],
    ['communityNotStated', 'settingNotStated'],
    ['noRecord', 'notAddable'],
    ['notOffered', 'notAddable'],
    ['alreadyInRoom', 'notAddable'],
    ['tierNotSupported', 'notAddable'],
    ['otherPersona', 'notAddable'],
    ['noPersonaContext', 'notAddable'],
    ['notAiAgent', 'notAddable'],
    ['entryExpired', 'notAddable'],
  ]
  it.each(failures)('%s is %s', (code, outcome) => {
    expect(addRoomOutcomeOf({ ok: false, code })).toBe(outcome)
  })

  it("an offer sent or pending is 'added'; a refused offer is its own outcome, never a retry", () => {
    expect(addRoomOutcomeOf({ ok: true, offer: 'sent' })).toBe('added')
    expect(addRoomOutcomeOf({ ok: true, offer: 'pending' })).toBe('added')
    // control: the refused offer is not 'added' and not 'unreachable' (which the view would offer again).
    expect(addRoomOutcomeOf({ ok: true, offer: 'refused' })).toBe('offerRefused')
  })
})
