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
 * - Step 7.31 part 3: "Add a memory" puts under a fresh `user/note-` key with `expectedVersion` 0 (the same key on a
 *   retry), Edit sends the version listed, Delete asks first; each re-reads the memory, and no row says who saved it.
 * - "On your profile" from the profile's notes (the management port's `list()`, faked): a fact whose words are a note's
 *   is marked after a lock (CONTROL: one that is not offers the button); spaces count once, the case counts (CONTROL);
 *   a failed read, and a read not landed yet, leave the session's record to decide, and a failed read again keeps the
 *   notes last read; an "Add" reads the notes again, so the new note marks its item and a note gone un-marks its; and
 *   where the VTA does not serve HCP nothing is read.
 */
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native'
import React from 'react'
import { DeviceEventEmitter } from 'react-native'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import {
  ConnectedAgentsProvider,
  type ConnectedAgentsServices,
} from '../../../modules/connected-agents/ConnectedAgentsProvider'
import { markAddedToProfile, resetAddedToProfile } from '../../../modules/connected-agents/addedToProfile'
import type { HcpManagementResult, HcpMemoryEntry } from '../../../modules/connected-agents/hcp/memories/managementPort'
import type { HcpAddMemoryInput, HcpAddMemoryResult } from '../../../modules/connected-agents/hcp/newMemory'
import {
  itemWords,
  type MemoryItemDeleteResult,
  type MemoryItemSaveResult,
  type MemoryItemsResult,
  NOTE_KEY,
} from '../../../modules/connected-agents/memoryItems'
import { agentRecord } from '../../../modules/connected-agents/testing/fixtures'
import { Screens } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import { WALLET_LOCKED_EVENT } from '../../../utils/walletLocked'
import AgentMemoriesScreen from '../AgentMemoriesScreen'
import MemoryItemsScreen from '../MemoryItemsScreen'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
const mockLane: { current: 'checking' | 'hcp' | 'base' } = { current: 'hcp' }
jest.mock('../../../modules/connected-agents/hcp/useHcpLane', () => ({ useHcpLane: () => mockLane.current }))
const mockNewMemory = jest.fn<Promise<HcpAddMemoryResult>, [HcpAddMemoryInput]>()
const mockListNotes = jest.fn<Promise<HcpManagementResult<HcpMemoryEntry[]>>, []>()
const mockPorts = { management: { list: mockListNotes } }
jest.mock('../../../modules/connected-agents/hcp/hooks', () => ({
  useHcpActions: () => ({ newMemory: mockNewMemory, revoke: jest.fn(), remove: jest.fn() }),
  useHcpPorts: () => mockPorts,
}))

const id = (key: string) => testIdWithKey(key)
const VTA = 'did:webvh:vta.example:owner'
const BOUND = 'keyring-memory-educat1on'
const UNBOUND = 'keyring-memory-unb0und00'

const ITEMS: MemoryItemsResult = {
  ok: true,
  items: [
    {
      key: 'user/diet',
      title: 'Diet',
      text: 'Vegetarian since 2019',
      record: true,
      profileText: 'Vegetarian since 2019',
      updatedAt: '2026-12-02T10:00:00Z',
    },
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
  mockListNotes.mockReset()
  mockListNotes.mockResolvedValue({ ok: true, value: [] })
  resetAddedToProfile()
})

