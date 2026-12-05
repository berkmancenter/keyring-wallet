/**
 * The row at the top of the AI agents list while requests wait for this phone's decision: "Requests", "2 waiting",
 * the count in red, and a chevron. A tap opens Requests in the same tab. The tab's badge counts the same requests,
 * so the badge, this row and the screen it opens agree. Drawn only while something waits: with nothing waiting,
 * nothing is added to the list.
 *
 * The words are Requests' own (`Requests.Row`, `Requests.RowWaiting`), as on My VTA's card.
 *
 * @module connected-agents/components/RequestsWaitingRow
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'

import { AGENT_COLORS } from './agentStyle'

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    margin: 14,
    marginBottom: 0,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    borderLeftWidth: 4,
    borderLeftColor: AGENT_COLORS.primary,
    backgroundColor: '#FFFFFF',
  },
  words: { flex: 1, gap: 2 },
  title: { fontFamily: 'SourceSans3-Bold', fontSize: 17, color: AGENT_COLORS.text },
  count: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.muted },
  badge: {
    minWidth: 24,
    height: 24,
    borderRadius: 12,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#D21E30',
  },
  badgeText: { color: '#FFFFFF', fontSize: 13, lineHeight: 18, fontWeight: '700' },
})

export interface RequestsWaitingRowProps {
  /** How many requests wait: the tab badge's count. */
  count: number
  onOpen: () => void
}

export const RequestsWaitingRow: React.FC<RequestsWaitingRowProps> = ({ count, onOpen }) => {
  const { t } = useTranslation()
  if (count <= 0) return null
  const waiting = t('Requests.RowWaiting', { count }) as string
  return (
    <Pressable
      style={styles.row}
      onPress={onOpen}
      accessibilityRole="button"
      accessibilityLabel={`${t('Requests.Row')}, ${waiting}`}
      testID={testIdWithKey('AiAgentsRequestsRow')}
    >
      <Icon name="bell-ring-outline" size={22} color={AGENT_COLORS.primary} />
      <View style={styles.words}>
        <ThemedText style={styles.title}>{t('Requests.Row')}</ThemedText>
        <ThemedText style={styles.count} testID={testIdWithKey('AiAgentsRequestsRowCount')}>
          {waiting}
        </ThemedText>
      </View>
      <View style={styles.badge}>
        <ThemedText style={styles.badgeText}>{count > 99 ? '99+' : String(count)}</ThemedText>
      </View>
      <Icon name="chevron-right" size={22} color={AGENT_COLORS.muted} />
    </Pressable>
  )
}

export default RequestsWaitingRow
