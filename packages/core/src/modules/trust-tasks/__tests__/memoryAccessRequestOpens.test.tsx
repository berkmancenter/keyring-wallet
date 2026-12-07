/**
 * A memory-access request in Requests opens the memory-access approval screen (`HcpConnect`), with the connect link
 * that screen finds the request by. Another request keeps its request card, and so does a memory-access request where
 * the stack has no memory-access approval screen (memory access off).
 */
import { useNavigation } from '@react-navigation/native'
import { act, fireEvent, render, within } from '@testing-library/react-native'
import React from 'react'

import { useAgent } from '@bifold/react-hooks'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { setAgentConnectEnabled } from '../../connected-agents/agentConnectFlag'
import type { HcpApprovalSource } from '../../connected-agents/hcp/approvals'
import { createHcpApproveFlow } from '../../connected-agents/hcp/approveFlow'
import { readHcpConnectLink } from '../../connected-agents/hcp/connectLink'
import { setHcpEnabled } from '../../connected-agents/hcp/hcpFlag'
import {
  CLIENT_VID,
  HELD_AT,
  hcpApproval,
  hcpEffects,
  LINK,
  NUMBER,
  OTHER_THREAD,
  OTHER_VID,
} from '../../connected-agents/hcp/__tests__/fixtures/hcpApproval'
import { Screens } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import { AGENT_ICON, SITE_ICON } from '../../connected-agents/components/agentStyle'
import MemoryAccessRow from '../../connected-agents/components/MemoryAccessRow'
import { hcpText } from '../../connected-agents/hcp/copy'
import { HcpConnectionStore } from '../../connected-agents/hcp/store'
import type { HcpConnection } from '../../connected-agents/hcp/types'
import { vtaAgent, type VtiApproval } from '../module/vtaAgent'
import { memoryAccessLink } from '../screens/memoryAccessRequest'
import VtaRequests, { MemoryAccessRequestCard } from '../screens/VtaRequests'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

type Setter = { set(next: Record<string, unknown>): void }
const controller = vtaAgent as unknown as Setter
const id = (key: string) => testIdWithKey(key)

const NOW = new Date(HELD_AT + 60 * 1000)
const other = (over: Partial<VtiApproval> = {}): VtiApproval =>
  ({
    id: 'other-1',
    challenge: 'challenge-other',
    payloadDigest: 'zQmOtherDigest',
    requester: 'did:peer:2.Vz6MkrequesterXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX',
    taskType: 'https://trusttasks.org/spec/vta/webvh/dids/create/1.0',
    receivedAt: new Date(HELD_AT).toISOString(),
    expiresAt: new Date(HELD_AT + 5 * 60 * 1000).toISOString(),
    status: 'pending',
    matchCode: 'f8cc7d',
    ...over,
  }) as VtiApproval

const linked = {
  kind: 'linked',
  vtaDid: 'did:webvh:example:vta',
  label: 'bob',
  linkedAt: '2026-10-01T00:00:00Z',
  connection: { kind: 'online' },
}

