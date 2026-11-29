/**
 * The members tab's Agents section and an agent's identity body (§3.6, §3.16, §6; step 7.14; canvas frames 14 and 38
 * to 40; backlog 3 Section B, part T4). Views only: the props are shaped as the seam gives `useMemberListAgents(roomId)`
 * and `useAgentIdentity(roomId, did)`, and nothing here is reachable from the app. RoomMembersTab, RoomPart and
 * RoomIdentitySheet are not touched by this part: their wiring (the hooks, the gate and the sheet's choice of body)
 * comes once fb's logic part merges.
 *
 * Where a test needs the gate, it composes the views here as the brief says the containers will (the tab draws the
 * section "when isAgentRoomsEnabled() and own or others isn't empty"; the sheet draws the body "for anything but
 * 'none'"): a few lines of test code, not a hook, a fake of one or a container in a shared file.
 */
import Clipboard from '@react-native-clipboard/clipboard'
import { fireEvent, render, within } from '@testing-library/react-native'
import { readFileSync } from 'fs'
import path from 'path'
import React from 'react'
import { Text } from 'react-native'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import { setAgentConnectEnabled } from '../../connected-agents/agentConnectFlag'
import { isAgentRoomsEnabled, setAgentRoomsEnabled } from '../../connected-agents/agentRoomsFlag'
import { answersRow } from '../../connected-agents/__tests__/fixtures/screenStatesAnswers'
import {
  OTHER_ROW,
  OWN,
  OWN_ROW,
  UNVERIFIED,
  VERIFIED,
} from '../../connected-agents/__tests__/fixtures/screenStatesMembers'
import AgentIdentityBody, { AgentIdentity, isAgentIdentity } from '../../connected-agents/screens/AgentIdentityBody'
import { shortDid } from '../../trust-tasks/screens/communityName'
import AgentsSection, { AgentRow, agentsInOrder } from '../components/AgentsSection'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const id = (key: string) => testIdWithKey(key)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)
const none = () => undefined
const row = (over: Partial<AgentRow>): AgentRow => ({ ...OWN_ROW, ...over })
/** The other member's agent of the section's second row, verified. */
const VERIFIED_OTHER: AgentIdentity = {
  kind: 'verified',
  name: OTHER_ROW.name,
  owner: OTHER_ROW.owner,
  handle: OTHER_ROW.handle,
  did: OTHER_ROW.did,
}

