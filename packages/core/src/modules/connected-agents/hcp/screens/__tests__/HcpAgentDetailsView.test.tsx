/**
 * Agent connect, the HCP agent's details as a view (backlog 5 part 5, HCP-DET; plan §6 "HCP lane screens"): the status,
 * the revoke's status line, "What <name> remembers" with "New memory" (only when the wiring gives it), no "Answers on"
 * (12-05), "What it saw" (frame 52's label),
 * and Revoke. A view only: nothing here reads the store, revokes or saves.
 */
import { fireEvent, render, within } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../../../utils/testable'
import { HCP_CONNECTED, HCP_EXPIRED, HCP_LIST_NOW, HCP_REVOKED } from '../../../__tests__/fixtures/screenStatesHcpList'
import { hcpAnswersView, type HcpAnswersChange } from '../../answersOn/view'
import { hcpText } from '../../copy'
import type { HcpConnection } from '../../types'
import HcpAgentDetailsView from '../HcpAgentDetailsView'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
// "Turn on" asks for the phone's lock first (`confirmOwner`): it confirms here unless a test says otherwise.
const mockConfirmOwner = jest.fn(async (_reason: string): Promise<{ ok: boolean; reason?: string }> => ({ ok: true }))
jest.mock('../../../../trust-tasks/module/ownerConfirm', () => ({
  ...jest.requireActual('../../../../trust-tasks/module/ownerConfirm'),
  confirmOwner: (reason: string) => mockConfirmOwner(reason),
}))

const id = (key: string) => testIdWithKey(key)
const en = (key: Parameters<typeof hcpText>[0], params?: Record<string, string>) => hcpText(key, 'en', params)
/** A time format the test can tell from the fixture's, so a line that skips `formatTime` shows. */
const formatTime = (iso: string) => `at ${iso.slice(11, 16)}`

const details = (
  connection: HcpConnection,
  extra: {
    whatItSaw?: boolean
    noNewMemory?: boolean
    answers?: 'off' | 'on' | 'offForGood'
    /** Whether the VTA lists the directive's task; true unless a test says otherwise. */
    offered?: boolean
  } = {}
) => {
  const onNewMemory = jest.fn()
  const onRevoke = jest.fn()
  const onWhatItSaw = jest.fn()
  const onAnswersChange = jest.fn(
    async (): Promise<HcpAnswersChange> => ({ ok: true, view: hcpAnswersView('on', connection.name), sent: true })
  )
  const tree = render(
    <BasicAppContext>
      <HcpAgentDetailsView
        connection={connection}
        now={HCP_LIST_NOW}
        formatTime={formatTime}
        onNewMemory={extra.noNewMemory ? undefined : onNewMemory}
        onRevoke={onRevoke}
        onWhatItSaw={extra.whatItSaw ? onWhatItSaw : undefined}
        answers={
          extra.answers
            ? { view: hcpAnswersView(extra.answers, connection.name), onChange: onAnswersChange }
            : undefined
        }
        answersOnOffered={extra.offered ?? true}
      />
    </BasicAppContext>
  )
  return { tree, onNewMemory, onRevoke, onWhatItSaw, onAnswersChange }
}

