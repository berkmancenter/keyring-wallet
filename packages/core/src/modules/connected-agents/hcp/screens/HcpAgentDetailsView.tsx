import React from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../../utils/testable'
import { AgentAvatar, SiteAvatar, SiteTag } from '../../components/AgentMark'
import { AGENT_COLORS } from '../../components/agentStyle'
import type { HcpAnswersChange, HcpAnswersView } from '../answersOn/view'
import { hcpStatusKept, hcpStatusLive } from '../status'
import type { HcpConnection } from '../types'
import { hcpWhatItSawText } from '../whatItSaw/view'

import { HCP_CHIP_TONE } from './chipTone'
import HcpNoticeLine from './HcpNoticeLine'
import { hcpLanguageOf, useHcpCopy } from './useHcpCopy'

/** Names are shown as typed: i18next's escaping would print an apostrophe as &#39; (as the agent list does). */
const RAW = { interpolation: { escapeValue: false } }

// Drawn like the base details (screens/AgentDetailsView, canvas frame 11): the robot, the name (no "AI agent" mark since
// 12-05) and the status on a chip at the head; then the group "What <name> remembers" with its "New memory" row, the
// "What it saw" row (frame 52's label); Revoke at the foot.
const styles = StyleSheet.create({
  body: { padding: 16, gap: 14, paddingBottom: 28 },
  head: { flexDirection: 'row', gap: 14, alignItems: 'flex-start' },
  who: { flex: 1, gap: 6 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  name: { fontFamily: 'SourceSans3-Bold', fontSize: 24, lineHeight: 30, color: AGENT_COLORS.text },
  chip: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 2 },
  chipText: { fontFamily: 'SourceSans3-Bold', fontSize: 14, lineHeight: 19 },
  group: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D9D9DE',
    paddingHorizontal: 14,
  },
  heading: { fontFamily: 'SourceSans3-Bold', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.text, paddingTop: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingVertical: 4 },
  link: { flex: 1, fontFamily: 'SourceSans3-Bold', fontSize: 17, color: AGENT_COLORS.primary },
  revoke: {
    minHeight: 52,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: AGENT_COLORS.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  danger: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: AGENT_COLORS.danger },
})

export interface HcpAgentDetailsViewProps {
  /** The HCP connection shown. */
  connection: HcpConnection
  /** The time the status is read at (`hcpStatusKept`). */
  now: Date
  /** Formats an ISO-8601 instant for this phone. */
  formatTime: (iso: string) => string
  /**
   * "New memory", under "What <name> remembers": the wiring opens `HcpNewMemoryView`. Drawn only while connected;
   * left out, the group is not drawn (the wording of the new memory is now "a note about you", added from the agents list).
   */
  onNewMemory?: () => void
  /** "Revoke": the wiring opens `HcpRevokeSheet`. Drawn only while the connection is connected. */
  onRevoke: () => void
  /** "What it saw": the wiring opens `HcpWhatItSaw`. Drawn in every state; left out, not drawn. */
  onWhatItSaw?: () => void
  /**
   * "Answers other people" (`hcpAnswersView` for this connection) and the change it makes (`changeHcpAnswers`, bound
   * by the wiring). Drawn only while connected, and only when both are given: no answers view (no operator id, or
   * still reading) draws no row.
   */
  answers?: { view: HcpAnswersView; onChange: (turn: 'on' | 'off') => Promise<HcpAnswersChange> }
  /**
   * Whether the person's VTA lists `hcp/directives/set/0.1`, the task "Answers other people" sends (the wiring asks,
   * `useHcpTaskServed`). False, the row is not drawn: an older VTA cannot take the change, so there is nothing to turn.
   */
  answersOnOffered: boolean
}

/**
 * An HCP agent's details (plan §6 "HCP lane screens", decided by Brendan on 2026-11-25 for Alberto's review; backlog 5
 * part 5, HCP-DET). The header title is the agent's name, set by the navigator.
 *
 * - The status, in words on a chip (`hcpStatusKept`), as on its list row. A revoked connection adds its notice line
 *   (`HcpNoticeLine`, frame 55): the after-revoke line is a status line on the details and on the list row.
 * - "What <name> remembers" (`ConnectedAgents.WhatItRemembers`), with "New memory" (`ConnectedAgents.NewMemory`) under
 *   it, which opens the new memory (frame 51). No memories are listed: the HCP lane has no read of them in P0.
 * - "Revoke" only while connected, as on the list row. "What <name> remembers" also only while connected: a memory
 *   added "for" an agent that was revoked or has expired would never reach it (decided here, backlog 5 part 5).
 *
 * - No "AI agent" mark and no "Answers other people" row (decided 12-05): a memory-access reader is not an agent that
 *   chats or joins rooms, and the person read both as the base agent's. `answers` and `answersOnOffered` are still
 *   taken, and `HcpAnswersRow` (C5) is kept, for when the row comes back; neither is drawn here.
 * - "What it saw" (C4, frame 52's short label, read aloud as the screen's title) in every state, when `onWhatItSaw`
 *   is given: what the agent read stays worth seeing after a revoke. The design's other way in is the list row.
 *
 * A view: it reads no store, revokes nothing and saves nothing.
 */
