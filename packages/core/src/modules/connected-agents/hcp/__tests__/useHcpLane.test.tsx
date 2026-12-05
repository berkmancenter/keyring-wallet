/**
 * Which list the AI agents tab draws (Alberto, 2026-12-02: HCP only where the VTA serves it): asked of the VTA this
 * phone administers, again when it changes; "checking" until the answer for that VTA is in, then the HCP list or the
 * base list, and the base list whenever the answer is anything but "served".
 */
import { act, renderHook, waitFor } from '@testing-library/react-native'

import { setAgentConnectEnabled } from '../../agentConnectFlag'
import { setHcpEnabled } from '../hcpFlag'
import { HCP_DISCOVERY_TIMEOUT_MS, HCP_LANE_TASKS, resetHcpServedForTests } from '../hcpServed'
import { useHcpLane, useHcpPullRecheck } from '../useHcpLane'

const mockState = { vta: undefined as string | undefined, linkRestored: true }
const mockListeners = new Set<() => void>()
const mockServedTypes = jest.fn()
const mockServedTypesNow = jest.fn()
const mockAgent = { current: {} as object | undefined }

jest.mock('../../../trust-tasks/module/vtaAgent', () => ({
  vtaAgent: {
    // A new object on each change, as the controller's own state is: useSyncExternalStore reads its fields.
    getState: () => mockState,
    subscribe: (l: () => void) => {
      mockListeners.add(l)
      return () => mockListeners.delete(l)
    },
    servedTypes: (...args: unknown[]) => mockServedTypes(...args),
    servedTypesNow: (...args: unknown[]) => mockServedTypesNow(...args),
  },
}))
jest.mock('../../ConnectedAgentsRoot', () => ({ administeredVtaDid: (s: { vta?: string }) => s.vta }))
jest.mock('../../../../utils/agent', () => ({ useAppAgent: () => ({ agent: mockAgent.current }) }))

const VTA = 'did:webvh:abc:vta.example'
const FARM = 'did:webvh:def:farm.example'
const administer = (vta: string | undefined) =>
  act(() => {
    mockState.vta = vta
    for (const l of mockListeners) l()
  })

beforeEach(() => {
  resetHcpServedForTests()
  mockServedTypes.mockReset()
  mockServedTypesNow.mockReset()
  mockState.vta = VTA
  mockState.linkRestored = true
  mockAgent.current = {}
  setAgentConnectEnabled(true)
  setHcpEnabled(true)
})
afterEach(() => {
  setAgentConnectEnabled(false)
  setHcpEnabled(false)
})

describe('the AI agents tab follows what the VTA serves', () => {
  it('a VTA serving the lane: the HCP list, after a neutral check', async () => {
    let answer: (t: readonly string[]) => void = () => undefined
    mockServedTypes.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const { result } = renderHook(() => useHcpLane())
    expect(result.current).toBe('checking')
    await act(async () => answer(HCP_LANE_TASKS))
    expect(result.current).toBe('hcp')
    expect(mockServedTypes).toHaveBeenCalledTimes(1)
  })

  it('a VTA without it (a Farm image built without hcp): the base list', async () => {
    mockServedTypes.mockResolvedValue(['https://trusttasks.org/spec/auth/whoami/0.1'])
    const { result } = renderHook(() => useHcpLane())
    await waitFor(() => expect(result.current).toBe('base'))
  })

  it('discovery failing, or answering nothing: the base list', async () => {
    mockServedTypes.mockRejectedValue(new Error('no session'))
    const failing = renderHook(() => useHcpLane())
    await waitFor(() => expect(failing.result.current).toBe('base'))
    failing.unmount()
    resetHcpServedForTests()
    mockServedTypes.mockResolvedValue(undefined)
    const empty = renderHook(() => useHcpLane())
    await waitFor(() => expect(empty.result.current).toBe('base'))
  })

  it('discovery not answering in time: the base list, never stuck on checking', async () => {
    jest.useFakeTimers()
    try {
      mockServedTypes.mockReturnValue(new Promise(() => undefined))
      const { result } = renderHook(() => useHcpLane())
      expect(result.current).toBe('checking')
      await act(async () => {
        jest.advanceTimersByTime(HCP_DISCOVERY_TIMEOUT_MS)
      })
      expect(result.current).toBe('base')
    } finally {
      jest.useRealTimers()
    }
  })

  it('the administered VTA changes: asked again, and the tab follows the new answer', async () => {
    mockServedTypes.mockResolvedValueOnce(HCP_LANE_TASKS).mockResolvedValueOnce([])
    const { result } = renderHook(() => useHcpLane())
    await waitFor(() => expect(result.current).toBe('hcp'))
    await administer(FARM)
    await waitFor(() => expect(result.current).toBe('base'))
    expect(mockServedTypes).toHaveBeenCalledTimes(2)
  })

  it('no VTA administered: the base list, nothing asked', async () => {
    mockState.vta = undefined
    const { result } = renderHook(() => useHcpLane())
    expect(result.current).toBe('base')
    expect(mockServedTypes).not.toHaveBeenCalled()
  })

  it('the wallet agent not started yet: checking, then asked once it is', async () => {
    mockAgent.current = undefined
    mockServedTypes.mockResolvedValue(HCP_LANE_TASKS)
    const { result, rerender } = renderHook(() => useHcpLane())
    expect(result.current).toBe('checking')
    expect(mockServedTypes).not.toHaveBeenCalled()
    mockAgent.current = {}
    rerender({})
    await waitFor(() => expect(result.current).toBe('hcp'))
  })

  it('the VTA link not restored yet: checking, even with no VTA, so the base list never comes first', async () => {
    mockState.vta = undefined
    mockState.linkRestored = false
    mockServedTypes.mockResolvedValue(HCP_LANE_TASKS)
    const { result } = renderHook(() => useHcpLane())
    expect(result.current).toBe('checking')
    expect(mockServedTypes).not.toHaveBeenCalled()
    // Restored, with the HCP VTA: the HCP list, and the base list was never drawn.
    await act(async () => {
      mockState.linkRestored = true
      mockState.vta = VTA
      for (const l of mockListeners) l()
    })
    await waitFor(() => expect(result.current).toBe('hcp'))
  })

  it('CONTROL: restored with no VTA: the base list', async () => {
    mockState.vta = undefined
    mockState.linkRestored = false
    const { result } = renderHook(() => useHcpLane())
    expect(result.current).toBe('checking')
    await act(async () => {
      mockState.linkRestored = true
      for (const l of mockListeners) l()
    })
    expect(result.current).toBe('base')
  })

  it('no list the first time: the base list; shown again, asked again, and the answer followed', async () => {
    mockServedTypes.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(HCP_LANE_TASKS)
    const { result, rerender } = renderHook(({ focused }: { focused: boolean }) => useHcpLane(focused), {
      initialProps: { focused: true },
    })
    await waitFor(() => expect(result.current).toBe('base'))
    rerender({ focused: false })
    rerender({ focused: true })
    await waitFor(() => expect(result.current).toBe('hcp'))
    expect(mockServedTypes).toHaveBeenCalledTimes(2)
  })

  it('CONTROL: a definite "not served" is not asked again when the tab is shown again', async () => {
    mockServedTypes.mockResolvedValue(['https://trusttasks.org/spec/auth/whoami/0.1'])
    const { result, rerender } = renderHook(({ focused }: { focused: boolean }) => useHcpLane(focused), {
      initialProps: { focused: true },
    })
    await waitFor(() => expect(result.current).toBe('base'))
    rerender({ focused: false })
    rerender({ focused: true })
    await act(async () => undefined)
    expect(mockServedTypes).toHaveBeenCalledTimes(1)
  })

  it('CONTROL: HCP off (agent connect off): the base list, nothing asked', async () => {
    setAgentConnectEnabled(false)
    mockServedTypes.mockResolvedValue(HCP_LANE_TASKS)
    const { result } = renderHook(() => useHcpLane())
    expect(result.current).toBe('base')
    expect(mockServedTypes).not.toHaveBeenCalled()
  })
})

