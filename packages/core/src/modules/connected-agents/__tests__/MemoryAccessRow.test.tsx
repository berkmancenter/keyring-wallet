/**
 * One reader of the profile on Your profile (`MemoryAccessRow`, 12-05): its name ("An app you approved" with none), that
 * anyone can type any name, until when it can read or that its access ended, its notice line once revoked, and Revoke,
 * "What it read" and Remove. Never the AI agent mark or tag. Each row is one connection, by its handle.
 */
import { fireEvent, render } from '@testing-library/react-native'
import { readFileSync } from 'fs'
import path from 'path'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import { AgentAvatar } from '../components/AgentMark'
import MemoryAccessRow, { type MemoryAccessRowProps, readerStatusWords } from '../components/MemoryAccessRow'
import { hcpText } from '../hcp/copy'
import { hcpConnectionFromListedGrant } from '../hcp/listedGrants'
import { hcpHandle, hcpStatusKept } from '../hcp/status'
import type { HcpConnection } from '../hcp/types'

import { formatSampleTime, HCP_CONNECTED, HCP_EXPIRED, HCP_LIST_NOW, HCP_REVOKED } from './fixtures/screenStatesHcpList'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const id = testIdWithKey
const en = (key: Parameters<typeof hcpText>[0], params?: Record<string, string>) => hcpText(key, 'en', params)
const formatTime = (iso: string) => `at ${iso.slice(11, 16)}`
// The test app shows i18n keys as they are.
const UNTIL = 'ConnectedAgents.ReaderUntil'
const KEPT = 'ConnectedAgents.ReaderKept'
const ENDED = 'ConnectedAgents.ReaderEnded'

/** Rows as the list draws them, one per connection. */
const rows = (connections: HcpConnection[], over: Partial<MemoryAccessRowProps> = {}) => {
  const on = { onOpen: jest.fn(), onRevoke: jest.fn(), onWhatItSaw: jest.fn() }
  const tree = render(
    <BasicAppContext>
      {connections.map((c) => (
        <MemoryAccessRow
          key={hcpHandle(c)}
          connection={c}
          now={HCP_LIST_NOW}
          formatTime={formatTime}
          {...on}
          {...over}
        />
      ))}
    </BasicAppContext>
  )
  return { tree, ...on, onRemove: (over.onRemove ?? jest.fn()) as jest.Mock }
}

it('draws one row per connection, with its name, "Anyone can type any name." and until when it can read', () => {
  const { tree } = rows([HCP_CONNECTED, HCP_EXPIRED])
  expect(tree.getAllByTestId(id('HcpAgentRow'))).toHaveLength(2)
  expect(tree.getByText('Notes helper')).toBeTruthy()
  expect(tree.getByText('Travel agent')).toBeTruthy()
  expect(tree.getAllByTestId(id('HcpAgentRowUnverified')).map((n) => n.props.children)).toEqual([
    'ConnectedAgents.ReaderNameUnchecked',
    'ConnectedAgents.ReaderNameUnchecked',
  ])
  expect(tree.getAllByTestId(id('HcpAgentRowStatus')).map((n) => n.props.accessibilityLabel)).toEqual([UNTIL, ENDED])
})

it('is never drawn as an AI agent: no robot mark, no "AI agent" tag, no "Memory access"', () => {
  const { tree } = rows([HCP_CONNECTED, HCP_EXPIRED])
  // The mark is hidden from screen readers, so it is looked for among hidden elements too.
  expect(tree.queryByTestId(id('AgentAvatar'), { includeHiddenElements: true })).toBeNull()
  expect(tree.queryByText('Rooms.AgentBadge')).toBeNull()
  expect(tree.queryByLabelText(/Rooms\.AgentBadge/)).toBeNull()
  expect(tree.queryByText(/Memory access|RowMemoryAccess/)).toBeNull()
  // CONTROL: the AI agent mark is found by that testID wherever it is drawn.
  const mark = render(
    <BasicAppContext>
      <AgentAvatar />
    </BasicAppContext>
  )
  expect(mark.getByTestId(id('AgentAvatar'), { includeHiddenElements: true })).toBeTruthy()
})

it('a reader stored with no name reads "An app you approved"; CONTROL: a named one reads its name', () => {
  const unnamed = rows([{ ...HCP_CONNECTED, name: '  ' }]).tree
  expect(unnamed.getByText('ConnectedAgents.ReaderUnnamed')).toBeTruthy()
  expect(unnamed.getByTestId(id('HcpAgentRowOpen')).props.accessibilityLabel).toBe(
    `ConnectedAgents.ReaderUnnamed, ${UNTIL}`
  )
  const named = rows([HCP_CONNECTED]).tree
  expect(named.queryByText('ConnectedAgents.ReaderUnnamed')).toBeNull()
  expect(named.getByText('Notes helper')).toBeTruthy()
})

