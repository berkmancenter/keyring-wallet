/**
 * The views for one agent linked both ways (plan §11 Q11; 2026-12-01-bam-3.md section 5, T27 and T28): the row, the
 * details and the Revoke sheet, drawn from the preview's example records. Views only: nothing here reads a store or
 * revokes.
 */
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../../../utils/testable'
import { linkedExamples, type LinkedExample } from '../../examples'
import { aiAgentRows, isLinkedPair, linkedStatus, type LinkedStatus } from '../../rows'
import LinkedAgentDetailsView from '../LinkedAgentDetailsView'
import LinkedAgentRow from '../LinkedAgentRow'
import LinkedRevokeSheet, { type LinkedRevokeAnswer } from '../LinkedRevokeSheet'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
// The shared mock's `t` returns the key alone; this one adds the values, so a test can see which names a line got.
// i18next's own options (`interpolation`) are no value: left out.
jest.mock('react-i18next', () => {
  const shared = jest.requireActual('../../../../../../__mocks__/react-i18next')
  const values = (params: Record<string, unknown>) =>
    Object.entries(params)
      .filter(([name]) => name !== 'interpolation')
      .map(([, value]) => value)
  const t = (key: string, params?: Record<string, unknown>) => (params ? `${key} ${values(params).join(' | ')}` : key)
  return { ...shared, useTranslation: () => ({ t, i18n: { language: 'en', t } }) }
})

const id = (key: string) => testIdWithKey(key)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)
const formatTime = (iso: string) => `at ${iso.slice(11, 16)}`

const NOW = new Date('2026-12-04T12:00:00.000Z')
const EXAMPLES = linkedExamples(NOW)
const [CONNECTED, EXPIRED, HALF_REVOKED, REFUSED, REVOKED] = EXAMPLES.linked
const statusOf = (e: LinkedExample): LinkedStatus => linkedStatus(e.record, e.connection, NOW, e.lastTry)

const STATUS_WORDS = {
  connected: 'ConnectedAgents.StatusConnected',
  expired: 'ConnectedAgents.StatusExpired',
  revoking: 'LinkedAgents.StatusRevoking',
  revoked: 'ConnectedAgents.StatusRevoked',
}

describe('the example records', () => {
  it('every name says it is an example, and every key is a made-up one', () => {
    const records = [...EXAMPLES.linked.map((e) => e.record), EXAMPLES.unlinkedRecord]
    const connections = [...EXAMPLES.linked.map((e) => e.connection), EXAMPLES.unlinkedConnection]
    for (const r of records) {
      expect(r.name.startsWith('Example: ')).toBe(true)
      expect(r.id).toMatch(/^did:key:z6MkEXAMPLE/)
      expect(r.agentDid).toMatch(/^did:key:z6MkEXAMPLE/)
    }
    for (const c of connections) {
      expect(c.name.startsWith('Example: ')).toBe(true)
      expect(c.id).toMatch(/^did:key:z6MkEXAMPLE/)
    }
  })

  it('the five pairs are linked, and read as connected, expired, half revoked, refused and revoked', () => {
    for (const e of EXAMPLES.linked) expect(isLinkedPair(e.record, e.connection)).toBe(true)
    expect(EXAMPLES.linked.map(statusOf)).toEqual([
      { state: 'connected' },
      { state: 'expired' },
      { state: 'revoking', grant: 'ended', entry: 'pending' },
      { state: 'revoking', grant: 'refused', entry: 'ended' },
      { state: 'revoked' },
    ])
  })

  it('the two records with no link stay their own rows; each pair is one row', () => {
    const rows = aiAgentRows(
      [...EXAMPLES.linked.map((e) => e.record), EXAMPLES.unlinkedRecord],
      [...EXAMPLES.linked.map((e) => e.connection), EXAMPLES.unlinkedConnection],
      true,
      Date.now()
    )
    expect(rows.map((r) => r.kind)).toEqual(['linked', 'linked', 'linked', 'linked', 'linked', 'base', 'hcp'])
  })
})

