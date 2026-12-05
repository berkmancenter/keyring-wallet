/**
 * The hooks the HCP screens call (backlog 2, fb-W1), over one set of HCP ports: `ConnectedAgentsRoot` builds them
 * with {@link hcpPorts} only when `isHcpEnabled()`, mounts them with {@link HcpPortsProvider}, and gives the same
 * ports to the services, whose reconcile runs `reconcileHcpApprovals` over them. A test passes fakes.
 *
 * - {@link useHcpConnections}: the HCP connections, after the reconcile (as `useAgentConnections` reconciles first).
 * - {@link useHcpApproveFlow}: scan, match and approve (`./approveFlow.ts`) over `vtaAgent`'s approvals, writing the
 *   approval in flight before the approval and the connection after it (`./store.ts`), and giving back the connection
 *   as stored (`recorded`), for Done's "Connected until" from the grant's own end.
 * - {@link useHcpActions}: Revoke (`./revoke.ts`) and a new memory (`./newMemory.ts`).
 * - {@link useHcpNoticePoll}: after a revoke, whether the client was told (`./revoke.ts`'s `useHcpNotice`).
 * - {@link useHcpWhatItSaw}: "What <name> saw", the audit and summary reads as `./whatItSaw/view.ts`'s view model.
 * - {@link useHcpReadNotes}: the notes behind a read on that screen, fetched only when the person opens the read
 *   (`./whatItSaw/notes.ts`).
 * - {@link useHcpAnswers}: "Answers other people" on the agent's details (`./answersOn/view.ts`, C5).
 * - {@link useHcpKeepConnected}: "Keep it connected" (`./keepConnected.ts`): whether the VTA serves the act, and the act.
 *
 * Every result is the existing function's own: a code or copy key the screens word. Nothing here logs a payload, a
 * response or the match number.
 *
 * @module connected-agents/hcp/hooks
 */
import type { Agent } from '@credo-ts/core'
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'

import { useConnectedAgentsServices } from '../ConnectedAgentsProvider'
import { PairingLockout } from '../lockout'
import type { VtaSession } from '../services'
import { KeyedLockoutStore } from '../store'
import { HcpAnswersStore } from './answersOn/store'
import {
  changeHcpAnswers,
  loadHcpAnswersView,
  type HcpAnswersChange,
  type HcpAnswersTarget,
  type HcpAnswersView,
} from './answersOn/view'
import { hcpOperatorId, vtaAgentApprovalSource, type HcpApprovalSource } from './approvals'
import { createHcpApproveFlow, type HcpApproveFlow, type HcpApproveState } from './approveFlow'
import type { HcpCopyLanguage } from './copy'
import type { HcpGrantIdOutcome } from './grantId'
import {
  hcpKeepConnectedEligible,
  HcpKeepConnectedIntentStore,
  hcpKeepConnectedPort,
  type HcpKeepConnectedResult,
  type HcpKeepConnectedService,
} from './keepConnected'
import { learnHcpConnectionGrant, learnHcpGrantAfterApproval } from './learnConnectionGrant'
import { addHcpMemory, type HcpAddMemoryInput, type HcpAddMemoryResult } from './newMemory'
import { removeHcpConnection } from './grantEnd'
import { revokeHcpGrant, useHcpNotice, type HcpRevokeResult } from './revoke'
import { beginHcpApproval, HcpConnectionStore, type HcpRemoveResult, recordHcpApproval } from './store'
import { type HcpSubjectCache, hcpSubjectStore } from './subject'
import type { HcpApprovalView, HcpConnection, HcpConnectLink } from './types'
import { hcpVtaPort, type HcpVtaPort } from './vtaPort'
import { readHcpAudit } from './whatItSaw/audit'
import { type HcpManagementPort, hcpManagementPort } from './memories/managementPort'
import { createHcpNotesCache, type HcpNoteState, type HcpWhatItSawNotes } from './whatItSaw/notes'
import { readHcpSummary } from './whatItSaw/summary'
import { hcpWhatItSawView, type HcpWhatItSawResult } from './whatItSaw/view'

