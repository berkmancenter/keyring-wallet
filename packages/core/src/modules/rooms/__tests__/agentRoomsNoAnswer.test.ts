/**
 * When the rooms service says that nobody answered: only when every community missing from its listing was silent. One
 * that refused, is held back, lacks its keys or is too old for rooms has said something, or may have.
 */
import { VtaNoAnswer } from '../../trust-tasks/module/VtaClient'
import { VtiSentNoAnswer } from '../../trust-tasks/module/vtiAgent'
import { nobodyAnswered, silentCommunities } from '../readNoAnswer'
import { AgentRoomsService, HOST_LIST_CAP_MS, type RoomsBackend, type RoomsCommunity } from '../real/agentRoomsService'
import { ROOMS_TASK } from '../real/wire'

const A: RoomsCommunity = { did: 'did:webvh:community:a', personaDid: 'did:key:persona-a' }
const B: RoomsCommunity = { did: 'did:webvh:community:b', personaDid: 'did:key:persona-b' }
const C: RoomsCommunity = { did: 'did:webvh:community:c', personaDid: 'did:key:persona-c' }
const ROOM = 'did:webvh:room:listed'
const MISSING = 'did:webvh:room:missing'

const named = (name: string, more: object = {}) => Object.assign(new Error(name), { name, ...more })
const SILENT = () => new VtiSentNoAnswer(ROOMS_TASK.membershipsList, undefined, undefined)
const LISTS = () => ({
  items: [{ roomId: ROOM, host: A.did, visibility: 'open', actions: ['read'], state: 'admitted' }],
})
/** What a community does that has answered, or may have. */
const SAYS: [string, () => unknown][] = [
  ['refuses', () => Promise.reject(named('VtiRefusal', { code: 'notAMember' }))],
  ['is too old for rooms', () => Promise.reject(named('VtiRefusal', { code: 'unsupportedType' }))],
  ['is held back for another identity', () => Promise.reject(named('VtiSessionHeld'))],
  ['has no keys on this phone yet', () => Promise.reject(named('VtiKeysNotHeld'))],
  ['fails in some other way', () => Promise.reject(new Error('anything'))],
]

function service(a: () => unknown, b?: () => unknown, c?: () => unknown) {
  const backend = {
    agentLinked: () => true,
    agentServedTypes: async () => [ROOMS_TASK.keysList02, ROOMS_TASK.keysBrowse, ROOMS_TASK.keysRead],
    agentTask: async (type: string) => {
      if (type === ROOMS_TASK.keysList02) return { rooms: [] }
      throw new Error(`unexpected ${type}`)
    },
    communities: async () => [A, ...(b ? [B] : []), ...(c ? [C] : [])],
    communityTask: async (did: string) => (did === A.did ? a() : did === B.did ? b?.() : c?.()),
    sessionKept: (e: unknown) => e instanceof Error && e.name === 'VtiSessionHeld',
    sessionFree: () => new Promise<void>(() => undefined),
    sendCompleted: async () => ({}),
    newId: () => 'id-1',
    leaveCommunity: async () => undefined,
    decodeBase64Url: (s: string) => Buffer.from(s, 'base64url').toString('utf8'),
    encodeBase64Url: (s: string) => Buffer.from(s, 'utf8').toString('base64url'),
    hiddenOffers: async () => [],
    hideOffer: async () => undefined,
    warn: () => undefined,
  } as unknown as RoomsBackend
  return new AgentRoomsService(backend)
}
const failure = (asked: Promise<unknown>) =>
  asked.then(
    () => undefined,
    (e: unknown) => e as Error
  )

describe('no community listed the rooms', () => {
  it('each was silent: nobody answered', async () => {
    const e = await failure(service(SILENT_REJECTED, SILENT_REJECTED).getRoom(MISSING))
    expect(e).toMatchObject({ name: 'RoomsUnavailable', reason: 'communityUnreachable' })
    // Of everyone: no community is left that answered.
    expect(silentCommunities(e)).toBeUndefined()
    expect(nobodyAnswered(e)).toBe(true)
  })

  it.each(SAYS)('CONTROL: one was silent, and the other %s: not said', async (_name, says) => {
    const e = await failure(service(SILENT_REJECTED, says).getRoom(MISSING))
    expect(e).toBeInstanceOf(Error)
    expect(nobodyAnswered(e)).toBe(false)
  })
})

describe('a room not among those listed', () => {
  it('another community was silent: nobody said anything of the room', async () => {
    const e = await failure(service(LISTS, SILENT_REJECTED).getRoom(MISSING))
    expect(e).toMatchObject({ name: 'RoomsNoAnswer', communities: [B.did] })
    expect(silentCommunities(e)).toEqual([B.did])
    expect(nobodyAnswered(e)).toBe(true)
  })

  it('two others were silent: both are named, and the one that answered is not', async () => {
    const e = await failure(service(LISTS, SILENT_REJECTED, SILENT_REJECTED).getRoom(MISSING))
    expect(nobodyAnswered(e)).toBe(true)
    expect(silentCommunities(e)).toEqual([B.did, C.did])
  })

  it("the member's agent was the silent one: the same", async () => {
    const e = await failure(
      service(LISTS, () => Promise.reject(new VtaNoAnswer(ROOMS_TASK.membershipsList, 1))).getRoom(MISSING)
    )
    expect(nobodyAnswered(e)).toBe(true)
  })

  it.each(SAYS)('CONTROL: another community %s: not said', async (_name, says) => {
    expect(nobodyAnswered(await failure(service(LISTS, says).getRoom(MISSING)))).toBe(false)
  })

  it('CONTROL: every community listed its rooms: the room is not there, and that is an answer', async () => {
    const e = await failure(service(LISTS, () => ({ items: [] })).getRoom(MISSING))
    expect(e?.name).toBe('Error')
    expect(nobodyAnswered(e)).toBe(false)
  })

  it('a later listing that is whole ends it', async () => {
    let silent = true
    const s = service(LISTS, () => (silent ? SILENT_REJECTED() : { items: [] }))
    expect(nobodyAnswered(await failure(s.getRoom(MISSING)))).toBe(true)
    silent = false
    expect(nobodyAnswered(await failure(s.getRoom(MISSING)))).toBe(false)
  })

  it('CONTROL: a room that is listed is read, silent communities or not', async () => {
    expect(await service(LISTS, SILENT_REJECTED).getRoom(ROOM)).toMatchObject({ roomId: ROOM })
  })
})

it('a no-answer naming no community says it of none, and one of everyone says nothing of whom', () => {
  expect(silentCommunities(Object.assign(new Error('x'), { name: 'RoomsNoAnswer', communities: [] }))).toEqual([])
  expect(silentCommunities(Object.assign(new Error('x'), { name: 'RoomsNoAnswer' }))).toEqual([])
  expect(silentCommunities(new VtaNoAnswer(ROOMS_TASK.membershipsList, 1))).toBeUndefined()
})

describe('a community that does not list within its cap', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())
  const past = async (asked: Promise<unknown>) => {
    const ended = failure(asked)
    for (let i = 0; i < 20; i++) await Promise.resolve()
    await jest.advanceTimersByTimeAsync(HOST_LIST_CAP_MS + 1)
    return ended
  }

  it('is silent, also while it is still waited on', async () => {
    const s = service(LISTS, () => new Promise(() => undefined))
    expect(nobodyAnswered(await past(s.getRoom(MISSING)))).toBe(true)
    expect(nobodyAnswered(await past(s.getRoom(MISSING)))).toBe(true)
  })
})

function SILENT_REJECTED(): Promise<never> {
  return Promise.reject(SILENT())
}
