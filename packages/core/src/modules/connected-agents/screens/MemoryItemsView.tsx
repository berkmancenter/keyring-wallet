import React from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { AGENT_COLORS } from '../components/agentStyle'
import { type MemoryItemView, profileFact } from '../memoryItems'

export interface MemoryItemsViewProps {
  /** The memory's items, newest first; undefined while they are read. */
  items?: MemoryItemView[]
  /** They could not be read: the line says so, with "Try again", never an empty memory. */
  failed?: boolean
  onTryAgain?: () => void
  /**
   * "Add to my profile" on an item: given only where it is offered for this memory (bound to one of this phone's
   * agents, on a VTA that serves HCP; the caller decides). Drawn only on a fact about the person (`profileFact`: a
   * `user/` key or a value that is not a record; never an `archive/`, `credential/`, `feedback/`, `project/` or
   * `reference/` key). Opens the "Add to my profile?" sheet; sends nothing.
   */
  onAddToProfile?: (item: MemoryItemView) => void
  /**
   * The keys of the items this phone added to the profile this session (`useAddedToProfile`): such an item shows a
   * check and "On your profile" in place of "Add to my profile".
   */
  addedKeys?: ReadonlySet<string>
}

// As "Your memories" (canvas frame 57): one white card with a hairline between rows, the text in 17 pt.
const styles = StyleSheet.create({
  body: { padding: 16, gap: 16 },
  line: { fontFamily: 'SourceSans3-Regular', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.text },
  link: { fontFamily: 'SourceSans3-Bold', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.primary },
  tryAgain: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  group: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D9D9DE',
    paddingHorizontal: 14,
  },
  row: { paddingVertical: 12, gap: 4 },
  rule: { borderTopWidth: 1, borderTopColor: '#E7E7E9' },
  title: { fontFamily: 'SourceSans3-Bold', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.text },
  add: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  added: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start' },
  addedText: { fontFamily: 'SourceSans3-Regular', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.okText },
})

/**
 * A memory, read only (§3.19 "Showing memories", step 7.31 part 2): one row per item, newest first, with its words
 * (a plugin record's name above the first line of its fact, `profileText`; any other value's text). An item added to
 * the profile this session reads "On your profile" with a check, and is not offered again. "Nothing saved here yet." when it holds
 * nothing, and "Couldn't load what's saved here. Try again." with "Try again" when it could not be read. The title is
 * the navigator's (the memory's name, or "Unnamed memory"). A view: it reads nothing and sends nothing.
 */
const MemoryItemsView: React.FC<MemoryItemsViewProps> = ({
  items,
  failed = false,
  onTryAgain,
  onAddToProfile,
  addedKeys,
}) => {
  const { t } = useTranslation()
  const addWord = t('ConnectedAgents.AddToProfile')
  const addedWord = t('ConnectedAgents.AddToProfileAdded')
  return (
    <ScrollView contentContainerStyle={styles.body} testID={testIdWithKey('MemoryItems')}>
      {failed ? (
        <View testID={testIdWithKey('MemoryItemsFailed')}>
          <ThemedText style={styles.line} accessibilityRole="alert">
            {t('ConnectedAgents.SlotItemsFailed')}
          </ThemedText>
          {onTryAgain ? (
            <TouchableOpacity
              onPress={onTryAgain}
              style={styles.tryAgain}
              accessibilityRole="button"
              accessibilityLabel={t('ConnectedAgents.TryAgain')}
              testID={testIdWithKey('MemoryItemsTryAgain')}
            >
              <ThemedText style={styles.link}>{t('ConnectedAgents.TryAgain')}</ThemedText>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : items === undefined ? (
        <ActivityIndicator size="small" style={{ alignSelf: 'flex-start' }} />
      ) : items.length === 0 ? (
        <ThemedText style={styles.line} testID={testIdWithKey('MemoryItemsEmpty')}>
          {t('ConnectedAgents.SlotEmpty')}
        </ThemedText>
      ) : (
        <View style={styles.group}>
          {items.map((item, i) => (
            <View key={item.key} style={[styles.row, i > 0 && styles.rule]} testID={testIdWithKey('MemoryItemRow')}>
              <View accessible>
                {item.title ? <ThemedText style={styles.title}>{item.title}</ThemedText> : null}
                <ThemedText style={styles.line}>{item.text}</ThemedText>
              </View>
              {addedKeys?.has(item.key) ? (
                <View style={styles.added} accessible testID={testIdWithKey('MemoryItemOnProfile')}>
                  <Icon name="check-circle" size={20} color={AGENT_COLORS.okText} accessibilityElementsHidden />
                  <ThemedText style={styles.addedText}>{addedWord}</ThemedText>
                </View>
              ) : onAddToProfile && profileFact(item) ? (
                <TouchableOpacity
                  onPress={() => onAddToProfile(item)}
                  style={styles.add}
                  accessibilityRole="button"
                  accessibilityLabel={addWord}
                  accessibilityHint={item.title ?? item.text}
                  testID={testIdWithKey('MemoryItemAddToProfile')}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <ThemedText style={styles.link}>{addWord}</ThemedText>
                </TouchableOpacity>
              ) : null}
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  )
}

export default MemoryItemsView