describe('the linked row', () => {
  const showRow = (e: LinkedExample, status: LinkedStatus = statusOf(e)) => {
    const handlers = { onOpen: jest.fn(), onRevoke: jest.fn(), onTryAgain: jest.fn() }
    const tree = show(<LinkedAgentRow name={e.record.name} status={status} {...handlers} />)
    return { tree, ...handlers }
  }

  it.each<[string, LinkedExample, string, boolean, boolean]>([
    ['connected', CONNECTED, STATUS_WORDS.connected, true, false],
    ['expired', EXPIRED, STATUS_WORDS.expired, true, false],
    ['half revoked', HALF_REVOKED, STATUS_WORDS.revoking, false, true],
    ['refused', REFUSED, STATUS_WORDS.revoking, false, true],
    ['revoked', REVOKED, STATUS_WORDS.revoked, false, false],
  ])('a %s row shows one chip, its words, and only the actions it allows', (_name, e, words, revoke, tryAgain) => {
    const { tree } = showRow(e)
    expect(tree.getByText(e.record.name)).toBeTruthy()
    const chips = tree.getAllByTestId(id('LinkedAgentStatus'))
    expect(chips).toHaveLength(1)
    expect(chips[0].props.accessibilityLabel).toBe(words)
    expect(tree.getByText(words)).toBeTruthy()
    expect(tree.queryByTestId(id('LinkedAgentRowRevoke')) !== null).toBe(revoke)
    expect(tree.queryByTestId(id('LinkedAgentRowTryAgain')) !== null).toBe(tryAgain)
  })

  it('a half revoked row shows "Try again" and the half that has not ended, and never "Revoked"', () => {
    const { tree } = showRow(HALF_REVOKED)
    expect(tree.getByTestId(id('LinkedAgentRowTryAgain'))).toBeTruthy()
    expect(tree.getByText('LinkedAgents.EntryPending')).toBeTruthy()
    // The grant ended: no line for it.
    expect(tree.queryByTestId(id('LinkedHalfLineGrant'))).toBeNull()
    expect(tree.queryByText(STATUS_WORDS.revoked)).toBeNull()
    expect(tree.queryByTestId(id('LinkedAgentRowRevoke'))).toBeNull()
  })

  it('a refused row says the VTA refused the grant, with "Try again"', () => {
    const { tree } = showRow(REFUSED)
    expect(tree.getByText('LinkedAgents.GrantRefused')).toBeTruthy()
    expect(tree.queryByTestId(id('LinkedHalfLineEntry'))).toBeNull()
    expect(tree.queryByText(STATUS_WORDS.revoked)).toBeNull()
  })

  it('an unreachable half has its own line', () => {
    const { tree } = showRow(CONNECTED, { state: 'revoking', grant: 'unreachable', entry: 'unreachable' })
    expect(tree.getByText('LinkedAgents.GrantUnreachable')).toBeTruthy()
    expect(tree.getByText('LinkedAgents.EntryUnreachable')).toBeTruthy()
    expect(tree.getByTestId(id('LinkedAgentRowTryAgain'))).toBeTruthy()
  })

  it('CONTROL: a connected row has no "Try again" and no half lines', () => {
    const { tree } = showRow(CONNECTED)
    expect(tree.queryByTestId(id('LinkedAgentRowTryAgain'))).toBeNull()
    expect(tree.queryByTestId(id('LinkedHalfLineGrant'))).toBeNull()
    expect(tree.queryByTestId(id('LinkedHalfLineEntry'))).toBeNull()
  })

  it('the card opens the details, Revoke asks for the sheet, and "Try again" asks for the retry', () => {
    const connected = showRow(CONNECTED)
    fireEvent.press(connected.tree.getByTestId(id('LinkedAgentRowOpen')))
    fireEvent.press(connected.tree.getByTestId(id('LinkedAgentRowRevoke')))
    expect(connected.onOpen).toHaveBeenCalledTimes(1)
    expect(connected.onRevoke).toHaveBeenCalledTimes(1)
    expect(connected.onTryAgain).not.toHaveBeenCalled()

    const half = showRow(HALF_REVOKED)
    fireEvent.press(half.tree.getByTestId(id('LinkedAgentRowTryAgain')))
    expect(half.onTryAgain).toHaveBeenCalledTimes(1)
    expect(half.onRevoke).not.toHaveBeenCalled()
  })
})

