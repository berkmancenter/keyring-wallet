/**
 * The phone's personas named for the person (283.9, eb), from what is already on the phone: each persona record's
 * community, the profile joined that community as (the same rule as the rooms screens' `useMyName`), and when it was
 * made. Never the label.
 */
import { act, renderHook, waitFor } from '@testing-library/react-native'

import { buildRCardTemplate } from '../../vrc/types/rcard'
import { usePersonaNames } from '../usePersonaNames'

let mockStore: unknown
let mockRecords: unknown[] | Error
let mockJoined: Record<string, string | undefined>
// One agent, as the app's is: a read runs when it is asked, not at every render.
const mockAgent = {}
jest.mock('@bifold/react-hooks', () => ({ useAgent: () => ({ agent: mockAgent }) }))
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, string>) =>
      `${key}${options ? `(${Object.values(options).join('|')})` : ''}`,
  }),
}))
jest.mock('../../../contexts/store', () => ({ useStore: () => [mockStore] }))
jest.mock('../../trust-tasks/module/VtiIdentityStore', () => ({
  GenericRecordsIdentityStore: jest.fn().mockImplementation(() => ({
    listPersonas: async () => {
      if (mockRecords instanceof Error) throw mockRecords
      return mockRecords
    },
  })),
}))
jest.mock('../../trust-tasks/module/vtiJoinSeed', () => ({
  loadJoinedProfileId: async (_agent: unknown, communityDid: string) => mockJoined[communityDid],
}))
jest.mock('../../trust-tasks/screens/communityName', () => ({
  communityLabelAloneOf: (did: string) => ({ 'did:web:campus': 'Campus', 'did:web:farm': 'Farm' })[did] ?? 'Other',
}))
jest.mock('../../trust-tasks/screens/localTime', () => ({ localDate: (iso: string) => iso.slice(0, 10) }))

const profile = (id: string, firstName: string, lastName = '') =>
  buildRCardTemplate({ firstName, lastName, email: '', organization: '' }, { id })
const PERSONAL = profile('p-personal', 'Ada', 'Lovelace')
const WORK = profile('p-work', 'A.', 'L')

const record = (did: string, communityDid: string, createdAt: string, label = 'keyring-mw11qbbt') => ({
  did,
  communityDid,
  createdAt,
  label,
  vtaDid: 'did:vta:one',
})

const read = async () => {
  const { result } = renderHook(() => usePersonaNames())
  await waitFor(() => expect(result.current.ready).toBe(true))
  return result.current
}

beforeEach(() => {
  mockStore = { rCard: { profiles: [PERSONAL, WORK], activeProfileId: WORK.id } }
  mockJoined = { 'did:web:campus': PERSONAL.id }
  mockRecords = [
    record('did:webvh:a', 'did:web:campus', '2026-10-01T10:00:00.000Z'),
    record('did:webvh:b', 'did:web:farm', '2026-11-01T10:00:00.000Z'),
  ]
})

describe('usePersonaNames', () => {
  it('each persona by the profile it joined its community as (else the active one), and the community', async () => {
    const names = await read()
    expect(names.displaysOf(['did:webvh:a', 'did:webvh:b'])).toEqual([
      { did: 'did:webvh:a', name: 'Ada Lovelace', community: 'Campus' },
      // No profile kept for the farm's join: the active profile, as `useMyName` names it.
      { did: 'did:webvh:b', name: 'A. L', community: 'Farm' },
    ])
    expect(names.vtaOf('did:webvh:a')).toBe('did:vta:one')
  })

  it('two identities in one community, one profile: each says since when', async () => {
    mockRecords = [
      record('did:webvh:a', 'did:web:campus', '2026-10-01T10:00:00.000Z'),
      record('did:webvh:c', 'did:web:campus', '2026-11-02T10:00:00.000Z'),
    ]
    const names = await read()
    expect(names.displaysOf(['did:webvh:a', 'did:webvh:c']).map((d) => d.since)).toEqual([
      'ConnectedAgents.PersonaSince(2026-10-01)',
      'ConnectedAgents.PersonaSince(2026-11-02)',
    ])
  })

  it('no profile with a name: "You in <community>"; never the label', async () => {
    mockStore = { rCard: { profiles: [], activeProfileId: undefined } }
    const names = await read()
    const shown = names.displaysOf(['did:webvh:a'])
    expect(shown).toEqual([{ did: 'did:webvh:a', name: 'ConnectedAgents.PersonaInCommunity(Campus)' }])
    expect(JSON.stringify(shown)).not.toMatch(/keyring-mw/)
  })

  it('a DID with no record is left out; CONTROL: the order asked is kept', async () => {
    const names = await read()
    expect(names.displaysOf(['did:webvh:b', 'did:webvh:none', 'did:webvh:a']).map((d) => d.did)).toEqual([
      'did:webvh:b',
      'did:webvh:a',
    ])
    expect(names.displayOf('did:webvh:none')).toBeUndefined()
  })

  // Review of #1461: a read that failed stayed failed for the life of the screen, whatever "Check again" did.
  it('a read that failed recovers when read again', async () => {
    mockRecords = new Error('store')
    const { result } = renderHook(() => usePersonaNames())
    await waitFor(() => expect(result.current.failed).toBe(true))
    mockRecords = [record('did:webvh:a', 'did:web:campus', '2026-10-01T10:00:00.000Z')]
    act(() => result.current.refresh())
    await waitFor(() => expect(result.current.ready && !result.current.failed).toBe(true))
    expect(result.current.displaysOf(['did:webvh:a'])).toEqual([
      { did: 'did:webvh:a', name: 'Ada Lovelace', community: 'Campus' },
    ])
  })

  it('records that cannot be read: ready, failed, and nothing named', async () => {
    mockRecords = new Error('store')
    const names = await read()
    expect(names.failed).toBe(true)
    expect(names.displaysOf(['did:webvh:a'])).toEqual([])
  })
})
