import {
  AgentRoomsService,
  KEPT_RETRY_FLOOR_MS,
  offerIdOf,
  type RoomsBackend,
  type RoomsCommunity,
} from '../real/agentRoomsService'
import { KEYS_ACT_TYPES, OFFERS_LIST_TYPES, ROOMS_TASK } from '../real/wire'
import { PREVIEW_TOKEN_TTL_MS, RoomsPreviewExpired, RoomsRefused, RoomsUnavailable } from '../types'
import { logRef } from '../roomsLogWords'
import { ACCEPT_FROM_PREVIEW_MAX_AGE_MS, ROOMS_ACCEPT_FROM_PREVIEW } from '../acceptFromPreviewSwitch'

const COMMUNITY: RoomsCommunity = { did: 'did:webvh:community:a', personaDid: 'did:key:persona-a' }
const OPEN_ROOM = 'did:webvh:room:open1'
const SEALED_ROOM = 'did:webvh:room:sealed1'
const JOINED_ROOM = 'did:webvh:room:joined1'

/** A refusal as both legs throw it (`VtiRefusal`): the framework's code, and the task's own in `details`. */
class FakeRefusal extends Error {
  public constructor(
    public readonly code: string,
    public readonly details?: unknown
  ) {
    super(`refused: ${code}`)
    this.name = 'VtiRefusal'
  }
}
const taskRefusal = (local: string) => new FakeRefusal('taskFailed', { code: `vtc/rooms/offers/accept:${local}` })

const credentials = (room: string) => ({
  invitation: `{"id":"urn:inv:${room}"}`,
  membership: `{"id":"urn:vmc:${room}","credentialSubject":{"id":"did:key:persona-a"}}`,
  authority: `{"id":"urn:vac:${room}","credentialSubject":{"id":"did:key:persona-a"}}`,
})

const offer = (
  roomId: string,
  visibility: string,
  state: 'open' | 'accepted',
  extra: Record<string, unknown> = {}
) => ({
  roomId,
  host: COMMUNITY.did,
  label: `Room ${roomId.slice(-7)}`,
  visibility,
  actions: ['read', 'write'],
  validUntil: '2026-12-01T00:00:00Z',
  offeredAt: '2026-10-26T00:00:00Z',
  state,
  credentials: credentials(roomId),
  ...extra,
})

const ALL_SERVED = [
  ROOMS_TASK.keysList02,
  ROOMS_TASK.keysKeyPackage,
  ROOMS_TASK.keysWelcome,
  ROOMS_TASK.keysBackfill,
  ROOMS_TASK.vaultReceive,
  ROOMS_TASK.vaultQuery,
  ROOMS_TASK.vaultGet02,
  ROOMS_TASK.keysAct06,
]

interface Setup {
  offers?: Record<string, unknown>[]
  renewals?: Record<string, unknown>[]
  held?: string[]
  served?: string[]
  hidden?: string[]
  accept?: (payload: Record<string, unknown>) => unknown
  welcome?: () => unknown
  /** The `vtc/rooms/offers/list` versions the community serves: all three unless given. */
  lists?: string[]
}

/**
 * A community's answer to `vtc/rooms/offers/list` at `type`, as the spec shapes it: 0.4's renewals name the instant
 * `renewsAt` (vtc/_shared/0.4 `Renewal`), 0.3's `renews` (0.1), and 0.2 carries no renewals.
 */
const listAnswer = (type: string, offers: Record<string, unknown>[], renewals?: Record<string, unknown>[]) => {
  if (type === ROOMS_TASK.offersList02) return { items: offers }
  if (type === ROOMS_TASK.offersList03) return { items: offers, renewals }
  return {
    items: offers,
    renewals: renewals?.map(({ renews, ...rest }) => ({ ...rest, renewsAt: renews })),
  }
}

function setup(o: Setup = {}) {
  const calls: string[] = []
  const hidden = [...(o.hidden ?? [])]
  const agentTask = jest.fn(async (type: string, payload: Record<string, unknown>): Promise<unknown> => {
    calls.push(type)
    switch (type) {
      case ROOMS_TASK.keysList02:
        return {
          rooms: (o.held ?? []).map((roomId) => ({
            roomId,
            epoch: 1,
            earliestReadableEpoch: 1,
            member: COMMUNITY.personaDid,
          })),
        }
      case ROOMS_TASK.vaultReceive:
        return { id: 'stored', types: [], status: 'valid' }
      case ROOMS_TASK.vaultQuery:
        return { credentials: [{ id: `held-${String(payload.type)}`, types: [], status: 'valid' }] }
      case ROOMS_TASK.vaultGet02:
      case ROOMS_TASK.vaultGet01:
        return { credential: { credentialSubject: { id: COMMUNITY.personaDid } } }
      case ROOMS_TASK.keysKeyPackage:
        return { keyPackage: 'kp-abc', expiresAt: '2026-11-01T00:00:00Z', alreadyMinted: false }
      case ROOMS_TASK.keysWelcome:
        return o.welcome ? o.welcome() : { epoch: 2 }
      case ROOMS_TASK.keysBackfill:
        return { roomId: payload.roomId, earliestReadableEpoch: 1 }
      case ROOMS_TASK.keysAct06: {
        // The agent completes the request as the member: issuer and proof added, nothing else changed.
        const document = payload.document as Record<string, unknown>
        return { principal: COMMUNITY.personaDid, document: { ...document, proof: { type: 'DataIntegrityProof' } } }
      }
      default:
        throw new Error(`unexpected agent task ${type}`)
    }
  })
  const answer = (type: string, payload: Record<string, unknown>): unknown => {
    if ((OFFERS_LIST_TYPES as readonly string[]).includes(type)) {
      const lists: readonly string[] = o.lists ?? OFFERS_LIST_TYPES
      if (!lists.includes(type)) throw new FakeRefusal('unsupportedVersion')
      return listAnswer(type, o.offers ?? [], o.renewals)
    }
    if (type === ROOMS_TASK.offersAccept) {
      if (o.accept) return o.accept(payload)
      return { roomId: payload.roomId, state: 'admitted', epoch: 1, welcome: 'welcome-bytes' }
    }
    throw new Error(`unexpected community task ${type}`)
  }
  const communityTask = jest.fn(
    async (_did: string, type: string, payload: Record<string, unknown>): Promise<unknown> => {
      calls.push(type)
      return answer(type, payload)
    }
  )
  const sendCompleted = jest.fn(
    async (_did: string, _recipient: string, document: Record<string, unknown>): Promise<unknown> => {
      calls.push(String(document.type))
      return answer(String(document.type), document.payload as Record<string, unknown>)
    }
  )
  let ids = 0
  const sleeps: number[] = []
  let clock = 1_000_000
  const b: RoomsBackend = {
    agentLinked: () => true,
    agentServedTypes: async () => o.served ?? ALL_SERVED,
    agentTask,
    communities: async () => [COMMUNITY],
    communityTask,
    sendCompleted,
    newId: () => `id-${++ids}`,
    leaveCommunity: jest.fn(async () => undefined),
    decodeBase64Url: (s) => Buffer.from(s, 'base64url').toString('utf8'),
    encodeBase64Url: (text) => Buffer.from(text, 'utf8').toString('base64url'),
    hiddenOffers: async () => [...hidden],
    hideOffer: jest.fn(async (offerId: string) => {
      hidden.push(offerId)
    }),
    warn: jest.fn(),
  }
  const service = new AgentRoomsService(b, undefined, {
    now: () => clock,
    sleep: async (ms) => {
      sleeps.push(ms)
    },
  })
  return {
    service,
    b,
    agentTask,
    communityTask,
    sendCompleted,
    calls,
    sleeps,
    advance: (ms: number) => {
      clock += ms
    },
  }
}

