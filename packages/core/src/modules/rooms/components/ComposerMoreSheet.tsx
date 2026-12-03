/**
 * The composer's "+" sheet (steps 7.13 and 7.14, D28; canvas frames 32 and 33; the plan's name for it, PLAN:991):
 * "Add a file", which is what the "+" does today, and "Add my agent", which starts the add of §3.6.
 *
 * A view: it draws what it is given and calls back. RoomComposer opens it from the "+" only when it is given a
 * `moreSheet`, which Room passes, from fb's `useRoomAgents(roomId)`, once that hook merges and only with
 * `isAgentRoomsEnabled()` (backlog 3, Section B, Part T2, built views-first). With no `moreSheet` the "+" picks a file
 * at once, as on the tip.
 *
 * @module rooms/components/ComposerMoreSheet
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { AGENT_COLORS, AGENT_ICON } from '../../connected-agents/components/agentStyle'

import { addOffReason, addOnReason, type RoomRoleForAgents } from './agentAddRule'
import type { RoomAgentsSetting, RoomAgentsTier } from './AgentRoomSection'
import AgentsElsewhereLine, { type AgentsElsewhere } from './AgentsElsewhereLine'

/** What the sheet draws: what RoomComposer's `moreSheet` carries, from `useRoomAgents`' result. */
export interface ComposerMoreSheetData {
  /** "Add my agent" is drawn only when an agent can be added (`addable` is not empty): absent when all are in. */
  showAddAgent: boolean
  setting: RoomAgentsSetting
  tier: RoomAgentsTier
  /** The owner's role in the room: an admin or a curator may add where the community has not said (283.11). */
  role?: RoomRoleForAgents
  /** No agent of this room's persona, but agents of others (283.7): why none can be added, and the way on. */
  elsewhere?: AgentsElsewhere
  /** "Connect an agent for <persona>", under the `elsewhere` line. */
  onConnectAgent?: () => void
}

export interface ComposerMoreSheetProps extends ComposerMoreSheetData {
  /** "Add a file": the composer closes the sheet and picks a file, as its "+" does on the tip. */
  onAddFile: () => void
  /** "Add my agent" (only ever while it is enabled): the caller starts the one add flow (D28). */
  onAddAgent: () => void
  /** The sheet is dismissed (the screen reader's escape gesture here; the backdrop is the caller's). */
  onClose: () => void
}

/**
 * Why "Add my agent" is off, if it is: the tier first (ruling 7: agents work in open rooms only, so the add is off in
 * an attributed room whatever the community says), then the community's setting (§3.8: "no" and not stated both turn
 * it off, PLAN:644). The same order as room info's "Add an agent".
 */
export const addAgentOffReason = (
  tier: RoomAgentsTier,
  setting: RoomAgentsSetting,
  role?: RoomRoleForAgents
): string | undefined => addOffReason(tier, setting, role)

// Canvas frames 32 and 33, drawn at 2x: 16 pt sides, a 24 pt glyph or the 28 pt robot circle, the label in 17 pt,
// rows divided by a hairline; a disabled row is grey, with its reason under the label.
const styles = StyleSheet.create({
  sheet: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 56, paddingVertical: 10 },
  rule: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#E7E7E9' },
  glyph: { width: 28, alignItems: 'center' },
  robot: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: AGENT_COLORS.avatar,
  },
  robotOff: { backgroundColor: AGENT_COLORS.quietBg },
  words: { flex: 1, minWidth: 0, gap: 2 },
  label: { fontSize: 17, color: AGENT_COLORS.text },
  off: { color: AGENT_COLORS.muted },
  why: { fontSize: 14, color: AGENT_COLORS.muted },
})

const ComposerMoreSheet: React.FC<ComposerMoreSheetProps> = ({
  showAddAgent,
  setting,
  tier,
  onAddFile,
  onAddAgent,
  onClose,
  elsewhere,
  onConnectAgent,
  role,
}) => {
  const { t } = useTranslation()
  const why = addAgentOffReason(tier, setting, role)
  // The admin's or curator's line under an enabled row, where the community has not said (283.11).
  const may = addOnReason(tier, setting, role)
  const off = why !== undefined
  return (
    <View
      style={styles.sheet}
      testID={testIdWithKey('ComposerMoreSheet')}
      accessibilityViewIsModal
      onAccessibilityEscape={onClose}
    >
      <Pressable
        style={styles.row}
        onPress={onAddFile}
        accessibilityRole="button"
        testID={testIdWithKey('ComposerMoreAddFile')}
      >
        <View style={styles.glyph} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Icon name="paperclip" size={24} color={AGENT_COLORS.primary} />
        </View>
        <ThemedText style={styles.label}>{t('ConnectedAgents.AddAFile')}</ThemedText>
      </Pressable>
      {showAddAgent ? (
        // Disabled, not refused afterwards: an attributed room, or a community that has not said yes, never reaches
        // the add sheet, and there is no "Add anyway" (PLAN:644, ruling 7).
        <Pressable
          style={[styles.row, styles.rule]}
          onPress={off ? undefined : onAddAgent}
          disabled={off}
          accessibilityRole="button"
          accessibilityState={{ disabled: off }}
          testID={testIdWithKey('ComposerMoreAddAgent')}
        >
          <View
            style={[styles.robot, off ? styles.robotOff : null]}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <Icon name={AGENT_ICON} size={17} color={off ? AGENT_COLORS.muted : AGENT_COLORS.primary} />
          </View>
          <View style={styles.words}>
            <ThemedText style={[styles.label, off ? styles.off : null]}>{t('ConnectedAgents.AddMyAgent')}</ThemedText>
            {why || may ? (
              <ThemedText style={styles.why} testID={testIdWithKey('ComposerMoreSetting')}>
                {t((why ?? may) as string)}
              </ThemedText>
            ) : null}
          </View>
        </Pressable>
      ) : null}
      {elsewhere && !showAddAgent ? (
        <View style={styles.rule}>
          <AgentsElsewhereLine elsewhere={elsewhere} onConnect={onConnectAgent} />
        </View>
      ) : null}
    </View>
  )
}

export default ComposerMoreSheet
