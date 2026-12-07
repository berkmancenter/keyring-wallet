/**
 * Agent connect, "What <name> saw" on the HCP lane as a view (step 7.29, C4; backlog 4 part 11; canvas frame 53).
 * A view only: nothing here reads the VTA.
 */
import { act, fireEvent, render, within } from '@testing-library/react-native'
import { readFileSync } from 'fs'
import path from 'path'
import React, { useMemo, useSyncExternalStore } from 'react'
import { ActivityIndicator, StyleSheet } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { BasicAppContext } from '../../../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../../../utils/testable'
import {
  buildHcpWordSource,
  HCP_ANSWERS_WORD_SOURCE,
  HCP_COPY_TABLES,
  HCP_WHAT_IT_SAW_WORD_SOURCE,
  HCP_WORD_SOURCE,
} from '../../../__tests__/fixtures/hcpWordSource'
import {
  WHAT_IT_SAW_AGENT,
  WHAT_IT_SAW_EVENTS,
  WHAT_IT_SAW_NOW,
  WHAT_IT_SAW_SUMMARY,
  WHAT_IT_SAW_VIEWS,
} from '../../../__tests__/fixtures/screenStatesHcpWhatItSaw'
import type { HcpManagementResult, HcpMemoryEntry } from '../../memories/managementPort'
import type { HcpAuditEvent } from '../../whatItSaw/audit'
import { WHAT_IT_SAW_COPY } from '../../whatItSaw/copy'
import { createHcpNotesCache, type HcpNotesPort } from '../../whatItSaw/notes'
import { hcpWhatItSawText, hcpWhatItSawView, type HcpWhatItSawView as ViewModel } from '../../whatItSaw/view'
import HcpWhatItSawView, { WHAT_IT_SAW_ICONS, whatItSawWords } from '../HcpWhatItSawView'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const id = (key: string) => testIdWithKey(key)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)
/** A time format the test can tell from the fixture's, so a line that skips `formatTime` shows. */
const formatTime = (iso: string) => `at ${iso.slice(11, 16)}`
const en = (line: Parameters<typeof hcpWhatItSawText>[0]) => hcpWhatItSawText(line, 'en')

const model = (key: string): ViewModel => {
  const v = WHAT_IT_SAW_VIEWS[key]
  if (!v || 'off' in v) throw new Error(`${key} is not a view`)
  return v
}