/** How an accept's agent steps are asked: as the person's own action, which may go ahead of the agent's queue. */
const PERSON = { personStarted: true }

const sent = (mock: jest.Mock, type: string) => mock.mock.calls.filter((c) => c.includes(type))
/** The documents the phone delivered as the agent completed them, of one type. */
const delivered = (mock: jest.Mock, type: string): Record<string, unknown>[] =>
  mock.mock.calls.map((c) => c[2] as Record<string, unknown>).filter((d) => d.type === type)

describe('AgentRoomsService offers', () => {
  it('lists what the member can act on, read from the community as the persona', async () => {
    const { service, communityTask } = setup({
      offers: [
        offer(OPEN_ROOM, 'open', 'open', { description: 'Seeds <b>and</b> soil' }),
        offer(SEALED_ROOM, 'attributed', 'accepted'), // accepted elsewhere, not joined: accepting again finishes it
        offer(JOINED_ROOM, 'attributed', 'accepted'), // joined: nothing to do
        offer('did:webvh:room:open2', 'open', 'accepted'), // an open room has no group: accepted is joined
        offer('did:webvh:room:elsewhere', 'open', 'open', { host: 'did:webvh:other' }),
        { roomId: 'did:webvh:room:broken', host: COMMUNITY.did, visibility: 'open', state: 'open' }, // no credentials
      ],
      held: [JOINED_ROOM],
    })
    const offers = await service.listOffers()

    expect(communityTask).toHaveBeenCalledWith(COMMUNITY.did, ROOMS_TASK.offersList04, {})
    expect(offers.map((x) => x.roomId)).toEqual([OPEN_ROOM, SEALED_ROOM])
    expect(offers[0]).toMatchObject({
      offerId: offerIdOf(COMMUNITY.did, OPEN_ROOM),
      communityDid: COMMUNITY.did,
      tier: 'open',
      verbs: ['read', 'write'],
      validUntil: '2026-12-01T00:00:00Z',
    })
    expect(String(offers[0].description)).toBe('Seeds <b>and</b> soil') // inert: kept as text
    expect(offers[0]).not.toHaveProperty('credentials')
    expect(sent(communityTask, ROOMS_TASK.offersAccept)).toHaveLength(0)
  })

  it('carries the community\'s name only when it has one, never a cut of its DID (276.9: "nity-a-vtc")', async () => {
    const { service, b } = setup({ offers: [offer(OPEN_ROOM, 'open', 'open')] })
    const [unnamed] = await service.listOffers()
    expect(unnamed.communityName).toBeUndefined()

    b.communities = async () => [{ ...COMMUNITY, name: 'Keyring Lab' }]
    const [named] = await service.listOffers()
    expect(String(named.communityName)).toBe('Keyring Lab')
  })

  it("leaves out an accepted sealed offer while the agent can't say which rooms it holds: never offered as new (276.9)", async () => {
    const s = setup({ offers: [offer(OPEN_ROOM, 'open', 'open'), offer(SEALED_ROOM, 'attributed', 'accepted')] })
    const answer = s.agentTask.getMockImplementation()!
    s.agentTask.mockImplementation(async (type: string, payload: Record<string, unknown>) => {
      if (type === ROOMS_TASK.keysList02) throw new Error('the agent did not answer for did:key:persona-a')
      return answer(type, payload)
    })
    expect((await s.service.listOffers()).map((x) => x.roomId)).toEqual([OPEN_ROOM])
    expect(s.b.warn).toHaveBeenCalledWith(expect.stringContaining(`whether ${SEALED_ROOM} was joined is unknown`))
    // Why the agent did not list them, by kind alone: its words named an identity (#903 review).
    expect(s.b.warn).toHaveBeenCalledWith('rooms: the agent did not list the rooms it holds: failed')
    expect((s.b.warn as jest.Mock).mock.calls.join('\n')).not.toContain('persona-a')

    // Control: the agent answers, and holds none: accepted elsewhere, not joined, so it is offered.
    s.agentTask.mockImplementation(answer)
    expect((await s.service.listOffers()).map((x) => x.roomId)).toEqual([OPEN_ROOM, SEALED_ROOM])
  })

  it('an offered room the community named none is what tells it apart, said to be that, never a cut of its ID (276.9)', async () => {
    const unnamed = 'did:webvh:QmScid123456:rooms.example:community-a-vtc'
    const { service } = setup({
      offers: [offer(unnamed, 'open', 'open', { label: undefined }), offer(OPEN_ROOM, 'open', 'open')],
    })
    const [byId, named] = await service.listOffers()
    expect(String(byId.roomName)).toBe('community-a-vtc')
    expect(byId.roomNameFrom).toBe('roomId')
    expect(String(named.roomName)).toBe(`Room ${OPEN_ROOM.slice(-7)}`)
    expect(named).not.toHaveProperty('roomNameFrom')
  })

  it('reads a community without renewals at 0.2', async () => {
    const { service, communityTask } = setup({
      offers: [offer(OPEN_ROOM, 'open', 'open')],
      lists: [ROOMS_TASK.offersList02],
    })
    expect((await service.listOffers()).map((x) => x.roomId)).toEqual([OPEN_ROOM])
    expect(communityTask.mock.calls.map((c) => c[1])).toEqual([...OFFERS_LIST_TYPES])
  })

  it('remembers a community answered at 0.2, and asks it 0.2 alone from then on', async () => {
    const { service, communityTask } = setup({
      offers: [offer(OPEN_ROOM, 'open', 'open')],
      lists: [ROOMS_TASK.offersList02],
    })
    await service.listOffers()
    await service.listOffers()
    await service.listOffers()
    // 0.4 and 0.3 refused once on the first listing, then 0.2 only: five requests for three listings, not nine.
    expect(sent(communityTask, ROOMS_TASK.offersList04)).toHaveLength(1)
    expect(sent(communityTask, ROOMS_TASK.offersList03)).toHaveLength(1)
    expect(sent(communityTask, ROOMS_TASK.offersList02)).toHaveLength(3)
  })

  it('keeps asking 0.4 of a community that serves it', async () => {
    const { service, communityTask } = setup({ offers: [offer(OPEN_ROOM, 'open', 'open')] })
    await service.listOffers()
    await service.listOffers()
    expect(sent(communityTask, ROOMS_TASK.offersList04)).toHaveLength(2)
    expect(communityTask).toHaveBeenCalledTimes(2)
  })

  it('reads a community that moved on to 0.4 alone (VTC 0.16) after it answered 0.2', async () => {
    const lists: string[] = [ROOMS_TASK.offersList02]
    const { service, communityTask } = setup({ offers: [offer(OPEN_ROOM, 'open', 'open')], lists })
    await service.listOffers()
    lists.splice(0, 1, ROOMS_TASK.offersList04)
    communityTask.mockClear()
    expect((await service.listOffers()).map((x) => x.roomId)).toEqual([OPEN_ROOM])
    expect(communityTask.mock.calls.map((c) => c[1])).toEqual([ROOMS_TASK.offersList02, ROOMS_TASK.offersList04])
  })

  it('control: any other refusal of 0.4 is passed on, not asked again at 0.3', async () => {
    const { service, communityTask } = setup()
    communityTask.mockImplementation(async () => {
      throw new FakeRefusal('taskFailed', { code: 'vtc/rooms/offers/list:notAMember' })
    })
    // Asked of the one community, so its refusal reaches the caller rather than a warning.
    await expect(service.listOffers(COMMUNITY.did)).rejects.toThrow()
    expect(communityTask.mock.calls.map((c) => c[1])).toEqual([ROOMS_TASK.offersList04])
  })

  describe('a renewal, by the version the community serves', () => {
    const renewal = {
      roomId: JOINED_ROOM,
      host: COMMUNITY.did,
      validUntil: '2027-01-01T00:00:00Z',
      renews: '2026-11-01T00:00:00Z',
      issuedAt: '2026-10-26T00:00:00Z',
      credentials: { membership: '{"id":"urn:vmc:new"}', authority: '{"id":"urn:vac:new"}' },
    }

    it.each([
      ['VTC 0.16: 0.4 only (renewsAt)', [ROOMS_TASK.offersList04], ROOMS_TASK.offersList04],
      ['VTC 0.15: 0.2 and 0.4', [ROOMS_TASK.offersList02, ROOMS_TASK.offersList04], ROOMS_TASK.offersList04],
      ['a community at 0.3 (renews)', [ROOMS_TASK.offersList02, ROOMS_TASK.offersList03], ROOMS_TASK.offersList03],
    ])('%s: is stored in place of what it renews', async (_label, lists, answered) => {
      const { service, agentTask, communityTask } = setup({ renewals: [renewal], held: [JOINED_ROOM], lists })
      await service.listOffers()
      expect(communityTask).toHaveBeenLastCalledWith(COMMUNITY.did, answered, {})
      expect(sent(agentTask, ROOMS_TASK.vaultReceive)).toHaveLength(2)
    })

    it('control: a renewal naming neither renewsAt nor renews is left, and nothing is stored', async () => {
      const unnamed: Record<string, unknown> = { ...renewal }
      delete unnamed.renews
      const { service, agentTask } = setup({
        renewals: [unnamed],
        held: [JOINED_ROOM],
        lists: [ROOMS_TASK.offersList03],
      })
      await service.listOffers()
      expect(sent(agentTask, ROOMS_TASK.vaultReceive)).toHaveLength(0)
    })
  })

  it('stores a renewal in place of what it renews, once, and never accepts it', async () => {
    const renewal = {
      roomId: JOINED_ROOM,
      host: COMMUNITY.did,
      label: 'Joined',
      visibility: 'attributed',
      actions: ['read'],
      validUntil: '2027-01-01T00:00:00Z',
      renews: '2026-11-01T00:00:00Z',
      issuedAt: '2026-10-26T00:00:00Z',
      credentials: { membership: '{"id":"urn:vmc:new"}', authority: '{"id":"urn:vac:new"}' },
    }
    const { service, agentTask, communityTask } = setup({ renewals: [renewal], held: [JOINED_ROOM] })
    await service.listOffers()
    await service.listOffers()

    expect(agentTask).toHaveBeenCalledWith(ROOMS_TASK.vaultQuery, {
      type: 'MembershipCredential',
      issuerDid: JOINED_ROOM,
    })
    expect(agentTask).toHaveBeenCalledWith(ROOMS_TASK.vaultReceive, {
      credential: { id: 'urn:vmc:new' },
      id: 'held-MembershipCredential',
    })
    expect(agentTask).toHaveBeenCalledWith(ROOMS_TASK.vaultReceive, {
      credential: { id: 'urn:vac:new' },
      id: 'held-AuthorityCredential',
    })
    expect(sent(agentTask, ROOMS_TASK.vaultReceive)).toHaveLength(2) // the second listing stored nothing again
    expect(sent(communityTask, ROOMS_TASK.offersAccept)).toHaveLength(0)
  })

  it('matches a renewal with vault/credentials/get/0.1 on an agent without 0.2, as VTAs up to 0.66 are', async () => {
    const renewal = {
      roomId: JOINED_ROOM,
      host: COMMUNITY.did,
      validUntil: '2027-01-01T00:00:00Z',
      renews: '2026-11-01T00:00:00Z',
      issuedAt: '2026-10-26T00:00:00Z',
      credentials: { membership: '{"id":"urn:vmc:new"}', authority: '{"id":"urn:vac:new"}' },
    }
    const { service, agentTask } = setup({
      renewals: [renewal],
      held: [JOINED_ROOM],
      served: [ROOMS_TASK.keysList02, ROOMS_TASK.vaultReceive, ROOMS_TASK.vaultQuery, ROOMS_TASK.vaultGet01],
    })
    await service.listOffers()
    expect(sent(agentTask, ROOMS_TASK.vaultGet01)).toHaveLength(2)
    expect(sent(agentTask, ROOMS_TASK.vaultGet02)).toHaveLength(0)
    expect(sent(agentTask, ROOMS_TASK.vaultReceive)).toHaveLength(2)
  })

  it('leaves renewals for an agent that cannot store them in place, and says so', async () => {
    const renewal = {
      roomId: JOINED_ROOM,
      host: COMMUNITY.did,
      validUntil: '2027-01-01T00:00:00Z',
      renews: '2026-11-01T00:00:00Z',
      issuedAt: '2026-10-26T00:00:00Z',
      credentials: { membership: '{}', authority: '{}' },
    }
    const { service, b, agentTask } = setup({
      renewals: [renewal],
      served: [ROOMS_TASK.keysList02, ROOMS_TASK.vaultReceive],
    })
    await service.listOffers()
    expect(sent(agentTask, ROOMS_TASK.vaultReceive)).toHaveLength(0)
    expect(b.warn).toHaveBeenCalledWith(expect.stringContaining('renewal(s) left uncollected'))
  })

  it('accepts an open room: stores the credentials, then accepts as the persona with no key package', async () => {
    const { service, calls, communityTask, agentTask } = setup({ offers: [offer(OPEN_ROOM, 'open', 'open')] })
    const preview = await service.previewOffer(offerIdOf(COMMUNITY.did, OPEN_ROOM))
    expect(preview.actingAs.did).toBe(COMMUNITY.personaDid)

    expect(await service.acceptOffer(preview.token)).toEqual({ roomId: OPEN_ROOM })
    expect(agentTask).toHaveBeenCalledWith(
      ROOMS_TASK.vaultReceive,
      { credential: JSON.parse(credentials(OPEN_ROOM).membership) },
      PERSON
    )
    expect(agentTask).toHaveBeenCalledWith(
      ROOMS_TASK.vaultReceive,
      { credential: JSON.parse(credentials(OPEN_ROOM).authority) },
      PERSON
    )
    expect(communityTask).toHaveBeenCalledWith(COMMUNITY.did, ROOMS_TASK.offersAccept, { roomId: OPEN_ROOM })
    expect(calls).not.toContain(ROOMS_TASK.keysKeyPackage)
    expect(calls).not.toContain(ROOMS_TASK.keysWelcome)
  })

  it('accepts a sealed room through the agent: key package, accept completed by the agent, Welcome, backfill', async () => {
    const { service, calls, communityTask, sendCompleted, agentTask } = setup({
      offers: [offer(SEALED_ROOM, 'attributed', 'open')],
    })
    const preview = await service.previewOffer(offerIdOf(COMMUNITY.did, SEALED_ROOM))
    await service.acceptOffer(preview.token)

    expect(agentTask).toHaveBeenCalledWith(
      ROOMS_TASK.keysKeyPackage,
      { roomId: SEALED_ROOM, invitation: credentials(SEALED_ROOM).invitation },
      PERSON
    )
    // Only the agent can vouch for its own KeyPackage, so it completes the accept; the phone sends it unchanged.
    expect(agentTask).toHaveBeenCalledWith(
      ROOMS_TASK.keysAct06,
      {
        document: expect.objectContaining({
          type: ROOMS_TASK.offersAccept,
          issuer: COMMUNITY.personaDid,
          recipient: COMMUNITY.did,
          payload: { roomId: SEALED_ROOM, keyPackage: 'kp-abc' },
        }),
      },
      PERSON
    )
    const [accept] = delivered(sendCompleted, ROOMS_TASK.offersAccept)
    expect(accept).toMatchObject({ proof: { type: 'DataIntegrityProof' } })
    expect(sendCompleted).toHaveBeenCalledWith(COMMUNITY.did, COMMUNITY.did, accept)
    expect(sent(communityTask, ROOMS_TASK.offersAccept)).toHaveLength(0)
    expect(agentTask).toHaveBeenCalledWith(
      ROOMS_TASK.keysWelcome,
      { roomId: SEALED_ROOM, welcome: 'welcome-bytes', invitation: credentials(SEALED_ROOM).invitation },
      PERSON
    )
    // Control: the backfill after joining is not waited on, so it keeps its place in the queue.
    expect(agentTask).toHaveBeenCalledWith(ROOMS_TASK.keysBackfill, { roomId: SEALED_ROOM, host: COMMUNITY.did })
    expect(agentTask.mock.calls.find((c) => c[0] === ROOMS_TASK.keysBackfill)).toHaveLength(2)
    const after = calls.slice(calls.lastIndexOf(ROOMS_TASK.offersList04) + 1)
    expect(after).toEqual([
      ROOMS_TASK.vaultReceive,
      ROOMS_TASK.vaultReceive,
      ROOMS_TASK.keysKeyPackage,
      ROOMS_TASK.keysAct06,
      ROOMS_TASK.offersAccept,
      ROOMS_TASK.keysWelcome,
      ROOMS_TASK.keysBackfill,
    ])
  })

  it('sends an admissionPending accept again, identically, before giving up', async () => {
    let answers = 0
    const pending = setup({
      offers: [offer(SEALED_ROOM, 'attributed', 'open')],
      accept: (payload) => {
        if (++answers <= 3) throw taskRefusal('admissionPending')
        return { roomId: payload.roomId, state: 'admitted', epoch: 1, welcome: 'w' }
      },
    })
    await pending.service.acceptOffer((await pending.service.previewOffer(offerIdOf(COMMUNITY.did, SEALED_ROOM))).token)
    expect(pending.sleeps).toEqual([1000, 2000, 4000])
    const accepts = delivered(pending.sendCompleted, ROOMS_TASK.offersAccept)
    expect(accepts).toHaveLength(4)
    expect(new Set(accepts.map((d) => JSON.stringify(d.payload))).size).toBe(1) // the same KeyPackage every time
    expect(new Set(accepts.map((d) => d.id)).size).toBe(4) // a fresh document each time: ids are single-use

    const stuck = setup({
      offers: [offer(SEALED_ROOM, 'attributed', 'open')],
      accept: () => {
        throw taskRefusal('admissionPending')
      },
    })
    const err = await stuck.service
      .acceptOffer((await stuck.service.previewOffer(offerIdOf(COMMUNITY.did, SEALED_ROOM))).token)
      .catch((e) => e)
    expect(err).toBeInstanceOf(RoomsRefused)
    expect(err).toMatchObject({
      name: 'RoomsRefused',
      operation: 'acceptOffer',
      code: 'admissionPending',
      retryable: true,
    })
  })

  it('passes the community’s refusal on by its code, and the refusal itself', async () => {
    const refusal = taskRefusal('offerExpired')
    const { service } = setup({
      offers: [offer(OPEN_ROOM, 'open', 'open')],
      accept: () => {
        throw refusal
      },
    })
    const err = await service
      .acceptOffer((await service.previewOffer(offerIdOf(COMMUNITY.did, OPEN_ROOM))).token)
      .catch((e) => e)
    expect(err).toMatchObject({ name: 'RoomsRefused', code: 'offerExpired', retryable: false })
    expect(err.refusal).toBe(refusal)
  })

  it('passes a transport failure on unchanged, not as a refusal', async () => {
    const { service } = setup({
      offers: [offer(OPEN_ROOM, 'open', 'open')],
      accept: () => {
        throw new Error('no answer')
      },
    })
    const err = await service
      .acceptOffer((await service.previewOffer(offerIdOf(COMMUNITY.did, OPEN_ROOM))).token)
      .catch((e) => e)
    expect(err).not.toBeInstanceOf(RoomsRefused)
    expect((err as Error).message).toBe('no answer')
  })

  it('treats a sealed room it already holds as joined when the community says alreadyAccepted', async () => {
    const s = setup({
      offers: [offer(SEALED_ROOM, 'attributed', 'open')],
      accept: () => {
        throw taskRefusal('alreadyAccepted')
      },
    })
    const preview = await s.service.previewOffer(offerIdOf(COMMUNITY.did, SEALED_ROOM))
    s.agentTask.mockImplementationOnce(async () => ({ id: 'x' })) // membership stored
    // From here the agent lists the room as held (another surface joined it).
    const held = { rooms: [{ roomId: SEALED_ROOM, epoch: 2, earliestReadableEpoch: 1, member: COMMUNITY.personaDid }] }
    const original = s.agentTask.getMockImplementation()!
    s.agentTask.mockImplementation(async (type, payload) =>
      type === ROOMS_TASK.keysList02 ? held : original(type, payload)
    )
    expect(await s.service.acceptOffer(preview.token)).toEqual({ roomId: SEALED_ROOM })
    expect(s.calls).not.toContain(ROOMS_TASK.keysWelcome)
  })

  // By the agent's source, it answers alreadyJoined for a repeat of the same Welcome and for a group kept from before a
  // removal. The accept goes on either way, so only this line tells a report which it may have been.
  it('logs whether the Welcome was used, by kind alone: a group already held is not a join', async () => {
    const used = setup({ offers: [offer(SEALED_ROOM, 'attributed', 'open')] })
    await used.service.acceptOffer((await used.service.previewOffer(offerIdOf(COMMUNITY.did, SEALED_ROOM))).token)
    const usedLines = (used.b.warn as jest.Mock).mock.calls.map(([line]) => String(line))
    expect(used.calls).toContain(ROOMS_TASK.keysWelcome)
    expect(usedLines.filter((line) => line.includes('Welcome:'))).toEqual([
      `rooms: ${logRef(SEALED_ROOM)} Welcome: joined`,
    ])

    // Long enough that logRef shortens it: a short id reads the same whole.
    const LONG_ROOM = 'did:webvh:QmcSLGfx8V7PJNheJJSXN6HxihM6NNLUXw8TWx8bBDbhz3:dids.example:room'
    const held = setup({
      offers: [offer(LONG_ROOM, 'attributed', 'open')],
      welcome: () => {
        throw new FakeRefusal('taskFailed', {
          code: 'rooms/keys/welcome:alreadyJoined',
          message: 'this VTA already holds group state for did:key:persona-a',
        })
      },
    })
    await held.service.acceptOffer((await held.service.previewOffer(offerIdOf(COMMUNITY.did, LONG_ROOM))).token)
    const heldLines = (held.b.warn as jest.Mock).mock.calls.map(([line]) => String(line))
    expect(heldLines.filter((line) => line.includes('Welcome:'))).toEqual([
      `rooms: ${logRef(LONG_ROOM)} Welcome: not used, the agent already holds a group for this room`,
    ])
    expect(heldLines.join('\n')).not.toMatch(/persona-a|group state/)
    expect(heldLines.join('\n')).not.toContain(LONG_ROOM)
  })

  it('finishes a join another surface handed the Welcome to first, and reports any other join failure', async () => {
    const ok = setup({
      offers: [offer(SEALED_ROOM, 'attributed', 'open')],
      welcome: () => {
        throw new FakeRefusal('taskFailed', { code: 'rooms/keys/welcome:alreadyJoined' })
      },
    })
    await expect(
      ok.service.acceptOffer((await ok.service.previewOffer(offerIdOf(COMMUNITY.did, SEALED_ROOM))).token)
    ).resolves.toEqual({ roomId: SEALED_ROOM })

    const bad = setup({
      offers: [offer(SEALED_ROOM, 'attributed', 'open')],
      welcome: () => {
        throw new Error('group state corrupt')
      },
    })
    const err = await bad.service
      .acceptOffer((await bad.service.previewOffer(offerIdOf(COMMUNITY.did, SEALED_ROOM))).token)
      .catch((e) => e)
    expect(err).toMatchObject({ name: 'RoomsRefused', code: 'joinFailed', retryable: true })
  })

  // When the offers are read again first (acceptFromPreviewSwitch off, or an offer read over a minute ago). Going ahead
  // on the offer previewed finishes it again instead: 'an offer accepted elsewhere since its preview' below.
  it('does not accept again what another surface already finished, read so', async () => {
    const s = setup({ offers: [offer(OPEN_ROOM, 'open', 'open')] })
    const preview = await s.service.previewOffer(offerIdOf(COMMUNITY.did, OPEN_ROOM))
    s.communityTask.mockImplementation(async (_did: string, type: string) => {
      s.calls.push(type)
      return { items: [offer(OPEN_ROOM, 'open', 'accepted')] }
    })
    s.advance(ACCEPT_FROM_PREVIEW_MAX_AGE_MS + 1)
    expect(await s.service.acceptOffer(preview.token)).toEqual({ roomId: OPEN_ROOM })
    expect(s.calls).not.toContain(ROOMS_TASK.offersAccept)
    expect(s.calls).not.toContain(ROOMS_TASK.vaultReceive)
  })

  it('refuses a preview token that is spent or too old, sending nothing', async () => {
    const s = setup({ offers: [offer(OPEN_ROOM, 'open', 'open')] })
    const first = await s.service.previewOffer(offerIdOf(COMMUNITY.did, OPEN_ROOM))
    await s.service.acceptOffer(first.token)
    await expect(s.service.acceptOffer(first.token)).rejects.toBeInstanceOf(RoomsPreviewExpired)

    const again = setup({ offers: [offer(OPEN_ROOM, 'open', 'open')] })
    const old = await again.service.previewOffer(offerIdOf(COMMUNITY.did, OPEN_ROOM))
    again.advance(PREVIEW_TOKEN_TTL_MS + 1)
    await expect(again.service.acceptOffer(old.token)).rejects.toBeInstanceOf(RoomsPreviewExpired)
    expect(again.calls).not.toContain(ROOMS_TASK.offersAccept)
  })

  it('says a sealed offer needs an agent update when the agent cannot join a group', async () => {
    const s = setup({
      offers: [offer(SEALED_ROOM, 'attributed', 'open'), offer(OPEN_ROOM, 'open', 'open')],
      served: [ROOMS_TASK.keysList02, ROOMS_TASK.vaultReceive],
    })
    const err = await s.service.previewOffer(offerIdOf(COMMUNITY.did, SEALED_ROOM)).catch((e) => e)
    expect(err).toBeInstanceOf(RoomsUnavailable)
    expect(err).toMatchObject({ reason: 'agentDoesNotServe' })
    await expect(s.service.previewOffer(offerIdOf(COMMUNITY.did, OPEN_ROOM))).resolves.toBeDefined()
  })

  it('says a sealed offer needs an agent update when the agent cannot complete the accept as the member', async () => {
    const s = setup({
      offers: [offer(SEALED_ROOM, 'attributed', 'open')],
      served: ALL_SERVED.filter((t) => t !== ROOMS_TASK.keysAct06),
    })
    const err = await s.service.previewOffer(offerIdOf(COMMUNITY.did, SEALED_ROOM)).catch((e) => e)
    expect(err).toMatchObject({ name: 'RoomsUnavailable', reason: 'agentDoesNotServe' })
    // Named at the newest version this client speaks.
    expect((err as Error).message).toContain(KEYS_ACT_TYPES[0])
  })

  it('needs the agent’s vault to accept at all', async () => {
    const s = setup({ served: [ROOMS_TASK.keysList02] })
    expect((await s.service.capabilities()).acceptOffer).toMatchObject({
      status: 'unavailable',
      reason: 'agentDoesNotServe',
    })
    expect((await s.service.capabilities()).listOffers).toMatchObject({ status: 'available' })
  })

  it('refuses an offer the community no longer lists', async () => {
    const s = setup({ offers: [] })
    await expect(s.service.previewOffer(offerIdOf(COMMUNITY.did, OPEN_ROOM))).rejects.toMatchObject({
      name: 'RoomsRefused',
      code: 'notFound',
    })
    await expect(s.service.previewOffer('not-an-offer')).rejects.toMatchObject({ code: 'notFound' })
  })

  it('hides an offer on this phone only', async () => {
    const s = setup({ offers: [offer(OPEN_ROOM, 'open', 'open')] })
    const offerId = offerIdOf(COMMUNITY.did, OPEN_ROOM)
    await s.service.hideOffer(offerId)
    expect(s.b.hideOffer).toHaveBeenCalledWith(offerId)
    expect(await s.service.listOffers()).toEqual([])
    expect(s.calls).not.toContain(ROOMS_TASK.offersAccept)
  })
})

