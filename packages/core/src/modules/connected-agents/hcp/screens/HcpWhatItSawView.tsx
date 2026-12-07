import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../../utils/testable'
import { AGENT_COLORS } from '../../components/agentStyle'
import ConnectNotice from '../../components/ConnectNotice'
import type { HcpCopyLanguage } from '../copy'
import type { HcpNoteState, HcpWhatItSawNotes } from '../whatItSaw/notes'
import {
  hcpWhatItSawText,
  whatItSawNoteKey,
  whatItSawNotesShown,
  type HcpWhatItSawResult,
  type WhatItSawNote,
  type WhatItSawRow,
} from '../whatItSaw/view'

import { hcpLanguageOf } from './useHcpCopy'

// Canvas frame 53: the title as a heading, the summary in a card, the rows in a second card, each with its icon and a
// rule between rows. The canvas note, the lane band and the "<title>" stand-in are canvas-only.
const styles = StyleSheet.create({
  screen: { flex: 1 },
  loading: { marginTop: 32 },
  body: { padding: 16, gap: 16, paddingBottom: 24 },
  title: { fontFamily: 'SourceSans3-Bold', fontSize: 24, lineHeight: 30, color: AGENT_COLORS.text },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#D9D9DE',
    paddingHorizontal: 16,
  },
  summary: {
    fontFamily: 'SourceSans3-Regular',
    fontSize: 18,
    lineHeight: 25,
    color: AGENT_COLORS.text,
    paddingVertical: 14,
  },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 14, paddingVertical: 14 },
  rowRule: { borderTopWidth: 1, borderTopColor: '#E7E7E9' },
  rowTexts: { flex: 1, gap: 2 },
  rowText: { fontFamily: 'SourceSans3-Regular', fontSize: 18, lineHeight: 25, color: AGENT_COLORS.text },
  quiet: { fontFamily: 'SourceSans3-Regular', fontSize: 16, lineHeight: 22, color: AGENT_COLORS.muted },
  retry: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  retryText: { fontFamily: 'SourceSans3-Bold', fontSize: 17, color: AGENT_COLORS.primary },
  // On a read that looks the same as another (same title, same minute): which one it is, and its note count.
  rowHint: { fontFamily: 'SourceSans3-Regular', fontSize: 16, lineHeight: 22, color: AGENT_COLORS.muted },
  // An opened read's notes, under its row, in from the row's icon: their own muted, quoted block, so they read as what
  // was read and not as more of the row's own words.
  notes: {
    marginLeft: 40,
    marginBottom: 14,
    padding: 12,
    gap: 16,
    backgroundColor: AGENT_COLORS.quietBg,
    borderRadius: 8,
    borderLeftWidth: 3,
    borderLeftColor: AGENT_COLORS.edge,
  },
  notesLabel: { fontFamily: 'SourceSans3-Bold', fontSize: 14, lineHeight: 20, color: AGENT_COLORS.muted },
  note: { gap: 2 },
  noteLoading: { alignSelf: 'flex-start' },
  noteTitle: { fontFamily: 'SourceSans3-Bold', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.text },
  noteText: { fontFamily: 'SourceSans3-Regular', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.text },
  link: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  linkText: { fontFamily: 'SourceSans3-Bold', fontSize: 17, color: AGENT_COLORS.primary },
})

/**
 * The icon of each kind of row: an eye for a read and a tick for "Connected", as frame 53 draws them. The frame draws
 * no revoked or told row, so those are this view's (the base list's "Revoked", the notice line's bell, and the bell
 * struck through for a notice the VTA gave up on: `revocation.notified` for this grant with any outcome but
 * `delivered`, as trust-tasks #1408 reads it per grant).
 * Typed by the row's key, so a row kind added to the view model fails the type check here until it has its icon.
 */
export const WHAT_IT_SAW_ICONS: Record<WhatItSawRow['key'], string> = {
  WhatItSawRead: 'eye-outline',
  WhatItSawReadOther: 'eye-outline',
  WhatItSawConnected: 'check',
  WhatItSawRevoked: 'close-circle-outline',
  WhatItSawTold: 'bell-outline',
  WhatItSawNotTold: 'bell-off-outline',
}

/**
 * The hint under a read that looks the same as another: "Same minute: read 1 of 2 · 3 notes read". Undefined for any
 * other row. `separator` joins its two parts: the middle dot on screen, but a comma in the spoken label, which a screen
 * reader would otherwise say as "middle dot".
 */
