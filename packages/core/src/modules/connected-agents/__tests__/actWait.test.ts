/**
 * actWait.ts (Alberto, 283.14: "Yes, ~25 s limit"): a sheet's act raced against its wait, and one run per act.
 */
import { ACT_SHEET_WAIT_MS, actWaitForTests, isRunning, oneRun, withinSheetWait } from '../actWait'

const held = <T>() => {
  let release: (value: T) => void = () => undefined
  const promise = new Promise<T>((resolve) => (release = resolve))
  return { promise, release }
}

beforeEach(() => {
  jest.useFakeTimers()
  actWaitForTests()
})
afterEach(() => jest.useRealTimers())

describe('withinSheetWait', () => {
  it('about 25 s', () => {
    expect(ACT_SHEET_WAIT_MS).toBe(25_000)
  })

  it('an act that answers within the wait: done, with its answer', async () => {
    const act = held<string>()
    const raced = withinSheetWait(act.promise)
    await jest.advanceTimersByTimeAsync(ACT_SHEET_WAIT_MS - 1)
    act.release('kept')
    await expect(raced).resolves.toEqual({ done: true, value: 'kept' })
  })

  it('an act that outlasts the wait: not done, with the run that goes on and answers later', async () => {
    const act = held<string>()
    const raced = withinSheetWait(act.promise)
    await jest.advanceTimersByTimeAsync(ACT_SHEET_WAIT_MS)
    const answer = await raced
    expect(answer.done).toBe(false)
    act.release('kept late')
    await expect((answer as { later: Promise<string> }).later).resolves.toBe('kept late')
  })
})

describe('oneRun', () => {
  it('a second ask while one runs joins it: one start, one answer for both', async () => {
    const act = held<string>()
    const start = jest.fn(() => act.promise)
    const first = oneRun('keepConnected|a', start)
    const second = oneRun('keepConnected|a', start)
    expect(start).toHaveBeenCalledTimes(1)
    expect(isRunning('keepConnected|a')).toBe(true)
    act.release('kept')
    await expect(Promise.all([first, second])).resolves.toEqual(['kept', 'kept'])
  })

  it('once it has ended, the next ask starts another run', async () => {
    const start = jest.fn(async () => 'kept')
    await oneRun('extend|a', start)
    expect(isRunning('extend|a')).toBe(false)
    await oneRun('extend|a', start)
    expect(start).toHaveBeenCalledTimes(2)
  })

  it('CONTROL: another agent, or another act, is its own run', async () => {
    const act = held<string>()
    const start = jest.fn(() => act.promise)
    void oneRun('extend|a', start)
    void oneRun('extend|b', start)
    void oneRun('keepConnected|a', start)
    expect(start).toHaveBeenCalledTimes(3)
    act.release('done')
  })

  it('a run that fails ends too, and is not joined afterwards', async () => {
    const start = jest.fn(async () => {
      throw new Error('the VTA did not answer')
    })
    await expect(oneRun('extend|a', start)).rejects.toThrow('the VTA did not answer')
    expect(isRunning('extend|a')).toBe(false)
  })
})
