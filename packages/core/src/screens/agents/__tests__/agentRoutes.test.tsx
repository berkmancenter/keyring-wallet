/**
 * Backlog 2 R1: the agent-connect routes, their containers, and the Contacts row (agent-connect plan §3.14, §3.15,
 * §6, §7.7, §7.10). The hooks are mocked (`ConnectedAgentsProvider`), so what is under test is what each container
 * draws from them and what it calls; the views' own words are their suites'.
 *
 * - With the developer switch off, My Agent registers none of the agent screens and Contacts shows no agent row.
 * - With it on, each container draws its view; AgentDetails' Revoke calls `revokeAgentConnection(deps, id)` and shows
 *   each outcome; ConnectAgent draws each pairing phase's view.
 * - The HCP routes (backlog 4 part 5, HCP-R): with HCP off, "AI agents" draws the base list and calls no HCP hook, and
 *   HcpConnect is not registered (the control); with HCP on, it draws the HCP list, whose Connect scans a link into
 *   HcpConnect, and HcpConnect draws the HCP approve flow over `useHcpApproveFlow()`.
 * - The HCP details (backlog 5 part 5, HCP-DET): a tap on an HCP card and Done's "See details" open HcpAgentDetails,
 *   whose Revoke and New memory go through `useHcpActions()`; with HCP off it is not registered (the control).
 */
import type { Agent } from '@credo-ts/core'
import { useNavigation } from '@react-navigation/native'
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native'
import React from 'react'
import { KeyboardEvents } from 'react-native-keyboard-controller'
import Toast from 'react-native-toast-message'
import type * as reactI18next from 'react-i18next'
import { ActivityIndicator, Alert, type AlertButton, Platform, ScrollView, StyleSheet } from 'react-native'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { memoryGenericRecords } from '../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { AgentActions } from '../../../modules/connected-agents/actions'
import type { AgentAccessPort } from '../../../modules/connected-agents/carriage'
import { AgentConnectionStore } from '../../../modules/connected-agents/store'
import { agentRecord, FIXTURE_NOW } from '../../../modules/connected-agents/testing/fixtures'
import { requestBiometricConfirmationUI } from '../../../contexts/biometric-confirmation'
import { ACT_SHEET_WAIT_MS, actWaitForTests } from '../../../modules/connected-agents/actWait'
import {
  agentCodeOnHold,
  connectInProgress,
  heldAgentCode,
  openAgentCode,
  takeAgentCode,
} from '../../../modules/connected-agents/agentCode'
import { setAgentConnectEnabled } from '../../../modules/connected-agents/agentConnectFlag'
import { setAgentRoomsEnabled } from '../../../modules/connected-agents/agentRoomsFlag'
import { hcpConnectLink } from '../../../modules/connected-agents/hcp/connectLink'
import { setHcpEnabled } from '../../../modules/connected-agents/hcp/hcpFlag'
import { hcpStatusKept } from '../../../modules/connected-agents/hcp/status'
import { readerStatusWords } from '../../../modules/connected-agents/components/MemoryAccessRow'
import { revokeAgentConnection } from '../../../modules/connected-agents/revoke'
import { isContactStatus } from '../../../modules/connected-agents/status'
import { AGENT_STATUSES } from '../../../modules/connected-agents/types'
import { confirmOwner } from '../../../modules/trust-tasks/module/ownerConfirm'
import ListContacts from '../../../modules/vrc/screens/ListContacts'
import MyAgentStack from '../../../navigators/MyAgentStack'
import { Screens, Stacks, TabStacks } from '../../../types/navigators'
import { AGENT_CONNECT_FLOW } from '../../../modules/trust-tasks/module/triggerLink'
import { testIdWithKey } from '../../../utils/testable'
import AgentDetailsScreen from '../AgentDetailsScreen'
import AgentMemoriesScreen from '../AgentMemoriesScreen'
import AiAgentsScreen, { LIST_LOAD_WAIT_MS } from '../AiAgentsScreen'
import ConnectAgentScreen, { AgentScanCamera } from '../ConnectAgentScreen'
import { vtaAgent, type VtiApproval } from '../../../modules/trust-tasks/module/vtaAgent'
import { holdForScan, isHeldForScan, releaseScanHold } from '../../../modules/trust-tasks/module/scanHeldRequests'
import { hcpApproval } from '../../../modules/connected-agents/hcp/__tests__/fixtures/hcpApproval'
import AgentDetailsView from '../../../modules/connected-agents/screens/AgentDetailsView'
import ConnectedView from '../../../modules/connected-agents/screens/ConnectedView'
import { formatAgentTime, retryPendingTitle } from '../AgentDetailsScreen'
import { hcpAnswersView } from '../../../modules/connected-agents/hcp/answersOn/view'
import { HCP_DIRECTIVES_SET } from '../../../modules/connected-agents/hcp/answersOn/directive'
import { HCP_LANE_TASKS } from '../../../modules/connected-agents/hcp/hcpServed'
import { hcpText } from '../../../modules/connected-agents/hcp/copy'
import { HCP_WAIT_SHOWN_MS } from '../../../modules/connected-agents/hcp/screens/HcpConnectFlowView'
import { removalsForTests } from '../../../modules/connected-agents/removals'
import HcpAgentDetailsScreen from '../HcpAgentDetailsScreen'
import HcpConnectScreen, { hcpNamePrefill } from '../HcpConnectScreen'
import HcpNewMemoryScreen, { hcpMemoryLanguageOf } from '../HcpNewMemoryScreen'
import HcpWhatItSawScreen from '../HcpWhatItSawScreen'
import YourProfileScreen from '../YourProfileScreen'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
jest.mock('react-native-toast-message', () => ({ __esModule: true, default: { show: jest.fn(), hide: jest.fn() } }))
// The tab's list: by default as the Developer switch drew it (HCP on means a VTA that serves the lane); a test may
// set the lane itself (hcpServed.test and useHcpLane.test cover the discovery).
const mockLane: { current?: 'checking' | 'hcp' | 'base' } = {}
// A pull asks the VTA again whether it serves the lane: useHcpLane.test covers the ask itself.
const mockPullRecheck = jest.fn()
jest.mock('../../../modules/connected-agents/hcp/useHcpLane', () => ({
  useHcpLane: () =>
    mockLane.current ??
    (jest.requireActual('../../../modules/connected-agents/hcp/hcpFlag').isHcpEnabled() ? 'hcp' : 'base'),
  useHcpPullRecheck: () => mockPullRecheck,
}))
jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))

const BROOK_IDENTITY = { did: 'did:web:brook', name: 'Brook' }
// "Belongs to"'s name (F6), as a fake each test may set; undefined (not read) unless one does.
const mockOwnerName: { current?: string } = {}
jest.mock('../../../modules/connected-agents/ownerName', () => ({ useAgentOwnerName: () => mockOwnerName.current }))
// Each persona as the person sees it (283.9), as a fake: by DID, with the VTA each record names.
type MockDisplay = { did: string; name: string; community?: string; since?: string }
const mockNamed: {
  byDid: Record<string, MockDisplay>
  vta: Record<string, string>
  ready: boolean
  failed: boolean
  refresh: jest.Mock
} = {
  byDid: {},
  vta: {},
  ready: true,
  failed: false,
  refresh: jest.fn(),
}
jest.mock('../../../modules/connected-agents/usePersonaNames', () => ({
  usePersonaNames: () => ({
    ready: mockNamed.ready,
    failed: mockNamed.failed,
    displaysOf: (dids: string[]) => dids.map((did) => mockNamed.byDid[did]).filter(Boolean),
    displayOf: (did: string) => mockNamed.byDid[did],
    vtaOf: (did: string) => mockNamed.vta[did],
    refresh: () => mockNamed.refresh(),
  }),
}))
// The hooks, as fakes each test sets (`mock` names, so the factory below may read them).
const mockHooks: Record<string, jest.Mock> = {}
jest.mock('../../../modules/connected-agents/ConnectedAgentsProvider', () => {
  const names = [
    'useAgentConnections',
    'useAgentConnection',
    'useAgentActions',
    'useAgentContacts',
    'useAgentPairing',
    'useConnectGuard',
    'useMemories',
    'useListedMemories',
    'useMemoryCounts',
    'useMemoryNamesFailed',
    'usePersonas',
    'usePersonaList',
    'useKeepConnectedOffered',
    'useAnswersOthers',
    'useRevokeDeps',
    'useDeleteMemory',
    'useConnectedAgentsServices',
    'useOptionalConnectedAgentsServices',
  ]
  return Object.fromEntries(names.map((n) => [n, (...args: unknown[]) => mockHooks[n](...args)]))
})
// The HCP hooks, as fakes too: the real ones need the HCP ports, which `ConnectedAgentsRoot` builds only with HCP on.
jest.mock('../../../modules/connected-agents/hcp/hooks', () => {
  const names = [
    'useHcpConnections',
    'useHcpPorts',
    'useHcpApproveFlow',
    'useHcpActions',
    'useHcpNoticePoll',
    'useHcpWhatItSaw',
    'useHcpReadNotes',
    'useHcpAnswers',
  ]
  const { hcpAnswersTarget } = jest.requireActual('../../../modules/connected-agents/hcp/hooks')
  return {
    hcpAnswersTarget,
    ...Object.fromEntries(names.map((n) => [n, (...args: unknown[]) => mockHooks[n](...args)])),
  }
})
jest.mock('../../../modules/connected-agents/revoke', () => ({
  ...jest.requireActual('../../../modules/connected-agents/revoke'),
  revokeAgentConnection: jest.fn(),
}))
// The agent chat's service (fb-C4's AgentChatProvider): mounted or not, per test (R3).
let mockChatService: object | undefined
jest.mock('../../../modules/connected-agents/chat/useAgentChat', () => ({
  ...jest.requireActual('../../../modules/connected-agents/chat/useAgentChat'),
  useAgentChatService: () => mockChatService,
}))
// The owner's confirmation (`confirmOwner`): what the four agent-connect confirms ask. The app's older sheet is mocked
// too, as one that would confirm, so that a container going back to it is caught: it must never be asked here.
jest.mock('../../../modules/trust-tasks/module/ownerConfirm', () => ({
  confirmOwner: jest.fn(async () => ({ ok: true })),
  // The lock HcpConnect's Approve names ("Approve with Face ID").
  ownerLockKind: jest.fn(async () => 'faceId'),
}))
jest.mock('../../../contexts/biometric-confirmation', () => ({
  requestBiometricConfirmationUI: jest.fn(async () => ({ status: 'confirmed', timestamp: '' })),
}))
jest.mock('../../../components/misc/ScanCamera', () => ({ __esModule: true, default: () => null }))
jest.mock('react-native-permissions', () => ({
  PERMISSIONS: { IOS: { CAMERA: 'camera' }, ANDROID: { CAMERA: 'camera' } },
  RESULTS: { GRANTED: 'granted' },
  request: jest.fn(async () => 'denied'),
}))

// The stack, as far as registration goes: the screens a Navigator was given, fragments opened.
const mockStack: { screens: { name: string; component?: unknown; options?: unknown }[] } = { screens: [] }
jest.mock('@react-navigation/stack', () => {
  const R = jest.requireActual('react')
  const collect = (children: unknown, out: { name: string }[]) =>
    R.Children.forEach(children, (child: { type?: unknown; props?: { name?: string; children?: unknown } }) => {
      if (!child) return
      if (child.type === R.Fragment) collect(child.props?.children, out)
      else if (child.props?.name) out.push(child.props as { name: string })
    })
  return {
    createStackNavigator: () => ({
      Navigator: ({ children }: { children: unknown }) => {
        const out: { name: string }[] = []
        collect(children, out)
        mockStack.screens = out
        return null
      },
      Screen: () => null,
    }),
  }
})
// Contacts' own sources, as fakes: two people, and the VTA the phone administers.
const mockCredentials: { records: unknown[] } = { records: [] }
const mockVta: { did?: string } = {}
jest.mock('../../../modules/openid/context/OpenIDCredentialRecordProvider', () => ({
  OpenIDCredentialRecordProvider: ({ children }: { children: React.ReactNode }) => children,
  useOpenIDCredentials: () => ({ openIdState: { w3cCredentialRecords: mockCredentials.records, isLoading: false } }),
}))
jest.mock('../../../modules/vrc/credentialTypes', () => ({ isPeerVrcCredential: () => true }))
jest.mock('../../../modules/vrc/utils/witnessCredentialUtils', () => ({
  getVerifiedWitnessCredentialsForSubject: () => [],
  extractWitnessInfo: () => undefined,
  hasVrcHardwareAttestation: () => false,
}))
jest.mock('../../../modules/vrc/utils/rcardDisplayUtils', () => ({ resolveContactDisplayInfo: () => ({}) }))
jest.mock('../../../modules/vrc/contacts/useContactLinks', () => ({ useContactLinks: () => new Map() }))
jest.mock('../../../modules/vrc/contacts/useContactFacts', () => ({
  useContactFacts: () => ({ hwVerified: { known: true, value: false } }),
}))
jest.mock('../../../contexts/tour/tour-context', () => ({ useTour: () => ({ start: jest.fn(), stop: jest.fn() }) }))
jest.mock('../../../modules/connected-agents/ConnectedAgentsRoot', () => ({
  ConnectedAgentsRoot: ({ children }: { children: React.ReactNode }) => children,
  administeredVtaDid: () => mockVta.did,
}))

const id = (key: string) => testIdWithKey(key)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)

const NOW = Date.parse('2026-11-28T10:00:00Z')
const agentView = (over: Record<string, unknown> = {}) => ({
  id: 'did:key:agent-1',
  name: 'Notes helper',
  handle: 'notes-helper',
  status: 'connectedUntil',
  expiresAt: NOW + 3_600_000,
  grantType: 'temporary',
  purposes: ['personalisation'],
  keyChanged: false,
  pending: [],
  memories: [{ id: 'keyring-memory-a', name: 'Work' }],
  ownerName: 'Brook',
  ...over,
})

const actions = () => ({
  widen: jest.fn(async () => ({ ok: true })),
  narrow: jest.fn(async () => ({ ok: true })),
  restore: jest.fn(async () => ({ ok: true })),
  retryPending: jest.fn(async () => ({ ok: true })),
  extend: jest.fn(async () => ({ ok: true })),
  remove: jest.fn(async () => ({ ok: true })),
  keepConnected: jest.fn(async () => ({ ok: true })),
})

const DEPS = { store: { marker: 'store' }, vta: { marker: 'vta' } }

/** A translation that prints a key's parameters after it, so a name or a time passed as a parameter can be seen. */
const withKeyParams = () => {
  const t = (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key)
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const i18nModule = require('react-i18next') as typeof reactI18next
  return jest
    .spyOn(i18nModule, 'useTranslation')
    .mockReturnValue({ t, i18n: { language: 'en' } } as unknown as ReturnType<typeof reactI18next.useTranslation>)
}

/** An Alert.alert that presses its destructive button at once: a question confirmed as soon as it is asked. */
const confirmRemove = (_title: string, _body?: string, buttons?: AlertButton[]) => {
  buttons?.find((b) => b.style === 'destructive')?.onPress?.()
}

const navigation = () => ({
  navigate: jest.fn(),
  replace: jest.fn(),
  goBack: jest.fn(),
  addListener: jest.fn(() => () => undefined),
})
type Nav = ReturnType<typeof navigation>
// The list's ScrollView that offers pull to refresh (one per list given a pull).
const pullable = (view: { UNSAFE_getAllByType: (type: typeof ScrollView) => { props: Record<string, any> }[] }) =>
  view.UNSAFE_getAllByType(ScrollView).filter((s) => s.props.refreshControl)
// A pull held until released: the redraw of the phone's records, while the VTA's check is still out.
const heldPull = () => {
  let release: () => void = () => undefined
  const pull = jest.fn(() => new Promise<void>((resolve) => (release = resolve)))
  return { pull, release: () => release() }
}

// #1468's review: "Join a community", then Back, and the screen (still mounted) said "Join a community first". The
// identities, as a list the person can gain one on while away: read again only when `refresh` is called.
const identitiesGainedAway = () => {
  const refresh = jest.fn()
  mockHooks.usePersonaList = jest.fn(() => {
    const [personas, setPersonas] = React.useState<{ did: string; name: string }[]>([])
    const read = React.useCallback(async () => {
      refresh()
      setPersonas([BROOK_IDENTITY])
    }, [])
    return { personas, loading: false, failed: false, refresh: read }
  })
  return refresh
}
// Every focus listener the screen added, called as one return to it.
const focusAgain = (nav: Nav) =>
  act(() => {
    for (const [event, listener] of nav.addListener.mock.calls as unknown as [string, () => void][])
      if (event === 'focus') listener()
  })
// A screen's navigation and route, as far as the containers use them.
const screenProps = (nav: Nav, params?: object) =>
  ({ navigation: nav, route: { key: 'r', name: 'r', params } }) as unknown as { navigation: never; route: never }

let agentActions: ReturnType<typeof actions>

beforeEach(() => {
  ;(Toast.show as jest.Mock).mockClear()
  // The VTA linked now: none, unless a test says otherwise.
  // One services object, as the root mounts one: a new object each render would read the records again each render.
  const services = { listConnections: async () => [], clock: () => Date.now() }
  mockHooks.useConnectedAgentsServices = jest.fn(() => services)
  // The same services where a screen reads them optionally (HcpConnect from Requests: the own agents' bindings).
  mockHooks.useOptionalConnectedAgentsServices = jest.fn(() => mockHooks.useConnectedAgentsServices())
  mockChatService = undefined
  agentActions = actions()
  removalsForTests()
  actWaitForTests()
  const agents = [agentView()]
  mockHooks.useAgentConnections = jest.fn(() => ({
    agents,
    loading: false,
    read: true,
    refresh: jest.fn(async () => undefined),
  }))
  mockHooks.useAgentConnection = jest.fn((agentId: string) => ({
    agent: agents.find((a) => a.id === agentId),
    loading: false,
    refresh: jest.fn(async () => undefined),
  }))
  mockHooks.useAgentActions = jest.fn(() => agentActions)
  mockHooks.useAgentContacts = jest.fn(() => [])
  mockHooks.useConnectGuard = jest.fn(() => 'ok')
  mockHooks.useMemories = jest.fn(() => ({
    memories: [{ id: 'keyring-memory-a', name: 'Work', containsOthers: false }],
    loading: false,
    create: jest.fn(async () => ({ ok: false, code: 'failed' })),
  }))
  mockHooks.useListedMemories = jest.fn(() => ({
    memories: [{ id: 'keyring-memory-a', name: 'Work' }],
    loading: false,
    failed: false,
    refresh: jest.fn(async () => undefined),
  }))
  mockHooks.useMemoryCounts = jest.fn(() => [])
  mockHooks.useMemoryNamesFailed = jest.fn(() => ({ failed: false, retry: jest.fn(async () => undefined) }))
  mockHooks.usePersonas = jest.fn(() => [{ did: 'did:web:brook', name: 'Brook' }])
  mockHooks.usePersonaList = jest.fn(() => ({
    personas: [{ did: 'did:web:brook', name: 'Brook' }],
    loading: false,
    failed: false,
    refresh: jest.fn(async () => undefined),
  }))
  mockNamed.byDid = { 'did:web:brook': { did: 'did:web:brook', name: 'Brook' } }
  mockNamed.vta = {}
  mockNamed.ready = true
  mockNamed.failed = false
  mockNamed.refresh = jest.fn()
  mockHooks.useKeepConnectedOffered = jest.fn(() => false)
  // With the rooms switch on, the details also mount "Answers other people" (7.14), which reads this hook.
  mockHooks.useAnswersOthers = jest.fn(() => ({ value: false, offered: false, pending: false, set: jest.fn() }))
  // A queued answer one test leaves unconsumed must not reach the next: every test starts from a confirmed owner.
  ;(confirmOwner as jest.Mock).mockReset().mockImplementation(async () => ({ ok: true }))
  ;(requestBiometricConfirmationUI as jest.Mock)
    .mockReset()
    .mockImplementation(async () => ({ status: 'confirmed', timestamp: '' }))
  mockHooks.useRevokeDeps = jest.fn(() => DEPS)
  mockHooks.useDeleteMemory = jest.fn(() => ({
    preview: jest.fn(async () => ({
      ok: true,
      count: { ok: true, count: 3, complete: true },
      overWarning: false,
      agents: [],
    })),
    remove: jest.fn(async () => ({ ok: true, recordsNotUpdated: 0 })),
  }))
  ;(revokeAgentConnection as jest.Mock).mockReset()
})

