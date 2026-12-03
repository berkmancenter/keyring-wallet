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

/**
 * The signed audit checkpoints ride in `audit/verify/0.1`'s response `ext` (no hcp task for them), under the VTA's own
 * key: `ext['org.openvtc.vta'].checkpoints` (vta-sdk `VtaVerifyExt`). The type is in the vendored
 * `@openvtc/trust-tasks`; the `ext` member is the VTA's (VTI 6c236552, #3001), so an older VTA answers none.
 */
export const AUDIT_VERIFY = 'https://trusttasks.org/spec/audit/verify/0.1'
export const HCP_VTA_EXT_KEY = 'org.openvtc.vta'

/**
 * Chunked export and import (trust-tasks-tf PR #1486, `feat/hcp-chunked-transfer`, DRAFT and NOT MERGED: no spec
 * release carries these and no VTA lists them yet, 2026-12-02). The constants follow that PR's `specs/hcp/...` paths;
 * if the PR renames a type they change with it. Gated on discovery like the rest, so today they are never sent.
 * Only the export side is read here (`exportContext` falls back to it when `hcp/export/0.1` is refused as too
 * large); the import side (`import/initiate`, `transfer/put-chunk`, `import/finalize`) is named for the day it is
 * built and used by nothing.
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
  | { ok: false; kind: 'unreachable' }
  | { ok: false; kind: 'off' }

export type HcpManagementResult<T> = { ok: true; value: T } | HcpManagementFailure

export interface HcpManagementPort {
  /** Every memory not withdrawn, in the VTA's order. */
  list(): Promise<HcpManagementResult<HcpMemoryEntry[]>>
  get(entryId: string): Promise<HcpManagementResult<HcpMemoryEntry>>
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
   * may have been applied): `dryRun` again, or look, before a retry, which is a new document. A document carrying an
   * `accessToken` member at any depth is refused (`invalidInput`), and one too large for a single document is the VTA's
   * `tooLarge` as a plain error: there is no chunked import here yet.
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

/** The chunk-size bound of the backup family's `chunkedTrustTask` (262144), which PR #1486 applies unchanged. */
export const HCP_MAX_CHUNK_SIZE = 262144
/** What Keyring will buffer of a chunked export, whatever the VTA claims (the spec allows up to 1 GiB). */
export const HCP_MAX_EXPORT_BYTES = 64 * 1024 * 1024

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

/** The chunked descriptor, checked against the manifest rules (`chunkCount` = ceil(size / chunkSize), one digest each). */
function readDescriptor(
  answer: unknown
):
  | { bundleId: string; chunkCount: number; chunkSize: number; digests: Uint8Array[]; sha256: string; size: number }
  | undefined {
  const d = isObject(answer) && isObject(answer.descriptor) ? answer.descriptor : undefined
  if (!d || d.algorithm !== 'chunkedTrustTask' || typeof d.bundleId !== 'string' || !isObject(d.chunks))
    return undefined
  const { chunkSize, chunkCount, chunkDigests } = d.chunks
  const size = d.expectedSizeBytes
  // `ExpectedSha256` in the draft schema is `^[0-9a-f]{64}$`: lowercase hex, compared as such.
  if (typeof size !== 'number' || !Number.isInteger(size) || size < 1 || size > HCP_MAX_EXPORT_BYTES) return undefined
  if (typeof d.expectedSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(d.expectedSha256)) return undefined
  if (typeof chunkSize !== 'number' || !Number.isInteger(chunkSize) || chunkSize < 1) return undefined
  if (chunkSize > HCP_MAX_CHUNK_SIZE || typeof chunkCount !== 'number') return undefined
  if (chunkCount < 1 || chunkCount > 4096 || chunkCount !== Math.ceil(size / chunkSize)) return undefined
  if (!Array.isArray(chunkDigests) || chunkDigests.length !== chunkCount) return undefined
  const digests = chunkDigests.map(sha256FromDigestMultibase)
  if (!digests.every((x): x is Uint8Array => x !== undefined)) return undefined
  return { bundleId: d.bundleId, chunkCount, chunkSize, digests, sha256: d.expectedSha256, size }
}

