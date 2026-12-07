/**
 * Agent connect, the HCP approve flow as views (backlog Section C, U1; canvas frame 50): HcpApproveView with its face
 * or fingerprint check, HcpConnectFlowView's one view per state, the HCP copy's language, and the catalogue's HCP word
 * source. Views only: nothing here runs the flow.
 */
import { act, fireEvent, render, renderHook, waitFor, within } from '@testing-library/react-native'
import { readFileSync } from 'fs'
import path from 'path'
import React from 'react'
import type * as reactI18next from 'react-i18next'

import { BasicAppContext } from '../../../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../../../utils/testable'
import { buildHcpWordSource, HCP_WORD_SOURCE } from '../../../__tests__/fixtures/hcpWordSource'
import {
  HCP_APPROVAL_VIEW,
  HCP_APPROVAL_VIEW_NO_PURPOSE,
  HCP_APPROVAL_VIEW_WORDED,
} from '../../../__tests__/fixtures/screenStatesHcpApprove'
import type { OwnerLockKind } from '../../../../trust-tasks/module/ownerConfirm'
import type { HcpApproveState } from '../../approveFlow'
import { HCP_COPY, hcpText } from '../../copy'
import type { HcpRowDetail } from '../../types'
import ConnectedView from '../../../screens/ConnectedView'
import HcpApproveView, { HcpApproveViewProps } from '../HcpApproveView'
import HcpConnectFlowView, { HcpConnectFlowViewProps } from '../HcpConnectFlowView'
import { cleanName, nameForLine, shortClientId } from '../approveRows'
import { hcpLanguageOf, useHcpCopy } from '../useHcpCopy'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const id = (key: string) => testIdWithKey(key)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)
const en = (key: Parameters<typeof hcpText>[0], params?: Record<string, string>) => hcpText(key, 'en', params)