describe('AiAgentsScreen', () => {
  // Alberto, 283.13: pull to refresh on Your agents. The spinner stops once the phone's records are drawn again
  // (`pull`), not when the VTA's check ends.
  it("a pull on Your agents calls the hook's pull, and the spinner stops when it resolves", async () => {
    const held = heldPull()
    const refresh = jest.fn(async () => undefined)
    mockHooks.useAgentConnections = jest.fn(() => ({
      agents: [agentView()],
      loading: false,
      read: true,
      refresh,
      pull: held.pull,
    }))
    const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
    const [scroll] = pullable(view)
    expect(scroll.props.refreshControl.props.refreshing).toBe(false)
    act(() => scroll.props.refreshControl.props.onRefresh())
    expect(held.pull).toHaveBeenCalledTimes(1)
    expect(refresh).not.toHaveBeenCalled()
    expect(pullable(view)[0].props.refreshControl.props.refreshing).toBe(true)
    await act(async () => held.release())
    await waitFor(() => expect(pullable(view)[0].props.refreshControl.props.refreshing).toBe(false))
  })

  it('CONTROL: a list given no pull offers none', () => {
    const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
    expect(pullable(view)).toEqual([])
  })

  it('draws the list from useAgentConnections, and Open and Connect go where they say', () => {
    const nav = navigation()
    const view = show(<AiAgentsScreen {...screenProps(nav)} />)
    expect(view.getByTestId(id('AgentList'))).toBeTruthy()
    expect(view.getByText('Notes helper')).toBeTruthy()
    fireEvent.press(view.getByTestId(id('AgentRowOpen')))
    expect(nav.navigate).toHaveBeenCalledWith(Screens.AgentDetails, {
      agentId: 'did:key:agent-1',
      name: 'Notes helper',
    })
    fireEvent.press(view.getByTestId(id('AgentListConnect')))
    expect(nav.navigate).toHaveBeenCalledWith(Screens.ConnectAgent)
  })

  // #1271's review: the agents could not be read (the first listing threw), so the screen draws no list and never
  // "No agents connected yet.", as before the line existed.
  it('a list that could not be read is never told as empty', () => {
    mockHooks.useAgentConnections = jest.fn(() => ({ agents: [], loading: false, read: false, refresh: jest.fn() }))
    const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
    expect(view.getByTestId(id('AgentList'))).toBeTruthy()
    expect(view.queryByTestId(id('AgentListNone'))).toBeNull()
    expect(view.getByTestId(id('AgentListConnect'))).toBeTruthy()
  })

  // 283.7: a read that ended with nothing read drew a blank list, with no word and no way to read it again.
  it('a list that could not be read says so, with Try again, which reads it again', () => {
    const refresh = jest.fn(async () => undefined)
    mockHooks.useAgentConnections = jest.fn(() => ({ agents: [], loading: false, read: false, refresh }))
    const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
    expect(view.getByTestId(id('AgentListFailed'))).toBeTruthy()
    expect(view.getByText('ConnectedAgents.ListLoadFailed')).toBeTruthy()
    expect(view.queryByTestId(id('AgentListLoading'))).toBeNull()
    fireEvent.press(view.getByTestId(id('AgentListTryAgain')))
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  // eb (283.x): the first-time tab, from this VTA's identity list.
  describe('the first-time tab', () => {
    const empty = () =>
      (mockHooks.useAgentConnections = jest.fn(() => ({ agents: [], loading: false, read: true, refresh: jest.fn() })))
    const identities = (over: object) =>
      (mockHooks.usePersonaList = jest.fn(() => ({
        personas: [],
        loading: false,
        failed: false,
        refresh: jest.fn(),
        ...over,
      })))

    it('with an identity on this VTA: what an agent is and the two steps, before Connect', () => {
      empty()
      const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
      expect(view.getByTestId(id('AgentListSetup'))).toBeTruthy()
      expect(view.getAllByTestId(id('AgentListSetupStep'))).toHaveLength(2)
      expect(view.queryByTestId(id('AgentNoPersona'))).toBeNull()
    })

    it('this VTA lists no identity, read to the end: how to get one, in place of the steps', () => {
      empty()
      identities({ personas: [] })
      const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
      expect(view.getByTestId(id('AgentNoPersona'))).toBeTruthy()
      expect(view.getByTestId(id('AgentNoPersonaJoin'))).toBeTruthy()
      expect(view.queryByTestId(id('AgentListSetup'))).toBeNull()
      // IN-1240: both ways into My VTA go to the Settings tab, with Settings under it, never the root's Settings stack.
      const root = useNavigation()
      ;(root.navigate as jest.Mock).mockClear()
      fireEvent.press(view.getByTestId(id('AgentOpenMyVta')))
      fireEvent.press(view.getByTestId(id('AgentNoPersonaJoin')))
      expect((root.navigate as jest.Mock).mock.calls).toEqual([
        [Stacks.TabStack, { screen: TabStacks.SettingStack, params: { screen: Screens.MyVta, initial: false } }],
        [
          Stacks.TabStack,
          {
            screen: TabStacks.SettingStack,
            params: { screen: Screens.MyVta, initial: false, params: { screen: Screens.VtiJoin, initial: false } },
          },
        ],
      ])
    })

    it('no identity, then one joined while away: on the return the identities are read again and the steps show', async () => {
      empty()
      const readAgain = identitiesGainedAway()
      const nav = navigation()
      const view = show(<AiAgentsScreen {...screenProps(nav)} />)
      expect(view.getByTestId(id('AgentNoPersona'))).toBeTruthy()
      // The first focus is the mount's own read: nothing read again.
      await focusAgain(nav)
      expect(readAgain).not.toHaveBeenCalled()
      expect(view.getByTestId(id('AgentNoPersona'))).toBeTruthy()
      // Back from joining.
      await focusAgain(nav)
      expect(readAgain).toHaveBeenCalledTimes(1)
      expect(view.queryByTestId(id('AgentNoPersona'))).toBeNull()
      expect(view.getByTestId(id('AgentListSetup'))).toBeTruthy()
    })

    it('CONTROL: identities still being read, or a read that failed, never say "no community": the steps', () => {
      empty()
      identities({ loading: true })
      const reading = show(<AiAgentsScreen {...screenProps(navigation())} />)
      expect(reading.getByTestId(id('AgentListSetup'))).toBeTruthy()
      expect(reading.queryByTestId(id('AgentNoPersona'))).toBeNull()
      reading.unmount()
      identities({ failed: true })
      const failed = show(<AiAgentsScreen {...screenProps(navigation())} />)
      expect(failed.getByTestId(id('AgentListSetup'))).toBeTruthy()
      expect(failed.queryByTestId(id('AgentNoPersona'))).toBeNull()
    })
  })

  it('// control: a list read and empty says "No agents connected yet."', () => {
    mockHooks.useAgentConnections = jest.fn(() => ({ agents: [], loading: false, read: true, refresh: jest.fn() }))
    const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
    expect(view.getByTestId(id('AgentListNone'))).toBeTruthy()
    expect(view.getByText('ConnectedAgents.NoAgentsYet')).toBeTruthy()
    expect(view.queryByTestId(id('AgentListFailed'))).toBeNull()
  })

  it('shows the loading state while the first listing is read', () => {
    mockHooks.useAgentConnections = jest.fn(() => ({ agents: [], loading: true, refresh: jest.fn() }))
    const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
    expect(view.getByTestId(id('AgentListLoading'))).toBeTruthy()
  })

  // 283.7: the list spun until the app restarted, behind a read that never answered.
  describe('a read still running after the wait', () => {
    const spinning = (refresh = jest.fn(async () => undefined)) => {
      mockHooks.useAgentConnections = jest.fn(() => ({ agents: [], loading: true, read: false, refresh }))
      return refresh
    }
    beforeEach(() => jest.useFakeTimers())
    afterEach(() => jest.useRealTimers())

    it("says it couldn't load, with Try again; Try again reads again and waits again", () => {
      const refresh = spinning()
      const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
      act(() => jest.advanceTimersByTime(LIST_LOAD_WAIT_MS))
      expect(view.getByTestId(id('AgentListFailed'))).toBeTruthy()
      expect(view.queryByTestId(id('AgentListLoading'))).toBeNull()
      expect(view.getByTestId(id('AgentListConnect'))).toBeTruthy()
      fireEvent.press(view.getByTestId(id('AgentListTryAgain')))
      expect(refresh).toHaveBeenCalledTimes(1)
      // Read again: the spinner, for a whole wait, then the line again.
      expect(view.getByTestId(id('AgentListLoading'))).toBeTruthy()
      act(() => jest.advanceTimersByTime(LIST_LOAD_WAIT_MS - 1))
      expect(view.queryByTestId(id('AgentListFailed'))).toBeNull()
      act(() => jest.advanceTimersByTime(1))
      expect(view.getByTestId(id('AgentListFailed'))).toBeTruthy()
    })

    it('CONTROL: just inside the wait, still the spinner', () => {
      spinning()
      const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
      act(() => jest.advanceTimersByTime(LIST_LOAD_WAIT_MS - 1))
      expect(view.getByTestId(id('AgentListLoading'))).toBeTruthy()
      expect(view.queryByTestId(id('AgentListFailed'))).toBeNull()
    })

    it('a read that lands after the line: the list replaces it', () => {
      spinning()
      const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
      act(() => jest.advanceTimersByTime(LIST_LOAD_WAIT_MS))
      expect(view.getByTestId(id('AgentListFailed'))).toBeTruthy()
      mockHooks.useAgentConnections = jest.fn(() => ({
        agents: [agentView()],
        loading: false,
        read: true,
        refresh: jest.fn(),
      }))
      view.rerender(
        <BasicAppContext>
          <AiAgentsScreen {...screenProps(navigation())} />
        </BasicAppContext>
      )
      expect(view.queryByTestId(id('AgentListFailed'))).toBeNull()
      expect(view.getByText('Notes helper')).toBeTruthy()
    })
  })

  it("Revoke on a row opens the details' Revoke sheet, whose Revoke is the routed call", async () => {
    ;(revokeAgentConnection as jest.Mock).mockResolvedValue({ kind: 'revoked' })
    const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
    fireEvent.press(view.getByTestId(id('AgentRowRevoke')))
    fireEvent.press(view.getByTestId(id('RevokeAgentConfirm')))
    await waitFor(() => expect(revokeAgentConnection).toHaveBeenCalledWith(DEPS, 'did:key:agent-1'))
    await waitFor(() => expect(view.queryByTestId(id('RevokeAgentSheet'))).toBeNull())
  })

  it("the Revoke sheet's words follow whether the agent was added to a room", () => {
    for (const [hasRooms, words] of [
      [true, 'ConnectedAgents.RevokeBody'],
      [undefined, 'ConnectedAgents.RevokeBodyNoRooms'],
    ] as const) {
      mockHooks.useAgentConnections = jest.fn(() => ({
        agents: [agentView(hasRooms ? { hasRooms } : {})],
        loading: false,
        read: true,
        refresh: jest.fn(),
      }))
      const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
      fireEvent.press(view.getByTestId(id('AgentRowRevoke')))
      expect(view.getByTestId(id('RevokeAgentBody'))).toHaveTextContent(new RegExp(`^${words}$`))
      view.unmount()
    }
  })

  it('Connect again opens Connect an agent from the expired agent', () => {
    mockHooks.useAgentConnections = jest.fn(() => ({
      agents: [agentView({ status: 'expired', expiresAt: NOW - 1 })],
      loading: false,
      refresh: jest.fn(),
    }))
    const nav = navigation()
    const view = show(<AiAgentsScreen {...screenProps(nav)} />)
    fireEvent.press(view.getByTestId(id('AgentRowConnectAgain')))
    expect(nav.navigate).toHaveBeenCalledWith(Screens.ConnectAgent, { againFrom: 'did:key:agent-1' })
    // Remove on an expired agent asks first (12-05): confirmed here.
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(confirmRemove)
    try {
      fireEvent.press(view.getByTestId(id('AgentRowRemove')))
      expect(alert).toHaveBeenCalledTimes(1)
      expect(agentActions.remove).toHaveBeenCalledWith('did:key:agent-1')
    } finally {
      alert.mockRestore()
    }
  })
})

// IN-1281: Remove took a while and showed nothing, and a second press sent it again. One state per record, for every
// screen that draws it (removals.ts).
describe('Remove, while it runs', () => {
  // Remove on an expired agent asks first (12-05): always confirmed here, so what is under test is the removal itself.
  let confirmed: jest.SpyInstance
  beforeEach(() => {
    confirmed = jest.spyOn(Alert, 'alert').mockImplementation(confirmRemove)
  })
  afterEach(() => confirmed.mockRestore())

  const A = 'did:key:agent-1'
  const B = 'did:key:agent-2'
  const expired = (over: object = {}) => agentView({ status: 'expired', expiresAt: NOW - 1, ...over })
  const listOf = (agents: unknown[], over: object = {}) => {
    mockHooks.useAgentConnections = jest.fn(() => ({
      agents,
      loading: false,
      read: true,
      refresh: jest.fn(async () => undefined),
      ...over,
    }))
  }
  const list = (nav = navigation()) => show(<AiAgentsScreen {...screenProps(nav)} />)
  const detailsOf = (agent: unknown, over: object = {}) => {
    mockHooks.useAgentConnection = jest.fn(() => ({
      agent,
      loading: false,
      refresh: jest.fn(async () => undefined),
      actNames: [],
      rooms: [],
      ...over,
    }))
  }
  const Details = ({ nav, agentId = A }: { nav: Nav; agentId?: string }) => (
    <BasicAppContext>
      <AgentDetailsScreen {...screenProps(nav, { agentId, name: 'Notes helper' })} />
    </BasicAppContext>
  )
  // A removal that answers when told to.
  const held = () => {
    let answer: (value: unknown) => void = () => undefined
    let fail: (error: unknown) => void = () => undefined
    ;(agentActions.remove as jest.Mock).mockClear()
    ;(agentActions.remove as jest.Mock).mockImplementationOnce(
      () =>
        new Promise((resolve, reject) => {
          answer = resolve
          fail = reject
        })
    )
    return {
      // Told, and what follows drawn.
      answer: async (value: unknown) => {
        await act(async () => answer(value))
        await act(async () => undefined)
      },
      fail: async () => {
        await act(async () => fail(new Error('no answer')))
        await act(async () => undefined)
      },
    }
  }
  const pressRemove = async (view: ReturnType<typeof render>, key: string) => {
    fireEvent.press(view.getByTestId(id(key)))
    await act(async () => undefined)
  }
  // The button's own press, twice before anything is redrawn: fireEvent would not press one that is disabled by then.
  const pressTwice = async (view: ReturnType<typeof render>, key: string) => {
    const [button] = view.UNSAFE_root.findAll(
      (node) => node.props.testID === id(key) && typeof node.props.onPress === 'function'
    )
    const { onPress } = button.props as { onPress: () => void }
    await act(async () => {
      onPress()
      onPress()
    })
  }
  const never = () => ({ refresh: jest.fn(() => new Promise<void>(() => undefined)) })

  beforeEach(() => {
    removalsForTests()
    actWaitForTests()
    listOf([expired()])
    detailsOf(expired())
  })
  afterAll(() => {
    removalsForTests()
    actWaitForTests()
  })

  describe('one removal, whichever screens show the agent', () => {
    it('pressed twice on the list: sent once, "Removing…", and no button of the row can be pressed', async () => {
      const { answer } = held()
      const nav = navigation()
      const view = list(nav)
      await pressTwice(view, 'AgentRowRemove')
      expect(agentActions.remove).toHaveBeenCalledTimes(1)
      expect(view.getByTestId(id('AgentRowRemove'))).toHaveTextContent('ConnectedAgents.Removing')
      expect(view.getByTestId(id('AgentRowRemove')).props.accessibilityState).toMatchObject({
        disabled: true,
        busy: true,
      })
      fireEvent.press(view.getByTestId(id('AgentRowConnectAgain')))
      expect(nav.navigate).not.toHaveBeenCalled()
      expect(view.getByText('Notes helper')).toBeTruthy()
      await answer({ ok: true })
    })

    it('pressed twice on the details: sent once, busy to a screen reader, and "Connect again" cannot be pressed', async () => {
      const { answer } = held()
      const nav = navigation()
      const view = render(<Details nav={nav} />)
      await pressTwice(view, 'AgentDetailsRemove')
      expect(agentActions.remove).toHaveBeenCalledTimes(1)
      expect(view.getByTestId(id('AgentDetailsRemoving'))).toBeTruthy()
      expect(view.getByTestId(id('AgentDetailsRemove')).props.accessibilityState).toMatchObject({
        disabled: true,
        busy: true,
      })
      fireEvent.press(view.getByTestId(id('AgentDetailsConnectAgain')))
      expect(nav.navigate).not.toHaveBeenCalled()
      await answer({ ok: true })
    })

    it('started on the list, then the details opened: busy there too, and sent once', async () => {
      const { answer } = held()
      await pressRemove(list(), 'AgentRowRemove')
      const details = render(<Details nav={navigation()} />)
      expect(details.getByTestId(id('AgentDetailsRemoving'))).toBeTruthy()
      await pressTwice(details, 'AgentDetailsRemove')
      expect(agentActions.remove).toHaveBeenCalledTimes(1)
      await answer({ ok: true })
    })

    it('started on the details, then back to the list: busy there too, and sent once', async () => {
      const { answer } = held()
      const details = render(<Details nav={navigation()} />)
      await pressRemove(details, 'AgentDetailsRemove')
      details.unmount()
      const view = list()
      expect(view.getByTestId(id('AgentRowRemoving'))).toBeTruthy()
      await pressTwice(view, 'AgentRowRemove')
      expect(agentActions.remove).toHaveBeenCalledTimes(1)
      await answer({ ok: true })
    })

    it('the tab left and rebuilt: still busy, sent once, and its end reaches the new screen', async () => {
      const { answer } = held()
      const first = list()
      await pressRemove(first, 'AgentRowRemove')
      first.unmount()
      const again = list()
      expect(again.getByTestId(id('AgentRowRemoving'))).toBeTruthy()
      await pressTwice(again, 'AgentRowRemove')
      expect(agentActions.remove).toHaveBeenCalledTimes(1)
      await answer({ ok: false, code: 'revokeNotConfirmed' })
      expect(again.queryByTestId(id('AgentRowRemoving'))).toBeNull()
      expect(again.getByTestId(id('AgentRowRemoveLine'))).toBeTruthy()
    })

    it('two rows: only the one being removed is busy', async () => {
      listOf([expired(), expired({ id: B, name: 'Study buddy' })])
      const { answer } = held()
      const view = list()
      fireEvent.press(view.getAllByTestId(id('AgentRowRemove'))[0])
      await act(async () => undefined)
      expect(view.getAllByTestId(id('AgentRowRemoving'))).toHaveLength(1)
      const [one, two] = view.getAllByTestId(id('AgentRowRemove'))
      expect(one).toHaveTextContent('ConnectedAgents.Removing')
      expect(two).toHaveTextContent('ConnectedAgents.Remove')
      fireEvent.press(two)
      expect((agentActions.remove as jest.Mock).mock.calls).toEqual([[A], [B]])
      await answer({ ok: true })
    })
  })

  describe('when it ends', () => {
    it.each([
      ['answers it was not removed', 'answer'],
      ['rejects', 'fail'],
    ])(
      'it %s: both screens are free at once, with the reason, while the read after it has not answered',
      async (_, how) => {
        listOf([expired()], never())
        detailsOf(expired(), never())
        const removal = held()
        const view = list()
        // Pressed on the list, then its details opened, as the app's pages are.
        await pressRemove(view, 'AgentRowRemove')
        expect(agentActions.remove).toHaveBeenCalledTimes(1)
        const nav = navigation()
        const details = render(<Details nav={nav} />)
        expect(details.getByTestId(id('AgentDetailsRemoving'))).toBeTruthy()
        await (how === 'answer' ? removal.answer({ ok: false, code: 'revokeNotConfirmed' }) : removal.fail())
        expect(view.queryByTestId(id('AgentRowRemoving'))).toBeNull()
        expect(view.getByTestId(id('AgentRowRemoveLine'))).toBeTruthy()
        expect(details.queryByTestId(id('AgentDetailsRemoving'))).toBeNull()
        expect(details.getByTestId(id('AgentDetailsRemoveLine'))).toBeTruthy()
        expect(nav.goBack).not.toHaveBeenCalled()
        fireEvent.press(details.getByTestId(id('AgentDetailsConnectAgain')))
        expect(nav.navigate).toHaveBeenCalled()
      }
    )

    it('it throws before giving a promise: told as any other, and free again', async () => {
      ;(agentActions.remove as jest.Mock).mockImplementationOnce(() => {
        throw new Error('at once')
      })
      const view = list()
      await pressRemove(view, 'AgentRowRemove')
      expect(view.queryByTestId(id('AgentRowRemoving'))).toBeNull()
      expect(view.getByTestId(id('AgentRowRemoveLine'))).toBeTruthy()
    })

    it.each([
      ['the last agent', [expired()], 0],
      ['one of two', [expired(), expired({ id: B, name: 'Study buddy' })], 1],
    ])(
      'removed, %s: its row goes at once, never "Removing…" while the read after it has not answered',
      async (_, agents, left) => {
        listOf(agents, never())
        const { answer } = held()
        const view = list()
        fireEvent.press(view.getAllByTestId(id('AgentRowRemove'))[0])
        await answer({ ok: true })
        expect(view.queryByTestId(id('AgentRowRemoving'))).toBeNull()
        expect(view.queryAllByTestId(id('AgentRow'))).toHaveLength(left as number)
      }
    )

    it('the last agent removed, the list read with the VTA on this visit: no spinner and no failure while it is read again', async () => {
      listOf([expired()], never())
      const { answer } = held()
      const nav = navigation()
      const view = list(nav)
      fireEvent.press(view.getByTestId(id('AgentRowRemove')))
      // The read that follows has not answered: the list is loading, and holds what it held.
      listOf([expired()], { ...never(), loading: true })
      await answer({ ok: true })
      expect(view.queryAllByTestId(id('AgentRow'))).toHaveLength(0)
      expect(view.queryByTestId(id('AgentListFailed'))).toBeNull()
      expect(view.queryByTestId(id('AgentListLoading'))).toBeNull()
      fireEvent.press(view.getByTestId(id('AgentListConnect')))
      expect(nav.navigate).toHaveBeenCalledWith(Screens.ConnectAgent)
    })

    it('it fails unseen, and the agent is connected again: the list does not say why', async () => {
      const { answer } = held()
      const first = list()
      await pressRemove(first, 'AgentRowRemove')
      first.unmount()
      await answer({ ok: false, code: 'revokeNotConfirmed' })
      mockHooks.useAgentPairing = jest.fn(() => ({
        state: {
          phase: 'confirmed',
          agent: { agentDid: A, name: 'Notes helper', expiresAt: '2099-01-01T12:00:00.000Z' },
        },
        start: jest.fn(),
        scan: jest.fn(),
        enterNumber: jest.fn(),
        approve: jest.fn(),
        cancel: jest.fn(),
      }))
      show(<ConnectAgentScreen {...screenProps(navigation())} />).unmount()
      const again = list()
      await act(async () => undefined)
      expect(again.queryByTestId(id('AgentRowRemoveLine'))).toBeNull()
    })

    it('it fails with no screen open: the list says why when it is drawn again', async () => {
      const { answer } = held()
      const first = list()
      await pressRemove(first, 'AgentRowRemove')
      first.unmount()
      await answer({ ok: false, code: 'revokeNotConfirmed' })
      const again = list()
      await act(async () => undefined)
      expect(again.getByTestId(id('AgentRowRemoveLine'))).toBeTruthy()
      expect(again.queryByTestId(id('AgentRowRemoving'))).toBeNull()
    })

    it('an agent connected again under the same record id is drawn, once a list was read without it', async () => {
      const { answer } = held()
      const view = list()
      await pressRemove(view, 'AgentRowRemove')
      await answer({ ok: true })
      const redraw = async () => {
        view.rerender(
          <BasicAppContext>
            <AiAgentsScreen {...screenProps(navigation())} />
          </BasicAppContext>
        )
        await act(async () => undefined)
      }
      listOf([])
      await redraw()
      listOf([expired()])
      await redraw()
      expect(view.getAllByTestId(id('AgentRow'))).toHaveLength(1)
    })
  })

  describe('the details and going back', () => {
    it('removed while they are shown: back once', async () => {
      const { answer } = held()
      const nav = navigation()
      await pressRemove(render(<Details nav={nav} />), 'AgentDetailsRemove')
      expect(nav.goBack).not.toHaveBeenCalled()
      await answer({ ok: true })
      expect(nav.goBack).toHaveBeenCalledTimes(1)
    })

    it('removed after they were left: no second back', async () => {
      const { answer } = held()
      const nav = navigation()
      const details = render(<Details nav={nav} />)
      await pressRemove(details, 'AgentDetailsRemove')
      details.unmount()
      await answer({ ok: true })
      expect(nav.goBack).not.toHaveBeenCalled()
    })

    it('removed while another screen is above them: no back from there, and one when they are returned to', async () => {
      const { answer } = held()
      let focused = true
      const focus: (() => void)[] = []
      const nav = {
        ...navigation(),
        isFocused: () => focused,
        addListener: jest.fn((event: string, listener: () => void) => {
          if (event === 'focus') focus.push(listener)
          return () => undefined
        }),
      }
      await pressRemove(render(<Details nav={nav as unknown as Nav} />), 'AgentDetailsRemove')
      focused = false
      await answer({ ok: true })
      expect(nav.goBack).not.toHaveBeenCalled()
      focused = true
      act(() => focus.forEach((listener) => listener()))
      expect(nav.goBack).toHaveBeenCalledTimes(1)
    })

    it("the screen reused for another agent: not busy with the first one's removal, not closed by its end, none of its lines", async () => {
      const { answer } = held()
      const nav = navigation()
      const details = render(<Details nav={nav} />)
      await pressRemove(details, 'AgentDetailsRemove')
      detailsOf(expired({ id: B, name: 'Study buddy' }))
      details.rerender(<Details nav={nav} agentId={B} />)
      await act(async () => undefined)
      expect(details.queryByTestId(id('AgentDetailsRemoving'))).toBeNull()
      await answer({ ok: true })
      expect(nav.goBack).not.toHaveBeenCalled()
      // Its own removal still closes it.
      await pressRemove(details, 'AgentDetailsRemove')
      expect(nav.goBack).toHaveBeenCalledTimes(1)
    })

    it('the screen reused after the first one went: the next removal goes back too', async () => {
      const nav = navigation()
      const details = render(<Details nav={nav} />)
      await pressRemove(details, 'AgentDetailsRemove')
      await act(async () => undefined)
      expect(nav.goBack).toHaveBeenCalledTimes(1)
      detailsOf(expired({ id: B, name: 'Study buddy' }))
      details.rerender(<Details nav={nav} agentId={B} />)
      await act(async () => undefined)
      expect(nav.goBack).toHaveBeenCalledTimes(1)
      await pressRemove(details, 'AgentDetailsRemove')
      await act(async () => undefined)
      expect(nav.goBack).toHaveBeenCalledTimes(2)
    })

    it("the screen reused for another agent: the first one's reason is not shown for it", async () => {
      const { answer } = held()
      const nav = navigation()
      const details = render(<Details nav={nav} />)
      await pressRemove(details, 'AgentDetailsRemove')
      await answer({ ok: false, code: 'revokeNotConfirmed' })
      expect(details.getByTestId(id('AgentDetailsRemoveLine'))).toBeTruthy()
      detailsOf(expired({ id: B, name: 'Study buddy' }))
      details.rerender(<Details nav={nav} agentId={B} />)
      await act(async () => undefined)
      expect(details.queryByTestId(id('AgentDetailsRemoveLine'))).toBeNull()
    })
  })
})

describe('what is open on the list holds a code that arrives', () => {
  it('the Revoke sheet, for as long as it is open', () => {
    const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
    expect(agentCodeOnHold()).toBe(false)
    fireEvent.press(view.getByTestId(id('AgentRowRevoke')))
    expect(agentCodeOnHold()).toBe(true)
    view.unmount()
    expect(agentCodeOnHold()).toBe(false)
  })
})

// Extend from the LIST: the same sheet and the same phone check as from the details, and nothing is sent before both.
// The list's other acts give an agent nothing more: Revoke and Remove take access away, and "Connect again" starts a
// new connect with its own approval. Extend is the list's one act that gives.
describe('AiAgentsScreen: Extend from a row', () => {
  const list = () => show(<AiAgentsScreen {...screenProps(navigation())} />)
  const pressExtend = (view: ReturnType<typeof render>) => fireEvent.press(view.getByTestId(id('AgentRowExtend')))

  it('while its sheet is open, a code that arrives waits (IN-1283)', () => {
    const view = list()
    expect(agentCodeOnHold()).toBe(false)
    pressExtend(view)
    expect(view.getByTestId(id('ExtendSheet'))).toBeTruthy()
    expect(agentCodeOnHold()).toBe(true)
    view.unmount()
    expect(agentCodeOnHold()).toBe(false)
  })
  beforeEach(() => (confirmOwner as jest.Mock).mockClear())

  it("the row's Extend opens the sheet and sends nothing: nothing is asked of the phone, nothing is extended", () => {
    const view = list()
    pressExtend(view)
    expect(view.getByTestId(id('ExtendSheet'))).toBeTruthy()
    expect(confirmOwner).not.toHaveBeenCalled()
    expect(agentActions.extend).not.toHaveBeenCalled()
  })

  it("the sheet's Extend asks the phone, and only its yes extends, once", async () => {
    let answer: (value: { ok: boolean }) => void = () => undefined
    ;(confirmOwner as jest.Mock).mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    const view = list()
    pressExtend(view)
    await act(async () => {
      fireEvent.press(view.getByTestId(id('ExtendSheetConfirm')))
    })
    // The phone is asking, and has not answered: still nothing is sent.
    expect(confirmOwner).toHaveBeenCalledTimes(1)
    expect(agentActions.extend).not.toHaveBeenCalled()
    await act(async () => answer({ ok: true }))
    await waitFor(() => expect(agentActions.extend).toHaveBeenCalledTimes(1))
    expect(agentActions.extend).toHaveBeenCalledWith('did:key:agent-1')
  })

  it.each([
    ['cancelled', { ok: false, reason: 'cancelled' }],
    ['a failed check', { ok: false, reason: 'failed' }],
    ['no screen lock', { ok: false, reason: 'unavailable' }],
    ['an answer that is not ok: true', { ok: 'true' }],
    ['no answer', undefined],
  ])('from the list, %s on the phone extends nothing', async (_name, answer) => {
    ;(confirmOwner as jest.Mock).mockResolvedValue(answer)
    const view = list()
    pressExtend(view)
    await act(async () => {
      fireEvent.press(view.getByTestId(id('ExtendSheetConfirm')))
    })
    expect(confirmOwner).toHaveBeenCalledTimes(1)
    expect(agentActions.extend).not.toHaveBeenCalled()
  })

  it('from the list, a check that throws extends nothing', async () => {
    ;(confirmOwner as jest.Mock).mockRejectedValue(new Error('keychain'))
    const view = list()
    pressExtend(view)
    await act(async () => {
      fireEvent.press(view.getByTestId(id('ExtendSheetConfirm')))
    })
    expect(agentActions.extend).not.toHaveBeenCalled()
  })

  it("an Extend held past the sheet's wait: the row says it is still asking; once refused, the row's line is its own and the list is read again", async () => {
    jest.useFakeTimers()
    try {
      ;(confirmOwner as jest.Mock).mockResolvedValue({ ok: true })
      const refresh = jest.fn(async () => undefined)
      mockHooks.useAgentConnections = jest.fn(() => ({ agents: [agentView()], loading: false, read: true, refresh }))
      let answer: (value: { ok: false; code: 'expired' }) => void = () => undefined
      agentActions.extend = jest.fn(() => new Promise((resolve) => (answer = resolve))) as never
      const view = list()
      pressExtend(view)
      await act(async () => {
        fireEvent.press(view.getByTestId(id('ExtendSheetConfirm')))
      })
      await act(async () => {
        await jest.advanceTimersByTimeAsync(ACT_SHEET_WAIT_MS)
      })
      expect(view.queryByTestId(id('ExtendSheet'))).toBeNull()
      expect(view.getByTestId(id('AgentRowExtendLine'))).toHaveTextContent('ConnectedAgents.ExtendStillAsking', {
        exact: false,
      })
      refresh.mockClear()
      await act(async () => answer({ ok: false, code: 'expired' }))
      await waitFor(() =>
        expect(view.getByTestId(id('AgentRowExtendLine'))).toHaveTextContent('ConnectedAgents.ActionExpired', {
          exact: false,
        })
      )
      expect(refresh).toHaveBeenCalled()
      expect(agentActions.extend).toHaveBeenCalledTimes(1)
    } finally {
      jest.useRealTimers()
      actWaitForTests()
    }
  })

  it('"Not now" from the list closes the sheet with nothing asked and nothing sent', async () => {
    const view = list()
    pressExtend(view)
    await act(async () => {
      fireEvent.press(view.getByTestId(id('ExtendSheetNotNow')))
    })
    expect(view.queryByTestId(id('ExtendSheet'))).toBeNull()
    expect(confirmOwner).not.toHaveBeenCalled()
    expect(agentActions.extend).not.toHaveBeenCalled()
  })
})

// The HCP lane's fakes (backlog 4 part 5). A connection that is still running, whatever today's date.
const HCP_CONNECTION = {
  id: 'did:key:z6MkNotes',
  name: 'Notes helper',
  grantId: 'urn:uuid:3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b',
  threadId: 'urn:uuid:7c2a9e41-5b3d-4f6a-8e1c-0a9b8d7c6e51',
  approvedAt: '2099-01-01T08:00:00.000Z',
  expiresAt: '2099-01-01T12:00:00.000Z',
}
// A real HCP connect link (`hcp/connectLink.ts`): a 56-character Ed25519 did:key and a v4 UUID.
const HCP_CLIENT = 'did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK'
const HCP_UUID = '7c2a9e41-5b3d-4f6a-8e1c-0a9b8d7c6e51'
const HCP_LINK = hcpConnectLink({ clientVid: HCP_CLIENT, uuid: HCP_UUID })
// A base pairing code (the agent-connect trigger, agentConnectLink.test.ts), good for two minutes from the test's clock.
const BASE_CODE = () =>
  `https://link.trustoverip.org/t#_from=did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK&_id=q3Vn7Zk2Xo9Rt1LwPb4HdA&_exp=${
    Math.floor(Date.now() / 1000) + 120
  }&_type=${AGENT_CONNECT_FLOW}/0.1`
const HCP_VIEW = {
  title: { key: 'ApproveTitle', params: { name: 'Notes helper' } },
  rows: ['Run by Example Labs.', 'For 4 hours.'],
  warning: { key: 'ApproveStartedYourself' },
  notSignIn: { key: 'ApproveNotSignIn' },
  approve: { key: 'Approve' },
  clientVid: HCP_CLIENT,
  grantId: HCP_CONNECTION.grantId,
  threadId: `urn:uuid:${HCP_UUID}`,
  expiresAt: HCP_CONNECTION.expiresAt,
  operator: { name: 'Example Labs' },
  persistence: 'temporary',
}

const hcpFlow = (state: Record<string, unknown> = { state: 'idle' }) => ({
  state,
  start: jest.fn(async () => state),
  typeNumber: jest.fn(async () => state),
  approve: jest.fn(async () => state),
  cancel: jest.fn(async () => state),
})

describe('the HCP routes (backlog 4 part 5)', () => {
  let hcpActions: { revoke: jest.Mock; newMemory: jest.Mock }
  beforeEach(() => {
    hcpActions = {
      revoke: jest.fn(async () => ({
        ok: true,
        connection: { ...HCP_CONNECTION, revokedAt: HCP_CONNECTION.approvedAt },
      })),
      newMemory: jest.fn(),
    }
    mockHooks.useHcpConnections = jest.fn(() => ({
      connections: [HCP_CONNECTION],
      loading: false,
      refresh: jest.fn(async () => undefined),
    }))
    // On a VTA serving HCP one list has both kinds. Here the base agents are read with none; the one list's own tests
    // give it one.
    mockHooks.useAgentConnections = jest.fn(() => ({
      agents: [],
      loading: false,
      read: true,
      refresh: jest.fn(async () => undefined),
    }))
    // One ports object, as the root mounts one: a new store each render would read again on every render.
    const hcpPortsFake = { store: { list: jest.fn(async () => []) } }
    mockHooks.useHcpPorts = jest.fn(() => hcpPortsFake)
    mockHooks.useHcpActions = jest.fn(() => hcpActions)
    mockHooks.useHcpApproveFlow = jest.fn(() => hcpFlow())
    mockHooks.useHcpNoticePoll = jest.fn(() => undefined)
    mockHooks.useHcpReadNotes = jest.fn(() => undefined)
  })
  afterEach(() => {
    setHcpEnabled(false)
    setAgentConnectEnabled(false)
  })

  describe('AiAgentsScreen', () => {
    it('control: with HCP off, the base list is drawn as before, and no HCP hook is called', () => {
      setAgentConnectEnabled(true)
      setHcpEnabled(false)
      mockHooks.useAgentConnections = jest.fn(() => ({
        agents: [agentView()],
        loading: false,
        read: true,
        refresh: jest.fn(async () => undefined),
      }))
      const nav = navigation()
      const view = show(<AiAgentsScreen {...screenProps(nav)} />)
      expect(view.getByTestId(id('AgentList'))).toBeTruthy()
      expect(view.queryByTestId(id('AiAgentsYourProfile'))).toBeNull()
      expect(mockHooks.useAgentConnections).toHaveBeenCalled()
      expect(mockHooks.useHcpConnections).not.toHaveBeenCalled()
      expect(mockHooks.useHcpActions).not.toHaveBeenCalled()
      // the base Connect still opens the base connect screen
      fireEvent.press(view.getByTestId(id('AgentListConnect')))
      expect(nav.navigate).toHaveBeenCalledWith(Screens.ConnectAgent)
      // and a tap on a row still opens the base details, never the HCP details (backlog 5 part 5)
      fireEvent.press(view.getByTestId(id('AgentRowOpen')))
      expect(nav.navigate).toHaveBeenCalledWith(Screens.AgentDetails, {
        agentId: 'did:key:agent-1',
        name: 'Notes helper',
      })
      expect(nav.navigate).not.toHaveBeenCalledWith(Screens.HcpAgentDetails, expect.anything())
    })

    it('control: the HCP flag on its own, without agent connect, is HCP off', () => {
      setAgentConnectEnabled(false)
      setHcpEnabled(true)
      const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
      expect(view.getByTestId(id('AgentList'))).toBeTruthy()
      expect(mockHooks.useHcpConnections).not.toHaveBeenCalled()
    })

    // 283.9 (Alberto: "Show both, route by code"), and one list of both (Alberto, 12-03).
    describe('a VTA serving HCP: one list of both kinds', () => {
      const on = () => {
        setAgentConnectEnabled(true)
        setHcpEnabled(true)
      }
      const baseAgent = agentView({ id: 'did:key:base-1', name: 'Base helper' })
      const baseList = (agents: object[]) => {
        mockHooks.useAgentConnections = jest.fn(() => ({ agents, loading: false, read: true, refresh: jest.fn() }))
      }

      const hcpList = (over: object) => {
        const value = { connections: [], loading: false, refresh: jest.fn(async () => undefined), ...over }
        mockHooks.useHcpConnections = jest.fn(() => value)
        return value
      }

      // 12-05 (the project lead's decision): websites, schools and any other HCP reader are never listed as AI agents,
      // which would say the person paired them. They are on Your profile.
      it('lists only the paired agents: no reader row and no "Notes about you"; CONTROL: the paired agent is listed', async () => {
        on()
        baseList([baseAgent])
        const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
        await act(async () => undefined)
        expect(view.getAllByTestId(id('AgentRow'))).toHaveLength(1)
        expect(view.getByText('Base helper')).toBeTruthy()
        expect(view.queryByTestId(id('HcpAgentRow'))).toBeNull()
        expect(view.queryByText('Notes helper')).toBeNull()
        expect(view.queryByText(/HcpNotesTitle|HcpAddNote|RowMemoryAccess|RowChat/)).toBeNull()
        // The readers are not even read here.
        expect(mockHooks.useHcpConnections).not.toHaveBeenCalled()
        expect(mockHooks.useHcpActions).not.toHaveBeenCalled()
      })

      it('"Your profile" is a card at the top, above the agents, with its line, and opens Your profile', async () => {
        on()
        baseList([baseAgent])
        const nav = navigation()
        const view = show(<AiAgentsScreen {...screenProps(nav)} />)
        await act(async () => undefined)
        // At the top: drawn before the list and its first agent.
        const drawn = JSON.stringify(view.toJSON())
        const at = (key: string) => drawn.indexOf(`"testID":"${id(key)}"`)
        expect(at('AiAgentsYourProfile')).toBeGreaterThan(-1)
        expect(at('AiAgentsYourProfile')).toBeLessThan(at('AgentList'))
        expect(at('AgentList')).toBeLessThan(at('AgentRow'))
        const row = view.getByTestId(id('AiAgentsYourProfile'))
        // The words in order (the icons are glyphs in the text too).
        expect(row).toHaveTextContent(/ConnectedAgents\.YourProfileConnectedAgents\.YourProfileRowSub/)
        fireEvent.press(row)
        expect(nav.navigate).toHaveBeenCalledWith(Screens.YourProfile)
      })

      it('with no paired agent: the first-time steps, whoever reads the profile', async () => {
        on()
        baseList([])
        const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
        await act(async () => undefined)
        expect(view.getByTestId(id('AgentListSetup'))).toBeTruthy()
        expect(view.queryByTestId(id('HcpAgentRow'))).toBeNull()
        expect(view.getByTestId(id('AiAgentsYourProfile'))).toBeTruthy()
      })

      it('a pull reads the agents and asks the lane again, never the readers', async () => {
        on()
        mockPullRecheck.mockClear()
        const base = heldPull()
        const hcp = heldPull()
        mockHooks.useAgentConnections = jest.fn(() => ({
          agents: [baseAgent],
          loading: false,
          read: true,
          refresh: jest.fn(async () => undefined),
          pull: base.pull,
        }))
        hcpList({ connections: [HCP_CONNECTION], pull: hcp.pull })
        const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
        await act(async () => undefined)
        act(() => pullable(view)[0].props.refreshControl.props.onRefresh())
        expect([base.pull.mock.calls.length, hcp.pull.mock.calls.length, mockPullRecheck.mock.calls.length]).toEqual([
          1, 0, 1,
        ])
        await act(async () => base.release())
        await waitFor(() => expect(pullable(view)[0].props.refreshControl.props.refreshing).toBe(false))
      })

      // d3's walk (API 33, Gboard): inside the scanner sheet (a Modal) the paste panel never moved, and Continue stayed
      // under the keyboard. On Android the sheet is lifted by the app-wide keyboard events (SheetKeyboardLift).
      // eb (283.x; coordinator picked A): on an HCP VTA the scanner comes first, so with no identity on this VTA it says
      // so above the pairing command, without standing in the way: memory access needs none.
      describe('the scanner and an identity on this VTA', () => {
        const openScanner = (identities: object) => {
          on()
          baseList([agentView({ id: 'did:key:base-1', name: 'Base helper' })])
          mockHooks.usePersonaList = jest.fn(() => ({
            personas: [],
            loading: false,
            failed: false,
            refresh: jest.fn(),
            ...identities,
          }))
          const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
          fireEvent.press(view.getByTestId(id('AgentListConnect')))
          return view
        }

        it('none: a note above the pairing command, and the camera, paste and command all stay', () => {
          const view = openScanner({ personas: [] })
          const top = view.getByTestId(id('ConnectScanTop'))
          expect(within(top).getByTestId(id('ConnectScanNeedsCommunity'))).toBeTruthy()
          expect(within(top).getByText('ConnectedAgents.ScanNeedsCommunity')).toBeTruthy()
          expect(within(top).getByTestId(id('PairCommandRow'))).toBeTruthy()
          expect(view.getByTestId(id('ConnectScanPaste'))).toBeTruthy()
        })

        it('"Join a community" closes the scanner first', () => {
          const view = openScanner({ personas: [] })
          fireEvent.press(view.getByTestId(id('ConnectScanJoinCommunity')))
          expect(view.queryByTestId(id('ConnectScan'))).toBeNull()
        })

        it('none, then one joined while away: on the return the note is gone from the scanner', async () => {
          on()
          baseList([agentView({ id: 'did:key:base-1', name: 'Base helper' })])
          const readAgain = identitiesGainedAway()
          const nav = navigation()
          const view = show(<AiAgentsScreen {...screenProps(nav)} />)
          await focusAgain(nav)
          await focusAgain(nav)
          expect(readAgain).toHaveBeenCalled()
          fireEvent.press(view.getByTestId(id('AgentListConnect')))
          expect(view.getByTestId(id('ConnectScanTop'))).toBeTruthy()
          expect(view.queryByTestId(id('ConnectScanNeedsCommunity'))).toBeNull()
        })

        it('CONTROL: an identity on this VTA, identities being read, or a read that failed: no note', () => {
          for (const identities of [{ personas: [BROOK_IDENTITY] }, { loading: true }, { failed: true }]) {
            const view = openScanner(identities)
            expect(view.getByTestId(id('ConnectScanTop'))).toBeTruthy()
            expect(view.queryByTestId(id('ConnectScanNeedsCommunity'))).toBeNull()
            view.unmount()
          }
        })
      })

      describe('the scanner sheet and the keyboard', () => {
        type Handler = (e: { height: number }) => void
        let handlers: Record<string, Handler>
        const realAdd = KeyboardEvents.addListener
        const realOS = Platform.OS
        const setOS = (os: typeof Platform.OS) =>
          Object.defineProperty(Platform, 'OS', { value: os, configurable: true })
        beforeEach(() => {
          handlers = {}
          ;(KeyboardEvents as { addListener: unknown }).addListener = jest.fn((name: string, handler: Handler) => {
            handlers[name] = handler
            return { remove: () => undefined }
          })
        })
        afterEach(() => {
          ;(KeyboardEvents as { addListener: unknown }).addListener = realAdd
          setOS(realOS)
        })
        const openPaste = () => {
          on()
          baseList([agentView({ id: 'did:key:base-1', name: 'Base helper' })])
          const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
          fireEvent.press(view.getByTestId(id('AgentListConnect')))
          fireEvent.press(view.getByTestId(id('ConnectScanPaste')))
          return view
        }

        it('on Android: the sheet goes up by the keyboard as it shows, with Continue inside, and back down', async () => {
          setOS('android')
          const view = openPaste()
          const lift = () => view.getByTestId(id('AiAgentsScanLift'))
          expect(StyleSheet.flatten(lift().props.style).paddingBottom).toBe(0)
          await act(async () => handlers.keyboardWillShow({ height: 336 }))
          expect(StyleSheet.flatten(lift().props.style).paddingBottom).toBe(336)
          expect(within(lift()).getByTestId(id('ConnectScanLinkContinue'))).toBeTruthy()
          await act(async () => handlers.keyboardWillHide({ height: 0 }))
          expect(StyleSheet.flatten(lift().props.style).paddingBottom).toBe(0)
        })

        it("CONTROL: on iOS nothing is added (the scanner's own avoider works there), and nothing listens", () => {
          setOS('ios')
          const view = openPaste()
          expect(view.queryByTestId(id('AiAgentsScanLift'))).toBeNull()
          expect(KeyboardEvents.addListener).not.toHaveBeenCalled()
        })
      })

      it('either Connect opens the one scanner, and the code decides the path', () => {
        on()
        baseList([baseAgent])
        const nav = navigation()
        const view = show(<AiAgentsScreen {...screenProps(nav)} />)
        const paste = (code: string) => {
          fireEvent.press(view.getByTestId(id('ConnectScanPaste')))
          fireEvent.changeText(view.getByTestId(id('ConnectScanLink')), code)
          fireEvent.press(view.getByTestId(id('ConnectScanLinkContinue')))
        }
        // Connect, with a base pairing code: the base connect, carrying the code.
        fireEvent.press(view.getByTestId(id('AgentListConnect')))
        expect(view.getByTestId(id('ConnectScan'))).toBeTruthy()
        paste(BASE_CODE())
        expect(nav.navigate).toHaveBeenCalledWith(Screens.ConnectAgent, { link: BASE_CODE() })
        expect(nav.navigate).not.toHaveBeenCalledWith(Screens.HcpConnect, expect.anything())
        // The same Connect with an HCP link: the HCP connect.
        nav.navigate.mockClear()
        fireEvent.press(view.getByTestId(id('AgentListConnect')))
        paste(HCP_LINK)
        expect(nav.navigate).toHaveBeenCalledWith(Screens.HcpConnect, { link: HCP_LINK })
      })
    })

    // Alberto, 2026-12-02: HCP only where the VTA serves it (useHcpLane: hcpServed.test, useHcpLane.test).
    describe('HCP on, by what the administered VTA serves', () => {
      afterEach(() => {
        mockLane.current = undefined
      })

      it('a VTA without the lane: the base list and its Connect, exactly as with HCP off, and no HCP hook', () => {
        setAgentConnectEnabled(true)
        setHcpEnabled(true)
        mockLane.current = 'base'
        const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
        expect(view.getByTestId(id('AgentList'))).toBeTruthy()
        expect(view.getAllByTestId(id('AgentListConnect'))).toHaveLength(1)
        expect(mockHooks.useHcpConnections).not.toHaveBeenCalled()
        // No way to Your profile either: the VTA does not serve it.
        expect(view.queryByTestId(id('AiAgentsYourProfile'))).toBeNull()
      })

      it('a VTA without the lane: a pull also asks it again whether it serves the lane, once', async () => {
        setAgentConnectEnabled(true)
        setHcpEnabled(true)
        mockLane.current = 'base'
        mockPullRecheck.mockClear()
        const held = heldPull()
        mockHooks.useAgentConnections = jest.fn(() => ({
          agents: [agentView()],
          loading: false,
          read: true,
          refresh: jest.fn(async () => undefined),
          pull: held.pull,
        }))
        const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
        // CONTROL: drawn, and no pull yet: nothing asked.
        expect(mockPullRecheck).not.toHaveBeenCalled()
        act(() => pullable(view)[0].props.refreshControl.props.onRefresh())
        expect(mockPullRecheck).toHaveBeenCalledTimes(1)
        expect(held.pull).toHaveBeenCalledTimes(1)
        await act(async () => held.release())
        await waitFor(() => expect(pullable(view)[0].props.refreshControl.props.refreshing).toBe(false))
        expect(mockPullRecheck).toHaveBeenCalledTimes(1)
      })

      it('the answer not in yet: a neutral check, neither list, no list hook', () => {
        setAgentConnectEnabled(true)
        setHcpEnabled(true)
        mockLane.current = 'checking'
        const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
        expect(view.getByTestId(id('AiAgentsChecking'))).toBeTruthy()
        expect(view.queryByTestId(id('AgentList'))).toBeNull()
        expect(view.queryByTestId(id('AiAgentsYourProfile'))).toBeNull()
        expect(mockHooks.useAgentConnections).not.toHaveBeenCalled()
        expect(mockHooks.useHcpConnections).not.toHaveBeenCalled()
      })

      it('CONTROL: a VTA that serves it: the list, with the row to Your profile; the readers are read there, not here', () => {
        setAgentConnectEnabled(true)
        setHcpEnabled(true)
        mockLane.current = 'hcp'
        const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
        expect(view.getByTestId(id('AiAgentsYourProfile'))).toBeTruthy()
        expect(view.getByTestId(id('AgentList'))).toBeTruthy()
        expect(mockHooks.useHcpConnections).not.toHaveBeenCalled()
      })
    })

    it('with HCP on, Connect opens the scanner, and the link it reads goes to HcpConnect', () => {
      setAgentConnectEnabled(true)
      setHcpEnabled(true)
      const nav = navigation()
      const view = show(<AiAgentsScreen {...screenProps(nav)} />)
      expect(view.queryByTestId(id('ConnectScan'))).toBeNull()
      fireEvent.press(view.getByTestId(id('AgentListConnect')))
      expect(view.getByTestId(id('ConnectScan'))).toBeTruthy()
      fireEvent.press(view.getByTestId(id('ConnectScanPaste')))
      fireEvent.changeText(view.getByTestId(id('ConnectScanLink')), HCP_LINK)
      fireEvent.press(view.getByTestId(id('ConnectScanLinkContinue')))
      expect(nav.navigate).toHaveBeenCalledWith(Screens.HcpConnect, { link: HCP_LINK })
      expect(nav.navigate).not.toHaveBeenCalledWith(Screens.ConnectAgent)
      expect(view.queryByTestId(id('ConnectScan'))).toBeNull()
    })

    // The camera's scan on this phone is the person's own: only it carries `fromOwnScan`, so its approve folds the
    // "Only continue if…" warning under Details. A pasted link (above) goes as `{ link }` alone.
    it('a code the AI agents camera reads goes to HcpConnect with fromOwnScan; a pasted one without (control)', () => {
      setAgentConnectEnabled(true)
      setHcpEnabled(true)
      const nav = navigation()
      const view = show(<AiAgentsScreen {...screenProps(nav)} />)
      fireEvent.press(view.getByTestId(id('AgentListConnect')))
      act(() => view.UNSAFE_getByType(AgentScanCamera).props.onLink(HCP_LINK))
      expect(nav.navigate.mock.calls).toEqual([[Screens.HcpConnect, { link: HCP_LINK, fromOwnScan: true }]])
      fireEvent.press(view.getByTestId(id('AgentListConnect')))
      fireEvent.press(view.getByTestId(id('ConnectScanPaste')))
      fireEvent.changeText(view.getByTestId(id('ConnectScanLink')), HCP_LINK)
      fireEvent.press(view.getByTestId(id('ConnectScanLinkContinue')))
      expect(nav.navigate.mock.calls[1]).toEqual([Screens.HcpConnect, { link: HCP_LINK }])
    })

    // IN-1283: no Connect opens under the scanner, and of two codes the one scanned here is what was asked for last.
    it('with the scanner open, a link from outside waits; a code scanned in it opens alone', () => {
      setAgentConnectEnabled(true)
      setHcpEnabled(true)
      const nav = navigation()
      const view = show(<AiAgentsScreen {...screenProps(nav)} />)
      expect(agentCodeOnHold()).toBe(false)
      fireEvent.press(view.getByTestId(id('AgentListConnect')))
      expect(agentCodeOnHold()).toBe(true)
      const outside = { navigate: jest.fn() }
      act(() => void expect(openAgentCode(BASE_CODE(), outside, 'outside')).toBe('waits'))
      expect([outside.navigate.mock.calls, nav.navigate.mock.calls]).toEqual([[], []])
      fireEvent.press(view.getByTestId(id('ConnectScanPaste')))
      fireEvent.changeText(view.getByTestId(id('ConnectScanLink')), HCP_LINK)
      fireEvent.press(view.getByTestId(id('ConnectScanLinkContinue')))
      expect(nav.navigate.mock.calls).toEqual([[Screens.HcpConnect, { link: HCP_LINK }]])
      expect([agentCodeOnHold(), heldAgentCode()]).toEqual([false, undefined])
    })

    it.each(['idle', 'waiting', 'numberEntry', 'approve', 'approving'])(
      'HcpConnect at %s is a connect in progress',
      (state) => {
        setAgentConnectEnabled(true)
        setHcpEnabled(true)
        mockHooks.useHcpApproveFlow = jest.fn(() => hcpFlow({ state, view: HCP_VIEW }))
        const view = show(<HcpConnectScreen {...screenProps(navigation(), { link: HCP_LINK })} />)
        expect(connectInProgress()).toBe(true)
        fireEvent.changeText(view.getByTestId(id('HcpConnectNameField')), 'Notes helper')
        fireEvent.press(view.getByTestId(id('HcpConnectNameContinue')))
        expect(connectInProgress()).toBe(true)
        view.unmount()
        expect(connectInProgress()).toBe(false)
      }
    )

    it.each([
      [{ state: 'expired', message: { key: 'CodeExpiredStartAgain' } }],
      [{ state: 'alreadyApproved', message: { key: 'AlreadyApproved' } }],
      [{ state: 'wrongNumber', message: { key: 'WrongNumberWhereStarted' } }],
      [{ state: 'approved', view: HCP_VIEW }],
      [{ state: 'cancelled', message: { key: 'ApproveCancelled' } }],
    ])('HcpConnect that ended (%j) is not a connect in progress', (state) => {
      setAgentConnectEnabled(true)
      setHcpEnabled(true)
      mockHooks.useHcpApproveFlow = jest.fn(() => hcpFlow(state))
      const view = show(<HcpConnectScreen {...screenProps(navigation(), { link: HCP_LINK })} />)
      fireEvent.changeText(view.getByTestId(id('HcpConnectNameField')), 'Notes helper')
      fireEvent.press(view.getByTestId(id('HcpConnectNameContinue')))
      expect(connectInProgress()).toBe(false)
      view.unmount()
    })

    it('the list is not rebuilt when the words about a code come and go', () => {
      setAgentConnectEnabled(true)
      setHcpEnabled(true)
      mockLane.current = 'base'
      mockVta.did = 'did:web:vta'
      const restored = { ...vtaAgent.getState(), linkRestored: true }
      const state = jest.spyOn(vtaAgent, 'getState').mockReturnValue(restored)
      let mounts = 0
      const value = { agents: [], loading: false, read: true, refresh: jest.fn(async () => undefined) }
      mockHooks.useAgentConnections = jest.fn(() => {
        React.useEffect(() => void (mounts += 1), [])
        return value
      })
      try {
        const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
        expect(mounts).toBe(1)
        act(() => void openAgentCode(HCP_LINK, { navigate: jest.fn() }, 'person'))
        expect(view.getByTestId(id('AgentCodeRefused'))).toBeTruthy()
        fireEvent.press(view.getByTestId(id('AgentCodeClose')))
        expect(view.queryByTestId(id('AgentCodeRefused'))).toBeNull()
        expect(mounts).toBe(1)
      } finally {
        state.mockRestore()
        mockLane.current = undefined
        mockVta.did = undefined
        takeAgentCode()
      }
    })

    it("on Your profile, a tap on a reader opens that connection's HCP details, never the base details", () => {
      setAgentConnectEnabled(true)
      setHcpEnabled(true)
      const nav = navigation()
      const view = show(<YourProfileScreen {...screenProps(nav)} />)
      fireEvent.press(view.getByLabelText('Notes helper, ConnectedAgents.ReaderUntil'))
      expect(nav.navigate).toHaveBeenCalledTimes(1)
      expect(nav.navigate).toHaveBeenCalledWith(Screens.HcpAgentDetails, {
        connectionId: HCP_CONNECTION.id,
        name: 'Notes helper',
      })
      expect(nav.navigate).not.toHaveBeenCalledWith(Screens.AgentDetails, expect.anything())
    })

    it('on Your profile, the revoke sheet holds a code that arrives, for as long as it is open', () => {
      setAgentConnectEnabled(true)
      setHcpEnabled(true)
      const view = show(<YourProfileScreen {...screenProps(navigation())} />)
      expect(agentCodeOnHold()).toBe(false)
      fireEvent.press(view.getByTestId(id('HcpAgentRowRevoke')))
      expect(view.getByTestId(id('HcpRevokeSheet'))).toBeTruthy()
      expect(agentCodeOnHold()).toBe(true)
      view.unmount()
      expect(agentCodeOnHold()).toBe(false)
    })

    it('on Your profile, Revoke on a row opens the HCP revoke sheet, whose Revoke is useHcpActions().revoke', async () => {
      setAgentConnectEnabled(true)
      setHcpEnabled(true)
      const view = show(<YourProfileScreen {...screenProps(navigation())} />)
      fireEvent.press(view.getByTestId(id('HcpAgentRowRevoke')))
      expect(view.getByTestId(id('HcpRevokeSheet'))).toBeTruthy()
      expect(hcpActions.revoke).not.toHaveBeenCalled()
      await act(async () => {
        fireEvent.press(view.getByTestId(id('HcpRevokeConfirm')))
      })
      await waitFor(() => expect(hcpActions.revoke).toHaveBeenCalledWith(HCP_CONNECTION.id))
      expect(hcpActions.revoke).toHaveBeenCalledTimes(1)
      await waitFor(() => expect(view.queryByTestId(id('HcpRevokeSheet'))).toBeNull())
      // and the base revoke is never the one called
      expect(revokeAgentConnection).not.toHaveBeenCalled()
    })

    it("on Your profile, each revoked connection's notice is polled, and a change reads the list again", async () => {
      setAgentConnectEnabled(true)
      setHcpEnabled(true)
      const revoked = { ...HCP_CONNECTION, revokedAt: '2099-01-01T09:00:00.000Z', notice: { state: 'telling' } }
      const refresh = jest.fn(async () => undefined)
      mockHooks.useHcpConnections = jest.fn(() => ({
        connections: [revoked, { ...HCP_CONNECTION, id: 'did:key:z6MkOther', name: 'Other' }],
        loading: false,
        refresh,
      }))
      let read: object = revoked
      mockHooks.useHcpNoticePoll = jest.fn(() => read)
      const view = show(<YourProfileScreen {...screenProps(navigation())} />)
      // only the revoked one is polled (once per render)
      expect([...new Set(mockHooks.useHcpNoticePoll.mock.calls.map((c) => c[0]))]).toEqual([HCP_CONNECTION.id])
      // control: the first read is what the list shows, so it reads nothing again
      expect(refresh).not.toHaveBeenCalled()
      read = { ...revoked, notice: { state: 'told', at: '2099-01-01T09:00:05.000Z' } }
      view.rerender(
        <BasicAppContext>
          <YourProfileScreen {...screenProps(navigation())} />
        </BasicAppContext>
      )
      await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    })

    // The HCP lane's "the VTA lists it revoked" notice (its notice poll, then the list read again) on Your profile. The
    // notice still waits, so it reads as "Telling…" does (12-05): "Telling…" before 10 s, never "Waiting for the agent".
    it("a revoked connection's row reads the VTA-lists-it-revoked notice as the waiting notice it is", async () => {
      setAgentConnectEnabled(true)
      setHcpEnabled(true)
      const telling = { ...HCP_CONNECTION, revokedAt: '2099-01-01T09:00:00.000Z', notice: { state: 'telling' } }
      const listed = { ...telling, notice: { state: 'telling', vtaRevoked: true } }
      let records: object[] = [telling]
      const refresh = jest.fn(async () => undefined)
      mockHooks.useHcpConnections = jest.fn(() => ({ connections: records, loading: false, refresh }))
      let read: object = telling
      mockHooks.useHcpNoticePoll = jest.fn(() => read)
      const view = show(<YourProfileScreen {...screenProps(navigation())} />)
      await act(async () => undefined)
      expect(view.getByTestId(id('HcpNoticeLine')).props.accessibilityLabel).toBe('Revoked. Telling "Notes helper"…')
      // The poll reads the notice with the VTA's answer: the list is read again, and the row says so.
      read = listed
      records = [listed]
      view.rerender(
        <BasicAppContext>
          <YourProfileScreen {...screenProps(navigation())} />
        </BasicAppContext>
      )
      await waitFor(() => expect(refresh).toHaveBeenCalled())
      await waitFor(() =>
        expect(mockHooks.useHcpConnections).toHaveReturnedWith(expect.objectContaining({ connections: [listed] }))
      )
      expect(view.getByTestId(id('HcpNoticeLine')).props.accessibilityLabel).toBe('Revoked. Telling "Notes helper"…')
      expect(view.queryByText('Revoked. Waiting for the agent to confirm.')).toBeNull()
    })

    it('on Your profile, "What it saw" on a reader opens what it saw, by its id and name', () => {
      setAgentConnectEnabled(true)
      setHcpEnabled(true)
      const nav = navigation()
      const view = show(<YourProfileScreen {...screenProps(nav)} />)
      fireEvent.press(view.getByTestId(id('HcpAgentRowWhatItSaw')))
      expect(nav.navigate).toHaveBeenCalledWith(Screens.HcpWhatItSaw, { id: HCP_CONNECTION.id, name: 'Notes helper' })
      // frame 52's short label, read aloud as the screen's title, which names the agent
      expect(view.getByText('What it read')).toBeTruthy()
      expect(view.getByLabelText('What "Notes helper" read')).toBeTruthy()
      expect(nav.navigate).not.toHaveBeenCalledWith(Screens.HcpNewMemory, expect.anything())
    })
  })

  // 12-05: Your profile, where every HCP reader is listed (never among the AI agents), with the person's notes.
  describe('YourProfileScreen', () => {
    beforeEach(() => {
      setAgentConnectEnabled(true)
      setHcpEnabled(true)
    })
    const readers = (over: object) => {
      const value = { connections: [], loading: false, refresh: jest.fn(async () => undefined), ...over }
      mockHooks.useHcpConnections = jest.fn(() => value)
      return value
    }
    type Listed = { ok: boolean; value?: object[]; kind?: string }
    /** The phone's own records of the readers, and the notes' port (`management.list()`): one object, as the root mounts. */
    const ports = (
      stored: () => Promise<object[]>,
      notes: () => Promise<Listed> = async () => ({ ok: true, value: [] })
    ) => {
      const value = { store: { list: jest.fn(stored) }, management: { list: jest.fn(notes) } }
      mockHooks.useHcpPorts = jest.fn(() => value)
      return value
    }
    const note = (id: string, text?: string) => ({ id, version: 1, status: 'active', ...(text ? { text } : {}) })
    const profile = (nav: Nav = navigation()) => show(<YourProfileScreen {...screenProps(nav)} />)
    const statuses = (view: ReturnType<typeof show>) =>
      view.getAllByTestId(id('HcpAgentRowStatus')).map((n) => n.props.accessibilityLabel)

    it('each reader by its name, "An app you approved" with none, each with "Anyone can type any name."', async () => {
      ports(async () => [])
      readers({ connections: [HCP_CONNECTION, { ...HCP_CONNECTION, id: 'did:key:z6MkSchool', name: '' }] })
      const view = profile()
      await act(async () => undefined)
      expect(view.getAllByTestId(id('HcpAgentRow'))).toHaveLength(2)
      expect(view.getByText('Notes helper')).toBeTruthy()
      expect(view.getByText('ConnectedAgents.ReaderUnnamed')).toBeTruthy()
      expect(view.getAllByText('ConnectedAgents.ReaderNameUnchecked')).toHaveLength(2)
      // Never the AI agent tag.
      expect(view.queryByText('Rooms.AgentBadge')).toBeNull()
      expect(view.queryByLabelText(/Rooms\.AgentBadge/)).toBeNull()
    })

    it('a temporary reader can read until its end, a kept one until revoked, and an ended one says "Access ended" with Remove', async () => {
      ports(async () => [])
      const hcp = { revoke: jest.fn(), remove: jest.fn(async () => ({ ok: true })) }
      mockHooks.useHcpActions = jest.fn(() => hcp)
      const ended = {
        ...HCP_CONNECTION,
        id: 'did:key:z6MkEnded',
        name: 'Old school',
        expiresAt: '2000-01-01T00:00:00.000Z',
      }
      readers({
        connections: [
          HCP_CONNECTION,
          { ...HCP_CONNECTION, id: 'did:key:z6MkKept', name: 'Kept site', persistence: 'persistent' },
          ended,
        ],
      })
      const view = profile()
      await act(async () => undefined)
      expect(statuses(view)).toEqual([
        'ConnectedAgents.ReaderUntil',
        'ConnectedAgents.ReaderKept',
        'ConnectedAgents.ReaderEnded',
      ])
      // Revoke on the two that can still read; Remove on the ended one only.
      expect(view.getAllByTestId(id('HcpAgentRowRevoke'))).toHaveLength(2)
      const remove = view.getAllByTestId(id('HcpAgentRowRemove'))
      expect(remove.map((r) => r.props.accessibilityLabel)).toEqual([`${hcpText('Remove', 'en')}, Old school`])
      await act(async () => fireEvent.press(remove[0]))
      expect(hcp.remove.mock.calls).toEqual([[ended.id, undefined]])
    })

    // e2e 12-06: a reader whose access had ended was drawn above the ones that can still read, which the notes above
    // then pushed below the fold.
    describe('the order of the readers', () => {
      const reader = (key: string, name: string, over: object = {}) => ({
        ...HCP_CONNECTION,
        id: `did:key:z6Mk${key}`,
        name,
        ...over,
      })
      /** The readers' names, in the order their rows are drawn. */
      const drawnNames = (view: ReturnType<typeof show>, names: string[]) =>
        view
          .getAllByTestId(id('HcpAgentRow'))
          .map((row) => names.find((name) => within(row).queryAllByText(name).length > 0))

      it('those that can still read come first, then the ended ones, each group in the order read', async () => {
        ports(async () => [])
        const names = ['Old school', 'A site', 'Revoked site', 'Kept site']
        readers({
          connections: [
            reader('Ended', 'Old school', { expiresAt: '2000-01-01T00:00:00.000Z' }),
            reader('Site', 'A site'),
            reader('Revoked', 'Revoked site', { revokedAt: '2026-12-01T00:00:00.000Z' }),
            reader('Kept', 'Kept site', { persistence: 'persistent' }),
          ],
        })
        const view = profile()
        await act(async () => undefined)
        expect(drawnNames(view, names)).toEqual(['A site', 'Kept site', 'Old school', 'Revoked site'])
        expect(statuses(view)).toEqual([
          'ConnectedAgents.ReaderUntil',
          'ConnectedAgents.ReaderKept',
          'ConnectedAgents.ReaderEnded',
          'ConnectedAgents.ReaderEnded',
        ])
      })

      it('CONTROL: every reader can still read: the order read', async () => {
        ports(async () => [])
        const names = ['Kept site', 'Notes helper', 'A site']
        readers({
          connections: [
            reader('Kept', 'Kept site', { persistence: 'persistent' }),
            HCP_CONNECTION,
            reader('Site', 'A site'),
          ],
        })
        const view = profile()
        await act(async () => undefined)
        expect(drawnNames(view, names)).toEqual(names)
      })
    })

    it('lists each note\'s text, never a note with no text; "Add a note" opens the new note screen', async () => {
      ports(
        async () => [],
        async () => ({ ok: true, value: [note('urn:uuid:n1', "I'm vegetarian"), note('urn:uuid:n2')] })
      )
      readers({ connections: [] })
      const nav = navigation()
      const view = profile(nav)
      await waitFor(() => expect(view.getAllByTestId(id('YourProfileNote'))).toHaveLength(1))
      expect(view.getByText("I'm vegetarian")).toBeTruthy()
      expect(view.queryByTestId(id('YourProfileEmpty'))).toBeNull()
      fireEvent.press(view.getByTestId(id('YourProfileAddNote')))
      expect(nav.navigate).toHaveBeenCalledWith(Screens.HcpNewMemory)
    })

    it('"Nothing on your profile yet." only of a read that succeeded with none', async () => {
      ports(async () => [])
      readers({ connections: [] })
      const view = profile()
      await waitFor(() =>
        expect(view.getByTestId(id('YourProfileEmpty'))).toHaveTextContent('ConnectedAgents.ProfileEmpty')
      )
      expect(view.queryByTestId(id('MemoriesFailed'))).toBeNull()
    })

    it('CONTROL: a notes read that failed says so, never "nothing", and Try again reads them again', async () => {
      const port = ports(
        async () => [],
        async () => ({ ok: false, kind: 'unreachable' })
      )
      readers({ connections: [] })
      const view = profile()
      await waitFor(() => expect(view.getByTestId(id('MemoriesFailed'))).toBeTruthy())
      expect(view.queryByTestId(id('YourProfileEmpty'))).toBeNull()
      const reads = port.management.list.mock.calls.length
      await act(async () => fireEvent.press(view.getByTestId(id('MemoriesTryAgain'))))
      expect(port.management.list.mock.calls).toHaveLength(reads + 1)
    })

    it('readers read with none: "No app or school can read your profile."; CONTROL: not while they are read', async () => {
      ports(async () => [])
      readers({ connections: [] })
      const view = profile()
      await waitFor(() => expect(view.getByTestId(id('YourProfileNoReaders'))).toBeTruthy())
      view.unmount()
      readers({ connections: [], loading: true })
      ports(() => new Promise(() => undefined))
      const reading = profile()
      await act(async () => undefined)
      expect(reading.queryByTestId(id('YourProfileNoReaders'))).toBeNull()
      expect(reading.getByTestId(id('YourProfileReadersLoading'))).toBeTruthy()
    })

    it('the hook\'s list came back empty while the phone has one: its row, never "none"', async () => {
      ports(async () => [HCP_CONNECTION])
      readers({ connections: [] })
      const view = profile()
      await waitFor(() => expect(view.getByTestId(id('HcpAgentRow'))).toBeTruthy())
      expect(view.queryByTestId(id('YourProfileNoReaders'))).toBeNull()
    })

    // 283.7 (d3's log 4F7N-F3HS): after an HCP approve the list spun for good, its reconcile never answering.
    it("while the reconciled read has not answered: the phone's own records at once", async () => {
      ports(async () => [HCP_CONNECTION])
      readers({ connections: [], loading: true })
      const view = profile()
      await waitFor(() => expect(view.getByTestId(id('HcpAgentRow'))).toBeTruthy())
    })

    it('with none stored and the reconcile stuck: the spinner, then "Couldn\'t load your profile." with Try again', async () => {
      jest.useFakeTimers()
      try {
        const port = ports(async () => [])
        const refresh = jest.fn(async () => undefined)
        readers({ connections: [], loading: true, refresh })
        const view = profile()
        await act(async () => undefined)
        expect(view.queryByTestId(id('YourProfileReadersFailed'))).toBeNull()
        await act(async () => void jest.advanceTimersByTime(LIST_LOAD_WAIT_MS))
        expect(view.getByTestId(id('YourProfileReadersFailed'))).toHaveTextContent(/ConnectedAgents\.ProfileLoadFailed/)
        const reads = port.store.list.mock.calls.length
        // The screen's own poll read it again while the wait ran; only the press is counted.
        refresh.mockClear()
        fireEvent.press(view.getByTestId(id('YourProfileReadersTryAgain')))
        expect(refresh).toHaveBeenCalledTimes(1)
        expect(port.store.list.mock.calls.length).toBeGreaterThan(reads)
      } finally {
        jest.useRealTimers()
      }
    })

    it('a reader made through another VTA says so; CONTROL: one made through this VTA does not', async () => {
      ports(async () => [])
      const services = { vtaDid: 'did:web:vta-now', listConnections: async () => [], clock: () => Date.now() }
      mockHooks.useConnectedAgentsServices = jest.fn(() => services)
      readers({
        connections: [
          { ...HCP_CONNECTION, vtaDid: 'did:web:vta-before' },
          { ...HCP_CONNECTION, id: 'did:key:z6MkHere', name: 'Here helper', vtaDid: 'did:web:vta-now' },
        ],
      })
      const view = profile()
      await act(async () => undefined)
      const [before, here] = view.getAllByTestId(id('HcpAgentRow'))
      expect(within(before).getByTestId(id('HcpAgentRowOtherVta'))).toHaveTextContent('ConnectedAgents.OtherVtaLine')
      expect(within(here).queryByTestId(id('HcpAgentRowOtherVta'))).toBeNull()
    })

    // 12-05: an AI agent's own grant, which its signed binding joins to it (`isJoinedToAgent`), is shown on that agent's
    // row and details, so it is not also listed here as a reader.
    describe("an AI agent's own grant", () => {
      const AGENT = 'did:key:agent-1'
      const SITE = { ...HCP_CONNECTION, id: 'did:key:z6MkSite', name: 'A site' }
      /** The paired agent, bound (unless told otherwise) to HCP_CONNECTION's client, with access that has not ended. */
      const bound = (over: NonNullable<Parameters<typeof agentRecord>[0]> = {}) =>
        agentRecord({
          id: AGENT,
          agentDid: AGENT,
          grantType: 'persistent',
          expiresAt: undefined,
          hcpBinding: { hcpDid: HCP_CONNECTION.id, boundAt: '2026-12-05T08:00:00.000Z' },
          ...over,
        })
      const withRecords = (read: () => Promise<object[]>) => {
        const services = { listConnections: jest.fn(read), clock: () => Date.now() }
        mockHooks.useConnectedAgentsServices = jest.fn(() => services)
        return services
      }
      const names = (view: ReturnType<typeof show>) =>
        view.queryAllByTestId(id('HcpAgentRow')).map((row) => (within(row).queryByText('A site') ? 'site' : 'agent'))

      it('a connection joined to an active agent is not listed; CONTROL: an unbound one (a site) is', async () => {
        ports(async () => [])
        const services = withRecords(async () => [bound()])
        readers({ connections: [HCP_CONNECTION, SITE] })
        const view = profile()
        await waitFor(() => expect(names(view)).toEqual(['site']))
        expect(services.listConnections).toHaveBeenCalled()
        expect(view.queryByText('Notes helper')).toBeNull()
        expect(view.getByText('A site')).toBeTruthy()
        expect(view.queryByTestId(id('YourProfileNoReaders'))).toBeNull()
      })

      const ends: [string, NonNullable<Parameters<typeof agentRecord>[0]>, string[]][] = [
        ['CONTROL: the agent active', {}, ['site']],
        ['the agent revoked', { state: 'revoked' }, ['agent', 'site']],
        ["the agent's access ended", { entryGoneAt: '2026-12-05T09:00:00.000Z' }, ['agent', 'site']],
      ]
      it.each(ends)(
        '%s: its connection is listed again as a reader once the agent has ended',
        async (_, over, listed) => {
          ports(async () => [])
          const services = withRecords(async () => [bound(over)])
          readers({ connections: [HCP_CONNECTION, SITE] })
          const view = profile()
          await act(async () => undefined)
          expect(services.listConnections).toHaveBeenCalled()
          await waitFor(() => expect(names(view)).toEqual(listed))
        }
      )

      it('the records read failing hides nothing', async () => {
        ports(async () => [])
        const services = withRecords(async () => {
          throw new Error('store unavailable')
        })
        readers({ connections: [HCP_CONNECTION, SITE] })
        const view = profile()
        await act(async () => undefined)
        expect(services.listConnections).toHaveBeenCalled()
        expect(names(view)).toEqual(['agent', 'site'])
        expect(view.queryByTestId(id('YourProfileNoReaders'))).toBeNull()
      })

      it('the only connection joined: the empty state; CONTROL: unbound, its row and no empty state', async () => {
        ports(async () => [])
        withRecords(async () => [bound()])
        readers({ connections: [HCP_CONNECTION] })
        const view = profile()
        await waitFor(() =>
          expect(view.getByTestId(id('YourProfileNoReaders'))).toHaveTextContent('ConnectedAgents.ProfileNoReaders')
        )
        expect(view.queryByTestId(id('HcpAgentRow'))).toBeNull()
        view.unmount()
        withRecords(async () => [bound({ hcpBinding: undefined })])
        const control = profile()
        await act(async () => undefined)
        expect(names(control)).toEqual(['agent'])
        expect(control.queryByTestId(id('YourProfileNoReaders'))).toBeNull()
      })
    })

    it('a pull reads the readers and the notes, and the spinner stops when both are drawn again', async () => {
      const held = heldPull()
      let releaseNotes: () => void = () => undefined
      const port = ports(
        async () => [],
        () =>
          new Promise<Listed>((resolve) => {
            releaseNotes = () => resolve({ ok: true, value: [] })
          })
      )
      readers({ connections: [HCP_CONNECTION], pull: held.pull })
      const view = profile()
      await act(async () => undefined)
      const reads = port.management.list.mock.calls.length
      const refreshing = () => pullable(view)[0].props.refreshControl.props.refreshing
      act(() => pullable(view)[0].props.refreshControl.props.onRefresh())
      expect([held.pull.mock.calls.length, port.management.list.mock.calls.length]).toEqual([1, reads + 1])
      await act(async () => held.release())
      expect(refreshing()).toBe(true)
      await act(async () => releaseNotes())
      await waitFor(() => expect(refreshing()).toBe(false))
    })
  })

  describe('HcpWhatItSawScreen', () => {
    it("reads what the named connection's agent saw, and offers Try again over the hook's retry", () => {
      const retry = jest.fn()
      mockHooks.useHcpWhatItSaw = jest.fn(() => ({
        view: {
          title: { key: 'WhatItSawTitle', params: { name: 'Notes helper' } },
          rows: [],
          error: { key: 'WhatItSawUnreachable' },
        },
        retry,
      }))
      const view = show(
        <HcpWhatItSawScreen {...screenProps(navigation(), { id: HCP_CONNECTION.id, name: 'Notes helper' })} />
      )
      expect(mockHooks.useHcpWhatItSaw).toHaveBeenCalledWith(HCP_CONNECTION.id, 'Notes helper')
      // The notes behind its reads come from their own hook, which fetches nothing until a read is opened.
      expect(mockHooks.useHcpReadNotes).toHaveBeenCalled()
      expect(view.getByText('What "Notes helper" read')).toBeTruthy()
      fireEvent.press(view.getByTestId(id('HcpWhatItSawRetry')))
      expect(retry).toHaveBeenCalledTimes(1)
    })
  })

  describe('HcpConnectScreen', () => {
    const connect = (nav = navigation(), link = HCP_LINK) => show(<HcpConnectScreen {...screenProps(nav, { link })} />)

    // 283.9 (C12's one entry): a code that is not an HCP link was refused here as "not a code for connecting an
    // agent", even a good base pairing code. It is handed to the base connect, whose checks say what it is.
    it.each([
      ['a base pairing code', () => BASE_CODE()],
      ['something that is neither', () => 'https://example.com/not-a-link'],
    ])("%s: handed to the base connect in this screen's place, and nothing starts here", (_what, code) => {
      const flow = hcpFlow()
      mockHooks.useHcpApproveFlow = jest.fn(() => flow)
      const nav = navigation()
      const view = connect(nav, code())
      expect(nav.replace).toHaveBeenCalledWith(Screens.ConnectAgent, { link: code() })
      expect(view.queryByTestId(id('HcpConnectName'))).toBeNull()
      expect(flow.start).not.toHaveBeenCalled()
    })

    it('control: an HCP connect link asks for the name first, and starts once with that name and the link', () => {
      const flow = hcpFlow()
      mockHooks.useHcpApproveFlow = jest.fn(() => flow)
      const view = connect()
      expect(view.queryByTestId(id('ConnectFailure'))).toBeNull()
      expect(view.getByTestId(id('HcpConnectName'))).toBeTruthy()
      expect(flow.start).not.toHaveBeenCalled()
      fireEvent.changeText(view.getByTestId(id('HcpConnectNameField')), '  Notes helper ')
      fireEvent.press(view.getByTestId(id('HcpConnectNameContinue')))
      expect(flow.start).toHaveBeenCalledTimes(1)
      expect(flow.start).toHaveBeenCalledWith({
        name: 'Notes helper',
        link: { clientVid: HCP_CLIENT, uuid: HCP_UUID, threadId: `urn:uuid:${HCP_UUID}` },
      })
      // the flow's own view from here on
      expect(view.getByTestId(id('HcpConnectWaiting'))).toBeTruthy()
    })

    // After a site's "which VTA?" code (VtaAsk): the name that code gave is the name, never the plugin's default
    // "AI agent", with no step of its own (the lead, 12-06): the flow starts at once, so the number step comes next.
    // Where the name is shown, a line says it is not checked. `site` (the code said `_c=site`) starts it as a website.
    describe('the name a "which VTA?" code gave', () => {
      const LINK_PARTS = { clientVid: HCP_CLIENT, uuid: HCP_UUID, threadId: `urn:uuid:${HCP_UUID}` }
      const open = (params: Record<string, unknown>, state?: Record<string, unknown>) => {
        const flow = hcpFlow(state)
        mockHooks.useHcpApproveFlow = jest.fn(() => flow)
        const view = show(<HcpConnectScreen {...screenProps(navigation(), params)} />)
        return { view, flow }
      }
      const field = (view: ReturnType<typeof show>) => view.getByTestId(id('HcpConnectNameField')).props.value

      it('with a name: no name step, and the flow starts at once with that name', () => {
        const { view, flow } = open({ link: HCP_LINK, site: true, label: 'Notes site' })
        expect(view.queryByTestId(id('HcpConnectName'))).toBeNull()
        expect(view.queryByTestId(id('HcpConnectNameField'))).toBeNull()
        expect(view.queryByText('VtaAsk.NameChecked')).toBeNull()
        expect(flow.start).toHaveBeenCalledTimes(1)
        expect(flow.start).toHaveBeenCalledWith({ name: 'Notes site', link: LINK_PARTS, site: true })
        // The flow's own view from here on; never "agent" on this path.
        expect(view.getByTestId(id('HcpConnectWaiting'))).toBeTruthy()
        expect(view.queryByText('ConnectedAgents.NameThisAgent')).toBeNull()
        expect(view.queryByText('ConnectedAgents.ConnectAnAgent')).toBeNull()
      })

      it('with a name: the number step comes next', () => {
        const { view, flow } = open({ link: HCP_LINK, label: 'Notes site' }, { state: 'numberEntry' })
        expect(flow.start).toHaveBeenCalledWith({ name: 'Notes site', link: LINK_PARTS })
        expect(view.getByTestId(id('ConnectNumber'))).toBeTruthy()
      })

      it.each([
        ['Approve', { state: 'approve', view: HCP_VIEW }, 'HcpApprove'],
        ['Done', { state: 'approved', view: HCP_VIEW }, 'ConnectConnected'],
      ])('with a name: %s, the first screen to show it, says the name is not checked', (_what, state, screen) => {
        const { view } = open({ link: HCP_LINK, label: 'Notes site' }, state)
        expect(view.getByTestId(id(screen))).toBeTruthy()
        const line = view.getByTestId(id('HcpConnectNameUnverified'))
        expect(within(line).getByText('ConnectedAgents.ReaderNameUnchecked')).toBeTruthy()
      })

      it('control: a name the person typed is not said to be unchecked on Approve', () => {
        const { view } = open({ link: HCP_LINK }, { state: 'approve', view: HCP_VIEW })
        fireEvent.changeText(view.getByTestId(id('HcpConnectNameField')), 'Notes helper')
        fireEvent.press(view.getByTestId(id('HcpConnectNameContinue')))
        expect(view.getByTestId(id('HcpApprove'))).toBeTruthy()
        expect(view.queryByTestId(id('HcpConnectNameUnverified'))).toBeNull()
        expect(view.queryByText('ConnectedAgents.ReaderNameUnchecked')).toBeNull()
      })

      it('a site code scanned directly (its own _c=site and _label): the same name, and the flow starts as a website', () => {
        const { flow } = open({ link: `${HCP_LINK}&_c=site&_label=Notes%20site` })
        expect(flow.start).toHaveBeenCalledWith({ name: 'Notes site', link: LINK_PARTS, site: true })
      })

      it("CONTROL: a code that does not say _c=site (an AI agent's) starts with no site, as before", () => {
        const { flow } = open({ link: `${HCP_LINK}&_label=Notes%20helper` })
        expect(flow.start).toHaveBeenCalledWith({ name: 'Notes helper', link: LINK_PARTS })
      })

      it.each([
        ['"AI agent"', 'AI agent'],
        ['" ai AGENT "', ' ai AGENT '],
        ['"AI AGENT"', 'AI AGENT'],
      ])('the plugin\'s default name %s counts as no name: the empty field, "Name this site"', (_what, label) => {
        const { view, flow } = open({ link: HCP_LINK, label })
        expect(field(view)).toBe('')
        expect(view.getByText('ConnectedAgents.HcpNameThisSite')).toBeTruthy()
        expect(view.queryByTestId(id('HcpConnectNameUnverified'))).toBeNull()
        expect(flow.start).not.toHaveBeenCalled()
      })

      it('control: with no name given (the AI agents scanner), the field starts empty under "Name this site"', () => {
        const { view, flow } = open({ link: HCP_LINK })
        expect(field(view)).toBe('')
        expect(view.getByText('ConnectedAgents.HcpNameThisSite')).toBeTruthy()
        expect(view.queryByText('ConnectedAgents.NameThisAgent')).toBeNull()
        expect(view.queryByTestId(id('HcpConnectNameUnverified'))).toBeNull()
        expect(flow.start).not.toHaveBeenCalled()
      })

      it('hcpNamePrefill: sanitised, trimmed, and never the default', () => {
        expect(hcpNamePrefill(undefined)).toBeUndefined()
        expect(hcpNamePrefill('')).toBeUndefined()
        expect(hcpNamePrefill('AI agent')).toBeUndefined()
        expect(hcpNamePrefill('  ai agent  ')).toBeUndefined()
        expect(hcpNamePrefill('AI agents')).toBe('AI agents')
        expect(hcpNamePrefill(' Test\u202esite ')).toBe('Testsite')
      })
    })

    // Opened from Requests (the lead, 12-06): the person scanned nothing and may not know who asks, so no name is asked
    // for. The name this phone keeps for that requester (an earlier connection made with the scan and its number, by its
    // key), else the neutral "Unnamed reader": nothing was scanned, so not even "site".
    describe('a request opened from Requests', () => {
      const LINK_PARTS = { clientVid: HCP_CLIENT, uuid: HCP_UUID, threadId: `urn:uuid:${HCP_UUID}` }
      const KEPT = { ...HCP_CONNECTION, id: HCP_CLIENT, name: ' Riverside ' }
      const open = async (
        kept: () => Promise<unknown[]>,
        params: Record<string, unknown> = {},
        state?: Record<string, unknown>
      ) => {
        const flow = hcpFlow(state)
        mockHooks.useHcpApproveFlow = jest.fn(() => flow)
        const ports = { store: { list: jest.fn(kept) } }
        mockHooks.useHcpPorts = jest.fn(() => ports)
        const view = show(<HcpConnectScreen {...screenProps(navigation(), { link: HCP_LINK, ...params })} />)
        await act(async () => undefined)
        return { view, flow }
      }

      it("the requester's kept name: no name step, and the flow starts with it", async () => {
        const { view, flow } = await open(async () => [KEPT], { fromRequests: true })
        expect(view.queryByTestId(id('HcpConnectName'))).toBeNull()
        expect(flow.start).toHaveBeenCalledTimes(1)
        expect(flow.start).toHaveBeenCalledWith({ name: 'Riverside', link: LINK_PARTS })
        expect(view.getByTestId(id('HcpConnectWaiting'))).toBeTruthy()
      })

      it('of several kept for that key, the newest one made with the scan', async () => {
        const { flow } = await open(
          async () => [
            { ...KEPT, name: 'Older', approvedAt: '2099-01-01T07:00:00.000Z' },
            { ...KEPT, name: 'Newer', approvedAt: '2099-01-01T09:00:00.000Z' },
            { ...KEPT, name: 'Its own claim', approvedAt: '2099-01-01T10:00:00.000Z', unchecked: true },
          ],
          { fromRequests: true }
        )
        expect(flow.start).toHaveBeenCalledWith({ name: 'Newer', link: LINK_PARTS })
      })

      it.each([
        ['none kept for it', async () => [{ ...KEPT, id: 'did:key:someone-else', name: 'Other' }]],
        ['the store cannot be read', async () => Promise.reject(new Error('locked'))],
        // CONTROL: a connection approved from Requests (`unchecked`) or read from the VTA's grant list (`listed`) has
        // the requester's own name, or an earlier "Unnamed reader": never taken as a kept name.
        ['only an unchecked one for that key', async () => [{ ...KEPT, name: 'Its own claim', unchecked: true }]],
        ['only a listed one for that key', async () => [{ ...KEPT, name: 'From the grant list', listed: true }]],
        ['one with no name', async () => [{ ...KEPT, name: '  ' }]],
      ])('%s: "Unnamed reader", with no name step', async (_what, kept) => {
        const { view, flow } = await open(kept, { fromRequests: true })
        expect(view.queryByTestId(id('HcpConnectName'))).toBeNull()
        expect(flow.start).toHaveBeenCalledWith({ name: 'ConnectedAgents.UnnamedReader', link: LINK_PARTS })
      })

      it.each([
        ['Approve', { state: 'approve', view: HCP_VIEW }, 'HcpApprove'],
        ['Done', { state: 'approved', view: HCP_VIEW }, 'ConnectConnected'],
      ])('a kept name is still a typed one: %s says it is not checked', async (_what, state, screen) => {
        const { view } = await open(async () => [KEPT], { fromRequests: true }, state)
        expect(view.getByTestId(id(screen))).toBeTruthy()
        const line = view.getByTestId(id('HcpConnectNameUnverified'))
        expect(within(line).getByText('ConnectedAgents.ReaderNameUnchecked')).toBeTruthy()
      })

      it('control: "Unnamed reader" is no name anybody typed, and Approve does not call it unchecked', async () => {
        const { view } = await open(async () => [], { fromRequests: true }, { state: 'approve', view: HCP_VIEW })
        expect(view.getByTestId(id('HcpApprove'))).toBeTruthy()
        expect(view.queryByTestId(id('HcpConnectNameUnverified'))).toBeNull()
      })

      it('control: the same link not from Requests still asks for the name', async () => {
        const { view, flow } = await open(async () => [KEPT])
        expect(view.getByTestId(id('HcpConnectName'))).toBeTruthy()
        expect(flow.start).not.toHaveBeenCalled()
      })

      // The person's own agent (Alberto's run 3, 12-06): its verified HCP binding, stored on its record, names the
      // requester's key on this VTA. Its Keyring name, with no name step and no "unchecked" line; the number stays.
      describe("from the person's own agent, by its verified binding", () => {
        const VTA = 'did:webvh:example:vta'
        const BOUND = { hcpDid: HCP_CLIENT, boundAt: '2026-11-27T09:00:00.000Z' }
        const tutor = (over: NonNullable<Parameters<typeof agentRecord>[0]> = {}) =>
          agentRecord({ name: 'Tutor', vtaDid: VTA, expiresAt: '2099-01-01T00:00:00.000Z', hcpBinding: BOUND, ...over })
        const withOwn = (records: unknown[], vta: string | null = VTA) => {
          const services = { listConnections: async () => records, clock: () => Date.now() }
          mockHooks.useOptionalConnectedAgentsServices = jest.fn(() => services)
          jest.spyOn(vtaAgent, 'getState').mockReturnValue({ ...vtaAgent.getState(), vtaDid: vta ?? undefined })
        }
        afterEach(() => jest.restoreAllMocks())

        it("the agent's own name: no name step, the flow starts with it, and the number step is the flow's as before", async () => {
          withOwn([tutor()])
          const { view, flow } = await open(async () => [KEPT], { fromRequests: true })
          expect(view.queryByTestId(id('HcpConnectName'))).toBeNull()
          expect(flow.start).toHaveBeenCalledTimes(1)
          // Only a name and the link: nothing that skips or answers the number.
          expect(flow.start).toHaveBeenCalledWith({ name: 'Tutor', link: LINK_PARTS })
          expect(view.getByTestId(id('HcpConnectWaiting'))).toBeTruthy()
        })

        it('Approve names it with no "unchecked" line: the name is the person\'s', async () => {
          withOwn([tutor()])
          const { view } = await open(async () => [], { fromRequests: true }, { state: 'approve', view: HCP_VIEW })
          expect(view.getByTestId(id('HcpApprove'))).toBeTruthy()
          expect(view.queryByTestId(id('HcpConnectNameUnverified'))).toBeNull()
        })

        it.each([
          ['no binding', [tutor({ hcpBinding: undefined })], VTA],
          ['a binding of another key', [tutor({ hcpBinding: { ...BOUND, hcpDid: 'did:key:z6MkSomeoneElse' } })], VTA],
          ['a binding on another VTA', [tutor()], 'did:webvh:example:other-vta'],
          ['no VTA known', [tutor()], null],
          ['a revoked agent', [tutor({ state: 'revoked' })], VTA],
        ])("CONTROL: %s: the kept name as before, never the agent's", async (_what, records, vtaDid) => {
          withOwn(records, vtaDid)
          const { flow } = await open(async () => [KEPT], { fromRequests: true })
          expect(flow.start).toHaveBeenCalledWith({ name: 'Riverside', link: LINK_PARTS })
        })

        it('CONTROL: no match and nothing kept: "Unnamed reader"', async () => {
          withOwn([tutor({ hcpBinding: undefined })])
          const { flow } = await open(async () => [], { fromRequests: true })
          expect(flow.start).toHaveBeenCalledWith({ name: 'ConnectedAgents.UnnamedReader', link: LINK_PARTS })
        })

        it('control: the same link not from Requests still asks for the name, binding or not', async () => {
          withOwn([tutor()])
          const { view, flow } = await open(async () => [KEPT])
          expect(view.getByTestId(id('HcpConnectName'))).toBeTruthy()
          expect(flow.start).not.toHaveBeenCalled()
        })
      })
    })

    // The one-scan hold (VtaAsk sets it): the request is off Requests while this screen answers it, and back in
    // Requests once the flow has ended, however, or the screen has closed.
    describe("the one-scan hold on this link's request", () => {
      const LINK_PARTS = { clientVid: HCP_CLIENT, uuid: HCP_UUID, threadId: `urn:uuid:${HCP_UUID}` }
      const REQUEST = hcpApproval()
      beforeEach(() => holdForScan(LINK_PARTS, Date.now() + 5 * 60 * 1000))
      afterEach(() => releaseScanHold())
      // The code's name starts the flow at once (no name step), so the flow is in `state` from the first draw.
      const named = (state: Record<string, unknown>) => {
        mockHooks.useHcpApproveFlow = jest.fn(() => hcpFlow(state))
        expect(isHeldForScan(REQUEST)).toBe(true)
        return show(<HcpConnectScreen {...screenProps(navigation(), { link: HCP_LINK, label: 'Notes site' })} />)
      }

      it.each([
        [{ state: 'cancelled', message: { key: 'ApproveCancelled' } }],
        [{ state: 'failed', error: 'declined', message: { key: 'ApproveNotApproved' } }],
        [{ state: 'expired', message: { key: 'CodeExpired' } }],
        [{ state: 'wrongNumber', message: { key: 'WrongNumber' } }],
        [{ state: 'approved', view: HCP_VIEW }],
      ])('ends when the flow ends (%j): the request shows in Requests again', (state) => {
        const view = named(state)
        expect(isHeldForScan(REQUEST)).toBe(false)
        view.unmount()
      })

      it.each(['waiting', 'numberEntry', 'approve', 'approving'])(
        'control: lasts while the flow runs (%s), and ends when the screen closes',
        (state) => {
          const view = named({ state, view: HCP_VIEW })
          expect(isHeldForScan(REQUEST)).toBe(true)
          view.unmount()
          expect(isHeldForScan(REQUEST)).toBe(false)
        }
      )

      it('Cancel on the name step: the screen closes, and the request shows again', () => {
        mockHooks.useHcpApproveFlow = jest.fn(() => hcpFlow())
        const nav = navigation()
        const view = show(<HcpConnectScreen {...screenProps(nav, { link: HCP_LINK })} />)
        fireEvent.press(view.getByTestId(id('HcpConnectNameCancel')))
        expect(nav.navigate).toHaveBeenCalledWith(Screens.AiAgents)
        view.unmount()
        expect(isHeldForScan(REQUEST)).toBe(false)
      })

      // The approve's warning folds for this flow's own request held for a scan: VtaAsk holds it for a one-scan code,
      // scanned or pasted alike, so the screen folds either. Found as the flow finds it (pending, not expired).
      const pendingRequest = hcpApproval({ expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString() })
      const withApprovals = (approvals: VtiApproval[]) =>
        jest.spyOn(vtaAgent, 'getState').mockReturnValue({ ...vtaAgent.getState(), approvals })

      it('a held request (a one-scan code, scanned or pasted): the warning is under Details', () => {
        const state = withApprovals([pendingRequest])
        try {
          const view = named({ state: 'approve', view: HCP_VIEW })
          expect(view.queryByTestId(id('ConnectNotice'))).toBeNull()
          fireEvent.press(view.getByTestId(id('HcpApproveDetailsToggle')))
          expect(within(view.getByTestId(id('HcpApproveDetails'))).getByTestId(id('ConnectNotice'))).toBeTruthy()
          view.unmount()
        } finally {
          state.mockRestore()
        }
      })

      it('control: nothing held for it, and no fromOwnScan, the warning stays on the main screen', () => {
        const state = withApprovals([pendingRequest])
        try {
          mockHooks.useHcpApproveFlow = jest.fn(() => hcpFlow({ state: 'approve', view: HCP_VIEW }))
          // Released before the screen opens: the code's name starts the flow at once, so Approve is the first draw.
          releaseScanHold()
          const view = show(
            <HcpConnectScreen {...screenProps(navigation(), { link: HCP_LINK, label: 'Notes site' })} />
          )
          expect(view.getByTestId(id('ConnectNotice'))).toBeTruthy()
          view.unmount()
          // Nor when another scan's request is the one held.
          holdForScan(
            { clientVid: HCP_CLIENT, uuid: 'x', threadId: 'urn:uuid:0f8c1d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f' },
            Date.now() + 5 * 60 * 1000
          )
          mockHooks.useHcpApproveFlow = jest.fn(() => hcpFlow({ state: 'approve', view: HCP_VIEW }))
          const other = show(
            <HcpConnectScreen {...screenProps(navigation(), { link: HCP_LINK, label: 'Notes site' })} />
          )
          expect(isHeldForScan(pendingRequest)).toBe(false)
          expect(other.getByTestId(id('ConnectNotice'))).toBeTruthy()
          other.unmount()
        } finally {
          state.mockRestore()
        }
      })

      it("control: another scan's hold is left as it is", () => {
        releaseScanHold()
        const other = { clientVid: HCP_CLIENT, uuid: 'x', threadId: 'urn:uuid:0f8c1d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f' }
        holdForScan(other, Date.now() + 5 * 60 * 1000)
        const otherRequest = hcpApproval({ parentThreadId: other.threadId })
        mockHooks.useHcpApproveFlow = jest.fn(() => hcpFlow({ state: 'expired', message: { key: 'CodeExpired' } }))
        const view = show(<HcpConnectScreen {...screenProps(navigation(), { link: HCP_LINK })} />)
        fireEvent.changeText(view.getByTestId(id('HcpConnectNameField')), 'Notes helper')
        fireEvent.press(view.getByTestId(id('HcpConnectNameContinue')))
        view.unmount()
        expect(isHeldForScan(otherRequest)).toBe(true)
      })
    })

    it('an empty name does not start the flow, and Cancel goes back to AI agents', () => {
      const flow = hcpFlow()
      mockHooks.useHcpApproveFlow = jest.fn(() => flow)
      const nav = navigation()
      const view = connect(nav)
      fireEvent.changeText(view.getByTestId(id('HcpConnectNameField')), '   ')
      fireEvent.press(view.getByTestId(id('HcpConnectNameContinue')))
      expect(flow.start).not.toHaveBeenCalled()
      fireEvent.press(view.getByTestId(id('HcpConnectNameCancel')))
      expect(nav.navigate).toHaveBeenCalledWith(Screens.AiAgents)
    })

    const named = (state: Record<string, unknown>, nav = navigation()) => {
      const flow = hcpFlow(state)
      mockHooks.useHcpApproveFlow = jest.fn(() => flow)
      const view = connect(nav)
      fireEvent.changeText(view.getByTestId(id('HcpConnectNameField')), 'Notes helper')
      fireEvent.press(view.getByTestId(id('HcpConnectNameContinue')))
      return { view, flow, nav }
    }

    it('draws the four-digit number step, and the digits go to typeNumber', () => {
      const { view, flow } = named({ state: 'numberEntry' })
      expect(view.getByTestId(id('ConnectNumber'))).toBeTruthy()
      // Neutral words for a site's code and a terminal's alike (12-05), not the base pairing's terminal title.
      expect(view.getByText('Enter the number shown where you started this.')).toBeTruthy()
      expect(view.queryByText('ConnectedAgents.NumberTitle')).toBeNull()
      // HCP's number is four digits (`hcp/matchNumber.ts`), said in neutral words, as the title (12-05).
      expect(view.getByText('Type the four digits shown where you started this. You get one try.')).toBeTruthy()
      expect(view.queryByText('ConnectedAgents.NumberBodyFourDigits')).toBeNull()
      expect(view.getByTestId(id('ConnectNumberField')).props.accessibilityLabel).toBe(
        'Number shown where you started this'
      )
      expect(view.getAllByTestId(id('ConnectNumberCell'), { includeHiddenElements: true })).toHaveLength(4)
      expect(flow.typeNumber).not.toHaveBeenCalled()
      fireEvent.changeText(view.getByTestId(id('ConnectNumberField')), '4821')
      fireEvent.press(view.getByTestId(id('ConnectNumberContinue')))
      expect(flow.typeNumber).toHaveBeenCalledWith('4821')
    })

    it("Approve asks the owner's confirmation on the phone (confirmOwner), and only then approves", async () => {
      ;(confirmOwner as jest.Mock).mockClear()
      const { view, flow } = named({ state: 'approve', view: HCP_VIEW })
      expect(view.getByTestId(id('HcpApprove'))).toBeTruthy()
      expect(view.getByText('Run by Example Labs.')).toBeTruthy()
      await act(async () => {
        fireEvent.press(view.getByTestId(id('HcpApproveButton')))
      })
      await waitFor(() => expect(flow.approve).toHaveBeenCalledTimes(1))
      expect(confirmOwner as jest.Mock).toHaveBeenCalledTimes(1)
      // The prompt carries Approve's own title, as the base path's does.
      expect((confirmOwner as jest.Mock).mock.calls[0][0]).toBe('ConnectedAgents.ApproveTitle')
      expect(requestBiometricConfirmationUI).not.toHaveBeenCalled()
    })

    it("Approve's prompt names the agent as typed, never with &#39;", async () => {
      jest.mocked(confirmOwner).mockClear()
      const spy = withKeyParams()
      try {
        const { view, flow } = named({ state: 'approve', view: HCP_VIEW })
        await act(async () => {
          fireEvent.press(view.getByTestId(id('HcpApproveButton')))
        })
        await waitFor(() => expect(flow.approve).toHaveBeenCalledTimes(1))
        expect(jest.mocked(confirmOwner).mock.calls[0][0]).toBe(
          `ConnectedAgents.ApproveTitle ${JSON.stringify({ name: 'Notes helper', interpolation: { escapeValue: false } })}`
        )
      } finally {
        spy.mockRestore()
      }
    })

    // Since #1681 Requests opens this screen too, with `{ link }` alone: that approve keeps the warning in view.
    it('opened the Requests way ({ link } only): the "Only continue if…" warning is on the main screen', () => {
      const { view } = named({ state: 'approve', view: HCP_VIEW })
      expect(view.getByTestId(id('ConnectNotice')).props.accessibilityLabel).toBe(
        'Only continue if you started this yourself, just now.'
      )
      fireEvent.press(view.getByTestId(id('HcpApproveDetailsToggle')))
      expect(within(view.getByTestId(id('HcpApproveDetails'))).queryByTestId(id('ConnectNotice'))).toBeNull()
    })

    // "It calls itself" names the code's own name (the name the flow starts with) when the code gave one.
    const READABLE_VIEW = {
      ...HCP_VIEW,
      readable: {
        client: { row: 0, name: 'Agent helper', clientId: HCP_CLIENT },
        term: { row: 1, expiresAt: HCP_CONNECTION.expiresAt },
      },
    }
    it('a code with a label: "It calls itself" names that label, with the key, under Details', () => {
      mockHooks.useHcpApproveFlow = jest.fn(() => hcpFlow({ state: 'approve', view: READABLE_VIEW }))
      const view = show(
        <HcpConnectScreen {...screenProps(navigation(), { link: HCP_LINK, label: 'Riverside School' })} />
      )
      fireEvent.press(view.getByTestId(id('HcpApproveDetailsToggle')))
      const details = within(view.getByTestId(id('HcpApproveDetails')))
      expect(details.getByText(/^It calls itself "Riverside School" \(did:key:/)).toBeTruthy()
      expect(details.queryByText(/^It calls itself "Agent helper"/)).toBeNull()
    })

    // control: with no label, the client name the VTA reports, as before.
    it('control: no label, and "It calls itself" names the VTA\'s client name', () => {
      const { view } = named({ state: 'approve', view: READABLE_VIEW })
      fireEvent.press(view.getByTestId(id('HcpApproveDetailsToggle')))
      const details = within(view.getByTestId(id('HcpApproveDetails')))
      expect(details.getByText(/^It calls itself "Agent helper" \(did:key:/)).toBeTruthy()
    })

    // control: the AI agents camera's own scan (`fromOwnScan: true`) folds it under Details.
    it("control: opened from the AI agents camera's scan, the warning is under Details", () => {
      const flow = hcpFlow({ state: 'approve', view: HCP_VIEW })
      mockHooks.useHcpApproveFlow = jest.fn(() => flow)
      const view = show(<HcpConnectScreen {...screenProps(navigation(), { link: HCP_LINK, fromOwnScan: true })} />)
      fireEvent.changeText(view.getByTestId(id('HcpConnectNameField')), 'Notes helper')
      fireEvent.press(view.getByTestId(id('HcpConnectNameContinue')))
      expect(view.queryByTestId(id('ConnectNotice'))).toBeNull()
      fireEvent.press(view.getByTestId(id('HcpApproveDetailsToggle')))
      expect(within(view.getByTestId(id('HcpApproveDetails'))).getByTestId(id('ConnectNotice'))).toBeTruthy()
    })

    it('Approve names the phone’s lock, read once on opening (ownerLockKind)', async () => {
      const { view } = named({ state: 'approve', view: HCP_VIEW })
      await waitFor(() =>
        expect(view.getByTestId(id('HcpApproveButton')).props.accessibilityLabel).toBe('Approve with Face ID')
      )
    })

    it('Decline cancels the flow (it denies the request), as leaving the screen does', () => {
      const { view, flow } = named({ state: 'approve', view: HCP_VIEW })
      fireEvent.press(view.getByTestId(id('HcpApproveDecline')))
      expect(flow.cancel).toHaveBeenCalledTimes(1)
      expect(flow.approve).not.toHaveBeenCalled()
    })

    it('control: an owner confirmation that is not ok does not approve', async () => {
      ;(confirmOwner as jest.Mock).mockResolvedValueOnce({ ok: false, reason: 'cancelled' })
      const { view, flow } = named({ state: 'approve', view: HCP_VIEW })
      await act(async () => {
        fireEvent.press(view.getByTestId(id('HcpApproveButton')))
      })
      expect(flow.approve).not.toHaveBeenCalled()
    })

    // B (12-05 run): the approve and Done screens said "until 5:34" while the grant ran until 5:29. Done's time is the
    // grant's own end as the VTA recorded it (the stored connection's `grantExpiresAt`, the flow's `recorded`), never
    // the request's `expiresAt`, nor the clock plus the length asked. The words are keys in this test's i18n, so the time
    // is read from the view's own prop.
    const inTwoHours = () => Date.now() + 2 * 60 * 60 * 1000
    const doneWith = (recorded?: Record<string, unknown>) => {
      const ends = inTwoHours()
      const flow = {
        ...hcpFlow({ state: 'approved', view: { ...HCP_VIEW, expiresAt: new Date(ends).toISOString() } }),
        ...(recorded ? { recorded } : {}),
      }
      mockHooks.useHcpApproveFlow = jest.fn(() => flow)
      const view = connect()
      fireEvent.changeText(view.getByTestId(id('HcpConnectNameField')), 'Notes helper')
      fireEvent.press(view.getByTestId(id('HcpConnectNameContinue')))
      return { view, ends }
    }
    const untilLine = /^ConnectedAgents\.ConnectedUntilSentence/

    it("Done's Connected until is the grant's own end as recorded, formatted for the phone", () => {
      const grantEnd = new Date(inTwoHours() - 5 * 60 * 1000).toISOString()
      const { view, ends } = doneWith({ ...HCP_CONNECTION, id: HCP_CLIENT, grantExpiresAt: grantEnd })
      const until = view.UNSAFE_getByType(ConnectedView).props.until
      expect(until).toBe(formatAgentTime(Date.parse(grantEnd)))
      expect(view.getByText(untilLine)).toBeTruthy()
      // control: the grant ends 5 minutes before now + 2 hours (the request's end): Done shows the grant's, not that.
      expect(until).not.toBe(formatAgentTime(ends))
    })

    it('with no grant end known yet, Done says how long, "<name> can read your profile for 2 hours", never a time', () => {
      // The stored connection read, its grant not learnt yet.
      const read = doneWith({ ...HCP_CONNECTION, id: HCP_CLIENT })
      expect(read.view.UNSAFE_getByType(ConnectedView).props.until).toBeUndefined()
      expect(read.view.queryByText(untilLine)).toBeNull()
      expect(read.view.getByText('Notes helper can read your profile for 2 hours')).toBeTruthy()
      read.view.unmount()
      // Nothing read yet: the same.
      const none = doneWith()
      expect(none.view.queryByText(untilLine)).toBeNull()
      expect(none.view.getByText('Notes helper can read your profile for 2 hours')).toBeTruthy()
    })

    // control: once the grant's end is known, "Connected until <time>", and no length.
    it('control: with the grant end known, Done says until when and not how long', () => {
      const grantEnd = new Date(inTwoHours() - 5 * 60 * 1000).toISOString()
      const { view } = doneWith({ ...HCP_CONNECTION, id: HCP_CLIENT, grantExpiresAt: grantEnd })
      expect(view.getByText(untilLine)).toBeTruthy()
      expect(view.queryByText(/can read your profile for /)).toBeNull()
    })

    it("Done is the base Connected view; See details lands on Your profile, with the new reader's details over it", () => {
      const { view, nav } = named({ state: 'approved', view: HCP_VIEW })
      // A memory-access reader is no "AI agent" (12-05): Done draws no such mark. The base Done keeps it (above).
      expect(view.queryByTestId(id('AgentTag'))).toBeNull()
      fireEvent.press(view.getByTestId(id('ConnectSeeDetails')))
      // Your profile in place of the connect screen, so Back from the details is Your profile (12-05).
      expect(nav.replace.mock.calls).toEqual([[Screens.YourProfile]])
      expect(nav.navigate).toHaveBeenCalledWith(Screens.HcpAgentDetails, {
        connectionId: HCP_CLIENT,
        name: 'Notes helper',
      })
      // not the AI agents list, and not the base details
      expect(nav.navigate).not.toHaveBeenCalledWith(Screens.AiAgents)
      expect(nav.navigate).not.toHaveBeenCalledWith(Screens.AgentDetails, expect.anything())
    })

    it('an end (expired) draws its notice, and Close goes back to the list', () => {
      const { view, nav } = named({ state: 'expired', message: { key: 'CodeExpiredStartAgain' } })
      fireEvent.press(view.getByTestId(id('HcpConnectEndClose')))
      expect(nav.navigate).toHaveBeenCalledWith(Screens.AiAgents)
    })

    it('a cancelled flow goes back to the list', () => {
      const { nav } = named({ state: 'cancelled', message: { key: 'ApproveCancelled' } })
      expect(nav.navigate).toHaveBeenCalledWith(Screens.AiAgents)
    })

    // The scan's wait had no end on the screen: a spinner until the flow's own 5-minute limit. Past HCP_WAIT_SHOWN_MS
    // it says nothing has arrived yet, with "Try again".
    describe('the wait for the agent, past its time on screen', () => {
      beforeEach(() => jest.useFakeTimers())
      afterEach(() => jest.useRealTimers())
      const late = (view: ReturnType<typeof connect>) => view.queryByTestId(id('HcpConnectWaitLate'))

      it.each([['idle'], ['waiting']])(
        'control: %s spins with no line until the limit, then says so with Try again',
        (state) => {
          const { view } = named({ state })
          act(() => jest.advanceTimersByTime(HCP_WAIT_SHOWN_MS - 1))
          expect(view.getByTestId(id('HcpConnectWaiting'))).toBeTruthy()
          expect(late(view)).toBeNull()
          act(() => jest.advanceTimersByTime(1))
          expect(view.queryByTestId(id('HcpConnectWaiting'))).toBeNull()
          expect(view.getByText(hcpText('WaitingTooLong', 'en'))).toBeTruthy()
          expect(view.getByTestId(id('HcpConnectWaitTryAgain'))).toBeTruthy()
        }
      )

      it('waiting: Try again reconnects the VTA now, and spins again for the full limit', () => {
        const retry = jest.spyOn(vtaAgent, 'tryAgainNow').mockResolvedValue(undefined)
        try {
          const { view, flow } = named({ state: 'waiting' })
          act(() => jest.advanceTimersByTime(HCP_WAIT_SHOWN_MS))
          expect(retry).not.toHaveBeenCalled()
          fireEvent.press(view.getByTestId(id('HcpConnectWaitTryAgain')))
          expect(retry).toHaveBeenCalledTimes(1)
          // the flow is not started a second time: it is still waiting
          expect(flow.start).toHaveBeenCalledTimes(1)
          expect(view.getByTestId(id('HcpConnectWaiting'))).toBeTruthy()
          act(() => jest.advanceTimersByTime(HCP_WAIT_SHOWN_MS - 1))
          expect(late(view)).toBeNull()
          act(() => jest.advanceTimersByTime(1))
          expect(late(view)).toBeTruthy()
        } finally {
          retry.mockRestore()
        }
      })

      it('idle (the start never got to waiting): Try again starts the flow again with the same name and link', () => {
        const retry = jest.spyOn(vtaAgent, 'tryAgainNow').mockResolvedValue(undefined)
        try {
          const { view, flow } = named({ state: 'idle' })
          expect(flow.start).toHaveBeenCalledTimes(1)
          act(() => jest.advanceTimersByTime(HCP_WAIT_SHOWN_MS))
          fireEvent.press(view.getByTestId(id('HcpConnectWaitTryAgain')))
          expect(flow.start).toHaveBeenCalledTimes(2)
          expect(flow.start).toHaveBeenLastCalledWith({
            name: 'Notes helper',
            link: { clientVid: HCP_CLIENT, uuid: HCP_UUID, threadId: `urn:uuid:${HCP_UUID}` },
          })
          expect(retry).not.toHaveBeenCalled()
        } finally {
          retry.mockRestore()
        }
      })
    })
  })

  describe('HcpNewMemoryScreen', () => {
    const memory = (nav = navigation()) => ({
      nav,
      view: show(<HcpNewMemoryScreen {...screenProps(nav, { id: HCP_CONNECTION.id, name: 'Notes helper' })} />),
    })
    const save = (view: ReturnType<typeof show>, text: string) => {
      fireEvent.changeText(view.getByTestId(id('HcpNewMemoryField')), text)
      fireEvent.press(view.getByTestId(id('HcpNewMemorySave')))
    }

    it('opens with no tool named, from "Add a note", and saves the same way', async () => {
      hcpActions.newMemory.mockResolvedValue({ ok: true, entry: {} })
      const nav = navigation()
      const view = show(<HcpNewMemoryScreen {...screenProps(nav)} />)
      save(view, "I'm vegetarian")
      await waitFor(() => expect(nav.goBack).toHaveBeenCalledTimes(1))
      expect(hcpActions.newMemory).toHaveBeenCalledWith({
        text: "I'm vegetarian",
        language: 'en',
        now: expect.any(Date),
      })
    })

    it("Save adds the text through useHcpActions().newMemory, in the app's language, and goes back once saved", async () => {
      hcpActions.newMemory.mockResolvedValue({ ok: true, entry: {} })
      const { view, nav } = memory()
      expect(view.getByText('Add a note about you')).toBeTruthy()
      save(view, "I'm vegetarian")
      await waitFor(() => expect(nav.goBack).toHaveBeenCalledTimes(1))
      expect(Toast.show).toHaveBeenCalledTimes(1)
      expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ text1: 'Note saved.' }))
      expect(hcpActions.newMemory).toHaveBeenCalledTimes(1)
      expect(hcpActions.newMemory).toHaveBeenCalledWith({
        text: "I'm vegetarian",
        language: 'en',
        now: expect.any(Date),
      })
    })

    it('control: a save the VTA refused keeps the screen, with its line, and does not go back', async () => {
      hcpActions.newMemory.mockResolvedValue({ ok: false, refused: 'hcp:x', message: { key: 'MemoryRefused' } })
      const { view, nav } = memory()
      save(view, "I'm vegetarian")
      await waitFor(() => expect(view.getByTestId(id('HcpNewMemoryOutcome'))).toBeTruthy())
      expect(nav.goBack).not.toHaveBeenCalled()
      expect(Toast.show).not.toHaveBeenCalled()
    })

    it.each([
      ['en', 'en'],
      ['fr', 'fr'],
      ['pt-BR', 'pt-BR'],
      ['pt', 'pt-BR'],
      ['de', 'en'],
    ])("an entry's language for the app's %s is %s", (app, entry) => {
      expect(hcpMemoryLanguageOf(app)).toBe(entry)
    })
  })

  describe('HcpAgentDetailsScreen (backlog 5 part 5)', () => {
    let hcpAnswers: { change: jest.Mock }
    // The VTA's task list, as `vtaAgent.servedTypes` gives it (the same list hcpServed.ts reads): by default it lists
    // `hcp/directives/set/0.1`, so "Answers other people" may be drawn; a test may change it. It answers on a timer, so
    // a test that never waits for it has unmounted before it lands.
    let served: jest.SpyInstance
    beforeEach(() => {
      hcpAnswers = {
        change: jest.fn(async () => ({ ok: true, view: hcpAnswersView('on', 'Notes helper'), sent: true })),
      }
      mockHooks.useHcpAnswers = jest.fn(() => ({
        view: hcpAnswersView('off', 'Notes helper'),
        change: hcpAnswers.change,
        reload: jest.fn(),
      }))
      mockVta.did = 'did:web:vta'
      served = jest
        .spyOn(vtaAgent, 'servedTypes')
        .mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve([HCP_DIRECTIVES_SET]), 0)))
    })
    afterEach(() => {
      served.mockRestore()
      mockVta.did = undefined
    })
    const details = (nav = navigation(), connectionId = HCP_CONNECTION.id) =>
      show(<HcpAgentDetailsScreen {...screenProps(nav, { connectionId, name: 'Notes helper' })} />)

    it('draws the connection from useHcpConnections: its status, "What <name> remembers" and Revoke', () => {
      const view = details()
      expect(view.getByTestId(id('HcpAgentDetails'))).toBeTruthy()
      expect(view.getByText('Notes helper')).toBeTruthy()
      expect(view.getByTestId(id('HcpAgentDetailsStatus'))).toBeTruthy()
      expect(view.queryByText('ConnectedAgents.WhatItRemembers')).toBeNull()
      expect(view.queryByTestId(id('HcpAgentDetailsNewMemory'))).toBeNull()
      expect(view.getByTestId(id('HcpAgentDetailsRevoke'))).toBeTruthy()
      // the base hooks are never the ones read
      expect(mockHooks.useAgentConnection).not.toHaveBeenCalled()
      expect(mockHooks.useAgentConnections).not.toHaveBeenCalled()
    })

    // B (12-05 run): every screen after Approve says the same end for the same connection: the grant's own.
    it('the list row and the details agree with Done for the same connection', async () => {
      // The grant's end, 5 minutes before the request's (HCP_CONNECTION.expiresAt): still running whatever the clock.
      const grantEnd = '2099-01-01T11:55:00.000Z'
      const c = { ...HCP_CONNECTION, grantExpiresAt: grantEnd }
      mockHooks.useHcpConnections = jest.fn(() => ({
        connections: [c],
        loading: false,
        refresh: jest.fn(async () => undefined),
      }))
      mockHooks.useHcpApproveFlow = jest.fn(() => ({
        ...hcpFlow({ state: 'approved', view: HCP_VIEW }),
        recorded: c,
      }))
      const done = show(<HcpConnectScreen {...screenProps(navigation(), { link: HCP_LINK })} />)
      fireEvent.changeText(done.getByTestId(id('HcpConnectNameField')), 'Notes helper')
      fireEvent.press(done.getByTestId(id('HcpConnectNameContinue')))
      const until = done.UNSAFE_getByType(ConnectedView).props.until
      expect(until).toBe(formatAgentTime(Date.parse(grantEnd)))
      done.unmount()
      const words = `Connected until ${until}`
      const shown = details()
      await act(async () => undefined)
      expect(shown.getByTestId(id('HcpAgentDetailsStatus')).props.accessibilityLabel).toBe(words)
      shown.unmount()
      // The reader's row is on Your profile (12-05): it reads "Can read until <time>" from the same end, through the
      // words the row draws (`readerStatusWords` over `hcpStatusKept`).
      const echo = (key: string, params?: Record<string, string>) => `${key} ${params?.time ?? ''}`.trim()
      const format = (iso: string) => formatAgentTime(Date.parse(iso))
      const row = readerStatusWords(echo, hcpStatusKept(c, new Date()), format)
      expect(row).toBe(`ConnectedAgents.ReaderUntil ${until}`)
      // control: the request's own end, the record's `expiresAt`, is a time none of them says.
      expect(until).not.toBe(formatAgentTime(Date.parse(c.expiresAt)))
      expect(row).not.toBe(`ConnectedAgents.ReaderUntil ${format(c.expiresAt)}`)
    })

    it('"What it saw" opens HcpWhatItSaw by its id and name, with the short label read aloud as the title', () => {
      const nav = navigation()
      const view = details(nav)
      const saw = view.getByTestId(id('HcpAgentDetailsWhatItSaw'))
      expect(view.getByText('What it read')).toBeTruthy()
      expect(saw.props.accessibilityLabel).toBe('What "Notes helper" read')
      fireEvent.press(saw)
      expect(nav.navigate).toHaveBeenCalledWith(Screens.HcpWhatItSaw, { id: HCP_CONNECTION.id, name: 'Notes helper' })
    })

    // 12-05: a memory-access reader's details draw no "Answers other people" row and no "AI agent" mark. The wiring
    // (useHcpAnswers for the grant's Client Operator) is kept for when the row comes back.
    it('reads useHcpAnswers for the grant\'s Client Operator, but draws no "Answers on" row and no "AI agent" mark', async () => {
      mockHooks.useHcpConnections = jest.fn(() => ({
        connections: [{ ...HCP_CONNECTION, operator: { id: 'did:web:labs.example', name: 'Example Labs' } }],
        loading: false,
        refresh: jest.fn(async () => undefined),
      }))
      const view = details()
      await act(async () => undefined)
      expect(view.queryByTestId(id('HcpAnswersRow'))).toBeNull()
      expect(view.queryByTestId(id('AgentTag'))).toBeNull()
      expect(mockHooks.useHcpAnswers).toHaveBeenCalledWith(
        { connectionId: HCP_CONNECTION.id, name: 'Notes helper', operatorId: 'did:web:labs.example' },
        'en'
      )
    })

    it('on each return it reads the connection and its "Answers on" view again, not on the first focus', () => {
      const refresh = jest.fn(async () => undefined)
      const reload = jest.fn()
      mockHooks.useHcpConnections = jest.fn(() => ({ connections: [HCP_CONNECTION], loading: false, refresh }))
      mockHooks.useHcpAnswers = jest.fn(() => ({ view: undefined, change: hcpAnswers.change, reload }))
      const nav = navigation()
      details(nav)
      const onFocus = (nav.addListener.mock.calls as unknown as [string, () => void][]).find(
        ([event]) => event === 'focus'
      )?.[1]
      expect(onFocus).toBeDefined()
      onFocus?.()
      expect(refresh).not.toHaveBeenCalled()
      expect(reload).not.toHaveBeenCalled()
      onFocus?.()
      expect(refresh).toHaveBeenCalledTimes(1)
      expect(reload).toHaveBeenCalledTimes(1)
    })

    it('no "Answers on" switch to press, so nothing is turned on', async () => {
      const view = details()
      await act(async () => undefined)
      expect(view.queryByTestId(id('HcpAnswersSwitch'))).toBeNull()
      expect(view.queryByTestId(id('HcpAnswersSheet'))).toBeNull()
      expect(hcpAnswers.change).not.toHaveBeenCalled()
    })

    // What else the details draw while connected: none of it hangs on whether the VTA lists the directive's task.
    const others = ['HcpAgentDetails', 'HcpAgentDetailsStatus', 'HcpAgentDetailsWhatItSaw', 'HcpAgentDetailsRevoke']

    it('the VTA lists hcp/directives/set/0.1: still no "Answers other people" row (12-05), and the rest of the details', async () => {
      const view = details()
      await act(async () => undefined)
      expect(view.queryByTestId(id('HcpAnswersRow'))).toBeNull()
      for (const key of others) expect(view.getByTestId(id(key))).toBeTruthy()
      expect(served).toHaveBeenCalled()
    })

    it.each([
      [
        'lists other tasks but not hcp/directives/set/0.1 (an older VTA)',
        () => served.mockResolvedValue([...HCP_LANE_TASKS]),
      ],
      ['answers with no list', () => served.mockResolvedValue(undefined)],
      ['cannot be asked (the ask fails)', () => served.mockRejectedValue(new Error('unreachable'))],
    ])('the VTA %s: no "Answers other people" row, and the rest of the details stay', async (_, set) => {
      set()
      const view = details()
      await act(async () => undefined)
      expect(served).toHaveBeenCalled()
      expect(view.queryByTestId(id('HcpAnswersRow'))).toBeNull()
      expect(view.queryByTestId(id('HcpAnswersSwitch'))).toBeNull()
      for (const key of others) expect(view.getByTestId(id(key))).toBeTruthy()
    })

    it('while the VTA\'s list is still being read, no "Answers other people" row, nor once the list names the task', async () => {
      let answer: (types: string[] | undefined) => void = () => undefined
      served.mockReturnValue(new Promise<string[] | undefined>((resolve) => (answer = resolve)))
      const view = details()
      await waitFor(() => expect(served).toHaveBeenCalled())
      expect(view.queryByTestId(id('HcpAnswersRow'))).toBeNull()
      for (const key of others) expect(view.getByTestId(id(key))).toBeTruthy()
      // Nor once the list comes back with the task in it (12-05: the row is not drawn on these details).
      await act(async () => answer([HCP_DIRECTIVES_SET]))
      expect(view.queryByTestId(id('HcpAnswersRow'))).toBeNull()
    })

    it('with no VTA administered, the list is not asked and no "Answers other people" row is drawn', async () => {
      mockVta.did = undefined
      const view = details()
      await act(async () => undefined)
      expect(served).not.toHaveBeenCalled()
      expect(view.queryByTestId(id('HcpAnswersRow'))).toBeNull()
      for (const key of others) expect(view.getByTestId(id(key))).toBeTruthy()
    })

    it('control: no answers view (no operator id, or still reading) draws no "Answers on" row', () => {
      mockHooks.useHcpAnswers = jest.fn(() => ({ view: undefined, change: hcpAnswers.change, reload: jest.fn() }))
      const view = details()
      expect(view.getByTestId(id('HcpAgentDetails'))).toBeTruthy()
      expect(view.queryByTestId(id('HcpAnswersRow'))).toBeNull()
      // a connection with no operator gives the hook no target
      expect(mockHooks.useHcpAnswers).toHaveBeenCalledWith(undefined, 'en')
    })

    it('Revoke opens the HCP revoke sheet, whose Revoke is useHcpActions().revoke, and reads the listing again', async () => {
      const refresh = jest.fn(async () => undefined)
      mockHooks.useHcpConnections = jest.fn(() => ({ connections: [HCP_CONNECTION], loading: false, refresh }))
      const view = details()
      fireEvent.press(view.getByTestId(id('HcpAgentDetailsRevoke')))
      expect(view.getByTestId(id('HcpRevokeSheet'))).toBeTruthy()
      expect(hcpActions.revoke).not.toHaveBeenCalled()
      await act(async () => {
        fireEvent.press(view.getByTestId(id('HcpRevokeConfirm')))
      })
      expect(hcpActions.revoke).toHaveBeenCalledTimes(1)
      expect(hcpActions.revoke).toHaveBeenCalledWith(HCP_CONNECTION.id)
      await waitFor(() => expect(view.queryByTestId(id('HcpRevokeSheet'))).toBeNull())
      expect(refresh).toHaveBeenCalled()
      expect(revokeAgentConnection).not.toHaveBeenCalled()
    })

    it('a revoked connection shows its status line, with no Revoke and no New memory', () => {
      mockHooks.useHcpConnections = jest.fn(() => ({
        connections: [{ ...HCP_CONNECTION, revokedAt: HCP_CONNECTION.approvedAt, notice: { state: 'telling' } }],
        loading: false,
        refresh: jest.fn(async () => undefined),
      }))
      const view = details()
      expect(view.getByTestId(id('HcpNoticeLine'))).toBeTruthy()
      expect(view.queryByTestId(id('HcpAgentDetailsRevoke'))).toBeNull()
      expect(view.queryByTestId(id('HcpAgentDetailsNewMemory'))).toBeNull()
      // no directive for an ended connection, but what it saw stays reachable
      expect(view.queryByTestId(id('HcpAnswersRow'))).toBeNull()
      expect(view.getByTestId(id('HcpAgentDetailsWhatItSaw'))).toBeTruthy()
    })

    it("a revoked connection's notice is polled while the details are open, and its told line follows", async () => {
      const revoked = { ...HCP_CONNECTION, revokedAt: '2099-01-01T09:00:00.000Z', notice: { state: 'telling' } }
      const told = { ...revoked, notice: { state: 'told', at: '2099-01-01T09:00:05.000Z' } }
      // The listing as the real hook keeps it: `refresh` reads the record again, now told.
      const refresh = jest.fn()
      mockHooks.useHcpConnections = jest.fn(() => {
        const [record, setRecord] = React.useState<object>(revoked)
        const read = React.useCallback(async () => {
          refresh()
          setRecord(told)
        }, [])
        return { connections: [record], loading: false, refresh: read }
      })
      // The poll's own read, moved by hand.
      let pollReads: (record: object) => void = () => undefined
      mockHooks.useHcpNoticePoll = jest.fn(() => {
        const [record, setRecord] = React.useState<object>(revoked)
        pollReads = setRecord
        return record
      })
      const view = details()
      expect(mockHooks.useHcpNoticePoll).toHaveBeenCalledWith(HCP_CONNECTION.id)
      expect(view.getByText('Revoked. Telling "Notes helper"…')).toBeTruthy()
      // control: the first read is what the details show, so nothing is read again
      expect(refresh).not.toHaveBeenCalled()
      act(() => pollReads(told))
      await waitFor(() => expect(view.getByText(/^Revoked\. "Notes helper" was told at /)).toBeTruthy())
      expect(refresh).toHaveBeenCalledTimes(1)
      expect(view.queryByText('Revoked. Telling "Notes helper"…')).toBeNull()
    })

    it('control: a connection that is not revoked mounts no notice poll', () => {
      const view = details()
      expect(view.getByTestId(id('HcpAgentDetailsRevoke'))).toBeTruthy()
      expect(mockHooks.useHcpNoticePoll).not.toHaveBeenCalled()
    })

    it('control: a connection the listing does not have draws nothing, and nothing is revoked or saved', () => {
      const view = details(navigation(), 'did:key:z6MkSomeoneElse')
      expect(view.queryByTestId(id('HcpAgentDetails'))).toBeNull()
      expect(hcpActions.revoke).not.toHaveBeenCalled()
      expect(hcpActions.newMemory).not.toHaveBeenCalled()
    })

    it('waits while the first listing is read', () => {
      mockHooks.useHcpConnections = jest.fn(() => ({ connections: [], loading: true, refresh: jest.fn() }))
      const view = details()
      expect(view.queryByTestId(id('HcpAgentDetails'))).toBeNull()
      expect(view.UNSAFE_getByType(ActivityIndicator)).toBeTruthy()
    })
  })

  // One agent, one row (12-05): the agent's own signed binding names its HCP identity, and the HCP connection of that
  // client is drawn as the agent's row, with its profile access on the agent's details.
  describe("an agent's own HCP binding (12-05)", () => {
    const AGENT = 'did:key:agent-1'
    /** The agent-connect record behind the listed agent, bound (or not) to HCP_CONNECTION's client. */
    const record = (over: NonNullable<Parameters<typeof agentRecord>[0]> = {}) =>
      agentRecord({
        id: AGENT,
        agentDid: AGENT,
        grantType: 'persistent',
        expiresAt: undefined,
        hcpBinding: { hcpDid: HCP_CONNECTION.id, boundAt: '2026-12-05T08:00:00.000Z' },
        ...over,
      })
    const withRecords = (records: object[]) => {
      const services = { listConnections: jest.fn(async () => records), clock: () => Date.now() }
      mockHooks.useConnectedAgentsServices = jest.fn(() => services)
      return services
    }
    const stored = (list: () => Promise<object[]>) => {
      const ports = { store: { list: jest.fn(list) } }
      mockHooks.useHcpPorts = jest.fn(() => ports)
      return ports
    }
    beforeEach(() => {
      setAgentConnectEnabled(true)
      setHcpEnabled(true)
      mockHooks.useAgentConnections = jest.fn(() => ({
        agents: [agentView({ id: AGENT })],
        loading: false,
        read: true,
        refresh: jest.fn(async () => undefined),
      }))
      stored(async () => [HCP_CONNECTION])
    })

    describe('the list', () => {
      it("a joined connection is not drawn again: the agent's own row is the one row", async () => {
        withRecords([record()])
        const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
        await act(async () => undefined)
        expect(view.getAllByTestId(id('AgentRowOpen'))).toHaveLength(1)
        expect(view.queryByTestId(id('HcpAgentRow'))).toBeNull()
      })

      // Readers (HCP connections) are listed on Your profile, never on AI agents (12-05), so here no connection is
      // drawn whether or not an agent's binding joins it; the join for Your profile is `isJoinedToAgent`
      // (`linked/rows.ts`, tested there).
      it('CONTROL: an agent with no binding: one agent row, and its connection is not drawn here either', async () => {
        withRecords([record({ hcpBinding: undefined })])
        const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
        await act(async () => undefined)
        expect(view.getAllByTestId(id('AgentRowOpen'))).toHaveLength(1)
        expect(view.queryByTestId(id('HcpAgentRow'))).toBeNull()
      })
    })

    describe('the details', () => {
      const open = () =>
        show(<AgentDetailsScreen {...screenProps(navigation(), { agentId: AGENT, name: 'Notes helper' })} />)
      let alert: jest.SpyInstance
      // Each key with its parameters, so the name and the time passed can be seen (the words are the locale files').
      let words: jest.SpyInstance
      beforeEach(() => {
        alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
        words = withKeyParams()
      })
      afterEach(() => {
        alert.mockRestore()
        words.mockRestore()
      })
      /** The buttons of the question Stop asked. */
      const asked = () => alert.mock.calls[0][2] as AlertButton[]

      it('the joined agent can read your profile until its end, with "Stop profile access"', async () => {
        withRecords([record()])
        const view = open()
        await act(async () => undefined)
        const line = within(view.getByTestId(id('AgentDetailsProfileAccess')))
        expect(
          line.getByText(
            `ConnectedAgents.ProfileAccessUntil ${JSON.stringify({ time: formatAgentTime(Date.parse(HCP_CONNECTION.expiresAt)) })}`
          )
        ).toBeTruthy()
        expect(view.getByTestId(id('AgentDetailsStopProfileAccess'))).toBeTruthy()
      })

      it('the words, as approved (12-05), in English', () => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const en = require('../../../localization/en/en.json').ConnectedAgents as Record<string, string>
        expect([
          en.ProfileAccessUntil,
          en.ProfileAccess,
          en.StopProfileAccess,
          en.StopProfileAccessTitle,
          en.StopProfileAccessBody,
          en.StopProfileAccessStop,
        ]).toEqual([
          'Can read your profile until {{time}}',
          'Can read your profile',
          'Stop profile access',
          'Stop “{{name}}” reading your profile?',
          'It stays connected and can still chat with you. It loses access to your profile now.',
          'Stop',
        ])
      })

      it('CONTROL: an agent with no binding shows no profile line', async () => {
        withRecords([record({ hcpBinding: undefined })])
        const view = open()
        await act(async () => undefined)
        expect(view.queryByTestId(id('AgentDetailsProfileAccess'))).toBeNull()
      })

      it('CONTROL: with HCP not served, nothing is read for it and no line is drawn', async () => {
        setHcpEnabled(false)
        const services = withRecords([record()])
        const view = open()
        await act(async () => undefined)
        expect(view.queryByTestId(id('AgentDetailsProfileAccess'))).toBeNull()
        expect(services.listConnections).not.toHaveBeenCalled()
      })

      it('Stop asks first; Cancel does nothing', async () => {
        withRecords([record()])
        const view = open()
        await act(async () => undefined)
        fireEvent.press(view.getByTestId(id('AgentDetailsStopProfileAccess')))
        expect(alert).toHaveBeenCalledTimes(1)
        expect(alert.mock.calls[0][0]).toMatch(/^ConnectedAgents\.StopProfileAccessTitle .*"name":"Notes helper"/)
        expect(alert.mock.calls[0][1]).toBe('ConnectedAgents.StopProfileAccessBody')
        expect(asked().map((b) => [b.text, b.style])).toEqual([
          ['Global.Cancel', 'cancel'],
          ['ConnectedAgents.StopProfileAccessStop', 'destructive'],
        ])
        // Nothing is sent before an answer, and Cancel sends nothing.
        expect(hcpActions.revoke).not.toHaveBeenCalled()
        await act(async () => asked()[0].onPress?.())
        expect(hcpActions.revoke).not.toHaveBeenCalled()
        expect(view.getByTestId(id('AgentDetailsProfileAccess'))).toBeTruthy()
      })

      it('Stop ends only the grant: the agent is not revoked, and the line goes', async () => {
        const ports = stored(async () => [HCP_CONNECTION])
        withRecords([record()])
        const view = open()
        await act(async () => undefined)
        fireEvent.press(view.getByTestId(id('AgentDetailsStopProfileAccess')))
        ports.store.list.mockImplementation(async () => [{ ...HCP_CONNECTION, revokedAt: HCP_CONNECTION.approvedAt }])
        await act(async () => asked()[1].onPress?.())
        expect(hcpActions.revoke).toHaveBeenCalledTimes(1)
        expect(hcpActions.revoke).toHaveBeenCalledWith(HCP_CONNECTION.id)
        // The agent stays connected: neither its Revoke nor its removal ran.
        expect(revokeAgentConnection).not.toHaveBeenCalled()
        expect(agentActions.remove).not.toHaveBeenCalled()
        await waitFor(() => expect(view.queryByTestId(id('AgentDetailsProfileAccess'))).toBeNull())
        expect(view.getByTestId(id('AgentDetailsRevoke'))).toBeTruthy()
      })

      it("a stop that is not confirmed keeps the line and says why, in the HCP revoke's own words", async () => {
        hcpActions.revoke.mockImplementation(async () => ({
          ok: false,
          unreachable: true,
          message: { key: 'RevokeUnreachable', params: { name: 'Notes helper' } },
        }))
        withRecords([record()])
        const view = open()
        await act(async () => undefined)
        fireEvent.press(view.getByTestId(id('AgentDetailsStopProfileAccess')))
        await act(async () => asked()[1].onPress?.())
        expect(view.getByTestId(id('AgentDetailsProfileAccessLine'))).toBeTruthy()
        expect(view.getByTestId(id('AgentDetailsStopProfileAccess'))).toBeTruthy()
      })
    })
  })
})