describe('readerStatusWords', () => {
  const t = (key: string, params?: Record<string, string>) => (params ? `${key} ${JSON.stringify(params)}` : key)
  it('a temporary grant: "Can read until <time>", with its end time; kept: until you revoke it; ended: access ended', () => {
    expect(readerStatusWords(t, hcpStatusKept(HCP_CONNECTED, HCP_LIST_NOW), formatSampleTime)).toBe(
      `${UNTIL} {"time":"14:30"}`
    )
    expect(
      readerStatusWords(
        t,
        hcpStatusKept({ ...HCP_CONNECTED, persistence: 'persistent' }, HCP_LIST_NOW),
        formatSampleTime
      )
    ).toBe(KEPT)
    expect(readerStatusWords(t, hcpStatusKept(HCP_EXPIRED, HCP_LIST_NOW), formatSampleTime)).toBe(ENDED)
    expect(readerStatusWords(t, hcpStatusKept(HCP_REVOKED.told, HCP_LIST_NOW), formatSampleTime)).toBe(ENDED)
  })
})

it.each<[string, HcpConnection, string, string | undefined]>([
  ['connected', HCP_CONNECTED, UNTIL, undefined],
  ['expired', HCP_EXPIRED, ENDED, undefined],
  ['revoked, telling', HCP_REVOKED.telling, ENDED, en('RevokeTelling', { name: 'Notes helper' })],
  ['revoked, told', HCP_REVOKED.told, ENDED, en('RevokeTold', { name: 'Notes helper', time: 'at 14:02' })],
  ['revoked, not told', HCP_REVOKED.notTold, ENDED, en('RevokeNotTold', { name: 'Notes helper', time: 'at 14:17' })],
  ['revoked, nothing disclosed', HCP_REVOKED.nothingDisclosed, ENDED, en('RevokeNothingDisclosed')],
  [
    'revoked, the VTA lists it revoked',
    { ...HCP_REVOKED.telling, notice: { state: 'telling', vtaRevoked: true } },
    ENDED,
    // The notice still waits: "Telling…", as before the later line (12-05).
    en('RevokeTelling', { name: 'Notes helper' }),
  ],
])('a %s row shows its status, and a revoked one its notice line', (_, connection, status, notice) => {
  const { tree } = rows([connection])
  expect(tree.getByTestId(id('HcpAgentRowStatus')).props.accessibilityLabel).toBe(status)
  if (notice) expect(tree.getByTestId(id('HcpNoticeLine')).props.accessibilityLabel).toBe(notice)
  else expect(tree.queryByTestId(id('HcpNoticeLine'))).toBeNull()
})

it('a revoked row and a row at its end both read "Access ended"; CONTROL: just before its end, "Can read until"', () => {
  const at = (now: Date) =>
    rows([HCP_REVOKED.told, { ...HCP_CONNECTED, id: 'did:key:z6MkOther', name: 'Other' }], { now })
      .tree.getAllByTestId(id('HcpAgentRowStatus'))
      .map((n) => n.props.accessibilityLabel)
  expect(at(new Date(HCP_CONNECTED.expiresAt))).toEqual([ENDED, ENDED])
  expect(at(new Date(Date.parse(HCP_CONNECTED.expiresAt) - 1))).toEqual([ENDED, UNTIL])
})

it('Revoke shows on a connected row only, and calls back with its handle', () => {
  const { tree, onRevoke } = rows([HCP_EXPIRED, HCP_CONNECTED, HCP_REVOKED.telling])
  const revoke = tree.getAllByTestId(id('HcpAgentRowRevoke'))
  expect(revoke).toHaveLength(1)
  expect(revoke[0].props.accessibilityLabel).toBe(`${en('Revoke')}, Notes helper`)
  fireEvent.press(revoke[0])
  expect(onRevoke.mock.calls).toEqual([[hcpHandle(HCP_CONNECTED)]])
})

it('CONTROL: the same connection revoked has no Revoke; connected, it has one', () => {
  expect(rows([HCP_CONNECTED]).tree.queryAllByTestId(id('HcpAgentRowRevoke'))).toHaveLength(1)
  for (const revoked of Object.values(HCP_REVOKED))
    expect(rows([revoked]).tree.queryByTestId(id('HcpAgentRowRevoke'))).toBeNull()
})

it('a tap on a row opens it, and "What it read" opens what it read', () => {
  const { tree, onOpen, onWhatItSaw } = rows([HCP_CONNECTED, HCP_EXPIRED])
  fireEvent.press(tree.getByLabelText(`Travel agent, ${ENDED}`))
  expect(onOpen.mock.calls).toEqual([[hcpHandle(HCP_EXPIRED)]])
  fireEvent.press(tree.getAllByTestId(id('HcpAgentRowWhatItSaw'))[0])
  expect(onWhatItSaw.mock.calls).toEqual([[hcpHandle(HCP_CONNECTED)]])
})

