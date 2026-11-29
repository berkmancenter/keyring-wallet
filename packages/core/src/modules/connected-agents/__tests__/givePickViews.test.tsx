/**
 * Step 7.23's way in and first choices, as views (the 7.23 brief, U23-a; canvas frames 41 to 43): "Give to an agent"
 * on a community card's details (ruling 1's interim (a)), "Give "<credential>" to an agent" with the agent and the
 * memory, "Add a credential" from the agent's details, and that row on the details. Each is drawn from the seam's
 * result types with fakes (the hooks are K23-e's) and only with the P1 switch on (ruling 9's interim).
 */
import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { membershipCard } from '../../../../__tests__/helpers/cardVault'
import { testIdWithKey } from '../../../utils/testable'
import { resetCardVaultCache } from '../../trust-tasks/module/vtiCardVault'
import { CommunityCardDetails } from '../../trust-tasks/screens/CommunityCardDetails'
import CommunityPassDetails from '../../trust-tasks/screens/CommunityPassDetails'
import { setAgentConnectEnabled } from '../agentConnectFlag'
import { setAgentRoomsEnabled } from '../agentRoomsFlag'
import AddCredentialView, { GivableCredentialItem } from '../screens/AddCredentialView'
import AgentDetailsView, { AgentDetailsViewProps } from '../screens/AgentDetailsView'
import GiveCredentialPickView, { GiveTarget, GiveToAgentRow } from '../screens/GiveCredentialPickView'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
jest.mock('../../trust-tasks/module/useCommunityBrand', () => ({
  useCommunityBrand: () => ({
    known: true,
    value: { color: '#265373', pattern: 'waves', monogram: 'KT', fromAccent: false },
  }),
}))

const id = (key: string) => testIdWithKey(key)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)
const switches = (on: boolean) => {
  setAgentConnectEnabled(on)
  setAgentRoomsEnabled(on)
}

const EDU = { id: 'keyring-memory-aaaa', name: 'Education' }
const HEALTH = { id: 'keyring-memory-bbbb', name: 'Healthcare' }
const NOTES: GiveTarget = { id: 'did:key:z6MkNotes', name: 'Notes helper', memories: [EDU, HEALTH], pickable: true }
const INBOX: GiveTarget = { id: 'did:key:z6MkInbox', name: 'Inbox triage', memories: [HEALTH], pickable: true }
const TRAVEL: GiveTarget = { id: 'did:key:z6MkTravel', name: 'Travel agent', memories: [], pickable: false }

const rowNamed = (tree: ReturnType<typeof show>, testId: string, name: string) =>
  tree.getAllByTestId(id(testId)).find((r) => String(r.props.accessibilityLabel).startsWith(name))!

beforeEach(() => switches(true))
afterEach(() => switches(false))

describe('GiveToAgentRow (frame 41)', () => {
  it('is drawn for a givable credential and opens the pick', () => {
    const onPress = jest.fn()
    const tree = show(<GiveToAgentRow givable={{ givable: true }} onPress={onPress} />)
    expect(tree.getByText('ConnectedAgents.GiveToAnAgent')).toBeTruthy()
    fireEvent.press(tree.getByTestId(id('GiveToAnAgent')))
    expect(onPress).toHaveBeenCalledTimes(1)
  })

  it('is absent when the seam says it is not givable, whatever the reason', () => {
    for (const reason of ['notInVault', 'format', 'notPresentable', 'subject'] as const) {
      const tree = show(<GiveToAgentRow givable={{ givable: false, reason }} onPress={jest.fn()} />)
      expect([reason, tree.queryByTestId(id('GiveToAnAgent'))]).toEqual([reason, null])
    }
  })

  it.each([
    ['both switches off', false, false],
    ['agent connect on and the rooms switch off', true, false],
    ['the rooms switch on and agent connect off', false, true],
  ])('is absent with %s, even for a givable credential (control: the first test, both on)', (_, connect, rooms) => {
    setAgentConnectEnabled(connect)
    setAgentRoomsEnabled(rooms)
    const tree = show(<GiveToAgentRow givable={{ givable: true }} onPress={jest.fn()} />)
    expect(tree.queryByTestId(id('GiveToAnAgent'))).toBeNull()
  })
})