describe('HcpWhatItSawView', () => {
  it('draws the title, the summary and the rows newest first, each with its time formatted', () => {
    const tree = show(<HcpWhatItSawView view={model('hcp-what-it-saw')} formatTime={formatTime} />)
    expect(tree.getByText('What "Notes helper" read')).toBeTruthy()
    expect(
      tree.getByText(
        '2 reads of general preferences and scheduling preferences, last at at 11:42. It can use what it read until at 11:57.'
      )
    ).toBeTruthy()
    const rows = tree.getAllByTestId(id('HcpWhatItSawRow')).map((r) => r.props.accessibilityLabel)
    expect(rows).toEqual([
      'Read your scheduling preferences to do the tasks you ask of it, at 11:42',
      'Read your general preferences to personalize its answers for you, at 11:20',
      'Connected, at 11:05',
    ])
    expect(tree.queryByTestId(id('HcpWhatItSawEmpty'))).toBeNull()
    expect(tree.queryByTestId(id('HcpWhatItSawMore'))).toBeNull()
    expect(tree.queryByTestId(id('HcpWhatItSawError'))).toBeNull()
  })

  // control: the raw instant never reaches the screen, in the summary or a row.
  it('control: never shows an ISO instant', () => {
    const tree = show(<HcpWhatItSawView view={model('hcp-what-it-saw-revoked')} formatTime={formatTime} />)
    expect(tree.queryByText(/2026-11-27T/)).toBeNull()
    expect(tree.getAllByTestId(id('HcpWhatItSawRow')).map((r) => r.props.accessibilityLabel)).toEqual([
      'Told it was revoked, at 11:49',
      'Revoked, at 11:48',
      'Read your scheduling preferences to do the tasks you ask of it, at 11:42',
      'Read your general preferences to personalize its answers for you, at 11:20',
      'Connected, at 11:05',
    ])
  })

  // VTI #2935: the VTA logs `revocation.notified` on abandonment too, with `attempts` and `lastUseUntil`. Read by this
  // grant (trust-tasks #1408), an abandoned notice never reads "Told", and another grant's delivered one is not ours.
  it('a notice the VTA gave up on reads "Stopped trying to tell it", with the struck bell; another grant\'s is not shown', () => {
    const [issued] = WHAT_IT_SAW_EVENTS
    const notified = (n: number, grantId: string, outcome: string) => ({
      ...issued,
      eventId: `urn:uuid:00000000-0000-4000-8000-00000000009${n}`,
      eventType: 'revocation.notified',
      timestamp: `2026-11-28T09:0${n}:00.000Z`,
      grantId,
      outcome,
      data: { outcome, attempts: 5, lastUseUntil: '2026-11-28T09:30:00.000Z' },
    })
    const v = hcpWhatItSawView(
      WHAT_IT_SAW_AGENT,
      {
        events: [issued, notified(1, 'urn:uuid:another-grant', 'delivered'), notified(2, issued.grantId!, 'abandoned')],
        cut: false,
      },
      { ok: true, value: undefined },
      WHAT_IT_SAW_NOW
    )
    if ('off' in v) throw new Error('off')
    const tree = show(<HcpWhatItSawView view={v} formatTime={formatTime} />)
    expect(tree.getAllByTestId(id('HcpWhatItSawRow')).map((r) => r.props.accessibilityLabel)).toEqual([
      'Stopped trying to tell it it was revoked, at 09:02',
      'Connected, at 11:05',
    ])
    expect(tree.UNSAFE_getAllByType(Icon).map((i) => i.props.name)).toEqual(['bell-off-outline', 'check'])
  })

  it("draws each row's icon: an eye for a read and a tick for Connected, as frame 53", () => {
    const tree = show(<HcpWhatItSawView view={model('hcp-what-it-saw')} formatTime={formatTime} />)
    expect(tree.UNSAFE_getAllByType(Icon).map((i) => i.props.name)).toEqual(['eye-outline', 'eye-outline', 'check'])
    expect(WHAT_IT_SAW_ICONS.WhatItSawRead).toBe('eye-outline')
    expect(WHAT_IT_SAW_ICONS.WhatItSawConnected).toBe('check')
  })

  it('a read for a purpose plan §6 does not name reads "for another purpose", never the IRI', () => {
    const tree = show(<HcpWhatItSawView view={model('hcp-what-it-saw-other-purpose')} formatTime={formatTime} />)
    expect(tree.getByText('Read your other information for another purpose, at 11:30')).toBeTruthy()
    expect(
      tree.getByText('1 read of other information, at at 11:42. It can use what it read until at 11:57.')
    ).toBeTruthy()
    expect(tree.queryByText(/example\.com|not_a_registered_category/)).toBeNull()
  })

  it('a view whose grant is not known draws only "can\'t tell yet": no summary, no rows, no "hasn\'t read anything"', () => {
    const view: ViewModel = {
      title: { key: 'WhatItSawTitle', params: { name: 'Notes helper' } },
      rows: [],
      unknown: { key: 'WhatItSawUnknown' },
    }
    const tree = show(<HcpWhatItSawView view={view} formatTime={formatTime} />)
    expect(tree.getByTestId(id('HcpWhatItSawUnknown'))).toBeTruthy()
    expect(tree.getByText("We can't tell yet what it has read.")).toBeTruthy()
    expect(tree.queryByTestId(id('HcpWhatItSawEmpty'))).toBeNull()
    expect(tree.queryByTestId(id('HcpWhatItSawSummary'))).toBeNull()
    expect(tree.queryByTestId(id('HcpWhatItSawRows'))).toBeNull()
  })

  it('nothing read yet: "It hasn\'t read anything yet." under the grant rows, and no summary', () => {
    const tree = show(<HcpWhatItSawView view={model('hcp-what-it-saw-empty')} formatTime={formatTime} />)
    expect(tree.getByTestId(id('HcpWhatItSawEmpty'))).toBeTruthy()
    expect(tree.getByText("It hasn't read anything yet.")).toBeTruthy()
    expect(tree.queryByTestId(id('HcpWhatItSawSummary'))).toBeNull()
    expect(tree.getAllByTestId(id('HcpWhatItSawRow'))).toHaveLength(1)
  })

  it('a list cut at the maximum says so under the rows', () => {
    const tree = show(<HcpWhatItSawView view={model('hcp-what-it-saw-more')} formatTime={formatTime} />)
    expect(tree.getByTestId(id('HcpWhatItSawMore'))).toBeTruthy()
    expect(tree.getByText(en({ key: 'WhatItSawMore' }))).toBeTruthy()
  })

  it('unreachable: its line, what was read, and "Try again", which reads again', () => {
    const onRetry = jest.fn()
    const tree = show(
      <HcpWhatItSawView view={model('hcp-what-it-saw-unreachable')} formatTime={formatTime} onRetry={onRetry} />
    )
    expect(tree.getByTestId(id('HcpWhatItSawError')).props.accessibilityLabel).toBe(
      "We couldn't reach your VTA, so this list may be out of date."
    )
    expect(tree.getAllByTestId(id('HcpWhatItSawRow'))).toHaveLength(1)
    expect(tree.getByTestId(id('HcpWhatItSawSummary'))).toBeTruthy()
    fireEvent.press(tree.getByTestId(id('HcpWhatItSawRetry')))
    expect(onRetry).toHaveBeenCalledTimes(1)
  })

  it('unreachable with no handler: the line, and no "Try again"', () => {
    const tree = show(<HcpWhatItSawView view={model('hcp-what-it-saw-unreachable')} formatTime={formatTime} />)
    expect(tree.getByTestId(id('HcpWhatItSawError'))).toBeTruthy()
    expect(tree.queryByTestId(id('HcpWhatItSawRetry'))).toBeNull()
  })

  // control: a refusal never offers a retry, even with a handler: the same read would be refused again.
  it('control: refused shows its own line and no "Try again", even with onRetry', () => {
    const tree = show(
      <HcpWhatItSawView view={model('hcp-what-it-saw-refused')} formatTime={formatTime} onRetry={jest.fn()} />
    )
    expect(tree.getByTestId(id('HcpWhatItSawError')).props.accessibilityLabel).toBe("Your VTA didn't share this list.")
    expect(tree.queryByTestId(id('HcpWhatItSawRetry'))).toBeNull()
    expect(tree.queryByTestId(id('HcpWhatItSawRows'))).toBeNull()
  })

  it('while the reads run: a spinner and no words; with the flags found off: nothing', () => {
    const loading = show(<HcpWhatItSawView view={undefined} formatTime={formatTime} />)
    expect(loading.UNSAFE_getAllByType(ActivityIndicator)).toHaveLength(1)
    expect(loading.getByTestId(id('HcpWhatItSaw'))).toBeTruthy()
    const off = show(<HcpWhatItSawView view={{ off: true }} formatTime={formatTime} />)
    expect(off.queryByTestId(id('HcpWhatItSaw'))).toBeNull()
  })

  it('a row of another grant never shows: the view model filters, and the view draws what it gives', () => {
    const other = { ...WHAT_IT_SAW_EVENTS[2], eventId: 'urn:uuid:x', grantId: 'urn:uuid:another-grant' }
    const v = hcpWhatItSawView(
      WHAT_IT_SAW_AGENT,
      { events: [...WHAT_IT_SAW_EVENTS, { ...other, timestamp: '2026-11-27T11:45:00.000Z' }], cut: false },
      { ok: true, value: WHAT_IT_SAW_SUMMARY },
      WHAT_IT_SAW_NOW
    )
    const tree = show(<HcpWhatItSawView view={v} formatTime={formatTime} />)
    expect(tree.getAllByTestId(id('HcpWhatItSawRow'))).toHaveLength(3)
    expect(tree.queryByText(/at 11:45/)).toBeNull()
  })
})

