import React from 'react'
import { useTranslation } from 'react-i18next'
import { Platform, StyleSheet, TouchableOpacity, View } from 'react-native'

import { ThemedText } from '../../../components/texts/ThemedText'
import { useTheme } from '../../../contexts/theme'
import { AgentContactCardProps } from '../../../types/agent-contact-card'
import { testIdWithKey } from '../../../utils/testable'

import { AgentAvatar, AgentTag } from './AgentMark'
import { AGENT_COLORS } from './agentStyle'

/**
 * The default drawing of one connected agent among the contacts (§3.14, §6 "Contacts"; canvas frame 9): the robot in
 * place of a photo, the name with the mark "AI agent", the line "Your AI agent", a dashed edge where a person's card
 * has a solid one, and no verification badge. It keeps the person card's height and margins so the two sort together.
 *
 * Registered on `TOKENS.COMPONENT_AGENT_CONTACT_CARD` by the core container.
 */
const styles = StyleSheet.create({
  card: {
    backgroundColor: '#F5F5F5',
    marginHorizontal: 14,
    marginVertical: 4,
    paddingHorizontal: 14,
    height: 62,
    borderRadius: 12,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: AGENT_COLORS.edge,
    flexDirection: 'row',
    alignItems: 'center',
    ...Platform.select({
      ios: { shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.1, shadowRadius: 4 },
      android: { elevation: 3 },
    }),
  },
  text: { flex: 1, marginLeft: 12 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  name: { fontFamily: 'SourceSans3-Regular', fontSize: 16, color: AGENT_COLORS.text, flexShrink: 1 },
  subtitle: { fontFamily: 'SourceSans3-Regular', fontSize: 14, lineHeight: 18, color: AGENT_COLORS.muted },
  // In Messages (283.14), as a person's row there: the time at the end of the name's line, and the count after the line.
  when: {
    marginLeft: 'auto',
    fontFamily: 'SourceSans3-Regular',
    fontSize: 13,
    lineHeight: 18,
    color: AGENT_COLORS.muted,
  },
  bottom: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  line: { flex: 1, minWidth: 0 },
  bold: { fontFamily: 'SourceSans3-Bold', color: AGENT_COLORS.text },
  badge: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 6,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: '#FFFFFF', fontSize: 12, lineHeight: 16, fontFamily: 'SourceSans3-Bold' },
})

const AgentContactCard: React.FC<AgentContactCardProps> = ({
  name,
  subtitle,
  time,
  unread = 0,
  onPress,
  testID = testIdWithKey('AgentContactCard'),
}) => {
  const { t } = useTranslation()
  const { ColorPalette } = useTheme()
  const line = subtitle ?? t('ConnectedAgents.YourAgent')
  const isUnread = unread > 0
  // One sentence for a screen reader, as a person's row says it: who, what, when, and how many are unread.
  const spoken = [
    `${name}, ${t('Rooms.AgentBadge')}, ${line}`,
    time ?? '',
    isUnread ? t('MessagesList.Unread', { count: unread }) : '',
  ]
    .filter(Boolean)
    .join(', ')
  return (
    <TouchableOpacity
      style={styles.card}
      onPress={onPress}
      testID={testID}
      accessible
      accessibilityRole="button"
      // "AI agent" is in the spoken label, so a screen reader hears what the dashed edge shows (§6, Accessibility).
      accessibilityLabel={spoken}
    >
      <AgentAvatar />
      <View style={styles.text}>
        <View style={styles.nameRow}>
          <ThemedText style={[styles.name, isUnread && styles.bold]} numberOfLines={1}>
            {name}
          </ThemedText>
          <AgentTag />
          {time ? (
            <ThemedText style={[styles.when, isUnread && { color: ColorPalette.brand.primary }]}>{time}</ThemedText>
          ) : null}
        </View>
        <View style={styles.bottom}>
          <ThemedText style={[styles.subtitle, styles.line, isUnread && styles.bold]} numberOfLines={1}>
            {line}
          </ThemedText>
          {isUnread ? (
            <View style={[styles.badge, { backgroundColor: ColorPalette.brand.primary }]}>
              <ThemedText style={styles.badgeText}>{unread > 99 ? '99+' : unread}</ThemedText>
            </View>
          ) : null}
        </View>
      </View>
    </TouchableOpacity>
  )
}

export default AgentContactCard
