/**
 * The hooks the agent-connect screens call (the seam agreed with the UI/UX lane, 2026-11-26), over one services
 * object: production builds it from the owner's VTA session (`services.ts`), and a test passes fakes. Nothing here
 * holds copy; every state is a code the screens word.
 *
 * @module connected-agents/ConnectedAgentsProvider
 */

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

import type { VtaMemoryItem } from '../trust-tasks/module/VtaClient'
import type { ActionResult } from './actions'
import { isAgentRoomsEnabled } from './agentRoomsFlag'
import { answersOthersOffered, type AnswersOthersResult } from './answersOthers'
import { type SettingsLocale, settingsLocaleOf } from './chat/settingsLocale'
import type { GiveInput, GiveOutcome } from './credentials/give'
import type { GivenCredential, GiveIntent } from './credentials/givenStore'
import type { RoomAgentsPort } from './rooms/addToRoom'
import type { BoundControl } from './services'
import type { DeleteMemoryResult, DeletePreview } from './deleteMemory'
import type { KeepConnectedResult } from './keepConnected'
import type { ConnectGuard, ListedMemory, MemoryCount } from './memories'
import { countNotice } from './memories'
import {
  boundToAnAgent,
  type MemoryItemDeleteResult,
  type MemoryItemSaveResult,
  type MemoryItemsResult,
  type MemoryItemView,
} from './memoryItems'
import { displayMemoryNames } from './memoryName'
import type { AgentConnectChoice, NumberEntry, PairingLink, PairingState } from './pairing'
import { personaInText } from './personaNames'
import type { RevokeDeps } from './revoke'
import type { LinkedRevokeAnswer } from './linked/revoke'
import { agentContacts, viewOf, type Reachability } from './status'
import type { AgentConnection, AgentView, CreateMemoryResult, PickerMemory } from './types'
import { usePersonaNames } from './usePersonaNames'

/** The driver as the hooks use it (`AgentConnectDriver`). */
export interface PairingDriver {
  readonly state: PairingState
  start(choice: AgentConnectChoice): Promise<PairingState>
  scan(link: PairingLink): Promise<PairingState>
  enterNumber(digits: string): Promise<NumberEntry>
  approve(): Promise<PairingState>
  cancel(): Promise<PairingState>
  poll(): Promise<PairingState>
  settled(): Promise<unknown>
  /** The screen is going away: a pairing still waiting for its agent is left to the reconcile. */
  release?(): void
}

/** Everything the hooks read and do, behind one interface. */
export interface ConnectedAgentsServices {
  clock: () => number
  /** The VTA these services ask (the one linked now). */
  vtaDid?: string
  /**
   * Says, where the app keeps its log, why the agents list drew nothing (283.7: a spinner, and not one line in the log).
   * Set by `ConnectedAgentsRoot` from the wallet agent's logger. Never given ids or DIDs.
   */
  log?: (line: string) => void
  listConnections(): Promise<AgentConnection[]>
  /** The memory names by context id, for views (a context id is never shown as a name). */
  memoryNames(): Promise<Record<string, string>>
  pickerMemories(): Promise<PickerMemory[]>
  /**
   * What "Your memories" lists (§3.19, step 7.31 part 1): every memory, an unnamed one too, never named by its id.
   * Services built without it (test fakes) list the picker's memories instead (`useListedMemories`).
   */
  listedMemories?(): Promise<ListedMemory[]>
  createMemory(name: string): Promise<CreateMemoryResult>
  countMemory(contextId: string): Promise<MemoryCount>
  /**
   * One memory's items, read only (§3.19, step 7.31 part 2): every page, deleted items, `archive/` and `credential/`
   * keys left out, newest first (`memoryItems.ts`). Services built without it (test fakes) answer a failed read.
   */
  listMemoryItems?(contextId: string): Promise<MemoryItemsResult>
  /**
   * Step 7.31 part 3: a fresh key for "Add a memory" (`user/note-` and 10 random base32 characters, `newNoteKey`), the
   * put that "Add a memory" and Edit send (`saveMemoryItem`: `expectedVersion` 0 for a new item, the version read for
   * an edit) and the delete of one item (`deleteMemoryItem`). Services built without them (test fakes) offer none of
   * the three actions.
   */
  newMemoryNoteKey?(): string
  saveMemoryItem?(item: {
    contextId: string
    key: string
    text: string
    expectedVersion: number
  }): Promise<MemoryItemSaveResult>
  deleteMemoryItem?(item: { contextId: string; key: string }): Promise<MemoryItemDeleteResult>
  /** The count stored at the last opening, and storing this one. */
  lastCount(agentId: string, contextId: string): Promise<number | undefined>
  saveCount(agentId: string, contextId: string, count: number): Promise<void>
  connectGuard(): Promise<ConnectGuard>
  personas(): Promise<{ did: string; name: string }[]>
  /**
   * Asked where the VDC policy is asked (§3.4): records still pairing get their grant or become Not finished, a revoke
   * left unconfirmed runs again, each agent's entry is read once, and grants close to their end are re-issued. With
   * the HCP ports, HCP approvals left in flight are completed or revoked too. One asked while another runs joins it.
   */
  reconcile(): Promise<void>
  /**
   * With the HCP ports: the next reconcile asks the VTA for its grant list (`hcp/listedGrants.ts`) even inside its
   * 5-minute limit. A pull to refresh of the HCP list calls this before it reconciles.
   */
  askListedGrantsNow?(): void
  /** The contexts the agent's entry held at the last reconcile, for drift; undefined when nothing was proved. */
  entryContexts?(agentId: string): readonly string[] | undefined
  /** Step 7.16's confirmation: the memory's count and the agents bound to it. Sends no delete. */
  previewDelete(memoryId: string): Promise<DeletePreview>
  /** Step 7.16's delete, only after the owner confirmed the preview. */
  deleteMemory(memoryId: string, confirmed: true): Promise<DeleteMemoryResult>
  /**
   * Whether "Keep it connected" is offered for this agent (only for an `active` temporary agent that has not expired, now that `KEEP_CONNECTED_MEASURED` is true). The act
   * itself is `actions.keepConnected`, the one path (fb-W1), so the two cannot drift apart.
   */
  keepConnectedOffered(agentId: string): Promise<boolean>
  driver(onState: (state: PairingState) => void): Promise<PairingDriver>
  /** Step 7.7's actions on one agent (`connected-agents/actions.ts`); Remove revokes a listed entry (step 7.10). */
  actions: AgentActionsPort
  /**
   * Step 7.10's revoke, for the routed container's own `revokeAgentConnection(deps, id)` (`useRevokeDeps`): the
   * connection store and the VTA's revoke calls, the same ones the reconcile runs a `revoking` record again with.
   */
  revokeDeps: RevokeDeps<AgentConnection>
  reachability?: (agentId: string) => Reachability
  /** P1's rooms (backlog 3, fb-P1c): the add and what the room hooks read. Absent in services built without them. */
  rooms?: RoomAgentsPort
  /**
   * Give the services the chat's control (`ConnectedAgentsRoot`, once the chat is built): the room add sends its offer
   * and grant through it, and the reconcile settles room adds with it. Answers the unbind.
   */
  bindControl?(control: BoundControl): () => void
  /** fb-P1e: whether an "Answers other people" change is stored and not yet taken by the carrier. */
  settingsPending?(agentId: string): Promise<boolean>
  /** fb-P1e: the app's language changed: the settings go again, with the same `answersOthers`, in this locale. */
  setSettingsLocale?(locale: SettingsLocale): Promise<void>
  /**
   * Step 7.23's give and what its hooks read (the brief's K23-c to K23-e, `credentials/hooks.ts`). Absent in services
   * built without it (tests, the HCP lane's fakes), and then every credential hook answers empty.
   */
  credentials?: CredentialsPort
}