describe('AgentsSection', () => {
  it('with own agents only gets the first caption', () => {
    const tree = show(<AgentsSection own={[OWN_ROW]} others={[]} onOpen={none} />)
    expect(tree.getByTestId(id('AgentsSectionCaption'))).toHaveTextContent(/ConnectedAgents\.AgentsSectionCaption$/)
    expect(tree.queryByText('ConnectedAgents.AgentsSectionCaptionOthers')).toBeNull()
  })

  it('with a verified other agent gets the second caption', () => {
    const tree = show(<AgentsSection own={[OWN_ROW]} others={[OTHER_ROW]} onOpen={none} />)
    expect(tree.getByTestId(id('AgentsSectionCaption'))).toHaveTextContent('ConnectedAgents.AgentsSectionCaptionOthers')
    // control: the first caption is not also drawn.
    expect(tree.queryByText('ConnectedAgents.AgentsSectionCaption')).toBeNull()
  })

  it('draws the heading, and each row with its name, the mark, the owner and the handle', () => {
    const tree = show(<AgentsSection own={[OWN_ROW]} others={[OTHER_ROW]} onOpen={none} />)
    expect(tree.getByText('ConnectedAgents.AgentsSection')).toBeTruthy()
    const rows = tree.getAllByTestId(id('AgentsSectionRow'))
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent(/Notes helper/)
    expect(rows[0]).toHaveTextContent(/Rooms\.AgentBadge/)
    expect(rows[0]).toHaveTextContent(/ConnectedAgents\.BelongsTo/)
    expect(rows[0]).toHaveTextContent(/@notes-helper-7f3k/)
    expect(rows[1]).toHaveTextContent(/@study-helper-2c9d/)
    expect(tree.getAllByTestId(id('AgentAvatar'), { includeHiddenElements: true })).toHaveLength(2)
  })

  it('puts own agents first, then the others, each sorted by name', () => {
    const own = [row({ did: 'o2', name: 'Zed helper' }), row({ did: 'o1', name: 'Alpha helper' })]
    const others = [row({ did: 'x2', name: 'Yarrow' }), row({ did: 'x1', name: 'Aardvark' })]
    expect(agentsInOrder(own, others).map((r) => r.did)).toEqual(['o1', 'o2', 'x1', 'x2'])
    const tree = show(<AgentsSection own={own} others={others} onOpen={none} />)
    const names = tree.getAllByTestId(id('AgentsSectionRow')).map((r) => r.props.accessibilityLabel.split(',')[0])
    expect(names).toEqual(['Alpha helper', 'Zed helper', 'Aardvark', 'Yarrow'])
    // control: an "other" that sorts first by name still comes after every own agent.
    expect(names.indexOf('Aardvark')).toBeGreaterThan(names.indexOf('Zed helper'))
  })

  it('does not reorder the lists it is given', () => {
    const own = [row({ did: 'o2', name: 'Zed helper' }), row({ did: 'o1', name: 'Alpha helper' })]
    agentsInOrder(own, [])
    expect(own.map((r) => r.did)).toEqual(['o2', 'o1'])
  })

  it('a row opens the sheet with its DID', () => {
    const onOpen = jest.fn()
    const tree = show(<AgentsSection own={[OWN_ROW]} others={[OTHER_ROW]} onOpen={onOpen} />)
    fireEvent.press(tree.getAllByTestId(id('AgentsSectionRow'))[1])
    expect(onOpen).toHaveBeenCalledTimes(1)
    expect(onOpen).toHaveBeenCalledWith(OTHER_ROW.did)
  })
})

/** The sheet's choice of body, as RoomIdentitySheet will make it: the agent's for anything but 'none'. */
const Sheet: React.FC<{ identity: AgentIdentity }> = ({ identity }) =>
  isAgentIdentity(identity) ? (
    <AgentIdentityBody identity={identity} answersOthers={identity.kind === 'own' ? answersRow() : undefined} />
  ) : (
    <Text testID={id('PersonBody')}>person</Text>
  )

/** The section opening the sheet, as RoomMembersTab will compose them through onOpenIdentity. */
const MembersAndSheet: React.FC<{ identities: Record<string, AgentIdentity>; others?: AgentRow[] }> = ({
  identities,
  others = [OTHER_ROW],
}) => {
  const [open, setOpen] = React.useState<string>()
  return (
    <>
      <AgentsSection own={[OWN_ROW]} others={others} onOpen={setOpen} />
      {open ? <Sheet identity={identities[open]} /> : null}
    </>
  )
}

