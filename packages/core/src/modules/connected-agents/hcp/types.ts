/**
 * The HCP demo's types and task URIs (step 7.27 track C). Hand-written: Keyring has no `hcp/*` types package. The
 * `detail` shapes are those the VTA puts on the effects of the consent request it sends for an HCP grant: the V0
 * contract published in VTI `docs/05-design-notes/hcp.md` §5.1.
 *
 * @module connected-agents/hcp/types
 */

/** A read HCP connect link: `https://link.trustoverip.org/t#_from=<clientVid>&_id=<uuid>&_type=/vti/flow/hcp-connect/0.1`. */
export interface HcpConnectLink {
  /** The CLI's VID, an Ed25519 `did:key`. */
  clientVid: string
  /** The request's thread, a lower-case v4 UUID. */
  uuid: string
  /** `urn:uuid:` followed by `uuid`: the `grants/request` document's `threadId`. */
  threadId: string
}

/**
 * The Client Operator as the VTA reports it in the `hcpClient` effect (VTI hcp.md §5.1: "from VTA configuration"). Kept
 * as received and shown only; never derived on the phone. Its source is replaceable: today the VTA's configuration, later
 * (V1) the community that vouches for the client, or the VTC that hosts the person's VTA. hcp.md does not fix its shape,
 * so a text value or an object with an `id` and/or a `name` is read.
 */
export type HcpOperator = string | { id?: string; name?: string }

/** `detail` of the `hcpClient` effect (one per request; VTI hcp.md §5.1). */
export interface HcpClientDetail {
  /** The client VID. */
  clientId: string
  /** The client's name as the request gives it (Keyring shows the name the person typed, never this). */
  name: string
  operator: HcpOperator
  /** Not in the §5.1 contract: read only if a VTA sends it, as the grant's id known before approval. */
  grantId?: string
  /** Not in the §5.1 contract: read only if a VTA sends it, as a second way to match the scanned thread. */
  threadId?: string
}

/** `detail` of an `hcpCategory` effect (one per requested category). */
export interface HcpCategoryDetail {
  /** A slug or a URI. */
  category: string
  description: string
  /** The HCP actions asked for this category. */
  actions: string[]
}

/**
 * `detail` of a named `hcpPurpose` effect (one per requested purpose). One with `choose: true` (the request names none)
 * is read apart, by its summary (`./approvals.ts`, `choices`).
 */
export interface HcpPurposeDetail {
  /** The purpose IRI. */
  purpose: string
  description: string
}

/** `detail` of the `hcpUseUntil` effect. */
export interface HcpUseUntilDetail {
  /** The longest `useUntil` a disclosure may carry, in seconds. */
  maxUseSeconds: number
}

/** `detail` of the `hcpGrantTerm` effect. */
export interface HcpGrantTermDetail {
  /** `temporary` in V0. */
  persistence: string
  /** RFC 3339. */
  expiresAt: string
}

/** `detail` of the `hcpDirectives` effect. */
export interface HcpDirectivesDetail {
  followsDirectives: boolean
}

/** What the approve screen shows (part 2): copy keys and parameters, never formatted text. */
export type HcpApprovalView = {
  /** "Connect "<name>"?" */
  title: { key: 'ApproveTitle'; params: { name: string } }
  /** Every effect's summary, verbatim, in the order the VTA sent them (an unknown kind included). */
  rows: string[]
  /**
   * Which of `rows` are the `hcpClient` and `hcpGrantTerm` effects' summaries, with the structured detail read for
   * them. The screen may show these two in a readable form (a local time, a shortened key); the rows stay the VTA's
   * words, and are the fallback.
   */
  readable: {
    client: { row: number; name: string; clientId: string }
    term: { row: number; expiresAt: string }
  }
  /**
   * "Only continue if you started this yourself, just now.": neutral for every scanned memory-access connect, a site's
   * or a terminal's (12-05).
   */
  warning: { key: 'ApproveStartedYourself' }
  /**
   * "Approving gives access. It is not signing in." Keyring's own line, on every HCP consent whatever effects arrive:
   * never an effect (the old `hcpGrantNotSignIn` kind is gone), as the VTA maintainer confirmed.
   */
  notSignIn: { key: 'ApproveNotSignIn' }
  approve: { key: 'Approve' }
  clientVid: string
  /** The grant's id, when the request carried one; otherwise learnt after approval (see `./grantId.ts`). */
  grantId?: string
  /** The scanned thread, the request's `threadId`, which the consent request names as `parentThreadId`. */
  threadId: string
  /** The grant's expiry, from the `hcpGrantTerm` effect. */
  expiresAt: string
  /** The Client Operator as the VTA reported it (`hcpClient`), display-only. */
  operator: HcpOperator
  /**
   * `hcpGrantTerm.persistence`. Only `temporary` can be approved in V0: Approve declines anything else
   * (`./approveFlow.ts`).
   */
  persistence: string
  /** `hcpUseUntil.maxUseSeconds`, when the request gave it: how long a disclosed copy may be used. */
  maxUseSeconds?: number
  /**
   * Present when the request names no purpose (`hcpPurpose` effects with `choose: true`). No picker is offered:
   * `task-consent/decision` carries approve or deny only, and VTI A3 grants the purpose the `choose: true` effect names
   * (its first configured purpose), so the screen states that scope with the effects' summaries as rows. Beside named
   * purposes a `choose: true` effect is an ordinary row instead (`./approvals.ts`).
   */
  purposesAllowed?: { key: 'ApproveAllowsPurposes'; params: { name: string }; rows: string[] }
  /**
   * What each of `rows` says, read from its effect's `detail`, in the same order: the screen words a row from this
   * and shows the VTA's summary only for an `asSent` row (a kind Keyring does not know, or a detail that did not read).
   */
  details?: HcpRowDetail[]
  /**
   * `site`: the flow was started for a website (its scanned code said `_c=site`), not an AI agent. Set by the approve
   * flow, never from the request; absent, an agent.
   */
  kind?: 'site'
}

