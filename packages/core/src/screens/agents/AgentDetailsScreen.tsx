/**
 * One AI agent (agent-connect plan §3.15, §7.7, §7.10; backlog 2 R1): `AgentDetailsView` over the agent-connect hooks,
 * with "Change memories" as an inline sheet, Extend as Approve again, and Revoke through `RevokeAgentSheet`.
 *
 * A container only: it reads hooks and passes props. Its pieces that the agent list shares (the row data, the
 * owner's confirmation, the Revoke and Extend sheets) are exported for `AiAgentsScreen`, so one call path serves both.
 *
 * **The revoke** is this file's own `revokeAgentConnection(deps, agentId)`, with `deps` from `useRevokeDeps()`, imported
 * by a relative path: the release gate (`connected-agents/__tests__/releaseGate.test.ts`) counts Revoke as wired only
 * for a call in a routed file outside the module, and a wrapper hook inside the module would not count.
 *
 * **Its own profile access (12-05).** Where the VTA serves HCP, an agent whose binding joins an HCP connection to it
 * (`linked/rows.ts`, `profileAccessOf`) shows "Can read your profile until <time>" while that grant is live, with "Stop
 * profile access", which asks first and then ends only the grant, through the HCP revoke of that one connection
 * (`useHcpActions().revoke`, `revokeHcpGrant`). The agent stays connected.
 */
import type { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, Modal, StyleSheet, View } from 'react-native'

import {
  useAgentActions,
  useAgentConnection,
  useAgentConnections,
  useAnswersOthers,
  useConnectedAgentsServices,
  useKeepConnectedOffered,
  useMemories,
  useMemoryCounts,
  useMemoryNamesFailed,
  useRevokeDeps,
} from '../../modules/connected-agents/ConnectedAgentsProvider'
import { isAgentRoomsEnabled } from '../../modules/connected-agents/agentRoomsFlag'
import AnswersOthersConfirmSheet from '../../modules/connected-agents/screens/AnswersOthersConfirmSheet'
import { useAgentChatService } from '../../modules/connected-agents/chat/useAgentChat'
import { useHcpActions, useHcpPorts } from '../../modules/connected-agents/hcp/hooks'
import { useHcpCopy } from '../../modules/connected-agents/hcp/screens/useHcpCopy'
import { hcpHandle } from '../../modules/connected-agents/hcp/status'
import type { HcpConnection } from '../../modules/connected-agents/hcp/types'
import { useHcpLane } from '../../modules/connected-agents/hcp/useHcpLane'
import { profileAccessOf } from '../../modules/connected-agents/linked/rows'
import type { AgentConnection } from '../../modules/connected-agents/types'
import { MEMORY_COUNT_WARNING } from '../../modules/connected-agents/memories'
import { useAgentOwnerName } from '../../modules/connected-agents/ownerName'
import { TEMPORARY_GRANT_MS } from '../../modules/connected-agents/pairing'
import { revokeAgentConnection } from '../../modules/connected-agents/revoke'
import AgentDetailsView, {
  type AgentDetailsData,
  type MemoryCountData,
  type ProfileAccessData,
} from '../../modules/connected-agents/screens/AgentDetailsView'
import ChangeMemoriesView from '../../modules/connected-agents/screens/ChangeMemoriesView'
import ExtendSheet from '../../modules/connected-agents/screens/ExtendSheet'
import KeepConnectedSheet from '../../modules/connected-agents/screens/KeepConnectedSheet'
import { agentActionLine, lineOfAction } from '../../modules/connected-agents/actionLine'
import { oneRun, withinSheetWait } from '../../modules/connected-agents/actWait'
import type { ActionResult } from '../../modules/connected-agents/actions'
import type { AgentActionLine, AgentActionName } from '../../modules/connected-agents/components/AgentActionNotice'
import {
  type OwnerAnswer,
  type OwnerCheckFailure,
  ownerCheckFailureOf,
} from '../../modules/connected-agents/components/OwnerCheckLine'
import RevokeAgentSheet from '../../modules/connected-agents/screens/RevokeAgentSheet'
import { onRemovalEnded, startRemoval, useRemovals } from '../../modules/connected-agents/removals'
import { MyAgentStackParams, Screens } from '../../types/navigators'
import { formatTime } from '../../utils/helpers'

import { openInAgentsTab, type AgentsTabNavigation } from './agentsTabRoute'
import { askOwner, askOwnerQuietly } from './askOwner'

