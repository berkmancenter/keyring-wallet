/**
 * The person's Management Client on their own VTA (agent-connect plan §10 item 29, VTI-Q54): the keys that answer for
 * the person, set by the phone with `hcp/management-client/set` and read with `get` (vta-service 0.97.0, VTI #3029 and
 * #3034), so nothing is edited in the VTA's `[hcp] management_client` setting.
 *
 * Which DID is sent: the DID this phone signs its tasks with, read from the VTA session at each call
 * (`session.getState().managerDid`), the same as `newMemory.ts`. After the first link that is the phone's long-term
 * did:peer, not the temporary did:key of the link screen's "Send this code to your agent's admin" (that key is swapped
 * out of the agent's access list once the swap settles), and `set` needs an administrator of the agent that is on its
 * access list now.
 *
 * Nothing here logs a payload or a response.
 *
 * @module connected-agents/hcp/managementClient
 */
import type { AgentDevice } from '../../trust-tasks/module/vtaDevices'
import type { VtaSession } from '../services'

import { HCP_MANAGEMENT_CLIENT_GET, HCP_MANAGEMENT_CLIENT_SET } from './types'
import { callHcp, type HcpVtaPort, onHcpFailure } from './vtaPort'

/** What `set` can do with `did`. */
export type McAction = 'set' | 'add' | 'remove' | 'primary' | 'cancelRemoval'

export interface McKey {
  did: string
  addedAt: string | null
  addedBy: string | null
}

export interface McPendingRemoval {
  did: string
  requestedBy: string
  requestedAt: string
  effectiveAt: string
  compromised: boolean
}

export type McSource = 'config' | 'store' | 'soleAdmin' | 'none'

/** What `get` answered, as far as the phone uses it. */
export interface McState {
  /** The primary, or null where there is none. */
  primary: string | null
  keys: McKey[]
  maxKeys: number
  removalDelaySeconds: number
  maxPendingRemovals: number
  pendingRemovals: McPendingRemoval[]
  source: McSource
}

const SOURCES: readonly string[] = ['config', 'store', 'soleAdmin', 'none']
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isDid = (value: unknown): value is string => typeof value === 'string' && /^did:[a-z0-9]+:\S+$/.test(value)
const isInstant = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value))

function readKeys(value: unknown): McKey[] | undefined {
  if (!Array.isArray(value)) return undefined
  const keys: McKey[] = []
  for (const item of value) {
    if (!isObject(item) || !isDid(item.did)) return undefined
    keys.push({
      did: item.did,
      addedAt: isInstant(item.addedAt) ? item.addedAt : null,
      addedBy: isDid(item.addedBy) ? item.addedBy : null,
    })
  }
  return keys
}

function readPending(value: unknown): McPendingRemoval[] | undefined {
  if (value === undefined) return []
  if (!Array.isArray(value)) return undefined
  const pending: McPendingRemoval[] = []
  for (const item of value) {
    if (!isObject(item) || !isDid(item.did) || !isDid(item.requestedBy)) return undefined
    if (!isInstant(item.requestedAt) || !isInstant(item.effectiveAt)) return undefined
    pending.push({
      did: item.did,
      requestedBy: item.requestedBy,
      requestedAt: item.requestedAt,
      effectiveAt: item.effectiveAt,
      compromised: item.compromised === true,
    })
  }
  return pending
}

/** Read a `get` answer; undefined when it is not the shape (the caller treats it as no answer, never as "none"). */
export function readManagementClient(value: unknown): McState | undefined {
  if (!isObject(value)) return undefined
  const keys = readKeys(value.keys)
  const pending = readPending(value.pendingRemovals)
  if (!keys || !pending) return undefined
  if (typeof value.source !== 'string' || !SOURCES.includes(value.source)) return undefined
  const primary = value.managementClient
  if (primary !== null && !isDid(primary)) return undefined
  const positive = (n: unknown, fallback: number) =>
    typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : fallback
  const source = value.source as McSource
  return {
    primary,
    keys,
    maxKeys: positive(value.maxKeys, 8),
    removalDelaySeconds: positive(value.removalDelaySeconds, 86400),
    maxPendingRemovals: positive(value.maxPendingRemovals, 8),
    // Under a configured line `get` still returns what an earlier stored list left (live 0.97.0 check): those removals
    // name keys that are not in `keys`, so they are not shown.
    pendingRemovals: source === 'config' ? [] : pending,
    source,
  }
}

