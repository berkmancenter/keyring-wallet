/** fb-P1d: mentions and the agent mark (backlog 3, Section A). Each case has its control. */
import { renderHook, waitFor } from '@testing-library/react-native'
import React from 'react'

import { requirePermitted, RecordMembersNotPermitted } from '../../../rooms/real/recordWrites'
import type { RecordFeatures } from '../../../rooms/types'
import { setAgentConnectEnabled } from '../../agentConnectFlag'
import { setAgentRoomsEnabled } from '../../agentRoomsFlag'
import { ConnectedAgentsProvider, type ConnectedAgentsServices } from '../../ConnectedAgentsProvider'
import { agentRecord } from '../../testing/fixtures'
import {
  insertMention,
  markOwnAgents,
  mentionedAgents,
  mentionsMember,
  mentionText,
  ownAgentDids,
  useOwnAgentDids,
} from '../mentions'

const helper = { agentDid: 'did:key:z6MkHelper', handle: 'notes-helper-7f3k' }
const listing = (listed: string[]): RecordFeatures => ({ listed, canSeal: true, unresolved: false })

describe('mentionText and insertMention', () => {
  it('inserts the whole handle with a space after it, and one before when needed', () => {
    expect(mentionText('notes-helper-7f3k')).toBe('@notes-helper-7f3k')
    expect(insertMention('', 0, 'notes-helper-7f3k')).toEqual({ text: '@notes-helper-7f3k ', cursor: 19 })
    expect(insertMention('hi', 2, 'notes-helper-7f3k')).toEqual({ text: 'hi @notes-helper-7f3k ', cursor: 22 })
    // control: after a space no second space is added.
    expect(insertMention('hi ', 3, 'notes-helper-7f3k')).toEqual({ text: 'hi @notes-helper-7f3k ', cursor: 22 })
  })

  it('inserts at the cursor, keeping the text after it, with no second space before it', () => {
    expect(insertMention('ask  please', 4, 'h')).toEqual({ text: 'ask @h please', cursor: 7 })
    expect(insertMention('askplease', 3, 'h')).toEqual({ text: 'ask @h please', cursor: 7 })
  })

  it('replaces the @ word being typed that opened the suggestions', () => {
    expect(insertMention('hi @', 4, 'notes-helper-7f3k')).toEqual({ text: 'hi @notes-helper-7f3k ', cursor: 22 })
    expect(insertMention('@no', 3, 'notes-helper-7f3k')).toEqual({ text: '@notes-helper-7f3k ', cursor: 19 })
    // control: an @ inside a word (an address) is not a mention being typed, so it stays.
    expect(insertMention('me@x', 4, 'h')).toEqual({ text: 'me@x @h ', cursor: 8 })
  })
})

describe('mentionedAgents', () => {
  it('matches @ and the whole handle, case-insensitively, at word boundaries', () => {
    expect(mentionedAgents('ask @Notes-Helper-7f3k, please', [helper])).toEqual([helper.agentDid])
    expect(mentionedAgents('@notes-helper-7f3k', [helper])).toEqual([helper.agentDid])
  })

  it.each([
    ['a longer handle', 'ask @notes-helper-7f3kx'],
    ['the handle without @', 'ask notes-helper-7f3k'],
    ['the name alone', 'ask Notes helper'],
    ['@ inside a word', 'mail me@notes-helper-7f3k'],
    ['a doubled @', 'ask @@notes-helper-7f3k'],
    ['a combining mark after the handle', 'ask @notes-helper-7f3ḱ'],
  ])('control: %s does not match', (_label, text) => {
    expect(mentionedAgents(text, [helper])).toEqual([])
  })

  it('lists each agent once, in their order', () => {
    const other = { agentDid: 'did:key:z6MkOther', handle: 'travel-2abc' }
    expect(mentionedAgents('@travel-2abc @notes-helper-7f3k @travel-2abc', [helper, other])).toEqual([
      helper.agentDid,
      other.agentDid,
    ])
  })
})