/** Everything the HCP hooks and the HCP reconcile use, behind one object. */
export interface HcpPorts {
  /** The person's own VTA, as its Management Client (`hcpVtaPort`). */
  port: HcpVtaPort
  /** The HCP connections, approvals in flight and retiring grants (`HcpConnectionStore`). */
  store: HcpConnectionStore
  /** The consent requests the VTA sent (`vtaAgent`'s approvals). */
  source: HcpApprovalSource
  /** The base path's wrong-number lockout, shared with pairing (`../lockout.ts`). */
  lockout: Pick<PairingLockout, 'state' | 'recordWrongNumber'>
  /** The VTA session, for the manager DID a new memory is sent under. */
  session: Pick<VtaSession, 'getState'>
  /** The `subject.id` the VTA answered a create with (`./subject.ts`); {@link hcpPorts} always sets it. */
  subjects?: HcpSubjectCache
  /**
   * What Keyring knows of the "Answers on" directives it set (`./answersOn/store.ts`); {@link hcpPorts} always sets
   * it. Without it, no "Answers on" row is drawn.
   */
  answers?: Pick<HcpAnswersStore, 'read' | 'putIntent' | 'removeIntent' | 'complete' | 'locked'>
  /**
   * "Keep it connected" (`./keepConnected.ts`), one per session, so the VTA's discovery answer is asked once;
   * {@link hcpPorts} always sets it. Without it, the act is never offered.
   */
  keepConnected?: HcpKeepConnectedService
  /**
   * The memories list, edit and delete (`./memories/managementPort.ts`), one per session, so the VTA's discovery answer
   * is asked once; {@link hcpPorts} always sets it.
   */
  management?: HcpManagementPort
  clock: () => Date
  /** The VTA's DID ({@link hcpPorts} always sets it): keys the revoke-notice poll, which every root's ports share. */
  vtaDid?: string
}

/**
 * The HCP ports for the VTA this phone administers: built by `ConnectedAgentsRoot` only when `isHcpEnabled()`. The
 * lockout is the base path's own store (`KeyedLockoutStore`), so a wrong number here counts toward the same lockout.
 */
export function hcpPorts(
  agent: Agent,
  vtaDid: string,
  session: VtaSession,
  clock: () => number = Date.now,
  source: HcpApprovalSource = vtaAgentApprovalSource()
): HcpPorts {
  const port = hcpVtaPort(agent, vtaDid, session)
  const store = new HcpConnectionStore(agent, vtaDid)
  const now = () => new Date(clock())
  return {
    port,
    store,
    source,
    lockout: new PairingLockout(new KeyedLockoutStore(agent), clock),
    session,
    subjects: hcpSubjectStore(agent, vtaDid, now),
    answers: new HcpAnswersStore(agent),
    keepConnected: hcpKeepConnectedPort({ port, store, intents: new HcpKeepConnectedIntentStore(agent), clock: now }),
    management: hcpManagementPort({ port }),
    clock: now,
    vtaDid,
  }
}

const HcpPortsContext = createContext<HcpPorts | undefined>(undefined)

export const HcpPortsProvider: React.FC<{ ports: HcpPorts; children?: React.ReactNode }> = ({ ports, children }) =>
  React.createElement(HcpPortsContext.Provider, { value: ports }, children)

/** The HCP ports; outside an {@link HcpPortsProvider} (HCP off) it throws, so no HCP screen runs without them. */
export function useHcpPorts(): HcpPorts {
  const ports = useContext(HcpPortsContext)
  if (!ports) throw new Error('useHcpPorts must be used inside an HcpPortsProvider (HCP is off)')
  return ports
}

/**
 * How long a refresh of the HCP list waits for the reconcile before it stops waiting (20 s): the stored list is
 * already drawn, so `refresh` settles then. A reconcile that finishes later still redraws the list.
 */
export const HCP_LIST_RECONCILE_WAIT_MS = 20_000

/**
 * The HCP connections, revoked ones included (`./status.ts` words each). Opening the list reads the store and draws it
 * at once, then reconciles (so an approval left in flight is completed or revoked, as `useAgentConnections` does) and
 * reads again for what the reconcile changed. A reconcile that fails or never answers leaves the stored list shown;
 * `refresh` stops waiting for it after {@link HCP_LIST_RECONCILE_WAIT_MS}, and a late answer still redraws.
 * `loading` stays true until the first read after the reconcile, or until the wait ends, so an empty store is not
 * drawn as "no connections" while the reconcile may still add one; stored rows are drawn without waiting for it. A read that is no longer the newest, or that ends after the screen is
 * gone, sets nothing.
 */
