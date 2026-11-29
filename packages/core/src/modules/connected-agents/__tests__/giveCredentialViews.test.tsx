/**
 * Step 7.23, what to share and the approval, as views (the 7.23 brief, U23-b; canvas frames 44 and 45; ruling 2's
 * interim (a)): the field rows with a fixed row ticked and not pressable, the whole-credential line when every row is
 * fixed, "What it's for" required, "Continue" off until it is filled and a field is ticked; then "Share these with …?",
 * whose "Share" asks for the phone's face or fingerprint check and only then gives, and "Not now", which sends nothing.
 * Every `GiveOutcome` has its own line. Drawn from the seam's result types with fakes (the hooks are K23-e's), and only
 * with the P1 switch on.
 */
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import { setAgentConnectEnabled } from '../agentConnectFlag'
import { setAgentRoomsEnabled } from '../agentRoomsFlag'
import GiveCredentialView, { CredentialFields, GiveCredentialViewProps } from '../screens/GiveCredentialView'
import ShareCredentialSheet, {
  fieldList,
  GiveOutcome,
  GiveRefusal,
  outcomeKey,
  REFUSAL_KEY,
} from '../screens/ShareCredentialSheet'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const id = (key: string) => testIdWithKey(key)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)
const switches = (on: boolean) => {
  setAgentConnectEnabled(on)
  setAgentRoomsEnabled(on)
}

// An SD-JWT-VC: "degree" and "year" may be left out; "type" is always disclosed (fixed).
const DEGREE: CredentialFields = {
  issuer: 'Example College',
  validUntil: '2027-06-12T00:00:00Z',
  fields: [
    { claim: 'degree', label: 'Degree title', value: 'Bachelor of Arts', fixed: false },
    { claim: 'type', label: 'Kind', value: 'Degree', fixed: true },
    { claim: 'year', label: 'Graduation year', value: '2023', fixed: false },
  ],
}
// A Data Integrity card: every claim is disclosed or none (ruling 2).
const CARD: CredentialFields = {
  issuer: 'did:web:community.example',
  fields: [
    { claim: 'community', label: 'Community', value: 'Kitchen table', fixed: true },
    { claim: 'role', label: 'Role', value: 'member', fixed: true },
  ],
}

const GIVEN: GiveOutcome = { result: 'given', key: 'credential/urn%3Auuid%3Adegree', storedAs: 'presentation' }

const view = (over: Partial<GiveCredentialViewProps> = {}) => {
  const props: GiveCredentialViewProps = {
    credentialId: 'urn:uuid:degree',
    agentId: 'did:key:z6MkNotes',
    memoryId: 'keyring-memory-aaaa',
    credentialName: 'Degree',
    agentName: 'Notes helper',
    memoryName: 'Education',
    credential: DEGREE,
    formatDate: (iso) => `day ${iso.slice(0, 10)}`,
    confirm: jest.fn(async () => true),
    give: jest.fn(async () => GIVEN),
    onDone: jest.fn(),
    ...over,
  }
  return { props, tree: show(<GiveCredentialView {...props} />) }
}
type Tree = ReturnType<typeof show>
const fieldRow = (tree: Tree, label: string) =>
  tree.getAllByTestId(id('GiveCredentialField')).find((r) => String(r.props.accessibilityLabel).startsWith(label))!
const continueOn = (tree: Tree) => !tree.getByTestId(id('GiveCredentialContinue')).props.accessibilityState?.disabled
const purpose = (tree: Tree, text: string) => fireEvent.changeText(tree.getByTestId(id('GiveCredentialPurpose')), text)
const toSheet = (tree: Tree) => {
  fireEvent.press(fieldRow(tree, 'Degree title'))
  purpose(tree, '  Applying for a course  ')
  fireEvent.press(tree.getByTestId(id('GiveCredentialContinue')))
}

beforeEach(() => switches(true))
afterEach(() => switches(false))

