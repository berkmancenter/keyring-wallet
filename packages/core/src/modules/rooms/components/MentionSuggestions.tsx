/**
 * The mention insert (step 7.14; canvas frame 31 draws its result): while the word being typed in a room's composer
 * starts with "@", the owner's agents in the room whose name or handle holds the typed text, each with its name, the
 * "AI agent" mark and its handle. Picking one puts the whole handle in the field, `@notes-helper-7f3k ` with a space,
 * never the bare name (PLAN:1371).
 *
 * The composer only inserts text. fb builds `mentions` from the whole handles in the body, where the room's profile
 * lists it, so what is sent is the field's text unchanged (backlog 3, Section B, "The seam with fb", T2). A handle
 * typed out in full is plain text, as today.
 *
 * A view: RoomComposer draws it when it is given `mentionables`, which Room passes, from fb's
 * `useRoomMentionables(roomId)`, once that hook merges and only with `isAgentRoomsEnabled()`.
 *
 * @module rooms/components/MentionSuggestions
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { AgentTag } from '../../connected-agents/components/AgentMark'
import { AGENT_COLORS } from '../../connected-agents/components/agentStyle'

// The result of fb's `useRoomMentionables(roomId)`, one entry per own agent in this room, exactly as the seam gives it
// (backlog 3, Section B, "The result types, exactly"). Declared here, once; later tracks import it from this file.
export interface RoomMentionable {
  agentId: string
  name: string
  handle: string
}

/**
 * What a row draws (RoomComposer's `mentionables`): an agent, by its name and handle, inserted as `@handle`; or a
 * person (283.14, Alberto: "Agents and people"), by the name this phone knows them by and no handle, inserted as
 * `@<name>`. A person's mention is plain text: it notifies no one, and nothing about it goes in `mentions`.
 */
export type MentionItem = Pick<RoomMentionable, 'name'> & { handle?: string }

export interface MentionSuggestionsProps {
  /** The owner's agents in this room. */
  items: MentionItem[]
  /** The text typed after the "@", which filters the rows; empty right after the "@", which lists them all. */
  query: string
  /** A row was picked: the composer replaces the "@query" with the whole handle and a space. */
  onPick: (handle: string) => void
}

// An "@" at the start of a word, and what follows it up to the end of the text: the word being typed.
const TYPING_MENTION = /(^|\s)@([^\s@]*)$/

/**
 * The text typed after an "@" that starts the last word of `text`, or undefined when the last word is not a mention
 * being typed (no "@", an "@" inside a word such as an e-mail address, or a space typed after it).
 *
 * Decided here: the word being typed is the one at the end of the field. The plan gives no insert gesture (Part T2),
 * and the end is where typing is in all but an edit in the middle of the text, where a handle is typed as plain text.
 */
export const mentionQuery = (text: string): string | undefined => TYPING_MENTION.exec(text)?.[2]

/** `text` with the mention being typed at its end replaced by the whole handle and a space (PLAN:1371). */
export const insertMention = (text: string, handle: string): string =>
  text.replace(TYPING_MENTION, (_, before: string) => `${before}@${handle} `)

/** The rows the typed text keeps: those whose name or handle holds it, in any case. */
export const matchingMentions = (items: MentionItem[], query: string): MentionItem[] => {
  const typed = query.toLowerCase()
  return items.filter(
    (item) => (item.handle?.toLowerCase().includes(typed) ?? false) || item.name.toLowerCase().includes(typed)
  )
}

const styles = StyleSheet.create({
  list: {
    marginHorizontal: 10,
    marginTop: 6,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E7E7E9',
    backgroundColor: '#FFFFFF',
    overflow: 'hidden',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 12, paddingVertical: 6 },
  rule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#E7E7E9' },
  name: { flexShrink: 1, fontSize: 16, fontWeight: '700', color: AGENT_COLORS.text },
  handle: { flexShrink: 1, fontSize: 14, color: AGENT_COLORS.muted },
  personName: { flexShrink: 1, fontSize: 16, fontWeight: '700', color: AGENT_COLORS.text },
})

/** Nothing when no row matches: the "@" is then plain text, as today. */
const MentionSuggestions: React.FC<MentionSuggestionsProps> = ({ items, query, onPick }) => {
  const { t } = useTranslation()
  const rows = matchingMentions(items, query)
  if (rows.length === 0) return null
  const badge = t('Rooms.AgentBadge')
  return (
    // Not a live region: its rows change with every key typed, and a screen reader would read them out each time.
    <View style={styles.list} testID={testIdWithKey('MentionSuggestions')}>
      {rows.map((item, i) => (
        <Pressable
          key={item.handle ?? `person:${item.name}`}
          style={[styles.row, i > 0 ? styles.rule : null]}
          onPress={() => onPick(item.handle ?? item.name)}
          accessibilityRole="button"
          accessibilityLabel={item.handle ? `${item.name}, ${badge}, @${item.handle}` : item.name}
          testID={testIdWithKey('MentionSuggestionRow')}
        >
          <ThemedText style={item.handle ? styles.name : styles.personName} numberOfLines={1}>
            {item.name}
          </ThemedText>
          {item.handle ? (
            <>
              <AgentTag />
              <ThemedText style={styles.handle} numberOfLines={1}>{`@${item.handle}`}</ThemedText>
            </>
          ) : null}
        </Pressable>
      ))}
    </View>
  )
}

export default MentionSuggestions
