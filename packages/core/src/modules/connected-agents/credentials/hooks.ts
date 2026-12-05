/**
 * Step 7.23's hooks (docs/briefs/2026-11-29-agent-connect-7.23.md, part K23-e, and its "The seam"): the six the
 * credential views draw from, over the `credentials` port `ConnectedAgentsProvider` exposes (`services.ts` builds it
 * from the owner's VTA session; a test passes fakes). Nothing here holds copy: every state is a code the views word.
 *
 * Every hook gates on `isAgentRoomsEnabled()` (ruling 9's interim: the P1 switch, no switch of its own), and answers
 * empty, `false` or `'none'` with it off, outside a `ConnectedAgentsProvider`, or with services built without the
 * port. The switch is read at each render, so one turned off shuts the hooks at the next.
 *
 * - `useGivableCredential(credentialId)` answers from what the phone already keeps: the vault state `vtiCardVault.ts`
 *   caches (`cardVaultStateOf`) and the phone's own copy of the card. It never makes a network call while a screen
 *   draws. The rule is one named function, {@link givableCredential}, with ruling 1's narrowed interim: a subject that
 *   is not a `did:key` is `{ givable: false, reason: 'subject' }`. Whether the VTA holds that key is not known on the
 *   phone and is not checked: `present` answers an unheld one `notFound`, which the give spends as a refusal.
 * - `useGiveTargets()`: the `active` agents not past their expiry, each with the memories a credential can be written
 *   into (`givableMemory`, the give's own check), `pickable` false with none.
 * - `useGivableCredentials()`: the credentials {@link givableCredential} allows, for frame 43.
 * - `useCredentialFields(credentialId)`: the subject claims with their values, read from the vault
 *   (`vault/credentials/get/0.2`, the Give screen's one read), each `fixed` when the VTA always discloses it (ruling 2).
 * - `useGiveCredential()`: the give (K23-c). The biometric is the view's, before `give`.
 * - `useMemoryCredentials(memoryId)`: the local records (`givenStore.ts`) and, once when the sheet opens, the items
 *   (never on a timer, as §3.15's counts are), newest first, with "Other things it remembers" as a count.
 *
 * Differs from the seam (each in the PR):
 * - `useGiveTargets`, `useCredentialFields` and `useMemoryCredentials` also answer `loading`, so a view can tell "not
 *   read yet" from "none" (frame 46's "Reading" state).
 * - A memory with no name is left out of `useGiveTargets`' memories: a context id is never shown as a name.
 * - `label` is the claim's own name: a hook holds no copy, and the vault's answer carries no display label.
 * - `issuer` is the issuer's DID as the credential names it; the view may draw the community's name over it.
 * - With the switch off, `give` answers `{ result: 'refused', code: 'notActive' }` and sends nothing.
 *
 * @module connected-agents/credentials/hooks
 */
import { TypedArrayEncoder } from '@credo-ts/core'
import { useCallback, useEffect, useSyncExternalStore } from 'react'

import { type CardVaultState, cardVaultStateOf, subscribeCardVault } from '../../trust-tasks/module/vtiCardVault'
import { isCurrentMembership, type VtiCommunityStore } from '../../trust-tasks/module/VtiCommunityStore'
import { isAgentRoomsEnabled } from '../agentRoomsFlag'
import {
  type ConnectedAgentsServices,
  type CredentialsPort,
  useLoaded,
  useOptionalConnectedAgentsServices,
  type VaultCard,
} from '../ConnectedAgentsProvider'
import { displayMemoryNames } from '../memoryName'
import { statusOf } from '../status'
import { base64UrlJson, readEnvelope } from './envelope'
import { credentialFactsOf, givableMemory, givableSubject, type GiveInput, type GiveOutcome } from './give'
import { type GivenCredential, valueDigest } from './givenStore'

// ---- The seam's types --------------------------------------------------------------------------------------------

export type GivableReason = 'notInVault' | 'format' | 'notPresentable' | 'subject'
export type GivableCredential = { givable: boolean; reason?: GivableReason }
export type GiveTarget = { id: string; name: string; memories: { id: string; name: string }[]; pickable: boolean }
export type GivableCredentialItem = { id: string; name: string; issuer: string }
export type CredentialField = { claim: string; label: string; value: string; fixed: boolean }
export type CredentialFields = { fields: CredentialField[]; issuer: string; validUntil?: string }
export type MemoryCredentialState = 'valid' | 'revoked' | 'expired' | 'changed'
export type MemoryCredentialItem = {
  credentialId: string
  name: string
  state: MemoryCredentialState
  validUntil?: string
}
export type MemoryCredentials = { items: MemoryCredentialItem[]; otherCount?: number }

