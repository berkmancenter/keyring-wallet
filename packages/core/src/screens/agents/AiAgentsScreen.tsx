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
 * Where the administered VTA serves the HCP lane (`useHcpLane()`, Alberto 2026-12-02), this screen draws both lists, one
 * at a time behind a two-way switch (`BothLists`, #1443): the base list, and the HCP list (`HcpAgentListView` over
 * `useHcpConnections()`), whose cards open `HcpAgentDetails`. One Connect shows at a time; either opens one scanner, and
 * the code read decides the path. Elsewhere (no VTA, a VTA without the lane, or no answer in time) the base
 * list is drawn exactly as before, and no HCP hook is called. While the answer for this VTA is not in, a neutral
 * loading state, so the tab never draws one list and then the other.
 */
import { useIsFocused } from '@react-navigation/native'
import type { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Alert, Modal, Platform, Pressable, StyleSheet, View } from 'react-native'

import {
  useAgentActions,
  useAgentConnections,
  useConnectedAgentsServices,
  usePersonaList,
} from '../../modules/connected-agents/ConnectedAgentsProvider'
import { isAgentRoomsEnabled } from '../../modules/connected-agents/agentRoomsFlag'
import { answersOthersOffered } from '../../modules/connected-agents/answersOthers'
import { useHcpActions, useHcpConnections, useHcpPorts } from '../../modules/connected-agents/hcp/hooks'
import { hcpHandle } from '../../modules/connected-agents/hcp/status'
import { useHoldsAgentCode } from '../../modules/connected-agents/agentCodeHooks'
import { useHcpLane } from '../../modules/connected-agents/hcp/useHcpLane'
import HcpAgentListView from '../../modules/connected-agents/hcp/screens/HcpAgentListView'
import HcpRevokeSheet from '../../modules/connected-agents/hcp/screens/HcpRevokeSheet'
import { useHcpCopy } from '../../modules/connected-agents/hcp/screens/useHcpCopy'
import type { HcpConnection } from '../../modules/connected-agents/hcp/types'
import AgentListView, { type FirstTimeAgents } from '../../modules/connected-agents/screens/AgentListView'
import SheetKeyboardLift from '../../modules/trust-tasks/components/SheetKeyboardLift'
import type { AgentActionLine } from '../../modules/connected-agents/components/AgentActionNotice'
import { AGENT_COLORS } from '../../modules/connected-agents/components/agentStyle'
import ConnectScanView from '../../modules/connected-agents/screens/ConnectScanView'
import { usePairCommand } from '../../modules/connected-agents/pairCommand'
import { settleGone, onRemovalEnded, startRemoval, useRemovals } from '../../modules/connected-agents/removals'
import { MyAgentStackParams, Screens } from '../../types/navigators'
import { ThemedText } from '../../components/texts/ThemedText'
import { testIdWithKey } from '../../utils/testable'

import { AgentExtendSheet, AgentRevokeSheet, agentRow, formatAgentTime } from './AgentDetailsScreen'
import { AgentScanCamera } from './ConnectAgentScreen'
import HcpNoticePoll from './HcpNoticePoll'
import { useOpenJoinCommunity, useOpenMyVta } from './AgentNoVta'
import { openConnectFor } from './connectRoute'
import { type AgentCodeRefusal, useAgentCodeArrival } from './useAgentCodeArrival'

/**
 * How long the list spins with nothing to show before it says it couldn't load. Longer than one VTA ask through the
 * mediator can take when it has to open its socket first (`SOCKET_OPEN_TIMEOUT_MS` 8 s plus `ASK_TIMEOUT_MS` 15 s), so
 * a slow but working read is not called a failure; well short of the minutes a stuck read spun on 283.7.
 */
export const LIST_LOAD_WAIT_MS = 30 * 1000

/** How often the HCP list is read again while its screen is shown (10 s). */
export const HCP_LIST_POLL_MS = 10 * 1000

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