/** One row's effect, read: its kind and its detail, or `asSent` when Keyring has nothing to word it from. */
export type HcpRowDetail =
  | { kind: 'client'; detail: HcpClientDetail }
  | { kind: 'category'; detail: HcpCategoryDetail }
  | { kind: 'purpose'; detail: HcpPurposeDetail }
  | { kind: 'useUntil'; detail: HcpUseUntilDetail }
  | { kind: 'term'; detail: HcpGrantTermDetail }
  | { kind: 'directives'; detail: HcpDirectivesDetail }
  | { kind: 'asSent' }

/**
 * Whether the client has been told of a revoke (part 3). Times are ISO-8601 instants. Read from the audit log by our
 * grant (`revoke.ts`), else from the summary. Every state but `telling` is final.
 */
export type HcpNoticeState =
  /**
   * `vtaRevoked`: the VTA's grant list shows the grant revoked while the notice is still being sent. The notice is
   * still polled (and the 25-hour stop still settles it `notTold`); only its wording differs.
   */
  | { state: 'telling'; lastPolledAt?: string; vtaRevoked?: true }
  /** `at`: the `revocation.notified` event's `timestamp`, else the summary's `usableUntil` (the time of delivery). */
  | { state: 'told'; at: string }
  /** `usableUntil`: the last time anything disclosed under the grant stays usable. */
  | { state: 'notTold'; usableUntil: string }
  /**
   * Nothing was disclosed to the client under this grant, so no notice is due (HCP 6.2.2): no `context.read` for the
   * grant with a non-empty `disclosed`, or, from the summary, no entry for the client or this `grantId` not in its
   * `grants`. The line reads only "Revoked.". The "Telling…" proposal calls this state `nothingToTell`; #1125's name
   * and copy key (`RevokeNothingDisclosed`) are kept.
   */
  | { state: 'nothingDisclosed' }
  /** The grant had expired before the revoke reached the VTA: no `grant.revoked` event for it, so no notice. */
  | { state: 'ended' }
  /** The client had relinquished the grant itself (`grant.revoked` initiated by the context client): no notice. */
  | { state: 'disconnected' }

