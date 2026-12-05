/**
 * One row on the connect form and on the scan view's paste step: the terminal icon, "Send the pairing command to your
 * computer and run it. It shows a code to scan.", and Share; under it, "How to set it up", which opens the
 * getting-started page. Share opens the phone's own share sheet (React Native's `Share`, so Copy, AirDrop or Android's
 * targets) with three numbered steps as its text (`pairShareText`): the filled-in pairing command, the command that
 * starts the agent in the folder where the plugin was added, and the room session for rooms; no command is drawn on the
 * screen. Without a command (not
 * linked, or a value that is not shell-safe, `pairCommand.ts`) the row has no Share, and the link stands. A stopgap
 * until D63: TODO(D63): remove with `pairCommand.ts`.
 *
 * @module connected-agents/components/PairCommandRow
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { Linking, Pressable, Share, StyleSheet, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'

import { GETTING_STARTED_URL, pairShareText } from '../pairCommand'

import { AGENT_COLORS } from './agentStyle'

const styles = StyleSheet.create({
  wrap: { marginTop: 8 },
  row: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  line: {
    flex: 1,
    minWidth: 0,
    fontFamily: 'SourceSans3-Regular',
    fontSize: 15,
    lineHeight: 20,
    color: AGENT_COLORS.muted,
  },
  share: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44, paddingHorizontal: 4 },
  shareText: { fontFamily: 'SourceSans3-Bold', fontSize: 15, color: AGENT_COLORS.primary },
  // Under the line, where its text starts (the icon's 22 and the row's gap of 10).
  howTo: { marginLeft: 32, minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  howToText: {
    fontFamily: 'SourceSans3-Bold',
    fontSize: 15,
    color: AGENT_COLORS.primary,
    textDecorationLine: 'underline',
  },
})

export const PairCommandRow: React.FC<{ command?: string }> = ({ command }) => {
  const { t } = useTranslation()
  const share = t('Global.Share')
  const howTo = t('ConnectedAgents.PairCommandHowTo')
  return (
    <View style={styles.wrap} testID={testIdWithKey('PairCommandRow')}>
      <View style={styles.row}>
        <Icon name="console" size={22} color={AGENT_COLORS.muted} accessibilityElementsHidden />
        <ThemedText style={styles.line}>{t('ConnectedAgents.PairCommandShareLine')}</ThemedText>
        {command ? (
          <Pressable
            style={styles.share}
            onPress={() => {
              Share.share({ message: pairShareText(command, t) }).catch(() => undefined)
            }}
            accessibilityRole="button"
            accessibilityLabel={share}
            testID={testIdWithKey('PairCommandShare')}
          >
            <Icon name="share-variant-outline" size={18} color={AGENT_COLORS.primary} />
            <ThemedText style={styles.shareText}>{share}</ThemedText>
          </Pressable>
        ) : null}
      </View>
      {/* Always shown, Share or not: the command runs only once the plugin is installed (the page's steps 1 to 3). */}
      <Pressable
        style={styles.howTo}
        onPress={() => {
          Linking.openURL(GETTING_STARTED_URL).catch(() => undefined)
        }}
        accessibilityRole="link"
        accessibilityLabel={howTo}
        testID={testIdWithKey('PairCommandHowTo')}
      >
        <ThemedText style={styles.howToText}>{howTo}</ThemedText>
      </Pressable>
    </View>
  )
}

export default PairCommandRow
