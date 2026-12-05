/**
 * The pairing machine: Keyring's side of connecting a person's own AI agent, as the approver of VTI's `auth/oob`
 * ceremony with the purpose `deviceEnrol` (docs/plans/agent-connect-plan.md §3.2, D48), and of the P0 fallback
 * (scan the agent's `did:key`, then `acl/grant`) until a VTA serves `deviceEnrol`.
 *
 * It is a state machine and nothing else. Every effect goes through what it is given: the clock, the resolver
 * (which VTAs this Keyring administers), the transport (the `auth/oob` tasks and the fallback grant, built in
 * step 7.5), the entry reader (the VTA's own listing, never the agent's word), the spent-request store and the
 * lockout. It holds no key, logs nothing and never renders the match number: Keyring never learns it (§3.2 step 5).
 *
 * What it leaves to its driver (the connect screens, step 7.7): writing the `AgentConnection` record, the
 * phone's biometric approval before {@link PairingMachine.approve}, when to call {@link PairingMachine.checkEnrolment}
 * again, and the cleanup a failed or unfinished pairing names (`cleanup`, carried out by revoke, step 7.10).
 *
 * The phases, in order (§3.2 step numbers):
 *
 *     idle ─start→ awaitingScan ─scan(auth/oob link)→ [claim, step 3] → awaitingNumber ─enterNumber→ [prove, step 5]
 *          ↘ locked                ─scan(fallback link)────────────────────────────────┐            ↓
 *                                                                                      awaitingApproval ─approve→ [grant, step 6-7]
 *                                                                                                           ↓
 *                                       confirmed ←─checkEnrolment (step 10)─ awaitingEnrolment ─(10 min)→ notFinished
 *
 * and from any phase before `confirmed`: `cancelled` (the owner cancels or declines), `expired`, `failed`.
 *
 * @module connected-agents/pairing
 */

import { AGENT_CONNECT_D63_MINOR, sanitizeLabel } from '../trust-tasks/module/triggerLink'
import { deriveHandle } from './handle'
import { LockoutState, PairingLockout } from './lockout'

/**
 * The digits of the `auth/oob` match number. The specification's `MatchNumber` is two (`^[0-9]{2}$`); the plan
 * asks for four for `deviceEnrol` (§11 Q8, ledger AC-36). One constant, so the change is one edit when VTI answers.
 */
export const MATCH_NUMBER_DIGITS = 2

/** How long a temporary agent is granted for (D42): 4 hours from the approval. */
export const TEMPORARY_GRANT_MS = 4 * 60 * 60 * 1000

/** An entry still under its first key this long after the grant is "Not finished" and is removed (§3.10). */
export const NOT_FINISHED_AFTER_MS = 10 * 60 * 1000

/** The purposes an agent may be granted (§3.3). `modelTraining` is never granted. */
export const AGENT_PURPOSES = ['personalisation', 'taskExecution'] as const
export type AgentPurpose = (typeof AGENT_PURPOSES)[number]

/** The memory capabilities granted at connect (§3.3). Room capabilities are added only at the first room add. */
export const MEMORY_CAPABILITIES = ['memory-read', 'memory-write'] as const

/**
 * What the entry of an agent with no memory lists. Never nothing: a VTA cannot hold an entry with no capabilities at
 * all. `acl/grant` 0.3 with `capabilities: { scope: 'none' }` is refused `malformedRequest`, "this VTA cannot hold an
 * entry with no capabilities at all; list the ones it should hold, or choose a narrower role" (vta-service
 * `operations/acl_v0_3.rs`, the same text at 0.84.0 `97fda9813`, 0.87.0 `4e5861d95` and 0.87.2 `bf35b6787`; measured
 * on a lab VTA 0.87.2, 2026-11-30). So a chat-only agent holds the least the VTA accepts: `memory-read`, on its own
 * new context, which holds nothing and which it cannot write.
 */
export const NO_MEMORY_CAPABILITIES = ['memory-read'] as const

/**
 * An expiry as it is sent to a VTA: on a whole second, never later than `ms`. A VTA holds an entry's expiry in whole
 * seconds: `…:44.537Z` sent is listed back as `…:44Z` (measured on a lab VTA 0.87.2, 2026-11-30). Sent whole, the
 * time read back is the very time asked, so the checks that hold an entry to it (`entryKeptLimits`, Extend's read
 * back) stay exact, and an entry that ends later than asked is never taken for the one granted.
 */
export const expiryIso = (ms: number): string => new Date(Math.floor(ms / 1000) * 1000).toISOString()

/** What such an agent lacks to change a memory: added with its first memory, and taken back with its last. */
export const MEMORY_WRITE = 'memory-write'

/** The internal spelling of the consumer kind that makes an entry a delegate (§3.3; `aiAgent` on the wire). */
export const AI_AGENT_KIND = 'ai-agent'

/** What the owner chose at step 1. */
export type AgentConnectChoice = {
  /** 1 to 64 characters after sanitising (`sanitizeLabel`). */
  name: string
  /** The persona the owner acts as: the VDC's issuer (§3.4). */
  ownerPersonaDid: string
  /** The memories the agent is bound to (exact context ids, §3.15). May be empty. */
  memoryContexts: string[]
  /**
   * The new context Keyring created for the agent (§3.3, `act`). Since 12-05 (Alberto: each newly paired agent gets its
   * own memory) it is also the agent's one memory, in {@link memoryContexts}, so the agent reads and changes it. An
   * agent paired before that holds it as a context only, read-only (`NO_MEMORY_CAPABILITIES`).
   */
  agentContext?: string
  purposes: AgentPurpose[]
  /**
   * "Connect again" from an ended agent: that agent's row id. Nothing of it reaches the VTA or changes the pairing,
   * which runs in full as any other; once the new record is saved the driver drops that row, if its access has ended
   * (`driver.ts`), so the list keeps one row for the agent.
   */
  againFrom?: string
}

/**
 * The entry Keyring asks the VTA to create (§3.3): carried as the `auth/oob` grant's `aclScope`, or, in the
 * fallback, as `acl/grant` 0.3 (the wire spelling is the transport's, step 7.5, and `VtaClient`'s, step 7.4).
 */
