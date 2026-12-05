/**
 * The result after an approve or a decline (eb's drawing, results A to E, approved by Alberto). It only draws the
 * result it is given (resultOf).
 *
 * - "May have gone through" offers no way to approve again, on purpose.
 * - A refusal with a next step shows that step's button above Done; every other refusal shows Done only.
 * - A cancelled Face ID is never drawn here: it goes back to the request.
 *
 * @module trust-tasks/vtcApprover/screens/ApprovalResultView
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import Button, { ButtonType } from '../../../../components/buttons/Button'
import { ThemedText } from '../../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../../utils/testable'

import { useApprovalCopy } from './copy'
import MarkedLine from './MarkedLine'
import type { ApprovalResult, NextStep } from './resultOf'

const styles = StyleSheet.create({
  screen: { flex: 1, padding: 16, gap: 14 },
  title: { fontFamily: 'SourceSans3-Bold', fontSize: 24, lineHeight: 30, color: '#1F1F24' },
  text: { fontFamily: 'SourceSans3-Regular', fontSize: 17, lineHeight: 23, color: '#1F1F24' },
  note: { fontFamily: 'SourceSans3-Regular', fontSize: 14, lineHeight: 19, color: '#5C5C66' },
  buttons: { gap: 12, marginTop: 8 },
})

export interface ApprovalResultViewProps {
  /** Every result but `cancelled`, which goes back to the request instead. */
  result: Exclude<ApprovalResult, { kind: 'cancelled' }>
  /** The community's name, from this phone's own records. */
  communityName: string
  onDone: () => void
  /** The refusal's next step, when it has one. */
  onNext?: (step: NextStep) => void
}

/** The words a result shows: a title and its lines. */
function wordsOf(
  result: ApprovalResultViewProps['result'],
  words: ReturnType<typeof useApprovalCopy>,
  community: string
): { title: string; lines: string[] } {
  switch (result.kind) {
    case 'approved':
      return { title: words('resultApproved', { community }), lines: [] }
    case 'declined':
      return { title: words('resultDeclined', { community }), lines: [] }
    case 'mayHaveGone':
      return { title: words('resultMayHaveGone'), lines: [words('resultDontApproveAgain')] }
    case 'unknownCommunity':
      return { title: words('resultUnknownCommunity'), lines: [words('resultNothingSent')] }
    case 'linksUnread':
      return { title: words('resultNothingSent'), lines: [words('resultLinksUnread')] }
    case 'refused':
      return { title: words('resultNotApproved'), lines: [words(result.words, { community })] }
  }
}

const ApprovalResultView: React.FC<ApprovalResultViewProps> = ({ result, communityName, onDone, onNext }) => {
  const words = useApprovalCopy()
  const { t } = useTranslation()
  const { title, lines } = wordsOf(result, words, communityName)
  // Keyring couldn't read the links: trying again is the way on, as for a refusal that says to.
  const next: NextStep | undefined =
    result.kind === 'refused' ? result.next : result.kind === 'linksUnread' ? 'tryAgain' : undefined
  const nextTitle =
    next === 'tryAgain' ? t('VtaLink.TryAgain') : next === 'startAgain' ? words('startAgain') : words('setUpAgain')

  return (
    <View style={styles.screen} testID={testIdWithKey('ApprovalResult')}>
      <ThemedText style={styles.title} accessibilityRole="header" testID={testIdWithKey('ApprovalResultTitle')}>
        {title}
      </ThemedText>
      {lines.map((line) => (
        <ThemedText key={line} style={styles.text} testID={testIdWithKey('ApprovalResultLine')}>
          {line}
        </ThemedText>
      ))}
      {result.kind === 'refused' && result.theirWords && (
        <View testID={testIdWithKey('ApprovalResultTheirWords')}>
          <MarkedLine style={styles.text} text={`“${result.theirWords}”`} />
          <ThemedText style={styles.note}>{words('theirWords')}</ThemedText>
        </View>
      )}
      <View style={styles.buttons}>
        {next && onNext && (
          <Button
            title={nextTitle}
            buttonType={ButtonType.Primary}
            onPress={() => onNext(next)}
            testID={testIdWithKey('ApprovalResultNext')}
            accessibilityLabel={nextTitle}
          />
        )}
        <Button
          title={t('Global.Done')}
          buttonType={next && onNext ? ButtonType.Secondary : ButtonType.Primary}
          onPress={onDone}
          testID={testIdWithKey('ApprovalResultDone')}
          accessibilityLabel={t('Global.Done')}
        />
      </View>
    </View>
  )
}

export default ApprovalResultView
