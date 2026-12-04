import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, TouchableOpacity, View } from 'react-native'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'

import { AGENT_COLORS } from './agentStyle'

const styles = StyleSheet.create({
  line: { fontFamily: 'SourceSans3-Regular', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.text },
  link: { fontFamily: 'SourceSans3-Bold', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.primary },
  tryAgain: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
})

/** "Couldn't load your memories." with "Try again": what stands where the memories go when they could not be listed. */
const MemoriesFailed: React.FC<{ onTryAgain?: () => void }> = ({ onTryAgain }) => {
  const { t } = useTranslation()
  return (
    <View testID={testIdWithKey('MemoriesFailed')}>
      <ThemedText style={styles.line} accessibilityRole="alert">
        {t('ConnectedAgents.MemoriesLoadFailed')}
      </ThemedText>
      {onTryAgain ? (
        <TouchableOpacity
          onPress={onTryAgain}
          style={styles.tryAgain}
          accessibilityRole="button"
          accessibilityLabel={t('ConnectedAgents.TryAgain')}
          testID={testIdWithKey('MemoriesTryAgain')}
        >
          <ThemedText style={styles.link}>{t('ConnectedAgents.TryAgain')}</ThemedText>
        </TouchableOpacity>
      ) : null}
    </View>
  )
}

export default MemoriesFailed
