/**
 * The status line of an HCP connection (step 7.27 track C, part 3, "The record (C2)"): copy keys and parameters,
 * with times as ISO-8601 instants. Formatting a time is the screen's job.
 *
 * @module connected-agents/hcp/status
 */
import type { HcpConnection } from './types'

/** What a screen and the store address a connection by: its own key, else the client's VID. */
export const hcpHandle = (c: Pick<HcpConnection, 'id' | 'key'>): string => c.key ?? c.id

/** Whether the client has been told of the revoke. */
export type HcpNoticeLine =
  | { key: 'RevokeTelling'; params: { name: string } }
  /** The VTA lists the grant revoked; the agent has not yet confirmed it was told (or not told). */
  | { key: 'RevokeWaitingForAgent'; params: { name: string } }
  | { key: 'RevokeTold'; params: { name: string; time: string } }
  | { key: 'RevokeNotTold'; params: { name: string; time: string } }
  /** Not told, and the time anything it read stays usable has already passed. */
  | { key: 'RevokeNotToldPast'; params: { name: string; time: string } }
  /** Nothing was disclosed to the client under the grant: "Revoked." alone. */
  | { key: 'RevokeNothingDisclosed' }
  /** The grant had already expired: nothing to tell. */
  | { key: 'RevokeAlreadyEnded'; params: { name: string } }
  /** The client had already relinquished the grant: nothing to tell. */
  | { key: 'RevokeAlreadyDisconnected'; params: { name: string } }

export type HcpStatus =
  | { key: 'StatusRevoked'; notice: HcpNoticeLine }
  | { key: 'StatusExpired' }
  | { key: 'StatusConnectedUntil'; params: { time: string } }

/**
 * The notice line of a revoked record. A revoked record with no notice yet reads as `telling`. Given `now`, a
 * `notTold` whose time is at or before it reads in the past tense.
 */
export function hcpNoticeLine(c: HcpConnection, now?: Date): HcpNoticeLine {
  const name = c.name
  const notice = c.notice
  if (notice?.state === 'told') return { key: 'RevokeTold', params: { name, time: notice.at } }
  if (notice?.state === 'notTold') {
    const past = now !== undefined && Date.parse(notice.usableUntil) <= now.getTime()
    return { key: past ? 'RevokeNotToldPast' : 'RevokeNotTold', params: { name, time: notice.usableUntil } }
  }
  if (notice?.state === 'nothingDisclosed') return { key: 'RevokeNothingDisclosed' }
  if (notice?.state === 'ended') return { key: 'RevokeAlreadyEnded', params: { name } }
  if (notice?.state === 'disconnected') return { key: 'RevokeAlreadyDisconnected', params: { name } }
  if (notice?.state === 'telling' && notice.vtaRevoked) return { key: 'RevokeWaitingForAgent', params: { name } }
  return { key: 'RevokeTelling', params: { name } }
}

/**
 * The grant's own end as the VTA recorded it (`grantExpiresAt`, from `grant.issued`: the end {@link hcpStatus} shows
 * once it is learnt), or undefined while it is not known or does not read. Never the consent request's `expiresAt`,
 * which is only the latest the grant can end: a screen with nothing better shows no time rather than that guess.
 */
export function hcpGrantEnd(c: Pick<HcpConnection, 'grantExpiresAt'> | undefined): string | undefined {
  const end = c?.grantExpiresAt
  return end !== undefined && !Number.isNaN(Date.parse(end)) ? end : undefined
}

/** Revoked first (whatever the time), else expired at or after `expiresAt`, else connected until `expiresAt`. */
export function hcpStatus(c: HcpConnection, now: Date): HcpStatus {
  if (c.revokedAt) return { key: 'StatusRevoked', notice: hcpNoticeLine(c, now) }
  // The grant's own end once the phone has learnt it (issue time plus the term); until then the consent request's
  // `expiresAt`, which is the latest it can end (the request window plus the term).
  const ends = c.grantExpiresAt ?? c.expiresAt
  if (now.getTime() >= Date.parse(ends)) return { key: 'StatusExpired' }
  return { key: 'StatusConnectedUntil', params: { time: ends } }
}

/** {@link HcpStatus}, or `StatusConnected` (no end time): a grant kept connected ("Keep it connected"). */
export type HcpStatusKept = HcpStatus | { key: 'StatusConnected' }

/**
 * As {@link hcpStatus}, except that an unrevoked record whose grant is persistent reads `StatusConnected`, the base
 * path's "Connected", with no end-time line (it has no expiry). For the screens once they offer "Keep it connected"
 * (`./keepConnected.ts`); until VTI H1 ships the act no record is persistent, and this equals {@link hcpStatus}.
 */
export function hcpStatusKept(c: HcpConnection, now: Date): HcpStatusKept {
  if (!c.revokedAt && c.persistence === 'persistent') return { key: 'StatusConnected' }
  return hcpStatus(c, now)
}

/**
 * Whether a status is a live grant: connected with an end time, or kept connected with none. The screens offer Revoke
 * only on a live row and draw every other row as ended.
 */
export const hcpStatusLive = (status: HcpStatusKept): boolean =>
  status.key === 'StatusConnected' || status.key === 'StatusConnectedUntil'
