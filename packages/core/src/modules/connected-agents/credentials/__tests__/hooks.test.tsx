/**
 * Step 7.23's hooks (the brief's K23-e, "The seam"). Each answers empty with the P1 switch off (control: on). The
 * vault credentials here are the lab's cases (K23-0): a `did:key` subject, which `present` gives, and a persona
 * subject, which it refuses (VTI-45).
 */
import { renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'

import type { CardVaultState } from '../../../trust-tasks/module/vtiCardVault'
import { setAgentConnectEnabled } from '../../agentConnectFlag'
import { setAgentRoomsEnabled } from '../../agentRoomsFlag'
import { ConnectedAgentsProvider, type ConnectedAgentsServices } from '../../ConnectedAgentsProvider'
import { agentRecord, FIXTURE_MEMORIES, FIXTURE_NOW } from '../../testing/fixtures'
import { envelopeText, markRevoked, type CredentialEnvelope } from '../envelope'
import { valueDigest, type GivenCredential } from '../givenStore'
import {
  fieldsOf,
  givabilityOf,
  isGivableSubject,
  useCredentialFields,
  useGivableCredential,
  useGivableCredentials,
  useGiveCredential,
  useGiveTargets,
  useMemoryCredentials,
  type CredentialPorts,
} from '../hooks'

jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))

const ISSUER = 'did:webvh:issuer.example:community'
const MEMORY = 'keyring-memory-educat1on'
const KEPT: CardVaultState = { state: 'kept', at: '2026-11-20T00:00:00Z' }
const NOT_KEPT: CardVaultState = { state: 'notYetKept' }

const credentialWith = (subject: string, extra: Record<string, unknown> = {}) => ({
  type: ['VerifiableCredential', 'MembershipCredential'],
  issuer: ISSUER,
  credentialSubject: { id: subject, givenName: 'Ada', memberOf: 'Example Community' },
  proof: { type: 'DataIntegrityProof', cryptosuite: 'eddsa-jcs-2022' },
  ...extra,
})

const LOCAL = [
  { id: 'urn:uuid:did-key-held', credential: credentialWith('did:key:z6MkSubjectTheVtaHolds') },
  { id: 'urn:uuid:persona-card', credential: credentialWith('did:webvh:persona.example:ada') },
  { id: 'urn:uuid:not-in-vault', credential: credentialWith('did:key:z6MkOnPhoneOnly') },
  {
    id: 'urn:uuid:other-suite',
    credential: credentialWith('did:key:z6MkOther', { proof: { cryptosuite: 'ecdsa-rdfc-2019' } }),
  },
  {
    id: 'urn:uuid:expired',
    credential: credentialWith('did:key:z6MkExpired', { validUntil: new Date(FIXTURE_NOW - 1000).toISOString() }),
  },
]
const VAULT: Record<string, CardVaultState> = {
  'urn:uuid:did-key-held': KEPT,
  'urn:uuid:persona-card': KEPT,
  'urn:uuid:other-suite': KEPT,
  'urn:uuid:expired': KEPT,
}

const live = (credentialId: string, name: string): CredentialEnvelope => ({
  type: 'keyring/credential-copy',
  version: 1,
  credentialId,
  name,
  format: 'eddsa-jcs-2022',
  issuer: ISSUER,
  claims: { givenName: 'Ada' },
  audience: 'did:key:z6MkNotesHelperFixture',
  givenAt: '2026-11-20T00:00:00.000Z',
  givenFor: 'For travel',
})

