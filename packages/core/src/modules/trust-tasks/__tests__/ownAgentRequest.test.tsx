/**
 * A memory-access request from the person's own agent (Alberto's run 3, 12-06): Tutor asked to read his profile and
 * Requests called it "Agent …" and the end of its key. The request is that agent's only when the agent's verified HCP
 * binding, stored on its record, names the requester's key on the VTA this phone is connected to: then Requests says
 * "Tutor (your AI agent) asks to read your profile" with the robot. A name, a label or anything the request says of
 * itself never makes it so.
 */
import { useNavigation } from '@react-navigation/native'
import { act, render, within } from '@testing-library/react-native'
import React from 'react'

import { useAgent } from '@bifold/react-hooks'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { setAgentConnectEnabled } from '../../connected-agents/agentConnectFlag'
import { AGENT_ICON, SITE_ICON } from '../../connected-agents/components/agentStyle'
import {
  CLIENT_VID,
  HELD_AT,
  hcpApproval,
  hcpEffects,
  OTHER_VID,
} from '../../connected-agents/hcp/__tests__/fixtures/hcpApproval'
import { setHcpEnabled } from '../../connected-agents/hcp/hcpFlag'
import { HcpConnectionStore } from '../../connected-agents/hcp/store'
import type { HcpConnection } from '../../connected-agents/hcp/types'
import { agentRecord } from '../../connected-agents/testing/fixtures'
import type { AgentConnection } from '../../connected-agents/types'
import { Screens } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import { vtaAgent, type VtiApproval } from '../module/vtaAgent'
import {
  awaitsOwnAgentBinding,
  bindingsHeld,
  OWN_AGENT_REREAD_FOR_MS,
  OWN_AGENT_REREAD_MS,
  ownAgentLogLine,
  ownAgentNameOf,
  REQUESTS_LOG_PREFIX,
} from '../screens/ownAgentReaders'
import VtaRequests from '../screens/VtaRequests'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

// The services the screen reads the person's own agents from: set per test, undefined outside a provider.
let mockServices: { listConnections: () => Promise<AgentConnection[]> } | undefined
jest.mock('../../connected-agents/ConnectedAgentsProvider', () => ({
  ...jest.requireActual('../../connected-agents/ConnectedAgentsProvider'),
  useOptionalConnectedAgentsServices: () => mockServices,
}))
// `t` says the name it was given, so the title shows whose it is.
jest.mock('react-i18next', () => {
  const actual = jest.requireActual('react-i18next')
  const t = (key: string, options?: { name?: string }) => (options?.name ? `${key}|${options.name}` : key)
  return { ...actual, useTranslation: () => ({ t, i18n: { language: 'en', changeLanguage: jest.fn() } }) }
})

type Setter = { set(next: Record<string, unknown>): void }
const controller = vtaAgent as unknown as Setter
const id = (key: string) => testIdWithKey(key)

const VTA = 'did:webvh:example:vta'
const NOW = HELD_AT + 60 * 1000
const BOUND_AT = new Date(HELD_AT - 60 * 60 * 1000).toISOString()

/** The person's agent Tutor, connected, whose verified binding names `hcpDid` on the VTA. */
const tutor = (over: Partial<AgentConnection> = {}): AgentConnection =>
  agentRecord({
    id: 'did:key:z6MkTutorChatKey',
    name: 'Tutor',
    vtaDid: VTA,
    expiresAt: '2099-01-01T00:00:00.000Z',
    hcpBinding: { hcpDid: CLIENT_VID, boundAt: BOUND_AT },
    ...over,
  })

/** The request's own claim of a name: what the VTA's effects say the client calls itself, from `clientId`. */
const claiming = (name: string, change: Partial<VtiApproval> = {}, clientId = CLIENT_VID) =>
  hcpApproval({
    effects: hcpEffects().map((e) =>
      e.kind === 'hcpClient' ? { ...e, detail: { ...(e.detail as object), clientId, name } } : e
    ),
    ...change,
  })

