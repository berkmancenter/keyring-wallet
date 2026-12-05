/**
 * The memories list, edit and delete on HCP (step 7.29, C10, T16) as the person's Management Client: Keyring sends
 * `hcp/export`, `hcp/entries/get`, `revise` and `withdraw` to its own VTA through the same {@link HcpVtaPort} every
 * other HCP task uses, so they are signed by the manager identity as the Management Client's own request, and carry
 * NO `accessToken`. Measured live (VTI 3ae5defd, 2026-12-02), see
 * `/srv/dev/scratch/bam_bot/2026-12-02-bam-mgmt-client-live-check.md`; this module itself claims nothing live.
 *
 * What the VTA answers, and how each answer is read here:
 * - `hcp/export/0.1` lists every entry, whatever its status (a withdrawn one shows as `deleted`); `excludeDeleted`
 *   drops them. {@link HcpManagementPort.list} asks for that and answers {@link HcpMemoryEntry}s.
 * - `hcp/entries/get` is `0.3` with no purpose where the VTA lists it, else `0.2` with the one constant
 *   {@link HCP_MANAGEMENT_PURPOSE}. The version is chosen from the VTA's discovery answer (`supportedTypes`), never
 *   written at a call site.
 * - `revise`, `withdraw` and `import` follow the same ladder: 0.3, 0.3 and 0.2 (vta-service 0.95.0, HCP draft-3 324c4ee)
 *   where the VTA lists them, else the 0.2, 0.2 and 0.1 of before. The 0.3 writes carry {@link HCP_MANAGEMENT_PURPOSE}
 *   (REQUIRED there); a completion-only answer (`{ completion }`, HCP 5.6) means the operation committed.
 * - A stale `expectedVersion` on revise answers `hcp:versionConflict`: {@link HcpManagementFailure} `versionConflict`
 *   (carrying nothing); the caller re-reads with `get` and tries again.
 * - An unknown `entryId`, a revise of a deleted entry and a `ref` without a token all answer `permissionDenied`: the
 *   VTA has no not-found code, so this is `notAvailable`, never "gone".
 * - `malformedRequest` (and any other refusal) is `error`, with the code.
 * - A repeated withdraw succeeds (a soft delete: the entry stays, as `deleted`).
 *
 * The V2 management tasks (below the memories ones) are each discovery-gated the same way: a method whose task type
 * the VTA does not list sends nothing and answers `unsupported`, so a VTA older than the one that lists them exposes
 * none of them. Their shapes are the `hcp/*` specs in trust-tasks-tf `main` (see the comment on {@link HCP_GRANTS_LIST}); the
 * vendored `@openvtc/trust-tasks` (0.27.8) carries no `hcp/*` bindings, so the types are here as constants.
 *
 * Words are the screens': nothing here is shown to a person. Nothing here logs a payload, a text or a response.
 *
 * @module connected-agents/hcp/memories/managementPort
 */
import { TypedArrayEncoder } from '@credo-ts/core'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'

import { hcpMemoryTextValid, HCP_GENERAL_CONTEXT_PROFILE, type HcpMemoryLanguage } from '../newMemory'
import { callHcp, type HcpVtaPort } from '../vtaPort'

const SPEC = 'https://trusttasks.org/spec/hcp/'

export const HCP_EXPORT = `${SPEC}export/0.1`
export const HCP_ENTRIES_GET_02 = `${SPEC}entries/get/0.2`
/** Released with vta-service 0.92.0 (vta-sdk 0.100.0), suite 41f32f7f2; a VTA below that does not list it. */
export const HCP_ENTRIES_GET_03 = `${SPEC}entries/get/0.3`
export const HCP_ENTRIES_REVISE_02 = `${SPEC}entries/revise/0.2`
export const HCP_ENTRIES_WITHDRAW_02 = `${SPEC}entries/withdraw/0.2`
/**
 * HCP draft-3 (324c4ee), served from vta-hcp 0.6.1 / vta-service 0.95.0: `purpose` is REQUIRED on the write (a missing
 * one is `malformedRequest`), and the answer may be the completion-only result `{ completion }` (HCP 5.6). The
 * superseded 0.2 versions are still served unchanged, so a VTA that lists only those is sent them.
 */
export const HCP_ENTRIES_REVISE_03 = `${SPEC}entries/revise/0.3`
export const HCP_ENTRIES_WITHDRAW_03 = `${SPEC}entries/withdraw/0.3`

/**
 * The V2 management tasks. NOT in the vendored `@openvtc/trust-tasks` (0.27.8 has no `hcp/*` at all) and not in the
 * vendored suite fixture 41f32f7f2: the shapes are those of trust-tasks-tf `main` (`specs/hcp/...`, 0.1 each), copied
 * for the tests into `__tests__/fixtures/hcp-suite-v2/`. A VTA lists them from vta-service 0.92.0 `main` (VTI
 * 6c236552, checked live 2026-12-02); an older one does not, and then every method for them answers `unsupported`.
 * Each is version-pinned: the only version listed is 0.1.
 *
 * @versionCoverage hcp/grants/list hcp/directives/list hcp/directives/set hcp/directives/remove hcp/rules/set
 * hcp/rules/list hcp/rules/remove hcp/entries/hard-delete hcp/entries/confirm hcp/entries/set-categories
 * hcp/entries/restrict-purposes hcp/import
 */
export const HCP_GRANTS_LIST = `${SPEC}grants/list/0.1`
export const HCP_DIRECTIVES_LIST = `${SPEC}directives/list/0.1`
export const HCP_DIRECTIVES_SET = `${SPEC}directives/set/0.1`
export const HCP_DIRECTIVES_REMOVE = `${SPEC}directives/remove/0.1`
export const HCP_RULES_SET = `${SPEC}rules/set/0.1`
export const HCP_RULES_LIST = `${SPEC}rules/list/0.1`
export const HCP_RULES_REMOVE = `${SPEC}rules/remove/0.1`
export const HCP_ENTRIES_HARD_DELETE = `${SPEC}entries/hard-delete/0.1`
export const HCP_ENTRIES_CONFIRM = `${SPEC}entries/confirm/0.1`
export const HCP_ENTRIES_SET_CATEGORIES = `${SPEC}entries/set-categories/0.1`
export const HCP_ENTRIES_RESTRICT_PURPOSES = `${SPEC}entries/restrict-purposes/0.1`
export const HCP_IMPORT = `${SPEC}import/0.1`
/** `hcp/import/0.2` (vta-service 0.95.0): 0.1 read both ways, the same request; a non-dry-run result may be the completion-only one, which is not read here (it is a shape error, not a success). */
export const HCP_IMPORT_02 = `${SPEC}import/0.2`