describe('AgentIdentityBody', () => {
  it("a 'none' identity draws the person sheet", () => {
    expect(isAgentIdentity({ kind: 'none' })).toBe(false)
    const tree = show(<Sheet identity={{ kind: 'none' }} />)
    expect(tree.getByTestId(id('PersonBody'))).toBeTruthy()
    expect(tree.queryByTestId(id('AgentIdentity'))).toBeNull()
    // control: every other kind draws the agent's body.
    for (const identity of [OWN, VERIFIED, UNVERIFIED]) expect(isAgentIdentity(identity)).toBe(true)
  })

  it('a row opens the own variant: the owner, "Mention it as" and the setting', () => {
    const tree = show(<MembersAndSheet identities={{ [OWN_ROW.did]: OWN, [OTHER_ROW.did]: VERIFIED }} />)
    fireEvent.press(tree.getAllByTestId(id('AgentsSectionRow'))[0])
    const body = tree.getByTestId(id('AgentIdentity'))
    expect(tree.getByTestId(id('AgentIdentityOwner'))).toHaveTextContent('ConnectedAgents.BelongsTo')
    expect(body).toHaveTextContent(/ConnectedAgents\.MentionAs/)
    expect(tree.getByTestId(id('AnswersOthers'))).toBeTruthy()
    expect(tree.getByTestId(id('AnswersOthersSwitch'))).toBeTruthy()
    // The own agent is Keyring's: no delegation line, no "Not a member", no "can't tell".
    expect(tree.queryByTestId(id('AgentIdentityVerified'))).toBeNull()
    expect(tree.queryByText('ConnectedAgents.NotMemberPostsWith')).toBeNull()
    expect(tree.queryByTestId(id('AgentIdentityUnknown'))).toBeNull()
  })

  it('a row opens the verified variant: the mark, the ✓ line and "Not a member"', () => {
    const tree = show(<MembersAndSheet identities={{ [OWN_ROW.did]: OWN, [OTHER_ROW.did]: VERIFIED_OTHER }} />)
    fireEvent.press(tree.getAllByTestId(id('AgentsSectionRow'))[1])
    const body = tree.getByTestId(id('AgentIdentity'))
    // The sheet is the pressed row's agent, not the first one's.
    expect(within(body).getByRole('header')).toHaveTextContent('Study helper')
    expect(body).toHaveTextContent(/Rooms\.AgentBadge/)
    expect(within(body).getByTestId(id('AgentAvatar'), { includeHiddenElements: true })).toBeTruthy()
    // The icon's glyph is part of a line's text: the words are matched at its end.
    expect(tree.getByTestId(id('AgentIdentityVerified'))).toHaveTextContent(/ConnectedAgents\.VerifiedFromDelegation$/)
    expect(tree.getByText('ConnectedAgents.NotMemberPostsWith')).toBeTruthy()
    expect(tree.getByTestId(id('AgentIdentityOwner'))).toHaveTextContent('ConnectedAgents.BelongsTo')
    expect(body).toHaveTextContent(/ConnectedAgents\.MentionAs/)
    expect(tree.getByTestId(id('AgentIdentityDid'))).toHaveTextContent('ConnectedAgents.ItsIdentity')
    expect(tree.queryByTestId(id('AgentIdentityUnknown'))).toBeNull()
    expect(tree.queryByTestId(id('AnswersOthers'))).toBeNull()
  })

  it('the verified heading is the shortened DID when there is no name, and "Mention it as" needs a handle', () => {
    const tree = show(<AgentIdentityBody identity={{ ...VERIFIED, name: undefined, handle: undefined }} />)
    expect(tree.getByRole('header')).toHaveTextContent(shortDid(VERIFIED.did))
    expect(shortDid(VERIFIED.did)).not.toBe(VERIFIED.did)
    expect(tree.queryByText('ConnectedAgents.MentionAs')).toBeNull()
    // control: with a name, the name is the heading.
    expect(show(<AgentIdentityBody identity={VERIFIED} />).getByRole('header')).toHaveTextContent('Notes helper')
  })

  it('a row opens the unverified variant: no mark, OwnerUnknown, and the DID as its heading even with a name', () => {
    const unverified = { ...UNVERIFIED, did: OTHER_ROW.did, calledName: OTHER_ROW.name }
    const tree = show(<MembersAndSheet identities={{ [OWN_ROW.did]: OWN, [OTHER_ROW.did]: unverified }} />)
    fireEvent.press(tree.getAllByTestId(id('AgentsSectionRow'))[1])
    const body = tree.getByTestId(id('AgentIdentity'))
    expect(tree.getByTestId(id('AgentIdentityUnknown'))).toHaveTextContent(/ConnectedAgents\.OwnerUnknown$/)
    // No mark and no robot (PLAN:861), looked for inside the body: the section's rows behind it draw both.
    expect(body).not.toHaveTextContent(/Rooms\.AgentBadge/)
    expect(within(body).queryByTestId(id('AgentTag'), { includeHiddenElements: true })).toBeNull()
    expect(within(body).queryByTestId(id('AgentAvatar'), { includeHiddenElements: true })).toBeNull()
    // control: the rows behind it do draw them, so the queries above can find them.
    expect(tree.queryAllByTestId(id('AgentTag'), { includeHiddenElements: true })).toHaveLength(2)
    const heading = within(body).getByRole('header')
    expect(heading).toHaveTextContent(shortDid(OTHER_ROW.did))
    expect(heading).not.toHaveTextContent(/Study helper/)
    expect(heading).not.toHaveTextContent(/Notes helper/)
    expect(body).toHaveTextContent(/ConnectedAgents\.CallsItself/)
    expect(tree.getByTestId(id('AgentIdentityDid'))).toHaveTextContent('ConnectedAgents.ItsIdentity')
    expect(tree.queryByTestId(id('AgentIdentityOwner'))).toBeNull()
    expect(tree.queryByTestId(id('AgentIdentityVerified'))).toBeNull()
  })

  it('unverified without a claimed name draws no "calls itself"', () => {
    const tree = show(<AgentIdentityBody identity={{ kind: 'unverified', did: UNVERIFIED.did }} />)
    expect(tree.queryByText('ConnectedAgents.CallsItself')).toBeNull()
    // control: the same with a name draws it.
    expect(show(<AgentIdentityBody identity={UNVERIFIED} />).getByText('ConnectedAgents.CallsItself')).toBeTruthy()
  })

  it('a did:key shows NoVerifiedName, and a verified webvh name shows VerifiedName', () => {
    const key = show(<AgentIdentityBody identity={VERIFIED} />)
    expect(key.getByTestId(id('AgentIdentityVerifiedName'))).toHaveTextContent(/ConnectedAgents\.NoVerifiedName$/)
    const webvh = show(
      <AgentIdentityBody
        identity={{
          ...VERIFIED,
          did: 'did:webvh:QmExampleScid:agents.example.org:notes',
          verifiedName: 'agents.example.org/@notes',
        }}
      />
    )
    expect(webvh.getByTestId(id('AgentIdentityVerifiedName'))).toHaveTextContent(/ConnectedAgents\.VerifiedName$/)
    expect(webvh.queryByText('ConnectedAgents.NoVerifiedName')).toBeNull()
  })

  describe('the copy action', () => {
    const setString = jest.spyOn(Clipboard, 'setString')
    afterAll(() => setString.mockRestore())

    it('copies the whole DID (the line shows the short form: see "the values each line names")', () => {
      const tree = show(<AgentIdentityBody identity={UNVERIFIED} />)
      const copy = tree.getByTestId(id('AgentIdentityCopy'))
      expect(copy.props.accessibilityLabel).toBe('Rooms.CopyId')
      fireEvent.press(copy)
      expect(setString).toHaveBeenCalledWith(UNVERIFIED.did)
      expect(tree.getByTestId(id('AgentIdentityCopy')).props.accessibilityLabel).toBe('Rooms.IdCopied')
    })
  })

  it("the revoked-own repair (caller: fb's markOwnAgents, which still marks a revoked agent's past posts as the owner's) draws the own body with Revoked, without MentionAs or the setting", () => {
    const tree = show(<AgentIdentityBody identity={{ ...OWN, revoked: true }} answersOthers={answersRow()} />)
    expect(tree.getByTestId(id('AgentIdentityOwner'))).toHaveTextContent('ConnectedAgents.BelongsTo')
    expect(tree.getByTestId(id('AgentIdentityRevoked'))).toHaveTextContent('ConnectedAgents.StatusRevoked')
    expect(tree.getByTestId(id('AgentTag'))).toBeTruthy()
    expect(tree.queryByText('ConnectedAgents.MentionAs')).toBeNull()
    expect(tree.queryByTestId(id('AnswersOthers'))).toBeNull()
    // Still the owner's agent: "Keyring can't tell who this belongs to." would be false here.
    expect(tree.queryByTestId(id('AgentIdentityUnknown'))).toBeNull()
    // control: the same agent, not revoked, draws "Mention it as" and the setting, and no Revoked.
    const live = show(<AgentIdentityBody identity={OWN} answersOthers={answersRow()} />)
    expect(live.getByText('ConnectedAgents.MentionAs')).toBeTruthy()
    expect(live.getByTestId(id('AnswersOthers'))).toBeTruthy()
    expect(live.queryByTestId(id('AgentIdentityRevoked'))).toBeNull()
  })
})

