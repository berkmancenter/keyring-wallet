/**
 * "Phones that answer for you" (agent-connect plan §10 item 29): the keys the VTA lists as the person's Management
 * Client, this phone marked, the main one marked, a removal that waits shown with its date, and the one line a refusal
 * or a state needs. Drawn only where the VTA serves the two tasks. The wiring is `YourProfileScreen`'s.
 *
 * @module connected-agents/components/ManagementClientCard
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, TouchableOpacity, View } from 'react-native'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { ensureLine, failureLine, type McLine } from '../hcp/managementClientCopy'
import type { McEnsure, McSetResult } from '../hcp/managementClient'

import { AGENT_COLORS } from './agentStyle'

const styles = StyleSheet.create({
  card: { backgroundColor: '#FFFFFF', borderRadius: 12, borderWidth: 1, borderColor: '#D6D6DA', padding: 12, gap: 6 },
  title: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: AGENT_COLORS.text },
  row: { fontFamily: 'SourceSans3-Regular', fontSize: 16, lineHeight: 22, color: AGENT_COLORS.text },
  muted: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.muted },
  action: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  actionText: { fontFamily: 'SourceSans3-Bold', fontSize: 16, color: AGENT_COLORS.primary },
})

/** A DID short enough for a row: its start and its last characters. */
export const shortDid = (did: string): string => (did.length <= 24 ? did : `${did.slice(0, 14)}…${did.slice(-6)}`)

export interface ManagementClientCardProps {
  /** The result of the ask; the card draws nothing while there is none, or where the tasks are not served. */
  result?: McEnsure
  /** This phone's own DID, to mark its row. */
  phoneDid?: string
  /** Why the person's own "Make this phone answer for you" was refused. */
  failure?: Exclude<McSetResult, { ok: true }>
  busy?: boolean
  onNamePhone?: () => void
  onTryAgain?: () => void
  formatTime?: (iso: string) => string
}

const ManagementClientCard: React.FC<ManagementClientCardProps> = ({
  result,
  phoneDid,
  failure,
  busy,
  onNamePhone,
  onTryAgain,
  formatTime = (iso) => iso,
}) => {
  const { t } = useTranslation()
  if (!result || result.kind === 'notServed') return null
  const say = (line: McLine) => t(line.key, line.values)
  const state = 'state' in result ? result.state : undefined
  const line = failure ? failureLine(failure, state?.maxKeys) : ensureLine(result)
  const canName = result.kind === 'none' || result.kind === 'setFailed'
  return (
    <View style={styles.card} testID={testIdWithKey('MgmtClientCard')}>
      <ThemedText style={styles.title} accessibilityRole="header">
        {t('ConnectedAgents.MgmtClientTitle')}
      </ThemedText>
      {state?.keys.map((key) => (
        <ThemedText key={key.did} style={styles.row} testID={testIdWithKey(`MgmtClientKey-${key.did}`)}>
          {key.did === phoneDid ? t('ConnectedAgents.MgmtClientThisPhone') : shortDid(key.did)}
          {key.did === state.primary && state.keys.length > 1 ? ` · ${t('ConnectedAgents.MgmtClientMain')}` : ''}
        </ThemedText>
      ))}
      {state?.pendingRemovals.map((removal) => (
        <ThemedText
          key={`removal-${removal.did}`}
          style={styles.muted}
          testID={testIdWithKey(`MgmtClientRemoving-${removal.did}`)}
        >
          {t('ConnectedAgents.MgmtClientRemoving', {
            who: removal.did === phoneDid ? t('ConnectedAgents.MgmtClientThisPhone') : shortDid(removal.did),
            when: formatTime(removal.effectiveAt),
          })}
        </ThemedText>
      ))}
      {line ? (
        <ThemedText style={styles.muted} testID={testIdWithKey('MgmtClientLine')}>
          {say(line)}
        </ThemedText>
      ) : null}
      {canName && onNamePhone ? (
        <TouchableOpacity
          style={styles.action}
          onPress={onNamePhone}
          disabled={busy}
          accessibilityRole="button"
          testID={testIdWithKey('MgmtClientNamePhone')}
        >
          <ThemedText style={styles.actionText}>{t('ConnectedAgents.MgmtClientMakeThis')}</ThemedText>
        </TouchableOpacity>
      ) : null}
      {result.kind === 'getFailed' && onTryAgain ? (
        <TouchableOpacity
          style={styles.action}
          onPress={onTryAgain}
          accessibilityRole="button"
          testID={testIdWithKey('MgmtClientTryAgain')}
        >
          <ThemedText style={styles.actionText}>{t('ConnectedAgents.TryAgain')}</ThemedText>
        </TouchableOpacity>
      ) : null}
    </View>
  )
}

export default ManagementClientCard