/**
 * The signed audit checkpoints ride in `audit/verify/0.1`'s response `ext` (no hcp task for them), under the VTA's own
 * key: `ext['org.openvtc.vta'].checkpoints` (vta-sdk `VtaVerifyExt`). The type is in the vendored
 * `@openvtc/trust-tasks`; the `ext` member is the VTA's (VTI 6c236552, #3001), so an older VTA answers none.
 */
export const AUDIT_VERIFY = 'https://trusttasks.org/spec/audit/verify/0.1'
export const HCP_VTA_EXT_KEY = 'org.openvtc.vta'

/**
 * Chunked export and import (trust-tasks-tf PR #1486, MERGED as fc76f1d4b; vendored under
 * `__tests__/fixtures/hcp-suite-v2-56aa838d8`). A VTA lists them from vta-service 0.94.0 (all 0.1): measured against
 * the real 0.94.0 image, 2026-12-03, see `/srv/dev/scratch/bam_bot/2026-12-03-bam-vta-094-image.md`. Gated on
 * discovery like the rest: a VTA that does not list the whole set is never sent one of them.
 * `exportContext` falls back to the export side when `hcp/export/0.1` is refused as too large; `importContext` uses the
 * import side for a document that does not fit one chunk (see {@link HCP_IMPORT_SINGLE_MAX_BYTES}).
 *
 * @versionCoverage hcp/export/initiate hcp/transfer/get-chunk hcp/transfer/end hcp/import/initiate
 * hcp/transfer/put-chunk hcp/import/finalize
 */
export const HCP_EXPORT_INITIATE = `${SPEC}export/initiate/0.1`
export const HCP_TRANSFER_GET_CHUNK = `${SPEC}transfer/get-chunk/0.1`
export const HCP_TRANSFER_END = `${SPEC}transfer/end/0.1`
export const HCP_IMPORT_INITIATE = `${SPEC}import/initiate/0.1`
export const HCP_TRANSFER_PUT_CHUNK = `${SPEC}transfer/put-chunk/0.1`
export const HCP_IMPORT_FINALIZE = `${SPEC}import/finalize/0.1`

/**
 * The one purpose Keyring's own reads send with `entries/get` 0.2, which requires a well-formed purpose URI (none, or
 * a non-URI, is `malformedRequest`). It is the registry's task-execution purpose, the one the live check used. It is
 * a constant on purpose: a purpose is never made up per call.
 *
 * Only for a VTA older than vta-service 0.92.0, which lists no `entries/get` 0.3: Keyring's own reads send 0.3 with no
 * purpose wherever it is listed (Glenn's rule). Drop it, and the 0.2 branch, once no VTA Keyring talks to is older.
 */
export const HCP_MANAGEMENT_PURPOSE = 'https://registry.trustoverip.org/dtg/purpose/task-execution/1'

/**
 * The `entries/get` versions Keyring can send, newest first: the first one the VTA lists is sent. 0.3 takes no
 * purpose; 0.2 takes {@link HCP_MANAGEMENT_PURPOSE}.
 *
 * @versionCoverage hcp/entries/get
 */
export const HCP_ENTRIES_GET_VERSIONS: readonly string[] = [HCP_ENTRIES_GET_03, HCP_ENTRIES_GET_02]

/**
 * The `entries/revise` versions Keyring can send, newest first: the first one the VTA lists is sent. 0.3 takes the
 * management purpose; 0.2 takes none.
 *
 * @versionCoverage hcp/entries/revise
 */
export const HCP_ENTRIES_REVISE_VERSIONS: readonly string[] = [HCP_ENTRIES_REVISE_03, HCP_ENTRIES_REVISE_02]

/**
 * The `entries/withdraw` versions Keyring can send, newest first (0.3 takes the management purpose).
 *
 * @versionCoverage hcp/entries/withdraw
 */
export const HCP_ENTRIES_WITHDRAW_VERSIONS: readonly string[] = [HCP_ENTRIES_WITHDRAW_03, HCP_ENTRIES_WITHDRAW_02]

/**
 * The `import` versions Keyring can send, newest first. The request is the same in both.
 *
 * @versionCoverage hcp/import
 */
export const HCP_IMPORT_VERSIONS: readonly string[] = [HCP_IMPORT_02, HCP_IMPORT]

/** The audit reason a withdraw carries (the schema requires one). Not shown to a person. */
export const HCP_WITHDRAW_REASON = 'Deleted by the person in Keyring'

/** One memory, as the screens need it. `text` is absent when the entry is not a plain text (general-context) one. */
export interface HcpMemoryEntry {
  /** The entry's `urn:uuid:` id: what `get`, `revise` and `withdraw` name it by. */
  id: string
  /** `record.version`: what `revise` is given as `expectedVersion`. */
  version: number
  /** `record.status`: `active`, or `deleted` once withdrawn (and others the VTA may add). */
  status: string
  text?: string
  language?: string
}

/** What the person's text is revised to. Trimmed and checked like a new memory (`hcpMemoryTextValid`). */
export interface HcpMemoryContent {
  text: string
  language: HcpMemoryLanguage
}

/** One grant as the list gives it: what the screens need, the rest of the VTA's `Grant` is not carried. */
export interface HcpGrantSummary {
  grantId: string
  /** `active`, `revoked` or `expired`. */
  status: string
  issuedAt?: string
  /** `null` for a persistent grant. */
  expiresAt?: string | null
  clientId?: string
  clientName?: string
  /**
   * The `threadId` of the `hcp/grants/request` that produced the grant (the consent request's `parentThreadId`): with
   * it an approval is matched to its grant exactly. Absent on a VTA older than the one that adds it (vta-service 0.94.0
   * lists it on `grants/list`) and for a grant issued from no held request.
   */
  requestThreadId?: string
}

export interface HcpGrantList {
  grants: HcpGrantSummary[]
  /** Pass back as `cursor` for the next page; absent on the last. */
  nextCursor?: string
}

export interface HcpGrantListOptions {
  status?: 'active' | 'revoked' | 'expired'
  cursor?: string
  /** 1 to 1000. */
  limit?: number
}

export type HcpDirectiveEffect = 'deny' | 'ask-first' | 'permit'

/** What a person's directive is set to: the VTA mints the id. `text` is the person's own words. */
export interface HcpDirectiveInput {
  action: string
  effect: HcpDirectiveEffect
  text: string
  categories?: string[]
  operators?: string[]
}

export interface HcpDirective extends HcpDirectiveInput {
  directiveId: string
  createdAt: string
}

/** A standing rule is a deny; it needs `operators` or `requires` (or both). */
export interface HcpRuleInput {
  operators?: string[]
  requires?: string[]
  categories?: string[]
}

export interface HcpStandingRule extends HcpRuleInput {
  ruleId: string
  effect: 'deny'
  createdAt: string
}

export interface HcpHardDeleted {
  entryId: string
  respondedAt: string
}

export interface HcpImportOptions {
  dryRun?: boolean
  /** Maps a category in the imported document to one here. */
  categoryMap?: Record<string, string>
}