describe('the row on the community card screens (ruling 1 interim (a))', () => {
  beforeEach(() => resetCardVaultCache())
  const pass = (giveToAgent?: React.ComponentProps<typeof CommunityPassDetails>['giveToAgent']) =>
    show(<CommunityPassDetails card={membershipCard} onOpenCommunity={jest.fn()} giveToAgent={giveToAgent} />)
  const card = (giveToAgent?: React.ComponentProps<typeof CommunityCardDetails>['giveToAgent']) =>
    show(<CommunityCardDetails card={membershipCard} onOpenCommunity={jest.fn()} giveToAgent={giveToAgent} />)

  it('the pass details draw it when the card is givable, and press through', () => {
    const onPress = jest.fn()
    const tree = pass({ givable: { givable: true }, onPress })
    fireEvent.press(tree.getByTestId(id('GiveToAnAgent')))
    expect(onPress).toHaveBeenCalledTimes(1)
    // The card's own way to its community is still there.
    expect(tree.getByTestId(id('CommunityCardOpenCommunity'))).toBeTruthy()
  })

  it('neither screen draws it when not givable, when not given, or with the switch off (control: the test above)', () => {
    expect(
      pass({ givable: { givable: false, reason: 'notInVault' }, onPress: jest.fn() }).queryByTestId(id('GiveToAnAgent'))
    ).toBeNull()
    expect(pass().queryByTestId(id('GiveToAnAgent'))).toBeNull()
    expect(card().queryByTestId(id('GiveToAnAgent'))).toBeNull()
    expect(card({ givable: { givable: false }, onPress: jest.fn() }).queryByTestId(id('GiveToAnAgent'))).toBeNull()
    switches(false)
    expect(pass({ givable: { givable: true }, onPress: jest.fn() }).queryByTestId(id('GiveToAnAgent'))).toBeNull()
    expect(card({ givable: { givable: true }, onPress: jest.fn() }).queryByTestId(id('GiveToAnAgent'))).toBeNull()
  })

  it('control: the card details draw it too when givable', () => {
    expect(card({ givable: { givable: true }, onPress: jest.fn() }).getByTestId(id('GiveToAnAgent'))).toBeTruthy()
  })
})