// The agent's key list is one read shared by every caller while it is in flight (#725). An accept must never be
// answered from, or leave behind, a read that left before the room was held.
// 11-16: after an accept the room screen opened on an emptied room cache, so getRoom listed every community first
// (3-13 s on testers' phones), and the accept waited for the key backfill before it answered.
describe('two asks for the offers at once share one listing (12-05)', () => {
  it('sends one listing for two asks while it is out, and answers both alike', async () => {
    const { service, communityTask } = setup({ offers: [offer(OPEN_ROOM, 'open', 'open')] })
    const [a, b] = await Promise.all([service.listOffers(), service.listOffers(COMMUNITY.did)])
    expect(sent(communityTask, ROOMS_TASK.offersList04)).toHaveLength(1)
    expect(a.map((x) => x.roomId)).toEqual([OPEN_ROOM])
    expect(b.map((x) => x.roomId)).toEqual([OPEN_ROOM])
  })

  it('control: one ask after the other has answered reads again', async () => {
    const { service, communityTask } = setup({ offers: [offer(OPEN_ROOM, 'open', 'open')] })
    await service.listOffers()
    await service.listOffers()
    expect(sent(communityTask, ROOMS_TASK.offersList04)).toHaveLength(2)
  })

  it('stores a renewal once when two asks come at once (each listing stored it before)', async () => {
    const renewal = {
      roomId: JOINED_ROOM,
      host: COMMUNITY.did,
      label: 'Joined',
      visibility: 'attributed',
      actions: ['read'],
      validUntil: '2027-01-01T00:00:00Z',
      renews: '2026-11-01T00:00:00Z',
      issuedAt: '2026-10-26T00:00:00Z',
      credentials: { membership: '{"id":"urn:vmc:new"}', authority: '{"id":"urn:vac:new"}' },
    }
    const { service, agentTask } = setup({ renewals: [renewal], held: [JOINED_ROOM] })
    await Promise.all([service.listOffers(), service.listOffers()])
    expect(sent(agentTask, ROOMS_TASK.vaultReceive)).toHaveLength(2)
  })

  it('a failure is shared, and the next ask reads again', async () => {
    const { service, communityTask } = setup({ offers: [offer(OPEN_ROOM, 'open', 'open')] })
    communityTask.mockRejectedValueOnce(new Error('KeyManagementKeyNotFoundError'))
    const both = await Promise.allSettled([service.listOffers(), service.listOffers(COMMUNITY.did)])
    expect(sent(communityTask, ROOMS_TASK.offersList04)).toHaveLength(1)
    // The listing of every community leaves the failed one out; the one asked for by name passes it on, as before.
    expect(both.map((r) => r.status)).toEqual(['fulfilled', 'rejected'])
    expect((await service.listOffers()).map((x) => x.roomId)).toEqual([OPEN_ROOM])
    expect(sent(communityTask, ROOMS_TASK.offersList04)).toHaveLength(2)
  })
})