export type AgentAclScope = {
  role: 'application'
  contexts: string[]
  capabilities: { scope: 'listed'; listed: string[] } | { scope: 'none' }
  keys: { scope: 'none' }
  purposes: AgentPurpose[]
  /** ISO 8601. */
  expiresAt: string
  label: string
  consumerKind: typeof AI_AGENT_KIND
}

/** A pairing code, as the scanner read it (`readTrigger`), classified by {@link pairingLinkFromTrigger}. */
export type PairingLink =
  /** `auth/oob`: `_from` is the VTA. */
  | { kind: 'oob'; vtaDid: string; requestId: string; exp: number }
  /** The P0 fallback (`agent-connect` flow): `_from` is the agent's throwaway `did:key` `K_t`. */
  | { kind: 'fallback'; agentDid: string; requestId: string; exp: number }

export type ClaimOutcome =
  | { ok: true; vtaDid: string; purpose: string; decisionDeadline: number }
  | { ok: false; refused: 'expired' | 'spent' | 'unsupported' | 'unreachable' }

/** Step 2 of the disclosure ladder (§3.2 step 5): shown on Approve. Never the match number. */
export type PairingDisclosure = {
  requester?: string
  requestedScope?: unknown
  sameNetwork?: boolean
  /** The starter's key `K_t`, the subject the entry will be made for, where the specification discloses it. */
  starterDid?: string
}

export type ProveOutcome =
  | { ok: true; disclosure: PairingDisclosure }
  | { ok: false; refused: 'numberMismatch' | 'expired' | 'unreachable' }

/** Who granted an entry and when, as the VTA itself stamped it: the full strings, compared whole. */
export type GrantStamp = { createdBy: string; createdAt: string }

export type GrantOutcome =
  | {
      ok: true
      subject?: string
      /**
       * The contexts the grant wrote, when fewer than chosen: draft #1386's `aclScope` carries one (§7.5). The rest are
       * the confirmed agent's `contextsToAdd`. Absent: all of them.
       */
      grantedContexts?: string[]
      /**
       * The VTA's own stamp on the entry this grant made (the fallback's `acl/grant` answer): who granted it and when.
       * `acl/swap-key` keeps both, so they are how the entry is found again under the key the agent moves to.
       */
      granted?: GrantStamp
    }
  /**
   * `notAdministrator` is the VTA's `permissionDenied` alone. Any other refusal (a grant the VTA cannot hold, a
   * malformed one) is `refused`: the reason is the VTA's, and not this phone's standing.
   */
  | { ok: false; refused: 'outsideScope' | 'notAdministrator' | 'refused' | 'expired' | 'unreachable' }

/**
 * The `auth/oob` tasks Keyring sends as the approver, and the fallback's `acl/grant`. Built in step 7.5 (against
 * the VTA's `vti-oob-server`, and a fake in jest until VTI serves `deviceEnrol`, ledger AC-36). Times in ms.
 */
export interface PairingTransport {
  /** `auth/oob/claim` under the specification's throwaway lock key (step 3). */
  claim(vtaDid: string, requestId: string): Promise<ClaimOutcome>
  /** `auth/oob/prove` with the typed digits and a signed `identify` from the owner's administrator DID (step 5). */
  prove(vtaDid: string, requestId: string, digits: string): Promise<ProveOutcome>
  /** `auth/oob/grant` carrying `aclScope`, after the phone's user verification (step 6). */
  grant(vtaDid: string, requestId: string, scope: AgentAclScope): Promise<GrantOutcome>
  /** The specification's decline (step 6, or a cancel after the claim). */
  decline(vtaDid: string, requestId: string): Promise<void>
  /** The fallback: `acl/grant` (0.3 shape) for the agent's `K_t`, as this VTA's administrator. */
  grantFallback(vtaDid: string, subject: string, scope: AgentAclScope): Promise<GrantOutcome>
}

/** Which VTAs this Keyring administers. */
export interface PairingResolver {
  administers(vtaDid: string): boolean
  /** The VTA this Keyring administers and pairs on: the fallback grants there. */
  ownVta(): string | undefined
}

/** An entry as the VTA lists it (`listAcl`, and `device/list` for its `deviceId`), in Keyring's spelling. */
export type ListedEntry = {
  subject: string
  deviceId?: string
  /** `ai-agent` once the agent ran `device/register` with `serviceKind` `aiAgent`. */
  consumerKind?: string
  role: string
  contexts: string[]
  capabilities: { scope: 'listed'; listed: string[] } | { scope: 'none' }
  /** `keys` holds the listed key ids when the scope is `listed` and the listing carried them (#1174). */
  keys: { scope: string; keys?: string[] }
  purposes: string[]
  expiresAt?: string
  label?: string
  /** The VTA's stamp: when the entry was made and for whom. Unchanged by `acl/swap-key`. */
  createdAt?: string
  createdBy?: string
}

/** Reads the entry made for this pairing from the VTA (step 10). Never from the agent. */
export interface EntryReader {
  find(query: {
    subject: string
    deviceId?: string
  }): Promise<{ reachable: false } | { reachable: true; entry?: ListedEntry }>
  /**
   * Every entry the VTA lists, each with its device's id and kind. `complete` is false when any page of either
   * listing was not read: nothing is decided from a part of the list.
   */
  all?(): Promise<{ reachable: false } | { reachable: true; complete: boolean; entries: ListedEntry[] }>
}

/**
 * Request ids Keyring has used: claimed, cancelled, refused or seen expire (§7.2: a request is spent on cancel,
 * wrong number, expiry and first claim). Keyring never claims one twice.
 */
export interface SpentRequestStore {
  has(requestId: string): Promise<boolean>
  add(requestId: string, until: number): Promise<void>
}

export type PairingFailure =
  | 'expired'
  | 'spent'
  | 'wrong-number'
  | 'foreign-vta'
  | 'not-a-pairing-code'
  | 'vta-unreachable'
  | 'grant-refused'
  | 'unsupported'
  | 'rotation-lost-limits'
  | 'handle-collision'
  | 'invalid-choice'
  /** No memory was chosen, and the agent's own context was held for approval at the VTA (step 5). */
  | 'memory-held-for-approval'

