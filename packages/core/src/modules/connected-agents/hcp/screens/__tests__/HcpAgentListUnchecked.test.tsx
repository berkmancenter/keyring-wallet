/**
 * The HCP list for grants approved from Requests: the card says no number was checked, and two live grants for one
 * client are two cards, each opened and revoked by its own handle.
 */
import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../../../utils/testable'
import { HCP_CONNECTED, HCP_LIST_NOW } from '../../../__tests__/fixtures/screenStatesHcpList'
import { hcpText } from '../../copy'
import { hcpHandle } from '../../store'
import type { HcpConnection } from '../../types'
import HcpAgentListView from '../HcpAgentListView'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const first: HcpConnection = { ...HCP_CONNECTED, unchecked: true }
const second: HcpConnection = {
  ...first,
  key: `${first.id}|urn:uuid:0f8c1d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f`,
  threadId: 'urn:uuid:0f8c1d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f',
}

const draw = (connections: HcpConnection[]) => {
  const onOpen = jest.fn()
  const onRevoke = jest.fn()
  const tree = render(
    <BasicAppContext>
      <HcpAgentListView
        connections={connections}
        now={HCP_LIST_NOW}
        formatTime={(iso) => iso}
        onOpen={onOpen}
        onRevoke={onRevoke}
        onConnect={jest.fn()}
      />
    </BasicAppContext>
  )
  return { tree, onOpen, onRevoke }
}

describe('HcpAgentListView, grants approved from Requests', () => {
  it("says no number was checked and that the name is the agent's own", () => {
    const { tree } = draw([first])
    expect(tree.getByTestId(testIdWithKey('HcpAgentRowUnchecked'))).toHaveTextContent(
      hcpText('ConnectionUnchecked', 'en', { name: first.name })
    )
  })

  it("a row read from the VTA's grant list says it was found there, not approved on this phone", () => {
    const listed: HcpConnection = { ...first, listed: true }
    const { tree } = draw([listed])
    expect(tree.getByTestId(testIdWithKey('HcpAgentRowUnchecked'))).toHaveTextContent(
      hcpText('ConnectionListed', 'en', { name: first.name })
    )
    // control: the Requests line is not the one drawn.
    expect(tree.queryByText(hcpText('ConnectionUnchecked', 'en', { name: first.name }))).toBeNull()
  })

  it('says nothing of the kind on a grant from the scan', () => {
    const { tree } = draw([HCP_CONNECTED])
    expect(tree.queryByTestId(testIdWithKey('HcpAgentRowUnchecked'))).toBeNull()
  })

  it('lists two live grants of one client, each revoked by its own handle', () => {
    const { tree, onRevoke } = draw([first, second])
    expect(tree.getAllByTestId(testIdWithKey('HcpAgentRow'))).toHaveLength(2)
    const revokes = tree.getAllByTestId(testIdWithKey('HcpAgentRowRevoke'))
    fireEvent.press(revokes[1])
    expect(onRevoke).toHaveBeenCalledWith(hcpHandle(second))
    expect(hcpHandle(second)).not.toBe(hcpHandle(first))
  })
})
