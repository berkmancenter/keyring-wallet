/**
 * A grant kept connected (`persistence: 'persistent'`) on the HCP list and details: it reads "Connected", with no end
 * time, and offers Revoke, whatever its `expiresAt` says. A timed grant past its end still reads expired (the control).
 * Both the record "Keep it connected" leaves (its old end date, now past) and the row a listed grant with no end makes
 * (`../../listedGrants.ts`) are drawn.
 */
import { render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../../../utils/testable'
import { HCP_EXPIRED, HCP_LIST_NOW } from '../../../__tests__/fixtures/screenStatesHcpList'
import { hcpText } from '../../copy'
import { HCP_LISTED_NO_END, hcpConnectionFromListedGrant } from '../../listedGrants'
import type { HcpConnection } from '../../types'
import HcpAgentDetailsView from '../HcpAgentDetailsView'
import HcpAgentListView from '../HcpAgentListView'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

/** As "Keep it connected" leaves a record: its old end date, which has passed by now. */
const kept: HcpConnection = { ...HCP_EXPIRED, persistence: 'persistent' }

/** A listed grant with no end, as `adoptListedHcpGrants` keeps it. */
const listed = hcpConnectionFromListedGrant(
  {
    grantId: 'urn:uuid:9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d',
    status: 'active',
    issuedAt: '2026-11-27T09:00:00.000Z',
    expiresAt: null,
    clientId: 'did:key:z6MkKept',
    clientName: 'Kept helper',
  },
  { vtaDid: 'did:webvh:QmVta:vta.example', now: HCP_LIST_NOW, unnamed: 'Unnamed agent' }
) as HcpConnection

// The base list's word (`ConnectedAgents.StatusConnected`, "Connected"); the test app shows i18n keys as they are.
const CONNECTED = 'ConnectedAgents.StatusConnected'
const formatTime = (iso: string) => `at ${iso.slice(11, 16)}`

const list = (connections: HcpConnection[]) =>
  render(
    <BasicAppContext>
      <HcpAgentListView
        connections={connections}
        now={HCP_LIST_NOW}
        formatTime={formatTime}
        onOpen={jest.fn()}
        onRevoke={jest.fn()}
        onConnect={jest.fn()}
      />
    </BasicAppContext>
  )

const details = (connection: HcpConnection) =>
  render(
    <BasicAppContext>
      <HcpAgentDetailsView
        connection={connection}
        now={HCP_LIST_NOW}
        formatTime={formatTime}
        onNewMemory={jest.fn()}
        onRevoke={jest.fn()}
      />
    </BasicAppContext>
  )

describe('a grant kept connected on the HCP list', () => {
  it.each([
    ['kept connected on this phone (old end date, now past)', kept],
    ['listed by the VTA with no end', listed],
  ])('%s reads "Connected" with no end time, and offers Revoke', (_case, connection) => {
    const tree = list([connection])
    expect(tree.getByText(CONNECTED)).toBeTruthy()
    expect(tree.queryByText(/until/i)).toBeNull()
    expect(tree.queryByText(hcpText('StatusExpired', 'en'))).toBeNull()
    expect(tree.getByTestId(testIdWithKey('HcpAgentRowRevoke'))).toBeTruthy()
  })

  it('control: the same grant without "kept connected", past its end, reads expired and offers no Revoke', () => {
    const tree = list([HCP_EXPIRED])
    expect(tree.getByText(hcpText('StatusExpired', 'en'))).toBeTruthy()
    expect(tree.queryByText(CONNECTED)).toBeNull()
    expect(tree.queryByTestId(testIdWithKey('HcpAgentRowRevoke'))).toBeNull()
  })

  it('control: a kept-connected grant that was revoked reads revoked, with no Revoke', () => {
    const tree = list([{ ...kept, revokedAt: '2026-11-27T12:00:00.000Z', notice: { state: 'telling' } }])
    expect(tree.getByText(hcpText('StatusRevoked', 'en'))).toBeTruthy()
    expect(tree.queryByTestId(testIdWithKey('HcpAgentRowRevoke'))).toBeNull()
  })
})

describe('a grant kept connected on the HCP details', () => {
  it.each([
    ['kept connected on this phone', kept],
    ['listed by the VTA with no end', listed],
  ])('%s reads "Connected" and offers Revoke', (_case, connection) => {
    const tree = details(connection)
    expect(tree.getByTestId(testIdWithKey('HcpAgentDetailsStatus'))).toHaveTextContent(CONNECTED)
    expect(tree.getByTestId(testIdWithKey('HcpAgentDetailsRevoke'))).toBeTruthy()
  })

  it('control: the same grant without "kept connected" reads expired and offers no Revoke', () => {
    const tree = details(HCP_EXPIRED)
    expect(tree.getByTestId(testIdWithKey('HcpAgentDetailsStatus'))).toHaveTextContent(hcpText('StatusExpired', 'en'))
    expect(tree.queryByTestId(testIdWithKey('HcpAgentDetailsRevoke'))).toBeNull()
  })

  it('the listed row keeps the far end date, never shown', () => {
    expect(listed.expiresAt).toBe(HCP_LISTED_NO_END)
    expect(details(listed).queryByText(/9999/)).toBeNull()
  })
})
