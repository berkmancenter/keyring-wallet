/**
 * Your profile (12-05) with its readers' rows (HCP connections, never drawn as AI agents), their notice lines, the
 * HCP Revoke sheet (backlog Section C, U2) and the notes' delete sheet and outcomes, drawn from props for the
 * screen catalogue (screenCatalogue.test.tsx), one per entry of e2e/lib/agent-connect-screens.hcp-list.json. Test
 * support, not a test.
 */
import React from 'react'

import type { HcpRevokeResult } from '../../hcp/revoke'
import HcpRevokeSheet from '../../hcp/screens/HcpRevokeSheet'
import { hcpHandle } from '../../hcp/status'
import type { HcpConnection } from '../../hcp/types'
import MemoryAccessRow from '../../components/MemoryAccessRow'
import ProfileNoteDeleteSheet from '../../screens/ProfileNoteDeleteSheet'
import YourProfileView, { type ProfileNote } from '../../screens/YourProfileView'

import { HCP_WORD_SOURCE } from './hcpWordSource'
import type { WordSource } from './wordSource'

const none = () => undefined

/** The time the sample statuses are read at. */
export const HCP_LIST_NOW = new Date('2026-11-27T13:00:00.000Z')
/** The fixtures' time format: the hour and minute of the instant, in UTC. */
export const formatSampleTime = (iso: string) => iso.slice(11, 16)

// Sample data, as frames 52 and 55 draw it: made-up names only.
export const HCP_CONNECTED: HcpConnection = {
  id: 'did:key:z6MkNotes',
  name: 'Notes helper',
  grantId: 'urn:uuid:3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b',
  threadId: 'urn:uuid:7c2a9e41-5b3d-4f6a-8e1c-0a9b8d7c6e51',
  approvedAt: '2026-11-27T10:30:00.000Z',
  expiresAt: '2026-11-27T14:30:00.000Z',
}

export const HCP_EXPIRED: HcpConnection = {
  id: 'did:key:z6MkTravel',
  name: 'Travel agent',
  grantId: 'urn:uuid:0b6f3e2d-1c4a-4e5f-9a8b-7c6d5e4f3a2b',
  threadId: 'urn:uuid:5e4d3c2b-1a09-4f8e-8d7c-6b5a49382716',
  approvedAt: '2026-11-27T06:00:00.000Z',
  expiresAt: '2026-11-27T10:00:00.000Z',
}

const REVOKED_AT = '2026-11-27T14:01:00.000Z'

/**
 * The connected sample, revoked, with each of the three notices of frame 55, and with nothing disclosed ("Revoked."
 * alone, which no frame draws).
 */
export const HCP_REVOKED: Record<'telling' | 'told' | 'notTold' | 'nothingDisclosed', HcpConnection> = {
  telling: { ...HCP_CONNECTED, revokedAt: REVOKED_AT, notice: { state: 'telling' } },
  told: { ...HCP_CONNECTED, revokedAt: REVOKED_AT, notice: { state: 'told', at: '2026-11-27T14:02:00.000Z' } },
  notTold: {
    ...HCP_CONNECTED,
    revokedAt: REVOKED_AT,
    notice: { state: 'notTold', usableUntil: '2026-11-27T14:17:00.000Z' },
  },
  nothingDisclosed: { ...HCP_CONNECTED, revokedAt: REVOKED_AT, notice: { state: 'nothingDisclosed' } },
}

// Notes on the profile: made-up words only.
const NOTE_1: ProfileNote = { id: 'urn:uuid:note-1', text: 'I prefer short answers.' }
const NOTE_2: ProfileNote = { id: 'urn:uuid:note-2', text: 'I study biology.' }

/** Kept connected ("Keep it connected"), and stored with no name: "An app you approved". */
export const HCP_KEPT: HcpConnection = { ...HCP_CONNECTED, id: 'did:key:z6MkKept', name: '', persistence: 'persistent' }

// Your profile, with these notes (none by default) and these connections as its readers; each note with its Delete, and
// "Delete all notes" under them, as the screen draws them.
const list = (
  connections: HcpConnection[],
  notes: ProfileNote[] = [],
  deletes: Pick<React.ComponentProps<typeof YourProfileView>, 'deleteFailed' | 'deleteAllPartly'> = {}
) => (
  <YourProfileView
    notes={notes}
    onAddNote={none}
    onDeleteNote={none}
    onDeleteAll={none}
    onDeleteAllTryAgain={none}
    {...deletes}
    readers={connections.length}
    readerRows={connections.map((c) => (
      <MemoryAccessRow
        key={hcpHandle(c)}
        connection={c}
        now={HCP_LIST_NOW}
        formatTime={formatSampleTime}
        onOpen={none}
        onRevoke={none}
        onWhatItSaw={none}
      />
    ))}
  />
)

const sheet = (result: HcpRevokeResult) => (
  <HcpRevokeSheet name="Notes helper" onRevoke={async () => result} onKeep={none} onDone={none} />
)

export const SCREEN_STATES: Record<string, () => React.ReactElement> = {
  'hcp-list': () => list([HCP_CONNECTED, HCP_EXPIRED]),
  // "Telling…" shows for 10 s from the revoke, or from when it is drawn if that is earlier (HCP_TELLING_LATER_MS): the
  // tests' fixed clock (jestSetup.js, 2024-01-01) is before REVOKED_AT, so it is measured from the draw.
  'hcp-list-revoked-telling': () => list([HCP_REVOKED.telling]),
  // No confirmation 10 s after the revoke: the site will be told when it is next online. A revoke long before any clock.
  'hcp-list-revoked-telling-later': () => list([{ ...HCP_REVOKED.telling, revokedAt: '2000-01-01T00:00:00.000Z' }]),
  'hcp-list-revoked-told': () => list([HCP_REVOKED.told]),
  'hcp-list-revoked-not-told': () => list([HCP_REVOKED.notTold]),
  'hcp-list-revoked-nothing-disclosed': () => list([HCP_REVOKED.nothingDisclosed]),
  'your-profile-notes': () => list([], [NOTE_1]),
  'your-profile-note-delete-failed': () =>
    list([], [NOTE_1, NOTE_2], {
      deleteFailed: new Set([NOTE_1.id]),
      deleteAllPartly: { done: 1, count: 3 },
    }),
  'your-profile-note-delete': () => <ProfileNoteDeleteSheet what={{ kind: 'one' }} onConfirm={none} onCancel={none} />,
  'your-profile-delete-all': () => (
    <ProfileNoteDeleteSheet what={{ kind: 'all', count: 2 }} onConfirm={none} onCancel={none} />
  ),
  'your-profile-kept': () => list([HCP_KEPT]),
  'your-profile-failed': () => (
    <YourProfileView notesFailed onNotesTryAgain={none} onAddNote={none} readersFailed onReadersTryAgain={none} />
  ),
  'hcp-revoke': () => sheet({ ok: true, connection: HCP_REVOKED.telling }),
  'hcp-revoke-unreachable': () =>
    sheet({ ok: false, unreachable: true, message: { key: 'RevokeUnreachable', params: { name: 'Notes helper' } } }),
}

export const WORD_SOURCES: WordSource[] = [HCP_WORD_SOURCE]
