/**
 * Names in the agent screens are drawn as typed: an agent called "Maya's tutor" reads "Maya's tutor", never
 * "Maya&#39;s tutor". i18next escapes every value for HTML unless a call says otherwise, and React Native's Text draws
 * plain text, so each line that names an agent, a memory or the one asking passes `escapeValue: false`.
 *
 * Every view here is drawn with a real i18next instance and the app's own English words, with i18next's default (values
 * escaped) left on, so a call that forgets the flag shows the &#39; here. Each line is also checked against the same
 * words escaped (CONTROL): they differ, so the line passes only because its call asks for the name as typed.
 */
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import i18next from 'i18next'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import en from '../../../localization/en/en.json'
import { testIdWithKey } from '../../../utils/testable'
import AgentActionNotice from '../components/AgentActionNotice'
import AnswersOthersRow from '../components/AnswersOthersRow'
import MemoryAccessNotice from '../components/MemoryAccessNotice'
import RevokeOutcomeNotice from '../components/RevokeOutcomeNotice'
import HcpAgentDetailsView from '../hcp/screens/HcpAgentDetailsView'
import { linkedExamples } from '../linked/examples'
import { linkedStatus } from '../linked/rows'
import LinkedAgentDetailsView from '../linked/screens/LinkedAgentDetailsView'
import LinkedRevokeSheet from '../linked/screens/LinkedRevokeSheet'
import type { MemoryCount } from '../memories'
import AgentChatView from '../screens/AgentChatView'
import AgentDetailsView, { type AgentDetailsData } from '../screens/AgentDetailsView'
import AnswersOthersConfirmSheet from '../screens/AnswersOthersConfirmSheet'
import ApproveView from '../screens/ApproveView'
import ChangeMemoriesView from '../screens/ChangeMemoriesView'
import ConnectAgentForm from '../screens/ConnectAgentForm'
import ConnectedView, { ConnectingView } from '../screens/ConnectedView'
import DeleteMemorySheet from '../screens/DeleteMemorySheet'
import ExtendSheet from '../screens/ExtendSheet'
import KeepConnectedSheet from '../screens/KeepConnectedSheet'
import MemoriesListView from '../screens/MemoriesListView'
import WhatItRemembersSheet from '../screens/WhatItRemembersSheet'

import { HCP_CONNECTED, HCP_LIST_NOW } from './fixtures/screenStatesHcpList'

const i18n = i18next.createInstance()
const mockT = (key: string, options?: Record<string, unknown>) => String(i18n.t(key, options))
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: mockT, i18n: { language: 'en', t: mockT } }),
}))
jest.mock('@bifold/credo-tsp-adapter', () => ({}))

// The app's default: values are escaped unless a call says otherwise.
beforeAll(async () => {
  await i18n.init({ lng: 'en', fallbackLng: false, resources: { en: { translation: en } } })
})

const NAME = "Maya's tutor"
const MEMORY = "Kid's notes"
const id = (key: string) => testIdWithKey(key)
const none = () => undefined
const never = () => new Promise<never>(() => undefined)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)

/**
 * The words as the person should read them, the names as typed. CONTROL: the same words with i18next's default
 * escaping hold &#39;, so a line that matches these was asked for unescaped.
 */
const typed = (key: string, params: Record<string, unknown>) => {
  const words = i18n.t(key, { ...params, interpolation: { escapeValue: false } })
  const escaped = i18n.t(key, params)
  expect(escaped).toContain('&#39;')
  expect(words).not.toContain('&#39;')
  expect(words).not.toBe(escaped)
  return words
}