describe('what an accept leaves for the room screen', () => {
  const membership = (roomId: string) => ({
    roomId,
    host: COMMUNITY.did,
    label: 'Listed before',
    visibility: 'open',
    actions: ['read'],
    state: 'admitted',
  })
  /** Lets the community answer a rooms listing with `items`, counting the listings asked. */
  const listing = (s: ReturnType<typeof setup>, items: Record<string, unknown>[]) => {
    const answer = s.communityTask.getMockImplementation()!
    s.communityTask.mockImplementation(async (did: string, type: string, payload: Record<string, unknown>) =>
      type === ROOMS_TASK.membershipsList ? { items } : answer(did, type, payload)
    )
    return () => sent(s.communityTask, ROOMS_TASK.membershipsList).length
  }
  const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0))
  }
  const warned = (s: ReturnType<typeof setup>) => (s.b.warn as jest.Mock).mock.calls.map((c) => String(c[0]))

  it.each([
    ['an open room', OPEN_ROOM, 'open'],
    ['a sealed room', SEALED_ROOM, 'attributed'],
  ])('%s just joined opens with no listing of the communities first', async (_name, roomId, visibility) => {
    const s = setup({ offers: [offer(roomId, visibility, 'open')] })
    const listings = listing(s, [])
    const preview = await s.service.previewOffer(offerIdOf(COMMUNITY.did, roomId))
    await s.service.acceptOffer(preview.token)

    const room = await s.service.getRoom(roomId)
    expect(listings()).toBe(0)
    expect(room).toMatchObject({
      roomId,
      name: `Room ${roomId.slice(-7)}`,
      nameFrom: 'community',
      source: 'community',
      communityDid: COMMUNITY.did,
      tier: visibility,
      verbs: ['read', 'write'],
      standing: 'member',
      actingAs: { did: COMMUNITY.personaDid },
    })
    // Joined: the agent holds a sealed room before the accept answers, so it is never shown as waiting to join.
    expect(room).not.toHaveProperty('joined')
  })

  it('keeps the rooms already listed, and the next listing reads them all again', async () => {
    const s = setup({ offers: [offer(OPEN_ROOM, 'open', 'open')] })
    const listings = listing(s, [membership(JOINED_ROOM)])
    await s.service.listMyRooms()
    const preview = await s.service.previewOffer(offerIdOf(COMMUNITY.did, OPEN_ROOM))
    await s.service.acceptOffer(preview.token)

    expect(await s.service.getRoom(JOINED_ROOM)).toMatchObject({ name: 'Listed before' })
    expect(listings()).toBe(1)
    // Control: a listing asked after the accept asks the community, and what it says replaces the offer's word.
    listing(s, [membership(JOINED_ROOM), { ...membership(OPEN_ROOM), label: 'As the community lists it' }])
    await s.service.listMyRooms()
    expect(listings()).toBe(2)
    expect(await s.service.getRoom(OPEN_ROOM)).toMatchObject({ name: 'As the community lists it' })
  })

  it('a listing asked before the accept does not drop the room joined when it answers', async () => {
    const s = setup({ offers: [offer(OPEN_ROOM, 'open', 'open')] })
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const answer = s.communityTask.getMockImplementation()!
    s.communityTask.mockImplementation(async (did: string, type: string, payload: Record<string, unknown>) => {
      if (type !== ROOMS_TASK.membershipsList) return answer(did, type, payload)
      await gate
      return { items: [] }
    })
    const preview = await s.service.previewOffer(offerIdOf(COMMUNITY.did, OPEN_ROOM))
    const before = s.service.listMyRooms()
    await settle()
    await s.service.acceptOffer(preview.token)
    release()
    await before

    expect(await s.service.getRoom(OPEN_ROOM)).toMatchObject({ roomId: OPEN_ROOM })
  })

  it('answers a sealed accept before the key backfill does, and still asks it', async () => {
    const s = setup({ offers: [offer(SEALED_ROOM, 'attributed', 'open')] })
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const answer = s.agentTask.getMockImplementation()!
    s.agentTask.mockImplementation(async (type: string, payload: Record<string, unknown>) => {
      if (type === ROOMS_TASK.keysBackfill) await gate
      return answer(type, payload)
    })
    const preview = await s.service.previewOffer(offerIdOf(COMMUNITY.did, SEALED_ROOM))
    let answered: unknown
    void s.service.acceptOffer(preview.token).then((r) => (answered = r))
    await settle()

    expect(answered).toEqual({ roomId: SEALED_ROOM })
    expect(s.agentTask).toHaveBeenCalledWith(ROOMS_TASK.keysBackfill, { roomId: SEALED_ROOM, host: COMMUNITY.did })
    release()
    await settle()
    expect(warned(s).some((w) => w.startsWith(`rooms: ${logRef(SEALED_ROOM)} backfill after joining: `))).toBe(true)
  })

  it('a backfill that fails after the accept answered is said, by kind alone, and fails nothing', async () => {
    const s = setup({ offers: [offer(SEALED_ROOM, 'attributed', 'open')] })
    const answer = s.agentTask.getMockImplementation()!
    s.agentTask.mockImplementation(async (type: string, payload: Record<string, unknown>) => {
      if (type === ROOMS_TASK.keysBackfill) throw new Error(`no such room on ${COMMUNITY.did}`)
      return answer(type, payload)
    })
    const preview = await s.service.previewOffer(offerIdOf(COMMUNITY.did, SEALED_ROOM))
    expect(await s.service.acceptOffer(preview.token)).toEqual({ roomId: SEALED_ROOM })
    await settle()

    const line = warned(s).find((w) => w.startsWith(`rooms: backfill of ${logRef(SEALED_ROOM)} after joining failed: `))
    expect(line).toBeDefined()
    expect(line).not.toContain(COMMUNITY.did)
  })

  it.each([
    [
      'a sealed room',
      SEALED_ROOM,
      'attributed',
      ['offer as previewed', 'credentials stored', 'key package', 'accept', 'Welcome'],
    ],
    ['an open room', OPEN_ROOM, 'open', ['offer as previewed', 'credentials stored', 'accept']],
  ])('says how long %s took to join, step by step, once', async (_name, roomId, visibility, names) => {
    const s = setup({ offers: [offer(roomId, visibility, 'open')] })
    const preview = await s.service.previewOffer(offerIdOf(COMMUNITY.did, roomId))
    await s.service.acceptOffer(preview.token)

    const lines = warned(s).filter((w) => w.startsWith(`rooms: ${logRef(roomId)} accepted in `))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toBe(
      `rooms: ${logRef(roomId)} accepted in 0 ms (${(names as string[]).map((n) => `${n} 0 ms`).join(', ')})`
    )
    expect(lines[0]).not.toContain(COMMUNITY.did)
  })

  it('says an accept another surface already finished as that, and a failed accept not at all', async () => {
    const s = setup({ offers: [offer(OPEN_ROOM, 'open', 'open')] })
    const preview = await s.service.previewOffer(offerIdOf(COMMUNITY.did, OPEN_ROOM))
    // Accepted elsewhere between the preview and the accept, and read so: the accept reads the offers again first
    // when the switch is off (acceptFromPreviewSwitch), as every accept did before it.
    s.communityTask.mockImplementation(async () => ({ items: [offer(OPEN_ROOM, 'open', 'accepted')] }))
    ROOMS_ACCEPT_FROM_PREVIEW.on = false
    try {
      await s.service.acceptOffer(preview.token)
    } finally {
      ROOMS_ACCEPT_FROM_PREVIEW.on = true
    }
    expect(warned(s)).toContain(`rooms: ${logRef(OPEN_ROOM)} accepted in 0 ms (offers read 0 ms, already joined 0 ms)`)

    const refused = setup({
      offers: [offer(OPEN_ROOM, 'open', 'open')],
      accept: () => {
        throw taskRefusal('offerWithdrawn')
      },
    })
    const again = await refused.service.previewOffer(offerIdOf(COMMUNITY.did, OPEN_ROOM))
    await expect(refused.service.acceptOffer(again.token)).rejects.toBeInstanceOf(RoomsRefused)
    expect(warned(refused).some((w) => w.includes(' accepted in '))).toBe(false)
  })
})