export const NOT_GIVABLE: GivableCredential = Object.freeze({ givable: false, reason: 'notInVault' as const })
export const NO_FIELDS: CredentialFields = Object.freeze({ fields: [], issuer: '' }) as CredentialFields
const SWITCH_OFF: GiveOutcome = Object.freeze({ result: 'refused', code: 'notActive' }) as GiveOutcome

/**
 * The services when every gate is open: the switch, and a provider whose services have the credentials port.
 * Undefined otherwise.
 */
function useCredentialServices(): (ConnectedAgentsServices & { credentials: CredentialsPort }) | undefined {
  const services = useOptionalConnectedAgentsServices()
  const on = isAgentRoomsEnabled()
  return on && services?.credentials
    ? (services as ConnectedAgentsServices & { credentials: CredentialsPort })
    : undefined
}

/** The hooks on screen that read the local records, told when a give has written one. */
const givenListeners = new Set<() => void>()

/** A give wrote a local record: every memory's credential list on screen loads again. */
export function givenCredentialsChanged(): void {
  for (const listener of [...givenListeners]) listener()
}

function useReloadOnGiven(refresh: () => Promise<void>): void {
  useEffect(() => {
    const listener = () => void refresh().catch(() => undefined)
    givenListeners.add(listener)
    return () => {
      givenListeners.delete(listener)
    }
  }, [refresh])
}

// ---- Ruling 1's rule, in one place ------------------------------------------------------------------------------

/**
 * Whether a credential can be given (ruling 1's interim (a), narrowed to what vta 0.87.2 presents, the brief's K23-0):
 * the vault holds it (`kept`), its format is one `present` serves, it is within its validity by the phone's clock, and
 * its subject is a `did:key`. The phone's own copy (`card`) is what it filed in the vault; undefined when the phone
 * filed no such credential. **The one place the rule lives**: ruling 1's answer widens it here. Its subject check is
 * the give's own, {@link givableSubject}, so a fixed VTI-45 (persona subjects) widens the row and the give together.
 */
export function givableCredential(card: VaultCard | undefined, vault: CardVaultState, now: number): GivableCredential {
  if (!card || vault.state !== 'kept') return { givable: false, reason: 'notInVault' }
  const facts = credentialFactsOf({ credential: card.credential }, card.id)
  if (!facts?.format) return { givable: false, reason: 'format' }
  if (!withinValidity(card.credential, now)) return { givable: false, reason: 'notPresentable' }
  // VTI-45: the give's own subject rule, so the row and the service never disagree.
  if (!givableSubject(card.subjectDid)) return { givable: false, reason: 'subject' }
  return { givable: true }
}

/** Whether `now` is inside the credential's own validity (`validFrom`/`issuanceDate` to `validUntil`/`expirationDate`). */
function withinValidity(credential: Record<string, unknown>, now: number): boolean {
  const at = (v: unknown) => (typeof v === 'string' ? Date.parse(v) : NaN)
  const from = at(credential.validFrom ?? credential.issuanceDate)
  const until = at(credential.validUntil ?? credential.expirationDate)
  if (!Number.isNaN(from) && now < from) return false
  if (!Number.isNaN(until) && now > until) return false
  return true
}

/** The card vault's cached states, re-read when one changes: a stable snapshot per credential (`cardVaultStateOf`). */
function useCardVaultState(credentialId: string): CardVaultState {
  const read = useCallback(() => cardVaultStateOf(credentialId), [credentialId])
  return useSyncExternalStore(subscribeCardVault, read, read)
}

/** Every card vault change, as a number that moves: the list hooks load again on it. */
let vaultTick = 0
const vaultTickOf = () => vaultTick
function subscribeVaultTick(onChange: () => void): () => void {
  return subscribeCardVault(() => {
    vaultTick++
    onChange()
  })
}

/**
 * The cards the phone filed in its vault (`vtiCardVault.ts`'s `cardsOf`, for every persona of this VTA): each current
 * membership card and its role card, and each held role or vetter-grant card. From the phone's own records only.
 * Production's `credentials.vaultCards`; whether the vault holds each is the cache's `cardVaultStateOf`.
 */