describe('a memory-access request in Requests', () => {
  let navigation: { navigate: jest.Mock; replace: jest.Mock; goBack: jest.Mock; getState: jest.Mock }
  const withRoutes = (routeNames: string[]) => {
    navigation.getState = jest.fn(() => ({ index: 1, routeNames }))
  }
  const MY_AGENT_ROUTES = [Screens.AiAgents, Screens.HcpConnect, Screens.VtaRequests]

  beforeEach(() => {
    jest.useFakeTimers()
    jest.setSystemTime(NOW)
    ;(useAgent as jest.Mock).mockReturnValue({ agent: { config: { logger: {} } } })
    navigation = useNavigation() as unknown as typeof navigation
    navigation.navigate.mockClear()
    withRoutes(MY_AGENT_ROUTES)
    controller.set({
      link: linked,
      approvals: [hcpApproval(), other()],
      reconnectGaveUp: false,
      linkRestored: true,
    })
  })
  afterEach(() => {
    controller.set({ approvals: [], reconnectGaveUp: false })
    jest.restoreAllMocks()
    jest.useRealTimers()
  })

  const show = async () => {
    const tree = render(
      <BasicAppContext>
        <VtaRequests />
      </BasicAppContext>
    )
    await act(async () => {
      jest.advanceTimersByTime(10)
    })
    return tree
  }

  it('a memory-access request opens the memory-access approval screen', async () => {
    const tree = await show()
    expect(tree.getAllByTestId(id('MemoryAccessRequest'))).toHaveLength(1)
    expect(tree.getByTestId(id('MemoryAccessRequest_digest-1'))).toBeTruthy()
    // Its row has no Approve or Decline of its own: the approval screen is where it is answered.
    expect(tree.queryByTestId(id('AgentApprovalCard_digest-1'))).toBeNull()
    fireEvent.press(tree.getByTestId(id('MemoryAccessRequest')))
    expect(navigation.navigate).toHaveBeenCalledTimes(1)
    const [screen, params] = navigation.navigate.mock.calls[0]
    expect(screen).toBe(Screens.HcpConnect)
    // The link the approval screen reads, naming this request's agent and thread.
    expect(readHcpConnectLink(params.link)).toEqual(LINK)
    // The link, and that it came from Requests (so no name is asked for): no stored connection says a site, so no
    // `site`; and never `fromOwnScan`, so that approve keeps "Only continue if…" on its main screen.
    expect(params).toEqual({ link: params.link, fromRequests: true })
  })

  // control: any other request is still the request card, with its own Approve and Decline.
  it('control: another request keeps its request card', async () => {
    const tree = await show()
    expect(tree.getByTestId(id('AgentApprovalCard_zQmOtherDigest'))).toBeTruthy()
    expect(tree.getAllByTestId(id('ApproveConsentButton'))).toHaveLength(1)
    expect(tree.queryByTestId(id('MemoryAccessRequest_zQmOtherDigest'))).toBeNull()
  })

  // Where the stack has no memory-access approval screen (memory access off), it is the request card.
  it('a memory-access request can be approved only on the memory-access approval screen: without it in the stack, its card offers Decline and says where to approve', async () => {
    withRoutes([Screens.AiAgents, Screens.VtaRequests])
    const tree = await show()
    expect(tree.queryByTestId(id('MemoryAccessRequest'))).toBeNull()
    const card = within(tree.getByTestId(id('AgentApprovalCard_digest-1')))
    expect(card.queryByTestId(id('ApproveConsentButton'))).toBeNull()
    expect(card.getByTestId(id('DenyConsentButton'))).toBeTruthy()
    expect(card.getByTestId(id('RequestApproveOnMemoryAccess'))).toHaveTextContent('Requests.ApproveOnMemoryAccess')
    // control: another kind of request keeps Approve and Decline, and no such line.
    const plain = within(tree.getByTestId(id('AgentApprovalCard_zQmOtherDigest')))
    expect(plain.getByTestId(id('ApproveConsentButton'))).toBeTruthy()
    expect(plain.getByTestId(id('DenyConsentButton'))).toBeTruthy()
    expect(plain.queryByTestId(id('RequestApproveOnMemoryAccess'))).toBeNull()
  })
})

