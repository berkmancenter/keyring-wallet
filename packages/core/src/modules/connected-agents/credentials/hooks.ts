/**
 * The hooks of step 7.23 (docs/briefs/2026-11-29-agent-connect-7.23.md, part K23-e, "The seam"): the six the UI/UX
 * lane's views draw, over the credential ports `ConnectedAgentsProvider` exposes (`services.credentials`). Each gates
 * on `isAgentRoomsEnabled()` (ruling 9's interim) and answers empty, `false` or nothing with the switch off, or with
 * no credential ports given.
 *
 * **Which credentials are givable (ruling 1's interim, narrowed by K23-0 and VTI-45).** {@link givabilityOf} answers
 * from what the phone already holds, never a network call while a screen draws:
 *
 * - `notInVault`: the VTA's vault does not hold it, by the state `vtiCardVault.ts` caches (`cardVaultStateOf`, set when
 *   the phone filed the card with `vault/credentials/receive`), or the phone has no copy of it;
 * - `format`: not a Data Integrity `eddsa-jcs-2022` credential or an SD-JWT-VC, the two `present` serves;
 * - `notPresentable`: outside its validity by the phone's clock (a revocation the phone cannot see is `present`'s to
 *   refuse, `notPresentable`, which the give maps);
 * - `subject`: its subject is not a `did:key` ({@link isGivableSubject}). On vta 0.87.2 `present` refuses a persona
 *   subject `malformedRequest` at the consent proof check (VTI-45), so no community card is givable today.
 *
 * **How "a `did:key` the VTA holds" is known with no network call: it is not.** The phone keeps no list of the keys
 * its VTA holds, and asking for one (`keys/list`) is a network call. So, as Keyring's review lane offered on the
 * cleared brief, the rule is narrowed to "a `did:key` subject", and a `did:key` the VTA does not hold is left to
 * `present`, which answers `notFound` (the give's mapping keeps it as `notFound`). The rule is the one function
 * {@link isGivableSubject}, so a fixed VTI-45 (persona subjects) or ruling 1's answer widens it in one place.
 *
 * @module connected-agents/credentials/hooks
 */

import { TypedArrayEncoder } from '@credo-ts/core'
import { useCallback, useEffect, useMemo } from 'react'

import type { CardVaultState } from '../../trust-tasks/module/vtiCardVault'
import { isAgentRoomsEnabled } from '../agentRoomsFlag'
import { useConnectedAgentsServices, useLoaded } from '../ConnectedAgentsProvider'
import { readEnvelope } from './envelope'
import { credentialFactsOf, isGivableMemory, type CredentialFacts, type GiveOutcome } from './give'
import { valueDigest, type GiveInput, type GivenCredential } from './givenStore'

/** One credential the phone keeps a copy of. */
export interface LocalCredential {
  id: string
  credential: Record<string, unknown> | string
  format?: string
}

/** The ports the hooks take, given as `services.credentials` (absent: every hook answers empty). */
export interface CredentialPorts {
  /** The give (`credentialGiveService(...).give`, K23-c): refuses with the switch off. */
  give(input: GiveInput): Promise<GiveOutcome>
  /** `cardVaultStateOf`: the vault state `vtiCardVault.ts` caches, read synchronously. */
  vaultState(credentialId: string): CardVaultState
  /**
   * The phone's own copies of the credentials it keeps, read from the wallet: no network call. `format` as the vault's
   * `get/0.2` names it (an SD-JWT-VC's copy is its compact text); absent, a JSON credential is read as Data Integrity.
   */
  localCredentials(): Promise<LocalCredential[]>
  /** `subscribeCardVault`: called when a credential's vault state changes. Returns the unsubscribe. */
  subscribe?(onChange: () => void): () => void
  /** `vault/credentials/get/0.2`'s answer, for "What to share" (the brief's flow step 3). */
  readVaultCredential(credentialId: string): Promise<unknown>
  /** The given records (K23-c's `givenStore.ts`). */
  given(): Promise<GivenCredential[]>
  /** One memory item, read once when "What <name> remembers" opens (`vta/memory/get/0.2`). */
  readItem(memoryId: string, key: string): Promise<{ value: string; version: number } | undefined>
}

