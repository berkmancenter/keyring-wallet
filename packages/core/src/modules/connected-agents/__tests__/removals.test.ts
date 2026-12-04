/** The removals of ended agents (removals.ts): one run per record, and its end told once. */
import { act, renderHook } from '@testing-library/react-native'

import { actWaitForTests } from '../actWait'
import {
  dropRemovalReason,
  dropRemovalReasons,
  onRemovalEnded,
  removalsForTests,
  removalsOf,
  settleGone,
  startRemoval,
  useRemovals,
} from '../removals'

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
beforeEach(() => {
  removalsForTests()
  actWaitForTests()
})
afterAll(() => {
  removalsForTests()
  actWaitForTests()
})

it('asked twice while it runs: sent once, and its end told once', async () => {
  let answer: (value: { ok: true }) => void = () => undefined
  const remove = jest.fn(() => new Promise<{ ok: true }>((resolve) => (answer = resolve)))
  const told = jest.fn(() => true)
  onRemovalEnded(told)
  startRemoval('a', 'A', remove)
  startRemoval('a', 'A', remove)
  expect(remove).toHaveBeenCalledTimes(1)
  answer({ ok: true })
  await settle()
  expect(told.mock.calls).toEqual([['a', undefined]])
})

it('CONTROL: once it has ended, it can be asked again', async () => {
  const remove = jest.fn(async () => ({ ok: false as const, code: 'unreachable' as const }))
  startRemoval('a', 'A', remove)
  await settle()
  startRemoval('a', 'A', remove)
  expect(remove).toHaveBeenCalledTimes(2)
  await settle()
})

it('a listener that stopped is not told; another still is', async () => {
  const [gone, still] = [jest.fn(() => true), jest.fn(() => true)]
  onRemovalEnded(gone)()
  onRemovalEnded(still)
  startRemoval('a', 'A', async () => ({ ok: true }))
  await settle()
  expect([gone.mock.calls.length, still.mock.calls.length]).toEqual([0, 1])
})

it('settling what is not there changes nothing', () => {
  expect(() => settleGone(new Set(['a']))).not.toThrow()
})

const REFUSED = { ok: false as const, code: 'unreachable' as const }