describe('AgentDetailsScreen', () => {
  const details = (nav = navigation()) =>
    show(<AgentDetailsScreen {...screenProps(nav, { agentId: 'did:key:agent-1', name: 'Notes helper' })} />)

  // F6 (run 1 on 283): "Belongs to" was blank, since nothing set the view's owner.
  describe('"Belongs to" (F6)', () => {
    afterEach(() => {
      mockOwnerName.current = undefined
    })
    const ownerShown = (view: ReturnType<typeof details>) =>
      view.UNSAFE_getByType(AgentDetailsView).props.agent.ownerName as string

    it("names the persona the agent belongs to, from the phone's records", () => {
      mockOwnerName.current = 'Ada'
      expect(ownerShown(details())).toBe('Ada')
    })

    it('CONTROL: until the name is read, the view keeps the owner the listing gave (none in production)', () => {
      expect(ownerShown(details())).toBe('Brook')
      mockHooks.useAgentConnection = jest.fn(() => ({
        agent: agentView({ ownerName: undefined }),
        loading: false,
        refresh: jest.fn(),
        actNames: [],
        rooms: [],
      }))
      expect(ownerShown(details())).toBe('')
    })
  })

  // 283.7: a names listing that failed left "Can use memory ." for good; now one line says so, and Try again lists the
  // names, then reads the agent again.
  it('the names listing failed: the line, and Try again lists the names then reads the agent again', async () => {
    const order: string[] = []
    const refresh = jest.fn(async () => void order.push('refresh'))
    const retry = jest.fn(async () => void order.push('names'))
    mockHooks.useMemoryNamesFailed = jest.fn(() => ({ failed: true, retry }))
    mockHooks.useAgentConnection = jest.fn(() => ({
      agent: agentView({ memories: [{ id: 'keyring-memory-a', name: '' }] }),
      loading: false,
      refresh,
      actNames: [],
      rooms: [],
    }))
    const view = details()
    expect(view.getByTestId(id('AgentDetailsNamesFailed'))).toBeTruthy()
    fireEvent.press(view.getByTestId(id('AgentDetailsNamesTryAgain')))
    await waitFor(() => expect(order).toEqual(['names', 'refresh']))
  })

  it('CONTROL: names listed: no failure line', () => {
    expect(details().queryByTestId(id('AgentDetailsNamesFailed'))).toBeNull()
  })

  it('draws the details from the hooks, with the counts and the owner', () => {
    mockHooks.useMemoryCounts = jest.fn(() => [
      { contextId: 'keyring-memory-a', failed: false, count: 12, complete: true, overWarning: false },
    ])
    const view = details()
    expect(view.getByTestId(id('AgentDetails'))).toBeTruthy()
    expect(mockHooks.useMemoryCounts).toHaveBeenCalledWith('did:key:agent-1', ['keyring-memory-a'])
    expect(view.getByTestId(id('AgentDetailsMemoryCount'))).toBeTruthy()
    // Keep it connected is offered only through useKeepConnectedOffered, which says no here.
    expect(view.queryByTestId(id('AgentDetailsKeepConnected'))).toBeNull()
  })

  // With the chat (R3): Message opens this agent's chat, offered only while the chat service is mounted.
  it('Message opens the agent chat, only with the chat service mounted', () => {
    expect(details().queryByTestId(id('AgentDetailsMessage'))).toBeNull()
    mockChatService = {}
    const nav = navigation()
    const view = details(nav)
    fireEvent.press(view.getByTestId(id('AgentDetailsMessage')))
    expect(nav.navigate).toHaveBeenCalledWith(Screens.AgentChat, { agentId: 'did:key:agent-1', name: 'Notes helper' })
  })

  // 7.16's first entrance (backlog 4 part 1): "Your memories", in its own group after the memories group, opens the
  // memories list. 7.16 is P1
  // (plan §7.0), so the row is offered only with the rooms switch on as well as agent connect's.
  describe('"Your memories" (P1)', () => {
    type TreeNode = { props?: Record<string, unknown>; children?: (TreeNode | string)[] | null }
    const holdsTestId = (node: TreeNode, testID: string): boolean =>
      node.props?.testID === testID ||
      (node.children ?? []).some((c) => typeof c !== 'string' && holdsTestId(c, testID))
    /** The host element drawn right after the one with `testID`, among its siblings. */
    const nextSiblingOf = (root: unknown, testID: string): TreeNode | undefined => {
      const visit = (node: TreeNode): TreeNode | undefined => {
        const kids = (node.children ?? []).filter((c): c is TreeNode => typeof c !== 'string')
        const at = kids.findIndex((c) => c.props?.testID === testID)
        if (at >= 0) return kids[at + 1]
        for (const kid of kids) {
          const found = visit(kid)
          if (found) return found
        }
        return undefined
      }
      return [root].flat().reduce<TreeNode | undefined>((found, n) => found ?? visit(n as TreeNode), undefined)
    }
    const tiers = (p0: boolean, p1: boolean) => {
      setAgentConnectEnabled(p0)
      setAgentRoomsEnabled(p1)
    }
    beforeEach(() => tiers(true, true))
    afterEach(() => tiers(false, false))

    it('"Your memories" opens the memories list, which this stack registers', () => {
      const nav = navigation()
      const view = details(nav)
      const row = view.getByTestId(id('AgentDetailsYourMemories'))
      // In a group of its own, not inside this agent's memories group, so it does not read as this agent's list
      // (plan §6; Keyring's room-copy brief, item 2), with its helper under the label.
      expect(view.getByTestId(id('AgentDetailsMemories'))).not.toContainElement(row)
      expect(row).toHaveTextContent(/ConnectedAgents\.MemoriesTitle/)
      expect(row).toHaveTextContent(/ConnectedAgents\.MemoriesEntryHelper/)
      expect(row.props.accessibilityHint).toBe('ConnectedAgents.MemoriesEntryHelper')
      // ...and that group comes right after the memories group.
      const next = nextSiblingOf(view.toJSON(), id('AgentDetailsMemories'))
      expect(next ? holdsTestId(next, id('AgentDetailsYourMemories')) : false).toBe(true)
      // control: `next` is a sibling, not an ancestor holding both groups.
      expect(holdsTestId(next as TreeNode, id('AgentDetailsMemories'))).toBe(false)
      expect(nav.navigate).not.toHaveBeenCalled()
      fireEvent.press(row)
      expect(nav.navigate).toHaveBeenCalledWith(Screens.AgentMemories)
    })

    it('"Your memories" is offered for an expired agent too: the list is every memory, not this agent\'s grant', () => {
      mockHooks.useAgentConnection = jest.fn(() => ({
        agent: agentView({ status: 'expired', expiresAt: NOW - 1 }),
        loading: false,
        refresh: jest.fn(async () => undefined),
      }))
      const view = details()
      // Control: Change memories, which acts on the grant, is not.
      expect(view.queryByTestId(id('AgentDetailsChangeMemories'))).toBeNull()
      expect(view.getByTestId(id('AgentDetailsYourMemories'))).toBeTruthy()
    })

    it('control: agent connect on and the P1 switch off, the details offer no "Your memories"', () => {
      tiers(true, false)
      const view = details()
      // The details did draw, memories group and all.
      expect(view.getByTestId(id('AgentDetailsMemories'))).toBeTruthy()
      expect(view.queryByTestId(id('AgentDetailsYourMemories'))).toBeNull()
    })

    it('reads the P1 switch once, when the screen mounts', () => {
      tiers(true, false)
      const view = details()
      tiers(true, true)
      view.rerender(
        <BasicAppContext>
          <AgentDetailsScreen {...screenProps(navigation(), { agentId: 'did:key:agent-1', name: 'Notes helper' })} />
        </BasicAppContext>
      )
      expect(view.queryByTestId(id('AgentDetailsYourMemories'))).toBeNull()
    })
  })

  // Keep it connected (step 7.28, canvas 5c): the press opens KeepConnectedSheet; its "Keep connected" takes the
  // owner's confirmation once (the containers' confirm), and only then is the act run.
  const ask = () => confirmOwner as jest.Mock
  const keepFrom = async (view: ReturnType<typeof render>, opener: string) => {
    await act(async () => {
      fireEvent.press(view.getByTestId(id(opener)))
    })
    await act(async () => {
      fireEvent.press(view.getByTestId(id('KeepConnectedSheetConfirm')))
    })
  }

  it("Keep it connected opens the sheet, and acting waits for its Keep connected and the owner's one confirmation", async () => {
    mockHooks.useKeepConnectedOffered = jest.fn(() => true)
    agentActions.keepConnected = jest.fn(async () => ({ ok: true as const }))
    ask().mockClear()
    const view = details()
    expect(mockHooks.useKeepConnectedOffered).toHaveBeenCalledWith('did:key:agent-1')
    await act(async () => {
      fireEvent.press(view.getByTestId(id('AgentDetailsKeepConnected')))
    })
    expect(view.getByTestId(id('KeepConnectedSheet'))).toBeTruthy()
    expect(ask()).not.toHaveBeenCalled()
    expect(agentActions.keepConnected).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.press(view.getByTestId(id('KeepConnectedSheetConfirm')))
    })
    expect(ask()).toHaveBeenCalledTimes(1)
    // The phone's prompt carries the sheet's own title, by key (this suite's translator answers keys).
    expect(ask().mock.calls[0]).toEqual(['ConnectedAgents.KeepConnectedTitle'])
    await waitFor(() => expect(agentActions.keepConnected).toHaveBeenCalledTimes(1))
    expect(agentActions.keepConnected).toHaveBeenCalledWith('did:key:agent-1')
    // Kept: the sheet closes, and no line is drawn.
    await waitFor(() => expect(view.queryByTestId(id('KeepConnectedSheet'))).toBeNull())
    expect(view.queryByTestId(id('AgentDetailsKeepConnectedLine'))).toBeNull()
  })

  it('CONTROL: Not now sends nothing and asks nothing, and a cancelled confirmation leaves the sheet open, unsent', async () => {
    mockHooks.useKeepConnectedOffered = jest.fn(() => true)
    agentActions.keepConnected = jest.fn(async () => ({ ok: true as const }))
    ask().mockClear()
    const view = details()
    await act(async () => {
      fireEvent.press(view.getByTestId(id('AgentDetailsKeepConnected')))
    })
    await act(async () => {
      fireEvent.press(view.getByTestId(id('KeepConnectedSheetNotNow')))
    })
    expect(view.queryByTestId(id('KeepConnectedSheet'))).toBeNull()
    expect(ask()).not.toHaveBeenCalled()
    ask().mockResolvedValueOnce({ ok: false, reason: 'cancelled' })
    await keepFrom(view, 'AgentDetailsKeepConnected')
    expect(ask()).toHaveBeenCalledTimes(1)
    expect(view.getByTestId(id('KeepConnectedSheet'))).toBeTruthy()
    expect(agentActions.keepConnected).not.toHaveBeenCalled()
    // A second press after the declined check asks again, exactly once, and only that confirmed one acts.
    await act(async () => {
      fireEvent.press(view.getByTestId(id('KeepConnectedSheetConfirm')))
    })
    expect(ask()).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(agentActions.keepConnected).toHaveBeenCalledTimes(1))
  })

  it('a Keep it connected that did not fully happen draws its line on the sheet, and on the details once closed', async () => {
    mockHooks.useKeepConnectedOffered = jest.fn(() => true)
    agentActions.keepConnected = jest.fn(async () => ({ ok: false as const, code: 'notRecorded' as const }))
    const view = details()
    await keepFrom(view, 'AgentDetailsKeepConnected')
    await waitFor(() => expect(view.getByTestId(id('KeepConnectedSheetLine'))).toBeTruthy())
    await act(async () => {
      fireEvent.press(view.getByTestId(id('KeepConnectedSheetNotNow')))
    })
    expect(view.getByTestId(id('AgentDetailsKeepConnectedLine'))).toBeTruthy()
    expect(view.queryByTestId(id('AgentDetailsKeepConnected'))).toBeNull()
  })

  // Alberto, 283.14 ("Yes, ~25 s limit"): the sheet waits on the act at most ACT_SHEET_WAIT_MS, then closes with the
  // still-working line while the act runs on; when it ends, the details read the agent again and draw its outcome.
  describe("an act that outlasts the sheet's wait", () => {
    const heldAct = <T,>() => {
      let release: (value: T) => void = () => undefined
      const promise = new Promise<T>((resolve) => (release = resolve))
      return { promise, release }
    }
    const withRefresh = () => {
      const refresh = jest.fn(async () => undefined)
      const agent = agentView()
      mockHooks.useAgentConnection = jest.fn(() => ({ agent, loading: false, refresh }))
      return refresh
    }
    beforeEach(() => jest.useFakeTimers())
    afterEach(() => {
      jest.useRealTimers()
      actWaitForTests()
    })

    it('Keep it connected held past the wait: the sheet closes with the still-working line; once kept, the line goes and the agent is read again', async () => {
      mockHooks.useKeepConnectedOffered = jest.fn(() => true)
      const refresh = withRefresh()
      const kept = heldAct<{ ok: true }>()
      agentActions.keepConnected = jest.fn(() => kept.promise)
      const view = details()
      await keepFrom(view, 'AgentDetailsKeepConnected')
      expect(view.getByTestId(id('KeepConnectedSheet'))).toBeTruthy()
      await act(async () => {
        await jest.advanceTimersByTimeAsync(ACT_SHEET_WAIT_MS)
      })
      expect(view.queryByTestId(id('KeepConnectedSheet'))).toBeNull()
      expect(view.getByTestId(id('AgentDetailsKeepConnectedLine'))).toHaveTextContent(
        'ConnectedAgents.KeepConnectedStillAsking',
        {
          exact: false,
        }
      )
      refresh.mockClear()
      await act(async () => {
        kept.release({ ok: true })
      })
      await waitFor(() => expect(view.queryByTestId(id('AgentDetailsKeepConnectedLine'))).toBeNull())
      expect(refresh).toHaveBeenCalled()
      expect(agentActions.keepConnected).toHaveBeenCalledTimes(1)
    })

    it('Keep it connected that fails after the wait: its line replaces the still-working one', async () => {
      mockHooks.useKeepConnectedOffered = jest.fn(() => true)
      withRefresh()
      const kept = heldAct<{ ok: false; code: 'notRecorded' }>()
      agentActions.keepConnected = jest.fn(() => kept.promise) as never
      const view = details()
      await keepFrom(view, 'AgentDetailsKeepConnected')
      await act(async () => {
        await jest.advanceTimersByTimeAsync(ACT_SHEET_WAIT_MS)
      })
      await act(async () => {
        kept.release({ ok: false, code: 'notRecorded' })
      })
      await waitFor(() =>
        expect(view.getByTestId(id('AgentDetailsKeepConnectedLine'))).toHaveTextContent(
          'ConnectedAgents.KeepNotRecorded',
          {
            exact: false,
          }
        )
      )
    })

    it('Keep it connected asked again from another screen while the first runs joins it: one act, both told when it ends', async () => {
      mockHooks.useKeepConnectedOffered = jest.fn(() => true)
      withRefresh()
      const kept = heldAct<{ ok: false; code: 'notRecorded' }>()
      agentActions.keepConnected = jest.fn(() => kept.promise) as never
      const first = details()
      await keepFrom(first, 'AgentDetailsKeepConnected')
      await act(async () => {
        await jest.advanceTimersByTimeAsync(ACT_SHEET_WAIT_MS)
      })
      const second = details()
      await keepFrom(second, 'AgentDetailsKeepConnected')
      expect(agentActions.keepConnected).toHaveBeenCalledTimes(1)
      await act(async () => {
        kept.release({ ok: false, code: 'notRecorded' })
      })
      for (const view of [first, second])
        await waitFor(() =>
          expect(view.getByTestId(id('AgentDetailsKeepConnectedLine'))).toHaveTextContent(
            'ConnectedAgents.KeepNotRecorded',
            { exact: false }
          )
        )
      expect(agentActions.keepConnected).toHaveBeenCalledTimes(1)
    })

    it('CONTROL: Keep it connected that ends within the wait is as before: kept, the sheet closes, no line', async () => {
      mockHooks.useKeepConnectedOffered = jest.fn(() => true)
      withRefresh()
      const kept = heldAct<{ ok: true }>()
      agentActions.keepConnected = jest.fn(() => kept.promise)
      const view = details()
      await keepFrom(view, 'AgentDetailsKeepConnected')
      await act(async () => {
        await jest.advanceTimersByTimeAsync(ACT_SHEET_WAIT_MS - 1000)
      })
      expect(view.getByTestId(id('KeepConnectedSheet'))).toBeTruthy()
      await act(async () => {
        kept.release({ ok: true })
      })
      await waitFor(() => expect(view.queryByTestId(id('KeepConnectedSheet'))).toBeNull())
      expect(view.queryByTestId(id('AgentDetailsKeepConnectedLine'))).toBeNull()
    })

    it('Extend held past the wait: the sheet closes with the still-working line; once extended, the line goes and the agent is read again', async () => {
      const refresh = withRefresh()
      const extended = heldAct<{ ok: true }>()
      agentActions.extend = jest.fn(() => extended.promise)
      const view = details()
      fireEvent.press(view.getByTestId(id('AgentDetailsExtend')))
      await act(async () => {
        fireEvent.press(view.getByTestId(id('ExtendSheetConfirm')))
      })
      await act(async () => {
        await jest.advanceTimersByTimeAsync(ACT_SHEET_WAIT_MS)
      })
      expect(view.queryByTestId(id('ExtendSheet'))).toBeNull()
      expect(view.getByTestId(id('AgentDetailsExtendLine'))).toHaveTextContent('ConnectedAgents.ExtendStillAsking', {
        exact: false,
      })
      refresh.mockClear()
      await act(async () => {
        extended.release({ ok: true })
      })
      await waitFor(() => expect(view.queryByTestId(id('AgentDetailsExtendLine'))).toBeNull())
      expect(refresh).toHaveBeenCalled()
    })

    it('CONTROL: an Extend that ends within the wait, refused, draws its line as before', async () => {
      withRefresh()
      agentActions.extend = jest.fn(async () => ({ ok: false, code: 'expired' })) as never
      const view = details()
      fireEvent.press(view.getByTestId(id('AgentDetailsExtend')))
      await act(async () => {
        fireEvent.press(view.getByTestId(id('ExtendSheetConfirm')))
      })
      await waitFor(() => expect(view.queryByTestId(id('ExtendSheet'))).toBeNull())
      expect(view.getByTestId(id('AgentDetailsExtendLine'))).toHaveTextContent('ConnectedAgents.ActionExpired', {
        exact: false,
      })
    })
  })

  it('an act that rejects is drawn as a line (not confirmed), never as a blank sheet', async () => {
    mockHooks.useKeepConnectedOffered = jest.fn(() => true)
    agentActions.keepConnected = jest.fn(async () => {
      throw new Error('crashed')
    })
    const view = details()
    await keepFrom(view, 'AgentDetailsKeepConnected')
    await waitFor(() => expect(view.getByTestId(id('KeepConnectedSheetLine'))).toBeTruthy())
  })

  it('Revoke calls revokeAgentConnection with the deps and the id, and closes on revoked', async () => {
    ;(revokeAgentConnection as jest.Mock).mockResolvedValue({ kind: 'revoked' })
    const view = details()
    fireEvent.press(view.getByTestId(id('AgentDetailsRevoke')))
    expect(view.getByTestId(id('RevokeAgentSheet'))).toBeTruthy()
    // The details stay mounted under the sheet.
    expect(view.getByTestId(id('AgentDetails'))).toBeTruthy()
    fireEvent.press(view.getByTestId(id('RevokeAgentConfirm')))
    await waitFor(() => expect(revokeAgentConnection).toHaveBeenCalledWith(DEPS, 'did:key:agent-1'))
    await waitFor(() => expect(view.queryByTestId(id('RevokeAgentSheet'))).toBeNull())
  })

  // F11 (run 1 on 283): after a confirmed Revoke the details said "Connected", with Revoke offered, until the re-read
  // landed. The listing here never changes, so what is shown after the press is the screen's own.
  // 283.5 (Alberto): an agent gone from the phone while its details are open goes back to the list, once.
  describe('the agent gone while its details are open', () => {
    const gone = () =>
      (mockHooks.useAgentConnection = jest.fn(() => ({
        agent: undefined,
        loading: false,
        refresh: jest.fn(),
        actNames: [],
        rooms: [],
      })))

    it('a refresh that finds it gone (an act answered noRecord) goes back to the list, once', async () => {
      const nav = navigation()
      const view = details(nav)
      expect(view.getByTestId(id('AgentDetails'))).toBeTruthy()
      gone()
      view.rerender(
        <BasicAppContext>
          <AgentDetailsScreen {...screenProps(nav, { agentId: 'did:key:agent-1', name: 'Notes helper' })} />
        </BasicAppContext>
      )
      await act(async () => undefined)
      expect(nav.goBack).toHaveBeenCalledTimes(1)
      // Read again while gone: still once.
      view.rerender(
        <BasicAppContext>
          <AgentDetailsScreen {...screenProps(nav, { agentId: 'did:key:agent-1', name: 'Notes helper' })} />
        </BasicAppContext>
      )
      await act(async () => undefined)
      expect(nav.goBack).toHaveBeenCalledTimes(1)
    })

    it('Remove goes back once, even when the refresh after it finds the agent gone', async () => {
      // Remove is offered only for an agent that has ended (expired or revoked).
      mockHooks.useAgentConnection = jest.fn(() => ({
        agent: agentView({ status: 'expired', expiresAt: NOW - 1 }),
        loading: false,
        refresh: jest.fn(async () => undefined),
        actNames: [],
        rooms: [],
      }))
      const nav = navigation()
      const view = details(nav)
      // Remove on an expired agent asks first (12-05): confirmed here.
      const alert = jest.spyOn(Alert, 'alert').mockImplementation(confirmRemove)
      fireEvent.press(view.getByTestId(id('AgentDetailsRemove')))
      alert.mockRestore()
      await waitFor(() => expect(nav.goBack).toHaveBeenCalledTimes(1))
      gone()
      view.rerender(
        <BasicAppContext>
          <AgentDetailsScreen {...screenProps(nav, { agentId: 'did:key:agent-1', name: 'Notes helper' })} />
        </BasicAppContext>
      )
      await act(async () => undefined)
      expect(nav.goBack).toHaveBeenCalledTimes(1)
    })

    it('CONTROL: details opened for an agent not (yet) found do not go back', async () => {
      gone()
      const nav = navigation()
      details(nav)
      await act(async () => undefined)
      expect(nav.goBack).not.toHaveBeenCalled()
    })
  })

  describe('a confirmed revoke shows at once (F11)', () => {
    const shownStatus = (view: ReturnType<typeof details>) => view.UNSAFE_getByType(AgentDetailsView).props.agent.status
    const revokeAndWait = async (view: ReturnType<typeof details>) => {
      fireEvent.press(view.getByTestId(id('AgentDetailsRevoke')))
      fireEvent.press(view.getByTestId(id('RevokeAgentConfirm')))
      await waitFor(() => expect(view.queryByTestId(id('RevokeAgentSheet'))).toBeNull())
    }

    it('revoked: the status is revoked before any re-read, Revoke is no longer offered, and Message goes', async () => {
      ;(revokeAgentConnection as jest.Mock).mockResolvedValue({ kind: 'revoked' })
      mockChatService = {}
      const view = details()
      expect(shownStatus(view)).toBe('connectedUntil')
      expect(view.getByTestId(id('AgentDetailsMessage'))).toBeTruthy()
      await revokeAndWait(view)
      expect(shownStatus(view)).toBe('revoked')
      expect(view.queryByTestId(id('AgentDetailsRevoke'))).toBeNull()
      expect(view.queryByTestId(id('AgentDetailsMessage'))).toBeNull()
    })

    it('CONTROL: a revoke not confirmed changes nothing shown: the status as listed, Revoke still offered', async () => {
      ;(revokeAgentConnection as jest.Mock).mockResolvedValue({ kind: 'unreachable' })
      const view = details()
      fireEvent.press(view.getByTestId(id('AgentDetailsRevoke')))
      fireEvent.press(view.getByTestId(id('RevokeAgentConfirm')))
      await waitFor(() => expect(view.getByTestId(id('RevokeOutcomeNotice'))).toBeTruthy())
      fireEvent.press(view.getByTestId(id('RevokeAgentKeep')))
      expect(shownStatus(view)).toBe('connectedUntil')
      expect(view.getByTestId(id('AgentDetailsRevoke'))).toBeTruthy()
    })

    // Review of #1371: only a confirmed revoke flips the details; nothing else does, and nothing undoes it.
    it.each([
      ['not confirmed', () => Promise.resolve({ kind: 'notConfirmed', reason: 'entryRemains' })],
      ['a revoke that throws', () => Promise.reject(new Error('no record'))],
    ])('%s: the status stays as listed and Revoke is still offered', async (_name, outcome) => {
      ;(revokeAgentConnection as jest.Mock).mockImplementation(outcome)
      const view = details()
      fireEvent.press(view.getByTestId(id('AgentDetailsRevoke')))
      fireEvent.press(view.getByTestId(id('RevokeAgentConfirm')))
      await waitFor(() => expect(revokeAgentConnection).toHaveBeenCalled())
      await act(async () => undefined)
      fireEvent.press(view.getByTestId(id('RevokeAgentKeep')))
      expect(shownStatus(view)).toBe('connectedUntil')
      expect(view.getByTestId(id('AgentDetailsRevoke'))).toBeTruthy()
    })

    it('a re-read that still lists it as connected does not undo a confirmed revoke', async () => {
      ;(revokeAgentConnection as jest.Mock).mockResolvedValue({ kind: 'revoked' })
      const nav = navigation()
      const view = details(nav)
      await revokeAndWait(view)
      // The listing read again, still from before the revoke landed: a new object, the same old status.
      mockHooks.useAgentConnection = jest.fn(() => ({
        agent: agentView({ status: 'connectedUntil' }),
        loading: false,
        refresh: jest.fn(),
        actNames: [],
        rooms: [],
      }))
      view.rerender(
        <BasicAppContext>
          <AgentDetailsScreen {...screenProps(nav, { agentId: 'did:key:agent-1', name: 'Notes helper' })} />
        </BasicAppContext>
      )
      expect(shownStatus(view)).toBe('revoked')
    })

    it('the revoke belongs to its agent: the screen shown for another agent is not revoked', async () => {
      ;(revokeAgentConnection as jest.Mock).mockResolvedValue({ kind: 'revoked' })
      const nav = navigation()
      const view = details(nav)
      await revokeAndWait(view)
      expect(shownStatus(view)).toBe('revoked')
      const other = agentView({ id: 'did:key:agent-2', name: 'Other helper' })
      mockHooks.useAgentConnection = jest.fn((agentId: string) => ({
        agent: agentId === other.id ? other : agentView(),
        loading: false,
        refresh: jest.fn(),
        actNames: [],
        rooms: [],
      }))
      view.rerender(
        <BasicAppContext>
          <AgentDetailsScreen {...screenProps(nav, { agentId: other.id, name: 'Other helper' })} />
        </BasicAppContext>
      )
      expect(shownStatus(view)).toBe('connectedUntil')
      // CONTROL: back on the first agent, it is still revoked.
      view.rerender(
        <BasicAppContext>
          <AgentDetailsScreen {...screenProps(nav, { agentId: 'did:key:agent-1', name: 'Notes helper' })} />
        </BasicAppContext>
      )
      expect(shownStatus(view)).toBe('revoked')
    })

    it('an agent the listing already gives as revoked is not offered Message either', () => {
      mockChatService = {}
      mockHooks.useAgentConnection = jest.fn(() => ({
        agent: agentView({ status: 'revoked' }),
        loading: false,
        refresh: jest.fn(),
        actNames: [],
        rooms: [],
      }))
      expect(details().queryByTestId(id('AgentDetailsMessage'))).toBeNull()
    })
  })

  it.each([
    [{ kind: 'notConfirmed', reason: 'entryRemains' }, 'ConnectedAgents.RevokeNotConfirmedBody'],
    [{ kind: 'unreachable' }, 'ConnectedAgents.RevokeUnreachable'],
  ])('a revoke that came to %j keeps the sheet and says so, with Try again', async (outcome, key) => {
    ;(revokeAgentConnection as jest.Mock).mockResolvedValue(outcome)
    const view = details()
    fireEvent.press(view.getByTestId(id('AgentDetailsRevoke')))
    fireEvent.press(view.getByTestId(id('RevokeAgentConfirm')))
    await waitFor(() => expect(view.getByTestId(id('RevokeOutcomeNotice'))).toBeTruthy())
    expect(view.getByTestId(id('RevokeOutcomeNotice'))).toHaveTextContent(new RegExp(key.replace('.', '\\.')))
    expect(view.getByTestId(id('RevokeTryAgain'))).toBeTruthy()
    expect(view.getByTestId(id('RevokeAgentSheet'))).toBeTruthy()
  })

  // Extend has a sheet of its own (the accepted-wording brief of 2026-12-01, part 3 point 2): not the connect
  // approval drawn again.
  describe('Extend', () => {
    const open = () => {
      const view = details()
      fireEvent.press(view.getByTestId(id('AgentDetailsExtend')))
      return view
    }

    // A translation spy one test sets is put back whatever that test came to, so its failure fails nothing else.
    let spy: jest.SpyInstance | undefined
    afterEach(() => {
      spy?.mockRestore()
      spy = undefined
    })

    it("opens its own sheet, with its own words and the time the grant will run to, and none of Approve's", () => {
      spy = withKeyParams()
      const view = open()
      const sheet = view.getByTestId(id('ExtendSheet'))
      expect(sheet).toHaveTextContent(
        'ConnectedAgents.ExtendTitle {"name":"Notes helper","interpolation":{"escapeValue":false}}',
        { exact: false }
      )
      const until = formatAgentTime(Date.now() + 4 * 60 * 60 * 1000)
      expect(sheet).toHaveTextContent(`ConnectedAgents.ExtendBody ${JSON.stringify({ time: until })}`, { exact: false })
      // Not the connect approval: no Approve screen, and none of its lines.
      expect(view.queryByTestId(id('ConnectApprove'))).toBeNull()
      expect(view.queryByTestId(id('ConnectApproveOwnTerminal'))).toBeNull()
      expect(view.queryByText(/ApproveOwnTerminal|ApproveRunBy|ApproveNotSignIn|ApproveChat/)).toBeNull()
      expect(agentActions.extend).not.toHaveBeenCalled()
    })

    it('"Extend" asks the phone first, with the prompt\'s own title and not the sheet\'s, then extends once and closes', async () => {
      ;(confirmOwner as jest.Mock).mockClear()
      const view = open()
      await act(async () => {
        fireEvent.press(view.getByTestId(id('ExtendSheetConfirm')))
      })
      await waitFor(() => expect(agentActions.extend).toHaveBeenCalledWith('did:key:agent-1'))
      expect(agentActions.extend).toHaveBeenCalledTimes(1)
      expect((confirmOwner as jest.Mock).mock.calls).toEqual([['ConnectedAgents.ApproveTitle']])
      await waitFor(() => expect(view.queryByTestId(id('ExtendSheet'))).toBeNull())
    })

    it('"Not now" closes the sheet: nothing is asked of the phone and nothing is sent', async () => {
      ;(confirmOwner as jest.Mock).mockClear()
      const view = open()
      await act(async () => {
        fireEvent.press(view.getByTestId(id('ExtendSheetNotNow')))
      })
      expect(view.queryByTestId(id('ExtendSheet'))).toBeNull()
      expect(confirmOwner).not.toHaveBeenCalled()
      expect(agentActions.extend).not.toHaveBeenCalled()
    })

    it('an Extend that did not fully happen closes the sheet and leaves its line on the details', async () => {
      agentActions.extend.mockResolvedValue({ ok: false, code: 'expired' } as never)
      const view = open()
      await act(async () => {
        fireEvent.press(view.getByTestId(id('ExtendSheetConfirm')))
      })
      await waitFor(() => expect(view.queryByTestId(id('ExtendSheet'))).toBeNull())
      expect(view.getByTestId(id('AgentDetailsExtendLine'))).toBeTruthy()
    })

    it('an Extend that throws still closes the sheet, and is drawn as a line, never as nothing', async () => {
      agentActions.extend.mockRejectedValue(new Error('the VTA did not answer'))
      const view = open()
      await act(async () => {
        fireEvent.press(view.getByTestId(id('ExtendSheetConfirm')))
      })
      await waitFor(() => expect(view.queryByTestId(id('ExtendSheet'))).toBeNull())
      expect(view.getByTestId(id('AgentDetailsExtendLine'))).toBeTruthy()
    })
  })

  it('Change memories opens the picker inline', () => {
    const view = details()
    fireEvent.press(view.getByTestId(id('AgentDetailsChangeMemories')))
    expect(view.getByTestId(id('ChangeMemories'))).toBeTruthy()
    expect(view.getByTestId(id('AgentDetails'))).toBeTruthy()
  })
})