// The owner's confirmation, in a file of its own so that a component outside these screens can ask it too.
export { askOwner, askOwnerQuietly }

/** An agent as the hooks give it (`AgentView`). */
export type ListedAgent = ReturnType<typeof useAgentConnections>['agents'][number]

/** Names are shown as typed: i18next's escaping would print an apostrophe as &#39; (as the agent list does). */
const RAW = { interpolation: { escapeValue: false } }

type PickerMemory = ReturnType<typeof useMemories>['memories'][number]
type CreateMemoryResult = Awaited<ReturnType<ReturnType<typeof useMemories>['create']>>

/** A time the views show ("until 2:30 pm"), in the app's own time format. */
export const formatAgentTime = (ms: number): string => formatTime(new Date(ms), { includeHour: true, trim: true })

/** A date the views show (a memory's last change), in the app's own format. */
export const formatAgentDate = (iso: string): string => formatTime(new Date(iso), { shortMonth: true, trim: true })

/** The list row's and the details' data for an agent: its end formatted for this phone, nothing else changed. */
export function agentRow(agent: ListedAgent): AgentDetailsData {
  return {
    id: agent.id,
    name: agent.name,
    status: agent.status,
    until: agent.expiresAt === undefined ? undefined : formatAgentTime(agent.expiresAt),
    temporary: agent.grantType === 'temporary',
    keyChanged: agent.keyChanged,
    otherVta: agent.otherVta,
    drift: agent.drift,
    ownerName: agent.ownerName ?? '',
    memories: agent.memories,
    pending: agent.pending,
    ...(agent.createdAt ? { createdAt: agent.createdAt } : {}),
  }
}

/**
 * `useMemories().create` as the picker's `onCreateMemory` takes it. The hook answers the new memory as a `MemoryRef`
 * and the picker wants a `PickerMemory`; a memory just made contains no other, so `containsOthers` is false.
 */
export function pickerCreate(
  create: ReturnType<typeof useMemories>['create']
): (name: string) => Promise<{ ok: true; memory: PickerMemory } | Exclude<CreateMemoryResult, { ok: true }>> {
  return async (name) => {
    const result = await create(name)
    return result.ok ? { ok: true, memory: { ...result.memory, containsOthers: false } } : result
  }
}

/**
 * The phone prompt's title for "Try again" on memories a grant has not reached yet. One pending memory: the app's own
 * question for letting an agent use one memory (`WidenTitle`), which names exactly what the retry sends. Several, or
 * one with no name to show: the fixed words of Change memories, since naming one of several would be false.
 */
export function retryPendingTitle(
  t: ReturnType<typeof useTranslation>['t'],
  name: string,
  pending: ReadonlyArray<{ name: string }>
): string {
  return pending.length === 1 && pending[0].name
    ? t('ConnectedAgents.WidenTitle', { name, memory: pending[0].name, ...RAW })
    : t('ConnectedAgents.ChangeMemories')
}

/**
 * "Keep it connected" (§7.28, D42): before the act, the owner is told what it means (the sheet's own words,
 * `KeepConnectedTitle` and `KeepConnectedBody`) and confirms on the phone ({@link askOwnerQuietly}; the prompt carries the
 * sheet's title). HCP 2.0-draft-3 6.1.4: "Before the act, the Authorizing Principal MUST be told what persistent
 * access means". True only when it was confirmed; closing it leaves the agent temporary, as "Not now" does.
 */
export function askKeepConnected(t: ReturnType<typeof useTranslation>['t'], name: string): () => Promise<OwnerAnswer> {
  return askOwnerQuietly(t('ConnectedAgents.KeepConnectedTitle', { name, ...RAW }))
}

/**
 * Remove, as the list and the details start it (12-05): a revoked or expired agent, or one whose access ended, is asked
 * about first, and `remove` runs only on Remove; Cancel removes nothing. One not finished is removed at once, as before. The name is shown as
 * typed (i18next's escaping would print an apostrophe as &#39;).
 */
export function removeAsking(
  t: ReturnType<typeof useTranslation>['t'],
  agent: Pick<AgentDetailsData, 'name' | 'status'>,
  remove: () => void
): void {
  if (agent.status !== 'revoked' && agent.status !== 'expired' && agent.status !== 'accessEnded') {
    remove()
    return
  }
  Alert.alert(
    t('ConnectedAgents.RemovePastTitle', { name: agent.name, interpolation: { escapeValue: false } }),
    t('ConnectedAgents.RemovePastBody'),
    [
      { text: t('Global.Cancel'), style: 'cancel' },
      { text: t('ConnectedAgents.Remove'), style: 'destructive', onPress: remove },
    ]
  )
}

