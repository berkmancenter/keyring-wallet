import React from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { AGENT_COLORS } from '../components/agentStyle'
import MemoriesFailed from '../components/MemoriesFailed'
import { countNotice, ListedMemory, MEMORY_COUNT_WARNING, MemoryCount } from '../memories'

/** One of the owner's memories, as the list draws it: no `name` is an unnamed memory (§3.19). */
export type { ListedMemory }

export interface MemoriesListViewProps {
  /** The owner's memories; undefined while they are read. */
  memories?: ListedMemory[]
  /** They could not be read and none is known: the line says so, never an empty list. */
  failed?: boolean
  onTryAgain?: () => void
  /** Per memory id, counted once when the list opens (§3.15); undefined while they are counted. */
  counts?: Record<string, MemoryCount>
  /** Formats a count's `lastChange` (an ISO-8601 instant) for this phone. */
  formatDate: (iso: string) => string
  /**
   * "Delete" on a row: the caller previews the delete and opens the sheet (DeleteMemorySheet). Sends nothing. An
   * unnamed memory is deleted like any other; the sheet names it "Unnamed memory" too, never by its id.
   */
  onDelete: (id: string) => void
  /**
   * A tap anywhere on a row but its "Delete memory" opens that memory (§3.19, step 7.31 part 2), and the row ends in a
   * chevron; without it the row opens nothing and draws none.
   */
  onOpen?: (id: string) => void
}

/** Names are shown as typed: i18next's escaping would print an apostrophe as &#39; (as the agent list does). */
const RAW = { interpolation: { escapeValue: false } }

// Canvas frame 57 (docs/plans/agent-connect-plan/canvas/57-memories-list.png), drawn at 2x: a 26 pt heading, one
// white card with a hairline between rows, each row the layers icon, the name in bold, the count line in grey under
// it, and the warning box under the count when over the limit. Changed from the frame (the lead could not tell a row
// opens): the whole row is the tap target and ends in a chevron, and "Delete memory" is a quieter grey link on its own
// line under the count, its own target, no longer red at the right.
const styles = StyleSheet.create({
  body: { padding: 16, gap: 16 },
  heading: { fontFamily: 'SourceSans3-Bold', fontSize: 26, lineHeight: 32, color: AGENT_COLORS.text },
  group: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D9D9DE',
    paddingHorizontal: 14,
  },
  row: { paddingVertical: 12, gap: 2 },
  open: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  chevron: { alignSelf: 'center' },
  rule: { borderTopWidth: 1, borderTopColor: '#E7E7E9' },
  main: { flex: 1, gap: 4 },
  name: { fontFamily: 'SourceSans3-Bold', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.text },
  small: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.muted },
  warn: {
    flexDirection: 'row',
    gap: 8,
    backgroundColor: '#FFF6E5',
    borderWidth: 1,
    borderColor: '#F2C66D',
    borderRadius: 10,
    padding: 10,
    marginTop: 4,
  },
  warnText: { flex: 1, fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.warnText },
  // Under the name, past the icon (22) and the gap (12); 32 tall with a 6 pt slop each way, a 44 pt target.
  deleteLink: { marginLeft: 34, minHeight: 32, justifyContent: 'center', alignSelf: 'flex-start' },
  delete: {
    fontFamily: 'SourceSans3-Regular',
    fontSize: 15,
    lineHeight: 20,
    color: AGENT_COLORS.muted,
    textDecorationLine: 'underline',
  },
})

/**
 * The owner's memories (§3.15 "Deleting a memory", step 7.16; canvas frame 57): "Your memories", then one row per
 * memory with its name, its count line (the same words as the agent details: the count and its last change, the count
 * alone, or "Couldn't count its items"), the warning over MEMORY_COUNT_WARNING, and "Delete". A view: "Delete" calls
 * `onDelete` with the memory's id; the list sits in Settings and in the agent details, and placing it is the wiring's.
 * A count that is not `complete` is shown as counted: the logic decides completeness. A memory with no name reads
 * "Unnamed memory" (§3.19), never its id. With `onOpen`, a tap anywhere on a row but "Delete memory" opens that memory:
 * the row is one button ("Opens this memory") ending in a chevron, and "Delete memory" is its own target under it.
 */
