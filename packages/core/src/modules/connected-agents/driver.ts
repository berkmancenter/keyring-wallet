/**
 * The connect driver (docs/plans/agent-connect-plan.md §7.7): the pairing machine of §7.2 over the carriage of §7.5,
 * with the owner's VTA as its ports, and what a confirmed pairing leaves in Keyring's store.
 *
 * - **P0 pairs by the fallback only.** No VTA serves `auth/oob` (step 7.1), so the `auth/oob` port answers
 *   `unsupportedType` ({@link unservedOob}) and an `auth/oob` link ends as "unsupported". When a VTA serves
 *   `deviceEnrol`, a port over its `TrustTaskHTTPS` endpoint replaces it; nothing else changes.
 * - **A confirmed pairing** is written as a `pairing` record, its one-context remainder is finished (§7.5), and its VDC
 *   grant is issued through `issueVdc` and stored; only then is it `active` (#1060 finding 19: until the chat carries
 *   the acceptance, step 7.9). A grant that cannot be issued leaves the record `pairing`, retried by
 *   {@link AgentConnectDriver.reconcilePairing}, and "Not finished" once the pairing's ten minutes are up.
 * - **What a failed, cancelled or unfinished pairing leaves at the VTA** (`cleanup` on the machine's state) is recorded
 *   here as a "Not finished" record (§3.10: listed "Not finished", offered "Remove", removed on its own after ten
 *   minutes), so nothing is forgotten. The removal itself is the actions' step (Remove, the not-finished sweep).
 *   **The one leftover that cannot be recorded:** an `auth/oob` grant refused after the VTA wrote an entry, when neither
 *   `prove` nor the grant named the subject. The machine then has no key to name (`pairing.ts`, the
 *   `TODO(§11 Q7(c), step 7.5)` in `checkEnrolment`), so there is no row for Remove or the sweep. P0 cannot reach it:
 *   the fallback knows its subject from the scanned `did:key`, and `auth/oob` is refused as unsupported. It opens with
 *   `auth/oob`, and closes when Q7(c) is answered.
 *
 * @module connected-agents/driver
 */

import { releaseWarn } from '../trust-tasks/module/releaseLog'

import { PairingCarriage, accessEntryReader, completeEnrolment } from './carriage'
import type { AgentAccessPort, AnswerVerifier, OobServicePort } from './carriage'
import type { AdministratorSigner } from './deviceEnrolDraft'
import { PairingLockout, type LockoutStore } from './lockout'
import {
  PAIRING_ENDED,
  alive,
  giveUp,
  givenUpUnder,
  mayBecomeActive,
  pairingIdOf,
  pairingIdOfRecord,
  recordConfirmed,
  stillPairing,
  writeActive,
  type PairingFacts,
} from './pairingFacts'
import {
  NOT_FINISHED_AFTER_MS,
  PairingMachine,
  readEnrolmentSnapshot,
  readPairingStamp,
  stampedEntries,
  type AgentConnectChoice,
  type EnrolmentSnapshot,
  type ConfirmedAgent,
  type NumberEntry,
  type PairingCleanup,
  type PairingDeps,
  type PairingLink,
  type PairingState,
  type SpentRequestStore,
} from './pairing'
import { belongsToOtherVta } from './revoke'
import { statusOf } from './status'
import type { AgentConnection } from './types'
import { buildVdcGrant, issueVdc, vdcScopeOf, vtaVdcSigner, type VdcSignPort } from './vdc'

/** The `auth/oob` service while no VTA serves it (step 7.1: `unsupportedType` on 0.79.0, 0.84.0 and 0.87.0). */
export const unservedOob: OobServicePort = {
  async send() {
    return { refused: 'auth/oob/claim:unsupportedType' }
  },
}

/** The connection records the driver reads and writes (`AgentConnectionStore`). */
export interface ConnectionRecords {
  list(): Promise<AgentConnection[]>
  get(id: string): Promise<AgentConnection | undefined>
  put(record: AgentConnection): Promise<void>
  /** One read-modify-write per record (`AgentConnectionStore.update`): step 7.10 writes the same records. */
  update(id: string, change: (record: AgentConnection) => AgentConnection): Promise<AgentConnection | undefined>
  /** Drop a record: a waiting pairing's row once the pairing is recorded under the key the entry moved to. */
  remove(id: string): Promise<void>
  /** As `update`, and also for an absent record: the keep-or-write decision is taken under the record's lock. */
  upsert(
    id: string,
    decide: (current: AgentConnection | undefined) => AgentConnection | undefined
  ): Promise<AgentConnection | undefined>
  /** The record whose `id` (first key) or `agentDid` (current key, §3.9) is `did`. */
  findByKey(did: string): Promise<AgentConnection | undefined>
}

/**
 * The persona's signing key as its VTA names it (the `keyId` that `keys/sign-document` signs with and that an ACL
 * entry's listed key scope must name exactly, VTI 3a1abb27 `KeyScope::allows`). It is the persona record's
 * `vtaKeyIds.signing`, which the mint answer (`signingKeyId`) or the DID list gave (`services.ts` reads it). It may be
 * a promise: the record is read from the persona store.
 */
export type SigningKeyIdOf = (personaDid: string) => string | Promise<string>

