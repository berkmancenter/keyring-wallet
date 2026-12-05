/**
 * Step 7.7's actions on a connected agent (docs/plans/agent-connect-plan.md §3.15 items 4 and 5, §3.10, §7.7): change
 * its memories, restore drifted access, finish a pending memory, extend a temporary agent, and remove one that has
 * ended. Revoke is step 7.10's (`revokeAgentConnection`), not here: Remove takes it as a port, and until step 7.10 is
 * on the branch, Remove of an agent the VTA still lists fails with `revokeUnavailable` and drops nothing.
 *
 * Every write to the agent's entry is computed from the entry as read just before it, never from the record, and the
 * entry is read back after it: the VTA, not the call, decides what was applied (§3.15 item 4, "read back after each").
 * Every write to the record goes through the store's one lock per record (`update`), since step 7.10's reconcile and
 * the driver write the same records.
 *
 * The owner's decisions are the screens': the biometric before a widening and an extension, the confirmation before a
 * narrowing and a restore. These functions assume them made.
 *
 * @module connected-agents/actions
 */

import type { AgentAccessPort, AccessEntry } from './carriage'
import { completeEnrolment } from './carriage'
import type { ConnectionRecords } from './driver'
import { entryLive } from './entryRead'
import { AGENT_CONTEXT_PREFIX, MEMORY_COUNT_MAX_PAGES, MEMORY_DELETE_TASK, MEMORY_LIST_TASK } from './memories'
import { type PairingFacts, endPairing, pairingIdOfRecord } from './pairingFacts'
import { personaSigningKeyId, type SigningKeyIdOf } from './driver'
import { MEMORY_WRITE, NO_MEMORY_CAPABILITIES, NOT_FINISHED_AFTER_MS, TEMPORARY_GRANT_MS, expiryIso } from './pairing'
import { expiresAtMs, memoryDrift, roomContextsOf, statusOf } from './status'
import { keyConfirmed } from './chat/introduce'
import { sendStoredGrant } from './grantSend'
import { belongsToOtherVta } from './revoke'
import type { AgentConnection } from './types'
import { buildVdcGrant, issueVdc, vdcScopeOf, vtaVdcSigner, type VdcSignPort } from './vdc'

/** Why an action did not do what was asked. Each is a fact for the screen to word (§6), not words. */
export type ActionFailure =
  /** No record with that id. */
  | 'noRecord'
  /** The record's status does not offer this action (for example, Extend on a persistent agent). */
  | 'notOffered'
  /** The VTA does not list the agent's entry, or listed only part of the access list. */
  | 'notListed'
  /**
   * The VTA still lists the entry, but its own `expiresAt` has passed: the agent's access has ended (`entryLive`), and
   * nothing was sent, since an update would revive it.
   */
  | 'expired'
  /** The VTA could not be reached, or refused the write. */
  | 'unreachable'
  /** The write was sent, and the entry read back does not show it. */
  | 'notApplied'
  /**
   * A change of memories whose memories the entry read back shows as asked, and whose capability change (D61's
   * `memory-write`, given with a first memory or taken back with the last) it does not: the write landed in part, or
   * was sent in two and the second failed. The record takes what the VTA lists, memories and capabilities, so it never
   * says less than the entry holds and the memory shown is the one the VTA applies. A take-back left so is finished by
   * the next change of that agent's memories and by the reconcile (`finishTakeBacks`).
   */
  | 'capabilitiesNotApplied'
  /** The change would leave the entry with no context, which an agent's entry cannot have. */
  | 'lastMemory'
  /** The entry was extended, and the new VDC could not be issued: the record keeps its old one. */
  | 'vdc'
  /** The VTA still lists the entry, and step 7.10's revoke is not here to remove it. */
  | 'revokeUnavailable'
  /** Step 7.10's revoke ran, and a full listing does not show the entry gone. */
  | 'revokeNotConfirmed'
  /**
   * An unfinished pairing's Remove asks the VTA by the record's key alone (never by its device, whose entries may be a
   * newer pairing's), and an entry that rotated to another key would not be listed: an empty listing does not show it
   * gone, and the record is kept until its entry's recorded expiry has passed (with none recorded, until it is revoked).
   */
  | 'goneUnproven'
  /** The record belongs to a VTA other than the one linked now: nothing was asked and nothing changed. */
  | 'otherVta'