/** The record Keyring keeps of an approved HCP grant (part 3). Times are ISO-8601 instants. */
export type HcpConnection = {
  /** The client's VID. */
  id: string
  /**
   * The VTA the record was made through (the session's VTA when it was written). Absent on records written before it
   * was kept: those are asked about whichever VTA is linked, as before. A record of another VTA than the linked one
   * is not asked about, and nothing is concluded from the linked VTA's answers about it.
   */
  vtaDid?: string
  /**
   * The record's own key, when it is not the client's VID: a second live grant for a client that already has one is
   * kept beside the first, under its own key (`hcpHandle`). Absent on the client's first grant, keyed by `id`.
   */
  key?: string
  /**
   * The grant was approved from the Requests list or a notification, without the scan: no match number was checked,
   * and `name` is the agent's own claim (the request's), not one the person gave.
   */
  unchecked?: true
  /**
   * The record was made from the VTA's own grant list, not from an approval on this phone (`./listedGrants.ts`): the
   * grant was approved before the phone kept a record of it, or from Requests while no agent screen was open, or by
   * another Management Client. Always set with `unchecked`; the screens then draw their own line for it.
   */
  listed?: true
  /** The name the person gave. */
  name: string
  /**
   * The grant's id. Absent until it is learnt when the request carried none (VTI hcp.md §5.1 pre-assigns none): read
   * from the client's `grant.issued` audit event (`./grantId.ts`), then kept here.
   */
  grantId?: string
  /** The learnt grant's `grant.issued` event time: the grant demonstrably existed (so a refused revoke is not "no such grant"). */
  grantIssuedAt?: string
  /** `grant.issued`'s `data.expiresAt`, when the VTA gave one: the issued grant's own expiry. */
  grantExpiresAt?: string
  threadId: string
  /**
   * When the approval started (the approval in flight's `startedAt`): the lower bound for every `grant.issued` and
   * audit lookup, since `approvedAt` can be late (a connection completed by the reconcile is dated up to the
   * request's own `expiresAt`). Absent on records written before it was kept; `approvedAt` stands in.
   */
  approvalStartedAt?: string
  /** When `decide(approve)` resolved. */
  approvedAt: string
  /** The `hcpGrantTerm` effect's `expiresAt`. */
  expiresAt: string
  /** The Client Operator as the VTA reported it (`hcpClient`); absent on older records. See `hcpOperatorId`. */
  operator?: HcpOperator
  /**
   * `hcpGrantTerm.persistence` (`temporary`, the only one approved); absent on older records. `persistent` only after
   * "Keep it connected" (`./keepConnected.ts`) was answered by the VTA, never at Approve.
   */
  persistence?: string
  /** When the person elected persistence ("Keep it connected"); set with `persistence: 'persistent'`. */
  persistentElectedAt?: string
  /** `hcpUseUntil.maxUseSeconds`, when the request gave it. */
  maxUseSeconds?: number
  revokedAt?: string
  notice?: HcpNoticeState
  /**
   * The newest `usableUntil` a notice poll read for this client, kept beside `notice` so that the 25-hour stop settles
   * a notice with the same time whether or not the app restarted while it was polling.
   */
  lastUsableUntil?: string
  /**
   * The summary fallback's first answer for the client after the revoke (its `notification` and `usableUntil`): an
   * `abandoned` notice still the same is taken to be stale, from before the revoke, and keeps `telling`.
   */
  summaryAtRevoke?: { notification: 'delivered' | 'abandoned' | 'none'; usableUntil: string | null }
  /**
   * The audit log's answers that cannot change once the revoke is 5 minutes old (`HCP_ENDED_MARGIN_MS` in
   * `./revoke.ts`), kept after the first complete read past that point so later polls read only `revocation.notified`.
   */
  auditStep1?: HcpAuditStep1
  /**
   * The agent-connect record this connection is linked to, once a verified link joined them (plan §11 Q11;
   * `../linked/rows.ts`). `agentId` is that record's `id`, never its `agentDid`, so a key swap does not break the
   * link. Absent on every connection that is not linked, so older records read as before.
   */
  agentLink?: { agentId: string; boundAt: string }
  /**
   * `site`: a website, not an AI agent: the connection was made from a scan whose code said `_c=site`
   * (`./connectLink.ts`, `readHcpConnectLinkClaims`). Nothing else makes it one: a record without it (an older one, one
   * approved from Requests, one read from the VTA's own grant list) is an AI agent. The screens draw a site apart.
   */
  kind?: 'site'
}

/** What the notice poll read once from the audit log for a revoked grant (`./revoke.ts`). */
export type HcpAuditStep1 = {
  /** The first `grant.revoked` for the grant, if the log had one. */
  revokedEventAt?: string
  /** The largest `useUntil` disclosed under the grant, if any. */
  maxUseUntil?: string
  /** Whether the `context.read` read was cut at its maximum. */
  cut: boolean
}

/**
 * An HCP approval in flight (part 3): written before `decide(approve)` is called, under its own kind in the same
 * store and keyed by `threadId`, so an existing connection for the client, and an earlier approval in flight for it,
 * are left as they are until the new one is confirmed. It names the grant the approval would create: if the approval
 * fails, or the app stops before the connection is written, the reconcile completes it or revokes the grant by
 * `grantId`. Times are ISO-8601 instants.
 */