describe('ConnectAgentScreen draws each pairing phase', () => {
  const pending = {
    choice: {
      name: 'Notes helper',
      ownerPersonaDid: 'did:web:brook',
      memoryContexts: ['keyring-memory-a'],
      purposes: ['personalisation'],
    },
    link: { kind: 'fallback', agentDid: 'did:key:t', requestId: 'req-1', exp: 0 },
    vtaDid: 'did:web:vta',
    requestId: 'req-1',
    deadline: NOW + 60_000,
  }
  const pairingIn = (state: object) => {
    const pairing = {
      state,
      start: jest.fn(async () => state),
      scan: jest.fn(async () => state),
      enterNumber: jest.fn(async () => ({ sent: true })),
      approve: jest.fn(async () => state),
      cancel: jest.fn(async () => state),
    }
    mockHooks.useAgentPairing = jest.fn(() => pairing)
    return pairing
  }
  const connect = (nav = navigation()) => show(<ConnectAgentScreen {...screenProps(nav)} />)

  it.each([
    [{ phase: 'idle' }, 'ConnectAgentForm'],
    [{ phase: 'awaitingScan', choice: pending.choice }, 'ConnectScan'],
    [{ phase: 'awaitingNumber', ...pending }, 'ConnectNumber'],
    [{ phase: 'awaitingApproval', ...pending, disclosure: { requester: 'laptop' } }, 'ConnectApprove'],
    [
      {
        phase: 'awaitingEnrolment',
        choice: pending.choice,
        vtaDid: 'did:web:vta',
        grantedContexts: [],
        grantedAt: NOW,
      },
      'ConnectConnecting',
    ],
    [{ phase: 'failed', reason: 'foreign-vta' }, 'ConnectFailure'],
    [{ phase: 'expired' }, 'ConnectFailure'],
    [{ phase: 'locked', lockout: { locked: true, until: NOW + 60_000, minutesLeft: 1 } }, 'ConnectFailure'],
  ])('%j draws %s', (state, testId) => {
    pairingIn(state)
    const view = connect()
    expect(view.getByTestId(id(testId))).toBeTruthy()
  })

  // The memory-access connect's number step has neutral words (12-05); the base pairing keeps its terminal title.
  it("the base number step keeps its terminal words, not the memory-access connect's neutral title", () => {
    pairingIn({ phase: 'awaitingNumber', ...pending })
    const view = connect()
    expect(view.getByText('ConnectedAgents.NumberTitle')).toBeTruthy()
    expect(view.queryByText('Enter the number shown where you started this.')).toBeNull()
    // The body and the field's label keep the terminal words too.
    expect(view.getByText('ConnectedAgents.NumberBodyTwoDigits')).toBeTruthy()
    expect(view.getByTestId(id('ConnectNumberField')).props.accessibilityLabel).toBe('ConnectedAgents.NumberFieldLabel')
  })

  // The agent's own memory, made at this pairing, is named on Approve by the agent's name as typed, so "Maya's tutor's
  // memory" never reads "Maya&#39;s tutor's memory": both the label and the Approve line ask i18next not to escape.
  it("Approve names the agent's own memory with the agent's name as typed, so an apostrophe is not &#39;", () => {
    const spy = withKeyParams()
    try {
      const own = 'keyring-agent-own'
      const choice = { ...pending.choice, name: "Maya's tutor", agentContext: own, memoryContexts: [own] }
      pairingIn({ phase: 'awaitingApproval', ...pending, choice })
      const view = connect()
      const raw = { interpolation: { escapeValue: false } }
      const label = `ConnectedAgents.AgentOwnMemory ${JSON.stringify({ name: "Maya's tutor", ...raw })}`
      expect(view.getByText(`ConnectedAgents.ApproveMemories ${JSON.stringify({ names: label, ...raw })}`)).toBeTruthy()
    } finally {
      spy.mockRestore()
    }
  })

  // IN-1283: only a running connect stands in the way of a code that arrives (agentCode.ts).
  it.each([
    [{ phase: 'idle' }, true],
    [{ phase: 'awaitingScan', choice: pending.choice }, true],
    [{ phase: 'awaitingNumber', ...pending }, true],
    [{ phase: 'awaitingApproval', ...pending, disclosure: { requester: 'laptop' } }, true],
    [
      {
        phase: 'awaitingEnrolment',
        choice: pending.choice,
        vtaDid: 'did:web:vta',
        grantedContexts: [],
        grantedAt: NOW,
      },
      true,
    ],
    [{ phase: 'failed', reason: 'foreign-vta' }, false],
    [{ phase: 'expired' }, false],
    [{ phase: 'locked', lockout: { locked: true, until: NOW + 60_000, minutesLeft: 1 } }, false],
    [{ phase: 'cancelled' }, false],
    [{ phase: 'notFinished' }, false],
  ])('%j: a connect in progress, %s; none once the screen is gone', (state, running) => {
    pairingIn(state)
    const view = connect()
    expect(connectInProgress()).toBe(running)
    view.unmount()
    expect(connectInProgress()).toBe(false)
  })

  describe('a scan that was refused, and the screen left without its Close', () => {
    const scanStep = () => {
      const pairing = pairingIn({ phase: 'awaitingScan', choice: pending.choice })
      return { pairing, view: connect() }
    }
    const pasteBad = (view: ReturnType<typeof render>) => {
      fireEvent.press(view.getByTestId(id('ConnectScanPaste')))
      fireEvent.changeText(view.getByTestId(id('ConnectScanLink')), 'https://example.com/not-a-code')
      fireEvent.press(view.getByTestId(id('ConnectScanLinkContinue')))
      expect(view.getByTestId(id('ConnectFailure'))).toBeTruthy()
    }

    it('marks its pairing cancelled, once, as the screen goes', () => {
      const { pairing, view } = scanStep()
      pasteBad(view)
      expect(pairing.cancel).not.toHaveBeenCalled()
      view.unmount()
      expect(pairing.cancel).toHaveBeenCalledTimes(1)
    })

    it('CONTROL: a scan step that refused nothing is left as it is', () => {
      const { pairing, view } = scanStep()
      view.unmount()
      expect(pairing.cancel).not.toHaveBeenCalled()
    })

    it('opened with a code it cannot take, before anything started: nothing to cancel', () => {
      const pairing = pairingIn({ phase: 'idle' })
      const view = show(<ConnectAgentScreen {...screenProps(navigation(), { link: 'https://example.com/no' })} />)
      expect(view.getByTestId(id('ConnectFailure'))).toBeTruthy()
      view.unmount()
      expect(pairing.cancel).not.toHaveBeenCalled()
    })
  })

  it('a code the pairing cannot take, and a form that cannot start, are not a connect in progress', () => {
    pairingIn({ phase: 'idle' })
    const refused = show(<ConnectAgentScreen {...screenProps(navigation(), { link: 'https://example.com/no' })} />)
    expect(refused.getByTestId(id('ConnectFailure'))).toBeTruthy()
    expect(connectInProgress()).toBe(false)
    refused.unmount()
    mockHooks.useConnectGuard = jest.fn(() => 'notAdministrator')
    const guarded = connect()
    expect(connectInProgress()).toBe(false)
    guarded.unmount()
    mockHooks.useConnectGuard = jest.fn(() => 'ok')
  })

  it('the form waits at "checking" while the personas are read, so a choice never goes without one', () => {
    pairingIn({ phase: 'idle' })
    mockHooks.usePersonaList = jest.fn(() => ({ personas: [], loading: true, failed: false, refresh: jest.fn() }))
    const view = connect()
    expect(view.getByTestId(id('ConnectAgentChecking'))).toBeTruthy()
    expect(view.queryByTestId(id('ConnectAgentContinue'))).toBeNull()
    expect(view.queryByTestId(id('AgentNoPersona'))).toBeNull()
  })

  it('with no persona, read to the end, it says one is needed and opens My VTA, never "checking" for good', () => {
    pairingIn({ phase: 'idle' })
    mockHooks.usePersonaList = jest.fn(() => ({ personas: [], loading: false, failed: false, refresh: jest.fn() }))
    const view = connect()
    expect(view.getByTestId(id('AgentNoPersona'))).toBeTruthy()
    expect(view.getByText('ConnectedAgents.NoPersonaTitle')).toBeTruthy()
    expect(view.queryByTestId(id('ConnectAgentChecking'))).toBeNull()
    expect(view.queryByTestId(id('ConnectAgentContinue'))).toBeNull()
    // Open My VTA goes through the root navigation (useOpenMyVta) to the Settings tab, with Settings under My VTA so
    // the tab bar stays and My VTA has a back (IN-1240; real navigators in navigators/__tests__/myVtaInSettingsTab).
    const root = useNavigation()
    ;(root.navigate as jest.Mock).mockClear()
    fireEvent.press(view.getByTestId(id('AgentOpenMyVta')))
    expect(root.navigate).toHaveBeenCalledWith(Stacks.TabStack, {
      screen: TabStacks.SettingStack,
      params: { screen: Screens.MyVta, initial: false },
    })
    // IN-1213: "Join a community" opens My VTA's Join, over My VTA's home so Back reaches it.
    ;(root.navigate as jest.Mock).mockClear()
    fireEvent.press(view.getByTestId(id('AgentNoPersonaJoin')))
    expect(root.navigate).toHaveBeenCalledTimes(1)
    expect(root.navigate).toHaveBeenCalledWith(Stacks.TabStack, {
      screen: TabStacks.SettingStack,
      params: { screen: Screens.MyVta, initial: false, params: { screen: Screens.VtiJoin, initial: false } },
    })
  })

  // The persona list is read only once the guard says ok: a guard that is still checking or has refused keeps its own
  // view, so a phone that cannot pair at all is never told it only lacks a community identity.
  it.each([
    ['checking', 'ConnectAgentChecking'],
    ['notAdministrator', 'ConnectFailure'],
    ['vtaTooOld', 'ConnectFailure'],
    ['unreachable', 'ConnectFailure'],
  ])('a guard of %s with no persona draws %s, never the no-persona view', (guardValue, testId) => {
    pairingIn({ phase: 'idle' })
    mockHooks.useConnectGuard = jest.fn(() => guardValue)
    mockHooks.usePersonaList = jest.fn(() => ({ personas: [], loading: false, failed: false, refresh: jest.fn() }))
    const view = connect()
    expect(view.getByTestId(id(testId))).toBeTruthy()
    expect(view.queryByTestId(id('AgentNoPersona'))).toBeNull()
  })

  // A failed read is not "none" (#1173's review): the screen says it could not check and offers to read again.
  it('with the personas unread, it says it could not check, never that one is needed, and Check again reads again', () => {
    pairingIn({ phase: 'idle' })
    const refresh = jest.fn(async () => undefined)
    mockHooks.usePersonaList = jest.fn(() => ({ personas: [], loading: false, failed: true, refresh }))
    const view = connect()
    expect(view.getByTestId(id('AgentPersonasUnread'))).toBeTruthy()
    expect(view.queryByTestId(id('AgentNoPersona'))).toBeNull()
    expect(view.queryByTestId(id('ConnectAgentContinue'))).toBeNull()
    fireEvent.press(view.getByTestId(id('AgentCheckAgain')))
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  // 283.9: the AI agents tab's one scanner sends a base code here, already scanned.
  describe('opened with a code already scanned', () => {
    // The agent-connect code is read only with agent connect on, as it is in every build since 283.7.
    beforeEach(() => setAgentConnectEnabled(true))
    afterEach(() => setAgentConnectEnabled(false))
    it('a good code: the form first, then at the scan step the code is used, once, with no scanner', () => {
      const pairing = pairingIn({ phase: 'idle' })
      const view = show(<ConnectAgentScreen {...screenProps(navigation(), { link: BASE_CODE() })} />)
      expect(view.getByTestId(id('ConnectAgentForm'))).toBeTruthy()
      expect(pairing.scan).not.toHaveBeenCalled()
      // The form's Continue started the pairing; it reaches its scan step.
      ;(pairing as { state: object }).state = { phase: 'awaitingScan' }
      view.rerender(
        <BasicAppContext>
          <ConnectAgentScreen {...screenProps(navigation(), { link: BASE_CODE() })} />
        </BasicAppContext>
      )
      view.rerender(
        <BasicAppContext>
          <ConnectAgentScreen {...screenProps(navigation(), { link: BASE_CODE() })} />
        </BasicAppContext>
      )
      expect(pairing.scan).toHaveBeenCalledTimes(1)
      expect(pairing.scan).toHaveBeenCalledWith(
        expect.objectContaining({ kind: 'fallback', agentDid: expect.stringMatching(/^did:key:/) })
      )
    })

    it('an expired code: "expired" at once, before the form, and nothing is scanned', () => {
      const pairing = pairingIn({ phase: 'idle' })
      const expired = BASE_CODE().replace(/_exp=\d+/, `_exp=${Math.floor(Date.now() / 1000) - 600}`)
      const view = show(<ConnectAgentScreen {...screenProps(navigation(), { link: expired })} />)
      expect(view.getByTestId(id('ConnectFailure'))).toBeTruthy()
      expect(view.getByLabelText('ConnectedAgents.FailExpired')).toBeTruthy()
      expect(view.queryByTestId(id('ConnectAgentForm'))).toBeNull()
      expect(pairing.scan).not.toHaveBeenCalled()
    })

    it('a code the pairing cannot take: said at once, before the form, and nothing is scanned', () => {
      const pairing = pairingIn({ phase: 'idle' })
      const view = show(
        <ConnectAgentScreen {...screenProps(navigation(), { link: 'https://example.com/not-a-link' })} />
      )
      expect(view.getByTestId(id('ConnectFailure'))).toBeTruthy()
      expect(view.queryByTestId(id('ConnectAgentForm'))).toBeNull()
      expect(pairing.scan).not.toHaveBeenCalled()
    })

    it('CONTROL: opened with no code: at the scan step the scanner, and nothing scanned by itself', () => {
      const pairing = pairingIn({ phase: 'awaitingScan' })
      const view = show(<ConnectAgentScreen {...screenProps(navigation())} />)
      expect(view.getByTestId(id('ConnectScan'))).toBeTruthy()
      expect(pairing.scan).not.toHaveBeenCalled()
    })
  })

  it('// control: with a persona, the form is drawn, with no prerequisite view', () => {
    pairingIn({ phase: 'idle' })
    const view = connect()
    expect(view.getByTestId(id('ConnectAgentContinue'))).toBeTruthy()
    expect(view.queryByTestId(id('AgentNoPersona'))).toBeNull()
  })

  // 283.7: "Acting as" was never asked (the screen gave the form no personas) and the pairing always took the first
  // persona, so a second persona could not be given an agent. A room's "Connect an agent for <persona>" opens this
  // screen for that persona.
  describe('which persona the agent acts for', () => {
    const BROOK = { did: 'did:web:brook', name: 'Brook' }
    const COLLEGE = { did: 'did:web:college', name: 'Brook at College' }
    const open = (personas: { did: string; name: string }[], params?: object) => {
      const pairing = pairingIn({ phase: 'idle' })
      mockHooks.usePersonaList = jest.fn(() => ({ personas, loading: false, failed: false, refresh: jest.fn() }))
      // Named as listed, unless the test named one itself.
      for (const p of personas) mockNamed.byDid[p.did] ??= p
      const view = show(<ConnectAgentScreen {...screenProps(navigation(), params)} />)
      fireEvent.changeText(view.getByTestId(id('ConnectAgentName')), 'Notes helper')
      const started = () => (pairing.start as jest.Mock).mock.calls.map(([c]) => c.ownerPersonaDid)
      const choices = () => (pairing.start as jest.Mock).mock.calls.map(([c]) => c)
      const press = () => fireEvent.press(view.getByTestId(id('ConnectAgentContinue')))
      return { view, started, choices, press }
    }

    it('opened by Connect again: the old row the pairing comes from goes with it, as againFrom', () => {
      const { choices, press } = open([BROOK], { againFrom: 'did:key:old-agent' })
      press()
      expect(choices()).toEqual([
        expect.objectContaining({ againFrom: 'did:key:old-agent', ownerPersonaDid: BROOK.did }),
      ])
    })

    it('CONTROL: opened by Connect, the pairing carries no againFrom', () => {
      const { choices, press } = open([BROOK])
      press()
      expect(choices()).toHaveLength(1)
      expect(choices()[0]).not.toHaveProperty('againFrom')
    })

    it('two personas: "Acting as" is asked, and the one picked is the one the pairing acts for', () => {
      const { view, started, press } = open([BROOK, COLLEGE])
      expect(view.getByTestId(id('ActingAsRow'))).toBeTruthy()
      press()
      // Nothing chosen yet: Continue waits.
      expect(started()).toEqual([])
      fireEvent.press(view.getByLabelText('Brook at College'))
      press()
      expect(started()).toEqual([COLLEGE.did])
    })

    it('CONTROL: one persona: no row, and the pairing acts for it', () => {
      const { view, started, press } = open([BROOK])
      expect(view.queryByTestId(id('ActingAsRow'))).toBeNull()
      press()
      expect(started()).toEqual([BROOK.did])
    })

    it('opened for a persona: it starts chosen, and Continue acts for it at once', () => {
      const { started, press } = open([BROOK, COLLEGE], { actingAs: COLLEGE.did })
      press()
      expect(started()).toEqual([COLLEGE.did])
    })

    it('opened for a persona, then another picked: the pick wins', () => {
      const { view, started, press } = open([BROOK, COLLEGE], { actingAs: COLLEGE.did })
      // Chosen, so the list is closed: the row opens it.
      fireEvent.press(view.getByTestId(id('ActingAsRow')))
      fireEvent.press(view.getByLabelText('Brook'))
      press()
      expect(started()).toEqual([BROOK.did])
    })

    it("CONTROL: opened for a persona that is not the phone's: never used; with one persona, that one", () => {
      const { started, press } = open([BROOK], { actingAs: 'did:web:stranger' })
      press()
      expect(started()).toEqual([BROOK.did])
    })

    it("CONTROL: opened for a persona that is not the phone's, with two: nothing chosen, so Continue waits", () => {
      const { started, press } = open([BROOK, COLLEGE], { actingAs: 'did:web:stranger' })
      press()
      expect(started()).toEqual([])
    })

    // 283.9 (Alberto's notes; eb): the picker showed each persona's label ("keyring-mw11qbbt").
    it('each identity by the name joined as and its community, never its label', () => {
      mockNamed.byDid['did:web:brook'] = { did: 'did:web:brook', name: 'Brook Ada', community: 'Campus' }
      mockNamed.byDid['did:web:college'] = { did: 'did:web:college', name: 'Brook Ada', community: 'College' }
      const { view, started, press } = open([
        { did: 'did:web:brook', name: 'keyring-mw11qbbt' },
        { did: 'did:web:college', name: 'keyring-mw22xyz' },
      ])
      expect(view.getAllByText('Brook Ada')).toHaveLength(2)
      expect(view.getByText('Campus')).toBeTruthy()
      expect(view.queryByText(/keyring-mw/)).toBeNull()
      fireEvent.press(view.getByLabelText('Brook Ada, College'))
      // Collapsed: two rows share line 1, so the row says the community too.
      fireEvent.press(view.getByTestId(id('ActingAsRow')))
      expect(view.getByTestId(id('ActingAsRow'))).toHaveTextContent(/Brook Ada · College/)
      press()
      expect(started()).toEqual(['did:web:college'])
    })

    it("a room's persona held by another VTA: said above Acting as, nothing chosen; with that VTA linked, how to switch", () => {
      mockNamed.byDid['did:web:elsewhere'] = { did: 'did:web:elsewhere', name: 'Ada', community: 'Farm' }
      mockNamed.vta['did:web:elsewhere'] = 'did:vta:two'
      const state = {
        ...vtaAgent.getState(),
        agents: [
          { vtaDid: 'did:vta:one', label: 'One' },
          { vtaDid: 'did:vta:two', label: 'Two' },
        ],
      }
      const spy = jest.spyOn(vtaAgent, 'getState').mockReturnValue(state)
      try {
        const { view, started, press } = open([BROOK, COLLEGE], { actingAs: 'did:web:elsewhere' })
        const said = view.getByTestId(id('ConnectAgentOtherVta'))
        expect(said).toHaveTextContent(/ConnectedAgents\.ActingAsOtherVta/)
        expect(said).toHaveTextContent(/ConnectedAgents\.ActingAsOtherVtaSwitch/)
        // The list stays, nothing chosen: Continue waits for a pick.
        expect(view.getByTestId(id('ActingAsRow'))).toBeTruthy()
        press()
        expect(started()).toEqual([])
      } finally {
        spy.mockRestore()
      }
    })

    it('its VTA no longer linked here: said, with no switch line', () => {
      mockNamed.byDid['did:web:elsewhere'] = { did: 'did:web:elsewhere', name: 'Ada', community: 'Farm' }
      mockNamed.vta['did:web:elsewhere'] = 'did:vta:gone'
      const { view } = open([BROOK, COLLEGE], { actingAs: 'did:web:elsewhere' })
      const said = view.getByTestId(id('ConnectAgentOtherVta'))
      expect(said).toHaveTextContent(/ConnectedAgents\.ActingAsOtherVta/)
      expect(said).not.toHaveTextContent(/ActingAsOtherVtaSwitch/)
    })

    it("CONTROL: opened for one of this VTA's personas: nothing said", () => {
      const { view } = open([BROOK, COLLEGE], { actingAs: COLLEGE.did })
      expect(view.queryByTestId(id('ConnectAgentOtherVta'))).toBeNull()
    })

    // Review of #1461: "Check again" read only the personas, so a names read that failed stayed failed.
    it('"Check again" reads the personas and their names again', () => {
      const refresh = jest.fn(async () => undefined)
      mockHooks.usePersonaList = jest.fn(() => ({ personas: [BROOK], loading: false, failed: false, refresh }))
      mockNamed.failed = true
      pairingIn({ phase: 'idle' })
      const view = show(<ConnectAgentScreen {...screenProps(navigation())} />)
      fireEvent.press(view.getByTestId(id('AgentCheckAgain')))
      expect(refresh).toHaveBeenCalledTimes(1)
      expect(mockNamed.refresh).toHaveBeenCalledTimes(1)
    })

    it('a persona added since the names were read is never chosen unseen: Continue acts for one the person saw', () => {
      const pairing = pairingIn({ phase: 'idle' })
      // College arrived after the names were read: listed, but not named, so not shown.
      mockHooks.usePersonaList = jest.fn(() => ({
        personas: [COLLEGE, BROOK],
        loading: false,
        failed: false,
        refresh: jest.fn(),
      }))
      mockNamed.byDid = { [BROOK.did]: BROOK }
      const view = show(<ConnectAgentScreen {...screenProps(navigation())} />)
      fireEvent.changeText(view.getByTestId(id('ConnectAgentName')), 'Notes helper')
      // One shown, so no "Acting as" row.
      expect(view.queryByTestId(id('ActingAsRow'))).toBeNull()
      fireEvent.press(view.getByTestId(id('ConnectAgentContinue')))
      expect((pairing.start as jest.Mock).mock.calls.map(([c]) => c.ownerPersonaDid)).toEqual([BROOK.did])
    })

    it('the names not read yet: checking; could not be read: says so, never "no identity"', () => {
      mockHooks.usePersonaList = jest.fn(() => ({
        personas: [BROOK],
        loading: false,
        failed: false,
        refresh: jest.fn(),
      }))
      mockNamed.ready = false
      pairingIn({ phase: 'idle' })
      const waiting = show(<ConnectAgentScreen {...screenProps(navigation())} />)
      expect(waiting.getByTestId(id('ConnectAgentChecking'))).toBeTruthy()
      waiting.unmount()
      mockNamed.ready = true
      mockNamed.failed = true
      pairingIn({ phase: 'idle' })
      const failed = show(<ConnectAgentScreen {...screenProps(navigation())} />)
      expect(failed.getByTestId(id('AgentPersonasUnread'))).toBeTruthy()
      expect(failed.queryByTestId(id('AgentNoPersona'))).toBeNull()
      // CONTROL: read and named, the form.
      failed.unmount()
      mockNamed.failed = false
      pairingIn({ phase: 'idle' })
      expect(
        show(<ConnectAgentScreen {...screenProps(navigation())} />).getByTestId(id('ConnectAgentName'))
      ).toBeTruthy()
    })
  })

  it('confirmed draws Connected, and See details opens the new agent', () => {
    pairingIn({
      phase: 'confirmed',
      agent: { name: 'Notes helper', agentDid: 'did:key:agent-1', expiresAt: new Date(NOW + 3_600_000).toISOString() },
    })
    const nav = navigation()
    const view = connect(nav)
    expect(view.getByTestId(id('ConnectConnected'))).toBeTruthy()
    // A base agent keeps its "AI agent" mark on Done (only a memory-access reader's Done leaves it out, 12-05).
    expect(view.getByTestId(id('AgentTag'))).toBeTruthy()
    fireEvent.press(view.getByTestId(id('ConnectSeeDetails')))
    expect(nav.replace).toHaveBeenCalledWith(Screens.AgentDetails, { agentId: 'did:key:agent-1', name: 'Notes helper' })
  })

  it("Connected's Keep it connected opens the sheet; Keep connected takes one confirmation, then the act; CONTROL: Not now sends nothing", async () => {
    pairingIn({
      phase: 'confirmed',
      agent: { name: 'Notes helper', agentDid: 'did:key:agent-1', expiresAt: new Date(NOW + 3_600_000).toISOString() },
    })
    const ask = confirmOwner as jest.Mock
    mockHooks.useKeepConnectedOffered = jest.fn(() => true)
    agentActions.keepConnected = jest.fn(async () => ({ ok: true as const }))
    ask.mockClear()
    const view = connect(navigation())
    await act(async () => {
      fireEvent.press(view.getByTestId(id('ConnectKeepConnected')))
    })
    await act(async () => {
      fireEvent.press(view.getByTestId(id('KeepConnectedSheetNotNow')))
    })
    expect(ask).not.toHaveBeenCalled()
    expect(agentActions.keepConnected).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.press(view.getByTestId(id('ConnectKeepConnected')))
    })
    await act(async () => {
      fireEvent.press(view.getByTestId(id('KeepConnectedSheetConfirm')))
    })
    expect(ask).toHaveBeenCalledTimes(1)
    expect(ask.mock.calls[0]).toEqual(['ConnectedAgents.KeepConnectedTitle'])
    await waitFor(() => expect(agentActions.keepConnected).toHaveBeenCalledTimes(1))
  })

  it("Connected's Keep it connected holds a code that arrives, for as long as its sheet is open", async () => {
    pairingIn({
      phase: 'confirmed',
      agent: { name: 'Notes helper', agentDid: 'did:key:agent-1', expiresAt: new Date(NOW + 3_600_000).toISOString() },
    })
    mockHooks.useKeepConnectedOffered = jest.fn(() => true)
    const view = connect(navigation())
    expect(agentCodeOnHold()).toBe(false)
    await act(async () => {
      fireEvent.press(view.getByTestId(id('ConnectKeepConnected')))
    })
    expect(agentCodeOnHold()).toBe(true)
    await act(async () => {
      fireEvent.press(view.getByTestId(id('KeepConnectedSheetNotNow')))
    })
    expect(agentCodeOnHold()).toBe(false)
    view.unmount()
  })

  it("Connected's Keep it connected that did not fully happen draws its line, on the sheet and on Connected", async () => {
    pairingIn({
      phase: 'confirmed',
      agent: { name: 'Notes helper', agentDid: 'did:key:agent-1', expiresAt: new Date(NOW + 3_600_000).toISOString() },
    })
    mockHooks.useKeepConnectedOffered = jest.fn(() => true)
    agentActions.keepConnected = jest.fn(async () => ({ ok: false as const, code: 'unreachable' as const }))
    const view = connect(navigation())
    await act(async () => {
      fireEvent.press(view.getByTestId(id('ConnectKeepConnected')))
    })
    await act(async () => {
      fireEvent.press(view.getByTestId(id('KeepConnectedSheetConfirm')))
    })
    await waitFor(() => expect(view.getByTestId(id('KeepConnectedSheetLine'))).toBeTruthy())
    expect(view.getByTestId(id('ConnectKeepConnectedLine'))).toBeTruthy()
  })

  it("Connected's Keep it connected held past the sheet's wait: the line says it is still asking, and goes once kept", async () => {
    jest.useFakeTimers()
    try {
      pairingIn({
        phase: 'confirmed',
        agent: {
          name: 'Notes helper',
          agentDid: 'did:key:agent-1',
          expiresAt: new Date(NOW + 3_600_000).toISOString(),
        },
      })
      mockHooks.useKeepConnectedOffered = jest.fn(() => true)
      let keep: (value: { ok: true }) => void = () => undefined
      agentActions.keepConnected = jest.fn(() => new Promise((resolve) => (keep = resolve)))
      const view = connect(navigation())
      await act(async () => {
        fireEvent.press(view.getByTestId(id('ConnectKeepConnected')))
      })
      await act(async () => {
        fireEvent.press(view.getByTestId(id('KeepConnectedSheetConfirm')))
      })
      await act(async () => {
        await jest.advanceTimersByTimeAsync(ACT_SHEET_WAIT_MS)
      })
      expect(view.queryByTestId(id('KeepConnectedSheet'))).toBeNull()
      expect(view.getByTestId(id('ConnectKeepConnectedLine'))).toHaveTextContent(
        'ConnectedAgents.KeepConnectedStillAsking',
        { exact: false }
      )
      await act(async () => keep({ ok: true }))
      await waitFor(() => expect(view.queryByTestId(id('ConnectKeepConnectedLine'))).toBeNull())
    } finally {
      jest.useRealTimers()
      actWaitForTests()
    }
  })

  // With the chat service mounted (R3), Open chat is Connected's main action, in place of See details (#1060 P-e).
  it('with the chat mounted, confirmed offers Open chat, which opens the new agent’s chat', () => {
    mockChatService = {}
    pairingIn({
      phase: 'confirmed',
      agent: { name: 'Notes helper', agentDid: 'did:key:agent-1', expiresAt: new Date(NOW + 3_600_000).toISOString() },
    })
    const nav = navigation()
    const view = connect(nav)
    expect(view.getByTestId(id('ConnectConnected'))).toBeTruthy()
    fireEvent.press(view.getByTestId(id('ConnectOpenChat')))
    expect(nav.replace).toHaveBeenCalledWith(Screens.AgentChat, { agentId: 'did:key:agent-1', name: 'Notes helper' })
  })

  it.each([[{ phase: 'cancelled' }], [{ phase: 'notFinished' }]])('%j goes back to AI agents', (state) => {
    pairingIn(state)
    const nav = navigation()
    connect(nav)
    expect(nav.navigate).toHaveBeenCalledWith(Screens.AiAgents)
  })

  it('a scanned code that is not a pairing code ends with its own words, and nothing is scanned', () => {
    const pairing = pairingIn({ phase: 'awaitingScan', choice: pending.choice })
    const view = connect()
    fireEvent.press(view.getByTestId(id('ConnectScanPaste')))
    fireEvent.changeText(view.getByTestId(id('ConnectScanLink')), 'https://example.com/not-a-code')
    fireEvent.press(view.getByTestId(id('ConnectScanLinkContinue')))
    expect(view.getByTestId(id('ConnectFailure'))).toHaveTextContent(/ConnectedAgents\.FailNotAPairingCode/)
    expect(pairing.scan).not.toHaveBeenCalled()
  })

  it("Approve runs only after the owner's confirmation passed, and the form's choice carries the persona", async () => {
    const pairing = pairingIn({ phase: 'awaitingApproval', ...pending })
    const view = connect()
    await act(async () => {
      fireEvent.press(view.getByTestId(id('ConnectApproveButton')))
    })
    await waitFor(() => expect(pairing.approve).toHaveBeenCalled())
  })
})

