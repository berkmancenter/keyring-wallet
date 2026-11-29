/**
 * Agent connect, steps 7.13 and 7.14: the composer's "+" sheet and the mention insert (canvas frames 31 to 33), drawn
 * from props for the screen catalogue (screenCatalogue.test.tsx): e2e/lib/agent-connect-screens.composer.json lists
 * the states. Test support, not a test. The props are built from the seam's own types (`RoomAgents`,
 * `RoomMentionable`), so a change to the shape fails to compile here before it can mislead a test. Made-up names only,
 * as the canvas draws them.
 */
import React from 'react'

import type { RoomAgents } from '../../../rooms/components/AgentRoomSection'
import ComposerMoreSheet from '../../../rooms/components/ComposerMoreSheet'
import type { RoomMentionable } from '../../../rooms/components/MentionSuggestions'
import { RoomComposer } from '../../../rooms/components/RoomComposer'

const none = () => undefined

/** The owner's agent in the room, with the handle frame 31 draws. */
export const NOTES_HELPER_MENTION: RoomMentionable = {
  agentId: 'agent-notes-helper',
  name: 'Notes helper',
  handle: 'notes-helper-7f3k',
}
/** A second agent of the owner's in the room, so a filter has something to leave out. */
export const INBOX_TRIAGE_MENTION: RoomMentionable = {
  agentId: 'agent-inbox-triage',
  name: 'Inbox triage',
  handle: 'inbox-triage-2qa9',
}

/** What `useRoomAgents` gives for an open room whose community said yes, with an agent that can be added. */
export const COMPOSER_ROOM: RoomAgents = {
  offered: true,
  setting: 'yes',
  persona: 'Ada at Example College',
  tier: 'open',
  inRoom: [],
  addable: [{ agentId: 'agent-notes-helper', name: 'Notes helper', memoryNames: ['Education'], widens: null }],
}

/** The "+" sheet as the composer opens it from a hook result. */
export const moreSheet = (room: RoomAgents) => (
  <ComposerMoreSheet
    showAddAgent={room.addable.length > 0}
    setting={room.setting}
    tier={room.tier}
    onAddFile={none}
    onAddAgent={none}
    onClose={none}
  />
)

const composer = (draft: string) => (
  <RoomComposer
    onSend={() => true}
    canAttach
    draft={draft}
    mentionables={[NOTES_HELPER_MENTION, INBOX_TRIAGE_MENTION].map(({ name, handle }) => ({ name, handle }))}
    moreSheet={{ showAddAgent: true, setting: 'yes', tier: 'open', onAddAgent: none }}
  />
)

export const SCREEN_STATES: Record<string, () => React.ReactElement> = {
  'composer-plus': () => moreSheet(COMPOSER_ROOM),
  'composer-plus-refused': () => moreSheet({ ...COMPOSER_ROOM, setting: 'notStated' }),
  // Frame 31's body, the whole handle as the insert leaves it, then the owner's words.
  'composer-mention': () => composer('@notes-helper-7f3k summarise my notes from Tuesday for the group.'),
  'composer-mention-suggestions': () => composer('@no'),
}
