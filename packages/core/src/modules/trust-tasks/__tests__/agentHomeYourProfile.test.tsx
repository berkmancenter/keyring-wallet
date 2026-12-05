/**
 * "Your profile" (12-05) on the VTA home under My VTA: beside "Your memories", only where the VTA serves HCP (the gate
 * the AI agents' row uses), and the HCP switch read once, as VtaStack reads it to register the screen.
 */
import { useNavigation } from '@react-navigation/native'
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import { useAgent } from '@bifold/react-hooks'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { Screens } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import { setAgentConnectEnabled } from '../../connected-agents/agentConnectFlag'
import { setHcpEnabled } from '../../connected-agents/hcp/hcpFlag'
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
// Whether this VTA serves HCP, as a fake each test sets (hcpServed.test and useHcpLane.test cover the discovery).
const mockLane: { current: 'checking' | 'hcp' | 'base' } = { current: 'hcp' }
jest.mock('../../connected-agents/hcp/useHcpLane', () => ({ useHcpLane: () => mockLane.current }))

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

describe('"Your profile" on My VTA (12-05)', () => {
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
    mockLane.current = 'hcp'
  })
  const switches = (agentConnect: boolean, hcp: boolean) => {
    setAgentConnectEnabled(agentConnect)
    setHcpEnabled(hcp)
  }
  afterEach(() => {
    switches(false, false)
    jest.useRealTimers()
  })

  it('HCP on and served by this VTA: the row opens Your profile', async () => {
    switches(true, true)
    const tree = await renderHome()
    const row = tree.getByTestId(id(VtaAgentHomeIds.yourProfile))
    expect(row).toHaveTextContent(/ConnectedAgents\.YourProfile/)
    const navigate = useNavigation().navigate as jest.Mock
    expect(navigate).not.toHaveBeenCalledWith(Screens.YourProfile)
    fireEvent.press(row)
    expect(navigate).toHaveBeenCalledWith(Screens.YourProfile)
  })

  it.each(['base', 'checking'] as const)('control: a VTA whose lane is "%s": no row', async (lane) => {
    switches(true, true)
    mockLane.current = lane
    const tree = await renderHome()
    // The home did draw: the Devices card the row would sit under is there.
    expect(tree.getByTestId(id('AgentDevices'))).toBeTruthy()
    expect(tree.queryByTestId(id(VtaAgentHomeIds.yourProfile))).toBeNull()
  })

  it('control: the HCP switch off, no row, whatever the lane says', async () => {
    switches(true, false)
    const tree = await renderHome()
    expect(tree.getByTestId(id('AgentDevices'))).toBeTruthy()
    expect(tree.queryByTestId(id(VtaAgentHomeIds.yourProfile))).toBeNull()
  })

  it('reads the HCP switch once, when the screen mounts, as VtaStack does', async () => {
    switches(true, false)
    const tree = await renderHome()
    switches(true, true)
    tree.rerender(home())
    expect(tree.queryByTestId(id(VtaAgentHomeIds.yourProfile))).toBeNull()
  })
})