/**
 * The scanner sheet above the keyboard on Android (d3's walk, API 33, Gboard: the paste step's panel never moved, and
 * Continue stayed under the keyboard). The sheet is a Modal, its own dialog window, where keyboard-controller's view is
 * never told the keyboard's frames (as `SheetKeyboardLift` records for the chat's sheets, 278.20). There the sheet is
 * lifted by the app-wide keyboard events instead. On iOS the scanner's own avoider works inside the Modal, and a lift
 * around it would lift it twice, so nothing is added.
 */
const ScanSheetLift: React.FC<{ children: React.ReactNode }> = ({ children }) =>
  Platform.OS === 'android' ? (
    <SheetKeyboardLift style={{ flex: 1 }} testID={testIdWithKey('AiAgentsScanLift')}>
      {children}
    </SheetKeyboardLift>
  ) : (
    <>{children}</>
  )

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

/**
 * This VTA lists no identity, read to the end (eb, 283.x): a base agent cannot be connected yet. False until the list
 * is first read and when its read failed: neither may ever say "you have no community" (the form's own check stays).
 * Read again on each return to the screen (#1468's review: "Join a community", then Back, kept saying "Join a
 * community first"); the first focus is the mount's own read. While it is read again the last answer stands, so the
 * tab does not flash the steps between two reads.
 */
const useNoIdentity = (navigation: AiAgentsScreenProps['navigation']): boolean => {
  const { personas, loading, failed, refresh } = usePersonaList()
  const focused = useRef(false)
  useEffect(
    () =>
      navigation.addListener('focus', () => {
        if (focused.current) void refresh()
        focused.current = true
      }),
    [navigation, refresh]
  )
  const [none, setNone] = useState(false)
  useEffect(() => {
    if (!loading) setNone(!failed && personas.length === 0)
  }, [loading, failed, personas.length])
  return none
}

/**
 * Above the HCP scanner's pairing command when this VTA lists no identity (eb, 283.x): a note, not a gate. The camera,
 * the paste and the command all stay usable, since memory access needs no community.
 */
const ScanNeedsCommunity: React.FC<{ onJoin: () => void }> = ({ onJoin }) => {
  const { t } = useTranslation()
  return (
    <View style={noticeStyles.box} testID={testIdWithKey('ConnectScanNeedsCommunity')}>
      <ThemedText style={noticeStyles.text}>{t('ConnectedAgents.ScanNeedsCommunity')}</ThemedText>
      <Pressable
        onPress={onJoin}
        accessibilityRole="button"
        hitSlop={8}
        style={noticeStyles.action}
        testID={testIdWithKey('ConnectScanJoinCommunity')}
      >
        <ThemedText style={noticeStyles.actionText}>{t('ConnectedAgents.JoinCommunity')}</ThemedText>
      </Pressable>
    </View>
  )
}

const noticeStyles = StyleSheet.create({
  box: { gap: 2 },
  refused: { margin: 14, marginBottom: 0, padding: 12, borderRadius: 10, backgroundColor: AGENT_COLORS.warnBg },
  text: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.text },
  action: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  actionText: {
    fontFamily: 'SourceSans3-Bold',
    fontSize: 15,
    color: AGENT_COLORS.primary,
    textDecorationLine: 'underline',
  },
})

/** The HCP scanner's notice, when due: joining closes the sheet first, then opens joining a community. */
const useScanNotice = (close: () => void, navigation: AiAgentsScreenProps['navigation']): React.ReactNode => {
  const noIdentity = useNoIdentity(navigation)
  const openJoin = useOpenJoinCommunity()
  return noIdentity ? (
    <ScanNeedsCommunity
      onJoin={() => {
        close()
        openJoin()
      }}
    />
  ) : undefined
}

/**
 * What a list gets when it is one side of the switch (on a VTA serving HCP): its Connect opens the one scanner that
 * routes by the code, and it says how many rows it has once read, for the switch's default.
 */
type ListSideProps = { onConnect?: () => void; onRows?: (rows: number) => void }

