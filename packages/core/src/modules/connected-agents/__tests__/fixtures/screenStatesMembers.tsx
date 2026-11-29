/**
 * The members tab's Agents section and an agent's identity sheet (step 7.14; canvas frames 14, 38 to 40), drawn from
 * props for the screen catalogue: e2e/lib/agent-connect-screens.members.json lists them. Views only: the props are
 * shaped as the seam gives `useMemberListAgents` and `useAgentIdentity` (backlog 3 Section B), and nothing here is
 * reachable from the app. Made-up names only, as the canvas draws them.
 */
import React from 'react'

import AgentsSection, { AgentRow } from '../../../rooms/components/AgentsSection'
import AgentIdentityBody, { AgentIdentity } from '../../screens/AgentIdentityBody'

import { answersRow } from './screenStatesAnswers'

const none = () => undefined

export const OWN_ROW: AgentRow = {
  did: 'did:key:z6MkNotesHelperAgentKey7f3k',
  name: 'Notes helper',
  handle: 'notes-helper-7f3k',
  owner: 'Ada',
  agentId: 'agent-notes',
}

export const OTHER_ROW: AgentRow = {
  did: 'did:key:z6MkStudyHelperAgentKey2c9d',
  name: 'Study helper',
  handle: 'study-helper-2c9d',
  owner: 'Noor Haddad',
}

export const OWN: Extract<AgentIdentity, { kind: 'own' }> = {
  kind: 'own',
  agentId: 'agent-notes',
  name: 'Notes helper',
  handle: 'notes-helper-7f3k',
  owner: 'Ada',
}

export const VERIFIED: Extract<AgentIdentity, { kind: 'verified' }> = {
  kind: 'verified',
  name: 'Notes helper',
  owner: 'Ada',
  handle: 'notes-helper-7f3k',
  did: 'did:key:z6MkNotesHelperAgentKey7f3k',
}

export const UNVERIFIED: Extract<AgentIdentity, { kind: 'unverified' }> = {
  kind: 'unverified',
  did: 'did:key:z6MkNotesHelperAgentKey7f3k',
  calledName: 'Notes helper',
}

export const SCREEN_STATES: Record<string, () => React.ReactElement> = {
  'room-members-agents': () => <AgentsSection own={[OWN_ROW]} others={[OTHER_ROW]} onOpen={none} />,
  'agent-sheet-own': () => <AgentIdentityBody identity={OWN} answersOthers={answersRow()} />,
  'other-agent-verified': () => <AgentIdentityBody identity={VERIFIED} />,
  'other-agent-unknown': () => <AgentIdentityBody identity={UNVERIFIED} />,
  'room-members-agents-own-only': () => <AgentsSection own={[OWN_ROW]} others={[]} onOpen={none} />,
}