/** Read a `set` answer, which has no `maxKeys` and the like: only the list, its primary and the pending removals. */
export function readManagementClientSet(
  value: unknown
): Pick<McState, 'primary' | 'keys' | 'pendingRemovals'> | undefined {
  if (!isObject(value) || value.source !== 'store' || !isDid(value.managementClient)) return undefined
  const keys = readKeys(value.keys)
  const pending = readPending(value.pendingRemovals)
  if (!keys || keys.length === 0 || !pending) return undefined
  return { primary: value.managementClient, keys, pendingRemovals: pending }
}

/** What a `set` asks. `did` is the key the action is about; the phone's own DID for a first set. */
export interface McChange {
  action: McAction
  did: string
  /** `remove` only. */
  compromised?: boolean
  /** `remove` with `compromised` only: an RFC 3339 instant not after now. */
  compromisedSince?: string
}

/** The `set` payload: exactly the members the spec names, none left undefined. */
export function managementClientSetPayload(change: McChange): Record<string, unknown> {
  const payload: Record<string, unknown> = { did: change.did, action: change.action }
  if (change.action === 'remove' && change.compromised === true) {
    payload.compromised = true
    if (change.compromisedSince) payload.compromisedSince = change.compromisedSince
  }
  return payload
}

/** The refusals of `set` (`hcp/management-client/set:<code>`), by the part after the colon. */
export const MC_ERRORS = [
  'alreadySet',
  'fixedByProvider',
  'notEligible',
  'tooManyKeys',
  'notListed',
  'lastKey',
  'removalPending',
  'tooManyPendingRemovals',
  'noPendingRemoval',
  'otherKeysListed',
] as const
export type McError = (typeof MC_ERRORS)[number] | 'other'

/** The refusal's code read as one of {@link MC_ERRORS}; anything else (even `malformedRequest`) is `other`. */
export function managementClientError(code: string): McError {
  const name = code.includes(':') ? code.slice(code.lastIndexOf(':') + 1) : code
  return (MC_ERRORS as readonly string[]).includes(name) ? (name as McError) : 'other'
}

export type McGetResult =
  | { ok: true; state: McState }
  | { ok: false; notServed: true }
  | { ok: false; refused: string }
  | { ok: false; unreachable: true }
  | { ok: false; off: true }
  /** The VTA answered with something that is not a Management Client answer. */
  | { ok: false; unreadable: true }

/**
 * Ask the VTA for its Management Client. Fails closed: where the VTA's task list does not name both `get` and `set`
 * (or cannot be read), nothing is asked and the result is `notServed`.
 */
export async function getManagementClient(port: HcpVtaPort): Promise<McGetResult> {
  const types = await port.supportedTypes?.().catch(() => undefined)
  if (!types || !types.includes(HCP_MANAGEMENT_CLIENT_GET) || !types.includes(HCP_MANAGEMENT_CLIENT_SET)) {
    return { ok: false, notServed: true }
  }
  const outcome = await callHcp<unknown>(port, HCP_MANAGEMENT_CLIENT_GET, {})
  if (!outcome.ok) {
    return onHcpFailure<McGetResult>(outcome, {
      refused: (code) => ({ ok: false, refused: code }),
      unreachable: () => ({ ok: false, unreachable: true }),
      off: () => ({ ok: false, off: true }),
    })
  }
  const state = readManagementClient(outcome.value)
  return state ? { ok: true, state } : { ok: false, unreadable: true }
}

export type McSetResult =
  | { ok: true; changed: boolean; primary: string; keys: McKey[]; pendingRemovals: McPendingRemoval[] }
  | { ok: false; error: McError; refused: string }
  /** `noAnswer`: the VTA took the task and gave no answer in time, so it may have been done. */
  | { ok: false; unreachable: true; noAnswer: boolean }
  | { ok: false; noManager: true }
  | { ok: false; unreadable: true }
  | { ok: false; off: true }

export interface McDeps {
  port: HcpVtaPort
  /** `vtaAgent` in the app: its state's `managerDid`, read at each call. */
  session: Pick<VtaSession, 'getState'>
}

/** The DID this phone signs with, or undefined while it is not signed in to its VTA. */
export function phoneDid(deps: Pick<McDeps, 'session'>): string | undefined {
  const did = deps.session.getState().managerDid
  return typeof did === 'string' && did !== '' ? did : undefined
}