const keepStyles = StyleSheet.create({
  // Canvas 5c draws Keep it connected as a bottom sheet over a scrim.
  scrim: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0, 0, 0, 0.4)' },
})

/**
 * "Keep it connected" (§7.28, D42; canvas 5c) as a sheet, for the details and the Connected screen alike: the UI lane's
 * `KeepConnectedSheet`, given the owner's confirmation as its `confirm` ({@link askKeepConnected}; the act takes none). Only on
 * a confirmed check does `actions.keepConnected` run. On success the sheet closes. A result that did not fully happen
 * is drawn on the sheet as its line, in place of "Keep connected", and handed to `onLine`. A throw, or a rejection
 * anywhere in that, is drawn as not confirmed, never as nothing. "Not now" sends nothing.
 */
export const AgentKeepConnectedSheet: React.FC<{
  agentId: string
  name: string
  /** Called once the sheet is closed, kept or not, so the caller re-reads its agent. */
  onClose: () => void
  /** The act's line when it did not fully happen, for the screen that opened the sheet to draw after it closes. */
  onLine?: (line: AgentActionLine) => void
  /**
   * An act that outlasted the sheet's wait (`actWait.ts`) has ended: its line, or none when it went through. The sheet
   * closed with the still-working line (`onLine`); the screen draws this in its place and reads the agent again.
   */
  onSettled?: (line: AgentActionLine | undefined) => void
}> = ({ agentId, name, onClose, onLine, onSettled }) => {
  const { t } = useTranslation()
  const actions = useAgentActions()
  const [line, setLine] = useState<AgentActionLine>()
  const confirm = useMemo(() => askKeepConnected(t, name), [t, name])
  const onConfirmed = useCallback(async () => {
    let drawn: AgentActionLine | undefined
    try {
      // One run per agent (a second tap joins it), waited for at most ACT_SHEET_WAIT_MS (Alberto, 283.14).
      const run = oneRun(`keepConnected|${agentId}`, () =>
        lineOfAction('keepConnected', actions.keepConnected(agentId), name)
      )
      const raced = await withinSheetWait(run)
      if (!raced.done) {
        // Still going: the sheet closes with that said, and the act runs on; the screen is told when it ends.
        onLine?.({ key: 'KeepConnectedStillAsking', name })
        onClose()
        void raced.later.then((line) => onSettled?.(line))
        return
      }
      drawn = raced.value
    } catch {
      // lineOfAction answers a throw itself; this is for anything after it, so the sheet never goes blank.
      drawn = agentActionLine('keepConnected', 'unreachable', name) ?? undefined
    }
    if (!drawn) {
      onClose()
      return
    }
    setLine(drawn)
    onLine?.(drawn)
  }, [actions, agentId, name, onClose, onLine, onSettled])
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={keepStyles.scrim}>
        <KeepConnectedSheet name={name} confirm={confirm} onConfirmed={onConfirmed} onNotNow={onClose} line={line} />
      </View>
    </Modal>
  )
}

/**
 * Step 7.10's Revoke on one agent, as a sheet. "Revoke" runs `revokeAgentConnection(deps, agentId)` and its outcome
 * passes to the sheet as it is; on `revoked` the caller is told at once (`onRevoked`) and the sheet closes, otherwise
 * it stays and says why, with "Try again".
 */
export const AgentRevokeSheet: React.FC<{
  agentId: string
  name: string
  /** Called once the sheet is closed, revoked or kept, so the caller re-reads its listing. */
  onClose: () => void
  /** Called when the revoke is confirmed, before the sheet closes: the caller shows it at once, not after its re-read. */
  onRevoked?: () => void
  /** The agent was added to a room: the body then says a room permission it holds can work for a while. */
  hasRooms?: boolean
}> = ({ agentId, name, onClose, onRevoked, hasRooms = false }) => {
  const deps = useRevokeDeps()
  const onRevoke = useCallback(async () => {
    const outcome = await revokeAgentConnection(deps, agentId)
    if (outcome.kind === 'revoked') {
      onRevoked?.()
      onClose()
    }
    return outcome
  }, [deps, agentId, onClose, onRevoked])
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <RevokeAgentSheet name={name} hasRooms={hasRooms} onRevoke={onRevoke} onKeep={onClose} />
    </Modal>
  )
}

