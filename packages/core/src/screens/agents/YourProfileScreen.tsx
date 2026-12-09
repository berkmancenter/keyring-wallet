/**
 * "Your profile" (12-05): `YourProfileView` over the HCP hooks. A container only: it reads hooks and passes props.
 *
 * Websites, schools and any other HCP (memory-access) reader are listed here, never among the AI agents: an AI agent is
 * one the person paired. An AI agent that reads by HCP is a reader here too.
 *
 * - "On your profile": the person's notes, listed through the HCP management port (`management.list()`, which reads
 *   every entry not withdrawn); "Add a note" opens the new note screen with no tool named. Read again on each return.
 * - Deleting notes (`useProfileNoteDelete`, `management.withdraw`): a note's "Delete" and "Delete all notes" each open
 *   `ProfileNoteDeleteSheet` first; only its Delete sends anything. A note leaves the list only once its withdraw
 *   answered ok, and the notes are read again after every delete.
 * - "Who can read it": one `MemoryAccessRow` per HCP connection (`useHcpConnections()`). A tap opens its details
 *   (`HcpAgentDetails`), "What it read" opens `HcpWhatItSaw`, Revoke opens `HcpRevokeSheet` over
 *   `useHcpActions().revoke` (it ends that connection's access and nothing else), and an ended row offers Remove.
 *   The readers that can still read come first, then the ended ones (revoked or expired), each in the order read.
 * - The readers are read again on each return, every {@link HCP_LIST_POLL_MS} while the screen is shown, and after
 *   each revoke. While it is shown, each revoked connection's notice is polled (`HcpNoticePoll`), so its line moves from
 *   "Telling…" to "was told at <time>".
 * - **Stored first (283.7).** `useHcpConnections` reconciles before its first read, and a reconcile held up behind the
 *   VTA left the list spinning. Until that read lands, the phone's own records (`store.list()`, no VTA) are drawn; the
 *   reconciled list replaces them when it does. With none to show past the AI agents list's wait
 *   (`LIST_LOAD_WAIT_MS`), they could not be read.
 * - **None is said only of a read that succeeded:** the hook's list is empty also after a read that failed, so "none" is
 *   taken from the phone's own records having been read here.
 * - **An AI agent's own grant is not a reader here.** An HCP connection that a paired agent's signed binding joins to it
 *   (`isJoinedToAgent`, `linked/rows.ts`) is shown on that agent's row and details, so it is left out of this list, its
 *   count and its "none". The agent-connect records are read with the phone's own HCP records, on the same refreshes,
 *   and joined at the rows' own time. Until they are read, or when their read fails, nothing is left out; once an
 *   agent's access has ended its binding no longer counts, and the connection is listed here again.
 *
 * Registered only when `isHcpEnabled()`, which is also when `ConnectedAgentsRoot` mounts the HCP ports, and opened only
 * where the VTA serves HCP (the AI agents' row and My VTA's).
 */
import { useAgent } from '@bifold/react-hooks'
import { useIsFocused } from '@react-navigation/native'
import type { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, Modal } from 'react-native'

import { useConnectedAgentsServices } from '../../modules/connected-agents/ConnectedAgentsProvider'
import { useHoldsAgentCode } from '../../modules/connected-agents/agentCodeHooks'
import MemoryAccessRow from '../../modules/connected-agents/components/MemoryAccessRow'
import ManagementClientCard from '../../modules/connected-agents/components/ManagementClientCard'
import { useHcpActions, useHcpConnections, useHcpPorts } from '../../modules/connected-agents/hcp/hooks'
import { type McCandidate, addCandidates } from '../../modules/connected-agents/hcp/managementClient'
import { useManagementClient } from '../../modules/connected-agents/hcp/useManagementClient'
import HcpRevokeSheet from '../../modules/connected-agents/hcp/screens/HcpRevokeSheet'
import { useHcpCopy } from '../../modules/connected-agents/hcp/screens/useHcpCopy'
import { hcpHandle, hcpStatusKept, hcpStatusLive } from '../../modules/connected-agents/hcp/status'
import type { HcpConnection } from '../../modules/connected-agents/hcp/types'
import { isJoinedToAgent } from '../../modules/connected-agents/linked/rows'
import { useProfileNoteDelete } from '../../modules/connected-agents/profileNoteDelete'
import { belongsToOtherVta } from '../../modules/connected-agents/revoke'
import ProfileNoteDeleteSheet from '../../modules/connected-agents/screens/ProfileNoteDeleteSheet'
import YourProfileView, { type ProfileNote } from '../../modules/connected-agents/screens/YourProfileView'
import type { AgentConnection } from '../../modules/connected-agents/types'
import { vtaAgent } from '../../modules/trust-tasks/module/vtaAgent'
import { MyAgentStackParams, Screens } from '../../types/navigators'

import { formatAgentTime } from './AgentDetailsScreen'
import { useWaitedTooLong } from './AiAgentsScreen'
import HcpNoticePoll from './HcpNoticePoll'

/** How often the readers are read again while the screen is shown (10 s). */
export const HCP_LIST_POLL_MS = 10 * 1000