describe('AgentMemoriesScreen', () => {
  // A translation spy one test sets is put back whatever that test came to, so its failure fails nothing else.
  let spy: jest.SpyInstance | undefined
  afterEach(() => {
    spy?.mockRestore()
    spy = undefined
  })

  it('draws the memories, and Delete previews, opens the sheet, and removes only from its Delete', async () => {
    const del = {
      preview: jest.fn(async () => ({
        ok: true,
        count: { ok: true, count: 3, complete: true },
        overWarning: false,
        agents: [],
      })),
      remove: jest.fn(async () => ({ ok: true, recordsNotUpdated: 0 })),
    }
    mockHooks.useDeleteMemory = jest.fn(() => del)
    const view = show(<AgentMemoriesScreen {...screenProps(navigation())} />)
    expect(view.getByTestId(id('MemoriesList'))).toBeTruthy()
    // The list's counts are kept under its own key, never an agent's.
    expect(mockHooks.useMemoryCounts).toHaveBeenCalledWith('memories-list', ['keyring-memory-a'])
    fireEvent.press(view.getByTestId(id('MemoriesListDelete')))
    await waitFor(() => expect(view.getByTestId(id('DeleteMemoryConfirm'))).toBeTruthy())
    expect(del.preview).toHaveBeenCalledWith('keyring-memory-a')
    expect(del.remove).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.press(view.getByTestId(id('DeleteMemoryConfirm')))
    })
    await waitFor(() => expect(del.remove).toHaveBeenCalledWith('keyring-memory-a', true))
  })

  it('lists an unnamed memory as "Unnamed memory" and deletes it by its id, the sheet never naming the id (§3.19)', async () => {
    spy = withKeyParams()
    const UNNAMED = 'keyring-memory-n0nameyet'
    mockHooks.useListedMemories = jest.fn(() => ({
      memories: [{ id: 'keyring-memory-a', name: 'Work' }, { id: UNNAMED }],
      loading: false,
      failed: false,
      refresh: jest.fn(async () => undefined),
    }))
    const del = {
      preview: jest.fn(async () => ({
        ok: true,
        count: { ok: true, count: 2, complete: true },
        overWarning: false,
        agents: [],
      })),
      remove: jest.fn(async () => ({ ok: true, recordsNotUpdated: 0 })),
    }
    mockHooks.useDeleteMemory = jest.fn(() => del)
    const view = show(<AgentMemoriesScreen {...screenProps(navigation())} />)
    expect(view.getByText('ConnectedAgents.UnnamedMemory')).toBeTruthy()
    expect(mockHooks.useMemoryCounts).toHaveBeenCalledWith('memories-list', ['keyring-memory-a', UNNAMED])
    // The list is the screen's own hook: the picker's is not what it lists.
    expect(mockHooks.useMemories).not.toHaveBeenCalled()
    fireEvent.press(view.getAllByTestId(id('MemoriesListDelete'))[1])
    await waitFor(() => expect(view.getByTestId(id('DeleteMemoryConfirm'))).toBeTruthy())
    expect(del.preview).toHaveBeenCalledWith(UNNAMED)
    expect(
      view.getByText(
        'ConnectedAgents.DeleteMemoryTitle {"memory":"ConnectedAgents.UnnamedMemory","interpolation":{"escapeValue":false}}'
      )
    ).toBeTruthy()
    expect(view.queryByText(new RegExp(UNNAMED))).toBeNull()
    await act(async () => {
      fireEvent.press(view.getByTestId(id('DeleteMemoryConfirm')))
    })
    await waitFor(() => expect(del.remove).toHaveBeenCalledWith(UNNAMED, true))
  })

  it("CONTROL: a named memory's sheet names it by its name", async () => {
    spy = withKeyParams()
    mockHooks.useDeleteMemory = jest.fn(() => ({
      preview: jest.fn(async () => ({
        ok: true,
        count: { ok: true, count: 1, complete: true },
        overWarning: false,
        agents: [],
      })),
      remove: jest.fn(async () => ({ ok: true, recordsNotUpdated: 0 })),
    }))
    const view = show(<AgentMemoriesScreen {...screenProps(navigation())} />)
    fireEvent.press(view.getByTestId(id('MemoriesListDelete')))
    await waitFor(() =>
      expect(
        view.getByText('ConnectedAgents.DeleteMemoryTitle {"memory":"Work","interpolation":{"escapeValue":false}}')
      ).toBeTruthy()
    )
    expect(view.queryByText(/UnnamedMemory/)).toBeNull()
  })
})