function fakes(over: Partial<CredentialPorts> = {}) {
  const items = new Map<string, string>()
  const given: GivenCredential[] = []
  const add = (
    credentialId: string,
    name: string,
    givenAt: string,
    value: string,
    record: Partial<GivenCredential> = {}
  ) => {
    const key = `credential/${encodeURIComponent(credentialId)}`
    items.set(key, value)
    given.push({
      agentId: 'did:key:z6MkNotesHelperFixture',
      memoryId: MEMORY,
      key,
      credentialId,
      name,
      givenAt,
      digest: valueDigest(envelopeText(live(credentialId, name))),
      ...record,
    })
  }
  const ports: CredentialPorts = {
    give: jest.fn(async () => ({ result: 'given' as const, key: 'credential/x', storedAs: 'presentation' as const })),
    vaultState: (id) => VAULT[id] ?? NOT_KEPT,
    localCredentials: jest.fn(async () => LOCAL),
    readVaultCredential: jest.fn(async (id: string) => ({
      format: 'ldp_vc',
      credential: LOCAL.find((c) => c.id === id)?.credential,
    })),
    given: async () => given,
    readItem: jest.fn(async (_memoryId: string, key: string) => {
      const value = items.get(key)
      return value === undefined ? undefined : { value, version: 1 }
    }),
    ...over,
  }
  const services = {
    clock: () => FIXTURE_NOW,
    listConnections: async () => [
      agentRecord(),
      agentRecord({ id: 'did:key:z6MkNoMemory', name: 'No memory', memoryContexts: [], contexts: [] }),
      agentRecord({ id: 'did:key:z6MkOnlyItsOwn', name: 'Own context', memoryContexts: ['keyring-agent-abcdefghij'] }),
      agentRecord({ id: 'did:key:z6MkExpiredAgent', name: 'Expired one', state: 'expired' }),
      agentRecord({ id: 'did:key:z6MkRevokedAgent', name: 'Revoked one', state: 'revoked' }),
    ],
    memoryNames: async () => FIXTURE_MEMORIES,
    countMemory: async () => ({ ok: true, count: 7, complete: true }),
    credentials: ports,
  } as unknown as ConnectedAgentsServices
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <ConnectedAgentsProvider services={services}>{children}</ConnectedAgentsProvider>
  )
  return { ports, services, wrapper, add }
}

const switchOn = () => {
  setAgentConnectEnabled(true)
  setAgentRoomsEnabled(true)
}
afterEach(() => {
  setAgentRoomsEnabled(false)
  setAgentConnectEnabled(false)
})

