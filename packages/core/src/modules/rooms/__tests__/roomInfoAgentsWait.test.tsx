/**
 * Room info's "Agents in this room" while its answer is read (12-06): the section was absent, header and all, until
 * `useRoomAgents` answered, then pushed "You here" down; a read that failed and a room with no agents looked the same.
 * Now its header holds the place with "Checking agents…", a read that failed says so with a retry, a room info opened
 * again draws the last answer at once, and the room room info already read is not asked for again.
 *
 * The real room hooks over fake services (no hook is mocked here), so what is drawn is what the hook answers. The test
 * translation answers the key (`__mocks__/react-i18next.ts`).
 */
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import { setAgentConnectEnabled } from '../../connected-agents/agentConnectFlag'
import { setAgentRoomsEnabled } from '../../connected-agents/agentRoomsFlag'
import { ConnectedAgentsProvider, type ConnectedAgentsServices } from '../../connected-agents/ConnectedAgentsProvider'
import type { RoomAgentsPort } from '../../connected-agents/rooms/addToRoom'
import { agentRecord, FIXTURE_MEMORIES, FIXTURE_NOW } from '../../connected-agents/testing/fixtures'
import type { AgentConnection } from '../../connected-agents/types'
import { RoomInfoAgents } from '../components/AddAgentFlow'
import { createSampleRoomsService } from '../sample/sampleRooms'
import type { Room, RoomsService } from '../types'

const ROOM = 'room-book-club'
const PERSONA = 'did:webvh:persona.example:ada'

let mockService: RoomsService | undefined
let mockParams: Record<string, string> | undefined
jest.mock('../useRoomsService', () => ({ useRoomsService: () => mockService }))
jest.mock('../../connected-agents/usePersonaNames', () => {
  const names = { ready: true, failed: false, displayOf: () => undefined, displaysOf: () => [], vtaOf: () => undefined }
  return { usePersonaNames: () => names }
})
jest.mock('@react-navigation/elements', () => ({ useHeaderHeight: () => 100 }))
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('../../../../__mocks__/@react-navigation/native'),
  useRoute: () => ({ params: mockParams }),
}))

const id = (key: string) => testIdWithKey(key)

const theRoom = (roomId = ROOM, actingAs = PERSONA): Room =>
  ({
    roomId,
    name: 'Book club',
    nameFrom: 'community',
    source: 'community',
    communityDid: 'did:web:community.example',
    tier: 'open',
    host: 'did:web:host.example',
    standing: 'member',
    verbs: ['read', 'write'],
    actingAs: { did: actingAs },
  }) as Room

const inRoom = (roomId = ROOM, personaDid = PERSONA) =>
  agentRecord({
    id: 'did:key:z6MkHere',
    name: 'Here',
    ownerPersonaDid: personaDid,
    rooms: [
      {
        roomId,
        hostDid: 'did:web:host.example',
        name: 'Book club',
        tier: 'open',
        addedAt: new Date(FIXTURE_NOW).toISOString(),
        personaDid,
        personaContext: 'persona-ctx-ada',
      },
    ],
  })

/** A promise and its settle functions, so a test sees what is drawn before a read comes back. */
const deferred = <T,>() => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
type Read = ReturnType<typeof deferred<AgentConnection[]>>

/** Services whose every listing of the agents waits for the test: `reads` holds each one asked, in order. */
const waitingServices = () => {
  const reads: Read[] = []
  const rooms: RoomAgentsPort = {
    add: async () => ({ ok: true, offer: 'sent' }),
    communitySetting: async () => 'allowed',
    personaContextOf: async () => 'persona-ctx-ada',
  }
  const services = {
    clock: () => FIXTURE_NOW,
    listConnections: () => {
      const read = deferred<AgentConnection[]>()
      reads.push(read)
      return read.promise
    },
    memoryNames: async () => ({ ...FIXTURE_MEMORIES, 'persona-ctx-ada': 'Ada' }),
    personas: async () => [{ did: PERSONA, name: 'Ada at work' }],
    rooms,
  } as unknown as ConnectedAgentsServices
  return { services, reads }
}

const show = (services: ConnectedAgentsServices, node: React.ReactElement) =>
  render(
    <BasicAppContext>
      <ConnectedAgentsProvider services={services}>{node}</ConnectedAgentsProvider>
    </BasicAppContext>
  )

let getRoom: jest.SpyInstance
beforeEach(() => {
  setAgentConnectEnabled(true)
  setAgentRoomsEnabled(true)
  const service = { getRoom: async (roomId: string) => theRoom(roomId) } as unknown as RoomsService
  getRoom = jest.spyOn(service, 'getRoom')
  mockService = service
  // releaseWarn's line about what the section is drawn from.
  jest.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
  jest.restoreAllMocks()
  setAgentRoomsEnabled(false)
  setAgentConnectEnabled(false)
})

