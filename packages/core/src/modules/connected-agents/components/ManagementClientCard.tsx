/**
 * "Phones that answer for you" (agent-connect plan §10 item 29): the keys the VTA lists as the person's Management
 * Client, this phone marked, the main one marked, a removal that waits shown with its date, and the one line a refusal
 * or a state needs. Drawn only where the VTA serves the two tasks. The wiring is `YourProfileScreen`'s.
 *
 * @module connected-agents/components/ManagementClientCard
 */
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, TouchableOpacity, View } from 'react-native'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { ensureLine, failureLine, type McLine } from '../hcp/managementClientCopy'
import { type McCandidate, type McEnsure, type McSetResult, removalHours } from '../hcp/managementClient'

import { AGENT_COLORS } from './agentStyle'

const styles = StyleSheet.create({
  card: { backgroundColor: '#FFFFFF', borderRadius: 12, borderWidth: 1, borderColor: '#D6D6DA', padding: 12, gap: 6 },
  title: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: AGENT_COLORS.text },
  row: { fontFamily: 'SourceSans3-Regular', fontSize: 16, lineHeight: 22, color: AGENT_COLORS.text },
  muted: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.muted },
  action: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  actionText: { fontFamily: 'SourceSans3-Bold', fontSize: 16, color: AGENT_COLORS.primary },
  dangerText: { fontFamily: 'SourceSans3-Bold', fontSize: 16, color: AGENT_COLORS.danger },
  rowActions: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16 },
  panel: { gap: 6, paddingTop: 6 },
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
  /**
   * The phones that can be added (`addCandidates`): undefined while they are being read, `'failed'` when they could not
   * be, a list (maybe empty) otherwise. `onOpenAdd` asks for them each time "Add a phone" opens.
   */
  candidates?: McCandidate[] | 'failed'
  onOpenAdd?: () => void
  /** The four changes to the list; each is one `set` and the card closes its panel on the tap. */
  onAdd?: (did: string) => void
  onRemove?: (did: string, options?: { compromised?: boolean }) => void
  onMakeMain?: (did: string) => void
  onCancelRemoval?: (did: string) => void
  formatTime?: (iso: string) => string
}

