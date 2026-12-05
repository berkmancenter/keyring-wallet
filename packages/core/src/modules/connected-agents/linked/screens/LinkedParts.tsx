/**
 * The pieces the linked views share (plan §11 Q11; 2026-12-01-bam-3.md sections 1.2 and 4.2): the one status chip,
 * the line for each half of a Revoke that has not ended, and which actions a status allows.
 *
 * @module connected-agents/linked/screens/LinkedParts
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import { ThemedText } from '../../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../../utils/testable'
import { AGENT_COLORS } from '../../components/agentStyle'
import type { HalfState, LinkedStatus } from '../rows'

const styles = StyleSheet.create({
  chip: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 2 },
  chipText: { fontFamily: 'SourceSans3-Bold', fontSize: 14, lineHeight: 19 },
  lines: { gap: 6 },
  line: {
    backgroundColor: '#FFF6E5',
    borderWidth: 1,
    borderColor: '#F2C66D',
    borderRadius: 10,
    padding: 10,
  },
  lineText: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.warnText },
})

/** The chip's words and tone for each status: green while connected, amber while a Revoke is not finished. */
const CHIP: Record<LinkedStatus['state'], { key: string; bg: string; fg: string }> = {
  connected: { key: 'ConnectedAgents.StatusConnected', bg: AGENT_COLORS.okBg, fg: AGENT_COLORS.okText },
  expired: { key: 'ConnectedAgents.StatusExpired', bg: AGENT_COLORS.quietBg, fg: AGENT_COLORS.quietText },
  revoking: { key: 'LinkedAgents.StatusRevoking', bg: AGENT_COLORS.warnBg, fg: AGENT_COLORS.warnText },
  revoked: { key: 'ConnectedAgents.StatusRevoked', bg: AGENT_COLORS.quietBg, fg: AGENT_COLORS.quietText },
}

/** The words of a status, for the chip and for a row's spoken label. */
export function linkedStatusWords(t: (key: string) => string, status: LinkedStatus): string {
  return t(CHIP[status.state].key)
}

/** Revoke while the agent can still use either half: connected or expired. */
export function linkedCanRevoke(status: LinkedStatus): boolean {
  return status.state === 'connected' || status.state === 'expired'
}

/** "Try again" while a Revoke has started and a half has not ended (section 4.2: pending, refused or unreachable). */
export function linkedCanTryAgain(status: LinkedStatus): boolean {
  return status.state === 'revoking' && (status.grant !== 'ended' || status.entry !== 'ended')
}

/** One status as words on a chip. The colour only repeats the words. */
export const LinkedStatusChip: React.FC<{ status: LinkedStatus }> = ({ status }) => {
  const { t } = useTranslation()
  const chip = CHIP[status.state]
  const words = t(chip.key)
  return (
    <View
      style={[styles.chip, { backgroundColor: chip.bg }]}
      accessible
      accessibilityLabel={words}
      testID={testIdWithKey('LinkedAgentStatus')}
    >
      <ThemedText style={[styles.chipText, { color: chip.fg }]}>{words}</ThemedText>
    </View>
  )
}

/** The copy key for one half that has not ended. */
const HALF_KEY: Record<'grant' | 'entry', Record<Exclude<HalfState, 'ended'>, string>> = {
  grant: {
    pending: 'LinkedAgents.GrantPending',
    refused: 'LinkedAgents.GrantRefused',
    unreachable: 'LinkedAgents.GrantUnreachable',
  },
  entry: {
    pending: 'LinkedAgents.EntryPending',
    refused: 'LinkedAgents.EntryRefused',
    unreachable: 'LinkedAgents.EntryUnreachable',
  },
}

/**
 * A line for each half that has not ended: the grant (what it can read about you) first, then the entry (its memories
 * and rooms), the order the Revoke runs in. Nothing for a half that ended.
 */
export const LinkedHalfLines: React.FC<{ grant: HalfState; entry: HalfState }> = ({ grant, entry }) => {
  const { t } = useTranslation()
  const halves = [
    { half: 'grant' as const, state: grant, testID: testIdWithKey('LinkedHalfLineGrant') },
    { half: 'entry' as const, state: entry, testID: testIdWithKey('LinkedHalfLineEntry') },
  ]
  return (
    <View style={styles.lines}>
      {halves.map(({ half, state, testID }) =>
        state === 'ended' ? null : (
          <View key={half} style={styles.line} testID={testID}>
            <ThemedText style={styles.lineText}>{t(HALF_KEY[half][state])}</ThemedText>
          </View>
        )
      )}
    </View>
  )
}
