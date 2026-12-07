/**
 * Room info's "Agents in this room" (step 7.13; canvas frame 37): the owner's agents in this room, each with
 * "Belongs to <owner>" (never its memories, which it does not use in a room: plan §6, D55), then "Add an agent", then
 * what an agent added here can reach.
 *
 * A view: it draws what it is given and calls back, and it is not reachable yet. The container that feeds it from
 * fb's `useRoomAgents(roomId)` and mounts it in RoomInfo, behind `isAgentRoomsEnabled()`, is a follow-up once that
 * hook merges (backlog 3, Section B, Part T1, built views-first on Keyring's interim of 11-28).
 *
 * @module rooms/components/AgentRoomSection
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../components/texts/ThemedText'
import { useTheme } from '../../../contexts/theme'
import { testIdWithKey } from '../../../utils/testable'
import { AgentAvatar, AgentTag } from '../../connected-agents/components/AgentMark'

import { addOffReason, addOnReason, type RoomRoleForAgents } from './agentAddRule'
import AgentsElsewhereLine, { agentsElsewhereOf, type AgentsElsewhere } from './AgentsElsewhereLine'

// The result of fb's `useRoomAgents(roomId)`, exactly as the seam gives it (backlog 3, Section B, "The result types,
// exactly"). Declared here, once; later tracks import it from this file.
export type RoomAgentsSetting = 'yes' | 'no' | 'notStated'
export type RoomAgentsTier = 'open' | 'attributed'
export interface RoomAgentInRoom {
  agentId: string
  name: string
  memoryNames: string[]
  /** The name of the persona the agent belongs to: the row's "Belongs to <owner>"; '' draws no owner line. */
  owner: string
  /** The persona's context its VTA access holds by being in the persona's rooms, by its name ("What it remembers"). */
  roomContext?: string
}
export interface RoomAgentAddable {
  agentId: string
  name: string
  memoryNames: string[]
  widens: { context: string } | null // null exactly when its record lists a room of this persona
}
export interface RoomAgents {
  offered: boolean // false: the section, the "+" sheet's agent row and the mentions are all absent
  setting: RoomAgentsSetting
  persona: string
  tier: RoomAgentsTier // meaningful only when offered
  inRoom: RoomAgentInRoom[]
  addable: RoomAgentAddable[]
  personaDid?: string
  elsewhere?: { personaNames: string[]; agents: number }
  canPost?: boolean
  role?: RoomRoleForAgents
}

/** What the section draws: Part T1's props, without the two callbacks. */
export interface AgentRoomSectionData {
  /** The owner's agents in this room (`inRoom`). */
  agents: RoomAgentInRoom[]
  /** The persona the owner acts as in this room, by its name. */
  persona: string
  /** Whether any agent can be added (`addable` is not empty): "Add an agent" is drawn only then. */
  canAdd: boolean
  setting: RoomAgentsSetting
  tier: RoomAgentsTier
  /** No agent of this persona here, but agents of others (283.7): drawn as one line with the way on. */
  elsewhere?: AgentsElsewhere
  /** The owner's role in the room: an admin or a curator may add where the community has not said (Alberto, 283.11). */
  role?: RoomRoleForAgents
}

export interface AgentRoomSectionProps extends AgentRoomSectionData {
  /** A row was pressed: the caller opens "What it remembers" on that agent. */
  onOpenAgent: (agentId: string) => void
  /** "Add an agent" was pressed (only ever while it is enabled): the caller starts the add flow. */
  onAdd: () => void
  /** "Connect an agent for <persona>", under the `elsewhere` line. */
  onConnectAgent?: () => void
}

/**
 * Whether the section shows, and what it draws, from `useRoomAgents`' result. Absent (`null`) when the room is not
 * offered, which is also the hook's answer with either switch off or in a private room, and when there is no agent in
 * the room and none to add: a person with no agent sees today's room info (Part T1, "Decided here"). A person whose
 * agents all belong to other personas gets the section with the line that says so (283.7).
 */
export const agentRoomSection = (room: RoomAgents): AgentRoomSectionData | null => {
  if (!room.offered) return null
  const elsewhere = agentsElsewhereOf(room)
  if (elsewhere)
    return {
      agents: [],
      persona: room.persona,
      canAdd: false,
      setting: room.setting,
      tier: room.tier,
      elsewhere,
      ...(room.role ? { role: room.role } : {}),
    }
  if (room.inRoom.length === 0 && room.addable.length === 0) return null
  return {
    agents: room.inRoom,
    persona: room.persona,
    canAdd: room.addable.length > 0,
    setting: room.setting,
    tier: room.tier,
    ...(room.role ? { role: room.role } : {}),
  }
}