export type ActionResult = { ok: true } | { ok: false; code: ActionFailure }

/** Step 7.10's revoke of one agent's entry, as Remove needs it: `gone` only when a full listing no longer shows it. */
/** The records the actions read and write: the driver's, and dropping one (`AgentConnectionStore.remove`). */
export type ActionRecords = ConnectionRecords & { remove(id: string): Promise<void> }

export type RevokeEntryPort = (record: AgentConnection) => Promise<{ gone: boolean }>

export type ActionPorts = {
  clock: () => number
  /** The VTA `access` asks (the one linked now). A record with a `vtaDid` that differs is not removed here. */
  vtaDid?: string
  access: AgentAccessPort
  connections: ActionRecords
  /** `keys/sign-document/0.1` on the owner's VTA, for Extend's new VDC (step 7.3). */
  vdcSign: VdcSignPort
  signingKeyIdOf?: SigningKeyIdOf
  /** Step 7.10's revoke (#1077). Absent until it is on the branch. */
  revokeEntry?: RevokeEntryPort
  /** What is known of each pairing as a whole (`pairingFacts.ts`), shared with the driver. Absent: nothing is kept. */
  pairings?: PairingFacts
  /**
   * The persona contexts of the agent's rooms, which its entry may hold (§3.15 item 5). Default: the record's
   * `rooms[].personaContext` (`roomContextsOf`, fb-P1c).
   */
  roomContextsOf?: (record: AgentConnection) => readonly string[]
  /**
   * A task on the owner's VTA about its own memories (`vta/memory/list/0.3`, `vta/memory/delete/0.3`), for clearing an
   * agent's own context once its last memory is gone (`clearOwnContext`). Absent: nothing is cleared, and the record
   * keeps its flag.
   */
  memoryTask?: (type: string, payload: Record<string, unknown>) => Promise<unknown>
  /**
   * Send the record's stored grant to the agent (`AgentControl.sendVdcGrant`), once Extend has stored a new one, so the
   * agent holds the grant that ends at the new time (GTZW-ARKP). Absent: the grant waits in the record.
   */
  sendVdcGrant?: (id: string) => Promise<unknown>
}

/** What `clearOwnContext` came to. */
export type ClearOwnContextOutcome =
  /** Every own context was listed in full and each live item in it deleted: the flag is cleared. */
  | 'cleared'
  /** Nothing to clear: no flag, or the agent has a memory again (the flag is cleared then too). */
  | 'none'
  /**
   * Not done yet, and the flag stays for the reconcile: the VTA still lists `memory-write` for the agent (or does not
   * state its capabilities, or does not list its entry), or a listing or a delete failed.
   */
  | 'notYet'

const ok: ActionResult = { ok: true }

const fail = (code: ActionFailure): ActionResult => ({ ok: false, code })
const iso = (ms: number) => new Date(ms).toISOString()

/** The contexts an entry holds (none when its `act` is anything but a context list). */
export function heldContexts(entry: AccessEntry): string[] {
  return entry.act?.stated === 'contexts' ? [...(entry.act.contexts ?? [])] : []
}

/** The agent's own contexts (§3.3: `keyring-agent-…`, made for an agent connected with no memory): never a memory. */
export function ownContextsOf(record: AgentConnection): string[] {
  return record.contexts.filter((c) => c.startsWith(AGENT_CONTEXT_PREFIX) && !record.memoryContexts.includes(c))
}

/**
 * The contexts the record's entry may hold besides its memories: the agent's own context (a memoryless agent's, §3.3),
 * which is any bound context that is not a memory, and the persona contexts of its rooms.
 */
export function allowedBesideMemories(record: AgentConnection, rooms: readonly string[] = []): string[] {
  return [...record.contexts.filter((c) => !record.memoryContexts.includes(c)), ...rooms]
}

/**
 * The agent's entry, found by its device when it registered and by its current key (§3.9: `agentDid`), as the
 * carriage finds it. Undefined when the VTA lists none, or listed only part of the access list.
 */
