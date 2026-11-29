/**
 * What Keyring keeps about each credential it gave (step 7.23, the brief's K23-c step 8), and the give's intent (step
 * 2), in the wallet's keyed records under `keyring/credential-given`.
 */
import type { Agent } from '@credo-ts/core'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import {
  GIVEN_RECORD_TYPE,
  GivenCredentialStore,
  givenKey,
  intentKey,
  valueDigest,
  type GivenCredential,
} from '../givenStore'

jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))

const agentWith = (genericRecords = memoryGenericRecords()) => ({ genericRecords }) as unknown as Agent

const given: GivenCredential = {
  agentId: 'did:key:z6MkAgent',
  memoryId: 'keyring-memory-educat1on',
  key: 'credential/urn%3Auuid%3Ax',
  credentialId: 'urn:uuid:x',
  name: 'Membership',
  givenAt: '2026-11-26T12:00:00.000Z',
  validUntil: '2027-11-26T12:00:00.000Z',
  digest: valueDigest('{"type":"keyring/credential-copy"}'),
}

describe('GivenCredentialStore', () => {
  it('keeps one given record per agent, memory and key, under keyring/credential-given', async () => {
    const records = memoryGenericRecords()
    const store = new GivenCredentialStore(agentWith(records))
    await store.put(given)
    await store.put({ ...given, digest: valueDigest('re-given') })
    expect(await store.list()).toEqual([{ ...given, digest: valueDigest('re-given') }])
    expect(await store.get(given.agentId, given.memoryId, given.key)).toMatchObject({ digest: valueDigest('re-given') })
    expect(records.records.map((r) => r.tags)).toEqual([
      { recordType: GIVEN_RECORD_TYPE, kind: 'given', key: givenKey(given.agentId, given.memoryId, given.key) },
    ])
  })

  it('control: another memory of the same agent is its own record', async () => {
    const store = new GivenCredentialStore(agentWith())
    await store.put(given)
    await store.put({ ...given, memoryId: 'keyring-memory-hea1thcar' })
    expect(await store.list()).toHaveLength(2)
    expect(await store.get(given.agentId, 'keyring-memory-other', given.key)).toBeUndefined()
  })

  it('keeps the intent under credential-give|<agentId>|<memoryId>|<credentialId>, and removes it', async () => {
    const records = memoryGenericRecords()
    const store = new GivenCredentialStore(agentWith(records))
    const input = {
      credentialId: 'urn:uuid:x',
      agentId: 'did:key:z6MkAgent',
      memoryId: 'keyring-memory-educat1on',
      claims: ['givenName'],
      purpose: 'For travel',
    }
    expect(intentKey(input)).toBe('credential-give|did:key:z6MkAgent|keyring-memory-educat1on|urn:uuid:x')
    await store.putIntent({ input, startedAt: '2026-11-26T12:00:00.000Z' })
    expect(await store.getIntent(input)).toEqual({ input, startedAt: '2026-11-26T12:00:00.000Z' })
    expect(await store.listIntents()).toHaveLength(1)
    expect(records.records[0].tags).toEqual({
      recordType: GIVEN_RECORD_TYPE,
      kind: 'give-intent',
      key: intentKey(input),
    })
    await store.deleteIntent(input)
    expect(await store.getIntent(input)).toBeUndefined()
    // control: the given records are a different kind, untouched by the intent's removal
    await store.put(given)
    await store.deleteIntent(input)
    expect(await store.list()).toHaveLength(1)
  })

  it('the digest is the SHA-256 of the UTF-8 bytes, hex', () => {
    expect(valueDigest('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    // control: a multi-byte value is hashed as its bytes
    expect(valueDigest('é')).not.toBe(valueDigest('e'))
  })
})
