/**
 * What Keyring keeps on the phone about each credential it gave an agent, and the give's intent (step 7.23, the
 * brief's K23-c steps 2 and 8): keyed records under `keyring/credential-given`.
 *
 * - **The given record**, one per item written (`<agentId>|<memoryId>|<key>`): `{ agentId, memoryId, key,
 *   credentialId, name, givenAt, validUntil?, digest }`, `digest` being the SHA-256 (hex) of the value Keyring last
 *   wrote to that key. It is what frame 46 and the reconcile (K23-d) read, and it holds no claim value. Once the
 *   reconcile has written ruling 4's marker over the item, `removed` says when and why, and `digest` is the marker's.
 * - **The intent**, keyed `credential-give|<agentId>|<memoryId>|<credentialId>`, written before the present and
 *   completed (removed) once the put has answered and the given record is kept. It holds the give's input and, before
 *   each put, the digest of the value sent (`pending`): so a give whose put reached the VTA but whose answer was lost
 *   is still recognised as Keyring's own write when it is offered again, however many times. It never holds the
 *   presentation (K23-c, "Decided here").
 *
 * @module connected-agents/credentials/givenStore
 */

import type { Agent } from '@credo-ts/core'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'

import { deleteKeyed, getKeyed, listKeyed, putKeyed } from '../../trust-tasks/module/keyedRecords'

export const GIVEN_RECORD_TYPE = 'keyring/credential-given'
const GIVEN_KIND = 'given'
const INTENT_KIND = 'give-intent'

/** The owner's choice the give was asked with (the seam's `useGiveCredential` input). */
export interface GiveInput {
  credentialId: string
  agentId: string
  memoryId: string
  /** The ticked claim names. */
  claims: string[]
  /** "What it's for": `present`'s `purpose` and the envelope's `givenFor` (ruling 8). */
  purpose: string
}

/** One credential given to one agent's memory. Holds no claim value. */
export interface GivenCredential {
  agentId: string
  memoryId: string
  /** The memory key, `credential/<percent-encoded id>`. */
  key: string
  credentialId: string
  name: string
  /** ISO 8601. */
  givenAt: string
  /** The credential's own end of validity, ISO 8601. */
  validUntil?: string
  /** SHA-256 (hex) of the value Keyring last wrote to the key. */
  digest: string
  /** Set by the reconcile once ruling 4's marker is written: `digest` is then the marker's. */
  removed?: { at: string; reason: 'revoked' | 'expired' }
}

/** A value a give sent to the put and has no answer for yet: it may be in the agent's memory. */
export interface PendingWrite {
  /** SHA-256 (hex) of the value. */
  digest: string
  key: string
  name: string
  givenAt: string
  validUntil?: string
}

/** A give that has started and not finished (K23-c step 2). */
export interface GiveIntent {
  input: GiveInput
  /** ISO 8601, the first attempt's. */
  startedAt: string
  /**
   * Every value an attempt of this give sent to the put without an answer, written just before each put: any of them
   * may be the item now, so each is recognised as Keyring's own on a retry, and one that landed is kept as a given
   * record when the give ends otherwise. Never the presentation.
   */
  pending?: PendingWrite[]
}

/** The SHA-256 of a memory value's UTF-8 bytes, hex: what the given record keeps of what was written. */
export function valueDigest(value: string): string {
  return bytesToHex(sha256(utf8ToBytes(value)))
}

/** The given record's key. */
export function givenKey(agentId: string, memoryId: string, key: string): string {
  return `${agentId}|${memoryId}|${key}`
}

/** The intent's key (K23-c step 2). */
export function intentKey(input: Pick<GiveInput, 'agentId' | 'memoryId' | 'credentialId'>): string {
  return `credential-give|${input.agentId}|${input.memoryId}|${input.credentialId}`
}

/** The store the give flow, the reconcile and the hooks take. */
export interface GivenCredentialPort {
  list(): Promise<GivenCredential[]>
  get(agentId: string, memoryId: string, key: string): Promise<GivenCredential | undefined>
  put(record: GivenCredential): Promise<void>
  getIntent(input: Pick<GiveInput, 'agentId' | 'memoryId' | 'credentialId'>): Promise<GiveIntent | undefined>
  putIntent(intent: GiveIntent): Promise<void>
  /** Completes or drops the intent: either way it is removed. */
  deleteIntent(input: Pick<GiveInput, 'agentId' | 'memoryId' | 'credentialId'>): Promise<void>
  listIntents(): Promise<GiveIntent[]>
}

/** {@link GivenCredentialPort} over the wallet's generic records. */
export class GivenCredentialStore implements GivenCredentialPort {
  public constructor(private readonly agent: Agent) {}

  public list(): Promise<GivenCredential[]> {
    return listKeyed<GivenCredential>(this.agent, GIVEN_RECORD_TYPE, GIVEN_KIND)
  }

  public get(agentId: string, memoryId: string, key: string): Promise<GivenCredential | undefined> {
    return getKeyed<GivenCredential>(this.agent, GIVEN_RECORD_TYPE, GIVEN_KIND, givenKey(agentId, memoryId, key))
  }

  public put(record: GivenCredential): Promise<void> {
    return putKeyed(this.agent, GIVEN_RECORD_TYPE, GIVEN_KIND, givenKey(record.agentId, record.memoryId, record.key), {
      ...record,
    })
  }

  public getIntent(input: Pick<GiveInput, 'agentId' | 'memoryId' | 'credentialId'>): Promise<GiveIntent | undefined> {
    return getKeyed<GiveIntent>(this.agent, GIVEN_RECORD_TYPE, INTENT_KIND, intentKey(input))
  }

  public putIntent(intent: GiveIntent): Promise<void> {
    return putKeyed(this.agent, GIVEN_RECORD_TYPE, INTENT_KIND, intentKey(intent.input), { ...intent })
  }

  public deleteIntent(input: Pick<GiveInput, 'agentId' | 'memoryId' | 'credentialId'>): Promise<void> {
    return deleteKeyed(this.agent, GIVEN_RECORD_TYPE, INTENT_KIND, intentKey(input))
  }

  public listIntents(): Promise<GiveIntent[]> {
    return listKeyed<GiveIntent>(this.agent, GIVEN_RECORD_TYPE, INTENT_KIND)
  }
}