async function entryOf(access: AgentAccessPort, record: AgentConnection): Promise<AccessEntry | undefined> {
  const found = await access.findAgentEntries({
    ...(record.deviceId ? { deviceId: record.deviceId } : {}),
    subject: record.agentDid,
  })
  const match =
    (record.deviceId ? found.matches.find((m) => m.deviceId === record.deviceId) : undefined) ??
    found.matches.find((m) => m.entry.subject === record.agentDid)
  if (match) return match.entry
  return undefined
}

export class AgentActions {
  public constructor(private readonly ports: ActionPorts) {}

  /** Add one memory (§3.15 item 4, D34). The screen has named every room and taken the biometric decision. */
  public widen(id: string, memoryId: string): Promise<ActionResult> {
    return this.changeMemories(id, (held) => (held.includes(memoryId) ? held : [...held, memoryId]), {
      add: [memoryId],
      remove: [],
    })
  }

  /** Remove one memory (§3.15 item 4): `acl/revoke` 0.3 `{kind: "act"}`, sent to the VTA at once. */
  public narrow(id: string, memoryId: string): Promise<ActionResult> {
    return this.changeMemories(id, (held) => held.filter((c) => c !== memoryId), { add: [], remove: [memoryId] })
  }

  /**
   * Narrow a drifted entry back to what the owner bound (§3.15 item 5: "Restore", one confirmation): its memories,
   * the agent's own context and its rooms' persona contexts. A bound memory the entry lost is not re-added here;
   * that is a widening, with its own decision.
   */
  public async restore(id: string): Promise<ActionResult> {
    const record = await this.ports.connections.get(id)
    if (!record) return fail('noRecord')
    if (record.state !== 'active') return fail('notOffered')
    if (belongsToOtherVta(record, this.ports.vtaDid)) return fail('otherVta')
    const allowed = allowedBesideMemories(record, (this.ports.roomContextsOf ?? roomContextsOf)(record))
    try {
      const entry = await entryOf(this.ports.access, record)
      if (!entry) return fail('notListed')
      // Listed is not live: an expired entry is not narrowed either; the write would be for nothing (`entryLive`).
      if (!entryLive(entry, this.ports.clock())) return fail('expired')
      const held = heldContexts(entry)
      const extra = memoryDrift(record, held, allowed)?.extra ?? []
      if (extra.length === 0) return ok
      const kept = held.filter((c) => !extra.includes(c))
      if (kept.length === 0) return fail('lastMemory')
      await this.ports.access.narrowOrWidenCapabilities({ subject: entry.subject, act: { from: held, to: kept } })
      const after = await entryOf(this.ports.access, record)
      if (!after) return fail('notListed')
      if (heldContexts(after).some((c) => extra.includes(c))) return fail('notApplied')
      await this.touch(id)
      return ok
    } catch {
      return fail('unreachable')
    }
  }

  /**
   * Finish a memory the one-context grant has not reached yet (§7.5, "Try again"): bounded to the memories the owner
   * still has chosen, so a memory removed since is never re-added.
   */
  public async retryPending(id: string): Promise<ActionResult> {
    const record = await this.ports.connections.get(id)
    if (!record) return fail('noRecord')
    if (record.state !== 'active' || record.pendingContexts.length === 0) return fail('notOffered')
    if (belongsToOtherVta(record, this.ports.vtaDid)) return fail('otherVta')
    // An expired agent's memories are not widened: its access has ended, and the widening would be for nothing.
    if (statusOf(record, this.ports.clock()) === 'expired') return fail('notOffered')
    const done = await completeEnrolment(
      this.ports.access,
      { deviceId: record.deviceId, agentDid: record.agentDid, contextsToAdd: record.pendingContexts },
      record.memoryContexts,
      this.ports.clock()
    )
    // The entry itself has expired (listed, past its own expiry): nothing was sent, and the pending memories stay.
    if (!done.complete && done.expired) return fail('expired')
    const pendingContexts = done.complete ? [] : done.missing
    await this.ports.connections.update(id, (r) => ({
      ...r,
      pendingContexts,
      lastReconciledAt: iso(this.ports.clock()),
    }))
    return done.complete ? ok : fail('unreachable')
  }

