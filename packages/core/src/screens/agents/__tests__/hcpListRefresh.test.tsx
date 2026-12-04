/**
 * The Temporary access list on My Agent, over a real `HcpConnectionStore` on in-memory records and a fake VTA: a
 * connection recorded while the screen stays mounted appears on the return from the connect, and while the screen is
 * shown without one.
 */
import type { Agent } from '@credo-ts/core'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { memoryGenericRecords } from '../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { setAgentConnectEnabled } from '../../../modules/connected-agents/agentConnectFlag'
import {
  ConnectedAgentsProvider,
  type ConnectedAgentsServices,
} from '../../../modules/connected-agents/ConnectedAgentsProvider'
import { setHcpEnabled } from '../../../modules/connected-agents/hcp/hcpFlag'
import { HcpPortsProvider, type HcpPorts } from '../../../modules/connected-agents/hcp/hooks'
import { HcpConnectionStore } from '../../../modules/connected-agents/hcp/store'
import type { HcpConnection } from '../../../modules/connected-agents/hcp/types'
import {
  CLIENT_VID,
  GRANT,
  HELD_AT,
  THREAD,
} from '../../../modules/connected-agents/hcp/__tests__/fixtures/hcpApproval'
import { testIdWithKey } from '../../../utils/testable'
import AiAgentsScreen, { HCP_LIST_POLL_MS } from '../AiAgentsScreen'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
jest.mock('../../../modules/connected-agents/hcp/useHcpLane', () => ({ useHcpLane: () => 'hcp' }))
jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))
jest.mock('../../../components/misc/ScanCamera', () => ({ __esModule: true, default: () => null }))
jest.mock('react-native-permissions', () => ({
  PERMISSIONS: { IOS: { CAMERA: 'camera' }, ANDROID: { CAMERA: 'camera' } },
  RESULTS: { GRANTED: 'granted' },
  request: jest.fn(async () => 'denied'),
}))

const NOW = HELD_AT + 10 * 1000
const id = (key: string) => testIdWithKey(key)
const connection = (): HcpConnection => ({
  id: CLIENT_VID,
  name: 'Notes helper',
  grantId: GRANT,
  threadId: THREAD,
  approvedAt: new Date(NOW).toISOString(),
  expiresAt: new Date(NOW + 14400 * 1000).toISOString(),
})

function setup() {
  const agent = { genericRecords: memoryGenericRecords() } as unknown as Agent
  const store = new HcpConnectionStore(agent)
  // The VTA answers nothing the list needs: the phone's own records are what it draws.
  const ports: HcpPorts = {
    port: { task: async () => ({}) },
    store,
    source: { list: () => [], subscribe: () => () => undefined, decide: jest.fn() },
    lockout: { state: async () => ({ locked: false }), recordWrongNumber: async () => ({ locked: false }) },
    session: { getState: () => ({ managerDid: 'did:key:z6MkManager' }) },
    clock: () => new Date(NOW),
  }
  const services = {
    reconcile: async () => undefined,
    listConnections: async () => [],
    memoryNames: async () => ({}),
    clock: () => NOW,
  } as unknown as ConnectedAgentsServices
  const listeners: Record<string, (() => void)[]> = {}
  // The screen is focused when the list mounts (it follows the lane check), so no focus event reaches it first.
  const nav = {
    navigate: jest.fn(),
    replace: jest.fn(),
    goBack: jest.fn(),
    isFocused: () => true,
    addListener: jest.fn((event: string, fn: () => void) => {
      ;(listeners[event] ??= []).push(fn)
      return () => undefined
    }),
  }
  const view = render(
    <BasicAppContext>
      <ConnectedAgentsProvider services={services}>
        <HcpPortsProvider ports={ports}>
          <AiAgentsScreen
            {...({ navigation: nav, route: { key: 'r', name: 'r' } } as unknown as { navigation: never; route: never })}
          />
        </HcpPortsProvider>
      </ConnectedAgentsProvider>
    </BasicAppContext>
  )
  return { store, view, focus: () => act(() => listeners.focus?.forEach((fn) => fn())) }
}

describe('the Temporary access list refreshes while My Agent stays mounted', () => {
  beforeEach(() => {
    setAgentConnectEnabled(true)
    setHcpEnabled(true)
  })
  afterEach(() => {
    jest.useRealTimers()
    setHcpEnabled(false)
    setAgentConnectEnabled(false)
  })

  it('a connection recorded while away shows on the first return from the connect', async () => {
    const { store, view, focus } = setup()
    fireEvent.press(await view.findByTestId(id('AiAgentsSwitchHcp')))
    await waitFor(() => expect(view.getByTestId(id('AgentListNone'))).toBeTruthy())
    await store.put(connection())
    expect(view.queryByTestId(id('HcpAgentRow'))).toBeNull()
    await focus()
    await waitFor(() => expect(view.getByTestId(id('HcpAgentRow'))).toBeTruthy())
  })

  it('a connection recorded with no return shows within one poll while the screen is shown', async () => {
    jest.useFakeTimers()
    const { store, view } = setup()
    fireEvent.press(await view.findByTestId(id('AiAgentsSwitchHcp')))
    await waitFor(() => expect(view.getByTestId(id('AgentListNone'))).toBeTruthy())
    await store.put(connection())
    await act(async () => {
      jest.advanceTimersByTime(HCP_LIST_POLL_MS)
    })
    await waitFor(() => expect(view.getByTestId(id('HcpAgentRow'))).toBeTruthy())
  })
})
