/**
 * Backlog 7 part 4 (P1-HCP-OFF; plan §7.17 "with the flags off, the P1 run is unchanged", §7.29 "with the flags off P1
 * is unchanged"; the run companion's L25, its CI half). With agent connect (P0) and agents in rooms (P1) on and
 * `isHcpEnabled()` off:
 *
 * - the P1 surfaces draw no HCP row, route or line: the agent list, the agent details with their P1 lines ("Acting
 *   as", "Answers other people"), and room info's "Agents in this room", each drawn inside the real
 *   `ConnectedAgentsRoot`, and My Agent's stack registers no HCP route;
 * - nothing under `hcp/` is built, read or polled through `services.ts` or `ConnectedAgentsRoot.tsx`: no HCP ports, no
 *   HCP reconcile, no approvals source, no notice poll, no HCP hook, and no HCP record read from the wallet.
 *
 * The root and the services are the real ones (`ConnectedAgentsRoot.test.tsx`'s fakes around them: the Credo agent
 * over `memoryGenericRecords`, the `vtaAgent` link, no personas), and the root's opening reconcile runs for real. The
 * screens' data hooks are the fakes `agentRoutes.test.tsx` and `answersOthersWiring.test.tsx` use, and room info's
 * agent hooks the fakes of `addAgentToRoom.test.tsx`, so each P1 surface draws its P1 content. Every `hcp/` entry point
 * those two files reach is a spy around the real thing.
 *
 * - **Control:** with `isHcpEnabled()` on, the same mount builds the HCP ports, mounts them, runs the HCP reconcile
 *   and reads the HCP connection records, so this file can see HCP at all.
 * - **Mutation:** drop the `isHcpEnabled()` check where `ConnectedAgentsRoot.tsx` builds the HCP ports (and with them
 *   the services' HCP reconcile step), and the HCP-off cases go red.
 *
 * Neither `services.ts` nor `ConnectedAgentsRoot.tsx` is edited for this file.
 */
import type { Agent } from '@credo-ts/core'
import { act, render, waitFor } from '@testing-library/react-native'
import { readFileSync } from 'fs'
import path from 'path'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { memoryGenericRecords } from '../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import MyAgentStack from '../../../navigators/MyAgentStack'
import AgentDetailsScreen from '../../../screens/agents/AgentDetailsScreen'
import AiAgentsScreen from '../../../screens/agents/AiAgentsScreen'
import { Screens } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import { createSampleRoomsService } from '../../rooms/sample/sampleRooms'
import RoomInfo from '../../rooms/screens/RoomInfo'
import { setAgentConnectEnabled } from '../agentConnectFlag'
import { isAgentRoomsEnabled, setAgentRoomsEnabled } from '../agentRoomsFlag'
import { ConnectedAgentsRoot } from '../ConnectedAgentsRoot'
import * as hcpApprovals from '../hcp/approvals'
import { isHcpEnabled, setHcpEnabled } from '../hcp/hcpFlag'
import * as hcpHooks from '../hcp/hooks'
import * as hcpReconcile from '../hcp/reconcile'
import * as hcpRevoke from '../hcp/revoke'
import * as hcpStore from '../hcp/store'
import * as hcpSubject from '../hcp/subject'
import * as hcpVtaPort from '../hcp/vtaPort'
import { connectedAgentsServices } from '../services'
import { NOTES_HELPER, ROOM_AGENTS } from './fixtures/screenStatesRooms'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
// The tab's list: by default as the Developer switch drew it (HCP on means a VTA that serves the lane); a test may
// set the lane itself (hcpServed.test and useHcpLane.test cover the discovery).
const mockLane: { current?: 'checking' | 'hcp' | 'base' } = {}
jest.mock('../hcp/useHcpLane', () => ({
  useHcpLane: () => mockLane.current ?? (jest.requireActual('../hcp/hcpFlag').isHcpEnabled() ? 'hcp' : 'base'),
  useHcpPullRecheck: () => () => undefined,
}))
jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))
jest.mock('../../../components/misc/ScanCamera', () => ({ __esModule: true, default: () => null }))
jest.mock('react-native-permissions', () => ({
  PERMISSIONS: { IOS: { CAMERA: 'camera' }, ANDROID: { CAMERA: 'camera' } },
  RESULTS: { GRANTED: 'granted' },
  request: jest.fn(async () => 'denied'),
}))
// The agent screens confirm an act with the owner's confirmation on the phone (`confirmOwner`).
jest.mock('../../trust-tasks/module/ownerConfirm', () => ({
  confirmOwner: jest.fn(async () => ({ ok: true })),
}))