// 11-17: the accept read the community's offers again before anything else, and that read waited for the community
// session: 21.6 s of a 31 s accept on a tester's phone (YDXH-SH9W). An offer previewed moments ago is accepted as shown.
describe('an accept on the offer just previewed', () => {
  const listsAsked = (s: ReturnType<typeof setup>) =>
    s.communityTask.mock.calls.filter((c) => (OFFERS_LIST_TYPES as readonly string[]).includes(c[1])).length
  const steps = (s: ReturnType<typeof setup>, roomId: string) =>
    (s.b.warn as jest.Mock).mock.calls
      .map((c) => String(c[0]))
      .filter((w) => w.startsWith(`rooms: ${logRef(roomId)} accepted in `))
  const previewed = async (s: ReturnType<typeof setup>, roomId: string) => {
    const preview = await s.service.previewOffer(offerIdOf(COMMUNITY.did, roomId))
    return { token: preview.token, before: listsAsked(s) }
  }
  afterEach(() => {
    ROOMS_ACCEPT_FROM_PREVIEW.on = true
    ROOMS_ACCEPT_FROM_PREVIEW.remoteOff = false
  })

  it.each([
    ['an open room', OPEN_ROOM, 'open'],
    ['a sealed room', SEALED_ROOM, 'attributed'],
  ])('%s previewed moments ago is accepted without reading the offers again', async (_name, roomId, visibility) => {
    const s = setup({ offers: [offer(roomId, visibility, 'open')] })
    const { token, before } = await previewed(s, roomId)
    expect(before).toBe(1)
    s.advance(ACCEPT_FROM_PREVIEW_MAX_AGE_MS)

    expect(await s.service.acceptOffer(token)).toEqual({ roomId })
    expect(listsAsked(s)).toBe(before)
    expect(s.calls.filter((t) => t === ROOMS_TASK.vaultReceive)).toHaveLength(2)
    expect(steps(s, roomId)).toEqual([expect.stringContaining('(offer as previewed 0 ms, credentials stored')])
  })

  it('control: an offer read longer ago is read again first, as before', async () => {
    const s = setup({ offers: [offer(OPEN_ROOM, 'open', 'open')] })
    const { token, before } = await previewed(s, OPEN_ROOM)
    s.advance(ACCEPT_FROM_PREVIEW_MAX_AGE_MS + 1)

    expect(await s.service.acceptOffer(token)).toEqual({ roomId: OPEN_ROOM })
    expect(listsAsked(s)).toBe(before + 1)
    expect(steps(s, OPEN_ROOM)).toEqual([expect.stringContaining('(offers read 0 ms, credentials stored')])
  })

  it.each([
    ['switched off', { on: false, remoteOff: false }],
    ['turned off remotely', { on: true, remoteOff: true }],
    ['not a boolean (fails closed)', { on: 'true' as unknown as boolean, remoteOff: false }],
  ])('control: %s, an offer previewed moments ago is read again first, as before', async (_name, values) => {
    const s = setup({ offers: [offer(OPEN_ROOM, 'open', 'open')] })
    const { token, before } = await previewed(s, OPEN_ROOM)
    Object.assign(ROOMS_ACCEPT_FROM_PREVIEW, values)

    expect(await s.service.acceptOffer(token)).toEqual({ roomId: OPEN_ROOM })
    expect(listsAsked(s)).toBe(before + 1)
  })

  it('control: an offer read again and no longer listed is refused before anything is stored, as before', async () => {
    const s = setup({ offers: [offer(OPEN_ROOM, 'open', 'open')] })
    const { token } = await previewed(s, OPEN_ROOM)
    s.advance(ACCEPT_FROM_PREVIEW_MAX_AGE_MS + 1)
    s.communityTask.mockImplementation(async () => ({ items: [] }))

    await expect(s.service.acceptOffer(token)).rejects.toMatchObject({ name: 'RoomsRefused', code: 'notFound' })
    expect(s.calls).not.toContain(ROOMS_TASK.vaultReceive)
  })

  it('control: a read again that fails fails the accept, as before, with nothing stored', async () => {
    const s = setup({ offers: [offer(OPEN_ROOM, 'open', 'open')] })
    const { token } = await previewed(s, OPEN_ROOM)
    s.advance(ACCEPT_FROM_PREVIEW_MAX_AGE_MS + 1)
    s.communityTask.mockImplementation(async () => {
      throw new FakeRefusal('taskFailed', { code: 'vtc/rooms/offers/list:notAMember' })
    })

    await expect(s.service.acceptOffer(token)).rejects.toThrow()
    expect(s.calls).not.toContain(ROOMS_TASK.vaultReceive)
    expect(s.calls).not.toContain(ROOMS_TASK.offersAccept)
  })

  // What going ahead on the offer shown gives up: the early word. The community's own accept step says it instead,
  // after the two cards are stored.
  it('an offer withdrawn since its preview is refused by the community, after the cards are stored', async () => {
    const s = setup({
      offers: [offer(OPEN_ROOM, 'open', 'open')],
      accept: () => {
        throw taskRefusal('offerWithdrawn')
      },
    })
    const { token, before } = await previewed(s, OPEN_ROOM)

    await expect(s.service.acceptOffer(token)).rejects.toBeInstanceOf(RoomsRefused)
    expect(listsAsked(s)).toBe(before)
    expect(s.calls.filter((t) => t === ROOMS_TASK.vaultReceive)).toHaveLength(2)
    expect(steps(s, OPEN_ROOM)).toEqual([])
  })

  it('an offer accepted elsewhere since its preview is finished again, each step answering its repeat', async () => {
    const s = setup({ offers: [offer(OPEN_ROOM, 'open', 'open')] })
    const { token, before } = await previewed(s, OPEN_ROOM)
    // What a read now would say; the accept, sent again, is answered as the first one was.
    const answer = s.communityTask.getMockImplementation()!
    s.communityTask.mockImplementation(async (did: string, type: string, payload: Record<string, unknown>) =>
      (OFFERS_LIST_TYPES as readonly string[]).includes(type)
        ? { items: [offer(OPEN_ROOM, 'open', 'accepted')] }
        : answer(did, type, payload)
    )

    expect(await s.service.acceptOffer(token)).toEqual({ roomId: OPEN_ROOM })
    expect(listsAsked(s)).toBe(before)
    expect(s.calls).toContain(ROOMS_TASK.offersAccept)
  })
})

