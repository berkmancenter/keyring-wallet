/**
 * Step 7.23, what a memory holds, as a view (the 7.23 brief, U23-c; canvas frame 46): the memory's credential items
 * by state, newest first, with "Other things it remembers: <n>" as a count only. Drawn from the hook's own result type
 * (K23-e) with fakes, and only with the P1 switch on. Frame 47, Keyring's line in the agent chat, is its own change.
 */
import { render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import { setAgentConnectEnabled } from '../agentConnectFlag'
import { setAgentRoomsEnabled } from '../agentRoomsFlag'
import MemoryCredentialsView, { credentialLine, MemoryCredentialItem } from '../screens/MemoryCredentialsView'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const id = (key: string) => testIdWithKey(key)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)
const switches = (on: boolean) => {
  setAgentConnectEnabled(on)
  setAgentRoomsEnabled(on)
}
const formatDate = jest.fn((iso: string) => `day ${iso.slice(0, 10)}`)

const DEGREE: MemoryCredentialItem = {
  credentialId: 'urn:uuid:degree',
  name: 'Degree',
  state: 'valid',
  validUntil: '2027-06-12T00:00:00Z',
}
const STUDENT: MemoryCredentialItem = { credentialId: 'urn:uuid:student', name: 'Student card', state: 'revoked' }
const LIBRARY: MemoryCredentialItem = { credentialId: 'urn:uuid:library', name: 'Library card', state: 'expired' }
const EDITED: MemoryCredentialItem = { credentialId: 'urn:uuid:edited', name: 'Course pass', state: 'changed' }

const memory = (items: MemoryCredentialItem[], otherCount?: number) =>
  show(<MemoryCredentialsView items={items} otherCount={otherCount} formatDate={formatDate} />)
const lines = (tree: ReturnType<typeof show>) =>
  tree.getAllByTestId(id('MemoryCredentialRow')).map((r) => r.props.accessibilityLabel)

beforeEach(() => switches(true))
afterEach(() => switches(false))

describe('MemoryCredentialsView (frame 46)', () => {
  it('a revoked item reads "Credential. Revoked: removed from memory"', () => {
    const tree = memory([STUDENT])
    expect(tree.getByText('ConnectedAgents.CredentialRevokedRemoved')).toBeTruthy()
    expect(tree.queryByText('ConnectedAgents.CredentialValidUntil')).toBeNull()
  })

  it('control: a valid one reads its date, as this phone writes it', () => {
    const tree = memory([DEGREE])
    expect(tree.getByText('ConnectedAgents.CredentialValidUntil')).toBeTruthy()
    expect(credentialLine(DEGREE, formatDate)).toEqual([
      'ConnectedAgents.CredentialValidUntil',
      // Unescaped: i18next would otherwise write a date's "/" as "&#x2F;".
      { date: 'day 2027-06-12', interpolation: { escapeValue: false } },
    ])
    expect(tree.queryByText('ConnectedAgents.CredentialRevokedRemoved')).toBeNull()
  })

  it('each state has its own line: expired, changed, and valid with no end date', () => {
    expect(credentialLine(LIBRARY, formatDate)).toEqual(['ConnectedAgents.CredentialExpiredRemoved'])
    expect(credentialLine(EDITED, formatDate)).toEqual(['ConnectedAgents.CredentialChanged'])
    expect(credentialLine({ ...DEGREE, validUntil: undefined }, formatDate)).toEqual([
      'ConnectedAgents.CredentialValid',
    ])
  })

  it('keeps the order it is given (newest first, from the hook), each with its name and line', () => {
    const tree = memory([EDITED, DEGREE, STUDENT, LIBRARY])
    expect(lines(tree)).toEqual([
      'Course pass. ConnectedAgents.CredentialChanged',
      'Degree. ConnectedAgents.CredentialValidUntil',
      'Student card. ConnectedAgents.CredentialRevokedRemoved',
      'Library card. ConnectedAgents.CredentialExpiredRemoved',
    ])
    expect(tree.getByText('ConnectedAgents.MemoryCredentials')).toBeTruthy()
  })

  it('never draws an item value, even one handed to it (control: the names it should draw are there)', () => {
    const SECRET = ['Bachelor of Arts', '2023', 'did:example:college']
    const leaky = {
      ...DEGREE,
      claims: { degree: SECRET[0], year: SECRET[1] },
      issuer: SECRET[2],
    } as MemoryCredentialItem
    const tree = memory([leaky, STUDENT], 14)
    const text = JSON.stringify(tree.toJSON())
    for (const value of SECRET) expect([value, text.includes(value)]).toEqual([value, false])
    expect(text.includes('Degree')).toBe(true)
    expect(text.includes('Student card')).toBe(true)
  })

  it('says how many other things it remembers, as a count, and nothing when the count is not known', () => {
    expect(memory([DEGREE], 14).getByTestId(id('MemoryCredentialsOther'))).toBeTruthy()
    expect(memory([DEGREE]).queryByTestId(id('MemoryCredentialsOther'))).toBeNull()
  })

  it('with no credentials, says so (control: one item, no such line)', () => {
    expect(memory([], 3).getByText('ConnectedAgents.NoCredentialsInMemory')).toBeTruthy()
    expect(memory([DEGREE], 3).queryByText('ConnectedAgents.NoCredentialsInMemory')).toBeNull()
  })

  it('while the items are read, says nothing about them (control: read and empty, it says so)', () => {
    const reading = show(<MemoryCredentialsView items={undefined} formatDate={formatDate} />)
    expect(reading.getByTestId(id('MemoryCredentialsReading'))).toBeTruthy()
    expect(reading.queryByText('ConnectedAgents.NoCredentialsInMemory')).toBeNull()
    expect(memory([]).queryByTestId(id('MemoryCredentialsReading'))).toBeNull()
  })

  it('draws nothing with the switch off (control: the same, with it on)', () => {
    expect(memory([DEGREE]).getByTestId(id('MemoryCredentials'))).toBeTruthy()
    switches(false)
    expect(memory([DEGREE]).queryByTestId(id('MemoryCredentials'))).toBeNull()
  })
})
