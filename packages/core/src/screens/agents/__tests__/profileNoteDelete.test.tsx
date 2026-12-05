/**
 * Deleting notes on Your profile (12-05), over the real screen, the real HCP providers and the real in-memory intent
 * store, with a fake management port (`list`, `withdraw`) that keeps its own notes:
 *
 * - a note's Delete asks first and sends nothing (the control); Cancel sends nothing;
 * - its Delete: the intent is written, then one withdraw with the entry id, then the record completed, and the note
 *   leaves the list; a withdraw that fails, or an intent that cannot be written, leaves the note with its line;
 * - Delete all: one confirm (its title by the count), each note withdrawn in turn, the list read again; one that fails
 *   says how many were deleted, and Try again sends only the rest; with no note listed it is not drawn (the control).
 */
import type { Agent } from '@credo-ts/core'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { memoryGenericRecords } from '../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { setAgentConnectEnabled } from '../../../modules/connected-agents/agentConnectFlag'
import {
  ConnectedAgentsProvider,
  type ConnectedAgentsServices,
} from '../../../modules/connected-agents/ConnectedAgentsProvider'
import { setHcpEnabled } from '../../../modules/connected-agents/hcp/hcpFlag'
import { HcpPortsProvider, type HcpPorts } from '../../../modules/connected-agents/hcp/hooks'
import type { HcpManagementPort } from '../../../modules/connected-agents/hcp/memories/managementPort'
import { HcpConnectionStore } from '../../../modules/connected-agents/hcp/store'
import { noteDeleteIntents } from '../../../modules/connected-agents/profileNoteDelete'
import { testIdWithKey } from '../../../utils/testable'
import YourProfileScreen from '../YourProfileScreen'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
jest.mock('../../../modules/connected-agents/hcp/useHcpLane', () => ({
  useHcpLane: () => 'hcp',
  useHcpPullRecheck: () => () => undefined,
}))
jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))
// The key, and what was interpolated into it, so a count can be seen on screen.
jest.mock('react-i18next', () => {
  const t = (key: string, values?: Record<string, unknown>) =>
    values && Object.keys(values).length > 0
      ? `${key}(${Object.entries(values)
          .map(([k, v]) => `${k}=${v}`)
          .join(',')})`
      : key
  return {
    useTranslation: () => ({ t, i18n: { language: 'en', t, changeLanguage: () => new Promise(() => {}) } }),
    initReactI18next: { type: '3rdParty', init: jest.fn() },
    Trans: ({ i18nKey }: { i18nKey: string }) => i18nKey,
  }
})

const id = (key: string) => testIdWithKey(key)
const NOTE = (n: number) => `urn:uuid:note-${n}`

/** The VTA's notes, and what reached it, in order with the intent store's writes. */
function vta(count: number, failing: ReadonlySet<string> = new Set()) {
  const notes = Array.from({ length: count }, (_, i) => ({
    id: NOTE(i + 1),
    version: 1,
    status: 'active',
    text: `Note ${i + 1}`,
  }))
  const deleted = new Set<string>()
  const log: string[] = []
  const fail = new Set(failing)
  const management = {
    list: jest.fn(async () => {
      log.push('list')
      return { ok: true as const, value: notes.filter((n) => !deleted.has(n.id)) }
    }),
    withdraw: jest.fn(async (entryId: string) => {
      log.push(`withdraw ${entryId}`)
      if (fail.has(entryId)) return { ok: false as const, kind: 'unreachable' as const }
      deleted.add(entryId)
      return { ok: true as const, value: { status: 'deleted' as const } }
    }),
  }
  return { management, log, fail, deleted }
}