const VTA = 'did:webvh:QmVta:vta.example.org'

// The app's Credo agent (`ConnectedAgentsRoot.test.tsx`'s fake), set per test.
const mockAgent = { current: undefined as Agent | undefined }
jest.mock('@bifold/react-hooks', () => ({ useAgent: () => ({ agent: mockAgent.current }) }))

// `vtaAgent`: linked to VTA, no VTA reachable. Its state is one object (My Agent's stack reads it as a store snapshot),
// and reading its `approvals` (what the HCP approvals source polls) is counted.
const mockVta = {
  approvalReads: 0,
  state: undefined as unknown as object,
  reset() {
    mockVta.approvalReads = 0
    mockVta.state = {
      link: { kind: 'linked', vtaDid: VTA, connection: { kind: 'offline', since: NOW, reason: 'no VTA in this test' } },
      managerDid: 'did:peer:2.admin',
      get approvals() {
        mockVta.approvalReads += 1
        return []
      },
    }
  },
}
jest.mock('../../trust-tasks/module/vtaAgent', () => ({
  vtaAgent: {
    getState: () => mockVta.state,
    subscribe: () => () => undefined,
    withAgentSession: async () => {
      throw new Error('no VTA in this test')
    },
    decide: async () => undefined,
    registerDecideHook: () => () => undefined,
  },
}))
jest.mock('../../trust-tasks/module/VtiIdentityStore', () => ({
  GenericRecordsIdentityStore: jest.fn().mockImplementation(() => ({ listPersonas: async () => [] })),
}))

// The real services, with each reconcile they run kept, so a test can wait for the root's opening one to end.
const mockReconciles: Promise<unknown>[] = []
jest.mock('../services', () => {
  const actual = jest.requireActual('../services')
  return {
    ...actual,
    connectedAgentsServices: jest.fn((...args: Parameters<typeof actual.connectedAgentsServices>) => {
      const services = actual.connectedAgentsServices(...args)
      return {
        ...services,
        reconcile: () => {
          const run = services.reconcile()
          mockReconciles.push(run.catch(() => undefined))
          return run
        },
      }
    }),
  }
})

// Every `hcp/` entry point `services.ts` and `ConnectedAgentsRoot.tsx` reach (directly, or through `hcpPorts`), and
// every HCP hook and the notice poll a screen would call: each a spy around the real thing.
jest.mock('../hcp/hooks', () => {
  const actual = jest.requireActual('../hcp/hooks')
  return {
    ...actual,
    hcpPorts: jest.fn(actual.hcpPorts),
    HcpPortsProvider: jest.fn(actual.HcpPortsProvider),
    useHcpPorts: jest.fn(actual.useHcpPorts),
    useHcpConnections: jest.fn(actual.useHcpConnections),
    useHcpApproveFlow: jest.fn(actual.useHcpApproveFlow),
    useHcpActions: jest.fn(actual.useHcpActions),
  }
})
jest.mock('../hcp/reconcile', () => {
  const actual = jest.requireActual('../hcp/reconcile')
  return { ...actual, reconcileHcpApprovals: jest.fn(actual.reconcileHcpApprovals) }
})
jest.mock('../hcp/revoke', () => {
  const actual = jest.requireActual('../hcp/revoke')
  return {
    ...actual,
    pollHcpNotice: jest.fn(actual.pollHcpNotice),
    useHcpNotice: jest.fn(actual.useHcpNotice),
    revokeHcpGrant: jest.fn(actual.revokeHcpGrant),
  }
})
jest.mock('../hcp/approvals', () => {
  const actual = jest.requireActual('../hcp/approvals')
  return { ...actual, vtaAgentApprovalSource: jest.fn(actual.vtaAgentApprovalSource) }
})
jest.mock('../hcp/store', () => {
  const actual = jest.requireActual('../hcp/store')
  return {
    ...actual,
    HcpConnectionStore: jest.fn((agent: Agent) => new actual.HcpConnectionStore(agent)),
  }
})
jest.mock('../hcp/vtaPort', () => {
  const actual = jest.requireActual('../hcp/vtaPort')
  return { ...actual, hcpVtaPort: jest.fn(actual.hcpVtaPort) }
})
jest.mock('../hcp/subject', () => {
  const actual = jest.requireActual('../hcp/subject')
  return { ...actual, hcpSubjectStore: jest.fn(actual.hcpSubjectStore) }
})

