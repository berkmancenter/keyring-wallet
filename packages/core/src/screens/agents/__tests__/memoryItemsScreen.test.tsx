/**
 * A memory's screen and "Add to my profile" wired (plan §3.19, step 7.31 part 2): `MemoryItemsScreen` over the real
 * hooks (`useMemoryItems`, `useMemoryBoundToAgent`) and fake services, with the HCP lane and the HCP actions faked
 * (`useHcpLane`'s discovery and `useHcpActions`' save have their own suites).
 *
 * - The memory's items are listed; "Add to my profile" shows only on a memory bound to one of this phone's agents
 *   (CONTROL: an unbound one), and only where the VTA serves HCP (CONTROL: a VTA that does not).
 * - The sheet's "Add" calls only "Add a note"'s save (`useHcpActions().newMemory`) with the words as changed and the
 *   app's language; nothing is sent before it, and "Don't add" sends nothing.
 * - "Your memories": a row opens this screen for that memory, titled by its name (an unnamed one has none).
 */
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import {
  ConnectedAgentsProvider,
  type ConnectedAgentsServices,
} from '../../../modules/connected-agents/ConnectedAgentsProvider'
import type { HcpAddMemoryInput, HcpAddMemoryResult } from '../../../modules/connected-agents/hcp/newMemory'
import type { MemoryItemsResult } from '../../../modules/connected-agents/memoryItems'
import { agentRecord } from '../../../modules/connected-agents/testing/fixtures'
import { Screens } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import AgentMemoriesScreen from '../AgentMemoriesScreen'
import MemoryItemsScreen from '../MemoryItemsScreen'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
const mockLane: { current: 'checking' | 'hcp' | 'base' } = { current: 'hcp' }
jest.mock('../../../modules/connected-agents/hcp/useHcpLane', () => ({ useHcpLane: () => mockLane.current }))
const mockNewMemory = jest.fn<Promise<HcpAddMemoryResult>, [HcpAddMemoryInput]>()
jest.mock('../../../modules/connected-agents/hcp/hooks', () => ({
  useHcpActions: () => ({ newMemory: mockNewMemory, revoke: jest.fn(), remove: jest.fn() }),
}))

const id = (key: string) => testIdWithKey(key)
const VTA = 'did:webvh:vta.example:owner'
const BOUND = 'keyring-memory-educat1on'
const UNBOUND = 'keyring-memory-unb0und00'

const ITEMS: MemoryItemsResult = {
  ok: true,
  items: [
    { key: 'user/diet', title: 'Diet', text: 'Vegetarian since 2019', updatedAt: '2026-12-02T10:00:00Z' },
    { key: 'user/note-abcdefghij', text: 'I prefer mornings.', updatedAt: '2026-12-01T10:00:00Z' },
  ],
}

function services(over: Partial<ConnectedAgentsServices> = {}): ConnectedAgentsServices {
  return {
    vtaDid: VTA,
    clock: () => Date.now(),
    listConnections: jest.fn(async () => [agentRecord({ vtaDid: VTA, memoryContexts: [BOUND], state: 'active' })]),
    listMemoryItems: jest.fn(async () => ITEMS),
    ...over,
  } as unknown as ConnectedAgentsServices
}

const screen = (memoryId: string, given = services()) =>
  render(
    <BasicAppContext>
      <ConnectedAgentsProvider services={given}>
        <MemoryItemsScreen
          {...({
            route: { params: { memoryId, name: 'Education' } },
            navigation: {},
          } as unknown as React.ComponentProps<typeof MemoryItemsScreen>)}
        />
      </ConnectedAgentsProvider>
    </BasicAppContext>
  )

beforeEach(() => {
  mockLane.current = 'hcp'
  mockNewMemory.mockReset()
})