const fail = (kind: 'notAvailable' | 'versionConflict' | 'unsupported' | 'invalidInput'): HcpManagementFailure => ({
  ok: false,
  kind,
})
const shape = (): HcpManagementFailure => ({ ok: false, kind: 'error', code: 'unexpectedAnswer' })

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
    async get(entryId) {
      const types = await supported()
      const type = HCP_ENTRIES_GET_VERSIONS.find((v) => types?.has(v))
      if (!type) return fail('unsupported')
      const payload = type === HCP_ENTRIES_GET_02 ? { entryId, purpose: HCP_MANAGEMENT_PURPOSE } : { entryId }
      return send(type, payload, readEntryAnswer)
    },

    async revise(entryId, expectedVersion, content, reason) {
      if (!hcpMemoryTextValid(content.text)) return fail('invalidInput')
      const unsupported = await ifListed(HCP_ENTRIES_REVISE_02) // version-pinned: the VTA lists revise 0.2 only
      if (unsupported) return unsupported
      return send(
        HCP_ENTRIES_REVISE_02, // version-pinned: the VTA lists revise 0.2 only
        {
          entryId,
          expectedVersion,
          content: { profile: HCP_GENERAL_CONTEXT_PROFILE, value: content.text.trim(), language: content.language },
          reason,
        },
        readEntryAnswer
      )
    },

    async withdraw(entryId) {
      const unsupported = await ifListed(HCP_ENTRIES_WITHDRAW_02) // version-pinned: the VTA lists withdraw 0.2 only
      if (unsupported) return unsupported
      return send(
        HCP_ENTRIES_WITHDRAW_02, // version-pinned: the VTA lists withdraw 0.2 only
        { entryId, reason: HCP_WITHDRAW_REASON },
        (answer) => (isObject(answer) && answer.status === 'deleted' ? { status: 'deleted' as const } : undefined)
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
        const tooLarge = !whole.ok && whole.kind === 'error' && whole.code.endsWith(':tooLarge')
        if (whole.ok || !tooLarge || !chunked) return whole
      }
      return exportInChunks(body)
    },

    async importContext(exported, options = {}) {
      const { dryRun, categoryMap } = options
      if (!isObject(exported) || hasAccessToken(exported) || !validCategoryMap(categoryMap)) return fail('invalidInput')
      const unsupported = await ifListed(HCP_IMPORT)
      if (unsupported) return unsupported
      return send(
        HCP_IMPORT,
        {
          export: exported,
          ...(dryRun !== undefined ? { dryRun } : {}),
          ...(categoryMap ? { categoryMap } : {}),
        },
        (a): HcpImportResult | undefined => {
          if (!isObject(a)) return undefined
          const outcomes = readAll(a.outcomes, readImportOutcome)
          return outcomes ? { outcomes, ...(typeof a.dryRun === 'boolean' ? { dryRun: a.dryRun } : {}) } : undefined
        }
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
   * The chunked export (trust-tasks-tf PR #1486): initiate, pull every chunk (each checked against the signed
   * manifest, one re-request on a mismatch), check the whole against `expectedSha256` and `expectedSizeBytes`, parse,
   * and end the transfer whatever happened. Reads only; nothing here is logged.
   */
  async function exportInChunks(body: Record<string, unknown>): Promise<HcpManagementResult<Record<string, unknown>>> {
    const started = await send(HCP_EXPORT_INITIATE, body, (a) => a)
    if (!started.ok) return started
    const answer = started.value
    const rawId = isObject(answer) && isObject(answer.descriptor) ? answer.descriptor.bundleId : undefined
    const descriptor = readDescriptor(answer)
    if (!descriptor) {
      // A transfer may be open on the VTA though its descriptor is refused here: end it if it can be named.
      if (typeof rawId === 'string') await send(HCP_TRANSFER_END, { bundleId: rawId }, () => true)
      return shape()
    }
    const { bundleId, chunkCount, chunkSize, digests, sha256: expectedSha, size } = descriptor
    try {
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
        if (total > size) return { ok: false, kind: 'error', code: 'exportDigest' }
        parts.push(bytes)
      }
      const whole = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
      let at = 0
      for (const part of parts) {
        whole.set(part, at)
        at += part.length
      }
      if (whole.length !== size || bytesToHex(sha256(whole)) !== expectedSha)
        return { ok: false, kind: 'error', code: 'exportDigest' }
      let parsed: unknown
      try {
        parsed = JSON.parse(TypedArrayEncoder.toUtf8String(whole))
      } catch {
        return shape()
      }
      return isObject(parsed) ? { ok: true, value: parsed } : shape()
    } finally {
      await send(HCP_TRANSFER_END, { bundleId }, () => true)
    }
  }
}