export function whatItSawClashHint(
  row: WhatItSawRow,
  words: (line: Parameters<typeof hcpWhatItSawText>[0]) => string,
  separator = ' \u00B7 '
): string | undefined {
  if (!('clash' in row) || row.clash === undefined) return undefined
  const { n, of, noteCount } = row.clash
  const nth = words({ key: 'WhatItSawReadNth', params: { n, of } })
  if (noteCount === undefined) return nth
  const notes =
    noteCount === 1
      ? words({ key: 'WhatItSawNotesOne' })
      : words({ key: 'WhatItSawNotesMany', params: { count: noteCount } })
  return `${nth}${separator}${notes}`
}

/** The time parameters of every line of the view: each is an ISO-8601 instant the screen formats. */
const TIME_PARAMS = new Set(['time', 'last', 'until'])

type Line = Parameters<typeof hcpWhatItSawText>[0]

/** A line as text in `lang`, with its times formatted for this phone first (labels and numbers as the copy has them). */
export function whatItSawWords(line: Line, lang: HcpCopyLanguage, formatTime: (iso: string) => string): string {
  const params: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(line.params ?? {})) {
    params[name] = TIME_PARAMS.has(name) && typeof value === 'string' ? formatTime(value) : value
  }
  return hcpWhatItSawText({ key: line.key, params }, lang)
}

export interface HcpWhatItSawViewProps {
  /** `hcpWhatItSawView`'s result; undefined while the two reads run. */
  view?: HcpWhatItSawResult
  /** Formats an ISO-8601 instant for this phone. */
  formatTime: (iso: string) => string
  /**
   * "Try again", offered only when the VTA could not be reached: the wiring reads again. Left out, no retry is drawn.
   * Never offered on a refusal, which the same read would meet again.
   */
  onRetry?: () => void
  /**
   * The notes behind the reads (`useHcpReadNotes`). Given, a read that names notes opens on a tap: the view then asks
   * `load` for its first notes, and for the rest on "Show all", and never before. Left out, no row opens.
   */
  notes?: HcpWhatItSawNotes
}

/** One note of an opened read: its text (and "Changed since it was read"), "deleted", a failure, or nothing. */
const NoteLine: React.FC<{
  state?: HcpNoteState
  words: (line: Line) => string
  onRetry: () => void
  retryWord: string
}> = ({ state, words, onRetry, retryWord }) => {
  if (state === undefined || state.kind === 'loading') {
    return <ActivityIndicator size="small" style={styles.noteLoading} />
  }
  if (state.kind === 'hidden') return null
  if (state.kind === 'deleted') {
    return (
      <ThemedText style={styles.quiet} testID={testIdWithKey('HcpWhatItSawNoteDeleted')}>
        {words({ key: 'WhatItSawNoteDeleted' })}
      </ThemedText>
    )
  }
  if (state.kind === 'failed') {
    return (
      <View>
        <ThemedText style={styles.quiet} testID={testIdWithKey('HcpWhatItSawNoteFailed')}>
          {words({ key: 'WhatItSawNoteFailed' })}
        </ThemedText>
        <TouchableOpacity
          style={styles.link}
          onPress={onRetry}
          accessibilityRole="button"
          accessibilityLabel={retryWord}
          testID={testIdWithKey('HcpWhatItSawNoteRetry')}
        >
          <ThemedText style={styles.linkText}>{retryWord}</ThemedText>
        </TouchableOpacity>
      </View>
    )
  }
  // Plain text only: the note's words as strings in a Text, never read as markup.
  return (
    <View style={styles.note} accessible testID={testIdWithKey('HcpWhatItSawNote')}>
      {state.title ? <ThemedText style={styles.noteTitle}>{state.title}</ThemedText> : null}
      <ThemedText style={styles.noteText}>{state.text}</ThemedText>
      {state.changed ? (
        <ThemedText style={styles.quiet} testID={testIdWithKey('HcpWhatItSawNoteChanged')}>
          {words({ key: 'WhatItSawNoteChanged' })}
        </ThemedText>
      ) : null}
    </View>
  )
}