/**
 * The test translator returns the bare key and drops its values, so the tests above prove which line is drawn, not
 * whose name is in it. Here a translator that writes the values out ("Key:owner=Ada") is swapped in, as
 * SignInScreen.test.tsx swaps the module's useTranslation, and every call's options are kept to check that names go
 * in unescaped.
 */
describe('the values each line names', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const translated = require('react-i18next') as { useTranslation: () => unknown }
  const mocked = translated.useTranslation
  let calls: Array<{ key: string; options?: Record<string, unknown> }> = []
  const t = (key: string, options?: Record<string, unknown>) => {
    calls.push({ key, options })
    const values = Object.entries(options ?? {}).filter(([name]) => name !== 'interpolation')
    return values.length ? `${key}:${values.map(([name, value]) => `${name}=${String(value)}`).join(',')}` : key
  }
  beforeEach(() => {
    calls = []
    translated.useTranslation = () => ({ t, i18n: { language: 'en', t } })
  })
  afterEach(() => {
    translated.useTranslation = mocked
  })

  it('the own body names its owner and its handle', () => {
    const tree = show(<AgentIdentityBody identity={OWN} />)
    expect(tree.getByTestId(id('AgentIdentityOwner'))).toHaveTextContent('ConnectedAgents.BelongsTo:owner=Ada')
    expect(tree.getByText('ConnectedAgents.MentionAs:handle=notes-helper-7f3k')).toBeTruthy()
  })

  it("the verified body names the agent's owner, its handle and its short DID", () => {
    const tree = show(<AgentIdentityBody identity={VERIFIED_OTHER} />)
    expect(tree.getByTestId(id('AgentIdentityOwner'))).toHaveTextContent('ConnectedAgents.BelongsTo:owner=Noor Haddad')
    expect(tree.getByText('ConnectedAgents.NotMemberPostsWith:owner=Noor Haddad')).toBeTruthy()
    expect(tree.getByText('ConnectedAgents.MentionAs:handle=study-helper-2c9d')).toBeTruthy()
    expect(tree.getByTestId(id('AgentIdentityDid'))).toHaveTextContent(
      `ConnectedAgents.ItsIdentity:did=${shortDid(OTHER_ROW.did)}`
    )
    // control: the short form is not the whole DID, so the line above would fail on the whole one.
    expect(shortDid(OTHER_ROW.did)).not.toBe(OTHER_ROW.did)
  })

  it('a verified name is named', () => {
    const tree = show(<AgentIdentityBody identity={{ ...VERIFIED, verifiedName: 'agents.example.org/@notes' }} />)
    expect(tree.getByTestId(id('AgentIdentityVerifiedName'))).toHaveTextContent(
      /ConnectedAgents\.VerifiedName:name=agents\.example\.org\/@notes$/
    )
  })

  it('the unverified body names the name it gave itself, under the DID', () => {
    const tree = show(<AgentIdentityBody identity={UNVERIFIED} />)
    expect(tree.getByText('ConnectedAgents.CallsItself:name=Notes helper')).toBeTruthy()
    expect(tree.getByTestId(id('AgentIdentityDid'))).toHaveTextContent(
      `ConnectedAgents.ItsIdentity:did=${shortDid(UNVERIFIED.did)}`
    )
  })

  it("each section row names its own agent's owner", () => {
    const tree = show(<AgentsSection own={[OWN_ROW]} others={[OTHER_ROW]} onOpen={none} />)
    const rows = tree.getAllByTestId(id('AgentsSectionRow'))
    expect(rows[0]).toHaveTextContent(/ConnectedAgents\.BelongsTo:owner=Ada/)
    expect(rows[1]).toHaveTextContent(/ConnectedAgents\.BelongsTo:owner=Noor Haddad/)
  })

  it('every name goes in unescaped, so "Noor\'s" is not drawn as "Noor&#39;s"', () => {
    show(<AgentsSection own={[OWN_ROW]} others={[OTHER_ROW]} onOpen={none} />)
    for (const identity of [OWN, VERIFIED_OTHER, UNVERIFIED]) show(<AgentIdentityBody identity={identity} />)
    const withValues = calls.filter((c) => Object.keys(c.options ?? {}).some((name) => name !== 'interpolation'))
    expect(withValues.length).toBeGreaterThan(8)
    expect(withValues.filter((c) => c.options?.interpolation === undefined).map((c) => c.key)).toEqual([])
  })
})

