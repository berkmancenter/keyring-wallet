/**
 * What agent connect needs before it can do anything (the 7.11 walk, companion 2026-11-28-al-2, findings 3 and 8): a
 * VTA, and a persona. Each case says what is missing and offers "Open My VTA", never a spinner and never a blank screen.
 */
import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import AgentPrerequisiteView from '../screens/AgentPrerequisiteView'
import AgentNoVta from '../../../screens/agents/AgentNoVta'
import { vtaAgent } from '../../trust-tasks/module/vtaAgent'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const id = (key: string) => testIdWithKey(key)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)

describe('AgentPrerequisiteView', () => {
  it.each([
    ['noVta', 'AgentNoVta', 'ConnectedAgents.NoVtaTitle', 'ConnectedAgents.NoVtaBody'],
    ['noPersona', 'AgentNoPersona', 'ConnectedAgents.NoPersonaTitle', 'ConnectedAgents.NoPersonaBody'],
  ] as const)('%s says what is missing, and its button opens My VTA', (kind, testId, title, body) => {
    const onOpenMyVta = jest.fn()
    const view = show(<AgentPrerequisiteView kind={kind} onOpenMyVta={onOpenMyVta} />)
    expect(view.getByTestId(id(testId))).toBeTruthy()
    expect(view.getByText(title)).toBeTruthy()
    expect(view.getByText(body)).toBeTruthy()
    fireEvent.press(view.getByTestId(id('AgentOpenMyVta')))
    expect(onOpenMyVta).toHaveBeenCalledTimes(1)
  })

  // IN-1213: with no persona, "Open My VTA" alone was a dead end; the first way on is joining a community, with My VTA
  // kept under it for bringing back the communities a VTA already holds.
  it('noPersona: "Join a community" first, then "Open My VTA" under it, each doing its own', () => {
    const onJoinCommunity = jest.fn()
    const onOpenMyVta = jest.fn()
    const view = show(
      <AgentPrerequisiteView kind="noPersona" onJoinCommunity={onJoinCommunity} onOpenMyVta={onOpenMyVta} />
    )
    expect(view.getByText('ConnectedAgents.JoinCommunity')).toBeTruthy()
    // Join first, then My VTA under it, in the order drawn.
    const drawn = JSON.stringify(view.toJSON())
    expect(drawn.indexOf(id('AgentNoPersonaJoin'))).toBeGreaterThan(-1)
    expect(drawn.indexOf(id('AgentNoPersonaJoin'))).toBeLessThan(drawn.indexOf(id('AgentOpenMyVta')))
    fireEvent.press(view.getByTestId(id('AgentNoPersonaJoin')))
    expect(onJoinCommunity).toHaveBeenCalledTimes(1)
    expect(onOpenMyVta).not.toHaveBeenCalled()
    fireEvent.press(view.getByTestId(id('AgentOpenMyVta')))
    expect(onOpenMyVta).toHaveBeenCalledTimes(1)
  })

  it('// control: noVta never offers joining a community, even when given the way', () => {
    const view = show(<AgentPrerequisiteView kind="noVta" onJoinCommunity={jest.fn()} onOpenMyVta={jest.fn()} />)
    expect(view.queryByTestId(id('AgentNoPersonaJoin'))).toBeNull()
    expect(view.getByTestId(id('AgentOpenMyVta'))).toBeTruthy()
  })

  it('// control: with no way to open My VTA given, the words stand alone, with no button that does nothing', () => {
    const view = show(<AgentPrerequisiteView kind="noPersona" />)
    expect(view.getByText('ConnectedAgents.NoPersonaTitle')).toBeTruthy()
    expect(view.queryByTestId(id('AgentOpenMyVta'))).toBeNull()
  })

  it('personasUnread says it could not check, never that one is missing, and its button checks again', () => {
    const onCheckAgain = jest.fn()
    const onOpenMyVta = jest.fn()
    const view = show(
      <AgentPrerequisiteView kind="personasUnread" onCheckAgain={onCheckAgain} onOpenMyVta={onOpenMyVta} />
    )
    expect(view.getByTestId(id('AgentPersonasUnread'))).toBeTruthy()
    expect(view.getByText('ConnectedAgents.PersonasUnreadTitle')).toBeTruthy()
    expect(view.getByText('ConnectedAgents.PersonasUnreadBody')).toBeTruthy()
    expect(view.queryByText('ConnectedAgents.NoPersonaTitle')).toBeNull()
    // Open My VTA would send a person to join a community they may already have.
    expect(view.queryByTestId(id('AgentOpenMyVta'))).toBeNull()
    fireEvent.press(view.getByTestId(id('AgentCheckAgain')))
    expect(onCheckAgain).toHaveBeenCalledTimes(1)
  })

  // WJR2-5FZ8: another VTA being added; never "Link your VTA first".
  it('addingVta: "Adding another VTA…", the named body when the VTA left is known, and Open My VTA', () => {
    const onOpenMyVta = jest.fn()
    const view = show(<AgentPrerequisiteView kind="addingVta" vtaName="alice" onOpenMyVta={onOpenMyVta} />)
    expect(view.getByTestId(id('AgentAddingVta'))).toBeTruthy()
    expect(view.getByText('VtaLink.AddingAgent')).toBeTruthy()
    expect(view.getByText('VtaLink.AddingElsewhereBody')).toBeTruthy()
    expect(view.queryByText('ConnectedAgents.NoVtaTitle')).toBeNull()
    fireEvent.press(view.getByTestId(id('AgentOpenMyVta')))
    expect(onOpenMyVta).toHaveBeenCalledTimes(1)
  })

  it('addingVta with no name known: the no-name body, never a name guessed', () => {
    const view = show(<AgentPrerequisiteView kind="addingVta" onOpenMyVta={jest.fn()} />)
    expect(view.getByText('VtaLink.AddingElsewhereBodyNoName')).toBeTruthy()
    expect(view.queryByText('VtaLink.AddingElsewhereBody')).toBeNull()
  })

  it('// control: personasUnread with no way to check again given draws no button', () => {
    const view = show(<AgentPrerequisiteView kind="personasUnread" />)
    expect(view.getByText('ConnectedAgents.PersonasUnreadTitle')).toBeTruthy()
    expect(view.queryByTestId(id('AgentCheckAgain'))).toBeNull()
  })
})

