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
 * Words are the screens': nothing here is shown to a person. Nothing here logs a payload, a text or a response.
 *
 * @module connected-agents/hcp/memories/managementPort
 */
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
  }
}