/** A credential the phone filed in the VTA's vault (`vtiCardVault.ts`), as the phone keeps its own copy. */
export type VaultCard = {
  /** The credential's own `id`, the vault's key for it. */
  id: string
  /** The DID the credential was issued to, as the phone recorded it. */
  subjectDid: string
  /** The phone's copy, verbatim. */
  credential: Record<string, unknown>
}

/** Step 7.23's port (the 7.23 brief, "The seam"): the give, and the reads its hooks make. */
export interface CredentialsPort {
  /** The give (K23-c). With the P1 switch off it sends nothing and answers `notActive`. */
  give(input: GiveInput): Promise<GiveOutcome>
  /** The gives left in flight (no answer, or a consent hold), for the view to offer again. */
  pendingGives(): Promise<GiveIntent[]>
  /** The cards this phone filed in the VTA's vault, from its own records: never a network call. */
  vaultCards(): Promise<VaultCard[]>
  /** One vault credential's `vault/credentials/get/0.2` answer: the Give screen's one read. */
  vaultCredential(credentialId: string): Promise<unknown>
  /** The local records of the credentials given (`givenStore.ts`): no claim value. */
  given(): Promise<GivenCredential[]>
  /** One item of an agent's memory (`vta/memory/get`, K23-a's pinned version); undefined when there is none. */
  memoryItem(item: { contextId: string; key: string }): Promise<VtaMemoryItem | undefined>
}

/** The actions the agent list and the details call (`AgentActions`), by the agent's record id. */
export interface AgentActionsPort {
  widen(agentId: string, memoryId: string): Promise<ActionResult>
  narrow(agentId: string, memoryId: string): Promise<ActionResult>
  restore(agentId: string): Promise<ActionResult>
  retryPending(agentId: string): Promise<ActionResult>
  extend(agentId: string): Promise<ActionResult>
  remove(agentId: string): Promise<ActionResult>
  /**
   * Step 7.28's "Keep it connected" (`connected-agents/keepConnected.ts`), the one path for the act: called only after
   * `useKeepConnectedOffered(agentId)` said true. It refuses an agent it is not offered for (`notOffered`).
   */
  keepConnected(agentId: string): Promise<KeepConnectedResult>
  /**
   * fb-P1e's "Answers other people" (`connected-agents/answersOthers.ts`): the record first, then the settings through
   * the control's intent. Optional, so services built without it (tests, the HCP lane's fakes) still type.
   */
  setAnswersOthers?(agentId: string, on: boolean): Promise<AnswersOthersResult>
  /**
   * Q11's combined Revoke for an agent linked both ways (`connected-agents/linked/revoke.ts`): the grant, then the
   * entry, each half answered as where it stands. A half that already ended is not sent again, so it is also "Try
   * again". Optional, so services built without it (tests, fakes) still type.
   */
  revokeLinked?(agentId: string): Promise<LinkedRevokeAnswer>
}

const ServicesContext = createContext<ConnectedAgentsServices | undefined>(undefined)

export const ConnectedAgentsProvider: React.FC<{ services: ConnectedAgentsServices; children?: React.ReactNode }> = ({
  services,
  children,
}) => <ServicesContext.Provider value={services}>{children}</ServicesContext.Provider>

/**
 * The services, or undefined outside a provider: for hooks on screens that may sit outside `ConnectedAgentsRoot` (the
 * rooms screens, backlog 3), which then answer empty.
 */
export function useOptionalConnectedAgentsServices(): ConnectedAgentsServices | undefined {
  return useContext(ServicesContext)
}

export function useConnectedAgentsServices(): ConnectedAgentsServices {
  const services = useContext(ServicesContext)
  if (!services) throw new Error('useConnectedAgentsServices must be used inside a ConnectedAgentsProvider')
  return services
}

/** How often a pairing waiting for the agent's registration and rotation re-lists its entry (#1060 finding 11). */
export const ENROLMENT_POLL_MS = 15_000

/** A `useLoaded` load's answer for "keep what is shown": the newest read changes nothing (a read that could not run). */
export const KEEP_LOADED: unique symbol = Symbol('keepLoaded')

/**
 * Run `load` on mount and on `refresh`; the last answer wins, and an unmounted hook sets nothing. A load that answers
 * `KEEP_LOADED` leaves the value as it is, so a caller never keeps a second copy of what is shown to fall back on.
 * Exported for the HCP hooks (`hcp/hooks.ts`), not for screens.
 */
