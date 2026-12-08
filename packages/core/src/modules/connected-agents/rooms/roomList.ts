/**
 * The agent's room list on its VTA entry (step R5a of the room reads proposal,
 * docs/plans/agent-connect-plan/2026-12-07-bam.md sections 2.3, 4.2 and 10; VTA layer (a)).
 *
 * The VTA lets an agent present only in the rooms its entry lists (`ext["org.openvtc.rooms"]`, vta-service 0.93.0;
 * absent is every room, an empty list none). Keyring keeps that list equal to the rooms it offered the agent: the rows
 * on its record, less any whose offer the agent refused. With `acl/update` 0.3, in this order:
 *
 * - **On an offer** ({@link syncRoomList} with the room `adding`, from `addToRoom.ts`), the list first, read back, then
 *   the offer. A write the VTA refuses, or a read-back that does not match, stops the offer: nothing is recorded and the
 *   owner can add again.
 * - **On a withdrawal** ({@link withdrawRoomFromList}), the list first, then the withdrawal, which goes whatever the list
 *   write came to. The room leaves the record, so the start-up pass writes the list again until the read-back matches.
 * - **On start** ({@link syncRoomLists}), every active agent's list from the rooms already offered: the backfill for
 *   agents paired before this step, and the retry for a list a withdrawal could not write. An entry already matching is
 *   not written, so the backfill writes each list once.
 *
 * **Each write re-sends what the entry already holds** (VTI #3135, layer (b)): a write replaces the whole list, end
 * times included, so every room that stays is written as it was read (`{ roomId, until }` where it has an end time) and
 * only a new room as a plain id. The cap member (`org.openvtc.presentation-lifetime-secs`) is never sent, which keeps
 * the stored cap. The read-back compares end times as well as rooms. A list Keyring cannot read is never written over.
 *
 * **Inert by default.** Every caller passes these ports only when `isRoomReadsEnabled()` is on (off in every build), and
 * **Assumption:** the person turns it on only against a VTA at 0.93.0 or later, since Keyring reads no VTA version
 * today (plan section 4.4; fallback, same tier: no list is written and "which rooms" stays the plugin's, D52). On an
 * older VTA, which does not keep the member, the read-back does not match and the offer stops, so the switch stays off
 * there. No withdrawal is sent from any screen yet; {@link withdrawRoomFromList} is the order a later step (R5, R6)
 * calls.
 *
 * @module connected-agents/rooms/roomList
 */
import type { AclRoomItem } from '../../trust-tasks/module/VtaClient'
import type { AccessEntry, AgentAccessPort } from '../carriage'
import { keyConfirmed } from '../chat/introduce'
import type { ConnectionRecords } from '../driver'
import { entryLive } from '../entryRead'
import { belongsToOtherVta } from '../revoke'
import type { AgentConnection } from '../types'

export type RoomListPorts = {
  clock: () => number
  access: Pick<AgentAccessPort, 'findAgentEntries' | 'narrowOrWidenCapabilities'>
  /** The VTA `access` asks. A record made through another VTA is not written here. */
  vtaDid?: string
  /**
   * Keeps what the entry was found to hold (room reads R5's labels, `AgentConnection.roomList`): whether the list is
   * held, and the leaf-lifetime cap the entry read back with. Called after every outcome but `unreachable`, which
   * leaves what was kept before.
   */
  remember?(recordId: string, state: { held: boolean; lifetimeCapSecs?: number }): Promise<unknown>
}

/**
 * What a list write came to. `unchanged`: the entry already held the list. `written`: written and read back.
 * `refused`: the VTA refused the write. `unreachable`: the VTA did not answer (the write may have landed). `notApplied`:
 * the read-back is not the list written (an older VTA among them). `unreadable`: the entry's list is of a shape Keyring
 * cannot read, so it is not written over. `notListed`: no live entry for the agent.
 */
export type RoomListOutcome =
  | 'unchanged'
  | 'written'
  | 'refused'
  | 'unreachable'
  | 'notApplied'
  | 'unreadable'
  | 'notListed'

/** Whether an outcome leaves the entry holding the list Keyring wants. */
export const roomListHeld = (outcome: RoomListOutcome) => outcome === 'unchanged' || outcome === 'written'

/** The rooms Keyring has offered the agent: its record's rows, less those whose offer it refused. */
export function offeredRoomIds(record: Pick<AgentConnection, 'rooms'>): string[] {
  return [...new Set((record.rooms ?? []).filter((r) => !r.offerRefused).map((r) => r.roomId))]
}

/**
 * The list to write for `wanted`, from what the entry holds: each room that stays as it was read, end time included,
 * in the entry's order, then each new room as a plain id.
 */
export function roomListToWrite(held: readonly AclRoomItem[] | undefined, wanted: readonly string[]): AclRoomItem[] {
  const want = new Set(wanted)
  const kept = (held ?? []).filter((i) => want.has(i.roomId))
  const keptIds = new Set(kept.map((i) => i.roomId))
  return [...kept, ...[...want].filter((id) => !keptIds.has(id)).map((roomId) => ({ roomId }))]
}

const instant = (until: string | undefined) => (until === undefined ? undefined : Date.parse(until))