/**
 * "What <name> saw" (canvas frame 53; plan §6 "HCP lane screens"; step 7.29, C4): what one HCP agent read and what
 * happened to its grant, drawn from `hcpWhatItSawView` (hcp/whatItSaw/view.ts).
 *
 * - The title, then the summary line in a card when the view has one, then the rows newest first, each "Read your
 *   <category> to <purpose>, <time>" (or "…for another purpose"), "Connected", "Revoked" or "Told it was revoked", with
 *   its time.
 * - `empty`: "It hasn't read anything yet." in the rows' card, under any grant rows.
 * - `unknown`: "We can't tell yet what it has read." alone: the grant is not known, so there are no rows, no summary and
 *   no "hasn't read anything".
 * - `more`: "Showing the earliest 500." under the rows.
 * - `error`: the unreachable line, with "Try again" when `onRetry` is given, or the refusal, with no retry. Whatever
 *   was read is still drawn.
 * - A read that names notes opens on a tap (with `notes`): its first five notes are fetched then, and the rest on "Show
 *   all"; each shows its text, "A note you've since deleted", "Couldn't load this note" with "Try again", or nothing
 *   (`../whatItSaw/notes.ts` decides which). Nothing is fetched for a read not opened.
 * - `off` (the HCP flags were found off): nothing. No copy exists for it, on purpose (see the view model): with the
 *   flags off this screen is not reachable.
 *
 * A view: it reads nothing and calls nothing but its props. `HcpWhatItSawScreen` draws it, opened from "What it saw" on
 * the agent's list row (frame 52); the agent's details, the design's other way in, do not exist on the HCP lane yet.
 */
