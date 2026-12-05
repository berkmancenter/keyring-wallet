/**
 * Example records for the linked agents preview (plan §11 Q11; docs/plans/agent-connect-plan/2026-12-01-bam-3.md
 * sections 1.2 and 4.2). They let the owner see the linked views on a phone before the partner's plugin sends real
 * links. Every name starts with "Example:", and every key is a made-up `did:key` that is not a real key. Nothing here
 * is stored, sent or revoked.
 *
 * @module connected-agents/linked/examples
 */
import type { AgentConnection, MemoryRef } from '../types'
import type { HcpConnection } from '../hcp/types'
import type { HcpCategoryLabel } from '../hcp/whatItSaw/labels'

import type { HalfState } from './rows'

/** One linked pair, with what the preview needs to draw it. */
export type LinkedExample = {
  record: AgentConnection
  connection: HcpConnection
  /** What the last Revoke of each half came to, for `linkedStatus`. */
  lastTry?: { grant?: HalfState; entry?: HalfState }
  /** The names of the memories in `record.memoryContexts`, in the same order. */
  memories: MemoryRef[]
  /** What the HCP half can read, as label keys. */
  categories: HcpCategoryLabel[]
  /** What the preview's Revoke sheet answers for this example. Nothing is sent. */
  revokeAnswer: { grant: HalfState; entry: HalfState }
}

/** The examples, made for one time. */
export type LinkedExamples = {
  /** Connected, expired, half revoked, last try refused, fully revoked: in that order. */
  linked: LinkedExample[]
  /** An agent-connect record with no link: it stays its own row. */
  unlinkedRecord: AgentConnection
  /** An HCP connection with no link: it stays its own row. */
  unlinkedConnection: HcpConnection
}

const HOUR = 3600_000
/** Made-up VTA and persona ids. */
const VTA = 'did:webvh:example.invalid:example-vta'
const PERSONA = 'did:webvh:example.invalid:example-persona'

/** A made-up `did:key`: "EXAMPLE" in it, and too short to be a real key. */
const fakeKey = (who: string) => `did:key:z6MkEXAMPLE${who}`

const MEMORY_EDUCATION: MemoryRef = { id: 'keyring-memory-example-education', name: 'Example: School' }
const MEMORY_HEALTH: MemoryRef = { id: 'keyring-memory-example-health', name: 'Example: Health' }

function exampleRecord(
  who: string,
  name: string,
  now: Date,
  memories: MemoryRef[],
  overrides: Partial<AgentConnection> = {}
): AgentConnection {
  const id = fakeKey(`${who}Agent`)
  const ids = memories.map((m) => m.id)
  return {
    id,
    name,
    handle: `example-${who.toLowerCase()}`,
    agentDid: id,
    deviceId: `example-device-${who.toLowerCase()}`,
    ownerPersonaDid: PERSONA,
    vtaDid: VTA,
    contexts: ids,
    memoryContexts: ids,
    pendingContexts: [],
    capabilities: ['memory-read', 'memory-write'],
    purposes: ['personalisation'],
    expiresAt: new Date(now.getTime() + 3 * HOUR).toISOString(),
    grantType: 'temporary',
    answersOthers: false,
    state: 'active',
    keyChanged: false,
    createdAt: new Date(now.getTime() - 2 * HOUR).toISOString(),
    ...overrides,
  }
}

function exampleConnection(
  who: string,
  name: string,
  now: Date,
  overrides: Partial<HcpConnection> = {}
): HcpConnection {
  return {
    id: fakeKey(`${who}Hcp`),
    vtaDid: VTA,
    name,
    threadId: `example-thread-${who.toLowerCase()}`,
    approvedAt: new Date(now.getTime() - 2 * HOUR).toISOString(),
    expiresAt: new Date(now.getTime() + 3 * HOUR).toISOString(),
    persistence: 'temporary',
    ...overrides,
  }
}

