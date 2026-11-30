/**
 * "Your memories" on the VTA home (agent-connect plan §7.16; backlog 4 part 1). 7.16 is P1 (§7.0): with the rooms
 * tier's switch on (which needs agent connect's, so the home is "My VTA" under Settings) the home offers the memories
 * list (VtaStack registers it). With agent connect on but the P1 switch off, or with both off, the home
 * is as before: no row (the control, beside the Devices card that shows the home did draw).
 */
import { useNavigation } from '@react-navigation/native'
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import { useAgent } from '@bifold/react-hooks'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { Screens } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import { setAgentConnectEnabled } from '../../connected-agents/agentConnectFlag'
import { setAgentRoomsEnabled } from '../../connected-agents/agentRoomsFlag'
import { vtaAgent } from '../module/vtaAgent'
import { VtaAgentHomeIds } from '../screens/VtaAgentHome.ids'
import VtaAgentHome, { forgetAgentHoldings } from '../screens/VtaAgentHome'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('../../../../__mocks__/@react-navigation/native'),
  useIsFocused: jest.fn(() => true),
}))
jest.mock('../module/vtiGrantState', () => ({ ownVetterGrantState: async () => ({ state: 'none' }) }))
jest.mock('../../rooms/useRoomsService', () => ({ useRoomsService: () => undefined }))

const id = testIdWithKey

const home = () => (
  <BasicAppContext>
    <VtaAgentHome />
  </BasicAppContext>
)

const renderHome = async () => {
  ;(useAgent as jest.Mock).mockReturnValue({
    agent: {
      genericRecords: { findAllByQuery: async () => [] },
      config: { logger: { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() } },
    },
  })
  const tree = render(home())
  await act(async () => {
    jest.advanceTimersByTime(10)
  })
  return tree
}

describe('"Your memories" on the VTA home', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2026-09-23T04:00:00Z'))
    forgetAgentHoldings()
    ;(vtaAgent as unknown as { set(next: Record<string, unknown>): void }).set({
      introSeen: true,
      activity: [],
      link: {
        kind: 'linked',
        vtaDid: 'did:webvh:example:vta',
        label: 'bob',
        linkedAt: '2026-09-22T00:00:00Z',
        connection: { kind: 'online', since: 0 },
      },
    })
    ;(useNavigation().navigate as jest.Mock).mockClear()
  })
  const tiers = (p0: boolean, p1: boolean) => {
    setAgentConnectEnabled(p0)
    setAgentRoomsEnabled(p1)
  }
  afterEach(() => {
    tiers(false, false)
    jest.useRealTimers()
  })

  it('agent connect and the P1 switch on: the row opens the memories list', async () => {
    tiers(true, true)
    const tree = await renderHome()
    const row = tree.getByTestId(id(VtaAgentHomeIds.memories))
    // The words (the icons are glyphs in the text too).
    expect(row).toHaveTextContent(/ConnectedAgents\.MemoriesTitle/)
    const navigate = useNavigation().navigate as jest.Mock
    expect(navigate).not.toHaveBeenCalledWith(Screens.AgentMemories)
    fireEvent.press(row)
    expect(navigate).toHaveBeenCalledWith(Screens.AgentMemories)
  })

  it('control: agent connect on and the P1 switch off, the home has no row', async () => {
    tiers(true, false)
    const tree = await renderHome()
    // The home did draw: the Devices card the row would sit under is there.
    expect(tree.getByTestId(id('AgentDevices'))).toBeTruthy()
    expect(tree.queryByTestId(id(VtaAgentHomeIds.memories))).toBeNull()
  })

  it('control: both switches off, the home is as before, with no row', async () => {
    tiers(false, false)
    const tree = await renderHome()
    expect(tree.getByTestId(id('AgentDevices'))).toBeTruthy()
    expect(tree.queryByTestId(id(VtaAgentHomeIds.memories))).toBeNull()
  })

  it('reads the switch once, when the screen mounts, as the stacks do', async () => {
    tiers(true, false)
    const tree = await renderHome()
    tiers(true, true)
    tree.rerender(home())
    expect(tree.queryByTestId(id(VtaAgentHomeIds.memories))).toBeNull()
  })
})