  /**
   * Extend a temporary agent that has not expired (§7.7): `expiresAt` 4 hours ahead with `acl/update` 0.3, then a new
   * VDC issued and stored at once through `issueVdc` (its delivery to the agent is the chat's, §7.9, #1060 finding 8).
   * The screen has re-asked in the Extend sheet and through the phone's lock. An expired agent is offered "Connect again" instead,
   * never Extend: at VTA 0.87.2 the VTA does not delete an expired entry, it keeps it listed and refuses its sign-in,
   * so `acl/update` would succeed and revive it (d3's measurement, `entryLive`). The record's status and the listed
   * entry's own `expiresAt` must both say it has not ended; an entry already expired is `expired`, and nothing is sent.
   */
  public async extend(id: string): Promise<ActionResult> {
    const { clock, access, connections, vdcSign } = this.ports
    const record = await connections.get(id)
    if (!record) return fail('noRecord')
    const now = clock()
    if (record.grantType !== 'temporary' || statusOf(record, now) === 'expired' || record.state !== 'active')
      return fail('notOffered')
    // Only an agent under the key its pairing confirmed: nothing is written, to the VTA or the record, for any other.
    if (!keyConfirmed(record)) return fail('notOffered')
    if (belongsToOtherVta(record, this.ports.vtaDid)) return fail('otherVta')
    // On a whole second, as a VTA holds it: the read back below is exact, and would never match a time with
    // milliseconds (`expiryIso`).
    const expiresAt = expiryIso(now + TEMPORARY_GRANT_MS)
    try {
      const entry = await entryOf(access, record)
      if (!entry) return fail('notListed')
      if (!entryLive(entry, now)) return fail('expired')
      await access.narrowOrWidenCapabilities({ subject: entry.subject, expiresAt })
      const after = await entryOf(access, record)
      if (!after) return fail('notListed')
      if (after.expiresAt === undefined || Date.parse(after.expiresAt) !== Date.parse(expiresAt))
        return fail('notApplied')
    } catch {
      return fail('unreachable')
    }
    // The entry now ends at the new time: the record says so whatever happens to the VDC.
    await connections.update(id, (r) => ({ ...r, expiresAt, lastReconciledAt: iso(clock()) }))
    try {
      const keyId = await (this.ports.signingKeyIdOf ?? personaSigningKeyId)(record.ownerPersonaDid)
      const unsigned = buildVdcGrant({
        personaDid: record.ownerPersonaDid,
        agentDid: record.agentDid,
        scope: vdcScopeOf(record),
        now: clock(),
        entryExpiresAt: expiresAt,
      })
      const grant = await issueVdc(unsigned, vtaVdcSigner(vdcSign, keyId))
      await connections.update(id, (r) => ({ ...r, vdcGrant: grant as unknown as Record<string, unknown> }))
    } catch {
      return fail('vdc')
    }
    // The new grant goes to the agent now (GTZW-ARKP: it was only stored, and nothing sent it, so the agent kept the
    // grant that ends at the old time). Started, not waited for: Extend's answer does not wait on the carrier.
    sendStoredGrant(this.ports.sendVdcGrant, id)
    return ok
  }