describe('control: the containers are what calls the hooks', () => {
  it('a details screen for an agent the hooks do not have draws nothing and calls no revoke', () => {
    const view = show(
      <AgentDetailsScreen {...screenProps(navigation(), { agentId: 'did:key:unknown', name: 'Gone' })} />
    )
    expect(view.queryByTestId(id('AgentDetails'))).toBeNull()
    expect(revokeAgentConnection).not.toHaveBeenCalled()
    // and the same screen for a known agent does draw, so the null above is the lookup, not the render
    const known = show(
      <AgentDetailsScreen {...screenProps(navigation(), { agentId: 'did:key:agent-1', name: 'Notes helper' })} />
    )
    expect(known.getByTestId(id('AgentDetails'))).toBeTruthy()
  })
})

describe('MyAgentStack registers the agent screens only with the switch on', () => {
  const AGENT_SCREENS = [Screens.AiAgents, Screens.AgentDetails, Screens.ConnectAgent, Screens.AgentMemories]
  const HCP_SCREENS = [Screens.HcpConnect, Screens.HcpNewMemory, Screens.HcpWhatItSaw, Screens.HcpAgentDetails]
  const stack = () => {
    mockStack.screens = []
    show(<MyAgentStack />)
    return mockStack.screens
  }
  afterEach(() => {
    setAgentConnectEnabled(false)
    setHcpEnabled(false)
  })

  it('control: with the switch off, none of them is registered, and the stack is as it was', () => {
    setAgentConnectEnabled(false)
    const names = stack().map((s) => s.name)
    expect(names).toContain(Screens.MyAgent)
    for (const name of [...AGENT_SCREENS, Screens.MemoryItems, ...HCP_SCREENS]) expect(names).not.toContain(name)
  })

  it('control: with HCP on but agent connect off, the stack is still as it was', () => {
    setAgentConnectEnabled(false)
    setHcpEnabled(true)
    const names = stack().map((s) => s.name)
    expect(names).toContain(Screens.MyAgent)
    for (const name of [...AGENT_SCREENS, Screens.MemoryItems, ...HCP_SCREENS]) expect(names).not.toContain(name)
  })

  it('with HCP on too, HcpConnect is registered after the four and the chat, inside the root, titled as Connect', () => {
    setAgentConnectEnabled(true)
    setHcpEnabled(true)
    const screens = stack()
    const names = screens.map((s) => s.name)
    // The base gained the agent chat (step 7.9) after the four since #1206 was written, and one memory's screen
    // (MemoryItems) right after Your memories, which opens it; HCP's routes follow the chat.
    expect(names.slice(0, 7)).toEqual([...AGENT_SCREENS, Screens.MemoryItems, Screens.AgentChat, Screens.HcpConnect])
    const hcp = screens.find((s) => s.name === Screens.HcpConnect)
    expect((hcp?.component as React.FC).displayName).toBe('InConnectedAgentsRoot(HcpConnectScreen)')
    // A neutral header: what was scanned may be a site. Control: the base pairing keeps "Connect an agent".
    expect((hcp?.options as { title: string }).title).toBe('ConnectedAgents.HcpConnectHeader')
    const base = screens.find((s) => s.name === Screens.ConnectAgent)
    expect((base?.options as { title: string }).title).toBe('ConnectedAgents.ConnectAnAgent')
  })

  it('with HCP on too, HcpNewMemory is registered after HcpConnect, inside the root, titled Add a note', () => {
    setAgentConnectEnabled(true)
    setHcpEnabled(true)
    const screens = stack()
    const names = screens.map((s) => s.name)
    expect(names.indexOf(Screens.HcpNewMemory)).toBe(names.indexOf(Screens.HcpConnect) + 1)
    const memory = screens.find((s) => s.name === Screens.HcpNewMemory)
    expect((memory?.component as React.FC).displayName).toBe(
      'InConnectedAgentsRoot(HoldingAgentCode(HcpNewMemoryScreen))'
    )
    expect((memory?.options as { title: string }).title).toBe('ConnectedAgents.HcpAddNote')
  })

  it('with HCP on too, HcpWhatItSaw is registered after HcpNewMemory, inside the root, titled "What it read"', () => {
    setAgentConnectEnabled(true)
    setHcpEnabled(true)
    const screens = stack()
    const names = screens.map((s) => s.name)
    expect(names.indexOf(Screens.HcpWhatItSaw)).toBe(names.indexOf(Screens.HcpNewMemory) + 1)
    const saw = screens.find((s) => s.name === Screens.HcpWhatItSaw)
    expect((saw?.component as React.FC).displayName).toBe('InConnectedAgentsRoot(HoldingAgentCode(HcpWhatItSawScreen))')
    // The header says what the page is; the view draws its own heading, "What "<name>" read", under it.
    expect((saw?.options as { title: string }).title).toBe('What it read')
  })

  it("with HCP on too, HcpAgentDetails is registered after HcpWhatItSaw, inside the root, titled with the agent's name", () => {
    setAgentConnectEnabled(true)
    setHcpEnabled(true)
    const screens = stack()
    const names = screens.map((s) => s.name)
    expect(names.indexOf(Screens.HcpAgentDetails)).toBe(names.indexOf(Screens.HcpWhatItSaw) + 1)
    const details = screens.find((s) => s.name === Screens.HcpAgentDetails)
    expect((details?.component as React.FC).displayName).toBe(
      'InConnectedAgentsRoot(HoldingAgentCode(HcpAgentDetailsScreen))'
    )
    const options = details?.options as (a: { route: { params: { name: string } } }) => { title: string }
    expect(options({ route: { params: { name: 'Notes helper' } } }).title).toBe('Notes helper')
  })

  it('with it on, the four are registered first (R2: the tab opens on them), each inside the root', () => {
    setAgentConnectEnabled(true)
    const screens = stack()
    const names = screens.map((s) => s.name)
    expect(names.slice(0, 4)).toEqual(AGENT_SCREENS)
    // control: with HCP off, neither HCP route is registered.
    for (const name of HCP_SCREENS) expect(names).not.toContain(name)
    const details = screens.find((s) => s.name === Screens.AgentDetails)
    const options = details?.options as (a: { route: { params: { name: string } } }) => { title: string }
    expect(options({ route: { params: { name: 'Notes helper' } } }).title).toBe('Notes helper')
    const component = details?.component as React.FC
    expect(component.displayName).toBe('InConnectedAgentsRoot(HoldingAgentCode(AgentDetailsScreen))')
  })

  it('reads the switch once, when the stack mounts', () => {
    setAgentConnectEnabled(false)
    mockStack.screens = []
    const view = show(<MyAgentStack />)
    setAgentConnectEnabled(true)
    view.rerender(
      <BasicAppContext>
        <MyAgentStack />
      </BasicAppContext>
    )
    expect(mockStack.screens.map((s) => s.name)).not.toContain(Screens.AiAgents)
  })
})

