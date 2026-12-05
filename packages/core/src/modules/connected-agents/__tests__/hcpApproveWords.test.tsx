/**
 * The memory-access approval screen's rows in Keyring's words, made from each effect's detail (VTI hcp.md §5.1), not
 * the VTA's summaries: the operator line only when an operator is configured, and "1 hour" / "2 hours" for durations.
 * The request's effects are those a live VTA sent (the C6 replay's), the operator not configured.
 */
import { fireEvent, render, within } from '@testing-library/react-native'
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

/** An hour before the grant's end: the "For" line says "1 hour". */
const NOW = Date.parse(GRANT_EXPIRES_AT) - 60 * 60 * 1000

/**
 * What the screen draws, with Details opened: the three main lines (`main`), any row still on the main screen
 * (`rows`), and the rows under Details (`folded`), each as its lines.
 */
const drawn = (effects: Record<string, unknown>[], withFormat = true) => {
  const tree = render(
    <BasicAppContext>
      <HcpApproveView
        name="Notes helper"
        view={viewOf(effects)}
        confirm={async () => true}
        onApprove={() => undefined}
        formatTime={withFormat ? formatTime : undefined}
        now={() => NOW}
      />
    </BasicAppContext>
  )
  const id = (key: string) => testIdWithKey(key)
  const main = ['HcpApproveWants', 'HcpApproveReads', 'HcpApproveUntil'].flatMap((key) =>
    tree.queryAllByTestId(id(key)).map((r) => textsOf(r))
  )
  fireEvent.press(tree.getByTestId(id('HcpApproveDetailsToggle')))
  const folded = within(tree.getByTestId(id('HcpApproveDetails'))).queryAllByTestId(id('HcpApproveRow'))
  const rows = tree.getAllByTestId(id('HcpApproveRow')).filter((r) => !folded.includes(r))
  return { main, rows: rows.map((r) => textsOf(r)), folded: folded.map((r) => textsOf(r)) }
}
/** The folded rows, in order: the client's, the copy rule's, the directives'. */
const rowsOf = (effects: Record<string, unknown>[], withFormat = true) => drawn(effects, withFormat).folded

describe('the memory-access approval screen’s rows', () => {
  it('are in Keyring’s words, from each effect’s detail: three main lines, and the rest under Details', () => {
    expect(drawn(liveEffects())).toEqual({
      main: [
        [en('ApproveSiteWants', { site: 'Notes helper', description: 'Carry out a task you asked the agent to do' })],
        [en('ApproveReads', { what: 'preferences' })],
        [en('ApproveForHour')],
      ],
      rows: [],
      folded: [
        [en('ApproveClientName', { name: 'Agent helper', key: shortClientId(CLIENT_VID) }), en('ApproveShowFullId')],
        [en('ApproveKeepHour')],
        [en('ApproveNoDirectives')],
      ],
    })
  })

  it('leave out the operator line when no operator is configured, and show none of the VTA’s own words', () => {
    const { main, rows, folded } = drawn(liveEffects())
    const lines = [...main, ...rows, ...folded].flat()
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
    expect(rowsOf(liveEffects({ maxUseSeconds: seconds }))[1]).toEqual([words])
  })

  // control: what Keyring cannot word from a detail stays the VTA's summary, never dropped.
  it('control: keep the summary of a kind Keyring does not know, and of a detail that does not read', () => {
    const effects: Record<string, unknown>[] = [
      ...liveEffects(),
      { kind: 'hcpSomethingNew', summary: 'Something new.', detail: { x: 1 } },
    ]
    effects[5] = { ...effects[5], detail: { followsDirectives: 'yes' } }
    // Both stay on the main screen, never folded away: Keyring could not word them.
    const { rows, folded } = drawn(effects)
    expect(rows).toEqual([['The agent does not say it follows your directives.'], ['Something new.']])
    expect(folded).toHaveLength(2)
  })

  // The length needs no clock: with no formatter for times the "For" line still reads, and no line says until when.
  it('say how long with no formatter too, and never "Until:"', () => {
    const { main, rows } = drawn(liveEffects(), false)
    expect(main).toContainEqual([en('ApproveForHour')])
    expect(main.flat().some((line) => line.startsWith('Until:'))).toBe(false)
    expect(rows).toEqual([])
  })

  // control: a term Keyring cannot say as a length (an end already past) keeps the summary as sent, as before.
  it('control: keep the term summary when the end is not ahead', () => {
    const effects = liveEffects()
    effects[4] = {
      ...effects[4],
      detail: { expiresAt: new Date(NOW - 60_000).toISOString(), persistence: 'temporary' },
    }
    const { main, rows } = drawn(effects, false)
    expect(main.flat().some((line) => line.startsWith('For:'))).toBe(false)
    expect(rows).toEqual([[liveEffects()[4].summary]])
  })
})