/**
 * Extend (§7.7), as a sheet of its own (the accepted-wording brief of 2026-12-01): `ExtendSheet` says what Extend
 * does, the owner confirms on the phone ({@link askOwnerQuietly}), and only then `actions.extend` runs. The grant runs
 * 4 hours from now, as Extend sets it. Then the sheet closes; a result that did not fully happen is handed to
 * `onLine` for the screen that opened the sheet. "Not now" sends nothing.
 *
 * The phone prompt's title is not the sheet's: it keeps Approve's until the prompts' titles are settled.
 */
export const AgentExtendSheet: React.FC<{
  agent: ListedAgent
  onClose: () => void
  /** Extend's line when it did not fully happen (`agentActionLine`), for the screen that opened the sheet to draw. */
  onLine?: (line: AgentActionLine) => void
  /** As {@link AgentKeepConnectedSheet}'s: an Extend that outlasted the sheet's wait has ended, with its line or none. */
  onSettled?: (line: AgentActionLine | undefined) => void
}> = ({ agent, onClose, onLine, onSettled }) => {
  const { t } = useTranslation()
  const actions = useAgentActions()
  const until = formatAgentTime(Date.now() + TEMPORARY_GRANT_MS)
  const confirm = useMemo(
    () => askOwnerQuietly(t('ConnectedAgents.ApproveTitle', { name: agent.name, ...RAW })),
    [agent.name, t]
  )
  const onConfirmed = useCallback(async () => {
    try {
      // One run per agent (a second tap joins it), waited for at most ACT_SHEET_WAIT_MS (Alberto, 283.14).
      const run = oneRun(`extend|${agent.id}`, () => lineOfAction('extend', actions.extend(agent.id), agent.name))
      const raced = await withinSheetWait(run)
      if (raced.done) {
        if (raced.value) onLine?.(raced.value)
      } else {
        // Still going: the sheet closes with that said, and Extend runs on; the screen is told when it ends.
        onLine?.({ key: 'ExtendStillAsking', name: agent.name })
        void raced.later.then((line) => onSettled?.(line))
      }
    } finally {
      onClose()
    }
  }, [actions, agent.id, agent.name, onClose, onLine, onSettled])
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={keepStyles.scrim}>
        <ExtendSheet name={agent.name} until={until} confirm={confirm} onConfirmed={onConfirmed} onNotNow={onClose} />
      </View>
    </Modal>
  )
}

/** "Change memories" (§3.15 item 5), inline: widening asks the owner's confirmation first (D34), and each change re-reads. */
const ChangeMemoriesSheet: React.FC<{ agent: ListedAgent; onChanged: () => void; onClose: () => void }> = ({
  agent,
  onChanged,
  onClose,
}) => {
  const { t } = useTranslation()
  const actions = useAgentActions()
  const { memories, loading, failed, refresh, create } = useMemories()
  const confirm = useMemo(() => askOwnerQuietly(t('ConnectedAgents.ChangeMemories')), [t])
  // A throw is the view's to word (ActionNotConfirmed); a refusal carries its line (`agentActionLine`).
  const changed = useCallback(
    async (action: 'addMemory' | 'removeMemory', change: Promise<ActionResult>) => {
      const result = await change
      onChanged()
      if (result.ok) return result
      return { ...result, line: agentActionLine(action, result.code, agent.name) }
    },
    [onChanged, agent.name]
  )
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <ChangeMemoriesView
        agentName={agent.name}
        memories={memories}
        loading={loading && memories.length === 0}
        failed={failed}
        onTryAgain={() => void refresh()}
        current={agent.memories.map((m) => m.id)}
        onCreateMemory={pickerCreate(create)}
        confirm={confirm}
        onWiden={(memoryId) => changed('addMemory', actions.widen(agent.id, memoryId))}
        onNarrow={(memoryId) => changed('removeMemory', actions.narrow(agent.id, memoryId))}
      />
    </Modal>
  )
}

/** The details' P1 props (backlog 3 T3), given only with `isAgentRoomsEnabled()`. */
type AgentDetailsP1 = Pick<
  React.ComponentProps<typeof AgentDetailsView>,
  'handle' | 'persona' | 'actNames' | 'answersOthers'