/** One `set`. `did` names the key; left out, it is this phone's own DID (a first set, or removing this phone). */
export async function setManagementClient(
  deps: McDeps,
  action: McAction,
  options: Partial<Omit<McChange, 'action'>> = {}
): Promise<McSetResult> {
  const did = options.did ?? phoneDid(deps)
  if (!did) return { ok: false, noManager: true }
  const outcome = await callHcp<unknown>(
    deps.port,
    HCP_MANAGEMENT_CLIENT_SET,
    managementClientSetPayload({ ...options, action, did })
  )
  if (!outcome.ok) {
    return onHcpFailure<McSetResult>(outcome, {
      refused: (code) => ({ ok: false, error: managementClientError(code), refused: code }),
      unreachable: (noAnswer) => ({ ok: false, unreachable: true, noAnswer }),
      off: () => ({ ok: false, off: true }),
    })
  }
  const read = readManagementClientSet(outcome.value)
  if (!read) return { ok: false, unreadable: true }
  const changed = (outcome.value as { changed?: unknown }).changed === true
  return { ok: true, changed, primary: read.primary as string, keys: read.keys, pendingRemovals: read.pendingRemovals }
}

/** What {@link ensureManagementClient} found, and did. */
export type McEnsure =
  /** The VTA does not list the tasks, or the HCP flags are off: nothing is drawn. */
  | { kind: 'notServed' }
  /** This phone is on the list (it was, or the first set just put it there). `set`: this call made the first set. */
  | { kind: 'listed'; state: McState; set: boolean }
  /** Nobody is named, and this call was not allowed to name this phone (it was tried already this run): the card offers it. */
  | { kind: 'none'; state: McState }
  /** The VTA's own setup names the Management Client and it is not this phone: a `set` would be refused. */
  | { kind: 'config'; state: McState }
  /** Keys are named and this phone is not one: only a listed key can add it. */
  | { kind: 'other'; state: McState }
  /** The first `set` was refused or could not be sent; `state` is what `get` showed before. */
  | { kind: 'setFailed'; state: McState; failure: Exclude<McSetResult, { ok: true }> }
  /** The `get` could not be answered. */
  | { kind: 'getFailed'; failure: Exclude<McGetResult, { ok: true } | { notServed: true }> }

/**
 * Ask, and where the VTA names no Management Client at all (`source: none`), name this phone: `set` with this phone's
 * DID. Nothing else is ever sent from here: with a list stored, only a listed key can change it; a configured value
 * wins over anything set; a lone administrator that is not this phone is the VTA's own choice.
 */
export async function ensureManagementClient(deps: McDeps, options: { firstSet?: boolean } = {}): Promise<McEnsure> {
  const got = await getManagementClient(deps.port)
  if (!got.ok) {
    if ('notServed' in got || 'off' in got) return { kind: 'notServed' }
    return { kind: 'getFailed', failure: got }
  }
  const state = got.state
  const me = phoneDid(deps)
  if (me && state.keys.some((key) => key.did === me)) return { kind: 'listed', state, set: false }
  if (state.source === 'config') return { kind: 'config', state }
  if (state.source !== 'none' || state.primary !== null) return { kind: 'other', state }
  if (options.firstSet === false) return { kind: 'none', state }
  const result = await setManagementClient(deps, 'set')
  if (!result.ok) return { kind: 'setFailed', state, failure: result }
  return {
    kind: 'listed',
    set: true,
    state: {
      ...state,
      source: 'store',
      primary: result.primary,
      keys: result.keys,
      pendingRemovals: result.pendingRemovals,
    },
  }
}

/** A phone the person can add: an unrestricted administrator of the agent that is not on the list (`set` and `add` refuse any other). */
export interface McCandidate {
  did: string
  /** What to call it: its device name, the access list's label, or none (the caller shortens the DID). */
  name?: string
}

/**
 * The ACL admins (`listAgentDevices`) that can be added: full administrators, not revoked, not this phone, not
 * already listed. A removal that waits does not hide a key: it is still listed.
 */
export function addCandidates(devices: readonly AgentDevice[], keys: readonly McKey[], phone?: string): McCandidate[] {
  const listed = new Set(keys.map((key) => key.did))
  return devices
    .filter((d) => !d.limitedAccess && !d.accessRevoked && !d.isThisPhone && d.did !== phone && !listed.has(d.did))
    .map((d) => ({ did: d.did, ...(d.displayName || d.label ? { name: d.displayName ?? d.label } : {}) }))
}

/** The removal delay in whole hours, at least 1, for the sentence "stays for N hours". */
export const removalHours = (state: Pick<McState, 'removalDelaySeconds'>): number =>
  Math.max(1, Math.round(state.removalDelaySeconds / 3600))
