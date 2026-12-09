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
 * Only the agents the person paired are listed here. Where the administered VTA serves the HCP lane (`useHcpLane()`,
 * Alberto 2026-12-02), a "Your profile" card is at the top, above the agents (12-05): the apps, schools and other HCP
 * readers are listed there (`YourProfileScreen`), never here, since a row here would say it is an agent the person
 * paired. There one Connect opens one scanner, and the code read decides the path (`HcpLaneList`). Elsewhere (no VTA,
 * a VTA without the lane, or no answer in time) the list is drawn with neither, and no HCP hook is called. While the
 * answer for this VTA is not in, a neutral loading state, so the tab never draws one list and then the other.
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
import { useHoldsAgentCode } from '../../modules/connected-agents/agentCodeHooks'
import { useHcpLane, useHcpPullRecheck } from '../../modules/connected-agents/hcp/useHcpLane'
import { useManagementClient } from '../../modules/connected-agents/hcp/useManagementClient'
import YourProfileRow from '../../modules/connected-agents/components/YourProfileRow'
import AgentListView, { type FirstTimeAgents } from '../../modules/connected-agents/screens/AgentListView'
import SheetKeyboardLift from '../../modules/trust-tasks/components/SheetKeyboardLift'
import type { AgentActionLine } from '../../modules/connected-agents/components/AgentActionNotice'
import { AGENT_COLORS } from '../../modules/connected-agents/components/agentStyle'
import ConnectScanView from '../../modules/connected-agents/screens/ConnectScanView'
import { usePairCommand } from '../../modules/connected-agents/pairCommand'
import { settleGone, onRemovalEnded, startRemoval, useRemovals } from '../../modules/connected-agents/removals'
import { MyAgentStackParams, Screens } from '../../types/navigators'
import { ThemedText } from '../../components/texts/ThemedText'
import { useAppAgent } from '../../utils/agent'
import { testIdWithKey } from '../../utils/testable'

import { AgentExtendSheet, AgentRevokeSheet, agentRow, removeAsking } from './AgentDetailsScreen'
import { AgentScanCamera } from './ConnectAgentScreen'
import { useOpenJoinCommunity, useOpenMyVta } from './AgentNoVta'
import { openConnectFor, openWaitingVtaAsk } from './connectRoute'
import { type AgentCodeRefusal, useAgentCodeArrival } from './useAgentCodeArrival'

/**
 * How long the list spins with nothing to show before it says it couldn't load. Longer than one VTA ask through the
 * mediator can take when it has to open its socket first (`SOCKET_OPEN_TIMEOUT_MS` 8 s plus `ASK_TIMEOUT_MS` 15 s), so
 * a slow but working read is not called a failure; well short of the minutes a stuck read spun on 283.7.
 */
export const LIST_LOAD_WAIT_MS = 30 * 1000

