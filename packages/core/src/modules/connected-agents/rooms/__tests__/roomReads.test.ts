/**
 * Step R2's strict readers (room reads proposal 2026-12-07-bam.md sections 5.4 and 8.3): `agentReads` (absent is
 * mentions only) and `agentReadsAudience`, for absent, each value, and wrong types.
 */
import {
  roomAgentReads,
  roomAgentReadsAudience,
  roomAgentReadsCeiling,
  roomAgentReadsCeilingMembers,
  roomMayOfferRecentPosts,
  roomRecordAgentReads,
} from '../roomReads'

const WRONG_TYPES: unknown[] = [null, true, false, 0, 1, [], ['recentPosts'], {}, { value: 'recentPosts' }]

describe('agentReads', () => {
  test('absent is mentions only', () => {
    expect(roomAgentReads(undefined)).toBe('mentionsOnly')
  })
  test('"recentPosts" is the only value that allows recent posts', () => {
    expect(roomAgentReads('recentPosts')).toBe('recentPosts')
  })
  test.each(['mentionsOnly', 'RecentPosts', 'recentposts', ' recentPosts', 'recentPosts ', '', 'all'])(
    'another word (%p) is mentions only',
    (value) => expect(roomAgentReads(value)).toBe('mentionsOnly')
  )
  test.each(WRONG_TYPES)('another type (%p) is mentions only', (value) =>
    expect(roomAgentReads(value)).toBe('mentionsOnly')
  )
})

describe('agentReadsAudience', () => {
  test('absent is not stated', () => {
    expect(roomAgentReadsAudience(undefined)).toBe('notStated')
  })
  test('"minors" marks a class room', () => {
    expect(roomAgentReadsAudience('minors')).toBe('minors')
  })
  test.each(['Minors', 'adults', '', 'none'])('another word (%p) is unreadable', (value) =>
    expect(roomAgentReadsAudience(value)).toBe('unreadable')
  )
  test.each(WRONG_TYPES)('another type (%p) is unreadable', (value) =>
    expect(roomAgentReadsAudience(value)).toBe('unreadable')
  )
})

describe('the room record', () => {
  test('reads both members, and a record that is not an object as having neither', () => {
    expect(roomRecordAgentReads({ agentReads: 'recentPosts', agentReadsAudience: 'minors' })).toEqual({
      reads: 'recentPosts',
      audience: 'minors',
    })
    for (const record of [undefined, null, 'recentPosts', [], 3])
      expect(roomRecordAgentReads(record)).toEqual({ reads: 'mentionsOnly', audience: 'notStated' })
  })
  test('recent posts are allowed only with the ceiling and no class-room mark, readable or not', () => {
    expect(roomMayOfferRecentPosts({ agentReads: 'recentPosts' })).toBe(true)
    expect(roomMayOfferRecentPosts({ agentReads: 'recentPosts', agentReadsAudience: 'minors' })).toBe(false)
    expect(roomMayOfferRecentPosts({ agentReads: 'recentPosts', agentReadsAudience: 'adults' })).toBe(false)
    expect(roomMayOfferRecentPosts({ agentReads: 'recentPosts', agentReadsAudience: null })).toBe(false)
    expect(roomMayOfferRecentPosts({})).toBe(false)
    expect(roomMayOfferRecentPosts({ agentReads: true })).toBe(false)
  })
})

describe('the ceiling setting (R6)', () => {
  it('reads what the record states, and nothing where it states none', () => {
    expect(roomAgentReadsCeiling(undefined)).toBeUndefined()
    expect(roomAgentReadsCeiling({})).toBeUndefined()
    expect(roomAgentReadsCeiling({ agents: 'notAllowed', agentReads: 'recentPosts' })).toBe('notAllowed')
    expect(roomAgentReadsCeiling({ agents: false })).toBe('notAllowed')
    expect(roomAgentReadsCeiling({ agentReads: 'recentPosts' })).toBe('recentPosts')
    expect(roomAgentReadsCeiling({ agentReads: 'mentionsOnly' })).toBe('mentionsOnly')
    expect(roomAgentReadsCeiling({ agentReads: 'anything' })).toBe('mentionsOnly')
  })

  it('writes each choice as members that read back as the same choice, never the class-room mark', () => {
    for (const c of ['notAllowed', 'mentionsOnly', 'recentPosts'] as const) {
      const members = roomAgentReadsCeilingMembers(c)
      expect(roomAgentReadsCeiling(members)).toBe(c)
      expect(members).not.toHaveProperty('agentReadsAudience')
    }
    expect(roomMayOfferRecentPosts(roomAgentReadsCeilingMembers('recentPosts'))).toBe(true)
  })
})
