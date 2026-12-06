/**
 * The Messages row's preview names the owner's own agent by its Keyring name, from the phone's own record, as the room
 * screen does (T6GD-RSA4): "Alberto Tutor: …", not "Member …{tail}: …". Another member is named as before.
 */
import { render, waitFor } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { ConnectedAgentsProvider, type ConnectedAgentsServices } from '../../connected-agents/ConnectedAgentsProvider'
import { readOwnAgentNames } from '../../connected-agents/rooms/ownAgentNames'
import { agentRecord } from '../../connected-agents/testing/fixtures'
import RoomMessageRow from '../components/RoomMessageRow'
import { toInertText } from '../inertText'
import type { RoomRow } from '../useRoomRows'

// The harness's `t` gives the key alone; this one also says who "Rooms.RowBy" names, so the preview can be read.
jest.mock('react-i18next', () => {
  const t = (key: string, options?: { who?: string }) => (options?.who ? `${key}|${options.who}` : key)
  return {
    ...jest.requireActual('../../../../__mocks__/react-i18next'),
    useTranslation: () => ({ t, i18n: { language: 'en', changeLanguage: async () => undefined, t } }),
  }
})
jest.mock('@bifold/credo-tsp-adapter', () => ({}))
jest.mock('../../directory/useDirectory', () => ({
  useDirectoryService: () => undefined,
  useDirectoryNames: () => new Map(),
}))
jest.mock('../usePetname', () => ({ usePetnames: () => new Map() }))
jest.mock('../useRoomRows', () => ({ hideRoom: () => () => undefined }))

const AGENT = 'did:key:z6MkTutorKeyAB12'
const OTHER = 'did:key:z6MkSamKey'

const row = (by: string): RoomRow => ({
  key: 'planning',
  roomId: 'planning',
  roomName: toInertText('Planning'),
  nameFrom: 'community',
  communityDid: 'did:webvh:QmLab:lab.example',
  lastActivityAt: new Date('2026-12-05T09:52:00Z'),
  unread: 0,
  lastPost: { by: { did: by }, mine: false, text: 'Here is the summary', kind: 'chat' },
})

const services = () =>
  ({
    listConnections: jest.fn(async () => [agentRecord({ id: AGENT, name: 'Alberto Tutor' })]),
  }) as unknown as ConnectedAgentsServices

const show = (by: string, given?: ConnectedAgentsServices) =>
  render(
    <BasicAppContext>
      {given ? (
        <ConnectedAgentsProvider services={given}>
          <RoomMessageRow row={row(by)} onOpen={jest.fn()} />
        </ConnectedAgentsProvider>
      ) : (
        <RoomMessageRow row={row(by)} onOpen={jest.fn()} />
      )}
    </BasicAppContext>
  )

describe("the Messages row's preview (T6GD-RSA4)", () => {
  it("names the owner's own agent by its Keyring name", async () => {
    const tree = show(AGENT, services())
    await waitFor(() => expect(tree.getByText('Rooms.RowBy|Alberto Tutor')).toBeTruthy())
  })

  it('control: another member is "Member …{tail}", as before', async () => {
    const given = services()
    const tree = show(OTHER, given)
    await waitFor(() => expect(given.listConnections).toHaveBeenCalled())
    expect(tree.getByText('Rooms.RowBy|Rooms.MemberTail')).toBeTruthy()
  })

  it('control: outside a ConnectedAgentsProvider the agent is "Member …{tail}", as before', () => {
    const tree = show(AGENT)
    expect(tree.getByText('Rooms.RowBy|Rooms.MemberTail')).toBeTruthy()
  })
})

describe('readOwnAgentNames', () => {
  it('rows that ask while a read is under way join it: one read of the records', async () => {
    const given = services()
    const [a, b] = await Promise.all([readOwnAgentNames(given), readOwnAgentNames(given)])
    expect(given.listConnections).toHaveBeenCalledTimes(1)
    expect(a.get(AGENT)).toBe('Alberto Tutor')
    expect(b).toBe(a)
    // Once it has settled, the next ask reads again: a name changed since is never kept.
    await readOwnAgentNames(given)
    expect(given.listConnections).toHaveBeenCalledTimes(2)
  })
})