type YourProfileScreenProps = StackScreenProps<MyAgentStackParams, Screens.YourProfile>

/** True while the component is mounted: an answer that lands after it is gone sets nothing. */
const useLive = () => {
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  return live
}

/**
 * The notes on the profile, through the management port. `notes` is undefined until a read succeeds; `failed` once a
 * read did not (no port, a refusal, an unreachable VTA, or a throw). A read again keeps what is drawn meanwhile.
 */
const useProfileNotes = () => {
  const { management } = useHcpPorts()
  const live = useLive()
  const [notes, setNotes] = useState<ProfileNote[]>()
  const [failed, setFailed] = useState(false)
  const read = useCallback(async () => {
    const result = management ? await management.list().catch(() => undefined) : undefined
    if (!live.current) return
    if (result?.ok) {
      setNotes(result.value.map((e) => ({ id: e.id, text: e.text })))
      setFailed(false)
    } else setFailed(true)
  }, [management, live])
  useEffect(() => {
    void read()
  }, [read])
  // After a delete: the ones the VTA confirmed leave at once, then the list is read again.
  const deleted = useCallback(
    async (ids: string[]) => {
      if (ids.length > 0 && live.current) setNotes((now) => now?.filter((n) => !ids.includes(n.id)))
      await read()
    },
    [read, live]
  )
  return { notes, failed, read, deleted, management }
}

/**
 * The readers (HCP connections): stored first, then reconciled, and how to read them again. With them the agent-connect
 * records (`records`, undefined until a read of them works), for the bindings that join a connection to its agent.
 */
const useProfileReaders = () => {
  const { connections, loading, refresh: refreshReconciled, pull: pullReconciled } = useHcpConnections()
  const { store } = useHcpPorts()
  const services = useConnectedAgentsServices()
  const live = useLive()
  const [stored, setStored] = useState<HcpConnection[]>()
  const [records, setRecords] = useState<AgentConnection[]>()
  const readRecords = useCallback(async () => {
    try {
      const read = await services.listConnections()
      if (live.current) setRecords(read)
    } catch {
      // Not read: the last records read stand (none at first), so a connection is never hidden on a failed read.
    }
  }, [services, live])
  // The phone's own HCP records, and the agent-connect records with them: each refresh reads both.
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
  }, [store, live, readRecords])
  useEffect(() => {
    void readStored()
  }, [readStored])
  // Whether the reconciled read has ended once. The hook's list is empty also after one that failed, so with none there
  // the phone's own records say whether there are any.
  const landed = useRef(false)
  if (!loading) landed.current = true
  const shown: HcpConnection[] | undefined =
    connections.length > 0 ? connections : landed.current || (stored && stored.length > 0) ? stored : undefined
  // A refresh reads the phone's own records again too (a revoke, or one removed, shows at once).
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
  return { shown, records, failed: failed && shown === undefined, refresh, pull, tryAgain }
}

/**
 * The readers to list: each HCP connection but an AI agent's own grant, which its binding joins to that agent at `now`
 * (`isJoinedToAgent`) and which its row and details show. With no records read, none is left out.
 */
const outsideReaders = (
  shown: HcpConnection[] | undefined,
  records: readonly AgentConnection[] | undefined,
  now: number
): HcpConnection[] | undefined =>
  shown === undefined || records === undefined ? shown : shown.filter((c) => !isJoinedToAgent(c, records, now))

/**
 * The readers that can still read first, then those whose access ended (revoked or expired), each group in the order
 * given. Live or ended by the row's own test at `now` (`hcpStatusLive` of `hcpStatusKept`, as `MemoryAccessRow` draws
 * it), so the order and the row's words agree.
 */
const canReadFirst = (readers: HcpConnection[], now: Date): HcpConnection[] => {
  const live = readers.map((c) => hcpStatusLive(hcpStatusKept(c, now)))
  return [...readers.filter((_, i) => live[i]), ...readers.filter((_, i) => !live[i])]
}