// Names are drawn as text, not HTML: the app's i18next escapes values by default (as AgentsSection's owners are).
const RAW = { interpolation: { escapeValue: false } }

const AgentRoomSection: React.FC<AgentRoomSectionProps> = ({
  agents,
  persona,
  canAdd,
  setting,
  tier,
  onOpenAgent,
  onAdd,
  elsewhere,
  onConnectAgent,
  role,
}) => {
  const { t } = useTranslation()
  const { ColorPalette } = useTheme()

  // RoomInfo's own caption and row styles, so the section reads as one of its sections.
  const styles = StyleSheet.create({
    caption: {
      paddingHorizontal: 16,
      paddingTop: 18,
      paddingBottom: 6,
      fontSize: 13,
      fontWeight: '700',
      letterSpacing: 0.5,
      textTransform: 'uppercase',
      color: ColorPalette.grayscale.mediumGrey,
    },
    item: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      minHeight: 56,
      paddingHorizontal: 16,
      paddingVertical: 8,
      backgroundColor: ColorPalette.brand.secondaryBackground,
    },
    divider: {
      height: StyleSheet.hairlineWidth,
      marginLeft: 66,
      backgroundColor: ColorPalette.grayscale.lightGrey,
    },
    text: { flex: 1, minWidth: 0, gap: 2 },
    nameLine: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
    name: { fontSize: 17, fontWeight: '700' },
    sub: { fontSize: 14, color: ColorPalette.grayscale.mediumGrey },
    plus: { width: 36, alignItems: 'center' },
    label: { flex: 1, minWidth: 0, fontSize: 17 },
    off: { color: ColorPalette.grayscale.mediumGrey },
    why: {
      paddingHorizontal: 16,
      paddingBottom: 12,
      fontSize: 14,
      color: ColorPalette.grayscale.mediumGrey,
      backgroundColor: ColorPalette.brand.secondaryBackground,
    },
    note: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingVertical: 12 },
    noteText: { flex: 1, fontSize: 15, color: ColorPalette.grayscale.mediumGrey },
  })

  const addOff = addOffReason(tier, setting, role) !== undefined
  // The line under "Add an agent", with the row. In an attributed room it stands in for the every-room note, so it is
  // drawn there even when no agent is left to add (decided here: the brief draws it under the row, and an attributed
  // room with an agent already in it and none addable would otherwise say nothing about what applies).
  const why =
    canAdd || tier === 'attributed'
      ? (addOffReason(tier, setting, role) ?? addOnReason(tier, setting, role))
      : undefined

  return (
    <View testID={testIdWithKey('AgentRoomSection')}>
      <ThemedText style={styles.caption} accessibilityRole="header">
        {t('ConnectedAgents.AgentsInThisRoom')}
      </ThemedText>
      {agents.map((agent, i) => (
        <View key={agent.agentId}>
          {i > 0 ? <View style={styles.divider} /> : null}
          <Pressable
            style={styles.item}
            onPress={() => onOpenAgent(agent.agentId)}
            accessibilityRole="button"
            testID={testIdWithKey('AgentRoomRow')}
          >
            <AgentAvatar size={44} />
            <View style={styles.text}>
              <View style={styles.nameLine}>
                <ThemedText style={styles.name}>{agent.name}</ThemedText>
                <AgentTag />
              </View>
              {/* The owner, not the memories: the agent never uses its memories in a room (plan §6, D55). */}
              {agent.owner ? (
                <ThemedText style={styles.sub}>
                  {t('ConnectedAgents.BelongsTo', { owner: agent.owner, ...RAW })}
                </ThemedText>
              ) : null}
              {/* 283.14 (Alberto looked for "remove from this room"): an add is persona-wide (addToRoom.ts, ruling 1), so
                  there is no per-room remove to offer; the line says how it leaves, and why only that way. */}
              <ThemedText style={styles.sub}>
                {t('Rooms.AgentLeaveNotPerRoom', { name: agent.name, persona, ...RAW })}
              </ThemedText>
            </View>
            <Icon name="chevron-right" size={24} color={ColorPalette.grayscale.mediumGrey} />
          </Pressable>
        </View>
      ))}
      {canAdd ? (
        <>
          {agents.length > 0 ? <View style={styles.divider} /> : null}
          {/* Disabled, not refused afterwards: an attributed room, or a community that has not said yes, never
              reaches the add sheet. There is no "Add anyway" (PLAN:644). */}
          <Pressable
            style={styles.item}
            onPress={addOff ? undefined : onAdd}
            disabled={addOff}
            accessibilityRole="button"
            accessibilityState={{ disabled: addOff }}
            testID={testIdWithKey('AgentRoomAdd')}
          >
            <View style={styles.plus}>
              <Icon
                name="plus"
                size={28}
                color={addOff ? ColorPalette.grayscale.mediumGrey : ColorPalette.brand.primary}
              />
            </View>
            <ThemedText style={[styles.label, addOff ? styles.off : null]}>
              {t('ConnectedAgents.AddAnAgent')}
            </ThemedText>
          </Pressable>
        </>
      ) : null}
      {elsewhere ? (
        <View style={{ paddingHorizontal: 16 }}>
          <AgentsElsewhereLine elsewhere={elsewhere} onConnect={onConnectAgent} />
        </View>
      ) : null}
      {why ? (
        <ThemedText style={styles.why} testID={testIdWithKey('AgentRoomSetting')}>
          {t(why)}
        </ThemedText>
      ) : null}
      {/* In an attributed room no agent can read or answer, so the every-room note would not apply there: the line
          under "Add an agent" says what does (ruling 7). */}
      {tier === 'attributed' || elsewhere ? null : (
        <View style={styles.note} testID={testIdWithKey('AgentRoomNote')}>
          <Icon
            name="eye-outline"
            size={22}
            color={ColorPalette.grayscale.mediumGrey}
            accessibilityElementsHidden
            importantForAccessibility="no"
          />
          <ThemedText style={styles.noteText}>{t('ConnectedAgents.AgentsUseEveryRoom', { persona })}</ThemedText>
        </View>
      )}
    </View>
  )
}