describe('names are drawn as typed, with an apostrophe, not &#39;', () => {
  it('the revoke outcome: unreachable, another VTA, and not confirmed', () => {
    const unreachable = show(<RevokeOutcomeNotice name={NAME} outcome={{ kind: 'unreachable' }} />)
    expect(unreachable.getByText(typed('ConnectedAgents.RevokeUnreachable', { name: NAME }))).toBeTruthy()
    const other = show(<RevokeOutcomeNotice name={NAME} outcome={{ kind: 'notConfirmed', reason: 'otherVta' }} />)
    expect(other.getByText(typed('ConnectedAgents.RevokeOtherVta', { name: NAME }))).toBeTruthy()
    const notConfirmed = show(<RevokeOutcomeNotice name={NAME} outcome={{ kind: 'notConfirmed' }} />)
    expect(notConfirmed.getByText(typed('ConnectedAgents.RevokeNotConfirmedBody', { name: NAME }))).toBeTruthy()
  })

  it('the Extend and Keep it connected sheets', () => {
    const extend = show(<ExtendSheet name={NAME} until="14:30" confirm={never} onConfirmed={none} onNotNow={none} />)
    expect(extend.getByText(typed('ConnectedAgents.ExtendTitle', { name: NAME }))).toBeTruthy()
    const keep = show(<KeepConnectedSheet name={NAME} confirm={never} onConfirmed={none} onNotNow={none} />)
    expect(keep.getByText(typed('ConnectedAgents.KeepConnectedTitle', { name: NAME }))).toBeTruthy()
  })

  it('the memories list, over the limit', () => {
    const counts: Record<string, MemoryCount> = { m1: { ok: true, count: 1240, complete: true } }
    const tree = show(
      <MemoriesListView
        memories={[{ id: 'm1', name: MEMORY }]}
        counts={counts}
        formatDate={(iso) => iso}
        onDelete={none}
      />
    )
    expect(tree.getByText(typed('ConnectedAgents.MemoryCountWarning', { memory: MEMORY, limit: 1000 }))).toBeTruthy()
  })

  it('Change memories: the questions to allow one and to stop using one', () => {
    const tree = show(
      <ChangeMemoriesView
        agentName={NAME}
        memories={[
          { id: 'm1', name: MEMORY, containsOthers: false },
          { id: 'm2', name: "Mum's recipes", containsOthers: false },
        ]}
        current={['m1']}
        onCreateMemory={never}
        confirm={async () => false}
        onWiden={never}
        onNarrow={never}
      />
    )
    const row = (name: string) => {
      const rows = tree.getAllByTestId(id('MemoryPickerRow'), { includeHiddenElements: true })
      const found = rows.find((r) => r.props.accessibilityLabel === name)
      if (!found) throw new Error(`no row for ${name}`)
      return found
    }
    fireEvent.press(row(MEMORY))
    expect(tree.getByText(typed('ConnectedAgents.NarrowTitle', { name: NAME, memory: MEMORY }))).toBeTruthy()
    expect(tree.getByText(typed('ConnectedAgents.NarrowBody', { memory: MEMORY }))).toBeTruthy()
    fireEvent.press(tree.getByTestId(id('ChangeMemoriesNo')))
    fireEvent.press(row("Mum's recipes"))
    expect(tree.getByText(typed('ConnectedAgents.WidenTitle', { name: NAME, memory: "Mum's recipes" }))).toBeTruthy()
  })

  describe('the details', () => {
    const agent: AgentDetailsData = {
      id: 'did:key:z6MkNotes',
      name: NAME,
      status: 'connectedUntil',
      until: '14:30',
      temporary: true,
      keyChanged: false,
      ownerName: 'Ada',
      memories: [{ id: 'm1', name: MEMORY }],
      pending: [{ id: 'm2', name: "Mum's recipes" }],
    }
    const details = (extra: Partial<React.ComponentProps<typeof AgentDetailsView>> = {}) =>
      show(
        <AgentDetailsView
          agent={agent}
          counts={{ m1: { count: 1240, lastChange: '24 November', failed: false } }}
          warnAbove={1000}
          onChangeMemories={none}
          onRestore={none}
          onRetryPending={none}
          onExtend={none}
          onRemove={none}
          onConnectAgain={none}
          {...extra}
        />
      )

    it('the warning over the limit, the pending memory and what it can use', () => {
      const tree = details()
      expect(tree.getByText(typed('ConnectedAgents.MemoryCountWarning', { memory: MEMORY, limit: 1000 }))).toBeTruthy()
      expect(tree.getByText(typed('ConnectedAgents.PendingMemory', { memory: "Mum's recipes" }))).toBeTruthy()
      expect(tree.getByText(typed('ConnectedAgents.CanUseMemory', { names: MEMORY }))).toBeTruthy()
    })

    it('the room form of what it can use', () => {
      const tree = details({ persona: 'Ada', actNames: [MEMORY] })
      expect(tree.getByText(typed('ConnectedAgents.CanUseInEveryRoom', { names: MEMORY }))).toBeTruthy()
    })
  })

  it('"Answers other people": its sheet, and the row off, on and pending', () => {
    const sheet = show(<AnswersOthersConfirmSheet name={NAME} onTurnOn={never} onKeepOff={none} />)
    expect(sheet.getByText(typed('ConnectedAgents.AnswersOnTitle', { name: NAME }))).toBeTruthy()
    const row = (value: boolean, pending: boolean) =>
      show(
        <AnswersOthersRow
          name={NAME}
          value={value}
          offered
          pending={pending}
          notSaved={false}
          onTurnOn={none}
          onTurnOff={none}
        />
      )
    expect(row(false, false).getByText(typed('ConnectedAgents.AnswersOffHelp', { name: NAME }))).toBeTruthy()
    expect(row(true, false).getByText(typed('ConnectedAgents.AnswersOnHelp', { name: NAME }))).toBeTruthy()
    expect(row(true, true).getByText(typed('ConnectedAgents.AnswersOthersPending', { name: NAME }))).toBeTruthy()
  })

  it('Approve: the agent, the one asking and the memories', () => {
    const tree = show(
      <ApproveView
        name={NAME}
        memoryNames={[MEMORY]}
        purposes={['personalisation']}
        until="14:30"
        requester="Maya's laptop"
        confirm={async () => false}
        onApproved={none}
      />
    )
    expect(tree.getByText(typed('ConnectedAgents.ApproveTitle', { name: NAME }))).toBeTruthy()
    expect(tree.getByText(typed('ConnectedAgents.ApproveRequester', { requester: "Maya's laptop" }))).toBeTruthy()
    expect(tree.getByText(typed('ConnectedAgents.ApproveMemories', { names: MEMORY }))).toBeTruthy()
  })

  it('"What <name> remembers", with memories and with none', () => {
    const sheet = (memoryNames: string[]) =>
      show(
        <WhatItRemembersSheet
          name={NAME}
          persona="Ada"
          memoryNames={memoryNames}
          onDone={none}
          onConnectAnother={none}
        />
      )
    const some = sheet([MEMORY])
    expect(some.getByText(typed('ConnectedAgents.WhatItRemembers', { name: NAME }))).toBeTruthy()
    expect(some.getByText(typed('ConnectedAgents.WhatItRemembersBody', { name: NAME, names: MEMORY }))).toBeTruthy()
    expect(sheet([]).getByText(typed('ConnectedAgents.WhatItRemembersNone', { name: NAME }))).toBeTruthy()
  })

  it('the connect form: the agent gets its own memory, by its name', () => {
    const tree = show(<ConnectAgentForm guard="ok" onContinue={none} onClose={none} />)
    fireEvent.changeText(tree.getByTestId(id('ConnectAgentName')), NAME)
    expect(tree.getByTestId(id('ConnectAgentOwnMemory')).props.children).toBe(
      typed('ConnectedAgents.ConnectOwnMemory', { name: NAME })
    )
  })

  it('Connecting and Connected', () => {
    const words = typed('ConnectedAgents.Connecting', { name: NAME })
    const connecting = show(<ConnectingView name={NAME} />)
    expect(connecting.getByText(words)).toBeTruthy()
    expect(connecting.getByTestId(id('ConnectConnecting')).props.accessibilityLabel).toBe(words)
    const connected = show(<ConnectedView name={NAME} until="14:30" onSeeDetails={none} />)
    expect(connected.getByText(typed('ConnectedAgents.IsConnected', { name: NAME }))).toBeTruthy()
  })

  it('deleting a memory: its name, the agents that lose it, and the warning over the limit', () => {
    const tree = show(
      <DeleteMemorySheet
        memory={{ name: MEMORY }}
        preview={{
          ok: true,
          count: { ok: true, count: 1240, complete: true },
          overWarning: true,
          agents: [{ subject: 'did:key:z6MkNotes', name: NAME }],
        }}
        onConfirm={never}
        onKeep={none}
        onDone={none}
      />
    )
    expect(tree.getByText(typed('ConnectedAgents.DeleteMemoryTitle', { memory: MEMORY }))).toBeTruthy()
    expect(tree.getByText(typed('ConnectedAgents.DeleteMemoryBody', { count: 1240, agents: NAME }))).toBeTruthy()
    expect(tree.getByText(typed('ConnectedAgents.MemoryCountWarning', { memory: MEMORY, limit: 1000 }))).toBeTruthy()
  })

  it('the chat, while the agent has not answered', () => {
    const chat = (heardFromAgent: boolean) =>
      show(
        <AgentChatView
          name={NAME}
          messages={[]}
          state="notConnected"
          heardFromAgent={heardFromAgent}
          stopped={false}
          onSend={none}
          formatTime={(iso) => iso}
        />
      )
    expect(chat(false).getByText(typed('ConnectedAgents.ChatNotAnsweredYet', { name: NAME }))).toBeTruthy()
    expect(chat(true).getByText(typed('ConnectedAgents.ChatNotAnsweredInAWhile', { name: NAME }))).toBeTruthy()
  })

  it("an action's line, and the memory an agent lost", () => {
    const line = show(<AgentActionNotice line={{ key: 'RemoveNotConfirmed', name: NAME }} />)
    expect(line.getByText(typed('ConnectedAgents.RemoveNotConfirmed', { name: NAME }))).toBeTruthy()
    const lost = show(<MemoryAccessNotice extra={[]} missing={[{ id: 'm1', name: MEMORY }]} />)
    expect(lost.getByText(typed('ConnectedAgents.LostAccessTo', { memory: MEMORY }))).toBeTruthy()
  })

  it('the HCP details: "What <name> remembers"', () => {
    const tree = show(
      <HcpAgentDetailsView
        connection={{ ...HCP_CONNECTED, name: NAME }}
        now={HCP_LIST_NOW}
        formatTime={(iso) => iso}
        onNewMemory={none}
        onRevoke={none}
        answersOnOffered={false}
      />
    )
    expect(tree.getByText(typed('ConnectedAgents.WhatItRemembers', { name: NAME }))).toBeTruthy()
  })

  describe('an agent linked both ways', () => {
    const NOW = new Date('2026-12-04T12:00:00.000Z')
    const [CONNECTED] = linkedExamples(NOW).linked

    it('the details: the memories it can use', () => {
      const tree = show(
        <LinkedAgentDetailsView
          record={CONNECTED.record}
          connection={CONNECTED.connection}
          status={linkedStatus(CONNECTED.record, CONNECTED.connection, NOW, CONNECTED.lastTry)}
          memories={[{ id: 'm1', name: MEMORY }]}
          categories={CONNECTED.categories}
          now={NOW}
          formatTime={(iso) => iso}
          onRevoke={none}
          onTryAgain={none}
        />
      )
      expect(tree.getByText(typed('ConnectedAgents.CanUseMemory', { names: MEMORY }))).toBeTruthy()
    })

    it('the Revoke sheet: its title, and the line once both halves ended', async () => {
      const tree = show(
        <LinkedRevokeSheet
          name={NAME}
          onRevoke={async () => ({ grant: 'ended', entry: 'ended' })}
          onKeep={none}
          onDone={none}
        />
      )
      expect(tree.getByText(typed('ConnectedAgents.RevokeTitle', { name: NAME }))).toBeTruthy()
      await act(async () => {
        fireEvent.press(tree.getByTestId(id('LinkedRevokeConfirm')))
      })
      await waitFor(() => expect(tree.getByTestId(id('LinkedRevokeDone'))).toBeTruthy())
      expect(tree.getByText(typed('LinkedAgents.RevokeDone', { name: NAME }))).toBeTruthy()
    })
  })
})