export function useHcpConnections(): {
  connections: HcpConnection[]
  loading: boolean
  refresh: () => Promise<void>
  /**
   * The same refresh, resolving once the stored list is drawn (pull to refresh's spinner stops there); the reconcile
   * and its redraw go on as `refresh`'s do.
   */
  pull: () => Promise<void>
} {
  const services = useConnectedAgentsServices()
  const { store, keepConnected } = useHcpPorts()
  const [connections, setConnections] = useState<HcpConnection[]>([])
  const [loading, setLoading] = useState(true)
  const live = useRef(true)
  const seq = useRef(0)
  // After the stored list: the reconcile, waited for up to HCP_LIST_RECONCILE_WAIT_MS, then the list read again.
  const afterStored = useCallback(
    async (current: () => boolean) => {
      const reconciled = (async () => {
        await services.reconcile().catch(() => undefined)
        // A "Keep it connected" the VTA answered but whose record write failed is finished before the list is read.
        await keepConnected?.settle().catch(() => undefined)
      })()
      let timer: ReturnType<typeof setTimeout> | undefined
      const waited = new Promise<'late'>((resolve) => {
        timer = setTimeout(() => resolve('late'), HCP_LIST_RECONCILE_WAIT_MS)
      })
      // A read that fails keeps the list as last drawn.
      const redraw = async () => {
        try {
          const next = await store.list()
          if (current()) setConnections(next)
        } catch {
          // The last drawn list stays.
        }
      }
      try {
        if ((await Promise.race([reconciled.then(() => 'done' as const), waited])) === 'done') await redraw()
        else void reconciled.then(redraw)
      } finally {
        if (timer) clearTimeout(timer)
        if (current()) setLoading(false)
      }
    },
    [services, store, keepConnected]
  )
  const start = useCallback(() => {
    const mine = ++seq.current
    setLoading(true)
    const current = () => live.current && mine === seq.current
    // The stored list first: a read that fails is no list yet, and the reconcile's read below is tried.
    const stored = store
      .list()
      .then((listed) => {
        if (current()) setConnections(listed)
      })
      .catch(() => undefined)
    return { stored, done: stored.then(() => afterStored(current)) }
  }, [store, afterStored])
  const refresh = useCallback(() => start().done, [start])
  // A pull is the person asking for a fresh list: the VTA's grant list is asked too, whatever its 5-minute limit.
  const pull = useCallback(() => {
    services.askListedGrantsNow?.()
    return start().stored
  }, [services, start])
  useEffect(() => {
    live.current = true
    void refresh().catch(() => undefined)
    return () => {
      live.current = false
    }
  }, [refresh])
  return { connections, loading, refresh, pull }
}

/**
 * States in which leaving the screen cancels the flow (`cancel` denies a request found; see the hook). Not `idle`:
 * nothing has started, and React's development double mount would otherwise end the flow before it starts.
 */
const CANCEL_ON_LEAVE = new Set<HcpApproveState['state']>(['waiting', 'numberEntry', 'approve'])

/**
 * The HCP approve flow (step 7.27 track C, part 2), one per mounted screen: `start` with the name the person gave and
 * the scanned link (`readHcpConnectLink`), then `typeNumber`, then `approve` (its `decide` runs the phone's owner
 * check). `state` follows the flow.
 *
 * Approve writes the approval in flight first (`beginHcpApproval`) and the connection after (`recordHcpApproval`):
 * "approved but not recorded" is completed by the reconcile (`reconcileHcpApprovals`, in `services.reconcile`).
 *
 * `recorded` is the connection the approval wrote, as the store holds it: read once the connection is written, and
 * again once the one try to learn its grant right after (`learnHcpGrantAfterApproval`) has ended, so Done can show the
 * grant's own end (`grantExpiresAt`) when that try found it. Nothing polls for it; undefined until the first read lands.
 *
 * **Decided here:** leaving the screen before Approve is pressed is a Cancel: the flow's subscription and timers end,
 * and a request already found is denied, as Cancel denies it. Once Approve is pressed it is left to finish.
 */