export async function vaultCardsOf(
  store: Pick<VtiCommunityStore, 'listMemberships' | 'listHeldCredentials'>,
  holders: readonly string[]
): Promise<VaultCard[]> {
  const cards: VaultCard[] = []
  const seen = new Set<string>()
  const add = (credential: Record<string, unknown> | undefined, subjectDid: string) => {
    const id = credential?.id
    if (typeof id !== 'string' || !id || seen.has(id)) return
    seen.add(id)
    cards.push({ id, subjectDid, credential: credential! })
  }
  for (const m of await store.listMemberships()) {
    if (!holders.includes(m.personaDid) || !isCurrentMembership(m)) continue
    add(m.vmc, m.personaDid)
    add(m.roleVec, m.personaDid)
  }
  for (const h of await store.listHeldCredentials())
    if (holders.includes(h.subjectDid) && (h.kind === 'role' || h.kind === 'vetter-grant'))
      add(h.credential, h.subjectDid)
  return cards
}

// ---- useGivableCredential -----------------------------------------------------------------------------------------

/** Frame 41's row: drawn only when `givable`. Local reads only, no network call. */
export function useGivableCredential(credentialId: string): GivableCredential {
  const services = useCredentialServices()
  const vault = useCardVaultState(credentialId)
  const load = useCallback(async () => {
    if (!services) return { credentialId, card: undefined }
    const cards = await services.credentials.vaultCards().catch(() => [] as VaultCard[])
    return { credentialId, card: cards.find((c) => c.id === credentialId) }
  }, [services, credentialId])
  const { value, loading } = useLoaded<{ credentialId?: string; card?: VaultCard }>(load, {})
  // Keyed by the credential: a card loaded for the one shown before is never read as this one's.
  if (!services || loading || value.credentialId !== credentialId) return NOT_GIVABLE
  return givableCredential(value.card, vault, services.clock())
}

// ---- useGivableCredentials ----------------------------------------------------------------------------------------

/** The credentials frame 43 lists: those {@link givableCredential} allows. Local reads only. */
export function givableCredentialsOf(cards: readonly VaultCard[], now: number): GivableCredentialItem[] {
  const out: GivableCredentialItem[] = []
  for (const card of cards) {
    if (!givableCredential(card, cardVaultStateOf(card.id), now).givable) continue
    const facts = credentialFactsOf({ credential: card.credential }, card.id)
    if (facts) out.push({ id: card.id, name: facts.name, issuer: facts.issuer })
  }
  return out
}

export function useGivableCredentials(): GivableCredentialItem[] {
  const services = useCredentialServices()
  const tick = useSyncExternalStore(subscribeVaultTick, vaultTickOf, vaultTickOf)
  const load = useCallback(async () => {
    if (!services) return [] as GivableCredentialItem[]
    void tick
    const cards = await services.credentials.vaultCards().catch(() => [] as VaultCard[])
    return givableCredentialsOf(cards, services.clock())
  }, [services, tick])
  const { value } = useLoaded(load, [] as GivableCredentialItem[])
  return services ? value : []
}

// ---- useGiveTargets -----------------------------------------------------------------------------------------------

/** Frame 42's agents: `active` and not expired; each memory one the give writes into, by its name. */
export async function giveTargetsOf(services: ConnectedAgentsServices): Promise<GiveTarget[]> {
  const [records, names] = await Promise.all([
    services.listConnections(),
    services
      .memoryNames()
      .then(displayMemoryNames)
      .catch(() => ({}) as Record<string, string>),
  ])
  const now = services.clock()
  return records
    .filter((r) => r.state === 'active' && statusOf(r, now) !== 'expired')
    .map((r) => {
      const memories = r.memoryContexts
        .filter((id) => givableMemory(r, id))
        .map((id) => ({ id, name: names[id] }))
        .filter((m): m is { id: string; name: string } => typeof m.name === 'string' && m.name.length > 0)
      return { id: r.id, name: r.name, memories, pickable: memories.length > 0 }
    })
}

export function useGiveTargets(): { agents: GiveTarget[]; loading: boolean } {
  const services = useCredentialServices()
  const load = useCallback(async () => (services ? giveTargetsOf(services) : []), [services])
  const { value, loading } = useLoaded(load, [] as GiveTarget[])
  return services ? { agents: value, loading } : { agents: [], loading: false }
}