// RoomMembersTab, RoomPart and RoomIdentitySheet are not part of this views-only part, so with either switch off the
// members tab and the identity sheet are exactly as on the tip: they reach neither view nor either hook. Read from the
// files, as the reachability list in connected-agents' components.test.tsx reads imports.
const ROOMS = path.resolve(__dirname, '..')
const read = (file: string) => readFileSync(path.join(ROOMS, file), 'utf8')
const P1_NAMES = /AgentsSection|AgentIdentityBody|useMemberListAgents|useAgentIdentity/

describe('with the switches off, the members tab and the identity sheet are as on the tip', () => {
  it('RoomMembersTab, RoomPart and RoomIdentitySheet reach neither view nor either hook', () => {
    for (const file of ['components/RoomMembersTab.tsx', 'screens/RoomPart.tsx', 'components/RoomIdentitySheet.tsx'])
      expect([file, P1_NAMES.test(read(file))]).toEqual([file, false])
    // control: the pattern finds the names in a file that uses them.
    expect(P1_NAMES.test(read('__tests__/agentsSection.test.tsx'))).toBe(true)
  })

  it('the section never reaches the community listing, so no agent is added to its rows (PLAN:628)', () => {
    const source = read('components/AgentsSection.tsx')
    expect(/listCommunityMembers|CommunityRoomMember|RoomsService/.test(source.replace(/^\s*\*.*$/gm, ''))).toBe(false)
    // control: the reader sees those names where they are used.
    expect(/listCommunityMembers/.test(read('components/RoomMembersTab.tsx'))).toBe(true)
  })

  // A stand-in, not the brief's control: what the tab will draw (the section only when isAgentRoomsEnabled() and a
  // list isn't empty), restated in test code because the tab is not wired in this part. It checks the rule, not
  // RoomMembersTab; the real control ("always call the hook, and this fails") comes with the wiring follow-up. The
  // file-reading test above is what guards the tab today.
  const Gated: React.FC<{ own: AgentRow[]; others: AgentRow[] }> = ({ own, others }) =>
    isAgentRoomsEnabled() && (own.length > 0 || others.length > 0) ? (
      <AgentsSection own={own} others={others} onOpen={none} />
    ) : null

  afterEach(() => {
    setAgentRoomsEnabled(false)
    setAgentConnectEnabled(false)
  })

  it.each([
    ['both switches off', false, false],
    ['agent connect on and the rooms switch off', true, false],
    ['the rooms switch on and agent connect off', false, true],
  ])('with %s, no section', (_, connect, rooms) => {
    setAgentConnectEnabled(connect)
    setAgentRoomsEnabled(rooms)
    expect(show(<Gated own={[OWN_ROW]} others={[OTHER_ROW]} />).queryByTestId(id('AgentsSection'))).toBeNull()
  })

  it('control: with both on, the section is drawn, so the checks above can fail; and not with both lists empty', () => {
    setAgentConnectEnabled(true)
    setAgentRoomsEnabled(true)
    expect(show(<Gated own={[OWN_ROW]} others={[]} />).getByTestId(id('AgentsSection'))).toBeTruthy()
    expect(show(<Gated own={[]} others={[]} />).queryByTestId(id('AgentsSection'))).toBeNull()
  })
})