export function useHcpApproveFlow(): {
  state: HcpApproveState
  /** The connection this flow's approval wrote, as last read from the store; undefined until it is read. */
  recorded?: HcpConnection
  start: (input: { name: string; link: HcpConnectLink; site?: boolean }) => Promise<HcpApproveState>
  typeNumber: (digits: string) => Promise<HcpApproveState>
  approve: () => Promise<HcpApproveState>
  cancel: () => Promise<HcpApproveState>
} {
  const ports = useHcpPorts()
  const [recorded, setRecorded] = useState<HcpConnection | undefined>(undefined)
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  const [flow] = useState<HcpApproveFlow>(() => {
    // The connection the approval of `view` wrote (its client and thread), read from the store; a failed read sets nothing.
    const readRecorded = async (view: HcpApprovalView) => {
      try {
        const mine = (await ports.store.list()).find((c) => c.id === view.clientVid && c.threadId === view.threadId)
        if (mine && live.current) setRecorded(mine)
      } catch {
        // Done shows no time until a read lands.
      }
    }
    return createHcpApproveFlow({
      source: ports.source,
      lockout: ports.lockout,
      clock: ports.clock,
      beforeApprove: beginHcpApproval(ports.store),
      onApproved: async (view, approvedAt) => {
        await recordHcpApproval(ports.store)(view, approvedAt)
        void readRecorded(view)
        // The grant is usually not issued yet; whatever comes of this never fails the approval (it never rejects). Read
        // again once it has ended, for the grant's own end if it was learnt.
        void learnHcpGrantAfterApproval({ port: ports.port, store: ports.store }, view.clientVid).then(() =>
          readRecorded(view)
        )
      },
      threadInUse: (threadId) => ports.store.hasThread(threadId),
      threadApproved: (threadId) => ports.store.threadApproved(threadId),
    })
  })
  useEffect(
    () => () => {
      if (CANCEL_ON_LEAVE.has(flow.state().state)) void flow.cancel().catch(() => undefined)
    },
    [flow]
  )
  const state = useSyncExternalStore(flow.subscribe, flow.state)
  return useMemo(
    () => ({
      state,
      ...(recorded ? { recorded } : {}),
      start: (input) => flow.start(input),
      typeNumber: (digits) => flow.typeNumber(digits),
      approve: () => flow.approve(),
      cancel: () => flow.cancel(),
    }),
    [flow, state, recorded]
  )
}

/**
 * The HCP actions: `revoke` an HCP connection's grant by its record id (sent once; a refusal or an unreachable VTA
 * leaves the record unchanged), and `newMemory` (its subject the one the VTA answered, `./subject.ts`). Each answers the function's
 * own result; the screen refreshes its own listing after.
 */
export function useHcpActions(): {
  revoke: (id: string) => Promise<HcpRevokeResult>
  /**
   * Remove an ended connection by its handle (`HcpConnectionStore.removeEnded`). The screen hides the row first, shows
   * "Removing…" while this runs, and draws the row again on anything but `ok`; `discardNotice` only after the person
   * confirmed.
   */
  remove: (
    handle: string,
    options?: { discardNotice?: boolean }
  ) => Promise<HcpRemoveResult | { ok: false; code: 'otherVta' }>
  newMemory: (input: HcpAddMemoryInput) => Promise<HcpAddMemoryResult>
} {
  const { port, store, session, subjects, clock, management, vtaDid } = useHcpPorts()
  return useMemo(
    () => ({
      revoke: (id: string) => revokeHcpGrant({ port, store, clock, vtaDid }, id),
      remove: (handle: string, options?: { discardNotice?: boolean }) =>
        removeHcpConnection({ store, management, clock, vtaDid }, handle, options),
      newMemory: (input: HcpAddMemoryInput) => addHcpMemory({ port, session, subjects }, input),
    }),
    [port, store, session, subjects, clock, management, vtaDid]
  )
}

/**
 * "Keep it connected" on the HCP screens: one port with two functions (`./keepConnected.ts`).
 * - `supported`: whether this VTA serves H1's persistence act, from its discovery listing, asked once per session.
 *   False while the answer is pending, when the ask failed, and when the act is absent: then draw no button at all.
 * - `offered(c)`: `supported` and the record's own conditions (temporary, not revoked, not expired, grant id known):
 *   draw the secondary button on Done and the row on the details only while this is true.
 * - `keep(id, confirm)`: the act, from the sheet after its text was shown; `confirm` is the owner check, asked first.
 *   `{ ok: true }`: the row reads "Connected" (`hcpStatusKept` in `./status.ts`). `notConfirmed`: nothing was sent,
 *   draw nothing. Any other failure carries a base-path code, worded as step 7.28's `KeepConnected*` lines.
 */
