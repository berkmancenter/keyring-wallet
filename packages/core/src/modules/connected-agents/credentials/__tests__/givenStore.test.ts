/**
 * What Keyring keeps about each credential it gave (step 7.23, the brief's K23-c step 8), under
 * `keyring/credential-given`, and the give's intent (step 2), under `keyring/credential-give`, both in the wallet's
 * keyed records. Each case has its control.
 */
import type { Agent } from '@credo-ts/core'

import { memoryGenericRecords } from '../../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import {
  GIVE_INTENT_RECORD_TYPE,
  GIVEN_RECORD_TYPE,
  type GiveIntent,
  giveIntentKey,
  type GivenCredential,
  givenKey,
  KeyedGiveIntentStore,
  KeyedGivenStore,
  valueDigest,
} from '../givenStore'

jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))

const agentWith = (genericRecords = memoryGenericRecords()) => ({ genericRecords }) as unknown as Agent

const AGENT_ID = 'did:key:z6MkAgent'
const EDUCATION = 'keyring-memory-educat1on'
const CREDENTIAL = 'urn:uuid:x'

const given: GivenCredential = {
  agentId: AGENT_ID,
  memoryId: EDUCATION,
  key: 'credential/urn%3Auuid%3Ax',
  credentialId: CREDENTIAL,
  name: 'Membership',
  givenAt: '2026-11-26T12:00:00.000Z',
  validUntil: '2027-11-26T12:00:00.000Z',
  digest: valueDigest('{"type":"keyring/credential-copy"}'),
  format: 'eddsa-jcs-2022',
  issuer: 'did:webvh:QmIssuer:issuer.example',
  givenFor: 'For travel',
  audience: AGENT_ID,
}

const intent: GiveIntent = {
  agentId: AGENT_ID,
  memoryId: EDUCATION,
  credentialId: CREDENTIAL,
  claims: ['givenName'],
  purpose: 'For travel',
  at: '2026-11-26T12:00:00.000Z',
}

describe('KeyedGivenStore', () => {
  it('keeps one given record per agent, memory and credential, under keyring/credential-given', async () => {
    const records = memoryGenericRecords()
    const store = new KeyedGivenStore(agentWith(records))
    await store.put(given)
    await store.put({ ...given, digest: valueDigest('re-given') })
    expect(await store.list()).toEqual([{ ...given, digest: valueDigest('re-given') }])
    expect(await store.get(AGENT_ID, EDUCATION, CREDENTIAL)).toMatchObject({ digest: valueDigest('re-given') })
    expect(givenKey(AGENT_ID, EDUCATION, CREDENTIAL)).toBe('did:key:z6MkAgent|keyring-memory-educat1on|urn:uuid:x')
    expect(records.records.map((r) => r.tags)).toEqual([
      { recordType: GIVEN_RECORD_TYPE, kind: 'given', key: givenKey(AGENT_ID, EDUCATION, CREDENTIAL) },
    ])
  })

  it('control: another memory of the same agent is its own record', async () => {
    const store = new KeyedGivenStore(agentWith())
    await store.put(given)
    await store.put({ ...given, memoryId: 'keyring-memory-hea1thcar' })
    expect(await store.list()).toHaveLength(2)
    expect(await store.get(AGENT_ID, 'keyring-memory-other', CREDENTIAL)).toBeUndefined()
  })
})

describe('KeyedGiveIntentStore', () => {
  it('keeps the intent under credential-give|<agentId>|<memoryId>|<credentialId>, and removes it', async () => {
    const records = memoryGenericRecords()
    const store = new KeyedGiveIntentStore(agentWith(records))
    expect(giveIntentKey(AGENT_ID, EDUCATION, CREDENTIAL)).toBe(
      'credential-give|did:key:z6MkAgent|keyring-memory-educat1on|urn:uuid:x'
    )
    await store.put(intent)
    expect(await store.get(AGENT_ID, EDUCATION, CREDENTIAL)).toEqual(intent)
    expect(await store.list()).toHaveLength(1)
    expect(records.records[0].tags).toEqual({
      recordType: GIVE_INTENT_RECORD_TYPE,
      kind: 'intent',
      key: giveIntentKey(AGENT_ID, EDUCATION, CREDENTIAL),
    })
    await store.remove(AGENT_ID, EDUCATION, CREDENTIAL)
    expect(await store.get(AGENT_ID, EDUCATION, CREDENTIAL)).toBeUndefined()
    // control: removing an absent intent is a no-op
    await expect(store.remove(AGENT_ID, EDUCATION, CREDENTIAL)).resolves.toBeUndefined()
  })

  it('control: the given records are a different record type, untouched by the intent removal', async () => {
    const records = memoryGenericRecords()
    const agent = agentWith(records)
    const givenStore = new KeyedGivenStore(agent)
    const intents = new KeyedGiveIntentStore(agent)
    await givenStore.put(given)
    await intents.put(intent)
    await intents.remove(AGENT_ID, EDUCATION, CREDENTIAL)
    expect(await givenStore.list()).toEqual([given])
    expect(await intents.list()).toEqual([])
  })
})

describe('valueDigest', () => {
  it('is the SHA-256 of the UTF-8 bytes, hex', () => {
    expect(valueDigest('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    // control: a multi-byte value is hashed as its UTF-8 bytes (0xc3 0xa9)
    expect(valueDigest('é')).toBe('4a99557e4033c3539de2eb65472017cad5f9557f7a0625a09f1c3f6e2ba69c4c')
    expect(valueDigest('é')).not.toBe(valueDigest('e'))
  })
})
