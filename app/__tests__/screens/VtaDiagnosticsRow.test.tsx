/**
 * The Developer screen's VTA line under Diagnostics: the administered VTA's version, read once when shown and again on
 * "Check again", and the HCP answer already kept for it. It never starts an HCP check, and with no VTA it reads nothing.
 */
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../__mocks__/helpers/app'
import VtaDiagnosticsRow from '../../src/screens/VtaDiagnosticsRow'

const VTA = 'did:webvh:example.org:vta'
const OTHER_VTA = 'did:webvh:example.org:other-vta'

// The administered VTA: a fake vtaAgent store whose state the tests set.
let mockVtaState: { link: { kind: string; vtaDid?: string } } = { link: { kind: 'linked', vtaDid: VTA } }
const mockVtaListeners = new Set<() => void>()
// The kept HCP answer: a fake store whose value the tests set. `served` is `unknown` so a test can hand it a value
// the row does not know.
let mockKept: { vtaDid: string | undefined; served: unknown; asks: number } = {
  vtaDid: undefined,
  served: 'notServed',
  asks: 0,
}
const mockHcpListeners = new Set<() => void>()
const mockAgentVersion = jest.fn<Promise<string | undefined>, [unknown, string]>()
const mockCheckHcpServed = jest.fn()

jest.mock('@bifold/core', () => ({
  ...jest.requireActual('@bifold/core'),
  agentVersion: (agent: unknown, vtaDid: string) => mockAgentVersion(agent, vtaDid),
  vtaAgent: {
    subscribe: (listener: () => void) => {
      mockVtaListeners.add(listener)
      return () => mockVtaListeners.delete(listener)
    },
    getState: () => mockVtaState,
  },
  hcpServedKnown: () => mockKept,
  subscribeHcpServed: (listener: () => void) => {
    mockHcpListeners.add(listener)
    return () => mockHcpListeners.delete(listener)
  },
  // Spied on so a test can show the row never starts an HCP check.
  checkHcpServed: (...args: unknown[]) => mockCheckHcpServed(...args),
}))

const id = (key: string) => `com.ariesbifold:id/${key}`

const keep = (vtaDid: string | undefined, served: unknown) => {
  mockKept = { vtaDid, served, asks: 0 }
  for (const listener of mockHcpListeners) listener()
}

const show = async () => {
  const tree = render(
    <BasicAppContext>
      <VtaDiagnosticsRow />
    </BasicAppContext>
  )
  // Let the version read on mount settle.
  await act(async () => {})
  return tree
}

const text = (tree: ReturnType<typeof render>, key: string) =>
  [tree.getByTestId(id(key)).props.children].flat().join('')

describe('the Developer VTA line', () => {
  beforeEach(() => {
    mockVtaState = { link: { kind: 'linked', vtaDid: VTA } }
    mockKept = { vtaDid: undefined, served: 'notServed', asks: 0 }
    mockAgentVersion.mockReset()
    mockCheckHcpServed.mockReset()
  })

  test('shows the version the VTA gives, read once when shown', async () => {
    mockAgentVersion.mockResolvedValue('0.90.0')
    const tree = await show()
    expect(text(tree, 'DeveloperVtaVersion')).toBe('0.90.0')
    expect(mockAgentVersion).toHaveBeenCalledTimes(1)
    expect(mockAgentVersion.mock.calls[0][1]).toBe(VTA)
  })

  test('shows "unknown" when no version comes back', async () => {
    mockAgentVersion.mockResolvedValue(undefined)
    const tree = await show()
    expect(text(tree, 'DeveloperVtaVersion')).toBe('unknown')
  })

  test.each([
    ['served', 'served'],
    ['notServed', 'not served'],
    ['failed', 'no answer'],
    ['checking', 'checking'],
  ])('shows the kept HCP answer %s as "%s"', async (served, words) => {
    mockAgentVersion.mockResolvedValue('0.90.0')
    keep(VTA, served)
    const tree = await show()
    expect(text(tree, 'DeveloperVtaHcp')).toBe(words)
    expect(mockCheckHcpServed).not.toHaveBeenCalled()
  })

  test('follows the kept HCP answer when it changes', async () => {
    mockAgentVersion.mockResolvedValue('0.90.0')
    keep(VTA, 'checking')
    const tree = await show()
    expect(text(tree, 'DeveloperVtaHcp')).toBe('checking')
    act(() => keep(VTA, 'served'))
    expect(text(tree, 'DeveloperVtaHcp')).toBe('served')
  })

  test('an answer kept for another VTA reads "not checked yet"', async () => {
    mockAgentVersion.mockResolvedValue('0.90.0')
    keep(OTHER_VTA, 'served')
    const tree = await show()
    expect(text(tree, 'DeveloperVtaHcp')).toBe('not checked yet')
    expect(mockCheckHcpServed).not.toHaveBeenCalled()
  })

  test('a kept value the line does not know reads "not checked yet", never the raw value', async () => {
    mockAgentVersion.mockResolvedValue('0.90.0')
    keep(VTA, 'unknown')
    const tree = await show()
    expect(text(tree, 'DeveloperVtaHcp')).toBe('not checked yet')
    expect(tree.queryByText(/unknown/)).toBeNull()
  })

  test('with no VTA it says "no VTA linked" and reads nothing', async () => {
    mockVtaState = { link: { kind: 'none' } }
    keep(VTA, 'served')
    const tree = await show()
    expect(text(tree, 'DeveloperVtaNone')).toBe('no VTA linked')
    expect(tree.queryByTestId(id('DeveloperVtaVersion'))).toBeNull()
    expect(tree.queryByTestId(id('DeveloperVtaHcp'))).toBeNull()
    expect(tree.queryByTestId(id('DeveloperVtaCheckAgain'))).toBeNull()
    expect(mockAgentVersion).not.toHaveBeenCalled()
    expect(mockCheckHcpServed).not.toHaveBeenCalled()
  })

  test('"Check again" reads the version once more, and shows the new answer', async () => {
    mockAgentVersion.mockResolvedValueOnce('0.89.0').mockResolvedValueOnce('0.90.0')
    const tree = await show()
    expect(text(tree, 'DeveloperVtaVersion')).toBe('0.89.0')
    expect(mockAgentVersion).toHaveBeenCalledTimes(1)
    fireEvent.press(tree.getByTestId(id('DeveloperVtaCheckAgain')))
    await act(async () => {})
    expect(mockAgentVersion).toHaveBeenCalledTimes(2)
    expect(text(tree, 'DeveloperVtaVersion')).toBe('0.90.0')
  })
})