  /**
   * Remove an agent that has ended (§3.10, §7.7): "Expired", "Access ended", "Revoked" or "Not finished". A connected
   * agent is not removed here: that is Revoke (step 7.10).
   *
   * - **Revoked, expired or access ended: this phone's record alone.** No VTA is asked and nothing is revoked. One
   *   plugin on one computer keeps its device, and can keep its key, across pairings, so the entries the VTA lists for
   *   that device or key may belong to a newer pairing that is connected now. Ending them would disconnect that agent.
   * - **Not finished:** the pairing is ended first, then the entry under the record's own key, and only that key, is
   *   revoked if the VTA lists it; never by the device. The record is dropped once that entry is known gone. When
   *   another record on this phone is connected under that key (its `agentDid` or its `id`), a listed entry is that
   *   agent's: it is not revoked, and the unfinished record alone is dropped. If the records cannot be read for that
   *   check, nothing is revoked and the row stays (`revokeNotConfirmed`).
   */
  public async remove(id: string): Promise<ActionResult> {
    const { connections, access, revokeEntry, clock } = this.ports
    const record = await connections.get(id)
    if (!record) return fail('noRecord')
    const status = statusOf(record, clock())
    if (status !== 'expired' && status !== 'accessEnded' && status !== 'revoked' && status !== 'notFinished')
      return fail('notOffered')
    // That VTA's list says nothing about this record: nothing is asked or ended. A row already recorded as revoked has
    // nothing left to conclude, so it is just dropped; an expired or unfinished one stays (its end is only this
    // phone's record and clock).
    if (belongsToOtherVta(record, this.ports.vtaDid)) {
      if (status !== 'revoked') return fail('otherVta')
      await connections.remove(id)
      return ok
    }
    // Revoked, expired or access ended: its access has ended, and what the VTA lists for its device or key may be a
    // newer pairing's.
    if (status !== 'notFinished') {
      await connections.remove(id)
      return ok
    }
    // The owner asked for it to go. An unfinished pairing is ended first, as a fact of the pairing and not of this
    // row: if the removal cannot be shown done below (the entry has moved to a key this row does not name yet), no
    // check of the entry, also one already on its way, may record the agent as connected afterwards, under whatever
    // key. A confirmation asks the same fact in the same step, so one of the two is first: if the confirmation was,
    // the agent is connected, and Remove is not offered for it, as for any connected agent. A claim older than the
    // pairing's ten minutes that has not reached the step to active does not stand in the way; one that has reached
    // it (`connected`) always does.
    const pairingId = pairingIdOfRecord(record)
    if (pairingId && this.ports.pairings) {
      const claimStands = clock() - Date.parse(record.createdAt) < NOT_FINISHED_AFTER_MS
      if ((await endPairing(this.ports.pairings, pairingId, claimStands)) !== 'ended') return fail('notOffered')
    }
    let listed: boolean
    try {
      // By its own key only: the device's entries may be a newer pairing's.
      const found = await access.findAgentEntries({ subject: record.agentDid })
      // A partial listing cannot show the entry gone: treat it as still there.
      listed = !found.complete || found.matches.length > 0
      // Asked by key alone, a complete empty listing misses an entry that rotated to another key. So it proves
      // nothing until the entry's own expiry, recorded with the leftover, has passed: `acl/swap-key` 0.1 preserves it
      // verbatim (`PairingCleanup`).
      if (!listed && expiresAtMs(record) > clock()) return fail('goneUnproven')
    } catch {
      return fail('unreachable')
    }
    if (listed) {
      // The key's entry is a connected agent's (another pairing from the same computer that kept it, or the agent this
      // pairing became under another record): revoking it would disconnect that agent, so only this row goes. Asked
      // here, right before the one revoke it guards, so a Remove that revokes nothing reads no more than it did. A read
      // of the records that fails proves nothing either way: nothing is revoked, the row stays, and the entry is still
      // listed, so "may still have access" is what is true.
      let heldByConnected: boolean
      try {
        heldByConnected = await this.keyHeldByConnected(record)
      } catch {
        return fail('revokeNotConfirmed')
      }
      if (heldByConnected) {
        await connections.remove(id)
        return ok
      }
      if (!revokeEntry) return fail('revokeUnavailable')
      try {
        // With no device the port revokes the one key and lists by it (`revokeEntryPort`): never the device's entries.
        if (!(await revokeEntry({ ...record, deviceId: '' })).gone) return fail('revokeNotConfirmed')
      } catch {
        return fail('unreachable')
      }
    }
    await connections.remove(id)
    return ok
  }

  /**
   * Whether another record on this phone is connected ("Connected", "Connected until" or "Not connected right now")
   * under the key `record.agentDid` names: as its current key (`agentDid`) or its first (`id`).
   */
  private async keyHeldByConnected(record: AgentConnection): Promise<boolean> {
    const now = this.ports.clock()
    for (const other of await this.ports.connections.list()) {
      if (other.id === record.id) continue
      if (other.agentDid !== record.agentDid && other.id !== record.agentDid) continue
      const status = statusOf(other, now)
      if (status === 'connected' || status === 'connectedUntil' || status === 'unreachable') return true
    }
    return false
  }

