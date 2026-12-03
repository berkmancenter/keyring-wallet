/**
 * The members tab's Agents section and an agent's identity body (§3.6, §3.16, §6; step 7.14; canvas frames 14 and 38
 * to 40; backlog 3 Section B, part T4). First the views, driven by fixtures shaped as `useMemberListAgents(roomId)` and
 * `useAgentIdentity(roomId, did)` answer; then their wiring: RoomMembersTab draws the section above the people with
 * `isAgentRoomsEnabled()`, RoomPart passes the hook's values in, and RoomIdentitySheet asks `useAgentIdentity` and
 * draws the agent's body for anything but 'none'. With the switches off, the tab and the sheet render as on the tip.
 *
 * The hooks module is wrapped, not replaced: each hook is the real one unless a test makes it answer a fixture, so a
 * hook that ignores the switch (as the controls need) can be put in front of the sheet's own gate.
 */
import Clipboard from '@react-native-clipboard/clipboard'
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native'
import React from 'react'
import { Text } from 'react-native'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import { setAgentConnectEnabled } from '../../connected-agents/agentConnectFlag'
import { setAgentRoomsEnabled } from '../../connected-agents/agentRoomsFlag'
import { ConnectedAgentsProvider, type ConnectedAgentsServices } from '../../connected-agents/ConnectedAgentsProvider'
import { agentRecord, FIXTURE_NOW } from '../../connected-agents/testing/fixtures'
import type { AgentRoom } from '../../connected-agents/types'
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
import { RoomIdentitySheet } from '../components/RoomIdentitySheet'
import { RoomMembersTab, type RoomMembersTabProps } from '../components/RoomMembersTab'
import { roomHandle } from '../components/RoomRow'
import { createSampleRoomsService } from '../sample/sampleRooms'
import type { CommunityRoomMember, OperationStatus, RoomsService, RoomVerb } from '../types'
import type { MyName } from '../useMyName'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
// "Turn on" asks for the phone's lock first (`confirmOwner`): it confirms here unless a test says otherwise.
const mockConfirmOwner = jest.fn(async (_reason: string): Promise<{ ok: boolean; reason?: string }> => ({ ok: true }))
jest.mock('../../trust-tasks/module/ownerConfirm', () => ({
  ...jest.requireActual('../../trust-tasks/module/ownerConfirm'),
  confirmOwner: (reason: string) => mockConfirmOwner(reason),
}))

let mockService: RoomsService | undefined
let mockParams: Record<string, string> | undefined
jest.mock('../useRoomsService', () => ({ useRoomsService: () => mockService }))
jest.mock('@react-navigation/elements', () => ({ useHeaderHeight: () => 100 }))
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('../../../../__mocks__/@react-navigation/native'),
  useRoute: () => ({ params: mockParams }),
}))
// Each hook is the real one unless a test makes it answer otherwise (reset before every test below).
jest.mock('../../connected-agents/rooms/hooks', () => {
  const actual = jest.requireActual('../../connected-agents/rooms/hooks')
  return {
    ...actual,
    useAgentIdentity: jest.fn(actual.useAgentIdentity),
    useMemberListAgents: jest.fn(actual.useMemberListAgents),
  }
})
const hooks = jest.requireMock('../../connected-agents/rooms/hooks') as {
  useAgentIdentity: jest.Mock
  useMemberListAgents: jest.Mock
}
const realHooks = jest.requireActual('../../connected-agents/rooms/hooks') as {
  useAgentIdentity: (...args: unknown[]) => unknown
  useMemberListAgents: (...args: unknown[]) => unknown
}
beforeEach(() => {
  hooks.useAgentIdentity.mockReset().mockImplementation(realHooks.useAgentIdentity)
  hooks.useMemberListAgents.mockReset().mockImplementation(realHooks.useMemberListAgents)
})

