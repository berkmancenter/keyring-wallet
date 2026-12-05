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
 * Where the administered VTA serves the HCP lane (`useHcpLane()`, Alberto 2026-12-02), this screen draws one list of both
 * kinds of agent (`OneList`): the base agents, then those with Memory access (`MemoryAccessRow` over
 * `useHcpConnections()`), whose rows open `HcpAgentDetails`. An HCP connection that an agent's own binding joins to it
 * (`linked/rows.ts`, 12-05) is that agent's row and is not drawn again there. One Connect opens one scanner, and the
 * code read decides the path. Elsewhere (no VTA, a VTA without the lane, or no answer in time) the base list is drawn exactly as before, and no
 * HCP hook is called. While the answer for this VTA is not in, a neutral loading state, so the tab never draws one list
 * and then the other.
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
import { belongsToOtherVta } from '../../modules/connected-agents/revoke'
import { hcpHandle, hcpStatusKept, hcpStatusLive } from '../../modules/connected-agents/hcp/status'
import { useHoldsAgentCode } from '../../modules/connected-agents/agentCodeHooks'
import { useHcpLane, useHcpPullRecheck } from '../../modules/connected-agents/hcp/useHcpLane'
import HcpRevokeSheet from '../../modules/connected-agents/hcp/screens/HcpRevokeSheet'
import { useHcpCopy } from '../../modules/connected-agents/hcp/screens/useHcpCopy'
import type { HcpConnection } from '../../modules/connected-agents/hcp/types'
import { aiAgentRows } from '../../modules/connected-agents/linked/rows'
import type { AgentConnection } from '../../modules/connected-agents/types'
import MemoryAccessRow from '../../modules/connected-agents/components/MemoryAccessRow'
import AgentListView, {
  type FirstTimeAgents,
  type OtherRows,
} from '../../modules/connected-agents/screens/AgentListView'
import SheetKeyboardLift from '../../modules/trust-tasks/components/SheetKeyboardLift'
import type { AgentActionLine } from '../../modules/connected-agents/components/AgentActionNotice'
import { AGENT_COLORS } from '../../modules/connected-agents/components/agentStyle'
import ConnectScanView from '../../modules/connected-agents/screens/ConnectScanView'
import { usePairCommand } from '../../modules/connected-agents/pairCommand'
import { settleGone, onRemovalEnded, startRemoval, useRemovals } from '../../modules/connected-agents/removals'
import { MyAgentStackParams, Screens } from '../../types/navigators'
import { ThemedText } from '../../components/texts/ThemedText'
import { testIdWithKey } from '../../utils/testable'

import { AgentExtendSheet, AgentRevokeSheet, agentRow, formatAgentTime, removeAsking } from './AgentDetailsScreen'
import { AgentScanCamera } from './ConnectAgentScreen'
import HcpNoticePoll from './HcpNoticePoll'
import NotesAboutYou from '../../modules/connected-agents/screens/NotesAboutYou'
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
type ListedAgent = ListedAgents[number]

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
 * The Memory access agents as the one list takes them: their rows, how they are read again with it, and their ended
 * rows (`past`, by handle) with how "Remove all past agents" removes them (`removePast`).
 */
type MemoryAccess = OtherRows & {
  refresh: () => Promise<void>
  pull: () => Promise<void>
  tryAgain: () => void
  past: readonly string[]
  removePast: () => void
}

/** What the list gets on a VTA serving HCP: its Connect opens the one scanner that routes by the code, and it has more rows. */
type OneListProps = { onConnect?: () => void; memory?: MemoryAccess }