export function useHcpKeepConnected(): {
  supported: boolean
  offered: (c: HcpConnection) => boolean
  keep: (id: string, confirm: () => Promise<boolean>) => Promise<HcpKeepConnectedResult>
} {
  const { keepConnected, clock } = useHcpPorts()
  const [supported, setSupported] = useState(false)
  useEffect(() => {
    let live = true
    keepConnected?.supported().then(
      (yes) => {
        if (live) setSupported(yes)
      },
      () => undefined
    )
    return () => {
      live = false
    }
  }, [keepConnected])
  return useMemo(
    () => ({
      supported,
      offered: (c: HcpConnection) => supported && hcpKeepConnectedEligible(c, clock()),
      keep: (id: string, confirm: () => Promise<boolean>): Promise<HcpKeepConnectedResult> =>
        keepConnected ? keepConnected.keepConnected(id, confirm) : Promise.resolve({ ok: false, code: 'notOffered' }),
    }),
    [supported, keepConnected, clock]
  )
}

/**
 * The notice of HCP connection `id` after a revoke, polled on `./revoke.ts`'s schedule while mounted (`useHcpNotice`
 * over this phone's ports): "Telling…" until the VTA's audit log says the client was told, or the notice otherwise
 * settles. Returns the record as last read; it polls nothing for a record that is not revoked or already settled.
 */
export function useHcpNoticePoll(id: string): HcpConnection | undefined {
  const { port, store, clock, vtaDid, management } = useHcpPorts()
  return useHcpNotice({ port, store, clock, scope: vtaDid, vtaDid, management }, id)
}

/**
 * "What <name> saw" for HCP connection `id` (the client's VID): the audit read and the summary read for the client,
 * side by side, as `hcpWhatItSawView`. Only events under the connection's own grant give rows (trust-tasks #1408 reads
 * the notice per grant). A clean approval records no grant (VTI hcp.md §5.1), so a record with none learns it first
 * (`./learnConnectionGrant.ts`, a read-only audit read) and keeps it before it is used. While the grant is unknown
 * (not issued yet, ambiguous, a failed read, or a record that cannot be read) the view shows neither rows nor the
 * summary line, only that it cannot tell yet: the summary read is not by grant, so it would contradict an empty list.
 */
export async function loadHcpWhatItSaw(
  deps: Pick<HcpPorts, 'port' | 'store' | 'clock'>,
  id: string,
  name: string
): Promise<HcpWhatItSawResult> {
  const connection = await deps.store.get(id).catch(() => undefined)
  // `id` is the connection's handle (its own key when it is a second grant of the client): the client is its `id`.
  const client = connection?.id ?? id
  const [learnt, audit, summary] = await Promise.all([
    connection && !connection.grantId
      ? learnHcpConnectionGrant(deps, connection).catch((): HcpGrantIdOutcome => ({ ok: true, notIssued: true }))
      : undefined,
    readHcpAudit(deps.port, { client }),
    readHcpSummary(deps.port, client),
  ])
  const grantId = connection?.grantId ?? (learnt && learnt.ok && 'grantId' in learnt ? learnt.grantId : undefined)
  return hcpWhatItSawView({ name, grantIds: grantId ? [grantId] : [] }, audit, summary, deps.clock())
}

/**
 * {@link loadHcpWhatItSaw} over this phone's ports, read once when mounted: `view` is undefined while it reads, and
 * `retry` reads again (the view offers it only when the VTA could not be reached).
 */
