/**
 * "What <name> saw" on the HCP lane (step 7.29, C4; backlog 4 part 11), drawn from props for the screen catalogue
 * (screenCatalogue.test.tsx), one per entry of e2e/lib/agent-connect-screens.hcp-what-it-saw.json. Each view is the
 * real view model's (`hcpWhatItSawView`) over sample reads, so a drawing cannot show what the model never gives. Test
 * support, not a test.
 */
import React from 'react'

import type { HcpCallOutcome } from '../../hcp/vtaPort'
import HcpWhatItSawView from '../../hcp/screens/HcpWhatItSawView'
import type { HcpAuditEvent, HcpAuditRead } from '../../hcp/whatItSaw/audit'
import type { HcpClientSummary } from '../../hcp/whatItSaw/summary'
import { hcpWhatItSawView, type HcpWhatItSawResult } from '../../hcp/whatItSaw/view'

import { HCP_WHAT_IT_SAW_WORD_SOURCE } from './hcpWordSource'
import type { WordSource } from './wordSource'

/** The time the samples are read at: before the summary's `usableUntil`. */
export const WHAT_IT_SAW_NOW = new Date('2026-11-27T11:50:00.000Z')
/** The fixtures' time format: the hour and minute of the instant, in UTC. */
export const formatSampleTime = (iso: string) => iso.slice(11, 16)

// Sample data, as frame 53 draws it: made-up names and ids only.
export const WHAT_IT_SAW_AGENT = { name: 'Notes helper', grantIds: ['urn:uuid:3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b'] }
const GRANT = WHAT_IT_SAW_AGENT.grantIds[0]
// The D44 IRIs as the VTA sends them (kebab-case `<name>`; VTI 1cb1ab7f0a's golden reads `task-execution/1`).
const PERSONALISATION = 'https://registry.trustoverip.org/dtg/purpose/personalisation/1'
const TASK_EXECUTION = 'https://registry.trustoverip.org/dtg/purpose/task-execution/1'

const event = (n: number, eventType: string, timestamp: string, extra: Partial<HcpAuditEvent> = {}): HcpAuditEvent => ({
  eventId: `urn:uuid:00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  eventType,
  timestamp,
  grantId: GRANT,
  categories: [],
  purpose: null,
  outcome: null,
  ...extra,
})

/** Oldest first, as the audit log gives them: connected, then two reads (frame 53). */
export const WHAT_IT_SAW_EVENTS: HcpAuditEvent[] = [
  event(1, 'grant.issued', '2026-11-27T11:05:00.000Z'),
  event(2, 'context.read', '2026-11-27T11:20:00.000Z', {
    categories: ['general_preferences'],
    purpose: PERSONALISATION,
  }),
  event(3, 'context.read', '2026-11-27T11:42:00.000Z', {
    categories: ['coordination_context'],
    purpose: TASK_EXECUTION,
  }),
]

/** Then revoked, and told (the rows frame 53's note names). */
const REVOKED_EVENTS: HcpAuditEvent[] = [
  ...WHAT_IT_SAW_EVENTS,
  event(4, 'grant.revoked', '2026-11-27T11:48:00.000Z'),
  // Delivered, read by this grant (trust-tasks #1408), with VTI #2935's `attempts` and `lastUseUntil` in `data`.
  event(5, 'revocation.notified', '2026-11-27T11:49:00.000Z', {
    outcome: 'delivered',
    data: { outcome: 'delivered', attempts: 1, lastUseUntil: '2026-11-27T11:57:00.000Z' },
  }),
]

export const WHAT_IT_SAW_SUMMARY: HcpClientSummary = {
  retrievals: 2,
  categories: ['general_preferences', 'coordination_context'],
  lastAt: '2026-11-27T11:42:00.000Z',
  usableUntil: '2026-11-27T11:57:00.000Z',
}

const read = (events: HcpAuditEvent[], extra: Partial<HcpAuditRead> = {}): HcpAuditRead => ({
  events,
  cut: false,
  ...extra,
})
const summary = (value: HcpClientSummary | undefined): HcpCallOutcome<HcpClientSummary | undefined> => ({
  ok: true,
  value,
})

const view = (
  audit: HcpAuditRead,
  sum: HcpCallOutcome<HcpClientSummary | undefined>,
  now: Date = WHAT_IT_SAW_NOW
): HcpWhatItSawResult => hcpWhatItSawView(WHAT_IT_SAW_AGENT, audit, sum, now)

/** The sample views, by catalogue state. */
export const WHAT_IT_SAW_VIEWS: Record<string, HcpWhatItSawResult | undefined> = {
  'hcp-what-it-saw': view(read(WHAT_IT_SAW_EVENTS), summary(WHAT_IT_SAW_SUMMARY)),
  // After the revoke, `usableUntil` has passed: the summary drops "It can use what it read until".
  'hcp-what-it-saw-revoked': view(
    read(REVOKED_EVENTS),
    summary(WHAT_IT_SAW_SUMMARY),
    new Date('2026-11-27T12:30:00.000Z')
  ),
  'hcp-what-it-saw-empty': view(read([WHAT_IT_SAW_EVENTS[0]]), summary(undefined)),
  'hcp-what-it-saw-other-purpose': view(
    read([
      WHAT_IT_SAW_EVENTS[0],
      event(6, 'context.read', '2026-11-27T11:30:00.000Z', {
        categories: ['not_a_registered_category'],
        purpose: 'https://example.com/purpose/unknown',
      }),
    ]),
    summary({ ...WHAT_IT_SAW_SUMMARY, retrievals: 1, categories: ['not_a_registered_category'] })
  ),
  'hcp-what-it-saw-more': view(read(WHAT_IT_SAW_EVENTS, { cut: true }), summary(WHAT_IT_SAW_SUMMARY)),
  // The summary answered and the audit read could not reach the VTA after its first page.
  'hcp-what-it-saw-unreachable': view(
    read([WHAT_IT_SAW_EVENTS[0]], { failure: { ok: false, unreachable: true } }),
    summary(WHAT_IT_SAW_SUMMARY)
  ),
  'hcp-what-it-saw-refused': view(read([], { failure: { ok: false, refused: 'forbidden' } }), {
    ok: false,
    refused: 'forbidden',
  }),
  'hcp-what-it-saw-loading': undefined,
}

const none = () => undefined

const draw = (state: string): React.ReactElement => (
  <HcpWhatItSawView view={WHAT_IT_SAW_VIEWS[state]} formatTime={formatSampleTime} onRetry={none} />
)

export const SCREEN_STATES: Record<string, () => React.ReactElement> = Object.fromEntries(
  Object.keys(WHAT_IT_SAW_VIEWS).map((state) => [state, () => draw(state)])
)

export const WORD_SOURCES: WordSource[] = [HCP_WHAT_IT_SAW_WORD_SOURCE]
