/**
 * Records and views for every state a screen draws, so render tests never touch a VTA (the seam agreed with the
 * UI/UX lane, 2026-11-26). Test-only: nothing in the app imports this folder.
 *
 * @module connected-agents/testing/fixtures
 */

import { INTRODUCTION_TYPE, INTRODUCTION_VERSION } from '../chat/introduction'
import { viewOf, type MemoryNames } from '../status'
import type { AgentConnection, AgentStatus, AgentView } from '../types'

/**
 * What a VTA answers to an agent's `acl/grant` 0.3 that it cannot hold, or undefined for one it accepts. For the fake
 * access ports of the tests, so a fake does not accept what a VTA refuses. Measured on a lab VTA 0.87.2 (`bf35b6787`),
 * 2026-11-30; the first text is in vta-service `operations/acl_v0_3.rs` at 0.84.0 and 0.87.0 too:
 * - no capability (`capabilities: { scope: 'none' }`, which is what an empty list was sent as): 400 `malformedRequest`,
 *   "this VTA cannot hold an entry with no capabilities at all; list the ones it should hold, or choose a narrower role";
 * - no context (`act: { scope: 'contexts', contexts: [] }`): 400 `malformedRequest`, the payload fails the schema.
 */
export function vtaGrantRefusal(grant: {
  contexts: readonly string[]
  capabilities: readonly string[]
}): { code: string; message: string } | undefined {
  if (grant.contexts.length === 0)
    return { code: 'malformedRequest', message: 'malformed request: payload does not conform to acl/grant/0.3' }
  if (grant.capabilities.length === 0)
    return {
      code: 'malformedRequest',
      message:
        'malformed request: validation error: this VTA cannot hold an entry with no capabilities at all; list the ones it should hold, or choose a narrower role',
    }
  return undefined
}

/**
 * An expiry as a VTA lists it back: whole seconds, the milliseconds dropped, written `…:44Z` (the HTTPS binding; a
 * phone has also read `…:44+00:00`). For the fakes: one that returns an expiry as it was sent hides that a time with
 * milliseconds never reads back equal (measured on a lab VTA 0.87.2, 2026-11-30).
 */
export const vtaListedExpiry = (sent: string): string =>
  new Date(Math.floor(Date.parse(sent) / 1000) * 1000).toISOString().replace('.000Z', 'Z')

/** A `VtiRefusal` as a fake throws one: read by its name and its code, never by class. */
export function refusalError(refusal: { code: string; message: string }): Error {
  return Object.assign(new Error(refusal.message), { name: 'VtiRefusal', code: refusal.code })
}

/** A fixed clock for the fixtures: 2026-11-26 12:00:00Z. */
export const FIXTURE_NOW = Date.UTC(2026, 10, 26, 12, 0, 0)

const HOUR = 60 * 60 * 1000

export const FIXTURE_MEMORIES: Record<string, string> = {
  'keyring-memory-educat1on': 'Education',
  'keyring-memory-hea1thcar': 'Healthcare',
  'keyring-memory-trave1abc': 'Travel',
}

export const fixtureNames: MemoryNames = (id) => FIXTURE_MEMORIES[id]

/** A connected temporary agent with two memories; override any member. */
export function agentRecord(overrides: Partial<AgentConnection> = {}): AgentConnection {
  const id = overrides.id ?? 'did:key:z6MkNotesHelperFixture'
  return {
    id,
    name: 'Notes helper',
    handle: 'notes-helper-k3qa',
    agentDid: id,
    deviceId: 'device-notes-helper',
    ownerPersonaDid: 'did:webvh:persona.example:ada',
    vtaDid: 'did:webvh:vta.example:owner',
    contexts: ['keyring-memory-educat1on', 'keyring-memory-hea1thcar'],
    memoryContexts: ['keyring-memory-educat1on', 'keyring-memory-hea1thcar'],
    pendingContexts: [],
    capabilities: ['memory-read', 'memory-write'],
    purposes: ['personalisation', 'taskExecution'],
    expiresAt: new Date(FIXTURE_NOW + 2.5 * HOUR).toISOString(),
    grantType: 'temporary',
    answersOthers: false,
    state: 'active',
    keyChanged: false,
    createdAt: new Date(FIXTURE_NOW - 1.5 * HOUR).toISOString(),
    ...overrides,
  }
}

/** One record per status, in §6's order, with the reachability that produces it. */
/**
 * The fields of a record whose introduction was kept for its chat identity and answered (`introductionAnswered`):
 * the chat identity, and the kept document for it with `answeredAt`. The document is shaped as `readKeptIntroduction`
 * reads one; its proof is not checked there.
 */