/**
 * The owner-facing words for each failure, as the plan gives them (§3.2, §3.10). Where the plan gives none yet,
 * the screen's own copy decides (step 7.7); those are undefined here.
 */
export const PAIRING_FAILURE_COPY: Record<PairingFailure, string | undefined> = {
  expired: 'This code has expired. Run the command again.',
  spent: 'This code has expired. Run the command again.',
  'wrong-number': "That isn't the number in your terminal. Nothing was connected.",
  'foreign-vta': "This code is for a VTA you don't manage. Nothing was connected.",
  'not-a-pairing-code': "This code can't be used.",
  'vta-unreachable': "We couldn't reach your VTA, so nothing changed.",
  'grant-refused': "We couldn't reach your VTA, so nothing changed.",
  unsupported: "We couldn't reach your VTA, so nothing changed.",
  'rotation-lost-limits': undefined,
  'handle-collision': undefined,
  'invalid-choice': undefined,
  'memory-held-for-approval': "Your VTA asks for approval before a memory is made, so this one wasn't made.",
}

/** The lock's words, with the minutes left. */
export const lockedCopy = (minutesLeft: number): string =>
  `Too many wrong numbers. Try again in ${minutesLeft} minutes.`

/** What a failed or unfinished pairing leaves at the VTA, for the driver to remove (by `deviceId` first, §3.9). */
export type PairingCleanup = {
  vtaDid: string
  subject: string
  deviceId?: string
  /**
   * The entry's expiry: as the grant set it (`aclScopeFor`), or, for a rotated entry, as the VTA lists it. Once it has
   * passed, the entry is gone under whichever key it holds (#1060 finding 24, 3A): `acl/swap-key` 0.1 step 6 says the
   * entry's `expiresAt` "MUST be preserved verbatim", so a rotation Keyring never saw (after it gave up on the
   * pairing) cannot move it. `acl/update` 0.3 step 6 refuses "an amendment whose subject is the amending party itself"
   * (`permissionDenied`), so the agent cannot amend its own entry at all, and step 5 bounds anyone else's lift of an
   * expiry by their own authority ("grants, bounded like one"). What is left is the owner's own granting side lifting
   * the expiry on purpose, which this does not defend against (trust-tasks at `2a66a0351`).
   */
  expiresAt?: string
}

/** A connected agent, ready to be stored as an `AgentConnection` in state `active` once its VDC pair verifies. */
export type ConfirmedAgent = {
  name: string
  handle: string
  agentDid: string
  deviceId: string
  vtaDid: string
  ownerPersonaDid: string
  contexts: string[]
  memoryContexts: string[]
  capabilities: AgentAclScope['capabilities']
  purposes: AgentPurpose[]
  expiresAt: string
  grantType: 'temporary'
  /**
   * Chosen memories the grant could not carry (§7.5: draft #1386's `aclScope` holds one context), to be added with one
   * `acl/update` 0.3 computed from the entry as read back (carriage `completeEnrolment`). Empty on the fallback path.
   */
  contextsToAdd: string[]
}

type Pending = { choice: AgentConnectChoice; link: PairingLink; vtaDid: string; requestId: string; deadline: number }

export type PairingState =
  | { phase: 'idle' }
  | { phase: 'locked'; lockout: Extract<LockoutState, { locked: true }> }
  | { phase: 'awaitingScan'; choice: AgentConnectChoice }
  | ({ phase: 'awaitingNumber' } & Pending)
  | ({ phase: 'awaitingApproval'; disclosure?: PairingDisclosure; subject?: string } & Pending)
  | {
      phase: 'awaitingEnrolment'
      choice: AgentConnectChoice
      vtaDid: string
      scope: AgentAclScope
      /** The contexts the grant wrote: what the entry is checked against at step 10. */
      grantedContexts: string[]
      /** The key the entry was made for (`K_t`); undefined until the VTA names it (§11 Q7(c)). */
      subject?: string
      deviceId?: string
      grantedAt: number
      /** The VTA's stamp on the entry the grant made, when its answer gave one: how the entry is found after the swap. */
      granted?: GrantStamp
    }
  | { phase: 'confirmed'; agent: ConfirmedAgent }
  | { phase: 'notFinished'; cleanup?: PairingCleanup }
  | { phase: 'cancelled'; cleanup?: PairingCleanup }
  | { phase: 'expired' }
  | {
      phase: 'failed'
      reason: PairingFailure
      lockout?: LockoutState
      cleanup?: PairingCleanup
      /** With `rotation-lost-limits`: which limit the rotated entry did not keep, by name alone (`entryLimitLost`). */
      lost?: EntryLimit
    }

export type PairingDeps = {
  clock: () => number
  resolver: PairingResolver
  transport: PairingTransport
  entries: EntryReader
  spent: SpentRequestStore
  lockout: PairingLockout
  /** The handles the owner's other agents hold, asked for the agent's lasting key (`K_a`) as the entry names it. */
  takenHandles: (agentDid: string) => Iterable<string>
  /**
   * Create the agent's own context, for a choice with no memory (§3.3's `act` row; `memories.ts`'s
   * `createAgentContext`). Without it such a choice cannot be granted and ends `invalid-choice`.
   */
  /**
   * Remove the context `createAgentContext` made, once the VTA has refused this pairing's grant: no entry names it
   * then, and without this it waits a day for the leftover sweep (`agentContextSweep.ts`). The caller removes it
   * only while it holds nothing, and without `force`, so the VTA itself refuses one an entry names (a VTA does not
   * refuse one that only holds items: measured on a lab VTA 0.87.2, 2026-11-30). Best effort: a context it could not
   * remove is still the sweep's.
   */
  removeAgentContext?: (contextId: string) => Promise<void>
  createAgentContext?: (
    agentName: string
  ) => Promise<{ ok: true; id: string } | { ok: false; code: 'heldForApproval' | 'failed' }>
  /**
   * The persona's signing key id, as a room add lists it: the VTA's keyId (the driver's `signingKeyIdOf`, else
   * `driver.ts`' `personaSigningKeyId`). Without it a rotated entry keeps its keys only as `none`
   * ({@link entryKeptLimits}). One that cannot be read decides nothing, as an entry that cannot be read.
   */
  personaKeyIdOf?: (personaDid: string) => string | Promise<string>
  onTransition?: (state: PairingState) => void
}