/** Every string drawn under `node`, in order (a rendered JSON tree, or a test instance). */
const textsOf = (node: unknown, out: string[] = []): string[] => {
  if (node == null) return out
  if (typeof node === 'string') {
    // An icon draws as one private-use glyph: not text.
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

/** Opens "Details" once: pressed only while it is closed, so a second call keeps it open. */
const openDetails = (tree: ReturnType<typeof show>) => {
  if (!tree.queryByTestId(id('HcpApproveDetails'))) fireEvent.press(tree.getByTestId(id('HcpApproveDetailsToggle')))
  return tree.getByTestId(id('HcpApproveDetails'))
}

/**
 * The effect rows with Details open, in the view's row order for a view whose only folded row is the client's at 0 (or
 * none): the rows under Details first, then those still on the main screen.
 */
const effectRows = (tree: ReturnType<typeof show>) => {
  const folded = within(openDetails(tree)).queryAllByTestId(id('HcpApproveRow'))
  const main = tree.getAllByTestId(id('HcpApproveRow')).filter((row) => !folded.includes(row))
  return [...folded, ...main]
}

describe('HcpApproveView', () => {
  const approve = (over: Partial<HcpApproveViewProps> = {}) => {
    const props: HcpApproveViewProps = {
      name: 'Notes helper',
      view: HCP_APPROVAL_VIEW,
      confirm: jest.fn(async () => true),
      onApprove: jest.fn(),
      ...over,
    }
    return { props, tree: show(<HcpApproveView {...props} />) }
  }
  const press = (tree: ReturnType<typeof show>) => fireEvent.press(tree.getByTestId(id('HcpApproveButton')))
  const disabled = (tree: ReturnType<typeof show>) =>
    tree.getByTestId(id('HcpApproveButton')).props.accessibilityState.disabled

  it('with no detail to make the three lines from: the title, every other row verbatim, the warning, Details, then Approve', () => {
    const { tree } = approve()
    // The client's row is under Details (closed): the other five are on the main screen, as sent.
    expect(tree.getAllByTestId(id('HcpApproveRow'))).toHaveLength(5)
    expect(textsOf(tree.toJSON())).toEqual([
      en('ApproveSiteTitle', { site: 'Notes helper' }),
      ...HCP_APPROVAL_VIEW.rows.slice(1),
      en('ApproveStartedYourself'),
      'VtaLink.Details',
      en('Approve'),
    ])
    expect(tree.getByTestId(id('ConnectNotice')).props.accessibilityLabel).toBe(en('ApproveStartedYourself'))
    expect(tree.getByTestId(id('HcpApproveButton')).props.accessibilityLabel).toBe(en('Approve'))
    // Opened, Details holds the client's row with its key, and the not-signing-in line.
    expect(textsOf(openDetails(tree))).toEqual([
      HCP_APPROVAL_VIEW.rows[0],
      en('ApproveClientName', { name: 'Notes helper', key: 'did:key:z6MkNotes' }),
      en('ApproveShowFullId'),
      en('ApproveNotSignIn'),
    ])
  })

  describe('made simpler (12-05)', () => {
    // 2026-11-27T14:30:00Z is the worded view's end: four hours after this clock.
    const clock = () => Date.parse('2026-11-27T10:30:00Z')
    const formatTime = (iso: string) => `LOCAL(${iso})`
    const simple = (over: Partial<HcpApproveViewProps> = {}) =>
      approve({ view: HCP_APPROVAL_VIEW_WORDED, formatTime, now: clock, onDecline: jest.fn(), ...over })
    const FOR = en('ApproveForHours', { n: '4' })

    it('titles the screen with the name confirmed on the name step', () => {
      const { tree } = simple({ name: 'Riverside School' })
      expect(tree.getByText(en('ApproveSiteTitle', { site: 'Riverside School' }))).toBeTruthy()
      expect(en('ApproveSiteTitle', { site: 'Riverside School' })).toBe('Let “Riverside School” read your profile?')
    })

    // control: the agent's own name (the request's) is never the title, whatever it calls itself.
    it('control: not the name the agent gives itself', () => {
      const { tree } = simple({ name: 'Riverside School' })
      expect(tree.queryByText(en('ApproveSiteTitle', { site: 'Notes helper' }))).toBeNull()
    })

    it('shows the three lines, what the site says it wants, Reads and For, and no effect row on the main screen', () => {
      const { tree } = simple()
      expect(textsOf(tree.getByTestId(id('HcpApproveWants')))).toEqual([
        en('ApproveSiteWants', { site: 'Notes helper', description: 'personalise its answers for you' }),
      ])
      expect(textsOf(tree.getByTestId(id('HcpApproveReads')))).toEqual([
        en('ApproveReads', { what: 'general preferences' }),
      ])
      expect(textsOf(tree.getByTestId(id('HcpApproveUntil')))).toEqual([FOR])
      expect(FOR).toBe('For: 4 hours')
      expect(tree.queryAllByTestId(id('HcpApproveRow'))).toHaveLength(0)
    })

    /** The worded view with its purpose detail replaced (`undefined`: a purpose Keyring has no detail for). */
    const withPurpose = (detail: HcpRowDetail) => ({
      ...HCP_APPROVAL_VIEW_WORDED,
      details: (HCP_APPROVAL_VIEW_WORDED.details ?? []).map((d) => (d.kind === 'purpose' ? detail : d)),
    })
    const SCHOOL = 'Transfer enrollment: your name, grade and courses'
    const schoolPurpose: HcpRowDetail = {
      kind: 'purpose',
      detail: { purpose: 'https://school.example/purpose/transfer', description: SCHOOL },
    }

    it('shows the site’s own description, as sent, as the site’s claim (“<site>” says it wants: …)', () => {
      const { tree } = simple({ name: 'Riverside School', view: withPurpose(schoolPurpose) })
      const line = textsOf(tree.getByTestId(id('HcpApproveWants')))
      expect(line).toEqual(['“Riverside School” says it wants: Transfer enrollment: your name, grade and courses'])
      expect(line).toEqual([en('ApproveSiteWants', { site: 'Riverside School', description: SCHOOL })])
      // The first of the main lines, and short enough to need nothing under Details.
      expect(tree.getAllByTestId(/HcpApprove(Wants|Reads|Until)$/).map((n) => n.props.testID)).toEqual([
        id('HcpApproveWants'),
        id('HcpApproveReads'),
        id('HcpApproveUntil'),
      ])
      expect(within(openDetails(tree)).queryByTestId(id('HcpApproveWantsFull'))).toBeNull()
    })

    // control: with no purpose description to show, no "says it wants" line: the purpose's own row, as before.
    it('control: a purpose with no description to show keeps today’s purpose row, and no "says it wants" line', () => {
      const { tree } = simple({ view: withPurpose({ kind: 'asSent' }) })
      expect(tree.queryByTestId(id('HcpApproveWants'))).toBeNull()
      expect(textsOf(tree.getByTestId(id('HcpApproveRow')))).toEqual([HCP_APPROVAL_VIEW_WORDED.rows[2]])
      const blank = simple({
        view: withPurpose({ ...schoolPurpose, detail: { ...schoolPurpose.detail, description: ' \u200B ' } }),
      })
      expect(blank.tree.queryByTestId(id('HcpApproveWants'))).toBeNull()
    })

    it('a long description is cut on the main screen, and whole under Details', () => {
      const long = `${'Transfer enrollment: your name, grade and courses, '.repeat(6)}and the rest.`
      const { tree } = simple({
        name: 'Riverside School',
        view: withPurpose({ ...schoolPurpose, detail: { ...schoolPurpose.detail, description: long } }),
      })
      const main = tree.getByTestId(id('HcpApproveWants'))
      const [shown] = textsOf(main)
      expect(shown.startsWith('“Riverside School” says it wants: Transfer enrollment')).toBe(true)
      expect(shown.endsWith('…')).toBe(true)
      expect(shown).not.toContain('and the rest.')
      expect(within(main).getByText(shown).props.numberOfLines).toBe(4)
      expect(textsOf(within(openDetails(tree)).getByTestId(id('HcpApproveWantsFull')))).toEqual([
        en('ApproveSiteWants', { site: 'Riverside School', description: long.trim() }),
      ])
    })

    it('draws the description as plain text, never interpreted', () => {
      const odd = '<b>Everything</b> {{site}} & more'
      const { tree } = simple({
        view: withPurpose({ ...schoolPurpose, detail: { ...schoolPurpose.detail, description: odd } }),
      })
      expect(textsOf(tree.getByTestId(id('HcpApproveWants')))).toEqual([`“Notes helper” says it wants: ${odd}`])
    })

    it.each([
      [2 * 60 * 60_000, 'For: 2 hours'],
      [60 * 60_000, en('ApproveForHour')],
      [90 * 60_000 + 1, en('ApproveForHours', { n: '2' })],
      [45 * 60_000, en('ApproveForMinutes', { n: '45' })],
      [60_000, en('ApproveForMinute')],
    ])('says an end %i ms ahead as "%s", the length only', (ahead, words) => {
      const end = Date.parse('2026-11-27T14:30:00Z')
      const { tree } = simple({ now: () => end - ahead, formatTime: () => 'T' })
      expect(textsOf(tree.getByTestId(id('HcpApproveUntil')))).toEqual([words])
    })

    // B (12-05 run): the approve screen said "until 5:34 am" while the grant ran until 5:29. Before approval it says how
    // long, and draws no clock time anywhere on the main screen or under Details.
    it('shows "For: 2 hours" and no clock time, on the main screen or under Details', () => {
      const end = Date.parse('2026-11-27T14:30:00Z')
      const { tree } = simple({ now: () => end - 2 * 60 * 60_000 })
      expect(textsOf(tree.getByTestId(id('HcpApproveUntil')))).toEqual(['For: 2 hours'])
      openDetails(tree)
      const all = textsOf(tree.toJSON()).join('\n')
      expect(all).not.toContain('LOCAL(')
      expect(all).not.toMatch(/\bUntil\b|\d{1,2}:\d{2}/)
    })

    // control: the check sees a clock time where one is drawn: an end already past has no length, so the term row
    // stays, worded with its end (as before), and the same check finds it.
    it('control: the no-clock-time check finds the time of a term row drawn with one', () => {
      const { tree } = simple({ now: () => Date.parse('2026-11-27T15:00:00Z') })
      const all = textsOf(tree.toJSON()).join('\n')
      expect(all).toContain('LOCAL(2026-11-27T14:30:00Z)')
      expect(all).toMatch(/\d{1,2}:\d{2}/)
    })

    // control: an end that is not ahead gives no For line: the term row is drawn as before. With no formatter the
    // length still reads (it needs no clock time).
    it('control: no For line for an end already past; the term row stays on the main screen', () => {
      const past = simple({ now: () => Date.parse('2026-11-27T15:00:00Z') })
      expect(past.tree.queryByTestId(id('HcpApproveUntil'))).toBeNull()
      expect(past.tree.getAllByTestId(id('HcpApproveRow'))).toHaveLength(1)
      past.tree.unmount()
      const bare = simple({ formatTime: undefined })
      expect(textsOf(bare.tree.getByTestId(id('HcpApproveUntil')))).toEqual([FOR])
      expect(bare.tree.queryAllByTestId(id('HcpApproveRow'))).toHaveLength(0)
    })

    it('Details is closed: one tap opens it with the key, the copy rule, the directives line and "not signing in"', () => {
      const { tree } = simple()
      const toggle = tree.getByTestId(id('HcpApproveDetailsToggle'))
      expect(toggle.props.accessibilityState).toEqual({ expanded: false })
      expect(tree.queryByTestId(id('HcpApproveDetails'))).toBeNull()
      const folded = [
        en('ApproveClientName', { name: 'Notes helper', key: 'did:key:z6MkNotes' }),
        en('ApproveRunBy', { operator: 'Example Labs' }),
        en('ApproveShowFullId'),
        en('ApproveKeepMinutes', { n: '15' }),
        en('ApproveFollowsDirectives'),
        en('ApproveNotSignIn'),
      ]
      for (const line of folded) expect(tree.queryByText(line)).toBeNull()
      fireEvent.press(toggle)
      expect(tree.getByTestId(id('HcpApproveDetailsToggle')).props.accessibilityState).toEqual({ expanded: true })
      expect(textsOf(tree.getByTestId(id('HcpApproveDetails')))).toEqual(folded)
      // The full key is still one more tap away, inside Details.
      fireEvent.press(tree.getByTestId(id('HcpApproveFullId')))
      expect(textsOf(tree.getByTestId(id('HcpApproveFullIdText')))).toEqual(['Notes helper', 'did:key:z6MkNotes'])
      // And a tap closes it again.
      fireEvent.press(tree.getByTestId(id('HcpApproveDetailsToggle')))
      expect(tree.queryByTestId(id('HcpApproveDetails'))).toBeNull()
    })

    it('selfName (the code’s own name): "It calls itself" says it, with the key, under Details', () => {
      const { tree } = simple({ selfName: 'Riverside School' })
      expect(
        within(openDetails(tree)).getByText(
          en('ApproveClientName', { name: 'Riverside School', key: 'did:key:z6MkNotes' })
        )
      ).toBeTruthy()
      expect(tree.queryByText(en('ApproveClientName', { name: 'Notes helper', key: 'did:key:z6MkNotes' }))).toBeNull()
    })

    // control: no selfName (or one that cleans to nothing), the client name the VTA reports.
    it('control: without selfName, "It calls itself" says the VTA’s client name', () => {
      for (const over of [{}, { selfName: ' \u200B ' }]) {
        const { tree } = simple(over)
        expect(
          within(openDetails(tree)).getByText(
            en('ApproveClientName', { name: 'Notes helper', key: 'did:key:z6MkNotes' })
          )
        ).toBeTruthy()
        tree.unmount()
      }
    })

    it('a request that says it does not follow the instructions has that line under Details', () => {
      const details: HcpRowDetail[] = (HCP_APPROVAL_VIEW_WORDED.details ?? []).map((d) =>
        d.kind === 'directives' ? { kind: 'directives', detail: { followsDirectives: false } } : d
      )
      const { tree } = simple({ view: { ...HCP_APPROVAL_VIEW_WORDED, details } })
      expect(tree.queryByText(en('ApproveNoDirectives'))).toBeNull()
      expect(within(openDetails(tree)).getByText(en('ApproveNoDirectives'))).toBeTruthy()
    })

    it('fromOwnScan: the warning is under Details, not on the main screen', () => {
      const { tree } = simple({ fromOwnScan: true })
      expect(tree.queryByTestId(id('ConnectNotice'))).toBeNull()
      expect(within(openDetails(tree)).getByTestId(id('ConnectNotice')).props.accessibilityLabel).toBe(
        en('ApproveStartedYourself')
      )
    })

    // control: without it (Requests, a notification, a request nobody here scanned for) the warning is on the main
    // screen, and not repeated under Details.
    it('control: without fromOwnScan the warning is on the main screen, closed or open', () => {
      const { tree } = simple()
      expect(tree.getByTestId(id('ConnectNotice')).props.accessibilityLabel).toBe(en('ApproveStartedYourself'))
      expect(en('ApproveStartedYourself')).toBe('Only continue if you started this yourself, just now.')
      expect(within(openDetails(tree)).queryByTestId(id('ConnectNotice'))).toBeNull()
      expect(tree.getAllByTestId(id('ConnectNotice'))).toHaveLength(1)
    })

    it('Approve names the phone’s lock, and still goes through the check; Decline calls onDecline', async () => {
      const { tree, props } = simple({ lockKind: 'faceId' })
      expect(tree.getByTestId(id('HcpApproveButton')).props.accessibilityLabel).toBe('Approve with Face ID')
      fireEvent.press(tree.getByTestId(id('HcpApproveDecline')))
      expect(props.onDecline).toHaveBeenCalledTimes(1)
      expect(props.confirm).not.toHaveBeenCalled()
      press(tree)
      await waitFor(() => expect(props.onApprove).toHaveBeenCalledTimes(1))
      expect(props.confirm).toHaveBeenCalledTimes(1)
      expect(props.onDecline).toHaveBeenCalledTimes(1)
    })

    it.each<[OwnerLockKind, string]>([
      ['touchId', 'Approve with Touch ID'],
      ['fingerprint', 'Approve with fingerprint'],
      ['screenLock', 'Approve with screen lock'],
      ['unknown', 'Approve'],
    ])('names a %s lock "%s"', (lockKind, words) => {
      const { tree } = simple({ lockKind })
      expect(tree.getByTestId(id('HcpApproveButton')).props.accessibilityLabel).toBe(words)
    })

    it('Decline is "Decline", and is disabled while approving', () => {
      const { tree, props } = simple({ busy: true })
      const decline = tree.getByTestId(id('HcpApproveDecline'))
      expect(decline.props.accessibilityLabel).toBe('Global.Decline')
      expect(decline.props.accessibilityState.disabled).toBe(true)
      fireEvent.press(decline)
      expect(props.onDecline).not.toHaveBeenCalled()
    })
  })

  describe('readable rows', () => {
    const KEY = 'did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK'
    const rows = [
      `Notes helper (${KEY}), run by Example Labs.`,
      'It can read your general preferences.',
      'To personalise its answers for you.',
      'It can keep what it reads for up to 15 minutes after reading it.',
      'It can be used, ending by 2026-11-27T14:30:00Z at the latest.',
      'It follows the instructions you give it about answering.',
    ]
    const view = {
      ...HCP_APPROVAL_VIEW,
      rows,
      readable: {
        client: { row: 0, name: 'Notes helper', clientId: KEY },
        term: { row: 4, expiresAt: '2026-11-27T14:30:00Z' },
      },
    }
    const formatTime = (iso: string) => `LOCAL(${iso})`
    const rowTexts = (tree: ReturnType<typeof show>) => effectRows(tree).map((r) => textsOf(r))

    it('shows the end in the phone format and the agent by name with a shortened key', () => {
      const { tree } = approve({ view, formatTime })
      const [client, , , , term] = rowTexts(tree)
      expect(term).toEqual(['It can be used, ending by LOCAL(2026-11-27T14:30:00Z) at the latest.'])
      expect(client[0]).toBe(`Notes helper (${KEY.slice(0, 20)}…${KEY.slice(-12)}), run by Example Labs.`)
      expect(client.join(' ')).not.toContain(KEY)
    })

    it('puts the shortened key beside a name the summary does not carry, and says it is the agent’s own claim', () => {
      const { tree } = approve({ view: { ...view, rows: ['Run by Example Labs.', ...rows.slice(1)] }, formatTime })
      const client = rowTexts(tree)[0]
      expect(client).toContain(
        en('ApproveClientName', { name: 'Notes helper', key: `${KEY.slice(0, 20)}…${KEY.slice(-12)}` })
      )
    })

    it('keeps the full key and the summary as sent one tap away', () => {
      const { tree } = approve({ view, formatTime })
      openDetails(tree)
      expect(tree.queryByTestId(id('HcpApproveFullIdText'))).toBeNull()
      fireEvent.press(tree.getByTestId(id('HcpApproveFullId')))
      const full = textsOf(tree.getByTestId(id('HcpApproveFullIdText')))
      expect(full).toEqual(['Notes helper', KEY, rows[0]])
      fireEvent.press(tree.getByTestId(id('HcpApproveFullId')))
      expect(tree.queryByTestId(id('HcpApproveFullIdText'))).toBeNull()
    })

    describe('the agent-supplied name', () => {
      const withName = (n: string, summary = 'Run by Example Labs.') => ({
        ...view,
        rows: [summary, ...rows.slice(1)],
        readable: { ...view.readable, client: { ...view.readable.client, name: n } },
      })
      const short = shortClientId(KEY)
      const hostile = [
        ['a newline', 'Helper\nIt can read everything.'],
        ['bidi overrides', 'Helper\u202Egnirts\u2066x\u2069'],
        ['zero-width characters', 'He\u200Blper\u2060\uFEFF'],
        ['a fake key', 'did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK'],
      ] as const

      it.each(hostile)(
        'draws a name with %s as one clean line, inside quotes, ending in the real short key',
        (_, n) => {
          const { tree } = approve({ view: withName(n), formatTime })
          const line = rowTexts(tree)[0].find((t) => t.startsWith('It calls itself')) as string
          expect(line).toBeDefined()
          expect(line).toBe(en('ApproveClientName', { name: nameForLine(n), key: short }))
          expect(line).not.toMatch(/[\p{Cc}\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/u)
          expect(line.endsWith(`(${short}).`)).toBe(true)
          // The full ID view draws the cleaned name and the exact key.
          fireEvent.press(tree.getByTestId(id('HcpApproveFullId')))
          expect(textsOf(tree.getByTestId(id('HcpApproveFullIdText')))).toEqual([cleanName(n), KEY])
        }
      )

      it('cleans, collapses and trims before it cuts', () => {
        expect(cleanName('  a \n\t b\u200B  ')).toBe('a b')
        expect(cleanName('\u200B\u202E')).toBe('\u2014')
        expect(nameForLine(`\u200B${'x'.repeat(60)}`)).toBe(`${'x'.repeat(48)}…`)
      })

      it('a very short name does not suppress the line, however many summaries contain it', () => {
        const { tree } = approve({ view: withName('a', 'Run by Example Labs.') })
        expect(rowTexts(tree)[0].some((t) => t.startsWith('It calls itself'))).toBe(true)
        const named = approve({ view: withName('a', `a (${KEY}) is run by Example Labs.`) })
        expect(rowTexts(named.tree)[0].some((t) => t.startsWith('It calls itself'))).toBe(true)
      })

      it('a name of 4 or more characters the summary already carries is not repeated', () => {
        const { tree } = approve({ view: withName('Notes helper', 'Notes helper is run by Example Labs.') })
        expect(rowTexts(tree)[0].some((t) => t.startsWith('It calls itself'))).toBe(false)
      })
    })

    describe('the shortened key', () => {
      const A = 'did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK'
      const B = A.replace('hcpXgBZ'.slice(0, 0) + 'DvotDkL5257fa', 'DvotXXL5257fa')
      const C = A.replace('QtKLGpbnnEGta2doK', 'QtKLGpbnnEGta2doZ')
      const D = A.replace('z6MkhaXgBZ', 'z6MkhaXgBY') // differs inside the kept start

      it('keeps the start and a long end, so keys that differ in the middle or near the end differ', () => {
        expect(shortClientId(A)).toBe(`${A.slice(0, 20)}…${A.slice(-12)}`)
        expect(shortClientId(A)).not.toBe(shortClientId(C))
        expect(shortClientId(A)).not.toBe(shortClientId(D))
        expect(shortClientId(A)).toBe(shortClientId(B)) // differs only deep in the elided middle: the full ID view shows it
      })

      it('shows a non-did:key id and a short key whole', () => {
        expect(shortClientId('did:web:very-long-host.example.com:agents:notes-helper:v1')).toBe(
          'did:web:very-long-host.example.com:agents:notes-helper:v1'
        )
        expect(shortClientId('did:key:z6MkNotes')).toBe('did:key:z6MkNotes')
      })
    })

    it('shows the VTA summary unchanged when the end is not a timestamp, or no formatter is given', () => {
      const plain = { ...view, rows: rows.map((r, i) => (i === 4 ? 'For 4 hours, until 14:30.' : r)) }
      expect(rowTexts(approve({ view: plain, formatTime }).tree)[4]).toEqual(['For 4 hours, until 14:30.'])
      expect(rowTexts(approve({ view }).tree)[4]).toEqual([rows[4]])
    })

    it('leaves a timestamp that is a different instant than the term alone', () => {
      const other = { ...view, rows: rows.map((r, i) => (i === 4 ? 'Ending by 2026-11-27T15:30:00Z.' : r)) }
      expect(rowTexts(approve({ view: other, formatTime }).tree)[4]).toEqual(['Ending by 2026-11-27T15:30:00Z.'])
    })

    it('draws every row verbatim when the view carries no readable detail', () => {
      const { readable: _r, ...bare } = view
      const { tree } = approve({ view: bare as unknown as typeof view, formatTime })
      expect(rowTexts(tree).map((t) => t[0])).toEqual(rows)
    })

    it('Approve still goes through the check', async () => {
      const { tree, props } = approve({ view, formatTime })
      press(tree)
      await waitFor(() => expect(props.onApprove).toHaveBeenCalledTimes(1))
    })
  })

  it('draws the not-signing-in line on every consent, whatever rows arrive (none included)', () => {
    for (const rows of [[], ['A kind Keyring does not know.'], HCP_APPROVAL_VIEW.rows]) {
      const { tree } = approve({ view: { ...HCP_APPROVAL_VIEW, rows } })
      openDetails(tree)
      expect(textsOf(tree.getByTestId(id('HcpApproveNotSignIn')))).toEqual([en('ApproveNotSignIn')])
      tree.unmount()
    }
  })

  it('draws the purposes it may use when the request named none, before the not-signing-in line', () => {
    const { tree } = approve({ view: HCP_APPROVAL_VIEW_NO_PURPOSE })
    openDetails(tree)
    expect(textsOf(tree.getByTestId(id('HcpApprovePurposes')))).toEqual([
      en('ApproveAllowsPurposes', { name: 'Notes helper' }),
      ...HCP_APPROVAL_VIEW_NO_PURPOSE.purposesAllowed!.rows,
    ])
    const texts = textsOf(tree.toJSON())
    expect(texts.indexOf(en('ApproveNotSignIn'))).toBeGreaterThan(
      texts.indexOf(en('ApproveAllowsPurposes', { name: 'Notes helper' }))
    )
  })

  it('control: a request that names its purpose draws no purposes block', () => {
    const { tree } = approve()
    expect(tree.queryByTestId(id('HcpApprovePurposes'))).toBeNull()
  })

  it('draws one row per summary it is given, each in its own row', () => {
    const view = {
      ...HCP_APPROVAL_VIEW,
      rows: ['First.', 'Second.'],
      readable: undefined,
    } as unknown as typeof HCP_APPROVAL_VIEW
    const { tree } = approve({ view })
    const rows = tree.getAllByTestId(id('HcpApproveRow'))
    expect(rows.map((row) => textsOf(row))).toEqual([['First.'], ['Second.']])
  })

  it('draws a row as plain text, never interpreted', () => {
    const view = { ...HCP_APPROVAL_VIEW, rows: ['<b>Run by</b> {{name}} & co.', ...HCP_APPROVAL_VIEW.rows.slice(1)] }
    const { tree } = approve({ view })
    openDetails(tree)
    expect(tree.getByText('<b>Run by</b> {{name}} & co.')).toBeTruthy()
  })

  it('approves only after the face or fingerprint check passes', async () => {
    const { props, tree } = approve()
    press(tree)
    await waitFor(() => expect(props.onApprove).toHaveBeenCalledTimes(1))
    expect(props.confirm).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['the check is declined', async () => false],
    ['the check fails with an error', async () => Promise.reject(new Error('no biometrics'))],
    ['the check answers something other than true', async () => 'confirmed' as unknown as boolean],
    ['the check answers a truthy number', async () => 1 as unknown as boolean],
  ])('never approves when %s', async (_, confirm) => {
    const { props, tree } = approve({ confirm: jest.fn(confirm) })
    press(tree)
    await waitFor(() => expect(props.confirm).toHaveBeenCalledTimes(1))
    await act(async () => undefined)
    expect(props.onApprove).not.toHaveBeenCalled()
    // And the person can try the check again.
    expect(disabled(tree)).toBe(false)
  })

  it('approves once: after a passed check, Approve is spent', async () => {
    const { props, tree } = approve()
    press(tree)
    await waitFor(() => expect(props.onApprove).toHaveBeenCalledTimes(1))
    expect(disabled(tree)).toBe(true)
    press(tree)
    await act(async () => undefined)
    expect(props.confirm).toHaveBeenCalledTimes(1)
    expect(props.onApprove).toHaveBeenCalledTimes(1)
  })

  it('asks once while a check is open', async () => {
    let answer: (value: boolean) => void = () => undefined
    const confirm = jest.fn(() => new Promise<boolean>((resolve) => (answer = resolve)))
    const { props, tree } = approve({ confirm })
    press(tree)
    press(tree)
    expect(confirm).toHaveBeenCalledTimes(1)
    await act(async () => answer(true))
    expect(props.onApprove).toHaveBeenCalledTimes(1)
  })

  it('busy: Approve is disabled and asks nothing', async () => {
    const { props, tree } = approve({ busy: true })
    expect(disabled(tree)).toBe(true)
    press(tree)
    await act(async () => undefined)
    expect(props.confirm).not.toHaveBeenCalled()
    expect(props.onApprove).not.toHaveBeenCalled()
  })

  // control: the same press with a check that passes does approve, so the "never" cases above are not vacuous.
  it('control: a passing check after a declined one approves', async () => {
    const confirm = jest.fn<Promise<boolean>, []>().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    const { props, tree } = approve({ confirm })
    press(tree)
    await waitFor(() => expect(confirm).toHaveBeenCalledTimes(1))
    await act(async () => undefined)
    expect(props.onApprove).not.toHaveBeenCalled()
    press(tree)
    await waitFor(() => expect(props.onApprove).toHaveBeenCalledTimes(1))
  })
})

describe('HcpConnectFlowView', () => {
  const flow = (state: HcpApproveState) => {
    const props: HcpConnectFlowViewProps = {
      state,
      name: 'Notes helper',
      until: '14:30',
      confirm: jest.fn(async () => true),
      onApprove: jest.fn(),
      onSubmitNumber: jest.fn(),
      onCancel: jest.fn(),
      onClose: jest.fn(),
      onSeeDetails: jest.fn(),
    }
    return { props, tree: show(<HcpConnectFlowView {...props} />) }
  }

  it.each([[{ state: 'idle' } as const], [{ state: 'waiting' } as const]])(
    '%o draws a busy spinner with no words and nothing to press',
    (state) => {
      const { tree } = flow(state)
      const view = tree.getByTestId(id('HcpConnectWaiting'))
      expect(view.props.accessibilityState).toEqual({ busy: true })
      expect(tree.queryAllByRole('button')).toHaveLength(0)
      expect(tree.queryAllByText(/./)).toHaveLength(0)
    }
  )

  it('numberEntry draws the base number step with four cells, and sends the digits once', async () => {
    const { props, tree } = flow({ state: 'numberEntry' })
    // Neutral words, true for a site and a terminal alike: not the base pairing's "from your terminal".
    expect(tree.getByText('Enter the number shown where you started this.')).toBeTruthy()
    expect(tree.queryByText('ConnectedAgents.NumberTitle')).toBeNull()
    expect(tree.getByText(en('NumberBodyWhereStarted'))).toBeTruthy()
    expect(tree.queryByText('ConnectedAgents.NumberBodyFourDigits')).toBeNull()
    expect(tree.getByTestId(id('ConnectNumberField')).props.accessibilityLabel).toBe(en('NumberFieldWhereStarted'))
    expect(tree.getAllByTestId(id('ConnectNumberCell'), { includeHiddenElements: true })).toHaveLength(4)
    fireEvent.changeText(tree.getByTestId(id('ConnectNumberField')), '2644')
    fireEvent.press(tree.getByTestId(id('ConnectNumberContinue')))
    fireEvent.press(tree.getByTestId(id('ConnectNumberContinue')))
    expect(props.onSubmitNumber).toHaveBeenCalledTimes(1)
    expect(props.onSubmitNumber).toHaveBeenCalledWith('2644')
    fireEvent.press(tree.getByTestId(id('ConnectNumberCancel')))
    expect(props.onCancel).toHaveBeenCalledTimes(1)
  })

  it('approve draws HcpApproveView, and Approve goes through the check', async () => {
    const { props, tree } = flow({ state: 'approve', view: HCP_APPROVAL_VIEW })
    expect(tree.getByTestId(id('HcpApprove'))).toBeTruthy()
    expect(tree.getByTestId(id('HcpApproveButton')).props.accessibilityState.disabled).toBe(false)
    fireEvent.press(tree.getByTestId(id('HcpApproveButton')))
    await waitFor(() => expect(props.onApprove).toHaveBeenCalledTimes(1))
    expect(props.confirm).toHaveBeenCalledTimes(1)
  })

  it('approve: Decline is the flow’s cancel (as the number step’s Cancel), and approves nothing', () => {
    const { props, tree } = flow({ state: 'approve', view: HCP_APPROVAL_VIEW })
    fireEvent.press(tree.getByTestId(id('HcpApproveDecline')))
    expect(props.onCancel).toHaveBeenCalledTimes(1)
    expect(props.onApprove).not.toHaveBeenCalled()
    expect(props.confirm).not.toHaveBeenCalled()
  })

  it('approve: the warning is on the main screen by default, and under Details with fromOwnScan', () => {
    const plain = flow({ state: 'approve', view: HCP_APPROVAL_VIEW })
    expect(plain.tree.getByTestId(id('ConnectNotice'))).toBeTruthy()
    plain.tree.unmount()
    const props: HcpConnectFlowViewProps = { ...plain.props, fromOwnScan: true }
    const own = show(<HcpConnectFlowView {...props} />)
    expect(own.queryByTestId(id('ConnectNotice'))).toBeNull()
    expect(within(openDetails(own)).getByTestId(id('ConnectNotice'))).toBeTruthy()
  })

  it('approving draws HcpApproveView busy, its button disabled', async () => {
    const { props, tree } = flow({ state: 'approving', view: HCP_APPROVAL_VIEW })
    expect(tree.getByTestId(id('HcpApprove'))).toBeTruthy()
    expect(tree.getByTestId(id('HcpApproveButton')).props.accessibilityState.disabled).toBe(true)
    fireEvent.press(tree.getByTestId(id('HcpApproveButton')))
    await act(async () => undefined)
    expect(props.confirm).not.toHaveBeenCalled()
  })

  it('approved draws Done with "See details", and no chat, "Keep it connected" or "AI agent" mark', () => {
    const { props, tree } = flow({ state: 'approved', view: HCP_APPROVAL_VIEW })
    expect(tree.getByTestId(id('ConnectConnected'))).toBeTruthy()
    expect(tree.queryByTestId(id('AgentTag'))).toBeNull()
    expect(tree.queryByTestId(id('HcpAnswersRow'))).toBeNull()
    expect(tree.queryByTestId(id('ConnectOpenChat'))).toBeNull()
    expect(tree.queryByTestId(id('ConnectKeepConnected'))).toBeNull()
    fireEvent.press(tree.getByTestId(id('ConnectSeeDetails')))
    expect(props.onSeeDetails).toHaveBeenCalledTimes(1)
  })

  it.each<[string, HcpApproveState, string]>([
    ['expired', { state: 'expired', message: { key: 'CodeExpiredStartAgain' } }, en('CodeExpiredStartAgain')],
    [
      'wrongNumber',
      { state: 'wrongNumber', message: { key: 'WrongNumberWhereStarted' } },
      en('WrongNumberWhereStarted'),
    ],
    [
      'locked',
      { state: 'locked', minutes: 7, message: { key: 'Locked', params: { n: '7' } } },
      en('Locked', { n: '7' }),
    ],
    [
      'failed, not approved',
      { state: 'failed', error: 'x', message: { key: 'ApproveNotApprovedStartAgain' } },
      en('ApproveNotApprovedStartAgain'),
    ],
    [
      'failed, not recorded',
      { state: 'failed', error: 'x', message: { key: 'ApproveNotRecorded', params: { name: 'Notes helper' } } },
      en('ApproveNotRecorded', { name: 'Notes helper' }),
    ],
    ['failed, declined', { state: 'failed', error: 'x', message: { key: 'ApproveDeclined' } }, en('ApproveDeclined')],
    [
      'failed, answered elsewhere',
      { state: 'failed', error: 'x', message: { key: 'ApproveAnsweredElsewhere' } },
      en('ApproveAnsweredElsewhere'),
    ],
  ])('%s draws one notice with its own words, and Close', (_, state, words) => {
    const { props, tree } = flow(state)
    expect(tree.getByTestId(id('HcpConnectEnd'))).toBeTruthy()
    expect(tree.getByTestId(id('ConnectNotice')).props.accessibilityLabel).toBe(words)
    expect(tree.getAllByRole('button')).toHaveLength(1)
    fireEvent.press(tree.getByTestId(id('HcpConnectEndClose')))
    expect(props.onClose).toHaveBeenCalledTimes(1)
  })

  // Done's time line (12-05): the grant's own end once known ("Connected until <time>."); before that, how long, with the
  // approve screen's "For" length and rounding.
  describe('Done says until when, or how long', () => {
    const END = '2026-11-27T14:30:00Z'
    const done = (until: string | undefined, ahead: number, kind?: 'site') =>
      show(
        <HcpConnectFlowView
          state={{ state: 'approved', view: { ...HCP_APPROVAL_VIEW, expiresAt: END, ...(kind ? { kind } : {}) } }}
          name="Notes helper"
          {...(until ? { until } : {})}
          now={() => Date.parse(END) - ahead}
          confirm={jest.fn(async () => true)}
          onApprove={jest.fn()}
          onSubmitNumber={jest.fn()}
          onCancel={jest.fn()}
          onClose={jest.fn()}
          onSeeDetails={jest.fn()}
        />
      )

    it('no grant end means "<name> can read your profile for 2 hours"', () => {
      const tree = done(undefined, 2 * 60 * 60_000)
      expect(tree.getByText('Notes helper can read your profile for 2 hours')).toBeTruthy()
      expect(en('ReadsForHours', { name: 'Notes helper', n: '2' })).toBe(
        'Notes helper can read your profile for 2 hours'
      )
      expect(tree.queryByText('ConnectedAgents.ConnectedUntilSentence')).toBeNull()
    })

    it.each([
      [60 * 60_000, en('ReadsForHour', { name: 'Notes helper' })],
      [45 * 60_000, en('ReadsForMinutes', { name: 'Notes helper', n: '45' })],
      [60_000, en('ReadsForMinute', { name: 'Notes helper' })],
    ])('no grant end, %i ms left, says "%s"', (ahead, words) => {
      expect(done(undefined, ahead).getByText(words)).toBeTruthy()
    })

    // The base sentence is a ConnectedAgents key (this test's i18n shows keys): its time is read from the view's prop.
    it('a grant end means "Connected until <grant time>", and no length', () => {
      const tree = done('11:55 am', 2 * 60 * 60_000)
      expect(tree.UNSAFE_getByType(ConnectedView).props.until).toBe('11:55 am')
      expect(tree.getByText('ConnectedAgents.ConnectedUntilSentence')).toBeTruthy()
      expect(tree.queryByText(/can read your profile for /)).toBeNull()
    })

    it('a site (view.kind site) gets the site icon on Done; any other memory reader keeps the robot', () => {
      expect(done(undefined, 60 * 60_000, 'site').UNSAFE_getByType(ConnectedView).props.kind).toBe('site')
      expect(done(undefined, 60 * 60_000).UNSAFE_getByType(ConnectedView).props.kind).toBe('agent')
    })

    // control: the base agent's Done is unchanged: its "Connected until" from `until`, and no length line of its own.
    it('control: the base agent’s connected view is unchanged', () => {
      const base = show(<ConnectedView name="Notes helper" until="14:30" onSeeDetails={() => undefined} />)
      expect(base.getByText('ConnectedAgents.ConnectedUntilSentence')).toBeTruthy()
      expect(base.UNSAFE_getByType(ConnectedView).props.untilLine).toBeUndefined()
      expect(base.queryByText(/can read your profile for /)).toBeNull()
      expect(base.getByTestId(id('AgentTag'))).toBeTruthy()
    })
  })

  // control: the shared Done, as the base path draws it (no `showAgentTag`), keeps its mark.
  it('control: ConnectedView keeps its "AI agent" mark by default', () => {
    const tree = show(<ConnectedView name="Notes helper" until="14:30" onSeeDetails={() => undefined} />)
    expect(tree.getByTestId(id('AgentTag'))).toBeTruthy()
  })

  it('failed never shows the error text', () => {
    const { tree } = flow({ state: 'failed', error: 'vta said 503', message: { key: 'ApproveDeclined' } })
    expect(tree.queryByText(/503/)).toBeNull()
  })

  it('cancelled draws nothing: the caller has closed', () => {
    const { tree } = flow({ state: 'cancelled', message: { key: 'ApproveCancelled' } })
    expect(tree.toJSON()).toBeNull()
  })

  it('draws in the language the app shows', () => {
    // The module object the views read (the test's react-i18next mock), not a namespace copy of it.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const i18nModule = require('react-i18next') as typeof reactI18next
    const spy = jest.spyOn(i18nModule, 'useTranslation').mockReturnValue({
      t: (key: string) => key,
      i18n: { language: 'fr-FR' },
    } as unknown as ReturnType<typeof reactI18next.useTranslation>)
    try {
      const { tree } = flow({ state: 'expired', message: { key: 'CodeExpiredStartAgain' } })
      expect(tree.getByTestId(id('ConnectNotice')).props.accessibilityLabel).toBe(
        hcpText('CodeExpiredStartAgain', 'fr')
      )
    } finally {
      spy.mockRestore()
    }
  })

  it('imports no logic action: types only from the flow', () => {
    for (const file of ['HcpApproveView.tsx', 'HcpConnectFlowView.tsx', 'useHcpCopy.ts']) {
      const source = readFileSync(path.join(__dirname, '..', file), 'utf8')
      // A value import from track C's hcp/ logic (a sibling of screens/, other than the copy) or the module's own logic
      // (a file directly under connected-agents/, not its screens/ or components/).
      const logic = [
        ...source.matchAll(
          /^import (?!type )[^\n]*from '(\.\.\/(?!copy')[\w]+|\.\.\/\.\.\/(?!screens\/|components\/)[\w]+)'/gm
        ),
      ].map((m) => m[0])
      expect({ file, logic }).toEqual({ file, logic: [] })
    }
  })
})

describe('hcpLanguageOf and useHcpCopy', () => {
  it.each([
    ['fr-FR', 'fr'],
    ['fr', 'fr'],
    ['pt-BR', 'ptBr'],
    ['pt', 'ptBr'],
    ['de', 'en'],
    ['en-GB', 'en'],
    ['', 'en'],
  ])('maps %s to %s', (language, lang) => {
    expect(hcpLanguageOf(language)).toBe(lang)
  })

  it("fills a string's parameters in the app's language", () => {
    const { result } = renderHook(() => useHcpCopy())
    expect(result.current('Locked', { n: '3' })).toBe('Too many wrong numbers. Try again in 3 minutes.')
  })
})

describe('the HCP word source', () => {
  it('maps an Hcp.Locked text with a number back to Hcp.Locked', () => {
    expect(HCP_WORD_SOURCE.wordOf(en('Locked', { n: '12' }))).toBe('Hcp.Locked')
    expect(HCP_WORD_SOURCE.wordOf(en('ApproveTitle', { name: 'Notes helper' }))).toBe('Hcp.ApproveTitle')
    expect(HCP_WORD_SOURCE.wordOf('Approve')).toBe('Hcp.Approve')
  })

  // control: a name, and a row that is the VTA's data, map to nothing.
  it('control: "Some name" and an effect summary map to nothing', () => {
    expect(HCP_WORD_SOURCE.wordOf('Some name')).toBeUndefined()
    for (const row of HCP_APPROVAL_VIEW.rows) expect(HCP_WORD_SOURCE.wordOf(row)).toBeUndefined()
    // A text that only starts like a word is not that word.
    expect(HCP_WORD_SOURCE.wordOf('Approve now')).toBeUndefined()
  })

  it('says which ids exist', () => {
    expect(HCP_WORD_SOURCE.prefix).toBe('Hcp.')
    expect(HCP_WORD_SOURCE.exists('Hcp.Locked')).toBe(true)
    expect(HCP_WORD_SOURCE.exists('Hcp.NotAKey')).toBe(false)
    expect(HCP_WORD_SOURCE.exists('Hcp.toString')).toBe(false)
  })

  it('builds on HCP_COPY without throwing', () => {
    expect(() => buildHcpWordSource(HCP_COPY)).not.toThrow()
  })

  it('throws, naming both keys, on two keys with the same English text', () => {
    expect(() => buildHcpWordSource({ First: { en: 'Try again.' }, Second: { en: 'Try again.' } })).toThrow(
      /Hcp\.First.*Hcp\.Second/
    )
  })

  it('throws, naming both keys, when one template matches the other', () => {
    expect(() =>
      buildHcpWordSource({ Plain: { en: 'Revoke "Notes"?' }, Template: { en: 'Revoke "{{name}}"?' } })
    ).toThrow(/Hcp\.Plain.*Hcp\.Template/)
    expect(() =>
      buildHcpWordSource({ A: { en: 'Hello {{who}}.' }, B: { en: 'Hello {{who}} and {{other}}.' } })
    ).toThrow(/Hcp\.A.*Hcp\.B/)
    // Control: texts that only share a start do not count.
    expect(() => buildHcpWordSource({ A: { en: 'Revoke' }, B: { en: 'Revoke "{{name}}"?' } })).not.toThrow()
  })

  it('throws, naming the string and both keys, when two templates both match one rendered string', () => {
    // Neither template matches the other's text, so the table builds; "Hello y x" fits both.
    const source = buildHcpWordSource({ A: { en: 'Hello {{a}} x' }, B: { en: 'Hello y {{b}}' } })
    expect(() => source.wordOf('Hello y x')).toThrow(/"Hello y x".*Hcp\.A.*Hcp\.B/)
    // Control: a string only one of them fits is that one's word, and a string neither fits is no word.
    expect(source.wordOf('Hello z x')).toBe('Hcp.A')
    expect(source.wordOf('Hello y z')).toBe('Hcp.B')
    expect(source.wordOf('Goodbye')).toBeUndefined()
  })

  it('treats regular-expression characters in a text literally', () => {
    const source = buildHcpWordSource({ Odd: { en: 'Cost (1+1) is $2?' } })
    expect(source.wordOf('Cost (1+1) is $2?')).toBe('Hcp.Odd')
    expect(source.wordOf('Cost 11 is $2?')).toBeUndefined()
  })
})