describe('HcpAgentDetailsView', () => {
  it('draws the name and the status in words, with the time formatted, and no "AI agent" mark', () => {
    const { tree } = details(HCP_CONNECTED)
    expect(tree.getByText('Notes helper')).toBeTruthy()
    // A memory-access reader is no agent that chats or joins rooms (12-05): no mark. The base details keep theirs.
    expect(tree.queryByTestId(id('AgentTag'))).toBeNull()
    const words = en('StatusConnectedUntil', { time: 'at 14:30' })
    expect(tree.getByText(words)).toBeTruthy()
    expect(tree.getByTestId(id('HcpAgentDetailsStatus')).props.accessibilityLabel).toBe(words)
    // control: the raw instant never reaches the screen.
    expect(tree.queryByText(/2026-11-27T/)).toBeNull()
    // connected: no revoke line yet
    expect(tree.queryByTestId(id('HcpNoticeLine'))).toBeNull()
  })

  it('draws "New memory" under "What <name> remembers", and it opens the new memory', () => {
    const { tree, onNewMemory, onRevoke } = details(HCP_CONNECTED)
    const group = within(tree.getByTestId(id('HcpAgentDetailsMemories')))
    // The test i18n answers the key: the heading is ConnectedAgents.WhatItRemembers, in the same group as the row.
    expect(group.getByText('ConnectedAgents.WhatItRemembers')).toBeTruthy()
    expect(group.getByTestId(id('HcpAgentDetailsNewMemory'))).toBeTruthy()
    expect(group.getByText('ConnectedAgents.NewMemory')).toBeTruthy()
    fireEvent.press(tree.getByTestId(id('HcpAgentDetailsNewMemory')))
    expect(onNewMemory).toHaveBeenCalledTimes(1)
    expect(onRevoke).not.toHaveBeenCalled()
  })

  it('draws no "What <name> remembers" group when onNewMemory is left out', () => {
    const { tree } = details(HCP_CONNECTED, { noNewMemory: true })
    expect(tree.queryByTestId(id('HcpAgentDetailsMemories'))).toBeNull()
    expect(tree.queryByTestId(id('HcpAgentDetailsNewMemory'))).toBeNull()
    expect(tree.getByTestId(id('HcpAgentDetailsRevoke'))).toBeTruthy()
  })

  it('Revoke, while connected, asks the wiring to open the revoke sheet', () => {
    const { tree, onRevoke, onNewMemory } = details(HCP_CONNECTED)
    const revoke = tree.getByTestId(id('HcpAgentDetailsRevoke'))
    expect(revoke.props.accessibilityLabel).toBe(`${en('Revoke')}, Notes helper`)
    fireEvent.press(revoke)
    expect(onRevoke).toHaveBeenCalledTimes(1)
    expect(onNewMemory).not.toHaveBeenCalled()
  })

  it.each([
    ['telling', en('RevokeTelling', { name: 'Notes helper' })],
    ['told', en('RevokeTold', { name: 'Notes helper', time: 'at 14:02' })],
    ['notTold', en('RevokeNotTold', { name: 'Notes helper', time: 'at 14:17' })],
  ] as const)('revoked (%s): "Revoked", its status line, and neither Revoke nor New memory', (state, line) => {
    const { tree } = details(HCP_REVOKED[state])
    expect(tree.getByText(en('StatusRevoked'))).toBeTruthy()
    expect(tree.getByTestId(id('HcpNoticeLine')).props.accessibilityLabel).toBe(line)
    expect(tree.queryByTestId(id('HcpAgentDetailsRevoke'))).toBeNull()
    expect(tree.queryByTestId(id('HcpAgentDetailsNewMemory'))).toBeNull()
  })

  it('expired: "Expired", no status line, and neither Revoke nor New memory', () => {
    const { tree } = details(HCP_EXPIRED)
    expect(tree.getByText(en('StatusExpired'))).toBeTruthy()
    expect(tree.queryByTestId(id('HcpNoticeLine'))).toBeNull()
    expect(tree.queryByTestId(id('HcpAgentDetailsRevoke'))).toBeNull()
    expect(tree.queryByTestId(id('HcpAgentDetailsMemories'))).toBeNull()
  })

  it('"What it saw": frame 52\'s short label, read aloud as the screen\'s title, and a tap is onWhatItSaw', () => {
    const { tree, onWhatItSaw, onNewMemory, onRevoke } = details(HCP_CONNECTED, { whatItSaw: true })
    const saw = tree.getByTestId(id('HcpAgentDetailsWhatItSaw'))
    expect(within(saw).getByText('What it read')).toBeTruthy()
    expect(saw.props.accessibilityLabel).toBe('What "Notes helper" read')
    fireEvent.press(saw)
    expect(onWhatItSaw).toHaveBeenCalledTimes(1)
    expect(onNewMemory).not.toHaveBeenCalled()
    expect(onRevoke).not.toHaveBeenCalled()
  })

  it('"What it saw" stays on an ended connection; left out, it is not drawn', () => {
    expect(details(HCP_REVOKED.told, { whatItSaw: true }).tree.getByTestId(id('HcpAgentDetailsWhatItSaw'))).toBeTruthy()
    expect(details(HCP_EXPIRED, { whatItSaw: true }).tree.getByTestId(id('HcpAgentDetailsWhatItSaw'))).toBeTruthy()
    expect(details(HCP_CONNECTED).tree.queryByTestId(id('HcpAgentDetailsWhatItSaw'))).toBeNull()
  })

  // "Answers other people" is not drawn on a memory-access reader's details (12-05), even connected, with an answers
  // view and the task listed: the case that drew it before. HcpAnswersRow itself is kept (its own tests).
  it('draws no "Answers other people" row, even where it was drawn before; everything else stays', () => {
    const { tree } = details(HCP_CONNECTED, { answers: 'off', whatItSaw: true, offered: true })
    expect(tree.queryByTestId(id('HcpAnswersRow'))).toBeNull()
    expect(tree.queryByTestId(id('HcpAnswersSwitch'))).toBeNull()
    expect(tree.queryByText('Answers other people')).toBeNull()
    for (const key of [
      'HcpAgentDetails',
      'HcpAgentDetailsStatus',
      'HcpAgentDetailsMemories',
      'HcpAgentDetailsNewMemory',
      'HcpAgentDetailsWhatItSaw',
      'HcpAgentDetailsRevoke',
    ])
      expect(tree.getByTestId(id(key))).toBeTruthy()
  })

  it("a grant approved from Requests says no number was checked and that the name is the agent's own", () => {
    const { tree } = details({ ...HCP_CONNECTED, unchecked: true })
    expect(tree.getByTestId(id('HcpAgentDetailsUnchecked'))).toHaveTextContent(
      en('ConnectionUnchecked', { name: HCP_CONNECTED.name })
    )
  })

  it("a grant read from the VTA's grant list says it was found there, not the Requests line", () => {
    const { tree } = details({ ...HCP_CONNECTED, unchecked: true, listed: true })
    expect(tree.getByTestId(id('HcpAgentDetailsUnchecked'))).toHaveTextContent(
      en('ConnectionListed', { name: HCP_CONNECTED.name })
    )
    // control: the Requests line is not the one drawn.
    expect(tree.queryByText(en('ConnectionUnchecked', { name: HCP_CONNECTED.name }))).toBeNull()
  })

  it('a grant approved by the scan says nothing of the kind', () => {
    const { tree } = details(HCP_CONNECTED)
    expect(tree.queryByTestId(id('HcpAgentDetailsUnchecked'))).toBeNull()
  })
})