export type HcpApprovalInFlight = {
  /** The client's VID. */
  id: string
  /** The VTA it was made through, as on {@link HcpConnection.vtaDid}. */
  vtaDid?: string
  /** The name the person gave. */
  name: string
  /** The grant the approval creates, when the request named it; else learnt later. */
  grantId?: string
  /** The learnt grant's `grant.issued` event time: the grant demonstrably existed (so a refused revoke is not "no such grant"). */
  grantIssuedAt?: string
  /** `grant.issued`'s `data.expiresAt`, when the VTA gave one: the issued grant's own expiry. */
  grantExpiresAt?: string
  /** The scanned thread: this record's key, since it names exactly one request and so one grant. */
  threadId: string
  /** The consent request being approved. */
  approvalId: string
  /** The consent request's own `expiresAt`: it cannot be approved after this. */
  approvalExpiresAt: string
  /** The grant's expiry, from the `hcpGrantTerm` effect. */
  expiresAt: string
  /** As on the view: kept for the connection the reconcile may write. */
  operator?: HcpOperator
  persistence?: string
  maxUseSeconds?: number
  /** As on {@link HcpConnection.kind}: kept for the connection the reconcile may write. */
  kind?: 'site'
  /** When this record was written, just before `decide(approve)`. */
  startedAt: string
}

/**
 * A grant whose connection a newer approval for the same client replaced while the grant may still be live (part 3):
 * written in the same step as the new connection, under its own kind, keyed by `threadId`; the reconcile revokes it.
 * Times are ISO-8601 instants.
 */
export type HcpRetiringGrant = {
  /** The client's VID. */
  id: string
  /** The VTA it was made through, as on {@link HcpConnection.vtaDid}. */
  vtaDid?: string
  name: string
  /** As on the connection it was: absent if never learnt. */
  grantId?: string
  /** The learnt grant's `grant.issued` event time: the grant demonstrably existed (so a refused revoke is not "no such grant"). */
  grantIssuedAt?: string
  /** `grant.issued`'s `data.expiresAt`, when the VTA gave one: the issued grant's own expiry. */
  grantExpiresAt?: string
  threadId: string
  /**
   * The grant's expiry: once passed there is nothing left to revoke. A record without it was written before the
   * §5.1 contract (keyed by `grantId`) and is ignored (`./store.ts`).
   */
  expiresAt?: string
  /** When its approval started: where its `grantId` is looked for if never learnt (else `approvedAt`). */
  approvalStartedAt?: string
  /** When it was approved. */
  approvedAt?: string
  /** When the newer connection replaced it. */
  retiredAt: string
}

// version-pinned: the hcp suite is pinned at 0.1 (suite 4e2dd42fa); the VTA serves this version only
export const HCP_GRANTS_REQUEST = 'https://trusttasks.org/spec/hcp/grants/request/0.1'
// version-pinned: the hcp suite is pinned at 0.1 (suite 4e2dd42fa); the VTA serves this version only
export const HCP_ENTRIES_CREATE = 'https://trusttasks.org/spec/hcp/entries/create/0.1'
// version-pinned: the hcp suite is pinned at 0.1 (suite 4e2dd42fa); the VTA serves this version only
export const HCP_GRANTS_REVOKE = 'https://trusttasks.org/spec/hcp/grants/revoke/0.1'
// version-pinned: the hcp suite is pinned at 0.1 (suite 4e2dd42fa); the VTA serves this version only
export const HCP_DISCLOSURES_SUMMARY = 'https://trusttasks.org/spec/hcp/disclosures/summary/0.1'

/**
 * The effect kinds of an HCP grant's consent request: the V0 contract of VTI `docs/05-design-notes/hcp.md` §5.1, as at
 * VTI commit 0cc18df23 (blob 06537e4f6f8579a993996d6def00440b3fb10fe0). Against the earlier five: `hcpClient` and
 * `hcpUseUntil` rename `hcpGrantClient` and `hcpGrantUseUntil`; `hcpGrantTerm` keeps its name with the detail
 * `{ persistence, expiresAt }`; `hcpGrantAccess` splits into one `hcpCategory` per category and one `hcpPurpose` per
 * purpose; `hcpDirectives` is new; `hcpGrantNotSignIn` is gone. Any other kind is shown by its `summary`.
 */
export const HCP_EFFECT_KINDS = [
  'hcpClient',
  'hcpCategory',
  'hcpPurpose',
  'hcpUseUntil',
  'hcpGrantTerm',
  'hcpDirectives',
] as const

export type HcpEffectKind = (typeof HCP_EFFECT_KINDS)[number]

// version-pinned: VTI's `hcp/management-client/get` is served at 0.1 only (vta-service 0.97.0, PRs #3029 and #3034)
export const HCP_MANAGEMENT_CLIENT_GET = 'https://trusttasks.org/spec/hcp/management-client/get/0.1'
// version-pinned: VTI's `hcp/management-client/set` is served at 0.1 only (vta-service 0.97.0, PRs #3029 and #3034)
export const HCP_MANAGEMENT_CLIENT_SET = 'https://trusttasks.org/spec/hcp/management-client/set/0.1'