/**
 * The fallback for a port given no {@link SigningKeyIdOf}: the first method a VTA-minted did:webvh persona's document
 * names. It is NOT the VTA's keyId in general (a did:key persona's is a derivation path such as `m/26'/2'/2'/1'`, a
 * rotated or adopted persona's another method), so the app never relies on it: `connectedAgentsServices` always passes
 * the persona record's keyId.
 */
export const personaSigningKeyId = (personaDid: string): string => `${personaDid}#key-0`

export type DriverPorts = {
  clock: () => number
  /** The VTA this phone administers. */
  vtaDid: string
  access: AgentAccessPort
  /** `keys/sign-document/0.1` on the owner's VTA, for the VDC (step 7.3). */
  vdcSign: VdcSignPort
  oob?: OobServicePort
  verify: AnswerVerifier
  administrator: AdministratorSigner
  connections: ConnectionRecords
  lockoutStore: LockoutStore
  spent: SpentRequestStore
  /** The persona's VTA keyId ({@link SigningKeyIdOf}); {@link personaSigningKeyId} when absent. */
  signingKeyIdOf?: SigningKeyIdOf
  /** Create the agent's own context for a connect with no memory (`memories.ts`'s `createAgentContext`). */
  createAgentContext?: PairingDeps['createAgentContext']
  /** Remove that context when the VTA refuses the pairing's grant (`vta/contexts/delete` without `force`). */
  removeAgentContext?: PairingDeps['removeAgentContext']
  /**
   * Remove a leftover now (the actions' Remove: revoke the entry, and drop the row once it is known gone). Asked for
   * the one leftover that must not wait for the owner or the ten-minute sweep: an entry that came back differing from
   * the grant, which may hold more than the owner approved.
   */
  removeLeftover?: (id: string) => Promise<{ ok: boolean }>
  /**
   * The pairings a screen is driving right now, by the key each entry was made for. A reconcile leaves those alone
   * and takes up only the ones nothing is driving: after the screen was left, the app locked, or it was restarted.
   */
  live?: { add(subject: string): unknown; delete(subject: string): unknown; has(subject: string): boolean }
  /**
   * What is known of each pairing as a whole (`pairingFacts.ts`): the owner ended it, or a confirmation claimed it.
   * Shared with the actions, whose Remove writes it. Absent: nothing is kept, and every confirmation is recorded.
   */
  pairings?: PairingFacts
}

/** What persisting a pairing's end came to. */
export type PersistOutcome =
  | { state: 'active' }
  | { state: 'pairing'; reason: 'vdc' }
  /** `removed`: the leftover's entry was revoked at once and its row dropped (an entry differing from the grant). */
  | { state: 'notFinished'; subject: string; removed?: true }
  /** The grant landed and the agent is awaited: a row is kept, so the pairing is not lost with the screen. */
  | { state: 'waiting'; subject: string }
  | { state: 'kept'; subject: string }

const iso = (ms: number) => new Date(ms).toISOString()

/** The record a confirmed pairing becomes, before its VDC (§3.11). */
export function recordFor(agent: ConfirmedAgent, now: number): AgentConnection {
  return {
    id: agent.agentDid,
    name: agent.name,
    handle: agent.handle,
    agentDid: agent.agentDid,
    deviceId: agent.deviceId,
    ownerPersonaDid: agent.ownerPersonaDid,
    vtaDid: agent.vtaDid,
    contexts: [...agent.contexts],
    memoryContexts: [...agent.memoryContexts],
    pendingContexts: [...agent.contextsToAdd],
    capabilities: agent.capabilities.scope === 'listed' ? [...agent.capabilities.listed] : [],
    purposes: [...agent.purposes],
    expiresAt: agent.expiresAt,
    grantType: agent.grantType,
    answersOthers: false,
    state: 'pairing',
    keyChanged: false,
    createdAt: iso(now),
    lastReconciledAt: iso(now),
  }
}

/**
 * Whether a record's access has ended (Revoked, Expired, or Access ended: its entry gone from the VTA, 12-05), so that
 * "Connect again" may drop its row once the new pairing's record is active, and a new pairing under the same key may
 * write its record in that record's place ({@link replaceableByNewPairing}). False for a connected agent, one whose
 * revoke is not confirmed, or a pairing's row.
 */
export function accessEnded(record: AgentConnection, now: number): boolean {
  const status = statusOf(record, now)
  return status === 'revoked' || status === 'expired' || status === 'accessEnded'
}

/**
 * A revoked record's revoke time, kept on the record that takes its place as `previousRevokedAt`: the
 * `lastReconciledAt` the revoke stamped as it wrote `revoked` (nothing stamps a revoked record after that; its
 * `createdAt` if it has none). Undefined for any other record: an expiry is not a revoke.
 */
export function revokedAtOf(record: AgentConnection): string | undefined {
  return record.state === 'revoked' ? (record.lastReconciledAt ?? record.createdAt) : undefined
}

/**
 * The time the record a write replaces leaves as history: a revoked one's revoke time, or the time a "Not finished"
 * or `pairing` row carried (a waiting row keeps the revoke time of the record it took the place of). None from an
 * expired or access-ended record, whatever it carried: an expiry is not a revoke, and the new record starts fresh.
 */
function historyOf(current: AgentConnection | undefined): string | undefined {
  if (!current) return undefined
  if (current.state === 'revoked') return revokedAtOf(current)
  return current.state === 'notFinished' || current.state === 'pairing' ? current.previousRevokedAt : undefined
}

