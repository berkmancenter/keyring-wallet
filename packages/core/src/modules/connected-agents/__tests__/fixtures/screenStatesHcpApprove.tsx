/**
 * The HCP approve flow's states (backlog Section C, U1), drawn from props for the screen catalogue
 * (screenCatalogue.test.tsx), one per entry of e2e/lib/agent-connect-screens.hcp-approve.json. Test support, not a test.
 *
 * `cancelled` has no drawing: the view draws nothing for it (the caller has closed), so there is no marker to find.
 */
import React from 'react'

import type { HcpApproveFailure, HcpApproveState } from '../../hcp/approveFlow'
import HcpConnectFlowView from '../../hcp/screens/HcpConnectFlowView'
import type { HcpApprovalView } from '../../hcp/types'

import { HCP_WORD_SOURCE } from './hcpWordSource'
import type { WordSource } from './wordSource'

const none = () => undefined
const yes = async () => true

// Sample data: made-up names only. The rows are the VTA's six §5.1 effect summaries (client, category, purpose,
// use-until, grant term, directives), data rather than words; Keyring's own "not signing in" line is `notSignIn`.
export const HCP_APPROVAL_VIEW: HcpApprovalView = {
  title: { key: 'ApproveTitle', params: { name: 'Notes helper' } },
  rows: [
    'Operated by Example Labs.',
    'It can read your general preferences.',
    'To personalise its answers for you.',
    'A copy may be used for 15 minutes after reading.',
    'For 4 hours, until 14:30.',
    'It follows the instructions you give it about answering.',
  ],
  readable: {
    client: { row: 0, name: 'Notes helper', clientId: 'did:key:z6MkNotes' },
    term: { row: 4, expiresAt: '2026-11-27T14:30:00Z' },
  },
  warning: { key: 'ApproveStartedYourself' },
  notSignIn: { key: 'ApproveNotSignIn' },
  approve: { key: 'Approve' },
  clientVid: 'did:key:z6MkNotes',
  grantId: 'urn:uuid:3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b',
  threadId: 'urn:uuid:7c2a9e41-5b3d-4f6a-8e1c-0a9b8d7c6e51',
  expiresAt: '2026-11-27T14:30:00Z',
  operator: { name: 'Example Labs' },
  persistence: 'temporary',
  maxUseSeconds: 15 * 60,
}

/** The same request naming no purpose: the VTA's `choose: true` purposes as `purposesAllowed`. */
export const HCP_APPROVAL_VIEW_NO_PURPOSE: HcpApprovalView = {
  ...HCP_APPROVAL_VIEW,
  rows: HCP_APPROVAL_VIEW.rows.filter((_, i) => i !== 2),
  readable: { ...HCP_APPROVAL_VIEW.readable, term: { ...HCP_APPROVAL_VIEW.readable.term, row: 3 } },
  purposesAllowed: {
    key: 'ApproveAllowsPurposes',
    params: { name: 'Notes helper' },
    rows: ['To personalise its answers for you.', 'To do the tasks you ask of it.'],
  },
}

/**
 * The view as the flow gives it: each row with its effect's detail, so the screen words every row in Keyring's own
 * copy (the screen catalogue draws this one).
 */
const DETAILS: NonNullable<HcpApprovalView['details']> = [
  {
    kind: 'client',
    detail: { clientId: 'did:key:z6MkNotes', name: 'Notes helper', operator: { name: 'Example Labs' } },
  },
  {
    kind: 'category',
    detail: { category: 'general_preferences', description: 'general preferences', actions: ['read'] },
  },
  {
    kind: 'purpose',
    detail: {
      purpose: 'https://registry.trustoverip.org/dtg/purpose/personalisation/1',
      description: 'personalise its answers for you',
    },
  },
  { kind: 'useUntil', detail: { maxUseSeconds: 15 * 60 } },
  { kind: 'term', detail: { persistence: 'temporary', expiresAt: '2026-11-27T14:30:00Z' } },
  { kind: 'directives', detail: { followsDirectives: true } },
]
export const HCP_APPROVAL_VIEW_WORDED: HcpApprovalView = { ...HCP_APPROVAL_VIEW, details: DETAILS }
export const HCP_APPROVAL_VIEW_NO_PURPOSE_WORDED: HcpApprovalView = {
  ...HCP_APPROVAL_VIEW_NO_PURPOSE,
  details: DETAILS.filter((_, i) => i !== 2),
}

