import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, TouchableOpacity, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { AGENT_COLORS } from '../components/agentStyle'

const styles = StyleSheet.create({
  group: { marginHorizontal: 18, marginVertical: 12, gap: 6 },
  heading: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: AGENT_COLORS.text },
  helper: { fontSize: 15, lineHeight: 20, color: AGENT_COLORS.muted },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  link: { fontFamily: 'SourceSans3-Bold', fontSize: 16, color: AGENT_COLORS.primary },
})

export interface NotesAboutYouProps {
  /** "Add a note": the wiring opens the new note screen. */
  onAdd: () => void
}

/**
 * "Notes about you", under the Memory access rows of the AI agents list: a heading, one line saying who can read a
 * note, and "Add a note". A note is about the person, not for one tool, so it lives here and not on one tool's
 * details. A view: it reads nothing and saves nothing.
 */
const NotesAboutYou: React.FC<NotesAboutYouProps> = ({ onAdd }) => {
  const { t } = useTranslation()
  const add = t('ConnectedAgents.HcpAddNote')
  return (
    <View style={styles.group} testID={testIdWithKey('NotesAboutYou')}>
      <ThemedText style={styles.heading} accessibilityRole="header">
        {t('ConnectedAgents.HcpNotesTitle')}
      </ThemedText>
      <ThemedText style={styles.helper}>{t('ConnectedAgents.HcpNotesHelper')}</ThemedText>
      <TouchableOpacity
        style={styles.row}
        onPress={onAdd}
        accessibilityRole="button"
        accessibilityLabel={add}
        testID={testIdWithKey('NotesAboutYouAdd')}
      >
        <Icon name="plus" size={22} color={AGENT_COLORS.primary} accessibilityElementsHidden />
        <ThemedText style={styles.link}>{add}</ThemedText>
      </TouchableOpacity>
    </View>
  )
}

export default NotesAboutYou