const YourProfileScreen: React.FC<YourProfileScreenProps> = ({ navigation }) => {
  const { t } = useTranslation()
  // The keys that answer for the person; asked here too (the AI agents tab asks first), and again on each pull.
  const mc = useManagementClient()
  const { session: mcSession } = useHcpPorts()
  const { agent } = useAgent()
  const mcLive = useLive()
  // The phones that can be added: the agent's full administrators not on the list (read when "Add a phone" opens).
  const [mcCandidates, setMcCandidates] = useState<McCandidate[] | 'failed' | undefined>()
  const mcState = mc.view.phase === 'done' && 'state' in mc.view.result ? mc.view.result.state : undefined
  const openAdd = useCallback(async () => {
    setMcCandidates(undefined)
    const devices = agent ? await vtaAgent.agentDevices(agent).catch(() => undefined) : undefined
    if (!mcLive.current) return
    const phone = mcSession?.getState?.().managerDid
    setMcCandidates(devices ? addCandidates(devices, mcState?.keys ?? [], phone) : 'failed')
  }, [agent, mcSession, mcState, mcLive])
  const hcpWords = useHcpCopy()
  const notes = useProfileNotes()
  const deletes = useProfileNoteDelete(notes.management, notes.deleted)
  // The delete asked about: one note (by id) or every note drawn (their ids, in the order drawn).
  const [asking, setAsking] = useState<{ kind: 'one'; id: string } | { kind: 'all'; ids: string[] } | undefined>()
  const readers = useProfileReaders()
  const { refresh } = readers
  // One time for the join and the rows' own status.
  const now = new Date()
  const own = outsideReaders(readers.shown, readers.records, now.getTime())
  const list = canReadFirst(own ?? [], now)
  // The VTA linked now: a row made through another says so.
  const { vtaDid } = useConnectedAgentsServices()
  const actions = useHcpActions()
  const live = useLive()
  const [revoking, setRevoking] = useState<string | undefined>()
  // Remove, on an ended row: the row shows "Removing…" while it runs, and is drawn again on anything but `ok`.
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
        if (!live.current) return
        setRemoving((now) => {
          const next = new Set(now)
          next.delete(id)
          return next
        })
        // The notice to the reader is still going out: removed only once the person says so.
        if (result && !result.ok && result.code === 'noticePending' && !discardNotice) {
          Alert.alert(hcpWords('RemoveNoticeTitle', { name }), hcpWords('RemoveNoticeBody'), [
            { text: t('Global.Cancel'), style: 'cancel' },
            { text: hcpWords('RemoveAnyway'), style: 'destructive', onPress: () => void run(true) },
          ])
        }
        void refresh()
      }
      void run(false)
    },
    [actions, hcpWords, t, refresh, live]
  )

  // Read again on each return (a connect, a new note or the details may have changed something); the first focus is
  // the mount's own read.
  const focused = useRef(navigation.isFocused?.() ?? false)
  const readNotes = notes.read
  useEffect(
    () =>
      navigation.addListener('focus', () => {
        if (focused.current) {
          void refresh().catch(() => undefined)
          void readNotes()
        }
        focused.current = true
      }),
    [navigation, refresh, readNotes]
  )
  // And the readers again every HCP_LIST_POLL_MS while the screen is shown, so a connection made elsewhere (the
  // reader's side finishing after the phone's approval) appears without a return.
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
  useHoldsAgentCode(open !== undefined || asking !== undefined)
  const closeAsk = useCallback(() => setAsking(undefined), [])
  const confirmAsk = useCallback(() => {
    const now = asking
    setAsking(undefined)
    if (now?.kind === 'one') void deletes.deleteOne(now.id)
    else if (now?.kind === 'all') void deletes.deleteAll(now.ids)
  }, [asking, deletes])
  const drawnNotes = (notes.notes ?? []).filter((n) => Boolean(n.text))
  const partly = deletes.partly
  const pull = useCallback(async () => {
    await Promise.all([readers.pull().catch(() => undefined), readNotes(), mc.refresh().catch(() => undefined)])
  }, [readers, readNotes, mc])

  return (
    <>
      <YourProfileView
        notes={notes.notes}
        notesFailed={notes.failed}
        onNotesTryAgain={() => void readNotes()}
        onAddNote={() => navigation.navigate(Screens.HcpNewMemory)}
        readers={own?.length}
        readersFailed={readers.failed}
        onReadersTryAgain={readers.tryAgain}
        onPull={pull}
        onDeleteNote={(id) => setAsking({ kind: 'one', id })}
        onDeleteAll={() => setAsking({ kind: 'all', ids: drawnNotes.map((n) => n.id) })}
        deleting={deletes.running}
        deleteFailed={deletes.failedOne}
        deleteAllPartly={partly ? { done: partly.count - partly.remaining.length, count: partly.count } : undefined}
        onDeleteAllTryAgain={() => void deletes.retryRest()}
        footer={
          <ManagementClientCard
            result={mc.view.phase === 'done' ? mc.view.result : undefined}
            phoneDid={mcSession?.getState?.().managerDid}
            failure={mc.failure}
            onNamePhone={() => void mc.nameThisPhone()}
            onTryAgain={() => void mc.refresh()}
            busy={mc.busy}
            candidates={mcCandidates}
            onOpenAdd={() => void openAdd()}
            onAdd={(did) => void mc.change('add', did)}
            onRemove={(did, options) => void mc.change('remove', did, options)}
            onMakeMain={(did) => void mc.change('primary', did)}
            onCancelRemoval={(did) => void mc.change('cancelRemoval', did)}
            formatTime={(iso) => formatAgentTime(Date.parse(iso))}
          />
        }
        readerRows={list.map((c) => (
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
        ))}
      />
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
      {asking ? (
        <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={closeAsk}>
          <ProfileNoteDeleteSheet
            what={asking.kind === 'one' ? { kind: 'one' } : { kind: 'all', count: asking.ids.length }}
            onConfirm={confirmAsk}
            onCancel={closeAsk}
          />
        </Modal>
      ) : null}
    </>
  )
}

export default YourProfileScreen
