/**
 * Agent connect, the agents list and an agent's details as views (plan §6 "Agent list rows", "Agent bottom sheet and
 * agent details"; canvas frames 6, 6b, 11 in its no-room form and 11d). Views only: the routes and hooks are wired in a
 * later PR, and nothing here is reachable.
 */
import { fireEvent, render, within } from '@testing-library/react-native'
import React from 'react'
import type * as reactI18next from 'react-i18next'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import { AGENT_STATUSES } from '../components/AgentStatusChip'
import AgentDetailsView, { AgentDetailsData, AgentDetailsViewProps } from '../screens/AgentDetailsView'
import AgentListView, { AgentRowData, rowActions } from '../screens/AgentListView'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const id = (key: string) => testIdWithKey(key)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)

const row = (over: Partial<AgentRowData> = {}): AgentRowData => ({
  id: 'did:key:z6MkNotes',
  name: 'Notes helper',
  status: 'connectedUntil',
  until: '14:30',
  temporary: true,
  keyChanged: false,
  ...over,
})

describe('rowActions', () => {
  it('offers what each status allows (§6; #1060 findings 12 and 13)', () => {
    const offered = AGENT_STATUSES.map((status) => [status, rowActions(row({ status }))])
    expect(offered).toEqual([
      ['connected', ['extend', 'revoke']],
      ['connectedUntil', ['extend', 'revoke']],
      ['unreachable', ['extend', 'revoke']],
      ['expired', ['connectAgain', 'remove']],
      ['accessEnded', ['connectAgain', 'remove']],
      ['notFinished', ['remove']],
      ['revokeNotConfirmed', []],
      ['revoked', ['connectAgain', 'remove']],
    ])
  })

  it('offers Connect again on a revoked agent only: never while its revoke is not confirmed, nor to a connected one', () => {
    expect(rowActions(row({ status: 'revoked', until: undefined }))).toEqual(['connectAgain', 'remove'])
    // Control: the VTA may still hold a "Revoke not confirmed" agent's access.
    expect(rowActions(row({ status: 'revokeNotConfirmed', until: undefined }))).not.toContain('connectAgain')
    // Control: a connected agent, of either kind, is never offered it.
    for (const status of ['connected', 'connectedUntil', 'unreachable'] as const)
      expect(rowActions(row({ status }))).not.toContain('connectAgain')
  })

  it('never offers Extend to an agent that stays connected, nor to one whose key changed', () => {
    expect(rowActions(row({ status: 'connected', temporary: false }))).toEqual(['revoke'])
    expect(rowActions(row({ keyChanged: true }))).toEqual(['revoke'])
    // Control: a temporary agent with its own key is offered Extend.
    expect(rowActions(row())).toContain('extend')
  })

  it('never offers Extend to an expired agent: the VTA may have swept its entry', () => {
    expect(rowActions(row({ status: 'expired', temporary: true }))).not.toContain('extend')
  })
})

