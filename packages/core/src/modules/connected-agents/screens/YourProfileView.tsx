/**
 * "Your profile" (12-05): what is on the person's profile, and who can read it. A view: it reads nothing and saves
 * nothing; the wiring (`screens/agents/YourProfileScreen.tsx`) gives it the notes and the readers' rows.
 *
 * - "On your profile": each note's text, "Nothing on your profile yet." when the profile was read and holds none, and
 *   "Add a note". A read that failed says so, with "Try again"; it is never told as an empty profile.
 * - "Who can read it": one row per reader (an app, a school, or an AI agent that reads by HCP), given by the wiring,
 *   or "No app or school can read your profile." once read with none. A read that failed says so, with "Try again".
 *
 * Each section is read on its own: either may be slow, or fail, while the other is shown.
 *
 * @module connected-agents/screens/YourProfileView
 */
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../components/texts/ThemedText'
import { useTheme } from '../../../contexts/theme'
import { testIdWithKey } from '../../../utils/testable'
import MemoriesFailed from '../components/MemoriesFailed'
import { AGENT_COLORS } from '../components/agentStyle'

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { padding: 14, gap: 10, paddingBottom: 24 },
  heading: { fontFamily: 'SourceSans3-Bold', fontSize: 20, color: AGENT_COLORS.text, marginTop: 8 },
  note: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D6D6DA',
    padding: 12,
  },
  noteText: { fontFamily: 'SourceSans3-Regular', fontSize: 16, lineHeight: 22, color: AGENT_COLORS.text },
  empty: { fontFamily: 'SourceSans3-Regular', fontSize: 16, lineHeight: 22, color: AGENT_COLORS.muted },
  add: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, alignSelf: 'flex-start' },
  link: { fontFamily: 'SourceSans3-Bold', fontSize: 16, color: AGENT_COLORS.primary },
  failed: { fontFamily: 'SourceSans3-Regular', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.text },
  tryAgain: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
})

/** One note as the view draws it: its text, absent when it is not a plain text one (then it is not drawn). */
export interface ProfileNote {
  id: string
  text?: string
}

export interface YourProfileViewProps {
  /** The notes on the profile; undefined while they are read (or when their read failed). */
  notes?: readonly ProfileNote[]
  /** The notes could not be read. */
  notesFailed?: boolean
  onNotesTryAgain?: () => void
  /** "Add a note": the wiring opens the new note screen. */
  onAddNote: () => void
  /** How many readers there are; undefined while they are read (or when their read failed). */
  readers?: number
  /** The readers could not be read, or not within their wait. */
  readersFailed?: boolean
  onReadersTryAgain?: () => void
  /** The readers' rows (`MemoryAccessRow`), drawn by the wiring. */
  readerRows?: React.ReactNode
  /** Pull to refresh: resolves once both sections are drawn again. Left out, no pull. */
  onPull?: () => Promise<void>
}

const YourProfileView: React.FC<YourProfileViewProps> = ({
  notes,
  notesFailed,
  onNotesTryAgain,
  onAddNote,
  readers,
  readersFailed,
  onReadersTryAgain,
  readerRows,
  onPull,
}) => {
  const { t } = useTranslation()
  const { ColorPalette } = useTheme()
  const [pulling, setPulling] = useState(false)
  const pullControl = onPull ? (
    <RefreshControl
      refreshing={pulling}
      tintColor={ColorPalette.brand.primary}
      onRefresh={() => {
        setPulling(true)
        void onPull()
          .catch(() => undefined)
          .finally(() => setPulling(false))
      }}
    />
  ) : undefined
  const add = t('ConnectedAgents.HcpAddNote')
  const shownNotes = (notes ?? []).filter((n): n is ProfileNote & { text: string } => Boolean(n.text))

  return (
    <View style={styles.screen} testID={testIdWithKey('YourProfile')}>
      <ScrollView contentContainerStyle={styles.body} refreshControl={pullControl}>
        <ThemedText style={styles.heading} accessibilityRole="header">
          {t('ConnectedAgents.ProfileOnIt')}
        </ThemedText>
        {notesFailed && notes === undefined ? (
          <MemoriesFailed onTryAgain={onNotesTryAgain} />
        ) : notes === undefined ? (
          <ActivityIndicator testID={testIdWithKey('YourProfileNotesLoading')} />
        ) : notes.length === 0 ? (
          // Only of a read that succeeded with none: a note that is not plain text is not drawn, but it is not "none".
          <ThemedText style={styles.empty} testID={testIdWithKey('YourProfileEmpty')}>
            {t('ConnectedAgents.ProfileEmpty')}
          </ThemedText>
        ) : (
          shownNotes.map((n) => (
            <View key={n.id} style={styles.note} testID={testIdWithKey('YourProfileNote')}>
              <ThemedText style={styles.noteText}>{n.text}</ThemedText>
            </View>
          ))
        )}
        <TouchableOpacity
          style={styles.add}
          onPress={onAddNote}
          accessibilityRole="button"
          accessibilityLabel={add}
          testID={testIdWithKey('YourProfileAddNote')}
        >
          <Icon name="plus" size={22} color={AGENT_COLORS.primary} accessibilityElementsHidden />
          <ThemedText style={styles.link}>{add}</ThemedText>
        </TouchableOpacity>

        <ThemedText style={styles.heading} accessibilityRole="header">
          {t('ConnectedAgents.ProfileWhoReads')}
        </ThemedText>
        {readersFailed && readers === undefined ? (
          <View testID={testIdWithKey('YourProfileReadersFailed')}>
            <ThemedText style={styles.failed} accessibilityRole="alert">
              {t('ConnectedAgents.ProfileLoadFailed')}
            </ThemedText>
            {onReadersTryAgain ? (
              <TouchableOpacity
                style={styles.tryAgain}
                onPress={onReadersTryAgain}
                accessibilityRole="button"
                accessibilityLabel={t('ConnectedAgents.TryAgain')}
                testID={testIdWithKey('YourProfileReadersTryAgain')}
              >
                <ThemedText style={styles.link}>{t('ConnectedAgents.TryAgain')}</ThemedText>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : readers === undefined ? (
          <ActivityIndicator testID={testIdWithKey('YourProfileReadersLoading')} />
        ) : readers === 0 ? (
          <ThemedText style={styles.empty} testID={testIdWithKey('YourProfileNoReaders')}>
            {t('ConnectedAgents.ProfileNoReaders')}
          </ThemedText>
        ) : (
          readerRows
        )}
      </ScrollView>
    </View>
  )
}

export default YourProfileView