describe('mentions on the wire', () => {
  it('adds nothing when the profile does not list mentions, so the body is as today', () => {
    expect(mentionsMember([helper.agentDid], listing(['kind', 'inReplyTo']))).toEqual({})
    expect(mentionsMember([helper.agentDid], { listed: ['mentions'], canSeal: false, unresolved: false })).toEqual({})
  })

  it('control: a profile that lists it adds exactly that member', () => {
    expect(mentionsMember([helper.agentDid], listing(['kind', 'mentions']))).toEqual({ mentions: [helper.agentDid] })
    expect(mentionsMember([], listing(['mentions']))).toEqual({})
  })

  it('refused where not listed: requirePermitted throws for mentions the profile does not list', () => {
    expect(() => requirePermitted({ mentions: [helper.agentDid] }, listing(['kind']))).toThrow(
      RecordMembersNotPermitted
    )
    // control: listed, it passes.
    expect(() => requirePermitted({ mentions: [helper.agentDid] }, listing(['mentions']))).not.toThrow()
  })
})

describe('the mark', () => {
  const records = [
    agentRecord({ id: 'a', agentDid: 'did:key:z6MkMine' }),
    agentRecord({ id: 'b', agentDid: 'did:key:z6MkRevoked', state: 'revoked' }),
    agentRecord({ id: 'c', agentDid: 'did:key:z6MkPairing', state: 'pairing' }),
    agentRecord({ id: 'd', agentDid: 'did:key:z6MkUnfinished', state: 'notFinished' }),
  ]

  it('takes every record but pairing and notFinished', () => {
    expect([...ownAgentDids(records)].sort()).toEqual(['did:key:z6MkMine', 'did:key:z6MkRevoked'])
  })

  it('shows only for an own agent: control, another DID with the same name gets none', () => {
    const dids = ownAgentDids(records)
    const posts = [
      { key: '1', byAgent: false, author: { did: 'did:key:z6MkMine', identityWords: 'Notes helper' } },
      { key: '2', byAgent: false, author: { did: 'did:key:z6MkStranger', identityWords: 'Notes helper' } },
    ]
    expect(markOwnAgents(posts, dids).map((p) => p.byAgent)).toEqual([true, false])
  })

  it('reads createdBy before author', () => {
    const dids = ownAgentDids(records)
    const post = { byAgent: false, author: { did: 'did:key:z6MkStranger' }, createdBy: { did: 'did:key:z6MkMine' } }
    expect(markOwnAgents([post], dids)[0].byAgent).toBe(true)
  })

  it('answers the same array when nothing is marked', () => {
    const posts = [{ byAgent: false, author: { did: 'did:key:z6MkStranger' } }]
    expect(markOwnAgents(posts, ownAgentDids(records))).toBe(posts)
  })
})

describe('useOwnAgentDids', () => {
  const services = {
    listConnections: async () => [agentRecord({ agentDid: 'did:key:z6MkMine' })],
  } as unknown as ConnectedAgentsServices
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <ConnectedAgentsProvider services={services}>{children}</ConnectedAgentsProvider>
  )
  afterEach(() => {
    setAgentRoomsEnabled(false)
    setAgentConnectEnabled(false)
  })

  it('is empty with the P1 switch off', async () => {
    const { result } = renderHook(() => useOwnAgentDids(), { wrapper })
    await new Promise((r) => setTimeout(r, 10))
    expect(result.current.size).toBe(0)
  })

  it('control: with the switch on, holds the own agent', async () => {
    setAgentConnectEnabled(true)
    setAgentRoomsEnabled(true)
    const { result } = renderHook(() => useOwnAgentDids(), { wrapper })
    await waitFor(() => expect(result.current.has('did:key:z6MkMine')).toBe(true))
  })

  it('is empty outside a provider', async () => {
    setAgentConnectEnabled(true)
    setAgentRoomsEnabled(true)
    const { result } = renderHook(() => useOwnAgentDids())
    await new Promise((r) => setTimeout(r, 10))
    expect(result.current.size).toBe(0)
  })
})