>
type AnswersOthersRowProps = NonNullable<AgentDetailsP1['answersOthers']>
type AnswersOthersSetResult = Awaited<ReturnType<ReturnType<typeof useAnswersOthers>['set']>>

const answersStyles = StyleSheet.create({
  // Frame 15 draws the confirmation as a bottom sheet; the view is its contents only.
  sheet: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 18, borderTopRightRadius: 18 },
})

/**
 * "Answers other people" (step 7.14; backlog 3 T3) for one agent: `useAnswersOthers(agentId)` as the row's props, and
 * its confirmation sheet. Mounted only with `isAgentRoomsEnabled()`, so with the switch off nothing here is asked and
 * the details are the tip's; its hooks are called unconditionally inside it.
 *
 * - Turning it on opens `AnswersOthersConfirmSheet`; only its "Turn on" calls `set(true)`, and the sheet then closes.
 *   "Keep it off" closes it and sends nothing.
 * - Turning it off calls `set(false)` at once (PLAN:1041).
 * - A `set` that throws is `'notSaved'`, so the row says "This setting wasn't changed." and never nothing. `notSaved`
 *   holds until the next change, which clears it as its `set` starts. The switch stays at the hook's `value`.
 */
const AnswersOthersWiring: React.FC<{
  agentId: string
  name: string
  children: (answersOthers: AnswersOthersRowProps) => React.ReactNode
}> = ({ agentId, name, children }) => {
  const { value, offered, pending, set } = useAnswersOthers(agentId)
  const [notSaved, setNotSaved] = useState(false)
  const [asking, setAsking] = useState(false)
  // Only the latest change may say it wasn't saved: an earlier one that fails after a later one saved says nothing.
  const latest = useRef(0)
  const change = useCallback(
    async (on: boolean): Promise<AnswersOthersSetResult> => {
      const mine = ++latest.current
      setNotSaved(false)
      let result: AnswersOthersSetResult
      try {
        result = await set(on)
      } catch {
        result = 'notSaved'
      }
      if (result === 'notSaved' && mine === latest.current) setNotSaved(true)
      return result
    },
    [set]
  )
  const turnOn = useCallback(async () => {
    const result = await change(true)
    setAsking(false)
    return result
  }, [change])
  const keepOff = useCallback(() => setAsking(false), [])
  return (
    <>
      {children({
        name,
        value,
        offered,
        pending,
        notSaved,
        onTurnOn: () => setAsking(true),
        onTurnOff: () => void change(false),
      })}
      {asking ? (
        <Modal visible transparent animationType="fade" onRequestClose={keepOff}>
          <View style={keepStyles.scrim}>
            <View style={answersStyles.sheet}>
              <AnswersOthersConfirmSheet name={name} onTurnOn={turnOn} onKeepOff={keepOff} />
            </View>
          </View>
        </Modal>
      ) : null}
    </>
  )
}

type HcpRevokeAnswer = Awaited<ReturnType<ReturnType<typeof useHcpActions>['revoke']>>

/**
 * The agent's own profile access (12-05), for its details: mounted only where the VTA serves HCP (`useHcpLane()` is
 * `hcp`, where the HCP ports are). It reads the agent-connect records and the phone's own HCP records (no VTA), on
 * mount, on each return to the screen and after each stop, and gives the view `profileAccessOf`'s live connection.
 *
 * "Stop profile access" asks first ("Stop “<name>” reading your profile?"); Cancel does nothing. Stop ends only that
 * connection's grant (`useHcpActions().revoke`): the agent-connect record is not touched. When it went through, the
 * line goes with the re-read. When it did not, the HCP revoke's own words say why (`RevokeRefused`,
 * `RevokeUnreachable`, …), as the HCP Revoke sheet words them; a throw or an answer with no words is `FailGeneric`, as
 * there. A record or connection that could not be read draws nothing: never a guessed access.
 */
