import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { HCP_CHIP_TONE } from '../hcp/screens/chipTone'
import HcpNoticeLine from '../hcp/screens/HcpNoticeLine'
import { hcpLanguageOf, useHcpCopy } from '../hcp/screens/useHcpCopy'
import { hcpHandle, hcpStatusKept, hcpStatusLive, type HcpStatusKept } from '../hcp/status'
import type { HcpConnection } from '../hcp/types'
import { hcpWhatItSawText } from '../hcp/whatItSaw/view'

import { SiteTag } from './AgentMark'
import { AGENT_COLORS, SITE_ICON } from './agentStyle'

// A plain card with a solid edge: a reader of the profile is not an AI agent, so it has neither the agent's dashed edge
// nor its mark (Your profile, 12-05).
const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#D6D6DA',
    paddingHorizontal: 14,
    paddingTop: 12,
    gap: 8,
  },
  ended: { borderColor: '#E7E7E9' },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  mark: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: AGENT_COLORS.quietBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  who: { flex: 1, gap: 4 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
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

/** What a reader's status says (Your profile, 12-05): until when it can read, or that its access ended. */
export function readerStatusWords(
  t: (key: string, params?: Record<string, string>) => string,
  status: HcpStatusKept,
  formatTime: (iso: string) => string
): string {
  if (status.key === 'StatusConnected') return t('ConnectedAgents.ReaderKept')
  if (status.key === 'StatusConnectedUntil')
    return t('ConnectedAgents.ReaderUntil', { time: formatTime(status.params.time) })
  return t('ConnectedAgents.ReaderEnded')
}

/**
 * One reader of the person's profile (an HCP connection) on "Your profile" (12-05): an app, a school, or an AI agent
 * that reads by HCP. Never in the AI agents list, and never drawn with the AI agent mark or tag: it is not an agent the
 * person paired. Its name as the person gave it ("An app you approved" with none), that anyone can type any name, until
 * when it can read or that its access ended, and what can be done, by the rules of the HCP lane's own (`hcp/`, read and
 * not changed here). Each row is one connection, by its handle: never joined with another by name, and its Revoke ends
 * only its own access.
 *
 * A website (`kind: 'site'`: the code the person scanned said `_c=site`) has a globe in place of the reader's eye, a
 * small "Website" beside its name (the existing `SignIn.Website`), and is read aloud as one. That is the code's own
 * word, so its name is still said to be unchecked. A reader without the marker is drawn as before.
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
  const name = c.name.trim() || t('ConnectedAgents.ReaderUnnamed')
  // A grant kept connected can read until it is revoked, and is live: Revoke, never Remove.
  const status = hcpStatusKept(c, now)
  const words = readerStatusWords((key, params) => t(key, params), status, formatTime)
  const tone = HCP_CHIP_TONE[status.key]
  const connected = hcpStatusLive(status)
  const revokeWord = hcp('Revoke')
  const removeWord = hcp('Remove')
  const ended = !connected
  const canRemove = ended && onRemove !== undefined && !removing
  const site = c.kind === 'site'
  return (
    <View style={[styles.card, !connected && styles.ended]} testID={testIdWithKey('HcpAgentRow')}>
      <TouchableOpacity
        style={styles.top}
        onPress={() => onOpen(id)}
        accessibilityRole="button"
        accessibilityLabel={site ? `${name}, ${t('SignIn.Website')}, ${words}` : `${name}, ${words}`}
        testID={testIdWithKey('HcpAgentRowOpen')}
      >
        <View style={styles.mark} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Icon
            name={site ? SITE_ICON : 'account-eye'}
            size={24}
            color={AGENT_COLORS.muted}
            testID={testIdWithKey(site ? 'ReaderMarkSite' : 'ReaderMark')}
          />
        </View>
        <View style={styles.who}>
          <View style={styles.nameRow}>
            <ThemedText style={styles.name}>{name}</ThemedText>
            {site ? <SiteTag /> : null}
          </View>
          <ThemedText style={styles.sub} testID={testIdWithKey('HcpAgentRowUnverified')}>
            {t('ConnectedAgents.ReaderNameUnchecked')}
          </ThemedText>
          <View
            style={[styles.chip, { backgroundColor: tone.bg }]}
            accessible
            accessibilityLabel={words}
            testID={testIdWithKey('HcpAgentRowStatus')}
          >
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
          {hcp(c.listed ? 'ConnectionListed' : 'ConnectionUnchecked', { name })}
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
            accessibilityLabel={hcpWhatItSawText({ key: 'WhatItSawTitle', params: { name } }, lang)}
            testID={testIdWithKey('HcpAgentRowWhatItSaw')}
          >
            <ThemedText style={styles.link}>{hcpWhatItSawText({ key: 'WhatItSawAction' }, lang)}</ThemedText>
          </TouchableOpacity>
          {connected ? (
            <TouchableOpacity
              style={[styles.action, styles.rule]}
              onPress={() => onRevoke(id)}
              accessibilityRole="button"
              accessibilityLabel={`${revokeWord}, ${name}`}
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
              accessibilityLabel={`${removeWord}, ${name}`}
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
