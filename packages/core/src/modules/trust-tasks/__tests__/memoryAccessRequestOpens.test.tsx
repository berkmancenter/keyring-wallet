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
  HELD_AT,
  hcpApproval,
  LINK,
  NUMBER,
  OTHER_THREAD,
  OTHER_VID,
} from '../../connected-agents/hcp/__tests__/fixtures/hcpApproval'
import { Screens } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import { vtaAgent, type VtiApproval } from '../module/vtaAgent'
import { memoryAccessLink } from '../screens/memoryAccessRequest'
import VtaRequests from '../screens/VtaRequests'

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
    // The link, and that it came from Requests (so no name is asked for): never `fromOwnScan`, so that approve keeps
    // "Only continue if…" on its main screen.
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
