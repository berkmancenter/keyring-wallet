/**
 * Whether a room read's failure is an answer that says the member may not read the room.
 *
 * Two answers say so, and no other does:
 * - the member's agent: `rooms/keys/browse:notAMember`, it holds nothing for this room;
 * - the room's host: `permissionDenied`, which the agent passes on in its own `hostRefused` as `details.code`.
 *
 * A bare `permissionDenied` is not one of them: it can be the agent's answer about this phone.
 *
 * @module rooms/readRefused
 */
import { RoomsRefused } from './types'

/** A refusal's code without its task prefix. */
const lastOf = (code: unknown): string | undefined =>
  typeof code === 'string' ? code.slice(code.lastIndexOf(':') + 1) : undefined

export function saysMayNotRead(error: unknown): boolean {
  const refusal = error instanceof RoomsRefused && error.refusal !== undefined ? error.refusal : error
  if (!(refusal instanceof Error) || refusal.name !== 'VtiRefusal') return false
  const { code, details } = refusal as Error & { code?: unknown; details?: unknown }
  if (lastOf(code) === 'notAMember') return true
  const hostCode = details && typeof details === 'object' ? (details as { code?: unknown }).code : undefined
  return lastOf(code) === 'hostRefused' && lastOf(hostCode) === 'permissionDenied'
}