describe('AgentListView', () => {
  const list = (agents: AgentRowData[] | undefined, over: Partial<React.ComponentProps<typeof AgentListView>> = {}) => {
    const props = {
      agents,
      onOpen: jest.fn(),
      onConnect: jest.fn(),
      onExtend: jest.fn(),
      onRemove: jest.fn(),
      onConnectAgain: jest.fn(),
      ...over,
    }
    return { props, tree: show(<AgentListView {...props} />) }
  }

  it('waits while the agents are read, and always offers "Connect an agent"', () => {
    const { props, tree } = list(undefined)
    expect(tree.getByTestId(id('AgentListLoading'))).toBeTruthy()
    fireEvent.press(tree.getByTestId(id('AgentListConnect')))
    expect(props.onConnect).toHaveBeenCalledTimes(1)
  })

  it('with no agent yet, read, says so above "Connect an agent", so the list never reads as broken', () => {
    const { tree } = list([], { read: true })
    expect(tree.getByTestId(id('AgentListNone'))).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.NoAgentsYet')).toBeTruthy()
    expect(tree.queryAllByTestId(id('AgentRow'))).toHaveLength(0)
    expect(tree.getByTestId(id('AgentListConnect'))).toBeTruthy()
  })

  it('// control: the line is never drawn while the agents are read, nor beside a row', () => {
    expect(list(undefined, { read: true }).tree.queryByTestId(id('AgentListNone'))).toBeNull()
    expect(list([row()], { read: true }).tree.queryByTestId(id('AgentListNone'))).toBeNull()
  })

  it('// control: a list that was not read (a read that failed) is never told as empty', () => {
    expect(list([], { read: false }).tree.queryByTestId(id('AgentListNone'))).toBeNull()
    expect(list([]).tree.queryByTestId(id('AgentListNone'))).toBeNull()
  })

  // eb (283.x): the first-time tab, setup before the scanner; with no identity on this VTA, how to get one.
  describe('the first-time tab', () => {
    const COMMAND = 'npx vta-agent-memory pair --granter-did did:key:z6MkPhone'

    it('setup: what an agent is, then the two steps, with the pairing command in step 1, above Connect', () => {
      const { props, tree } = list([], { read: true, firstTime: { kind: 'setup', pairCommand: COMMAND } })
      const setup = tree.getByTestId(id('AgentListSetup'))
      expect(within(setup).getByText('ConnectedAgents.NoAgentsYet')).toBeTruthy()
      expect(within(setup).getByText('ConnectedAgents.WhatIsAnAgent')).toBeTruthy()
      const steps = within(setup).getAllByTestId(id('AgentListSetupStep'))
      expect(steps).toHaveLength(2)
      expect(within(steps[0]).getByText('ConnectedAgents.SetupStepCommand')).toBeTruthy()
      expect(within(steps[0]).getByTestId(id('PairCommandShare'))).toBeTruthy()
      expect(within(steps[1]).getByText('ConnectedAgents.SetupStepScan')).toBeTruthy()
      expect(within(steps[1]).queryByTestId(id('PairCommandRow'))).toBeNull()
      fireEvent.press(tree.getByTestId(id('AgentListConnect')))
      expect(props.onConnect).toHaveBeenCalledTimes(1)
    })

    it("no identity on this VTA: the prerequisite view's words and ways on, in place of the steps", () => {
      const onJoinCommunity = jest.fn()
      const onOpenMyVta = jest.fn()
      const { tree } = list([], { read: true, firstTime: { kind: 'noPersona', onJoinCommunity, onOpenMyVta } })
      expect(tree.getByTestId(id('AgentNoPersona'))).toBeTruthy()
      expect(tree.getByText('ConnectedAgents.NoPersonaTitle')).toBeTruthy()
      expect(tree.queryByTestId(id('AgentListSetup'))).toBeNull()
      fireEvent.press(tree.getByTestId(id('AgentNoPersonaJoin')))
      expect(onJoinCommunity).toHaveBeenCalledTimes(1)
      fireEvent.press(tree.getByTestId(id('AgentOpenMyVta')))
      expect(onOpenMyVta).toHaveBeenCalledTimes(1)
    })

    it('CONTROL: never while the agents are read, when their read failed, or beside a row', () => {
      const firstTime = { kind: 'setup' as const, pairCommand: COMMAND }
      expect(list(undefined, { read: true, firstTime }).tree.queryByTestId(id('AgentListSetup'))).toBeNull()
      expect(list([], { read: false, firstTime }).tree.queryByTestId(id('AgentListSetup'))).toBeNull()
      expect(list([row()], { read: true, firstTime }).tree.queryByTestId(id('AgentListSetup'))).toBeNull()
    })

    it('CONTROL: left out (the Memory access side), the one line, as before', () => {
      const { tree } = list([], { read: true })
      expect(tree.getByTestId(id('AgentListNone'))).toBeTruthy()
      expect(tree.queryByTestId(id('AgentListSetup'))).toBeNull()
      expect(tree.queryByText('ConnectedAgents.WhatIsAnAgent')).toBeNull()
    })
  })

  it("failed: one line with Try again, in place of the spinner or an empty list, and never 'No agents'", () => {
    const onTryAgain = jest.fn()
    for (const agents of [undefined, []]) {
      const { tree } = list(agents, { failed: true, onTryAgain })
      expect(tree.getByText('ConnectedAgents.ListLoadFailed')).toBeTruthy()
      expect(tree.queryByTestId(id('AgentListLoading'))).toBeNull()
      expect(tree.queryByTestId(id('AgentListNone'))).toBeNull()
      fireEvent.press(tree.getByTestId(id('AgentListTryAgain')))
    }
    expect(onTryAgain).toHaveBeenCalledTimes(2)
  })

  it('// control: failed is never drawn beside a row; the rows are what is shown', () => {
    const { tree } = list([row()], { failed: true, onTryAgain: jest.fn() })
    expect(tree.queryByTestId(id('AgentListFailed'))).toBeNull()
    expect(tree.getAllByTestId(id('AgentRow'))).toHaveLength(1)
  })

  it('draws a card per agent with its name and status in words, and opens the details on a tap', () => {
    const { props, tree } = list([row(), row({ id: 'b', name: 'Travel agent', status: 'expired', until: undefined })])
    expect(tree.getAllByTestId(id('AgentRow'))).toHaveLength(2)
    expect(tree.getByText('Notes helper')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.ConnectedUntil')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.StatusExpired')).toBeTruthy()
    fireEvent.press(tree.getAllByTestId(id('AgentRowOpen'))[1])
    expect(props.onOpen).toHaveBeenCalledWith('b')
  })

  it('shows no Revoke until step 7.10 passes it in, and then shows it', () => {
    const without = list([row()]).tree
    expect(without.queryByTestId(id('AgentRowRevoke'))).toBeNull()
    expect(without.getByTestId(id('AgentRowExtend'))).toBeTruthy()
    const onRevoke = jest.fn()
    const withIt = list([row()], { onRevoke }).tree
    fireEvent.press(withIt.getByTestId(id('AgentRowRevoke')))
    expect(onRevoke).toHaveBeenCalledWith('did:key:z6MkNotes')
  })

  it('offers Connect again and Remove on an expired agent, and Remove with its line on an unfinished one', () => {
    const { props, tree } = list([
      row({ id: 'x', status: 'expired', until: undefined }),
      row({ id: 'n', status: 'notFinished', until: undefined }),
    ])
    expect(tree.queryByTestId(id('AgentRowExtend'))).toBeNull()
    fireEvent.press(tree.getByTestId(id('AgentRowConnectAgain')))
    expect(props.onConnectAgain).toHaveBeenCalledWith('x')
    expect(tree.getByText('ConnectedAgents.NotFinishedLine')).toBeTruthy()
    fireEvent.press(tree.getAllByTestId(id('AgentRowRemove'))[1])
    expect(props.onRemove).toHaveBeenCalledWith('n')
  })

  it('offers Connect again on a revoked row, and not on one whose revoke is not confirmed, nor on a connected one', () => {
    const { props, tree } = list([
      row({ id: 'r', status: 'revoked', until: undefined }),
      row({ id: 'p', status: 'revokeNotConfirmed', until: undefined }),
      row({ id: 'c', status: 'connected', temporary: false, until: undefined }),
    ])
    const rows = tree.getAllByTestId(id('AgentRow'))
    fireEvent.press(within(rows[0]).getByTestId(id('AgentRowConnectAgain')))
    expect(props.onConnectAgain).toHaveBeenCalledWith('r')
    // Controls: the other two rows have none.
    expect(within(rows[1]).queryByTestId(id('AgentRowConnectAgain'))).toBeNull()
    expect(within(rows[2]).queryByTestId(id('AgentRowConnectAgain'))).toBeNull()
    expect(tree.getAllByTestId(id('AgentRowConnectAgain'))).toHaveLength(1)
  })

  // Remove past agents (12-05): a revoked agent can be taken off the phone; one whose revoke is not confirmed cannot.
  it('offers Remove on a revoked agent, and not on one whose revoke is not confirmed, nor on a connected one', () => {
    const { props, tree } = list([
      row({ id: 'r', status: 'revoked', until: undefined }),
      row({ id: 'u', status: 'revokeNotConfirmed', until: undefined }),
      row({ id: 'c', status: 'connected', until: undefined, temporary: false }),
    ])
    const [revoked, unconfirmed, connected] = tree.getAllByTestId(id('AgentRow'))
    fireEvent.press(within(revoked).getByTestId(id('AgentRowRemove')))
    expect(props.onRemove).toHaveBeenCalledWith('r')
    // Control: neither of the others offers it.
    expect(within(unconfirmed).queryByTestId(id('AgentRowRemove'))).toBeNull()
    expect(within(connected).queryByTestId(id('AgentRowRemove'))).toBeNull()
    expect(tree.getAllByTestId(id('AgentRowRemove'))).toHaveLength(1)
  })

  it('draws "Remove all past agents" above "Connect an agent" when it is given, and calls it', () => {
    const onRemoveAllPast = jest.fn()
    const { tree } = list([row({ id: 'r', status: 'revoked', until: undefined })], { onRemoveAllPast })
    const link = tree.getByTestId(id('AgentListRemoveAllPast'))
    expect(link).toHaveTextContent('ConnectedAgents.RemoveAllPast')
    fireEvent.press(link)
    expect(onRemoveAllPast).toHaveBeenCalledTimes(1)
  })

  it('CONTROL: no "Remove all past agents" when it is not given', () => {
    const { tree } = list([row({ id: 'r', status: 'revoked', until: undefined })])
    expect(tree.queryByTestId(id('AgentListRemoveAllPast'))).toBeNull()
  })

  it('says a changed key on the row, naming the agent as typed, so an apostrophe is not &#39;', () => {
    const t = (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key)
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const i18nModule = require('react-i18next') as typeof reactI18next
    const spy = jest
      .spyOn(i18nModule, 'useTranslation')
      .mockReturnValue({ t, i18n: { language: 'en' } } as unknown as ReturnType<typeof reactI18next.useTranslation>)
    try {
      const { tree } = list([row({ name: "Ada's helper", keyChanged: true })])
      // The line's own text, not its row: the row also holds the alert icon's glyph.
      const line = tree.getByTestId(id('AgentRowKeyChanged'))
      expect(
        within(line).getByText(
          `ConnectedAgents.KeyChanged ${JSON.stringify({ name: "Ada's helper", interpolation: { escapeValue: false } })}`
        )
      ).toBeTruthy()
    } finally {
      spy.mockRestore()
    }
  })

  it('CONTROL: a row whose key did not change has no such line', () => {
    const { tree } = list([row()])
    expect(tree.queryByTestId(id('AgentRowKeyChanged'))).toBeNull()
    expect(tree.queryByText(/ConnectedAgents\.KeyChanged/)).toBeNull()
  })

  it('says a changed key and a changed memory set on the row, the notice without its buttons', () => {
    const { tree } = list([row({ keyChanged: true, drift: { extra: [{ id: 'm', name: 'Work' }], missing: [] } })])
    expect(tree.getByText('ConnectedAgents.KeyChanged')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.MemoryAccessChanged')).toBeTruthy()
    expect(tree.queryByTestId(id('MemoryAccessRestore'))).toBeNull()
  })
})