describe('the linked details', () => {
  const showDetails = (e: LinkedExample, change: Partial<LinkedExample> = {}) => {
    const handlers = { onRevoke: jest.fn(), onTryAgain: jest.fn(), onWhatItSaw: jest.fn() }
    const x = { ...e, ...change }
    const tree = show(
      <LinkedAgentDetailsView
        record={x.record}
        connection={x.connection}
        status={statusOf(x)}
        memories={x.memories}
        categories={x.categories}
        now={NOW}
        formatTime={formatTime}
        {...handlers}
      />
    )
    return { tree, ...handlers }
  }

  it('shows both halves side by side: memories and rooms, and what it can read', () => {
    const { tree } = showDetails(CONNECTED)
    expect(tree.getByText(CONNECTED.record.name)).toBeTruthy()
    expect(tree.getAllByTestId(id('LinkedAgentStatus'))).toHaveLength(1)
    expect(tree.getByTestId(id('LinkedAgentDetailsBase'))).toBeTruthy()
    expect(tree.getByTestId(id('LinkedAgentDetailsHcp'))).toBeTruthy()
    expect(tree.getByText('LinkedAgents.BaseHeading')).toBeTruthy()
    expect(tree.getByText('LinkedAgents.HcpHeading')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.CanUseMemory Example: School')).toBeTruthy()
    expect(tree.getByText('LinkedAgents.InRooms Example: Book club')).toBeTruthy()
    expect(tree.getByText('LinkedAgents.Categories general preferences and learning profile')).toBeTruthy()
    expect(tree.getByText('What it read')).toBeTruthy()
    expect(tree.getByTestId(id('LinkedAgentDetailsRevoke'))).toBeTruthy()
    // CONTROL: connected, so nothing about a Revoke yet.
    expect(tree.queryByTestId(id('LinkedAgentDetailsTryAgain'))).toBeNull()
    expect(tree.queryByTestId(id('HcpNoticeLine'))).toBeNull()
  })

  it('"What it read" and Revoke call their own handler', () => {
    const { tree, onWhatItSaw, onRevoke, onTryAgain } = showDetails(CONNECTED)
    fireEvent.press(tree.getByTestId(id('LinkedAgentDetailsWhatItSaw')))
    fireEvent.press(tree.getByTestId(id('LinkedAgentDetailsRevoke')))
    expect(onWhatItSaw).toHaveBeenCalledTimes(1)
    expect(onRevoke).toHaveBeenCalledTimes(1)
    expect(onTryAgain).not.toHaveBeenCalled()
  })

  it('half revoked: the HCP notice line, the half that has not ended, "Try again", and never "Revoked"', () => {
    const { tree, onTryAgain } = showDetails(HALF_REVOKED)
    expect(tree.getByTestId(id('HcpNoticeLine'))).toBeTruthy()
    expect(tree.getByText('LinkedAgents.EntryPending')).toBeTruthy()
    expect(tree.getByText(STATUS_WORDS.revoking)).toBeTruthy()
    expect(tree.queryByText(STATUS_WORDS.revoked)).toBeNull()
    expect(tree.queryByTestId(id('LinkedAgentDetailsRevoke'))).toBeNull()
    fireEvent.press(tree.getByTestId(id('LinkedAgentDetailsTryAgain')))
    expect(onTryAgain).toHaveBeenCalledTimes(1)
  })

  it('revoked: "Revoked" and the notice line, with no Revoke and no "Try again"', () => {
    const { tree } = showDetails(REVOKED)
    expect(tree.getByText(STATUS_WORDS.revoked)).toBeTruthy()
    expect(tree.getByTestId(id('HcpNoticeLine'))).toBeTruthy()
    expect(tree.queryByTestId(id('LinkedAgentDetailsRevoke'))).toBeNull()
    expect(tree.queryByTestId(id('LinkedAgentDetailsTryAgain'))).toBeNull()
  })

  it('expired: Revoke is still there', () => {
    const { tree } = showDetails(EXPIRED)
    expect(tree.getByText(STATUS_WORDS.expired)).toBeTruthy()
    expect(tree.getByTestId(id('LinkedAgentDetailsRevoke'))).toBeTruthy()
  })

  it('no memories, no rooms and nothing to read each say so', () => {
    const { tree } = showDetails(CONNECTED, {
      record: { ...CONNECTED.record, rooms: undefined },
      memories: [],
      categories: [],
    })
    expect(tree.getByText('ConnectedAgents.NoMemory')).toBeTruthy()
    expect(tree.getByText('LinkedAgents.NoRooms')).toBeTruthy()
    expect(tree.getByText('LinkedAgents.NoCategories')).toBeTruthy()
  })
})

describe('the linked Revoke sheet', () => {
  const showSheet = (onRevoke: () => Promise<LinkedRevokeAnswer>) => {
    const handlers = { onRevoke: jest.fn(onRevoke), onKeep: jest.fn(), onDone: jest.fn() }
    const tree = show(<LinkedRevokeSheet name="Example: Notes helper" {...handlers} />)
    return { tree, ...handlers }
  }

  it('calls onRevoke once while it is open, however often Revoke is pressed', async () => {
    let finish: (a: LinkedRevokeAnswer) => void = () => undefined
    const { tree, onRevoke } = showSheet(() => new Promise((resolve) => (finish = resolve)))
    const confirm = tree.getByTestId(id('LinkedRevokeConfirm'))
    fireEvent.press(confirm)
    fireEvent.press(confirm)
    fireEvent.press(confirm)
    expect(onRevoke).toHaveBeenCalledTimes(1)
    await act(async () => finish({ grant: 'ended', entry: 'ended' }))
    expect(onRevoke).toHaveBeenCalledTimes(1)
  })

  it('a second tap that lands before the sheet redraws sends nothing either', async () => {
    let finish: (a: LinkedRevokeAnswer) => void = () => undefined
    const { tree, onRevoke } = showSheet(() => new Promise((resolve) => (finish = resolve)))
    // The button's own press handler, taken before any redraw turns the button off: two taps in one go.
    const button = tree
      .UNSAFE_getAllByProps({ testID: id('LinkedRevokeConfirm') })
      .find((node) => typeof node.props.onPress === 'function')
    expect(button).toBeDefined()
    const press = button?.props.onPress as () => void
    await act(async () => {
      press()
      press()
    })
    expect(onRevoke).toHaveBeenCalledTimes(1)
    await act(async () => finish({ grant: 'ended', entry: 'ended' }))
  })

  it('both halves ended: done, with "Done", and no "Try again"', async () => {
    const { tree, onDone } = showSheet(async () => ({ grant: 'ended', entry: 'ended' }))
    // CONTROL: before the press, no outcome.
    expect(tree.queryByTestId(id('LinkedRevokeDone'))).toBeNull()
    expect(tree.getByText('ConnectedAgents.RevokeTitle Example: Notes helper')).toBeTruthy()
    fireEvent.press(tree.getByTestId(id('LinkedRevokeConfirm')))
    await waitFor(() => expect(tree.getByTestId(id('LinkedRevokeDone'))).toBeTruthy())
    expect(tree.queryByTestId(id('LinkedRevokeTryAgain'))).toBeNull()
    expect(tree.queryByTestId(id('LinkedHalfLineGrant'))).toBeNull()
    expect(tree.queryByTestId(id('LinkedHalfLineEntry'))).toBeNull()
    fireEvent.press(tree.getByTestId(id('LinkedRevokeClose')))
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('a half that did not end: its line and "Try again", which revokes again', async () => {
    const answers: LinkedRevokeAnswer[] = [
      { grant: 'ended', entry: 'refused' },
      { grant: 'ended', entry: 'ended' },
    ]
    const { tree, onRevoke } = showSheet(async () => answers.shift() as LinkedRevokeAnswer)
    fireEvent.press(tree.getByTestId(id('LinkedRevokeConfirm')))
    await waitFor(() => expect(tree.getByTestId(id('LinkedRevokeTryAgain'))).toBeTruthy())
    expect(tree.getByText('LinkedAgents.EntryRefused')).toBeTruthy()
    expect(tree.queryByTestId(id('LinkedHalfLineGrant'))).toBeNull()
    expect(tree.queryByTestId(id('LinkedRevokeDone'))).toBeNull()
    fireEvent.press(tree.getByTestId(id('LinkedRevokeTryAgain')))
    await waitFor(() => expect(tree.getByTestId(id('LinkedRevokeDone'))).toBeTruthy())
    expect(onRevoke).toHaveBeenCalledTimes(2)
  })

  it('neither half ended: a line for each, and "Try again"', async () => {
    const { tree } = showSheet(async () => ({ grant: 'unreachable', entry: 'pending' }))
    fireEvent.press(tree.getByTestId(id('LinkedRevokeConfirm')))
    await waitFor(() => expect(tree.getByTestId(id('LinkedRevokeTryAgain'))).toBeTruthy())
    expect(tree.getByText('LinkedAgents.GrantUnreachable')).toBeTruthy()
    expect(tree.getByText('LinkedAgents.EntryPending')).toBeTruthy()
    expect(tree.queryByTestId(id('LinkedRevokeDone'))).toBeNull()
  })

  it('a Revoke that throws: a short line and "Try again"', async () => {
    const { tree } = showSheet(async () => {
      throw new Error('boom')
    })
    fireEvent.press(tree.getByTestId(id('LinkedRevokeConfirm')))
    await waitFor(() => expect(tree.getByTestId(id('LinkedRevokeFailed'))).toBeTruthy())
    expect(tree.getByTestId(id('LinkedRevokeTryAgain'))).toBeTruthy()
    expect(tree.queryByTestId(id('LinkedRevokeDone'))).toBeNull()
  })

  it('Keep closes it and revokes nothing', () => {
    const { tree, onKeep, onRevoke } = showSheet(async () => ({ grant: 'ended', entry: 'ended' }))
    fireEvent.press(tree.getByTestId(id('LinkedRevokeKeep')))
    expect(onKeep).toHaveBeenCalledTimes(1)
    expect(onRevoke).not.toHaveBeenCalled()
  })
})