/** A number entry that was not sent: the wrong length or not digits. Uses no attempt. */
export type NumberEntry = { sent: false; reason: 'needs-digits'; digits: number } | { sent: true }

const TERMINAL: PairingState['phase'][] = ['confirmed', 'notFinished', 'cancelled', 'expired', 'failed']

/**
 * Classify a link the scanner accepted inside "Connect an agent": the fallback's `agent-connect` flow, or the
 * `auth/oob` sign-in flow whose `_from` is a VTA (the purpose is learned at the claim, and checked there).
 * Undefined for anything else, which the screen answers as any code it cannot use. A D63 code (agent-connect 0.2, read
 * only while its switch is on) is not the fallback's: granting it without the number check is what D63 stops, so it is
 * undefined here until D63's own pairing takes it.
 */
export function pairingLinkFromTrigger(trigger: {
  flow: string | null
  from: string
  id: string
  exp: number | null
  task?: { major: number; minor: number } | null
}): PairingLink | undefined {
  if (trigger.exp === null) return undefined
  const d63 = trigger.task?.major === 0 && trigger.task.minor === AGENT_CONNECT_D63_MINOR
  if (trigger.flow === 'agent-connect' && !d63 && trigger.from.startsWith('did:key:'))
    return { kind: 'fallback', agentDid: trigger.from, requestId: trigger.id, exp: trigger.exp }
  if (trigger.flow === 'sign-in' && !trigger.from.startsWith('did:key:'))
    return { kind: 'oob', vtaDid: trigger.from, requestId: trigger.id, exp: trigger.exp }
  return undefined
}

/** Why the choice cannot be granted, or undefined. */
export function choiceProblem(choice: AgentConnectChoice): string | undefined {
  const name = sanitizeLabel(choice.name)
  if (!name) return 'name'
  if (choice.purposes.length === 0) return 'purposes'
  if (choice.purposes.some((p) => !(AGENT_PURPOSES as readonly string[]).includes(p))) return 'purposes'
  if (choice.memoryContexts.length === 0 && !choice.agentContext) return 'contexts'
  if (!choice.ownerPersonaDid.startsWith('did:')) return 'persona'
  return undefined
}

/** The entry of §3.3 for a choice, expiring {@link TEMPORARY_GRANT_MS} after `approvedAt`. */
export function aclScopeFor(choice: AgentConnectChoice, approvedAt: number): AgentAclScope {
  const memory = choice.memoryContexts.length > 0
  return {
    role: 'application',
    contexts: memory ? [...choice.memoryContexts] : [choice.agentContext as string],
    capabilities: { scope: 'listed', listed: memory ? [...MEMORY_CAPABILITIES] : [...NO_MEMORY_CAPABILITIES] },
    keys: { scope: 'none' },
    purposes: [...choice.purposes],
    expiresAt: expiryIso(approvedAt + TEMPORARY_GRANT_MS),
    label: sanitizeLabel(choice.name) as string,
    consumerKind: AI_AGENT_KIND,
  }
}

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x))

/**
 * **The room-added key set rule (fb-P1c, the question #1174 left to it):** the grant writes an agent's keys as
 * `{ scope: none }`, and a room add (`rooms/addToRoom.ts`, ruling 1) replaces them, wholesale, with
 * `{ scope: listed, keys: [<the persona's signing key>] }`. So a rotated entry has kept its keys only as one of those
 * two: `none`, or `listed` with exactly `personaKeyId`, as a set (#1174's `keyScopeListsExactly`: the VTA reads a
 * listed scope back sorted, and a repeated id counts once). Every other key set is refused: `all`, an absent or
 * unknown scope, a listed scope with no ids (malformed), and one naming any other key, alone (another persona's, or
 * another key of this persona) or beside the persona's. With no `personaKeyId`, only `none` is kept.
 *
 * The rule holds on every rotation check, the first pairing's included, where no room add has run yet: the listed set
 * is accepted there too. It cannot reach further: the persona's key signs only with its context in `act` (#1174's
 * reach note), which only a room add writes, and `act` is held to the grant's contexts exactly below.
 *
 * The set compare is `keyScopeListsExactly`'s, written out here so this pure module does not import `VtaClient`.
 */
function keysKept(keys: ListedEntry['keys'], personaKeyId: string | undefined): boolean {
  if (keys.scope === 'none') return true
  if (keys.scope !== 'listed' || !personaKeyId) return false
  const listed = new Set(keys.keys ?? [])
  return listed.size === 1 && listed.has(personaKeyId)
}

/**
 * Whether a rotated entry kept everything the grant set (§3.10: "Rotation lost `expiresAt`, capabilities or kind").
 * Which members `acl/swap-key` actually keeps is measured in step 0.1(c); this check holds whatever it finds. The keys
 * are `none` or exactly the room-added key set, `personaKeyId` ({@link keysKept}).
 *
 * Every comparison is exact set equality, and that is load-bearing: on the `deviceEnrol` path the machine checks the
 * entry against the contexts the grant wrote, a narrower set than chosen (§7.5). Loosened to containment ("kept at
 * least these"), that narrowing would let an entry with extra contexts through.
 */
export function entryKeptLimits(entry: ListedEntry, scope: AgentAclScope, personaKeyId?: string): boolean {
  return entryLimitLost(entry, scope, personaKeyId) === undefined
}

/**
 * Which limit a rotated entry did not keep, by name alone, or undefined when it kept them all. The first that fails,
 * in the order they are checked. A name and never a value: it is recorded with the failure (`lost`), so a pairing
 * that a real VTA's listing fails says which member it was, without a key, a context or a time in it.
 */
export type EntryLimit = 'kind' | 'deviceId' | 'role' | 'keys' | 'contexts' | 'purposes' | 'capabilities' | 'expiry'

