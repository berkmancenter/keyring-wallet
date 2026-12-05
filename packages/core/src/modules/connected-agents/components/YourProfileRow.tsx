/**
 * "Your profile" (12-05), a card at the top of the AI agents tab, above the agents: what is on the person's profile and
 * who can read it. The
 * apps, schools and other HCP readers are listed there and never among the AI agents, which are the agents the person
 * paired. A tap opens Your profile in the same tab. Drawn only where the VTA serves HCP (the wiring decides).
 *
 * @module connected-agents/components/YourProfileRow
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'

import { AGENT_COLORS } from './agentStyle'

const styles = StyleSheet.create({
  // A card, not a list row: its own rounded box with an edge, apart from the agents' dashed cards below it.
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    margin: 14,
    marginBottom: 0,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#D6D6DA',
    backgroundColor: '#FFFFFF',
  },
  words: { flex: 1, gap: 2 },
  title: { fontFamily: 'SourceSans3-Bold', fontSize: 17, color: AGENT_COLORS.text },
  sub: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.muted },
})

export interface YourProfileRowProps {
  onOpen: () => void
}

export const YourProfileRow: React.FC<YourProfileRowProps> = ({ onOpen }) => {
  const { t } = useTranslation()
  const title = t('ConnectedAgents.YourProfile')
  const sub = t('ConnectedAgents.YourProfileRowSub')
  return (
    <Pressable
      style={styles.row}
      onPress={onOpen}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${sub}`}
      testID={testIdWithKey('AiAgentsYourProfile')}
    >
      <Icon name="account-eye" size={22} color={AGENT_COLORS.muted} />
      <View style={styles.words}>
        <ThemedText style={styles.title}>{title}</ThemedText>
        <ThemedText style={styles.sub}>{sub}</ThemedText>
      </View>
      <Icon name="chevron-right" size={22} color={AGENT_COLORS.muted} />
    </Pressable>
  )
}

export default YourProfileRow