/** The coordinator's case: a real record as the plugin writes one, with the agent's cue and guidance in it. */
const FOOD_VALUE = JSON.stringify({
  v: 2,
  name: 'Food preferences',
  type: 'user',
  description: 'Load when choosing or suggesting food',
  body: 'Vegetarian, no peanuts.\n\n**Why:** they told me at lunch.\n**How to apply:** suggest veggie places.',
  links: [],
  updatedAt: '2026-12-05T00:00:00Z',
})
const FOOD: MemoryItemsResult = {
  ok: true,
  items: [{ key: 'user/food-preferences', ...itemWords(FOOD_VALUE), updatedAt: '2026-12-05T00:00:00Z' }],
}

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

  it('a real plugin record: the row and the sheet show only the fact, nothing of the description or the Why/How lines', async () => {
    const view = screen(BOUND, services({ listMemoryItems: jest.fn(async () => FOOD) }))
    await waitFor(() => expect(view.getAllByTestId(id('MemoryItemAddToProfile'))).toHaveLength(1))
    expect(view.getByText('Food preferences')).toBeTruthy()
    expect(view.getByText('Vegetarian, no peanuts.')).toBeTruthy()
    expect(view.queryByText(/Load when/)).toBeNull()
    fireEvent.press(view.getByTestId(id('MemoryItemAddToProfile')))
    expect(view.getByTestId(id('AddToProfileText')).props.value).toBe('Vegetarian, no peanuts.')
    expect(mockNewMemory).not.toHaveBeenCalled()
  })

  it('the sheet starts with the whole fact, every line of it; the row shows its first line', async () => {
    const value = JSON.stringify({
      v: 2,
      name: 'Food preferences',
      type: 'user',
      description: 'Load when choosing or suggesting food',
      body: 'Vegetarian, no peanuts.\nNo shellfish either.\nWhy: they said so.',
      links: [],
      updatedAt: '2026-12-05T00:00:00Z',
    })
    const listMemoryItems = jest.fn(
      async (): Promise<MemoryItemsResult> => ({
        ok: true,
        items: [{ key: 'user/food-preferences', ...itemWords(value) }],
      })
    )
    const view = screen(BOUND, services({ listMemoryItems }))
    await waitFor(() => expect(view.getAllByTestId(id('MemoryItemAddToProfile'))).toHaveLength(1))
    expect(view.getByText('Vegetarian, no peanuts.')).toBeTruthy()
    expect(view.queryByText(/No shellfish/)).toBeNull()
    fireEvent.press(view.getByTestId(id('MemoryItemAddToProfile')))
    expect(view.getByTestId(id('AddToProfileText')).props.value).toBe('Vegetarian, no peanuts.\nNo shellfish either.')
  })

  it('feedback/ and project/ items are listed but not offered; CONTROL: a plain value beside them is', async () => {
    const record = (name: string, type: string) =>
      JSON.stringify({ v: 2, name, type, description: 'cue', body: `${name} body`, links: [], updatedAt: 'x' })
    const listMemoryItems = jest.fn(
      async (): Promise<MemoryItemsResult> => ({
        ok: true,
        items: [
          { key: 'feedback/terse', ...itemWords(record('Terse', 'feedback')) },
          { key: 'project/launch', ...itemWords(record('Launch', 'project')) },
          { key: 'note-abcdefghij', ...itemWords('Plain words') },
        ],
      })
    )
    const view = screen(BOUND, services({ listMemoryItems }))
    await waitFor(() => expect(view.getAllByTestId(id('MemoryItemAddToProfile'))).toHaveLength(1))
    expect(view.getAllByTestId(id('MemoryItemRow'))).toHaveLength(3)
    fireEvent.press(view.getByTestId(id('MemoryItemAddToProfile')))
    expect(view.getByTestId(id('AddToProfileText')).props.value).toBe('Plain words')
  })

  it('after a successful Add the item reads "On your profile" with no button, even after the sheet closes', async () => {
    mockNewMemory.mockResolvedValue({ ok: true, entry: {} })
    const view = screen(BOUND)
    await waitFor(() => expect(view.getAllByTestId(id('MemoryItemAddToProfile'))).toHaveLength(2))
    fireEvent.press(view.getAllByTestId(id('MemoryItemAddToProfile'))[0])
    await act(async () => {
      fireEvent.press(view.getByTestId(id('AddToProfileAdd')))
    })
    fireEvent.press(view.getByTestId(id('AddToProfileDone')))
    expect(view.queryByTestId(id('AddToProfileSheet'))).toBeNull()
    const rows = view.getAllByTestId(id('MemoryItemRow'))
    expect(within(rows[0]).getByTestId(id('MemoryItemOnProfile'))).toBeTruthy()
    expect(within(rows[0]).getByText('ConnectedAgents.AddToProfileAdded')).toBeTruthy()
    expect(within(rows[0]).queryByTestId(id('MemoryItemAddToProfile'))).toBeNull()
    // The other item is untouched.
    expect(within(rows[1]).getByTestId(id('MemoryItemAddToProfile'))).toBeTruthy()
  })

  it('CONTROL: a failed Add keeps the button and never says "On your profile"', async () => {
    mockNewMemory.mockResolvedValue({ ok: false, unreachable: true, message: { key: 'MemoryNotSaved' } })
    const view = screen(BOUND)
    await waitFor(() => expect(view.getAllByTestId(id('MemoryItemAddToProfile'))).toHaveLength(2))
    fireEvent.press(view.getAllByTestId(id('MemoryItemAddToProfile'))[0])
    await act(async () => {
      fireEvent.press(view.getByTestId(id('AddToProfileAdd')))
    })
    expect(view.getByText('ConnectedAgents.AddToProfileFailed')).toBeTruthy()
    fireEvent.press(view.getByTestId(id('AddToProfileDontAdd')))
    expect(view.queryByTestId(id('MemoryItemOnProfile'))).toBeNull()
    expect(view.getAllByTestId(id('MemoryItemAddToProfile'))).toHaveLength(2)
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

  it('a tap on the row, its name or its count, opens it; Delete opens the confirm sheet and not the memory', async () => {
    const navigate = jest.fn()
    const view = render(
      <BasicAppContext>
        <ConnectedAgentsProvider services={listed([{ id: BOUND, name: 'Education' }])}>
          <AgentMemoriesScreen
            {...({ route: { params: undefined }, navigation: { navigate } } as unknown as React.ComponentProps<
              typeof AgentMemoriesScreen
            >)}
          />
        </ConnectedAgentsProvider>
      </BasicAppContext>
    )
    await waitFor(() => expect(view.getAllByTestId(id('MemoriesListOpen'))).toHaveLength(1))
    fireEvent.press(view.getByText('Education'))
    expect(navigate).toHaveBeenLastCalledWith(Screens.MemoryItems, { memoryId: BOUND, name: 'Education' })
    navigate.mockClear()
    await act(async () => {
      fireEvent.press(view.getByTestId(id('MemoriesListDelete')))
    })
    await waitFor(() => expect(view.getByTestId(id('DeleteMemorySheet'))).toBeTruthy())
    expect(navigate).not.toHaveBeenCalled()
  })
})