describe('ownAgentNameOf: the own agent a request is from, by its verified binding only', () => {
  it("names the agent whose binding names the requester's key on this VTA", () => {
    expect(ownAgentNameOf(CLIENT_VID, [tutor()], VTA, NOW)).toBe('Tutor')
  })

  it.each([
    ['no binding', tutor({ hcpBinding: undefined })],
    ['a binding of another key', tutor({ hcpBinding: { hcpDid: OTHER_VID, boundAt: BOUND_AT } })],
    ['a binding on another VTA', tutor({ vtaDid: 'did:webvh:example:other-vta' })],
    ['a revoked agent', tutor({ state: 'revoked' })],
    ['an agent whose access ran out', tutor({ expiresAt: new Date(HELD_AT - 1000).toISOString() })],
    // The request's key as the record's own key, with no binding: a key is not a binding.
    [
      'a record keyed by the requester, with no binding',
      tutor({ id: CLIENT_VID, agentDid: CLIENT_VID, hcpBinding: undefined }),
    ],
  ])('CONTROL: %s is no match', (_what, record) => {
    expect(ownAgentNameOf(CLIENT_VID, [record], VTA, NOW)).toBeUndefined()
  })

  it('CONTROL: with no VTA known, nothing matches', () => {
    expect(ownAgentNameOf(CLIENT_VID, [tutor()], undefined, NOW)).toBeUndefined()
  })

  it('of two agents bound to one key, the newest binding', () => {
    const older = tutor({ id: 'did:key:z6MkOlder', name: 'Older' })
    const newer = tutor({
      id: 'did:key:z6MkNewer',
      name: 'Newer',
      hcpBinding: { hcpDid: CLIENT_VID, boundAt: new Date(HELD_AT).toISOString() },
    })
    expect(ownAgentNameOf(CLIENT_VID, [older, newer], VTA, NOW)).toBe('Newer')
  })

  it('the log line says matched or not and how many bindings are held: no DID, key or name', () => {
    const records = [tutor(), tutor({ id: 'did:key:z6MkNoBinding', hcpBinding: undefined })]
    expect(bindingsHeld(records)).toBe(1)
    const lines = [ownAgentLogLine(true, records), ownAgentLogLine(false, [])]
    expect(lines).toEqual([
      `${REQUESTS_LOG_PREFIX} a memory-access request is from your own agent, by its binding (1 held)`,
      `${REQUESTS_LOG_PREFIX} a memory-access request matches no agent's binding (0 held)`,
    ])
    for (const line of lines) expect(line).not.toMatch(/did:|z6Mk|Tutor/)
  })
})

describe('awaitsOwnAgentBinding: read the records again while a new request may still get its binding', () => {
  const fresh = { requester: CLIENT_VID, firstSeen: NOW - 1000 }

  it('a request drawn a second ago that matches no binding yet', () => {
    expect(awaitsOwnAgentBinding([fresh], [tutor({ hcpBinding: undefined })], VTA, NOW)).toBe(true)
    expect(awaitsOwnAgentBinding([fresh], [], VTA, NOW)).toBe(true)
  })

  it.each([
    ['the request already matches', [fresh], [tutor()], VTA],
    ['the records are not read yet', [fresh], undefined, VTA],
    ['no VTA is known', [fresh], [], undefined],
    ['no waiting request', [], [], VTA],
    // A site's request never matches: after the window it is no reason to keep reading.
    ['the request was drawn a minute ago', [{ ...fresh, firstSeen: NOW - OWN_AGENT_REREAD_FOR_MS }], [], VTA],
  ])('CONTROL: %s: no', (_what, waiting, records, vta) => {
    expect(awaitsOwnAgentBinding(waiting, records as AgentConnection[] | undefined, vta, NOW)).toBe(false)
  })
})