export type GivableReason = 'notInVault' | 'format' | 'notPresentable' | 'subject'

export type Givability = { givable: boolean; reason?: GivableReason }

/**
 * Ruling 1's narrowed rule, in one place: a subject `present` can give on vta 0.87.2 is a `did:key` (VTI-45 refuses a
 * persona). Whether the VTA holds that key is not known here; one it does not hold is `present`'s `notFound`.
 */
export function isGivableSubject(subject: string | undefined): boolean {
  return typeof subject === 'string' && subject.startsWith('did:key:')
}

const NOT_GIVABLE: Givability = { givable: false }

/** Whether a credential is givable, from the cached vault state and the phone's own copy (no network call). */
export function givabilityOf(
  vault: CardVaultState,
  local: Pick<LocalCredential, 'credential' | 'format'> | undefined,
  now: number
): Givability & { facts?: CredentialFacts } {
  if (vault.state !== 'kept' || !local) return { givable: false, reason: 'notInVault' }
  const { credential, format } = local
  const facts = credentialFactsOf(format ? { format, credential } : { credential })
  if (!facts) return { givable: false, reason: 'format' }
  const validFrom = typeof credential === 'object' ? credential.validFrom : undefined
  const from = typeof validFrom === 'string' ? Date.parse(validFrom) : NaN
  const until = facts.validUntil === undefined ? NaN : Date.parse(facts.validUntil)
  if ((!Number.isNaN(from) && now < from) || (!Number.isNaN(until) && now > until))
    return { givable: false, reason: 'notPresentable' }
  if (!isGivableSubject(facts.subject)) return { givable: false, reason: 'subject' }
  return { givable: true, facts }
}

/** The credential ports, only with the switch on. */
function useCredentialPorts(): { ports?: CredentialPorts; clock: () => number } {
  const services = useConnectedAgentsServices()
  const on = isAgentRoomsEnabled()
  return { ports: on ? services.credentials : undefined, clock: services.clock }
}

/** Frame 41's row: drawn only where this says `givable`. */
export function useGivableCredential(credentialId: string): Givability {
  const { ports, clock } = useCredentialPorts()
  const load = useCallback(async (): Promise<Givability> => {
    if (!ports) return NOT_GIVABLE
    const local = (await ports.localCredentials()).find((c) => c.id === credentialId)
    const { givable, reason } = givabilityOf(ports.vaultState(credentialId), local, clock())
    return reason ? { givable, reason } : { givable }
  }, [ports, credentialId, clock])
  const { value, refresh } = useLoaded(load, NOT_GIVABLE)
  // A card filed in the vault while the screen shows is answered again, as `CardKeptRow` follows it.
  useEffect(() => ports?.subscribe?.(() => void refresh()), [ports, refresh])
  return value
}

export interface GiveTarget {
  id: string
  name: string
  memories: { id: string; name: string }[]
  pickable: boolean
}

/** Frame 42's list: `active` agents only, each with the memories a credential can be given to; none is not pickable. */
export function useGiveTargets(): { agents: GiveTarget[] } {
  const services = useConnectedAgentsServices()
  const { ports } = useCredentialPorts()
  const load = useCallback(async (): Promise<GiveTarget[]> => {
    if (!ports) return []
    const [records, names] = await Promise.all([
      services.listConnections(),
      services.memoryNames().catch(() => ({}) as Record<string, string>),
    ])
    return records
      .filter((r) => r.state === 'active')
      .map((r) => {
        const memories = r.memoryContexts
          .filter((id) => isGivableMemory(r, id))
          .map((id) => ({ id, name: names[id] ?? '' }))
        return { id: r.id, name: r.name, memories, pickable: memories.length > 0 }
      })
  }, [services, ports])
  return { agents: useLoaded(load, [] as GiveTarget[]).value }
}