describe('the shared key-list read across an accept', () => {
  /** Holds every key-list answer until released; returns the release. */
  const gateKeyList = (s: ReturnType<typeof setup>) => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const answer = s.agentTask.getMockImplementation()!
    s.agentTask.mockImplementation(async (type: string, payload: Record<string, unknown>) => {
      if (type === ROOMS_TASK.keysList02) await gate
      return answer(type, payload)
    })
    return release
  }
  const keyListAsks = (s: ReturnType<typeof setup>) => sent(s.agentTask, ROOMS_TASK.keysList02).length
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

  it('a read asked before an accept is not joined after it: the next listing asks again', async () => {
    const s = setup({ offers: [offer(OPEN_ROOM, 'open', 'open'), offer(SEALED_ROOM, 'attributed', 'accepted')] })
    const preview = await s.service.previewOffer(offerIdOf(COMMUNITY.did, OPEN_ROOM))
    const release = gateKeyList(s)
    const before = keyListAsks(s)

    const first = s.service.listOffers() // asks the key list for the accepted sealed offer, and waits
    await settle()
    expect(await s.service.acceptOffer(preview.token)).toEqual({ roomId: OPEN_ROOM })
    const second = s.service.listOffers()
    await settle()

    expect(keyListAsks(s) - before).toBe(2)
    release()
    await Promise.all([first, second])
  })

  it('the accept asks whether the room is held afresh, never from a read already in flight', async () => {
    const s = setup({ offers: [offer(SEALED_ROOM, 'attributed', 'accepted')] })
    const preview = await s.service.previewOffer(offerIdOf(COMMUNITY.did, SEALED_ROOM))
    const release = gateKeyList(s)
    const before = keyListAsks(s)
    // The read in flight is the rooms list's (an offers listing would hold back the offer being accepted).
    const answer = s.communityTask.getMockImplementation()!
    s.communityTask.mockImplementation(async (did: string, type: string, payload: Record<string, unknown>) =>
      type === ROOMS_TASK.membershipsList ? { items: [] } : answer(did, type, payload)
    )

    const listing = s.service.listMyRooms()
    await settle()
    const accepting = s.service.acceptOffer(preview.token)
    await settle()

    expect(keyListAsks(s) - before).toBe(2)
    release()
    expect(await accepting).toEqual({ roomId: SEALED_ROOM })
    await listing
  })
})