const HcpWhatItSawView: React.FC<HcpWhatItSawViewProps> = ({ view, formatTime, onRetry, notes }) => {
  const { t, i18n } = useTranslation()
  const lang = hcpLanguageOf(i18n?.language ?? 'en')
  // The rows opened, and those whose notes are all shown, by the row's place in the view.
  const [open, setOpen] = useState<ReadonlySet<number>>(() => new Set())
  const [all, setAll] = useState<ReadonlySet<number>>(() => new Set())
  // A new view (a read again) may place its rows differently: every row starts closed.
  useEffect(() => {
    setOpen(new Set())
    setAll(new Set())
  }, [view])
  if (view === undefined) {
    return (
      <View style={styles.screen} testID={testIdWithKey('HcpWhatItSaw')}>
        <ActivityIndicator style={styles.loading} />
      </View>
    )
  }
  if ('off' in view) return null

  const words = (line: Line) => whatItSawWords(line, lang, formatTime)
  const title = words(view.title)
  const hasRowsCard = view.rows.length > 0 || view.empty !== undefined
  const errorWords = view.error ? words(view.error) : undefined
  const canRetry = view.error?.key === 'WhatItSawUnreachable' && onRetry !== undefined
  const retryWord = t('ConnectedAgents.TryAgain')

  const toggle = (i: number, rowNotes: readonly WhatItSawNote[]) => {
    // Opening is the only time a read's notes are asked for: its first ones, or all once "Show all" was pressed.
    if (!open.has(i)) notes?.load(whatItSawNotesShown(rowNotes, all.has(i)))
    setOpen((prev) => {
      const next = new Set(prev)
      if (!next.delete(i)) next.add(i)
      return next
    })
  }
  const showAll = (i: number, rowNotes: readonly WhatItSawNote[]) => {
    notes?.load(rowNotes)
    setAll((prev) => new Set(prev).add(i))
  }

  return (
    <View style={styles.screen} testID={testIdWithKey('HcpWhatItSaw')}>
      <ScrollView contentContainerStyle={styles.body}>
        <ThemedText style={styles.title} accessibilityRole="header">
          {title}
        </ThemedText>
        {errorWords ? (
          <View>
            <ConnectNotice
              text={errorWords}
              tone="warn"
              icon={view.error?.key === 'WhatItSawUnreachable' ? 'wifi-off' : 'alert-outline'}
              testID={testIdWithKey('HcpWhatItSawError')}
            />
            {canRetry ? (
              <TouchableOpacity
                style={styles.retry}
                onPress={onRetry}
                accessibilityRole="button"
                accessibilityLabel={t('ConnectedAgents.TryAgain')}
                testID={testIdWithKey('HcpWhatItSawRetry')}
              >
                <ThemedText style={styles.retryText}>{t('ConnectedAgents.TryAgain')}</ThemedText>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}
        {view.unknown ? (
          <ThemedText style={styles.quiet} testID={testIdWithKey('HcpWhatItSawUnknown')}>
            {words(view.unknown)}
          </ThemedText>
        ) : null}
        {view.summaryLine ? (
          <View style={styles.card} testID={testIdWithKey('HcpWhatItSawSummary')}>
            <ThemedText style={styles.summary}>{words(view.summaryLine)}</ThemedText>
          </View>
        ) : null}
        {hasRowsCard ? (
          <View style={styles.card} testID={testIdWithKey('HcpWhatItSawRows')}>
            {view.rows.map((row, i) => {
              const hint = whatItSawClashHint(row, words)
              const text = words(row)
              // The row said aloud with its hint, so two reads that look the same sound different too. The hint's dot
              // becomes a comma here: a screen reader says a middle dot aloud.
              const spokenHint = hint ? whatItSawClashHint(row, words, ', ') : undefined
              const label = spokenHint ? `${text}. ${spokenHint}` : text
              const rowBody = (
                <View style={styles.rowTexts}>
                  <ThemedText style={styles.rowText}>{text}</ThemedText>
                  {hint ? (
                    <ThemedText style={styles.rowHint} testID={testIdWithKey('HcpWhatItSawRowHint')}>
                      {hint}
                    </ThemedText>
                  ) : null}
                </View>
              )
              const rowNotes = 'notes' in row ? row.notes : undefined
              const icon = (
                <Icon
                  name={WHAT_IT_SAW_ICONS[row.key]}
                  size={26}
                  color={AGENT_COLORS.primary}
                  accessibilityElementsHidden
                />
              )
              if (notes === undefined || rowNotes === undefined || rowNotes.length === 0) {
                return (
                  <View
                    // Rows have no id of their own; their order is the view model's and never changes under the view.
                    key={`${i}-${row.key}`}
                    style={[styles.row, i > 0 && styles.rowRule]}
                    accessible
                    accessibilityLabel={label}
                    testID={testIdWithKey('HcpWhatItSawRow')}
                  >
                    {icon}
                    {rowBody}
                  </View>
                )
              }
              const cache: HcpWhatItSawNotes = notes
              const expanded = open.has(i)
              const shown = whatItSawNotesShown(rowNotes, all.has(i))
              return (
                <View key={`${i}-${row.key}`} style={i > 0 && styles.rowRule}>
                  <TouchableOpacity
                    style={styles.row}
                    onPress={() => toggle(i, rowNotes)}
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    accessibilityState={{ expanded }}
                    testID={testIdWithKey('HcpWhatItSawRow')}
                  >
                    {icon}
                    {rowBody}
                    <Icon
                      name={expanded ? 'chevron-up' : 'chevron-down'}
                      size={24}
                      color={AGENT_COLORS.muted}
                      accessibilityElementsHidden
                    />
                  </TouchableOpacity>
                  {expanded ? (
                    <View style={styles.notes} testID={testIdWithKey('HcpWhatItSawNotes')}>
                      <ThemedText
                        style={styles.notesLabel}
                        accessibilityRole="header"
                        testID={testIdWithKey('HcpWhatItSawNotesLabel')}
                      >
                        {words({ key: 'WhatItSawAction' })}
                      </ThemedText>
                      {shown.map((note) => (
                        <NoteLine
                          key={whatItSawNoteKey(note)}
                          state={cache.states.get(whatItSawNoteKey(note))}
                          words={words}
                          onRetry={() => cache.retry(note)}
                          retryWord={retryWord}
                        />
                      ))}
                      {shown.length < rowNotes.length ? (
                        <TouchableOpacity
                          style={styles.link}
                          onPress={() => showAll(i, rowNotes)}
                          accessibilityRole="button"
                          testID={testIdWithKey('HcpWhatItSawShowAll')}
                        >
                          <ThemedText style={styles.linkText}>{words({ key: 'WhatItSawShowAll' })}</ThemedText>
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              )
            })}
            {view.empty ? (
              <View style={[styles.row, view.rows.length > 0 && styles.rowRule]}>
                <ThemedText style={styles.quiet} testID={testIdWithKey('HcpWhatItSawEmpty')}>
                  {words(view.empty)}
                </ThemedText>
              </View>
            ) : null}
          </View>
        ) : null}
        {view.more ? (
          <ThemedText style={styles.quiet} testID={testIdWithKey('HcpWhatItSawMore')}>
            {words(view.more)}
          </ThemedText>
        ) : null}
      </ScrollView>
    </View>
  )
}

export default HcpWhatItSawView