  /**
   * Remove every unfinished pairing at least 10 minutes old (§3.10: "removes it on its own after 10 minutes if still
   * unrotated"). Best effort: one that cannot be removed now stays listed, with "Remove", and is tried again next time.
   * Answers the ids removed.
   */
  public async sweepNotFinished(): Promise<string[]> {
    const now = this.ports.clock()
    const removed: string[] = []
    for (const record of await this.ports.connections.list()) {
      if (statusOf(record, now) !== 'notFinished') continue
      if (now - Date.parse(record.createdAt) < NOT_FINISHED_AFTER_MS) continue
      // One row that cannot be removed now (the VTA not answering, a write that fails) does not stop the pass.
      const done = await this.remove(record.id).catch(() => undefined)
      if (done?.ok) removed.push(record.id)
    }
    return removed
  }

  /**
   * Finish every take-back of `memory-write` that landed only in part (D61, `capabilitiesNotApplied`): an agent this
   * phone records with no memory, connected and not expired, whose record still lists `memory-read` and
   * `memory-write`. Each is the same change of memories with nothing added or removed, so the rule is the one above,
   * computed from the entry as the VTA lists it now, and it only narrows. Then, for a record whose last memory was
   * taken away (`clearOwnContext`), the agent's own context is cleared once the take-back shows. Best effort, one agent
   * at a time; answers the ids whose take-back, and clear when one was due, are now done.
   */
  public async finishTakeBacks(): Promise<string[]> {
    const now = this.ports.clock()
    const finished: string[] = []
    for (const record of await this.ports.connections.list()) {
      const recorded = record.capabilities ?? []
      let takenBack: boolean | undefined
      if (
        record.state === 'active' &&
        statusOf(record, now) !== 'expired' &&
        record.memoryContexts.length === 0 &&
        recorded.includes(MEMORY_WRITE) &&
        NO_MEMORY_CAPABILITIES.every((c) => recorded.includes(c))
      ) {
        const done = await this.changeMemories(record.id, (held) => held, { add: [], remove: [] }).catch(
          () => undefined
        )
        takenBack = done?.ok === true
      }
      if (record.clearOwnContext && this.ports.memoryTask) {
        const cleared = await this.clearOwnContext(record.id).catch((): ClearOwnContextOutcome => 'notYet')
        // The take-back's own change may have cleared it already ('none' then): done all the same.
        if (cleared === 'notYet' || takenBack === false) continue
        if (cleared === 'cleared' || takenBack) finished.push(record.id)
      } else if (takenBack) finished.push(record.id)
    }
    return finished
  }

  /**
   * Clear the agent's own context once its last memory is gone (Alberto's third follow-up, 2026-12-01). While it had a
   * memory it held `memory-write` (D61), and so could write into its own context, which it keeps; what it wrote there
   * is not a memory the owner chose, and is not kept. Done only once the VTA lists the agent's entry with its
   * capabilities and no `memory-write` among them, or the entry's own expiry has passed (`entryLive`): never while the
   * agent could write again. Each own context is listed in full first (`vta/memory/list/0.3`, `includeValues: false`,
   * every page) and every live item then deleted (`vta/memory/delete/0.3`). The flag is cleared only when every
   * listing was complete and every delete answered; otherwise it stays, and the reconcile tries again
   * (`finishTakeBacks`). The answer to the owner's change does not depend on this.
   */
  public async clearOwnContext(id: string): Promise<ClearOwnContextOutcome> {
    const { connections, memoryTask } = this.ports
    const record = await connections.get(id)
    if (!record?.clearOwnContext) return 'none'
    const dropFlag = async () => {
      await connections.update(id, (r) => {
        if (!r.clearOwnContext) return r
        const { clearOwnContext: _done, ...rest } = r
        return rest
      })
    }
    // A memory given back since: the agent writes again, and its own context is its own once more.
    if (record.memoryContexts.length > 0) {
      await dropFlag()
      return 'none'
    }
    if (!memoryTask || belongsToOtherVta(record, this.ports.vtaDid)) return 'notYet'
    try {
      const entry = await entryOf(this.ports.access, record)
      if (!entry) return 'notYet'
      if (entryLive(entry, this.ports.clock())) {
        const listed = entry.capabilityScope?.stated === 'listed' ? entry.capabilityScope.capabilities : undefined
        if (!listed || listed.includes(MEMORY_WRITE)) return 'notYet'
      }
      let complete = true
      for (const contextId of ownContextsOf(record)) {
        const keys = await liveKeysOf(memoryTask, contextId)
        if (!keys.complete) complete = false
        for (const key of keys.keys) {
          const answer = (await memoryTask(MEMORY_DELETE_TASK, { contextId, key })) as { existed?: unknown } | undefined
          if (typeof answer?.existed !== 'boolean') complete = false
        }
      }
      if (!complete) return 'notYet'
    } catch {
      return 'notYet'
    }
    await dropFlag()
    return 'cleared'
  }

