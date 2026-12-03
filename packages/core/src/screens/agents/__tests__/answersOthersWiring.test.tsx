/**
 * Backlog 3 T3's wiring (step 7.14; canvas frames 12 to 16): what R1's containers pass to the P1 views. The hooks are
 * mocked (`ConnectedAgentsProvider`), as in `agentRoutes.test.tsx`, and the switches are the real ones, so what is
 * under test is which props each container gives and what its handlers call; the views' own words are
 * `connected-agents/__tests__/answersOthers.test.tsx`'s.
 *
 * - With `isAgentRoomsEnabled()` false, the details and the list are the tip's, whatever the P1 hooks hold, and
 *   "Answers other people" is never asked.
 * - With it on, the details get `handle`, `persona`, `actNames` and the row; turning on asks first, turning off does
 *   not; a `set` that throws is "This setting wasn't changed.". The list's line is `value && offered`.
 */
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { setAgentConnectEnabled } from '../../../modules/connected-agents/agentConnectFlag'
import { setAgentRoomsEnabled } from '../../../modules/connected-agents/agentRoomsFlag'
import AgentDetailsView from '../../../modules/connected-agents/screens/AgentDetailsView'
import { testIdWithKey } from '../../../utils/testable'
import AgentDetailsScreen from '../AgentDetailsScreen'
import AiAgentsScreen from '../AiAgentsScreen'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))

// "Belongs to"'s name (F6), as a fake each test may set; undefined (not read) unless one does.
const mockOwnerName: { current?: string } = {}
jest.mock('../../../modules/connected-agents/ownerName', () => ({ useAgentOwnerName: () => mockOwnerName.current }))
// The hooks, as fakes each test sets (`mock` names, so the factory below may read them).
const mockHooks: Record<string, jest.Mock> = {}
jest.mock('../../../modules/connected-agents/ConnectedAgentsProvider', () => {
  const names = [
    'useAgentConnections',
    'useAgentConnection',
    'useAgentActions',
    'useAnswersOthers',
    'useConnectedAgentsServices',
    'useKeepConnectedOffered',
    'useMemories',
    'useMemoryCounts',
    'useMemoryNamesFailed',
    'useRevokeDeps',
  ]
  return {
    ...Object.fromEntries(names.map((n) => [n, (...args: unknown[]) => mockHooks[n](...args)])),
    // The first-time tab asks whether this VTA lists an identity (eb, 283.x): one, so it is the setup's.
    usePersonaList: () => ({
      personas: [{ did: 'did:web:persona', name: 'P' }],
      loading: false,
      failed: false,
      refresh: jest.fn(),
    }),
  }
})
jest.mock('../../../modules/connected-agents/chat/useAgentChat', () => ({
  ...jest.requireActual('../../../modules/connected-agents/chat/useAgentChat'),
  useAgentChatService: () => undefined,
}))
// The agent screens confirm an act with the owner's confirmation on the phone (`confirmOwner`).
jest.mock('../../../modules/trust-tasks/module/ownerConfirm', () => ({
  confirmOwner: jest.fn(async () => ({ ok: true })),
}))

const id = (key: string) => testIdWithKey(key)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)
// The drawn tree as data: handlers are functions, which JSON leaves out, so two renders compare by what they draw.
const tree = (view: ReturnType<typeof show>) => JSON.stringify(view.toJSON())

