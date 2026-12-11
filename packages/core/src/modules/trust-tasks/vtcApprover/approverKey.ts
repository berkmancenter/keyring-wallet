/**
 * This phone's approver keys: one for each community and identity, never shared between them, and never the sign-in
 * key. Each is a new random Ed25519 key behind Face ID, read for one signature at a time.
 *
 * A change to the enrolled Face ID or fingerprints ends a key: the system then no longer reads it. It is said to be
 * lost, and never replaced by another one without the person asking.
 *
 * iPhone only.
 *
 * @module trust-tasks/vtcApprover/approverKey
 */
import { ed25519 } from '@noble/curves/ed25519.js'
import * as Keychain from 'react-native-keychain'

import { ed25519DidKey } from '../module/uvKey'

import { approverKeysAvailable } from './availability'
import type { ApproverEnd, ApproverRecord, ApproverRecordStore } from './approverRecords'
import type { Approver } from './approverStatement'
import { holdCount, isHeld } from './holds'

export type ApproverKeyFailure =
  /** Not on this kind of phone. */
  | 'notAvailable'
  /** This phone already has one in use, or may have, for the community and identity. */
  | 'exists'
  /** No such key, or not one that may be used for this. */
  | 'notUsable'
  | 'cancelled'
  /** The phone can no longer read it. */
  | 'lost'
  /** It could not be stored or read this time. */
  | 'unavailable'
  /** Its agent is held (holds), or was since signing began. */
  | 'held'

export class ApproverKeyError extends Error {
  constructor(readonly reason: ApproverKeyFailure) {
    super(`approver key: ${reason}`)
    this.name = 'ApproverKeyError'
  }
}

/** Cancelling is said in words, not a shared code (as uvKey.ts reads it). */
const CANCELLED = /cancel/i

/** The name says which key and nothing of the community: the DID is a key's own. */
const serviceOf = (did: string) => `keyring.vtc-approver.${did.slice('did:key:'.length)}`

/** Read when a key is made or used, never at import (uvKey.ts). */
const accessControl = () => Keychain.ACCESS_CONTROL.BIOMETRY_CURRENT_SET

const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
const fromHex = (hex: string) => new Uint8Array((hex.match(/../g) ?? []).map((pair) => parseInt(pair, 16)))

async function storeSecret(did: string, secret: Uint8Array): Promise<void> {
  const stored = await Keychain.setGenericPassword(did, toHex(secret), {
    service: serviceOf(did),
    accessControl: accessControl(),
    // Never in a backup, never on another phone, gone with the passcode.
    accessible: Keychain.ACCESSIBLE.WHEN_PASSCODE_SET_THIS_DEVICE_ONLY,
  }).catch(() => false as const)
  if (!stored) throw new ApproverKeyError('unavailable')
}

