/**
 * A text drawn with its marks (markedText): plain runs as they are, and an orange tag in place of each character that
 * turns text around or can't be seen. The character itself is never drawn, so it can't change the order of what the
 * person reads; the tag says it was there.
 *
 * @module trust-tasks/vtcApprover/screens/MarkedLine
 */
import React from 'react'
import { StyleSheet, type StyleProp, type TextStyle } from 'react-native'

import { ThemedText } from '../../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../../utils/testable'

import { useApprovalCopy } from './copy'
import { markedText } from './markedText'

const styles = StyleSheet.create({
  tag: {
    fontFamily: 'SourceSans3-Bold',
    fontSize: 12,
    color: '#7A4100',
    backgroundColor: '#FFE3B8',
  },
})

export interface MarkedLineProps {
  text: string
  style?: StyleProp<TextStyle>
  testID?: string
}

const MarkedLine: React.FC<MarkedLineProps> = ({ text, style, testID }) => {
  const words = useApprovalCopy()
  return (
    <ThemedText style={style} testID={testID}>
      {markedText(text).map((piece, index) =>
        piece.mark ? (
          <ThemedText
            // The pieces are the text's own order; the position is their identity.
            key={index}
            style={styles.tag}
            testID={testIdWithKey('ApprovalMark')}
          >
            {` ${words(piece.mark === 'turnsAround' ? 'markTurnsAround' : 'markHidden')} `}
          </ThemedText>
        ) : (
          piece.text
        )
      )}
    </ThemedText>
  )
}

export default MarkedLine