describe('"Add a memory", Edit and Delete (step 7.31 part 3)', () => {
  const MINE = { key: 'user/note-abcdefghij', text: 'I prefer mornings.', version: 4 }
  const AGENTS = {
    key: 'user/diet',
    title: 'Diet',
    text: 'Vegetarian since 2019',
    record: true as const,
    profileText: 'Vegetarian since 2019',
    version: 6,
  }
  const LISTED: MemoryItemsResult = { ok: true, items: [MINE, AGENTS] }
  const KEYS = ['user/note-firstkey22', 'user/note-secndkey33', 'user/note-thirdkey44']

  function writing(
    save: (item: {
      contextId: string
      key: string
      text: string
      expectedVersion: number
    }) => MemoryItemSaveResult = () => ({
      ok: true,
      version: 9,
    }),
    remove: () => MemoryItemDeleteResult = () => ({ ok: true })
  ) {
    let drawn = 0
    const fns = {
      listMemoryItems: jest.fn(async () => LISTED),
      newMemoryNoteKey: jest.fn(() => KEYS[drawn++]),
      saveMemoryItem: jest.fn(async (item: Parameters<typeof save>[0]) => save(item)),
      deleteMemoryItem: jest.fn(async (): Promise<MemoryItemDeleteResult> => remove()),
    }
    return { fns, given: services(fns as Partial<ConnectedAgentsServices>) }
  }
  const opened = async (given: ConnectedAgentsServices) => {
    const view = screen(UNBOUND, given)
    await waitFor(() => expect(view.getAllByTestId(id('MemoryItemRow'))).toHaveLength(2))
    return view
  }
  const typeAndSave = async (view: ReturnType<typeof screen>, text: string) => {
    fireEvent.changeText(view.getByTestId(id('MemoryItemText')), text)
    await act(async () => {
      fireEvent.press(view.getByTestId(id('MemoryItemSave')))
    })
  }

  it('Add puts the text under user/note- and 10 base32 with expectedVersion 0, then says so and reads again', async () => {
    const { fns, given } = writing()
    const view = await opened(given)
    fireEvent.press(view.getByTestId(id('MemoryItemsAddMemory')))
    expect(fns.saveMemoryItem).not.toHaveBeenCalled()
    await typeAndSave(view, 'Bus on Tuesdays')
    expect(fns.saveMemoryItem).toHaveBeenCalledTimes(1)
    const sent = fns.saveMemoryItem.mock.calls[0][0]
    expect(sent).toEqual({ contextId: UNBOUND, key: KEYS[0], text: 'Bus on Tuesdays', expectedVersion: 0 })
    expect(sent.key).toMatch(NOTE_KEY)
    expect(sent.key.toLowerCase()).not.toMatch(/bus|tuesday/)
    await waitFor(() => expect(fns.listMemoryItems).toHaveBeenCalledTimes(2))
    expect(view.queryByTestId(id('MemoryItemEditSheet'))).toBeNull()
    expect(within(view.getByTestId(id('MemoryItemsNotice'))).getByText('ConnectedAgents.MemorySavedToast')).toBeTruthy()
  })

  it.each([
    ['unreachable', 'ConnectedAgents.MemoryItemNotSaved'],
    ['noAnswer', 'ConnectedAgents.MemoryItemNoAnswer'],
    ['tooLong', 'ConnectedAgents.MemoryItemTooLong'],
  ] as const)('an Add that comes back %s says so in the sheet, and nothing is said saved', async (reason, words) => {
    const { given } = writing(() => ({ ok: false, reason }))
    const view = await opened(given)
    fireEvent.press(view.getByTestId(id('MemoryItemsAddMemory')))
    await typeAndSave(view, 'Bus on Tuesdays')
    expect(within(view.getByTestId(id('MemoryItemOutcome'))).getByText(words)).toBeTruthy()
    expect(view.queryByText('ConnectedAgents.MemorySavedToast')).toBeNull()
  })

  it('a retry after no answer goes under the same key, and its conflict is that first write: saved', async () => {
    const answers: MemoryItemSaveResult[] = [
      { ok: false, reason: 'noAnswer' },
      { ok: false, reason: 'conflict' },
    ]
    const { fns, given } = writing(() => answers.shift() as MemoryItemSaveResult)
    const view = await opened(given)
    fireEvent.press(view.getByTestId(id('MemoryItemsAddMemory')))
    await typeAndSave(view, 'Bus on Tuesdays')
    await act(async () => {
      fireEvent.press(view.getByTestId(id('MemoryItemSave')))
    })
    expect(fns.saveMemoryItem.mock.calls.map((c) => [c[0].key, c[0].expectedVersion])).toEqual([
      [KEYS[0], 0],
      [KEYS[0], 0],
    ])
    await waitFor(() => expect(view.getByText('ConnectedAgents.MemorySavedToast')).toBeTruthy())
  })

  it('CONTROL: a first-try conflict on Add is not saved, and the next try draws a new key', async () => {
    const answers: MemoryItemSaveResult[] = [
      { ok: false, reason: 'conflict' },
      { ok: true, version: 3 },
    ]
    const { fns, given } = writing(() => answers.shift() as MemoryItemSaveResult)
    const view = await opened(given)
    fireEvent.press(view.getByTestId(id('MemoryItemsAddMemory')))
    await typeAndSave(view, 'Bus on Tuesdays')
    expect(view.getByText('ConnectedAgents.MemoryItemNotSaved')).toBeTruthy()
    expect(view.queryByText('ConnectedAgents.MemorySavedToast')).toBeNull()
    await act(async () => {
      fireEvent.press(view.getByTestId(id('MemoryItemSave')))
    })
    expect(fns.saveMemoryItem.mock.calls.map((c) => c[0].key)).toEqual([KEYS[0], KEYS[1]])
  })

  it('Edit is on the person-shaped item only; it sends the version listed and the new text', async () => {
    const { fns, given } = writing()
    const view = await opened(given)
    const rows = view.getAllByTestId(id('MemoryItemRow'))
    expect(within(rows[0]).getByTestId(id('MemoryItemEdit'))).toBeTruthy()
    // CONTROL: the agent's record has Delete only.
    expect(within(rows[1]).queryByTestId(id('MemoryItemEdit'))).toBeNull()
    expect(within(rows[1]).getByTestId(id('MemoryItemDelete'))).toBeTruthy()
    fireEvent.press(within(rows[0]).getByTestId(id('MemoryItemEdit')))
    expect(view.getByTestId(id('MemoryItemText')).props.value).toBe('I prefer mornings.')
    await typeAndSave(view, 'I prefer evenings.')
    expect(fns.saveMemoryItem.mock.calls[0][0]).toEqual({
      contextId: UNBOUND,
      key: MINE.key,
      text: 'I prefer evenings.',
      expectedVersion: 4,
    })
    expect(fns.newMemoryNoteKey).not.toHaveBeenCalled()
    await waitFor(() => expect(view.getByText('ConnectedAgents.MemorySavedToast')).toBeTruthy())
  })

  it('an Edit whose version changed saves nothing and says so; closing reads the memory again', async () => {
    const { fns, given } = writing(() => ({ ok: false, reason: 'conflict' }))
    const view = await opened(given)
    fireEvent.press(view.getByTestId(id('MemoryItemEdit')))
    await typeAndSave(view, 'I prefer evenings.')
    expect(view.getByText('ConnectedAgents.MemoryItemConflict')).toBeTruthy()
    expect(view.queryByText('ConnectedAgents.MemorySavedToast')).toBeNull()
    expect(fns.saveMemoryItem).toHaveBeenCalledTimes(1)
    await act(async () => {
      fireEvent.press(view.getByTestId(id('MemoryItemCancel')))
    })
    await waitFor(() => expect(fns.listMemoryItems).toHaveBeenCalledTimes(2))
  })

  it('Delete asks first; "Delete" sends the delete of that item and reads again', async () => {
    const { fns, given } = writing()
    const view = await opened(given)
    fireEvent.press(within(view.getAllByTestId(id('MemoryItemRow'))[1]).getByTestId(id('MemoryItemDelete')))
    expect(view.getByTestId(id('MemoryItemDeleteSheet'))).toBeTruthy()
    expect(fns.deleteMemoryItem).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.press(view.getByTestId(id('MemoryItemDeleteConfirm')))
    })
    expect(fns.deleteMemoryItem).toHaveBeenCalledWith({ contextId: UNBOUND, key: AGENTS.key })
    await waitFor(() => expect(fns.listMemoryItems).toHaveBeenCalledTimes(2))
    expect(view.queryByTestId(id('MemoryItemDeleteSheet'))).toBeNull()
    expect(view.queryByText('ConnectedAgents.MemoryItemDeleteFailed')).toBeNull()
  })

  it('CONTROL: "Keep" sends nothing', async () => {
    const { fns, given } = writing()
    const view = await opened(given)
    fireEvent.press(view.getAllByTestId(id('MemoryItemDelete'))[0])
    fireEvent.press(view.getByTestId(id('MemoryItemDeleteKeep')))
    await act(async () => undefined)
    expect(view.queryByTestId(id('MemoryItemDeleteSheet'))).toBeNull()
    expect(fns.deleteMemoryItem).not.toHaveBeenCalled()
  })

  it('a delete that fails keeps the item and says "Couldn\'t delete it. Try again."', async () => {
    const { given } = writing(undefined, () => ({ ok: false, reason: 'unreachable' }))
    const view = await opened(given)
    await act(async () => {
      fireEvent.press(view.getAllByTestId(id('MemoryItemDelete'))[0])
    })
    await act(async () => {
      fireEvent.press(view.getByTestId(id('MemoryItemDeleteConfirm')))
    })
    await waitFor(() => expect(view.getByText('ConnectedAgents.MemoryItemDeleteFailed')).toBeTruthy())
    expect(view.getAllByTestId(id('MemoryItemRow'))).toHaveLength(2)
    expect(view.getByText('I prefer mornings.')).toBeTruthy()
  })

  it('no row, and no sheet, says who saved an item', async () => {
    const { given } = writing()
    const view = await opened(given)
    expect(JSON.stringify(view.toJSON())).not.toMatch(/SavedBy|Saved by/)
    fireEvent.press(view.getByTestId(id('MemoryItemEdit')))
    expect(JSON.stringify(view.toJSON())).not.toMatch(/SavedBy|Saved by|EditMakesItYours/)
  })

  it('CONTROL: services without the writes draw no Add, Edit or Delete', async () => {
    const view = await opened(services({ listMemoryItems: jest.fn(async () => LISTED) }))
    await act(async () => undefined)
    expect(view.queryByTestId(id('MemoryItemsAddMemory'))).toBeNull()
    expect(view.queryByTestId(id('MemoryItemEdit'))).toBeNull()
    expect(view.queryByTestId(id('MemoryItemDelete'))).toBeNull()
  })
})

