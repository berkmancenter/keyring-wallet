/**
 * The VDC re-issue policy (docs/plans/agent-connect-plan.md §3.4): a grant with 48 hours or less left is replaced, for
 * an `active` connection whose entry one read (`entryRead.ts`) proved listed, when the new grant would end later than
 * the one held, or the held one has lapsed, or its scope moved.
 *
 * **Only when it would last longer (run 2 on 283).** A temporary agent's grant ends at its entry's expiry, at most 4
 * hours away, so it is always within 48 hours, and a new grant would end at the same instant. It was re-issued at every
 * reconcile all the same: each time a new grant (a new `validFrom`, so a new digest), a VTA signature, and a send. The
 * agent's acceptance of the grant it had then named one already replaced and was refused (`accepts-other-grant`), and
 * the pair never settled. A temporary grant is now re-issued only once Extend or Keep it connected moves its end.
 *
 * When to ask (app start, opening the agent list or the details, Extend) is the services' (backlog fb-5). This module
 * decides which records are due, builds, signs and stores their new grant, and reports what it did as ids.
 *
 * @module connected-agents/vdcReissue
 */

import { keyConfirmed } from './chat/introduce'
import { personaSigningKeyId, type SigningKeyIdOf } from './driver'
import { entryLive, type EntryRead } from './entryRead'
import { statusOf } from './status'
import type { AgentConnection } from './types'
import {
  buildVdcGrant,
  grantScopeOf,
  issueVdc,
  shouldReissueVdc,
  vdcScopeOf,
  vtaVdcSigner,
  type VdcSignPort,
} from './vdc'

/**
 * Whether a stored grant names a scope other than `wanted`, whatever the order. A grant naming none is left to the
 * time rule: it is not this repair's to judge.
 */
const scopeDiffers = (held: readonly string[] | undefined, wanted: readonly string[]) =>
  held !== undefined && (held.length !== wanted.length || wanted.some((s) => !held.includes(s)))

export type VdcReissuePorts = {
  clock: () => number
  /** `keys/sign-document/0.1` on the owner's VTA. */
  vdcSign: VdcSignPort
  /** The persona's signing key id; `personaSigningKeyId` when absent. */
  signingKeyIdOf?: SigningKeyIdOf
  connections: {
    update(id: string, change: (r: AgentConnection) => AgentConnection): Promise<AgentConnection | undefined>
  }
}

export type VdcReissueResult = { reissued: string[]; failed: string[] }

/** The grant's `validUntil`, when the record holds a grant that names one as a string. */
function grantValidUntil(record: AgentConnection): string | undefined {
  const until = record.vdcGrant?.validUntil
  return typeof until === 'string' ? until : undefined
}

/** Whether one read proved the entry listed AND live at `now` (`entryLive`): presence alone is not enough. */
const liveRead = (read: EntryRead | undefined, now: number): boolean =>
  read?.kind === 'listed' && entryLive(read.entry, now)

/**
 * Re-issue every due grant, one record at a time. A record is due when `shouldReissueVdc` says so for its state, its
 * read (only `listed` confirms the entry present) and its grant's `validUntil`.
 *
 * Skipped, not failed: a record with no grant or no `validUntil` string, and a temporary record whose status is
 * `expired` (its entry has ended, so no grant can be built for it). A throw while building, signing or storing puts the
 * id in `failed` and the next record still runs. The new grant is written only onto a record that is still `active`
 * when it is stored; a record that left `active` meanwhile (or is gone) is in neither list.
 */
export async function reissueDueGrants(
  ports: VdcReissuePorts,
  records: readonly AgentConnection[],
  reads: ReadonlyMap<string, EntryRead>
): Promise<VdcReissueResult> {
  const result: VdcReissueResult = { reissued: [], failed: [] }
  for (const record of records) {
    const now = ports.clock()
    const validUntil = grantValidUntil(record)
    if (validUntil === undefined) continue
    if (record.grantType === 'temporary' && statusOf(record, now) === 'expired') continue
    // Listed is not live (`entryLive`): an entry whose own expiry has passed is no entry to grant for.
    const entryConfirmedPresent = liveRead(reads.get(record.id), now)
    const due = shouldReissueVdc({ state: record.state, entryConfirmedPresent, grantValidUntil: validUntil, now })
    // A grant whose scope is not the record's (a room added whose new grant could not be issued, fb-P1c's `vdc`) is
    // re-issued too: this is that failure's repair, and its caller is the services' reconcile.
    const scopeMoved =
      record.state === 'active' &&
      entryConfirmedPresent &&
      scopeDiffers(grantScopeOf(record.vdcGrant), vdcScopeOf(record))
    if (!due && !scopeMoved) continue
    // A grant names the agent's key: none is issued for a key its pairing did not confirm. It waits for the key to be
    // confirmed again, and is re-issued then.
    if (!keyConfirmed(record)) continue
    try {
      const unsigned = buildVdcGrant({
        personaDid: record.ownerPersonaDid,
        agentDid: record.agentDid,
        scope: vdcScopeOf(record),
        now,
        // A persistent agent's entry has no expiry, so its grant runs the full 7 days.
        ...(record.grantType === 'temporary' && record.expiresAt ? { entryExpiresAt: record.expiresAt } : {}),
      })
      // Due by time alone, a grant is replaced only by one that ends later, or when it has lapsed (or names no end
      // that can be read). Otherwise the new grant would say what the held one says, and only replace what the agent
      // has accepted.
      const heldUntil = Date.parse(validUntil)
      const lapsed = Number.isNaN(heldUntil) || heldUntil <= now
      const longer = Date.parse(unsigned.validUntil) > heldUntil
      if (!scopeMoved && !lapsed && !longer) continue
      const keyId = await (ports.signingKeyIdOf ?? personaSigningKeyId)(record.ownerPersonaDid)
      const grant = (await issueVdc(unsigned, vtaVdcSigner(ports.vdcSign, keyId))) as unknown as Record<string, unknown>
      const written = await ports.connections.update(record.id, (r) =>
        r.state === 'active' ? { ...r, vdcGrant: grant } : r
      )
      if (written?.vdcGrant === grant) result.reissued.push(record.id)
    } catch {
      result.failed.push(record.id)
    }
  }
  return result
}
