import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { HCP_CHIP_TONE } from '../hcp/screens/chipTone'
import HcpNoticeLine from '../hcp/screens/HcpNoticeLine'
import { hcpLanguageOf, useHcpCopy } from '../hcp/screens/useHcpCopy'
import { hcpHandle, hcpStatusKept, hcpStatusLive } from '../hcp/status'
import type { HcpConnection } from '../hcp/types'
import { hcpWhatItSawText } from '../hcp/whatItSaw/view'

import { AgentAvatar } from './AgentMark'
import { AGENT_COLORS } from './agentStyle'

// As the list's own cards (screens/AgentListView), so the two kinds read as one list.
const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: AGENT_COLORS.edge,
    paddingHorizontal: 14,
    paddingTop: 12,
    gap: 8,
  },
  ended: { borderColor: '#B9B9C0' },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  who: { flex: 1, gap: 4 },
  name: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: AGENT_COLORS.text },
  sub: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.muted },
  chip: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 2 },
  chipText: { fontFamily: 'SourceSans3-Bold', fontSize: 14, lineHeight: 19 },
  unchecked: { fontSize: 14, lineHeight: 19, color: AGENT_COLORS.text },
  actions: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: '#E7E7E9' },
  action: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  rule: { borderLeftWidth: 1, borderLeftColor: '#E7E7E9' },
  removing: { flex: 1, paddingVertical: 14, textAlign: 'center' },
  link: { fontFamily: 'SourceSans3-Bold', fontSize: 17, color: AGENT_COLORS.primary },
  danger: { fontFamily: 'SourceSans3-Bold', fontSize: 17, color: AGENT_COLORS.danger },
})

export interface MemoryAccessRowProps {
  connection: HcpConnection
  /** The time the status is read at (`hcpStatusKept`). */
  now: Date
  /** Formats an ISO-8601 instant for this phone. */
  formatTime: (iso: string) => string
  onOpen: (id: string) => void
  onRevoke: (id: string) => void
  onWhatItSaw: (id: string) => void
  /** Made through a VTA other than the one linked now: a line says so, as on the base list's rows. */
  otherVta?: boolean
  /** "Remove", on an ended row only (revoked or expired); left out, not drawn. */
  onRemove?: (id: string) => void
  /** Its removal is running: "Removing…" in place of its actions. */
  removing?: boolean
}

/**
 * One agent with Memory access (an HCP connection) in the AI agents list: its name, that it has memory access, its
 * status and what can be done, in the words and by the rules of the HCP lane's own (`hcp/`, read and not changed here). Each row is one connection, by its handle: never joined with
 * another by name, and its Revoke ends only its own access.
 */
const MemoryAccessRow: React.FC<MemoryAccessRowProps> = ({
  connection: c,
  now,
  formatTime,
  onOpen,
  onRevoke,
  onWhatItSaw,
  otherVta,
  onRemove,
  removing,
}) => {
  const { t, i18n } = useTranslation()
  const hcp = useHcpCopy()
  const lang = hcpLanguageOf(i18n?.language ?? 'en')
  const id = hcpHandle(c)
  // A grant kept connected reads "Connected" with no end time, and is live: Revoke, never Remove.
  const status = hcpStatusKept(c, now)
  const words =
    status.key === 'StatusConnected'
      ? t('ConnectedAgents.StatusConnected')
      : status.key === 'StatusConnectedUntil'
        ? hcp(status.key, { time: formatTime(status.params.time) })
        : hcp(status.key)
  const tone = HCP_CHIP_TONE[status.key]
  const connected = hcpStatusLive(status)
  const revokeWord = hcp('Revoke')
  const removeWord = hcp('Remove')
  const ended = !connected
  const canRemove = ended && onRemove !== undefined && !removing
  return (
    <View style={[styles.card, !connected && styles.ended]} testID={testIdWithKey('HcpAgentRow')}>
      <TouchableOpacity
        style={styles.top}
        onPress={() => onOpen(id)}
        accessibilityRole="button"
        accessibilityLabel={`${c.name}, ${t('Rooms.AgentBadge')}, ${t('ConnectedAgents.RowMemoryAccess')}`}
        testID={testIdWithKey('HcpAgentRowOpen')}
      >
        <AgentAvatar />
        <View style={styles.who}>
          <ThemedText style={styles.name}>{c.name}</ThemedText>
          <ThemedText style={styles.sub} testID={testIdWithKey('HcpAgentRowKind')}>
            {t('ConnectedAgents.RowMemoryAccess')}
          </ThemedText>
          <View style={[styles.chip, { backgroundColor: tone.bg }]} accessible accessibilityLabel={words}>
            <ThemedText style={[styles.chipText, { color: tone.fg }]}>{words}</ThemedText>
          </View>
        </View>
        <Icon name="chevron-right" size={24} color="#8E8E93" accessibilityElementsHidden />
      </TouchableOpacity>
      {otherVta ? (
        <ThemedText style={styles.sub} testID={testIdWithKey('HcpAgentRowOtherVta')}>
          {t('ConnectedAgents.OtherVtaLine')}
        </ThemedText>
      ) : null}
      {status.key === 'StatusRevoked' ? (
        <HcpNoticeLine line={status.notice} formatTime={formatTime} revokedAt={c.revokedAt} />
      ) : null}
      {c.unchecked ? (
        <ThemedText style={styles.unchecked} testID={testIdWithKey('HcpAgentRowUnchecked')}>
          {hcp(c.listed ? 'ConnectionListed' : 'ConnectionUnchecked', { name: c.name })}
        </ThemedText>
      ) : null}
      {removing ? (
        // Its removal is running: this line in place of its actions.
        <View style={styles.actions}>
          <ThemedText style={[styles.unchecked, styles.removing]} testID={testIdWithKey('HcpAgentRowRemoving')}>
            {hcp('Removing')}
          </ThemedText>
        </View>
      ) : (
        <View style={styles.actions}>
          <TouchableOpacity
            style={styles.action}
            onPress={() => onWhatItSaw(id)}
            accessibilityRole="button"
            accessibilityLabel={hcpWhatItSawText({ key: 'WhatItSawTitle', params: { name: c.name } }, lang)}
            testID={testIdWithKey('HcpAgentRowWhatItSaw')}
          >
            <ThemedText style={styles.link}>{hcpWhatItSawText({ key: 'WhatItSawAction' }, lang)}</ThemedText>
          </TouchableOpacity>
          {connected ? (
            <TouchableOpacity
              style={[styles.action, styles.rule]}
              onPress={() => onRevoke(id)}
              accessibilityRole="button"
              accessibilityLabel={`${revokeWord}, ${c.name}`}
              testID={testIdWithKey('HcpAgentRowRevoke')}
            >
              <ThemedText style={styles.danger}>{revokeWord}</ThemedText>
            </TouchableOpacity>
          ) : null}
          {canRemove ? (
            <TouchableOpacity
              style={[styles.action, styles.rule]}
              onPress={() => onRemove?.(id)}
              accessibilityRole="button"
              accessibilityLabel={`${removeWord}, ${c.name}`}
              testID={testIdWithKey('HcpAgentRowRemove')}
            >
              <ThemedText style={styles.danger}>{removeWord}</ThemedText>
            </TouchableOpacity>
          ) : null}
        </View>
      )}
    </View>
  )
}

export default MemoryAccessRow