describe("a memory-access row in Requests, as a reader's card", () => {
  let navigation: { navigate: jest.Mock; replace: jest.Mock; goBack: jest.Mock; getState: jest.Mock }
  const connection = (over: Partial<HcpConnection> = {}): HcpConnection => ({
    id: CLIENT_VID,
    name: 'Notes helper',
    threadId: OTHER_THREAD,
    approvedAt: new Date(HELD_AT - 24 * 60 * 60 * 1000).toISOString(),
    expiresAt: new Date(HELD_AT - 20 * 60 * 60 * 1000).toISOString(),
    ...over,
  })
  // The name the VTA gives every requester: "Agent …" and the end of its key.
  const agentNamed = (change: Partial<VtiApproval> = {}) =>
    hcpApproval({
      effects: hcpEffects().map((e) =>
        e.kind === 'hcpClient' ? { ...e, detail: { ...(e.detail as object), name: 'Agent …GJAZ8PEB' } } : e
      ),
      ...change,
    })

  beforeEach(() => {
    jest.useFakeTimers()
    jest.setSystemTime(NOW)
    ;(useAgent as jest.Mock).mockReturnValue({ agent: { config: { logger: {} } } })
    navigation = useNavigation() as unknown as typeof navigation
    navigation.navigate.mockClear()
    navigation.getState = jest.fn(() => ({
      index: 1,
      routeNames: [Screens.AiAgents, Screens.HcpConnect, Screens.VtaRequests],
    }))
  })
  afterEach(() => {
    controller.set({ approvals: [], reconnectGaveUp: false })
    jest.restoreAllMocks()
    jest.useRealTimers()
  })

  const show = async (approvals: VtiApproval[], kept: HcpConnection[] = []) => {
    jest.spyOn(HcpConnectionStore.prototype, 'list').mockResolvedValue(kept)
    controller.set({ link: linked, approvals, reconnectGaveUp: false, linkRestored: true })
    const tree = render(
      <BasicAppContext>
        <VtaRequests />
      </BasicAppContext>
    )
    await act(async () => {
      jest.advanceTimersByTime(10)
    })
    return tree
  }
  const row = (tree: Awaited<ReturnType<typeof show>>, handle = 'digest-1') =>
    within(tree.getByTestId(id(`MemoryAccessRequest_${handle}`)))

  // Which mark the card draws, by the mark's test id: the globe, the robot, or the neutral reader's mark.
  const MARKS = {
    MemoryAccessRequestMarkSite: SITE_ICON,
    MemoryAccessRequestMarkAgent: AGENT_ICON,
    MemoryAccessRequestMark: 'account-eye',
  }
  const markOf = (card: ReturnType<typeof row>) =>
    Object.entries(MARKS)
      .filter(([key]) => card.queryByTestId(id(key), { includeHiddenElements: true }))
      .map(([, icon]) => icon)
      .join(',')
  const spokenOf = (card: ReturnType<typeof row>) =>
    card.getByTestId(id('MemoryAccessRequest')).props.accessibilityLabel as string

  const openedParams = async (kept: HcpConnection[]) => {
    const tree = await show([agentNamed()], kept)
    fireEvent.press(tree.getByTestId(id('MemoryAccessRequest')))
    expect(navigation.navigate).toHaveBeenCalledTimes(1)
    const [screen, params] = navigation.navigate.mock.calls[0]
    expect(screen).toBe(Screens.HcpConnect)
    return params as Record<string, unknown>
  }

  it('opening a request with no stored connection of its key passes no site (neutral)', async () => {
    expect(Object.keys(await openedParams([])).sort()).toEqual(['fromRequests', 'link'])
  })

  it('opening a request whose key has a stored site connection passes site', async () => {
    const params = await openedParams([connection({ kind: 'site' })])
    expect(params.site).toBe(true)
    expect(params.fromRequests).toBe(true)
    expect(Object.keys(params).sort()).toEqual(['fromRequests', 'link', 'site'])
  })

  it('opening a request whose key has a stored agent connection passes no site (agent)', async () => {
    expect(Object.keys(await openedParams([connection()])).sort()).toEqual(['fromRequests', 'link'])
  })

  // controls: a site connection that does not count for this request's key opens without `site`.
  it.each([
    ['an unchecked site connection of this key', [connection({ kind: 'site', unchecked: true })]],
    ['a listed site connection of this key', [connection({ kind: 'site', unchecked: true, listed: true })]],
    ['a scanned site connection of another key', [connection({ id: OTHER_VID, kind: 'site' })]],
  ])('control: %s opens without site', async (_name, kept) => {
    const params = await openedParams(kept as HcpConnection[])
    expect(params.site).toBeUndefined()
    expect(Object.keys(params).sort()).toEqual(['fromRequests', 'link'])
  })

  it('a name kept from a site\'s connection is the title, with the globe, "Website" and a chevron', async () => {
    const tree = await show([agentNamed()], [connection({ kind: 'site' })])
    const card = row(tree)
    expect(card.getByTestId(id('RequestAsks'))).toHaveTextContent('Notes helper')
    expect(card.getByText('Requests.NamedAsksToReadProfile')).toBeTruthy()
    expect(markOf(card)).toBe(SITE_ICON)
    expect(card.queryByText(/GJAZ8PEB/)).toBeNull()
    // Read aloud as the card says it.
    expect(card.getByTestId(id('MemoryAccessRequest')).props.accessibilityLabel).toBe(
      'Notes helper, SignIn.Website, Requests.NamedAsksToReadProfile, ConnectedAgents.ReaderNameUnchecked, Requests.ExpiresInMinutes'
    )
  })

  it('control: a name kept from a connection that is not a site\'s has the robot and "AI agent", never the globe', async () => {
    const tree = await show([agentNamed()], [connection()])
    const card = row(tree)
    expect(card.getByTestId(id('RequestAsks'))).toHaveTextContent('Notes helper')
    expect(markOf(card)).toBe(AGENT_ICON)
    expect(markOf(card)).not.toBe(SITE_ICON)
    expect(spokenOf(card)).toBe(
      'Notes helper, Rooms.AgentBadge, Requests.NamedAsksToReadProfile, ConnectedAgents.ReaderNameUnchecked, Requests.ExpiresInMinutes'
    )
    expect(spokenOf(card)).not.toMatch(/Website/)
  })

  it('a kept name is still said to be unchecked: it is only what someone typed', async () => {
    const tree = await show([agentNamed()], [connection()])
    expect(row(tree).getByTestId(id('MemoryAccessRequestUnchecked'))).toHaveTextContent(
      'ConnectedAgents.ReaderNameUnchecked'
    )
  })

  it('control: a requester with no kept name is "Someone asks to read your profile", with a neutral mark: no "Agent …", no site, no agent', async () => {
    // A kept name, of a site, for another key only.
    const tree = await show([agentNamed()], [connection({ id: OTHER_VID, kind: 'site' })])
    const card = row(tree)
    const title = card.getByTestId(id('RequestAsks'))
    expect(title).toHaveTextContent('Requests.SomeoneAsksToReadProfile')
    expect(title).not.toHaveTextContent(/Agent|GJAZ8PEB/)
    // Neither the globe nor the robot, and nothing said or shown of a site or an agent.
    expect(markOf(card)).toBe('account-eye')
    expect(spokenOf(card)).toBe('Requests.SomeoneAsksToReadProfile, Requests.ExpiresInMinutes')
    expect(spokenOf(card)).not.toMatch(/site|Website|AgentBadge/i)
    expect(card.queryAllByText(/site|Website|AgentBadge/i, { includeHiddenElements: true })).toHaveLength(0)
    expect(row(tree).queryByTestId(id('MemoryAccessRequestUnchecked'))).toBeNull()
    // The technical name stays behind its toggle.
    expect(row(tree).getByTestId(id('RequestTaskToggle'))).toBeTruthy()
  })

  it('a name from a grant approved from Requests (no number checked) is never the title; that grant keeps its "no number was checked" note', async () => {
    const unchecked = connection({ name: 'Agent …GJAZ8PEB', unchecked: true })
    const tree = await show(
      [agentNamed()],
      [unchecked, connection({ id: CLIENT_VID, name: 'Old', listed: true, unchecked: true })]
    )
    expect(row(tree).getByTestId(id('RequestAsks'))).toHaveTextContent('Requests.SomeoneAsksToReadProfile')
    tree.unmount()
    // Where that grant shows today, Your profile's row, it still says no number was checked.
    const reader = render(
      <BasicAppContext>
        <MemoryAccessRow
          connection={unchecked}
          now={NOW}
          formatTime={(iso) => iso}
          onOpen={jest.fn()}
          onRevoke={jest.fn()}
          onWhatItSaw={jest.fn()}
        />
      </BasicAppContext>
    )
    expect(reader.getByTestId(id('HcpAgentRowUnchecked'))).toHaveTextContent(
      hcpText('ConnectionUnchecked', 'en', { name: unchecked.name })
    )
  })

  it('a waiting row says its expiry from now; control: far off, the time it expires', async () => {
    const tree = await show([agentNamed()])
    expect(row(tree).getByTestId(id('MemoryAccessRequestExpires'))).toHaveTextContent('Requests.ExpiresInMinutes')
    tree.unmount()
    const later = await show([agentNamed({ expiresAt: new Date(HELD_AT + 3 * 60 * 60 * 1000).toISOString() })])
    expect(row(later).getByTestId(id('MemoryAccessRequestExpires'))).toHaveTextContent('MyAgent.ApprovalExpires')
  })

  it("an earlier row's chip is its own status: a failed answer says so, and a status with no words has no chip", () => {
    const card = (status: string) =>
      render(
        <BasicAppContext>
          <MemoryAccessRequestCard approval={agentNamed({ status: status as VtiApproval['status'] })} shows="earlier" />
        </BasicAppContext>
      )
    expect(card('failed').getByTestId(id('MemoryAccessRequestState'))).toHaveTextContent('Requests.StateFailed')
    expect(card('expired').getByTestId(id('MemoryAccessRequestState'))).toHaveTextContent('Requests.StateExpired')
    // control: neither "Declined" nor any chip for a status it does not know, nor for one still pending.
    for (const status of ['withdrawn', 'pending']) {
      const tree = card(status)
      expect(tree.queryByTestId(id('MemoryAccessRequestState'))).toBeNull()
      expect(tree.queryByText('MyAgent.Denied')).toBeNull()
    }
  })

  it('earlier and expired rows are reader cards with a state chip, and open nothing', async () => {
    const tree = await show([
      agentNamed({ id: 'a', payloadDigest: 'approved1', status: 'approved' }),
      agentNamed({ id: 'd', payloadDigest: 'denied1', status: 'denied' }),
      agentNamed({ id: 'e', payloadDigest: 'expired1', status: 'expired' }),
    ])
    const state = (handle: string) =>
      within(tree.getByTestId(id(`MemoryAccessRequestDone_${handle}`))).getByTestId(id('MemoryAccessRequestState'))
    expect(state('approved1')).toHaveTextContent('MyAgent.Approved')
    expect(state('denied1')).toHaveTextContent('MyAgent.Denied')
    expect(state('expired1')).toHaveTextContent('Requests.StateExpired')
    expect(tree.queryByTestId(id('MemoryAccessRequest'))).toBeNull()
    expect(tree.queryByText(/GJAZ8PEB/)).toBeNull()
    // control: the old request card is not drawn for them.
    expect(tree.queryByTestId(id('AgentApprovalCard'))).toBeNull()
  })

  it('the page has its heading, and the waiting and earlier sections keep their order', async () => {
    const tree = await show([agentNamed(), agentNamed({ id: 'a', payloadDigest: 'approved1', status: 'approved' })])
    expect(tree.getByTestId(id('RequestsHeading'))).toHaveTextContent('Requests.Heading')
    const order = tree
      .getAllByText(/^Requests\.(Heading|WaitingHeading|Earlier)$/)
      .map((n) => n.props.children as string)
    expect(order).toEqual(['Requests.Heading', 'Requests.WaitingHeading', 'Requests.Earlier'])
  })
})