export interface HcpImportOutcome {
  id: string
  outcome: 'imported' | 'converted' | 'skipped' | 'rejected'
}

export interface HcpImportResult {
  outcomes: HcpImportOutcome[]
  dryRun?: boolean
}

export interface HcpExportOptions {
  excludeDeleted?: boolean
  includeVersions?: boolean
  includeAudit?: boolean
}

/**
 * The signed-checkpoint verdict (`audit/verify/0.1` `ext['org.openvtc.vta'].checkpoints`). `status` is
 * `noCheckpoints`, `consistent`, `truncated`, `headMismatch`, `chainBroken`, `unverifiable` or `disabled`; a value
 * outside that list is carried as is. Only `consistent` resists an adversary with write access to the store.
 */
export interface HcpAuditCheckpoints {
  status: string
  verifiedCheckpoints: number
  attestedEntries?: number
  unattestedEntries?: number
  newestCheckpointAt?: string
}

export interface HcpAuditVerification {
  /** The unkeyed hash chain's own verdict: consistency, not authenticity. */
  chainVerified: boolean
  /** Absent when the VTA predates signed checkpoints (it sends no `ext` member for them). */
  checkpoints?: HcpAuditCheckpoints
}

/** Why a call did not give its result. Nothing here carries a text, a token or a response. */
export type HcpManagementFailure =
  /** `permissionDenied`: unknown, deleted (for a revise) or not this client's: the VTA cannot say which. */
  | { ok: false; kind: 'notAvailable' }
  /** `hcp:versionConflict`: the entry changed since `expectedVersion`; re-read with `get`, then try again. */
  | { ok: false; kind: 'versionConflict' }
  /** Any other refusal (`malformedRequest`, `unsupportedVersion`, ...), or an answer that is not the task's shape. */
  | { ok: false; kind: 'error'; code: string }
  /** The VTA does not list the task (or discovery could not be read): nothing was sent. */
  | { ok: false; kind: 'unsupported' }
  /** The text is empty or too long: nothing was sent. */
  | { ok: false; kind: 'invalidInput' }
  /**
   * A chunked import is over what a VTA takes (`hcp/import/initiate:tooLarge`, more than 64 MiB), or was over it here:
   * refused before anything was sent. The import is not split; the caller does that, or does not import.
   */
  | { ok: false; kind: 'tooLarge' }
  /**
   * A chunked import was finalized (the VTA ran it) but its result could not be read or verified: the import may have
   * been applied. Do not retry: list the entities (or run the same import with `dryRun: true`) and look first, since a
   * retry is a new transfer and would import again.
   */
  | { ok: false; kind: 'outcomeUnknown' }
  | { ok: false; kind: 'unreachable' }
  | { ok: false; kind: 'off' }

export type HcpManagementResult<T> = { ok: true; value: T } | HcpManagementFailure

export interface HcpManagementPort {
  /** Every memory not withdrawn, in the VTA's order. */
  list(): Promise<HcpManagementResult<HcpMemoryEntry[]>>
  /**
   * One entry, in any status (a withdrawn one has `status` `deleted`). With `version`, that version instead of the
   * current one (`entries/get`'s `version`, in 0.1 to 0.3): the answer is the version asked for and does not say which
   * version is current. A version the entry does not have answers `notAvailable`, as an unknown entry does. A `version`
   * that is not an integer of at least 1 is `invalidInput`, nothing sent.
   */
  get(entryId: string, version?: number): Promise<HcpManagementResult<HcpMemoryEntry>>
  /** The revised entry, its `version` incremented. */
  revise(
    entryId: string,
    expectedVersion: number,
    content: HcpMemoryContent,
    reason: string
  ): Promise<HcpManagementResult<HcpMemoryEntry>>
  /** A soft delete; repeating it succeeds. */
  withdraw(entryId: string): Promise<HcpManagementResult<{ status: 'deleted' }>>