/** The agents' list: alone where the VTA does not serve the HCP lane; with the Memory access agents where it does. */
const BaseAgentList: React.FC<AiAgentsScreenProps & OneListProps> = ({ navigation, onConnect, memory }) => {
  const { t } = useTranslation()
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
  const memoryTryAgain = memory?.tryAgain
  const tryAgain = useCallback(() => {
    setAttempt((n) => n + 1)
    void refresh()
    memoryTryAgain?.()
  }, [refresh, memoryTryAgain])
  // Pull to refresh reads both kinds, and ends once both are drawn again; one that cannot be read does not hold the other.
  const memoryPull = memory?.pull
  const pullAll = useCallback(async () => {
    await Promise.all([pull(), memoryPull?.().catch(() => undefined)])
  }, [pull, memoryPull])
  // Without the Memory access side, a pull also asks the VTA again whether it serves it now (after an upgrade). The
  // spinner does not wait for that answer; the list stays drawn meanwhile.
  const recheckLane = useHcpPullRecheck()
  const pullBase = useCallback(async () => {
    recheckLane()
    await pull()
  }, [pull, recheckLane])
  // What each agent is here for, where the list has two kinds.
  const kind = memory
    ? (t(isAgentRoomsEnabled() ? 'ConnectedAgents.RowChatRooms' : 'ConnectedAgents.RowChat') as string)
    : undefined
  const row = (a: ListedAgent) => (kind ? { ...agentRow(a), kind } : agentRow(a))
  const removeOne = (id: string) => {
    const agent = agents.find((a) => a.id === id)
    const go = () => startRemoval(id, agent?.name, () => actions.remove(id))
    if (agent) removeAsking(t, agent, go)
    else go()
  }

  // "Remove all past agents" (12-05): every revoked or expired agent here, every one whose access ended, and every
  // ended Memory access row; never a connected one. Asked once, for all of them.
  const past = agents.filter((a) => a.status === 'revoked' || a.status === 'expired' || a.status === 'accessEnded')
  const pastCount = past.length + (memory?.past.length ?? 0)
  const removeAllPast = () =>
    Alert.alert(t('ConnectedAgents.RemoveAllPastTitle'), t('ConnectedAgents.RemoveAllPastBody', { count: pastCount }), [
      { text: t('Global.Cancel'), style: 'cancel' },
      {
        text: t('ConnectedAgents.Remove'),
        style: 'destructive',
        onPress: () => {
          // Each its own removal, as its own Remove starts it: one that fails says why on its row, and the rest go on.
          for (const a of past) startRemoval(a.id, a.name, () => actions.remove(a.id))
          memory?.removePast()
        },
      },
    ])

  // P1's list line (backlog 3 T3) only with the rooms switch: with it off, the rows are the tip's.
  const rooms = isAgentRoomsEnabled()
  const list = (answersOthers?: Readonly<Record<string, boolean>>) => (
    <AgentListView
      agents={
        loading && listed.length === 0
          ? undefined
          : answersOthers
            ? agents.map((a) => (a.id in answersOthers ? { ...row(a), answersOthers: answersOthers[a.id] } : row(a)))
            : agents.map(row)
      }
      read={read}
      failed={failed}
      onTryAgain={tryAgain}
      // A list given no pull offers none (the hook's own type always has one, but a list can be drawn without it).
      onPull={memory ? pullAll : typeof pull === 'function' ? pullBase : undefined}
      other={memory}
      actionLines={lines}
      onOpen={(id) => {
        const agent = agents.find((a) => a.id === id)
        if (agent) navigation.navigate(Screens.AgentDetails, { agentId: id, name: agent.name })
      }}
      onConnect={onConnect ?? (() => navigation.navigate(Screens.ConnectAgent))}
      onExtend={(id) => setSheet({ kind: 'extend', id })}
      onRemove={removeOne}
      onRemoveAllPast={pastCount > 0 ? removeAllPast : undefined}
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
 * The Memory access agents (HCP connections) for the one list, over `useHcpConnections()`: their rows (`MemoryAccessRow`,
 * ours), how many, whether they could be read, and how to read them again. `children` draws the list with them.
 *
 * - Revoke opens `HcpRevokeSheet` over `useHcpActions().revoke`: it ends that connection's memory access and nothing else.
 * - "What it read" on each row opens `HcpWhatItSaw`; a tap on a row opens its details (`HcpAgentDetails`).
 * - The listing is read again on each return to this screen, every {@link HCP_LIST_POLL_MS} while it is shown, and
 *   after each revoke. While the list is open, each
 *   revoked connection's notice is polled (`HcpNoticePoll`), so its line moves from "Telling…" to "was told at <time>".
 * - **Stored first (283.7).** `useHcpConnections` reconciles before its first read, and a reconcile held up behind the
 *   VTA left the list spinning. Until that read lands, the phone's own records (`store.list()`, no VTA) are drawn; the
 *   reconciled list replaces them when it does. With none to show past {@link LIST_LOAD_WAIT_MS}, they could not be read.
 * - **None is said only of a read that succeeded:** the hook's list is empty also after a read that failed, so "none" is
 *   taken from the phone's own records having been read here.
 * - **One agent, one row (12-05).** A connection that an agent's binding joins to it (`aiAgentRows`, `linked/rows.ts`)
 *   is drawn as that agent's row in the base list, and not here: it is neither a row, nor counted, nor a past row. The
 *   agent-connect records are read with the phone's own HCP records, each time; until they are read, or when their
 *   read fails, no connection is joined and each is drawn as its own row.
 */
const WithMemoryAccess: React.FC<
  Pick<AiAgentsScreenProps, 'navigation'> & { children: (memory: MemoryAccess) => React.ReactElement }
> = ({ navigation, children }) => {
  const { connections, loading, refresh: refreshReconciled, pull: pullReconciled } = useHcpConnections()
  const { store } = useHcpPorts()
  // The VTA linked now: a row made through another says so (as the base list's rows do).
  const services = useConnectedAgentsServices()
  const { vtaDid } = services
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  const [stored, setStored] = useState<HcpConnection[]>()
  // The agent-connect records, for the bindings that join a connection to its agent.
  const [records, setRecords] = useState<AgentConnection[]>([])
  const readRecords = useCallback(async () => {
    try {
      const read = await services.listConnections()
      if (live.current) setRecords(read)
    } catch {
      // Not read: the last records read stand (none at first), so a connection is never hidden on a failed read.
    }
  }, [services])
  const readStored = useCallback(async () => {
    const hcp = async () => {
      try {
        const read = await store.list()
        if (live.current) setStored(read)
      } catch {
        // Not read: the reconciled list, or the wait's line, still comes.
      }
    }
    await Promise.all([hcp(), readRecords()])
  }, [store, readRecords])
  useEffect(() => {
    void readStored()
  }, [readStored])
  // Whether the reconciled read has ended once. The hook's list is empty also after one that failed, so with none there
  // the phone's own records say whether there are any.
  const landed = useRef(false)
  if (!loading) landed.current = true
  const shown: HcpConnection[] | undefined =
    connections.length > 0 ? connections : landed.current || (stored && stored.length > 0) ? stored : undefined
  const list = shown ?? []
  const now = new Date()
  // The rows of their own: every connection but those an agent's binding joins to it. This list draws no linked row,
  // so the linked switch's pair of link fields is not asked here (its own views are `linked/screens`).
  const own = aiAgentRows(records, list, false, now.getTime()).flatMap((row) =>
    row.kind === 'hcp' ? [row.connection] : []
  ) // A refresh reads the phone's own records again too (a revoke, or one removed, shows at once).
  const refresh = useCallback(async () => {
    await Promise.all([refreshReconciled(), readStored()])
  }, [refreshReconciled, readStored])
  // Pull to refresh: the same, resolving once the stored list is drawn again (the reconcile goes on).
  const pull = useCallback(async () => {
    await Promise.all([pullReconciled(), readStored()])
  }, [pullReconciled, readStored])
  const [attempt, setAttempt] = useState(0)
  const failed = useWaitedTooLong(shown === undefined, attempt)
  const tryAgain = useCallback(() => {
    setAttempt((n) => n + 1)
    void refresh().catch(() => undefined)
  }, [refresh])
  const actions = useHcpActions()
  const [revoking, setRevoking] = useState<string | undefined>()
  // Remove, on an ended row: the row shows "Removing…" while it runs, and is drawn again on anything but `ok`.
  const { t } = useTranslation()
  const hcpWords = useHcpCopy()
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set())
  // The rows as last drawn, for the name in the question: read when Remove is tapped, not a reason to rebuild it.
  const drawn = useRef(list)
  drawn.current = list
  // One ended row's removal: "Removing…" while it runs. Never rejects: a throw answers undefined.
  const removeOne = useCallback(
    async (id: string, discardNotice: boolean) => {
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
      return result
    },
    [actions]
  )
  const removeEnded = useCallback(
    (id: string) => {
      const name = drawn.current.find((c) => hcpHandle(c) === id)?.name ?? ''
      const run = async (discardNotice: boolean): Promise<void> => {
        const result = await removeOne(id, discardNotice)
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
    [removeOne, hcpWords, t, refresh]
  )
  // "Remove all past agents" (12-05): each ended row in turn, never with `discardNotice`, so one whose notice to its
  // agent is still going out answers `noticePending` and stays, unasked. One that fails stays too; the rest go on.
  const removePast = useCallback(
    async (ids: readonly string[]) => {
      for (const id of ids) await removeOne(id, false)
      void refresh().catch(() => undefined)
    },
    [removeOne, refresh]
  )

  // Read again on each return (a connect may have added one); the first focus is the mount's own read.
  const focused = useRef(navigation.isFocused?.() ?? false)
  useEffect(
    () =>
      navigation.addListener('focus', () => {
        if (focused.current) void refresh().catch(() => undefined)
        focused.current = true
      }),
    [navigation, refresh]
  )
  // And again every HCP_LIST_POLL_MS while the screen is shown, so a connection made elsewhere (the agent's side
  // finishing after the phone's approval) appears without a return.
  const shownNow = useIsFocused()
  useEffect(() => {
    if (!shownNow) return
    const timer = setInterval(() => void refresh().catch(() => undefined), HCP_LIST_POLL_MS)
    return () => clearInterval(timer)
  }, [shownNow, refresh])

  const closeRevoke = useCallback(() => {
    setRevoking(undefined)
    void refresh().catch(() => undefined)
  }, [refresh])
  const open = revoking ? list.find((c) => hcpHandle(c) === revoking) : undefined
  useHoldsAgentCode(open !== undefined)
  // Ended rows (revoked or expired), as each row reads its own status.
  const past = own.filter((c) => !hcpStatusLive(hcpStatusKept(c, now))).map(hcpHandle)

  const memory: MemoryAccess = {
    count: shown === undefined ? undefined : own.length,
    failed: failed && shown === undefined,
    refresh,
    pull,
    tryAgain,
    past,
    removePast: () => void removePast(past),
    rows: own.map((c) => (
      <MemoryAccessRow
        key={hcpHandle(c)}
        connection={c}
        now={now}
        formatTime={(iso) => formatAgentTime(Date.parse(iso))}
        onOpen={(id) => navigation.navigate(Screens.HcpAgentDetails, { connectionId: id, name: c.name })}
        onRevoke={setRevoking}
        onWhatItSaw={(id) => navigation.navigate(Screens.HcpWhatItSaw, { id, name: c.name })}
        otherVta={belongsToOtherVta(c, vtaDid)}
        onRemove={removeEnded}
        removing={removing.has(hcpHandle(c))}
      />
    )),
  }

  return (
    <>
      {children(memory)}
      {list
        .filter((c) => c.revokedAt)
        .map((c) => (
          <HcpNoticePoll key={hcpHandle(c)} id={hcpHandle(c)} onChange={refresh} />
        ))}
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

/**
 * On a VTA serving HCP: one list of every agent, with no tabs (Alberto, 2026-12-03). The agents that chat and join rooms
 * first, then those with Memory access; each row says which it is. An agent with both is one row, its agent-connect
 * row, once its own signed binding names its HCP identity (12-05); never joined by name. Each Revoke ends only its own.
 *
 * "Connect an agent" opens one scanner, and the code decides the path (`openConnectFor`).
 */
const OneList: React.FC<AiAgentsScreenProps> = (props) => {
  const { navigation } = props
  const pairCommand = usePairCommand()
  const [scanning, setScanning] = useState(false)
  useHoldsAgentCode(scanning)
  const scanNotice = useScanNotice(() => setScanning(false), navigation)
  const scan = useCallback(() => setScanning(true), [])
  // A pasted link: it may have come from anyone, so its approve keeps the "Only continue if…" warning in view.
  const onLink = useCallback(
    (link: string) => {
      setScanning(false)
      openConnectFor(navigation, link)
    },
    [navigation]
  )
  // The camera's scan on this phone: the person's own scan, the one way in whose approve folds that warning.
  const onScan = useCallback(
    (link: string) => {
      setScanning(false)
      openConnectFor(navigation, link, true)
    },
    [navigation]
  )
  return (
    <View style={{ flex: 1 }}>
      <WithMemoryAccess navigation={navigation}>
        {(memory) => (
          <BaseAgentList
            {...props}
            onConnect={scan}
            // Notes about you, after the Memory access rows: memory access's own section of the one list.
            memory={{
              ...memory,
              rows: (
                <>
                  {memory.rows}
                  <NotesAboutYou onAdd={() => navigation.navigate(Screens.HcpNewMemory)} />
                </>
              ),
            }}
          />
        )}
      </WithMemoryAccess>
      {scanning ? (
        <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setScanning(false)}>
          <ScanSheetLift>
            <ConnectScanView
              camera={<AgentScanCamera onLink={onScan} />}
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
    lane === 'checking' ? <LaneChecking /> : lane === 'hcp' ? <OneList {...props} /> : <BaseAgentList {...props} />
  // One tree, with the words or without: the list is never rebuilt, with its reads and its state, when they come or go.
  return (
    <View style={{ flex: 1 }}>
      {refusal ? <AgentCodeRefused why={refusal} onClose={dismiss} /> : null}
      {list}
    </View>
  )
}

export default AiAgentsScreen
