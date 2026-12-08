/**
 * The shapes the connected-agents logic and its screens share (docs/plans/agent-connect-plan.md §3.11, §6, §7.7).
 *
 * The screens import these names rather than declaring their own, so a status or a memory option has one
 * definition. Nothing here carries copy: every user-visible string is a `ConnectedAgents.*` key in the screens.
 *
 * @module connected-agents/types
 */

import type { AgentPurpose } from './pairing'
import type { HostClaim } from './hostClaim'
import type { RoomReadGrant } from './rooms/readGrant'

/**
 * A row's status, in §6's order: "Connected" (a persistent agent), "Connected until <time>" (a temporary one),
 * "Not connected right now", "Expired", "Not finished", "Revoke not confirmed", "Revoked". "Access ended"
 * (`accessEnded`, 12-05) follows "Expired": an active record whose entry a full listing no longer shows
 * (`entryGoneAt`).
 */
export type AgentStatus =
  | 'connected'
  | 'connectedUntil'
  | 'unreachable'
  | 'expired'
  | 'accessEnded'
  | 'notFinished'
  | 'revokeNotConfirmed'
  | 'revoked'

/** §6's order, for a reference list and for tests that must cover every status. */
export const AGENT_STATUSES: readonly AgentStatus[] = [
  'connected',
  'connectedUntil',
  'unreachable',
  'expired',
  'accessEnded',
  'notFinished',
  'revokeNotConfirmed',
  'revoked',
]

/** A memory by its context id and the name the owner gave it (§3.15). A context id is never shown as a label. */
export type MemoryRef = { id: string; name: string }

/** A memory as the picker offers it: one that contains other memories cannot be picked (§3.15, §6). */
export type PickerMemory = MemoryRef & { containsOthers: boolean }

/** The answer to "New memory" (§3.15, §6). */
export type CreateMemoryResult =
  | { ok: true; memory: MemoryRef }
  /**
   * `heldForApproval`: an approval rule on `vta/contexts/create` held it, and the phone never waits on its own approval
   * (#1060 finding 20). Its words name the rule; never "Try again", since a retry fails the same way.
   */
  | { ok: false; code: 'duplicateName' | 'failed' | 'heldForApproval' }

/** A connection's stored state (§3.11). */
export type AgentConnectionState = 'pairing' | 'active' | 'expired' | 'revoking' | 'revoked' | 'notFinished'

/**
 * What Keyring keeps per agent (§3.11), as a Credo generic record. Members of §3.11 that later steps own (the chat's
 * `chatDid` and `chatConnectionId`, the VDC pair, `rooms`, `answersOthers`) are optional here and filled by them.
 * No private key of the agent is ever held.
 */