/**
 * Whether a new pairing's write under a key may put its record in place of `current`, the record already under that
 * key: a "Not finished" row (a leftover, or a waiting row), or a record whose access has ended ({@link accessEnded}:
 * revoked, expired by its state or by the clock, or its entry gone). Never a connected agent's record, reachable or
 * not, nor one whose revoke is not confirmed. Whether a `pairing` record may be written over is each write's own rule.
 */
function replaceableByNewPairing(current: AgentConnection, now: number): boolean {
  return current.state === 'notFinished' || accessEnded(current, now)
}

/** `record` with `previousRevokedAt`, when there is one: the only thing of an old record a new one keeps. */
const withHistory = (record: AgentConnection, at: string | undefined): AgentConnection =>
  at ? { ...record, previousRevokedAt: at } : record

/**
 * The record of what an unfinished pairing left at the VTA (§3.10): "Not finished", keyed by the entry's subject, with
 * its `deviceId` when the agent registered. Never a contact and never connected; Remove and the sweep act on it.
 */
export function leftoverRecordFor(
  cleanup: PairingCleanup,
  choice: AgentConnectChoice | undefined,
  now: number
): AgentConnection {
  return {
    id: cleanup.subject,
    name: choice?.name ?? '',
    handle: '',
    agentDid: cleanup.subject,
    deviceId: cleanup.deviceId ?? '',
    ...(cleanup.expiresAt ? { expiresAt: cleanup.expiresAt } : {}),
    ownerPersonaDid: choice?.ownerPersonaDid ?? '',
    vtaDid: cleanup.vtaDid,
    contexts: [],
    memoryContexts: choice ? [...choice.memoryContexts] : [],
    pendingContexts: [],
    capabilities: [],
    purposes: choice ? [...choice.purposes] : [],
    grantType: 'temporary',
    answersOthers: false,
    state: 'notFinished',
    keyChanged: false,
    createdAt: iso(now),
    lastReconciledAt: iso(now),
  }
}

/** The machine, wired to the owner's VTA, and the store a confirmed pairing lands in. */
export class AgentConnectDriver {
  private readonly machine: PairingMachine
  /** The owner's agents' handles, each with the keys of its record and whether that record is revoked. */
  private handles: Array<{ handle: string; keys: string[]; revoked: boolean }> = []
  private choice: AgentConnectChoice | undefined
  private persisting: Promise<PersistOutcome | undefined> = Promise.resolve(undefined)
  /** The key this pairing's entry was made for (`K_t`), once its grant landed: its waiting row is kept under it. */
  private waitingSubject: string | undefined
  /** This pairing's identity, once its grant landed: what its facts are kept by, and what its rows carry. */
  private pairingId: string | undefined
  /** This driver took a waiting pairing up from its row (a reconcile's), so no screen is driving it. */
  private takenUp = false
  /** The screen that drove this pairing is gone: from then on it is never marked as driven by one. */
  private released = false
  /** The waiting row as it should be, while its write has not succeeded: tried again at the next poll or release. */
  private waitingUnwritten: EnrolmentSnapshot | undefined

  private constructor(
    private readonly ports: DriverPorts,
    private readonly onState?: (state: PairingState) => void
  ) {
    const carriage = new PairingCarriage({
      oob: ports.oob ?? unservedOob,
      verify: ports.verify,
      administrator: ports.administrator,
      access: ports.access,
    })
    this.machine = new PairingMachine({
      clock: ports.clock,
      resolver: { administers: (did) => did === ports.vtaDid, ownVta: () => ports.vtaDid },
      transport: carriage,
      entries: accessEntryReader(ports.access),
      spent: ports.spent,
      lockout: new PairingLockout(ports.lockoutStore, ports.clock),
      takenHandles: (agentDid) => this.takenHandles(agentDid),
      createAgentContext: ports.createAgentContext,
      removeAgentContext: ports.removeAgentContext,
      // The key a room add lists, which a rotated entry may have kept (`entryKeptLimits`' room-added key set).
      personaKeyIdOf: ports.signingKeyIdOf ?? personaSigningKeyId,
      onTransition: (state) => this.transition(state),
    })
  }

  /** A driver whose handle check knows the owner's other agents. */
  public static async create(ports: DriverPorts, onState?: (state: PairingState) => void): Promise<AgentConnectDriver> {
    const driver = new AgentConnectDriver(ports, onState)
    driver.handles = (await ports.connections.list()).map((r) => ({
      handle: r.handle,
      keys: [r.id, r.agentDid],
      revoked: r.state === 'revoked',
    }))
    return driver
  }

  /**
   * The handles taken for the agent with the lasting key `agentDid`. A revoked agent's handle is free only for its own
   * pairing again: under the same key (its record's `id` or `agentDid`), or from its row by "Connect again"
   * (`againFrom`). For any other agent it stays taken, so no new agent takes a revoked one's name in rooms.
   */
  private takenHandles(agentDid: string): string[] {
    const againFrom = this.choice?.againFrom
    const own = (keys: string[]) => keys.includes(agentDid) || (againFrom !== undefined && keys.includes(againFrom))
    return this.handles.filter((h) => !(h.revoked && own(h.keys))).map((h) => h.handle)
  }

  public get state(): PairingState {
    return this.machine.state
  }

  public start(choice: AgentConnectChoice): Promise<PairingState> {
    this.choice = choice
    return this.machine.start(choice)
  }

  public scan(link: PairingLink): Promise<PairingState> {
    return this.machine.scan(link)
  }