// The screens' data hooks, as `agentRoutes.test.tsx` and `answersOthersWiring.test.tsx` fake them. The provider, the
// services hook and the settings hook stay real, so the root mounts the real services and the list reads through them.
const mockHooks: Record<string, jest.Mock> = {}
jest.mock('../ConnectedAgentsProvider', () => {
  const actual = jest.requireActual('../ConnectedAgentsProvider')
  const names = [
    'useAgentConnections',
    'useAgentConnection',
    'useAgentActions',
    'useAnswersOthers',
    'useKeepConnectedOffered',
    'useMemories',
    'useMemoryCounts',
    'useRevokeDeps',
  ]
  return { ...actual, ...Object.fromEntries(names.map((n) => [n, (...args: unknown[]) => mockHooks[n](...args)])) }
})
jest.mock('../chat/useAgentChat', () => ({
  ...jest.requireActual('../chat/useAgentChat'),
  useAgentChatService: () => undefined,
}))
// Room info's "Agents in this room": fb's room hooks as `addAgentToRoom.test.tsx` fakes them, and the sample rooms.
// One answer and one service per test, as a context gives: a new one per render would re-read on every render.
const mockRooms = { agents: undefined as unknown, add: { add: jest.fn() }, service: undefined as unknown }
jest.mock('../rooms/hooks', () => ({
  ...jest.requireActual('../rooms/hooks'),
  useRoomAgents: () => mockRooms.agents,
  useAddAgentToRoom: () => mockRooms.add,
}))
jest.mock('../../rooms/useRoomsService', () => ({ useRoomsService: () => mockRooms.service }))
jest.mock('@react-navigation/elements', () => ({ useHeaderHeight: () => 100 }))
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('../../../../__mocks__/@react-navigation/native'),
  useRoute: () => ({ params: { roomId: 'did:webvh:sample:planning' } }),
}))
// My Agent's stack, as far as registration goes (`agentRoutes.test.tsx`'s collector): the screens it was given.
const mockStack: { screens: { name: string }[] } = { screens: [] }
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

/**
 * The HCP testIDs this file looks for by name, beside the catch-all (any testID with "hcp" in it, any case): every
 * key of `testids.json` matching it, the HCP screens' own from #1237. A PR that adds an HCP testID adds it here:
 * `every HCP testID in testids.json is named here` goes red until it does.
 */
const HCP_TEST_IDS: string[] = [
  'HcpAgentDetails',
  'HcpAgentDetailsMemories',
  'HcpAgentDetailsNewMemory',
  'HcpAgentDetailsRevoke',
  'HcpAgentDetailsStatus',
  'HcpAgentDetailsUnchecked',
  'HcpAgentDetailsWhatItSaw',
  'HcpAgentRow',
  'HcpAgentRowOpen',
  'HcpAgentRowOtherVta',
  'HcpAgentRowRemove',
  'HcpAgentRowRemoving',
  'HcpAgentRowRevoke',
  'HcpAgentRowStatus',
  // The HCP half of a linked agent's details (linked/screens/LinkedAgentDetailsView.tsx).
  'LinkedAgentDetailsHcp',
  'HcpAgentRowUnchecked',
  'HcpAgentRowUnverified',
  'HcpAgentRowWhatItSaw',
  'HcpAnswersConfirm',
  'HcpAnswersHelp',
  'HcpAnswersKeep',
  'HcpAnswersOutcome',
  'HcpAnswersRetry',
  'HcpAnswersRow',
  'HcpAnswersRowOutcome',
  'HcpAnswersSheet',
  'HcpAnswersSwitch',
  'HcpAnswersUnconfirmed',
  'HcpApprove',
  'HcpApproveButton',
  'HcpApproveDecline',
  'HcpApproveDetails',
  'HcpApproveDetailsToggle',
  'HcpApproveFullId',
  'HcpApproveFullIdText',
  'HcpApproveNotSignIn',
  'HcpApprovePurposes',
  'HcpApproveReads',
  'HcpApproveRow',
  'HcpApproveUntil',
  'HcpApproveWants',
  'HcpApproveWantsFull',
  'HcpConnectChangeName',
  'HcpConnectEnd',
  'HcpConnectEndClose',
  'HcpConnectLabel',
  'HcpConnectLabelCancel',
  'HcpConnectLabelContinue',
  'HcpConnectLabelTitle',
  'HcpConnectName',
  'HcpConnectNameCancel',
  'HcpConnectNameContinue',
  'HcpConnectNameField',
  'HcpConnectNameUnverified',
  'HcpConnectWaiting',
  'HcpConnectWaitLate',
  'HcpConnectWaitTryAgain',
  'HcpNewMemory',
  'HcpNewMemoryField',
  'HcpNewMemoryOutcome',
  'HcpNewMemorySave',
  'HcpNoticeLine',
  'HcpRevokeConfirm',
  'HcpRevokeKeep',
  'HcpRevokeOutcome',
  'HcpRevokeSheet',
  'HcpWhatItSaw',
  'HcpWhatItSawEmpty',
  'HcpWhatItSawError',
  'HcpWhatItSawMore',
  'HcpWhatItSawNote',
  'HcpWhatItSawNoteChanged',
  'HcpWhatItSawNoteDeleted',
  'HcpWhatItSawNoteFailed',
  'HcpWhatItSawNoteRetry',
  'HcpWhatItSawNotes',
  'HcpWhatItSawNotesLabel',
  'HcpWhatItSawRetry',
  'HcpWhatItSawRow',
  'HcpWhatItSawRowHint',
  'HcpWhatItSawRows',
  'HcpWhatItSawShowAll',
  'HcpWhatItSawSummary',
  'HcpWhatItSawUnknown',
  // Your profile's ways in (12-05): the HCP readers' screen, never drawn with HCP off, though no "hcp" is in the name.
  'AiAgentsYourProfile',
  'AgentHomeYourProfile',
]
const HCP_PATTERN = /hcp/i