// eslint-disable-next-line @typescript-eslint/no-var-requires
const RoomPart = require('../screens/RoomPart').default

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

  // Review of #1463: a persona the phone cannot name is '' (never its label), so the row drew "Belongs to " with nothing.
  it('an owner with no name: no "Belongs to" line, nor in what is read aloud; CONTROL: a named owner keeps both', () => {
    const tree = show(<AgentsSection own={[row({ owner: '' }), OTHER_ROW]} others={[]} onOpen={none} />)
    const [unnamed, named] = tree.getAllByTestId(id('AgentsSectionRow'))
    expect(unnamed).not.toHaveTextContent(/ConnectedAgents\.BelongsTo/)
    expect(unnamed.props.accessibilityLabel).not.toMatch(/BelongsTo/)
    expect(unnamed.props.accessibilityLabel).toMatch(/@notes-helper-7f3k$/)
    expect(named).toHaveTextContent(/ConnectedAgents\.BelongsTo/)
    expect(named.props.accessibilityLabel).toMatch(/ConnectedAgents\.BelongsTo/)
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

  it('a verified name is drawn without its https:// scheme (§6 "domain/@name")', () => {
    const claim = 'https://agents.example.org/@notes'
    const tree = show(<AgentIdentityBody identity={{ ...VERIFIED, verifiedName: claim }} />)
    expect(tree.getByTestId(id('AgentIdentityVerifiedName'))).toHaveTextContent(
      /ConnectedAgents\.VerifiedName:name=agents\.example\.org\/@notes$/
    )
    expect(tree.getByTestId(id('AgentIdentityVerifiedName'))).not.toHaveTextContent(/https:/)
    // control: any other scheme is drawn as it is, without guessing.
    const other = show(
      <AgentIdentityBody identity={{ ...VERIFIED, verifiedName: 'http://agents.example.org/@notes' }} />
    )
    expect(other.getByTestId(id('AgentIdentityVerifiedName'))).toHaveTextContent(
      /ConnectedAgents\.VerifiedName:name=http:\/\/agents\.example\.org\/@notes$/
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

// ---- The wiring: RoomMembersTab, RoomPart and RoomIdentitySheet ----------------------------------------------------

const PLANNING = 'did:webvh:sample:planning'
const RIVER = { identityWords: '…river-stone', did: 'did:peer:2.sample-river' }
const AVAILABLE: OperationStatus = { status: 'available', reason: 'ok', detail: 'administrator' }
const BOTH = { own: [OWN_ROW], others: [OTHER_ROW] }
const ME: MyName = {}

const switches = (connect: boolean, rooms: boolean) => {
  setAgentConnectEnabled(connect)
  setAgentRoomsEnabled(rooms)
}
const OFF_CASES: [string, boolean, boolean][] = [
  ['both switches off', false, false],
  ['agent connect on and the rooms switch off', true, false],
  ['the rooms switch on and agent connect off', false, true],
]

/** The tab over the sample room, with a listing that answers `members`, or is refused with `refused`. */
const tab = async (props: Partial<RoomMembersTabProps> & { members?: CommunityRoomMember[]; refused?: Error } = {}) => {
  const { members = [RIVER].map((identity) => ({ identity, verbs: ['read', 'write'] as RoomVerb[] })), refused } = props
  const service = createSampleRoomsService()
  const listCommunityMembers = jest
    .spyOn(service, 'listCommunityMembers')
    .mockImplementation(async () => (refused ? Promise.reject(refused) : members))
  const room = await service.getRoom(PLANNING)
  const tree = show(<RoomMembersTab service={service} room={room} status={AVAILABLE} me={ME} {...props} />)
  return { tree, listCommunityMembers, room }
}
/** What a tree draws, every element and prop but its handlers (a new closure each render is no difference). */
const drawn = (tree: ReturnType<typeof show>) => JSON.stringify(tree.toJSON())
/** The tab once its listing has answered. */
const settled = async (tree: ReturnType<typeof show>) =>
  waitFor(() =>
    expect(
      tree.queryByTestId(id('RoomMembersList')) ??
        tree.queryByTestId(id('RoomMembersFailed')) ??
        tree.queryByTestId(id('RoomMembersUnavailable')) ??
        tree.queryByTestId(id('RoomMembersNone'))
    ).toBeTruthy()
  )

describe('with the switches off, the members tab and the identity sheet render as on the tip', () => {
  afterEach(() => switches(false, false))

  // control: drop `isAgentRoomsEnabled() &&` from RoomMembersTab's `showAgents` (draw the section regardless of the
  // flag), and this fails.
  it.each(OFF_CASES)('with %s, the tab given agents draws exactly what it draws given none', async (_, c, r) => {
    switches(c, r)
    const given = await tab({ agents: BOTH })
    await settled(given.tree)
    expect(given.tree.queryByTestId(id('AgentsSection'))).toBeNull()
    expect(given.tree.queryByTestId(id('RoomMembersPeople'))).toBeNull()
    const tip = await tab()
    await settled(tip.tree)
    expect(drawn(given.tree)).toBe(drawn(tip.tree))
  })

  // control: mount RoomIdentitySheet's AgentOrPersonBody whatever `isAgentRoomsEnabled()` says (always call the
  // hook), and this fails: the hook here answers an own agent even with the switches off.
  it.each(OFF_CASES)('with %s, the sheet is the person sheet and asks no hook, even for an agent', (_, c, r) => {
    switches(c, r)
    hooks.useAgentIdentity.mockImplementation(() => OWN)
    const sheet = (extra: object) =>
      show(
        <RoomIdentitySheet
          identity={{ did: OWN_ROW.did }}
          mine={false}
          me={ME}
          onClose={none}
          onOpenProfile={none}
          {...extra}
        />
      )
    const given = sheet({ roomId: PLANNING, byAgent: true, calledName: OWN_ROW.name })
    expect(given.getByTestId(id('RoomIdentityName'))).toBeTruthy()
    expect(given.queryByTestId(id('AgentIdentity'))).toBeNull()
    expect(hooks.useAgentIdentity).not.toHaveBeenCalled()
    expect(drawn(given)).toBe(drawn(sheet({})))
  })

  it('control: with both on, the same tab draws the section with the people under "Members", and the sheet the agent', async () => {
    switches(true, true)
    const { tree } = await tab({ agents: BOTH })
    await settled(tree)
    expect(tree.getByTestId(id('AgentsSection'))).toBeTruthy()
    expect(tree.getByTestId(id('RoomMembersPeople'))).toHaveTextContent('Rooms.Members')
    hooks.useAgentIdentity.mockImplementation(() => VERIFIED_OTHER)
    const sheet = show(
      <RoomIdentitySheet identity={{ did: OTHER_ROW.did }} mine={false} me={ME} onClose={none} onOpenProfile={none} />
    )
    expect(sheet.getByTestId(id('AgentIdentity'))).toBeTruthy()
    expect(sheet.queryByTestId(id('RoomIdentityName'))).toBeNull()
  })

  it("with both on and both lists empty, the tab is the tip's: no section, no heading", async () => {
    switches(true, true)
    const { tree } = await tab({ agents: { own: [], others: [] } })
    await settled(tree)
    expect(tree.queryByTestId(id('AgentsSection'))).toBeNull()
    expect(tree.queryByTestId(id('RoomMembersPeople'))).toBeNull()
  })
})

describe('the members tab with the switches on', () => {
  beforeEach(() => switches(true, true))
  afterEach(() => switches(false, false))

  it('the section draws when the people listing failed', async () => {
    const { tree } = await tab({ agents: { own: [OWN_ROW], others: [] }, refused: new Error('unreachable') })
    await waitFor(() => tree.getByTestId(id('RoomMembersFailed')))
    expect(tree.getByTestId(id('AgentsSection'))).toBeTruthy()
    expect(tree.getAllByTestId(id('AgentsSectionRow'))).toHaveLength(1)
  })

  it('the section draws where the people listing may not be read, and where it is never asked', async () => {
    const adminOnly: OperationStatus = { status: 'unavailable', reason: 'adminOnly', detail: '' }
    const refused = await tab({ agents: { own: [OWN_ROW], others: [] }, status: adminOnly })
    expect(refused.tree.getByTestId(id('RoomMembersUnavailable'))).toBeTruthy()
    expect(refused.tree.getByTestId(id('AgentsSection'))).toBeTruthy()
    expect(refused.listCommunityMembers).not.toHaveBeenCalled()
  })

  it("no agent is ever passed to listCommunityMembers' rows", async () => {
    const { tree, listCommunityMembers, room } = await tab({ agents: BOTH })
    await waitFor(() => tree.getByTestId(id('RoomMembersList')))
    // The listing is asked with the room alone, and draws its own members: one row, RIVER's.
    expect(listCommunityMembers.mock.calls).toEqual([[room.communityDid, room.roomId]])
    const people = within(tree.getByTestId(id('RoomMembersList')))
    expect(people.getByTestId(id(`RoomMember_${roomHandle(RIVER.did)}`))).toBeTruthy()
    for (const agent of [OWN_ROW, OTHER_ROW])
      expect(tree.queryByTestId(id(`RoomMember_${roomHandle(agent.did)}`))).toBeNull()
    expect(people.queryAllByTestId(id('AgentsSectionRow'))).toHaveLength(0)
    // control: the agents are drawn, in their own section.
    expect(within(tree.getByTestId(id('AgentsSection'))).getAllByTestId(id('AgentsSectionRow'))).toHaveLength(2)
  })

  it("a row opens the identity sheet through onOpenIdentity, with the agent's DID alone", async () => {
    const onOpenIdentity = jest.fn()
    const { tree } = await tab({ agents: BOTH, onOpenIdentity })
    fireEvent.press(tree.getAllByTestId(id('AgentsSectionRow'))[1])
    expect(onOpenIdentity.mock.calls).toEqual([[{ did: OTHER_ROW.did }]])
  })
})

describe("Room: a post's author opens the sheet asked as an agent's only when its posts are by an agent", () => {
  afterEach(() => switches(false, false))

  it('an agent-written post opens the agent body; a person-written one, the person sheet', async () => {
    switches(true, true)
    mockService = createSampleRoomsService()
    mockParams = { roomId: PLANNING }
    // Unverified for whatever the sheet is told is an agent's, none otherwise: only Room's byAgent decides.
    hooks.useAgentIdentity.mockImplementation((_room: string, did: string, post?: { byAgent?: boolean }) =>
      post?.byAgent ? { kind: 'unverified', did } : { kind: 'none' }
    )
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Room = require('../screens/Room').default as React.FC
    const tree = show(<Room />)
    await waitFor(() => expect(tree.getAllByTestId(id('RoomPostAuthor')).length).toBeGreaterThan(1))
    const seen = new Set<string>()
    for (const author of tree.getAllByTestId(id('RoomPostAuthor'))) {
      fireEvent.press(author)
      await waitFor(() => tree.getByTestId(id('RoomIdentitySheet')))
      seen.add(tree.queryByTestId(id('AgentIdentityUnknown')) ? 'agent' : 'person')
      expect(hooks.useAgentIdentity).toHaveBeenLastCalledWith(PLANNING, expect.any(String), expect.anything())
      fireEvent.press(within(tree.getByTestId(id('RoomIdentitySheet'))).getByTestId(id('RoomIdentityClose')))
      await waitFor(() => expect(tree.queryByTestId(id('RoomIdentitySheet'))).toBeNull())
    }
    // control: drop Room's byAgent prop on RoomIdentitySheet, and no author opens the agent body.
    expect([...seen].sort()).toEqual(['agent', 'person'])
  })
})

describe('RoomPart: a row of the Agents section opens the sheet with the right variant', () => {
  const navigation = jest.requireMock('@react-navigation/native').useNavigation() as { navigate: jest.Mock }
  const IDENTITIES: Record<string, AgentIdentity> = { [OWN_ROW.did]: OWN, [OTHER_ROW.did]: VERIFIED_OTHER }

  const part = () => {
    mockParams = { roomId: PLANNING, part: 'members' }
    return show(<RoomPart />)
  }
  const sheet = (tree: ReturnType<typeof show>) => within(tree.getByTestId(id('RoomIdentitySheet')))

  beforeEach(() => {
    switches(true, true)
    mockService = createSampleRoomsService()
    navigation.navigate.mockClear()
    hooks.useMemberListAgents.mockImplementation(() => BOTH)
    hooks.useAgentIdentity.mockImplementation((_room: string, did: string) => IDENTITIES[did] ?? { kind: 'none' })
  })
  afterEach(() => switches(false, false))

  it('the verified row: the mark, the ✓ line and "Not a member"; the sheet is asked as an agent\'s', async () => {
    const tree = part()
    await waitFor(() => tree.getByTestId(id('AgentsSection')))
    fireEvent.press(tree.getAllByTestId(id('AgentsSectionRow'))[1])
    await waitFor(() => tree.getByTestId(id('AgentIdentity')))
    expect(sheet(tree).getByTestId(id('AgentIdentityVerified'))).toBeTruthy()
    expect(sheet(tree).getByText('ConnectedAgents.NotMemberPostsWith')).toBeTruthy()
    expect(sheet(tree).queryByTestId(id('RoomIdentityName'))).toBeNull()
    expect(hooks.useMemberListAgents).toHaveBeenCalledWith(PLANNING)
    expect(hooks.useAgentIdentity).toHaveBeenLastCalledWith(PLANNING, OTHER_ROW.did, {
      byAgent: true,
      calledName: OTHER_ROW.name,
    })
    fireEvent.press(sheet(tree).getByTestId(id('RoomIdentityClose')))
    await waitFor(() => expect(tree.queryByTestId(id('RoomIdentitySheet'))).toBeNull())
  })

  it('an unverified answer: no mark, OwnerUnknown, the DID as its heading', async () => {
    hooks.useAgentIdentity.mockImplementation((_room: string, did: string) => ({
      kind: 'unverified',
      did,
      calledName: OTHER_ROW.name,
    }))
    const tree = part()
    await waitFor(() => tree.getByTestId(id('AgentsSection')))
    fireEvent.press(tree.getAllByTestId(id('AgentsSectionRow'))[1])
    await waitFor(() => tree.getByTestId(id('AgentIdentity')))
    expect(sheet(tree).getByTestId(id('AgentIdentityUnknown'))).toBeTruthy()
    expect(sheet(tree).queryByTestId(id('AgentTag'), { includeHiddenElements: true })).toBeNull()
    expect(sheet(tree).getByRole('header')).toHaveTextContent(shortDid(OTHER_ROW.did))
  })

  it("a 'none' identity draws the person sheet", async () => {
    hooks.useAgentIdentity.mockImplementation(() => ({ kind: 'none' }))
    const tree = part()
    await waitFor(() => tree.getByTestId(id('AgentsSection')))
    fireEvent.press(tree.getAllByTestId(id('AgentsSectionRow'))[0])
    await waitFor(() => tree.getByTestId(id('RoomIdentitySheet')))
    expect(sheet(tree).getByTestId(id('RoomIdentityName'))).toBeTruthy()
    expect(sheet(tree).queryByTestId(id('AgentIdentity'))).toBeNull()
  })
})

describe('RoomPart with the real hooks: the own row opens the own variant, and "Answers other people" works there', () => {
  const ROOM_ROW: AgentRoom = {
    roomId: PLANNING,
    hostDid: 'did:web:host.example',
    name: 'Planning',
    tier: 'open',
    addedAt: new Date(FIXTURE_NOW).toISOString(),
    personaDid: 'did:webvh:persona.example:ada',
    personaContext: 'persona-ctx-ada',
  }
  const record = agentRecord({ id: 'agent-notes', agentDid: OWN_ROW.did, name: 'Notes helper', rooms: [ROOM_ROW] })

  const part = (setAnswersOthers: jest.Mock) => {
    const services = {
      clock: () => FIXTURE_NOW,
      listConnections: async () => [record],
      personas: async () => [{ did: record.ownerPersonaDid, name: 'Ada' }],
      actions: { setAnswersOthers },
    } as unknown as ConnectedAgentsServices
    mockParams = { roomId: PLANNING, part: 'members' }
    return show(
      <ConnectedAgentsProvider services={services}>
        <RoomPart />
      </ConnectedAgentsProvider>
    )
  }
  const openOwn = async (tree: ReturnType<typeof show>) => {
    await waitFor(() => tree.getByTestId(id('AgentsSectionRow')))
    fireEvent.press(tree.getByTestId(id('AgentsSectionRow')))
    await waitFor(() => tree.getByTestId(id('AnswersOthersSwitch')))
  }

  beforeEach(() => {
    switches(true, true)
    mockService = createSampleRoomsService()
    hooks.useMemberListAgents.mockImplementation(realHooks.useMemberListAgents)
    hooks.useAgentIdentity.mockImplementation(realHooks.useAgentIdentity)
  })
  afterEach(() => switches(false, false))

  it('the own variant shows the owner and the setting', async () => {
    const tree = part(jest.fn())
    await openOwn(tree)
    expect(tree.getByTestId(id('AgentIdentityOwner'))).toHaveTextContent('ConnectedAgents.BelongsTo')
    expect(tree.getByTestId(id('AnswersOthers'))).toBeTruthy()
    // The section's row is the own agent's, from its record's rooms.
    expect(tree.getByTestId(id('AgentsSection'))).toHaveTextContent(/Notes helper/)
  })

  it('turning it on asks first, in the sheet; only "Turn on" sets it; a throw says it was not saved until the next change', async () => {
    const setAnswersOthers = jest.fn(async () => {
      throw new Error('store')
    })
    const tree = part(setAnswersOthers)
    await openOwn(tree)
    fireEvent(tree.getByTestId(id('AnswersOthersSwitch')), 'valueChange', true)
    expect(tree.getByTestId(id('AnswersOnConfirm'))).toBeTruthy()
    expect(tree.queryByTestId(id('AgentIdentity'))).toBeNull()
    expect(setAnswersOthers).not.toHaveBeenCalled()
    fireEvent.press(tree.getByTestId(id('AnswersOnKeepOff')))
    expect(tree.queryByTestId(id('AnswersOnConfirm'))).toBeNull()
    expect(setAnswersOthers).not.toHaveBeenCalled()
    fireEvent(tree.getByTestId(id('AnswersOthersSwitch')), 'valueChange', true)
    fireEvent.press(tree.getByTestId(id('AnswersOnTurnOn')))
    await waitFor(() => tree.getByTestId(id('AnswersOthersNotSaved')))
    expect(setAnswersOthers.mock.calls).toEqual([[record.id, true]])
    expect(tree.queryByTestId(id('AnswersOnConfirm'))).toBeNull()
    // The next change clears the line as it starts; turning off asks nothing first.
    setAnswersOthers.mockImplementation(async () => ({ ok: true }) as never)
    fireEvent(tree.getByTestId(id('AnswersOthersSwitch')), 'valueChange', false)
    await waitFor(() => expect(tree.queryByTestId(id('AnswersOthersNotSaved'))).toBeNull())
    expect(setAnswersOthers.mock.calls[1]).toEqual([record.id, false])
    expect(tree.queryByTestId(id('AnswersOnConfirm'))).toBeNull()
  })
})

/**
 * IDN-L (backlog 5 part 2): until `useAgentIdentity` settles the sheet draws neither the person's body nor the agent's,
 * so a person is never drawn for a moment before the agent.
 */
describe('RoomIdentitySheet while useAgentIdentity loads', () => {
  const record = agentRecord({ id: 'agent-notes', agentDid: OWN_ROW.did, name: 'Notes helper' })

  /** The real hook over services whose `listConnections` answers only when `release` is called. */
  const held = () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((r) => (release = r))
    const services = {
      clock: () => FIXTURE_NOW,
      listConnections: async () => {
        await gate
        return [record]
      },
      personas: async () => [{ did: record.ownerPersonaDid, name: 'Ada' }],
      actions: { setAnswersOthers: jest.fn() },
    } as unknown as ConnectedAgentsServices
    return { services, release }
  }
  const sheet = (services: ConnectedAgentsServices, extra: object = {}) =>
    show(
      <ConnectedAgentsProvider services={services}>
        <RoomIdentitySheet
          identity={{ did: OWN_ROW.did }}
          mine={false}
          me={ME}
          onClose={none}
          onOpenProfile={none}
          roomId={PLANNING}
          {...extra}
        />
      </ConnectedAgentsProvider>
    )
  const neitherBody = (tree: ReturnType<typeof show>) => {
    expect(tree.getByTestId(id('RoomIdentityLoading'))).toBeTruthy()
    expect(tree.queryByTestId(id('RoomIdentityName'))).toBeNull()
    expect(tree.queryByTestId(id('RoomIdentitySheet'))).toBeNull()
    expect(tree.queryByTestId(id('AgentIdentity'))).toBeNull()
  }

  beforeEach(() => {
    switches(true, true)
    hooks.useAgentIdentity.mockImplementation(realHooks.useAgentIdentity)
  })
  afterEach(() => switches(false, false))

  it("a 'loading' answer draws neither the person body nor the agent body", () => {
    hooks.useAgentIdentity.mockImplementation(() => ({ kind: 'loading' }))
    neitherBody(sheet(held().services, { byAgent: true }))
  })

  it("while the read is out, neither body is drawn; control: once it settles, the agent's body", async () => {
    const { services, release } = held()
    const tree = sheet(services, { byAgent: true, calledName: 'Notes helper' })
    await act(async () => new Promise((r) => setTimeout(r, 10)))
    neitherBody(tree)
    await act(async () => release())
    await waitFor(() => tree.getByTestId(id('AgentIdentity')))
    expect(tree.getByTestId(id('AgentIdentityOwner'))).toHaveTextContent('ConnectedAgents.BelongsTo')
    expect(tree.queryByTestId(id('RoomIdentityName'))).toBeNull()
    expect(tree.queryByTestId(id('RoomIdentityLoading'))).toBeNull()
  })

  it("a post that isn't an agent's settles as 'none': the person body, once the read is done", async () => {
    const { services, release } = held()
    const tree = sheet(services, { identity: { did: RIVER.did, identityWords: RIVER.identityWords } })
    await act(async () => new Promise((r) => setTimeout(r, 10)))
    neitherBody(tree)
    await act(async () => release())
    await waitFor(() => tree.getByTestId(id('RoomIdentityName')))
    expect(tree.queryByTestId(id('AgentIdentity'))).toBeNull()
    expect(tree.queryByTestId(id('RoomIdentityLoading'))).toBeNull()
  })

  it('the sheet can be closed while it loads', () => {
    const onClose = jest.fn()
    const tree = sheet(held().services, { byAgent: true, onClose })
    neitherBody(tree)
    fireEvent.press(tree.getByTestId(id('RoomIdentityClose')))
    fireEvent.press(tree.getByTestId(id('RoomIdentityBackdrop')))
    expect(onClose).toHaveBeenCalledTimes(2)
  })
})