  public enterNumber(digits: string): Promise<NumberEntry> {
    return this.machine.enterNumber(digits)
  }

  /** The screen calls this only after the phone's face or fingerprint check passed (§6, Approve). */
  public approve(): Promise<PairingState> {
    return this.machine.approve()
  }

  public cancel(): Promise<PairingState> {
    return this.machine.cancel()
  }

  /** While a pairing waits for the agent's registration and rotation, re-list its entry (#1060 finding 11). */
  public async poll(): Promise<PairingState> {
    if (this.machine.state.phase === 'awaitingEnrolment') {
      this.writeWaitingAgain()
      return this.machine.checkEnrolment()
    }
    return this.machine.tick()
  }

  /** Settles once the last confirmed pairing has been written (for callers and tests that need its outcome). */
  public settled(): Promise<PersistOutcome | undefined> {
    return this.persisting
  }

  /**
   * The screen is gone (left, or the app is locking): a reconcile may take the waiting pairing up from its row.
   * Remembered, because the screen can go while the grant is still being sent, before this pairing has a key to be
   * marked by: the grant then lands with no screen, and the pairing must not be marked as driven by one.
   */
  public release(): void {
    this.released = true
    // The last chance to leave a row for a pairing whose row could not be written while the screen was there.
    this.writeWaitingAgain()
    this.noLongerDriven()
  }

  /** The waiting row's write, once more, if it has not succeeded yet and the pairing is still waited on. */
  private writeWaitingAgain(): void {
    const unwritten = this.waitingUnwritten
    if (unwritten && this.machine.state.phase === 'awaitingEnrolment')
      this.afterWrites(() => this.writeWaiting(unwritten))
  }

  private async writeWaiting(snapshot: EnrolmentSnapshot): Promise<PersistOutcome> {
    this.waitingUnwritten = snapshot
    const outcome = await this.recordWaiting(snapshot)
    if (this.waitingUnwritten === snapshot) this.waitingUnwritten = undefined
    return outcome
  }

  private noLongerDriven(): void {
    if (this.waitingSubject) this.ports.live?.delete(this.waitingSubject)
  }

  /**
   * One more write of this pairing, after the ones before it. A write that failed does not stop the ones after it: a
   * waiting row that could not be written must not keep a confirmed agent from being recorded.
   */
  private afterWrites(write: () => Promise<PersistOutcome | undefined>): void {
    this.persisting = this.persisting.then(write, write)
  }

  private transition(state: PairingState): void {
    if (state.phase === 'awaitingEnrolment') {
      // The VTA holds an entry from here on. It is recorded at once, as "Not finished" with the pairing as it stands,
      // so that leaving the screen, a lock or a restart cannot leave the phone without a row for it.
      if (state.subject) {
        const snapshot = state
        this.waitingSubject = state.subject
        this.pairingId = pairingIdOf(state.subject, state.grantedAt)
        if (!this.takenUp && !this.released) this.ports.live?.add(state.subject)
        this.afterWrites(() => this.writeWaiting(snapshot))
      }
    }
    if (state.phase === 'confirmed') {
      const agent = state.agent
      this.afterWrites(() => this.persist(agent))
    } else if ('cleanup' in state && state.cleanup) {
      const cleanup = state.cleanup
      const choice = this.choice
      // An entry that differs from the grant (a later expiry, another context or capability, a key scope) may hold
      // more than the owner approved: it is removed now. Recorded first, so that a removal that cannot be done, or is
      // not confirmed, leaves the "Not finished" row with its Remove, and the sweep tries again.
      const changed = state.phase === 'failed' && state.reason === 'rotation-lost-limits'
      this.afterWrites(async () => {
        const recorded = await this.recordLeftover(cleanup, choice)
        if (!changed || recorded.state !== 'notFinished' || !this.ports.removeLeftover) return recorded
        const gone = await this.ports.removeLeftover(cleanup.subject).then(
          (r) => r.ok === true,
          () => false
        )
        return gone ? { ...recorded, removed: true as const } : recorded
      })
    }
    if (state.phase !== 'awaitingEnrolment') {
      // No screen is driving it any more, but only once what it came to is written: a reconcile that took the waiting
      // row up before its ended row was there could still confirm a pairing the owner cancelled.
      const done = () => this.noLongerDriven()
      void this.persisting.then(done, done)
    }
    this.onState?.(state)
  }

  /**
   * Keep a row for a pairing whose grant landed and whose agent is awaited: "Not finished" from the grant's own time
   * (its ten minutes count from then), under the key the entry was made for, with the pairing as it stands. A row
   * already there for that key that is neither pairing nor unfinished is kept, as for a leftover, except one whose
   * access has ended (revoked, expired, or its entry gone: {@link replaceableByNewPairing}): that agent is pairing
   * again, and its record is replaced, starting fresh; only a revoked one's revoke time is kept, as
   * `previousRevokedAt`. A connected agent's record, or one whose revoke is not confirmed, is never written over.
   */
  private async recordWaiting(snapshot: EnrolmentSnapshot): Promise<PersistOutcome> {
    const subject = snapshot.subject as string
    const rotated = await this.ports.connections.findByKey(subject)
    if (rotated && rotated.id !== subject) return { state: 'kept', subject }
    const row: AgentConnection = {
      ...leftoverRecordFor(
        {
          vtaDid: snapshot.vtaDid,
          subject,
          ...(snapshot.deviceId ? { deviceId: snapshot.deviceId } : {}),
          expiresAt: snapshot.scope.expiresAt,
        },
        snapshot.choice,
        snapshot.grantedAt
      ),
      pairingInFlight: snapshot as unknown as Record<string, unknown>,
      pairingId: pairingIdOf(subject, snapshot.grantedAt),
    }
    let wrote = row
    const written = await this.ports.connections.upsert(subject, (current) => {
      if (current && current.state !== 'pairing' && !replaceableByNewPairing(current, this.ports.clock()))
        return current
      wrote = withHistory(row, historyOf(current))
      return wrote
    })
    return written === wrote ? { state: 'waiting', subject } : { state: 'kept', subject }
  }