describe('MemoryItemsScreen', () => {
  it("lists the memory's items, read for that memory", async () => {
    const given = services()
    const view = screen(BOUND, given)
    await waitFor(() => expect(view.getAllByTestId(id('MemoryItemRow'))).toHaveLength(2))
    expect(given.listMemoryItems).toHaveBeenCalledWith(BOUND)
    expect(view.getByText('Vegetarian since 2019')).toBeTruthy()
  })

  it('a read that fails says so, and "Try again" reads it again', async () => {
    const listMemoryItems = jest.fn(async (): Promise<MemoryItemsResult> => ({ ok: false }))
    const view = screen(BOUND, services({ listMemoryItems }))
    await waitFor(() => expect(view.getByText('ConnectedAgents.SlotItemsFailed')).toBeTruthy())
    listMemoryItems.mockResolvedValueOnce(ITEMS)
    await act(async () => {
      fireEvent.press(view.getByTestId(id('MemoryItemsTryAgain')))
    })
    await waitFor(() => expect(view.getAllByTestId(id('MemoryItemRow'))).toHaveLength(2))
    expect(listMemoryItems).toHaveBeenCalledTimes(2)
  })

  it('an item in a memory bound to one of this phone\'s agents, on a VTA serving HCP, offers "Add to my profile"', async () => {
    const view = screen(BOUND)
    await waitFor(() => expect(view.getAllByTestId(id('MemoryItemAddToProfile'))).toHaveLength(2))
  })

  it('CONTROL: a memory bound to no agent offers it on no item', async () => {
    const view = screen(UNBOUND)
    await waitFor(() => expect(view.getAllByTestId(id('MemoryItemRow'))).toHaveLength(2))
    // Let the records' read finish too, so the absence is not just "not read yet".
    await act(async () => undefined)
    expect(view.queryByTestId(id('MemoryItemAddToProfile'))).toBeNull()
  })

  it('CONTROL: records that cannot be read offer it on no item', async () => {
    const view = screen(
      BOUND,
      services({
        listConnections: jest.fn(async () => {
          throw new Error('store')
        }),
      })
    )
    await waitFor(() => expect(view.getAllByTestId(id('MemoryItemRow'))).toHaveLength(2))
    await act(async () => undefined)
    expect(view.queryByTestId(id('MemoryItemAddToProfile'))).toBeNull()
  })

  it.each(['base', 'checking'] as const)(
    'CONTROL: where the HCP lane is "%s", it is offered on no item',
    async (lane) => {
      mockLane.current = lane
      const view = screen(BOUND)
      await waitFor(() => expect(view.getAllByTestId(id('MemoryItemRow'))).toHaveLength(2))
      await act(async () => undefined)
      expect(view.queryByTestId(id('MemoryItemAddToProfile'))).toBeNull()
    }
  )

  it('the sheet opens with the item\'s words and sends nothing; "Add" sends the changed words through "Add a note"\'s save', async () => {
    mockNewMemory.mockResolvedValue({ ok: true, entry: {} })
    const view = screen(BOUND)
    await waitFor(() => expect(view.getAllByTestId(id('MemoryItemAddToProfile'))).toHaveLength(2))
    fireEvent.press(view.getAllByTestId(id('MemoryItemAddToProfile'))[0])
    expect(view.getByTestId(id('AddToProfileText')).props.value).toBe('Vegetarian since 2019')
    expect(mockNewMemory).not.toHaveBeenCalled()
    fireEvent.changeText(view.getByTestId(id('AddToProfileText')), 'Vegetarian, no fish')
    expect(mockNewMemory).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.press(view.getByTestId(id('AddToProfileAdd')))
    })
    expect(mockNewMemory).toHaveBeenCalledTimes(1)
    expect(mockNewMemory.mock.calls[0][0]).toEqual({
      text: 'Vegetarian, no fish',
      language: 'en',
      now: expect.any(Date),
    })
    expect(view.getByText('ConnectedAgents.AddToProfileDone')).toBeTruthy()
  })

  it(`"Don't add" closes the sheet and sends nothing`, async () => {
    const view = screen(BOUND)
    await waitFor(() => expect(view.getAllByTestId(id('MemoryItemAddToProfile'))).toHaveLength(2))
    fireEvent.press(view.getAllByTestId(id('MemoryItemAddToProfile'))[1])
    fireEvent.press(view.getByTestId(id('AddToProfileDontAdd')))
    expect(view.queryByTestId(id('AddToProfileSheet'))).toBeNull()
    expect(mockNewMemory).not.toHaveBeenCalled()
  })
})

describe('"Your memories" opens a memory', () => {
  const listed = (memories: { id: string; name?: string }[]) =>
    services({
      listedMemories: jest.fn(async () => memories),
      countMemory: jest.fn(async () => ({ ok: true, count: 2, complete: true })),
      lastCount: jest.fn(async () => undefined),
      saveCount: jest.fn(async () => undefined),
      previewDelete: jest.fn(async () => ({ ok: false, code: 'unreachable' })),
    } as Partial<ConnectedAgentsServices>)

  it("a row opens that memory's screen, with its name for the title; an unnamed one with none", async () => {
    const navigate = jest.fn()
    const view = render(
      <BasicAppContext>
        <ConnectedAgentsProvider
          services={listed([{ id: BOUND, name: 'Education' }, { id: 'keyring-memory-n0name000' }])}
        >
          <AgentMemoriesScreen
            {...({ route: { params: undefined }, navigation: { navigate } } as unknown as React.ComponentProps<
              typeof AgentMemoriesScreen
            >)}
          />
        </ConnectedAgentsProvider>
      </BasicAppContext>
    )
    await waitFor(() => expect(view.getAllByTestId(id('MemoriesListOpen'))).toHaveLength(2))
    fireEvent.press(view.getAllByTestId(id('MemoriesListOpen'))[0])
    expect(navigate).toHaveBeenLastCalledWith(Screens.MemoryItems, { memoryId: BOUND, name: 'Education' })
    fireEvent.press(view.getAllByTestId(id('MemoriesListOpen'))[1])
    expect(navigate).toHaveBeenLastCalledWith(Screens.MemoryItems, {
      memoryId: 'keyring-memory-n0name000',
      name: undefined,
    })
    // CONTROL: "Delete" on a row does not open it.
    navigate.mockClear()
    fireEvent.press(view.getAllByTestId(id('MemoriesListDelete'))[0])
    expect(navigate).not.toHaveBeenCalled()
  })
})