describe('GiveCredentialPickView (frame 42)', () => {
  const pick = (agents: GiveTarget[], over: Partial<React.ComponentProps<typeof GiveCredentialPickView>> = {}) => {
    const onNext = jest.fn()
    const tree = show(<GiveCredentialPickView credentialName="Degree" agents={agents} onNext={onNext} {...over} />)
    return { tree, onNext }
  }
  const nextOn = (tree: ReturnType<typeof show>) =>
    !tree.getByTestId(id('GivePickNext')).props.accessibilityState?.disabled

  it('draws the title, the agents, and no memory until an agent is chosen', () => {
    const { tree } = pick([NOTES, INBOX, TRAVEL])
    // The id the switch-off test looks for, present here so that test can fail.
    expect(tree.getByTestId(id('GiveCredentialPick'))).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.GivePickTitle')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.GivePickAgent')).toBeTruthy()
    expect(tree.getAllByTestId(id('GivePickAgentRow'))).toHaveLength(3)
    expect(tree.queryByText('ConnectedAgents.KeepItIn')).toBeNull()
    expect(nextOn(tree)).toBe(false)
  })

  it('an agent with no memory is drawn with its line and cannot be picked', () => {
    // Two agents that can be picked, so neither starts chosen and "Keep it in" waits on a pick.
    const { tree } = pick([NOTES, INBOX, TRAVEL])
    const travel = rowNamed(tree, 'GivePickAgentRow', 'Travel agent')
    expect(travel.props.accessibilityState).toEqual({ checked: false, disabled: true })
    expect(tree.getByText('ConnectedAgents.AgentHasNoMemory')).toBeTruthy()
    fireEvent.press(travel)
    expect(rowNamed(tree, 'GivePickAgentRow', 'Travel agent').props.accessibilityState.checked).toBe(false)
    expect(tree.queryByText('ConnectedAgents.KeepItIn')).toBeNull()
  })

  it('control: an agent with a memory can be picked, and its memories are offered with the helper', () => {
    const { tree } = pick([NOTES, TRAVEL])
    fireEvent.press(rowNamed(tree, 'GivePickAgentRow', 'Notes helper'))
    expect(rowNamed(tree, 'GivePickAgentRow', 'Notes helper').props.accessibilityState.checked).toBe(true)
    expect(tree.getByText('ConnectedAgents.KeepItIn')).toBeTruthy()
    expect(tree.getAllByTestId(id('GivePickMemoryRow')).map((r) => r.props.accessibilityLabel)).toEqual([
      'Education',
      'Healthcare',
    ])
    expect(tree.getByText('ConnectedAgents.CanUseOnlyMemories')).toBeTruthy()
  })

  it('"Next" stays off until a memory is chosen, then names the agent and the memory', () => {
    const { tree, onNext } = pick([NOTES, INBOX])
    fireEvent.press(rowNamed(tree, 'GivePickAgentRow', 'Notes helper'))
    expect(nextOn(tree)).toBe(false)
    fireEvent.press(tree.getByTestId(id('GivePickNext')))
    expect(onNext).not.toHaveBeenCalled()
    fireEvent.press(rowNamed(tree, 'GivePickMemoryRow', 'Healthcare'))
    expect(nextOn(tree)).toBe(true)
    fireEvent.press(tree.getByTestId(id('GivePickNext')))
    expect(onNext).toHaveBeenCalledWith({ agentId: NOTES.id, memoryId: HEALTH.id })
  })

  it('changing the agent drops a memory the new one does not have', () => {
    const { tree, onNext } = pick([NOTES, INBOX])
    fireEvent.press(rowNamed(tree, 'GivePickAgentRow', 'Notes helper'))
    fireEvent.press(rowNamed(tree, 'GivePickMemoryRow', 'Education'))
    fireEvent.press(rowNamed(tree, 'GivePickAgentRow', 'Inbox triage'))
    // Inbox triage has one memory, so it is chosen; Education is not carried over.
    fireEvent.press(tree.getByTestId(id('GivePickNext')))
    expect(onNext).toHaveBeenCalledWith({ agentId: INBOX.id, memoryId: HEALTH.id })
  })

  it('comes in with the agent chosen from "Add a credential", and a lone memory chosen', () => {
    const { tree, onNext } = pick([NOTES, INBOX], { agentId: INBOX.id })
    expect(rowNamed(tree, 'GivePickAgentRow', 'Inbox triage').props.accessibilityState.checked).toBe(true)
    fireEvent.press(tree.getByTestId(id('GivePickNext')))
    expect(onNext).toHaveBeenCalledWith({ agentId: INBOX.id, memoryId: HEALTH.id })
  })

  it('never takes an agent that cannot be picked as already chosen, nor another in its place', () => {
    const { tree } = pick([NOTES, TRAVEL], { agentId: TRAVEL.id })
    expect(rowNamed(tree, 'GivePickAgentRow', 'Travel agent').props.accessibilityState.checked).toBe(false)
    // Notes helper is the only one that can be picked, and still is not chosen for the owner: they opened Travel agent.
    expect(rowNamed(tree, 'GivePickAgentRow', 'Notes helper').props.accessibilityState.checked).toBe(false)
    expect(nextOn(tree)).toBe(false)
    // Control: with no agent named, the one that can be picked is chosen.
    expect(
      rowNamed(pick([NOTES, TRAVEL]).tree, 'GivePickAgentRow', 'Notes helper').props.accessibilityState.checked
    ).toBe(true)
  })

  it('takes the defaults from a list that arrives after the first draw (the hook still reading)', () => {
    const onNext = jest.fn()
    const tree = show(<GiveCredentialPickView credentialName="Degree" agents={[]} agentId={INBOX.id} onNext={onNext} />)
    expect(nextOn(tree)).toBe(false)
    tree.rerender(
      <BasicAppContext>
        <GiveCredentialPickView credentialName="Degree" agents={[NOTES, INBOX]} agentId={INBOX.id} onNext={onNext} />
      </BasicAppContext>
    )
    fireEvent.press(tree.getByTestId(id('GivePickNext')))
    expect(onNext).toHaveBeenCalledWith({ agentId: INBOX.id, memoryId: HEALTH.id })
  })

  it('draws nothing with the switch off (control: every test above, with it on)', () => {
    switches(false)
    expect(pick([NOTES]).tree.queryByTestId(id('GiveCredentialPick'))).toBeNull()
  })
})