/** Frame 43's list: the credentials {@link useGivableCredential} would allow. */
export function useGivableCredentials(): { id: string; name: string; issuer: string }[] {
  const { ports, clock } = useCredentialPorts()
  const load = useCallback(async () => {
    if (!ports) return []
    const out: { id: string; name: string; issuer: string }[] = []
    for (const local of await ports.localCredentials()) {
      const g = givabilityOf(ports.vaultState(local.id), local, clock())
      if (g.givable && g.facts) out.push({ id: local.id, name: g.facts.name, issuer: g.facts.issuer })
    }
    return out
  }, [ports, clock])
  const { value, refresh } = useLoaded(load, [] as { id: string; name: string; issuer: string }[])
  useEffect(() => ports?.subscribe?.(() => void refresh()), [ports, refresh])
  return value
}

export interface CredentialFields {
  fields: { claim: string; label: string; value: string; fixed: boolean }[]
  issuer?: string
  validUntil?: string
}

const NO_FIELDS: CredentialFields = { fields: [] }

/** Claims an SD-JWT-VC's issuer-signed JWT carries that are not subject claims. */
const SD_JWT_REGISTERED = new Set([
  'iss',
  'sub',
  'aud',
  'jti',
  'iat',
  'nbf',
  'exp',
  'vct',
  'cnf',
  'status',
  '_sd',
  '_sd_alg',
])

const shown = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value))

/**
 * Frame 44's rows from the vault's copy (`vault/credentials/get/0.2`): each subject claim with its value. A claim every
 * presentation carries is `fixed` (ruling 2's interim (a)): every claim of a Data Integrity credential, and the claims
 * an SD-JWT-VC carries in its issuer-signed JWT; only an SD-JWT-VC's disclosures can be left out. The issuer is shown
 * above the rows, not as a field (ruling 2).
 */
export function fieldsOf(answer: unknown): CredentialFields {
  const facts = credentialFactsOf(answer)
  if (!facts || typeof answer !== 'object' || answer === null) return NO_FIELDS
  const meta = { issuer: facts.issuer, ...(facts.validUntil ? { validUntil: facts.validUntil } : {}) }
  const a = answer as Record<string, unknown>
  if (facts.format === 'eddsa-jcs-2022') {
    const credential = a.credential as Record<string, unknown> | undefined
    const subject = (credential?.credentialSubject ?? {}) as Record<string, unknown>
    const fields = Object.entries(subject)
      .filter(([claim]) => claim !== 'id')
      .map(([claim, value]) => ({ claim, label: claim, value: shown(value), fixed: true }))
    return { fields, ...meta }
  }
  // TypedArrayEncoder, never the global Buffer: the app's Buffer (the `buffer` package) has no 'base64url'.
  let compact = ''
  try {
    if (typeof a.credential === 'string') compact = a.credential
    else if (typeof a.credentialBase64 === 'string')
      compact = TypedArrayEncoder.toUtf8String(TypedArrayEncoder.fromBase64(a.credentialBase64))
  } catch {
    return NO_FIELDS
  }
  const [jwt, ...disclosures] = compact.split('~')
  const decode = (part: string): unknown => {
    try {
      return JSON.parse(TypedArrayEncoder.toUtf8String(TypedArrayEncoder.fromBase64Url(part)))
    } catch {
      return undefined
    }
  }
  const payload = (decode(jwt.split('.')[1] ?? '') ?? {}) as Record<string, unknown>
  const fields: CredentialFields['fields'] = Object.entries(payload)
    .filter(([claim]) => !SD_JWT_REGISTERED.has(claim))
    .map(([claim, value]) => ({ claim, label: claim, value: shown(value), fixed: true }))
  for (const part of disclosures) {
    const d = part ? decode(part) : undefined
    if (Array.isArray(d) && d.length === 3 && typeof d[1] === 'string')
      fields.push({ claim: d[1], label: d[1], value: shown(d[2]), fixed: false })
  }
  return { fields, ...meta }
}

