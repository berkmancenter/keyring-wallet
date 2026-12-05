/**
 * The AI agents tab opens Connect with a code that came from outside, once its checks are in, or says why not
 * (`useAgentCodeArrival`). Until then the code waits, and is never dropped.
 */
import { act, renderHook } from '@testing-library/react-native'

import { Screens } from '../../../types/navigators'
import { heldAgentCode, holdAgentCode, openAgentCode, takeAgentCode } from '../../../modules/connected-agents/agentCode'
import { setAgentConnectEnabled } from '../../../modules/connected-agents/agentConnectFlag'
import { setHcpEnabled } from '../../../modules/connected-agents/hcp/hcpFlag'
import { connectRouteOf, openConnectFor } from '../connectRoute'
import { useAgentCodeArrival } from '../useAgentCodeArrival'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
let mockVta: string | undefined = 'did:webvh:abc:vta.example'
let mockRestored = true
let mockServed: { vtaDid?: string; served: string; asks: number } = { served: 'notServed', asks: 1 }
const mockListeners = new Set<() => void>()
jest.mock('../../../modules/connected-agents/ConnectedAgentsRoot', () => ({ administeredVtaDid: () => mockVta }))
// No agent here, so a kept "notServed" is never asked again: the fresh ask is in agentCodeArrivalLane.test.tsx.
jest.mock('../../../utils/agent', () => ({ useAppAgent: () => ({ agent: undefined }) }))
jest.mock('../../../modules/connected-agents/hcp/hcpServed', () => ({
  ...jest.requireActual('../../../modules/connected-agents/hcp/hcpServed'),
  hcpServedKnown: () => mockServed,
}))
jest.mock('../../../modules/trust-tasks/module/vtaAgent', () => ({
  vtaAgent: {
    subscribe: (listener: () => void) => {
      mockListeners.add(listener)
      return () => mockListeners.delete(listener)
    },
    getState: () => ({ linkRestored: mockRestored }),
  },
}))

const VTA = 'did:webvh:abc:vta.example'
const KEY = `did:key:z6Mk${'h'.repeat(44)}`
const HCP = `https://link.trustoverip.org/t#_from=${KEY}&_id=3f2b8c1a-6d4e-4f5a-9b7c-8d9e0f1a2b3c&_type=%2Fvti%2Fflow%2Fhcp-connect%2F0.1`
const BASE = `https://link.trustoverip.org/t#_from=${KEY}&_id=abc&_exp=9999999999&_type=%2Fvti%2Fflow%2Fagent-connect%2F0.1`
const outside = { navigate: jest.fn() }
const navigation = { navigate: jest.fn() }
type Props = { lane: 'checking' | 'hcp' | 'base'; shown: boolean }
const arrive = (props: Props) =>
  renderHook(({ lane, shown }: Props) => useAgentCodeArrival(navigation as never, lane, shown), { initialProps: props })

beforeEach(() => {
  setAgentConnectEnabled(true)
  setHcpEnabled(true)
  takeAgentCode()
  mockVta = VTA
  mockRestored = true
  mockServed = { vtaDid: VTA, served: 'notServed', asks: 1 }
  navigation.navigate.mockClear()
})
afterAll(() => {
  takeAgentCode()
  setHcpEnabled(false)
  setAgentConnectEnabled(false)
})

it.each([
  ['an HCP code where the lane is served', HCP, 'hcp', Screens.HcpConnect],
  ['an agent-connect code where HCP is served', BASE, 'hcp', Screens.ConnectAgent],
  ['an agent-connect code where it is not', BASE, 'base', Screens.ConnectAgent],
] as const)('%s opens Connect with it, once', (_, code, lane, screen) => {
  openAgentCode(code, outside, 'person')
  const { result, rerender } = arrive({ lane, shown: true })
  expect(navigation.navigate.mock.calls).toEqual([[screen, { link: code }]])
  expect(result.current.refusal).toBeUndefined()
  rerender({ lane, shown: true })
  expect(navigation.navigate).toHaveBeenCalledTimes(1)
})

it("an HCP code with the plugin's _c=site takes the HCP path, the same as without it", () => {
  expect(connectRouteOf(`${HCP}&_c=site`)).toBe('hcp')
  expect(connectRouteOf(HCP)).toBe('hcp')
  // control: a part not named _… makes it not an HCP code, so it takes the base path.
  expect(connectRouteOf(`${HCP}&c=site`)).toBe('base')
})

it('a code that arrives while the tab is shown opens too', () => {
  arrive({ lane: 'base', shown: true })
  act(() => void openAgentCode(BASE, outside, 'person'))
  expect(navigation.navigate).toHaveBeenCalledWith(Screens.ConnectAgent, { link: BASE })
})

it('waits while the lane is being checked, then opens', () => {
  openAgentCode(HCP, outside, 'person')
  const { rerender } = arrive({ lane: 'checking', shown: true })
  expect(navigation.navigate).not.toHaveBeenCalled()
  expect(heldAgentCode()?.code).toBe(HCP)
  rerender({ lane: 'hcp', shown: true })
  expect(navigation.navigate).toHaveBeenCalledWith(Screens.HcpConnect, { link: HCP })
})