/** Four hours before the views' end (2026-11-27T14:30:00Z): the "For" line reads "4 hours". */
const NOW = () => Date.parse('2026-11-27T10:30:00Z')

// `until` null: Done before the grant's own end is known, which says how long ("Notes helper can read your profile for 4 hours").
const flow = (state: HcpApproveState, fromOwnScan = false, until: string | null = '14:30') => (
  <HcpConnectFlowView
    state={state}
    name="Notes helper"
    {...(until ? { until } : {})}
    formatTime={() => '14:30'}
    confirm={yes}
    onApprove={none}
    onSubmitNumber={none}
    onCancel={none}
    onClose={none}
    onSeeDetails={none}
    fromOwnScan={fromOwnScan}
    lockKind="faceId"
    now={NOW}
  />
)
const failed = (message: HcpApproveFailure) => flow({ state: 'failed', error: 'sample', message })

export const SCREEN_STATES: Record<string, () => React.ReactElement> = {
  'hcp-approve-idle': () => flow({ state: 'idle' }),
  'hcp-approve-waiting': () => flow({ state: 'waiting' }),
  'hcp-approve-number': () => flow({ state: 'numberEntry' }),
  'hcp-approve-approve': () => flow({ state: 'approve', view: HCP_APPROVAL_VIEW_WORDED }),
  'hcp-approve-approve-no-purpose': () => flow({ state: 'approve', view: HCP_APPROVAL_VIEW_NO_PURPOSE_WORDED }),
  // Details opened (the manifest's step presses it); then the person's own scan, closed and opened.
  'hcp-approve-approve-details': () => flow({ state: 'approve', view: HCP_APPROVAL_VIEW_WORDED }),
  'hcp-approve-approve-own-scan': () => flow({ state: 'approve', view: HCP_APPROVAL_VIEW_WORDED }, true),
  'hcp-approve-approve-own-scan-details': () => flow({ state: 'approve', view: HCP_APPROVAL_VIEW_WORDED }, true),
  'hcp-approve-approving': () => flow({ state: 'approving', view: HCP_APPROVAL_VIEW_WORDED }),
  'hcp-approve-approved': () => flow({ state: 'approved', view: HCP_APPROVAL_VIEW }),
  'hcp-approve-approved-for': () => flow({ state: 'approved', view: HCP_APPROVAL_VIEW }, false, null),
  'hcp-approve-expired': () => flow({ state: 'expired', message: { key: 'CodeExpiredStartAgain' } }),
  'hcp-approve-wrong-number': () => flow({ state: 'wrongNumber', message: { key: 'WrongNumberWhereStarted' } }),
  'hcp-approve-locked': () => flow({ state: 'locked', minutes: 3, message: { key: 'Locked', params: { n: '3' } } }),
  'hcp-approve-failed-not-approved': () => failed({ key: 'ApproveNotApprovedStartAgain' }),
  'hcp-approve-failed-not-recorded': () => failed({ key: 'ApproveNotRecorded', params: { name: 'Notes helper' } }),
  'hcp-approve-failed-declined': () => failed({ key: 'ApproveDeclined' }),
  'hcp-approve-failed-answered-elsewhere': () => failed({ key: 'ApproveAnsweredElsewhere' }),
}

export const WORD_SOURCES: WordSource[] = [HCP_WORD_SOURCE]
