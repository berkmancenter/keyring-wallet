/**
 * A refused read drops the room's kept copy: the refusal as the rooms service gives it, from the agent's own answer
 * (`vtaTaskRefusal`) through the real `AgentRoomsService` to the room's chat. Only the agent and the community are faked.
 */
import { act, renderHook } from '@testing-library/react-native'
import { AppState } from 'react-native'

import { VtaNoAnswer, vtaTaskRefusal } from '../../trust-tasks/module/VtaClient'
import { resetKeptListings } from '../keptListings'
import { keepRoomPosts, resetMessageCache, setMessageCacheBiometryGate } from '../messageCache'
import { saysMayNotRead } from '../readRefused'
import { AgentRoomsService, type RoomsBackend } from '../real/agentRoomsService'
import { ROOMS_TASK } from '../real/wire'
import { RoomsRefused } from '../types'
import { useRoomPosts } from '../useRoomPosts'
import { cacheWallet } from './fixtures/cacheWallet'

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('../../../../__mocks__/@react-navigation/native'),
  useIsFocused: () => true,
}))
jest.mock('../useRoomRows', () => ({
  onRoomsListed: jest.fn(),
  dropRowPreviews: jest.fn(),
  readRowPreviewsWith: jest.fn(),
}))

const LAB = 'did:webvh:lab'
const ME = { did: 'did:key:persona-a' }
const ROOM = 'did:webvh:room:0123456789abcdef'
const NOW = Date.now()

/** The agent's `trust-task-error` answer to the listing, read as the client reads it. */
const refusal = (code: string, details?: unknown) =>
  vtaTaskRefusal(
    { type: 'https://trusttasks.org/spec/trust-task-error/0.2', payload: { code, message: 'refused', details } },
    ROOMS_TASK.keysBrowse
  ) as Error

/** The real rooms service on an agent that answers the room's listing with `answer`. */
function serviceAnswering(answer: Error) {
  const wallet = cacheWallet()
  const agentTask = jest.fn(async (type: string): Promise<unknown> => {
    if (type === ROOMS_TASK.keysList02) return { rooms: [{ roomId: ROOM, epoch: 1, member: ME.did }] }
    throw answer
  })
  const backend = {
    runsOn: wallet,
    agentLinked: () => true,
    agentServedTypes: async () => [ROOMS_TASK.keysList02, ROOMS_TASK.keysBrowse, ROOMS_TASK.keysRead],
    agentTask,
    communities: async () => [{ did: LAB, name: 'Lab', personaDid: ME.did }],
    communityTask: async () => ({
      items: [{ roomId: ROOM, host: LAB, label: 'Room', visibility: 'open', actions: ['read'], state: 'admitted' }],
    }),
    sendCompleted: async () => ({}),
    newId: () => 'id-1',
    leaveCommunity: async () => undefined,
    decodeBase64Url: (s: string) => Buffer.from(s, 'base64url').toString('utf8'),
    encodeBase64Url: (s: string) => Buffer.from(s, 'utf8').toString('base64url'),
    hiddenOffers: async () => [],
    hideOffer: async () => undefined,
    warn: jest.fn(),
  } as unknown as RoomsBackend
  return { wallet, agentTask, service: new AgentRoomsService(backend) }
}

/** Opens the room on its kept copy and lets the listing be answered; what is left of the copy. */
async function openedWith(answer: Error) {
  const { wallet, agentTask, service } = serviceAnswering(answer)
  await keepRoomPosts(
    wallet,
    { personaDid: ME.did, roomId: ROOM, communityDid: LAB },
    [{ key: 'a', version: 1, author: 'did:peer:them', writtenAt: new Date(NOW).toISOString(), body: 'kept a' }],
    NOW
  )
  const { result } = renderHook(() =>
    useRoomPosts(service, ROOM, ME, true, true, undefined, { messageCache: { communityDid: LAB } })
  )
  for (let i = 0; i < 40 && !result.current.failed; i++) await act(async () => undefined)
  for (let i = 0; i < 6; i++) await act(async () => undefined)
  expect(agentTask.mock.calls.map(([type]) => type)).toContain(ROOMS_TASK.keysBrowse)
  expect(result.current.failed).toBe(true)
  expect(result.current.posts).toBeUndefined()
  return wallet.copies().map((c) => c.emptied === true)
}

beforeEach(() => {
  jest.useFakeTimers({ now: NOW })
  jest.spyOn(AppState, 'addEventListener').mockImplementation((() => ({ remove: jest.fn() })) as never)
  setMessageCacheBiometryGate(async () => true)
  resetMessageCache()
  resetKeptListings()
})
afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
})

describe("a refused read and the room's kept copy", () => {
  it('notAMember drops the kept copy', async () => {
    expect(await openedWith(refusal('rooms/keys/browse:notAMember'))).toEqual([true])
  })

  it("the host's permissionDenied drops the kept copy", async () => {
    const answer = refusal('rooms/keys/browse:hostRefused', { code: 'permissionDenied', reason: 'no' })
    expect(await openedWith(answer)).toEqual([true])
  })

  it.each<[string, Error]>([
    ['hostUnreachable leaves the copy', refusal('rooms/keys/browse:hostUnreachable')],
    ['a bare permissionDenied leaves the copy', refusal('permissionDenied')],
    ['a code this build does not know leaves the copy', refusal('rooms/keys/browse:somethingNew')],
    ['the host refusing for another reason leaves the copy', refusal('rooms/keys/browse:hostRefused', { code: 'x' })],
    ['the host refusing without a code leaves the copy', refusal('rooms/keys/browse:hostRefused')],
    ['the code in another refusal leaves the copy', refusal('taskFailed', { code: 'permissionDenied' })],
    ['no answer leaves the copy', new VtaNoAnswer(ROOMS_TASK.keysBrowse, 30_000)],
    ['an error that is no refusal leaves the copy', new Error('rooms/keys/browse:notAMember')],
  ])('CONTROL: %s', async (_name, answer) => {
    expect(await openedWith(answer)).toEqual([false])
  })

  it("reads a service's own refusal by the answer it passes on", () => {
    const passedOn = new RoomsRefused('listNotes', 'x', false, 'x', refusal('rooms/keys/browse:notAMember'))
    expect(saysMayNotRead(passedOn)).toBe(true)
    expect(saysMayNotRead(new RoomsRefused('listNotes', 'notAMember', false))).toBe(false)
    expect(saysMayNotRead(undefined)).toBe(false)
  })
})