const ProfileAccessWiring: React.FC<{
  agentId: string
  name: string
  navigation: AgentDetailsScreenProps['navigation']
  children: (profileAccess: ProfileAccessData | undefined) => React.ReactNode
}> = ({ agentId, name, navigation, children }) => {
  const { t } = useTranslation()
  const hcpWords = useHcpCopy()
  const services = useConnectedAgentsServices()
  const { store } = useHcpPorts()
  const actions = useHcpActions()
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  const [read, setRead] = useState<{ records: AgentConnection[]; connections: HcpConnection[] }>()
  const load = useCallback(async () => {
    try {
      const [records, connections] = await Promise.all([services.listConnections(), store.list()])
      if (live.current) setRead({ records, connections })
    } catch {
      // Not read: what was read last stands (nothing at first).
    }
  }, [services, store])
  useEffect(() => {
    void load()
  }, [load])
  useEffect(() => navigation.addListener('focus', () => void load()), [navigation, load])
  const [stopping, setStopping] = useState(false)
  const [line, setLine] = useState<string>()
  const access = read ? profileAccessOf(agentId, read.records, read.connections, services.clock()) : undefined
  const handle = access ? hcpHandle(access.connection) : undefined
  const stop = useCallback(
    async (id: string) => {
      setStopping(true)
      setLine(undefined)
      let result: HcpRevokeAnswer | undefined
      try {
        result = await actions.revoke(id)
      } catch {
        result = undefined
      }
      if (!live.current) return
      setStopping(false)
      // `missing` is closed as a success is, as the HCP Revoke sheet does: the re-read shows what is there.
      if (result && (result.ok || 'missing' in result)) setLine(undefined)
      else if (result && 'message' in result) setLine(hcpWords(result.message.key, result.message.params))
      else setLine(t('ConnectedAgents.FailGeneric'))
      void load()
    },
    [actions, hcpWords, t, load]
  )
  const ask = useCallback(() => {
    if (!handle || stopping) return
    Alert.alert(
      t('ConnectedAgents.StopProfileAccessTitle', { name, ...RAW }),
      t('ConnectedAgents.StopProfileAccessBody'),
      [
        { text: t('Global.Cancel'), style: 'cancel' },
        { text: t('ConnectedAgents.StopProfileAccessStop'), style: 'destructive', onPress: () => void stop(handle) },
      ]
    )
  }, [handle, stopping, t, name, stop])
  const given: ProfileAccessData | undefined =
    access || line
      ? {
          live: access
            ? { until: access.until === undefined ? undefined : formatAgentTime(Date.parse(access.until)) }
            : undefined,
          onStop: ask,
          stopping,
          line,
        }
      : undefined
  return <>{children(given)}</>
}

type Sheet = 'memories' | 'extend' | 'revoke' | 'keepConnected' | undefined

type AgentDetailsScreenProps = StackScreenProps<MyAgentStackParams, Screens.AgentDetails>

