/**
 * Whether a room read's failure is an answer that says the member may not read the room.
 *
 * Two answers say so, and no other does, each by its whole code:
 * - the member's agent, `rooms/keys/browse:notAMember`: it holds no state of this room, so it has nothing to present;
 * - the room's host, `permissionDenied`, which the agent passes on in its own `rooms/keys/browse:hostRefused` as
 *   `details.code`.
 *
 * A bare `permissionDenied` is not one of them: it can be the agent's answer about this phone.
 *
 * @module rooms/readRefused
 */
import { RoomsRefused } from './types'

const NOT_A_MEMBER = 'rooms/keys/browse:notAMember'
const HOST_REFUSED = 'rooms/keys/browse:hostRefused'

export function saysMayNotRead(error: unknown): boolean {
  const refusal = error instanceof RoomsRefused && error.refusal !== undefined ? error.refusal : error
  if (!(refusal instanceof Error) || refusal.name !== 'VtiRefusal') return false
  const { code, details } = refusal as Error & { code?: unknown; details?: unknown }
  if (code === NOT_A_MEMBER) return true
  const hostCode = details && typeof details === 'object' ? (details as { code?: unknown }).code : undefined
  return code === HOST_REFUSED && hostCode === 'permissionDenied'
}
