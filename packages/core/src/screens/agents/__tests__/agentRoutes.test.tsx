/**
 * Backlog 2 R1: the agent-connect routes, their containers, and the Contacts row (agent-connect plan §3.14, §3.15,
 * §6, §7.7, §7.10). The hooks are mocked (`ConnectedAgentsProvider`), so what is under test is what each container
 * draws from them and what it calls; the views' own words are their suites'.
 *
 * - With the developer switch off, My Agent registers none of the agent screens and Contacts shows no agent row.
 * - With it on, each container draws its view; AgentDetails' Revoke calls `revokeAgentConnection(deps, id)` and shows
 *   each outcome; ConnectAgent draws each pairing phase's view.
 */
import { useNavigation } from '@react-navigation/native'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'
import { Alert, Platform } from 'react-native'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { requestBiometricConfirmationUI } from '../../../contexts/biometric-confirmation'
import { setAgentConnectEnabled } from '../../../modules/connected-agents/agentConnectFlag'
import { setAgentRoomsEnabled } from '../../../modules/connected-agents/agentRoomsFlag'
import { revokeAgentConnection } from '../../../modules/connected-agents/revoke'
import { confirmOwner } from '../../../modules/trust-tasks/module/ownerConfirm'
import ListContacts from '../../../modules/vrc/screens/ListContacts'
import MyAgentStack from '../../../navigators/MyAgentStack'
import { Screens, Stacks } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import AgentDetailsScreen from '../AgentDetailsScreen'
import AgentMemoriesScreen from '../AgentMemoriesScreen'
import AiAgentsScreen from '../AiAgentsScreen'
import ConnectAgentScreen from '../ConnectAgentScreen'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))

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
    'useMemoryCounts',
    'usePersonas',
    'usePersonaList',
    'useKeepConnectedOffered',
    'useAnswersOthers',
    'useRevokeDeps',
    'useDeleteMemory',
  ]
  return Object.fromEntries(names.map((n) => [n, (...args: unknown[]) => mockHooks[n](...args)]))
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

const navigation = () => ({
  navigate: jest.fn(),
  replace: jest.fn(),
  goBack: jest.fn(),
  addListener: jest.fn(() => () => undefined),
})
type Nav = ReturnType<typeof navigation>
// A screen's navigation and route, as far as the containers use them.
const screenProps = (nav: Nav, params?: object) =>
  ({ navigation: nav, route: { key: 'r', name: 'r', params } }) as unknown as { navigation: never; route: never }

let agentActions: ReturnType<typeof actions>

beforeEach(() => {
  mockChatService = undefined
  agentActions = actions()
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
  mockHooks.useMemoryCounts = jest.fn(() => [])
  mockHooks.usePersonas = jest.fn(() => [{ did: 'did:web:brook', name: 'Brook' }])
  mockHooks.usePersonaList = jest.fn(() => ({
    personas: [{ did: 'did:web:brook', name: 'Brook' }],
    loading: false,
    failed: false,
    refresh: jest.fn(async () => undefined),
  }))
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

  it('// control: a list read and empty says "No agents connected yet."', () => {
    mockHooks.useAgentConnections = jest.fn(() => ({ agents: [], loading: false, read: true, refresh: jest.fn() }))
    const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
    expect(view.getByTestId(id('AgentListNone'))).toBeTruthy()
    expect(view.getByText('ConnectedAgents.NoAgentsYet')).toBeTruthy()
  })

  it('shows the loading state while the first listing is read', () => {
    mockHooks.useAgentConnections = jest.fn(() => ({ agents: [], loading: true, refresh: jest.fn() }))
    const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
    expect(view.getByTestId(id('AgentListLoading'))).toBeTruthy()
  })

  it("Revoke on a row opens the details' Revoke sheet, whose Revoke is the routed call", async () => {
    ;(revokeAgentConnection as jest.Mock).mockResolvedValue({ kind: 'revoked' })
    const view = show(<AiAgentsScreen {...screenProps(navigation())} />)
    fireEvent.press(view.getByTestId(id('AgentRowRevoke')))
    fireEvent.press(view.getByTestId(id('RevokeAgentConfirm')))
    await waitFor(() => expect(revokeAgentConnection).toHaveBeenCalledWith(DEPS, 'did:key:agent-1'))
    await waitFor(() => expect(view.queryByTestId(id('RevokeAgentSheet'))).toBeNull())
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
    fireEvent.press(view.getByTestId(id('AgentRowRemove')))
    expect(agentActions.remove).toHaveBeenCalledWith('did:key:agent-1')
  })
})

