/**
 * The AI agents tab opens Connect with a code that came from outside, once its checks are in, or says why not
 * (`useAgentCodeArrival`). Until then the code waits, and is never dropped.
 */
import { act, renderHook } from '@testing-library/react-native'
import Toast from 'react-native-toast-message'

import { Screens } from '../../../types/navigators'
import { heldAgentCode, holdAgentCode, openAgentCode, takeAgentCode } from '../../../modules/connected-agents/agentCode'
import { setAgentConnectEnabled } from '../../../modules/connected-agents/agentConnectFlag'
import { setHcpEnabled } from '../../../modules/connected-agents/hcp/hcpFlag'
import { setVtaAskEnabled } from '../../../modules/trust-tasks/module/vtaAskFlow'
import * as vtiLinks from '../../../modules/trust-tasks/module/vtiLinks'
import { KeyringLinkError, myAgentLinkRoute, routeKeyringAgentLink } from '../../../modules/trust-tasks/module/vtiLinks'
import { connectRouteOf, openConnectFor, openWaitingVtaAsk } from '../connectRoute'
import { useAgentCodeArrival } from '../useAgentCodeArrival'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
jest.mock('react-native-toast-message', () => ({ __esModule: true, default: { show: jest.fn(), hide: jest.fn() } }))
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

// The lead's phone (12-06): "Connect an agent"'s scanner, pointed at a site's "which VTA?" code, said "This isn't a code
// for connecting an agent". It opens the screen the main scanner opens for that code, through the main scanner's entry.
describe('a site\'s "which VTA?" code on the AI agents scanner', () => {
  const SITE =
    'did:peer:2.Ez6LSqnPsQ1h1ZeJL4T5UojRfbiUMVTqnJ8M3yY9HHriE5tDx.Vz6MknXiLdXEHE9n8JM8x1dmkqucrVVZrYFFZFEoFa1He4FEs'
  const vtaAsk = () =>
    `https://link.trustoverip.org/t#_from=${SITE}&_id=OQyt0-RiESmbfGEqFQ0bpw&_exp=${Math.floor(Date.now() / 1000) + 300}&_label=Test%20site&_type=/vti/flow/vta-ask/0.1`
  const AGENT = {} as never
  // Each scan is its own screen: the scan id is new each time, and nothing else may differ.
  const withoutScanId = (calls: unknown[][]) =>
    JSON.parse(JSON.stringify(calls).replace(/"scanId":"[^"]+"/g, '"scanId":"*"'))
  /** The main scanner's route for `text`: its entry, and its route to the screen (utils/helpers.ts). */
  const mainScanner = async (text: string) => {
    const main = { navigate: jest.fn() }
    await routeKeyringAgentLink(text, AGENT, (destination) => {
      const { name, params } = myAgentLinkRoute(destination)
      main.navigate(name, params)
    })
    return main.navigate.mock.calls
  }

  beforeEach(() => setVtaAskEnabled(true))
  afterAll(() => setVtaAskEnabled(true))

  it('opens the "which VTA?" screen, with the route and params the main scanner gives it', async () => {
    const code = vtaAsk()
    expect(connectRouteOf(code)).toBe('vtaAsk')
    openConnectFor(navigation as never, code, { fromOwnScan: true, agent: AGENT })
    const main = await mainScanner(code)
    expect(main).toHaveLength(1)
    expect(withoutScanId(navigation.navigate.mock.calls)).toEqual(withoutScanId(main))
    // The screen it reaches, with the code: VtaAsk, as the main scanner's.
    expect(JSON.stringify(navigation.navigate.mock.calls[0])).toContain(`"screen":"${Screens.VtaAsk}"`)
    expect(JSON.stringify(navigation.navigate.mock.calls[0])).toContain(JSON.stringify(code))
    expect(navigation.navigate).not.toHaveBeenCalledWith(Screens.ConnectAgent, expect.anything())
  })

  it('pasted too, and a code that waited for the tab is dropped for it', () => {
    openAgentCode(BASE, outside, 'outside')
    openConnectFor(navigation as never, ` ${vtaAsk()} `, { agent: AGENT })
    expect(navigation.navigate).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(navigation.navigate.mock.calls[0])).toContain(`"screen":"${Screens.VtaAsk}"`)
    expect(heldAgentCode()).toBeUndefined()
  })

  it.each([
    ['a real pairing code', BASE, Screens.ConnectAgent],
    ['an HCP connect code', HCP, Screens.HcpConnect],
  ])('control: %s still takes its own path', (_what, code, screen) => {
    expect(connectRouteOf(code)).not.toBe('vtaAsk')
    openConnectFor(navigation as never, code, { agent: AGENT })
    expect(navigation.navigate.mock.calls).toEqual([[screen, { link: code }]])
  })

  it('control: with the "which VTA?" switch off, the main scanner does not open it either, and it takes the base path', async () => {
    setVtaAskEnabled(false)
    const code = vtaAsk()
    await expect(mainScanner(code)).rejects.toThrow()
    expect(connectRouteOf(code)).toBe('base')
    openConnectFor(navigation as never, code, { agent: AGENT })
    expect(navigation.navigate.mock.calls).toEqual([[Screens.ConnectAgent, { link: code }]])
  })
  it('without the agent yet: it waits, never takes the base path, and opens once the agent is ready', async () => {
    const code = vtaAsk()
    openConnectFor(navigation as never, code)
    expect(navigation.navigate).not.toHaveBeenCalled()
    openWaitingVtaAsk(undefined)
    expect(navigation.navigate).not.toHaveBeenCalled()
    openWaitingVtaAsk(AGENT)
    expect(withoutScanId(navigation.navigate.mock.calls)).toEqual(withoutScanId(await mainScanner(code)))
    // Once: nothing waits after it opened.
    openWaitingVtaAsk(AGENT)
    expect(navigation.navigate).toHaveBeenCalledTimes(1)
  })

  it('control: a code read after the waiting one replaces it', () => {
    openConnectFor(navigation as never, vtaAsk())
    openConnectFor(navigation as never, BASE)
    openWaitingVtaAsk(AGENT)
    expect(navigation.navigate.mock.calls).toEqual([[Screens.ConnectAgent, { link: BASE }]])
  })

  it("a code the main scanner's entry refuses says so, in the main scanner's words, and opens nothing", async () => {
    const show = jest.mocked(Toast.show)
    show.mockClear()
    const refused = jest
      .spyOn(vtiLinks, 'routeKeyringAgentLink')
      .mockRejectedValue(new KeyringLinkError('This code has expired. Ask for a new one.'))
    try {
      openConnectFor(navigation as never, vtaAsk(), { agent: AGENT })
      await act(async () => undefined)
      expect(refused).toHaveBeenCalledTimes(1)
      expect(navigation.navigate).not.toHaveBeenCalled()
      expect(show).toHaveBeenCalledTimes(1)
      expect(show.mock.calls[0][0]).toMatchObject({ type: 'warn', text2: 'This code has expired. Ask for a new one.' })
    } finally {
      refused.mockRestore()
    }
  })

  it('control: a code the entry opens shows no such words', async () => {
    const show = jest.mocked(Toast.show)
    show.mockClear()
    openConnectFor(navigation as never, vtaAsk(), { agent: AGENT })
    await act(async () => undefined)
    expect(navigation.navigate).toHaveBeenCalledTimes(1)
    expect(show).not.toHaveBeenCalled()
  })
})
