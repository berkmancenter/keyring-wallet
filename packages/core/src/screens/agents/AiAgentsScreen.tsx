/**
 * "AI agents" (agent-connect plan §3.15 item 4, §7.7; backlog 2 R1): `AgentListView` over `useAgentConnections()` and
 * `useAgentActions()`. A container only: it reads hooks and passes props.
 *
 * - Open goes to the details; Connect, and Connect again (with the expired agent's id), to "Connect an agent".
 * - Extend re-asks in its own sheet and through the phone's lock (`AgentExtendSheet`), Remove is `actions.remove`, and Revoke opens
 *   the same Revoke sheet as the details (`AgentRevokeSheet`), so one routed `revokeAgentConnection` call serves both.
 * - The listing is read again on each return to this screen, and after each act.
 * - **Never a spinner for ever, never a blank list (283.7).** A read that is still running after
 *   {@link LIST_LOAD_WAIT_MS} with nothing to show, or that failed with nothing read, draws "Couldn't load your agents."
 *   with "Try again", which reads the list again. A read that lands later replaces the line with the list.
 *
 * Where the administered VTA serves the HCP lane (`useHcpLane()`, Alberto 2026-12-02), this screen draws the HCP list
 * instead (`HcpAgentListView` over `useHcpConnections()`; backlog 2 R1, "Decided here"; backlog 4 part 5): its Connect
 * opens the scanner, and the link read goes to `HcpConnect`; a tap on a card opens `HcpAgentDetails`. One screen never
 * shows both lists or two Connect buttons. Elsewhere (no VTA, a VTA without the lane, or no answer in time) the base
 * list is drawn exactly as before, and no HCP hook is called. While the answer for this VTA is not in, a neutral
 * loading state, so the tab never draws one list and then the other.
 */
import { useIsFocused } from '@react-navigation/native'
import type { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Modal, View } from 'react-native'

import {
  useAgentActions,
  useAgentConnections,
  useConnectedAgentsServices,
} from '../../modules/connected-agents/ConnectedAgentsProvider'
import { isAgentRoomsEnabled } from '../../modules/connected-agents/agentRoomsFlag'
import { answersOthersOffered } from '../../modules/connected-agents/answersOthers'
import { useHcpActions, useHcpConnections } from '../../modules/connected-agents/hcp/hooks'
import { useHcpLane } from '../../modules/connected-agents/hcp/useHcpLane'
import HcpAgentListView from '../../modules/connected-agents/hcp/screens/HcpAgentListView'
import HcpRevokeSheet from '../../modules/connected-agents/hcp/screens/HcpRevokeSheet'
import AgentListView from '../../modules/connected-agents/screens/AgentListView'
import { lineOfAction } from '../../modules/connected-agents/actionLine'
import type { AgentActionLine } from '../../modules/connected-agents/components/AgentActionNotice'
import ConnectScanView from '../../modules/connected-agents/screens/ConnectScanView'
import { usePairCommand } from '../../modules/connected-agents/pairCommand'
import { MyAgentStackParams, Screens } from '../../types/navigators'
import { testIdWithKey } from '../../utils/testable'

import { AgentExtendSheet, AgentRevokeSheet, agentRow, formatAgentTime } from './AgentDetailsScreen'
import { AgentScanCamera } from './ConnectAgentScreen'
import HcpNoticePoll from './HcpNoticePoll'

/**
 * How long the list spins with nothing to show before it says it couldn't load. Longer than one VTA ask through the
 * mediator can take when it has to open its socket first (`SOCKET_OPEN_TIMEOUT_MS` 8 s plus `ASK_TIMEOUT_MS` 15 s), so
 * a slow but working read is not called a failure; well short of the minutes a stuck read spun on 283.7.
 */
export const LIST_LOAD_WAIT_MS = 30 * 1000

/** True once `waiting` has held for `LIST_LOAD_WAIT_MS`; false whenever it stops, and again from each new `attempt`. */
function useWaitedTooLong(waiting: boolean, attempt: number): boolean {
  const [tooLong, setTooLong] = useState(false)
  useEffect(() => {
    setTooLong(false)
    if (!waiting) return
    const timer = setTimeout(() => setTooLong(true), LIST_LOAD_WAIT_MS)
    return () => clearTimeout(timer)
  }, [waiting, attempt])
  return tooLong
}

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