describe('AgentDetailsScreen', () => {
  const details = (nav = navigation()) =>
    show(<AgentDetailsScreen {...screenProps(nav, { agentId: 'did:key:agent-1', name: 'Notes helper' })} />)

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

  it("Extend asks through Approve and the owner's confirmation before actions.extend", async () => {
    const view = details()
    fireEvent.press(view.getByTestId(id('AgentDetailsExtend')))
    expect(view.getByTestId(id('ConnectApprove'))).toBeTruthy()
    expect(agentActions.extend).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.press(view.getByTestId(id('ConnectApproveButton')))
    })
    await waitFor(() => expect(agentActions.extend).toHaveBeenCalledWith('did:key:agent-1'))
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
    // Open My VTA goes through the root navigation (useOpenMyVta), where the Settings stack is mounted.
    const root = useNavigation()
    ;(root.navigate as jest.Mock).mockClear()
    fireEvent.press(view.getByTestId(id('AgentOpenMyVta')))
    expect(root.navigate).toHaveBeenCalledWith(Stacks.SettingStack, { screen: Screens.MyVta })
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

  it('// control: with a persona, the form is drawn, with no prerequisite view', () => {
    pairingIn({ phase: 'idle' })
    const view = connect()
    expect(view.getByTestId(id('ConnectAgentContinue'))).toBeTruthy()
    expect(view.queryByTestId(id('AgentNoPersona'))).toBeNull()
  })

  it('confirmed draws Connected, and See details opens the new agent', () => {
    pairingIn({
      phase: 'confirmed',
      agent: { name: 'Notes helper', agentDid: 'did:key:agent-1', expiresAt: new Date(NOW + 3_600_000).toISOString() },
    })
    const nav = navigation()
    const view = connect(nav)
    expect(view.getByTestId(id('ConnectConnected'))).toBeTruthy()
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
  const stack = () => {
    mockStack.screens = []
    show(<MyAgentStack />)
    return mockStack.screens
  }
  afterEach(() => setAgentConnectEnabled(false))

  it('control: with the switch off, none of them is registered, and the stack is as it was', () => {
    setAgentConnectEnabled(false)
    const names = stack().map((s) => s.name)
    expect(names).toContain(Screens.MyAgent)
    for (const name of [...AGENT_SCREENS, Screens.HcpConnect]) expect(names).not.toContain(name)
  })

  it('with it on, the four are registered first (R2: the tab opens on them), each inside the root', () => {
    setAgentConnectEnabled(true)
    const screens = stack()
    const names = screens.map((s) => s.name)
    expect(names.slice(0, 4)).toEqual(AGENT_SCREENS)
    // HcpConnect's view (#1109) is not on this base, so it is not registered: see the PR.
    expect(names).not.toContain(Screens.HcpConnect)
    const details = screens.find((s) => s.name === Screens.AgentDetails)
    const options = details?.options as (a: { route: { params: { name: string } } }) => { title: string }
    expect(options({ route: { params: { name: 'Notes helper' } } }).title).toBe('Notes helper')
    const component = details?.component as React.FC
    expect(component.displayName).toBe('InConnectedAgentsRoot(AgentDetailsScreen)')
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

  it('with it on, the agents are among the people by name, and one opens its details in My Agent', () => {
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
    run: () => Promise<{ sent: jest.Mock }>
  }[] = [
    {
      act: 'Approve',
      reason: 'ConnectedAgents.ApproveTitle',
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
        return { sent: approve }
      },
    },
    {
      act: 'Extend',
      reason: 'ConnectedAgents.ApproveTitle',
      run: async () => {
        const view = detailsScreen()
        await press(view, 'AgentDetailsExtend')
        await press(view, 'ConnectApproveButton')
        return { sent: agentActions.extend }
      },
    },
    {
      act: 'Keep it connected',
      reason: 'ConnectedAgents.KeepConnectedTitle',
      run: async () => {
        mockHooks.useKeepConnectedOffered = jest.fn(() => true)
        const view = detailsScreen()
        await press(view, 'AgentDetailsKeepConnected')
        await press(view, 'KeepConnectedSheetConfirm')
        return { sent: agentActions.keepConnected }
      },
    },
    {
      act: 'widening its memories',
      reason: 'ConnectedAgents.ChangeMemories',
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
        return { sent: agentActions.widen }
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

  it.each(ACTS)('$act runs once the phone confirmed, asked once with its own words', async ({ run, reason }) => {
    const { sent } = await run()
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1))
    expect(ask().mock.calls).toEqual([[reason]])
    expect(alert).not.toHaveBeenCalled()
    // The app's older sheet is not what confirms these acts: it is never asked.
    expect(requestBiometricConfirmationUI).not.toHaveBeenCalled()
  })

  it.each(ACTS)('CONTROL: $act cancelled on the phone sends nothing and says nothing', async ({ run }) => {
    ask().mockResolvedValue({ ok: false, reason: 'cancelled' })
    const { sent } = await run()
    expect(ask()).toHaveBeenCalledTimes(1)
    expect(sent).not.toHaveBeenCalled()
    expect(alert).not.toHaveBeenCalled()
    expect(requestBiometricConfirmationUI).not.toHaveBeenCalled()
  })

  it.each(ACTS)('CONTROL: $act with a failed check sends nothing and says so', async ({ run }) => {
    ask().mockResolvedValue({ ok: false, reason: 'failed' })
    const { sent } = await run()
    expect(sent).not.toHaveBeenCalled()
    expect(alert.mock.calls).toEqual([['CreateAgent.NotConfirmed']])
    expect(requestBiometricConfirmationUI).not.toHaveBeenCalled()
  })

  it.each(ACTS)(
    'CONTROL: $act on a phone with no screen lock sends nothing and says how to set one',
    async ({ run }) => {
      ask().mockResolvedValue({ ok: false, reason: 'unavailable' })
      const { sent } = await run()
      expect(sent).not.toHaveBeenCalled()
      expect(alert.mock.calls).toEqual([
        [Platform.OS === 'ios' ? 'CreateAgent.NeedsScreenLockIos' : 'CreateAgent.NeedsScreenLockAndroid'],
      ])
      expect(requestBiometricConfirmationUI).not.toHaveBeenCalled()
    }
  )

  it.each(ACTS)('CONTROL: $act when the check throws sends nothing and says it was not confirmed', async ({ run }) => {
    ask().mockRejectedValue(new Error('keychain'))
    const { sent } = await run()
    expect(sent).not.toHaveBeenCalled()
    expect(alert.mock.calls).toEqual([['CreateAgent.NotConfirmed']])
  })

  // Only a literal `ok: true` passes: an answer that is merely truthy, or has no `ok`, is not a confirmation.
  it.each(ACTS)('CONTROL: $act with an answer that is not ok: true sends nothing', async ({ run }) => {
    for (const answer of [{ ok: 'true' }, { status: 'confirmed' }, undefined, true]) {
      ask().mockReset().mockResolvedValue(answer)
      alert.mockClear()
      const { sent } = await run()
      expect(sent).not.toHaveBeenCalled()
      expect(alert.mock.calls).toEqual([['CreateAgent.NotConfirmed']])
    }
  })
})

afterAll(() => setAgentConnectEnabled(false))
