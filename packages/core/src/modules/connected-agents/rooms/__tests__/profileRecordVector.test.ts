/**
 * The plugin's own profile record (`vectors/profile-record.json`, RM6; plan step 7.15, §3.16), read by Keyring's
 * {@link verifyDelegationRecord}. The vector is produced on the plugin's side (albertoleon7794/vta-agent-memory,
 * `tests/fixtures/agent-connect/profile-record.json`) from `vectors/vdc.json`'s pair, and carried here unchanged by
 * the rolling plugin pin: the record the plugin writes is the record Keyring reads.
 */
import { createHash } from 'crypto'
import { readFileSync } from 'fs'
import { join } from 'path'

import { DidKey, type Agent } from '@credo-ts/core'

import { verifyDocumentProof } from '../../../trust-tasks/documentProof'
import { type VdcProofVerifier } from '../../vdc'
import { DELEGATION_MEMBER, verifyDelegationRecord } from '../delegationRecord'

const VECTORS = join(__dirname, '..', '..', 'vectors')
const read = (name: string) => readFileSync(join(VECTORS, name))
/** `git hash-object`: what the vector's `source` names vdc.json by. */
const blob = (bytes: Buffer) =>
  createHash('sha1')
    .update(Buffer.concat([Buffer.from(`blob ${bytes.length}\0`), bytes]))
    .digest('hex')

type Case = { recordMembers: string[]; body: Record<string, unknown> }
const vector = JSON.parse(read('profile-record.json').toString('utf8')) as {
  source: { 'vdc.json': string }
  agentDid: string
  ownerPersonaDid: string
  listed: Case
  notListed: Case
}
/** Inside the pair's window (grant from 11:00, acceptance from 11:01, both until 2026-11-27T11:00Z). */
const NOW = Date.parse('2026-11-21T12:00:00Z')

const resolver = {
  dids: { resolveDidDocument: async (d: string) => DidKey.fromDid(d).didDocument },
} as unknown as Agent
const realVerify: VdcProofVerifier = (credential, controller) =>
  verifyDocumentProof(resolver, credential as never, controller, { proofPurpose: 'assertionMethod' })

const check = (c: Case, verify: VdcProofVerifier = realVerify) =>
  verifyDelegationRecord({
    profileBody: c.body,
    authorDid: vector.agentDid,
    roomListsDelegation: c.recordMembers.includes(DELEGATION_MEMBER),
    verify,
    now: NOW,
  })

describe('the plugin profile record vector (vectors/profile-record.json), read by verifyDelegationRecord', () => {
  it("is built from the vdc.json Keyring holds, and carries that file's pair", () => {
    const vdc = read('vdc.json')
    expect(vector.source['vdc.json']).toBe(blob(vdc))
    const { grant, acceptance } = JSON.parse(vdc.toString('utf8')) as Record<string, unknown>
    expect(vector.listed.body[DELEGATION_MEMBER]).toEqual({ grant, acceptance })
  })

  it("listed: the record verifies, with both proofs checked, and names the grant's issuer as the owner", async () => {
    const verify = jest.fn(realVerify)
    expect(await check(vector.listed, verify)).toEqual({ ok: true, ownerDid: vector.ownerPersonaDid })
    expect(verify.mock.calls.map(([, controller]) => controller)).toEqual([vector.ownerPersonaDid, vector.agentDid])
  })

  it('notListed: the plain name record is not read, and is the listed record without its delegation', async () => {
    const verify = jest.fn(realVerify)
    expect(await check(vector.notListed, verify)).toEqual({ ok: false, reason: 'notListed' })
    expect(verify).not.toHaveBeenCalled()
    const plain = Object.fromEntries(Object.entries(vector.listed.body).filter(([key]) => key !== DELEGATION_MEMBER))
    expect(vector.notListed.body).toEqual(plain)
  })
})