  // The V2 tasks: each answers `unsupported` (nothing sent) when the VTA does not list its type.
  listGrants(options?: HcpGrantListOptions): Promise<HcpManagementResult<HcpGrantList>>
  listDirectives(): Promise<HcpManagementResult<HcpDirective[]>>
  /**
   * `unreachable` here means the outcome is UNKNOWN: the VTA may have applied the directive. A retry is a new document
   * and the VTA mints the id, so retrying blind can make a duplicate: `listDirectives` first.
   */
  setDirective(input: HcpDirectiveInput): Promise<HcpManagementResult<HcpDirective>>
  removeDirective(directiveId: string): Promise<HcpManagementResult<Record<string, never>>>
  listRules(): Promise<HcpManagementResult<HcpStandingRule[]>>
  /** As `setDirective`: `unreachable` means the outcome is unknown; `listRules` before a retry. */
  setRule(input: HcpRuleInput): Promise<HcpManagementResult<HcpStandingRule>>
  removeRule(ruleId: string): Promise<HcpManagementResult<Record<string, never>>>
  /**
   * Erases the entry for good (not recoverable, unlike `withdraw`). The port cannot ask the person: the caller must
   * have their explicit confirmation. Repeating it after `unreachable` is safe.
   */
  hardDelete(entryId: string): Promise<HcpManagementResult<HcpHardDeleted>>
  confirmEntry(
    entryId: string,
    disposition: 'confirmed' | 'rejected',
    expectedVersion: number
  ): Promise<HcpManagementResult<HcpMemoryEntry>>
  setEntryCategories(
    entryId: string,
    categories: string[],
    expectedVersion: number
  ): Promise<HcpManagementResult<HcpMemoryEntry>>
  /** `null` lifts the restriction. */
  restrictEntryPurposes(
    entryId: string,
    permittedPurposes: string[] | null,
    expectedVersion: number
  ): Promise<HcpManagementResult<HcpMemoryEntry>>
  /** The whole context as the VTA's export document; one document, or in chunks where it is too large for one. */
  exportContext(options?: HcpExportOptions): Promise<HcpManagementResult<Record<string, unknown>>>
  /**
   * An export document (as `exportContext` returns it) into this context. The caller must have the person's explicit
   * confirmation, and should run it with `dryRun: true` first. `unreachable` means the outcome is UNKNOWN (the import
   * may have been applied): `dryRun` again, or look, before a retry, which is a new document (and, chunked, a new
   * transfer). A document carrying an `accessToken` member at any depth is refused (`invalidInput`).
   *
   * A document over {@link HCP_IMPORT_SINGLE_MAX_BYTES} (UTF-8 JSON) goes in chunks (`import/initiate`, `put-chunk`
   * per chunk, `import/finalize`, the result pulled with `get-chunk`, every transfer ended) where the VTA lists all of
   * those; else it is sent as one `hcp/import/0.1`, and the VTA decides. When the chunked set is listed, over 64 MiB it is `tooLarge`, nothing sent;
   * where it is not, the one-document import is tried and the VTA decides. After `import/finalize` ran, a result that
   * cannot be read or verified is `outcomeUnknown` (never a plain error); a finalize the VTA refuses is a real error.
   */
  importContext(
    exported: Record<string, unknown>,
    options?: HcpImportOptions
  ): Promise<HcpManagementResult<HcpImportResult>>
  /** The audit chain's verdict with the signed checkpoints'. */
  auditCheckpoints(): Promise<HcpManagementResult<HcpAuditVerification>>
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** An entry as the VTA answers it, or undefined when it is not one (no id, version or status). */
export function readHcpMemoryEntry(entry: unknown): HcpMemoryEntry | undefined {
  if (!isObject(entry) || typeof entry.id !== 'string' || entry.id === '' || !isObject(entry.record)) return undefined
  const { version, status } = entry.record
  if (typeof version !== 'number' || !Number.isInteger(version) || typeof status !== 'string') return undefined
  const content = isObject(entry.content) ? entry.content : {}
  return {
    id: entry.id,
    version,
    status,
    ...(typeof content.value === 'string' ? { text: content.value } : {}),
    ...(typeof content.language === 'string' ? { language: content.language } : {}),
  }
}

const URN = /^urn:uuid:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/
const strings = (v: unknown): string[] | undefined =>
  Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : undefined
const nonEmptyStrings = (v: string[] | undefined): boolean =>
  v === undefined || (v.length > 0 && v.every((x) => x !== ''))
const versionValid = (v: number): boolean => Number.isInteger(v) && v >= 1

function readDirective(d: unknown): HcpDirective | undefined {
  if (!isObject(d) || typeof d.directiveId !== 'string' || typeof d.action !== 'string') return undefined
  if (d.effect !== 'deny' && d.effect !== 'ask-first' && d.effect !== 'permit') return undefined
  if (typeof d.text !== 'string' || typeof d.createdAt !== 'string') return undefined
  const categories = strings(d.categories)
  const operators = strings(d.operators)
  return {
    directiveId: d.directiveId,
    action: d.action,
    effect: d.effect,
    text: d.text,
    createdAt: d.createdAt,
    ...(categories ? { categories } : {}),
    ...(operators ? { operators } : {}),
  }
}

function readRule(r: unknown): HcpStandingRule | undefined {
  if (!isObject(r) || typeof r.ruleId !== 'string' || r.effect !== 'deny' || typeof r.createdAt !== 'string')
    return undefined
  const operators = strings(r.operators)
  const requires = strings(r.requires)
  const categories = strings(r.categories)
  return {
    ruleId: r.ruleId,
    effect: 'deny',
    createdAt: r.createdAt,
    ...(operators ? { operators } : {}),
    ...(requires ? { requires } : {}),
    ...(categories ? { categories } : {}),
  }
}

function readImportOutcome(o: unknown): HcpImportOutcome | undefined {
  if (!isObject(o) || typeof o.id !== 'string') return undefined
  const { outcome } = o
  return outcome === 'imported' || outcome === 'converted' || outcome === 'skipped' || outcome === 'rejected'
    ? { id: o.id, outcome }
    : undefined
}

function readGrant(g: unknown): HcpGrantSummary | undefined {
  if (!isObject(g) || typeof g.grantId !== 'string' || typeof g.status !== 'string') return undefined
  const client = isObject(g.client) ? g.client : {}
  return {
    grantId: g.grantId,
    status: g.status,
    ...(typeof g.issuedAt === 'string' ? { issuedAt: g.issuedAt } : {}),
    ...(typeof g.expiresAt === 'string' || g.expiresAt === null ? { expiresAt: g.expiresAt } : {}),
    ...(typeof client.id === 'string' ? { clientId: client.id } : {}),
    ...(typeof client.name === 'string' ? { clientName: client.name } : {}),
    ...(typeof g.requestThreadId === 'string' && g.requestThreadId !== ''
      ? { requestThreadId: g.requestThreadId }
      : {}),
  }
}

/** Every element read, or undefined when any is not the shape (one bad row is a bad answer, not a shorter list). */
function readAll<T>(items: unknown, one: (x: unknown) => T | undefined): T[] | undefined {
  if (!Array.isArray(items)) return undefined
  const out = items.map(one)
  return out.every((x): x is T => x !== undefined) ? out : undefined
}

function readCheckpoints(c: unknown): HcpAuditCheckpoints | undefined {
  if (!isObject(c) || typeof c.status !== 'string') return undefined
  return {
    status: c.status,
    verifiedCheckpoints: typeof c.verifiedCheckpoints === 'number' ? c.verifiedCheckpoints : 0,
    ...(typeof c.attestedEntries === 'number' ? { attestedEntries: c.attestedEntries } : {}),
    ...(typeof c.unattestedEntries === 'number' ? { unattestedEntries: c.unattestedEntries } : {}),
    ...(typeof c.newestCheckpointAt === 'string' ? { newestCheckpointAt: c.newestCheckpointAt } : {}),
  }
}

/** A multihash digest (multibase `z` base58btc or `u` base64url) as bytes: sha2-256 (0x12 0x20) only, else undefined. */
function sha256FromDigestMultibase(digest: unknown): Uint8Array | undefined {
  if (typeof digest !== 'string' || digest.length < 2) return undefined
  try {
    const raw =
      digest[0] === 'z'
        ? TypedArrayEncoder.fromBase58(digest.slice(1))
        : digest[0] === 'u'
          ? TypedArrayEncoder.fromBase64Url(digest.slice(1))
          : undefined
    return raw && raw.length === 34 && raw[0] === 0x12 && raw[1] === 0x20 ? raw.slice(2) : undefined
  } catch {
    return undefined
  }
}

/** The chunk-size ceiling of the backup family's `chunkedTrustTask` (262144), which PR #1486 applies unchanged. */
export const HCP_MAX_CHUNK_SIZE = 262144
/** The chunk-size floor of the same algorithm (16384); a VTA refuses a `chunkSize` or `maxChunkSize` below it. */
export const HCP_MIN_CHUNK_SIZE = 16384
/** At most this many chunks in one transfer (the schema's `ChunkIndex` maximum is 4095). */
export const HCP_MAX_CHUNK_COUNT = 4096
/** The most one transfer carries, either way: what a VTA takes (64 MiB exactly is accepted) and Keyring will buffer. */
export const HCP_MAX_TRANSFER_BYTES = 64 * 1024 * 1024
/** @deprecated the old name of {@link HCP_MAX_TRANSFER_BYTES}. */
export const HCP_MAX_EXPORT_BYTES = HCP_MAX_TRANSFER_BYTES
/**
 * An import document up to this many UTF-8 bytes (one chunk) is sent as one `hcp/import/0.1`; a larger one goes in
 * chunks where the VTA lists the whole set. `hcp/import/0.1` declares no `tooLarge`, so there is no refusal to fall
 * back on (and a fallback after a lost answer could import twice): the size decides, before anything is sent.
 */
export const HCP_IMPORT_SINGLE_MAX_BYTES = HCP_MAX_CHUNK_SIZE
/** The code of a one-document export over the VTA's bound (14 MiB less 64 KiB): the chunked export is the way out. */
export const HCP_EXPORT_TOO_LARGE = 'hcp/export:tooLarge'
/** The code of a chunked import whose `expectedSizeBytes` is over 64 MiB. */
export const HCP_IMPORT_INITIATE_TOO_LARGE = 'hcp/import/initiate:tooLarge'

/** Every `accessToken` member at any depth: the Management Client authenticates by its signed request, not a token. */
const hasAccessToken = (value: unknown): boolean =>
  Array.isArray(value)
    ? value.some(hasAccessToken)
    : isObject(value) && Object.entries(value).some(([k, v]) => k === 'accessToken' || hasAccessToken(v))

const validCategoryMap = (m: Record<string, string> | undefined): boolean =>
  m === undefined ||
  (isObject(m) &&
    Object.keys(m).length <= 256 &&
    Object.entries(m).every(([k, v]) => k !== '' && typeof v === 'string' && v !== '' && v.length <= 2048))

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i])

