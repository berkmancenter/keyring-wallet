/**
 * "AI agents" (agent-connect plan §3.15 item 4, §7.7; backlog 2 R1): `AgentListView` over `useAgentConnections()` and
 * `useAgentActions()`. A container only: it reads hooks and passes props.
 *
 * - Open goes to the details; Connect, and Connect again (with the expired agent's id), to "Connect an agent".
 * - Extend re-asks through Approve and the biometric (`AgentExtendSheet`), Remove is `actions.remove`, and Revoke opens
 *   the same Revoke sheet as the details (`AgentRevokeSheet`), so one routed `revokeAgentConnection` call serves both.
 * - The listing is read again on each return to this screen, and after each act.
 *
 * With HCP on (`isHcpEnabled()`, read once when the screen mounts), this screen draws the HCP list instead
 * (`HcpAgentListView` over `useHcpConnections()`; backlog 2 R1, "Decided here"; backlog 4 part 5): its Connect opens the
 * scanner, and the link read goes to `HcpConnect`. One screen never shows both lists or two Connect buttons. With HCP
 * off the base list is drawn exactly as before, and no HCP hook is called.
 */
import type { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Modal } from 'react-native'

import { useAgentActions, useAgentConnections } from '../../modules/connected-agents/ConnectedAgentsProvider'
import { isHcpEnabled } from '../../modules/connected-agents/hcp/hcpFlag'
import { useHcpActions, useHcpConnections, useHcpNoticePoll } from '../../modules/connected-agents/hcp/hooks'
import HcpAgentListView from '../../modules/connected-agents/hcp/screens/HcpAgentListView'
import HcpRevokeSheet from '../../modules/connected-agents/hcp/screens/HcpRevokeSheet'
import AgentListView from '../../modules/connected-agents/screens/AgentListView'
import { lineOfAction } from '../../modules/connected-agents/actionLine'
import type { AgentActionLine } from '../../modules/connected-agents/components/AgentActionNotice'
import ConnectScanView from '../../modules/connected-agents/screens/ConnectScanView'
import { MyAgentStackParams, Screens } from '../../types/navigators'

import { AgentExtendSheet, AgentRevokeSheet, agentRow, formatAgentTime } from './AgentDetailsScreen'
import { AgentScanCamera } from './ConnectAgentScreen'

type AiAgentsScreenProps = StackScreenProps<MyAgentStackParams, Screens.AiAgents>

type Sheet = { kind: 'extend' | 'revoke'; id: string } | undefined

/** The base list (HCP off), as it was before the HCP lane had a route. */
const BaseAgentList: React.FC<AiAgentsScreenProps> = ({ navigation }) => {
  const { agents, loading, refresh } = useAgentConnections()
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

  return (
    <>
      <AgentListView
        agents={loading && agents.length === 0 ? undefined : agents.map(agentRow)}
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
 * Polls one revoked HCP connection's notice while the list is open (`useHcpNoticePoll`), and calls `onChange` when the
 * notice it reads changes ("Telling…" to "was told at <time>"), so the list reads its records again. Draws nothing.
 */
const HcpNoticePoll: React.FC<{ id: string; onChange: () => void }> = ({ id, onChange }) => {
  const state = useHcpNoticePoll(id)?.notice?.state
  const seen = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (state === undefined) return
    // The first read is what the list already shows; only a change after it is news.
    if (seen.current !== undefined && seen.current !== state) onChange()
    seen.current = state
  }, [state, onChange])
  return null
}

/**
 * The HCP list (HCP on): `HcpAgentListView` over `useHcpConnections()`.
 *
 * - Connect opens the scanner (`ConnectScanView`, with the camera and "Paste the link instead") in a sheet; the link it
 *   reads goes to `HcpConnect`, which checks that it is an HCP connect link.
 * - Revoke opens `HcpRevokeSheet` over `useHcpActions().revoke`, so the demo's revoke can be driven from the list.
 * - A tap on a card opens the agent's new memory (`HcpNewMemory`). Provisional: the design opens it from the agent's
 *   details, which the HCP lane does not have yet (see `HcpNewMemoryScreen.tsx`).
 * - The listing is read again on each return to this screen, and after each revoke. While the list is open, each
 *   revoked connection's notice is polled (`HcpNoticePoll`), so its line moves from "Telling…" to "was told at <time>".
 */
const HcpAgentList: React.FC<AiAgentsScreenProps> = ({ navigation }) => {
  const { connections, loading, refresh } = useHcpConnections()
  const actions = useHcpActions()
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
          if (connection) navigation.navigate(Screens.HcpNewMemory, { id, name: connection.name })
        }}
        onRevoke={(id) => setRevoking(id)}
        onConnect={() => setScanning(true)}
      />
      {connections
        .filter((c) => c.revokedAt)
        .map((c) => (
          <HcpNoticePoll key={c.id} id={c.id} onChange={refresh} />
        ))}
      {scanning ? (
        <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setScanning(false)}>
          <ConnectScanView camera={<AgentScanCamera onLink={onLink} />} onLink={onLink} />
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

const AiAgentsScreen: React.FC<AiAgentsScreenProps> = (props) => {
  // Read once when the screen mounts, as the stack reads its switches: a change applies on the next launch.
  const [hcp] = useState(isHcpEnabled)
  return hcp ? <HcpAgentList {...props} /> : <BaseAgentList {...props} />
}

export default AiAgentsScreen