describe('a pull to refresh asks a VTA kept as "not served" again, live', () => {
  const WHOAMI = ['https://trusttasks.org/spec/auth/whoami/0.1']
  /** The tab, shown, and its pull; every lane drawn is recorded. */
  const tab = async (kept: readonly string[]) => {
    mockServedTypes.mockResolvedValue(kept)
    const drawn: string[] = []
    const hook = renderHook(
      ({ focused }: { focused: boolean }) => {
        const lane = useHcpLane(focused)
        drawn.push(lane)
        return { lane, pull: useHcpPullRecheck() }
      },
      { initialProps: { focused: true } }
    )
    await waitFor(() => expect(hook.result.current.lane).not.toBe('checking'))
    drawn.length = 0
    return { ...hook, drawn }
  }

  it('the VTA now serves the lane: the HCP list comes in, and the list shown never goes blank meanwhile', async () => {
    const { result, drawn } = await tab(WHOAMI)
    expect(result.current.lane).toBe('base')
    let answer: (types: readonly string[]) => void = () => undefined
    mockServedTypesNow.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    await act(async () => result.current.pull())
    expect(mockServedTypesNow).toHaveBeenCalledTimes(1)
    expect(mockServedTypesNow).toHaveBeenCalledWith(mockAgent.current)
    expect(result.current.lane).toBe('base')
    await act(async () => answer(HCP_LANE_TASKS))
    expect(result.current.lane).toBe('hcp')
    expect(drawn).not.toContain('checking')
    // The kept list was asked only for the first draw.
    expect(mockServedTypes).toHaveBeenCalledTimes(1)
  })

  it.each<[string, () => Promise<readonly string[] | undefined>]>([
    ['still without the lane', async () => WHOAMI],
    ['cannot be asked', () => Promise.reject(new Error('offline'))],
    ['gives no list', async () => undefined],
  ])('the VTA %s: the base list stays, after one live ask', async (_, fresh) => {
    const { result, drawn } = await tab(WHOAMI)
    mockServedTypesNow.mockImplementationOnce(fresh)
    await act(async () => result.current.pull())
    expect(result.current.lane).toBe('base')
    expect(drawn).not.toContain('checking')
    expect(drawn).not.toContain('hcp')
    expect(mockServedTypesNow).toHaveBeenCalledTimes(1)
  })

  it('CONTROL: a VTA kept as serving the lane is not asked again on a pull', async () => {
    const { result } = await tab(HCP_LANE_TASKS)
    expect(result.current.lane).toBe('hcp')
    await act(async () => result.current.pull())
    expect(result.current.lane).toBe('hcp')
    expect(mockServedTypesNow).not.toHaveBeenCalled()
  })

  it('CONTROL: shown again, with no pull, asks nothing live', async () => {
    const { result, rerender } = await tab(WHOAMI)
    rerender({ focused: false })
    rerender({ focused: true })
    await act(async () => undefined)
    expect(result.current.lane).toBe('base')
    expect(mockServedTypesNow).not.toHaveBeenCalled()
  })
})