/** Frame 44's rows, read from the vault when the screen opens. */
export function useCredentialFields(credentialId: string): CredentialFields {
  const { ports } = useCredentialPorts()
  const load = useCallback(async () => {
    if (!ports) return NO_FIELDS
    return fieldsOf(await ports.readVaultCredential(credentialId))
  }, [ports, credentialId])
  return useLoaded(load, NO_FIELDS).value
}

/** The give. The biometric is the view's, before `give` (U23-b). With the switch off it sends nothing and throws. */
export function useGiveCredential(): { give(input: GiveInput): Promise<GiveOutcome> } {
  const { ports } = useCredentialPorts()
  return useMemo(
    () => ({
      give: (input: GiveInput) =>
        ports ? ports.give(input) : Promise.reject(new Error('giving a credential is off: agent connect P1 is not on')),
    }),
    [ports]
  )
}

export type MemoryCredentialState = 'valid' | 'revoked' | 'expired' | 'changed'

export interface MemoryCredentials {
  items: { credentialId: string; name: string; state: MemoryCredentialState; validUntil?: string }[]
  otherCount?: number
}

const NO_ITEMS: MemoryCredentials = { items: [] }

/** An item's state from its given record and its value as read now (`undefined`: the key is gone). */
export function itemStateOf(
  record: GivenCredential,
  item: { value: string } | undefined,
  now: number
): MemoryCredentialState {
  if (record.removed) return record.removed.reason
  if (!item || valueDigest(item.value) !== record.digest) {
    const read = item ? readEnvelope(item.value) : undefined
    const ownMarker = read?.ok === true && read.envelope.revoked && read.envelope.credentialId === record.credentialId
    return ownMarker ? read.envelope.revoked!.reason : 'changed'
  }
  const until = record.validUntil === undefined ? NaN : Date.parse(record.validUntil)
  return !Number.isNaN(until) && now > until ? 'expired' : 'valid'
}

/**
 * Frame 46: the credentials Keyring gave into one memory, newest first, each item read once when the sheet opens
 * (never on a timer), and the count of the memory's other items (a count only, never a value).
 */
export function useMemoryCredentials(memoryId: string): MemoryCredentials {
  const services = useConnectedAgentsServices()
  const { ports, clock } = useCredentialPorts()
  const load = useCallback(async (): Promise<MemoryCredentials> => {
    if (!ports) return NO_ITEMS
    // One item per key: two agents bound to one memory, given the same credential, share its item.
    const byKey = new Map<string, GivenCredential>()
    for (const r of await ports.given()) {
      if (r.memoryId !== memoryId) continue
      const kept = byKey.get(r.key)
      if (!kept || kept.givenAt < r.givenAt) byKey.set(r.key, r)
    }
    const records = [...byKey.values()].sort((a, b) => (a.givenAt < b.givenAt ? 1 : a.givenAt > b.givenAt ? -1 : 0))
    const now = clock()
    const items: MemoryCredentials['items'] = []
    let present = 0
    for (const record of records) {
      const item = await ports.readItem(memoryId, record.key).catch(() => undefined)
      if (item) present++
      items.push({
        credentialId: record.credentialId,
        name: record.name,
        state: itemStateOf(record, item, now),
        ...(record.validUntil ? { validUntil: record.validUntil } : {}),
      })
    }
    const count = await services.countMemory(memoryId).catch(() => undefined)
    const total = count && count.ok && count.complete ? count.count : undefined
    // Only the credential items read as there are in the count: one the agent deleted is not among its items.
    return total === undefined ? { items } : { items, otherCount: Math.max(0, total - present) }
  }, [services, ports, clock, memoryId])
  return useLoaded(load, NO_ITEMS).value
}
