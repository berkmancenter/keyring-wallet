import React from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../../utils/testable'
import { AgentAvatar, AgentTag } from '../../components/AgentMark'
import { AGENT_COLORS } from '../../components/agentStyle'
import HcpNoticeLine from '../../hcp/screens/HcpNoticeLine'
import { hcpLanguageOf } from '../../hcp/screens/useHcpCopy'
import { hcpNoticeLine } from '../../hcp/status'
import type { HcpConnection } from '../../hcp/types'
import { HCP_CATEGORY_LABELS, hcpListForm, type HcpCategoryLabel } from '../../hcp/whatItSaw/labels'
import { hcpWhatItSawText } from '../../hcp/whatItSaw/view'
import type { AgentConnection, MemoryRef } from '../../types'
import type { LinkedStatus } from '../rows'

import { LinkedHalfLines, LinkedStatusChip, linkedCanRevoke, linkedCanTryAgain } from './LinkedParts'

/** Names are shown as typed: i18next's escaping would print an apostrophe as &#39; (as the agent list does). */
const RAW = { interpolation: { escapeValue: false } }

// Drawn like the base and HCP details (screens/AgentDetailsView, hcp/screens/HcpAgentDetailsView): the robot, the name
// with "AI agent" and the status on a chip at the head; then each half's own card, side by side; Revoke at the foot.
const styles = StyleSheet.create({
  body: { padding: 16, gap: 14, paddingBottom: 28 },
  head: { flexDirection: 'row', gap: 14, alignItems: 'flex-start' },
  who: { flex: 1, gap: 6 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  name: { fontFamily: 'SourceSans3-Bold', fontSize: 24, lineHeight: 30, color: AGENT_COLORS.text },
  halves: { flexDirection: 'row', gap: 10, alignItems: 'stretch' },
  group: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D9D9DE',
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 8,
  },
  heading: { fontFamily: 'SourceSans3-Bold', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.text },
  line: { fontFamily: 'SourceSans3-Regular', fontSize: 16, lineHeight: 22, color: AGENT_COLORS.text },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  link: { flex: 1, fontFamily: 'SourceSans3-Bold', fontSize: 16, color: AGENT_COLORS.primary },
  button: {
    minHeight: 52,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  revoke: { borderColor: AGENT_COLORS.danger },
  danger: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: AGENT_COLORS.danger },
  tryAgain: { borderColor: AGENT_COLORS.primary },
  tryAgainText: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: AGENT_COLORS.primary },
})

export interface LinkedAgentDetailsViewProps {
  /** The agent-connect half: its name, rooms and memories. */
  record: AgentConnection
  /** The HCP half: its notice line once its grant ended. */
  connection: HcpConnection
  /** The one status, from `linkedStatus`. */
  status: LinkedStatus
  /** The names of the memories it can use (the agent-connect half). */
  memories: MemoryRef[]
  /** What it can read about you (the HCP half), as label keys. */
  categories: HcpCategoryLabel[]
  /** The time the notice line is read at. */
  now: Date
  /** Formats an ISO-8601 instant for this phone. */
  formatTime: (iso: string) => string
  /** "Revoke": the caller opens the linked Revoke sheet. Drawn while connected or expired. */
  onRevoke: () => void
  /** "Try again": the caller retries the half that has not ended. Drawn while a Revoke is not finished. */
  onTryAgain: () => void
  /** "What it saw" (the HCP half): left out, not drawn. */
  onWhatItSaw?: () => void
}

/**
 * The details of an agent linked both ways (plan §11 Q11; 2026-12-01-bam-3.md section 4.2): its name, the one status,
 * and both halves' own lines side by side. The agent-connect half: the memories it can use and the rooms it is in.
 * The HCP half: what it can read about you, "What it saw", and the notice line once its grant ended. While a Revoke
 * is not finished, a line for each half that has not ended, and "Try again". A view: it reads no store and revokes
 * nothing.
 */
