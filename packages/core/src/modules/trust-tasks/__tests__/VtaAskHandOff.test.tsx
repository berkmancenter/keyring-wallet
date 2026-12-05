/**
 * The "Which VTA?" screen's hand-off after Yes, for a code that also names an agent. With agent connect on, the code
 * opens in Settings → My VTA, whose stack has no "Connect an agent" (HcpConnect is registered in the AI agents tab
 * only): a replace there was ignored, and the screen stayed on "Sending…". So it opens HcpConnect with
 * `openInAgentsTab`, in the AI agents tab, and first holds that agent's request off Requests (scanHeldRequests.ts).
 */
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { Screens, Stacks, TabStacks } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import { setAgentConnectEnabled } from '../../connected-agents/agentConnectFlag'
import { HCP_SCAN_WAIT_MS } from '../../connected-agents/hcp/approveFlow'
import { hcpConnectLink } from '../../connected-agents/hcp/connectLink'
import { setHcpEnabled } from '../../connected-agents/hcp/hcpFlag'
import { CLIENT_VID, UUID, hcpApproval } from '../../connected-agents/hcp/__tests__/fixtures/hcpApproval'
import { isHeldForScan, releaseScanHold } from '../module/scanHeldRequests'
import type { VtaAskSendResult } from '../module/vtaAsk'
import VtaAsk, { type VtaAskSteps, withoutVtaAsk } from '../screens/VtaAsk'
import { VtaAskIds } from '../screens/VtaAsk.ids'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

// The screen's navigation: a stack whose screens (`routeNames`) and routes a test sets. A navigate to a screen it has
// pushes it; a reset replaces its routes; anything else (the other tab) leaves them.
type FakeRoute = { name: string; key: string }
const mockStack: { routeNames: string[]; routes: FakeRoute[] } = { routeNames: [], routes: [] }
const mockNav = {
  navigate: jest.fn((name: string): void => {
    if (mockStack.routeNames.includes(name)) mockStack.routes.push({ name, key: `${name}-pushed` })
  }),
  replace: jest.fn(),
  goBack: jest.fn(),
  dispatch: jest.fn((action: { type: string; payload?: { routes: FakeRoute[] } }): void => {
    if (action.type === 'RESET' && action.payload) mockStack.routes = action.payload.routes
  }),
  getState: jest.fn((): { routeNames: string[]; routes: FakeRoute[] } => mockStack),
}
// The screen's focus: the last callback it gave, so a test can focus and then leave it.
const mockFocus: { effect?: () => void | (() => void) } = {}
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNav,
  useFocusEffect: (effect: () => void | (() => void)) => {
    mockFocus.effect = effect
  },
}))

const id = (key: string) => testIdWithKey(key)
const LINK = 'https://link.trustoverip.org/t#_from=did:peer:2.x&_id=XOcGXOQTCHb5iz4T2JD2RQ'
const HCP_LINK = hcpConnectLink({ clientVid: CLIENT_VID, uuid: UUID })
// The request that agent sends, as vtaAgent lists it (the client and the thread of HCP_LINK).
const REQUEST = hcpApproval()
// Stacks with and without "Connect an agent": Settings → My VTA, and the My Agent tab.
const MY_VTA = [Screens.MyVta, Screens.VtaAsk]
const MY_AGENT = [Screens.AiAgents, Screens.VtaAsk, Screens.HcpConnect]
/** The screen opened on its stack's first screen. */
const inStack = (names: string[]) => {
  mockStack.routeNames = names
  mockStack.routes = [
    { name: names[0], key: 'root' },
    { name: Screens.VtaAsk, key: 'ask' },
  ]
}
const routeNames = () => mockStack.routes.map((r) => r.name)

const steps = (result: VtaAskSendResult): VtaAskSteps => ({
  preview: () => ({
    kind: 'ready',
    preview: { label: 'Test HCP site', didShort: 'did:peer:2.x…', exp: 1_800_000_600, connectsAgent: true },
  }),
  answer: jest.fn(async () => result),
  decline: jest.fn(async () => ({ kind: 'declined' })),
})

const open = async (result: VtaAskSendResult) => {
  const tree = render(
    <BasicAppContext>
      <VtaAsk link={LINK} steps={steps(result)} />
    </BasicAppContext>
  )
  await act(async () => undefined)
  return tree
}
const press = async (tree: ReturnType<typeof render>, key: string) =>
  act(async () => {
    fireEvent.press(tree.getByTestId(id(key)))
  })
const yes = async (result: VtaAskSendResult) => {
  const tree = await open(result)
  await press(tree, VtaAskIds.yes)
  return tree
}

const SENT: VtaAskSendResult = { kind: 'sent', hcpLink: HCP_LINK, site: true, label: 'Test HCP site' }

beforeEach(() => {
  mockNav.navigate.mockClear()
  mockNav.replace.mockReset()
  mockNav.dispatch.mockClear()
  inStack(MY_VTA)
  setAgentConnectEnabled(true)
  setHcpEnabled(true)
})
afterEach(() => {
  releaseScanHold()
  setHcpEnabled(false)
  setAgentConnectEnabled(false)
})