export function useLoaded<T>(
  load: () => Promise<T | typeof KEEP_LOADED>,
  initial: T
): { value: T; loading: boolean; refresh: () => Promise<void> } {
  const [value, setValue] = useState<T>(initial)
  const [loading, setLoading] = useState(true)
  const live = useRef(true)
  const seq = useRef(0)
  const refresh = useCallback(async () => {
    const mine = ++seq.current
    setLoading(true)
    try {
      const next = await load()
      if (live.current && mine === seq.current && next !== KEEP_LOADED) setValue(next)
    } finally {
      if (live.current && mine === seq.current) setLoading(false)
    }
  }, [load])
  useEffect(() => {
    live.current = true
    void refresh()
    return () => {
      live.current = false
    }
  }, [refresh])
  return { value, loading, refresh }
}

/**
 * The memories' names, one listing at a time per services: an ask while one runs joins it (run 1 on 283, M2: the
 * list and the details each asked their own, behind the same reconcile). Exported for the tests.
 *
 * `mayReuse`: whether the last answer will do in place of a new listing (IN-1275: each listing holds up the agent's
 * other calls, and opening the list asked twice). Left out, it never does. A memory made or deleted on this phone
 * (`endNamesReuse`) ends what may be reused.
 */
export function sharedMemoryNames(
  services: ConnectedAgentsServices,
  mayReuse?: (last: NamesAsk) => boolean
): Promise<Record<string, string>> {
  const running = namesInFlight.get(services)
  if (running) return running
  const answered = reusableNames.get(services)
  if (answered && mayReuse?.(answered.ask)) return Promise.resolve(answered.names)
  const ask: NamesAsk = { n: namesAsked(services) + 1, at: services.clock() }
  namesAsks.set(services, ask.n)
  const next = services
    .memoryNames()
    .then(
      (listed) => {
        // Drawn as the person reads them: a name stored with i18next's escaping in it reads as typed (memoryName.ts).
        const names = displayMemoryNames(listed)
        // Nothing of a listing ended meanwhile (a memory made or deleted) is kept: it may be from before that, and it
        // can land after a newer one.
        if (namesInFlight.get(services) === next) {
          lastNames.set(services, names)
          reusableNames.set(services, { ask, names })
          setNamesFailed(services, false)
        }
        return names
      },
      (error: unknown) => {
        if (namesInFlight.get(services) === next) setNamesFailed(services, true)
        throw error
      }
    )
    .finally(() => {
      if (namesInFlight.get(services) === next) namesInFlight.delete(services)
    })
  namesInFlight.set(services, next)
  return next
}
/** A names listing: which one it was for these services, and when it was asked. */
export interface NamesAsk {
  n: number
  at: number
}
/** How long the list may reuse the names, while none of its rows names a memory. */
export const MEMORY_NAMES_REUSE_MS = 60_000
const namesAsks = new WeakMap<ConnectedAgentsServices, number>()
const namesAsked = (services: ConnectedAgentsServices): number => namesAsks.get(services) ?? 0
const reusableNames = new WeakMap<ConnectedAgentsServices, { ask: NamesAsk; names: Record<string, string> }>()
/** A memory was made or deleted: the last names, and those of a listing still running, are never reused. */
function endNamesReuse(services: ConnectedAgentsServices): void {
  reusableNames.delete(services)
  namesInFlight.delete(services)
}
/**
 * Which names a screen may reuse.
 * - The list: one asked for within {@link MEMORY_NAMES_REUSE_MS}, and since its last refresh. A clock set back makes none
 *   recent. With a row that names a memory ("Lost access to …"), as the details.
 * - The details, which name memories in what they ask the person: only one asked for since they opened or were last
 *   refreshed.
 */
interface NamesReuse {
  services: ConnectedAgentsServices
  /** The rule for this screen; `namesMemory`: whether a row it draws names a memory. */
  rule: (namesMemory: boolean) => (ask: NamesAsk) => boolean
  refreshed: () => void
}
function useNamesReuse(services: ConnectedAgentsServices, namesFor: 'list' | 'details'): NamesReuse {
  const held = useRef<NamesReuse | undefined>(undefined)
  if (held.current?.services !== services) {
    const opened = namesAsked(services)
    let refreshedAt: number | undefined
    const sinceOpened = ({ n }: NamesAsk) => n > (refreshedAt ?? opened)
    const recent = ({ n, at }: NamesAsk) => {
      const age = services.clock() - at
      return n > (refreshedAt ?? 0) && age >= 0 && age < MEMORY_NAMES_REUSE_MS
    }
    held.current = {
      services,
      rule: (namesMemory) => (namesFor === 'list' && !namesMemory ? recent : sinceOpened),
      refreshed: () => {
        refreshedAt = namesAsked(services)
      },
    }
  }
  return held.current
}
const namesInFlight = new WeakMap<ConnectedAgentsServices, Promise<Record<string, string>>>()
/** The names the last listing that succeeded gave, per services: what the stored draw names memories with. */
const lastNames = new WeakMap<ConnectedAgentsServices, Record<string, string>>()
/** Whether the newest names listing that ended, per services, failed: set by a failure, cleared by an answer. */
const namesFailed = new WeakMap<ConnectedAgentsServices, boolean>()
const namesFailedListeners = new Set<() => void>()
function setNamesFailed(services: ConnectedAgentsServices, failed: boolean): void {
  if ((namesFailed.get(services) ?? false) === failed) return
  namesFailed.set(services, failed)
  for (const listener of namesFailedListeners) listener()
}
const subscribeNamesFailed = (listener: () => void) => {
  namesFailedListeners.add(listener)
  return () => {
    namesFailedListeners.delete(listener)
  }
}

/**
 * Whether the memories' names could not be listed (283.7: the details drew "Can use memory ." and blank memory rows
 * for good when the listing failed, since the failure was dropped). `failed` is the newest listing that ended; while
 * one runs it keeps the last answer. `retry` lists the names again; the caller reads its views again after it.
 */
export function useMemoryNamesFailed(): { failed: boolean; retry: () => Promise<void> } {
  const services = useConnectedAgentsServices()
  const failed = useSyncExternalStore(subscribeNamesFailed, () => namesFailed.get(services) ?? false)
  const retry = useCallback(async () => {
    await sharedMemoryNames(services).catch(() => undefined)
  }, [services])
  return { failed, retry }
}

