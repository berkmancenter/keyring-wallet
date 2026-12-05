/**
 * Step 7.23's hooks (the brief's K23-e, "The seam"). Every hook answers empty, `false` or `'none'` with the P1 switch
 * off (ruling 9's interim), and each case here has its control, the switch on. Ruling 1's narrowed rule: a vault card
 * whose subject is not a `did:key` is not givable, `subject` (control: a `did:key` subject is).
 *
 * Fakes answer as the lab measured (K23-0): the cards' subjects are a `did:key` the VTA holds, or a persona.
 */
import { act, renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'

import { resetCardVaultCache, seedCardVaultStateForTests } from '../../../trust-tasks/module/vtiCardVault'
import type { VtiHeldCredential, VtiMembership } from '../../../trust-tasks/module/VtiCommunityStore'
import { setAgentConnectEnabled } from '../../agentConnectFlag'
import { setAgentRoomsEnabled } from '../../agentRoomsFlag'
import {
  ConnectedAgentsProvider,
  type ConnectedAgentsServices,
  type CredentialsPort,
  type VaultCard,
} from '../../ConnectedAgentsProvider'
import { agentRecord, FIXTURE_MEMORIES, FIXTURE_NOW } from '../../testing/fixtures'
import type { AgentConnection } from '../../types'
import { envelopeText, markRevoked, readEnvelope } from '../envelope'
import { givableSubject, type GiveInput, type GiveOutcome } from '../give'
import { type GivenCredential, valueDigest } from '../givenStore'
import {
  credentialFieldsOf,
  givableCredential,
  memoryCredentialState,
  useCredentialFields,
  useGivableCredential,
  useGivableCredentials,
  useGiveCredential,
  useGiveTargets,
  useMemoryCredentials,
  vaultCardsOf,
} from '../hooks'

const HOUR = 60 * 60 * 1000
const EDUCATION = 'keyring-memory-educat1on'
const HEALTHCARE = 'keyring-memory-hea1thcar'
const ISSUER = 'did:web:community.example'
const DID_KEY_SUBJECT = 'did:key:z6MkHeldByTheVta'
const PERSONA_SUBJECT = 'did:webvh:QmPersona:persona.example:ada'

const b64url = (data: string) => Buffer.from(data).toString('base64url')

/** A Data Integrity card as the phone keeps it, `eddsa-jcs-2022`. */
function diCard(id: string, subject: string, overrides: Record<string, unknown> = {}): VaultCard {
  return {
    id,
    subjectDid: subject,
    credential: {
      id,
      type: ['VerifiableCredential', 'MembershipCredential'],
      issuer: ISSUER,
      validUntil: '2030-01-01T00:00:00.000Z',
      credentialSubject: { id: subject, givenName: 'Ada', memberOf: 'Kitchen table' },
      proof: { type: 'DataIntegrityProof', cryptosuite: 'eddsa-jcs-2022' },
      ...overrides,
    },
  }
}

const DID_KEY_CARD = diCard('urn:uuid:card-did-key', DID_KEY_SUBJECT)
const PERSONA_CARD = diCard('urn:uuid:card-persona', PERSONA_SUBJECT)

/** The record a give leaves (`givenStore.ts`), for an envelope `text` written under the key. */
function givenRecord(text: string, overrides: Partial<GivenCredential> = {}): GivenCredential {
  return {
    agentId: 'did:key:z6MkNotesHelperFixture',
    memoryId: EDUCATION,
    key: 'credential/urn%3Auuid%3Acard-did-key',
    credentialId: 'urn:uuid:card-did-key',
    name: 'Member',
    givenAt: new Date(FIXTURE_NOW - HOUR).toISOString(),
    validUntil: '2030-01-01T00:00:00.000Z',
    digest: valueDigest(text),
    format: 'eddsa-jcs-2022',
    issuer: ISSUER,
    givenFor: 'To book the room',
    audience: 'did:key:z6MkNotesHelperFixture',
    ...overrides,
  }
}

function liveEnvelope(credentialId = 'urn:uuid:card-did-key', name = 'Member') {
  return {
    type: 'keyring/credential-copy' as const,
    version: 1 as const,
    credentialId,
    name,
    format: 'eddsa-jcs-2022' as const,
    issuer: ISSUER,
    claims: { givenName: 'Ada', memberOf: 'Kitchen table' },
    validUntil: '2030-01-01T00:00:00.000Z',
    audience: 'did:key:z6MkNotesHelperFixture',
    givenAt: new Date(FIXTURE_NOW - HOUR).toISOString(),
    givenFor: 'To book the room',
  }
}

type Fakes = {
  records?: AgentConnection[]
  cards?: VaultCard[]
  vault?: Record<string, unknown>
  given?: GivenCredential[]
  items?: Record<string, string | Error>
  count?: number
  names?: Record<string, string>
  give?: (input: GiveInput) => Promise<GiveOutcome>
}

function fakeServices(fakes: Fakes = {}) {
  const calls = { vaultCards: 0, vaultCredential: [] as string[], memoryItem: [] as string[], give: [] as GiveInput[] }
  const credentials: CredentialsPort = {
    give: async (input) => {
      calls.give.push(input)
      return fakes.give ? fakes.give(input) : { result: 'given', key: 'credential/x', storedAs: 'presentation' }
    },
    pendingGives: async () => [],
    vaultCards: async () => {
      calls.vaultCards++
      return fakes.cards ?? []
    },
    vaultCredential: async (id) => {
      calls.vaultCredential.push(id)
      return fakes.vault?.[id]
    },
    given: async () => fakes.given ?? [],
    memoryItem: async ({ contextId, key }) => {
      calls.memoryItem.push(`${contextId}|${key}`)
      const value = fakes.items?.[`${contextId}|${key}`]
      if (value instanceof Error) throw value
      return value === undefined ? undefined : { value, version: 3 }
    },
  }
  const services = {
    clock: () => FIXTURE_NOW,
    listConnections: async () => fakes.records ?? [agentRecord()],
    memoryNames: async () => ({ ...FIXTURE_MEMORIES, ...fakes.names }),
    countMemory: async () =>
      fakes.count === undefined ? { ok: false } : { ok: true, count: fakes.count, complete: true },
    credentials,
  } as unknown as ConnectedAgentsServices
  return { services, calls }
}

const wrap =
  (services: ConnectedAgentsServices) =>
  ({ children }: { children: React.ReactNode }) => (
    <ConnectedAgentsProvider services={services}>{children}</ConnectedAgentsProvider>
  )

/** Let every pending load settle. */
const settle = () => act(async () => await new Promise((r) => setTimeout(r, 0)))

beforeEach(() => {
  resetCardVaultCache()
  setAgentConnectEnabled(true)
  setAgentRoomsEnabled(true)
})
afterEach(() => {
  setAgentRoomsEnabled(false)
  setAgentConnectEnabled(false)
})

// ---- ruling 1's rule ---------------------------------------------------------------------------------------------

describe('givableCredential (ruling 1, narrowed to what vta 0.87.2 presents)', () => {
  const kept = { state: 'kept' as const, at: '2026-11-20T00:00:00Z' }

  it('a vault card whose subject is a persona is not givable, reason subject (VTI-45)', () => {
    expect(givableCredential(PERSONA_CARD, kept, FIXTURE_NOW)).toEqual({ givable: false, reason: 'subject' })
  })

  it('control: the same card with a did:key subject is givable', () => {
    expect(givableCredential(DID_KEY_CARD, kept, FIXTURE_NOW)).toEqual({ givable: true })
  })

  it("the subject rule is the give's own (givableSubject): the row and the service agree on every subject", () => {
    for (const subject of [DID_KEY_SUBJECT, PERSONA_SUBJECT, 'did:peer:2.Ez6Lsk', '', 'urn:did:key:z6Mk']) {
      const card = diCard(`urn:uuid:card-${subject}`, subject)
      const row = givableCredential(card, kept, FIXTURE_NOW)
      expect(row.givable).toBe(givableSubject(subject))
      if (!row.givable) expect(row.reason).toBe('subject')
    }
  })

  it('a card the vault does not hold is notInVault (control: kept is givable)', () => {
    for (const vault of [{ state: 'notYetKept' as const }, { state: 'pending' as const }])
      expect(givableCredential(DID_KEY_CARD, vault, FIXTURE_NOW)).toEqual({ givable: false, reason: 'notInVault' })
    expect(givableCredential(DID_KEY_CARD, { state: 'cannotKeep', reason: 'proofSet' }, FIXTURE_NOW).reason).toBe(
      'notInVault'
    )
    expect(givableCredential(undefined, kept, FIXTURE_NOW).reason).toBe('notInVault')
    // control:
    expect(givableCredential(DID_KEY_CARD, kept, FIXTURE_NOW).givable).toBe(true)
  })

  it('a proof suite present does not serve is format (control: eddsa-jcs-2022)', () => {
    const rdfc = diCard('urn:uuid:rdfc', DID_KEY_SUBJECT, { proof: { cryptosuite: 'eddsa-rdfc-2022' } })
    expect(givableCredential(rdfc, kept, FIXTURE_NOW)).toEqual({ givable: false, reason: 'format' })
    // control:
    expect(givableCredential(DID_KEY_CARD, kept, FIXTURE_NOW).givable).toBe(true)
  })

  it('a card outside its validity is notPresentable (control: inside it)', () => {
    const expired = diCard('urn:uuid:old', DID_KEY_SUBJECT, { validUntil: '2026-01-01T00:00:00Z' })
    const future = diCard('urn:uuid:soon', DID_KEY_SUBJECT, { validFrom: '2027-01-01T00:00:00Z' })
    expect(givableCredential(expired, kept, FIXTURE_NOW)).toEqual({ givable: false, reason: 'notPresentable' })
    expect(givableCredential(future, kept, FIXTURE_NOW)).toEqual({ givable: false, reason: 'notPresentable' })
    // control:
    expect(givableCredential(DID_KEY_CARD, kept, FIXTURE_NOW).givable).toBe(true)
  })
})

// ---- useGivableCredential ----------------------------------------------------------------------------------------

describe('useGivableCredential', () => {
  const cards = [DID_KEY_CARD, PERSONA_CARD]
  const keep = (id: string) => seedCardVaultStateForTests(id, { state: 'kept', at: '2026-11-20T00:00:00Z' })

  it('switch off: false, and nothing is read', async () => {
    keep(DID_KEY_CARD.id)
    setAgentRoomsEnabled(false)
    const { services, calls } = fakeServices({ cards })
    const { result } = renderHook(() => useGivableCredential(DID_KEY_CARD.id), { wrapper: wrap(services) })
    await settle()
    expect(result.current.givable).toBe(false)
    expect(calls.vaultCards).toBe(0)
  })

  it('control: switch on, a kept did:key card is givable, with no network call', async () => {
    keep(DID_KEY_CARD.id)
    const { services, calls } = fakeServices({ cards })
    const { result } = renderHook(() => useGivableCredential(DID_KEY_CARD.id), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current).toEqual({ givable: true }))
    expect(calls.vaultCredential).toEqual([])
    expect(calls.memoryItem).toEqual([])
  })

  it('a credential not in the vault is false, notInVault (control: kept)', async () => {
    const { services } = fakeServices({ cards })
    const { result } = renderHook(() => useGivableCredential(DID_KEY_CARD.id), { wrapper: wrap(services) })
    await settle()
    expect(result.current).toEqual({ givable: false, reason: 'notInVault' })
    // control: the vault keeps it, and the hook reads the change from the cache.
    act(() => keep(DID_KEY_CARD.id))
    await waitFor(() => expect(result.current).toEqual({ givable: true }))
  })

  it('a credential the phone did not file (a Credo-held one) is notInVault', async () => {
    const { services } = fakeServices({ cards })
    const { result } = renderHook(() => useGivableCredential('urn:uuid:credo-held'), { wrapper: wrap(services) })
    await settle()
    expect(result.current).toEqual({ givable: false, reason: 'notInVault' })
  })

  it('a vault card with a persona subject is false, subject (control: a did:key subject is true)', async () => {
    keep(PERSONA_CARD.id)
    keep(DID_KEY_CARD.id)
    const { services } = fakeServices({ cards })
    const persona = renderHook(() => useGivableCredential(PERSONA_CARD.id), { wrapper: wrap(services) })
    const didKey = renderHook(() => useGivableCredential(DID_KEY_CARD.id), { wrapper: wrap(services) })
    await settle()
    expect(persona.result.current).toEqual({ givable: false, reason: 'subject' })
    // control:
    expect(didKey.result.current).toEqual({ givable: true })
  })

  it('outside a provider, false (control: inside one, true)', async () => {
    keep(DID_KEY_CARD.id)
    const outside = renderHook(() => useGivableCredential(DID_KEY_CARD.id))
    await settle()
    expect(outside.result.current.givable).toBe(false)
    const { services } = fakeServices({ cards })
    const inside = renderHook(() => useGivableCredential(DID_KEY_CARD.id), { wrapper: wrap(services) })
    await waitFor(() => expect(inside.result.current.givable).toBe(true))
  })
})