/** The HCP routes in `Screens`, by their keys (`HcpConnect` on the tip). */
/** Your profile (12-05) is the HCP readers' screen, though its name has no "hcp": with HCP off it is never registered. */
const HCP_ROUTES = [
  ...Object.entries(Screens)
    .filter(([key]) => HCP_PATTERN.test(key))
    .map(([, name]) => name as string),
  Screens.YourProfile as string,
]

/** The wallet record types under `hcp/` (`hcp/store.ts`, whose type `hcp/subject.ts` shares; `hcp/answersOn/store.ts`). */
const HCP_RECORD_TYPE = /^keyring\/hcp-/

const id = (key: string) => testIdWithKey(key)

/** Every testID drawn, depth first. */
const testIds = (node: unknown, out: string[] = []): string[] => {
  if (node == null || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    node.forEach((child) => testIds(child, out))
    return out
  }
  const { props, children } = node as { props?: { testID?: unknown }; children?: unknown }
  if (typeof props?.testID === 'string') out.push(props.testID)
  testIds(children, out)
  return out
}
/** The drawn testIDs that are HCP's: named in the list, or with "hcp" in them. */
const hcpTestIds = (drawn: string[]) =>
  drawn.filter((t) => HCP_PATTERN.test(t) || HCP_TEST_IDS.some((key) => t === testIdWithKey(key)))

const NOW = Date.parse('2026-11-30T10:00:00Z')
const agentView = () => ({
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
})

const navigation = () => ({
  navigate: jest.fn(),
  replace: jest.fn(),
  goBack: jest.fn(),
  addListener: jest.fn(() => () => undefined),
})
const screenProps = (params?: object) =>
  ({ navigation: navigation(), route: { key: 'r', name: 'r', params } }) as unknown as {
    navigation: never
    route: never
  }

/** The wallet's record reads and writes, by record type: every `genericRecords` call the mount made. */
let recordTypes: string[] = []
const agent = () => {
  const records = memoryGenericRecords()
  const seen =
    <A extends unknown[], R>(fn: (...args: A) => R, typeOf: (...args: A) => unknown) =>
    (...args: A) => {
      recordTypes.push(String(typeOf(...args)))
      return fn(...args)
    }
  return {
    genericRecords: {
      ...records,
      findAllByQuery: seen(records.findAllByQuery, (query) => query.recordType),
      save: seen(records.save, (record) => record.tags?.recordType),
      update: seen(records.update, (record) => record.tags?.recordType),
      delete: seen(records.delete, (record) => (record as { tags?: { recordType?: string } }).tags?.recordType),
      deleteById: seen(records.deleteById, () => 'deleteById'),
    },
    kms: { randomBytes: ({ length }: { length: number }) => new Uint8Array(length).fill(7) },
  } as unknown as Agent
}

