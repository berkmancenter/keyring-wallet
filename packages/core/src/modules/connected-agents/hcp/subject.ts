/**
 * The person's `subject.id` on their own VTA, as Keyring (the Management Client) writes it in `hcp/entries/create`.
 *
 * The VTA names the person to each client by a pairwise identifier, `pairwise_subject_id(<client VID>)`, an HMAC under
 * a per-instance secret (VTI hcp.md §3, §11 decision 2). For a tokenless create that is the Management Client's own
 * pairwise identifier, which Keyring cannot compute. So Keyring does not choose it: the VTA sets the canonical
 * `subject.id` on a tokenless create, whatever the create carried, and answers it in the create response's whole
 * `Entry` (VTI demo contract item 9). Keyring keeps the `subject.id` of the latest create answer here, per VTA and
 * manager DID, and sends it on every later create. Before the first answer it sends {@link hcpSubjectPlaceholder},
 * never the manager DID: the person is not their admin DID, and the audit log names them by the pairwise id.
 *
 * The answer always wins: a cached value that differs from the one a create answers (a VTA reset or re-linked, a VTA
 * that echoed an earlier placeholder) is replaced by the answered one.
 *
 * @module connected-agents/hcp/subject
 */
import { type Agent, utils } from '@credo-ts/core'

import { getKeyed, putKeyed } from '../../trust-tasks/module/keyedRecords'
import { HCP_CONNECTION_RECORD_TYPE } from './store'

/** The kind of the cached subject record: the HCP record type, keyed by `<vtaDid> <managerDid>`. */
export const HCP_SUBJECT_KIND = 'subject'

/** Where Keyring keeps the `subject.id` its VTA answered, for one manager DID. */
export interface HcpSubjectCache {
  get(managerDid: string): Promise<string | undefined>
  put(managerDid: string, subjectId: string): Promise<void>
}

/** The cached record's content. */
export interface HcpSubjectRecord {
  vtaDid: string
  managerDid: string
  subjectId: string
  learntAt: string
}

/** A `subject.id` for a create sent before the VTA has answered one: a fresh `urn:uuid:`, never the manager DID. */
export const hcpSubjectPlaceholder = (): string => `urn:uuid:${utils.uuid()}`

/** The HCP subject cache for `vtaDid`, as a Credo generic record beside the HCP connections. */
export function hcpSubjectStore(agent: Agent, vtaDid: string, clock: () => Date = () => new Date()): HcpSubjectCache {
  const key = (managerDid: string) => `${vtaDid} ${managerDid}`
  return {
    async get(managerDid) {
      const r = await getKeyed<HcpSubjectRecord>(agent, HCP_CONNECTION_RECORD_TYPE, HCP_SUBJECT_KIND, key(managerDid))
      return r && r.vtaDid === vtaDid && r.managerDid === managerDid && isSubjectId(r.subjectId)
        ? r.subjectId
        : undefined
    },
    async put(managerDid, subjectId) {
      const content: HcpSubjectRecord = { vtaDid, managerDid, subjectId, learntAt: clock().toISOString() }
      await putKeyed(agent, HCP_CONNECTION_RECORD_TYPE, HCP_SUBJECT_KIND, key(managerDid), { ...content })
    },
  }
}

const isSubjectId = (v: unknown): v is string => typeof v === 'string' && v.trim() !== ''
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The whole `Entry` a tokenless create answers (HCP 4.2, 5.2.3), as far as Keyring reads it. */
export interface HcpCreatedEntry {
  /** The provider-assigned entry id. */
  id: string
  /** The canonical `subject.id` the VTA stored, when the answer names one. */
  subjectId?: string
  /** `record.version`, when the answer gives a number. */
  version?: number
}

/**
 * The `Entry` in a create answer, or undefined when `entry` is not one: absent, not an object, or with no `id` (a
 * `Disclosure`, with its grant-scoped `ref`, is what a Context Client's create answers, not the Management Client's).
 */
export function readCreatedEntry(entry: unknown): HcpCreatedEntry | undefined {
  if (!isObject(entry) || !isSubjectId(entry.id)) return undefined
  const subjectId = isObject(entry.subject) && isSubjectId(entry.subject.id) ? entry.subject.id : undefined
  const version = isObject(entry.record) && typeof entry.record.version === 'number' ? entry.record.version : undefined
  return {
    id: entry.id,
    ...(subjectId !== undefined ? { subjectId } : {}),
    ...(version !== undefined ? { version } : {}),
  }
}