  /** A pairing the owner ended before it could be recorded: "Not finished" under the key the entry has now. */
  private endedInstead(agent: ConfirmedAgent): Promise<PersistOutcome> {
    return this.recordLeftover(
      { vtaDid: agent.vtaDid, subject: agent.agentDid, deviceId: agent.deviceId, expiresAt: agent.expiresAt },
      this.choice
    )
  }

  /** The waiting row of this pairing, dropped once the pairing is recorded under another key. Only a waiting row. */
  private async dropWaitingRow(recordedUnder: string): Promise<void> {
    const waiting = this.waitingSubject
    if (!waiting || waiting === recordedUnder) return
    const row = await this.ports.connections.get(waiting)
    if (row?.state === 'notFinished' && row.pairingInFlight !== undefined) await this.ports.connections.remove(waiting)
  }

  /**
   * The history this pairing's record keeps (`previousRevokedAt`), read before it is written: when the agent "Connect
   * again" was pressed on was revoked, or the time this pairing's own waiting row kept from a revoked record it
   * replaced under the same key. An expired row leaves none: an expiry is not a revoke.
   */
  private async historyBeforeThisPairing(): Promise<string | undefined> {
    const { connections } = this.ports
    const from = this.choice?.againFrom
    const old = from ? await connections.get(from) : undefined
    const revokedAt = old ? revokedAtOf(old) : undefined
    if (revokedAt) return revokedAt
    const waiting = this.waitingSubject ? await connections.get(this.waitingSubject) : undefined
    return waiting?.pairingInFlight !== undefined && pairingIdOfRecord(waiting) === this.pairingId
      ? waiting.previousRevokedAt
      : undefined
  }

  /**
   * "Connect again" (`againFrom`), once this pairing's new record is active under another key: the old row is dropped,
   * so the list keeps one row for the agent. Not before: a record that never becomes active ends "Not finished" and is
   * swept, and the old row stays. Only this pairing's record (`activated`), and only while the old row's access has
   * ended (Revoked, Expired or Access ended); a connected agent's row, or one whose revoke is not confirmed, is never removed from
   * here, whatever `againFrom` names. Known from the choice, which a pairing taken up from its row reads back from the
   * kept snapshot; a grant issued later by a reconcile with no pairing in hand drops nothing, and the old row stays.
   */
  private async dropAgainFrom(activated: AgentConnection): Promise<void> {
    const { connections, clock } = this.ports
    const from = this.choice?.againFrom
    if (!from || from === activated.id || !this.pairingId || pairingIdOfRecord(activated) !== this.pairingId) return
    const old = await connections.get(from)
    if (old && accessEnded(old, clock())) await connections.remove(from)
  }

  private async persist(agent: ConfirmedAgent): Promise<PersistOutcome> {
    const { connections, access, clock } = this.ports
    let record: AgentConnection = {
      ...recordFor(agent, clock()),
      ...(this.pairingId ? { pairingId: this.pairingId } : {}),
    }
    // Everything of the new record is this pairing's: nothing of a record it replaces is kept but `previousRevokedAt`.
    const history = await this.historyBeforeThisPairing()
    let fresh = withHistory(record, history)
    // The gate and the write, in one step under the pairing's lock (`recordConfirmed`), from the pairing's records
    // read afresh inside it: the pairing is claimed for this confirmation unless it is ended (the owner's Remove, the
    // 10-minute pass, or the driver gave it up), and the record is written while that stands. It is asked by the
    // pairing's identity, so it holds whatever became of the pairing's row since this check of the entry began:
    // marked, renamed, or gone.
    // - Ended: the agent is not connected, and is recorded "Not finished" under the key its entry has now, so Remove
    //   and the pass reach it.
    // - Given up under any key: that record is kept, and the fact says ended from here on.
    // - A record of this pairing alive under another key, or one holding this key as the one it uses now (recorded
    //   before the agent changed its key again): it is kept, and only the stale waiting row goes.
    const pairingId = this.pairingId
    const decided = await recordConfirmed(this.ports.pairings, pairingId, connections, record.id, () =>
      connections.upsert(record.id, (current) => {
        // A record already there for this agent that is not a leftover is kept: the pairing was recorded before, and
        // a waiting row taken up a second time (the app stopped between the two writes below) must not start it over.
        // A record whose access has ended (revoked, expired, or its entry gone) is not kept: the agent paired again
        // with the same key, and the new record replaces it, starting fresh. A connected agent's record, reachable or
        // not, and one whose revoke is not confirmed, are kept.
        if (current && !replaceableByNewPairing(current, clock())) return current
        // The same question as the step's, asked again of the record as the write finds it: a row renamed onto this
        // key outside the pairing's lock since the step's read is not written over either.
        if (current && givenUpUnder(current, pairingId)) return current
        fresh = withHistory(record, historyOf(current) ?? history)
        return fresh
      })
    )
    if (decided.outcome === 'ended') return this.endedInstead(agent)
    if (decided.outcome === 'givenUp') {
      await this.dropWaitingRow(decided.id)
      return { state: 'notFinished', subject: decided.id }
    }
    if (decided.outcome === 'kept') {
      await this.dropWaitingRow(decided.id)
      return { state: 'kept', subject: decided.id }
    }
    const written = decided.written
    // The confirmed record first, the waiting row second: stopped in between, the phone has both rows, never none.
    await this.dropWaitingRow(record.id)
    if (written !== fresh) {
      if (written?.state !== 'notFinished') return { state: 'kept', subject: record.id }
      // Given up before this confirmation came: it is an ended pairing's, and the fact says so from here on.
      await this.giveUpPairing(written)
      return { state: 'notFinished', subject: record.id }
    }
    record = fresh
    this.handles = [...this.handles, { handle: record.handle, keys: [record.id, record.agentDid], revoked: false }]
    if (record.pendingContexts.length > 0) {
      // `undefined`: the pairing's own entry was just written, so no expiry check applies here (completeEnrolment).
      const done = await completeEnrolment(access, agent, record.memoryContexts, undefined)
      const pendingContexts = done.complete ? [] : done.missing
      record = (await connections.update(record.id, (r) => ({ ...r, pendingContexts }))) ?? {
        ...record,
        pendingContexts,
      }
    }
    return this.issueGrant(record)
  }

