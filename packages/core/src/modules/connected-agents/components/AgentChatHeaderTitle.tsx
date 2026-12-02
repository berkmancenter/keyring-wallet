/**
 * The agent chat's title in the stack header (run 1 on 283, F3; canvas frame 10b), drawn as a contact chat's is
 * (`modules/vrc/components/ChatHeaderTitle.tsx`): the robot where a contact's photo is, the name on one line, the "AI
 * agent" tag, and "Belongs to {owner}" under them only when an owner's name is known. A tap opens the agent's details,
 * as a contact chat's title opens the contact's.
 *
 * @module connected-agents/components/AgentChatHeaderTitle
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, type StyleProp, type TextStyle, View } from 'react-native'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { AgentAvatar, AgentTag } from './AgentMark'

/** The robot's size in the header: a contact's photo there is 28. */
export const AGENT_CHAT_HEADER_AVATAR = 28

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  words: { flexShrink: 1 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  name: { flexShrink: 1, fontFamily: 'SourceSans3-Bold', fontSize: 18 },
  owner: { fontSize: 13, opacity: 0.75 },
  // The tag on the header's dark ground: the white pill the agent chat's own header had (review of #1384, eb), since
  // the tag's purple on the purple header cannot be read.
  tagOnDark: { backgroundColor: '#FFFFFF', borderRadius: 7 },
  press: { flexShrink: 1, borderRadius: 8 },
  pressed: { opacity: 0.6 },
})

export interface AgentChatHeaderTitleProps {
  name: string
  /** The persona the agent belongs to. Without it the line is left out, never drawn with no name. */
  ownerName?: string
  /** Opens the agent's details. Without it the title is not a control. */
  onOpenDetails?: () => void
  tintColor?: string
  /** The header's own title style, as the stack passes it to a title. */
  style?: StyleProp<TextStyle>
}

export const AgentChatHeaderTitle: React.FC<AgentChatHeaderTitleProps> = ({
  name,
  ownerName,
  onOpenDetails,
  tintColor,
  style,
}) => {
  const { t } = useTranslation()
  const title = (
    <View style={styles.row} testID={onOpenDetails ? undefined : testIdWithKey('AgentChatHeader')}>
      <AgentAvatar size={AGENT_CHAT_HEADER_AVATAR} />
      <View style={styles.words}>
        <View style={styles.nameRow}>
          <ThemedText
            style={[styles.name, style, tintColor ? { color: tintColor } : null]}
            numberOfLines={1}
            accessibilityRole="header"
          >
            {name}
          </ThemedText>
          <View style={styles.tagOnDark}>
            <AgentTag />
          </View>
        </View>
        {ownerName ? (
          <ThemedText style={[styles.owner, tintColor ? { color: tintColor } : null]} numberOfLines={1}>
            {t('ConnectedAgents.BelongsTo', { owner: ownerName })}
          </ThemedText>
        ) : null}
      </View>
    </View>
  )
  if (!onOpenDetails) return title
  return (
    <Pressable
      onPress={onOpenDetails}
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityHint={t('Chat.Details')}
      hitSlop={8}
      style={({ pressed }) => [styles.press, pressed && styles.pressed]}
      testID={testIdWithKey('AgentChatHeader')}
    >
      {title}
    </Pressable>
  )
}

export default AgentChatHeaderTitle
