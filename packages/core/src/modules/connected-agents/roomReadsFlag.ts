/**
 * The developer switch for the room reads proposal's Keyring steps (docs/plans/agent-connect-plan/2026-12-07-bam.md
 * section 10: R2's Room info line, R5a's room list on the agent's entry). Off unless a developer turns it on, and off
 * whenever the rooms tier itself is off (`agentRoomsFlag.ts`), so a build with the rooms tier on draws and writes
 * nothing new until this is on too.
 *
 * A module-level switch, like agentRoomsFlag.ts: the app sets it from its developer settings at start-up and from the
 * Developer screen's "Room reads for agents (experimental)" row. No build value decides it.
 *
 * @module connected-agents/roomReadsFlag
 */

import { isAgentRoomsEnabled } from './agentRoomsFlag'

let roomReadsEnabled = false

/** Turn the room reads steps on or off (developer setting). It takes effect only with the rooms tier on. */
export function setRoomReadsEnabled(enabled: boolean): void {
  roomReadsEnabled = enabled
}

/** Whether the room reads steps are on: their own switch, and the rooms tier's. */
export function isRoomReadsEnabled(): boolean {
  return roomReadsEnabled && isAgentRoomsEnabled()
}