describe("room info's agents while they are read", () => {
  test('"Checking agents…" under the header until the answer, then the rows in its place', async () => {
    const { services, reads } = waitingServices()
    const tree = show(services, <RoomInfoAgents roomId={ROOM} />)
    expect(tree.getByText('ConnectedAgents.AgentsInThisRoom')).toBeTruthy()
    const waiting = tree.getByTestId(id('AgentRoomLoading'))
    expect(waiting.props.accessibilityRole).toBe('progressbar')
    expect(waiting.props.accessibilityLabel).toBe('ConnectedAgents.AgentsChecking')
    expect(tree.getByText('ConnectedAgents.AgentsChecking')).toBeTruthy()
    expect(tree.queryByTestId(id('AgentRoomSection'))).toBeNull()

    await waitFor(() => expect(reads).toHaveLength(1))
    await act(async () => reads[0].resolve([inRoom()]))
    await waitFor(() => expect(tree.getAllByTestId(id('AgentRoomRow'))).toHaveLength(1))
    expect(tree.queryByTestId(id('AgentRoomLoading'))).toBeNull()
    expect(tree.queryByTestId(id('AgentRoomLoadFailed'))).toBeNull()
    // Not given the room, it asks for it (CONTROL for the room info test below).
    expect(getRoom).toHaveBeenCalledWith(ROOM)
  })

  test('CONTROL: an answer with no agent draws neither the wait nor the failure, and no section', async () => {
    const { services, reads } = waitingServices()
    const tree = show(services, <RoomInfoAgents roomId={ROOM} />)
    expect(tree.getByTestId(id('AgentRoomLoading'))).toBeTruthy()
    await waitFor(() => expect(reads).toHaveLength(1))
    await act(async () => reads[0].resolve([]))
    await waitFor(() => expect(tree.queryByTestId(id('AgentRoomLoading'))).toBeNull())
    expect(tree.queryByTestId(id('AgentRoomLoadFailed'))).toBeNull()
    expect(tree.queryByTestId(id('AgentRoomSection'))).toBeNull()
    expect(tree.queryByText('ConnectedAgents.AgentsInThisRoom')).toBeNull()
  })

  test('a read that fails says so, not "no agents"; Try again reads again and draws the rows', async () => {
    const { services, reads } = waitingServices()
    const tree = show(services, <RoomInfoAgents roomId={ROOM} />)
    await waitFor(() => expect(reads).toHaveLength(1))
    await act(async () => reads[0].reject(new Error('store not readable')))
    const failed = await waitFor(() => tree.getByTestId(id('AgentRoomLoadFailed')))
    expect(failed.props.accessibilityRole).toBe('button')
    expect(tree.getByText('ConnectedAgents.AgentsCheckFailed')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.AgentsInThisRoom')).toBeTruthy()
    expect(tree.queryByTestId(id('AgentRoomLoading'))).toBeNull()
    expect(tree.queryByTestId(id('AgentRoomSection'))).toBeNull()

    fireEvent.press(failed)
    await waitFor(() => expect(reads).toHaveLength(2))
    // While it reads again, the wait, not the failure.
    expect(tree.getByTestId(id('AgentRoomLoading'))).toBeTruthy()
    expect(tree.queryByTestId(id('AgentRoomLoadFailed'))).toBeNull()
    await act(async () => reads[1].resolve([inRoom()]))
    await waitFor(() => expect(tree.getAllByTestId(id('AgentRoomRow'))).toHaveLength(1))
  })

  test('opened again, the last answer is drawn at once while it reads again behind it', async () => {
    const { services, reads } = waitingServices()
    const first = show(services, <RoomInfoAgents roomId={ROOM} />)
    await waitFor(() => expect(reads).toHaveLength(1))
    await act(async () => reads[0].resolve([inRoom()]))
    await waitFor(() => expect(first.getAllByTestId(id('AgentRoomRow'))).toHaveLength(1))
    first.unmount()

    const again = show(services, <RoomInfoAgents roomId={ROOM} />)
    // Its first frame: the rows, before the new read has come back.
    expect(again.getAllByTestId(id('AgentRoomRow'))).toHaveLength(1)
    expect(again.queryByTestId(id('AgentRoomLoading'))).toBeNull()
    await waitFor(() => expect(reads).toHaveLength(2))
    await act(async () => reads[1].resolve([inRoom()]))
    expect(again.getAllByTestId(id('AgentRoomRow'))).toHaveLength(1)
  })

  test('given the room room info holds, the room is not asked for again', async () => {
    const { services, reads } = waitingServices()
    const tree = show(services, <RoomInfoAgents roomId={ROOM} held={theRoom()} />)
    await waitFor(() => expect(reads).toHaveLength(1))
    await act(async () => reads[0].resolve([inRoom()]))
    await waitFor(() => expect(tree.getAllByTestId(id('AgentRoomRow'))).toHaveLength(1))
    expect(getRoom).not.toHaveBeenCalled()
  })

  test('room info hands the hook the room it read: the room is asked for once, by room info', async () => {
    const sample = createSampleRoomsService()
    const roomId = 'did:webvh:sample:planning'
    const sampleGetRoom = jest.spyOn(sample, 'getRoom')
    mockService = sample
    mockParams = { roomId }
    const { services, reads } = waitingServices()
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const RoomInfo = require('../screens/RoomInfo').default as React.FC
    const tree = show(services, <RoomInfo />)
    await waitFor(() => expect(reads).toHaveLength(1))
    await act(async () => reads[0].resolve([inRoom(roomId, 'did:peer:2.sample-me')]))
    await waitFor(() => expect(tree.getAllByTestId(id('AgentRoomRow'))).toHaveLength(1))
    expect(sampleGetRoom.mock.calls.filter(([asked]) => asked === roomId)).toHaveLength(1)
  })
})