  /**
   * Widen or narrow: compute the entry's new set from what it holds now, write it, read it back, record it.
   *
   * The answer tells the outcomes apart, each from the entry read back after the write, whether or not the write
   * answered (a real VTA client sends a narrowing and a capability change as two writes, the narrowing first, and a
   * write that gets no answer may still have landed):
   * - `ok`: the memories and the capabilities are as asked; the record follows.
   * - `capabilitiesNotApplied`: the memories are as asked and the capabilities are not; the record takes both as the
   *   VTA lists them.
   * - `notApplied` (the write answered) or `unreachable` (it did not, or the read back failed): the memories are not
   *   as asked, and the record is unchanged.
   */
  private async changeMemories(
    id: string,
    target: (held: string[]) => string[],
    change: { add: string[]; remove: string[] }
  ): Promise<ActionResult> {
    const record = await this.ports.connections.get(id)
    if (!record) return fail('noRecord')
    if (record.state !== 'active' || statusOf(record, this.ports.clock()) === 'expired') return fail('notOffered')
    if (belongsToOtherVta(record, this.ports.vtaDid)) return fail('otherVta')
    /** The capability list written with this change, when it changed one. */
    let capabilities: string[] | undefined
    /** Whether the capabilities the change asked for are listed after it (true when it asked for none). */
    let capabilitiesApplied = true
    try {
      const entry = await entryOf(this.ports.access, record)
      if (!entry) return fail('notListed')
      // Listed is not live: an entry whose own expiry has passed is not changed (`entryLive`).
      if (!entryLive(entry, this.ports.clock())) return fail('expired')
      const held = heldContexts(entry)
      const to = target(held)
      if (to.length === 0) return fail('lastMemory')
      const same = to.length === held.length && to.every((c) => held.includes(c))
      // An agent with no memory lists `memory-read` and not `memory-write` (`NO_MEMORY_CAPABILITIES`, D61).
      // - The owner's approved change that gives such an agent its first memory also gives it exactly `memory-write`,
      //   in the same write, so it can read and change that memory as the sheet says. "Such an agent" is one this
      //   phone records with no memory: an entry that lists `memory-read` alone for another reason is not widened.
      // - The change that takes an agent's last memory away takes `memory-write` back, so it is again an agent with
      //   no memory. That only narrows, and it holds for any agent left with none (one whose entry keeps a room's
      //   context included).
      // Nothing else is ever added, and an entry that lists no `memory-read`, or does not state its capabilities, is
      // left as it is. Both are decided from the entry as the VTA lists it NOW, not from whether the contexts still
      // need a write: a take-back whose own write failed is due again on the retry, when the contexts already match.
      const listed = entry.capabilityScope?.stated === 'listed' ? entry.capabilityScope.capabilities : undefined
      const readsMemory = listed !== undefined && NO_MEMORY_CAPABILITIES.every((c) => listed.includes(c))
      const gainsAMemory = change.add.length > 0
      const hadNoMemory = record.memoryContexts.length === 0
      const memoriesLeft = record.memoryContexts.filter((c) => !change.remove.includes(c)).length + change.add.length
      if (readsMemory && listed && gainsAMemory && hadNoMemory && !listed.includes(MEMORY_WRITE))
        capabilities = [...listed, MEMORY_WRITE]
      else if (readsMemory && listed && !gainsAMemory && memoriesLeft === 0 && listed.includes(MEMORY_WRITE))
        capabilities = listed.filter((c) => c !== MEMORY_WRITE)
      /** The write got no answer: what it did is read back below, as for one that answered. */
      let unanswered = false
      if (!same || capabilities)
        await this.ports.access
          .narrowOrWidenCapabilities({
            subject: entry.subject,
            ...(same ? {} : { act: { from: held, to } }),
            ...(capabilities ? { capabilities } : {}),
          })
          .catch(() => {
            unanswered = true
          })
      const after = await entryOf(this.ports.access, record)
      if (!after) return fail(unanswered ? 'unreachable' : 'notListed')
      const now = heldContexts(after)
      if (change.add.some((c) => !now.includes(c)) || change.remove.some((c) => now.includes(c)))
        return fail(unanswered ? 'unreachable' : 'notApplied')
      // The capability change is read back as the contexts are: it is applied only when the VTA lists exactly that
      // set. Either way the record takes what the VTA lists, so it never says less than the entry holds.
      const holds = after.capabilityScope?.stated === 'listed' ? after.capabilityScope.capabilities : undefined
      if (capabilities) {
        const wanted = capabilities
        capabilitiesApplied = !!holds && holds.length === wanted.length && wanted.every((c) => holds.includes(c))
      }
      // What the record keeps is what the VTA lists after the change, whether or not this call wrote it: a change
      // that landed on an earlier try, whose record was never written, is recorded now.
      capabilities = holds ? [...holds] : undefined
    } catch {
      return fail('unreachable')
    }
    await this.ports.connections.update(id, (r) => {
      const memoryContexts = [
        ...r.memoryContexts.filter((c) => !change.remove.includes(c)),
        ...change.add.filter((c) => !r.memoryContexts.includes(c)),
      ]
      const contexts = [
        ...r.contexts.filter((c) => !change.remove.includes(c)),
        ...change.add.filter((c) => !r.contexts.includes(c)),
      ]
      const pendingContexts = r.pendingContexts.filter((c) => !change.remove.includes(c) && !change.add.includes(c))
      // The change that takes the last memory away leaves the agent's own context to be cleared (`clearOwnContext`),
      // in the same write, so a crash before the clear still leaves it due.
      const lastMemoryGone =
        r.memoryContexts.length > 0 && memoryContexts.length === 0 && ownContextsOf({ ...r, memoryContexts }).length > 0
      return {
        ...r,
        memoryContexts,
        contexts,
        pendingContexts,
        ...(capabilities ? { capabilities } : {}),
        ...(lastMemoryGone ? { clearOwnContext: true as const } : {}),
        lastReconciledAt: iso(this.ports.clock()),
      }
    })
    // Best effort: a clear that cannot be done yet (the take-back not shown, the VTA not answering) is the reconcile's.
    await this.clearOwnContext(id).catch(() => undefined)
    return capabilitiesApplied ? ok : fail('capabilitiesNotApplied')
  }