it('made through another VTA: says so, as the base rows do; CONTROL: not otherwise', () => {
  const other = rows([HCP_REVOKED.telling], { otherVta: true }).tree
  expect(other.getByTestId(id('HcpAgentRowOtherVta'))).toHaveTextContent('ConnectedAgents.OtherVtaLine')
  expect(rows([HCP_REVOKED.telling]).tree.queryByTestId(id('HcpAgentRowOtherVta'))).toBeNull()
})

// Remove on an ended row (revoked or expired), and "Removing…" while it runs.
it('Remove shows on an ended row only (expired or revoked), and calls back with its handle', () => {
  const { tree, onRemove } = rows([HCP_CONNECTED, HCP_EXPIRED, HCP_REVOKED.told], { onRemove: jest.fn() })
  const remove = tree.getAllByTestId(id('HcpAgentRowRemove'))
  expect(remove.map((r) => r.props.accessibilityLabel)).toEqual([
    `${en('Remove')}, Travel agent`,
    `${en('Remove')}, Notes helper`,
  ])
  fireEvent.press(remove[0])
  expect(onRemove.mock.calls).toEqual([[hcpHandle(HCP_EXPIRED)]])
})

it('CONTROL: a connected row has Revoke and no Remove', () => {
  const { tree } = rows([HCP_CONNECTED], { onRemove: jest.fn() })
  expect(tree.queryByTestId(id('HcpAgentRowRemove'))).toBeNull()
  expect(tree.getByTestId(id('HcpAgentRowRevoke'))).toBeTruthy()
})

it('no Remove without a handler, even on an ended row', () => {
  expect(rows([HCP_EXPIRED, HCP_REVOKED.told]).tree.queryByTestId(id('HcpAgentRowRemove'))).toBeNull()
})

it('a row being removed shows "Removing…" in place of its actions; another keeps its own', () => {
  const one = render(
    <BasicAppContext>
      <MemoryAccessRow
        connection={HCP_EXPIRED}
        now={HCP_LIST_NOW}
        formatTime={formatTime}
        onOpen={jest.fn()}
        onRevoke={jest.fn()}
        onWhatItSaw={jest.fn()}
        onRemove={jest.fn()}
        removing
      />
      <MemoryAccessRow
        connection={HCP_REVOKED.told}
        now={HCP_LIST_NOW}
        formatTime={formatTime}
        onOpen={jest.fn()}
        onRevoke={jest.fn()}
        onWhatItSaw={jest.fn()}
        onRemove={jest.fn()}
      />
    </BasicAppContext>
  )
  expect(one.getAllByTestId(id('HcpAgentRowRemoving'))).toHaveLength(1)
  expect(one.getByText(en('Removing'))).toBeTruthy()
  expect(one.getAllByTestId(id('HcpAgentRowRemove'))).toHaveLength(1)
  expect(one.getAllByTestId(id('HcpAgentRowWhatItSaw'))).toHaveLength(1)
})

describe('a grant kept connected (no end time)', () => {
  // "Can read until you revoke it"; the test app shows i18n keys as they are.
  const CONNECTED = KEPT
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

  it.each([
    ['kept connected on this phone (old end date, now past)', kept],
    ['listed by the VTA with no end', listed],
  ])(
    '%s reads "Can read until you revoke it" with no end time, offers Revoke, and never Remove',
    (_case, connection) => {
      const { tree } = rows([connection], { onRemove: jest.fn() })
      expect(tree.getByText(CONNECTED)).toBeTruthy()
      expect(tree.queryByText(/9999/)).toBeNull()
      expect(tree.queryByText(UNTIL)).toBeNull()
      expect(tree.queryByText(ENDED)).toBeNull()
      expect(tree.getByTestId(id('HcpAgentRowRevoke'))).toBeTruthy()
      expect(tree.queryByTestId(id('HcpAgentRowRemove'))).toBeNull()
    }
  )

  it('control: the same grant without "kept connected", past its end, reads expired: Remove, no Revoke', () => {
    const { tree } = rows([HCP_EXPIRED], { onRemove: jest.fn() })
    expect(tree.getByText(ENDED)).toBeTruthy()
    expect(tree.queryByText(CONNECTED)).toBeNull()
    expect(tree.queryByTestId(id('HcpAgentRowRevoke'))).toBeNull()
    expect(tree.getByTestId(id('HcpAgentRowRemove'))).toBeTruthy()
  })

  it('control: a kept-connected grant that was revoked reads revoked: Remove once told, no Revoke', () => {
    const { tree } = rows([{ ...kept, revokedAt: '2026-11-27T12:00:00.000Z', notice: { state: 'nothingDisclosed' } }], {
      onRemove: jest.fn(),
    })
    expect(tree.getByText(ENDED)).toBeTruthy()
    expect(tree.queryByTestId(id('HcpAgentRowRevoke'))).toBeNull()
    expect(tree.getByTestId(id('HcpAgentRowRemove'))).toBeTruthy()
  })
})