export function entryLimitLost(
  entry: ListedEntry,
  scope: AgentAclScope,
  personaKeyId?: string
): EntryLimit | undefined {
  if (entry.consumerKind !== AI_AGENT_KIND) return 'kind'
  if (!entry.deviceId) return 'deviceId'
  if (entry.role !== scope.role) return 'role'
  if (!keysKept(entry.keys, personaKeyId)) return 'keys'
  if (!sameSet(entry.contexts, scope.contexts)) return 'contexts'
  if (!sameSet(entry.purposes, scope.purposes)) return 'purposes'
  if (entry.capabilities.scope !== scope.capabilities.scope) return 'capabilities'
  if (entry.capabilities.scope === 'listed' && scope.capabilities.scope === 'listed') {
    if (!sameSet(entry.capabilities.listed, scope.capabilities.listed)) return 'capabilities'
  }
  // Exact, to the millisecond: the grant sends a whole second (`expiryIso`), which is what a VTA holds and lists back,
  // so the same time reads back equal, and an entry that ends later than asked is never taken for the one granted.
  if (entry.expiresAt === undefined || Date.parse(entry.expiresAt) !== Date.parse(scope.expiresAt)) return 'expiry'
  return undefined
}

/**
 * The entries of a whole listing that carry a grant's stamp (step 10's re-list; D62): the `createdBy` of the grant's
 * own answer as a whole string, its `createdAt` as the same instant, exactly, and the granted label, never under
 * `K_t`. Answers `stillUnderKt` when the list still shows an entry under `K_t`: the swap has not happened as far as
 * the list says, and nothing else is taken for the agent's.
 *
 * The time is compared as an instant: the same moment written `Z`, `+00:00` or with `.000` is the same stamp. One
 * that is not a time parses to NaN, which equals nothing, so it matches no entry.
 */
export function stampedEntries(
  entries: readonly ListedEntry[],
  granted: { subject: string; stamp: GrantStamp; label: string }
): { stillUnderKt: true } | { stillUnderKt: false; candidates: ListedEntry[] } {
  if (entries.some((e) => e.subject === granted.subject)) return { stillUnderKt: true }
  const stampedAt = Date.parse(granted.stamp.createdAt)
  return {
    stillUnderKt: false,
    candidates: entries.filter(
      (e) =>
        e.createdBy === granted.stamp.createdBy &&
        e.createdAt !== undefined &&
        Date.parse(e.createdAt) === stampedAt &&
        e.label === granted.label
    ),
  }
}

/** A pairing that waits for the agent, as it is kept so that it outlives the screen, a lock and a restart. */
export type EnrolmentSnapshot = Extract<PairingState, { phase: 'awaitingEnrolment' }>

const isString = (v: unknown): v is string => typeof v === 'string'
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every(isString)

/**
 * A kept snapshot read back from a record. Anything that is not exactly a waiting pairing answers undefined, so a
 * record that carries something else is treated as one that carries none: stored data is never trusted by its shape.
 */
export function readEnrolmentSnapshot(value: unknown): EnrolmentSnapshot | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const v = value as Record<string, unknown>
  if (v.phase !== 'awaitingEnrolment' || !isString(v.vtaDid) || !isStrings(v.grantedContexts)) return undefined
  if (typeof v.grantedAt !== 'number' || !Number.isFinite(v.grantedAt)) return undefined
  if (v.subject !== undefined && !isString(v.subject)) return undefined
  if (v.deviceId !== undefined && !isString(v.deviceId)) return undefined
  const choice = v.choice as Record<string, unknown> | null | undefined
  if (typeof choice !== 'object' || choice === null) return undefined
  if (!isString(choice.name) || !isString(choice.ownerPersonaDid)) return undefined
  if (!isStrings(choice.memoryContexts) || !isStrings(choice.purposes)) return undefined
  if (choice.agentContext !== undefined && !isString(choice.agentContext)) return undefined
  if (choice.againFrom !== undefined && !isString(choice.againFrom)) return undefined
  const scope = v.scope as Record<string, unknown> | null | undefined
  if (typeof scope !== 'object' || scope === null) return undefined
  if (scope.role !== 'application' || !isStrings(scope.contexts) || !isStrings(scope.purposes)) return undefined
  if (!isString(scope.expiresAt) || !isString(scope.label) || scope.consumerKind !== AI_AGENT_KIND) return undefined
  const capabilities = scope.capabilities as Record<string, unknown> | null | undefined
  if (typeof capabilities !== 'object' || capabilities === null) return undefined
  if (capabilities.scope !== 'none' && !(capabilities.scope === 'listed' && isStrings(capabilities.listed)))
    return undefined
  const keys = scope.keys as Record<string, unknown> | null | undefined
  if (typeof keys !== 'object' || keys === null || keys.scope !== 'none') return undefined
  const granted = v.granted as Record<string, unknown> | null | undefined
  if (granted !== undefined && (typeof granted !== 'object' || granted === null)) return undefined
  if (granted && (!isString(granted.createdBy) || !isString(granted.createdAt))) return undefined
  return value as EnrolmentSnapshot
}

/**
 * What finds a pairing's entry after its key swap, read from a kept snapshot whether the pairing is still waiting or
 * has ended (a row keeps it, marked ended, so that an entry Keyring could not name yet can be named later): the key
 * the entry was made for, the VTA's stamp and the granted label. Undefined when any of them is not there.
 */
export function readPairingStamp(value: unknown): { subject: string; stamp: GrantStamp; label: string } | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const v = value as { subject?: unknown; granted?: unknown; scope?: unknown }
  const granted = v.granted as { createdBy?: unknown; createdAt?: unknown } | null | undefined
  const scope = v.scope as { label?: unknown } | null | undefined
  if (!isString(v.subject) || typeof granted !== 'object' || granted === null) return undefined
  if (!isString(granted.createdBy) || !isString(granted.createdAt)) return undefined
  if (typeof scope !== 'object' || scope === null || !isString(scope.label)) return undefined
  return {
    subject: v.subject,
    stamp: { createdBy: granted.createdBy, createdAt: granted.createdAt },
    label: scope.label,
  }
}

export class PairingMachine {
  private current: PairingState = { phase: 'idle' }

  public constructor(private readonly deps: PairingDeps) {}

  public get state(): PairingState {
    return this.current
  }

