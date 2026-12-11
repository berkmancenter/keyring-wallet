/**
 * What this phone knows of its approver keys: one record for each key, with no secret in it.
 *
 * A key moves one way, and a community never takes a key again once it is revoked, so nothing here replaces or
 * removes one by itself:
 *
 *   made → sent → enrolled → ended → (removed)
 *
 * `sent` is a key the community may have bound: its answer has not come. `ended` is never used again.
 *
 * @module trust-tasks/vtcApprover/approverRecords
 */
import type { Agent } from '@credo-ts/core'

export type ApproverState = 'made' | 'sent' | 'enrolled' | 'ended'

/** Why a key is no longer used. */
export type ApproverEnd =
  /** The phone can no longer read it: the Face ID or fingerprints changed. */
  | 'lost'
  /** The community no longer has it. */
  | 'revoked'
  /** The agent that signs as the identity is being unlinked, or no longer accepts this phone. */
  | 'agentGone'
  /** The person left the community. */
  | 'left'

export type ApproverRecord = {
  /** The approver's `did:key`. */
  did: string
  communityDid: string
  identityDid: string
  /** The agent that holds the identity. */
  vtaDid: string
  state: ApproverState
  /** When it was last marked sent, in milliseconds. Only while it is `sent`. */
  sentAt?: number
  endedBy?: ApproverEnd
}

export interface ApproverRecordStore {
  list(): Promise<ApproverRecord[]>
  /** Every key named here, those whose record cannot be read too. */
  dids(): Promise<string[]>
  put(record: ApproverRecord): Promise<void>
  remove(did: string): Promise<void>
}

const STATES: readonly string[] = ['made', 'sent', 'enrolled', 'ended']

/** Read as a record only when it is one. */
function isRecord(content: unknown): content is ApproverRecord {
  const record = content as Partial<ApproverRecord> | undefined
  return (
    !!record &&
    [record.did, record.communityDid, record.identityDid, record.vtaDid].every((v) => typeof v === 'string' && v) &&
    STATES.includes(record.state as string)
  )
}

const RECORD_TYPE = 'keyring/vtc-approver'

/** In the wallet's encrypted store, so they go with the wallet. */
export class GenericRecordsApproverStore implements ApproverRecordStore {
  constructor(private readonly agent: Agent) {}

  async list(): Promise<ApproverRecord[]> {
    const found = await this.agent.genericRecords.findAllByQuery({ recordType: RECORD_TYPE })
    return found.map(({ content }) => content as unknown).filter(isRecord)
  }

  async dids(): Promise<string[]> {
    const found = await this.agent.genericRecords.findAllByQuery({ recordType: RECORD_TYPE })
    return found.map((record) => record.getTag('did')).filter((did): did is string => typeof did === 'string')
  }

  async put(record: ApproverRecord): Promise<void> {
    const content = { ...record }
    const [found] = await this.agent.genericRecords.findAllByQuery({ recordType: RECORD_TYPE, did: record.did })
    if (found) {
      found.content = content
      await this.agent.genericRecords.update(found)
    } else {
      await this.agent.genericRecords.save({ content, tags: { recordType: RECORD_TYPE, did: record.did } })
    }
  }

  async remove(did: string): Promise<void> {
    for (const found of await this.agent.genericRecords.findAllByQuery({ recordType: RECORD_TYPE, did })) {
      await this.agent.genericRecords.delete(found) // tier-exempt(deletes stored records): approver code is never built on a phone: switch off, and no app caller
    }
  }
}