describe('memoryAccessLink', () => {
  it('is the connect link for the request’s agent and thread', () => {
    expect(readHcpConnectLink(memoryAccessLink(hcpApproval()) ?? '')).toEqual(LINK)
  })

  it('is none for a request the approval screen would not find by that link', () => {
    // Not a memory-access request.
    expect(memoryAccessLink(other())).toBeUndefined()
    // Asked by another person's agent.
    expect(memoryAccessLink(hcpApproval({ forAgent: { agentDid: 'did:webvh:x', asker: 'Sam' } }))).toBeUndefined()
    // No thread, or a thread that is not a lower-case v4 UUID.
    expect(memoryAccessLink(hcpApproval({ parentThreadId: undefined }))).toBeUndefined()
    expect(memoryAccessLink(hcpApproval({ parentThreadId: 'thread-1' }))).toBeUndefined()
    // A requester that is not the agent the request names.
    expect(memoryAccessLink(hcpApproval({ requester: 'did:peer:2.someone-else' }))).toBeUndefined()
    // A well-formed agent key that is not the agent the request names: the screen would not find it by that link.
    expect(memoryAccessLink(hcpApproval({ requester: OTHER_VID }))).toBeUndefined()
    // Effects that do not read.
    expect(memoryAccessLink(hcpApproval({ effects: [] }))).toBeUndefined()
    // control: another well-formed thread gives its own link.
    expect(readHcpConnectLink(memoryAccessLink(hcpApproval({ parentThreadId: OTHER_THREAD })) ?? '')?.threadId).toBe(
      OTHER_THREAD
    )
  })
})

