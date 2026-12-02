/**
 * Agent connect, backlog 3 Part T5: how the agent chat with a mention report in e2e/lib/agent-connect-screens.mention.json
 * is drawn from props, for the catalogue test (screenCatalogue.test.tsx). Test support, not a test: the manifest names
 * each state, its canvas frame and the words it shows; this file says which view and props draw it.
 */
import React from 'react'

import { AgentChatHeaderTitle } from '../../components/AgentChatHeaderTitle'
import AgentChatView, { type AgentChatViewMessage, type AgentChatViewReport } from '../../screens/AgentChatView'

const none = () => undefined
const formatTime = (iso: string) => iso.slice(11, 16)

// Frame 27, as the canvas draws it: made-up names only.
const CHAT: AgentChatViewMessage[] = [
  { id: 'm1', mine: true, text: "Summarise my notes from Tuesday's lecture.", at: '2026-11-27T10:38:00.000Z' },
  {
    id: 'm2',
    mine: false,
    text: "Here is a summary of Tuesday's lecture notes: three themes, and two open questions for Thursday.",
    at: '2026-11-27T10:38:30.000Z',
  },
  { id: 'm3', mine: true, text: 'Thanks. Keep it for the study group.', at: '2026-11-27T10:40:00.000Z' },
  { id: 'm4', mine: false, text: 'Saved to Education.', at: '2026-11-27T10:40:20.000Z' },
]
const MENTION: AgentChatViewReport = {
  id: 'urn:uuid:00000000-0000-4000-8000-000000000401',
  member: 'Noor Haddad',
  room: 'Campus notes',
  count: 1,
  replied: false,
  at: '2026-11-27T10:39:10.000Z',
}

const chat = (reports: AgentChatViewReport[]) => (
  <>
    {/* The stack's header, as the screen sets it (F3). */}
    <AgentChatHeaderTitle name="Notes helper" ownerName="Ada" onOpenDetails={none} />
    <AgentChatView
      name="Notes helper"
      messages={CHAT}
      reports={reports}
      state="connected"
      stopped={false}
      onSend={none}
      formatTime={formatTime}
    />
  </>
)

export const SCREEN_STATES: Record<string, () => React.ReactElement> = {
  'agent-chat-mention': () => chat([MENTION]),
  'agent-chat-mention-replied': () => chat([{ ...MENTION, count: 3, replied: true }]),
}
