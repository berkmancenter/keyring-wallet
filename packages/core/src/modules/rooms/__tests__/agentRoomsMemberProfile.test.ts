/**
 * `memberProfileOf` (plan §3.16; backlog 6, DLG-P): one author's `memberProfile` record body in a room, every member
 * kept (its `delegation` among them), chosen as VTI's "Which name is an author's" says: of the author's records, the
 * one the host stored last (`bodyStoredAt`, else `updatedAt`, then the greater version). Another author's record, a
 * retracted one and a record of another kind are never the answer.
 */
import {
  AgentRoomsService,
  MEMBER_PROFILE_READS,
  type RoomsBackend,
  type RoomsCommunity,
} from '../real/agentRoomsService'
import { ROOMS_TASK } from '../real/wire'

jest.mock('react-native-fs', () => ({
  __esModule: true,
  default: { CachesDirectoryPath: '/caches', unlink: jest.fn(async () => undefined) },
}))

const COMMUNITY: RoomsCommunity = { did: 'did:webvh:community:a', name: 'Garden club', personaDid: 'did:key:persona-a' }
const ROOM = 'did:webvh:room:0123456789abcdef'
const HOST = 'did:webvh:community:a'
const AGENT = 'did:key:z6MkAgent'
const OTHER = 'did:key:z6MkOther'

const b64url = (s: string) => Buffer.from(s, 'utf8').toString('base64url')

type HostRecord = {
  key: string
  version: number
  author: string
  body: Record<string, unknown>
  status?: 'active' | 'retracted'
  bodyStoredAt?: string
  updatedAt?: string
}

const DELEGATION = { grant: { issuer: 'did:key:z6MkOwner' }, acceptance: { issuer: AGENT } }
const profile = (key: string, version: number, extra: Partial<HostRecord> = {}, title = 'Helper'): HostRecord => ({
  key,
  version,
  author: AGENT,
  body: { kind: 'memberProfile', title, delegation: DELEGATION },
  ...extra,
})
const message = (key: string, version: number, extra: Partial<HostRecord> = {}): HostRecord => ({
  key,
  version,
  author: AGENT,
  body: { kind: 'message', body: `words of ${key}` },
  ...extra,
})

function backend(records: HostRecord[], failing = new Set<string>()) {
  const agentTask = jest.fn(async (type: string, payload: Record<string, unknown>): Promise<unknown> => {
    switch (type) {
      case ROOMS_TASK.keysList02:
        return { rooms: [{ roomId: ROOM, epoch: 3, earliestReadableEpoch: 1, member: COMMUNITY.personaDid }] }
      case ROOMS_TASK.keysBrowse:
        return {
          records: records.map((r) => ({
            key: r.key,
            version: r.version,
            status: r.status ?? 'active',
            author: r.author,
            updatedAt: r.updatedAt ?? '2026-11-20T09:00:00Z',
            ...(r.bodyStoredAt ? { bodyStoredAt: r.bodyStoredAt } : {}),
          })),
          complete: true,
        }
      case ROOMS_TASK.keysRead: {
        const r = records.find((x) => x.key === payload.key)
        if (!r || failing.has(r.key)) throw new Error(`no such record ${String(payload.key)}`)
        return {
          key: r.key,
          version: r.version,
          status: r.status ?? 'active',
          author: r.author,
          updatedAt: r.updatedAt ?? '2026-11-20T09:00:00Z',
          plaintext: b64url(
            JSON.stringify({ roomId: ROOM, key: r.key, version: r.version, author: r.author, ...r.body, proof: {} })
          ),
        }
      }
      default:
        throw new Error(`unexpected agent task ${type}`)
    }
  })
  const b: RoomsBackend = {
    agentLinked: () => true,
    agentServedTypes: async () => [ROOMS_TASK.keysList02, ROOMS_TASK.keysBrowse, ROOMS_TASK.keysRead],
    agentTask,
    communities: async () => [COMMUNITY],
    communityTask: jest.fn(async () => ({
      items: [{ roomId: ROOM, host: HOST, visibility: 'attributed', actions: ['read'], state: 'admitted' }],
    })),
    sendCompleted: jest.fn(async () => ({})),
    newId: () => 'id-1',
    leaveCommunity: jest.fn(async () => undefined),
    decodeBase64Url: (s) => Buffer.from(s, 'base64url').toString('utf8'),
    encodeBase64Url: (s) => Buffer.from(s, 'utf8').toString('base64url'),
    hiddenOffers: async () => [],
    hideOffer: jest.fn(async () => undefined),
    warn: jest.fn(),
  } as RoomsBackend
  const reads = () => agentTask.mock.calls.filter(([type]) => type === ROOMS_TASK.keysRead).map(([, p]) => p.key)
  return { b, reads }
}

async function serviceOver(records: HostRecord[], failing?: Set<string>) {
  const { b, reads } = backend(records, failing)
  const service = new AgentRoomsService(b)
  await service.listMyRooms()
  return { service, reads }
}