/** Whether two lists hold the same rooms with the same end times (as instants), whatever their order. */
export function sameRoomList(a: readonly AclRoomItem[] | undefined, b: readonly AclRoomItem[] | undefined): boolean {
  if (a === undefined || b === undefined) return a === b
  const byRoom = (list: readonly AclRoomItem[]) => new Map(list.map((i) => [i.roomId, instant(i.until)]))
  const left = byRoom(a)
  const right = byRoom(b)
  if (left.size !== a.length || right.size !== b.length || left.size !== right.size) return false
  return [...left].every(([roomId, until]) => right.has(roomId) && right.get(roomId) === until)
}

/** The record's live entry, by its device when it has one, else by its key. */
async function liveEntry(ports: RoomListPorts, record: AgentConnection): Promise<AccessEntry | 'notListed'> {
  const found = await ports.access.findAgentEntries({
    ...(record.deviceId ? { deviceId: record.deviceId } : {}),
    subject: record.agentDid,
  })
  const match =
    (record.deviceId ? found.matches.find((m) => m.deviceId === record.deviceId) : undefined) ??
    found.matches.find((m) => m.entry.subject === record.agentDid)
  if (!match) {
    if (!found.complete) throw new Error('the access list was not read to its end')
    return 'notListed'
  }
  return entryLive(match.entry, ports.clock()) ? match.entry : 'notListed'
}

const isRefusal = (error: unknown) => error instanceof Error && error.name === 'VtiRefusal'

/**
 * Make the agent's entry list exactly `wanted` (room ids): read the entry, write only if it differs, read it back. The
 * caller decides what `wanted` is ({@link offeredRoomIds}, with a room being added or without one being withdrawn).
 */
export async function syncRoomList(
  ports: RoomListPorts,
  record: AgentConnection,
  wanted: readonly string[]
): Promise<RoomListOutcome> {
  let cap: number | undefined
  const outcome = await syncRoomListOnce(ports, record, wanted, (c) => {
    cap = c
  })
  if (outcome !== 'unreachable' && ports.remember) {
    const held = roomListHeld(outcome)
    await ports
      .remember(record.id, { held, ...(held && cap !== undefined ? { lifetimeCapSecs: cap } : {}) })
      .catch(() => undefined)
  }
  return outcome
}

async function syncRoomListOnce(
  ports: RoomListPorts,
  record: AgentConnection,
  wanted: readonly string[],
  sawCap: (secs: number | undefined) => void
): Promise<RoomListOutcome> {
  let entry: AccessEntry | 'notListed'
  try {
    entry = await liveEntry(ports, record)
  } catch {
    return 'unreachable'
  }
  if (entry === 'notListed') return 'notListed'
  if (entry.rooms === 'unreadable') return 'unreadable'
  const next = roomListToWrite(entry.rooms, wanted)
  sawCap(entry.presentationLifetimeSecs)
  if (sameRoomList(entry.rooms, next)) return 'unchanged'
  try {
    await ports.access.narrowOrWidenCapabilities({ subject: entry.subject, rooms: next })
  } catch (error) {
    return isRefusal(error) ? 'refused' : 'unreachable'
  }
  let after: AccessEntry | 'notListed'
  try {
    after = await liveEntry(ports, record)
  } catch {
    return 'unreachable'
  }
  if (after === 'notListed' || after.rooms === 'unreadable') return 'notApplied'
  sawCap(after.presentationLifetimeSecs)
  return sameRoomList(after.rooms, next) ? 'written' : 'notApplied'
}

/** Whether the start-up pass writes this record's list: an active agent of this VTA under the key its pairing confirmed. */
const syncable = (record: AgentConnection, vtaDid: string | undefined) =>
  record.state === 'active' && !belongsToOtherVta(record, vtaDid) && keyConfirmed(record)

/**
 * The start-up pass: each active agent's list from the rooms already offered to it ({@link offeredRoomIds}). The
 * backfill for agents paired before R5a, and the retry for a list a withdrawal could not write. One agent failing does
 * not stop the rest; each outcome is answered by the record's id.
 */
export async function syncRoomLists(
  ports: RoomListPorts & { connections: Pick<ConnectionRecords, 'list'> }
): Promise<Record<string, RoomListOutcome>> {
  const outcomes: Record<string, RoomListOutcome> = {}
  for (const record of await ports.connections.list()) {
    if (!syncable(record, ports.vtaDid)) continue
    outcomes[record.id] = await syncRoomList(ports, record, offeredRoomIds(record))
  }
  return outcomes
}

/**
 * A withdrawal, in the plan's order: the list without the room first, then `withdraw` (the withdrawal to the agent and
 * the room's row off the record), which runs whatever the list write came to. A list not written is written by the next
 * {@link syncRoomLists}, since the room is then no longer on the record.
 */
export async function withdrawRoomFromList(
  ports: RoomListPorts,
  record: AgentConnection,
  roomId: string,
  withdraw: () => Promise<void>
): Promise<RoomListOutcome> {
  const outcome = await syncRoomList(
    ports,
    record,
    offeredRoomIds(record).filter((id) => id !== roomId)
  )
  await withdraw()
  return outcome
}
