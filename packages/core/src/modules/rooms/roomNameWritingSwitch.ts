/**
 * Whether Keyring may send the member's own name into a room (a `memberProfile` record, `rooms/_shared/0.3`
 * `MemberProfileRecord`). Off by default.
 *
 * Two ways to turn it on:
 * - `ROOMS_NAME_WRITING.on`: the release's choice. Off in every build until a release sets it.
 * - The Developer options toggle (`setRoomNameWritingEnabled`), built the same way as the D63 pairing switch.
 *
 * And one way to turn it off for everyone, whatever either says: `ROOMS_NAME_WRITING.remoteOff`, set by a release
 * (an OTA included).
 *
 * Sending a name uses the same record path as replies and reactions, so it also needs `ROOMS_RECORD_SENDING`
 * (`recordSendingSwitch.ts`) on.
 *
 * It fails closed: anything but booleans reads as off.
 *
 * @module rooms/roomNameWritingSwitch
 */
export const ROOMS_NAME_WRITING: { on: boolean; remoteOff: boolean } = { on: false, remoteOff: false }

let developerOn = false

/** Turn room names on or off from Developer options. */
export function setRoomNameWritingEnabled(enabled: boolean): void {
  developerOn = enabled === true
}

/** Whether the member may send their own name into a room now. */
export function isRoomNameWritingOn(): boolean {
  if (ROOMS_NAME_WRITING.remoteOff !== false) return false
  return ROOMS_NAME_WRITING.on === true || developerOn
}

/*
 * Three defaults that may change. Each is one named value, and a test pins each one.
 */

/**
 * Keyring sends the name again on its own, as the spec says a writer SHOULD: after the room's epoch moves on, and
 * when one of the member's writes lands more than {@link ROOM_NAME_RESEND_DISTANCE} versions after the name record.
 * False: it never sends a name the member did not just confirm.
 */
export const ROOM_NAME_RESENDS_ON_ITS_OWN = true

/** The spec's distance: 500 is the largest page `rooms/records/list/0.6` returns. */
export const ROOM_NAME_RESEND_DISTANCE = 500

/** The name editor starts empty. False: it starts with the member's Keyring profile name. */
export const ROOM_NAME_EDITOR_STARTS_EMPTY = true

/**
 * Open rooms offer names too, and the confirm step says the room's host can read the name as well. False: names are
 * offered only in sealed rooms.
 */
export const ROOM_NAMES_IN_OPEN_ROOMS = true