  /**
   * Record what an ended pairing left at the VTA as "Not finished". A record already there for that subject that is
   * neither pairing nor unfinished (a connected agent's) is kept as it is: the leftover is never written over it. The
   * decision is taken inside `upsert`, from the record as it is when the leftover would be written, so a grant step
   * 7.10 or another writer stores meanwhile is seen and kept.
   */
  private async recordLeftover(
    cleanup: PairingCleanup,
    choice: AgentConnectChoice | undefined
  ): Promise<PersistOutcome> {
    // By either key: after a rotation (§3.9) a connected agent's record keeps its first key as `id` and holds the
    // current one as `agentDid`. A leftover keyed by a connected agent's current key would offer "Remove", which
    // revokes by subject: the connected agent's live entry.
    // That record is another record's (its own lock), so this read is outside the write's lock; a rotation onto a
    // fresh pairing's subject in between would need the agent to rotate onto a key it is pairing with now.
    const rotated = await this.ports.connections.findByKey(cleanup.subject)
    if (rotated && rotated.id !== cleanup.subject) return { state: 'kept', subject: cleanup.subject }
    // A `pairing` record may be written over: it is written only after `confirmed`, and every cleanup-carrying phase
    // comes before confirmation, so a cleanup for a subject already at `pairing` would come from a new pairing of that
    // key. Anything further along (a connected, expired, revoking or revoked agent) is kept as it is.
    const plain: AgentConnection = {
      ...leftoverRecordFor(cleanup, choice, this.ports.clock()),
      ...(this.pairingId ? { pairingId: this.pairingId } : {}),
    }
    // The waiting row, when the leftover is to be kept under another key (the entry moved): its ten minutes go on
    // counting from the grant, not from now.
    const waiting =
      this.waitingSubject && this.waitingSubject !== cleanup.subject
        ? await this.ports.connections.get(this.waitingSubject)
        : undefined
    let leftover = waiting?.pairingInFlight !== undefined ? { ...plain, createdAt: waiting.createdAt } : plain
    const written = await this.ports.connections.upsert(cleanup.subject, (current) => {
      if (current && current.state !== 'pairing' && current.state !== 'notFinished') return current
      // Over this pairing's own waiting row: the grant's time stays, and so does what finds the entry after a key
      // swap (marked ended, so it is never taken up again), for an entry Keyring cannot name yet.
      if (current?.pairingInFlight !== undefined)
        leftover = withHistory(
          {
            ...plain,
            createdAt: current.createdAt,
            pairingInFlight: { ...current.pairingInFlight, phase: PAIRING_ENDED },
          },
          current.previousRevokedAt
        )
      return leftover
    })
    if (written !== leftover) return { state: 'kept', subject: cleanup.subject }
    await this.dropWaitingRow(cleanup.subject)
    return { state: 'notFinished', subject: cleanup.subject }
  }

  /**
   * Take up the pairings no screen is driving, from their rows (after the screen was left, a lock or a restart).
   *
   * - **Still inside its ten minutes:** the pairing goes on where it was. One check of the entry: confirmed, it is
   *   recorded as connected; changed, it is removed; still waited on, the row stays.
   * - **Past them, or ended:** nothing is confirmed any more. If the entry moved to a key the row does not name and
   *   the VTA's stamp finds exactly one, the row is made to name it, so that Remove and the sweep reach it.
   */
  private async takeUpWaiting(): Promise<void> {
    for (const record of await this.ports.connections.list()) {
      if (record.state !== 'notFinished' || record.pairingInFlight === undefined) continue
      // A row made through another VTA than the one linked now is not asked about.
      if (belongsToOtherVta(record, this.ports.vtaDid)) continue
      const snapshot = readEnrolmentSnapshot(record.pairingInFlight)
      if (snapshot?.subject && this.ports.live?.has(snapshot.subject)) continue
      if (snapshot?.subject && snapshot.subject === record.id) {
        // Read for each row: the ones before it took their time. The ten minutes are this phone's clock's; a clock
        // now behind the grant's own time says nothing about them, so such a row is left as it is this time.
        const waited = this.ports.clock() - snapshot.grantedAt
        if (waited < 0) continue
        // A pairing the owner ended is not taken up, however young: its row is made to name the entry instead.
        const ended = (await this.ports.pairings?.get(pairingIdOf(snapshot.subject, snapshot.grantedAt))) === 'ended'
        if (waited < NOT_FINISHED_AFTER_MS && !ended) {
          const driver = await AgentConnectDriver.create(this.ports)
          await driver.takeUp(snapshot)
          continue
        }
      }
      await this.nameMovedEntry(record)
    }
  }