type ChunkedDescriptor = {
  bundleId: string
  chunkCount: number
  chunkSize: number
  digests: Uint8Array[]
  sha256: string
  size: number
}

/** A `ChunkedDescriptor`, checked against the manifest rules (`chunkCount` = ceil(size / chunkSize), one digest each). */
function readDescriptorObject(d: unknown): ChunkedDescriptor | undefined {
  if (!isObject(d) || d.algorithm !== 'chunkedTrustTask' || typeof d.bundleId !== 'string' || !isObject(d.chunks))
    return undefined
  const { chunkSize, chunkCount, chunkDigests } = d.chunks
  const size = d.expectedSizeBytes
  // `ExpectedSha256` in the schema is `^[0-9a-f]{64}$`: lowercase hex, compared as such.
  if (typeof size !== 'number' || !Number.isInteger(size) || size < 1 || size > HCP_MAX_TRANSFER_BYTES) return undefined
  if (typeof d.expectedSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(d.expectedSha256)) return undefined
  // The schema's `ChunkSize` is 16384..262144 (a VTA refuses a `chunkSize` outside it), whatever the size of the last chunk.
  if (typeof chunkSize !== 'number' || !Number.isInteger(chunkSize)) return undefined
  if (chunkSize < HCP_MIN_CHUNK_SIZE || chunkSize > HCP_MAX_CHUNK_SIZE || typeof chunkCount !== 'number')
    return undefined
  if (chunkCount < 1 || chunkCount > HCP_MAX_CHUNK_COUNT || chunkCount !== Math.ceil(size / chunkSize)) return undefined
  if (!Array.isArray(chunkDigests) || chunkDigests.length !== chunkCount) return undefined
  const digests = chunkDigests.map(sha256FromDigestMultibase)
  if (!digests.every((x): x is Uint8Array => x !== undefined)) return undefined
  return { bundleId: d.bundleId, chunkCount, chunkSize, digests, sha256: d.expectedSha256, size }
}

/** The multibase (`z`, base58btc: the spec's RECOMMENDED form) multihash of the sha2-256 of `bytes`. */
const digestMultibase = (bytes: Uint8Array) =>
  `z${TypedArrayEncoder.toBase58(Uint8Array.from([0x12, 0x20, ...sha256(bytes)]))}`

const fail = (
  kind: 'notAvailable' | 'versionConflict' | 'unsupported' | 'invalidInput' | 'tooLarge'
): HcpManagementFailure => ({
  ok: false,
  kind,
})
const unknownOutcome = (): HcpManagementFailure => ({ ok: false, kind: 'outcomeUnknown' })
const shape = (): HcpManagementFailure => ({ ok: false, kind: 'error', code: 'unexpectedAnswer' })

/** What a chunked import needs listed: the four tasks of the upload, plus `get-chunk` for the staged result. */
const CHUNKED_IMPORT_TYPES = [
  HCP_IMPORT_INITIATE,
  HCP_TRANSFER_PUT_CHUNK,
  HCP_IMPORT_FINALIZE,
  HCP_TRANSFER_GET_CHUNK,
  HCP_TRANSFER_END,
]

/** HCP's completion-only result (HCP 5.6): `{ completion: { outcome: 'committed', representation: 'not-included' } }`, alone. */
const isCompletionOnly = (a: unknown): boolean =>
  isObject(a) &&
  Object.keys(a).length === 1 &&
  isObject(a.completion) &&
  a.completion.outcome === 'committed' &&
  a.completion.representation === 'not-included'
const COMPLETION_ONLY = Symbol('completionOnly')

/** `hcp/import/0.1`'s answer payload (also what the chunked import stages as its result), or undefined. */
function readImportResult(a: unknown): HcpImportResult | undefined {
  if (!isObject(a)) return undefined
  const outcomes = readAll(a.outcomes, readImportOutcome)
  return outcomes ? { outcomes, ...(typeof a.dryRun === 'boolean' ? { dryRun: a.dryRun } : {}) } : undefined
}