describe("Requests: a memory-access request from the person's own agent", () => {
  let info: jest.Mock

  beforeAll(() => {
    setAgentConnectEnabled(true)
    setHcpEnabled(true)
  })
  beforeEach(() => {
    jest.useFakeTimers()
    jest.setSystemTime(NOW)
    info = jest.fn()
    ;(useAgent as jest.Mock).mockReturnValue({ agent: { config: { logger: { info } } } })
    const navigation = useNavigation() as unknown as { getState: jest.Mock }
    navigation.getState = jest.fn(() => ({
      index: 1,
      routeNames: [Screens.AiAgents, Screens.HcpConnect, Screens.VtaRequests],
    }))
  })
  afterEach(() => {
    controller.set({ approvals: [], reconnectGaveUp: false, vtaDid: undefined })
    mockServices = undefined
    jest.restoreAllMocks()
    jest.useRealTimers()
  })

  const show = async (approvals: VtiApproval[], records: AgentConnection[], kept: HcpConnection[] = []) => {
    jest.spyOn(HcpConnectionStore.prototype, 'list').mockResolvedValue(kept)
    mockServices = { listConnections: async () => records }
    controller.set({
      link: {
        kind: 'linked',
        vtaDid: VTA,
        label: 'bob',
        linkedAt: '2026-10-01T00:00:00Z',
        connection: { kind: 'online' },
      },
      vtaDid: VTA,
      approvals,
      reconnectGaveUp: false,
      linkRestored: true,
    })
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
  // The approval's handle in its test ids is its digest (`requestHandle`).
  const card = (tree: Awaited<ReturnType<typeof show>>) => within(tree.getByTestId(id('MemoryAccessRequest_digest-1')))
  const marks = (c: ReturnType<typeof card>) =>
    [
      ['MemoryAccessRequestMarkAgent', AGENT_ICON],
      ['MemoryAccessRequestMarkSite', SITE_ICON],
      ['MemoryAccessRequestMark', 'account-eye'],
    ]
      .filter(([key]) => c.queryByTestId(id(key), { includeHiddenElements: true }))
      .map(([, icon]) => icon)
  const spoken = (c: ReturnType<typeof card>) =>
    c.getByTestId(id('MemoryAccessRequest')).props.accessibilityLabel as string

  it('with a verified binding for its key: "Tutor (your AI agent) asks…", the robot, and "AI agent" read aloud', async () => {
    const tree = await show([claiming('Agent …GJAZ8PEB')], [tutor()])
    const c = card(tree)
    expect(c.getByTestId(id('RequestAsks'))).toHaveTextContent('Requests.OwnAgentAsksToReadProfile|Tutor')
    expect(marks(c)).toEqual([AGENT_ICON])
    expect(spoken(c)).toBe('Requests.OwnAgentAsksToReadProfile|Tutor, Rooms.AgentBadge, Requests.ExpiresInMinutes')
    // The person's own name for it: nothing says it is unchecked, and the request's own name is not shown.
    expect(c.queryByTestId(id('MemoryAccessRequestUnchecked'))).toBeNull()
    expect(c.queryByText(/GJAZ8PEB/)).toBeNull()
    expect(info).toHaveBeenCalledWith(
      `${REQUESTS_LOG_PREFIX} a memory-access request is from your own agent, by its binding (1 held)`
    )
  })

  it('it wins over a name kept for that key: the binding is checked, the kept name only typed', async () => {
    const kept = {
      id: CLIENT_VID,
      name: 'Something typed',
      threadId: 'urn:uuid:x',
      approvedAt: BOUND_AT,
    } as HcpConnection
    const tree = await show([claiming('Agent …GJAZ8PEB')], [tutor()], [kept])
    expect(card(tree).getByTestId(id('RequestAsks'))).toHaveTextContent('Requests.OwnAgentAsksToReadProfile|Tutor')
  })

  it.each([
    ['no binding', [tutor({ hcpBinding: undefined })]],
    ['a binding of another key', [tutor({ hcpBinding: { hcpDid: OTHER_VID, boundAt: BOUND_AT } })]],
    ['no records at all', []],
  ])('CONTROL: %s: no "your AI agent", the neutral row as before', async (_what, records) => {
    const tree = await show([claiming('Agent …GJAZ8PEB')], records)
    const c = card(tree)
    expect(c.getByTestId(id('RequestAsks'))).toHaveTextContent('Requests.SomeoneAsksToReadProfile')
    expect(spoken(c)).not.toMatch(/OwnAgent|AgentBadge/)
    expect(marks(c)).toEqual(['account-eye'])
    expect(info).toHaveBeenCalledWith(expect.stringContaining('matches no agent'))
    expect(info).not.toHaveBeenCalledWith(expect.stringContaining('from your own agent'))
  })

  it("CONTROL: a request claiming the agent's name in its own fields, from a key no binding names, is not the agent", async () => {
    const tree = await show([claiming('Tutor', { requester: OTHER_VID }, OTHER_VID)], [tutor()])
    const c = card(tree)
    expect(c.getByTestId(id('RequestAsks'))).toHaveTextContent('Requests.SomeoneAsksToReadProfile')
    expect(spoken(c)).not.toMatch(/OwnAgent|Tutor|AgentBadge/)
    expect(marks(c)).toEqual(['account-eye'])
  })

  // The row drawn first, the binding stored moments later: the row kept "Someone asks"
  // because the records were read only when Requests opened.
  const later = async (ms: number) => {
    await act(async () => {
      jest.advanceTimersByTime(ms)
    })
    await act(async () => {
      await Promise.resolve()
    })
  }

  it('a binding stored just after the request is drawn: the row names the agent within seconds', async () => {
    const tree = await show([claiming('Agent …GJAZ8PEB')], [tutor({ hcpBinding: undefined })])
    expect(card(tree).getByTestId(id('RequestAsks'))).toHaveTextContent('Requests.SomeoneAsksToReadProfile')
    // The agent's chat stores the verified binding now.
    const reads = jest.fn(async () => [tutor()])
    mockServices!.listConnections = reads
    await later(OWN_AGENT_REREAD_MS)
    expect(reads).toHaveBeenCalled()
    const c = card(tree)
    expect(c.getByTestId(id('RequestAsks'))).toHaveTextContent('Requests.OwnAgentAsksToReadProfile|Tutor')
    expect(marks(c)).toEqual([AGENT_ICON])
    // The log says both: no match when drawn, the match once the binding is read.
    expect(info).toHaveBeenCalledWith(expect.stringContaining('matches no agent'))
    expect(info).toHaveBeenCalledWith(
      `${REQUESTS_LOG_PREFIX} a memory-access request is from your own agent, by its binding (1 held)`
    )
  })

  it("CONTROL: a request that never matches (a site's) stops the reads a minute after it was drawn", async () => {
    await show([claiming('Agent …GJAZ8PEB')], [])
    const reads = jest.fn(async () => [] as AgentConnection[])
    mockServices!.listConnections = reads
    await later(OWN_AGENT_REREAD_FOR_MS + OWN_AGENT_REREAD_MS)
    const during = reads.mock.calls.length
    expect(during).toBeGreaterThan(0)
    await later(10 * OWN_AGENT_REREAD_MS)
    expect(reads.mock.calls).toHaveLength(during)
  })

  it('CONTROL: a request already named by its binding is not read again', async () => {
    await show([claiming('Agent …GJAZ8PEB')], [tutor()])
    const reads = jest.fn(async () => [tutor()])
    mockServices!.listConnections = reads
    await later(5 * OWN_AGENT_REREAD_MS)
    expect(reads).not.toHaveBeenCalled()
  })

  it('CONTROL: a name kept as "Tutor" for its key (only typed), with no binding, stays a typed name: never "your AI agent"', async () => {
    const kept = { id: CLIENT_VID, name: 'Tutor', threadId: 'urn:uuid:x', approvedAt: BOUND_AT } as HcpConnection
    const tree = await show([claiming('Agent …GJAZ8PEB')], [tutor({ hcpBinding: undefined })], [kept])
    const c = card(tree)
    expect(c.getByTestId(id('RequestAsks'))).toHaveTextContent('Tutor')
    expect(c.getByTestId(id('RequestAsks'))).not.toHaveTextContent('OwnAgent')
    expect(c.getByTestId(id('MemoryAccessRequestUnchecked'))).toBeTruthy()
  })
})