// ---- useCredentialFields ------------------------------------------------------------------------------------------

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A claim value as text for its row: a string as it is, a number or boolean as written, anything else as JSON. */
function valueText(value: unknown): string {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value) && value.every((v) => typeof v === 'string' || typeof v === 'number'))
    return value.join(', ')
  return JSON.stringify(value) ?? ''
}

/** An SD-JWT-VC's members that are the token's own, never a subject claim. */
const SD_JWT_REGISTERED: ReadonlySet<string> = new Set([
  'iss',
  'sub',
  'aud',
  'iat',
  'nbf',
  'exp',
  'jti',
  'cnf',
  'vct',
  'vct#integrity',
  'status',
  '_sd',
  '_sd_alg',
])

/**
 * The rows of a `vault/credentials/get/0.2` answer, with the facts the screen draws over them (ruling 2):
 * - Data Integrity (`credential`): each `credentialSubject` member but `id`, every one `fixed` (it cannot disclose less).
 * - SD-JWT-VC (`credentialBase64`): each disclosure's claim not fixed (it can be left out), and each claim the
 *   issuer-signed JWT carries in the clear `fixed`, its registered members (`iss`, `cnf`, `vct`, ...) left out.
 * The issuer is above the rows, never one of them. Undefined when the answer carries no credential.
 */
export function credentialFieldsOf(answer: unknown, credentialId: string): CredentialFields | undefined {
  const facts = credentialFactsOf(answer, credentialId)
  if (!facts || !isObject(answer)) return undefined
  const head = { issuer: facts.issuer, ...(facts.validUntil ? { validUntil: facts.validUntil } : {}) }
  const row = (claim: string, value: unknown, fixed: boolean): CredentialField => ({
    claim,
    label: claim,
    value: valueText(value),
    fixed,
  })
  if (isObject(answer.credential)) {
    const subjects = Array.isArray(answer.credential.credentialSubject)
      ? answer.credential.credentialSubject
      : [answer.credential.credentialSubject]
    const fields: CredentialField[] = []
    for (const subject of subjects)
      if (isObject(subject))
        for (const [claim, value] of Object.entries(subject)) if (claim !== 'id') fields.push(row(claim, value, true))
    return { fields, ...head }
  }
  if (typeof answer.credentialBase64 !== 'string') return undefined
  let compact: string
  try {
    compact = TypedArrayEncoder.toUtf8String(TypedArrayEncoder.fromBase64(answer.credentialBase64)).trim()
  } catch {
    return undefined
  }
  const [jwt, ...rest] = compact.split('~')
  const payload = base64UrlJson(jwt.split('.')[1] ?? '')
  if (!isObject(payload)) return undefined
  const fields: CredentialField[] = []
  for (const [claim, value] of Object.entries(payload))
    if (!SD_JWT_REGISTERED.has(claim)) fields.push(row(claim, value, true))
  // The segments after the JWT are disclosures, and a key-binding JWT (dotted) last, which is not one.
  for (const segment of rest) {
    if (!segment || segment.includes('.')) continue
    const disclosure = base64UrlJson(segment)
    if (Array.isArray(disclosure) && disclosure.length === 3 && typeof disclosure[1] === 'string')
      fields.push(row(disclosure[1], disclosure[2], false))
  }
  return { fields, ...head }
}

/** Frame 44's rows. One vault read when the Give screen opens; `NO_FIELDS` when the vault does not answer one. */
export function useCredentialFields(credentialId: string): CredentialFields & { loading: boolean } {
  const services = useCredentialServices()
  const load = useCallback(async () => {
    if (!services) return { credentialId, fields: NO_FIELDS }
    const answer = await services.credentials.vaultCredential(credentialId).catch(() => undefined)
    return { credentialId, fields: credentialFieldsOf(answer, credentialId) ?? NO_FIELDS }
  }, [services, credentialId])
  const { value, loading } = useLoaded<{ credentialId?: string; fields: CredentialFields }>(load, {
    fields: NO_FIELDS,
  })
  if (!services) return { ...NO_FIELDS, loading: false }
  const mine = value.credentialId === credentialId
  return { ...(mine ? value.fields : NO_FIELDS), loading: loading || !mine }
}

// ---- useGiveCredential --------------------------------------------------------------------------------------------

