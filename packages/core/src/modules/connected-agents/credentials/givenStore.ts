/**
 * What the phone keeps about each credential it gave an agent (the 7.23 brief, K23-c step 8): one keyed record per
 * agent, memory and credential under `keyring/credential-given`, written once the item's `vta/memory/put/0.3` answered.
 * Frame 46 and the reconcile (K23-d) read these.
 *
 * A record holds a digest of the value written and no claim value: the claims are the agent's copy, in its memory,
 * and the phone keeps none of them (§3.15).
 *
 * Also here, the give's intent (K23-c step 2): written before the present, removed once the give is settled, so a
 * give the VTA did not answer is offered again (`pendingGives`).
 *
 * @module connected-agents/credentials/givenStore
 */
import type { Agent } from '@credo-ts/core'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'

import { deleteKeyed, getKeyed, listKeyed, putKeyed } from '../../trust-tasks/module/keyedRecords'
import type { EnvelopeFormat, MarkReason } from './envelope'

export const GIVEN_RECORD_TYPE = 'keyring/credential-given'
const GIVEN_KIND = 'given'

export const GIVE_INTENT_RECORD_TYPE = 'keyring/credential-give'
const GIVE_INTENT_KIND = 'intent'

/** One credential given to one agent's memory. No claim value. */
export type GivenCredential = {
  agentId: string
  /** The memory (context id) the item is in. */
  memoryId: string
  /** The item's key, `credential/<id>` with the id percent-encoded. */
  key: string
  credentialId: string
  /** The credential's display name at the give (inert text). */
  name: string
  /** ISO 8601. */
  givenAt: string
  /** The credential's own end of validity, ISO 8601, when it has one. */
  validUntil?: string
  /** {@link valueDigest} of the value Keyring last wrote under `key`. */
  digest: string
  /**
   * The envelope's own facts, none a claim value (K23-d): the reconcile builds ruling 4's marker from them when the
   * item no longer reads as Keyring's envelope (ruling 6).
   */
  format: EnvelopeFormat
  issuer: string
  givenFor: string
  /** The agent DID it was presented to. */
  audience: string
  /** Set by the reconcile (K23-d) once ruling 4's marker is written: the item no longer holds the credential. */
  removed?: { at: string; reason: MarkReason }
  /** Set by the reconcile (K23-d) when the item no longer holds what Keyring wrote (ruling 6); cleared when it does. */
  changedAt?: string
}

/** The SHA-256 of a memory value's UTF-8 bytes, lowercase hex: what the record keeps of the item. */
export function valueDigest(value: string): string {
  return bytesToHex(sha256(utf8ToBytes(value)))
}

/** Where the records live. Production: {@link KeyedGivenStore}; a test passes a map. */
export interface GivenStore {
  list(): Promise<GivenCredential[]>
  get(agentId: string, memoryId: string, credentialId: string): Promise<GivenCredential | undefined>
  put(record: GivenCredential): Promise<void>
}

export const givenKey = (agentId: string, memoryId: string, credentialId: string): string =>
  `${agentId}|${memoryId}|${credentialId}`

export class KeyedGivenStore implements GivenStore {
  public constructor(private readonly agent: Agent) {}

  public list(): Promise<GivenCredential[]> {
    return listKeyed<GivenCredential>(this.agent, GIVEN_RECORD_TYPE, GIVEN_KIND)
  }

  public get(agentId: string, memoryId: string, credentialId: string): Promise<GivenCredential | undefined> {
    return getKeyed<GivenCredential>(
      this.agent,
      GIVEN_RECORD_TYPE,
      GIVEN_KIND,
      givenKey(agentId, memoryId, credentialId)
    )
  }

  public put(record: GivenCredential): Promise<void> {
    return putKeyed(
      this.agent,
      GIVEN_RECORD_TYPE,
      GIVEN_KIND,
      givenKey(record.agentId, record.memoryId, record.credentialId),
      record as unknown as Record<string, unknown>
    )
  }
}

/** A give in flight: the owner's input, and the digests of every value a put of it may have written. */
export type GiveIntent = {
  agentId: string
  memoryId: string
  credentialId: string
  claims: string[]
  purpose: string
  /** ISO 8601, when the intent was first written. */
  at: string
  /**
   * {@link valueDigest} of each envelope a put was sent with and not answered: the put may have landed, so an item
   * with one of these digests is Keyring's own on the retry, never `keyTaken`.
   */
  written?: string[]
}

/** Where the intents live. Production: {@link KeyedGiveIntentStore}; a test passes a map. */
export interface GiveIntentStore {
  list(): Promise<GiveIntent[]>
  get(agentId: string, memoryId: string, credentialId: string): Promise<GiveIntent | undefined>
  put(intent: GiveIntent): Promise<void>
  /** Absent is a no-op. */
  remove(agentId: string, memoryId: string, credentialId: string): Promise<void>
}

/** The intent's key, as the brief names it. */
export const giveIntentKey = (agentId: string, memoryId: string, credentialId: string): string =>
  `credential-give|${agentId}|${memoryId}|${credentialId}`

export class KeyedGiveIntentStore implements GiveIntentStore {
  public constructor(private readonly agent: Agent) {}

  public list(): Promise<GiveIntent[]> {
    return listKeyed<GiveIntent>(this.agent, GIVE_INTENT_RECORD_TYPE, GIVE_INTENT_KIND)
  }

  public get(agentId: string, memoryId: string, credentialId: string): Promise<GiveIntent | undefined> {
    return getKeyed<GiveIntent>(
      this.agent,
      GIVE_INTENT_RECORD_TYPE,
      GIVE_INTENT_KIND,
      giveIntentKey(agentId, memoryId, credentialId)
    )
  }

  public put(intent: GiveIntent): Promise<void> {
    return putKeyed(
      this.agent,
      GIVE_INTENT_RECORD_TYPE,
      GIVE_INTENT_KIND,
      giveIntentKey(intent.agentId, intent.memoryId, intent.credentialId),
      intent as unknown as Record<string, unknown>
    )
  }

  public remove(agentId: string, memoryId: string, credentialId: string): Promise<void> {
    return deleteKeyed(
      this.agent,
      GIVE_INTENT_RECORD_TYPE,
      GIVE_INTENT_KIND,
      giveIntentKey(agentId, memoryId, credentialId)
    )
  }
}