describe('AddCredentialView (frame 43)', () => {
  const DEGREE: GivableCredentialItem = { id: 'urn:uuid:degree', name: 'Degree', issuer: 'Example College' }
  const STUDENT: GivableCredentialItem = { id: 'urn:uuid:student', name: 'Student card', issuer: 'Example College' }
  const add = (credentials: GivableCredentialItem[]) => {
    const onNext = jest.fn()
    return {
      onNext,
      tree: show(<AddCredentialView agentName="Notes helper" credentials={credentials} onNext={onNext} />),
    }
  }

  it('lists each credential with its issuer, and "Next" names the one picked', () => {
    const { tree, onNext } = add([DEGREE, STUDENT])
    expect(tree.getByTestId(id('AddCredential'))).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.AddACredential')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.PickCredentialFor')).toBeTruthy()
    expect(tree.getAllByTestId(id('AddCredentialRow')).map((r) => r.props.accessibilityLabel)).toEqual([
      'Degree. Example College',
      'Student card. Example College',
    ])
    fireEvent.press(tree.getByTestId(id('AddCredentialNext')))
    expect(onNext).not.toHaveBeenCalled()
    fireEvent.press(rowNamed(tree, 'AddCredentialRow', 'Student card'))
    fireEvent.press(tree.getByTestId(id('AddCredentialNext')))
    expect(onNext).toHaveBeenCalledWith(STUDENT.id)
  })

  it('with none, says so and offers no "Next" (control: the test above)', () => {
    const { tree } = add([])
    expect(tree.getByText('ConnectedAgents.NoCredentialsToGive')).toBeTruthy()
    expect(tree.queryByTestId(id('AddCredentialNext'))).toBeNull()
    expect(tree.queryByText('ConnectedAgents.PickCredentialFor')).toBeNull()
  })

  it('draws nothing with the switch off', () => {
    switches(false)
    expect(add([DEGREE]).tree.queryByTestId(id('AddCredential'))).toBeNull()
  })
})

describe('"Add a credential" on the agent details', () => {
  const AGENT: AgentDetailsViewProps['agent'] = {
    id: NOTES.id,
    name: 'Notes helper',
    status: 'connectedUntil',
    until: '14:30',
    temporary: true,
    keyChanged: false,
    ownerName: 'Ada',
    memories: [EDU],
    pending: [],
  }
  const details = (over: Partial<AgentDetailsViewProps> = {}) => {
    const props: AgentDetailsViewProps = {
      agent: AGENT,
      counts: { [EDU.id]: { count: 3, failed: false } },
      warnAbove: 1000,
      onChangeMemories: jest.fn(),
      onRestore: jest.fn(),
      onRetryPending: jest.fn(),
      onExtend: jest.fn(),
      onRemove: jest.fn(),
      onConnectAgain: jest.fn(),
      ...over,
    }
    return show(<AgentDetailsView {...props} />)
  }

  it('is drawn after "Change memories" and opens "Add a credential"', () => {
    const onAddCredential = jest.fn()
    const tree = details({ onAddCredential })
    const rows = tree.getAllByRole('button').map((b) => b.props.testID)
    const change = rows.indexOf(id('AgentDetailsChangeMemories'))
    expect(change).toBeGreaterThanOrEqual(0)
    expect(rows.indexOf(id('AgentDetailsAddCredential'))).toBe(change + 1)
    fireEvent.press(tree.getByTestId(id('AgentDetailsAddCredential')))
    expect(onAddCredential).toHaveBeenCalledTimes(1)
  })

  it('is absent with the switch off, without its handler, and for an expired or revoked agent (control: above)', () => {
    expect(details().queryByTestId(id('AgentDetailsAddCredential'))).toBeNull()
    for (const status of ['expired', 'revoked', 'notFinished', 'revokeNotConfirmed'] as const) {
      const tree = details({ onAddCredential: jest.fn(), agent: { ...AGENT, status } })
      expect([status, tree.queryByTestId(id('AgentDetailsAddCredential'))]).toEqual([status, null])
    }
    // Control: every status of an active record draws it.
    for (const status of ['connected', 'connectedUntil', 'unreachable'] as const) {
      const tree = details({ onAddCredential: jest.fn(), agent: { ...AGENT, status } })
      expect([status, tree.queryByTestId(id('AgentDetailsAddCredential')) !== null]).toEqual([status, true])
    }
    switches(false)
    expect(details({ onAddCredential: jest.fn() }).queryByTestId(id('AgentDetailsAddCredential'))).toBeNull()
  })
})