export function answeredIntroduction(chatDid = 'did:key:z6MkKeyringChat'): Partial<AgentConnection> {
  return {
    chatDid,
    introduction: {
      document: {
        type: INTRODUCTION_TYPE,
        id: 'urn:uuid:00000000-0000-4000-8000-000000000001',
        issuer: 'did:peer:2.admin',
        recipient: 'did:key:z6MkAgent',
        issuedAt: new Date(FIXTURE_NOW - 60_000).toISOString(),
        payload: {
          version: INTRODUCTION_VERSION,
          chatDid,
          ownerPersonaDid: 'did:webvh:persona.example:ada',
          mediatorDid: 'did:peer:2.mediator',
          vtaDid: 'did:webvh:vta.example',
        },
        proof: { type: 'DataIntegrityProof' },
      },
      answeredAt: new Date(FIXTURE_NOW - 30_000).toISOString(),
    },
  }
}

export const RECORD_FOR_STATUS: Record<AgentStatus, { record: AgentConnection; reachable?: boolean }> = {
  connected: {
    record: agentRecord({
      id: 'did:key:z6MkTravelAgent',
      name: 'Travel agent',
      grantType: 'persistent',
      expiresAt: undefined,
      persistentElectedAt: new Date(FIXTURE_NOW - HOUR).toISOString(),
    }),
  },
  connectedUntil: { record: agentRecord() },
  unreachable: { record: agentRecord({ id: 'did:key:z6MkInboxTriage', name: 'Inbox triage' }), reachable: false },
  expired: {
    record: agentRecord({
      id: 'did:key:z6MkOldHelper',
      name: 'Old helper',
      expiresAt: new Date(FIXTURE_NOW - HOUR).toISOString(),
    }),
  },
  accessEnded: {
    record: agentRecord({
      id: 'did:key:z6MkAccessEnded',
      name: 'Gone helper',
      entryGoneAt: new Date(FIXTURE_NOW - HOUR).toISOString(),
    }),
  },
  notFinished: { record: agentRecord({ id: 'did:key:z6MkStudyBuddy', name: 'Study buddy', state: 'notFinished' }) },
  revokeNotConfirmed: {
    record: agentRecord({ id: 'did:key:z6MkNotConfirmed', name: 'Not confirmed', state: 'revoking' }),
  },
  revoked: { record: agentRecord({ id: 'did:key:z6MkOldLaptop', name: 'Old laptop', state: 'revoked' }) },
}

/** The view for each status, as the screens receive it. */
export function viewForStatus(status: AgentStatus): AgentView {
  const { record, reachable } = RECORD_FOR_STATUS[status]
  const view = viewOf(record, {
    now: FIXTURE_NOW,
    reach: reachable === undefined ? undefined : { reachable },
    names: fixtureNames,
    ownerName: 'Ada',
  })
  if (!view) throw new Error(`no view for ${status}`)
  return view
}

/** The other states a screen draws: memory drift, a memory not reached yet, a changed key. */
export const SPECIAL_VIEWS = {
  drift: () =>
    viewOf(agentRecord(), {
      now: FIXTURE_NOW,
      names: fixtureNames,
      ownerName: 'Ada',
      entryContexts: ['keyring-memory-educat1on', 'keyring-memory-trave1abc'],
    }) as AgentView,
  pending: () =>
    viewOf(agentRecord({ contexts: ['keyring-memory-educat1on'], pendingContexts: ['keyring-memory-hea1thcar'] }), {
      now: FIXTURE_NOW,
      names: fixtureNames,
      ownerName: 'Ada',
    }) as AgentView,
  keyChanged: () =>
    viewOf(agentRecord({ keyChanged: true }), { now: FIXTURE_NOW, names: fixtureNames, ownerName: 'Ada' }) as AgentView,
}

/**
 * Community labels that are not a name by the mention report's `names` rule (`isDrawableName`), so Keyring sends no
 * `roomName` for them (room-offer 1.1, WO-67): the plugin names the room in its report by that value, and the report
 * would be refused as `room`. Written with escapes, so no invisible character sits in this file.
 */
export const NOT_DRAWABLE_ROOM_NAMES: readonly (readonly [string, string])[] = [
  ['a leading space', ' Book club'],
  ['a trailing space', 'Book club '],
  ['a tab', 'Book\tclub'],
  ['a newline', 'Book\nclub'],
  ['U+200E (left-to-right mark)', 'Book\u200eclub'],
  ['U+2028 (line separator)', 'Book\u2028club'],
  ['a leading U+FEFF', '\ufeffBook club'],
  ['201 code points', '\u{1f33b}'.repeat(201)],
]

/** The longest community label that is a name by the mention report's `names` rule: 200 code points. */
export const LONGEST_ROOM_NAME = '\u{1f33b}'.repeat(200)