/** The agents list's log lines (`services.log`): what went wrong, with no ids and no DIDs. */
export const LIST_LOG_PREFIX = '[ConnectedAgents:List]'

/** Nothing read yet: until a read succeeds, the list is unread, never an empty one. */
const NOT_READ: { agents: AgentView[]; read: boolean } = { agents: [], read: false }

/**
 * The owner's agents as views, for "AI agents" and the details. Opening it is one of the points where the VDC policy
 * is asked (§3.4), so it reconciles first.
 *
 * `read` is true once a read has succeeded. A read that throws answers `KEEP_LOADED`: as the newest read it leaves
 * the value as it is, and `useLoaded`'s newest-read-wins rule decides the rest, so no second copy of the state can go
 * stale. A first read that fails stays `read: false`, the list never says "No agents connected yet." of agents it could
 * not read, and a failure never brings back a list from before a newer read (a Remove or a Revoke since).
 *
 * **Stored first (run 1 on 283, M2).** At mount the agents stored on the phone are drawn at once, before any VTA read:
 * the reconcile's, and the memories' names (a contexts listing in the same one-at-a-time queue), which took seconds
 * there and kept screens blank. The stored rows carry the names the last listing gave, if any, and are drawn again
 * when a listing lands. The reconciled read replaces them as soon as it lands, and from then on only reconciled reads
 * are shown. A stored read that finds no agent draws nothing: an empty list waits for the reconciled read, so "No
 * agents connected yet." is only ever said of one.
 *
 * `loading` keeps its meaning (a read is running), except while the stored rows are what is shown: they are drawn, so
 * the list is not loading. An empty list that is being read again is loading, as before; whether the list then draws
 * "No agents" is its own to say (`AiAgentsScreen`: one whose only row was just removed is read, and has none).
 *
 * `refresh` reads the stored records again as well while they are what is shown, or while no reconciled read has
 * landed, so a Remove (or any change) shows at once even while the reconcile is slow, failing or never answers, and
 * "Try again" on a list with nothing read can still draw the agents stored on the phone; a stored read that then finds
 * none clears the rows.
 */
export function useAgentConnections(
  /** Whose rows these are: the list's, or the details of one agent, which names memories in what it asks the person. */
  options: { namesFor?: 'list' | 'details' } = {}
): {
  agents: AgentView[]
  loading: boolean
  read: boolean
  refresh: () => Promise<void>
  /**
   * The same refresh, resolving once the phone's own records are drawn again (pull to refresh's spinner stops there);
   * the reconciled read goes on and replaces them when it lands.
   */
  pull: () => Promise<void>
  /** Which names answer these rows may reuse, for what else the same screen names memories with. */
  mayReuseNames: (last: NamesAsk) => boolean
} {
  const services = useConnectedAgentsServices()
  const forList = options.namesFor === 'list'
  const reuse = useNamesReuse(services, forList ? 'list' : 'details')
  const viewsNamed = useCallback(
    (records: AgentConnection[], names: Record<string, string>) => {
      const now = services.clock()
      // Each record on its own (283.7): one that cannot be drawn (an old or half-written shape) is left out and
      // counted, never taking the others with it.
      const drawn: AgentView[] = []
      let skipped = 0
      for (const r of records) {
        try {
          const view = viewOf(r, {
            now,
            reach: services.reachability?.(r.id),
            names: (id) => names[id],
            vtaDid: services.vtaDid,
            entryContexts: services.entryContexts?.(r.id),
          })
          if (view) drawn.push(view)
        } catch {
          skipped += 1
        }
      }
      if (skipped > 0)
        services.log?.(`${LIST_LOG_PREFIX} ${skipped} stored agent record(s) could not be drawn; left out`)
      return drawn
    },
    [services]
  )
  // The names for rows drawn of these records. A row names a memory when it has the drift notice ("Lost access to …");
  // a record that cannot be drawn has no row.
  const namesOf = useCallback(
    (records: AgentConnection[]) => {
      const now = services.clock()
      const namesMemory = records.some((r) => {
        try {
          const view = viewOf(r, { now, names: () => undefined, entryContexts: services.entryContexts?.(r.id) })
          return view?.drift !== undefined
        } catch {
          return false
        }
      })
      return sharedMemoryNames(services, reuse.rule(namesMemory))
    },
    [services, reuse]
  )
  const views = useCallback(async () => {
    const records = await services.listConnections()
    return viewsNamed(records, await namesOf(records).catch(() => ({}) as Record<string, string>))
  }, [services, viewsNamed, namesOf])
  const loadRead = useCallback(async () => {
    try {
      await services.reconcile().catch(() => undefined)
      return { agents: await views(), read: true }
    } catch {
      // Not read: keep what is shown; the throw is not passed on as an unhandled rejection. What failed is
      // `listConnections` (a record that cannot be drawn is left out in `viewsNamed`; the reconcile and the names are
      // caught above), and the services say that once, by class and code (services.ts): one failure, one line.
      return KEEP_LOADED
    }
  }, [services, views])
  // The phone's own records alone, with the names the last listing gave: no VTA read is waited for.
  const storedRead = useCallback(async () => {
    try {
      const agents = viewsNamed(await services.listConnections(), lastNames.get(services) ?? {})
      // None stored: nothing is drawn and the list keeps loading until the reconciled read, never "No agents". After
      // a Remove of the last one this clears the row the stored read had shown (run on 283.4: it stayed).
      return agents.length > 0 ? { agents, read: true } : NOT_READ
    } catch {
      // As above: `listConnections` failed, and the services have said so once.
      return KEEP_LOADED
    }
  }, [services, viewsNamed])
  const reconciled = useLoaded(loadRead, NOT_READ)
  const stored = useLoaded(storedRead, NOT_READ)
  // The reconciled read once there is one; until then the stored agents, if any.
  const showingStored = !reconciled.value.read && stored.value.read
  // When a names listing lands while the stored rows are what is shown, they are drawn again with the names.
  const showingStoredNow = useRef(showingStored)
  showingStoredNow.current = showingStored
  const refreshStored = stored.refresh
  useEffect(() => {
    let live = true
    // Only the list's rule depends on its rows; the details' is the same whatever they are.
    const asked = forList
      ? services.listConnections().then(namesOf, () => sharedMemoryNames(services))
      : sharedMemoryNames(services, reuse.rule(true))
    asked.then(() => (live && showingStoredNow.current ? refreshStored() : undefined)).catch(() => undefined)
    return () => {
      live = false
    }
  }, [services, refreshStored, namesOf, forList, reuse])
  // Once a reconciled read has landed, a refresh first draws the phone's own records again, with the last names
  // (eb, 283.13: after Extend, then Keep it connected, the card stayed as it was until the reconcile in flight
  // ended, which a refresh joins). It is drawn over the reconciled read it began on, and only that one: a newer
  // reconciled read (this refresh's, which lists the records after its reconcile) replaces it. Newest wins.
  const [quick, setQuick] = useState<{ over: typeof reconciled.value; agents: AgentView[] }>()
  const showingQuick = !!quick && quick.over === reconciled.value && reconciled.value.read
  const value =
    showingQuick && quick ? { agents: quick.agents, read: true } : showingStored ? stored.value : reconciled.value
  const loading = reconciled.loading && !showingStored && !showingQuick
  // A refresh (after Remove, Revoke or Extend, or on coming back to the list) reads the stored records again too
  // while they are what is shown: until the first reconciled read lands, which can take minutes or keep failing on a
  // slow VTA, only they show the change. A removed agent's row went only when a reconciled read did (run on 283.4).
  // Also while no reconciled read has landed at all (283.7: a reconcile that never answered left the list spinning, and
  // "Try again" only joined it): the phone's own records are read again, so any stored there show.
  const reconciledReadNow = useRef(reconciled.value.read)
  reconciledReadNow.current = reconciled.value.read
  const reconciledNow = useRef(reconciled.value)
  reconciledNow.current = reconciled.value
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  // The phone's records drawn again over the reconciled read shown now. Nothing is drawn when they cannot be read
  // (KEEP_LOADED) or none are stored (never "No agents" over rows: the reconciled read says that), or when a reconciled
  // read landed while they were read.
  const redrawStored = useCallback(async () => {
    const over = reconciledNow.current
    const drawn = await storedRead()
    if (drawn === KEEP_LOADED || !drawn.read) return
    if (live.current && reconciledNow.current === over) setQuick({ over, agents: drawn.agents })
  }, [storedRead])
  const refreshReconciled = reconciled.refresh
  const start = useCallback(() => {
    reuse.refreshed()
    const redrawn = showingStoredNow.current || !reconciledReadNow.current ? refreshStored() : redrawStored()
    return { redrawn, done: Promise.all([refreshReconciled(), redrawn]).then(() => undefined) }
  }, [refreshReconciled, refreshStored, redrawStored, reuse])
  const refresh = useCallback(() => start().done, [start])
  const pull = useCallback(() => start().redrawn, [start])
  return { agents: value.agents, loading, read: value.read, refresh, pull, mayReuseNames: reuse.rule(true) }
}

