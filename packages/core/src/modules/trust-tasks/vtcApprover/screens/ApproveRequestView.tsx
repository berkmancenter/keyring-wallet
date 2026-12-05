/**
 * "Approve a request" (eb's drawing, frames 1 to 3, approved by Alberto). It only draws what it is given: the
 * community's name from this phone's own records, the identity, the action, and the community's reason. Approve and
 * Decline call back; nothing here signs or sends.
 *
 * - An action Keyring knows gets a plain sentence, with every field under it.
 * - Any other action gets "Keyring can't describe this" and every field.
 * - The community's reason scrolls in its box and is never cut; "These are their words" stays under the box.
 * - Hidden characters, and ones that turn text around, are tagged where they stand (MarkedLine).
 *
 * @module trust-tasks/vtcApprover/screens/ApproveRequestView
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, View } from 'react-native'

import Button, { ButtonType } from '../../../../components/buttons/Button'
import { ThemedText } from '../../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../../utils/testable'

import { actionFields, describeAction } from './actionWords'
import { useApprovalCopy } from './copy'
import MarkedLine from './MarkedLine'
import { hasMarks } from './markedText'

const TEXT = '#1F1F24'
const SOFT = '#5C5C66'

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { padding: 16, gap: 14, paddingBottom: 28 },
  title: { fontFamily: 'SourceSans3-Bold', fontSize: 24, lineHeight: 30, color: TEXT },
  card: { backgroundColor: '#FFFFFF', borderRadius: 12, borderWidth: 1, borderColor: '#D9D9DE', paddingHorizontal: 14 },
  row: { paddingVertical: 10, gap: 2 },
  rule: { borderTopWidth: 1, borderTopColor: '#E7E7E9' },
  label: { fontFamily: 'SourceSans3-Bold', fontSize: 12, letterSpacing: 0.6, color: SOFT },
  value: { fontFamily: 'SourceSans3-Regular', fontSize: 17, lineHeight: 23, color: TEXT },
  strong: { fontFamily: 'SourceSans3-Bold', fontSize: 17, lineHeight: 23, color: TEXT },
  field: { fontFamily: 'Courier', fontSize: 13, lineHeight: 19, color: TEXT },
  warning: {
    backgroundColor: '#FFF6E5',
    borderColor: '#F2C46D',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  reasonBox: { backgroundColor: '#F1F1F3', borderLeftWidth: 4, borderLeftColor: '#B5B5BD', borderRadius: 8 },
  reasonScroll: { maxHeight: 160 },
  reasonBody: { padding: 12, gap: 4 },
  note: { fontFamily: 'SourceSans3-Regular', fontSize: 14, lineHeight: 19, color: SOFT },
  buttons: { flexDirection: 'row', gap: 12 },
  button: { flex: 1 },
})

export interface ApproveRequestViewProps {
  /** The community's name, from this phone's own records: never from the request. */
  communityName: string
  /** The identity's name, as this phone shows it. */
  identityName: string
  operation: { type: string; payload: unknown }
  /** The community's own words for why it asks. */
  reason: string
  /** When the request stops being answerable, already formatted for this phone. */
  answerBy: string
  /** An answer is under way: both buttons are disabled. */
  busy?: boolean
  onApprove: () => void
  onDecline: () => void
}

const ApproveRequestView: React.FC<ApproveRequestViewProps> = ({
  communityName,
  identityName,
  operation,
  reason,
  answerBy,
  busy,
  onApprove,
  onDecline,
}) => {
  const words = useApprovalCopy()
  const { t } = useTranslation()
  const sentence = describeAction(operation)
  const fields = actionFields(operation.payload)
  const marked = fields.some((field) => hasMarks(field.path) || hasMarks(field.value))
  const fieldLines = (
    <View testID={testIdWithKey('ApprovalFields')}>
      {fields.map((field, index) => (
        // The fields are the payload's own order; the position is their identity.
        <MarkedLine
          key={index}
          style={styles.field}
          text={field.path ? `${field.path}: ${field.value}` : field.value}
        />
      ))}
    </View>
  )

  return (
    <View style={styles.screen} testID={testIdWithKey('ApproveRequest')}>
      <ScrollView contentContainerStyle={styles.body}>
        <ThemedText style={styles.title} accessibilityRole="header">
          {words('approveTitle')}
        </ThemedText>

        {!sentence && (
          <View style={styles.warning} testID={testIdWithKey('ApprovalCantDescribe')}>
            <ThemedText style={styles.value}>{`${words('cantDescribe')} ${words('approveOnlyIfKnown')}`}</ThemedText>
          </View>
        )}

        <View style={styles.card}>
          <View style={styles.row}>
            <ThemedText style={styles.label}>{words('community').toUpperCase()}</ThemedText>
            <MarkedLine style={styles.strong} text={communityName} testID={testIdWithKey('ApprovalCommunity')} />
          </View>
          <View style={[styles.row, styles.rule]}>
            <ThemedText style={styles.label}>{words('forIdentity').toUpperCase()}</ThemedText>
            <MarkedLine style={styles.value} text={identityName} testID={testIdWithKey('ApprovalIdentity')} />
          </View>
          <View style={[styles.row, styles.rule]}>
            <ThemedText style={styles.label}>{words(sentence ? 'whatItDoes' : 'everyPart').toUpperCase()}</ThemedText>
            {sentence && (
              <MarkedLine
                style={styles.value}
                text={words(sentence.key, sentence.words)}
                testID={testIdWithKey('ApprovalSentence')}
              />
            )}
            {fieldLines}
            {marked && <ThemedText style={styles.note}>{words('marksNote')}</ThemedText>}
          </View>
        </View>

        <View style={styles.reasonBox}>
          <ScrollView style={styles.reasonScroll} contentContainerStyle={styles.reasonBody} nestedScrollEnabled>
            <ThemedText style={styles.strong}>{words('communitySays', { community: communityName })}</ThemedText>
            <MarkedLine style={styles.value} text={`“${reason}”`} testID={testIdWithKey('ApprovalReason')} />
          </ScrollView>
        </View>
        <ThemedText style={styles.note} testID={testIdWithKey('ApprovalTheirWords')}>
          {words('theirWords')}
        </ThemedText>

        <ThemedText style={styles.note}>{t('Badges.AnswerBy', { date: answerBy })}</ThemedText>
        <View style={styles.buttons}>
          <View style={styles.button}>
            <Button
              title={t('SignIn.Approve')}
              buttonType={ButtonType.Primary}
              onPress={onApprove}
              disabled={!!busy}
              testID={testIdWithKey('ApprovalApprove')}
              accessibilityLabel={t('SignIn.Approve')}
            />
          </View>
          <View style={styles.button}>
            <Button
              title={t('SignIn.Decline')}
              buttonType={ButtonType.Secondary}
              onPress={onDecline}
              disabled={!!busy}
              testID={testIdWithKey('ApprovalDecline')}
              accessibilityLabel={t('SignIn.Decline')}
            />
          </View>
        </View>
        <ThemedText style={styles.note}>{words('faceIdNote')}</ThemedText>
      </ScrollView>
    </View>
  )
}

export default ApproveRequestView
