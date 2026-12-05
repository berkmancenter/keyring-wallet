/**
 * A Memory access code and the lane's own answer, with the REAL `useHcpLane` and `hcpServed` (IN-1283). The tab being
 * shown again asks again after a failed ask, in the same pass as `useAgentCodeArrival`: the lane drawn is still the
 * last answer's, and a code was refused a moment before the new answer came.
 */
import { act, renderHook } from '@testing-library/react-native'

import { heldAgentCode, openAgentCode, takeAgentCode } from '../../../modules/connected-agents/agentCode'
import { setAgentConnectEnabled } from '../../../modules/connected-agents/agentConnectFlag'
import { setHcpEnabled } from '../../../modules/connected-agents/hcp/hcpFlag'
import {
  checkHcpServed,
  HCP_LANE_TASKS,
  hcpServedKnown,
  resetHcpServedForTests,
} from '../../../modules/connected-agents/hcp/hcpServed'
import { useHcpLane } from '../../../modules/connected-agents/hcp/useHcpLane'
import { Screens } from '../../../types/navigators'
import { useAgentCodeArrival } from '../useAgentCodeArrival'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
const VTA = 'did:webvh:abc:vta.example'
let mockVta: string | undefined
const mockListeners = new Set<() => void>()
const mockServedTypes = jest.fn()
const mockServedTypesNow = jest.fn()
const mockAgent = {}
jest.mock('../../../utils/agent', () => ({ useAppAgent: () => ({ agent: mockAgent }) }))
jest.mock('../../../modules/connected-agents/ConnectedAgentsRoot', () => ({ administeredVtaDid: () => mockVta }))
jest.mock('../../../modules/trust-tasks/module/vtaAgent', () => ({
  vtaAgent: {
    subscribe: (listener: () => void) => {
      mockListeners.add(listener)
      return () => mockListeners.delete(listener)
    },
    getState: () => ({ linkRestored: true }),
    servedTypes: (...args: unknown[]) => mockServedTypes(...args),
    servedTypesNow: (...args: unknown[]) => mockServedTypesNow(...args),
  },
}))

const KEY = `did:key:z6Mk${'h'.repeat(44)}`
const HCP = `https://link.trustoverip.org/t#_from=${KEY}&_id=3f2b8c1a-6d4e-4f5a-9b7c-8d9e0f1a2b3c&_type=%2Fvti%2Fflow%2Fhcp-connect%2F0.1`
const navigation = { navigate: jest.fn() }
const tab = (shown = true) =>
  renderHook(({ on }: { on: boolean }) => useAgentCodeArrival(navigation as never, useHcpLane(on), on), {
    initialProps: { on: shown },
  })
/** The VTA's answer to the next ask, given when told to. */
const answers = () => {
  let answer: (types: readonly string[] | undefined) => void = () => undefined
  mockServedTypes.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
  return async (types: readonly string[] | undefined) => act(async () => answer(types))
}
const askedAndFailed = () => checkHcpServed(VTA, async () => undefined)

beforeEach(async () => {
  setAgentConnectEnabled(true)
  setHcpEnabled(true)
  takeAgentCode()
  resetHcpServedForTests()
  mockVta = VTA
  navigation.navigate.mockClear()
  mockServedTypes.mockReset()
  mockServedTypesNow.mockReset()
})
afterAll(() => {
  takeAgentCode()
  resetHcpServedForTests()
  setHcpEnabled(false)
  setAgentConnectEnabled(false)
})

it.each([
  ['it serves the lane: Connect opens', HCP_LANE_TASKS, undefined, 1, 0],
  [
    'it lacks the lane: asked once more, live, and says so',
    ['https://trusttasks.org/spec/auth/whoami/0.1'],
    'notServed',
    0,
    1,
  ],
  ['it fails again: says it could not be checked', undefined, 'notChecked', 0, 0],
] as const)(
  'an earlier ask failed, and the tab asks again; %s, and nothing is said before',
  async (_, types, why, opens, askedNow) => {
    mockServedTypesNow.mockImplementation(async () => types)
    await askedAndFailed()
    expect(hcpServedKnown()).toMatchObject({ vtaDid: VTA, served: 'failed', asks: 1 })
    const answer = answers()
    openAgentCode(HCP, { navigate: jest.fn() }, 'person')
    const { result } = tab()
    expect(result.current.refusal).toBeUndefined()
    expect(heldAgentCode()?.code).toBe(HCP)
    expect(navigation.navigate).not.toHaveBeenCalled()
    await answer(types)
    expect(result.current.refusal).toBe(why)
    expect(heldAgentCode()).toBeUndefined()
    expect(navigation.navigate).toHaveBeenCalledTimes(opens)
    if (opens) expect(navigation.navigate).toHaveBeenCalledWith(Screens.HcpConnect, { link: HCP })
    expect(mockServedTypesNow).toHaveBeenCalledTimes(askedNow)
  }
)

it('an earlier ask failed, the tab is shown again, and only then: the code waits for the new answer', async () => {
  await askedAndFailed()
  const { result, rerender } = tab(false)
  openAgentCode(HCP, { navigate: jest.fn() }, 'person')
  const answer = answers()
  rerender({ on: true })
  expect(result.current.refusal).toBeUndefined()
  await answer(HCP_LANE_TASKS)
  expect(navigation.navigate.mock.calls).toEqual([[Screens.HcpConnect, { link: HCP }]])
})