/** P1's lines on one agent (fb-P1e): none with `isAgentRoomsEnabled()` false. */
type AgentP1Lines = {
  agentId?: string
  persona?: string
  actNames: string[]
  rooms: { roomId: string; name: string }[]
}
const NO_P1_LINES: AgentP1Lines = { actNames: [], rooms: [] }

/**
 * P1's lines for one agent's details (fb-P1e, the seam with eb's T3), from the record and the entry as the last
 * reconcile read it, never a fresh listing:
 * - `persona`: the name of the persona whose rooms the agent can use; absent before its first room.
 * - `actNames`: the names of every context in the entry's `act`, the persona's context by the persona's name. A
 *   context with no name is left out, never shown by its id.
 * - `rooms`: the rooms it was added to, by the label each had at the add.
 */
export async function agentP1Lines(
  services: ConnectedAgentsServices,
  agentId: string,
  /** How a persona of this VTA is named to the person (`usePersonaNames`); left out, by its label, as before 283.9. */
  nameOf?: (did: string) => string | undefined,
  /** Which names answer will do (`sharedMemoryNames`); left out, a new listing is asked for. */
  mayReuseNames?: (last: NamesAsk) => boolean
): Promise<AgentP1Lines> {
  const record = (await services.listConnections()).find((r) => r.id === agentId)
  if (!record) return { ...NO_P1_LINES, agentId }
  const [names, personas] = await Promise.all([
    sharedMemoryNames(services, mayReuseNames).catch(() => ({}) as Record<string, string>),
    services.personas().catch(() => [] as { did: string; name: string }[]),
  ])
  const personaName = (did: string) => {
    const persona = personas.find((p) => p.did === did)
    if (!persona) return undefined
    return nameOf ? nameOf(did) || undefined : persona.name || undefined
  }
  const rooms = record.rooms ?? []
  const contextName = (context: string) =>
    names[context] || personaName(rooms.find((r) => r.personaContext === context)?.personaDid ?? '')
  const act = services.entryContexts?.(agentId) ?? []
  const persona = rooms.length > 0 ? personaName(rooms[0].personaDid) : undefined
  return {
    agentId,
    ...(persona ? { persona } : {}),
    actNames: act.map(contextName).filter((n): n is string => typeof n === 'string' && n.length > 0),
    rooms: rooms.map((r) => ({ roomId: r.roomId, name: r.name })),
  }
}