  /** One check of a waiting pairing taken up from its row; what it comes to is recorded as for a live one. */
  private async takeUp(snapshot: EnrolmentSnapshot): Promise<void> {
    this.takenUp = true
    this.choice = snapshot.choice
    this.waitingSubject = snapshot.subject
    this.pairingId = snapshot.subject ? pairingIdOf(snapshot.subject, snapshot.grantedAt) : undefined
    this.machine.resume(snapshot)
    await this.machine.checkEnrolment().catch(() => undefined)
    // A write that failed leaves the row as it was, for the next reconcile; it does not stop the other rows' turn.
    await this.persisting.catch(() => undefined)
  }

  /**
   * A row that names `K_t` while the entry has moved: find the entry by the VTA's stamp in the whole list, read to
   * its end, and make the row name it. Exactly one or nothing is done; `K_t` still listed, nothing is done either.
   * Never over a record already kept for that key: if one is there and is not a leftover, the pairing was recorded
   * as connected, and only the stale row goes.
   */
  private async nameMovedEntry(record: AgentConnection): Promise<void> {
    const known = readPairingStamp(record.pairingInFlight)
    if (!known || known.subject !== record.id) return
    const listing = await accessEntryReader(this.ports.access).all?.()
    if (!listing || !listing.reachable || !listing.complete) return
    const stamped = stampedEntries(listing.entries, known)
    if (stamped.stillUnderKt || stamped.candidates.length !== 1) return
    const [entry] = stamped.candidates
    // By either key, as for a leftover: a connected agent's record keeps its first key as `id` and holds the one it
    // uses now as `agentDid`. A row named after that key would offer "Remove" on the connected agent's own entry.
    // Such a record means the pairing was recorded as connected, so only the stale row goes.
    const held = await this.ports.connections.findByKey(entry.subject)
    if (held && held.id !== entry.subject) {
      await this.ports.connections.remove(record.id)
      return
    }
    const { pairingInFlight: _dropped, ...rest } = record
    const pairingId = pairingIdOfRecord(record)
    const moved: AgentConnection = {
      ...rest,
      // The row keeps its pairing's identity under its new key, also one kept before rows carried it.
      ...(pairingId ? { pairingId } : {}),
      id: entry.subject,
      agentDid: entry.subject,
      deviceId: entry.deviceId ?? '',
      ...(entry.expiresAt ? { expiresAt: entry.expiresAt } : {}),
      lastReconciledAt: iso(this.ports.clock()),
    }
    const written = await this.ports.connections.upsert(entry.subject, (current) => current ?? moved)
    // The row has done its work when the entry's key has a row of this same pairing (written just now, or left by a
    // stop before this one was dropped), or a record that is not a leftover. A leftover of another pairing under that
    // key is not written over, and this row stays.
    const samePairing = written !== undefined && pairingIdOfRecord(written) === pairingIdOfRecord(record)
    if (written === moved || samePairing || (written && written.state !== 'notFinished'))
      await this.ports.connections.remove(record.id)
  }