  /**
   * Take up a pairing that was waiting for the agent, from its kept snapshot: the machine is then where the one that
   * made the grant was, and `checkEnrolment` goes on from there. Only a machine that has done nothing takes one up.
   * Nothing is announced: no transition happened.
   */
  public resume(snapshot: EnrolmentSnapshot): PairingState {
    if (this.current.phase !== 'idle') throw new Error(`resume in phase ${this.current.phase}`)
    this.current = snapshot
    return snapshot
  }

  private set(next: PairingState): PairingState {
    this.current = next
    this.deps.onTransition?.(next)
    return next
  }

  private isTerminal(): boolean {
    return TERMINAL.includes(this.current.phase)
  }

  private async spend(requestId: string, until: number): Promise<void> {
    await this.deps.spent.add(requestId, until)
  }

  private async fail(reason: PairingFailure, extra: Partial<Extract<PairingState, { phase: 'failed' }>> = {}) {
    return this.set({ phase: 'failed', reason, ...extra })
  }

  /**
   * The entry this phone granted, after the agent moved it to a key Keyring was never told (step 10's re-list).
   *
   * It is the entry the VTA stamped as this grant's: the same `createdBy` and `createdAt` as the grant's own answer
   * (both whole strings, both kept by `acl/swap-key`), under the label the grant set, and not under `K_t`, which
   * must itself be gone from the list. An earlier pairing's entry has another stamp, so it is never this one.
   *
   * - `found`: exactly one such entry, with every limit as granted and registered as an AI agent. It is the agent's.
   * - `unregistered`: exactly one, every limit as granted, and no AI agent device yet: the swap came first.
   * - `changed`: exactly one, and a limit differs (a later expiry, another context or capability, a key scope):
   *   that is told as a failure, never waited on.
   * - `none`: no stamp to look by, a list that was not read to its end, none, or more than one. Nothing is decided:
   *   the pairing waits, and ends "Not finished". It never guesses between two.
   */
  private async movedEntry(
    s: Extract<PairingState, { phase: 'awaitingEnrolment' }>,
    limits: AgentAclScope,
    personaKeyId: string | undefined
  ): Promise<
    | { is: 'none' }
    | { is: 'found' | 'unregistered'; entry: ListedEntry }
    | { is: 'changed'; entry: ListedEntry; lost: EntryLimit }
  > {
    const stamp = s.granted
    if (!stamp || !s.subject || !this.deps.entries.all) return { is: 'none' }
    const listing = await this.deps.entries.all()
    if (!listing.reachable || !listing.complete) return { is: 'none' }
    const stamped = stampedEntries(listing.entries, { subject: s.subject, stamp, label: s.scope.label })
    if (stamped.stillUnderKt || stamped.candidates.length !== 1) return { is: 'none' }
    const [entry] = stamped.candidates
    const lost = entryLimitLost(entry, limits, personaKeyId)
    if (lost === undefined) return { is: 'found', entry }
    // No device, or one not yet of the AI agent kind: with every other limit kept, the registration is still to come.
    if (lost === 'deviceId' || (lost === 'kind' && entry.consumerKind === undefined)) {
      const registered = { ...entry, consumerKind: AI_AGENT_KIND, deviceId: entry.deviceId ?? 'pending' }
      const other = entryLimitLost(registered, limits, personaKeyId)
      return other === undefined ? { is: 'unregistered', entry } : { is: 'changed', entry, lost: other }
    }
    return { is: 'changed', entry, lost }
  }

  /** The context this pairing made for an agent with no memory (`start`), until it is removed. */
  private madeContext?: string

  /** A refused grant wrote no entry, so the context this pairing made is named by nothing: remove it now. */
  private async removeMadeContext(): Promise<void> {
    const id = this.madeContext
    if (!id || !this.deps.removeAgentContext) return
    this.madeContext = undefined
    await this.deps.removeAgentContext(id).catch(() => undefined)
  }

  /** A deadline passed: the request is spent and the pairing has expired. */
  private async expireIfDue(): Promise<boolean> {
    const s = this.current
    if (s.phase !== 'awaitingNumber' && s.phase !== 'awaitingApproval') return false
    if (this.deps.clock() < s.deadline) return false
    await this.spend(s.requestId, s.deadline)
    this.set({ phase: 'expired' })
    return true
  }

  /** Step 1: the owner chose the name, memories and purposes. Refused while locked. */
  public async start(choice: AgentConnectChoice): Promise<PairingState> {
    if (this.current.phase !== 'idle') throw new Error(`start in phase ${this.current.phase}`)
    const problem = choiceProblem(choice)
    // A choice with no memory is a legitimate one: its context is the agent's own, made here. Only without the means
    // to make it is it not one.
    const needsOwnContext = problem === 'contexts' && this.deps.createAgentContext !== undefined
    if (problem && !needsOwnContext) return this.fail('invalid-choice')
    const lock = await this.deps.lockout.state()
    if (lock.locked) return this.set({ phase: 'locked', lockout: lock })
    if (needsOwnContext && this.deps.createAgentContext) {
      const made = await this.deps.createAgentContext(sanitizeLabel(choice.name) as string)
      if (!made.ok) return this.fail(made.code === 'heldForApproval' ? 'memory-held-for-approval' : 'vta-unreachable')
      this.madeContext = made.id
      // The agent's own memory: its one memory, read and changed by it (the grant's MEMORY_CAPABILITIES).
      return this.set({
        phase: 'awaitingScan',
        choice: { ...choice, agentContext: made.id, memoryContexts: [made.id] },
      })
    }
    return this.set({ phase: 'awaitingScan', choice })
  }