// 10-31, a phone in two communities: a vetting step keeps the community session as the other community's persona,
// and a rooms listing is refused for now (vtiAgent VtiSessionHeld). The community screen asked for its own community's
// offers, and the refusal failed the whole section ("Couldn't read your rooms"), with nothing to read it again.
describe('a community the session is kept from for now', () => {
  const kept = () =>
    Object.assign(new Error("vtiAgent: the session is kept for another of this phone's identities"), {
      name: 'VtiSessionHeld',
    })
  const keptSetup = () => {
    const s = setup()
    let free!: () => void
    const sessionFree = jest.fn(() => new Promise<void>((resolve) => (free = resolve)))
    s.b.sessionKept = (e) => e instanceof Error && e.name === 'VtiSessionHeld'
    s.b.sessionFree = sessionFree
    s.communityTask.mockImplementation(async () => {
      throw kept()
    })
    const readable = jest.fn()
    s.service.onReadable(readable)
    return { ...s, sessionFree, readable, free: () => free() }
  }
  const settle = () => new Promise((r) => setTimeout(r, 0))

  it("lists the asked community's offers as none for now, and says once when it can be read again", async () => {
    const s = keptSetup()
    await expect(s.service.listOffers(COMMUNITY.did)).resolves.toEqual([])
    // Said by kind alone: never the hold's reason beside the community (34VR-Y58H, 11-03).
    expect(s.b.warn).toHaveBeenCalledWith(
      `rooms: ${COMMUNITY.did} did not list its offers: the session is kept for another identity`
    )
    // A second listing skipped meanwhile waits on the same wait.
    await expect(s.service.listOffers(COMMUNITY.did)).resolves.toEqual([])
    expect(s.sessionFree).toHaveBeenCalledTimes(1)
    expect(s.sessionFree).toHaveBeenCalledWith(COMMUNITY.did)
    expect(s.readable).not.toHaveBeenCalled()
    s.free()
    await settle()
    expect(s.readable).toHaveBeenCalledTimes(1)
  })

  it('still fails the asked community on any other refusal', async () => {
    const s = keptSetup()
    s.communityTask.mockImplementation(async () => {
      throw new Error('community unreachable')
    })
    await expect(s.service.listOffers(COMMUNITY.did)).rejects.toThrow('community unreachable')
    expect(s.sessionFree).not.toHaveBeenCalled()
  })

  // A step's asks come in bursts: the read again, refused at once, does not come straight back.
  it('says "readable again" no sooner than the floor after it last said so', async () => {
    const s = keptSetup()
    await s.service.listOffers(COMMUNITY.did)
    s.free()
    await settle()
    expect(s.readable).toHaveBeenCalledTimes(1)
    expect(s.sleeps).toEqual([])
    await s.service.listOffers(COMMUNITY.did)
    s.advance(3_000)
    s.free()
    await settle()
    expect(s.sleeps).toEqual([KEPT_RETRY_FLOOR_MS - 3_000])
    expect(s.readable).toHaveBeenCalledTimes(2)
  })

  it('stops telling a listener that unsubscribed', async () => {
    const s = keptSetup()
    const later = jest.fn()
    const stop = s.service.onReadable(later)
    stop()
    await s.service.listOffers(COMMUNITY.did)
    s.free()
    await settle()
    expect(s.readable).toHaveBeenCalledTimes(1)
    expect(later).not.toHaveBeenCalled()
  })
})