describe('AgentNoVta, the agent screens with no VTA administered', () => {
  const controller = vtaAgent as unknown as { set(next: Record<string, unknown>): void }
  afterEach(() => controller.set({ addingAgent: false, agents: undefined, link: { kind: 'notLinked' } }))

  it('while another VTA is being added: "Adding another VTA…", with the VTA left by name', () => {
    controller.set({
      link: { kind: 'notLinked' },
      addingAgent: true,
      agents: [{ vtaDid: 'did:webvh:x:a', label: 'alice' }],
    })
    const view = show(<AgentNoVta />)
    expect(view.getByTestId(id('AgentAddingVta'))).toBeTruthy()
    expect(view.getByText('VtaLink.AddingElsewhereBody')).toBeTruthy()
    expect(view.queryByTestId(id('AgentNoVta'))).toBeNull()
  })

  // #1446's review: through every step of the new link, not only before the offer is scanned.
  it.each([
    ['confirming', { kind: 'confirming', offerUrl: 'https://link.example/o', exp: 9_999_999_999 }],
    ['awaitingGrant', { kind: 'awaitingGrant', offerUrl: 'https://link.example/o', exp: 9_999_999_999 }],
    ['showingKey', { kind: 'showingKey', via: 'scan' }],
    ['linking', { kind: 'linking', step: 'connecting' }],
  ])('while the new link is %s: still "Adding another VTA…"', (_kind, link) => {
    controller.set({ link: { ...link, vtaDid: 'did:webvh:x:new', label: 'new' }, addingAgent: true, agents: [] })
    const view = show(<AgentNoVta />)
    expect(view.getByTestId(id('AgentAddingVta'))).toBeTruthy()
    expect(view.queryByTestId(id('AgentNoVta'))).toBeNull()
  })

  it('CONTROL: a first link part-way (no add under way): "Link your VTA first"', () => {
    controller.set({
      link: {
        kind: 'confirming',
        offerUrl: 'https://link.example/o',
        exp: 9_999_999_999,
        vtaDid: 'did:webvh:x:new',
        label: 'new',
      },
      addingAgent: false,
    })
    const view = show(<AgentNoVta />)
    expect(view.getByTestId(id('AgentNoVta'))).toBeTruthy()
  })

  it('CONTROL: no add under way: "Link your VTA first", as before', () => {
    controller.set({ link: { kind: 'notLinked' }, addingAgent: false })
    const view = show(<AgentNoVta />)
    expect(view.getByTestId(id('AgentNoVta'))).toBeTruthy()
    expect(view.queryByTestId(id('AgentAddingVta'))).toBeNull()
  })
})