/** The three P1 surfaces, inside the real root, as the app mounts them (each route inside `ConnectedAgentsRoot`). */
const mountP1 = async () => {
  const tree = render(
    <BasicAppContext>
      <ConnectedAgentsRoot>
        <AiAgentsScreen {...screenProps()} />
        <AgentDetailsScreen {...screenProps({ agentId: 'did:key:agent-1', name: 'Notes helper' })} />
        <RoomInfo />
      </ConnectedAgentsRoot>
    </BasicAppContext>
  )
  await waitFor(() => tree.getByTestId(id('AgentRoomSection')))
  // The root's opening reconcile, run to its end (each of its steps catches its own failure).
  await waitFor(() => expect(mockReconciles.length).toBeGreaterThan(0))
  await act(async () => {
    await Promise.all(mockReconciles)
  })
  return tree
}

/** Every `hcp/` spy this file holds, by name: what was called, and how often. */
const hcpCalls = () =>
  Object.fromEntries(
    Object.entries({
      hcpPorts: hcpHooks.hcpPorts,
      HcpPortsProvider: hcpHooks.HcpPortsProvider,
      useHcpPorts: hcpHooks.useHcpPorts,
      useHcpConnections: hcpHooks.useHcpConnections,
      useHcpApproveFlow: hcpHooks.useHcpApproveFlow,
      useHcpActions: hcpHooks.useHcpActions,
      reconcileHcpApprovals: hcpReconcile.reconcileHcpApprovals,
      pollHcpNotice: hcpRevoke.pollHcpNotice,
      useHcpNotice: hcpRevoke.useHcpNotice,
      revokeHcpGrant: hcpRevoke.revokeHcpGrant,
      vtaAgentApprovalSource: hcpApprovals.vtaAgentApprovalSource,
      HcpConnectionStore: hcpStore.HcpConnectionStore,
      hcpVtaPort: hcpVtaPort.hcpVtaPort,
      hcpSubjectStore: hcpSubject.hcpSubjectStore,
    })
      .map(([name, spy]) => [name, (spy as unknown as jest.Mock).mock.calls.length] as const)
      .filter(([, calls]) => calls > 0)
  )

const builtServices = connectedAgentsServices as jest.MockedFunction<typeof connectedAgentsServices>

beforeEach(() => {
  jest.clearAllMocks()
  mockReconciles.length = 0
  recordTypes = []
  mockVta.reset()
  mockAgent.current = agent()
  mockRooms.agents = { ...ROOM_AGENTS, refresh: jest.fn(async () => undefined) }
  mockRooms.service = createSampleRoomsService()
  const agents = [agentView()]
  mockHooks.useAgentConnections = jest.fn(() => ({ agents, loading: false, refresh: jest.fn(async () => undefined) }))
  mockHooks.useAgentConnection = jest.fn((agentId: string) => ({
    agent: agents.find((a) => a.id === agentId),
    loading: false,
    refresh: jest.fn(async () => undefined),
    persona: 'Brook',
    actNames: ['Work', 'Brook'],
    rooms: [],
  }))
  mockHooks.useAgentActions = jest.fn(() => ({}))
  mockHooks.useAnswersOthers = jest.fn(() => ({ value: false, offered: true, pending: false, set: jest.fn() }))
  mockHooks.useKeepConnectedOffered = jest.fn(() => false)
  mockHooks.useMemories = jest.fn(() => ({ memories: [], loading: false, create: jest.fn() }))
  mockHooks.useMemoryCounts = jest.fn(() => [])
  mockHooks.useRevokeDeps = jest.fn(() => ({}))
  setAgentConnectEnabled(true)
  setAgentRoomsEnabled(true)
})
afterEach(() => {
  setHcpEnabled(false)
  setAgentRoomsEnabled(false)
  setAgentConnectEnabled(false)
})