function setup(port: ReturnType<typeof vta>) {
  const agent = { genericRecords: memoryGenericRecords() } as unknown as Agent
  const ports: HcpPorts = {
    port: { task: async () => ({}) },
    store: new HcpConnectionStore(agent),
    source: { list: () => [], subscribe: () => () => undefined, decide: jest.fn() },
    lockout: { state: async () => ({ locked: false }), recordWrongNumber: async () => ({ locked: false }) },
    session: { getState: () => ({ managerDid: 'did:key:z6MkManager' }) },
    management: port.management as unknown as HcpManagementPort,
    clock: () => new Date(0),
  }
  const services = {
    reconcile: async () => undefined,
    listConnections: async () => [],
    memoryNames: async () => ({}),
    clock: () => 0,
  } as unknown as ConnectedAgentsServices
  const nav = {
    navigate: jest.fn(),
    replace: jest.fn(),
    goBack: jest.fn(),
    isFocused: () => true,
    addListener: jest.fn(() => () => undefined),
  }
  return render(
    <BasicAppContext>
      <ConnectedAgentsProvider services={services}>
        <HcpPortsProvider ports={ports}>
          <YourProfileScreen
            {...({ navigation: nav, route: { key: 'r', name: 'r' } } as unknown as { navigation: never; route: never })}
          />
        </HcpPortsProvider>
      </ConnectedAgentsProvider>
    </BasicAppContext>
  )
}

type View = ReturnType<typeof setup>
const shown = (view: View) => view.queryAllByTestId(id('YourProfileNote')).length
const press = (view: View, key: string, at = 0) => act(async () => fireEvent.press(view.getAllByTestId(id(key))[at]))