describe('the memory-access approval flow, opened from Requests', () => {
  beforeEach(() => {
    setAgentConnectEnabled(true)
    setHcpEnabled(true)
  })
  afterEach(() => {
    setHcpEnabled(false)
    setAgentConnectEnabled(false)
  })

  it('the flow opened from Requests finds the request it was opened for', async () => {
    const approval = hcpApproval()
    const source: HcpApprovalSource = {
      list: () => [approval],
      subscribe: () => () => undefined,
      decide: jest.fn(async () => undefined),
    }
    const flow = createHcpApproveFlow({
      source,
      lockout: { state: async () => ({ locked: false }) as never, recordWrongNumber: async () => undefined as never },
      clock: () => new Date(HELD_AT + 60 * 1000),
      beforeApprove: () => undefined,
      onApproved: () => undefined,
      setTimer: () => () => undefined,
    })
    const link = readHcpConnectLink(memoryAccessLink(approval) ?? '')
    expect(link).toBeDefined()
    await flow.start({ name: 'Notes helper', link: link as NonNullable<typeof link> })
    expect(flow.state().state).toBe('numberEntry')
    await flow.typeNumber(NUMBER)
    const state = flow.state()
    expect(state.state).toBe('approve')
    expect(state.state === 'approve' && state.view.threadId).toBe(approval.parentThreadId)
    expect(source.decide).not.toHaveBeenCalled()
  })
})