const ManagementClientCard: React.FC<ManagementClientCardProps> = ({
  result,
  phoneDid,
  failure,
  busy,
  onNamePhone,
  onTryAgain,
  candidates,
  onOpenAdd,
  onAdd,
  onRemove,
  onMakeMain,
  onCancelRemoval,
  formatTime = (iso) => iso,
}) => {
  const { t } = useTranslation()
  const [panel, setPanel] = useState<{ kind: 'add' } | { kind: 'remove'; did: string } | undefined>()
  if (!result || result.kind === 'notServed') return null
  const say = (line: McLine) => t(line.key, line.values)
  const state = 'state' in result ? result.state : undefined
  const line = failure ? failureLine(failure, state?.maxKeys) : ensureLine(result)
  // A configured Management Client is fixed by the VTA's setup: every change would be refused, so none is offered.
  const changeable = result.kind === 'listed' && state?.source !== 'config'
  const canName = result.kind === 'none' || result.kind === 'setFailed'
  return (
    <View style={styles.card} testID={testIdWithKey('MgmtClientCard')}>
      <ThemedText style={styles.title} accessibilityRole="header">
        {t('ConnectedAgents.MgmtClientTitle')}
      </ThemedText>
      {state?.keys.map((key) => {
        const mine = key.did === phoneDid
        const who = mine ? t('ConnectedAgents.MgmtClientThisPhone') : shortDid(key.did)
        const waiting = state.pendingRemovals.some((removal) => removal.did === key.did)
        // Changes come only from a phone on the list, which is the kind 'listed' (this phone is one of the keys).
        const manage = changeable && !busy
        return (
          <View key={key.did}>
            <ThemedText style={styles.row} testID={testIdWithKey(`MgmtClientKey-${key.did}`)}>
              {who}
              {key.did === state.primary && state.keys.length > 1 ? ` · ${t('ConnectedAgents.MgmtClientMain')}` : ''}
            </ThemedText>
            {manage ? (
              <View style={styles.rowActions}>
                {key.did !== state.primary && !waiting && onMakeMain ? (
                  <TouchableOpacity
                    style={styles.action}
                    onPress={() => onMakeMain(key.did)}
                    accessibilityRole="button"
                    testID={testIdWithKey(`MgmtClientMakeMain-${key.did}`)}
                  >
                    <ThemedText style={styles.actionText}>{t('ConnectedAgents.MgmtClientMakeMain')}</ThemedText>
                  </TouchableOpacity>
                ) : null}
                {!waiting && onRemove ? (
                  <TouchableOpacity
                    style={styles.action}
                    onPress={() => setPanel({ kind: 'remove', did: key.did })}
                    accessibilityRole="button"
                    testID={testIdWithKey(`MgmtClientRemove-${key.did}`)}
                  >
                    <ThemedText style={styles.dangerText}>
                      {t(mine ? 'ConnectedAgents.MgmtClientRemoveThis' : 'ConnectedAgents.MgmtClientRemove')}
                    </ThemedText>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}
            {panel?.kind === 'remove' && panel.did === key.did && manage && onRemove ? (
              <View style={styles.panel} testID={testIdWithKey('MgmtClientRemovePanel')}>
                <ThemedText style={styles.row}>{t('ConnectedAgents.MgmtClientRemoveAsk', { who })}</ThemedText>
                <ThemedText style={styles.muted}>
                  {mine
                    ? t('ConnectedAgents.MgmtClientRemoveSelfBody')
                    : t('ConnectedAgents.MgmtClientRemoveOtherBody', { who, hours: removalHours(state) })}
                </ThemedText>
                {mine && key.did === state.primary && state.keys.length > 1 ? (
                  <ThemedText style={styles.muted} testID={testIdWithKey('MgmtClientRemoveSelfMain')}>
                    {t('ConnectedAgents.MgmtClientRemoveSelfMain')}
                  </ThemedText>
                ) : null}
                <View style={styles.rowActions}>
                  <TouchableOpacity
                    style={styles.action}
                    onPress={() => {
                      setPanel(undefined)
                      onRemove(key.did)
                    }}
                    accessibilityRole="button"
                    testID={testIdWithKey('MgmtClientRemoveConfirm')}
                  >
                    <ThemedText style={styles.dangerText}>{t('ConnectedAgents.MgmtClientRemove')}</ThemedText>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.action}
                    onPress={() => setPanel(undefined)}
                    accessibilityRole="button"
                    testID={testIdWithKey('MgmtClientRemoveCancel')}
                  >
                    <ThemedText style={styles.actionText}>{t('Global.Cancel')}</ThemedText>
                  </TouchableOpacity>
                </View>
                {!mine ? (
                  <>
                    <ThemedText style={styles.muted}>{t('ConnectedAgents.MgmtClientRemoveLostNote')}</ThemedText>
                    <TouchableOpacity
                      style={styles.action}
                      onPress={() => {
                        setPanel(undefined)
                        onRemove(key.did, { compromised: true })
                      }}
                      accessibilityRole="button"
                      testID={testIdWithKey('MgmtClientRemoveLost')}
                    >
                      <ThemedText style={styles.dangerText}>{t('ConnectedAgents.MgmtClientRemoveLost')}</ThemedText>
                    </TouchableOpacity>
                  </>
                ) : null}
              </View>
            ) : null}
          </View>
        )
      })}
      {state?.pendingRemovals.map((removal) => (
        <View key={`removal-${removal.did}`}>
          <ThemedText style={styles.muted} testID={testIdWithKey(`MgmtClientRemoving-${removal.did}`)}>
            {t('ConnectedAgents.MgmtClientRemoving', {
              who: removal.did === phoneDid ? t('ConnectedAgents.MgmtClientThisPhone') : shortDid(removal.did),
              when: formatTime(removal.effectiveAt),
            })}
          </ThemedText>
          {changeable && !busy && onCancelRemoval ? (
            <TouchableOpacity
              style={styles.action}
              onPress={() => onCancelRemoval(removal.did)}
              accessibilityRole="button"
              testID={testIdWithKey(`MgmtClientCancelRemoval-${removal.did}`)}
            >
              <ThemedText style={styles.actionText}>{t('ConnectedAgents.MgmtClientCancelRemoval')}</ThemedText>
            </TouchableOpacity>
          ) : null}
        </View>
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
      {changeable && !busy && onOpenAdd && onAdd ? (
        panel?.kind === 'add' ? (
          <View style={styles.panel} testID={testIdWithKey('MgmtClientAddPanel')}>
            <ThemedText style={styles.row}>{t('ConnectedAgents.MgmtClientAddTitle')}</ThemedText>
            {candidates === undefined ? (
              <ThemedText style={styles.muted} testID={testIdWithKey('MgmtClientAddLooking')}>
                {t('ConnectedAgents.MgmtClientAddLooking')}
              </ThemedText>
            ) : candidates === 'failed' ? (
              <ThemedText style={styles.muted} testID={testIdWithKey('MgmtClientAddFailed')}>
                {t('ConnectedAgents.MgmtClientAddFailed')}
              </ThemedText>
            ) : candidates.length === 0 ? (
              <ThemedText style={styles.muted} testID={testIdWithKey('MgmtClientAddNone')}>
                {t('ConnectedAgents.MgmtClientAddNone')}
              </ThemedText>
            ) : (
              candidates.map((candidate) => (
                <TouchableOpacity
                  key={candidate.did}
                  style={styles.action}
                  onPress={() => {
                    setPanel(undefined)
                    onAdd(candidate.did)
                  }}
                  accessibilityRole="button"
                  testID={testIdWithKey(`MgmtClientAddPick-${candidate.did}`)}
                >
                  <ThemedText style={styles.actionText}>{candidate.name ?? shortDid(candidate.did)}</ThemedText>
                </TouchableOpacity>
              ))
            )}
            <TouchableOpacity
              style={styles.action}
              onPress={() => setPanel(undefined)}
              accessibilityRole="button"
              testID={testIdWithKey('MgmtClientAddCancel')}
            >
              <ThemedText style={styles.actionText}>{t('Global.Cancel')}</ThemedText>
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity
            style={styles.action}
            onPress={() => {
              setPanel({ kind: 'add' })
              onOpenAdd()
            }}
            accessibilityRole="button"
            testID={testIdWithKey('MgmtClientAdd')}
          >
            <ThemedText style={styles.actionText}>{t('ConnectedAgents.MgmtClientAdd')}</ThemedText>
          </TouchableOpacity>
        )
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