export type AgentConnection = {
  /** The agent's DID (`K_a`): one record per agent. */
  id: string
  name: string
  handle: string
  agentDid: string
  deviceId: string
  ownerPersonaDid: string
  vtaDid: string
  /** Every context in the entry's `act`. */
  contexts: string[]
  /** The agent's bound memory set: exact context ids (§3.15). */
  memoryContexts: string[]
  /**
   * Chosen memories the entry does not hold yet: a one-context grant's remainder (§7.5), shown with "Try again" (§7.7).
   * Not in §3.11's list; it is the record's side of #1048 finding 7.
   */
  pendingContexts: string[]
  capabilities: string[]
  purposes: AgentPurpose[]
  /** ISO 8601; absent once the owner keeps it connected (D42). */
  expiresAt?: string
  grantType: 'temporary' | 'persistent'
  persistentElectedAt?: string
  answersOthers: boolean
  state: AgentConnectionState
  keyChanged: boolean
  lastReconciledAt?: string
  /**
   * Set by the reconcile (`reconcileAgents`, revoke.ts) on an `active` record when a full listing shows no entry with
   * its `deviceId` or under its `agentDid`: its access went away without a Revoke from this phone. ISO instant of that
   * listing. Cleared by the next reconcile that finds the entry again. Not a state: the record stays `active`, and
   * `statusOf` shows it as "Access ended". Absent on every other record.
   */
  entryGoneAt?: string
  lastSeenAt?: string
  createdAt: string
  chatDid?: string
  mediatorDid?: string
  chatConnectionId?: string
  vdcGrant?: Record<string, unknown>
  vdcAcceptance?: Record<string, unknown>
  /** The rooms the agent was added to (P1, step 7.13). Absent means none, so records stored before P1 still read. */
  rooms?: AgentRoom[]
  /**
   * On a "Not finished" row only: the pairing as it stood when its grant landed (`pairing.ts`'s `EnrolmentSnapshot`),
   * kept so that leaving the screen, a lock or a restart does not lose it. Read back through
   * `readEnrolmentSnapshot`, which trusts nothing about its shape. It holds what the owner chose and the VTA's stamp
   * on the entry; no key of anyone's.
   */
  pairingInFlight?: Record<string, unknown>
  /**
   * On a connected agent only: its introduction (`chat/introduce.ts`'s `KeptIntroduction`): the signed document as
   * sent, when it was first sent, what the last try came to, and when the agent was first heard from since. Read back
   * through `readKeptIntroduction`, which trusts nothing about its shape. It holds no secret.
   */
  introduction?: Record<string, unknown>
  /**
   * When the carrier took this agent's first grant and first settings, sent once the agent had taken its introduction
   * (`services.ts`, `firstSends`; Brendan's side's OK, Notes 01:54Z). Each is set only once taken, so a restart sends
   * again only what did not go. ISO instants; nothing else.
   */
  firstSent?: { grantAt?: string; settingsAt?: string }
  /**
   * The pairing this row or record came from (`pairingFacts.ts`'s `pairingIdOf`): the key the entry was made for and
   * when this phone's grant landed. The same on every row and record of one pairing, whatever key it is under, so
   * that what is known of the pairing as a whole (the owner ended it, a confirmation claimed it) is found from any
   * of them.
   */
  pairingId?: string
  /**
   * Set by the change that takes the agent's last memory away, and cleared once the agent's own context
   * (`keyring-agent-…`, a bound context that is not a memory) holds nothing it wrote while it had `memory-write`
   * (`AgentActions.clearOwnContext`). Absent on every other record.
   */
  clearOwnContext?: true
  /**
   * The HCP connection this agent is linked to, once a verified link joined them (plan §11 Q11;
   * `linked/rows.ts`). `hcpId` is that connection's handle (`hcpHandle`); `boundAt` is when the link was written.
   * Absent on every record that is not linked, so older records read as before.
   */
  hcpLink?: { hcpId: string; boundAt: string }
  /**
   * The agent's own HCP identity, as its signed `keyring/agent/hcp-binding/1.0` named it (plan §11 Q11; plugin #98;
   * `chat/control.ts`): `hcpDid` is that HCP client's `did:key`, `boundAt` when the binding was made (never later than
   * its receipt). A newer binding replaces it. The AI agents list joins the HCP connection of that client to this
   * agent at read time (`linked/rows.ts`); nothing is written on the HCP side. Absent until the agent sends one.
   */
  hcpBinding?: { hcpDid: string; boundAt: string }
  /**
   * When the access of the record this one took the place of ended by a revoke: a revoked agent paired again
   * ("Connect again", or the same key paired anew). The old record's revoke time (the `lastReconciledAt` the revoke
   * stamped as it wrote `revoked`). An expired or access-ended record leaves none: an expiry is not a revoke. History
   * only: nothing else of the old record is kept (`driver.ts`).
   */
  previousRevokedAt?: string
  /**
   * What the agent last said it runs on: the `host` member of its heartbeat at 1.1 (`hostClaim.ts`). Display only, its
   * own claim, never used to decide anything. `chat/control.ts` stores it cleaned (`readHostClaim`) from a heartbeat at
   * 1.1, and a newer heartbeat without a usable `host` (at 1.0 or 1.1) clears it. Keyring cleans it again when it is
   * drawn, so whatever a record holds is read through `readHostClaim`.
   */
  hostClaim?: HostClaim
  /**
   * What the agent says it enforces: the `capabilities` of its heartbeat at 1.2 (room reads, `rooms/roomReadSwitch.ts`).
   * Stored and read only with the room reads switch on; `roomReadGrant/1` lets Keyring offer recent posts to it.
   * Not `capabilities`, which is what the VTA entry grants.
   */
  announces?: string[]
  /**
   * What the agent's VTA entry held at the last room list write or check (room reads R5a/R5, `rooms/roomList.ts`): `held`
   * when the entry's room list is the rooms offered, and the leaf-lifetime cap it read back with. The labels of what
   * holds a grant (`roomReadLabelKeys`) are drawn from it. Absent: never checked, which draws the weakest label.
   */
  roomList?: { held: boolean; lifetimeCapSecs?: number; checkedAt: string }
}