const HcpAgentDetailsView: React.FC<HcpAgentDetailsViewProps> = ({
  connection,
  now,
  formatTime,
  onNewMemory,
  onRevoke,
  onWhatItSaw,
}) => {
  const { t, i18n } = useTranslation()
  const lang = hcpLanguageOf(i18n?.language ?? 'en')
  const hcp = useHcpCopy()
  const status = hcpStatusKept(connection, now)
  // A grant kept connected has no end time: the base list's "Connected".
  const words =
    status.key === 'StatusConnected'
      ? t('ConnectedAgents.StatusConnected')
      : status.key === 'StatusConnectedUntil'
        ? hcp(status.key, { time: formatTime(status.params.time) })
        : hcp(status.key)
  const tone = HCP_CHIP_TONE[status.key]
  const connected = hcpStatusLive(status)
  const site = connection.kind === 'site'
  const remembers = t('ConnectedAgents.WhatItRemembers', { name: connection.name, ...RAW })
  const newMemory = t('ConnectedAgents.NewMemory')
  const revokeWord = hcp('Revoke')
  const sawLabel = hcpWhatItSawText({ key: 'WhatItSawAction' }, lang)
  const sawTitle = hcpWhatItSawText({ key: 'WhatItSawTitle', params: { name: connection.name } }, lang)

  return (
    <ScrollView contentContainerStyle={styles.body} testID={testIdWithKey('HcpAgentDetails')}>
      <View style={styles.head}>
        {/* A website (its code said `_c=site`): the globe and "Website", never the robot and "AI agent". */}
        {site ? <SiteAvatar size={64} /> : <AgentAvatar size={64} />}
        <View style={styles.who}>
          <View style={styles.nameRow}>
            <ThemedText style={styles.name} accessibilityRole="header">
              {connection.name}
            </ThemedText>
            {site ? <SiteTag /> : null}
          </View>
          <View
            style={[styles.chip, { backgroundColor: tone.bg }]}
            accessible
            accessibilityLabel={words}
            testID={testIdWithKey('HcpAgentDetailsStatus')}
          >
            <ThemedText style={[styles.chipText, { color: tone.fg }]}>{words}</ThemedText>
          </View>
        </View>
      </View>

      {status.key === 'StatusRevoked' ? (
        <HcpNoticeLine line={status.notice} formatTime={formatTime} revokedAt={connection.revokedAt} />
      ) : null}

      {connection.unchecked ? (
        <ThemedText testID={testIdWithKey('HcpAgentDetailsUnchecked')}>
          {hcp(connection.listed ? 'ConnectionListed' : 'ConnectionUnchecked', { name: connection.name })}
        </ThemedText>
      ) : null}

      {connected && onNewMemory ? (
        <View style={styles.group} testID={testIdWithKey('HcpAgentDetailsMemories')}>
          <ThemedText style={styles.heading} accessibilityRole="header">
            {remembers}
          </ThemedText>
          <TouchableOpacity
            style={styles.row}
            onPress={onNewMemory}
            accessibilityRole="button"
            accessibilityLabel={newMemory}
            testID={testIdWithKey('HcpAgentDetailsNewMemory')}
          >
            <Icon name="plus" size={22} color={AGENT_COLORS.primary} accessibilityElementsHidden />
            <ThemedText style={styles.link}>{newMemory}</ThemedText>
          </TouchableOpacity>
        </View>
      ) : null}

      {onWhatItSaw ? (
        <View style={styles.group}>
          <TouchableOpacity
            style={styles.row}
            onPress={onWhatItSaw}
            accessibilityRole="button"
            accessibilityLabel={sawTitle}
            testID={testIdWithKey('HcpAgentDetailsWhatItSaw')}
          >
            <Icon name="eye-outline" size={22} color={AGENT_COLORS.primary} accessibilityElementsHidden />
            <ThemedText style={styles.link}>{sawLabel}</ThemedText>
            <Icon name="chevron-right" size={22} color="#8E8E93" accessibilityElementsHidden />
          </TouchableOpacity>
        </View>
      ) : null}

      {connected ? (
        <TouchableOpacity
          style={styles.revoke}
          onPress={onRevoke}
          accessibilityRole="button"
          accessibilityLabel={`${revokeWord}, ${connection.name}`}
          testID={testIdWithKey('HcpAgentDetailsRevoke')}
        >
          <ThemedText style={styles.danger}>{revokeWord}</ThemedText>
        </TouchableOpacity>
      ) : null}
    </ScrollView>
  )
}

export default HcpAgentDetailsView
