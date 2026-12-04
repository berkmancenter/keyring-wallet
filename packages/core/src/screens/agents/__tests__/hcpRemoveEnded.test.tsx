/**
 * Remove on an ended row of the Temporary access list, over a real `HcpConnectionStore` on in-memory records: an
 * expired connection is taken off the phone; a revoked one whose notice to the agent is still going out asks first.
 */
import type { Agent } from '@credo-ts/core'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'
import { Alert, type AlertButton } from 'react-native'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { memoryGenericRecords } from '../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { setAgentConnectEnabled } from '../../../modules/connected-agents/agentConnectFlag'
import {
  ConnectedAgentsProvider,
  type ConnectedAgentsServices,
} from '../../../modules/connected-agents/ConnectedAgentsProvider'
import { hcpText } from '../../../modules/connected-agents/hcp/copy'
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
import AiAgentsScreen from '../AiAgentsScreen'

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
const HOUR = 3600 * 1000
const id = (key: string) => testIdWithKey(key)
const en = (key: Parameters<typeof hcpText>[0], params?: Record<string, string>) => hcpText(key, 'en', params)

/** A connection whose grant ran out an hour ago. */
const expired = (): HcpConnection => ({
  id: CLIENT_VID,
  name: 'Notes helper',
  grantId: GRANT,
  threadId: THREAD,
  approvedAt: new Date(NOW - 5 * HOUR).toISOString(),
  expiresAt: new Date(NOW - HOUR).toISOString(),
})

/** A connection revoked a minute ago, whose notice to the agent is still going out. */
const revokedTelling = (): HcpConnection => ({
  ...expired(),
  expiresAt: new Date(NOW + 3 * HOUR).toISOString(),
  revokedAt: new Date(NOW - 60 * 1000).toISOString(),
  notice: { state: 'telling' },
})

function setup() {
  const agent = { genericRecords: memoryGenericRecords() } as unknown as Agent
  const store = new HcpConnectionStore(agent)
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
  const nav = {
    navigate: jest.fn(),
    replace: jest.fn(),
    goBack: jest.fn(),
    isFocused: () => true,
    addListener: jest.fn(() => () => undefined),
  }
  const show = () =>
    render(
      <BasicAppContext>
        <ConnectedAgentsProvider services={services}>
          <HcpPortsProvider ports={ports}>
            <AiAgentsScreen
              {...({ navigation: nav, route: { key: 'r', name: 'r' } } as unknown as {
                navigation: never
                route: never
              })}
            />
          </HcpPortsProvider>
        </ConnectedAgentsProvider>
      </BasicAppContext>
    )
  return { store, show }
}

/** The buttons of the last question asked, by their words. */
function lastQuestion(alert: jest.SpyInstance) {
  const [title, body, buttons] = alert.mock.calls[alert.mock.calls.length - 1] as [string, string, AlertButton[]]
  const press = (text: string) => act(async () => buttons.find((b) => b.text === text)?.onPress?.())
  return { title, body, press }
}

describe('Remove on an ended row of the Temporary access list', () => {
  let alert: jest.SpyInstance
  beforeEach(() => {
    setAgentConnectEnabled(true)
    setHcpEnabled(true)
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
  })
  afterEach(() => {
    alert.mockRestore()
    setHcpEnabled(false)
    setAgentConnectEnabled(false)
  })

  it('an expired connection is taken off the phone, with no question asked', async () => {
    const { store, show } = setup()
    await store.put(expired())
    const view = show()
    fireEvent.press(await view.findByTestId(id('AiAgentsSwitchHcp')))
    fireEvent.press(await view.findByTestId(id('HcpAgentRowRemove')))
    await waitFor(() => expect(view.queryByTestId(id('HcpAgentRow'))).toBeNull())
    expect(await store.get(CLIENT_VID)).toBeUndefined()
    expect(alert).not.toHaveBeenCalled()
  })

  it('a revoked connection still telling the agent asks first; Cancel keeps it', async () => {
    const { store, show } = setup()
    await store.put(revokedTelling())
    const view = show()
    fireEvent.press(await view.findByTestId(id('AiAgentsSwitchHcp')))
    fireEvent.press(await view.findByTestId(id('HcpAgentRowRemove')))
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1))
    const question = lastQuestion(alert)
    expect(question.title).toBe(en('RemoveNoticeTitle', { name: 'Notes helper' }))
    expect(question.body).toBe(en('RemoveNoticeBody'))
    await question.press('Global.Cancel')
    expect(await store.get(CLIENT_VID)).toBeDefined()
    await waitFor(() => expect(view.getByTestId(id('HcpAgentRowRemove'))).toBeTruthy())
  })

  it('"Remove anyway" takes it off the phone', async () => {
    const { store, show } = setup()
    await store.put(revokedTelling())
    const view = show()
    fireEvent.press(await view.findByTestId(id('AiAgentsSwitchHcp')))
    fireEvent.press(await view.findByTestId(id('HcpAgentRowRemove')))
    await waitFor(() => expect(alert).toHaveBeenCalledTimes(1))
    await lastQuestion(alert).press(en('RemoveAnyway'))
    await waitFor(() => expect(view.queryByTestId(id('HcpAgentRow'))).toBeNull())
    expect(await store.get(CLIENT_VID)).toBeUndefined()
  })

  // control: a connected row offers no Remove, so nothing here can take a live connection off the phone. The list
  // reads each row's status with `new Date()` (the test setup fixes only `Date.now`), so this one ends a day after
  // that.
  it('control: a connected row has no Remove', async () => {
    const { store, show } = setup()
    await store.put({ ...expired(), expiresAt: new Date(new Date().getTime() + 24 * HOUR).toISOString() })
    const view = show()
    fireEvent.press(await view.findByTestId(id('AiAgentsSwitchHcp')))
    await waitFor(() => expect(view.getByTestId(id('HcpAgentRow'))).toBeTruthy())
    expect(view.queryByTestId(id('HcpAgentRowRemove'))).toBeNull()
  })
})