/** The port over the VTA's HCP port. One per session: it keeps the discovery answer once that is a listing. */
export function hcpManagementPort(deps: { port: HcpVtaPort }): HcpManagementPort {
  let listed: Set<string> | undefined
  let asking: Promise<Set<string> | undefined> | undefined

  const supported = (): Promise<Set<string> | undefined> => {
    if (listed) return Promise.resolve(listed)
    if (!asking) {
      const ask = deps.port.supportedTypes ? deps.port.supportedTypes() : Promise.resolve(undefined)
      asking = ask
        .then((types) => {
          if (!types || types.length === 0) return undefined
          listed = new Set(types)
          return listed
        })
        .catch(() => undefined)
        .finally(() => {
          asking = undefined
        })
    }
    return asking
  }

  /** One task, given the type to send (chosen from the discovery answer by the caller), mapped to a result. */
  const send = async <T>(
    type: string,
    payload: Record<string, unknown>,
    read: (answer: unknown) => T | undefined
  ): Promise<HcpManagementResult<T>> => {
    // Never a token: the Management Client authenticates by its signed request.
    const body = { ...payload }
    delete body.accessToken
    const outcome = await callHcp<unknown>(deps.port, type, body)
    if (outcome.ok) {
      const value = read(outcome.value)
      return value === undefined ? shape() : { ok: true, value }
    }
    if ('off' in outcome) return { ok: false, kind: 'off' }
    if ('unreachable' in outcome) return { ok: false, kind: 'unreachable' }
    if (outcome.refused === 'permissionDenied') return fail('notAvailable')
    if (outcome.refused === 'hcp:versionConflict') return fail('versionConflict')
    if (outcome.refused === HCP_IMPORT_INITIATE_TOO_LARGE) return fail('tooLarge')
    if (outcome.refused === 'unsupportedVersion') listed = undefined
    return { ok: false, kind: 'error', code: outcome.refused }
  }

  /** The task as the VTA lists it, or `unsupported` (nothing sent) when it does not or discovery cannot be read. */
  const ifListed = async (type: string): Promise<HcpManagementFailure | undefined> =>
    (await supported())?.has(type) ? undefined : fail('unsupported')

  const readEntryAnswer = (answer: unknown) => (isObject(answer) ? readHcpMemoryEntry(answer.entry) : undefined)
  /** The entry the VTA answers, only when it is the one asked about (a VTA answering about another is a bad answer). */
  const readEntryFor = (entryId: string) => (answer: unknown) => {
    const entry = readEntryAnswer(answer)
    return entry?.id === entryId ? entry : undefined
  }

  /** @versionLadder hcp/entries/get */
  const getEntry = async (entryId: string, version?: number): Promise<HcpManagementResult<HcpMemoryEntry>> => {
    if (version !== undefined && !versionValid(version)) return fail('invalidInput')
    const types = await supported()
    const type = HCP_ENTRIES_GET_VERSIONS.find((v) => types?.has(v))
    if (!type) return fail('unsupported')
    const payload = {
      entryId,
      ...(type === HCP_ENTRIES_GET_02 ? { purpose: HCP_MANAGEMENT_PURPOSE } : {}),
      ...(version !== undefined ? { version } : {}),
    }
    return send(type, payload, readEntryAnswer)
  }

  return {
    async list() {
      const unsupported = await ifListed(HCP_EXPORT)
      if (unsupported) return unsupported
      return send(HCP_EXPORT, { excludeDeleted: true }, (answer) => {
        const entries = isObject(answer) && isObject(answer.export) ? answer.export.entries : undefined
        if (!Array.isArray(entries)) return undefined
        return entries.map(readHcpMemoryEntry).filter((e): e is HcpMemoryEntry => e !== undefined)
      })
    },

    /** @versionLadder hcp/entries/get */
    get: getEntry,

    /** @versionLadder hcp/entries/revise */
    async revise(entryId, expectedVersion, content, reason) {
      if (!hcpMemoryTextValid(content.text)) return fail('invalidInput')
      const types = await supported()
      const type = HCP_ENTRIES_REVISE_VERSIONS.find((v) => types?.has(v))
      if (!type) return fail('unsupported')
      const outcome = await send(
        type,
        {
          entryId,
          expectedVersion,
          content: { profile: HCP_GENERAL_CONTEXT_PROFILE, value: content.text.trim(), language: content.language },
          reason,
          ...(type === HCP_ENTRIES_REVISE_03 ? { purpose: HCP_MANAGEMENT_PURPOSE } : {}),
        },
        (answer) => readEntryAnswer(answer) ?? (isCompletionOnly(answer) ? COMPLETION_ONLY : undefined)
      )
      if (!outcome.ok) return outcome
      // The completion-only answer says the revision committed, with no entry: read the entry back.
      return outcome.value === COMPLETION_ONLY ? getEntry(entryId) : { ok: true, value: outcome.value }
    },

    /** @versionLadder hcp/entries/withdraw */
    async withdraw(entryId) {
      const types = await supported()
      const type = HCP_ENTRIES_WITHDRAW_VERSIONS.find((v) => types?.has(v))
      if (!type) return fail('unsupported')
      return send(
        type,
        {
          entryId,
          reason: HCP_WITHDRAW_REASON,
          ...(type === HCP_ENTRIES_WITHDRAW_03 ? { purpose: HCP_MANAGEMENT_PURPOSE } : {}),
        },
        // The completion-only answer says the withdrawal committed.
        (answer) =>
          isObject(answer) && (answer.status === 'deleted' || isCompletionOnly(answer))
            ? { status: 'deleted' as const }
            : undefined
      )
    },

    // The V2 tasks. Each one is its own task type, version-pinned (the VTA lists 0.1 only), and each mutating call
    // builds its payload afresh and goes through `send` once: nothing here keeps a document, an id or an answer, so a
    // retry by the caller is a new call, hence a new document with a new id (the port mints the id per `task` call),
    // never the same one resent.
    async listGrants(options = {}) {
      const unsupported = await ifListed(HCP_GRANTS_LIST)
      if (unsupported) return unsupported
      const { status, cursor, limit } = options
      if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 1000)) return fail('invalidInput')
      if (cursor !== undefined && cursor === '') return fail('invalidInput')
      return send(
        HCP_GRANTS_LIST,
        {
          ...(status ? { status } : {}),
          ...(cursor ? { cursor } : {}),
          ...(limit !== undefined ? { limit } : {}),
        },
        (answer) => {
          const grants = isObject(answer) ? readAll(answer.grants, readGrant) : undefined
          if (!grants) return undefined
          return {
            grants,
            ...(typeof (answer as Record<string, unknown>).nextCursor === 'string'
              ? { nextCursor: (answer as Record<string, string>).nextCursor }
              : {}),
          }
        }
      )
    },

    async listDirectives() {
      const unsupported = await ifListed(HCP_DIRECTIVES_LIST)
      if (unsupported) return unsupported
      return send(HCP_DIRECTIVES_LIST, {}, (a) => (isObject(a) ? readAll(a.directives, readDirective) : undefined))
    },

    async setDirective(input) {
      const { action, effect, text, categories, operators } = input
      if (action === '' || text.trim() === '' || text.length > 4096) return fail('invalidInput')
      if (!nonEmptyStrings(categories) || !nonEmptyStrings(operators)) return fail('invalidInput')
      const unsupported = await ifListed(HCP_DIRECTIVES_SET)
      if (unsupported) return unsupported
      return send(
        HCP_DIRECTIVES_SET,
        { action, effect, text, ...(categories ? { categories } : {}), ...(operators ? { operators } : {}) },
        (a) => (isObject(a) ? readDirective(a.directive) : undefined)
      )
    },

    async removeDirective(directiveId) {
      if (!URN.test(directiveId)) return fail('invalidInput')
      const unsupported = await ifListed(HCP_DIRECTIVES_REMOVE)
      if (unsupported) return unsupported
      return send(HCP_DIRECTIVES_REMOVE, { directiveId }, (a) => (isObject(a) ? {} : undefined))
    },

    async listRules() {
      const unsupported = await ifListed(HCP_RULES_LIST)
      if (unsupported) return unsupported
      return send(HCP_RULES_LIST, {}, (a) => (isObject(a) ? readAll(a.rules, readRule) : undefined))
    },

    async setRule(input) {
      const { operators, requires, categories } = input
      if (!nonEmptyStrings(operators) || !nonEmptyStrings(requires) || !nonEmptyStrings(categories))
        return fail('invalidInput')
      if (!operators && !requires) return fail('invalidInput') // the spec's anyOf: operators or requires
      const unsupported = await ifListed(HCP_RULES_SET)
      if (unsupported) return unsupported
      return send(
        HCP_RULES_SET,
        {
          ...(operators ? { operators } : {}),
          ...(requires ? { requires } : {}),
          ...(categories ? { categories } : {}),
        },
        (a) => (isObject(a) ? readRule(a.rule) : undefined)
      )
    },

    async removeRule(ruleId) {
      if (!URN.test(ruleId)) return fail('invalidInput')
      const unsupported = await ifListed(HCP_RULES_REMOVE)
      if (unsupported) return unsupported
      return send(HCP_RULES_REMOVE, { ruleId }, (a) => (isObject(a) ? {} : undefined))
    },

    async hardDelete(entryId) {
      if (!URN.test(entryId)) return fail('invalidInput')
      const unsupported = await ifListed(HCP_ENTRIES_HARD_DELETE)
      if (unsupported) return unsupported
      return send(HCP_ENTRIES_HARD_DELETE, { entryId }, (a) =>
        isObject(a) && a.hardDeleted === true && a.entryId === entryId && typeof a.respondedAt === 'string'
          ? { entryId: a.entryId, respondedAt: a.respondedAt }
          : undefined
      )
    },

    async confirmEntry(entryId, disposition, expectedVersion) {
      if (!URN.test(entryId) || !versionValid(expectedVersion)) return fail('invalidInput')
      if (disposition !== 'confirmed' && disposition !== 'rejected') return fail('invalidInput')
      const unsupported = await ifListed(HCP_ENTRIES_CONFIRM)
      if (unsupported) return unsupported
      return send(HCP_ENTRIES_CONFIRM, { entryId, disposition, expectedVersion }, readEntryFor(entryId))
    },

    async setEntryCategories(entryId, categories, expectedVersion) {
      if (!URN.test(entryId) || !versionValid(expectedVersion)) return fail('invalidInput')
      if (categories.length === 0 || categories.length > 256 || !nonEmptyStrings(categories))
        return fail('invalidInput')
      if (new Set(categories).size !== categories.length) return fail('invalidInput') // the spec: uniqueItems
      const unsupported = await ifListed(HCP_ENTRIES_SET_CATEGORIES)
      if (unsupported) return unsupported
      return send(HCP_ENTRIES_SET_CATEGORIES, { entryId, categories, expectedVersion }, readEntryFor(entryId))
    },

    async restrictEntryPurposes(entryId, permittedPurposes, expectedVersion) {
      if (!URN.test(entryId) || !versionValid(expectedVersion)) return fail('invalidInput')
      if (permittedPurposes !== null) {
        if (permittedPurposes.length > 256 || permittedPurposes.some((x) => x === '')) return fail('invalidInput')
        if (new Set(permittedPurposes).size !== permittedPurposes.length) return fail('invalidInput')
      }
      const unsupported = await ifListed(HCP_ENTRIES_RESTRICT_PURPOSES)
      if (unsupported) return unsupported
      return send(HCP_ENTRIES_RESTRICT_PURPOSES, { entryId, permittedPurposes, expectedVersion }, readEntryFor(entryId))
    },

    async exportContext(options = {}) {
      const types = await supported()
      const single = types?.has(HCP_EXPORT) === true
      const chunked = [HCP_EXPORT_INITIATE, HCP_TRANSFER_GET_CHUNK, HCP_TRANSFER_END].every((t) => types?.has(t))
      if (!single && !chunked) return fail('unsupported')
      const body: Record<string, unknown> = {}
      for (const key of ['excludeDeleted', 'includeVersions', 'includeAudit'] as const)
        if (options[key] !== undefined) body[key] = options[key]
      if (single) {
        const whole = await send(HCP_EXPORT, body, (a) => (isObject(a) && isObject(a.export) ? a.export : undefined))
        // Too large for one document (the spec's `tooLarge`): the chunked carriage, where the VTA lists it.
        const tooLarge =
          !whole.ok &&
          whole.kind === 'error' &&
          (whole.code === HCP_EXPORT_TOO_LARGE || whole.code.endsWith(':tooLarge'))
        if (whole.ok || !tooLarge || !chunked) return whole
      }
      return exportInChunks(body)
    },

    async importContext(exported, options = {}) {
      const { dryRun, categoryMap } = options
      if (!isObject(exported) || hasAccessToken(exported) || !validCategoryMap(categoryMap)) return fail('invalidInput')
      const text = JSON.stringify(exported)
      const bytes = TypedArrayEncoder.fromUtf8String(text)
      if (bytes.length > HCP_IMPORT_SINGLE_MAX_BYTES) {
        const types = await supported()
        if (CHUNKED_IMPORT_TYPES.every((t) => types?.has(t))) {
          if (bytes.length > HCP_MAX_TRANSFER_BYTES) return fail('tooLarge')
          return importInChunks(bytes, {
            ...(dryRun !== undefined ? { dryRun } : {}),
            ...(categoryMap ? { categoryMap } : {}),
          })
        }
      }
      const types = await supported()
      const type = HCP_IMPORT_VERSIONS.find((v) => types?.has(v))
      if (!type) return fail('unsupported')
      return send(
        type,
        {
          export: exported,
          ...(dryRun !== undefined ? { dryRun } : {}),
          ...(categoryMap ? { categoryMap } : {}),
        },
        readImportResult
      )
    },

    async auditCheckpoints() {
      const unsupported = await ifListed(AUDIT_VERIFY)
      if (unsupported) return unsupported
      return send(AUDIT_VERIFY, {}, (a) => {
        if (!isObject(a) || typeof a.verified !== 'boolean') return undefined
        const vta = isObject(a.ext) && isObject(a.ext[HCP_VTA_EXT_KEY]) ? a.ext[HCP_VTA_EXT_KEY] : undefined
        const raw = vta?.checkpoints
        if (raw === undefined) return { chainVerified: a.verified }
        const checkpoints = readCheckpoints(raw)
        return checkpoints ? { chainVerified: a.verified, checkpoints } : undefined
      })
    },
  }

  /**
   * Pulls and checks a staged transfer: every chunk (against the signed manifest's digest and its exact length, one
   * re-request on a mismatch), then the whole against `expectedSha256` and `expectedSizeBytes`. Does not end the
   * transfer: the caller does, whatever happened.
   */
  async function pullStaged(
    d: ChunkedDescriptor,
    digestCode = 'exportDigest'
  ): Promise<HcpManagementResult<Uint8Array>> {
    const { bundleId, chunkCount, chunkSize, digests, sha256: expectedSha, size } = d
    const parts: Uint8Array[] = []
    let total = 0
    for (let index = 0; index < chunkCount; index++) {
      let bytes: Uint8Array | undefined
      for (let attempt = 0; attempt < 2 && !bytes; attempt++) {
        const got = await send(HCP_TRANSFER_GET_CHUNK, { bundleId, index }, (a) => {
          if (!isObject(a) || a.index !== index || typeof a.data !== 'string') return undefined
          try {
            const raw = TypedArrayEncoder.fromBase64Url(a.data)
            // Every chunk but the last is exactly `chunkSize`; the last holds the rest. Nothing longer is buffered.
            const expected = index < chunkCount - 1 ? chunkSize : size - chunkSize * (chunkCount - 1)
            if (raw.length !== expected) return undefined
            return sameBytes(sha256(raw), digests[index]) ? raw : undefined
          } catch {
            return undefined
          }
        })
        if (got.ok) bytes = got.value
        else if (!(got.kind === 'error' && got.code === 'unexpectedAnswer')) return got
      }
      if (!bytes) return { ok: false, kind: 'error', code: 'chunkDigest' }
      total += bytes.length
      if (total > size) return { ok: false, kind: 'error', code: digestCode }
      parts.push(bytes)
    }
    const whole = new Uint8Array(total)
    let at = 0
    for (const part of parts) {
      whole.set(part, at)
      at += part.length
    }
    if (whole.length !== size || bytesToHex(sha256(whole)) !== expectedSha)
      return { ok: false, kind: 'error', code: digestCode }
    return { ok: true, value: whole }
  }

  function readJsonObject(whole: Uint8Array): Record<string, unknown> | undefined {
    try {
      const parsed: unknown = JSON.parse(TypedArrayEncoder.toUtf8String(whole))
      return isObject(parsed) ? parsed : undefined
    } catch {
      return undefined
    }
  }

  /** `transfer/end` for a transfer that may be open; its answer does not matter (a second end succeeds too). */
  async function endTransfer(bundleId: string): Promise<void> {
    await send(HCP_TRANSFER_END, { bundleId }, () => true)
  }

  /**
   * The chunked export (trust-tasks-tf PR #1486): initiate, pull and check every chunk, parse, and end the transfer
   * whatever happened. Reads only; nothing here is logged. No `maxChunkSize` is sent (the VTA's default is within
   * 16384..262144, and a value outside is `malformedRequest`); a descriptor outside that range is refused.
   */
  async function exportInChunks(body: Record<string, unknown>): Promise<HcpManagementResult<Record<string, unknown>>> {
    const started = await send(HCP_EXPORT_INITIATE, body, (a) => a)
    if (!started.ok) return started
    const answer = started.value
    const rawId = isObject(answer) && isObject(answer.descriptor) ? answer.descriptor.bundleId : undefined
    const descriptor = readDescriptorObject(isObject(answer) ? answer.descriptor : undefined)
    if (!descriptor) {
      // A transfer may be open on the VTA though its descriptor is refused here: end it if it can be named.
      if (typeof rawId === 'string') await endTransfer(rawId)
      return shape()
    }
    try {
      const whole = await pullStaged(descriptor)
      if (!whole.ok) return whole
      const parsed = readJsonObject(whole.value)
      return parsed ? { ok: true, value: parsed } : shape()
    } finally {
      await endTransfer(descriptor.bundleId)
    }
  }

  /**
   * The chunked import (trust-tasks-tf PR #1486): commit to the bytes (size, whole sha256, every chunk's digest) and the
   * options at `import/initiate`, upload each chunk, `import/finalize`, pull the staged result (a chunked descriptor of
   * its own) and read it as `hcp/import/0.1`'s answer; every transfer opened is ended whatever happened. No token is
   * sent. A failure after `finalize` was sent leaves the outcome unknown (see {@link HcpManagementPort.importContext}).
   */
  async function importInChunks(
    bytes: Uint8Array,
    options: HcpImportOptions
  ): Promise<HcpManagementResult<HcpImportResult>> {
    const chunkSize = HCP_MAX_CHUNK_SIZE
    const chunkCount = Math.ceil(bytes.length / chunkSize)
    if (bytes.length < 1 || bytes.length > HCP_MAX_TRANSFER_BYTES) return fail('tooLarge')
    if (chunkCount > HCP_MAX_CHUNK_COUNT) return fail('tooLarge')
    const chunks = Array.from({ length: chunkCount }, (_, i) => bytes.subarray(i * chunkSize, (i + 1) * chunkSize))
    const opened = await send(
      HCP_IMPORT_INITIATE,
      {
        expectedSha256: bytesToHex(sha256(bytes)),
        expectedSizeBytes: bytes.length,
        chunks: { chunkSize, chunkCount, chunkDigests: chunks.map(digestMultibase) },
        ...options,
      },
      (a) => (isObject(a) && typeof a.bundleId === 'string' && a.bundleId !== '' ? a.bundleId : undefined)
    )
    if (!opened.ok) return opened
    const bundleId = opened.value
    let resultBundleId: string | undefined
    try {
      for (let index = 0; index < chunkCount; index++) {
        const put = await send(
          HCP_TRANSFER_PUT_CHUNK,
          {
            bundleId,
            index,
            digestMultibase: digestMultibase(chunks[index]),
            data: TypedArrayEncoder.toBase64Url(chunks[index]),
          },
          (a) =>
            isObject(a) &&
            a.bundleId === bundleId &&
            a.index === index &&
            typeof a.remainingCount === 'number' &&
            a.remainingCount === chunkCount - 1 - index &&
            typeof a.stored === 'boolean'
              ? true
              : undefined
        )
        if (!put.ok) return put
      }
      const finalized = await send(HCP_IMPORT_FINALIZE, { bundleId }, (a) => (isObject(a) ? a.result : undefined))
      if (!finalized.ok) {
        // A refusal from the VTA is a real one (not applied); an answer it gave that is not readable is not.
        return finalized.kind === 'error' && finalized.code === 'unexpectedAnswer' ? unknownOutcome() : finalized
      }
      // From here the VTA has run the import: nothing that goes wrong below says it did not happen.
      const raw = finalized.value
      if (isObject(raw) && typeof raw.bundleId === 'string') resultBundleId = raw.bundleId
      const descriptor = readDescriptorObject(raw)
      if (!descriptor) return unknownOutcome()
      const whole = await pullStaged(descriptor, 'importResultDigest')
      if (!whole.ok) return unknownOutcome()
      const parsed = readJsonObject(whole.value)
      const value = parsed ? readImportResult(parsed) : undefined
      return value ? { ok: true, value } : unknownOutcome()
    } finally {
      await endTransfer(bundleId)
      if (resultBundleId !== undefined && resultBundleId !== bundleId) await endTransfer(resultBundleId)
    }
  }
}