/** Joins a record and a connection with a link on each, naming the other. */
function link(record: AgentConnection, connection: HcpConnection, now: Date) {
  const boundAt = new Date(now.getTime() - HOUR).toISOString()
  return {
    record: { ...record, hcpLink: { hcpId: connection.key ?? connection.id, boundAt } },
    connection: { ...connection, agentLink: { agentId: record.id, boundAt } },
  }
}

/** The examples, with times around `now`. */
export function linkedExamples(now: Date): LinkedExamples {
  const past = new Date(now.getTime() - HOUR).toISOString()
  const ago = (hours: number) => new Date(now.getTime() - hours * HOUR).toISOString()

  const connected: LinkedExample = {
    ...link(
      exampleRecord('NotesHelper', 'Example: Notes helper', now, [MEMORY_EDUCATION], {
        rooms: [
          {
            roomId: 'example-room-book-club',
            hostDid: VTA,
            name: 'Example: Book club',
            tier: 'open',
            addedAt: ago(1),
            personaDid: PERSONA,
            personaContext: 'keyring-persona-example',
          },
        ],
      }),
      exampleConnection('NotesHelper', 'Example: Notes helper', now),
      now
    ),
    memories: [MEMORY_EDUCATION],
    categories: ['general_preferences', 'education_learner_profile'],
    revokeAnswer: { grant: 'ended', entry: 'ended' },
  }

  const expired: LinkedExample = {
    ...link(
      exampleRecord('TripPlanner', 'Example: Trip planner', now, [MEMORY_EDUCATION], { expiresAt: past }),
      exampleConnection('TripPlanner', 'Example: Trip planner', now, { expiresAt: past }),
      now
    ),
    memories: [MEMORY_EDUCATION],
    categories: ['location_context'],
    revokeAnswer: { grant: 'ended', entry: 'unreachable' },
  }

  // The grant ended; the entry's revoke was sent and has not been confirmed yet.
  const halfRevoked: LinkedExample = {
    ...link(
      exampleRecord('StudyBuddy', 'Example: Study buddy', now, [MEMORY_EDUCATION], { state: 'revoking' }),
      exampleConnection('StudyBuddy', 'Example: Study buddy', now, {
        revokedAt: ago(0.5),
        notice: { state: 'telling' },
      }),
      now
    ),
    memories: [MEMORY_EDUCATION],
    categories: ['education_learner_profile'],
    revokeAnswer: { grant: 'ended', entry: 'ended' },
  }

  // The entry ended; the VTA refused to end the grant.
  const refused: LinkedExample = {
    ...link(
      exampleRecord('InboxSorter', 'Example: Inbox sorter', now, [MEMORY_HEALTH], { state: 'revoked' }),
      exampleConnection('InboxSorter', 'Example: Inbox sorter', now),
      now
    ),
    lastTry: { grant: 'refused' },
    memories: [MEMORY_HEALTH],
    categories: ['work_context', 'coordination_context'],
    revokeAnswer: { grant: 'refused', entry: 'ended' },
  }

  const revoked: LinkedExample = {
    ...link(
      exampleRecord('OldLaptop', 'Example: Old laptop helper', now, [MEMORY_HEALTH], { state: 'revoked' }),
      exampleConnection('OldLaptop', 'Example: Old laptop helper', now, {
        revokedAt: ago(1),
        notice: { state: 'told', at: ago(0.75) },
      }),
      now
    ),
    memories: [MEMORY_HEALTH],
    categories: ['health_context'],
    revokeAnswer: { grant: 'ended', entry: 'ended' },
  }

  return {
    linked: [connected, expired, halfRevoked, refused, revoked],
    unlinkedRecord: exampleRecord('TravelHelper', 'Example: Travel helper (not linked)', now, [MEMORY_EDUCATION]),
    unlinkedConnection: exampleConnection('RecipeHelper', 'Example: Recipe helper (not linked)', now),
  }
}