const NOW = Date.parse('2026-11-29T10:00:00Z')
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
const record = (agentId: string, answersOthers: boolean, over: Record<string, unknown> = {}) => ({
  id: agentId,
  answersOthers,
  state: 'active',
  grantType: 'temporary',
  expiresAt: new Date(NOW + 3_600_000).toISOString(),
  ...over,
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

/** What `useAnswersOthers` answers in a test: its state, and a `set` the test controls. */
let answers: { value: boolean; offered: boolean; pending: boolean; set: jest.Mock }
/** The P1 fields `useAgentConnection` answers in a test. */
let p1: { persona?: string; actNames: string[] }
let records: ReturnType<typeof record>[]
let agents: ReturnType<typeof agentView>[]

beforeEach(() => {
  agents = [agentView()]
  p1 = { persona: 'Brook', actNames: ['Work', 'Brook'] }
  answers = { value: false, offered: true, pending: false, set: jest.fn(async () => 'saved') }
  records = [record('did:key:agent-1', true)]
  mockHooks.useAgentConnections = jest.fn(() => ({ agents, loading: false, refresh: jest.fn(async () => undefined) }))
  mockHooks.useAgentConnection = jest.fn((agentId: string) => ({
    agent: agents.find((a) => a.id === agentId),
    loading: false,
    refresh: jest.fn(async () => undefined),
    ...p1,
    rooms: [],
  }))
  mockHooks.useAgentActions = jest.fn(() => ({}))
  mockHooks.useAnswersOthers = jest.fn(() => answers)
  // One services object, as the provider's context gives: a new one per render would re-read on every render.
  const services = { listConnections: jest.fn(async () => records), clock: () => NOW }
  mockHooks.useConnectedAgentsServices = jest.fn(() => services)
  mockHooks.useKeepConnectedOffered = jest.fn(() => false)
  mockHooks.useMemories = jest.fn(() => ({ memories: [], loading: false, create: jest.fn() }))
  mockHooks.useMemoryCounts = jest.fn(() => [])
  mockHooks.useMemoryNamesFailed = jest.fn(() => ({ failed: false, retry: jest.fn(async () => undefined) }))
  mockHooks.useRevokeDeps = jest.fn(() => ({}))
})

const roomsOn = () => {
  setAgentConnectEnabled(true)
  setAgentRoomsEnabled(true)
}
afterEach(() => {
  setAgentRoomsEnabled(false)
  setAgentConnectEnabled(false)
})

const details = () =>
  show(<AgentDetailsScreen {...screenProps({ agentId: 'did:key:agent-1', name: 'Notes helper' })} />)
const list = () => show(<AiAgentsScreen {...screenProps()} />)
const flip = (view: ReturnType<typeof show>, on: boolean) =>
  fireEvent(view.getByTestId(id('AnswersOthersSwitch')), 'valueChange', on)

describe('the containers with the rooms switch off', () => {
  // The tip's render: the hooks as they answer with the switch off (no persona, no act names), drawn by the same
  // container. The P1 hooks below hold everything, so only the container's gate can keep the two renders equal.
  const tip = () => {
    const held = p1
    p1 = { actNames: [] }
    const drawn = { details: tree(details()), list: tree(list()) }
    p1 = held
    return drawn
  }

  // control: passing the P1 props unconditionally (`const rooms = true` in AgentDetailsScreen and AiAgentsScreen)
  // fails this test: MentionInRooms, the row, the every-room lines and the list line appear, and the trees differ.
  it.each([
    ['both switches off', () => undefined],
    ['agent connect on, rooms off', () => setAgentConnectEnabled(true)],
    ['rooms on, agent connect off', () => setAgentRoomsEnabled(true)],
  ])('with %s, the details and the list are the tip’s, and Answers other people is never asked', async (_, set) => {
    set()
    const expected = tip()
    const shown = details()
    expect(shown.queryByText('ConnectedAgents.MentionInRooms')).toBeNull()
    expect(shown.queryByTestId(id('AnswersOthers'))).toBeNull()
    expect(shown.queryByText('ConnectedAgents.CanUseInEveryRoom')).toBeNull()
    expect(shown.queryByText('ConnectedAgents.CanUseEveryRoomAs')).toBeNull()
    expect(shown.getByText('ConnectedAgents.CanUseMemory')).toBeTruthy()
    const props = shown.UNSAFE_getByType(AgentDetailsView).props
    for (const key of ['handle', 'persona', 'actNames', 'answersOthers']) expect(key in props).toBe(false)
    const listed = list()
    await act(async () => undefined)
    expect(listed.queryByTestId(id('AgentRowAnswersOthers'))).toBeNull()
    expect({ details: tree(shown), list: tree(listed) }).toEqual(expected)
    expect(mockHooks.useAnswersOthers).not.toHaveBeenCalled()
    expect(mockHooks.useConnectedAgentsServices).not.toHaveBeenCalled()
  })
})

describe('AgentDetailsScreen with the rooms switch on', () => {
  beforeEach(roomsOn)

  it('passes the handle, the persona, the act names and the row: MentionInRooms, the row and the every-room lines', () => {
    const view = details()
    expect(view.getByText('ConnectedAgents.MentionInRooms')).toBeTruthy()
    expect(view.getByTestId(id('AnswersOthers'))).toBeTruthy()
    expect(view.getByText('ConnectedAgents.CanUseInEveryRoom')).toBeTruthy()
    expect(view.getAllByText('ConnectedAgents.CanUseEveryRoomAs')).toHaveLength(1)
    expect(view.queryByText('ConnectedAgents.CanUseMemory')).toBeNull()
    const props = view.UNSAFE_getByType(AgentDetailsView).props
    expect(props).toMatchObject({
      handle: 'notes-helper',
      persona: 'Brook',
      actNames: ['Work', 'Brook'],
      answersOthers: { name: 'Notes helper', value: false, offered: true, pending: false, notSaved: false },
    })
    expect(mockHooks.useAnswersOthers).toHaveBeenCalledWith('did:key:agent-1')
  })

  it('with no persona (no room yet), the no-room line and never "every room"', () => {
    p1 = { actNames: ['Work'] }
    const view = details()
    expect(view.getByText('ConnectedAgents.CanUseMemory')).toBeTruthy()
    expect(view.queryByText('ConnectedAgents.CanUseEveryRoomAs')).toBeNull()
  })

  it('turning on opens the confirmation; Keep it off closes it and sends nothing; only its Turn on calls set(true)', async () => {
    const view = details()
    flip(view, true)
    expect(view.getByTestId(id('AnswersOnConfirm'))).toBeTruthy()
    expect(answers.set).not.toHaveBeenCalled()
    fireEvent.press(view.getByTestId(id('AnswersOnKeepOff')))
    expect(view.queryByTestId(id('AnswersOnConfirm'))).toBeNull()
    expect(answers.set).not.toHaveBeenCalled()

    flip(view, true)
    fireEvent.press(view.getByTestId(id('AnswersOnTurnOn')))
    await waitFor(() => expect(view.queryByTestId(id('AnswersOnConfirm'))).toBeNull())
    expect(answers.set).toHaveBeenCalledTimes(1)
    expect(answers.set).toHaveBeenCalledWith(true)
    expect(view.queryByTestId(id('AnswersOthersNotSaved'))).toBeNull()
  })

  it('turning off calls set(false) at once, with no confirmation', async () => {
    answers.value = true
    const view = details()
    flip(view, false)
    expect(view.queryByTestId(id('AnswersOnConfirm'))).toBeNull()
    await waitFor(() => expect(answers.set).toHaveBeenCalledWith(false))
    expect(answers.set).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a set(true) that throws', true, () => Promise.reject(new Error('store'))],
    ['a set(true) that answers notSaved', true, async () => 'notSaved'],
    ['a set(false) that throws', false, () => Promise.reject(new Error('store'))],
  ])(
    '%s shows "This setting wasn\'t changed." with the switch at its old value, until the next change',
    async (_, on, fail) => {
      answers.value = !on
      answers.set.mockImplementationOnce(fail)
      const view = details()
      flip(view, on)
      if (on) fireEvent.press(view.getByTestId(id('AnswersOnTurnOn')))
      await waitFor(() => expect(view.getByTestId(id('AnswersOthersNotSaved'))).toBeTruthy())
      expect(view.queryByTestId(id('AnswersOnConfirm'))).toBeNull()
      expect(view.getByTestId(id('AnswersOthersSwitch')).props.value).toBe(!on)

      // The next change clears it as its set starts, and a saved change leaves it cleared.
      let answer: (result: 'saved') => void = () => undefined
      answers.set.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
      flip(view, on)
      if (on) fireEvent.press(view.getByTestId(id('AnswersOnTurnOn')))
      await waitFor(() => expect(view.queryByTestId(id('AnswersOthersNotSaved'))).toBeNull())
      await act(async () => answer('saved'))
      expect(view.queryByTestId(id('AnswersOthersNotSaved'))).toBeNull()
    }
  )

  it('an earlier change that fails after a later one saved shows no "wasn\'t changed" line', async () => {
    answers.value = true
    let failFirst: (e: Error) => void = () => undefined
    answers.set
      .mockImplementationOnce(() => new Promise((_, reject) => (failFirst = reject)))
      .mockImplementationOnce(async () => 'saved')
    const view = details()
    flip(view, false)
    flip(view, false)
    await act(async () => failFirst(new Error('late')))
    // control: drop the `mine === latest.current` check in AnswersOthersWiring, and the line shows.
    expect(view.queryByTestId(id('AnswersOthersNotSaved'))).toBeNull()
    expect(answers.set).toHaveBeenCalledTimes(2)
  })

  it('offered: false (a repair; its caller is fb\'s hook-check value OTHERS_HOOK_CHECK_PASSED in useAnswersOthers) reaches the row: "Off", no switch', () => {
    answers = { ...answers, value: true, offered: false }
    const view = details()
    expect(view.getByTestId(id('AnswersOthers'))).toBeTruthy()
    expect(view.queryByTestId(id('AnswersOthersSwitch'))).toBeNull()
    expect(view.getByTestId(id('AnswersOthersValue'))).toHaveTextContent('ConnectedAgents.AnswersOff')
  })

  it('pending from the hook reaches the row', () => {
    answers = { ...answers, pending: true }
    expect(details().getByTestId(id('AnswersOthersPending'))).toBeTruthy()
  })
})

describe('AiAgentsScreen with the rooms switch on', () => {
  beforeEach(roomsOn)

  it('the line is On only when the record says On and it is offered (a repair: an expired record, offered false by answersOthersOffered, reads Off)', async () => {
    agents = [
      agentView(),
      agentView({ id: 'did:key:agent-2', name: 'Calendar' }),
      agentView({ id: 'did:key:agent-3', name: 'Old one', status: 'expired', expiresAt: NOW - 1 }),
    ]
    records = [
      record('did:key:agent-1', true),
      record('did:key:agent-2', false),
      record('did:key:agent-3', true, { expiresAt: new Date(NOW - 1).toISOString() }),
    ]
    const view = list()
    await waitFor(() => expect(view.getAllByTestId(id('AgentRowAnswersOthers'))).toHaveLength(3))
    const lines = view.getAllByTestId(id('AgentRowAnswersOthers'))
    expect(lines[0]).toHaveTextContent('ConnectedAgents.AnswersOthersOnLine')
    expect(lines[1]).toHaveTextContent('ConnectedAgents.AnswersOthersOffLine')
    expect(lines[2]).toHaveTextContent('ConnectedAgents.AnswersOthersOffLine')
  })

  it('an agent with no record here, or a read that fails, draws no line (never a guessed Off)', async () => {
    records = []
    const view = list()
    await act(async () => undefined)
    expect(mockHooks.useConnectedAgentsServices().listConnections).toHaveBeenCalled()
    expect(view.queryByTestId(id('AgentRowAnswersOthers'))).toBeNull()

    const broken = {
      listConnections: jest.fn(async () => {
        throw new Error('store')
      }),
      clock: () => NOW,
    }
    mockHooks.useConnectedAgentsServices = jest.fn(() => broken)
    const failed = list()
    await act(async () => undefined)
    expect(broken.listConnections).toHaveBeenCalled()
    expect(failed.queryByTestId(id('AgentRowAnswersOthers'))).toBeNull()
  })
})

afterAll(() => {
  setAgentRoomsEnabled(false)
  setAgentConnectEnabled(false)
})
