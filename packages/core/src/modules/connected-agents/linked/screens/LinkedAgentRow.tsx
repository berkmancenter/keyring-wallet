import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../../utils/testable'
import { AgentAvatar } from '../../components/AgentMark'
import { AGENT_COLORS } from '../../components/agentStyle'
import type { LinkedStatus } from '../rows'

import { LinkedHalfLines, LinkedStatusChip, linkedCanRevoke, linkedCanTryAgain, linkedStatusWords } from './LinkedParts'

// Drawn like the base and HCP list rows (screens/AgentListView, hcp/screens/HcpAgentListView): one dashed card, the
// robot, the name and the status on a chip, the actions under a rule.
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
  cardEnded: { borderColor: '#B9B9C0' },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  who: { flex: 1, gap: 4 },
  name: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: AGENT_COLORS.text },
  actions: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: '#E7E7E9' },
  action: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  danger: { fontFamily: 'SourceSans3-Bold', fontSize: 17, color: AGENT_COLORS.danger },
  link: { fontFamily: 'SourceSans3-Bold', fontSize: 17, color: AGENT_COLORS.primary },
  bottomPad: { height: 12 },
})

export interface LinkedAgentRowProps {
  /** The name the person gave the agent (its agent-connect record's). */
  name: string
  /** The one status, from `linkedStatus`. */
  status: LinkedStatus
  /** A tap on the card: the agent's details. */
  onOpen: () => void
  /** "Revoke": the caller opens the linked Revoke sheet. Drawn while connected or expired. */
  onRevoke: () => void
  /** "Try again": the caller retries the half that has not ended. Drawn while a Revoke is not finished. */
  onTryAgain: () => void
}

/**
 * One card for an agent linked both ways (plan §11 Q11; 2026-12-01-bam-3.md section 4.2): its name, ONE status chip
 * (connected, expired, revoke not finished, revoked), and the actions that status allows. While a Revoke is not
 * finished, a line says which half has not ended, with "Try again". It never says "Revoked" until both halves ended.
 * A view: it reads no store and revokes nothing.
 */
const LinkedAgentRow: React.FC<LinkedAgentRowProps> = ({ name, status, onOpen, onRevoke, onTryAgain }) => {
  const { t } = useTranslation()
  const words = linkedStatusWords(t, status)
  const revoke = linkedCanRevoke(status)
  const tryAgain = linkedCanTryAgain(status)
  const revokeWord = t('ConnectedAgents.Revoke')
  const tryAgainWord = t('ConnectedAgents.TryAgain')
  return (
    <View
      style={[styles.card, status.state !== 'connected' && styles.cardEnded]}
      testID={testIdWithKey('LinkedAgentRow')}
    >
      <TouchableOpacity
        style={styles.top}
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={`${name}, ${t('Rooms.AgentBadge')}, ${words}`}
        testID={testIdWithKey('LinkedAgentRowOpen')}
      >
        <AgentAvatar />
        <View style={styles.who}>
          <ThemedText style={styles.name}>{name}</ThemedText>
          <LinkedStatusChip status={status} />
        </View>
        <Icon name="chevron-right" size={24} color="#8E8E93" accessibilityElementsHidden />
      </TouchableOpacity>
      {status.state === 'revoking' ? <LinkedHalfLines grant={status.grant} entry={status.entry} /> : null}
      {revoke || tryAgain ? (
        <View style={styles.actions}>
          {revoke ? (
            <TouchableOpacity
              style={styles.action}
              onPress={onRevoke}
              accessibilityRole="button"
              accessibilityLabel={`${revokeWord}, ${name}`}
              testID={testIdWithKey('LinkedAgentRowRevoke')}
            >
              <ThemedText style={styles.danger}>{revokeWord}</ThemedText>
            </TouchableOpacity>
          ) : null}
          {tryAgain ? (
            <TouchableOpacity
              style={styles.action}
              onPress={onTryAgain}
              accessibilityRole="button"
              accessibilityLabel={`${tryAgainWord}, ${name}`}
              testID={testIdWithKey('LinkedAgentRowTryAgain')}
            >
              <ThemedText style={styles.link}>{tryAgainWord}</ThemedText>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : (
        <View style={styles.bottomPad} />
      )}
    </View>
  )
}

export default LinkedAgentRow