describe('a line no screen drew', () => {
  it('is told to the next screen that draws that agent, once', async () => {
    startRemoval('a', 'A', async () => REFUSED)
    await settle()
    const other = jest.fn(() => false)
    onRemovalEnded(other)
    const list = jest.fn(() => true)
    onRemovalEnded(list)
    expect(list.mock.calls).toEqual([['a', expect.objectContaining({ key: expect.any(String) })]])
    const later = jest.fn(() => true)
    onRemovalEnded(later)
    expect(later).not.toHaveBeenCalled()
  })

  it('is kept while only a screen of another agent is listening', async () => {
    onRemovalEnded((id) => id === 'b')
    startRemoval('a', 'A', async () => REFUSED)
    await settle()
    const list = jest.fn(() => true)
    onRemovalEnded(list)
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('goes when the agent is removed again', async () => {
    startRemoval('a', 'A', async () => REFUSED)
    await settle()
    startRemoval('a', 'A', async () => ({ ok: true }))
    await settle()
    const list = jest.fn(() => true)
    onRemovalEnded(list)
    expect(list).not.toHaveBeenCalled()
  })

  it('goes when the agent is connected again, and only that one', async () => {
    startRemoval('a', 'A', async () => REFUSED)
    startRemoval('b', 'B', async () => REFUSED)
    await settle()
    dropRemovalReason('a')
    const list = jest.fn(() => true)
    onRemovalEnded(list)
    expect(list.mock.calls).toEqual([['b', expect.anything()]])
  })

  it('goes when the wallet locks; what runs still cannot be sent twice', async () => {
    startRemoval('a', 'A', async () => REFUSED)
    await settle()
    const running = jest.fn(() => new Promise<typeof REFUSED>(() => undefined))
    startRemoval('b', 'B', running)
    dropRemovalReasons()
    startRemoval('b', 'B', running)
    expect(running).toHaveBeenCalledTimes(1)
    const list = jest.fn(() => true)
    onRemovalEnded(list)
    expect(list).not.toHaveBeenCalled()
  })

  it.each([
    ['the wallet locked meanwhile: the list is not told', true, 0],
    ['CONTROL, no lock: it is', false, 1],
  ])('a Remove that fails after it was started; %s, and it was sent once', async (_, lock, times) => {
    let answer: (value: typeof REFUSED) => void = () => undefined
    const remove = jest.fn(() => new Promise<typeof REFUSED>((resolve) => (answer = resolve)))
    startRemoval('a', 'A', remove)
    if (lock) dropRemovalReasons()
    startRemoval('a', 'A', remove)
    answer(REFUSED)
    await settle()
    const list = jest.fn(() => true)
    onRemovalEnded(list)
    expect(list).toHaveBeenCalledTimes(times)
    expect(remove).toHaveBeenCalledTimes(1)
  })

  it('a Remove started after a lock keeps its reason as any other', async () => {
    dropRemovalReasons()
    startRemoval('a', 'A', async () => REFUSED)
    await settle()
    const list = jest.fn(() => true)
    onRemovalEnded(list)
    expect(list).toHaveBeenCalledTimes(1)
  })

  it('CONTROL: one a screen drew is not told again, and neither is a removal that went through', async () => {
    const stop = onRemovalEnded(() => true)
    startRemoval('a', 'A', async () => REFUSED)
    await settle()
    stop()
    startRemoval('b', 'B', async () => ({ ok: true }))
    await settle()
    const list = jest.fn(() => true)
    onRemovalEnded(list)
    expect(list).not.toHaveBeenCalled()
  })
})

describe('another wallet agent, or another VTA', () => {
  const wallet = {}
  it.each([
    ['the wallet was locked and opened again', {}, 'did:web:vta'],
    ['another VTA', wallet, 'did:web:other'],
  ])('%s: nothing is busy, it can be asked again, and the run before ends unheard', async (_, agent, vtaDid) => {
    removalsOf(wallet, 'did:web:vta')
    let answer: (value: typeof REFUSED) => void = () => undefined
    const before = jest.fn(() => new Promise<typeof REFUSED>((resolve) => (answer = resolve)))
    const told = jest.fn(() => true)
    onRemovalEnded(told)
    const { result } = renderHook(() => useRemovals())
    act(() => startRemoval('a', 'A', before))
    expect([...result.current.busy]).toEqual(['a'])
    act(() => removalsOf(agent, vtaDid))
    expect([...result.current.busy]).toEqual([])
    const after = jest.fn(() => new Promise<typeof REFUSED>(() => undefined))
    act(() => startRemoval('a', 'A', after))
    expect(after).toHaveBeenCalledTimes(1)
    await act(async () => {
      answer(REFUSED)
      await settle()
    })
    expect(told).not.toHaveBeenCalled()
    expect([...result.current.busy]).toEqual(['a'])
    // Nor is its line kept for a screen that comes later.
    const later = jest.fn(() => true)
    onRemovalEnded(later)
    expect(later).not.toHaveBeenCalled()
  })

  it('CONTROL: the same two, as when the tab is left and rebuilt: still busy, and not sent again', () => {
    removalsOf(wallet, 'did:web:vta')
    const remove = jest.fn(() => new Promise<typeof REFUSED>(() => undefined))
    const { result } = renderHook(() => useRemovals())
    act(() => startRemoval('a', 'A', remove))
    act(() => removalsOf(wallet, 'did:web:vta'))
    expect([...result.current.busy]).toEqual(['a'])
    act(() => startRemoval('a', 'A', remove))
    expect(remove).toHaveBeenCalledTimes(1)
  })
})
