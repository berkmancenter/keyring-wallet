/**
 * What a person needs before they approve: what approving would do, and the
 * code to compare with the screen that asked. Upstream's approvers show both
 * (vta-mobile-core `consent.rs`): the VTA's dry-run effects, else the task's
 * consequences, else a plain "could not tell" — never "no effects", which
 * would read as "safe".
 *
 * @module trust-tasks/screens/ApprovalDetails
 */

import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../components/texts/ThemedText'
import { useTheme } from '../../../contexts/theme'
import { testIdWithKey } from '../../../utils/testable'
import { mayApprove } from '../module/afterStepDown'
import type { VtiApproval } from '../module/vtaAgent'

import { isMemoryAccessRequest } from './memoryAccessRequest'
import { taskWords } from './requestWords'

export interface ApprovalDetailsProps {
  approval: Pick<VtiApproval, 'matchCode' | 'outcome'> &
    Partial<Pick<VtiApproval, 'taskType' | 'payloadDigest' | 'subject' | 'forAgent'>>
}

/** A subject worth showing: a name, not an identifier (never a DID, #12). */
const readableSubject = (subject: unknown): string | undefined =>
  typeof subject === 'string' && subject.trim() && !/^did:/i.test(subject.trim()) ? subject.trim() : undefined

export const ApprovalDetails: React.FC<ApprovalDetailsProps> = ({ approval }) => {
  const { t } = useTranslation()
  const { ColorPalette, TextTheme } = useTheme()
  const styles = StyleSheet.create({
    block: { gap: 4, marginVertical: 4 },
    muted: { color: ColorPalette.grayscale.mediumGrey },
    code: { ...TextTheme.bold, fontFamily: 'Menlo', letterSpacing: 2 },
    digest: { ...TextTheme.normal, fontFamily: 'Menlo', fontSize: 12 },
    // In the link colour with a chevron, a whole row high: a grey line here read
    // as a caption, and Details below it was opened instead (IN-333).
    toggle: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, alignSelf: 'flex-start' },
    link: { color: ColorPalette.brand.link },
    // Framed in the toggle's colour and labelled, so it is told from the DID
    // that Details shows.
    fullCode: { borderLeftWidth: 3, borderLeftColor: ColorPalette.brand.link, paddingLeft: 10, gap: 2 },
  })
  const outcome = approval.outcome ?? { from: 'unknown' as const }
  const [fullOpen, setFullOpen] = useState(false)
  // Undescribed by the agent, but a task Keyring knows: say what it is, in
  // Keyring's words and saying they are Keyring's (al-signer, 10-06).
  const action = outcome.from === 'unknown' && approval.taskType ? taskWords(approval.taskType, t) : undefined
  const subject = readableSubject(approval.subject)
  // Asked by someone else's agent (trusted approvers, T2): the words are about that person and their agent, never
  // "your agent" or "you started this" (lab run, 11-10). The asking phone's waiting note shows the same code
  // (ApproverWaitNote, mock frame 5b), so the two people can compare it out of band: the code says which request this
  // is, not who started it.
  const asker = approval.forAgent ? approval.forAgent.asker || t('Approver.UnnamedContact') : undefined
  const forWords = { asker, interpolation: { escapeValue: false } }
  // A memory-access request can be approved only on the memory-access approval screen, so no line here says when to
  // approve it: the card says where to approve it instead.
  const memoryAccess = approval.taskType !== undefined && isMemoryAccessRequest({ taskType: approval.taskType })
  return (
    <View style={styles.block}>
      {/* This phone's person stepped down from approving for them: the agent still waits for this phone until removed. */}
      {approval.forAgent?.stopAsked ? (
        <ThemedText>
          {t(mayApprove(approval) ? 'Requests.ForAgentAfterStopRemoval' : 'Requests.ForAgentAfterStop', forWords)}
        </ThemedText>
      ) : null}
      {action ? (
        <ThemedText testID={testIdWithKey('ApprovalTaskDoes')}>
          {asker
            ? t('Requests.ForAgentTaskDoes', { action, ...forWords })
            : t('Requests.TaskDoes', { action, interpolation: { escapeValue: false } })}
        </ThemedText>
      ) : null}
      {subject ? (
        <ThemedText style={styles.muted} selectable testID={testIdWithKey('ApprovalSubject')}>
          {t('Requests.About', { subject, interpolation: { escapeValue: false } })}
        </ThemedText>
      ) : null}
      {outcome.from === 'unknown' ? (
        memoryAccess ? null : (
          <ThemedText testID={testIdWithKey('ApprovalOutcomeUnknown')}>
            {asker
              ? t(action ? 'Requests.ForAgentApproveIf' : 'Requests.ForAgentOutcomeUnknown', forWords)
              : t(action ? 'Requests.ApproveIfYouStartedIt' : 'MyAgent.ApprovalOutcomeUnknown')}
          </ThemedText>
        )
      ) : (
        <View testID={testIdWithKey('ApprovalOutcome')}>
          <ThemedText>{t('MyAgent.ApprovalWouldDo')}</ThemedText>
          {outcome.lines.map((line, i) => (
            <ThemedText key={`${i}-${line}`}>{`• ${line}`}</ThemedText>
          ))}
        </View>
      )}
      {approval.matchCode ? (
        <View>
          <ThemedText style={styles.muted} testID={testIdWithKey('ApprovalMatchCodeLabel')}>
            {asker ? t('Requests.ForAgentMatchCode', forWords) : t('MyAgent.ApprovalMatchCode')}
          </ThemedText>
          <ThemedText style={styles.code} selectable testID={testIdWithKey('ApprovalMatchCode')}>
            {approval.matchCode}
          </ThemedText>
          {/* The code is the start of this digest: a tool that prints the
              whole digest can be matched against it too (al-signer, 10-06). */}
          {approval.payloadDigest ? (
            <>
              {/* A tool may print the whole digest where this screen shows its start (IN-323: the same request read
                  as two unrelated codes); the toggle shows it. */}
              <ThemedText style={styles.muted} testID={testIdWithKey('ApprovalFullCodeHint')}>
                {t('Requests.FullCodeHint')}
              </ThemedText>
              <Pressable
                style={styles.toggle}
                onPress={() => setFullOpen(!fullOpen)}
                accessibilityRole="button"
                accessibilityState={{ expanded: fullOpen }}
                testID={testIdWithKey('ApprovalDigestToggle')}
              >
                <Icon name={fullOpen ? 'chevron-up' : 'chevron-down'} size={20} color={ColorPalette.brand.link} />
                <ThemedText style={styles.link}>
                  {t(fullOpen ? 'Requests.HideFullCode' : 'Requests.ShowFullCode')}
                </ThemedText>
              </Pressable>
              {fullOpen ? (
                <View style={styles.fullCode} testID={testIdWithKey('ApprovalFullCode')}>
                  <ThemedText style={styles.muted}>{t('Requests.FullCodeLabel')}</ThemedText>
                  <ThemedText style={styles.digest} selectable testID={testIdWithKey('ApprovalDigest')}>
                    {approval.payloadDigest}
                  </ThemedText>
                </View>
              ) : null}
            </>
          ) : null}
        </View>
      ) : null}
    </View>
  )
}

export default ApprovalDetails