  /** Steps 3 and 4 (or the fallback's scan): the code the owner scanned or pasted. */
  public async scan(link: PairingLink): Promise<PairingState> {
    const s = this.current
    if (s.phase !== 'awaitingScan') throw new Error(`scan in phase ${s.phase}`)
    const now = this.deps.clock()
    const exp = link.exp * 1000
    if (await this.deps.spent.has(link.requestId)) return this.fail('spent')
    if (exp <= now) {
      await this.spend(link.requestId, exp)
      return this.set({ phase: 'expired' })
    }

    if (link.kind === 'fallback') {
      const vtaDid = this.deps.resolver.ownVta()
      if (!vtaDid) return this.fail('vta-unreachable')
      return this.set({
        phase: 'awaitingApproval',
        choice: s.choice,
        link,
        vtaDid,
        requestId: link.requestId,
        deadline: exp,
        subject: link.agentDid,
        // TODO(0.1(h)): the requested scope the fallback link carries, once its encoding within 251 bytes is measured.
      })
    }

    // Step 3: never claim a code for a VTA this Keyring does not administer (no lockout count).
    if (!this.deps.resolver.administers(link.vtaDid)) return this.fail('foreign-vta')
    // The request is spent from the first claim sent, whatever comes back.
    await this.spend(link.requestId, exp)
    const claim = await this.deps.transport.claim(link.vtaDid, link.requestId)
    if (!claim.ok) {
      if (claim.refused === 'expired') return this.set({ phase: 'expired' })
      if (claim.refused === 'spent') return this.fail('spent')
      if (claim.refused === 'unsupported') return this.fail('unsupported')
      return this.fail('vta-unreachable')
    }
    // Step 4: the VTA named at the claim must be the one scanned, and one this Keyring administers.
    if (claim.vtaDid !== link.vtaDid || !this.deps.resolver.administers(claim.vtaDid)) {
      await this.deps.transport.decline(link.vtaDid, link.requestId).catch(() => undefined)
      return this.fail('foreign-vta')
    }
    if (claim.purpose !== 'deviceEnrol') {
      // A sign-in (or any other purpose) is never approved as an agent's enrolment.
      await this.deps.transport.decline(link.vtaDid, link.requestId).catch(() => undefined)
      return this.fail('not-a-pairing-code')
    }
    return this.set({
      phase: 'awaitingNumber',
      choice: s.choice,
      link,
      vtaDid: claim.vtaDid,
      requestId: link.requestId,
      deadline: claim.decisionDeadline,
    })
  }

  /**
   * Step 5: the digits the owner typed from the terminal. Exactly {@link MATCH_NUMBER_DIGITS} digits, or nothing is
   * sent and no attempt is used. One attempt per pairing: a mismatch ends it and counts toward the lockout.
   */
  public async enterNumber(digits: string): Promise<NumberEntry> {
    const s = this.current
    if (s.phase !== 'awaitingNumber') throw new Error(`enterNumber in phase ${s.phase}`)
    if (!new RegExp(`^[0-9]{${MATCH_NUMBER_DIGITS}}$`).test(digits)) {
      return { sent: false, reason: 'needs-digits', digits: MATCH_NUMBER_DIGITS }
    }
    if (await this.expireIfDue()) return { sent: true }
    const proved = await this.deps.transport.prove(s.vtaDid, s.requestId, digits)
    if (!proved.ok) {
      if (proved.refused === 'numberMismatch') {
        const lockout = await this.deps.lockout.recordWrongNumber()
        this.fail('wrong-number', { lockout })
      } else if (proved.refused === 'expired') {
        this.set({ phase: 'expired' })
      } else {
        this.fail('vta-unreachable')
      }
      return { sent: true }
    }
    // Only the members Approve shows are kept: nothing else the VTA answered (a number included) enters the state.
    const d = proved.disclosure
    const disclosure: PairingDisclosure = {
      ...(typeof d.requester === 'string' ? { requester: d.requester } : {}),
      ...(d.requestedScope !== undefined ? { requestedScope: d.requestedScope } : {}),
      ...(typeof d.sameNetwork === 'boolean' ? { sameNetwork: d.sameNetwork } : {}),
      ...(typeof d.starterDid === 'string' ? { starterDid: d.starterDid } : {}),
    }
    this.set({ ...s, phase: 'awaitingApproval', disclosure, subject: disclosure.starterDid })
    return { sent: true }
  }

  /**
   * Steps 6 and 7: the owner approved, after the phone's user verification (the driver's). The VTA, or in the
   * fallback Keyring as its administrator, creates the entry of §3.3.
   */
  public async approve(): Promise<PairingState> {
    const s = this.current
    if (s.phase !== 'awaitingApproval') throw new Error(`approve in phase ${s.phase}`)
    if (await this.expireIfDue()) return this.current
    const now = this.deps.clock()
    const scope = aclScopeFor(s.choice, now)
    if (s.link.kind === 'fallback') await this.spend(s.requestId, s.deadline)
    const granted =
      s.link.kind === 'oob'
        ? await this.deps.transport.grant(s.vtaDid, s.requestId, scope)
        : await this.deps.transport.grantFallback(s.vtaDid, s.link.agentDid, scope)
    if (!granted.ok) {
      if (granted.refused === 'expired') return this.set({ phase: 'expired' })
      // Not on `unreachable`: a grant that got no answer may have been written, and its entry would name the context.
      // For the same reason the entry it may have made is named for removal (al-8, finding 4): the driver keeps a "Not
      // finished" row under `K_t`, which the sweep or Remove revokes if the VTA lists it. Without `K_t` there is
      // nothing to name.
      if (granted.refused === 'unreachable') {
        const subject = s.subject
        return this.fail(
          'vta-unreachable',
          subject ? { cleanup: { vtaDid: s.vtaDid, subject, expiresAt: scope.expiresAt } } : {}
        )
      }
      await this.removeMadeContext()
      return this.fail('grant-refused')
    }
    // What the grant wrote must be some of what the owner chose, and not nothing: nothing the VTA answers widens the
    // entry past Approve, and an empty list would pass `every` vacuously.
    if (
      granted.grantedContexts &&
      (granted.grantedContexts.length === 0 || !granted.grantedContexts.every((c) => scope.contexts.includes(c)))
    ) {
      const subject = granted.subject ?? s.subject
      return this.fail(
        'grant-refused',
        subject ? { cleanup: { vtaDid: s.vtaDid, subject, expiresAt: scope.expiresAt } } : {}
      )
    }
    return this.set({
      phase: 'awaitingEnrolment',
      choice: s.choice,
      vtaDid: s.vtaDid,
      scope,
      grantedContexts: granted.grantedContexts ? [...granted.grantedContexts] : [...scope.contexts],
      subject: granted.subject ?? s.subject,
      grantedAt: now,
      ...(granted.granted ? { granted: granted.granted } : {}),
    })
  }