export function useHcpWhatItSaw(id: string, name: string): { view?: HcpWhatItSawResult; retry: () => void } {
  const { port, store, clock } = useHcpPorts()
  const [view, setView] = useState<HcpWhatItSawResult | undefined>()
  const [round, setRound] = useState(0)
  useEffect(() => {
    let live = true
    setView(undefined)
    loadHcpWhatItSaw({ port, store, clock }, id, name).then(
      (v) => live && setView(v),
      // The reads answer failures as values; a throw is an unreachable VTA, so "Try again" is offered.
      () =>
        live &&
        setView(
          hcpWhatItSawView(
            { name, grantIds: [] },
            { events: [], cut: false, failure: { ok: false, unreachable: true } },
            { ok: true, value: undefined },
            clock()
          )
        )
    )
    return () => {
      live = false
    }
  }, [port, store, clock, id, name, round])
  const retry = useCallback(() => setRound((r) => r + 1), [])
  return { view, retry }
}

const NO_NOTES: ReadonlyMap<string, HcpNoteState> = new Map()
const noSubscription = () => () => undefined

/**
 * The notes behind the reads of "What <name> saw" (`./whatItSaw/notes.ts`), over this phone's management port: one
 * cache per screen, so a note is fetched once while the screen is open and never again on a redraw, and dropped with
 * the screen. Nothing is fetched until the view asks, which it does only when the person opens a read. Undefined
 * without a management port: then no read opens.
 */
export function useHcpReadNotes(): HcpWhatItSawNotes | undefined {
  const { management } = useHcpPorts()
  const cache = useMemo(() => (management ? createHcpNotesCache(management) : undefined), [management])
  const subscribe = useMemo(() => (cache ? cache.subscribe : noSubscription), [cache])
  const snapshot = useMemo(() => (cache ? cache.snapshot : () => NO_NOTES), [cache])
  const states = useSyncExternalStore(subscribe, snapshot)
  return useMemo(() => (cache ? { states, load: cache.load, retry: cache.retry } : undefined), [cache, states])
}

/**
 * The "Answers on" target for an HCP connection: its id, its name and its grant's Client Operator id
 * (`hcpOperatorId`). None for a connection whose operator gave only a name, or none at all (an older record): the
 * directive applies to an operator, so without one there is no switch.
 */
export function hcpAnswersTarget(
  connection: Pick<HcpConnection, 'id' | 'name' | 'operator'> | undefined
): HcpAnswersTarget | undefined {
  const operatorId = connection ? hcpOperatorId(connection.operator) : undefined
  return connection && operatorId ? { connectionId: connection.id, name: connection.name, operatorId } : undefined
}

/**
 * "Answers other people" for one HCP connection (step 7.29, C5), over this phone's ports: `view` is
 * `loadHcpAnswersView`'s, read when mounted and again when the target changes, and `change` is `changeHcpAnswers`
 * bound to the target and `language`. `view` stays undefined (no row) while it reads, with no target, without an
 * answers store in the ports, or when the store cannot be read. `reload` reads again (the details screen calls it on
 * each return), so a failed read does not hide the row for good; it keeps the view it has while it reads.
 */
export function useHcpAnswers(
  target: HcpAnswersTarget | undefined,
  language: HcpCopyLanguage
): { view?: HcpAnswersView; change: (turn: 'on' | 'off') => Promise<HcpAnswersChange>; reload: () => void } {
  const { port, answers, clock } = useHcpPorts()
  const [view, setView] = useState<HcpAnswersView | undefined>()
  const [round, setRound] = useState(0)
  const connectionId = target?.connectionId
  const name = target?.name
  const operatorId = target?.operatorId
  // A new target drops the old target's view; a reload of the same target does not.
  useEffect(() => setView(undefined), [answers, connectionId, name, operatorId])
  useEffect(() => {
    let live = true
    if (!answers || connectionId === undefined || name === undefined || operatorId === undefined) return
    loadHcpAnswersView(answers, { connectionId, name, operatorId }).then(
      (v) => live && setView(v),
      () => undefined
    )
    return () => {
      live = false
    }
  }, [answers, connectionId, name, operatorId, round])
  const reload = useCallback(() => setRound((r) => r + 1), [])
  const change = useCallback(
    async (turn: 'on' | 'off'): Promise<HcpAnswersChange> => {
      if (!answers || connectionId === undefined || name === undefined || operatorId === undefined)
        return { ok: false, off: true }
      return changeHcpAnswers(
        { port, store: answers, clock },
        { connectionId, name, operatorId, on: turn === 'on', language }
      )
    },
    [port, answers, clock, connectionId, name, operatorId, language]
  )
  return { view, change, reload }
}