/** The base list (HCP off), as it was before the HCP lane had a route. */
const BaseAgentList: React.FC<AiAgentsScreenProps> = ({ navigation }) => {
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

  // Nothing to show: spinning past the wait, or a read that ended with nothing read.
  const spinning = loading && agents.length === 0
  const [attempt, setAttempt] = useState(0)
  const waitedTooLong = useWaitedTooLong(spinning, attempt)
  const failed = agents.length === 0 && (waitedTooLong || (!read && !loading))
  const tryAgain = useCallback(() => {
    setAttempt((n) => n + 1)
    void refresh()
  }, [refresh])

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
      failed={failed}
      onTryAgain={tryAgain}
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

/**
 * The HCP list (HCP on): `HcpAgentListView` over `useHcpConnections()`.
 *
 * - Connect opens the scanner (`ConnectScanView`, with the camera and "Paste the link instead") in a sheet; the link it
 *   reads goes to `HcpConnect`, which checks that it is an HCP connect link.
 * - Revoke opens `HcpRevokeSheet` over `useHcpActions().revoke`, so the demo's revoke can be driven from the list.
 * - "What it saw" on each card (frame 52) opens `HcpWhatItSaw`: what the agent read, and whether it was told of a
 *   revoke.
 * - A tap on a card opens its details (`HcpAgentDetails`; #1235's HCP-DET), where New memory and "Answers on" are.
 * - The listing is read again on each return to this screen, and after each revoke. While the list is open, each
 *   revoked connection's notice is polled (`HcpNoticePoll`), so its line moves from "Telling…" to "was told at <time>".
 */
const HcpAgentList: React.FC<AiAgentsScreenProps> = ({ navigation }) => {
  const { connections, loading, refresh } = useHcpConnections()
  const actions = useHcpActions()
  // The pairing command on the scanner's paste step, a stopgap until D63. TODO(D63): remove.
  const pairCommand = usePairCommand()
  const [scanning, setScanning] = useState(false)
  const [revoking, setRevoking] = useState<string | undefined>()

  // Read again on each return (a connect may have added one); the first focus is the mount's own read.
  const focused = useRef(false)
  useEffect(
    () =>
      navigation.addListener('focus', () => {
        if (focused.current) void refresh()
        focused.current = true
      }),
    [navigation, refresh]
  )

  const onLink = useCallback(
    (link: string) => {
      setScanning(false)
      navigation.navigate(Screens.HcpConnect, { link })
    },
    [navigation]
  )
  const closeRevoke = useCallback(() => {
    setRevoking(undefined)
    void refresh()
  }, [refresh])
  const open = revoking ? connections.find((c) => c.id === revoking) : undefined

  return (
    <>
      <HcpAgentListView
        connections={loading && connections.length === 0 ? undefined : connections}
        now={new Date()}
        formatTime={(iso) => formatAgentTime(Date.parse(iso))}
        onOpen={(id) => {
          const connection = connections.find((c) => c.id === id)
          if (connection) navigation.navigate(Screens.HcpAgentDetails, { connectionId: id, name: connection.name })
        }}
        onRevoke={(id) => setRevoking(id)}
        onWhatItSaw={(id) => {
          const connection = connections.find((c) => c.id === id)
          if (connection) navigation.navigate(Screens.HcpWhatItSaw, { id, name: connection.name })
        }}
        onConnect={() => setScanning(true)}
      />
      {connections
        .filter((c) => c.revokedAt)
        .map((c) => (
          <HcpNoticePoll key={c.id} id={c.id} onChange={refresh} />
        ))}
      {scanning ? (
        <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setScanning(false)}>
          <ConnectScanView camera={<AgentScanCamera onLink={onLink} />} onLink={onLink} pairCommand={pairCommand} />
        </Modal>
      ) : null}
      {open ? (
        <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={closeRevoke}>
          <HcpRevokeSheet
            name={open.name}
            onRevoke={() => actions.revoke(open.id)}
            onKeep={closeRevoke}
            onDone={closeRevoke}
          />
        </Modal>
      ) : null}
    </>
  )
}

/** While the lane is being asked about: nothing that a list would replace. */
const LaneChecking: React.FC = () => {
  const { t } = useTranslation()
  return (
    <View
      style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
      testID={testIdWithKey('AiAgentsChecking')}
      accessible
      accessibilityLabel={t('VtaLink.Checking')}
    >
      <ActivityIndicator />
    </View>
  )
}

const AiAgentsScreen: React.FC<AiAgentsScreenProps> = (props) => {
  // Shown again: a VTA that gave no list is asked again (bounded, hcpServed.ts).
  const lane = useHcpLane(useIsFocused())
  if (lane === 'checking') return <LaneChecking />
  return lane === 'hcp' ? <HcpAgentList {...props} /> : <BaseAgentList {...props} />
}

export default AiAgentsScreen