// ---- useGivableCredentials ---------------------------------------------------------------------------------------

describe('useGivableCredentials (frame 43)', () => {
  beforeEach(() => {
    for (const c of [DID_KEY_CARD, PERSONA_CARD]) seedCardVaultStateForTests(c.id, { state: 'kept', at: 'x' })
  })

  it('switch off: empty', async () => {
    setAgentRoomsEnabled(false)
    const { services } = fakeServices({ cards: [DID_KEY_CARD, PERSONA_CARD] })
    const { result } = renderHook(() => useGivableCredentials(), { wrapper: wrap(services) })
    await settle()
    expect(result.current).toEqual([])
  })

  it('control: switch on, exactly the credentials useGivableCredential allows, with name and issuer', async () => {
    const { services } = fakeServices({ cards: [DID_KEY_CARD, PERSONA_CARD] })
    const { result } = renderHook(() => useGivableCredentials(), { wrapper: wrap(services) })
    await waitFor(() =>
      expect(result.current).toEqual([{ id: DID_KEY_CARD.id, name: 'MembershipCredential', issuer: ISSUER }])
    )
  })
})

// ---- useGiveTargets ----------------------------------------------------------------------------------------------

describe('useGiveTargets (frame 42)', () => {
  const active = agentRecord()
  const noMemory = agentRecord({ id: 'did:key:z6MkEmpty', name: 'Empty', memoryContexts: [], contexts: [] })
  const pendingOnly = agentRecord({
    id: 'did:key:z6MkPending',
    name: 'Pending',
    memoryContexts: [HEALTHCARE],
    pendingContexts: [HEALTHCARE],
  })
  const expired = agentRecord({
    id: 'did:key:z6MkOld',
    name: 'Old',
    expiresAt: new Date(FIXTURE_NOW - HOUR).toISOString(),
  })
  const revoked = agentRecord({ id: 'did:key:z6MkGone', name: 'Gone', state: 'revoked' })
  const withPersona = agentRecord({
    id: 'did:key:z6MkRooms',
    name: 'Rooms',
    contexts: [EDUCATION, 'persona-context-ada'],
    memoryContexts: [EDUCATION, 'keyring-agent-abcdefghij'],
  })

  it('switch off: no agents', async () => {
    setAgentRoomsEnabled(false)
    const { services } = fakeServices({ records: [active] })
    const { result } = renderHook(() => useGiveTargets(), { wrapper: wrap(services) })
    await settle()
    expect(result.current).toEqual({ agents: [], loading: false })
  })

  it('control: switch on, the active agent with its memories by name', async () => {
    const { services } = fakeServices({ records: [active] })
    const { result } = renderHook(() => useGiveTargets(), { wrapper: wrap(services) })
    await waitFor(() =>
      expect(result.current.agents).toEqual([
        {
          id: active.id,
          name: 'Notes helper',
          memories: [
            { id: EDUCATION, name: 'Education' },
            { id: HEALTHCARE, name: 'Healthcare' },
          ],
          pickable: true,
        },
      ])
    )
  })

  it("a memory name stored with i18next's escaping in it is offered as typed", async () => {
    const { services } = fakeServices({ records: [active], names: { [EDUCATION]: 'Maya&#39;s tutor&#39;s memory' } })
    const { result } = renderHook(() => useGiveTargets(), { wrapper: wrap(services) })
    await waitFor(() =>
      expect(result.current.agents.map((a) => a.memories)).toEqual([
        [
          { id: EDUCATION, name: "Maya's tutor's memory" },
          // CONTROL: a plain name is as it was.
          { id: HEALTHCARE, name: 'Healthcare' },
        ],
      ])
    )
  })

  it('leaves out an agent not active, and marks one with no memory not pickable (control: one with a memory is)', async () => {
    const { services } = fakeServices({ records: [active, noMemory, pendingOnly, expired, revoked] })
    const { result } = renderHook(() => useGiveTargets(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.agents.map((a) => [a.name, a.pickable])).toEqual([
      ['Notes helper', true], // control
      ['Empty', false],
      ['Pending', false],
    ])
    expect(result.current.agents.find((a) => a.name === 'Empty')?.memories).toEqual([])
  })

  it("never offers a room's persona context or the agent's own placeholder (control: its memory is)", async () => {
    // Both named, so only the give's own rule (`givableMemory`) can leave them out.
    const { services } = fakeServices({
      records: [withPersona],
      names: { 'persona-context-ada': 'Ada', 'keyring-agent-abcdefghij': 'Rooms' },
    })
    const { result } = renderHook(() => useGiveTargets(), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.agents[0].memories).toEqual([{ id: EDUCATION, name: 'Education' }])
  })
})

// ---- useCredentialFields -----------------------------------------------------------------------------------------

/** A `vault/credentials/get/0.2` answer for an SD-JWT-VC: `type` in the clear, `degree` and `year` disclosable. */
function sdJwtAnswer() {
  const payload = { iss: ISSUER, vct: 'Degree', type: 'Degree', exp: 1893456000, _sd: ['x', 'y'], _sd_alg: 'sha-256' }
  const jwt = `${b64url('{"alg":"EdDSA"}')}.${b64url(JSON.stringify(payload))}.c2ln`
  const disclosures = [b64url(JSON.stringify(['s1', 'degree', 'BSc'])), b64url(JSON.stringify(['s2', 'year', 2019]))]
  const compact = `${jwt}~${disclosures.join('~')}~`
  return { format: 'vc+sd-jwt', credentialBase64: Buffer.from(compact).toString('base64') }
}

describe('useCredentialFields (frame 44)', () => {
  const vault = {
    [DID_KEY_CARD.id]: { format: 'ldp_vc', credential: DID_KEY_CARD.credential },
    'urn:uuid:degree': sdJwtAnswer(),
  }

  it('switch off: no fields, and the vault is not asked', async () => {
    setAgentRoomsEnabled(false)
    const { services, calls } = fakeServices({ vault })
    const { result } = renderHook(() => useCredentialFields(DID_KEY_CARD.id), { wrapper: wrap(services) })
    await settle()
    expect(result.current).toEqual({ fields: [], issuer: '', loading: false })
    expect(calls.vaultCredential).toEqual([])
  })

  it('control: switch on, a Data Integrity card: every subject claim, each fixed (ruling 2), the issuer above', async () => {
    const { services, calls } = fakeServices({ vault })
    const { result } = renderHook(() => useCredentialFields(DID_KEY_CARD.id), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current).toEqual({
      fields: [
        { claim: 'givenName', label: 'givenName', value: 'Ada', fixed: true },
        { claim: 'memberOf', label: 'memberOf', value: 'Kitchen table', fixed: true },
      ],
      issuer: ISSUER,
      validUntil: '2030-01-01T00:00:00.000Z',
      loading: false,
    })
    expect(calls.vaultCredential).toEqual([DID_KEY_CARD.id])
  })

  it('an SD-JWT-VC: a disclosure can be left out, a claim in the clear is fixed (control: fixed only in the clear)', () => {
    const fields = credentialFieldsOf(sdJwtAnswer(), 'urn:uuid:degree')
    expect(fields?.fields).toEqual([
      { claim: 'type', label: 'type', value: 'Degree', fixed: true },
      { claim: 'degree', label: 'degree', value: 'BSc', fixed: false },
      { claim: 'year', label: 'year', value: '2019', fixed: false },
    ])
    // The token's own members are never rows.
    expect(fields?.fields.map((f) => f.claim)).not.toEqual(expect.arrayContaining(['iss', 'vct', '_sd', 'exp']))
    expect(fields?.issuer).toBe(ISSUER)
  })

  it('a credential the vault does not answer gives no fields (control: one it answers has them)', async () => {
    const { services } = fakeServices({ vault })
    const { result } = renderHook(() => useCredentialFields('urn:uuid:absent'), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.fields).toEqual([])
    expect(credentialFieldsOf(vault[DID_KEY_CARD.id], DID_KEY_CARD.id)?.fields).toHaveLength(2)
  })
})

// ---- useGiveCredential -------------------------------------------------------------------------------------------

describe('useGiveCredential', () => {
  const input: GiveInput = {
    credentialId: DID_KEY_CARD.id,
    agentId: 'did:key:z6MkNotesHelperFixture',
    memoryId: EDUCATION,
    claims: ['givenName', 'memberOf'],
    purpose: 'To book the room',
  }

  it('switch off: give sends nothing and answers notActive', async () => {
    setAgentRoomsEnabled(false)
    const { services, calls } = fakeServices()
    const { result } = renderHook(() => useGiveCredential(), { wrapper: wrap(services) })
    expect(await result.current.give(input)).toEqual({ result: 'refused', code: 'notActive' })
    expect(calls.give).toEqual([])
  })

  it('control: switch on, give passes the input through once and answers its outcome', async () => {
    const { services, calls } = fakeServices({
      give: async () => ({ result: 'refused', code: 'malformedRequest' }),
    })
    const { result } = renderHook(() => useGiveCredential(), { wrapper: wrap(services) })
    expect(await result.current.give(input)).toEqual({ result: 'refused', code: 'malformedRequest' })
    expect(calls.give).toEqual([input])
  })

  it('a switch turned off after the render sends nothing at the press (control: still on, it sends)', async () => {
    const { services, calls } = fakeServices()
    const { result } = renderHook(() => useGiveCredential(), { wrapper: wrap(services) })
    setAgentRoomsEnabled(false)
    expect((await result.current.give(input)).result).toBe('refused')
    expect(calls.give).toEqual([])
    setAgentRoomsEnabled(true)
    expect((await result.current.give(input)).result).toBe('given')
    expect(calls.give).toHaveLength(1)
  })
})

// ---- useMemoryCredentials ----------------------------------------------------------------------------------------

describe('useMemoryCredentials (frame 46)', () => {
  const live = envelopeText(liveEnvelope())
  const older = envelopeText(liveEnvelope('urn:uuid:older', 'Older card'))
  const olderRecord = givenRecord(older, {
    credentialId: 'urn:uuid:older',
    key: 'credential/urn%3Auuid%3Aolder',
    name: 'Older card',
    givenAt: new Date(FIXTURE_NOW - 5 * HOUR).toISOString(),
  })
  const fakes = (): Fakes => ({
    given: [olderRecord, givenRecord(live), givenRecord(live, { memoryId: HEALTHCARE })],
    items: {
      [`${EDUCATION}|credential/urn%3Auuid%3Acard-did-key`]: live,
      [`${EDUCATION}|credential/urn%3Auuid%3Aolder`]: older,
    },
    count: 14,
  })

  it('switch off: no items, and no item is read', async () => {
    setAgentRoomsEnabled(false)
    const { services, calls } = fakeServices(fakes())
    const { result } = renderHook(() => useMemoryCredentials(EDUCATION), { wrapper: wrap(services) })
    await settle()
    expect(result.current).toEqual({ items: [], loading: false })
    expect(calls.memoryItem).toEqual([])
  })

  it("control: switch on, this memory's items newest first, read once, with the other items as a count", async () => {
    const { services, calls } = fakeServices(fakes())
    const { result } = renderHook(() => useMemoryCredentials(EDUCATION), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current).toEqual({
      items: [
        {
          credentialId: 'urn:uuid:card-did-key',
          name: 'Member',
          state: 'valid',
          validUntil: '2030-01-01T00:00:00.000Z',
        },
        { credentialId: 'urn:uuid:older', name: 'Older card', state: 'valid', validUntil: '2030-01-01T00:00:00.000Z' },
      ],
      otherCount: 12,
      loading: false,
    })
    // Once each, when the sheet opens: never on a timer.
    expect(calls.memoryItem).toHaveLength(2)
    await settle()
    expect(calls.memoryItem).toHaveLength(2)
  })

  it('a memory that cannot be counted has no otherCount (control: counted, it has one)', async () => {
    const { services } = fakeServices({ ...fakes(), count: undefined })
    const { result } = renderHook(() => useMemoryCredentials(EDUCATION), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.otherCount).toBeUndefined()
    expect(result.current.items).toHaveLength(2)
  })

  it('a give loads the list again (control: without one, it is not read again)', async () => {
    const { services, calls } = fakeServices(fakes())
    const list = renderHook(() => useMemoryCredentials(EDUCATION), { wrapper: wrap(services) })
    const giver = renderHook(() => useGiveCredential(), { wrapper: wrap(services) })
    await waitFor(() => expect(list.result.current.loading).toBe(false))
    expect(calls.memoryItem).toHaveLength(2)
    await act(async () => {
      await giver.result.current.give({
        credentialId: DID_KEY_CARD.id,
        agentId: 'a',
        memoryId: EDUCATION,
        claims: ['givenName'],
        purpose: 'p',
      })
    })
    await waitFor(() => expect(calls.memoryItem).toHaveLength(4))
  })

  it('no item value is in the answer (control: the item holds the claim values)', async () => {
    const { services } = fakeServices(fakes())
    const { result } = renderHook(() => useMemoryCredentials(EDUCATION), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(JSON.stringify(result.current)).not.toContain('Kitchen table')
    // control:
    expect(live).toContain('Kitchen table')
  })
})

describe("memoryCredentialState (frame 46's line for one record)", () => {
  const live = envelopeText(liveEnvelope())
  const record = givenRecord(live)
  const parsed = readEnvelope(live)
  if (!parsed.ok) throw new Error('fixture')
  const marker = envelopeText(markRevoked(parsed.envelope, '2026-11-26T00:00:00Z', 'revoked'))

  it('an item that is not what Keyring wrote is changed (control: the same value is valid)', () => {
    expect(memoryCredentialState(record, { value: live.replace('Ada', 'Eve') }, FIXTURE_NOW)).toBe('changed')
    expect(memoryCredentialState(record, undefined, FIXTURE_NOW)).toBe('changed')
    // control:
    expect(memoryCredentialState(record, { value: live }, FIXTURE_NOW)).toBe('valid')
  })

  it("a record the reconcile marked is its reason (control: unmarked, it is the item's state)", () => {
    expect(
      memoryCredentialState({ ...record, removed: { at: 'x', reason: 'revoked' } }, { value: live }, FIXTURE_NOW)
    ).toBe('revoked')
    expect(
      memoryCredentialState({ ...record, removed: { at: 'x', reason: 'expired' } }, { value: live }, FIXTURE_NOW)
    ).toBe('expired')
    // control:
    expect(memoryCredentialState(record, { value: live }, FIXTURE_NOW)).toBe('valid')
  })

  it("ruling 4's marker for the credential, not yet recorded locally, reads revoked (control: another's is changed)", () => {
    expect(memoryCredentialState(record, { value: marker }, FIXTURE_NOW)).toBe('revoked')
    // control:
    expect(memoryCredentialState({ ...record, credentialId: 'urn:uuid:other' }, { value: marker }, FIXTURE_NOW)).toBe(
      'changed'
    )
  })

  it('an item past its validUntil is expired (control: before it, valid)', () => {
    const after = Date.parse('2030-06-01T00:00:00Z')
    expect(memoryCredentialState(record, { value: live }, after)).toBe('expired')
    expect(memoryCredentialState(record, { value: live }, FIXTURE_NOW)).toBe('valid')
  })

  it("an item that could not be read is the record's own state (control: changedAt makes it changed)", () => {
    expect(memoryCredentialState(record, 'unread', FIXTURE_NOW)).toBe('valid')
    expect(memoryCredentialState({ ...record, changedAt: 'x' }, 'unread', FIXTURE_NOW)).toBe('changed')
  })

  it('a read that fails leaves the hook its record state (control: the item read is valid)', async () => {
    const { services } = fakeServices({
      given: [givenRecord(live, { changedAt: 'x' })],
      items: { [`${EDUCATION}|credential/urn%3Auuid%3Acard-did-key`]: new Error('offline') },
    })
    const { result } = renderHook(() => useMemoryCredentials(EDUCATION), { wrapper: wrap(services) })
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.items.map((i) => i.state)).toEqual(['changed'])
  })
})

// ---- production's vaultCards -------------------------------------------------------------------------------------

describe("vaultCardsOf (production's credentials.vaultCards)", () => {
  const membership = (over: Partial<VtiMembership>): VtiMembership => ({
    communityDid: ISSUER,
    personaDid: PERSONA_SUBJECT,
    role: 'member',
    vmc: { id: 'urn:uuid:vmc' },
    roleVec: { id: 'urn:uuid:role-vec' },
    grantedAt: 'x',
    via: 'invitation',
    ...over,
  })
  const held = (over: Partial<VtiHeldCredential>): VtiHeldCredential => ({
    kind: 'vetter-grant',
    communityDid: ISSUER,
    subjectDid: PERSONA_SUBJECT,
    credential: { id: 'urn:uuid:grant' },
    receivedAt: 'x',
    ...over,
  })
  const store = {
    listMemberships: async () => [
      membership({}),
      membership({ personaDid: 'did:other', vmc: { id: 'urn:uuid:elsewhere' }, roleVec: undefined }),
      membership({
        vmc: { id: 'urn:uuid:removed' },
        roleVec: undefined,
        removal: { code: 'adminRemoved', decidedBy: 'x', decidedAt: 'x', disposition: 'purge', noticeId: 'n' },
      }),
    ],
    listHeldCredentials: async () => [
      held({}),
      held({ kind: 'badge', credential: { id: 'urn:uuid:badge' } }),
      held({ kind: 'role', credential: { id: 'urn:uuid:vmc' } }),
    ],
  }

  it("lists this VTA's personas' current cards, once each (control: another persona's and a removed one are not)", async () => {
    const cards = await vaultCardsOf(store, [PERSONA_SUBJECT])
    expect(cards.map((c) => [c.id, c.subjectDid])).toEqual([
      ['urn:uuid:vmc', PERSONA_SUBJECT],
      ['urn:uuid:role-vec', PERSONA_SUBJECT],
      ['urn:uuid:grant', PERSONA_SUBJECT],
    ])
    // control: the other persona, named, gets its own card.
    expect((await vaultCardsOf(store, ['did:other'])).map((c) => c.id)).toEqual(['urn:uuid:elsewhere'])
  })

  it('every card the phone files has a persona subject, so none is givable today (control: a did:key one is)', async () => {
    const kept = { state: 'kept' as const, at: 'x' }
    const filed = await vaultCardsOf(
      {
        listMemberships: async () => [membership({ vmc: PERSONA_CARD.credential, roleVec: undefined })],
        listHeldCredentials: async () => [],
      },
      [PERSONA_SUBJECT]
    )
    expect(filed.map((c) => givableCredential(c, kept, FIXTURE_NOW))).toEqual([{ givable: false, reason: 'subject' }])
    // control:
    expect(givableCredential(DID_KEY_CARD, kept, FIXTURE_NOW).givable).toBe(true)
  })
})
