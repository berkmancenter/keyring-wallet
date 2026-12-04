/** A code that waited too long is forgotten when the wallet locks, and when it is unlocked; one in its time still waits. */
import { renderHook } from '@testing-library/react-native'

import {
  AGENT_CODE_HELD_MS,
  heldAgentCode,
  openAgentCode,
  takeAgentCode,
} from '../../modules/connected-agents/agentCode'
import { setAgentConnectEnabled } from '../../modules/connected-agents/agentConnectFlag'
import { onRemovalEnded, removalsForTests, startRemoval } from '../../modules/connected-agents/removals'
import { useForgetExpiredAgentCode } from '../useForgetExpiredAgentCode'

const KEY = `did:key:z6Mk${'h'.repeat(44)}`
const BASE = `https://link.trustoverip.org/t#_from=${KEY}&_id=abc&_exp=9999999999&_type=%2Fvti%2Fflow%2Fagent-connect%2F0.1`
const waiting = (age: number) => openAgentCode(BASE, { navigate: jest.fn() }, 'person', Date.now() - age)
const OLD = AGENT_CODE_HELD_MS + 60_000

beforeEach(() => {
  setAgentConnectEnabled(true)
  takeAgentCode()
})
afterAll(() => {
  takeAgentCode()
  setAgentConnectEnabled(false)
})

it.each([
  ['an old one is forgotten', OLD, undefined],
  ['CONTROL: one in its time still waits', 1000, BASE],
])('the wallet locks (the tabs go): %s', (_, age, left) => {
  const { unmount } = renderHook(() => useForgetExpiredAgentCode(true))
  waiting(age)
  unmount()
  expect(heldAgentCode()?.code).toBe(left)
})

const outside = () => openAgentCode(BASE, { navigate: jest.fn() }, 'outside', Date.now())

it('the wallet locks (the tabs go): a link from outside ends with it, however new', () => {
  const { unmount } = renderHook(() => useForgetExpiredAgentCode(true))
  outside()
  unmount()
  expect(heldAgentCode()).toBeUndefined()
})

it('the wallet locks with the tabs kept: a link from outside ends with it; the same, unlocked, still waits', () => {
  const { rerender } = renderHook(({ unlocked }: { unlocked: boolean }) => useForgetExpiredAgentCode(unlocked), {
    initialProps: { unlocked: true },
  })
  outside()
  rerender({ unlocked: true })
  expect(heldAgentCode()?.code).toBe(BASE)
  rerender({ unlocked: false })
  expect(heldAgentCode()).toBeUndefined()
})

it('the wallet locks with the tabs kept: an old one is forgotten', () => {
  const { rerender } = renderHook(({ unlocked }: { unlocked: boolean }) => useForgetExpiredAgentCode(unlocked), {
    initialProps: { unlocked: true },
  })
  waiting(OLD)
  rerender({ unlocked: false })
  expect(heldAgentCode()).toBeUndefined()
})

it('the wallet is unlocked: an old one is forgotten, with nothing said', () => {
  waiting(OLD)
  renderHook(() => useForgetExpiredAgentCode(true))
  expect(heldAgentCode()).toBeUndefined()
})

describe('why a Remove failed unseen', () => {
  const failUnseen = async () => {
    startRemoval('a', 'A', async () => ({ ok: false, code: 'unreachable' }))
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
  }
  const told = () => {
    const list = jest.fn(() => true)
    onRemovalEnded(list)()
    return list.mock.calls.length
  }
  beforeEach(() => removalsForTests())
  afterAll(() => removalsForTests())

  it('is not kept once the wallet locks', async () => {
    const { rerender } = renderHook(({ unlocked }: { unlocked: boolean }) => useForgetExpiredAgentCode(unlocked), {
      initialProps: { unlocked: true },
    })
    await failUnseen()
    rerender({ unlocked: false })
    expect(told()).toBe(0)
  })

  it('CONTROL: unlocked, it is', async () => {
    renderHook(() => useForgetExpiredAgentCode(true))
    await failUnseen()
    expect(told()).toBe(1)
  })
})