describe('AgentDetailsView', () => {
  const EDU = { id: 'keyring-memory-aaaa', name: 'Education' }
  const HEALTH = { id: 'keyring-memory-bbbb', name: 'Healthcare' }
  const agent = (over: Partial<AgentDetailsData> = {}): AgentDetailsData => ({
    ...row(),
    ownerName: 'Ada',
    memories: [EDU, HEALTH],
    pending: [],
    ...over,
  })
  const details = (over: Partial<AgentDetailsViewProps> = {}) => {
    const props: AgentDetailsViewProps = {
      agent: agent(),
      counts: {
        [EDU.id]: { count: 214, lastChange: '24 November', failed: false },
        [HEALTH.id]: { count: 1240, lastChange: '26 November', rose: 830, failed: false },
      },
      warnAbove: 1000,
      onChangeMemories: jest.fn(),
      onRestore: jest.fn(),
      onRetryPending: jest.fn(),
      onExtend: jest.fn(),
      onRemove: jest.fn(),
      onConnectAgain: jest.fn(),
      ...over,
    }
    return { props, tree: show(<AgentDetailsView {...props} />) }
  }

  // F6 (run 1 on 283): with no owner's name, "Belongs to" is left out rather than drawn ending in nothing.
  it('leaves "Belongs to" out when it has no owner\'s name', () => {
    const { tree } = details({ agent: agent({ ownerName: '' }) })
    expect(tree.queryByText('ConnectedAgents.BelongsTo')).toBeNull()
    // CONTROL: the rest of the head is drawn as before.
    expect(tree.getByText('Notes helper')).toBeTruthy()
  })

  it('shows the name with the mark, whose agent it is, the status, the memories and the no-room lines', () => {
    const { tree } = details()
    expect(tree.getByText('Notes helper')).toBeTruthy()
    expect(tree.getByText('Rooms.AgentBadge')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.BelongsTo')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.ConnectedUntil')).toBeTruthy()
    // Each memory has its own row, so the group does not name them a second time (run 1, F9).
    expect(tree.queryByText('ConnectedAgents.Memories')).toBeNull()
    expect(tree.queryByText('ConnectedAgents.NoMemory')).toBeNull()
    expect(tree.getByText('Education')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.CanUseMemory')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.VtaKeepsItToThese')).toBeTruthy()
    // P0 has no rooms and the P1 lines wait for step 7.14.
    expect(tree.queryByText('ConnectedAgents.CanUseInEveryRoom')).toBeNull()
    expect(tree.queryByText(/MentionInRooms|MentionAs|AnswersOthers/)).toBeNull()
  })

  it('counts each memory, says a rise, and calls out a memory over the limit, and only that one', () => {
    const { tree } = details()
    expect(tree.getAllByText('ConnectedAgents.MemoryCount')).toHaveLength(2)
    expect(tree.getAllByText('ConnectedAgents.MemoryCountRose')).toHaveLength(1)
    expect(tree.getAllByTestId(id('AgentDetailsCountWarning'))).toHaveLength(1)
    // Control: at the limit exactly, no warning.
    const atLimit = details({
      counts: { [EDU.id]: { count: 1000, failed: false }, [HEALTH.id]: { count: 3, failed: false } },
    })
    expect(atLimit.tree.queryByTestId(id('AgentDetailsCountWarning'))).toBeNull()
  })

  it('says a count could not be made, and waits while they are counted', () => {
    const failed = details({ counts: { [EDU.id]: { failed: true }, [HEALTH.id]: { count: 3, failed: false } } }).tree
    expect(failed.getAllByText('ConnectedAgents.MemoryCountFailed')).toHaveLength(1)
    const waiting = details({ counts: undefined }).tree
    expect(waiting.queryByText('ConnectedAgents.MemoryCount')).toBeNull()
    expect(waiting.queryByText('ConnectedAgents.MemoryCountFailed')).toBeNull()
  })

  it('counts without a date when the VTA gives no last change', () => {
    const { tree } = details({
      counts: {
        [EDU.id]: { count: 3, failed: false },
        [HEALTH.id]: { count: 5, lastChange: '26 November', failed: false },
      },
    })
    expect(tree.getAllByText('ConnectedAgents.MemoryCountNoDate')).toHaveLength(1)
    // Control: the one with a date keeps the dated words.
    expect(tree.getAllByText('ConnectedAgents.MemoryCount')).toHaveLength(1)
  })

  it('says what "Change memories" does, under its label', () => {
    const { tree } = details()
    const rowEl = tree.getByTestId(id('AgentDetailsChangeMemories'))
    expect(within(rowEl).getByText('ConnectedAgents.ChangeMemoriesHelper')).toBeTruthy()
    expect(rowEl.props.accessibilityHint).toBe('ConnectedAgents.ChangeMemoriesHelper')
  })

  it('says when a temporary agent disconnects, under "Keep it connected", and only with that button', () => {
    const { tree } = details({ onKeepConnected: jest.fn() })
    expect(tree.getByTestId(id('AgentDetailsKeepConnected'))).toBeTruthy()
    expect(tree.getByTestId(id('AgentDetailsKeepConnectedHelper'))).toHaveTextContent(
      'ConnectedAgents.KeepConnectedHelper'
    )
    // Control: no button (not passed), no line; nor for an agent kept connected. It is given an end time here so the
    // line's own gate (a temporary agent) is what keeps it out, not the missing time.
    expect(details().tree.queryByTestId(id('AgentDetailsKeepConnectedHelper'))).toBeNull()
    const kept = details({
      onKeepConnected: jest.fn(),
      agent: agent({ status: 'connected', temporary: false, until: '14:30' }),
    }).tree
    expect(kept.queryByTestId(id('AgentDetailsKeepConnectedHelper'))).toBeNull()
  })

  it('gives the "Keep it connected" line only where the button is: not on an expired agent, nor once its own line is shown', () => {
    // Expired: no "Keep it connected", so no line. It keeps its end time, as the app gives it (AgentDetailsScreen's
    // agentRow), so the status gate is what keeps the line out.
    const expired = details({ onKeepConnected: jest.fn(), agent: agent({ status: 'expired', until: '14:30' }) }).tree
    expect(expired.queryByTestId(id('AgentDetailsKeepConnected'))).toBeNull()
    expect(expired.queryByTestId(id('AgentDetailsKeepConnectedHelper'))).toBeNull()
    // After a press, the act's own line replaces the button, and the helper goes with it.
    const pressed = details({
      onKeepConnected: jest.fn(),
      actionLines: { keepConnected: { key: 'KeepNotSaved' } },
    }).tree
    expect(pressed.getByTestId(id('AgentDetailsKeepConnectedLine'))).toBeTruthy()
    expect(pressed.queryByTestId(id('AgentDetailsKeepConnectedHelper'))).toBeNull()
  })

  it('leaves the revoked line out while a revoke is not confirmed: the VTA may still list the agent', () => {
    const tree = details({ agent: agent({ status: 'revokeNotConfirmed', until: undefined }) }).tree
    expect(tree.queryByTestId(id('AgentDetailsRevokedOutcome'))).toBeNull()
  })

  it('says a changed key on the details, and not without one', () => {
    expect(details({ agent: agent({ keyChanged: true }) }).tree.getByTestId(id('AgentDetailsKeyChanged'))).toBeTruthy()
    // Control: an agent whose key did not change has no such line.
    const { tree } = details()
    expect(tree.queryByTestId(id('AgentDetailsKeyChanged'))).toBeNull()
    expect(tree.queryByText(/ConnectedAgents\.KeyChanged/)).toBeNull()
  })

  it('offers Remove on a revoked agent, and not on one whose revoke is not confirmed, nor on a connected one', () => {
    const revoked = details({ agent: agent({ status: 'revoked', until: undefined }) })
    fireEvent.press(revoked.tree.getByTestId(id('AgentDetailsRemove')))
    expect(revoked.props.onRemove).toHaveBeenCalledTimes(1)
    // Control: neither of the others offers it.
    const unconfirmed = details({ agent: agent({ status: 'revokeNotConfirmed', until: undefined }) }).tree
    expect(unconfirmed.queryByTestId(id('AgentDetailsRemove'))).toBeNull()
    expect(details().tree.queryByTestId(id('AgentDetailsRemove'))).toBeNull()
  })

  it('says what revoking did once the agent is revoked, and not before', () => {
    const revoked = details({ agent: agent({ status: 'revoked', until: undefined }) }).tree
    expect(revoked.getByTestId(id('AgentDetailsRevokedOutcome'))).toHaveTextContent('ConnectedAgents.RevokedOutcome')
    // Control: a connected agent has no such line.
    expect(details().tree.queryByTestId(id('AgentDetailsRevokedOutcome'))).toBeNull()
  })

  it('passes the time to the "Keep it connected" line, and names unescaped, so an apostrophe is not &#39;', () => {
    const t = (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key)
    // The module object, as agentChat.test.tsx spies on it: a namespace import cannot be spied on.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const i18nModule = require('react-i18next') as typeof reactI18next
    const spy = jest
      .spyOn(i18nModule, 'useTranslation')
      .mockReturnValue({ t, i18n: { language: 'en' } } as unknown as ReturnType<typeof reactI18next.useTranslation>)
    try {
      const raw = { interpolation: { escapeValue: false } }
      const { tree } = details({ onKeepConnected: jest.fn(), agent: agent({ name: "Ada's helper" }) })
      expect(tree.getByTestId(id('AgentDetailsKeepConnectedHelper'))).toHaveTextContent(
        `ConnectedAgents.KeepConnectedHelper ${JSON.stringify({ time: '14:30' })}`
      )
      expect(tree.getByText(`ConnectedAgents.BelongsTo ${JSON.stringify({ owner: 'Ada', ...raw })}`)).toBeTruthy()
      const revoked = details({ agent: agent({ name: "Ada's helper", status: 'revoked', until: undefined }) }).tree
      expect(revoked.getByTestId(id('AgentDetailsRevokedOutcome'))).toHaveTextContent(
        `ConnectedAgents.RevokedOutcome ${JSON.stringify({ name: "Ada's helper", ...raw })}`
      )
      // The warning's own text, not its row: the row also holds the alert icon's glyph.
      const changed = details({ agent: agent({ name: "Ada's helper", keyChanged: true }) }).tree
      expect(
        changed.getByText(`ConnectedAgents.KeyChanged ${JSON.stringify({ name: "Ada's helper", ...raw })}`)
      ).toBeTruthy()
    } finally {
      spy.mockRestore()
    }
  })

  // 283.7: "Can use memory ." while the details loaded, since a memory's name is '' until the first listing lands.
  describe("the memories' names, before and without a listing", () => {
    const withParams = () => {
      const t = (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key)
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const i18nModule = require('react-i18next') as typeof reactI18next
      return jest
        .spyOn(i18nModule, 'useTranslation')
        .mockReturnValue({ t, i18n: { language: 'en' } } as unknown as ReturnType<typeof reactI18next.useTranslation>)
    }
    const unnamed = agent({
      memories: [
        { ...EDU, name: '' },
        { ...HEALTH, name: '' },
      ],
    })
    const access = (tree: ReturnType<typeof details>['tree']) => tree.queryAllByText(/ConnectedAgents\.CanUseMemory/)

    it('no name known yet: no access line at all, and no failure line', () => {
      const { tree } = details({ agent: unnamed })
      expect(access(tree)).toHaveLength(0)
      expect(tree.queryByTestId(id('AgentDetailsNamesFailed'))).toBeNull()
      expect(tree.queryByTestId(id('AgentDetailsMemoryNameUnknown'))).toBeNull()
    })

    it('some names known: the line names only those', () => {
      const spy = withParams()
      try {
        const { tree } = details({ agent: agent({ memories: [EDU, { ...HEALTH, name: '' }] }) })
        expect(access(tree).map((n) => n.props.children)).toEqual([
          `ConnectedAgents.CanUseMemory ${JSON.stringify({ names: 'Education', interpolation: { escapeValue: false } })}`,
        ])
      } finally {
        spy.mockRestore()
      }
    })

    it('the room form, no name known: no "in every room" line naming none', () => {
      const { tree } = details({ agent: unnamed, persona: 'Brook', actNames: ['', ''] })
      expect(tree.queryByText(/ConnectedAgents\.CanUseInEveryRoom/)).toBeNull()
    })

    it('the listing failed with no name known: one line with Try again, and each memory "Name not available"', () => {
      const onRetryNames = jest.fn()
      const { tree } = details({ agent: unnamed, namesFailed: true, onRetryNames })
      expect(access(tree)).toHaveLength(0)
      expect(tree.getByText('ConnectedAgents.MemoryNamesFailed')).toBeTruthy()
      expect(tree.getAllByText('ConnectedAgents.MemoryNameUnknown')).toHaveLength(2)
      fireEvent.press(tree.getByTestId(id('AgentDetailsNamesTryAgain')))
      expect(onRetryNames).toHaveBeenCalledTimes(1)
    })

    it('the room form, the listing failed with no name known: the same one line', () => {
      const { tree } = details({ agent: unnamed, persona: 'Brook', actNames: ['', ''], namesFailed: true })
      expect(tree.getByTestId(id('AgentDetailsNamesFailed'))).toBeTruthy()
    })

    it('CONTROL: the listing failed but the names are known (from an earlier listing): the line as before', () => {
      const spy = withParams()
      try {
        const { tree } = details({ namesFailed: true, onRetryNames: jest.fn() })
        expect(access(tree).map((n) => n.props.children)).toEqual([
          `ConnectedAgents.CanUseMemory ${JSON.stringify({ names: 'Education, Healthcare', interpolation: { escapeValue: false } })}`,
        ])
        expect(tree.queryByTestId(id('AgentDetailsNamesFailed'))).toBeNull()
        expect(tree.queryByTestId(id('AgentDetailsMemoryNameUnknown'))).toBeNull()
      } finally {
        spy.mockRestore()
      }
    })
  })

  it("says it can't use any of your memories, for an agent with none", () => {
    const { tree } = details({ agent: agent({ memories: [] }), counts: {} })
    expect(tree.getByText('ConnectedAgents.NoMemory')).toBeTruthy()
    expect(tree.queryByText('ConnectedAgents.CanUseMemory')).toBeNull()
  })

  it('says a memory not reached yet, with Try again', () => {
    const { props, tree } = details({ agent: agent({ pending: [HEALTH] }) })
    expect(tree.getByText('ConnectedAgents.PendingMemory')).toBeTruthy()
    fireEvent.press(tree.getByTestId(id('AgentDetailsRetryPending')))
    expect(props.onRetryPending).toHaveBeenCalledTimes(1)
  })

  it('shows a changed memory set with Restore, and Revoke only once 7.10 passes it', () => {
    const drift = { extra: [{ id: 'w', name: 'Work' }], missing: [] }
    const { props, tree } = details({ agent: agent({ drift }) })
    fireEvent.press(tree.getByTestId(id('MemoryAccessRestore')))
    expect(props.onRestore).toHaveBeenCalledTimes(1)
    expect(tree.queryByTestId(id('MemoryAccessRevoke'))).toBeNull()
    expect(tree.queryByTestId(id('AgentDetailsRevoke'))).toBeNull()
    const withRevoke = details({ agent: agent({ drift }), onRevoke: jest.fn() }).tree
    expect(withRevoke.getByTestId(id('MemoryAccessRevoke'))).toBeTruthy()
    expect(withRevoke.getByTestId(id('AgentDetailsRevoke'))).toBeTruthy()
  })

  it('offers Change memories and Extend on a temporary agent, and no Message or Keep it connected until passed', () => {
    const { props, tree } = details()
    fireEvent.press(tree.getByTestId(id('AgentDetailsChangeMemories')))
    fireEvent.press(tree.getByTestId(id('AgentDetailsExtend')))
    expect(props.onChangeMemories).toHaveBeenCalledTimes(1)
    expect(props.onExtend).toHaveBeenCalledTimes(1)
    expect(tree.queryByTestId(id('AgentDetailsMessage'))).toBeNull()
    expect(tree.queryByTestId(id('AgentDetailsKeepConnected'))).toBeNull()
    const later = details({ onMessage: jest.fn(), onKeepConnected: jest.fn() }).tree
    expect(later.getByTestId(id('AgentDetailsMessage'))).toBeTruthy()
    expect(later.getByTestId(id('AgentDetailsKeepConnected'))).toBeTruthy()
    // Control: an agent that stays connected is never offered "Keep it connected".
    const kept = details({
      agent: agent({ status: 'connected', temporary: false, until: undefined }),
      onKeepConnected: jest.fn(),
    })
    expect(kept.tree.queryByTestId(id('AgentDetailsKeepConnected'))).toBeNull()
  })

  it('offers Connect again on a revoked agent; not while its revoke is not confirmed, nor on a connected one', () => {
    const { props, tree } = details({ agent: agent({ status: 'revoked', until: undefined }) })
    fireEvent.press(tree.getByTestId(id('AgentDetailsConnectAgain')))
    expect(props.onConnectAgain).toHaveBeenCalledTimes(1)
    // Controls.
    const pending = details({ agent: agent({ status: 'revokeNotConfirmed', until: undefined }) }).tree
    expect(pending.queryByTestId(id('AgentDetailsConnectAgain'))).toBeNull()
    const live = details({ agent: agent({ status: 'connected', temporary: false, until: undefined }) }).tree
    expect(live.queryByTestId(id('AgentDetailsConnectAgain'))).toBeNull()
  })

  it('offers Connect again and Remove on an expired agent, and no Change memories or Extend', () => {
    const { props, tree } = details({ agent: agent({ status: 'expired', until: undefined }) })
    expect(tree.queryByTestId(id('AgentDetailsExtend'))).toBeNull()
    expect(tree.queryByTestId(id('AgentDetailsChangeMemories'))).toBeNull()
    fireEvent.press(tree.getByTestId(id('AgentDetailsConnectAgain')))
    fireEvent.press(tree.getByTestId(id('AgentDetailsRemove')))
    expect(props.onConnectAgain).toHaveBeenCalledTimes(1)
    expect(props.onRemove).toHaveBeenCalledTimes(1)
  })
})