describe('P1 with the HCP switch off (P0 and P1 on)', () => {
  it('the switches are as the case says: P1 on, HCP off', () => {
    expect(isAgentRoomsEnabled()).toBe(true)
    expect(isHcpEnabled()).toBe(false)
  })

  it('the agent list, the details with their P1 lines and room info’s agents section draw no HCP row or line', async () => {
    const tree = await mountP1()
    // The P1 surfaces are drawn, with their P1 content: an empty screen would show no HCP row either.
    const drawn = testIds(tree.toJSON())
    const p1 = ['AgentList', 'AgentDetails', 'AnswersOthers', 'AgentRoomSection', 'AgentRoomRow']
    expect(p1.filter((key) => !drawn.includes(id(key)))).toEqual([])
    // The details' other P1 lines (the test translation answers the key): "In a room, type @…" and the room form.
    expect(tree.getByText('ConnectedAgents.MentionInRooms')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.CanUseInEveryRoom')).toBeTruthy()
    expect(tree.getAllByText(NOTES_HELPER.name).length).toBeGreaterThan(0)
    // No HCP testID among those drawn.
    expect(hcpTestIds(testIds(tree.toJSON()))).toEqual([])
    // No HCP hook ran, so no HCP line could be drawn: outside the HCP ports' provider each would throw.
    expect(hcpHooks.useHcpPorts).not.toHaveBeenCalled()
    expect(hcpHooks.useHcpConnections).not.toHaveBeenCalled()
    expect(hcpHooks.useHcpApproveFlow).not.toHaveBeenCalled()
    expect(hcpHooks.useHcpActions).not.toHaveBeenCalled()
    expect(hcpRevoke.useHcpNotice).not.toHaveBeenCalled()
  })

  it('nothing under hcp/ is built, read or polled through the root and the services (reconcile, notice poll, approvals)', async () => {
    await mountP1()
    // The root built the real services and ran their reconcile: the case reaches the code it watches.
    expect(builtServices).toHaveBeenCalledTimes(1)
    expect(mockReconciles.length).toBeGreaterThan(0)
    expect(recordTypes).toContain('keyring/agent-connection')
    // No HCP port, provider, reconcile, approvals source, notice poll or revoke, and none given to the services.
    expect(hcpCalls()).toEqual({})
    expect(builtServices.mock.calls[0][5]).toBeUndefined()
    // No HCP record read or written, and the VTA's approvals never polled.
    expect(recordTypes.filter((type) => HCP_RECORD_TYPE.test(type))).toEqual([])
    expect(mockVta.approvalReads).toBe(0)
  })

  it('My Agent registers no HCP route', () => {
    expect(HCP_ROUTES).toContain(Screens.HcpConnect)
    mockStack.screens = []
    render(
      <BasicAppContext>
        <MyAgentStack />
      </BasicAppContext>
    )
    const names = mockStack.screens.map((s) => s.name)
    // The agent screens are registered (P0 on), so the stack was drawn with them.
    expect(names).toEqual(expect.arrayContaining([Screens.AiAgents, Screens.AgentDetails]))
    expect(names.filter((name) => HCP_ROUTES.includes(name) || HCP_PATTERN.test(name))).toEqual([])
  })

  it('every HCP testID in testids.json is named here', () => {
    const file = path.join(__dirname, '../../../../testids.json')
    const keys = Object.keys((JSON.parse(readFileSync(file, 'utf8')) as { keys: Record<string, unknown> }).keys)
    expect(keys.length).toBeGreaterThan(0)
    expect(keys.filter((key) => HCP_PATTERN.test(key) && !HCP_TEST_IDS.includes(key))).toEqual([])
  })
})

describe('control: with the HCP switch on, this file sees HCP', () => {
  it('the same mount builds the HCP ports, mounts them, runs the HCP reconcile and reads the HCP records', async () => {
    setHcpEnabled(true)
    expect(isHcpEnabled()).toBe(true)
    await mountP1()
    const calls = hcpCalls()
    expect(calls.hcpPorts).toBe(1)
    expect(calls.HcpPortsProvider).toBeGreaterThan(0)
    expect(calls.reconcileHcpApprovals).toBeGreaterThan(0)
    expect(calls.vtaAgentApprovalSource).toBe(1)
    expect(builtServices.mock.calls[0][5]).toBe((hcpHooks.hcpPorts as jest.Mock).mock.results[0].value)
    expect(recordTypes.filter((type) => HCP_RECORD_TYPE.test(type)).length).toBeGreaterThan(0)
  })

  it('the row check finds an HCP testID, named or not', () => {
    const drawn = [id('AgentRow'), id('HcpAgentRow'), 'hcp-notice']
    expect(hcpTestIds(drawn)).toEqual([id('HcpAgentRow'), 'hcp-notice'])
    expect(
      hcpTestIds(testIds({ props: { testID: id('AgentList') }, children: [{ props: { testID: id('HcpApprove') } }] }))
    ).toEqual([id('HcpApprove')])
  })
})
