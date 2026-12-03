/**
 * Why no agent can be added to this room when the owner has agents (283.7): each one belongs to another persona, and an
 * agent is added only to rooms its own persona writes in (ruling 4, unchanged). A room's persona is the one its
 * community was joined with, so there is no switching it here; the way on is an agent for this room's persona.
 *
 * Drawn in the composer's "+" sheet and in room info's agents section. Words by eb (2026-12-02).
 *
 * @module rooms/components/AgentsElsewhereLine
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { AGENT_COLORS } from '../../connected-agents/components/agentStyle'

/** The owner's agents of other personas, as `useRoomAgents` gives them, and this room's persona by its name. */
export interface AgentsElsewhere {
  /** Each other persona's name, once; '' for one with no name. */
  personaNames: string[]
  /** How many agents. */
  agents: number
  /** The persona the owner writes as here. */
  current: string
  /**
   * Whether an agent connected for this persona could be added here at all: an open room, a community that said yes,
   * and a member who can post. Otherwise the line is drawn alone, with no "Connect an agent for <persona>" (#1437's
   * review: a way on that leads to an add that is off is no way on).
   */
  canConnect: boolean
}

// Names are drawn as text, not HTML.
const RAW = { interpolation: { escapeValue: false } }

/** The line's key and values: one named persona, or "other names" for several (or one with no name). */
export const elsewhereWords = (e: AgentsElsewhere): { key: string; values: Record<string, unknown> } =>
  e.personaNames.length === 1 && e.personaNames[0] !== ''
    ? {
        key: 'Rooms.AgentsBelongToElsewhere',
        values: { count: e.agents, persona: e.personaNames[0], current: e.current, ...RAW },
      }
    : { key: 'Rooms.AgentsBelongToOthersElsewhere', values: { current: e.current, ...RAW } }

const styles = StyleSheet.create({
  box: { gap: 4, paddingVertical: 10 },
  line: { fontSize: 15, lineHeight: 20, color: AGENT_COLORS.muted },
  action: { minHeight: 44, justifyContent: 'center' },
  actionText: { fontSize: 17, fontWeight: '700', color: AGENT_COLORS.primary },
})

const AgentsElsewhereLine: React.FC<{ elsewhere: AgentsElsewhere; onConnect?: () => void }> = ({
  elsewhere,
  onConnect,
}) => {
  const { t } = useTranslation()
  const words = elsewhereWords(elsewhere)
  return (
    <View style={styles.box} testID={testIdWithKey('AgentsElsewhere')}>
      <ThemedText style={styles.line}>{t(words.key, words.values) as string}</ThemedText>
      {onConnect && elsewhere.canConnect ? (
        <Pressable
          style={styles.action}
          onPress={onConnect}
          accessibilityRole="button"
          testID={testIdWithKey('AgentsElsewhereConnect')}
        >
          <ThemedText style={styles.actionText}>
            {t('Rooms.ConnectAgentFor', { current: elsewhere.current, ...RAW }) as string}
          </ThemedText>
        </Pressable>
      ) : null}
    </View>
  )
}

export default AgentsElsewhereLine

/**
 * The line's data from `useRoomAgents`' answer, or undefined: only when the room is offered, the owner has no agent of
 * this room's persona here (none in the room, none addable) but has agents of others, and this persona has a name.
 */
export const agentsElsewhereOf = (room: {
  offered: boolean
  persona: string
  tier: 'open' | 'attributed'
  setting: 'yes' | 'no' | 'notStated'
  /** An admin or a curator of the room may add where the community has not said (Alberto, 283.11). */
  role?: 'admin' | 'curator'
  canPost?: boolean
  inRoom: unknown[]
  addable: unknown[]
  elsewhere?: { personaNames: string[]; agents: number }
}): AgentsElsewhere | undefined =>
  room.offered && room.inRoom.length === 0 && room.addable.length === 0 && room.elsewhere && room.persona !== ''
    ? {
        ...room.elsewhere,
        current: room.persona,
        canConnect:
          room.tier === 'open' &&
          (room.setting === 'yes' || (room.setting === 'notStated' && room.role !== undefined)) &&
          room.canPost === true,
      }
    : undefined