describe('ListContacts with the agents', () => {
  const PEOPLE = [
    { id: 'did:peer:zara', name: 'Zara' },
    { id: 'did:peer:adam', name: 'Adam' },
  ]
  beforeEach(() => {
    mockCredentials.records = PEOPLE.map((p) => ({
      encoded: { type: ['DTGCredential'], issuer: { id: p.id, name: p.name } },
    }))
    mockVta.did = 'did:web:vta'
  })
  afterEach(() => setAgentConnectEnabled(false))
  const names = (view: ReturnType<typeof show>) =>
    view.getAllByTestId(/ContactCard$|AgentContactCard$/).map((n) => n.props.accessibilityLabel ?? n.props.testID)

  it('control: with the switch off there is no agent row, and the agents are never asked for', () => {
    setAgentConnectEnabled(false)
    mockHooks.useAgentContacts = jest.fn(() => [{ agentId: 'did:key:agent-1', name: 'Bea', handle: 'bea' }])
    const view = show(<ListContacts />)
    expect(view.queryByTestId(id('AgentContactCard'))).toBeNull()
    expect(mockHooks.useAgentContacts).not.toHaveBeenCalled()
    expect(view.getAllByTestId(id('ContactCard'))).toHaveLength(2)
  })

  it('an agent opens its chat here, so Back is this list, and not My Agent', () => {
    setAgentConnectEnabled(true)
    mockChatService = {}
    mockHooks.useAgentContacts = jest.fn(() => [{ agentId: 'did:key:agent-1', name: 'Bea', handle: 'bea' }])
    try {
      const view = show(<ListContacts />)
      const nav = useNavigation()
      ;(nav.navigate as jest.Mock).mockClear()
      fireEvent.press(view.getByTestId(id('AgentContactCard')))
      expect((nav.navigate as jest.Mock).mock.calls).toEqual([
        [Screens.AgentChat, { agentId: 'did:key:agent-1', name: 'Bea' }],
      ])
    } finally {
      mockChatService = undefined
    }
  })

  // Which agents are listed is decided by `isContactStatus`, asked here; the list itself is a fake. A row opens its chat,
  // and one whose access has ended, or that never finished connecting, has no row to tap.
  it.each(AGENT_STATUSES.map((status) => [status]))('an agent that is %s', (status) => {
    setAgentConnectEnabled(true)
    mockChatService = {}
    const listed = isContactStatus(status)
    mockHooks.useAgentContacts = jest.fn(() =>
      listed ? [{ agentId: 'did:key:agent-1', name: 'Bea', handle: 'bea' }] : []
    )
    try {
      const view = show(<ListContacts />)
      const card = view.queryByTestId(id('AgentContactCard'))
      expect([status, card !== null]).toEqual([
        status,
        !['expired', 'accessEnded', 'revoked', 'notFinished'].includes(status),
      ])
      if (!card) return
      const nav = useNavigation()
      ;(nav.navigate as jest.Mock).mockClear()
      fireEvent.press(card)
      expect((nav.navigate as jest.Mock).mock.calls).toEqual([
        [Screens.AgentChat, { agentId: 'did:key:agent-1', name: 'Bea' }],
      ])
    } finally {
      mockChatService = undefined
    }
  })

  it('asks for the agents as shown, so they are read again on each return to the list', () => {
    setAgentConnectEnabled(true)
    mockHooks.useAgentContacts = jest.fn(() => [])
    show(<ListContacts />)
    expect(mockHooks.useAgentContacts).toHaveBeenLastCalledWith(true)
  })

  it('with no agent chat to open, the agents are among the people by name, and one opens its details in My Agent', () => {
    setAgentConnectEnabled(true)
    mockHooks.useAgentContacts = jest.fn(() => [{ agentId: 'did:key:agent-1', name: 'Bea', handle: 'bea' }])
    const view = show(<ListContacts />)
    const order = names(view)
    expect(order).toHaveLength(3)
    expect(order[1]).toMatch(/^Bea, /)
    const nav = useNavigation()
    ;(nav.navigate as jest.Mock).mockClear()
    fireEvent.press(view.getByTestId(id('AgentContactCard')))
    expect(nav.navigate).toHaveBeenCalledWith('Tab Stack', {
      screen: 'Tab My Agent Stack',
      params: { screen: Screens.AgentDetails, params: { agentId: 'did:key:agent-1', name: 'Bea' }, initial: false },
    })
  })

  it('with it on and no agent, the people rows are as with it off', () => {
    setAgentConnectEnabled(false)
    const off = show(<ListContacts />).toJSON()
    setAgentConnectEnabled(true)
    mockHooks.useAgentContacts = jest.fn(() => [])
    const on = show(<ListContacts />).toJSON()
    // As rendered (a handler is a new function each render, so the trees are compared as they serialise).
    expect(JSON.stringify(on)).toBe(JSON.stringify(off))
    expect(JSON.stringify(off)).toContain('Contact: Adam')
  })

  it('with it on and no administered VTA, the agents are not asked for', () => {
    setAgentConnectEnabled(true)
    mockVta.did = undefined
    mockHooks.useAgentContacts = jest.fn(() => [{ agentId: 'did:key:agent-1', name: 'Bea', handle: 'bea' }])
    const view = show(<ListContacts />)
    expect(view.queryByTestId(id('AgentContactCard'))).toBeNull()
    expect(mockHooks.useAgentContacts).not.toHaveBeenCalled()
  })
})

/**
 * The four acts that give an agent something (Approve, Extend, Keep it connected, widening its memories) each wait
 * for the owner's confirmation on the phone (`confirmOwner`, plan §3.2 step 6), and nothing else stands in for it.
 * Each act, each answer: only `{ ok: true }` lets the act run.
 */
describe("the owner's confirmation gates each act that gives an agent something", () => {
  const ask = () => confirmOwner as jest.Mock
  const press = async (view: ReturnType<typeof render>, testId: string) => {
    await act(async () => {
      fireEvent.press(view.getByTestId(id(testId)))
    })
  }
  const awaitingApproval = {
    phase: 'awaitingApproval',
    choice: {
      name: 'Notes helper',
      ownerPersonaDid: 'did:web:brook',
      memoryContexts: ['keyring-memory-a'],
      purposes: ['personalisation'],
    },
    link: { kind: 'fallback', agentDid: 'did:key:t', requestId: 'req-1', exp: 0 },
    vtaDid: 'did:web:vta',
    requestId: 'req-1',
    deadline: NOW + 60_000,
  }
  const detailsScreen = () =>
    show(<AgentDetailsScreen {...screenProps(navigation(), { agentId: 'did:key:agent-1', name: 'Notes helper' })} />)

  /** Each act: how its confirm is reached, the words its prompt carries, and the call that must wait for it. */
  const ACTS: {
    act: string
    reason: string
    /** The test id of the line the act's screen draws under its button when the phone's check did not confirm. */
    line: string
    /** The button that asks again. */
    again: string
    run: () => Promise<{ sent: jest.Mock; view: ReturnType<typeof render> }>
  }[] = [
    {
      act: 'Approve',
      reason: 'ConnectedAgents.ApproveTitle',
      line: 'ConnectApproveCheckLine',
      again: 'ConnectApproveButton',
      run: async () => {
        const approve = jest.fn(async () => awaitingApproval)
        mockHooks.useAgentPairing = jest.fn(() => ({
          state: awaitingApproval,
          start: jest.fn(),
          scan: jest.fn(),
          enterNumber: jest.fn(),
          approve,
          cancel: jest.fn(async () => awaitingApproval),
        }))
        const view = show(<ConnectAgentScreen {...screenProps(navigation())} />)
        await press(view, 'ConnectApproveButton')
        return { sent: approve, view }
      },
    },
    {
      act: 'Extend',
      reason: 'ConnectedAgents.ApproveTitle',
      line: 'ExtendSheetCheckLine',
      again: 'ExtendSheetConfirm',
      run: async () => {
        const view = detailsScreen()
        await press(view, 'AgentDetailsExtend')
        await press(view, 'ExtendSheetConfirm')
        return { sent: agentActions.extend, view }
      },
    },
    {
      act: 'Keep it connected',
      reason: 'ConnectedAgents.KeepConnectedTitle',
      line: 'KeepConnectedSheetCheckLine',
      again: 'KeepConnectedSheetConfirm',
      run: async () => {
        mockHooks.useKeepConnectedOffered = jest.fn(() => true)
        const view = detailsScreen()
        await press(view, 'AgentDetailsKeepConnected')
        await press(view, 'KeepConnectedSheetConfirm')
        return { sent: agentActions.keepConnected, view }
      },
    },
    {
      act: 'widening its memories',
      reason: 'ConnectedAgents.ChangeMemories',
      line: 'ChangeMemoriesCheckLine',
      again: 'ChangeMemoriesYes',
      run: async () => {
        // "Health" is not among the agent's memories, so choosing it is a widening.
        mockHooks.useMemories = jest.fn(() => ({
          memories: [
            { id: 'keyring-memory-a', name: 'Work', containsOthers: false },
            { id: 'keyring-memory-b', name: 'Health', containsOthers: false },
          ],
          loading: false,
          create: jest.fn(async () => ({ ok: false, code: 'failed' })),
        }))
        const view = detailsScreen()
        await press(view, 'AgentDetailsChangeMemories')
        await act(async () => {
          fireEvent.press(view.getAllByTestId(id('MemoryPickerRow'))[1])
        })
        await press(view, 'ChangeMemoriesYes')
        return { sent: agentActions.widen, view }
      },
    },
    {
      // A memory the first grant did not reach: "Try again" sends it to the VTA's entry, so it is confirmed first.
      act: 'Try again on a pending memory',
      reason: 'ConnectedAgents.WidenTitle',
      line: 'AgentDetailsRetryPendingCheckLine',
      again: 'AgentDetailsRetryPending',
      run: async () => {
        mockHooks.useAgentConnection = jest.fn(() => ({
          agent: agentView({ pending: [{ id: 'keyring-memory-b', name: 'Health' }] }),
          loading: false,
          refresh: jest.fn(async () => undefined),
        }))
        const view = detailsScreen()
        await press(view, 'AgentDetailsRetryPending')
        return { sent: agentActions.retryPending, view }
      },
    },
  ]

  let alert: jest.SpyInstance
  beforeEach(() => {
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
    ask().mockClear()
    ;(requestBiometricConfirmationUI as jest.Mock).mockClear()
  })
  afterEach(() => alert.mockRestore())

  let warned: jest.SpyInstance
  beforeEach(() => {
    warned = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
  })
  afterEach(() => warned.mockRestore())
  const NO_LOCK =
    Platform.OS === 'ios' ? 'ConnectedAgents.NeedsScreenLockIos' : 'ConnectedAgents.NeedsScreenLockAndroid'
  const lineOf = (view: ReturnType<typeof render>, line: string) => view.queryByTestId(id(line))

  // The prompt names the agent (and a pending memory) as typed: its title asks i18next not to escape, as the sheet does.
  it.each(ACTS.filter((a) => a.reason !== 'ConnectedAgents.ChangeMemories'))(
    "$act: the prompt's title names the agent as typed, never with &#39;",
    async ({ run, reason }) => {
      const spy = withKeyParams()
      try {
        await run()
        await waitFor(() => expect(ask()).toHaveBeenCalledTimes(1))
        const title = String(ask().mock.calls[0][0])
        expect(title.startsWith(`${reason} {"name":"Notes helper"`)).toBe(true)
        expect(title.endsWith(',"interpolation":{"escapeValue":false}}')).toBe(true)
      } finally {
        spy.mockRestore()
      }
    }
  )

  it.each(ACTS)('$act runs once the phone confirmed, asked once with its own words', async ({ run, reason, line }) => {
    const { sent, view } = await run()
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1))
    expect(ask().mock.calls).toEqual([[reason]])
    expect(alert).not.toHaveBeenCalled()
    expect(lineOf(view, line)).toBeNull()
    // The app's older sheet is not what confirms these acts: it is never asked.
    expect(requestBiometricConfirmationUI).not.toHaveBeenCalled()
  })

  it.each(ACTS)('CONTROL: $act cancelled on the phone sends nothing and says nothing', async ({ run, line }) => {
    ask().mockResolvedValue({ ok: false, reason: 'cancelled' })
    const { sent, view } = await run()
    expect(ask()).toHaveBeenCalledTimes(1)
    expect(sent).not.toHaveBeenCalled()
    // Nothing at all: no line in the screen, no alert, nothing logged.
    expect(lineOf(view, line)).toBeNull()
    expect(alert).not.toHaveBeenCalled()
    expect(warned).not.toHaveBeenCalled()
    expect(requestBiometricConfirmationUI).not.toHaveBeenCalled()
  })

  it.each(ACTS)(
    'CONTROL: $act with a failed check sends nothing and says so in a line under its button, not in an alert',
    async ({ run, line }) => {
      ask().mockResolvedValue({ ok: false, reason: 'failed' })
      const { sent, view } = await run()
      expect(sent).not.toHaveBeenCalled()
      expect(lineOf(view, line)).toHaveTextContent('CreateAgent.NotConfirmed', { exact: false })
      expect(alert).not.toHaveBeenCalled()
      // A check that ran and did not confirm is not an error of the app's: nothing is logged.
      expect(warned).not.toHaveBeenCalled()
      expect(requestBiometricConfirmationUI).not.toHaveBeenCalled()
    }
  )

  it.each(ACTS)(
    'CONTROL: $act on a phone with no screen lock sends nothing and says how to set one, in the words for an AI agent',
    async ({ run, line }) => {
      ask().mockResolvedValue({ ok: false, reason: 'unavailable' })
      const { sent, view } = await run()
      expect(sent).not.toHaveBeenCalled()
      expect(lineOf(view, line)).toHaveTextContent(NO_LOCK, { exact: false })
      expect(alert).not.toHaveBeenCalled()
      expect(requestBiometricConfirmationUI).not.toHaveBeenCalled()
    }
  )

  // A check that throws is neither a cancel nor a check that ran and did not confirm: it is shown (never taken for a
  // cancel, which says nothing), and it is logged by the error's name, never by its message.
  it.each(ACTS)(
    'CONTROL: $act when the check throws sends nothing, shows its line and logs the error by name',
    async ({ run, line }) => {
      const thrown = Object.assign(new Error('the keychain said: item 7 of account alice'), { name: 'KeychainError' })
      ask().mockRejectedValue(thrown)
      const { sent, view } = await run()
      expect(sent).not.toHaveBeenCalled()
      expect(lineOf(view, line)).toHaveTextContent('CreateAgent.NotConfirmed', { exact: false })
      expect(alert).not.toHaveBeenCalled()
      expect(warned.mock.calls).toEqual([['[ConnectedAgents:OwnerCheck] the check threw: KeychainError']])
    }
  )

  // Only a literal `ok: true` passes: an answer that is merely truthy, or has no `ok`, is not a confirmation.
  it.each(ACTS)('CONTROL: $act with an answer that is not ok: true sends nothing', async ({ run, line }) => {
    for (const answer of [{ ok: 'true' }, { status: 'confirmed' }, undefined, true]) {
      ask().mockReset().mockResolvedValue(answer)
      const { sent, view } = await run()
      expect(sent).not.toHaveBeenCalled()
      expect(lineOf(view, line)).toHaveTextContent('CreateAgent.NotConfirmed', { exact: false })
      expect(alert).not.toHaveBeenCalled()
      view.unmount()
    }
  })

  it.each(ACTS)(
    '$act: after a failed check the screen is still there, and a second try that confirms sends once and clears the line',
    async ({ run, line, again }) => {
      ask().mockResolvedValueOnce({ ok: false, reason: 'failed' })
      const { sent, view } = await run()
      expect(sent).not.toHaveBeenCalled()
      expect(lineOf(view, line)).not.toBeNull()
      // The same button, still there and enabled; the phone confirms this time.
      const button = view.getAllByTestId(id(again))[0]
      expect(button.props.accessibilityState?.disabled ?? false).toBe(false)
      await act(async () => {
        fireEvent.press(button)
      })
      await waitFor(() => expect(sent).toHaveBeenCalledTimes(1))
      expect(ask()).toHaveBeenCalledTimes(2)
      expect(lineOf(view, line)).toBeNull()
    }
  )

  it.each(ACTS)(
    '$act: a cancel after a failed check clears the line, and still sends nothing',
    async ({ run, line, again }) => {
      ask()
        .mockResolvedValueOnce({ ok: false, reason: 'failed' })
        .mockResolvedValueOnce({ ok: false, reason: 'cancelled' })
      const { sent, view } = await run()
      expect(lineOf(view, line)).not.toBeNull()
      await act(async () => {
        fireEvent.press(view.getAllByTestId(id(again))[0])
      })
      await waitFor(() => expect(ask()).toHaveBeenCalledTimes(2))
      expect(lineOf(view, line)).toBeNull()
      expect(sent).not.toHaveBeenCalled()
    }
  )
})