describe('HcpWhatItSawView: the notes a read disclosed', () => {
  const GRANT = WHAT_IT_SAW_AGENT.grantIds[0]
  const note = (n: number) => `urn:uuid:00000000-0000-4000-9000-${String(n).padStart(12, '0')}`
  const until = '2026-11-27T12:30:00.000Z'
  const readOf = (
    n: number,
    timestamp: string,
    entries: number[],
    category = 'general_preferences'
  ): HcpAuditEvent => ({
    eventId: `urn:uuid:00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    eventType: 'context.read',
    timestamp,
    grantId: GRANT,
    categories: [category],
    purpose: 'https://registry.trustoverip.org/dtg/purpose/personalisation/1',
    outcome: null,
    disclosed: entries.map((e) => ({ entryId: note(e), version: 1, useUntil: until })),
  })
  // Newest first on the screen: the read of notes 1 to 7, then the read of note 8.
  const notesView = (first: number[] = [1, 2, 3, 4, 5, 6, 7], second: number[] = [8]): ViewModel => {
    const v = hcpWhatItSawView(
      WHAT_IT_SAW_AGENT,
      {
        events: [readOf(1, '2026-11-27T11:20:00.000Z', second), readOf(2, '2026-11-27T11:42:00.000Z', first)],
        cut: false,
      },
      { ok: true, value: undefined },
      WHAT_IT_SAW_NOW
    )
    if ('off' in v) throw new Error('off')
    return v
  }

  type Answer = HcpManagementResult<HcpMemoryEntry>
  const text = (id: string, version: number, value: string, status = 'active'): Answer => ({
    ok: true,
    value: { id, version, status, text: value, language: 'en' },
  })
  /** The person's own notes: note n, version 1, reads "Note n", unless `answer` says otherwise. */
  function notesPort(answer: (entryId: string, version?: number) => Answer | undefined = () => undefined) {
    const calls: { entryId: string; version?: number }[] = []
    const port: HcpNotesPort = {
      get: async (entryId, version) => {
        calls.push(version === undefined ? { entryId } : { entryId, version })
        return answer(entryId, version) ?? text(entryId, 1, `Note ${Number(entryId.slice(-12))}`)
      },
    }
    return { port, calls }
  }

  const Harness: React.FC<{ view: ViewModel; port: HcpNotesPort }> = ({ view, port }) => {
    const cache = useMemo(() => createHcpNotesCache(port), [port])
    const states = useSyncExternalStore(cache.subscribe, cache.snapshot)
    return (
      <HcpWhatItSawView view={view} formatTime={formatTime} notes={{ states, load: cache.load, retry: cache.retry }} />
    )
  }
  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  const openRow = async (tree: ReturnType<typeof show>, i: number) => {
    fireEvent.press(tree.getAllByTestId(id('HcpWhatItSawRow'))[i])
    await settle()
  }
  const W = (key: keyof typeof WHAT_IT_SAW_COPY) => WHAT_IT_SAW_COPY[key].en

  it('an opened read draws its notes in their own block, under the label "What it read"', async () => {
    const vta = notesPort()
    const tree = show(<Harness view={notesView()} port={vta.port} />)
    await settle()
    // control: closed, there is no block and no label.
    expect(tree.queryByTestId(id('HcpWhatItSawNotesLabel'))).toBeNull()
    await openRow(tree, 0)
    const block = tree.getByTestId(id('HcpWhatItSawNotes'))
    expect(StyleSheet.flatten(block.props.style)).toMatchObject({ borderLeftWidth: 3, borderRadius: 8, gap: 16 })
    expect(StyleSheet.flatten(block.props.style).backgroundColor).toBeTruthy()
    expect(tree.getByTestId(id('HcpWhatItSawNotesLabel'))).toHaveTextContent(W('WhatItSawAction'))
    // The label comes before the first note.
    const kids = block.children.map((c) => (typeof c === 'object' && 'props' in c ? c.props.testID : undefined))
    expect(kids.indexOf(id('HcpWhatItSawNotesLabel'))).toBe(0)
  })

  describe('two reads that look the same', () => {
    const twice = (): ViewModel => {
      const v = hcpWhatItSawView(
        WHAT_IT_SAW_AGENT,
        {
          events: [readOf(1, '2026-11-27T11:20:10.000Z', [1, 2]), readOf(2, '2026-11-27T11:20:40.000Z', [3])],
          cut: false,
        },
        { ok: true, value: undefined },
        WHAT_IT_SAW_NOW
      )
      if ('off' in v) throw new Error('off')
      return v
    }

    it('each row says which read it is and how many notes, and opens its own notes', async () => {
      const vta = notesPort()
      const tree = show(<Harness view={twice()} port={vta.port} />)
      await settle()
      const hints = tree.getAllByTestId(id('HcpWhatItSawRowHint'))
      expect(hints.map((h) => h.props.children)).toEqual([
        'Same minute: read 2 of 2 \u00B7 1 note read',
        'Same minute: read 1 of 2 \u00B7 2 notes read',
      ])
      const label = tree.getAllByTestId(id('HcpWhatItSawRow'))[0].props.accessibilityLabel as string
      expect(label).toContain('Same minute: read 2 of 2, 1 note read')
      // Said aloud with a comma: a screen reader would read the middle dot out.
      expect(label).not.toContain('\u00B7')
      await openRow(tree, 1)
      expect(vta.calls.map((c) => c.entryId)).toEqual([1, 2].map(note))
    })

    // The reads, newest first on the screen, of the given notes and categories: `at` is the second in one minute.
    const interleaved = (reads: { at: number; category: string; entries: number[] }[]): ViewModel => {
      const v = hcpWhatItSawView(
        WHAT_IT_SAW_AGENT,
        {
          events: reads.map((r, i) =>
            readOf(i + 1, `2026-11-27T11:20:${String(r.at).padStart(2, '0')}.000Z`, r.entries, r.category)
          ),
          cut: false,
        },
        { ok: true, value: undefined },
        WHAT_IT_SAW_NOW
      )
      if ('off' in v) throw new Error('off')
      return v
    }
    const hintsOf = (tree: ReturnType<typeof show>) =>
      tree.getAllByTestId(id('HcpWhatItSawRow')).map((row) => {
        const hint = within(row).queryByTestId(id('HcpWhatItSawRowHint'))
        return hint ? String(hint.props.children) : null
      })

    it('A, B, A in one minute: the two A reads are 1 of 2 and 2 of 2, and B (read once) carries no hint', async () => {
      const tree = show(
        <Harness
          view={interleaved([
            { at: 10, category: 'general_preferences', entries: [1] },
            { at: 20, category: 'work_context', entries: [2] },
            { at: 30, category: 'general_preferences', entries: [3] },
          ])}
          port={notesPort().port}
        />
      )
      await settle()
      // Newest first: the later A, then B, then the earlier A.
      expect(hintsOf(tree)).toEqual([
        'Same minute: read 2 of 2 \u00B7 1 note read',
        null,
        'Same minute: read 1 of 2 \u00B7 1 note read',
      ])
    })

    it('two groups interleaved (A, B, A, B) each count their own reads, the oldest of each being 1', async () => {
      const tree = show(
        <Harness
          view={interleaved([
            { at: 5, category: 'general_preferences', entries: [1] },
            { at: 15, category: 'work_context', entries: [2] },
            { at: 25, category: 'general_preferences', entries: [3] },
            { at: 35, category: 'work_context', entries: [4] },
          ])}
          port={notesPort().port}
        />
      )
      await settle()
      expect(hintsOf(tree)).toEqual([
        'Same minute: read 2 of 2 \u00B7 1 note read',
        'Same minute: read 2 of 2 \u00B7 1 note read',
        'Same minute: read 1 of 2 \u00B7 1 note read',
        'Same minute: read 1 of 2 \u00B7 1 note read',
      ])
    })

    it('control: reads in different minutes carry no hint', async () => {
      const tree = show(<Harness view={notesView()} port={notesPort().port} />)
      await settle()
      expect(tree.queryByTestId(id('HcpWhatItSawRowHint'))).toBeNull()
    })
  })

  it('a note that looks like markdown or HTML is drawn exactly as written, with nothing in it to press', async () => {
    const written = '**bold** [x](https://e.x) <b>hi</b>'
    const vta = notesPort((entryId, version) => text(entryId, version ?? 1, written))
    const tree = show(<Harness view={notesView([1], [])} port={vta.port} />)
    await settle()
    await openRow(tree, 0)
    const body = tree.getByTestId(id('HcpWhatItSawNote'))
    // The whole text is one plain string in a Text: no bold or link parts, no tag removed.
    expect(within(body).getByText(written)).toBeTruthy()
    expect(within(body).queryByText('bold')).toBeNull()
    expect(within(body).queryByText('hi')).toBeNull()
    // Nothing inside it can be pressed or acts as a link or button.
    expect(body.findAll((n) => typeof n.props.onPress === 'function' || n.props.accessibilityRole === 'link')).toEqual(
      []
    )
    expect(within(body).queryAllByRole('link')).toEqual([])
    expect(within(body).queryAllByRole('button')).toEqual([])
    fireEvent.press(within(body).getByText(written))
    expect(tree.getAllByTestId(id('HcpWhatItSawNote'))).toHaveLength(1)
  })

  it('fetches nothing until a read is opened, then only its first five, the rest on "Show all", never twice', async () => {
    const vta = notesPort()
    const view = notesView()
    const tree = show(<Harness view={view} port={vta.port} />)
    await settle()
    // control: drawing the list asks for no note.
    expect(vta.calls).toEqual([])
    expect(tree.queryByTestId(id('HcpWhatItSawNotes'))).toBeNull()

    await openRow(tree, 0)
    expect(vta.calls).toEqual([1, 2, 3, 4, 5].map((n) => ({ entryId: note(n), version: 1 })))
    expect(tree.getAllByTestId(id('HcpWhatItSawNote'))).toHaveLength(5)
    expect(tree.getByText('Note 5')).toBeTruthy()
    expect(tree.queryByText('Note 6')).toBeNull()

    fireEvent.press(tree.getByTestId(id('HcpWhatItSawShowAll')))
    await settle()
    expect(vta.calls.map((c) => c.entryId)).toEqual([1, 2, 3, 4, 5, 6, 7].map(note))
    expect(tree.getByText('Note 7')).toBeTruthy()
    expect(tree.queryByTestId(id('HcpWhatItSawShowAll'))).toBeNull()

    // A redraw, and closing and opening the read again, fetch nothing more; the other read was never fetched.
    tree.rerender(
      <BasicAppContext>
        <Harness view={view} port={vta.port} />
      </BasicAppContext>
    )
    await openRow(tree, 0)
    await openRow(tree, 0)
    expect(tree.getByText('Note 7')).toBeTruthy()
    expect(vta.calls).toHaveLength(7)
    expect(vta.calls.some((c) => c.entryId === note(8))).toBe(false)
  })

  it('a read of five notes or fewer shows them all, with no "Show all"', async () => {
    const vta = notesPort()
    const tree = show(<Harness view={notesView()} port={vta.port} />)
    await openRow(tree, 1)
    expect(vta.calls).toEqual([{ entryId: note(8), version: 1 }])
    expect(tree.getByText('Note 8')).toBeTruthy()
    expect(tree.queryByTestId(id('HcpWhatItSawShowAll'))).toBeNull()
  })

  it('shows the version read; a newer current one (the version refused) says "Changed since it was read"', async () => {
    const vta = notesPort((entryId, version) => {
      if (entryId === note(1)) return text(entryId, 1, 'Name: Maya Rivera')
      if (entryId === note(2))
        return version === undefined ? text(entryId, 3, 'Grade: 11') : { ok: false, kind: 'notAvailable' }
      return undefined
    })
    const tree = show(<Harness view={notesView([1, 2])} port={vta.port} />)
    await openRow(tree, 0)
    expect(tree.getByText('Name: Maya Rivera')).toBeTruthy()
    expect(tree.getByText('Grade: 11')).toBeTruthy()
    // One "changed" line: under the newer note only (control: the version read has none).
    expect(tree.getAllByText(W('WhatItSawNoteChanged'))).toHaveLength(1)
    const [exact, newer] = tree.getAllByTestId(id('HcpWhatItSawNote'))
    expect(exact.findAll((n) => n.props.testID === id('HcpWhatItSawNoteChanged'))).toHaveLength(0)
    expect(newer.findAll((n) => n.props.testID === id('HcpWhatItSawNoteChanged')).length).toBeGreaterThan(0)
    expect(vta.calls).toEqual([
      { entryId: note(1), version: 1 },
      { entryId: note(2), version: 1 },
      { entryId: note(2) },
    ])
  })

  it('a note the person withdrew reads "A note you\'ve since deleted"', async () => {
    const vta = notesPort((entryId) => text(entryId, 1, 'Grade: 10', 'deleted'))
    const tree = show(<Harness view={notesView([1])} port={vta.port} />)
    await openRow(tree, 0)
    expect(tree.getByTestId(id('HcpWhatItSawNoteDeleted'))).toBeTruthy()
    expect(tree.getByText(W('WhatItSawNoteDeleted'))).toBeTruthy()
    expect(tree.queryByText('Grade: 10')).toBeNull()
    expect(tree.queryByTestId(id('HcpWhatItSawNoteFailed'))).toBeNull()
  })

  it("a note refused as not the person's own shows nothing at all; control: their own note shows its text", async () => {
    const vta = notesPort((entryId) =>
      entryId === note(1)
        ? { ok: false, kind: 'notAvailable' }
        : entryId === note(2)
          ? text(note(9), 1, 'Not yours')
          : undefined
    )
    const tree = show(<Harness view={notesView([1, 2, 3])} port={vta.port} />)
    await openRow(tree, 0)
    expect(tree.getAllByTestId(id('HcpWhatItSawNote'))).toHaveLength(1)
    expect(tree.getByText('Note 3')).toBeTruthy()
    expect(tree.queryByText('Not yours')).toBeNull()
    for (const key of ['HcpWhatItSawNoteDeleted', 'HcpWhatItSawNoteFailed', 'HcpWhatItSawNoteChanged']) {
      expect(tree.queryByTestId(id(key))).toBeNull()
    }
    // The row keeps its own words.
    expect(tree.getAllByTestId(id('HcpWhatItSawRow'))[0].props.accessibilityLabel).toBe(
      'Read your general preferences to personalize its answers for you, at 11:42'
    )
  })

  it('a failed fetch says "Couldn\'t load this note", and "Try again" fetches it again', async () => {
    let up = false
    const vta = notesPort(() => (up ? undefined : { ok: false, kind: 'unreachable' }))
    const tree = show(<Harness view={notesView([1])} port={vta.port} />)
    await openRow(tree, 0)
    expect(tree.getByText(W('WhatItSawNoteFailed'))).toBeTruthy()
    expect(tree.queryByText('Note 1')).toBeNull()
    up = true
    fireEvent.press(tree.getByTestId(id('HcpWhatItSawNoteRetry')))
    await settle()
    expect(tree.getByText('Note 1')).toBeTruthy()
    expect(tree.queryByTestId(id('HcpWhatItSawNoteFailed'))).toBeNull()
    expect(vta.calls).toEqual([
      { entryId: note(1), version: 1 },
      { entryId: note(1), version: 1 },
    ])
  })

  // control: with no notes given, a row is no button and opens nothing.
  it('control: without notes, a read row is not a button and opens nothing', () => {
    const tree = show(<HcpWhatItSawView view={notesView()} formatTime={formatTime} />)
    const row = tree.getAllByTestId(id('HcpWhatItSawRow'))[0]
    expect(row.props.accessibilityRole).toBeUndefined()
    fireEvent.press(row)
    expect(tree.queryByTestId(id('HcpWhatItSawNotes'))).toBeNull()
  })
})

describe('whatItSawWords', () => {
  it('formats time, last and until, and leaves counts and labels as the copy has them', () => {
    const line = model('hcp-what-it-saw').summaryLine
    if (!line) throw new Error('no summary')
    expect(whatItSawWords(line, 'en', formatTime)).toBe(
      '2 reads of general preferences and scheduling preferences, last at at 11:42. It can use what it read until at 11:57.'
    )
    expect(whatItSawWords(line, 'fr', formatTime)).toBe(
      "2 lectures (préférences générales et préférences d'agenda), la dernière à at 11:42. Il peut utiliser ce qu'il a lu jusqu'à at 11:57."
    )
  })

  // control: with an identity format, the ISO instant is what comes out, so the test above is about formatTime.
  it('control: an identity format leaves the instant in', () => {
    const row = model('hcp-what-it-saw').rows[2]
    expect(whatItSawWords(row, 'en', (iso) => iso)).toBe('Connected, 2026-11-27T11:05:00.000Z')
  })
})

describe('the HCP word sources of these views', () => {
  it("read each summary back to its own key: the short one is not the long one's first sentence", () => {
    const long = whatItSawWords(model('hcp-what-it-saw').summaryLine!, 'en', formatTime)
    const short = whatItSawWords(model('hcp-what-it-saw-revoked').summaryLine!, 'en', formatTime)
    expect(HCP_WHAT_IT_SAW_WORD_SOURCE.wordOf(long)).toBe('HcpWhatItSaw.WhatItSawSummary')
    expect(HCP_WHAT_IT_SAW_WORD_SOURCE.wordOf(short)).toBe('HcpWhatItSaw.WhatItSawSummaryNoUntil')
  })

  // control: with values free to cross a full stop, the table does not build: the guard that forced the narrower
  // wildcard is real.
  it('control: the what-it-saw table with ".+" placeholders fails to build, naming both summaries', () => {
    expect(() => buildHcpWordSource(WHAT_IT_SAW_COPY, 'HcpWhatItSaw.')).toThrow(
      /HcpWhatItSaw\.WhatItSawSummary and HcpWhatItSaw\.WhatItSawSummaryNoUntil/
    )
  })

  it("no table's English text is read as a word of another table's source", () => {
    const sources = {
      'Hcp.': HCP_WORD_SOURCE,
      'HcpWhatItSaw.': HCP_WHAT_IT_SAW_WORD_SOURCE,
      'HcpAnswers.': HCP_ANSWERS_WORD_SOURCE,
    }
    const crossed: string[] = []
    for (const [prefix, table] of Object.entries(HCP_COPY_TABLES)) {
      for (const [key, { en: text }] of Object.entries(table)) {
        // The template itself, and the template with each placeholder filled as a view would.
        const filled = text.replace(/\{\{\w+\}\}/g, 'x')
        for (const [other, source] of Object.entries(sources)) {
          if (other === prefix) continue
          for (const t of [text, filled]) {
            const word = source.wordOf(t)
            if (word) crossed.push(`${prefix}${key} read as ${word}`)
          }
        }
      }
    }
    expect(crossed).toEqual([])
    // control: a source does read its own table's filled text.
    expect(HCP_ANSWERS_WORD_SOURCE.wordOf('Off')).toBe('HcpAnswers.AnswersValueOff')
    expect(HCP_WHAT_IT_SAW_WORD_SOURCE.wordOf('Connected, x')).toBe('HcpWhatItSaw.WhatItSawConnected')
  })
})

describe('the part 11 views', () => {
  it('import no logic action: view models are passed in, changes go through props', () => {
    for (const file of ['HcpWhatItSawView.tsx', 'HcpAnswersRow.tsx', 'HcpAnswersSheet.tsx', 'useAnswersCopy.ts']) {
      const source = readFileSync(path.join(__dirname, '..', file), 'utf8')
      const imports = [...source.matchAll(/^import ([^\n]*) from '([^']+)'/gm)].map((m) => ({ what: m[1], from: m[2] }))
      // A value import from track C's hcp/ logic, other than the copy and the text helper (both turn keys into words),
      // or from the module's own logic (a file directly under connected-agents/).
      const logic = imports
        .filter((i) => !i.what.startsWith('type '))
        .filter((i) => /^\.\.\/(?!\.\.\/)/.test(i.from) || /^\.\.\/\.\.\/(?!\.\.\/|components\/)/.test(i.from))
        .filter((i) => !['../answersOn/copy', '../whatItSaw/view'].includes(i.from))
        .map((i) => i.from)
      expect({ file, logic }).toEqual({ file, logic: [] })
      // And from those two, the helper only: never the view model builder or an action.
      const named = imports.filter((i) =>
        /changeHcpAnswers|setHcpAnswers|loadHcpAnswersView|readHcpAudit|readHcpSummary|hcpWhatItSawView\b/.test(i.what)
      )
      expect({ file, named }).toEqual({ file, named: [] })
    }
  })
})