describe('useGivableCredential (frame 41), ruling 1 narrowed by K23-0', () => {
  // control: for the persona subject and the not-in-vault cases below, and for each hook's switch-off case
  it('a vault credential with a did:key subject is givable', async () => {
    switchOn()
    const { wrapper } = fakes()
    const { result } = renderHook(() => useGivableCredential('urn:uuid:did-key-held'), { wrapper })
    await waitFor(() => expect(result.current).toEqual({ givable: true }))
  })

  it("a vault credential with a persona subject is not givable, reason 'subject' (VTI-45)", async () => {
    switchOn()
    const { wrapper } = fakes()
    const { result } = renderHook(() => useGivableCredential('urn:uuid:persona-card'), { wrapper })
    await waitFor(() => expect(result.current).toEqual({ givable: false, reason: 'subject' }))
  })

  it("a credential not in the vault is 'notInVault'; another suite 'format'; one past its validity 'notPresentable'", async () => {
    switchOn()
    const { wrapper } = fakes()
    for (const [id, reason] of [
      ['urn:uuid:not-in-vault', 'notInVault'],
      ['urn:uuid:not-on-phone', 'notInVault'],
      ['urn:uuid:other-suite', 'format'],
      ['urn:uuid:expired', 'notPresentable'],
    ] as const) {
      const { result } = renderHook(() => useGivableCredential(id), { wrapper })
      await waitFor(() => expect(result.current).toEqual({ givable: false, reason }))
    }
  })

  it("answers with no network call: the cached vault state and the phone's own copy only", async () => {
    switchOn()
    const { wrapper, ports } = fakes()
    const { result } = renderHook(() => useGivableCredential('urn:uuid:did-key-held'), { wrapper })
    await waitFor(() => expect(result.current.givable).toBe(true))
    expect(ports.readVaultCredential).not.toHaveBeenCalled()
    expect(ports.readItem).not.toHaveBeenCalled()
    expect(ports.give).not.toHaveBeenCalled()
    expect(ports.localCredentials).toHaveBeenCalled()
  })

  it("whether the VTA holds the did:key is not known here: the rule is 'a did:key subject', and present's notFound covers the rest", () => {
    expect(isGivableSubject('did:key:z6MkAnyKey')).toBe(true)
    expect(isGivableSubject('did:webvh:persona.example:ada')).toBe(false)
    expect(isGivableSubject(undefined)).toBe(false)
    expect(givabilityOf(KEPT, { credential: credentialWith('did:key:z6MkNotHeldByTheVta') }, FIXTURE_NOW).givable).toBe(
      true
    )
  })

  it('an SD-JWT-VC copy with a did:key subject is givable by its format', () => {
    const b64 = (s: string) => Buffer.from(s).toString('base64url')
    const sdJwt = (sub: string) =>
      `${b64('{"alg":"EdDSA"}')}.${b64(JSON.stringify({ iss: ISSUER, vct: 'Pass', sub, _sd: [] }))}.c2ln~`
    expect(
      givabilityOf(KEPT, { credential: sdJwt('did:key:z6MkPassHolder'), format: 'dc+sd-jwt' }, FIXTURE_NOW)
    ).toMatchObject({
      givable: true,
    })
    // control: the same copy with a persona subject is 'subject'; and with no format it cannot be read
    expect(
      givabilityOf(KEPT, { credential: sdJwt('did:webvh:persona.example:ada'), format: 'dc+sd-jwt' }, FIXTURE_NOW)
    ).toEqual({
      givable: false,
      reason: 'subject',
    })
    expect(givabilityOf(KEPT, { credential: sdJwt('did:key:z6MkPassHolder') }, FIXTURE_NOW)).toEqual({
      givable: false,
      reason: 'format',
    })
  })

  it('answers again when a credential is filed in the vault while the screen shows', async () => {
    switchOn()
    const listeners = new Set<() => void>()
    const vault: Record<string, CardVaultState> = {}
    const { wrapper } = fakes({
      vaultState: (id) => vault[id] ?? NOT_KEPT,
      subscribe: (onChange) => {
        listeners.add(onChange)
        return () => listeners.delete(onChange)
      },
    })
    const { result } = renderHook(() => useGivableCredential('urn:uuid:did-key-held'), { wrapper })
    await waitFor(() => expect(result.current).toEqual({ givable: false, reason: 'notInVault' }))
    vault['urn:uuid:did-key-held'] = KEPT
    listeners.forEach((l) => l())
    await waitFor(() => expect(result.current).toEqual({ givable: true }))
  })

  it('with the switch off it is not givable and reads nothing', async () => {
    setAgentConnectEnabled(true)
    const { wrapper, ports } = fakes()
    const { result } = renderHook(() => useGivableCredential('urn:uuid:did-key-held'), { wrapper })
    await waitFor(() => expect(result.current).toEqual({ givable: false }))
    expect(ports.localCredentials).not.toHaveBeenCalled()
  })
})

describe('useGiveTargets (frame 42)', () => {
  it('only active agents; one with no memory it can be given to is drawn and not pickable', async () => {
    switchOn()
    const { wrapper } = fakes()
    const { result } = renderHook(() => useGiveTargets(), { wrapper })
    await waitFor(() => expect(result.current.agents).toHaveLength(3))
    const byName = Object.fromEntries(result.current.agents.map((a) => [a.name, a]))
    expect(byName['Expired one']).toBeUndefined()
    expect(byName['Revoked one']).toBeUndefined()
    expect(byName['No memory']).toMatchObject({ pickable: false, memories: [] })
    // Its own keyring-agent- placeholder is never a memory a credential is given to.
    expect(byName['Own context']).toMatchObject({ pickable: false, memories: [] })
  })

  // control: the agent with memories, beside the one with none
  it('control: an agent with a memory is pickable, its memories by name', async () => {
    switchOn()
    const { wrapper } = fakes()
    const { result } = renderHook(() => useGiveTargets(), { wrapper })
    await waitFor(() => expect(result.current.agents).toHaveLength(3))
    expect(result.current.agents.find((a) => a.name === 'Notes helper')).toEqual({
      id: 'did:key:z6MkNotesHelperFixture',
      name: 'Notes helper',
      memories: [
        { id: 'keyring-memory-educat1on', name: FIXTURE_MEMORIES['keyring-memory-educat1on'] },
        { id: 'keyring-memory-hea1thcar', name: FIXTURE_MEMORIES['keyring-memory-hea1thcar'] },
      ],
      pickable: true,
    })
  })

  it('with the switch off it is empty', async () => {
    setAgentConnectEnabled(true)
    const { wrapper } = fakes()
    const { result } = renderHook(() => useGiveTargets(), { wrapper })
    await waitFor(() => expect(result.current.agents).toEqual([]))
  })
})