describe('memberProfileOf (§3.16)', () => {
  it("answers the author's memberProfile body with every member kept, its delegation among them", async () => {
    const { service } = await serviceOver([message('m1', 1), profile('name', 2), message('m2', 3, { author: OTHER })])
    const body = await service.memberProfileOf(ROOM, AGENT)
    expect(body).toMatchObject({ kind: 'memberProfile', title: 'Helper', delegation: DELEGATION })
  })

  it("never answers another author's profile; control: asked for that author, it does", async () => {
    const { service, reads } = await serviceOver([profile('theirs', 1, { author: OTHER }, 'Theirs')])
    expect(await service.memberProfileOf(ROOM, AGENT)).toBeUndefined()
    // Only the author's own records are opened.
    expect(reads()).toEqual([])
    expect(await service.memberProfileOf(ROOM, OTHER)).toMatchObject({ title: 'Theirs' })
  })

  it('of two, the one the host stored last gives it, whatever the order listed; of two stored at once, the greater version', async () => {
    const stored = await serviceOver([
      profile('newer', 1, { bodyStoredAt: '2026-11-21T10:00:00Z' }, 'Newer'),
      profile('older', 5, { bodyStoredAt: '2026-11-20T10:00:00Z' }, 'Older'),
    ])
    expect(await stored.service.memberProfileOf(ROOM, AGENT)).toMatchObject({ title: 'Newer' })
    // The newer one answers, so the older is never opened.
    expect(stored.reads()).toEqual(['newer'])
    const same = await serviceOver([profile('a', 2, {}, 'Two'), profile('b', 7, {}, 'Seven')])
    expect(await same.service.memberProfileOf(ROOM, AGENT)).toMatchObject({ title: 'Seven' })
  })

  it("passes over the author's records of another kind, and a retracted profile is not read", async () => {
    const { service, reads } = await serviceOver([
      profile('name', 1, { bodyStoredAt: '2026-11-20T08:00:00Z' }),
      profile('gone', 2, { status: 'retracted', bodyStoredAt: '2026-11-22T08:00:00Z' }, 'Gone'),
      message('m1', 3, { bodyStoredAt: '2026-11-21T08:00:00Z' }),
    ])
    expect(await service.memberProfileOf(ROOM, AGENT)).toMatchObject({ title: 'Helper' })
    expect(reads()).toEqual(['m1', 'name'])
  })

  it('answers undefined for an author with no profile record', async () => {
    const { service } = await serviceOver([message('m1', 1), message('m2', 2)])
    expect(await service.memberProfileOf(ROOM, AGENT)).toBeUndefined()
  })

  it('a read that fails fails the answer, never passing over a newer record to an older one', async () => {
    const { service } = await serviceOver(
      [
        profile('older', 1, { bodyStoredAt: '2026-11-20T08:00:00Z' }, 'Older'),
        profile('newer', 2, { bodyStoredAt: '2026-11-21T08:00:00Z' }, 'Newer'),
      ],
      new Set(['newer'])
    )
    await expect(service.memberProfileOf(ROOM, AGENT)).rejects.toThrow()
  })

  it('reuses a copy already opened at the listed version', async () => {
    const { service, reads } = await serviceOver([profile('name', 1)])
    await service.listNotes(ROOM)
    await service.readNote(ROOM, 'name')
    expect(reads()).toEqual(['name'])
    expect(await service.memberProfileOf(ROOM, AGENT)).toMatchObject({ title: 'Helper' })
    expect(reads()).toEqual(['name'])
  })

  it(`opens at most ${MEMBER_PROFILE_READS} of the author's records`, async () => {
    const messages = Array.from({ length: MEMBER_PROFILE_READS }, (_, i) => message(`m${i}`, i + 2))
    const { service, reads } = await serviceOver([profile('name', 1), ...messages])
    expect(await service.memberProfileOf(ROOM, AGENT)).toBeUndefined()
    expect(reads()).toHaveLength(MEMBER_PROFILE_READS)
  })
})

describe("memberProfiles (DLG-L): every author's, from one listing", () => {
  it("answers each author's profile as memberProfileOf picks it, leaving out an author with none", async () => {
    const { service } = await serviceOver([
      profile('old', 1, { bodyStoredAt: '2026-11-20T08:00:00Z' }, 'Old'),
      message('plain', 2, { author: 'did:key:z6MkPerson' }),
      profile('theirs', 3, { author: OTHER }, 'Theirs'),
      profile('new', 4, { bodyStoredAt: '2026-11-21T08:00:00Z' }, 'New'),
    ])
    const profiles = await service.memberProfiles(ROOM)
    expect(profiles.map((p) => [p.authorDid, p.profileBody.title])).toEqual([
      [AGENT, 'New'],
      [OTHER, 'Theirs'],
    ])
    expect(profiles[0].profileBody).toMatchObject({ delegation: DELEGATION })
  })

  it("an author whose read fails is left out, and the others' still answer", async () => {
    const { service } = await serviceOver(
      [profile('mine', 1), profile('theirs', 2, { author: OTHER }, 'Theirs')],
      new Set(['mine'])
    )
    expect((await service.memberProfiles(ROOM)).map((p) => p.authorDid)).toEqual([OTHER])
  })
})