describe('on to "Connect an agent" after Yes', () => {
  it('from Settings → My VTA: opens it in the AI agents tab, with the name and _c=site, never by a replace', async () => {
    const tree = await yes(SENT)
    expect(mockNav.replace).not.toHaveBeenCalled()
    expect(mockNav.navigate).toHaveBeenCalledTimes(1)
    expect(mockNav.navigate).toHaveBeenCalledWith(Stacks.TabStack, {
      screen: TabStacks.MyAgentStack,
      params: {
        screen: Screens.HcpConnect,
        params: { link: HCP_LINK, site: true, label: 'Test HCP site' },
        initial: false,
      },
    })
    // Left behind in Settings, the screen says it was sent, never "Sending…".
    expect(tree.queryByTestId(id(VtaAskIds.sending))).toBeNull()
    expect(tree.getByText('VtaAsk.Sent')).toBeTruthy()
  })

  it('control: in a stack that has it (the My Agent tab), opens it there', async () => {
    inStack(MY_AGENT)
    await yes({ kind: 'sent', hcpLink: HCP_LINK, label: 'Test HCP site' })
    expect(mockNav.replace).not.toHaveBeenCalled()
    expect(mockNav.navigate).toHaveBeenCalledWith(Screens.HcpConnect, { link: HCP_LINK, label: 'Test HCP site' })
  })

  it("holds the agent's request off Requests before it opens, for as long as the flow waits", async () => {
    const start = Date.now()
    let heldAtHandOff: boolean | undefined
    mockNav.navigate.mockImplementationOnce(() => {
      heldAtHandOff = isHeldForScan(REQUEST)
    })
    await yes(SENT)
    expect(heldAtHandOff).toBe(true)
    // Still held just before the flow's longest wait ends, and not after it.
    expect(isHeldForScan(REQUEST, start + HCP_SCAN_WAIT_MS - 1000)).toBe(true)
    expect(isHeldForScan(REQUEST, Date.now() + HCP_SCAN_WAIT_MS + 1)).toBe(false)
    // Control: another scan's request is not held.
    expect(isHeldForScan(hcpApproval({ parentThreadId: 'urn:uuid:0f8c1d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f' }))).toBe(false)
  })

  it('control: with HCP off, nothing opens and nothing is held; the screen says it was sent', async () => {
    setHcpEnabled(false)
    const tree = await yes(SENT)
    expect(mockNav.navigate).not.toHaveBeenCalled()
    expect(isHeldForScan(REQUEST)).toBe(false)
    expect(tree.getByText('VtaAsk.Sent')).toBeTruthy()
  })

  it('control: a send that did not go through opens nothing and holds nothing', async () => {
    await yes({ kind: 'failed' })
    expect(mockNav.navigate).not.toHaveBeenCalled()
    expect(isHeldForScan(REQUEST)).toBe(false)
  })
})

// The screen leaves its stack once the question is over, whatever the ending: the Settings tab showed it again, and
// Continue there said the code was already answered.
describe('out of its stack when the question is over', () => {
  it('control: while it asks, it is there', async () => {
    await open(SENT)
    expect(routeNames()).toEqual([Screens.MyVta, Screens.VtaAsk])
  })

  it('on the hand-off from Settings → My VTA: gone from that stack, which is back at its first screen', async () => {
    await yes(SENT)
    expect(routeNames()).toEqual([Screens.MyVta])
  })

  it('on the hand-off in a stack that has "Connect an agent": gone, with "Connect an agent" kept on top', async () => {
    inStack(MY_AGENT)
    await yes(SENT)
    expect(routeNames()).toEqual([Screens.AiAgents, Screens.HcpConnect])
  })

  it('on No thanks', async () => {
    const tree = await open(SENT)
    await press(tree, VtaAskIds.no)
    expect(routeNames()).toEqual([Screens.MyVta])
  })

  it.each([
    ['sent, with nothing to go on to', { kind: 'sent' }],
    ['expired', { kind: 'expired' }],
    ['not sent', { kind: 'failed' }],
  ] as const)('an ending (%s): stays to be read, then gone on Done', async (_what, result) => {
    const tree = await yes(result)
    expect(tree.getByTestId(id(VtaAskIds.result))).toBeTruthy()
    expect(routeNames()).toContain(Screens.VtaAsk)
    await press(tree, VtaAskIds.done)
    expect(routeNames()).toEqual([Screens.MyVta])
  })

  it('an ending left for another tab without Done: gone when the screen loses focus', async () => {
    await yes({ kind: 'sent' })
    const leave = mockFocus.effect?.()
    expect(routeNames()).toContain(Screens.VtaAsk)
    act(() => {
      if (typeof leave === 'function') leave()
    })
    expect(routeNames()).toEqual([Screens.MyVta])
  })

  it('control: the question left for another tab before an answer stays, to be answered', async () => {
    await open(SENT)
    const leave = mockFocus.effect?.()
    act(() => {
      if (typeof leave === 'function') leave()
    })
    expect(routeNames()).toEqual([Screens.MyVta, Screens.VtaAsk])
  })
})

describe('withoutVtaAsk', () => {
  it('drops every "Which VTA?" route and keeps the rest in order', () => {
    const a = { name: Screens.MyVta, key: 'a' }
    const b = { name: Screens.VtaAsk, key: 'b' }
    const c = { name: Screens.HcpConnect, key: 'c' }
    expect(withoutVtaAsk({ routes: [a, b, c, b] })).toEqual({ index: 1, routes: [a, c] })
  })

  it('a stack of that screen alone starts again at its first other screen', () => {
    expect(withoutVtaAsk({ routes: [{ name: Screens.VtaAsk }], routeNames: [Screens.VtaAsk, Screens.MyVta] })).toEqual({
      index: 0,
      routes: [{ name: Screens.MyVta }],
    })
  })

  it('control: nothing to do without one, or without routes', () => {
    expect(withoutVtaAsk({ routes: [{ name: Screens.MyVta }] })).toBeUndefined()
    expect(withoutVtaAsk(undefined)).toBeUndefined()
    expect(withoutVtaAsk({})).toBeUndefined()
  })
})