/** The give (K23-c). The view asks the phone's face or fingerprint check before calling `give`. */
export function useGiveCredential(): { give(input: GiveInput): Promise<GiveOutcome> } {
  const services = useCredentialServices()
  const give = useCallback(
    async (input: GiveInput): Promise<GiveOutcome> => {
      // Read again at the press: a switch turned off since the render sends nothing.
      if (!services || !isAgentRoomsEnabled()) return SWITCH_OFF
      const outcome = await services.credentials.give(input)
      if (outcome.result === 'given') givenCredentialsChanged()
      return outcome
    },
    [services]
  )
  return { give }
}

// ---- useMemoryCredentials -----------------------------------------------------------------------------------------

/**
 * One local record's line for frame 46: marked by the reconcile (`removed`), else read from the item once:
 * - the item Keyring wrote (its digest): its envelope's state, `expired` once its `validUntil` passed;
 * - ruling 4's marker for this credential: its reason;
 * - anything else, or no item: `changed` (ruling 6);
 * - an item that could not be read: what the record says (`changedAt`, or its `validUntil` against the clock).
 */
export function memoryCredentialState(
  record: GivenCredential,
  item: { value: string } | undefined | 'unread',
  now: number
): MemoryCredentialState {
  if (record.removed) return record.removed.reason
  const at = new Date(now)
  if (item === 'unread') {
    if (record.changedAt) return 'changed'
    const until = record.validUntil ? Date.parse(record.validUntil) : NaN
    return !Number.isNaN(until) && now > until ? 'expired' : 'valid'
  }
  if (!item) return 'changed'
  const read = readEnvelope(item.value, at)
  if (valueDigest(item.value) === record.digest) return read.ok ? read.state : 'changed'
  if (read.ok && read.envelope.revoked && read.envelope.credentialId === record.credentialId)
    return read.envelope.revoked.reason
  return 'changed'
}

/**
 * Frame 46's list for one memory: one row per item Keyring gave there (two agents' records for the same item are one
 * row, the newest), newest first. `otherCount` is the memory's live items less the credential items read present;
 * absent when the memory could not be counted.
 */
export async function memoryCredentialsOf(
  services: ConnectedAgentsServices & { credentials: CredentialsPort },
  memoryId: string
): Promise<MemoryCredentials> {
  const records = (await services.credentials.given()).filter((g) => g.memoryId === memoryId)
  const byKey = new Map<string, GivenCredential>()
  for (const r of records) {
    const seen = byKey.get(r.key)
    if (!seen || Date.parse(r.givenAt) > Date.parse(seen.givenAt)) byKey.set(r.key, r)
  }
  const newest = [...byKey.values()].sort((a, b) => Date.parse(b.givenAt) - Date.parse(a.givenAt))
  const now = services.clock()
  let present = 0
  const items: MemoryCredentialItem[] = []
  for (const record of newest) {
    let item: { value: string } | undefined | 'unread'
    try {
      item = await services.credentials.memoryItem({ contextId: memoryId, key: record.key })
      if (item) present++
    } catch {
      item = 'unread'
    }
    items.push({
      credentialId: record.credentialId,
      name: record.name,
      state: memoryCredentialState(record, item, now),
      ...(record.validUntil ? { validUntil: record.validUntil } : {}),
    })
  }
  const counted = await services.countMemory(memoryId).catch(() => ({ ok: false }) as const)
  return { items, ...(counted.ok ? { otherCount: Math.max(0, counted.count - present) } : {}) }
}

/** Frame 46: read when the sheet opens, and again after a give; never on a timer. */
export function useMemoryCredentials(memoryId: string): MemoryCredentials & { loading: boolean } {
  const services = useCredentialServices()
  const load = useCallback(async () => {
    if (!services) return { memoryId, list: { items: [] } as MemoryCredentials }
    return { memoryId, list: await memoryCredentialsOf(services, memoryId).catch(() => ({ items: [] })) }
  }, [services, memoryId])
  const { value, loading, refresh } = useLoaded<{ memoryId?: string; list: MemoryCredentials }>(load, {
    list: { items: [] },
  })
  useReloadOnGiven(refresh)
  if (!services) return { items: [], loading: false }
  const mine = value.memoryId === memoryId
  return { ...(mine ? value.list : { items: [] }), loading: loading || !mine }
}