/** One agent's view, or undefined (not found, or still pairing), with P1's lines (fb-P1e). */
export function useAgentConnection(agentId: string): {
  agent?: AgentView
  loading: boolean
  refresh: () => Promise<void>
  persona?: string
  actNames: string[]
  rooms: { roomId: string; name: string }[]
} {
  const services = useConnectedAgentsServices()
  const { agents, loading, refresh: refreshViews, mayReuseNames } = useAgentConnections({ namesFor: 'details' })
  const on = isAgentRoomsEnabled()
  // Each persona by the person's name there and its community, never its label (283.9, eb).
  const names = usePersonaNames()
  const nameOf = useCallback(
    (did: string) => {
      const display = names.displayOf(did)
      return display ? personaInText(display) : undefined
    },
    [names]
  )
  const load = useCallback(
    async () => (on ? agentP1Lines(services, agentId, nameOf, mayReuseNames).catch(() => NO_P1_LINES) : NO_P1_LINES),
    [services, agentId, on, nameOf, mayReuseNames]
  )
  const { value: lines, refresh: refreshLines } = useLoaded(load, NO_P1_LINES)
  const refresh = useCallback(async () => {
    await refreshViews()
    await refreshLines()
  }, [refreshViews, refreshLines])
  // Keyed by the agent: lines loaded for the agent shown before are never read as this one's.
  const mine = on && lines.agentId === agentId ? lines : NO_P1_LINES
  return {
    agent: agents.find((a) => a.id === agentId),
    loading,
    refresh,
    ...(mine.persona ? { persona: mine.persona } : {}),
    actNames: mine.actNames,
    rooms: mine.rooms,
  }
}

/** How often `useAnswersOthers` asks again while a change waits for the carrier (fb-P1e). */
export const ANSWERS_PENDING_POLL_MS = 15_000

/**
 * "Answers other people" for one agent (fb-P1e, eb's T3). `offered` is the hook check (`OTHERS_HOOK_CHECK_PASSED`),
 * an `active` base-path agent and `isAgentRoomsEnabled()`. `pending` is true while the change is stored and not yet
 * taken by the carrier. `set` answers `'saved'` once the record is written, whether the settings went or wait; and
 * `'notSaved'` for `noRecord`, `notOffered` or a store write that failed. Off needs no confirmation and On does: the
 * confirmation is the view's.
 */
export function useAnswersOthers(agentId: string): {
  value: boolean
  offered: boolean
  pending: boolean
  set(on: boolean): Promise<'saved' | 'notSaved'>
} {
  const services = useConnectedAgentsServices()
  const on = isAgentRoomsEnabled()
  const load = useCallback(async () => {
    if (!on) return { agentId, value: false, offered: false, pending: false }
    const record = (await services.listConnections()).find((r) => r.id === agentId)
    const pending = record ? await (services.settingsPending?.(agentId) ?? Promise.resolve(false)) : false
    return {
      agentId,
      value: record?.answersOthers ?? false,
      offered: answersOthersOffered(record, services.clock()),
      pending,
    }
  }, [services, agentId, on])
  const { value, refresh } = useLoaded<{ agentId?: string; value: boolean; offered: boolean; pending: boolean }>(load, {
    value: false,
    offered: false,
    pending: false,
  })
  const set = useCallback(
    async (next: boolean): Promise<'saved' | 'notSaved'> => {
      if (!on || !services.actions.setAnswersOthers) return 'notSaved'
      try {
        const result = await services.actions.setAnswersOthers(agentId, next)
        return result.ok ? 'saved' : 'notSaved'
      } catch {
        return 'notSaved'
      } finally {
        await refresh().catch(() => undefined)
      }
    },
    [services, agentId, on, refresh]
  )
  const mine = value.agentId === agentId
  // While a change waits for the carrier, it is asked again, so the line goes once the repair has sent it.
  const waiting = on && mine && value.pending
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => void refresh().catch(() => undefined), ANSWERS_PENDING_POLL_MS)
    return () => clearInterval(timer)
  }, [waiting, refresh])
  return {
    value: on && mine && value.value,
    offered: on && mine && value.offered,
    pending: on && mine && value.pending,
    set,
  }
}

/**
 * fb-P1e: on an app-language change, the settings go again to every active agent, with the same `answersOthers`.
 * **Its caller is** `ConnectedAgentsRoot`, once per mounted services. Asks nothing while `isAgentRoomsEnabled()` is
 * false.
 */
export function useSettingsLocale(services: ConnectedAgentsServices | undefined, language: string | undefined): void {
  const on = isAgentRoomsEnabled()
  const locale = settingsLocaleOf(language)
  useEffect(() => {
    if (!on || !services?.setSettingsLocale) return
    void services.setSettingsLocale(locale).catch(() => undefined)
  }, [services, locale, on])
}

/**
 * The second source for `ListContacts` (#1060 finding 10): the agents with access, by name. Read again each time
 * `focused` turns true (the list stays mounted under an agent's chat); what was read is kept meanwhile.
 */
export function useAgentContacts(focused = true): { agentId: string; name: string; handle: string }[] {
  const services = useConnectedAgentsServices()
  const load = useCallback(
    async () => agentContacts(await services.listConnections(), services.clock(), services.reachability),
    [services]
  )
  const { value, refresh } = useLoaded(load, [] as { agentId: string; name: string; handle: string }[])
  // The first read is the mount's own; each return after that reads again. One that cannot be read keeps what is shown.
  const was = useRef(focused)
  useEffect(() => {
    if (focused && !was.current) void refresh().catch(() => undefined)
    was.current = focused
  }, [focused, refresh])
  return value
}

/**
 * The connect flow. While the pairing waits for the agent (`awaitingEnrolment`), it re-lists the entry every
 * {@link ENROLMENT_POLL_MS}. The screen calls `approve` only after the phone's face or fingerprint check passed.
 */
export function useAgentPairing(): {
  state: PairingState
  start: (choice: AgentConnectChoice) => Promise<PairingState>
  scan: (link: PairingLink) => Promise<PairingState>
  enterNumber: (digits: string) => Promise<NumberEntry>
  approve: () => Promise<PairingState>
  cancel: () => Promise<PairingState>
} {
  const services = useConnectedAgentsServices()
  const [state, setState] = useState<PairingState>({ phase: 'idle' })
  const driver = useRef<Promise<PairingDriver> | undefined>(undefined)
  const get = useCallback(() => {
    if (!driver.current) driver.current = services.driver(setState)
    return driver.current
  }, [services])

  useEffect(() => {
    if (state.phase !== 'awaitingEnrolment') return
    const timer = setInterval(() => {
      void get().then((d) => d.poll())
    }, ENROLMENT_POLL_MS)
    return () => clearInterval(timer)
  }, [state.phase, get])

  // Leaving the screen stops the polling above. A pairing still waiting for its agent is kept as a row (the driver
  // wrote it when the grant landed), and from here the reconcile may take it up.
  useEffect(
    () => () => {
      void driver.current?.then((d) => d.release?.()).catch(() => undefined)
    },
    []
  )

  return {
    state,
    start: (choice) => get().then((d) => d.start(choice)),
    scan: (link) => get().then((d) => d.scan(link)),
    enterNumber: (digits) => get().then((d) => d.enterNumber(digits)),
    approve: () => get().then((d) => d.approve()),
    cancel: () => get().then((d) => d.cancel()),
  }
}