/** The marks are hidden from screen readers (the words say it): found with hidden elements included. */
const HIDDEN = { includeHiddenElements: true }

// A website (its code said `_c=site`): the globe and "Website" at the head, never the robot. Ported from eb's 84a646b24.
describe('HcpAgentDetailsView: a website', () => {
  it('draws the globe and "Website" in place of the robot', () => {
    const { tree } = details({ ...HCP_CONNECTED, kind: 'site' })
    expect(tree.getByTestId(id('SiteAvatar'), HIDDEN)).toBeTruthy()
    expect(within(tree.getByTestId(id('SiteTag'))).getByText('SignIn.Website')).toBeTruthy()
    expect(tree.queryByTestId(id('AgentAvatar'), HIDDEN)).toBeNull()
    expect(tree.queryByTestId(id('AgentTag'))).toBeNull()
  })

  it('CONTROL: a reader without the marker keeps its head as today: the robot, and no tag', () => {
    const { tree } = details(HCP_CONNECTED)
    expect(tree.getByTestId(id('AgentAvatar'), HIDDEN)).toBeTruthy()
    expect(tree.queryByTestId(id('AgentTag'))).toBeNull()
    expect(tree.queryByTestId(id('SiteAvatar'), HIDDEN)).toBeNull()
    expect(tree.queryByTestId(id('SiteTag'))).toBeNull()
  })
})