describe('GiveCredentialView (frame 44)', () => {
  it('draws the title, the body, the issuer above the rows, and each field with its value', () => {
    const { tree } = view()
    expect(tree.getByTestId(id('GiveCredential'))).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.GiveCredentialTitle')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.GiveCredentialBody')).toBeTruthy()
    expect(tree.getByTestId(id('GiveCredentialIssuer'))).toBeTruthy()
    expect(tree.getAllByTestId(id('GiveCredentialField')).map((r) => r.props.accessibilityLabel)).toEqual([
      'Degree title. Bachelor of Arts',
      'Kind. Degree',
      'Graduation year. 2023',
    ])
    expect(tree.getByText('ConnectedAgents.WhatItsFor')).toBeTruthy()
  })

  it('"Continue" stays off with the purpose empty or blank, even with a field ticked', () => {
    const { tree } = view()
    fireEvent.press(fieldRow(tree, 'Degree title'))
    expect(continueOn(tree)).toBe(false)
    purpose(tree, '   ')
    expect(continueOn(tree)).toBe(false)
    fireEvent.press(tree.getByTestId(id('GiveCredentialContinue')))
    expect(tree.queryByTestId(id('ShareCredentialSheet'))).toBeNull()
  })

  it('control: with the purpose filled, "Continue" opens the approval', () => {
    const { tree } = view()
    toSheet(tree)
    expect(continueOn(tree)).toBe(true)
    expect(tree.getByTestId(id('ShareCredentialSheet'))).toBeTruthy()
  })

  it('a fixed row is drawn ticked and cannot be unticked', () => {
    const { tree } = view()
    const kind = fieldRow(tree, 'Kind')
    expect(kind.props.accessibilityState).toEqual({ checked: true, disabled: true })
    fireEvent.press(kind)
    expect(fieldRow(tree, 'Kind').props.accessibilityState.checked).toBe(true)
  })

  it('control: a row that can be left out starts unticked, and ticks and unticks', () => {
    const { tree } = view()
    expect(fieldRow(tree, 'Degree title').props.accessibilityState).toEqual({ checked: false, disabled: false })
    fireEvent.press(fieldRow(tree, 'Degree title'))
    expect(fieldRow(tree, 'Degree title').props.accessibilityState.checked).toBe(true)
    fireEvent.press(fieldRow(tree, 'Degree title'))
    expect(fieldRow(tree, 'Degree title').props.accessibilityState.checked).toBe(false)
  })

  it('a credential that can only be shared whole says so, every row fixed (ruling 2 interim (a))', () => {
    const { tree } = view({ credential: CARD })
    expect(tree.getByText('ConnectedAgents.WholeCredentialShared')).toBeTruthy()
    for (const row of tree.getAllByTestId(id('GiveCredentialField')))
      expect(row.props.accessibilityState).toEqual({ checked: true, disabled: true })
    // Nothing to tick: the purpose alone lets it go on.
    purpose(tree, 'Joining the library')
    expect(continueOn(tree)).toBe(true)
  })

  it('control: a credential with a field to pick has no whole-credential line', () => {
    expect(view().tree.queryByText('ConnectedAgents.WholeCredentialShared')).toBeNull()
  })

  it('"Continue" stays off with nothing to share, even with a purpose', () => {
    const { tree } = view({ credential: { ...DEGREE, fields: [] } })
    purpose(tree, 'Applying for a course')
    expect(continueOn(tree)).toBe(false)
  })

  it('draws nothing with the switch off (control: the first test, with it on)', () => {
    switches(false)
    expect(view().tree.queryByTestId(id('GiveCredential'))).toBeNull()
  })
})

