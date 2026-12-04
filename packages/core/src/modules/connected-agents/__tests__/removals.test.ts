/** The removals of ended agents (removals.ts): one run per record, and its end told once. */
import { actWaitForTests } from '../actWait'
import { forgetGone, onRemovalEnded, removalsForTests, startRemoval } from '../removals'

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
  const told = jest.fn()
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
  const [gone, still] = [jest.fn(), jest.fn()]
  onRemovalEnded(gone)()
  onRemovalEnded(still)
  startRemoval('a', 'A', async () => ({ ok: true }))
  await settle()
  expect([gone.mock.calls.length, still.mock.calls.length]).toEqual([0, 1])
})

it('forgetting what is not there changes nothing', () => {
  expect(() => forgetGone(new Set(['a']))).not.toThrow()
})