it('the answer comes and the lane drawn is the same as before: the code is not left waiting', async () => {
  await askedAndFailed()
  let answer: (types: undefined) => void = () => undefined
  const asked = checkHcpServed(VTA, () => new Promise((resolve) => (answer = resolve)))
  openAgentCode(HCP, { navigate: jest.fn() }, 'person')
  // The lane given here never changes, as when it is drawn only before the ask and after the answer.
  const { result } = renderHook(() => useAgentCodeArrival(navigation as never, 'base', true))
  expect(result.current.refusal).toBeUndefined()
  expect(heldAgentCode()?.code).toBe(HCP)
  await act(async () => {
    answer(undefined)
    await asked
  })
  expect(result.current.refusal).toBe('notChecked')
  expect(heldAgentCode()).toBeUndefined()
})

it('CONTROL: asked as often as it may be, with no list: says at once that it could not be checked', async () => {
  for (let i = 0; i < 3; i++) await askedAndFailed()
  openAgentCode(HCP, { navigate: jest.fn() }, 'person')
  const { result } = tab()
  expect(result.current.refusal).toBe('notChecked')
  expect(mockServedTypes).not.toHaveBeenCalled()
})

it('no VTA linked: the code waits; once one is, it opens where that VTA serves the lane', async () => {
  mockVta = undefined
  openAgentCode(HCP, { navigate: jest.fn() }, 'person')
  const { result } = tab()
  expect(heldAgentCode()?.code).toBe(HCP)
  const answer = answers()
  act(() => {
    mockVta = VTA
    mockListeners.forEach((listener) => listener())
  })
  expect(result.current.refusal).toBeUndefined()
  expect(navigation.navigate).not.toHaveBeenCalled()
  await answer(HCP_LANE_TASKS)
  expect(navigation.navigate.mock.calls).toEqual([[Screens.HcpConnect, { link: HCP }]])
})

describe('a VTA kept as not serving the lane, and a Memory access code arrives', () => {
  const WHOAMI = ['https://trusttasks.org/spec/auth/whoami/0.1']
  /** What the phone kept from an earlier ask: a list without the lane, as from before the VTA was upgraded. */
  const keptNotServed = () => checkHcpServed(VTA, async () => WHOAMI)

  it.each<[string, () => Promise<readonly string[] | undefined>, 'notServed' | undefined, number]>([
    ['now serves the lane: Connect opens, nothing is said', async () => HCP_LANE_TASKS, undefined, 1],
    ['still lacks the lane: says so', async () => WHOAMI, 'notServed', 0],
    [
      'cannot be asked: says it lacks the lane, as before the ask',
      () => Promise.reject(new Error('offline')),
      'notServed',
      0,
    ],
    ['gives no list: says it lacks the lane, as before the ask', async () => undefined, 'notServed', 0],
  ])('the VTA is asked once more, live; it %s', async (_, fresh, why, opens) => {
    await keptNotServed()
    expect(hcpServedKnown()).toMatchObject({ vtaDid: VTA, served: 'notServed' })
    mockServedTypesNow.mockImplementationOnce(fresh)
    openAgentCode(HCP, { navigate: jest.fn() }, 'person')
    const { result } = tab()
    await act(async () => undefined)
    expect(mockServedTypesNow).toHaveBeenCalledTimes(1)
    expect(mockServedTypesNow).toHaveBeenCalledWith(mockAgent)
    // The kept list is not what is asked again.
    expect(mockServedTypes).not.toHaveBeenCalled()
    expect(result.current.refusal).toBe(why)
    expect(heldAgentCode()).toBeUndefined()
    expect(navigation.navigate).toHaveBeenCalledTimes(opens)
    if (opens) expect(navigation.navigate).toHaveBeenCalledWith(Screens.HcpConnect, { link: HCP })
  })

  it('while the fresh answer is out, the code waits and nothing is said', async () => {
    await keptNotServed()
    let answer: (types: readonly string[]) => void = () => undefined
    mockServedTypesNow.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    openAgentCode(HCP, { navigate: jest.fn() }, 'person')
    const { result } = tab()
    expect(result.current.refusal).toBeUndefined()
    expect(heldAgentCode()?.code).toBe(HCP)
    expect(hcpServedKnown()).toMatchObject({ vtaDid: VTA, served: 'checking' })
    await act(async () => answer(HCP_LANE_TASKS))
    expect(navigation.navigate.mock.calls).toEqual([[Screens.HcpConnect, { link: HCP }]])
    expect(mockServedTypesNow).toHaveBeenCalledTimes(1)
  })

  it('CONTROL: a VTA kept as serving the lane is not asked again: Connect opens at once', async () => {
    await checkHcpServed(VTA, async () => HCP_LANE_TASKS)
    openAgentCode(HCP, { navigate: jest.fn() }, 'person')
    tab()
    await act(async () => undefined)
    expect(navigation.navigate.mock.calls).toEqual([[Screens.HcpConnect, { link: HCP }]])
    expect(mockServedTypesNow).not.toHaveBeenCalled()
    expect(mockServedTypes).not.toHaveBeenCalled()
  })

  it('CONTROL: a code that is not for Memory access does not ask the VTA again', async () => {
    await keptNotServed()
    const BASE = `https://link.trustoverip.org/t#_from=${KEY}&_id=abc&_exp=9999999999&_type=%2Fvti%2Fflow%2Fagent-connect%2F0.1`
    openAgentCode(BASE, { navigate: jest.fn() }, 'person')
    tab()
    await act(async () => undefined)
    expect(mockServedTypesNow).not.toHaveBeenCalled()
    expect(navigation.navigate).toHaveBeenCalledTimes(1)
  })
})