describe('the approval (frame 45)', () => {
  it.each([
    ['declined', async () => false],
    ['failed', async () => Promise.reject(new Error('no biometrics'))],
  ])('a %s check never calls give, and the sheet stays as it was', async (_, check) => {
    const { props, tree } = view({ confirm: jest.fn(check) })
    toSheet(tree)
    await act(async () => fireEvent.press(tree.getByTestId(id('ShareCredentialShare'))))
    expect(props.confirm).toHaveBeenCalledTimes(1)
    expect(props.give).not.toHaveBeenCalled()
    expect(tree.queryByTestId(id('ShareCredentialOutcome'))).toBeNull()
    expect(tree.getByTestId(id('ShareCredentialShare'))).toBeTruthy()
  })

  it('control: a confirmed check gives once, with the ticked claims (fixed ones included) and the purpose', async () => {
    const { props, tree } = view()
    toSheet(tree)
    await act(async () => fireEvent.press(tree.getByTestId(id('ShareCredentialShare'))))
    expect(props.give).toHaveBeenCalledTimes(1)
    expect(props.give).toHaveBeenCalledWith({
      credentialId: 'urn:uuid:degree',
      agentId: 'did:key:z6MkNotes',
      memoryId: 'keyring-memory-aaaa',
      claims: ['degree', 'type'],
      purpose: 'Applying for a course',
    })
    // The check came first.
    expect((props.confirm as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan(
      (props.give as jest.Mock).mock.invocationCallOrder[0]
    )
  })

  it('"Not now" closes it and sends nothing', () => {
    const { props, tree } = view()
    toSheet(tree)
    fireEvent.press(tree.getByTestId(id('ShareCredentialNotNow')))
    expect(tree.queryByTestId(id('ShareCredentialSheet'))).toBeNull()
    expect(props.confirm).not.toHaveBeenCalled()
    expect(props.give).not.toHaveBeenCalled()
  })

  it('names the fields, the purpose, the memory and the date, and says the agent sees only a copy', () => {
    const { tree } = view()
    toSheet(tree)
    expect(tree.getByText('ConnectedAgents.ShareTheseTitle')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.ShareTheseBody')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.SeesOnlyTheseFields')).toBeTruthy()
    // Control: a credential with no end date has the body without one.
    const noDate = view({ credential: { ...DEGREE, validUntil: undefined } }).tree
    toSheet(noDate)
    expect(noDate.getByText('ConnectedAgents.ShareTheseBodyNoDate')).toBeTruthy()
    expect(noDate.queryByText('ConnectedAgents.ShareTheseBody')).toBeNull()
  })

  it('joins the fields as the body names them', () => {
    const and = (list: string, last: string) => `${list} and ${last}`
    expect(fieldList(['Degree title'], and)).toBe('Degree title')
    expect(fieldList(['Degree title', 'Graduation year'], and)).toBe('Degree title and Graduation year')
    expect(fieldList(['A', 'B', 'C'], and)).toBe('A, B and C')
  })
})

describe('each outcome has its own line', () => {
  const sheet = (outcome: GiveOutcome | undefined) => {
    const onShare = jest.fn(async () => outcome)
    const onDone = jest.fn()
    const tree = show(
      <ShareCredentialSheet
        credentialName="Degree"
        agentName="Notes helper"
        memoryName="Education"
        fieldLabels={['Degree title']}
        purpose="Applying for a course"
        date="12 June 2027"
        onShare={onShare}
        onNotNow={jest.fn()}
        onDone={onDone}
      />
    )
    return { tree, onShare, onDone }
  }
  const share = async (tree: Tree) => {
    await act(async () => fireEvent.press(tree.getByTestId(id('ShareCredentialShare'))))
  }

  it('gives every outcome a key of its own, none of them a generic failure', () => {
    const codes = Object.keys(REFUSAL_KEY) as GiveRefusal[]
    const outcomes: GiveOutcome[] = [
      GIVEN,
      { ...GIVEN, storedAs: 'claimsOnly' },
      ...codes.map((code) => ({ result: 'refused' as const, code })),
      { result: 'unreachable' },
      { result: 'heldForApproval' },
    ]
    const keys = outcomes.map(outcomeKey)
    expect(new Set(keys).size).toBe(outcomes.length)
    expect(keys.filter((key) => /Generic|Something/i.test(key))).toEqual([])
    // Each names a string the locale files carry (the words test holds the three languages to the same keys).
    const en = jest.requireActual('../../../localization/en/en.json').ConnectedAgents as Record<string, string>
    expect(keys.filter((key) => !(key.replace('ConnectedAgents.', '') in en))).toEqual([])
  })

  it('given: says where it is kept, with "Done", and no "Share"', async () => {
    const { tree, onDone } = sheet(GIVEN)
    await share(tree)
    expect(tree.getByText('ConnectedAgents.CredentialGiven')).toBeTruthy()
    expect(tree.queryByTestId(id('ShareCredentialShare'))).toBeNull()
    fireEvent.press(tree.getByTestId(id('ShareCredentialDone')))
    expect(onDone).toHaveBeenCalledTimes(1)
  })

  it('given as the fields alone (over 64 KiB): says so', async () => {
    const { tree } = sheet({ ...GIVEN, storedAs: 'claimsOnly' })
    await share(tree)
    expect(tree.getByText('ConnectedAgents.CredentialGivenClaimsOnly')).toBeTruthy()
  })

  it('refused: its own line, and "Share" is spent, with no "Try again"', async () => {
    const { tree, onShare } = sheet({ result: 'refused', code: 'wouldOverDisclose' })
    await share(tree)
    expect(tree.getByText('ConnectedAgents.CredentialWouldOverDisclose')).toBeTruthy()
    expect(tree.queryByTestId(id('ShareCredentialShare'))).toBeNull()
    expect(tree.queryByTestId(id('ShareCredentialTryAgain'))).toBeNull()
    expect(tree.getByText('Global.Close')).toBeTruthy()
    expect(onShare).toHaveBeenCalledTimes(1)
  })

  it('malformedRequest (VTI-45, a persona subject): "can\'t be given yet", never "revoked or expired"', async () => {
    const { tree } = sheet({ result: 'refused', code: 'malformedRequest' })
    await share(tree)
    expect(tree.getByText('ConnectedAgents.CredentialCannotBeGivenYet')).toBeTruthy()
    expect(tree.queryByText('ConnectedAgents.CredentialNotPresentable')).toBeNull()
    expect(tree.queryByTestId(id('ShareCredentialShare'))).toBeNull()
  })

  it("control: notPresentable keeps its own line, not VTI-45's", async () => {
    const { tree } = sheet({ result: 'refused', code: 'notPresentable' })
    await share(tree)
    expect(tree.getByText('ConnectedAgents.CredentialNotPresentable')).toBeTruthy()
    expect(tree.queryByText('ConnectedAgents.CredentialCannotBeGivenYet')).toBeNull()
  })

  it('a refusal stays spent when the sheet is closed and opened again (control: before any share, "Share" is there)', async () => {
    const { tree, props } = view({
      give: jest.fn(async () => ({ result: 'refused' as const, code: 'notFound' as const })),
    })
    toSheet(tree)
    expect(tree.getByTestId(id('ShareCredentialShare'))).toBeTruthy()
    await act(async () => fireEvent.press(tree.getByTestId(id('ShareCredentialShare'))))
    fireEvent.press(tree.getByTestId(id('ShareCredentialNotNow')))
    fireEvent.press(tree.getByTestId(id('GiveCredentialContinue')))
    expect(tree.getByText('ConnectedAgents.CredentialNotFound')).toBeTruthy()
    expect(tree.queryByTestId(id('ShareCredentialShare'))).toBeNull()
    expect(props.give).toHaveBeenCalledTimes(1)
  })

  it('a second tap while a share runs does not share again', async () => {
    let finish: (o: GiveOutcome) => void = () => undefined
    const onShare = jest.fn(() => new Promise<GiveOutcome>((resolve) => (finish = resolve)))
    const tree = show(
      <ShareCredentialSheet
        credentialName="Degree"
        agentName="Notes helper"
        memoryName="Education"
        fieldLabels={['Degree title']}
        purpose="Applying for a course"
        onShare={onShare}
        onNotNow={jest.fn()}
        onDone={jest.fn()}
      />
    )
    const button = tree.getByTestId(id('ShareCredentialShare'))
    fireEvent.press(button)
    fireEvent.press(button)
    expect(onShare).toHaveBeenCalledTimes(1)
    await act(async () => finish(GIVEN))
  })

  it('held for approval: its line, never "Try again"', async () => {
    const { tree } = sheet({ result: 'heldForApproval' })
    await share(tree)
    expect(tree.getByText('ConnectedAgents.CredentialHeldForApproval')).toBeTruthy()
    expect(tree.queryByTestId(id('ShareCredentialTryAgain'))).toBeNull()
  })

  it('control: unreachable offers "Try again", which shares again', async () => {
    const { tree, onShare } = sheet({ result: 'unreachable' })
    await share(tree)
    expect(tree.getByText('ConnectedAgents.CredentialUnreachable')).toBeTruthy()
    await act(async () => fireEvent.press(tree.getByTestId(id('ShareCredentialTryAgain'))))
    await waitFor(() => expect(onShare).toHaveBeenCalledTimes(2))
    expect(tree.getByText('ConnectedAgents.NotNow')).toBeTruthy()
  })

  it('draws nothing with the switch off (control: the tests above, with it on)', () => {
    switches(false)
    expect(sheet(GIVEN).tree.queryByTestId(id('ShareCredentialSheet'))).toBeNull()
  })
})
