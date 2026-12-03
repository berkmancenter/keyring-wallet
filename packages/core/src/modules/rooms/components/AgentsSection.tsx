/**
 * The members tab's "Agents" section (§3.6, §6; step 7.14; canvas frame 38; backlog 3 Section B, part T4): the
 * owner's own agents in this room, then other members' agents with a verified delegation (§3.16), each with its owner
 * and handle, opening the identity sheet. A view: the rows are `useMemberListAgents(roomId)`'s, and the names arrive
 * as the words to draw.
 *
 * It is drawn by RoomMembersTab above the people, only when `isAgentRoomsEnabled()` and a list isn't empty, and never
 * depends on the community's listing: it needs no network call, so it shows where that listing is unavailable or
 * failed (PLAN:625). No agent is ever added to the community's list (PLAN:628). That wiring is a follow-up once fb's
 * logic part merges.
 *
 * @module rooms/components/AgentsSection
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { AgentAvatar, AgentTag } from '../../connected-agents/components/AgentMark'
import { AGENT_COLORS } from '../../connected-agents/components/agentStyle'

/** A row of `useMemberListAgents(roomId)` (backlog 3 Section B, "The result types, exactly"). */
export interface AgentRow {
  did: string
  name: string
  handle: string
  owner: string
  /** Set for an own agent: its `AgentConnection` id. */
  agentId?: string
}

export interface AgentsSectionProps {
  /** The owner's own agents whose record lists this room. */
  own: AgentRow[]
  /** Other members' agents, only with a verified delegation (§3.16); empty until a room's profile lists `delegation`. */
  others: AgentRow[]
  /** Opens the identity sheet for the agent (RoomMembersTab's `onOpenIdentity`). */
  onOpen: (did: string) => void
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  heading: {
    fontFamily: 'SourceSans3-Bold',
    fontSize: 15,
    letterSpacing: 1,
    textTransform: 'uppercase',
    color: AGENT_COLORS.muted,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D9D9DE',
    paddingHorizontal: 14,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 56, paddingVertical: 12 },
  rule: { borderTopWidth: 1, borderTopColor: '#E7E7E9' },
  text: { flex: 1, gap: 2 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  name: { fontFamily: 'SourceSans3-Bold', fontSize: 19, lineHeight: 25, color: AGENT_COLORS.text },
  line: { fontFamily: 'SourceSans3-Regular', fontSize: 16, lineHeight: 22, color: AGENT_COLORS.text },
  handle: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.muted },
  caption: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.muted },
})

// Names are drawn as text, not HTML: the app's i18next escapes values by default (as RoomMembersTab's names do).
const RAW = { interpolation: { escapeValue: false } }

const byName = (a: AgentRow, b: AgentRow) => a.name.localeCompare(b.name)

/** The rows in their order: own agents first, then the others, each group sorted by name. */
export const agentsInOrder = (own: AgentRow[], others: AgentRow[]): AgentRow[] => [
  ...[...own].sort(byName),
  ...[...others].sort(byName),
]

export const AgentsSection: React.FC<AgentsSectionProps> = ({ own, others, onOpen }) => {
  const { t } = useTranslation()
  const rows = agentsInOrder(own, others)
  return (
    <View style={styles.section} testID={testIdWithKey('AgentsSection')}>
      <ThemedText style={styles.heading} accessibilityRole="header">
        {t('ConnectedAgents.AgentsSection')}
      </ThemedText>
      <View style={styles.card}>
        {rows.map((row, i) => (
          <Pressable
            key={row.did}
            style={[styles.row, i > 0 ? styles.rule : undefined]}
            onPress={() => onOpen(row.did)}
            accessibilityRole="button"
            // With no owner's name (one the phone cannot name, never shown by its label), no "Belongs to" at all.
            accessibilityLabel={[
              row.name,
              t('Rooms.AgentBadge'),
              ...(row.owner ? [t('ConnectedAgents.BelongsTo', { owner: row.owner, ...RAW })] : []),
              `@${row.handle}`,
            ].join(', ')}
            testID={testIdWithKey('AgentsSectionRow')}
          >
            <AgentAvatar size={44} />
            <View style={styles.text}>
              <View style={styles.nameRow}>
                <ThemedText style={styles.name}>{row.name}</ThemedText>
                <AgentTag />
              </View>
              {row.owner ? (
                <ThemedText style={styles.line}>
                  {t('ConnectedAgents.BelongsTo', { owner: row.owner, ...RAW })}
                </ThemedText>
              ) : null}
              <ThemedText style={styles.handle}>{`@${row.handle}`}</ThemedText>
            </View>
            <Icon name="chevron-right" size={22} color="#8E8E93" accessibilityElementsHidden />
          </Pressable>
        ))}
      </View>
      <ThemedText style={styles.caption} testID={testIdWithKey('AgentsSectionCaption')}>
        {others.length > 0
          ? t('ConnectedAgents.AgentsSectionCaptionOthers')
          : t('ConnectedAgents.AgentsSectionCaption')}
      </ThemedText>
    </View>
  )
}

export default AgentsSection