/** True once `waiting` has held for `LIST_LOAD_WAIT_MS`; false whenever it stops, and again from each new `attempt`. */
export function useWaitedTooLong(waiting: boolean, attempt: number): boolean {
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

/** What the list gets on a VTA serving HCP: its Connect opens the one scanner that routes by the code. */
type HcpLaneListProps = { onConnect?: () => void }

/** The agents' list: the agents the person paired, and only those. */
const BaseAgentList: React.FC<AiAgentsScreenProps & HcpLaneListProps> = ({ navigation, onConnect }) => {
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
  const tryAgain = useCallback(() => {
    setAttempt((n) => n + 1)
    void refresh()
  }, [refresh])
  // A pull also asks the VTA again whether it serves the HCP lane now (after an upgrade), so "Your profile" can appear.
  // The spinner does not wait for that answer; the list stays drawn meanwhile.
  const recheckLane = useHcpPullRecheck()
  const pullBase = useCallback(async () => {
    recheckLane()
    await pull()
  }, [pull, recheckLane])
  const removeOne = (id: string) => {
    const agent = agents.find((a) => a.id === id)
    const go = () => startRemoval(id, agent?.name, () => actions.remove(id))
    if (agent) removeAsking(t, agent, go)
    else go()
  }

  // "Remove all past agents" (12-05): every revoked or expired agent here, and every one whose access ended; never a
  // connected one. Asked once, for all of them. The readers of the profile are not agents: their ended rows are on
  // Your profile.
  const past = agents.filter((a) => a.status === 'revoked' || a.status === 'expired' || a.status === 'accessEnded')
  const pastCount = past.length
  const removeAllPast = () =>
    Alert.alert(t('ConnectedAgents.RemoveAllPastTitle'), t('ConnectedAgents.RemoveAllPastBody', { count: pastCount }), [
      { text: t('Global.Cancel'), style: 'cancel' },
      {
        text: t('ConnectedAgents.Remove'),
        style: 'destructive',
        onPress: () => {
          // Each its own removal, as its own Remove starts it: one that fails says why on its row, and the rest go on.
          for (const a of past) startRemoval(a.id, a.name, () => actions.remove(a.id))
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
            ? agents.map((a) =>
                a.id in answersOthers ? { ...agentRow(a), answersOthers: answersOthers[a.id] } : agentRow(a)
              )
            : agents.map((a) => agentRow(a))
      }
      read={read}
      failed={failed}
      onTryAgain={tryAgain}
      // A list given no pull offers none (the hook's own type always has one, but a list can be drawn without it).
      onPull={typeof pull === 'function' ? pullBase : undefined}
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
 * On a VTA serving HCP: the agents the person paired, as elsewhere. "Connect an agent" opens one scanner, and the code
 * decides the path (`openConnectFor`): a memory-access code goes to HcpConnect, whose reader is then on Your profile,
 * and a site's "which VTA?" code to the screen the main scanner opens for it.
 */
const HcpLaneList: React.FC<AiAgentsScreenProps> = (props) => {
  const { navigation } = props
  // For a site's "which VTA?" code, which goes through the main scanner's entry (`openConnectFor`); one read before
  // the agent was ready waits for it, and opens once it is.
  const { agent } = useAppAgent()
  useEffect(() => openWaitingVtaAsk(agent), [agent])
  const pairCommand = usePairCommand()
  // Asks for the Management Client once per VTA; nothing is sent by it and nothing is drawn from it here (the card on Your profile offers naming this phone).
  useManagementClient()
  const [scanning, setScanning] = useState(false)
  useHoldsAgentCode(scanning)
  const scanNotice = useScanNotice(() => setScanning(false), navigation)
  const scan = useCallback(() => setScanning(true), [])
  // A pasted link: it may have come from anyone, so its approve keeps the "Only continue if…" warning in view.
  const onLink = useCallback(
    (link: string) => {
      setScanning(false)
      openConnectFor(navigation, link, { agent })
    },
    [navigation, agent]
  )
  // The camera's scan on this phone: the person's own scan, the one way in whose approve folds that warning.
  const onScan = useCallback(
    (link: string) => {
      setScanning(false)
      openConnectFor(navigation, link, { fromOwnScan: true, agent })
    },
    [navigation, agent]
  )
  return (
    <View style={{ flex: 1 }}>
      <BaseAgentList {...props} onConnect={scan} />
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
    lane === 'checking' ? <LaneChecking /> : lane === 'hcp' ? <HcpLaneList {...props} /> : <BaseAgentList {...props} />
  // One tree, with the words or without: the list is never rebuilt, with its reads and its state, when they come or go.
  // "Your profile", a card at the top above the agents, only where the VTA serves HCP: the readers of the profile are
  // listed there, never in this list.
  return (
    <View style={{ flex: 1 }}>
      {refusal ? <AgentCodeRefused why={refusal} onClose={dismiss} /> : null}
      {lane === 'hcp' ? <YourProfileRow onOpen={() => props.navigation.navigate(Screens.YourProfile)} /> : null}
      {list}
    </View>
  )
}

export default AiAgentsScreen
