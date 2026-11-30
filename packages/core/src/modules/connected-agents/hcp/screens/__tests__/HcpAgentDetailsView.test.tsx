/**
 * Agent connect, the HCP agent's details as a view (backlog 5 part 5, HCP-DET; plan §6 "HCP lane screens"): the status,
 * the revoke's status line, "What <name> remembers" with "New memory", and Revoke. A view only: nothing here reads the
 * store, revokes or saves.
 */
import { fireEvent, render, within } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../../../utils/testable'
import { HCP_CONNECTED, HCP_EXPIRED, HCP_LIST_NOW, HCP_REVOKED } from '../../../__tests__/fixtures/screenStatesHcpList'
import { hcpText } from '../../copy'
import type { HcpConnection } from '../../types'
import HcpAgentDetailsView from '../HcpAgentDetailsView'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const id = (key: string) => testIdWithKey(key)
const en = (key: Parameters<typeof hcpText>[0], params?: Record<string, string>) => hcpText(key, 'en', params)
/** A time format the test can tell from the fixture's, so a line that skips `formatTime` shows. */
const formatTime = (iso: string) => `at ${iso.slice(11, 16)}`

const details = (connection: HcpConnection) => {
  const onNewMemory = jest.fn()
  const onRevoke = jest.fn()
  const tree = render(
    <BasicAppContext>
      <HcpAgentDetailsView
        connection={connection}
        now={HCP_LIST_NOW}
        formatTime={formatTime}
        onNewMemory={onNewMemory}
        onRevoke={onRevoke}
      />
    </BasicAppContext>
  )
  return { tree, onNewMemory, onRevoke }
}

describe('HcpAgentDetailsView', () => {
  it('draws the name, "AI agent" and the status in words, with the time formatted', () => {
    const { tree } = details(HCP_CONNECTED)
    expect(tree.getByText('Notes helper')).toBeTruthy()
    expect(tree.getByTestId(id('AgentTag'))).toBeTruthy()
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
})