  /**
   * Step 10: read the entry from the VTA. Confirmed once it is under a key other than `K_t`, with every limit the
   * grant set, the consumer kind `ai-agent` and a `deviceId`; the handle is fixed then. Still under `K_t` (or not
   * listed yet) it waits, and after {@link NOT_FINISHED_AFTER_MS} it is "Not finished" with the entry to remove.
   * How often to call this is the driver's (§11 Q7(c): a re-list).
   */
  public async checkEnrolment(): Promise<PairingState> {
    const s = this.current
    if (s.phase !== 'awaitingEnrolment') throw new Error(`checkEnrolment in phase ${s.phase}`)
    const now = this.deps.clock()
    const overdue = now - s.grantedAt >= NOT_FINISHED_AFTER_MS
    const cleanup = (deviceId = s.deviceId): PairingCleanup | undefined =>
      s.subject
        ? { vtaDid: s.vtaDid, subject: s.subject, ...(deviceId ? { deviceId } : {}), expiresAt: s.scope.expiresAt }
        : undefined
    if (!s.subject) {
      // TODO(§11 Q7(c), step 7.5): how Keyring learns the subject in the auth/oob path if neither prove nor grant names it.
      return overdue ? this.set({ phase: 'notFinished' }) : s
    }
    const read = await this.deps.entries.find({ subject: s.subject, deviceId: s.deviceId })
    if (!read.reachable) return overdue ? this.set({ phase: 'notFinished', cleanup: cleanup() }) : s
    let personaKeyId: string | undefined
    try {
      personaKeyId = await this.deps.personaKeyIdOf?.(s.choice.ownerPersonaDid)
    } catch {
      return overdue ? this.set({ phase: 'notFinished', cleanup: cleanup() }) : s
    }
    const limits = { ...s.scope, contexts: s.grantedContexts }
    let entry = read.entry
    if (!entry) {
      // Nothing under `K_t`, and no device Keyring knows the id of: the agent swapped its key before a poll saw its
      // device, as step 9 has it (it rotates at once, then registers). The entry is under a key Keyring was never
      // told, so it is looked for among all of them (step 10's re-list; §11 Q7, decided 2026-11-30).
      const moved = await this.movedEntry(s, limits, personaKeyId)
      if (moved.is === 'changed') {
        const moveCleanup: PairingCleanup = {
          vtaDid: s.vtaDid,
          subject: moved.entry.subject,
          ...(moved.entry.deviceId ? { deviceId: moved.entry.deviceId } : {}),
          ...(moved.entry.expiresAt ? { expiresAt: moved.entry.expiresAt } : {}),
        }
        return this.fail('rotation-lost-limits', { cleanup: moveCleanup, lost: moved.lost })
      }
      if (moved.is === 'unregistered') {
        // Found, and not yet registered as an AI agent: wait for that, and if it never comes, the entry to remove is
        // the one under its new key.
        const waiting: PairingCleanup = { vtaDid: s.vtaDid, subject: moved.entry.subject, expiresAt: s.scope.expiresAt }
        return overdue ? this.set({ phase: 'notFinished', cleanup: waiting }) : s
      }
      if (moved.is === 'found') entry = moved.entry
    }
    if (!entry || entry.subject === s.subject) {
      const deviceId = entry?.deviceId ?? s.deviceId
      if (overdue) return this.set({ phase: 'notFinished', cleanup: cleanup(deviceId) })
      return deviceId === s.deviceId ? s : this.set({ ...s, deviceId })
    }
    // Rotated: the entry is under the agent's lasting key now.
    const rotatedCleanup: PairingCleanup = {
      vtaDid: s.vtaDid,
      subject: entry.subject,
      ...(entry.deviceId ? { deviceId: entry.deviceId } : {}),
      // The rotated entry's own expiry, as the VTA holds it now: a rotation that changed it is why some of these fail,
      // and an entry that lost it has none to prove it gone by.
      ...(entry.expiresAt ? { expiresAt: entry.expiresAt } : {}),
    }
    const lost = entryLimitLost(entry, limits, personaKeyId)
    if (lost) return this.fail('rotation-lost-limits', { cleanup: rotatedCleanup, lost })
    const handle = deriveHandle(s.choice.name, entry.subject, this.deps.takenHandles(entry.subject))
    if (!handle.ok) return this.fail('handle-collision', { cleanup: rotatedCleanup })
    return this.set({
      phase: 'confirmed',
      agent: {
        name: s.scope.label,
        handle: handle.handle,
        agentDid: entry.subject,
        deviceId: entry.deviceId as string,
        vtaDid: s.vtaDid,
        ownerPersonaDid: s.choice.ownerPersonaDid,
        contexts: [...s.grantedContexts],
        contextsToAdd: s.scope.contexts.filter((c) => !s.grantedContexts.includes(c)),
        memoryContexts: [...s.choice.memoryContexts],
        capabilities: s.scope.capabilities,
        purposes: [...s.scope.purposes],
        expiresAt: s.scope.expiresAt,
        grantType: 'temporary',
      },
    })
  }

  /** The owner cancels (or declines on Approve). Not a wrong number. After a claim, the VTA is sent the decline. */
  public async cancel(): Promise<PairingState> {
    if (this.isTerminal()) return this.current
    const s = this.current
    if (s.phase === 'awaitingEnrolment') {
      // The entry exists: cancelling now means removing it.
      const cleanup = s.subject
        ? {
            vtaDid: s.vtaDid,
            subject: s.subject,
            ...(s.deviceId ? { deviceId: s.deviceId } : {}),
            expiresAt: s.scope.expiresAt,
          }
        : undefined
      return this.set({ phase: 'cancelled', ...(cleanup ? { cleanup } : {}) })
    }
    if (s.phase === 'awaitingNumber' || s.phase === 'awaitingApproval') {
      await this.spend(s.requestId, s.deadline)
      if (s.link.kind === 'oob') await this.deps.transport.decline(s.vtaDid, s.requestId).catch(() => undefined)
    }
    return this.set({ phase: 'cancelled' })
  }

  /** Re-check the clock (the driver calls it on a timer): a deadline that passed ends the pairing as expired. */
  public async tick(): Promise<PairingState> {
    await this.expireIfDue()
    return this.current
  }
}