  /** Issue and store the VDC grant (step 7.3, §3.4); `active` only once it is stored (#1060 finding 19). */
  private async issueGrant(record: AgentConnection): Promise<PersistOutcome> {
    const { clock, vdcSign, connections } = this.ports
    // The point of no return, decided before anything is signed: from here the owner's Remove changes nothing for this
    // pairing. If the owner ended it first (a claim that outlived its ten minutes, then Remove), nothing is signed and
    // the record becomes "Not finished". A decision that could not be made (the fact not written) signs nothing
    // either: the record stays `pairing`, and the next reconcile asks again.
    let may: boolean
    try {
      may = await mayBecomeActive(this.ports.pairings, record.pairingId)
    } catch {
      return { state: 'pairing', reason: 'vdc' }
    }
    if (!may) {
      // Only this pairing's record, and only while it still reads `pairing`: whatever another writer made of it
      // meanwhile is kept.
      await connections.update(record.id, (r) =>
        stillPairing(r, record) ? { ...r, state: 'notFinished', lastReconciledAt: iso(clock()) } : r
      )
      return { state: 'notFinished', subject: record.id }
    }
    try {
      const keyId = await (this.ports.signingKeyIdOf ?? personaSigningKeyId)(record.ownerPersonaDid)
      const unsigned = buildVdcGrant({
        personaDid: record.ownerPersonaDid,
        agentDid: record.agentDid,
        scope: vdcScopeOf(record),
        now: clock(),
        ...(record.expiresAt ? { entryExpiresAt: record.expiresAt } : {}),
      })
      const grant = await issueVdc(unsigned, vtaVdcSigner(vdcSign, keyId))
      // Written onto the record as it is NOW, not as it was read before signing: step 7.10's reconcile may have recorded
      // a changed key meanwhile. Only this pairing's record, still `pairing`, becomes active: one the driver gave up
      // meanwhile reads "Not finished", and one another pairing put in its place carries another identity.
      // Under the pairing's lock, asking the fact in the same step (`writeActive`): a pairing ended meanwhile is not
      // made active, and its record becomes "Not finished" as when the owner was first.
      const write = () =>
        connections.update(record.id, (r) =>
          stillPairing(r, record)
            ? {
                ...r,
                state: 'active',
                vdcGrant: grant as unknown as Record<string, unknown>,
                lastReconciledAt: new Date(clock()).toISOString(),
              }
            : r
        )
      const written = await writeActive(this.ports.pairings, record.pairingId, async () => ({ record: await write() }))
      if (!written) {
        await connections.update(record.id, (r) =>
          stillPairing(r, record) ? { ...r, state: 'notFinished', lastReconciledAt: iso(clock()) } : r
        )
        return { state: 'notFinished', subject: record.id }
      }
      const active = written.record
      if (!active || active.state !== 'active') return { state: 'pairing', reason: 'vdc' }
      // "Connect again" under a new key: the ended agent's old row goes, now that the new record is active. A removal
      // that fails leaves the old row, and the agent is still active.
      await this.dropAgainFrom(active).catch(() => undefined)
      return { state: 'active' }
    } catch (error) {
      // Said where a release build keeps it, by name only (Brendan's side, 01:54Z): a grant that cannot be issued left
      // the record `pairing` with no line, so an agent was never introduced and nothing said why (283.9).
      releaseWarn(
        `[ConnectedAgents:Pairing] the grant was not issued: ${error instanceof Error ? error.name : typeof error}`
      )
      return { state: 'pairing', reason: 'vdc' }
    }
  }

  /**
   * Records still `pairing` (their grant was not issued): issue it now, or, ten minutes after the pairing, mark them
   * "Not finished" (§3.10) and give their pairing up. Asked where the VDC policy is asked: app start, opening the list
   * or the details (§3.4).
   *
   * **Giving up is asked at every reconcile until it is written.** The record's "Not finished" and the pairing's fact
   * `ended` (which is what offers Remove for the row) are two writes; the second can fail, or the app can stop
   * between them. So every reconcile also visits the records that first write leaves ({@link neverBecameActive}) and
   * gives their pairing up again ({@link giveUpPairing}). The answer says how many could not be decided this time.
   */
  public async reconcilePairing(): Promise<{ endsNotWritten: number }> {
    await this.takeUpWaiting()
    const now = this.ports.clock()
    const records = await this.ports.connections.list()
    // Facts a day old go, never one whose pairing still has a row or a record.
    const inUse = new Set(records.map(pairingIdOfRecord).filter((id): id is string => id !== undefined))
    await this.ports.pairings?.prune(now, inUse).catch(() => undefined)
    let endsNotWritten = 0
    for (const record of records) {
      // A pairing row made through another VTA than the one linked now is left as it is: that VTA is not asked, and
      // the row is neither finished, marked "Not finished" nor given up from here.
      if (belongsToOtherVta(record, this.ports.vtaDid)) continue
      if (neverBecameActive(record, now)) {
        if (!(await this.giveUpPairing(record))) endsNotWritten += 1
        continue
      }
      if (record.state !== 'pairing' || record.vdcGrant) continue
      const outcome = await this.issueGrant(record)
      if (outcome.state === 'active') continue
      if (now - Date.parse(record.createdAt) >= NOT_FINISHED_AFTER_MS) {
        // The record's own write is part of the step: under the pairing's lock, and only for this pairing's record
        // while it still reads `pairing` with no grant.
        const mark = () =>
          this.ports.connections.update(record.id, (r) =>
            stillPairing(r, record) && !r.vdcGrant ? { ...r, state: 'notFinished', lastReconciledAt: iso(now) } : r
          )
        if (!(await this.giveUpPairing(record, mark))) endsNotWritten += 1
      }
    }
    return { endsNotWritten }
  }

  /**
   * Give up the pairing `record` belongs to (`pairingFacts.ts` `giveUp`): after `mark`, when one is given, and only
   * if no record of that pairing reads `pairing` or `active` at that moment, read afresh under the pairing's lock.
   * So it does not matter when `record` was listed: a record of the pairing that a confirmation has since made a
   * connected agent's stops it. False when a write failed; the next reconcile asks again.
   */
  private async giveUpPairing(record: AgentConnection, mark?: () => Promise<unknown>): Promise<boolean> {
    const pairingId = pairingIdOfRecord(record)
    try {
      await giveUp(this.ports.pairings, pairingId, async () => {
        await mark?.()
        if (!pairingId) return false
        const now = await this.ports.connections.list()
        return now.some((r) => alive(r, pairingId))
      })
      return true
    } catch {
      return false
    }
  }
}

/**
 * A record the ten-minute rule left, or one like it: "Not finished", with no grant, past its ten minutes, and not a
 * waiting row (it keeps no pairing to take up). Its pairing is given up at every reconcile until the fact says so.
 */
function neverBecameActive(record: AgentConnection, now: number): boolean {
  return (
    record.state === 'notFinished' &&
    !record.vdcGrant &&
    record.pairingInFlight === undefined &&
    now - Date.parse(record.createdAt) >= NOT_FINISHED_AFTER_MS
  )
}
