/**
 * The memory-access approval screen's rows in Keyring's words, made from each effect's detail (VTI hcp.md §5.1), not
 * the VTA's summaries: the operator line only when an operator is configured, and "1 hour" / "2 hours" for durations.
 * The request's effects are those a live VTA sent (the C6 replay's), the operator not configured.
 */
import { render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import { readHcpEffects } from '../hcp/approvals'
import { hcpApproveView } from '../hcp/approveView'
import { hcpText } from '../hcp/copy'
import HcpApproveView from '../hcp/screens/HcpApproveView'
import { shortClientId } from '../hcp/screens/approveRows'
import { CLIENT_VID, GRANT_EXPIRES_AT, hcpApproval, THREAD } from '../hcp/__tests__/fixtures/hcpApproval'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const en = (key: Parameters<typeof hcpText>[0], params?: Record<string, string>) => hcpText(key, 'en', params)
const formatTime = (iso: string) => `LOCAL(${iso})`

/** The effects as a live VTA wrote them, with no operator configured (the C6 replay's wording). */
const liveEffects = (over: { operator?: unknown; maxUseSeconds?: number } = {}) => [
  {
    kind: 'hcpClient',
    summary: `Agent helper (${CLIENT_VID}), operated by Client Operator not configured, asks to use your context.`,
    detail: {
      clientId: CLIENT_VID,
      name: 'Agent helper',
      operator: 'operator' in over ? over.operator : { id: CLIENT_VID, name: 'Client Operator not configured' },
    },
  },
  {
    kind: 'hcpCategory',
    summary: 'read: preferences.',
    detail: { actions: ['read'], category: 'preferences', description: 'preferences' },
  },
  {
    kind: 'hcpPurpose',
    summary: 'For: Carry out a task you asked the agent to do.',
    detail: {
      description: 'Carry out a task you asked the agent to do',
      purpose: 'https://registry.trustoverip.org/dtg/purpose/task-execution/1',
    },
  },
  {
    kind: 'hcpUseUntil',
    summary: `The agent may use a copy of what it reads for at most ${(over.maxUseSeconds ?? 3600) / 60} minutes.`,
    detail: { maxUseSeconds: over.maxUseSeconds ?? 3600 },
  },
  {
    kind: 'hcpGrantTerm',
    summary: `Temporary: lasts 1 hours from your approval, ending by ${GRANT_EXPIRES_AT} at the latest.`,
    detail: { expiresAt: GRANT_EXPIRES_AT, persistence: 'temporary' },
  },
  {
    kind: 'hcpDirectives',
    summary: 'The agent does not say it follows your directives.',
    detail: { followsDirectives: false },
  },
]

const viewOf = (effects: Record<string, unknown>[]) => {
  const read = readHcpEffects(hcpApproval({ effects }))
  if (!read) throw new Error('effects not read')
  return hcpApproveView('Notes helper', read, THREAD)
}

/** Every string drawn under `node`, icons left out. */
const textsOf = (node: unknown, out: string[] = []): string[] => {
  if (node == null) return out
  if (typeof node === 'string') {
    if (!/^\p{Co}+$/u.test(node)) out.push(node)
    return out
  }
  if (Array.isArray(node)) {
    node.forEach((child) => textsOf(child, out))
    return out
  }
  const children = (node as { children?: unknown }).children
  if (children) textsOf(children, out)
  return out
}

const rowsOf = (effects: Record<string, unknown>[], withFormat = true) => {
  const tree = render(
    <BasicAppContext>
      <HcpApproveView
        name="Notes helper"
        view={viewOf(effects)}
        confirm={async () => true}
        onApprove={() => undefined}
        formatTime={withFormat ? formatTime : undefined}
      />
    </BasicAppContext>
  )
  return tree.getAllByTestId(testIdWithKey('HcpApproveRow')).map((r) => textsOf(r))
}

describe('the memory-access approval screen’s rows', () => {
  it('are in Keyring’s words, from each effect’s detail', () => {
    expect(rowsOf(liveEffects())).toEqual([
      [en('ApproveClientName', { name: 'Agent helper', key: shortClientId(CLIENT_VID) }), en('ApproveShowFullId')],
      [en('ApproveCanRead', { what: 'preferences' })],
      [en('ApprovePurpose', { why: 'Carry out a task you asked the agent to do' })],
      [en('ApproveKeepHour')],
      [en('ApproveTermEnds', { time: formatTime(GRANT_EXPIRES_AT) })],
      [en('ApproveNoDirectives')],
    ])
  })

  it('leave out the operator line when no operator is configured, and show none of the VTA’s own words', () => {
    const lines = rowsOf(liveEffects()).flat()
    const all = lines.join('\n')
    expect(all).not.toMatch(/not configured|operated by/i)
    expect(all).not.toMatch(/\b1 hours\b/)
    expect(all).not.toContain('60 minutes')
    // No line is a summary as the VTA sent it.
    for (const effect of liveEffects()) expect(lines).not.toContain(effect.summary)
  })

  // control: an operator that is configured is named.
  it('control: name an operator that is configured', () => {
    const [client] = rowsOf(liveEffects({ operator: { id: 'did:web:labs.example', name: 'Example Labs' } }))
    expect(client).toContain(en('ApproveRunBy', { operator: 'Example Labs' }))
    // A text operator is a name; one given only by an id gives no line.
    expect(rowsOf(liveEffects({ operator: 'Example Labs' }))[0]).toContain(
      en('ApproveRunBy', { operator: 'Example Labs' })
    )
    expect(rowsOf(liveEffects({ operator: { id: 'did:web:labs.example' } }))[0]).toHaveLength(2)
    expect(rowsOf(liveEffects({ operator: 'Client Operator not configured' }))[0]).toHaveLength(2)
  })

  it.each([
    [1, 'It can keep what it reads for up to 1 second after reading it.'],
    [90, 'It can keep what it reads for up to 90 seconds after reading it.'],
    [60, 'It can keep what it reads for up to 1 minute after reading it.'],
    [600, 'It can keep what it reads for up to 10 minutes after reading it.'],
    [3600, 'It can keep what it reads for up to 1 hour after reading it.'],
    [7200, 'It can keep what it reads for up to 2 hours after reading it.'],
  ])('say %i seconds as "%s"', (seconds, words) => {
    expect(rowsOf(liveEffects({ maxUseSeconds: seconds }))[3]).toEqual([words])
  })

  // control: what Keyring cannot word from a detail stays the VTA's summary, never dropped.
  it('control: keep the summary of a kind Keyring does not know, and of a detail that does not read', () => {
    const effects: Record<string, unknown>[] = [
      ...liveEffects(),
      { kind: 'hcpSomethingNew', summary: 'Something new.', detail: { x: 1 } },
    ]
    effects[5] = { ...effects[5], detail: { followsDirectives: 'yes' } }
    const rows = rowsOf(effects)
    expect(rows[5]).toEqual(['The agent does not say it follows your directives.'])
    expect(rows[6]).toEqual(['Something new.'])
  })

  // control: with no formatter for the end, the term row is the summary as sent.
  it('control: keep the term summary when there is no way to show the end on this phone', () => {
    expect(rowsOf(liveEffects(), false)[4]).toEqual([liveEffects()[4].summary])
  })
})