/**
 * The picker's memories and "New memory" (§3.15). A created memory appears in the next listing.
 *
 * - `failed`: the last listing failed and none has succeeded, so nothing is known of the memories (never "there are
 *   none"). Once one has succeeded, a later failure keeps what it gave.
 * - `create` answers as the create itself did. The list is read again after it, and that read failing changes nothing:
 *   the memory made is shown all the same (it was said to have failed).
 */
export function useMemories(): {
  memories: PickerMemory[]
  loading: boolean
  failed: boolean
  refresh: () => Promise<void>
  create: (name: string) => Promise<CreateMemoryResult>
} {
  const services = useConnectedAgentsServices()
  // What the newest listing that succeeded gave, with a memory made here since. Of these services only.
  const known = useRef<{ services: ConnectedAgentsServices; memories: PickerMemory[] } | undefined>(undefined)
  const asked = useRef(0)
  const load = useCallback(async (): Promise<{ memories: PickerMemory[]; failed: boolean }> => {
    const mine = ++asked.current
    try {
      const memories = await services.pickerMemories()
      if (mine === asked.current) known.current = { services, memories }
      return { memories, failed: false }
    } catch {
      const kept = known.current?.services === services ? known.current.memories : undefined
      return { memories: kept ?? [], failed: kept === undefined }
    }
  }, [services])
  const { value, loading, refresh } = useLoaded(load, { memories: [] as PickerMemory[], failed: false })
  const create = useCallback(
    async (name: string) => {
      const result = await services.createMemory(name).finally(() => endNamesReuse(services))
      if (result.ok) {
        const before = known.current?.services === services ? known.current.memories : undefined
        if (before && !before.some((m) => m.id === result.memory.id))
          known.current = { services, memories: [...before, { ...result.memory, containsOthers: false }] }
        await refresh()
      }
      return result
    },
    [services, refresh]
  )
  return { memories: value.memories, loading, failed: value.failed && !loading, refresh, create }
}

/**
 * "Your memories"' rows (§3.19 "Showing memories", step 7.31 part 1): every memory on the VTA but the persona context,
 * the VTA's default and the agents' own contexts, an unnamed one too (no `name`: the list says "Unnamed memory"), so
 * each can be deleted. The picker keeps {@link useMemories}, which offers named memories only.
 *
 * - `failed`: the last listing failed and none has succeeded, as `useMemories`. Once one has succeeded, a later failure
 *   keeps what it gave.
 */
export function useListedMemories(): {
  memories: ListedMemory[]
  loading: boolean
  failed: boolean
  refresh: () => Promise<void>
} {
  const services = useConnectedAgentsServices()
  const known = useRef<{ services: ConnectedAgentsServices; memories: ListedMemory[] } | undefined>(undefined)
  const asked = useRef(0)
  const load = useCallback(async (): Promise<{ memories: ListedMemory[]; failed: boolean }> => {
    const mine = ++asked.current
    try {
      const memories: ListedMemory[] = services.listedMemories
        ? await services.listedMemories()
        : (await services.pickerMemories()).map(({ id, name }) => ({ id, name }))
      if (mine === asked.current) known.current = { services, memories }
      return { memories, failed: false }
    } catch {
      const kept = known.current?.services === services ? known.current.memories : undefined
      return { memories: kept ?? [], failed: kept === undefined }
    }
  }, [services])
  const { value, loading, refresh } = useLoaded(load, { memories: [] as ListedMemory[], failed: false })
  return { memories: value.memories, loading, failed: value.failed && !loading, refresh }
}

/**
 * One memory's items (§3.19, step 7.31 part 2), read when the screen opens and on `refresh`. `items` is undefined
 * while the first read runs; `failed` when the last read failed (a refresh that fails keeps no stale list).
 */
export function useMemoryItems(memoryId: string): {
  items?: MemoryItemView[]
  failed: boolean
  refresh: () => Promise<void>
} {
  const services = useConnectedAgentsServices()
  const load = useCallback(async (): Promise<{ items?: MemoryItemView[]; failed: boolean }> => {
    let answer: MemoryItemsResult
    try {
      answer = services.listMemoryItems ? await services.listMemoryItems(memoryId) : { ok: false }
    } catch {
      answer = { ok: false }
    }
    return answer.ok ? { items: answer.items, failed: false } : { failed: true }
  }, [services, memoryId])
  const { value, loading, refresh } = useLoaded(load, { failed: false } as {
    items?: MemoryItemView[]
    failed: boolean
  })
  return { items: loading ? undefined : value.items, failed: !loading && value.failed, refresh }
}

/**
 * Step 7.31 part 3's writes on one memory: "Add a memory" (`add`, under a key from `newKey`), Edit (`edit`, with the
 * version read) and Delete (`remove`). Undefined where the services offer them not (test fakes), and the screen then
 * draws none of the three. A write that throws is `unreachable`; nothing here re-reads the memory: the screen does.
 */
export function useMemoryItemWrites(memoryId: string):
  | {
      newKey: () => string
      save: (key: string, text: string, expectedVersion: number) => Promise<MemoryItemSaveResult>
      remove: (key: string) => Promise<MemoryItemDeleteResult>
    }
  | undefined {
  const services = useConnectedAgentsServices()
  return useMemo(() => {
    const { newMemoryNoteKey, saveMemoryItem, deleteMemoryItem } = services
    if (!newMemoryNoteKey || !saveMemoryItem || !deleteMemoryItem) return undefined
    return {
      newKey: () => newMemoryNoteKey.call(services),
      save: (key: string, text: string, expectedVersion: number) =>
        saveMemoryItem
          .call(services, { contextId: memoryId, key, text, expectedVersion })
          .catch((): MemoryItemSaveResult => ({ ok: false, reason: 'unreachable' })),
      remove: (key: string) =>
        deleteMemoryItem
          .call(services, { contextId: memoryId, key })
          .catch((): MemoryItemDeleteResult => ({ ok: false, reason: 'unreachable' })),
    }
  }, [services, memoryId])
}