describe('deleting notes on Your profile', () => {
  let put: jest.SpyInstance
  let port: ReturnType<typeof vta>
  // The intent store's writes, into the same log as the VTA's calls, through to the real store.
  const watchIntents = () => {
    const realPut = noteDeleteIntents.put.bind(noteDeleteIntents)
    const realComplete = noteDeleteIntents.complete.bind(noteDeleteIntents)
    put = jest.spyOn(noteDeleteIntents, 'put').mockImplementation(async (entryId, at) => {
      port.log.push(`intent ${entryId}`)
      return realPut(entryId, at)
    })
    jest.spyOn(noteDeleteIntents, 'complete').mockImplementation(async (entryId, done) => {
      port.log.push(`complete ${entryId} ${done ? 'deleted' : 'failed'}`)
      return realComplete(entryId, done)
    })
  }
  beforeEach(() => {
    setAgentConnectEnabled(true)
    setHcpEnabled(true)
  })
  afterEach(() => {
    jest.restoreAllMocks()
    setHcpEnabled(false)
    setAgentConnectEnabled(false)
  })

  it('CONTROL: a note\'s Delete asks first ("Delete this note?", Cancel, Delete) and sends nothing', async () => {
    port = vta(2)
    watchIntents()
    const view = setup(port)
    await waitFor(() => expect(shown(view)).toBe(2))
    const links = view.getAllByTestId(id('YourProfileNoteDelete'))
    expect(links).toHaveLength(2)
    expect(links[0].props.accessibilityLabel).toBe('ConnectedAgents.ProfileNoteDelete, Note 1')
    await press(view, 'YourProfileNoteDelete')
    const sheet = view.getByTestId(id('ProfileNoteDeleteSheet'))
    expect(sheet).toHaveTextContent(
      'ConnectedAgents.ProfileNoteDeleteTitleConnectedAgents.ProfileNoteDeleteBodyGlobal.CancelConnectedAgents.ProfileNoteDeleteConfirm'
    )
    expect(port.management.withdraw).not.toHaveBeenCalled()
    expect(put).not.toHaveBeenCalled()
  })

  it('Cancel closes it and sends nothing', async () => {
    port = vta(1)
    watchIntents()
    const view = setup(port)
    await waitFor(() => expect(shown(view)).toBe(1))
    await press(view, 'YourProfileNoteDelete')
    await press(view, 'ProfileNoteDeleteCancel')
    expect(view.queryByTestId(id('ProfileNoteDeleteSheet'))).toBeNull()
    expect(port.management.withdraw).not.toHaveBeenCalled()
    expect(put).not.toHaveBeenCalled()
    expect(shown(view)).toBe(1)
  })

  it('Delete: the intent first, then one withdraw with the entry id, then the record; the note leaves', async () => {
    port = vta(2)
    watchIntents()
    const view = setup(port)
    await waitFor(() => expect(shown(view)).toBe(2))
    port.log.length = 0
    await press(view, 'YourProfileNoteDelete', 1)
    await press(view, 'ProfileNoteDeleteConfirm')
    await waitFor(() => expect(shown(view)).toBe(1))
    expect(port.management.withdraw.mock.calls).toEqual([[NOTE(2)]])
    expect(port.log).toEqual([`intent ${NOTE(2)}`, `withdraw ${NOTE(2)}`, `complete ${NOTE(2)} deleted`, 'list'])
    expect(noteDeleteIntents.get(NOTE(2))?.state).toBe('deleted')
    expect(view.getByText('Note 1')).toBeTruthy()
    expect(view.queryByText('Note 2')).toBeNull()
    expect(view.queryByTestId(id('YourProfileNoteDeleteFailed'))).toBeNull()
  })

  it('a withdraw that fails leaves the note, with "Couldn\'t delete it. Try again." under it', async () => {
    port = vta(2, new Set([NOTE(1)]))
    watchIntents()
    const view = setup(port)
    await waitFor(() => expect(shown(view)).toBe(2))
    await press(view, 'YourProfileNoteDelete')
    await press(view, 'ProfileNoteDeleteConfirm')
    await waitFor(() => expect(view.getByTestId(id('YourProfileNoteDeleteFailed'))).toBeTruthy())
    expect(port.management.withdraw.mock.calls).toEqual([[NOTE(1)]])
    expect(view.getByTestId(id('YourProfileNoteDeleteFailed'))).toHaveTextContent(
      'ConnectedAgents.ProfileNoteDeleteFailed'
    )
    expect(shown(view)).toBe(2)
    expect(view.getByText('Note 1')).toBeTruthy()
    expect(noteDeleteIntents.get(NOTE(1))?.state).toBe('failed')
    // Only under that note: the line is drawn once, inside the first note's card.
    expect(view.getAllByTestId(id('YourProfileNoteDeleteFailed'))).toHaveLength(1)
    // Tried again and answered ok: the line goes with the note.
    port.fail.clear()
    await press(view, 'YourProfileNoteDelete')
    await press(view, 'ProfileNoteDeleteConfirm')
    await waitFor(() => expect(shown(view)).toBe(1))
    expect(view.queryByTestId(id('YourProfileNoteDeleteFailed'))).toBeNull()
  })

  it('an intent that cannot be written sends nothing, and the note stays with its line', async () => {
    port = vta(1)
    put = jest.spyOn(noteDeleteIntents, 'put').mockRejectedValue(new Error('storage'))
    const view = setup(port)
    await waitFor(() => expect(shown(view)).toBe(1))
    await press(view, 'YourProfileNoteDelete')
    await press(view, 'ProfileNoteDeleteConfirm')
    await waitFor(() => expect(view.getByTestId(id('YourProfileNoteDeleteFailed'))).toBeTruthy())
    expect(put).toHaveBeenCalledTimes(1)
    expect(port.management.withdraw).not.toHaveBeenCalled()
    expect(shown(view)).toBe(1)
  })

  it('Delete all: one confirm by the count, then each note withdrawn in turn, and the list read again', async () => {
    port = vta(3)
    watchIntents()
    const view = setup(port)
    await waitFor(() => expect(shown(view)).toBe(3))
    port.log.length = 0
    await press(view, 'YourProfileDeleteAll')
    expect(view.getByTestId(id('ProfileNoteDeleteSheet'))).toHaveTextContent(
      'ConnectedAgents.ProfileDeleteAllTitle(count=3)ConnectedAgents.ProfileDeleteAllBodyGlobal.CancelConnectedAgents.ProfileDeleteAllConfirm'
    )
    expect(port.management.withdraw).not.toHaveBeenCalled()
    await press(view, 'ProfileNoteDeleteConfirm')
    await waitFor(() => expect(view.getByTestId(id('YourProfileEmpty'))).toBeTruthy())
    expect(port.management.withdraw.mock.calls).toEqual([[NOTE(1)], [NOTE(2)], [NOTE(3)]])
    expect(port.log).toEqual([
      `intent ${NOTE(1)}`,
      `withdraw ${NOTE(1)}`,
      `complete ${NOTE(1)} deleted`,
      `intent ${NOTE(2)}`,
      `withdraw ${NOTE(2)}`,
      `complete ${NOTE(2)} deleted`,
      `intent ${NOTE(3)}`,
      `withdraw ${NOTE(3)}`,
      `complete ${NOTE(3)} deleted`,
      'list',
    ])
    // CONTROL: with no note listed, "Delete all notes" is not drawn.
    expect(view.queryByTestId(id('YourProfileDeleteAll'))).toBeNull()
    expect(view.queryByTestId(id('YourProfileDeleteAllPartly'))).toBeNull()
  })

  it('Delete all with one note asks by count 1 (the _one title)', async () => {
    port = vta(1)
    const view = setup(port)
    await waitFor(() => expect(shown(view)).toBe(1))
    await press(view, 'YourProfileDeleteAll')
    expect(view.getByTestId(id('ProfileNoteDeleteSheet'))).toHaveTextContent(
      /^ConnectedAgents\.ProfileDeleteAllTitle\(count=1\)/
    )
  })

  it('one of 3 failing: "Deleted 2 of 3", and Try again sends only that one', async () => {
    port = vta(3, new Set([NOTE(2)]))
    watchIntents()
    const view = setup(port)
    await waitFor(() => expect(shown(view)).toBe(3))
    await press(view, 'YourProfileDeleteAll')
    await press(view, 'ProfileNoteDeleteConfirm')
    await waitFor(() => expect(view.getByTestId(id('YourProfileDeleteAllPartly'))).toBeTruthy())
    expect(view.getByTestId(id('YourProfileDeleteAllPartly'))).toHaveTextContent(
      /^ConnectedAgents\.ProfileDeleteAllPartly\(done=2,count=3\)/
    )
    expect(port.management.withdraw.mock.calls).toEqual([[NOTE(1)], [NOTE(2)], [NOTE(3)]])
    await waitFor(() => expect(shown(view)).toBe(1))
    expect(view.getByText('Note 2')).toBeTruthy()
    port.fail.clear()
    port.management.withdraw.mockClear()
    await press(view, 'YourProfileDeleteAllTryAgain')
    await waitFor(() => expect(view.queryByTestId(id('YourProfileDeleteAllPartly'))).toBeNull())
    expect(port.management.withdraw.mock.calls).toEqual([[NOTE(2)]])
    await waitFor(() => expect(view.getByTestId(id('YourProfileEmpty'))).toBeTruthy())
  })

  it('a Try again that fails again keeps the first count', async () => {
    port = vta(3, new Set([NOTE(2), NOTE(3)]))
    const view = setup(port)
    await waitFor(() => expect(shown(view)).toBe(3))
    await press(view, 'YourProfileDeleteAll')
    await press(view, 'ProfileNoteDeleteConfirm')
    await waitFor(() =>
      expect(view.getByTestId(id('YourProfileDeleteAllPartly'))).toHaveTextContent(/\(done=1,count=3\)/)
    )
    port.fail.delete(NOTE(2))
    port.management.withdraw.mockClear()
    await press(view, 'YourProfileDeleteAllTryAgain')
    await waitFor(() => expect(port.management.withdraw).toHaveBeenCalledTimes(2))
    expect(port.management.withdraw.mock.calls).toEqual([[NOTE(2)], [NOTE(3)]])
    await waitFor(() =>
      expect(view.getByTestId(id('YourProfileDeleteAllPartly'))).toHaveTextContent(/\(done=2,count=3\)/)
    )
  })
})