  private async touch(id: string): Promise<void> {
    await this.ports.connections.update(id, (r) => ({ ...r, lastReconciledAt: iso(this.ports.clock()) }))
  }
}

/**
 * Every live item's key in one context (`vta/memory/list/0.3`, `includeValues: false`, every page up to
 * `MEMORY_COUNT_MAX_PAGES`), collected before anything is deleted, so no delete moves a cursor. `complete` is false when
 * the page limit cut the listing short. Throws when the VTA answers without items.
 */
async function liveKeysOf(
  task: NonNullable<ActionPorts['memoryTask']>,
  contextId: string
): Promise<{ keys: string[]; complete: boolean }> {
  const keys: string[] = []
  let cursor: string | undefined
  for (let page = 0; page < MEMORY_COUNT_MAX_PAGES; page++) {
    const answer = (await task(MEMORY_LIST_TASK, {
      contextId,
      includeValues: false,
      limit: 500,
      ...(cursor ? { cursor } : {}),
    })) as { items?: unknown; nextCursor?: unknown } | undefined
    if (!answer || !Array.isArray(answer.items)) throw new Error('vta/memory/list answered without items')
    for (const item of answer.items as { key?: unknown; deleted?: unknown }[])
      if (item?.deleted !== true && typeof item?.key === 'string' && !keys.includes(item.key)) keys.push(item.key)
    if (typeof answer.nextCursor !== 'string' || answer.nextCursor === '') return { keys, complete: true }
    cursor = answer.nextCursor
  }
  return { keys, complete: false }
}