/**
 * One room an agent was added to (P1, step 7.13; backlog 3 fb-P1c). The access is persona-wide (ruling 1): the add put
 * the persona's context in the entry's `act`, so the agent can use every room the owner is in as that persona. The row
 * is the room the agent was offered, which tells it to watch that room.
 */
export type AgentRoom = {
  roomId: string
  hostDid: string
  communityDid?: string
  /** The room's label at the add, for the details' rooms list (inert text). */
  name: string
  tier: 'open' | 'attributed'
  /** ISO instant. */
  addedAt: string
  /** Whom the owner acts as in the room. */
  personaDid: string
  /** The context the add put in `act`. */
  personaContext: string
  /** The agent's chat refused this room's offer: it is spent, never sent again (fb-P1b). */
  offerRefused?: true
  /**
   * The owner's grant to read recent posts in this room (room reads R5, `rooms/roomReadSwitch.ts`), as sent in offer
   * 1.4, with the key of the room notice that announced it. Absent: mentions only. Only with the room reads switch on.
   */
  readGrant?: RoomReadGrant
  readNoticeKey?: string
  /** A grant turned off whose `off` notice is still to be written to the room (written by the next pass). */
  readOffNoticeDue?: Pick<RoomReadGrant, 'agent' | 'grantId' | 'window' | 'endsAt'> & { text?: string }
  /** The `off` notice's words, made in the owner's language when the switch was turned on, for an end met later. */
  readOffText?: string
  /**
   * The room's offer notice ("<owner> added their agent <agent>. …", kind `agentOffered`, section 5.4): its key and its
   * host `createdAt` as read back, sent in each room offer as `offerNoticeAt`. Absent: not written yet (the start-up pass
   * writes it). Only with the room reads switch on.
   */
  offerNoticeAt?: string
  offerNoticeKey?: string
}

/** What a screen shows for one agent (the seam agreed with the UI/UX lane, 2026-11-26). */
export type AgentView = {
  id: string
  name: string
  handle: string
  status: AgentStatus
  /** Epoch ms; absent for a persistent agent. */
  expiresAt?: number
  grantType: 'temporary' | 'persistent'
  purposes: AgentPurpose[]
  keyChanged: boolean
  /** The entry holds memories the owner did not bind (`extra`), or lost some (`missing`) (§3.15 step 5). */
  drift?: { extra: MemoryRef[]; missing: MemoryRef[] }
  /** Chosen memories a one-context grant has not reached yet (§7.5), with "Try again". Not drift. */
  pending: MemoryRef[]
  memories: MemoryRef[]
  /** The persona's display name, for "Belongs to <owner>". */
  ownerName?: string
  /** True when the agent was connected through a VTA other than the one linked now (nothing is asked about it). */
  otherVta?: boolean
  /** True when the agent was added to at least one room (`record.rooms`). */
  hasRooms?: boolean
  /**
   * ISO 8601: when the connection was made (the record's `createdAt`). The list says it only on rows whose name another
   * row shares, so two agents of one name can be told apart.
   */
  createdAt?: string
  /** What the agent says it runs on, cleaned (`hostClaim.ts`): display only. Absent when it said nothing drawable. */
  hostClaim?: HostClaim
}