const AgentDetailsScreen: React.FC<AgentDetailsScreenProps> = ({ navigation, route }) => {
  const { agentId } = route.params
  // Registered in Messages and Contacts too (opened from the chat there): the tab's own screens go through this.
  const tabNavigation = navigation as unknown as AgentsTabNavigation
  const { t } = useTranslation()
  const { agent, refresh, persona, actNames } = useAgentConnection(agentId)
  const ownerName = useAgentOwnerName(agentId)
  // P1's lines (backlog 3 T3) only with the rooms switch: with it off, no new prop is passed at all.
  const rooms = isAgentRoomsEnabled()
  const actions = useAgentActions()
  const keepConnectedOffered = useKeepConnectedOffered(agentId)
  // "Message" only while the chat service is mounted (fb-C4's AgentChatProvider): never a button to a chat that isn't.
  const chat = useAgentChatService()
  // The agent's own profile access (12-05), only where the VTA serves HCP: elsewhere no HCP hook is called.
  const hcpServed = useHcpLane() === 'hcp'
  const contextIds = useMemo(() => agent?.memories.map((m) => m.id) ?? [], [agent])
  const counted = useMemoryCounts(agentId, contextIds)
  // The names' listing failed (283.7): the view says so, and "Try again" lists them, then reads the agent again.
  const memoryNames = useMemoryNamesFailed()
  const retryMemoryNames = memoryNames.retry
  const retryNames = useCallback(() => {
    void retryMemoryNames().then(() => refresh())
  }, [retryMemoryNames, refresh])
  const [sheet, setSheet] = useState<Sheet>()
  // A revoke confirmed on this visit (F11): shown at once, before the re-read lands.
  // Keyed by the agent (review of #1371): the screen can be reused for another agent, which was not revoked here.
  const [revokedHere, setRevokedHere] = useState<string>()
  const markRevoked = useCallback(() => setRevokedHere(agentId), [agentId])
  // The phone's check did not confirm a "Try again": its line, under that "Try again", until the next press there.
  // It belongs to that one try: it goes when another act starts on this screen (a sheet opens, Restore, Remove) and
  // when the screen comes back into focus from another one.
  const [retryCheck, setRetryCheck] = useState<OwnerCheckFailure>()
  const openSheet = useCallback((next: Sheet) => {
    setRetryCheck(undefined)
    setSheet(next)
  }, [])
  useEffect(() => navigation.addListener('focus', () => setRetryCheck(undefined)), [navigation])
  // "Your memories" is P1 (plan §7.0 and §7.16): offered only with the rooms tier's switch on, read once at mount.
  const [memoriesList] = useState(isAgentRoomsEnabled)
  // Each action's line, kept for this visit: a re-read never brings back the control a line spent.
  const [lines, setLines] = useState<Partial<Record<AgentActionName, AgentActionLine>>>({})
  const note = useCallback(
    (action: AgentActionName) => (line: AgentActionLine) => setLines((held) => ({ ...held, [action]: line })),
    []
  )
  // They are the agent's they were said of: a screen reused for another starts with none.
  const linesOf = useRef(agentId)
  useEffect(() => {
    if (linesOf.current === agentId) return
    linesOf.current = agentId
    setLines({})
  }, [agentId])
  // An act that outlasted its sheet's wait has ended (actWait.ts): its line replaces the still-working one, or, when it
  // went through, the line goes and the control comes back. Either way the agent is read again.
  const settled = useCallback(
    (action: AgentActionName) => (line: AgentActionLine | undefined) => {
      setLines((held) => {
        const { [action]: _spent, ...rest } = held
        return line ? { ...rest, [action]: line } : rest
      })
      void refresh()
    },
    [refresh]
  )

  const counts = useMemo(() => {
    // Undefined while they are counted: the hook answers nothing until it has counted every memory.
    if (contextIds.length > 0 && counted.length === 0) return undefined
    const out: Record<string, MemoryCountData> = {}
    for (const c of counted)
      out[c.contextId] = c.failed
        ? { failed: true }
        : {
            failed: false,
            count: c.count,
            lastChange: c.lastChange ? formatAgentDate(c.lastChange) : undefined,
            rose: c.rose,
          }
    return out
  }, [counted, contextIds])

  // The agent went from this phone while its details were open (an act answered noRecord, "This agent is no longer on
  // this phone.", or Remove): back to the list, once, rather than a blank screen under the line (283.5, Alberto).
  // Kept by the agent: the screen can be reused for another, which has not gone. Only while this screen is the one
  // shown: a goBack from under another screen would close that one instead, so it waits for this one's return.
  const left = useRef<string | undefined>(undefined)
  const leaving = useRef<string | undefined>(undefined)
  const leave = useCallback(() => {
    if (left.current === agentId) return
    if (navigation.isFocused?.() === false) {
      leaving.current = agentId
      return
    }
    left.current = agentId
    navigation.goBack()
  }, [navigation, agentId])
  useEffect(
    () =>
      navigation.addListener('focus', () => {
        if (leaving.current === agentId) leave()
      }),
    [navigation, agentId, leave]
  )
  const shown = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (agent) shown.current = agentId
    else if (shown.current === agentId) leave()
  }, [agent, agentId, leave])

  const close = useCallback(() => {
    setSheet(undefined)
    void refresh()
  }, [refresh])
  const act = useCallback(
    (action: AgentActionName, run: Parameters<typeof lineOfAction>[1]) => {
      setRetryCheck(undefined)
      void lineOfAction(action, run, agent?.name)
        .then((line) => {
          if (line) note(action)(line)
        })
        .finally(() => void refresh())
    },
    [refresh, note, agent?.name]
  )

  // Remove (removals.ts): the same removal whichever screen started it, and only this agent's. One that ends while this
  // screen has gone, or shows another agent, or is under another screen, moves nothing here.
  const { busy } = useRemovals()
  const removing = busy.has(agentId)
  const remove = useCallback(() => {
    setRetryCheck(undefined)
    startRemoval(agentId, agent?.name, () => actions.remove(agentId))
  }, [actions, agentId, agent?.name])
  useEffect(
    () =>
      onRemovalEnded((id, line) => {
        if (id !== agentId) return false
        if (line) note('remove')(line)
        else leave()
        void Promise.resolve(refresh()).catch(() => undefined)
        return true
      }),
    [agentId, leave, note, refresh]
  )

  // "Try again" sends the memories still pending to the VTA's entry for this agent, so the owner confirms on the phone
  // first ({@link askOwnerQuietly}; the prompt's title is {@link retryPendingTitle}). Not confirmed, nothing is sent and the
  // button stays. With nothing pending nothing is asked and nothing is sent. One prompt at a time: a second press
  // while it is up asks nothing more.
  const retrying = useRef(false)
  const pending = agent?.pending
  const agentName = agent?.name ?? ''
  const retryPending = useCallback(() => {
    if (retrying.current || !pending || pending.length === 0) return
    retrying.current = true
    setRetryCheck(undefined)
    void askOwnerQuietly(retryPendingTitle(t, agentName, pending))()
      .then((answer) => {
        setRetryCheck(ownerCheckFailureOf(answer))
        if (answer === true) act('retryPending', actions.retryPending(agentId))
      })
      .finally(() => {
        retrying.current = false
      })
  }, [t, pending, agentName, act, actions, agentId])

  // Not found, or still pairing: nothing to draw (the list does not offer it either).
  if (!agent) return null
  // A revoke confirmed on this visit shows at once (run 1 on 283, F11): the re-read that follows waits on the VTA, and
  // until it lands the details said "Connected" with Revoke still offered. Revoked is final, so it is kept.
  const revoked = revokedHere === agentId || agent.status === 'revoked'
  const row = revoked ? { ...agentRow(agent), status: 'revoked' as const } : agentRow(agent)
  const details = (p1?: AgentDetailsP1, profileAccess?: ProfileAccessData) => (
    <AgentDetailsView
      {...p1}
      profileAccess={profileAccess}
      hostClaim={agent.hostClaim}
      agent={{ ...row, ownerName: ownerName ?? agent.ownerName ?? '' }}
      counts={counts}
      warnAbove={MEMORY_COUNT_WARNING}
      onChangeMemories={() => openSheet('memories')}
      actionLines={lines}
      onRestore={() => act('restore', actions.restore(agentId))}
      onRetryPending={retryPending}
      retryCheck={retryCheck}
      namesFailed={memoryNames.failed}
      onRetryNames={retryNames}
      onExtend={() => openSheet('extend')}
      onRemove={() => removeAsking(t, row, remove)}
      removing={removing}
      // The tab's own Connect, also from the details opened in Messages or Contacts.
      onConnectAgain={() => openInAgentsTab(tabNavigation, Screens.ConnectAgent, { againFrom: agentId })}
      // Not to a revoked agent: it can no longer read or answer (decided here, with F11).
      onMessage={
        chat && !revoked ? () => navigation.navigate(Screens.AgentChat, { agentId, name: agent.name }) : undefined
      }
      onKeepConnected={keepConnectedOffered ? () => openSheet('keepConnected') : undefined}
      onRevoke={() => openSheet('revoke')}
      // "Your memories" (§7.16, P1, the first of its two entrances): every memory, not only this agent's.
      onOpenMemories={memoriesList ? () => openInAgentsTab(tabNavigation, Screens.AgentMemories) : undefined}
    />
  )
  const withRooms = (profileAccess?: ProfileAccessData) =>
    rooms ? (
      <AnswersOthersWiring agentId={agentId} name={agent.name}>
        {(answersOthers) => details({ handle: agent.handle, persona, actNames, answersOthers }, profileAccess)}
      </AnswersOthersWiring>
    ) : (
      details(undefined, profileAccess)
    )
  return (
    <>
      {hcpServed ? (
        <ProfileAccessWiring agentId={agentId} name={agent.name} navigation={navigation}>
          {withRooms}
        </ProfileAccessWiring>
      ) : (
        withRooms()
      )}
      {sheet === 'memories' ? <ChangeMemoriesSheet agent={agent} onChanged={refresh} onClose={close} /> : null}
      {sheet === 'extend' ? (
        <AgentExtendSheet agent={agent} onClose={close} onLine={note('extend')} onSettled={settled('extend')} />
      ) : null}
      {sheet === 'revoke' ? (
        <AgentRevokeSheet
          agentId={agentId}
          name={agent.name}
          hasRooms={agent.hasRooms}
          onClose={close}
          onRevoked={markRevoked}
        />
      ) : null}
      {sheet === 'keepConnected' ? (
        <AgentKeepConnectedSheet
          agentId={agentId}
          name={agent.name}
          onClose={close}
          onLine={note('keepConnected')}
          onSettled={settled('keepConnected')}
        />
      ) : null}
    </>
  )
}

export default AgentDetailsScreen