/** The base list (HCP off), as it was before the HCP lane had a route; on an HCP VTA, the switch's first side. */
const BaseAgentList: React.FC<AiAgentsScreenProps & ListSideProps> = ({ navigation, onConnect, onRows }) => {
  const { agents: listed, loading, read, refresh, pull } = useAgentConnections({ namesFor: 'list' })
  // One that was removed is not drawn from a read made before it was.
  const { busy: removing, gone } = useRemovals()
  const agents = useMemo(() => (gone.size > 0 ? listed.filter((a) => !gone.has(a.id)) : listed), [listed, gone])
  useEffect(() => {
    if (read && !loading) settleGone(new Set(listed.map((a) => a.id)))
  }, [read, loading, listed])
  // The first-time tab (eb, 283.x): the setup steps, or, with no identity on this VTA, how to get one.
  const noIdentity = useNoIdentity(navigation)
  const pairCommand = usePairCommand()
  const openJoin = useOpenJoinCommunity()
  const openMyVta = useOpenMyVta()
  const firstTime: FirstTimeAgents = noIdentity
    ? { kind: 'noPersona', onJoinCommunity: openJoin, onOpenMyVta: openMyVta }
    : { kind: 'setup', pairCommand }
  useEffect(() => {
    if (!loading) onRows?.(agents.length)
  }, [loading, agents.length, onRows])
  const actions = useAgentActions()
  const [sheet, setSheet] = useState<Sheet>()
  // Each agent's Extend and Remove lines, kept for this visit: a re-read never brings back a control a line spent.
  const [lines, setLines] = useState<Record<string, Partial<Record<'extend' | 'remove', AgentActionLine>>>>({})
  const note = useCallback(
    (id: string, action: 'extend' | 'remove') => (line: AgentActionLine) =>
      setLines((held) => ({ ...held, [id]: { ...held[id], [action]: line } })),
    []
  )
  // A removal that ended, wherever it was started (removals.ts): why not, on its row; and the list is read again.
  useEffect(
    () =>
      onRemovalEnded((id, line) => {
        if (line) note(id, 'remove')(line)
        void Promise.resolve(refresh()).catch(() => undefined)
        return true
      }),
    [note, refresh]
  )
  // An Extend that outlasted its sheet's wait has ended (actWait.ts): its line replaces the still-working one, or goes
  // when it went through; the list is read again.
  const settled = useCallback(
    (id: string) => (line: AgentActionLine | undefined) => {
      setLines((held) => {
        const { extend: _spent, ...rest } = held[id] ?? {}
        return { ...held, [id]: line ? { ...rest, extend: line } : rest }
      })
      void refresh()
    },
    [refresh]
  )

  // Read again on each return (the details may have changed or removed one); the first focus is the mount's own read.
  // A list mounted while the screen is already focused (it follows the lane check) has had that first focus, so its
  // first return is a return.
  const focused = useRef(navigation.isFocused?.() ?? false)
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
  useHoldsAgentCode(open !== undefined)

  // Nothing to show: spinning past the wait, or a read that ended with nothing read.
  // By what the list holds, not by what is drawn of it: with its one row removed, the list was read and has none, and
  // the page stays usable while it is read again. Only once the list was read with the VTA on this visit: until then a
  // removed last row leaves nothing read, so it spins, and says after its wait that it couldn't load.
  const spinning = loading && listed.length === 0
  const [attempt, setAttempt] = useState(0)
  const waitedTooLong = useWaitedTooLong(spinning, attempt)
  const failed = listed.length === 0 && (waitedTooLong || (!read && !loading))
  const tryAgain = useCallback(() => {
    setAttempt((n) => n + 1)
    void refresh()
  }, [refresh])

  // P1's list line (backlog 3 T3) only with the rooms switch: with it off, the rows are the tip's.
  const rooms = isAgentRoomsEnabled()
  const list = (answersOthers?: Readonly<Record<string, boolean>>) => (
    <AgentListView
      agents={
        loading && listed.length === 0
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
      onPull={pull}
      actionLines={lines}
      onOpen={(id) => {
        const agent = agents.find((a) => a.id === id)
        if (agent) navigation.navigate(Screens.AgentDetails, { agentId: id, name: agent.name })
      }}
      onConnect={onConnect ?? (() => navigation.navigate(Screens.ConnectAgent))}
      onExtend={(id) => setSheet({ kind: 'extend', id })}
      onRemove={(id) => startRemoval(id, agents.find((a) => a.id === id)?.name, () => actions.remove(id))}
      removing={removing}
      onConnectAgain={(id) => navigation.navigate(Screens.ConnectAgent, { againFrom: id })}
      onRevoke={(id) => setSheet({ kind: 'revoke', id })}
      firstTime={firstTime}
    />
  )

  return (
    <>
      {rooms ? <AnswersOthersLines agents={agents}>{list}</AnswersOthersLines> : list()}
      {open && sheet?.kind === 'extend' ? (
        <AgentExtendSheet agent={open} onClose={close} onLine={note(open.id, 'extend')} onSettled={settled(open.id)} />
      ) : null}
      {open && sheet?.kind === 'revoke' ? (
        <AgentRevokeSheet agentId={open.id} name={open.name} hasRooms={open.hasRooms} onClose={close} />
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
 * - **Stored first (283.7).** `useHcpConnections` reconciles before its first read, and a reconcile held up behind the
 *   VTA left the list spinning. Until that read lands, the phone's own HCP records (`store.list()`, no VTA) are
 *   drawn; the reconciled list replaces them when it does. With none stored, it spins for at most
 *   {@link LIST_LOAD_WAIT_MS}, then says it couldn't load, with Try again, as the base list does.
 */
const HcpAgentList: React.FC<AiAgentsScreenProps & ListSideProps> = ({ navigation, onConnect, onRows }) => {
  const { connections, loading, refresh: refreshReconciled, pull: pullReconciled } = useHcpConnections()
  const { store } = useHcpPorts()
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  const [stored, setStored] = useState<HcpConnection[]>()
  const readStored = useCallback(async () => {
    try {
      const read = await store.list()
      if (live.current) setStored(read)
    } catch {
      // Not read: the reconciled list, or the wait's line, still comes.
    }
  }, [store])
  useEffect(() => {
    void readStored()
  }, [readStored])
  // Whether the reconciled read has landed once: from then on only it is shown, as in the base list.
  const landed = useRef(false)
  if (!loading) landed.current = true
  const shown: HcpConnection[] | undefined = landed.current
    ? connections
    : connections.length > 0
      ? connections
      : stored && stored.length > 0
        ? stored
        : undefined
  const list = shown ?? []
  // For the switch's default: its rows, once there is something to show (stored or reconciled).
  useEffect(() => {
    if (shown !== undefined) onRows?.(shown.length)
  }, [shown, onRows])
  // A refresh reads the stored records again too while the reconciled read has not landed (a revoke shows at once).
  const refresh = useCallback(async () => {
    await Promise.all([refreshReconciled(), landed.current ? undefined : readStored()])
  }, [refreshReconciled, readStored])
  // Pull to refresh: the same, resolving once the stored list is drawn again (the reconcile goes on).
  const pull = useCallback(async () => {
    await Promise.all([pullReconciled(), landed.current ? undefined : readStored()])
  }, [pullReconciled, readStored])
  const [attempt, setAttempt] = useState(0)
  const failed = useWaitedTooLong(shown === undefined, attempt)
  const tryAgain = useCallback(() => {
    setAttempt((n) => n + 1)
    void refresh()
  }, [refresh])
  const actions = useHcpActions()
  // The pairing command on the scanner's paste step, a stopgap until D63. TODO(D63): remove.
  const pairCommand = usePairCommand()
  const [scanning, setScanning] = useState(false)
  useHoldsAgentCode(scanning)
  const scanNotice = useScanNotice(() => setScanning(false), navigation)
  const [revoking, setRevoking] = useState<string | undefined>()
  // Remove, on an ended row: the row shows "Removing…" while it runs, and is drawn again on anything but `ok`.
  const { t } = useTranslation()
  const hcpWords = useHcpCopy()
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set())
  // The rows as last drawn, for the name in the question: read when Remove is tapped, not a reason to rebuild it.
  const drawn = useRef(list)
  drawn.current = list
  const removeEnded = useCallback(
    (id: string) => {
      const name = drawn.current.find((c) => hcpHandle(c) === id)?.name ?? ''
      const run = async (discardNotice: boolean): Promise<void> => {
        setRemoving((now) => new Set(now).add(id))
        const result = await actions
          .remove(id, discardNotice ? { discardNotice: true } : undefined)
          .catch(() => undefined)
        if (live.current) {
          setRemoving((now) => {
            const next = new Set(now)
            next.delete(id)
            return next
          })
        }
        // The notice to the agent is still going out: removed only once the person says so.
        if (result && !result.ok && result.code === 'noticePending' && !discardNotice && live.current) {
          Alert.alert(hcpWords('RemoveNoticeTitle', { name }), hcpWords('RemoveNoticeBody'), [
            { text: t('Global.Cancel'), style: 'cancel' },
            { text: hcpWords('RemoveAnyway'), style: 'destructive', onPress: () => void run(true) },
          ])
        }
        void refresh()
      }
      void run(false)
    },
    [actions, hcpWords, t, refresh]
  )

  // Read again on each return (a connect may have added one); the first focus is the mount's own read. A list mounted
  // while the screen is already focused (it follows the lane check) has had that first focus, so its first return is
  // a return.
  const focused = useRef(navigation.isFocused?.() ?? false)
  useEffect(
    () =>
      navigation.addListener('focus', () => {
        if (focused.current) void refresh()
        focused.current = true
      }),
    [navigation, refresh]
  )
  // And again every HCP_LIST_POLL_MS while the screen is shown, so a connection made elsewhere (the agent's side
  // finishing after the phone's approval) appears without a return.
  const shownNow = useIsFocused()
  useEffect(() => {
    if (!shownNow) return
    const timer = setInterval(() => void refresh(), HCP_LIST_POLL_MS)
    return () => clearInterval(timer)
  }, [shownNow, refresh])

  // The code decides the path (283.9): an HCP link to HCP connect, any other to the base connect.
  const onLink = useCallback(
    (link: string) => {
      setScanning(false)
      openConnectFor(navigation, link)
    },
    [navigation]
  )
  const closeRevoke = useCallback(() => {
    setRevoking(undefined)
    void refresh()
  }, [refresh])
  const open = revoking ? list.find((c) => hcpHandle(c) === revoking) : undefined
  useHoldsAgentCode(open !== undefined)
  const noop = () => undefined

  return (
    <>
      {shown !== undefined && shown.length === 0 ? (
        // Read, with none (283.9, d3's walk): the HCP view draws only its Connect bar, so a tester saw a blank. The
        // base list's own empty view says it ("No agents connected yet."), with the same Connect.
        <AgentListView
          agents={[]}
          read
          onConnect={onConnect ?? (() => setScanning(true))}
          onOpen={noop}
          onExtend={noop}
          onRemove={noop}
          onConnectAgain={noop}
        />
      ) : failed && shown === undefined ? (
        // The base list's failure view: its line, Try again, and Connect (which opens the scanner, as here).
        <AgentListView
          failed
          onTryAgain={tryAgain}
          onConnect={onConnect ?? (() => setScanning(true))}
          onOpen={noop}
          onExtend={noop}
          onRemove={noop}
          onConnectAgain={noop}
        />
      ) : (
        <HcpAgentListView
          connections={shown}
          now={new Date()}
          formatTime={(iso) => formatAgentTime(Date.parse(iso))}
          onOpen={(id) => {
            const connection = list.find((c) => hcpHandle(c) === id)
            if (connection) navigation.navigate(Screens.HcpAgentDetails, { connectionId: id, name: connection.name })
          }}
          onRevoke={(id) => setRevoking(id)}
          onRemove={removeEnded}
          removing={removing}
          onWhatItSaw={(id) => {
            const connection = list.find((c) => hcpHandle(c) === id)
            if (connection) navigation.navigate(Screens.HcpWhatItSaw, { id, name: connection.name })
          }}
          onConnect={onConnect ?? (() => setScanning(true))}
          onPull={pull}
        />
      )}
      {list
        .filter((c) => c.revokedAt)
        .map((c) => (
          <HcpNoticePoll key={hcpHandle(c)} id={hcpHandle(c)} onChange={refresh} />
        ))}
      {scanning ? (
        <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setScanning(false)}>
          <ScanSheetLift>
            <ConnectScanView
              camera={<AgentScanCamera onLink={onLink} />}
              onLink={onLink}
              pairCommand={pairCommand}
              notice={scanNotice}
            />
          </ScanSheetLift>
        </Modal>
      ) : null}
      {open ? (
        <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={closeRevoke}>
          <HcpRevokeSheet
            name={open.name}
            onRevoke={() => actions.revoke(hcpHandle(open))}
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

const switchStyles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    margin: 14,
    marginBottom: 0,
    padding: 3,
    borderRadius: 10,
    backgroundColor: '#E9E9EE',
  },
  side: { flex: 1, minHeight: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  picked: { backgroundColor: '#FFFFFF' },
  word: { fontFamily: 'SourceSans3-Regular', fontSize: 15, color: '#3C3C43' },
  pickedWord: { fontFamily: 'SourceSans3-Bold', color: '#000000' },
  helper: { marginHorizontal: 18, marginTop: 8, fontSize: 13, lineHeight: 18, color: '#6B6B70' },
  shown: { flex: 1 },
  hidden: { display: 'none' },
})

type Side = 'base' | 'hcp'

/**
 * On a VTA serving HCP (283.9; Alberto: "Show both, route by code"): before this the tab drew only the HCP list, so
 * agents connected with the pairing code vanished from it. Now a two-way switch over two whole lists, each as it is
 * alone: "Your agents" (the base list) and "Memory access" (the HCP list, unchanged). Both stay mounted, so each
 * keeps its reads and its state; the one not chosen is hidden. Both segments are always there, so the switch never
 * jumps. One muted line under it says the difference (Alberto picked A, 12-02), whichever side is chosen.
 *
 * - **The default:** the base list, unless it has been read with none and the HCP list has some. Once the person
 *   picks a side it stays.
 * - **Connect:** either list's "Connect an agent" opens one scanner, and the code decides the path (`openConnectFor`).
 */
const BothLists: React.FC<AiAgentsScreenProps> = (props) => {
  const { navigation } = props
  const { t } = useTranslation()
  const pairCommand = usePairCommand()
  const [picked, setPicked] = useState<Side>()
  const [rows, setRows] = useState<{ base?: number; hcp?: number }>({})
  const onBaseRows = useCallback((n: number) => setRows((r) => (r.base === n ? r : { ...r, base: n })), [])
  const onHcpRows = useCallback((n: number) => setRows((r) => (r.hcp === n ? r : { ...r, hcp: n })), [])
  const side: Side = picked ?? (rows.base === 0 && (rows.hcp ?? 0) > 0 ? 'hcp' : 'base')
  const [scanning, setScanning] = useState(false)
  useHoldsAgentCode(scanning)
  const scanNotice = useScanNotice(() => setScanning(false), navigation)
  const scan = useCallback(() => setScanning(true), [])
  const onLink = useCallback(
    (link: string) => {
      setScanning(false)
      openConnectFor(navigation, link)
    },
    [navigation]
  )
  const segment = (which: Side, word: string, a11y: string) => (
    <Pressable
      style={[switchStyles.side, side === which && switchStyles.picked]}
      onPress={() => setPicked(which)}
      accessibilityRole="tab"
      accessibilityState={{ selected: side === which }}
      accessibilityLabel={t(a11y)}
      testID={testIdWithKey(which === 'base' ? 'AiAgentsSwitchBase' : 'AiAgentsSwitchHcp')}
    >
      <ThemedText style={[switchStyles.word, side === which && switchStyles.pickedWord]}>{t(word)}</ThemedText>
    </Pressable>
  )
  return (
    <View style={{ flex: 1 }}>
      <View
        style={switchStyles.bar}
        accessibilityRole="tablist"
        accessibilityLabel={t('ConnectedAgents.ListSwitchLabel')}
        testID={testIdWithKey('AiAgentsSwitch')}
      >
        {segment('base', 'ConnectedAgents.ListSwitchBase', 'ConnectedAgents.ListSwitchBaseA11y')}
        {segment('hcp', 'ConnectedAgents.ListSwitchHcp', 'ConnectedAgents.ListSwitchHcpA11y')}
      </View>
      <ThemedText style={switchStyles.helper} testID={testIdWithKey('AiAgentsSwitchHelper')}>
        {t('ConnectedAgents.ListSwitchHelper')}
      </ThemedText>
      <View
        style={side === 'base' ? switchStyles.shown : switchStyles.hidden}
        testID={testIdWithKey('AiAgentsSideBase')}
      >
        <BaseAgentList {...props} onConnect={scan} onRows={onBaseRows} />
      </View>
      <View style={side === 'hcp' ? switchStyles.shown : switchStyles.hidden} testID={testIdWithKey('AiAgentsSideHcp')}>
        <HcpAgentList {...props} onConnect={scan} onRows={onHcpRows} />
      </View>
      {scanning ? (
        <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setScanning(false)}>
          <ScanSheetLift>
            <ConnectScanView
              camera={<AgentScanCamera onLink={onLink} />}
              onLink={onLink}
              pairCommand={pairCommand}
              notice={scanNotice}
            />
          </ScanSheetLift>
        </Modal>
      ) : null}
    </View>
  )
}

const REFUSED_WORDS: Record<AgentCodeRefusal, string> = {
  notServed: 'ConnectedAgents.CodeNotServed',
  notChecked: 'ConnectedAgents.CodeNotChecked',
}

/** Why a code that came from outside was not opened; "Close" takes it away. */
const AgentCodeRefused: React.FC<{ why: AgentCodeRefusal; onClose: () => void }> = ({ why, onClose }) => {
  const { t } = useTranslation()
  return (
    <View
      style={[noticeStyles.box, noticeStyles.refused]}
      accessibilityRole="alert"
      testID={testIdWithKey('AgentCodeRefused')}
    >
      <ThemedText style={noticeStyles.text}>{t(REFUSED_WORDS[why])}</ThemedText>
      <Pressable
        style={noticeStyles.action}
        onPress={onClose}
        accessibilityRole="button"
        testID={testIdWithKey('AgentCodeClose')}
      >
        <ThemedText style={noticeStyles.actionText}>{t('Global.Close')}</ThemedText>
      </Pressable>
    </View>
  )
}

const AiAgentsScreen: React.FC<AiAgentsScreenProps> = (props) => {
  // Shown again: a VTA that gave no list is asked again (bounded, hcpServed.ts).
  const shown = useIsFocused()
  const lane = useHcpLane(shown)
  // A code from the main scanner, a paste or a link opened from outside (agentCode.ts), once the lane is known.
  const { refusal, dismiss } = useAgentCodeArrival(props.navigation, lane, shown)
  const list =
    lane === 'checking' ? <LaneChecking /> : lane === 'hcp' ? <BothLists {...props} /> : <BaseAgentList {...props} />
  // One tree, with the words or without: the list is never rebuilt, with its reads and its state, when they come or go.
  return (
    <View style={{ flex: 1 }}>
      {refusal ? <AgentCodeRefused why={refusal} onClose={dismiss} /> : null}
      {list}
    </View>
  )
}

export default AiAgentsScreen