const LinkedAgentDetailsView: React.FC<LinkedAgentDetailsViewProps> = ({
  record,
  connection,
  status,
  memories,
  categories,
  now,
  formatTime,
  onRevoke,
  onTryAgain,
  onWhatItSaw,
}) => {
  const { t, i18n } = useTranslation()
  const lang = hcpLanguageOf(i18n?.language ?? 'en')
  const memoryNames = memories.map((m) => m.name).join(', ')
  const roomNames = (record.rooms ?? []).map((r) => r.name).join(', ')
  const categoryWords = hcpListForm(
    categories.map((c) => HCP_CATEGORY_LABELS[c][lang]),
    lang
  )
  const sawLabel = hcpWhatItSawText({ key: 'WhatItSawAction' }, lang)
  const sawTitle = hcpWhatItSawText({ key: 'WhatItSawTitle', params: { name: record.name } }, lang)
  const revokeWord = t('ConnectedAgents.Revoke')
  const tryAgainWord = t('ConnectedAgents.TryAgain')

  return (
    <ScrollView contentContainerStyle={styles.body} testID={testIdWithKey('LinkedAgentDetails')}>
      <View style={styles.head}>
        <AgentAvatar size={64} />
        <View style={styles.who}>
          <View style={styles.nameRow}>
            <ThemedText style={styles.name} accessibilityRole="header">
              {record.name}
            </ThemedText>
            <AgentTag />
          </View>
          <LinkedStatusChip status={status} />
        </View>
      </View>

      {status.state === 'revoking' ? <LinkedHalfLines grant={status.grant} entry={status.entry} /> : null}

      <View style={styles.halves}>
        <View style={styles.group} testID={testIdWithKey('LinkedAgentDetailsBase')}>
          <ThemedText style={styles.heading} accessibilityRole="header">
            {t('LinkedAgents.BaseHeading')}
          </ThemedText>
          <ThemedText style={styles.line}>
            {memoryNames !== ''
              ? t('ConnectedAgents.CanUseMemory', { names: memoryNames, ...RAW })
              : t('ConnectedAgents.NoMemory')}
          </ThemedText>
          <ThemedText style={styles.line}>
            {roomNames !== '' ? t('LinkedAgents.InRooms', { names: roomNames }) : t('LinkedAgents.NoRooms')}
          </ThemedText>
        </View>
        <View style={styles.group} testID={testIdWithKey('LinkedAgentDetailsHcp')}>
          <ThemedText style={styles.heading} accessibilityRole="header">
            {t('LinkedAgents.HcpHeading')}
          </ThemedText>
          <ThemedText style={styles.line}>
            {categoryWords !== ''
              ? t('LinkedAgents.Categories', { categories: categoryWords })
              : t('LinkedAgents.NoCategories')}
          </ThemedText>
          {onWhatItSaw ? (
            <TouchableOpacity
              style={styles.row}
              onPress={onWhatItSaw}
              accessibilityRole="button"
              accessibilityLabel={sawTitle}
              testID={testIdWithKey('LinkedAgentDetailsWhatItSaw')}
            >
              <Icon name="eye-outline" size={20} color={AGENT_COLORS.primary} accessibilityElementsHidden />
              <ThemedText style={styles.link}>{sawLabel}</ThemedText>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {connection.revokedAt !== undefined ? (
        <HcpNoticeLine line={hcpNoticeLine(connection, now)} formatTime={formatTime} revokedAt={connection.revokedAt} />
      ) : null}

      {linkedCanRevoke(status) ? (
        <TouchableOpacity
          style={[styles.button, styles.revoke]}
          onPress={onRevoke}
          accessibilityRole="button"
          accessibilityLabel={`${revokeWord}, ${record.name}`}
          testID={testIdWithKey('LinkedAgentDetailsRevoke')}
        >
          <ThemedText style={styles.danger}>{revokeWord}</ThemedText>
        </TouchableOpacity>
      ) : null}
      {linkedCanTryAgain(status) ? (
        <TouchableOpacity
          style={[styles.button, styles.tryAgain]}
          onPress={onTryAgain}
          accessibilityRole="button"
          accessibilityLabel={`${tryAgainWord}, ${record.name}`}
          testID={testIdWithKey('LinkedAgentDetailsTryAgain')}
        >
          <ThemedText style={styles.tryAgainText}>{tryAgainWord}</ThemedText>
        </TouchableOpacity>
      ) : null}
    </ScrollView>
  )
}

export default LinkedAgentDetailsView