/**
 * The section's place while `useRoomAgents` has no answer to draw: its header with one line, "Checking agents…" while
 * the first read runs, or "Couldn't check agents. Try again." when it could not be read (a press reads again). The line
 * is a row's height, so the section's first row takes its place without moving what is under it. Drawn only where the
 * section may show (room info with both switches on); an answer that says it does not apply then draws nothing.
 */
export const AgentRoomSectionWaiting: React.FC<{ failed: boolean; onRetry: () => void }> = ({ failed, onRetry }) => {
  const { t } = useTranslation()
  const { ColorPalette } = useTheme()
  // The section's own caption and row (above), so the line reads as the row that replaces it.
  const styles = StyleSheet.create({
    caption: {
      paddingHorizontal: 16,
      paddingTop: 18,
      paddingBottom: 6,
      fontSize: 13,
      fontWeight: '700',
      letterSpacing: 0.5,
      textTransform: 'uppercase',
      color: ColorPalette.grayscale.mediumGrey,
    },
    item: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 14,
      minHeight: 56,
      paddingHorizontal: 16,
      paddingVertical: 8,
      backgroundColor: ColorPalette.brand.secondaryBackground,
    },
    mark: { width: 36, alignItems: 'center' },
    label: { flex: 1, minWidth: 0, fontSize: 17, color: ColorPalette.grayscale.mediumGrey },
  })
  return (
    <View>
      <ThemedText style={styles.caption} accessibilityRole="header">
        {t('ConnectedAgents.AgentsInThisRoom')}
      </ThemedText>
      {failed ? (
        <Pressable
          style={styles.item}
          onPress={onRetry}
          accessibilityRole="button"
          accessibilityLabel={t('ConnectedAgents.AgentsCheckFailed')}
          testID={testIdWithKey('AgentRoomLoadFailed')}
        >
          <View style={styles.mark}>
            <Icon name="refresh" size={24} color={ColorPalette.brand.primary} />
          </View>
          <ThemedText style={styles.label}>{t('ConnectedAgents.AgentsCheckFailed')}</ThemedText>
        </Pressable>
      ) : (
        <View
          style={styles.item}
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel={t('ConnectedAgents.AgentsChecking')}
          accessibilityState={{ busy: true }}
          testID={testIdWithKey('AgentRoomLoading')}
        >
          <View style={styles.mark}>
            <ActivityIndicator size="small" color={ColorPalette.brand.primary} />
          </View>
          <ThemedText style={styles.label}>{t('ConnectedAgents.AgentsChecking')}</ThemedText>
        </View>
      )}
    </View>
  )
}

export default AgentRoomSection
