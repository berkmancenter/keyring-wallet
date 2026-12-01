/**
 * "AI agents" (agent-connect plan §3.15 item 4, §7.7; backlog 2 R1): `AgentListView` over `useAgentConnections()` and
 * `useAgentActions()`. A container only: it reads hooks and passes props.
 *
 * - Open goes to the details; Connect, and Connect again (with the expired agent's id), to "Connect an agent".
 * - Extend re-asks through Approve and the owner's confirmation (`AgentExtendSheet`), Remove is `actions.remove`, and Revoke opens
 *   the same Revoke sheet as the details (`AgentRevokeSheet`), so one routed `revokeAgentConnection` call serves both.
 * - The listing is read again on each return to this screen, and after each act.
 *
 * Not here yet: the HCP list (`HcpAgentListView`, #1110) for `isHcpEnabled()`. Its view is not on this branch's base,
 * so with HCP on this screen still draws the base list; see the R1 pull request.
 */
import type { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useEffect, useRef, useState } from 'react'

import {
  useAgentActions,
  useAgentConnections,
  useConnectedAgentsServices,
} from '../../modules/connected-agents/ConnectedAgentsProvider'
import { isAgentRoomsEnabled } from '../../modules/connected-agents/agentRoomsFlag'
import { answersOthersOffered } from '../../modules/connected-agents/answersOthers'
import AgentListView from '../../modules/connected-agents/screens/AgentListView'
import { lineOfAction } from '../../modules/connected-agents/actionLine'
import type { AgentActionLine } from '../../modules/connected-agents/components/AgentActionNotice'
import { MyAgentStackParams, Screens } from '../../types/navigators'

import { AgentExtendSheet, AgentRevokeSheet, agentRow } from './AgentDetailsScreen'

type AiAgentsScreenProps = StackScreenProps<MyAgentStackParams, Screens.AiAgents>

type Sheet = { kind: 'extend' | 'revoke'; id: string } | undefined

type ListedAgents = ReturnType<typeof useAgentConnections>['agents']

/**
 * Each listed agent's "Answers other people" line (step 7.14; backlog 3 T3, frame 12): the record's `answersOthers &&
 * offered`, so the list never says "On" where the details say "Off". Mounted only with `isAgentRoomsEnabled()`, so with
 * the switch off nothing here is asked and the list is the tip's; its hooks are called unconditionally inside it.
 *
 * **Why not `useAnswersOthers` per row:** it is one agent's hook, and the list has any number of rows. `AgentView`
 * (what `useAgentConnections()` gives) does not carry `answersOthers`, so this reads the records once per listing and
 * computes `offered` with the same `answersOthersOffered(record, now)` that `useAnswersOthers` uses (the hook check
 * `OTHERS_HOOK_CHECK_PASSED`, an `active`, unexpired record). It is read again whenever the listing is. An agent with
 * no record here gets no line, and a failed read draws none: never a guessed "Off".
 */
const AnswersOthersLines: React.FC<{
  agents: ListedAgents
  children: (answersOthers: Readonly<Record<string, boolean>>) => React.ReactNode
}> = ({ agents, children }) => {
  const services = useConnectedAgentsServices()
  const [lines, setLines] = useState<Readonly<Record<string, boolean>>>({})
  useEffect(() => {
    let live = true
    services
      .listConnections()
      .then((records) => {
        const now = services.clock()
        if (live)
          setLines(Object.fromEntries(records.map((r) => [r.id, r.answersOthers && answersOthersOffered(r, now)])))
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [services, agents])
  return <>{children(lines)}</>
}

const AiAgentsScreen: React.FC<AiAgentsScreenProps> = ({ navigation }) => {
  const { agents, loading, read, refresh } = useAgentConnections()
  const actions = useAgentActions()
  const [sheet, setSheet] = useState<Sheet>()
  // Each agent's Extend and Remove lines, kept for this visit: a re-read never brings back a control a line spent.
  const [lines, setLines] = useState<Record<string, Partial<Record<'extend' | 'remove', AgentActionLine>>>>({})
  const note = useCallback(
    (id: string, action: 'extend' | 'remove') => (line: AgentActionLine) =>
      setLines((held) => ({ ...held, [id]: { ...held[id], [action]: line } })),
    []
  )

  // Read again on each return (the details may have changed or removed one); the first focus is the mount's own read.
  const focused = useRef(false)
  useEffect(
    () =>
      navigation.addListener('focus', () => {
        if (focused.current) void refresh()
        focused.current = true
      }),
    [navigation, refresh]
  )

  const close = useCallback(() => {
    setSheet(undefined)
    void refresh()
  }, [refresh])
  const open = sheet ? agents.find((a) => a.id === sheet.id) : undefined

  // P1's list line (backlog 3 T3) only with the rooms switch: with it off, the rows are the tip's.
  const rooms = isAgentRoomsEnabled()
  const list = (answersOthers?: Readonly<Record<string, boolean>>) => (
    <AgentListView
      agents={
        loading && agents.length === 0
          ? undefined
          : answersOthers
            ? agents.map((a) =>
                a.id in answersOthers ? { ...agentRow(a), answersOthers: answersOthers[a.id] } : agentRow(a)
              )
            : agents.map(agentRow)
      }
      read={read}
      actionLines={lines}
      onOpen={(id) => {
        const agent = agents.find((a) => a.id === id)
        if (agent) navigation.navigate(Screens.AgentDetails, { agentId: id, name: agent.name })
      }}
      onConnect={() => navigation.navigate(Screens.ConnectAgent)}
      onExtend={(id) => setSheet({ kind: 'extend', id })}
      onRemove={(id) => {
        const name = agents.find((a) => a.id === id)?.name
        void lineOfAction('remove', actions.remove(id), name)
          .then((line) => {
            if (line) note(id, 'remove')(line)
          })
          .finally(() => void refresh())
      }}
      onConnectAgain={(id) => navigation.navigate(Screens.ConnectAgent, { againFrom: id })}
      onRevoke={(id) => setSheet({ kind: 'revoke', id })}
    />
  )

  return (
    <>
      {rooms ? <AnswersOthersLines agents={agents}>{list}</AnswersOthersLines> : list()}
      {open && sheet?.kind === 'extend' ? (
        <AgentExtendSheet agent={open} onClose={close} onLine={note(open.id, 'extend')} />
      ) : null}
      {open && sheet?.kind === 'revoke' ? (
        <AgentRevokeSheet agentId={open.id} name={open.name} onClose={close} />
      ) : null}
    </>
  )
}

export default AiAgentsScreen
