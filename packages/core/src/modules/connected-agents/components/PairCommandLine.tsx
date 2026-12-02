/**
 * "Run this in a terminal on your computer:" with the filled-in pairing command, selectable, and a Copy button that
 * says Copied once pressed (the copy pattern of `AgentIdentityBody`, the existing `Chat.Copy` and `Chat.Copied`
 * words). Drawn on the connect form under the terminal helper, and on the scan view's paste step. A stopgap until D63:
 * TODO(D63): remove with `pairCommand.ts`.
 *
 * @module connected-agents/components/PairCommandLine
 */
import Clipboard from '@react-native-clipboard/clipboard'
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Platform, Pressable, StyleSheet, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'

import { AGENT_COLORS } from './agentStyle'

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  label: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.text },
  box: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#D9D9DE',
    padding: 10,
  },
  command: {
    flex: 1,
    minWidth: 0,
    fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }),
    fontSize: 12,
    lineHeight: 17,
    color: AGENT_COLORS.text,
  },
  copy: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44, paddingHorizontal: 4 },
  copyText: { fontFamily: 'SourceSans3-Bold', fontSize: 15, color: AGENT_COLORS.primary },
})

export const PairCommandLine: React.FC<{ command: string }> = ({ command }) => {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)
  const word = t(copied ? 'Chat.Copied' : 'Chat.Copy')
  return (
    <View style={styles.wrap} testID={testIdWithKey('PairCommand')}>
      <ThemedText style={styles.label}>{t('ConnectedAgents.PairCommandLabel')}</ThemedText>
      <View style={styles.box}>
        <ThemedText style={styles.command} selectable testID={testIdWithKey('PairCommandText')}>
          {command}
        </ThemedText>
        <Pressable
          style={styles.copy}
          onPress={() => {
            Clipboard.setString(command)
            setCopied(true)
          }}
          accessibilityRole="button"
          accessibilityLabel={word}
          testID={testIdWithKey('PairCommandCopy')}
        >
          <Icon name={copied ? 'check' : 'content-copy'} size={18} color={AGENT_COLORS.primary} />
          <ThemedText style={styles.copyText}>{word}</ThemedText>
        </Pressable>
      </View>
    </View>
  )
}

export default PairCommandLine