describe('a grant approved from Requests', () => {
  const first: HcpConnection = { ...HCP_CONNECTED, unchecked: true }
  const second: HcpConnection = {
    ...first,
    key: `${first.id}|urn:uuid:0f8c1d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f`,
    threadId: 'urn:uuid:0f8c1d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f',
  }

  it("says no number was checked and that the name is the agent's own", () => {
    expect(rows([first]).tree.getByTestId(id('HcpAgentRowUnchecked'))).toHaveTextContent(
      en('ConnectionUnchecked', { name: first.name })
    )
  })

  it("a row read from the VTA's grant list says it was found there, not approved on this phone", () => {
    const listed: HcpConnection = { ...first, listed: true }
    const { tree } = rows([listed])
    expect(tree.getByTestId(id('HcpAgentRowUnchecked'))).toHaveTextContent(en('ConnectionListed', { name: first.name }))
    // control: the Requests line is not the one drawn.
    expect(tree.queryByText(en('ConnectionUnchecked', { name: first.name }))).toBeNull()
  })

  it('says nothing of the kind on a grant from the scan', () => {
    expect(rows([HCP_CONNECTED]).tree.queryByTestId(id('HcpAgentRowUnchecked'))).toBeNull()
  })

  it('two live grants of one client are two rows, each revoked by its own handle', () => {
    const { tree, onRevoke } = rows([first, second])
    expect(tree.getAllByTestId(id('HcpAgentRow'))).toHaveLength(2)
    fireEvent.press(tree.getAllByTestId(id('HcpAgentRowRevoke'))[1])
    expect(onRevoke.mock.calls).toEqual([[hcpHandle(second)]])
    expect(hcpHandle(second)).not.toBe(hcpHandle(first))
  })
})

it('changes nothing itself: no HCP action is imported, only what reads a record', () => {
  const source = readFileSync(path.join(__dirname, '..', 'components', 'MemoryAccessRow.tsx'), 'utf8')
  const imports = source.split('\n').filter((line) => line.startsWith('import '))
  expect(
    imports.filter((line) =>
      /revokeHcpGrant|pollHcpNotice|useHcpNotice|addHcpMemory|useHcp[A-Z]\w*\b(?<!useHcpCopy)/.test(line)
    )
  ).toEqual([])
})

// A website (its code said `_c=site`): a globe in place of the reader's eye, "Website" beside its name, read aloud as
// one, and its name still said to be unchecked. Ported in part from eb's 84a646b24, written for #1698's row.
describe('a website on Your profile', () => {
  const HIDDEN = { includeHiddenElements: true }
  it('the globe, "Website" beside the name, read aloud as a website; the name still unchecked', () => {
    const { tree } = rows([{ ...HCP_CONNECTED, kind: 'site' }])
    expect(tree.getByTestId(testIdWithKey('ReaderMarkSite'), HIDDEN)).toBeTruthy()
    expect(tree.queryByTestId(testIdWithKey('ReaderMark'), HIDDEN)).toBeNull()
    expect(tree.getByTestId(testIdWithKey('SiteTag'))).toBeTruthy()
    expect(tree.getByText('SignIn.Website')).toBeTruthy()
    expect(tree.getByTestId(testIdWithKey('HcpAgentRowOpen')).props.accessibilityLabel).toMatch(/, SignIn\.Website, /)
    expect(tree.getByTestId(testIdWithKey('HcpAgentRowUnverified'))).toBeTruthy()
  })

  it('CONTROL: a reader without the marker is drawn as before: the eye, no tag, no "website" read aloud', () => {
    const { tree } = rows([HCP_CONNECTED])
    expect(tree.getByTestId(testIdWithKey('ReaderMark'), HIDDEN)).toBeTruthy()
    expect(tree.queryByTestId(testIdWithKey('ReaderMarkSite'), HIDDEN)).toBeNull()
    expect(tree.queryByTestId(testIdWithKey('SiteTag'))).toBeNull()
    expect(tree.getByTestId(testIdWithKey('HcpAgentRowOpen')).props.accessibilityLabel).not.toMatch(/Website/)
    expect(tree.getByTestId(testIdWithKey('HcpAgentRowUnverified'))).toBeTruthy()
  })
})