/** `stillUsable` is asked once more after the prompt, which can stay open while a key ends. */
async function signWithSecret(
  did: string,
  bytes: Uint8Array,
  prompt: string,
  stillUsable: () => Promise<void>
): Promise<Uint8Array> {
  let item: false | { password: string }
  try {
    item = await Keychain.getGenericPassword({
      service: serviceOf(did),
      accessControl: accessControl(),
      authenticationPrompt: { title: prompt },
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new ApproverKeyError(CANCELLED.test(message) ? 'cancelled' : 'unavailable')
  }
  // A key ended by a change of Face ID or fingerprints reads as absent.
  if (!item) throw new ApproverKeyError('lost')
  const secret = fromHex(item.password)
  try {
    await stillUsable()
    if (secret.length !== 32 || ed25519DidKey(ed25519.getPublicKey(secret)) !== did) throw new ApproverKeyError('lost')
    return ed25519.sign(bytes, secret)
  } finally {
    secret.fill(0)
  }
}

/** What has been confirmed, for a key to be deleted. An unlink is announced before it is known to work. */
export type RemovalConfirmed = 'unreadable' | 'revokedThere' | 'linkGone' | 'leftThere'
const CONFIRMED: Record<ApproverEnd, RemovalConfirmed> = {
  lost: 'unreadable',
  revoked: 'revokedThere',
  agentGone: 'linkGone',
  left: 'leftThere',
}

type Place = { communityDid: string; identityDid: string }
const isAt = (record: ApproverRecord, place: Place) =>
  record.communityDid === place.communityDid && record.identityDid === place.identityDid

/** A record moved to a state. Only a sent one keeps when it was sent. */
function inState(record: ApproverRecord, state: ApproverRecord['state'], sentAt?: number): ApproverRecord {
  const moved = { ...record, state }
  delete moved.sentAt
  return sentAt === undefined ? moved : { ...moved, sentAt }
}

/** One change of the records at a time, whichever instance makes it. */
let changes: Promise<unknown> = Promise.resolve()
function oneAtATime<T>(change: () => Promise<T>): Promise<T> {
  const next = changes.then(change, change)
  changes = next.catch(() => undefined)
  return next
}

export class ApproverKeys {
  constructor(private readonly store: ApproverRecordStore) {}

  private async find(did: string): Promise<ApproverRecord> {
    const record = (await this.store.list()).find((r) => r.did === did)
    if (!record) throw new ApproverKeyError('notUsable')
    return record
  }

  /** This phone's approver for an identity at a community, once the community has bound it. */
  async enrolledAt(place: Place): Promise<string | undefined> {
    return (await this.store.list()).find((r) => isAt(r, place) && r.state === 'enrolled')?.did
  }

  /**
   * The key to enrol. One left from an enrolment that did not finish is used again, since the community may have
   * bound it; a key in use is not replaced (`exists`).
   */
  async toEnrol(place: Place & { vtaDid: string }): Promise<string> {
    if (!approverKeysAvailable()) throw new ApproverKeyError('notAvailable')
    return oneAtATime(async () => {
      const here = (await this.store.list()).filter((r) => isAt(r, place) && r.state !== 'ended')
      await this.follow(here, place.vtaDid)
      if (here.some((r) => r.state === 'enrolled')) throw new ApproverKeyError('exists')
      if (here[0]) return here[0].did

      const secret = ed25519.utils.randomSecretKey()
      try {
        const did = ed25519DidKey(ed25519.getPublicKey(secret))
        const { communityDid, identityDid, vtaDid } = place
        // The record first: a key with no record would be one nobody can find to delete.
        await this.store.put({ did, communityDid, identityDid, vtaDid, state: 'made' })
        try {
          await storeSecret(did, secret)
        } catch (error) {
          // A record that stays says `lost` when it is used; what is said now is why the key was not kept.
          await this.store.remove(did).catch(() => undefined) // tier-exempt(deletes stored records): approver code is never built on a phone: switch off, and no app caller
          throw error
        }
        return did
      } finally {
        secret.fill(0)
      }
    })
  }

  /**
   * A key as the signer of a statement for one place. To approve, only a bound one; to enrol, only one marked as sent,
   * so that a key whose statement may have left the phone is never given up. Signing asks for Face ID.
   */
  async signer(place: Place, did: string, use: 'stepUp' | 'enrol', prompt: string): Promise<Approver> {
    // Noted before Face ID: a hold that starts while it is up stops the signature, even once it is over.
    const holds = holdCount()
    const usable = async () => {
      await this.assertUsable(place, did, use)
      if (holdCount() !== holds) throw new ApproverKeyError('held')
    }
    await usable()
    return {
      did,
      sign: async (bytes) => {
        // Looked at again before the prompt, and after it.
        await usable()
        return signWithSecret(did, bytes, prompt, usable)
      },
    }
  }

  /** The agent that holds the identity as it is now, so that a key ends with the right one. */
  private async follow(records: ApproverRecord[], vtaDid: string): Promise<void> {
    for (const record of records) if (record.vtaDid !== vtaDid) await this.store.put({ ...record, vtaDid })
  }

  /** Said when the identity is known to be held by an agent: its keys in use go with that agent from now. */
  async heldBy(identityDid: string, vtaDid: string): Promise<void> {
    await oneAtATime(async () =>
      this.follow(
        (await this.store.list()).filter((r) => r.identityDid === identityDid && r.state !== 'ended'),
        vtaDid
      )
    )
  }

  /** Throws when a key may not be used for this, now: the same question signing asks. */
  async assertUsable(place: Place, did: string, use: 'stepUp' | 'enrol'): Promise<void> {
    if (!approverKeysAvailable()) throw new ApproverKeyError('notAvailable')
    const record = await this.find(did)
    if (!isAt(record, place) || record.state !== (use === 'stepUp' ? 'enrolled' : 'sent')) {
      throw new ApproverKeyError('notUsable')
    }
    if (isHeld(record.vtaDid)) throw new ApproverKeyError('held')
  }

  private move(
    did: string,
    from: ApproverRecord['state'][],
    to: ApproverRecord['state'],
    sentAt?: number
  ): Promise<void> {
    return oneAtATime(async () => {
      const record = await this.find(did)
      if (!from.includes(record.state)) throw new ApproverKeyError('notUsable')
      await this.store.put(inState(record, to, sentAt))
    })
  }

  /** The keys at a place that the community's list of approvers can settle: sent, or enrolled. */
  async unsettledAt(place: Place): Promise<ApproverRecord[]> {
    return (await this.store.list()).filter((r) => isAt(r, place) && (r.state === 'sent' || r.state === 'enrolled'))
  }

  /**
   * Settle a key by what the community's list says: bound there (`enrolled`), or not (`gone`: ended, then deleted).
   * Only while its record is still as `seen` was before the list was asked for. If it changed, nothing happens: the
   * list may be older than the change.
   */
  async settleAs(seen: ApproverRecord, as: 'enrolled' | 'gone'): Promise<void> {
    await oneAtATime(async () => {
      const record = (await this.store.list()).find((r) => r.did === seen.did)
      if (!record || record.state !== seen.state || record.sentAt !== seen.sentAt) return
      if (as === 'enrolled') return this.store.put(inState(record, 'enrolled'))
      await this.store.put({ ...inState(record, 'ended'), endedBy: 'revoked' })
      await this.delete(record.did)
    })
  }

  /** Said before the enrolment is signed, and when: from here the community may have bound it. */
  markSent = (did: string, at: number = Date.now()) => this.move(did, ['made', 'sent'], 'sent', at)

  /** Said when the community has answered that it is bound. */
  markEnrolled = (did: string) => this.move(did, ['sent'], 'enrolled')

  /** Every one is tried; the first failure is thrown after. */
  private async each<T>(all: T[], act: (one: T) => Promise<void>): Promise<void> {
    const failures: unknown[] = []
    for (const one of all) await act(one).catch((error) => failures.push(error))
    if (failures.length) throw failures[0]
  }

  /** Never used again, from now. The key stays until {@link remove}. The first reason is kept. */
  private endWhere(match: (record: ApproverRecord) => boolean, why: ApproverEnd): Promise<void> {
    return oneAtATime(async () => {
      const ending = (await this.store.list()).filter((record) => match(record) && record.state !== 'ended')
      await this.each(ending, (record) => this.store.put({ ...record, state: 'ended', endedBy: why }))
    })
  }
  end = (did: string, why: ApproverEnd) => this.endWhere((r) => r.did === did, why)
  endForAgent = (vtaDid: string) => this.endWhere((r) => r.vtaDid === vtaDid, 'agentGone')
  endForCommunity = (communityDid: string) => this.endWhere((r) => r.communityDid === communityDid, 'left')

  /** Give up a key that was never sent, so the community cannot have bound it. */
  async abandon(did: string): Promise<void> {
    await oneAtATime(async () => {
      if ((await this.find(did)).state !== 'made') throw new ApproverKeyError('notUsable')
      await this.delete(did)
    })
  }

  /**
   * Delete an ended key for good: no community takes a key again. The caller says what it has confirmed, and it must
   * be what the key's end asks for.
   */
  async remove(did: string, confirmed: RemovalConfirmed): Promise<void> {
    await oneAtATime(async () => {
      const { state, endedBy } = await this.find(did)
      if (state !== 'ended' || !endedBy || CONFIRMED[endedBy] !== confirmed) throw new ApproverKeyError('notUsable')
      await this.delete(did)
    })
  }

  /** Every key, for a wallet being reset. Called while its records can still be found. */
  async removeAll(): Promise<void> {
    await oneAtATime(async () => this.each(await this.store.dids(), (did) => this.delete(did)))
  }

  /** The secret first: a record left behind says there is one still to delete. */
  private async delete(did: string): Promise<void> {
    const gone = await Keychain.resetGenericPassword({ service: serviceOf(did) }).catch(() => false)
    if (!gone) throw new ApproverKeyError('unavailable')
    await this.store.remove(did) // tier-exempt(deletes stored records): approver code is never built on a phone: switch off, and no app caller
  }
}