describe('"On your profile" from the profile\'s notes', () => {
  const note = (text: string, n = 1): HcpMemoryEntry => ({
    id: `urn:uuid:note-${n}`,
    version: 1,
    status: 'active',
    text,
  })
  const notes = (...texts: string[]): HcpManagementResult<HcpMemoryEntry[]> => ({
    ok: true,
    value: texts.map((text, i) => note(text, i + 1)),
  })
  const marked = (row: ReturnType<typeof within>) => row.queryByTestId(id('MemoryItemOnProfile')) !== null
  const offers = (row: ReturnType<typeof within>) => row.queryByTestId(id('MemoryItemAddToProfile')) !== null
  /** [marked, offers the button] for each row, top to bottom. */
  const states = (view: ReturnType<typeof screen>) =>
    view.getAllByTestId(id('MemoryItemRow')).map((r) => [marked(within(r)), offers(within(r))])
  const lock = () =>
    act(async () => {
      DeviceEventEmitter.emit(WALLET_LOCKED_EVENT)
    })
  const addFirst = async (view: ReturnType<typeof screen>, row: number) => {
    fireEvent.press(within(view.getAllByTestId(id('MemoryItemRow'))[row]).getByTestId(id('MemoryItemAddToProfile')))
    await act(async () => {
      fireEvent.press(view.getByTestId(id('AddToProfileAdd')))
    })
    fireEvent.press(view.getByTestId(id('AddToProfileDone')))
  }

  it('after a lock, a fact whose words are a note\'s still reads "On your profile"; CONTROL: one only in the session\'s record offers the button again', async () => {
    mockListNotes.mockResolvedValue(notes('Vegetarian since 2019'))
    markAddedToProfile(BOUND, 'user/note-abcdefghij')
    const view = screen(BOUND)
    await waitFor(() =>
      expect(states(view)).toEqual([
        [true, false],
        [true, false],
      ])
    )
    await lock()
    expect(states(view)).toEqual([
      [true, false],
      [false, true],
    ])
    expect(mockListNotes).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a note with more spaces and line breaks, around and inside, marks the fact', '  Vegetarian   since\n2019 ', true],
    ['CONTROL: a note in another case does not', 'vegetarian since 2019', false],
    ['CONTROL: a note with other words does not', 'Vegetarian since 2020', false],
  ])('%s', async (_what, text, expected) => {
    // The second note matches the other item exactly: once it is marked, the read has landed.
    mockListNotes.mockResolvedValue(notes(text, 'I prefer mornings.'))
    const view = screen(BOUND)
    await waitFor(() => expect(states(view)[1]).toEqual([true, false]))
    expect(states(view)[0]).toEqual([expected, !expected])
  })

  it.each([
    ['a refusal', async () => ({ ok: false, kind: 'unreachable' }) as HcpManagementResult<HcpMemoryEntry[]>],
    [
      'a throw',
      async (): Promise<HcpManagementResult<HcpMemoryEntry[]>> => {
        throw new Error('down')
      },
    ],
  ])("a notes read that fails (%s) leaves the session's record to decide", async (_what, answer) => {
    mockListNotes.mockImplementation(answer)
    markAddedToProfile(BOUND, 'user/note-abcdefghij')
    const view = screen(BOUND)
    await waitFor(() => expect(mockListNotes).toHaveBeenCalledTimes(1))
    await act(async () => undefined)
    expect(states(view)).toEqual([
      [false, true],
      [true, false],
    ])
  })

  it('a read again that fails keeps the notes last read', async () => {
    mockNewMemory.mockResolvedValue({ ok: true, entry: {} })
    mockListNotes
      .mockResolvedValueOnce(notes('Vegetarian since 2019'))
      .mockResolvedValue({ ok: false, kind: 'unreachable' })
    const view = screen(BOUND)
    await waitFor(() => expect(states(view)[0]).toEqual([true, false]))
    await addFirst(view, 1)
    await waitFor(() => expect(mockListNotes).toHaveBeenCalledTimes(2))
    await act(async () => undefined)
    expect(states(view)).toEqual([
      [true, false],
      [true, false],
    ])
  })

  it('only the last read asked sets the notes: an earlier one answering late is dropped', async () => {
    mockNewMemory.mockResolvedValue({ ok: true, entry: {} })
    let first: (r: HcpManagementResult<HcpMemoryEntry[]>) => void = () => undefined
    mockListNotes
      .mockImplementationOnce(() => new Promise((resolve) => (first = resolve)))
      .mockResolvedValue(notes('Vegetarian since 2019'))
    const view = screen(BOUND)
    await waitFor(() => expect(view.getAllByTestId(id('MemoryItemAddToProfile'))).toHaveLength(2))
    await addFirst(view, 1)
    await waitFor(() => expect(states(view)[0]).toEqual([true, false]))
    // The opening's read answers last, from before the note: it changes nothing.
    await act(async () => {
      first(notes())
    })
    expect(states(view)[0]).toEqual([true, false])
  })

  it("while the notes are read the session's record decides; the read, once landed, marks its fact too", async () => {
    let answer: (r: HcpManagementResult<HcpMemoryEntry[]>) => void = () => undefined
    mockListNotes.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    markAddedToProfile(BOUND, 'user/note-abcdefghij')
    const view = screen(BOUND)
    await waitFor(() => expect(view.getAllByTestId(id('MemoryItemRow'))).toHaveLength(2))
    await act(async () => undefined)
    expect(states(view)).toEqual([
      [false, true],
      [true, false],
    ])
    await act(async () => {
      answer(notes('Vegetarian since 2019'))
    })
    expect(states(view)).toEqual([
      [true, false],
      [true, false],
    ])
  })

  it('an "Add" reads the notes again: the new note marks its item, even after a lock', async () => {
    mockNewMemory.mockResolvedValue({ ok: true, entry: {} })
    mockListNotes.mockResolvedValueOnce(notes()).mockResolvedValue(notes('I prefer mornings.'))
    const view = screen(BOUND)
    await waitFor(() => expect(mockListNotes).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(states(view)[1]).toEqual([false, true]))
    await addFirst(view, 1)
    await waitFor(() => expect(mockListNotes).toHaveBeenCalledTimes(2))
    await lock()
    expect(states(view)).toEqual([
      [false, true],
      [true, false],
    ])
  })

  it('CONTROL: a failed "Add" reads nothing again', async () => {
    mockNewMemory.mockResolvedValue({ ok: false, unreachable: true, message: { key: 'MemoryNotSaved' } })
    const view = screen(BOUND)
    await waitFor(() => expect(mockListNotes).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(view.getAllByTestId(id('MemoryItemAddToProfile'))).toHaveLength(2))
    fireEvent.press(view.getAllByTestId(id('MemoryItemAddToProfile'))[1])
    await act(async () => {
      fireEvent.press(view.getByTestId(id('AddToProfileAdd')))
    })
    await act(async () => undefined)
    expect(mockListNotes).toHaveBeenCalledTimes(1)
  })

  it('a note deleted on "Your profile" un-marks its item on the next read, when this session did not add it', async () => {
    mockNewMemory.mockResolvedValue({ ok: true, entry: {} })
    mockListNotes.mockResolvedValueOnce(notes('Vegetarian since 2019')).mockResolvedValue(notes())
    const view = screen(BOUND)
    await waitFor(() =>
      expect(states(view)).toEqual([
        [true, false],
        [false, true],
      ])
    )
    // The next read (after this "Add") answers without the first item's note.
    await addFirst(view, 1)
    await waitFor(() => expect(mockListNotes).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(states(view)).toEqual([
        [false, true],
        [true, false],
      ])
    )
  })

  it.each(['base', 'checking'] as const)(
    'CONTROL: where the HCP lane is "%s", no note is read and none marks an item',
    async (lane) => {
      mockLane.current = lane
      mockListNotes.mockResolvedValue(notes('Vegetarian since 2019'))
      const view = screen(BOUND)
      await waitFor(() => expect(view.getAllByTestId(id('MemoryItemRow'))).toHaveLength(2))
      await act(async () => undefined)
      expect(mockListNotes).not.toHaveBeenCalled()
      expect(view.queryByTestId(id('MemoryItemOnProfile'))).toBeNull()
    }
  )
})