describe('"Try again" on memories a grant has not reached', () => {
  const ask = () => confirmOwner as jest.Mock
  const withPending = (pending: { id: string; name: string }[], nav = navigation()) => {
    mockHooks.useAgentConnection = jest.fn(() => ({
      agent: agentView({ pending }),
      loading: false,
      refresh: jest.fn(async () => undefined),
    }))
    return show(<AgentDetailsScreen {...screenProps(nav, { agentId: 'did:key:agent-1', name: 'Notes helper' })} />)
  }
  /** A translation that prints a key's parameters, so the names in a title can be seen. */
  const t = ((key: string, params?: object) => (params ? `${key} ${JSON.stringify(params)}` : key)) as never

  it('one pending memory: the prompt names the agent and that memory', () => {
    expect(retryPendingTitle(t, 'Notes helper', [{ name: 'Health' }])).toBe(
      'ConnectedAgents.WidenTitle {"name":"Notes helper","memory":"Health","interpolation":{"escapeValue":false}}'
    )
  })

  it('several pending: the fixed words, since naming one of them would be false', () => {
    expect(retryPendingTitle(t, 'Notes helper', [{ name: 'Health' }, { name: 'Work' }])).toBe(
      'ConnectedAgents.ChangeMemories'
    )
  })

  it('one pending memory with no name to show: the fixed words, never a title with an empty name in it', () => {
    expect(retryPendingTitle(t, 'Notes helper', [{ name: '' }])).toBe('ConnectedAgents.ChangeMemories')
  })

  it('several pending on the screen: asked once with the fixed words, then sent once', async () => {
    ask().mockClear()
    const view = withPending([
      { id: 'keyring-memory-b', name: 'Health' },
      { id: 'keyring-memory-c', name: 'Travel' },
    ])
    await act(async () => {
      fireEvent.press(view.getAllByTestId(id('AgentDetailsRetryPending'))[0])
    })
    await waitFor(() => expect(agentActions.retryPending).toHaveBeenCalledTimes(1))
    expect(agentActions.retryPending).toHaveBeenCalledWith('did:key:agent-1')
    expect(ask().mock.calls).toEqual([['ConnectedAgents.ChangeMemories']])
  })

  it('the line goes at the next press, before the phone has answered', async () => {
    let answer: (value: { ok: boolean }) => void = () => undefined
    ask()
      .mockReset()
      .mockResolvedValueOnce({ ok: false, reason: 'failed' })
      .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    const view = withPending([{ id: 'keyring-memory-b', name: 'Health' }])
    await act(async () => {
      fireEvent.press(view.getByTestId(id('AgentDetailsRetryPending')))
    })
    expect(view.getByTestId(id('AgentDetailsRetryPendingCheckLine'))).toBeTruthy()
    await act(async () => {
      fireEvent.press(view.getByTestId(id('AgentDetailsRetryPending')))
    })
    // The phone is asking again and has not answered: the old line is already gone, and nothing is sent yet.
    expect(ask()).toHaveBeenCalledTimes(2)
    expect(view.queryByTestId(id('AgentDetailsRetryPendingCheckLine'))).toBeNull()
    expect(agentActions.retryPending).not.toHaveBeenCalled()
    await act(async () => answer({ ok: true }))
    await waitFor(() => expect(agentActions.retryPending).toHaveBeenCalledTimes(1))
  })

  it('several pending and a check that does not confirm: one line, under the memory whose "Try again" was pressed', async () => {
    ask().mockReset().mockResolvedValue({ ok: false, reason: 'failed' })
    const view = withPending([
      { id: 'keyring-memory-b', name: 'Health' },
      { id: 'keyring-memory-c', name: 'Travel' },
    ])
    const rowOfLine = async (pressed: number) => {
      await act(async () => {
        fireEvent.press(view.getAllByTestId(id('AgentDetailsRetryPending'))[pressed])
      })
      const lines = view.getAllByTestId(id('AgentDetailsRetryPendingCheckLine'))
      expect(lines).toHaveLength(1)
      const rows = view.getAllByTestId(id('AgentDetailsPending'))
      return rows.findIndex((row) => {
        try {
          expect(row).toContainElement(lines[0])
          return true
        } catch {
          return false
        }
      })
    }
    expect(await rowOfLine(0)).toBe(0)
    expect(await rowOfLine(1)).toBe(1)
    expect(await rowOfLine(0)).toBe(0)
    expect(agentActions.retryPending).not.toHaveBeenCalled()
  })

  // The line belongs to one try: another act on the same screen, or coming back to the screen, starts clean.
  describe('the line does not outlive its try', () => {
    const failedTry = async (nav = navigation()) => {
      ask().mockReset().mockResolvedValue({ ok: false, reason: 'failed' })
      mockHooks.useKeepConnectedOffered = jest.fn(() => true)
      const view = withPending([{ id: 'keyring-memory-b', name: 'Health' }], nav)
      await act(async () => {
        fireEvent.press(view.getByTestId(id('AgentDetailsRetryPending')))
      })
      expect(view.getByTestId(id('AgentDetailsRetryPendingCheckLine'))).toBeTruthy()
      return view
    }

    it.each(['AgentDetailsChangeMemories', 'AgentDetailsExtend', 'AgentDetailsKeepConnected', 'AgentDetailsRevoke'])(
      'opening %s clears it',
      async (button) => {
        const view = await failedTry()
        await act(async () => {
          fireEvent.press(view.getByTestId(id(button)))
        })
        expect(view.queryByTestId(id('AgentDetailsRetryPendingCheckLine'))).toBeNull()
      }
    )

    it('Restore, an act with no sheet, clears it', async () => {
      ask().mockReset().mockResolvedValue({ ok: false, reason: 'failed' })
      mockHooks.useAgentConnection = jest.fn(() => ({
        agent: agentView({
          pending: [{ id: 'keyring-memory-b', name: 'Health' }],
          drift: { extra: [], missing: [{ id: 'keyring-memory-a', name: 'Work' }] },
        }),
        loading: false,
        refresh: jest.fn(async () => undefined),
      }))
      const view = show(
        <AgentDetailsScreen {...screenProps(navigation(), { agentId: 'did:key:agent-1', name: 'Notes helper' })} />
      )
      await act(async () => {
        fireEvent.press(view.getByTestId(id('AgentDetailsRetryPending')))
      })
      expect(view.getByTestId(id('AgentDetailsRetryPendingCheckLine'))).toBeTruthy()
      await act(async () => {
        fireEvent.press(view.getByTestId(id('MemoryAccessRestore')))
      })
      expect(agentActions.restore).toHaveBeenCalledTimes(1)
      expect(view.queryByTestId(id('AgentDetailsRetryPendingCheckLine'))).toBeNull()
    })

    it('the screen coming back into focus clears it', async () => {
      const nav = navigation()
      const view = await failedTry(nav)
      const onFocus = (nav.addListener.mock.calls as unknown as Array<[string, () => void]>).filter(
        ([event]) => event === 'focus'
      )
      expect(onFocus.length).toBeGreaterThan(0)
      await act(async () => onFocus.forEach(([, listener]) => listener()))
      expect(view.queryByTestId(id('AgentDetailsRetryPendingCheckLine'))).toBeNull()
    })

    it('CONTROL: with nothing else done, it stays', async () => {
      const view = await failedTry()
      await act(async () => undefined)
      expect(view.getByTestId(id('AgentDetailsRetryPendingCheckLine'))).toBeTruthy()
    })
  })

  it('nothing pending: no "Try again" is drawn, nothing is asked and nothing is sent', () => {
    ask().mockClear()
    const view = withPending([])
    expect(view.queryByTestId(id('AgentDetailsRetryPending'))).toBeNull()
    expect(ask()).not.toHaveBeenCalled()
    expect(agentActions.retryPending).not.toHaveBeenCalled()
  })

  it('nothing pending, and the retry is called all the same: nothing is asked and nothing is sent', async () => {
    ask().mockClear()
    const view = withPending([])
    // The view draws no button for it; this is the screen's own function, as the view was given it.
    await act(async () => view.UNSAFE_getByType(AgentDetailsView).props.onRetryPending())
    expect(ask()).not.toHaveBeenCalled()
    expect(agentActions.retryPending).not.toHaveBeenCalled()
    // CONTROL: the same call with one pending asks, and sends.
    const pending = withPending([{ id: 'keyring-memory-b', name: 'Health' }])
    await act(async () => pending.UNSAFE_getByType(AgentDetailsView).props.onRetryPending())
    await waitFor(() => expect(agentActions.retryPending).toHaveBeenCalledTimes(1))
    expect(ask()).toHaveBeenCalledTimes(1)
  })

  it('a second press while the phone is asking asks nothing more, and one answer sends once', async () => {
    ask().mockClear()
    let answer: (value: { ok: boolean }) => void = () => undefined
    ask().mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    const view = withPending([{ id: 'keyring-memory-b', name: 'Health' }])
    const button = view.getByTestId(id('AgentDetailsRetryPending'))
    await act(async () => {
      fireEvent.press(button)
      fireEvent.press(button)
    })
    expect(ask()).toHaveBeenCalledTimes(1)
    // Nothing is sent while the phone has not answered.
    expect(agentActions.retryPending).not.toHaveBeenCalled()
    await act(async () => answer({ ok: true }))
    await waitFor(() => expect(agentActions.retryPending).toHaveBeenCalledTimes(1))
  })

  it('declined, the button is still there, and a later press asks again', async () => {
    ask().mockClear()
    ask().mockResolvedValueOnce({ ok: false, reason: 'cancelled' })
    const view = withPending([{ id: 'keyring-memory-b', name: 'Health' }])
    await act(async () => {
      fireEvent.press(view.getByTestId(id('AgentDetailsRetryPending')))
    })
    expect(agentActions.retryPending).not.toHaveBeenCalled()
    expect(view.queryByTestId(id('AgentDetailsRetryPendingLine'))).toBeNull()
    await act(async () => {
      fireEvent.press(view.getByTestId(id('AgentDetailsRetryPending')))
    })
    await waitFor(() => expect(agentActions.retryPending).toHaveBeenCalledTimes(1))
    expect(ask()).toHaveBeenCalledTimes(2)
  })
})

// Until the memories are listed, the picker shows that it is reading, and never an empty list.
describe('the memory picker before the memories are listed (Change memories; Connect has none, D68)', () => {
  const listing = (loading: boolean, memories: Array<{ id: string; name: string; containsOthers: boolean }>) => {
    mockHooks.useMemories = jest.fn(() => ({
      memories,
      loading,
      create: jest.fn(async () => ({ ok: false, code: 'failed' })),
    }))
  }
  const WORK = [{ id: 'keyring-memory-a', name: 'Work', containsOthers: false }]
  const details = () => {
    const view = show(
      <AgentDetailsScreen {...screenProps(navigation(), { agentId: 'did:key:agent-1', name: 'Notes helper' })} />
    )
    fireEvent.press(view.getByTestId(id('AgentDetailsChangeMemories')))
    return view
  }
  const connect = () => {
    // Its own pairing, at the form: the mocks keep what an earlier test left.
    mockHooks.useAgentPairing = jest.fn(() => ({
      state: { phase: 'idle' },
      start: jest.fn(),
      scan: jest.fn(),
      enterNumber: jest.fn(),
      approve: jest.fn(),
      cancel: jest.fn(),
    }))
    return show(<ConnectAgentScreen {...screenProps(navigation())} />)
  }

  it.each([['Change memories', details]] as const)(
    '%s: a spinner, and "New memory" that cannot be pressed',
    (_name, open) => {
      listing(true, [])
      const view = open()
      expect(view.getByTestId(id('MemoryPickerLoading'))).toBeTruthy()
      expect(view.getByTestId(id('MemoryPickerNew')).props.accessibilityState.disabled).toBe(true)
    }
  )

  it.each([['Change memories', details]] as const)(
    '%s: a list that could not be read says so, and "Try again" reads it',
    (_name, open) => {
      const refresh = jest.fn(async () => undefined)
      mockHooks.useMemories = jest.fn(() => ({
        memories: [],
        loading: false,
        failed: true,
        refresh,
        create: jest.fn(),
      }))
      const view = open()
      expect(view.queryByTestId(id('MemoryPickerLoading'))).toBeNull()
      expect(view.getByTestId(id('MemoryPickerNew')).props.accessibilityState.disabled).toBe(true)
      fireEvent.press(view.getByTestId(id('MemoriesTryAgain')))
      expect(refresh).toHaveBeenCalledTimes(1)
    }
  )

  it.each([['Change memories', details]] as const)('%s: a list read again keeps what is shown', (_name, open) => {
    listing(true, WORK)
    const view = open()
    expect(view.queryByTestId(id('MemoryPickerLoading'))).toBeNull()
    expect(view.getAllByTestId(id('MemoryPickerRow'))).toHaveLength(1)
    expect(view.getByTestId(id('MemoryPickerNew')).props.accessibilityState.disabled).toBe(false)
  })

  it.each([['Change memories', details]] as const)(
    '%s: an owner with no memories, once read, can make one',
    (_name, open) => {
      listing(false, [])
      const view = open()
      expect(view.queryByTestId(id('MemoryPickerLoading'))).toBeNull()
      expect(view.getByTestId(id('MemoryPickerNew')).props.accessibilityState.disabled).toBe(false)
    }
  )

  // D68: Connect an agent makes the agent a memory of its own and asks for none. CONTROL for the cases above: the
  // form never draws the picker, whether the list is loading, could not be read, is empty or has memories.
  it.each([
    ['loading', () => listing(true, [])],
    [
      'not read',
      () =>
        (mockHooks.useMemories = jest.fn(() => ({
          memories: [],
          loading: false,
          failed: true,
          refresh: jest.fn(),
          create: jest.fn(),
        }))),
    ],
    ['empty', () => listing(false, [])],
    ['with a memory', () => listing(false, WORK)],
  ] as const)('Connect an agent never draws the memory picker (list %s)', (_name, set) => {
    set()
    const view = connect()
    // The form is drawn, so an absent picker is the form's, not an empty screen's.
    expect(view.getByTestId(id('ConnectAgentForm'))).toBeTruthy()
    for (const key of ['MemoryPickerLoading', 'MemoryPickerNew', 'MemoryPickerRow', 'MemoriesTryAgain'])
      expect([key, view.queryAllByTestId(id(key)).length]).toEqual([key, 0])
    expect(view.queryByText('ConnectedAgents.MemoryItCanUse')).toBeNull()
  })
})

// The accepted wording of 2026-12-01, part 3 point 3, narrowed to where it is right: the memory's tick follows the
// VTA's confirmation (the act's own answer), and each outcome that is not a confirmation shows its own line with the
// tick as it was. "Couldn't change its memories. Try again." is for the one outcome where the VTA answered and does
// not show the change.
describe('Change memories on the details: what each outcome of a change shows', () => {
  const WORK = 0
  const HEALTH = 1
  const open = () => {
    mockHooks.useMemories = jest.fn(() => ({
      memories: [
        { id: 'keyring-memory-a', name: 'Work', containsOthers: false },
        { id: 'keyring-memory-b', name: 'Health', containsOthers: false },
      ],
      loading: false,
      create: jest.fn(async () => ({ ok: false, code: 'failed' })),
    }))
    const view = show(
      <AgentDetailsScreen {...screenProps(navigation(), { agentId: 'did:key:agent-1', name: 'Notes helper' })} />
    )
    fireEvent.press(view.getByTestId(id('AgentDetailsChangeMemories')))
    return view
  }
  const rows = (view: ReturnType<typeof render>) =>
    view.getAllByTestId(id('MemoryPickerRow'), { includeHiddenElements: true })
  const ticked = (view: ReturnType<typeof render>, row: number) =>
    rows(view)[row].props.accessibilityState.checked as boolean
  const change = async (view: ReturnType<typeof render>, row: number) => {
    await act(async () => {
      fireEvent.press(rows(view)[row])
    })
    await act(async () => {
      fireEvent.press(view.getByTestId(id('ChangeMemoriesYes')))
    })
  }
  const lineOf = (view: ReturnType<typeof render>) => view.queryByTestId(id('ChangeMemoriesLine'))

  /** Every code a memory change can answer, with the line it draws. Only the first is a confirmation. */
  /** Each outcome: its answer, the line it draws (none: the sheet closes), and whether the tick moves. */
  const OUTCOMES: Array<[string, { ok: true } | { ok: false; code: string } | Error, string | undefined, boolean]> = [
    ['confirmed', { ok: true }, undefined, true],
    // The memories are as asked and the permission written with them is not: the tick follows the VTA.
    [
      'the memories landed and the permission did not',
      { ok: false, code: 'capabilitiesNotApplied' },
      'ActionNotApplied',
      true,
    ],
    ['the VTA answered and does not show the change', { ok: false, code: 'notApplied' }, 'MemoriesNotChanged', false],
    ['the VTA did not confirm it', { ok: false, code: 'unreachable' }, 'ActionNotConfirmed', false],
    ['the change threw', new Error('the VTA did not answer'), 'ActionNotConfirmed', false],
    ["the agent's access has ended", { ok: false, code: 'expired' }, 'ActionExpired', false],
    ['not offered any more', { ok: false, code: 'notOffered' }, 'ActionNotOffered', false],
    ['the VTA no longer lists the agent', { ok: false, code: 'notListed' }, 'ActionNotListed', false],
    ['the agent is gone from this phone', { ok: false, code: 'noRecord' }, 'ActionGone', false],
    ['its last memory', { ok: false, code: 'lastMemory' }, 'RestoreLastMemory', false],
  ]
  const answering = (outcome: (typeof OUTCOMES)[number][1]) =>
    outcome instanceof Error ? jest.fn(async () => Promise.reject(outcome)) : jest.fn(async () => outcome)

  it.each(OUTCOMES)('Allow, %s: its line, and whether the tick moved', async (_name, outcome, line, moves) => {
    agentActions.widen = answering(outcome) as never
    const view = open()
    expect(ticked(view, HEALTH)).toBe(false)
    await change(view, HEALTH)
    expect(agentActions.widen).toHaveBeenCalledWith('did:key:agent-1', 'keyring-memory-b')
    expect(ticked(view, HEALTH)).toBe(moves)
    if (line === undefined) expect(lineOf(view)).toBeNull()
    else expect(lineOf(view)).toHaveTextContent(`ConnectedAgents.${line}`, { exact: false })
    // The other memory is as it was.
    expect(ticked(view, WORK)).toBe(true)
  })

  it.each(OUTCOMES)('Stop using, %s: its line, and whether the tick moved', async (_name, outcome, line, moves) => {
    agentActions.narrow = answering(outcome) as never
    const view = open()
    expect(ticked(view, WORK)).toBe(true)
    await change(view, WORK)
    expect(agentActions.narrow).toHaveBeenCalledWith('did:key:agent-1', 'keyring-memory-a')
    expect(ticked(view, WORK)).toBe(!moves)
    if (line === undefined) expect(lineOf(view)).toBeNull()
    else expect(lineOf(view)).toHaveTextContent(`ConnectedAgents.${line}`, { exact: false })
    expect(ticked(view, HEALTH)).toBe(false)
  })

  it('"Try again" is said for one outcome only, and never for an agent whose access has ended', () => {
    expect(OUTCOMES.filter(([, , line]) => line === 'MemoriesNotChanged').map(([name]) => name)).toEqual([
      'the VTA answered and does not show the change',
    ])
    expect(OUTCOMES.find(([name]) => name === "the agent's access has ended")?.[2]).toBe('ActionExpired')
    // The tick moves only where the memories the VTA reads back are as asked.
    expect(OUTCOMES.filter(([, , , moves]) => moves).map(([name]) => name)).toEqual([
      'confirmed',
      'the memories landed and the permission did not',
    ])
  })

  it('a confirmed Allow is ticked before the screen has read the agent again, and nothing was read again for it', async () => {
    const refresh = jest.fn(() => new Promise<void>(() => undefined))
    mockHooks.useAgentConnection = jest.fn(() => ({ agent: agentView(), loading: false, refresh }))
    const view = open()
    await change(view, HEALTH)
    // The re-read was asked for and has not come back: the tick is there all the same.
    expect(refresh).toHaveBeenCalled()
    expect(ticked(view, HEALTH)).toBe(true)
  })
})

// Remove past agents (12-05): Remove on a revoked agent, asked first on a revoked or expired one, and one "Remove all
// past agents" for every revoked or expired agent and every ended Memory access row.
describe('Remove past agents', () => {
  const A = 'did:key:agent-1'
  const B = 'did:key:agent-2'
  const C = 'did:key:agent-3'
  const D = 'did:key:agent-4'
  const revoked = agentView({ id: A, name: 'Old laptop', status: 'revoked', expiresAt: undefined })
  const expired = agentView({ id: B, name: 'Travel agent', status: 'expired', expiresAt: NOW - 1 })
  const connected = agentView({ id: C, name: 'Inbox triage' })
  const notFinished = agentView({ id: D, name: 'Study buddy', status: 'notFinished', expiresAt: undefined })
  const unconfirmed = agentView({ id: D, name: 'Study buddy', status: 'revokeNotConfirmed', expiresAt: undefined })
  const listOf = (agents: unknown[]) => {
    mockHooks.useAgentConnections = jest.fn(() => ({
      agents,
      loading: false,
      read: true,
      refresh: jest.fn(async () => undefined),
    }))
  }
  const list = () => show(<AiAgentsScreen {...screenProps(navigation())} />)
  const details = (agent: { id: string }) => {
    mockHooks.useAgentConnection = jest.fn(() => ({
      agent,
      loading: false,
      refresh: jest.fn(async () => undefined),
      actNames: [],
      rooms: [],
    }))
    return show(<AgentDetailsScreen {...screenProps(navigation(), { agentId: agent.id, name: 'Old laptop' })} />)
  }
  const rowOf = (view: ReturnType<typeof render>, name: string) => {
    const row = view.getAllByTestId(id('AgentRow')).find((each) => within(each).queryByText(name))
    if (!row) throw new Error(`no row for ${name}`)
    return row
  }
  const removed = () => (agentActions.remove as jest.Mock).mock.calls.map(([agentId]) => agentId)

  let alert: jest.SpyInstance
  beforeEach(() => {
    removalsForTests()
    actWaitForTests()
    alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
  })
  afterEach(() => {
    alert.mockRestore()
    removalsForTests()
    actWaitForTests()
  })
  /** The last question asked, and its buttons pressed by their words. */
  const lastQuestion = () => {
    const [title, body, buttons] = alert.mock.calls[alert.mock.calls.length - 1] as [string, string, AlertButton[]]
    const press = (text: string) =>
      act(async () => {
        buttons.find((b) => b.text === text)?.onPress?.()
      })
    return { title, body, buttons, press }
  }

  describe('Remove on one agent', () => {
    it('a revoked row offers Remove; one whose revoke is not confirmed and a connected one do not (control)', () => {
      listOf([revoked, unconfirmed, connected])
      const view = list()
      expect(within(rowOf(view, 'Old laptop')).getByTestId(id('AgentRowRemove'))).toBeTruthy()
      expect(within(rowOf(view, 'Study buddy')).queryByTestId(id('AgentRowRemove'))).toBeNull()
      expect(within(rowOf(view, 'Inbox triage')).queryByTestId(id('AgentRowRemove'))).toBeNull()
    })

    it("a revoked agent's details offer Remove; one whose revoke is not confirmed and a connected one do not (control)", () => {
      expect(details(revoked).getByTestId(id('AgentDetailsRemove'))).toBeTruthy()
      expect(details(unconfirmed).queryByTestId(id('AgentDetailsRemove'))).toBeNull()
      expect(details(connected).queryByTestId(id('AgentDetailsRemove'))).toBeNull()
    })

    it.each([
      ['revoked', revoked],
      ['expired', expired],
    ])('a %s row asks first: Cancel removes nothing (control), Remove runs the removal', async (_, agent) => {
      listOf([agent])
      const view = list()
      fireEvent.press(view.getByTestId(id('AgentRowRemove')))
      expect(alert).toHaveBeenCalledTimes(1)
      const question = lastQuestion()
      expect([question.title, question.body]).toEqual([
        'ConnectedAgents.RemovePastTitle',
        'ConnectedAgents.RemovePastBody',
      ])
      expect(question.buttons.map((b) => [b.text, b.style])).toEqual([
        ['Global.Cancel', 'cancel'],
        ['ConnectedAgents.Remove', 'destructive'],
      ])
      await question.press('Global.Cancel')
      expect(agentActions.remove).not.toHaveBeenCalled()
      fireEvent.press(view.getByTestId(id('AgentRowRemove')))
      await lastQuestion().press('ConnectedAgents.Remove')
      expect(removed()).toEqual([agent.id])
    })

    it.each([
      ['revoked', revoked],
      ['expired', expired],
    ])('the details of a %s agent ask first: Cancel removes nothing (control), Remove runs it', async (_, agent) => {
      const view = details(agent)
      fireEvent.press(view.getByTestId(id('AgentDetailsRemove')))
      expect(alert).toHaveBeenCalledTimes(1)
      expect(lastQuestion().title).toBe('ConnectedAgents.RemovePastTitle')
      await lastQuestion().press('Global.Cancel')
      expect(agentActions.remove).not.toHaveBeenCalled()
      fireEvent.press(view.getByTestId(id('AgentDetailsRemove')))
      await lastQuestion().press('ConnectedAgents.Remove')
      expect(removed()).toEqual([agent.id])
    })

    it('the question names the agent as typed, so an apostrophe is not &#39;', () => {
      const spy = withKeyParams()
      try {
        listOf([{ ...revoked, name: "Ada's laptop" }])
        fireEvent.press(list().getByTestId(id('AgentRowRemove')))
        expect(lastQuestion().title).toBe(
          `ConnectedAgents.RemovePastTitle ${JSON.stringify({ name: "Ada's laptop", interpolation: { escapeValue: false } })}`
        )
      } finally {
        spy.mockRestore()
      }
    })

    it('CONTROL: an unfinished one is removed at once, with nothing asked, on the list and on its details', async () => {
      listOf([notFinished])
      fireEvent.press(list().getByTestId(id('AgentRowRemove')))
      await act(async () => undefined)
      expect(removed()).toEqual([D])
      removalsForTests()
      actWaitForTests()
      fireEvent.press(details(notFinished).getByTestId(id('AgentDetailsRemove')))
      await act(async () => undefined)
      expect(removed()).toEqual([D, D])
      expect(alert).not.toHaveBeenCalled()
    })
  })

  describe('"Remove all past agents"', () => {
    const removeAll = async (view: ReturnType<typeof render>) => {
      fireEvent.press(view.getByTestId(id('AgentListRemoveAllPast')))
      expect(alert).toHaveBeenCalledTimes(1)
      await lastQuestion().press('ConnectedAgents.Remove')
      await act(async () => undefined)
      await act(async () => undefined)
    }

    it('is shown with a revoked or an expired row', () => {
      for (const agent of [revoked, expired]) {
        listOf([connected, agent])
        const view = list()
        expect(view.getByTestId(id('AgentListRemoveAllPast'))).toBeTruthy()
        view.unmount()
      }
    })

    it('CONTROL: not shown when no row is past: connected, not finished, or a revoke not confirmed', () => {
      listOf([connected, notFinished])
      expect(list().queryByTestId(id('AgentListRemoveAllPast'))).toBeNull()
      listOf([connected, unconfirmed])
      expect(list().queryByTestId(id('AgentListRemoveAllPast'))).toBeNull()
    })

    it('asks once, with how many; Cancel removes nothing (control)', async () => {
      const spy = withKeyParams()
      try {
        listOf([revoked, connected, expired])
        const view = list()
        fireEvent.press(view.getByTestId(id('AgentListRemoveAllPast')))
        expect(alert).toHaveBeenCalledTimes(1)
        const question = lastQuestion()
        expect([question.title, question.body]).toEqual([
          'ConnectedAgents.RemoveAllPastTitle',
          `ConnectedAgents.RemoveAllPastBody ${JSON.stringify({ count: 2 })}`,
        ])
        expect(question.buttons.map((b) => [b.text, b.style])).toEqual([
          ['Global.Cancel', 'cancel'],
          ['ConnectedAgents.Remove', 'destructive'],
        ])
        await question.press('Global.Cancel')
        expect(agentActions.remove).not.toHaveBeenCalled()
      } finally {
        spy.mockRestore()
      }
    })

    it('removes every past row, asking nothing more, and leaves the connected and unfinished ones', async () => {
      listOf([revoked, connected, expired, notFinished])
      await removeAll(list())
      expect(removed()).toEqual([A, B])
      expect(alert).toHaveBeenCalledTimes(1)
    })

    it('one that fails does not stop the rest, and says why on its row', async () => {
      ;(agentActions.remove as jest.Mock).mockImplementationOnce(async () => ({
        ok: false,
        code: 'revokeNotConfirmed',
      }))
      listOf([revoked, expired])
      const view = list()
      await removeAll(view)
      expect(removed()).toEqual([A, B])
      expect(within(rowOf(view, 'Old laptop')).getByTestId(id('AgentRowRemoveLine'))).toBeTruthy()
    })

    // 12-05: one plugin on one computer keeps its device, and can keep its key, across pairings. With the real Remove
    // over a VTA that lists a newer, connected pairing's entry under that device and key, Remove all ends nothing there.
    it('with the real Remove: no VTA lookup and no revoke, the past records are gone and the connected one stays', async () => {
      const DEVICE = 'device-one-computer'
      const SHARED = 'did:key:z6MkSharedKey'
      const store = new AgentConnectionStore({ genericRecords: memoryGenericRecords() } as unknown as Agent)
      // Three hours on, the fixture's expiry has passed: the second is expired; the newer one is kept connected.
      await store.put(agentRecord({ id: A, agentDid: SHARED, deviceId: DEVICE, state: 'revoked' }))
      await store.put(agentRecord({ id: B, agentDid: 'did:key:z6MkOlderKey', deviceId: DEVICE }))
      const newer = agentRecord({ id: C, agentDid: SHARED, deviceId: DEVICE, grantType: 'persistent' })
      await store.put(newer)
      const access: AgentAccessPort = {
        grantApplication: jest.fn(async () => undefined),
        findAgentEntries: jest.fn(async () => ({
          complete: true,
          matches: [{ entry: { subject: SHARED, role: 'application' }, deviceId: DEVICE }],
        })),
        narrowOrWidenCapabilities: jest.fn(async () => undefined),
      }
      const revokeEntry = jest.fn(async () => ({ gone: true }))
      const real = new AgentActions({
        clock: () => FIXTURE_NOW + 3 * 3_600_000,
        access,
        connections: store,
        vdcSign: { task: async () => undefined },
        revokeEntry,
      })
      mockHooks.useAgentActions = jest.fn(() => real)
      listOf([revoked, expired, connected])
      const view = list()
      await removeAll(view)
      await waitFor(async () => expect((await store.list()).map((r) => r.id)).toEqual([C]))
      expect(access.findAgentEntries).not.toHaveBeenCalled()
      expect(revokeEntry).not.toHaveBeenCalled()
      // Control: the connected agent's record and row stay.
      expect(await store.get(C)).toEqual(newer)
      expect(within(rowOf(view, 'Inbox triage')).getByTestId(id('AgentRowRevoke'))).toBeTruthy()
    })

    // 12-05: an ended reader of the profile is not an agent: it is removed on Your profile, never counted here.
    it('on a VTA serving HCP, an ended reader never shows "Remove all past agents"; CONTROL: an ended agent does', async () => {
      mockLane.current = 'hcp'
      try {
        const ended = { ...HCP_CONNECTION, expiresAt: new Date(NOW - 3_600_000).toISOString() }
        mockHooks.useHcpConnections = jest.fn(() => ({ connections: [ended], loading: false, refresh: jest.fn() }))
        listOf([connected])
        const none = list()
        await act(async () => undefined)
        expect(none.queryByTestId(id('AgentListRemoveAllPast'))).toBeNull()
        expect(none.queryByTestId(id('HcpAgentRow'))).toBeNull()
        none.unmount()
        listOf([connected, revoked])
        const shown = list()
        await act(async () => undefined)
        expect(shown.getByTestId(id('AgentListRemoveAllPast'))).toBeTruthy()
      } finally {
        mockLane.current = undefined
      }
    })
  })
})

afterAll(() => setAgentConnectEnabled(false))