/**
 * Whether the memory is bound to at least one of this phone's agents (`boundToAnAgent`, from the connection records,
 * for the VTA these services ask). False while the records are read and when they cannot be read: "Add to my
 * profile" fails closed.
 */
export function useMemoryBoundToAgent(memoryId: string): boolean {
  const services = useConnectedAgentsServices()
  const load = useCallback(async () => {
    try {
      return boundToAnAgent(await services.listConnections(), memoryId, services.vtaDid)
    } catch {
      return false
    }
  }, [services, memoryId])
  return useLoaded(load, false).value
}

/** The guard before the picker shows (§3.15): `checking` until whoami answers. */
export function useConnectGuard(): ConnectGuard | 'checking' {
  const services = useConnectedAgentsServices()
  const load = useCallback(() => services.connectGuard(), [services])
  return useLoaded<ConnectGuard | 'checking'>(load, 'checking').value
}

/** One memory's count as the details show it. */
export type MemoryCountView =
  | { contextId: string; failed: true }
  | {
      contextId: string
      failed: false
      count: number
      lastChange?: string
      complete: boolean
      overWarning: boolean
      rose?: number
    }

/**
 * The details' memory counts (§3.15): counted once when the details open, never on a timer, each compared with the
 * count stored at the last opening (the rise), which is then replaced.
 */
export function useMemoryCounts(agentId: string, contextIds: readonly string[]): MemoryCountView[] {
  const services = useConnectedAgentsServices()
  const key = contextIds.join('\n')
  const load = useCallback(async () => {
    const out: MemoryCountView[] = []
    for (const contextId of key ? key.split('\n') : []) {
      const counted = await services.countMemory(contextId)
      if (!counted.ok) {
        out.push({ contextId, failed: true })
        continue
      }
      const previous = await services.lastCount(agentId, contextId)
      await services.saveCount(agentId, contextId, counted.count)
      out.push({ contextId, failed: false, ...counted, ...countNotice(counted.count, previous) })
    }
    return out
  }, [services, agentId, key])
  return useLoaded(load, [] as MemoryCountView[]).value
}

/** The owner's personas, for the "Acting as" row, shown only with more than one (#1060 finding 18). */
export function usePersonas(): { did: string; name: string }[] {
  const services = useConnectedAgentsServices()
  const load = useCallback(() => services.personas(), [services])
  return useLoaded(load, [] as { did: string; name: string }[]).value
}

/**
 * The phone's personas for this VTA, with whether they are still being read and whether the read failed. A screen that
 * must tell "none" from "not read yet" and from "could not read" uses this: the connect form waits while `loading`,
 * says it could not check when `failed` (offering `refresh`), and says a persona is needed only once it reads none.
 * A failed read is never shown as none: that would tell a person who has a community identity that they lack one.
 */
export function usePersonaList(): {
  personas: { did: string; name: string }[]
  loading: boolean
  failed: boolean
  refresh: () => Promise<void>
} {
  const services = useConnectedAgentsServices()
  const load = useCallback(async () => {
    try {
      return { personas: await services.personas(), failed: false }
    } catch {
      return { personas: [] as { did: string; name: string }[], failed: true }
    }
  }, [services])
  const { value, loading, refresh } = useLoaded(load, {
    personas: [] as { did: string; name: string }[],
    failed: false,
  })
  return { personas: value.personas, loading, failed: value.failed, refresh }
}

/**
 * Step 7.7's actions, for the list and the details (§3.15 items 4 and 5, §7.7). Each answers what the VTA did; the
 * screen has already taken the owner's decision (the biometric before a widening and Extend, a confirmation before a
 * narrowing and Restore), and refreshes its own listing after.
 */
export function useAgentActions(): AgentActionsPort {
  return useConnectedAgentsServices().actions
}

/**
 * Whether "Keep it connected" (step 7.28) is offered for this agent: the only way a screen learns it. False while it
 * loads, and false when the record cannot be read. The act is `useAgentActions().keepConnected(agentId)`, called only
 * after this said true.
 */
export function useKeepConnectedOffered(agentId: string): boolean {
  const services = useConnectedAgentsServices()
  const load = useCallback(
    async () => ({ agentId, offered: await services.keepConnectedOffered(agentId).catch(() => false) }),
    [services, agentId]
  )
  const { value, loading } = useLoaded<{ agentId?: string; offered: boolean }>(load, { offered: false })
  // Keyed by the agent: an answer for the agent shown before is never read as this one's.
  return !loading && value.agentId === agentId && value.offered
}

/**
 * The deps for step 7.10's revoke, for the routed container's own `revokeAgentConnection(deps, id)` (the release gate
 * wants that call in a routed file, so no hook here makes it). `store` is the connection store and `vta` the
 * services' `revokeVta`; `tellAgent` is absent until the chat's control messages (fb-C3) give one.
 */
export function useRevokeDeps(): RevokeDeps<AgentConnection> {
  return useConnectedAgentsServices().revokeDeps
}

/**
 * Step 7.16's delete of a memory (§3.15): `preview` for the confirmation (the count and the agents bound to it), then
 * `remove` once the owner confirmed it. Each answers a code the screen words; the screen refreshes its own listing.
 */
export function useDeleteMemory(): {
  preview: (memoryId: string) => Promise<DeletePreview>
  remove: (memoryId: string, confirmed: true) => Promise<DeleteMemoryResult>
} {
  const services = useConnectedAgentsServices()
  const preview = useCallback((memoryId: string) => services.previewDelete(memoryId), [services])
  const remove = useCallback(
    (memoryId: string, confirmed: true) =>
      services.deleteMemory(memoryId, confirmed).finally(() => endNamesReuse(services)),
    [services]
  )
  return { preview, remove }
}