describe('useGivableCredentials (frame 43)', () => {
  it('lists only what useGivableCredential would allow', async () => {
    switchOn()
    const { wrapper } = fakes()
    const { result } = renderHook(() => useGivableCredentials(), { wrapper })
    await waitFor(() =>
      expect(result.current).toEqual([{ id: 'urn:uuid:did-key-held', name: 'MembershipCredential', issuer: ISSUER }])
    )
  })

  it('with the switch off it is empty', async () => {
    setAgentConnectEnabled(true)
    const { wrapper } = fakes()
    const { result } = renderHook(() => useGivableCredentials(), { wrapper })
    await waitFor(() => expect(result.current).toEqual([]))
  })
})

describe('useCredentialFields (frame 44)', () => {
  it("a Data Integrity credential's claims are all fixed (ruling 2), with the issuer apart", async () => {
    switchOn()
    const { wrapper } = fakes()
    const { result } = renderHook(() => useCredentialFields('urn:uuid:did-key-held'), { wrapper })
    await waitFor(() =>
      expect(result.current).toEqual({
        fields: [
          { claim: 'givenName', label: 'givenName', value: 'Ada', fixed: true },
          { claim: 'memberOf', label: 'memberOf', value: 'Example Community', fixed: true },
        ],
        issuer: ISSUER,
      })
    )
  })

  // control: a credential that can disclose less, beside the Data Integrity one that cannot
  it("control: an SD-JWT-VC's disclosures can be left out; what its JWT carries is fixed", async () => {
    switchOn()
    const b64 = (s: string) => Buffer.from(s).toString('base64url')
    const jwt = `${b64('{"alg":"EdDSA"}')}.${b64(JSON.stringify({ iss: ISSUER, vct: 'Pass', level: 'gold', _sd: [] }))}.c2ln`
    const compact = `${jwt}~${b64(JSON.stringify(['s', 'givenName', 'Ada']))}~`
    const { wrapper } = fakes({ readVaultCredential: async () => ({ format: 'dc+sd-jwt', credential: compact }) })
    const { result } = renderHook(() => useCredentialFields('urn:uuid:pass'), { wrapper })
    await waitFor(() =>
      expect(result.current.fields).toEqual([
        { claim: 'level', label: 'level', value: 'gold', fixed: true },
        { claim: 'givenName', label: 'givenName', value: 'Ada', fixed: false },
      ])
    )
  })

  // The app's global Buffer is the `buffer` package, with no 'base64url' (as sharedConnectCeremony.test.ts holds).
  it("reads an SD-JWT-VC's rows without the app's Buffer, which has no base64url", () => {
    const b64 = (s: string) => Buffer.from(s).toString('base64url')
    const jwt = `${b64('{"alg":"EdDSA"}')}.${b64(JSON.stringify({ iss: ISSUER, vct: 'Pass', level: 'gold', _sd: [] }))}.c2ln`
    const compact = `${jwt}~${b64(JSON.stringify(['s', 'givenName', 'Ada']))}~`
    const answer = { format: 'dc+sd-jwt', credentialBase64: Buffer.from(compact).toString('base64') }
    const nodeBuffer = global.Buffer
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const AppBuffer = require('buffer/').Buffer as typeof Buffer
    expect(() => AppBuffer.from([1]).toString('base64url' as BufferEncoding)).toThrow('Unknown encoding')
    global.Buffer = AppBuffer
    try {
      expect(fieldsOf(answer).fields).toEqual([
        { claim: 'level', label: 'level', value: 'gold', fixed: true },
        { claim: 'givenName', label: 'givenName', value: 'Ada', fixed: false },
      ])
    } finally {
      global.Buffer = nodeBuffer
    }
  })

  it('with the switch off it is empty, and the vault is not read', async () => {
    setAgentConnectEnabled(true)
    const { wrapper, ports } = fakes()
    const { result } = renderHook(() => useCredentialFields('urn:uuid:did-key-held'), { wrapper })
    await waitFor(() => expect(result.current).toEqual({ fields: [] }))
    expect(ports.readVaultCredential).not.toHaveBeenCalled()
  })
})