it('waits while another tab is shown, also when the tab is rebuilt, then opens', () => {
  openAgentCode(HCP, outside, 'person')
  const first = arrive({ lane: 'checking', shown: true })
  first.rerender({ lane: 'hcp', shown: false })
  first.unmount()
  expect(navigation.navigate).not.toHaveBeenCalled()
  arrive({ lane: 'hcp', shown: true })
  expect(navigation.navigate).toHaveBeenCalledWith(Screens.HcpConnect, { link: HCP })
})

it("waits for the phone's link to be restored: it never says there is no VTA too early", () => {
  mockRestored = false
  mockVta = undefined
  openAgentCode(BASE, outside, 'person')
  const { result } = arrive({ lane: 'base', shown: true })
  expect(result.current.refusal).toBeUndefined()
  expect(heldAgentCode()?.code).toBe(BASE)
  act(() => {
    mockRestored = true
    mockVta = VTA
    mockListeners.forEach((listener) => listener())
  })
  expect(navigation.navigate).toHaveBeenCalledWith(Screens.ConnectAgent, { link: BASE })
})

it("waits for the phone's link to be restored even where a VTA is already known", () => {
  mockRestored = false
  openAgentCode(BASE, outside, 'person')
  arrive({ lane: 'base', shown: true })
  expect(navigation.navigate).not.toHaveBeenCalled()
  act(() => {
    mockRestored = true
    mockListeners.forEach((listener) => listener())
  })
  expect(navigation.navigate).toHaveBeenCalledWith(Screens.ConnectAgent, { link: BASE })
})

it('no VTA linked: the code waits (the tab draws its own page), and opens once one is', () => {
  const code = BASE
  mockVta = undefined
  openAgentCode(code, outside, 'person')
  const { result, rerender } = arrive({ lane: 'base', shown: true })
  expect(result.current.refusal).toBeUndefined()
  expect(navigation.navigate).not.toHaveBeenCalled()
  expect(heldAgentCode()?.code).toBe(code)
  act(() => {
    mockVta = VTA
    mockListeners.forEach((listener) => listener())
  })
  rerender({ lane: 'hcp', shown: true })
  expect(navigation.navigate).toHaveBeenCalledWith(Screens.ConnectAgent, { link: BASE })
})

// The HCP side of this, whose outcome is the real lane's, is in agentCodeArrivalLane.test.tsx.
it('something else open on the tab: the code waits, and opens once it is closed', () => {
  const release = holdAgentCode()
  openAgentCode(BASE, outside, 'outside')
  const { result } = arrive({ lane: 'base', shown: true })
  expect(navigation.navigate).not.toHaveBeenCalled()
  act(() => release())
  expect(navigation.navigate.mock.calls).toEqual([[Screens.ConnectAgent, { link: BASE }]])
  expect(result.current.refusal).toBeUndefined()
})

it('a code scanned on the tab while another waits: only the scanned one opens', () => {
  const release = holdAgentCode()
  openAgentCode(HCP, outside, 'outside')
  const { result } = arrive({ lane: 'hcp', shown: true })
  act(() => {
    openConnectFor(navigation as never, BASE)
    release()
  })
  expect(navigation.navigate.mock.calls).toEqual([[Screens.ConnectAgent, { link: BASE }]])
  expect(heldAgentCode()).toBeUndefined()
  expect(result.current.refusal).toBeUndefined()
})

it('the words go when the phone moves to another VTA', () => {
  openAgentCode(HCP, outside, 'person')
  const { result } = arrive({ lane: 'base', shown: true })
  expect(result.current.refusal).toBe('notServed')
  act(() => {
    mockVta = 'did:webvh:other:vta.example'
    mockListeners.forEach((listener) => listener())
  })
  expect(result.current.refusal).toBeUndefined()
  // Nor are they said again when it moves back.
  act(() => {
    mockVta = VTA
    mockListeners.forEach((listener) => listener())
  })
  expect(result.current.refusal).toBeUndefined()
})

it.each([
  ['the VTA answered that it lacks the lane', { vtaDid: VTA, served: 'notServed', asks: 1 }, 'notServed'],
  ['the VTA gave no list', { vtaDid: VTA, served: 'failed', asks: 1 }, 'notChecked'],
  ['the answer kept is for another VTA', { vtaDid: 'did:webvh:other', served: 'notServed', asks: 1 }, 'notChecked'],
])('an HCP code where %s: says which, and never opens Connect', (_, served, why) => {
  mockServed = served
  openAgentCode(HCP, outside, 'person')
  const { result } = arrive({ lane: 'base', shown: true })
  expect(result.current.refusal).toBe(why)
  expect(navigation.navigate).not.toHaveBeenCalled()
})

it('a good code after a refused one takes the words away', () => {
  openAgentCode(HCP, outside, 'person')
  const { result } = arrive({ lane: 'base', shown: true })
  expect(result.current.refusal).toBe('notServed')
  act(() => void openAgentCode(BASE, outside, 'person'))
  expect(result.current.refusal).toBeUndefined()
  expect(navigation.navigate).toHaveBeenCalledWith(Screens.ConnectAgent, { link: BASE })
})

it('the words go when closed', () => {
  openAgentCode(HCP, outside, 'person')
  const { result } = arrive({ lane: 'base', shown: true })
  act(() => result.current.dismiss())
  expect(result.current.refusal).toBeUndefined()
})