const MemoriesListView: React.FC<MemoriesListViewProps> = ({
  memories,
  failed = false,
  onTryAgain,
  counts,
  formatDate,
  onDelete,
  onOpen,
}) => {
  const { t } = useTranslation()

  const labelOf = (memory: ListedMemory) => memory.name ?? t('ConnectedAgents.UnnamedMemory')

  const countLine = (memory: ListedMemory) => {
    if (counts === undefined) return <ActivityIndicator size="small" style={{ alignSelf: 'flex-start' }} />
    const c = counts[memory.id]
    if (!c || !c.ok) return <ThemedText style={styles.small}>{t('ConnectedAgents.MemoryCountFailed')}</ThemedText>
    return (
      <>
        <ThemedText style={styles.small}>
          {c.lastChange
            ? t('ConnectedAgents.MemoryCount', { count: c.count, date: formatDate(c.lastChange) })
            : t('ConnectedAgents.MemoryCountNoDate', { count: c.count })}
        </ThemedText>
        {/* Over the limit as countNotice decides it (memories.ts), as the delete's preview does. */}
        {countNotice(c.count, undefined).overWarning ? (
          <View style={styles.warn} accessibilityRole="alert">
            <Icon name="alert-outline" size={20} color={AGENT_COLORS.warnText} accessibilityElementsHidden />
            <ThemedText style={styles.warnText}>
              {t('ConnectedAgents.MemoryCountWarning', {
                memory: labelOf(memory),
                limit: MEMORY_COUNT_WARNING,
                ...RAW,
              })}
            </ThemedText>
          </View>
        ) : null}
      </>
    )
  }

  return (
    <ScrollView contentContainerStyle={styles.body} testID={testIdWithKey('MemoriesList')}>
      <ThemedText style={styles.heading} accessibilityRole="header">
        {t('ConnectedAgents.MemoriesTitle')}
      </ThemedText>
      {failed ? (
        <MemoriesFailed onTryAgain={onTryAgain} />
      ) : memories === undefined ? (
        <ActivityIndicator size="small" style={{ alignSelf: 'flex-start' }} />
      ) : memories.length > 0 ? (
        <View style={styles.group}>
          {memories.map((memory, i) => (
            <View key={memory.id} style={[styles.row, i > 0 && styles.rule]} testID={testIdWithKey('MemoriesListRow')}>
              {onOpen ? (
                <TouchableOpacity
                  style={styles.open}
                  onPress={() => onOpen(memory.id)}
                  accessibilityRole="button"
                  accessibilityHint={t('ConnectedAgents.MemoryRowOpenHint')}
                  testID={testIdWithKey('MemoriesListOpen')}
                >
                  <Icon name="layers-outline" size={22} color={AGENT_COLORS.primary} accessibilityElementsHidden />
                  <View style={styles.main}>
                    <ThemedText style={styles.name}>{labelOf(memory)}</ThemedText>
                    {countLine(memory)}
                  </View>
                  <Icon
                    name="chevron-right"
                    size={24}
                    color={AGENT_COLORS.muted}
                    style={styles.chevron}
                    accessibilityElementsHidden
                  />
                </TouchableOpacity>
              ) : (
                <View style={styles.open}>
                  <Icon name="layers-outline" size={22} color={AGENT_COLORS.primary} accessibilityElementsHidden />
                  <View style={styles.main} accessible>
                    <ThemedText style={styles.name}>{labelOf(memory)}</ThemedText>
                    {countLine(memory)}
                  </View>
                </View>
              )}
              <TouchableOpacity
                onPress={() => onDelete(memory.id)}
                style={styles.deleteLink}
                testID={testIdWithKey('MemoriesListDelete')}
                accessibilityRole="button"
                accessibilityLabel={t('ConnectedAgents.Delete')}
                accessibilityHint={labelOf(memory)}
                hitSlop={{ top: 6, bottom: 6, left: 8, right: 8 }}
              >
                <ThemedText style={styles.delete}>{t('ConnectedAgents.Delete')}</ThemedText>
              </TouchableOpacity>
            </View>
          ))}
        </View>
      ) : null}
    </ScrollView>
  )
}

export default MemoriesListView