describe('useGiveCredential', () => {
  const input = {
    credentialId: 'urn:uuid:did-key-held',
    agentId: 'did:key:z6MkNotesHelperFixture',
    memoryId: MEMORY,
    claims: ['givenName', 'memberOf'],
    purpose: 'For travel',
  }

  it('gives through the ports', async () => {
    switchOn()
    const { wrapper, ports } = fakes()
    const { result } = renderHook(() => useGiveCredential(), { wrapper })
    await expect(result.current.give(input)).resolves.toMatchObject({ result: 'given' })
    expect(ports.give).toHaveBeenCalledWith(input)
  })

  // control: the same give with the switch off
  it('control: with the switch off it sends nothing and throws', async () => {
    setAgentConnectEnabled(true)
    const { wrapper, ports } = fakes()
    const { result } = renderHook(() => useGiveCredential(), { wrapper })
    await expect(result.current.give(input)).rejects.toThrow(/off/)
    expect(ports.give).not.toHaveBeenCalled()
  })
})

describe('useMemoryCredentials (frame 46)', () => {
  it('newest first, each by state, and a count of the other items; no claim value', async () => {
    switchOn()
    const { wrapper, add, ports } = fakes()
    const a = live('urn:uuid:a', 'Older')
    add('urn:uuid:a', 'Older', '2026-11-10T00:00:00.000Z', envelopeText(a))
    add(
      'urn:uuid:b',
      'Revoked one',
      '2026-11-12T00:00:00.000Z',
      envelopeText(markRevoked(live('urn:uuid:b', 'Revoked one'), '2026-11-20T00:00:00.000Z', 'revoked')),
      {
        removed: { at: '2026-11-20T00:00:00.000Z', reason: 'revoked' },
      }
    )
    add('urn:uuid:c', 'Edited', '2026-11-14T00:00:00.000Z', 'the agent rewrote this')
    add('urn:uuid:d', 'Newest', '2026-11-16T00:00:00.000Z', envelopeText(live('urn:uuid:d', 'Newest')), {
      validUntil: new Date(FIXTURE_NOW - 1000).toISOString(),
    })
    const { result } = renderHook(() => useMemoryCredentials(MEMORY), { wrapper })
    await waitFor(() => expect(result.current.items).toHaveLength(4))
    expect(result.current.items.map((i) => [i.name, i.state])).toEqual([
      ['Newest', 'expired'],
      ['Edited', 'changed'],
      ['Revoked one', 'revoked'],
      ['Older', 'valid'],
    ])
    expect(result.current.otherCount).toBe(3)
    expect(JSON.stringify(result.current)).not.toContain('Ada')
    // Each item read once, when it opened.
    expect(ports.readItem).toHaveBeenCalledTimes(4)
  })

  it('with the switch off it is empty and reads nothing', async () => {
    setAgentConnectEnabled(true)
    const { wrapper, add, ports } = fakes()
    add('urn:uuid:a', 'Older', '2026-11-10T00:00:00.000Z', envelopeText(live('urn:uuid:a', 'Older')))
    const { result } = renderHook(() => useMemoryCredentials(MEMORY), { wrapper })
    await waitFor(() => expect(result.current).toEqual({ items: [] }))
    expect(ports.readItem).not.toHaveBeenCalled()
  })
})
