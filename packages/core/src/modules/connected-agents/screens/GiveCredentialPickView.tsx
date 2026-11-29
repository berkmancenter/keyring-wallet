/**
 * Giving a credential to an agent, the way in and the first choice (§3.15 "The flow (step 7.23)", §6 "Give a
 * credential" and Alberto's wording of 2026-11-25; canvas frames 41 and 42; the 7.23 brief, U23-a):
 *
 * - `GiveToAgentRow`, frame 41: "Give to an agent" on a credential's details, drawn only where the seam's
 *   `useGivableCredential(credentialId)` says `givable`. Under ruling 1's interim (a) only a credential the VTA's vault
 *   holds and can present is givable, and on vta 0.87.2 (K23-0) only one whose subject is a `did:key`: a persona
 *   subject is refused (VTI-45). Every community card has a persona subject, so **today no community card is
 *   givable** and the row is never drawn. It sits on the community card screens (`CommunityPassDetails`,
 *   `CommunityCardDetails`), not on the wallet's Credential Details that frame 41 draws, because those are the cards
 *   the vault holds; it stays absent there until VTI-45 is fixed upstream or ruling 1's option (b) is built, and
 *   frame 41's placement waits on ruling 1.
 * - `GiveCredentialPickView`, frame 42: "Give "<credential>" to an agent", the section "Agent" with one row per agent
 *   `useGiveTargets()` offers, then "Keep it in" with the chosen agent's memories and "<agent> can use only the
 *   memories you gave it.", and "Next". An agent with no memory is drawn and cannot be picked, with "<agent> has no
 *   memory yet. Add one in its details first."
 *
 * Views only: the hooks are the core lane's (K23-e) and come later; these take the seam's result types (declared here
 * as the brief gives them) and are tested with fakes, as backlog 3's T parts were. Each draws nothing unless
 * `isAgentRoomsEnabled()` (ruling 9's interim: the P1 switch).
 *
 * Decided here: a list with exactly one choice that can be picked starts with it chosen; with more, nothing is chosen
 * until the owner picks (the frame's ticks are a sample). Reason: the owner says where a credential goes. For the same
 * reason an agent named by "Add a credential" that cannot be picked leaves nothing chosen, never another agent.
 *
 * @module connected-agents/screens/GiveCredentialPickView
 */
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import Button, { ButtonType } from '../../../components/buttons/Button'
import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { isAgentRoomsEnabled } from '../agentRoomsFlag'
import { AGENT_COLORS, AGENT_ICON } from '../components/agentStyle'

/**
 * `useGivableCredential(credentialId)` (the 7.23 brief, "The seam"). `subject`: the credential's subject is not a
 * `did:key` (ruling 1's interim, narrowed by K23-0: VTI-45), so the vault cannot present it.
 */
export type GivableCredential = { givable: boolean; reason?: 'notInVault' | 'format' | 'notPresentable' | 'subject' }

/** One agent of `useGiveTargets().agents`: an `active` agent; `pickable` is false when it has no memory. */
export type GiveTarget = { id: string; name: string; memories: { id: string; name: string }[]; pickable: boolean }

/**
 * Names are drawn as text, not HTML: the app's i18next escapes values by default, which would show "Noor's" as
 * "Noor&#39;s" (as AgentIdentityBody and the rooms screens do).
 */
export const RAW = { interpolation: { escapeValue: false } }

/** The one choice when there is exactly one that can be picked; otherwise none (see the module's "Decided here"). */
export const onlyChoice = <T extends { id: string }>(items: T[], pickable: (item: T) => boolean = () => true) => {
  const open = items.filter(pickable)
  return open.length === 1 ? open[0].id : undefined
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { padding: 16, gap: 10, paddingBottom: 24 },
  title: { fontFamily: 'SourceSans3-Bold', fontSize: 26, lineHeight: 32, color: AGENT_COLORS.text },
  section: {
    fontFamily: 'SourceSans3-Bold',
    fontSize: 15,
    letterSpacing: 1,
    textTransform: 'uppercase',
    color: AGENT_COLORS.muted,
    marginTop: 8,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D9D9DE',
    paddingHorizontal: 14,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 56, paddingVertical: 10 },
  rule: { borderTopWidth: 1, borderTopColor: '#E7E7E9' },
  rowText: { flex: 1, gap: 2 },
  name: { fontFamily: 'SourceSans3-Regular', fontSize: 18, color: AGENT_COLORS.text },
  off: { color: AGENT_COLORS.disabled },
  sub: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.muted },
  helper: { fontFamily: 'SourceSans3-Regular', fontSize: 16, lineHeight: 22, color: AGENT_COLORS.muted },
  footer: { padding: 16, borderTopWidth: 1, borderTopColor: '#E7E7E9' },
  entry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 56,
    paddingHorizontal: 14,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D9D9DE',
  },
  entryText: { flex: 1, fontFamily: 'SourceSans3-Bold', fontSize: 18, color: AGENT_COLORS.primary },
})

/** A radio row: the circle, the name and an optional second line; off rows are drawn and do nothing. */
export const RadioRow: React.FC<{
  label: string
  sub?: string
  selected: boolean
  disabled?: boolean
  first: boolean
  onPress: () => void
  testID: string
}> = ({ label, sub, selected, disabled = false, first, onPress, testID }) => (
  <Pressable
    style={[styles.row, first ? null : styles.rule]}
    onPress={disabled ? undefined : onPress}
    disabled={disabled}
    accessibilityRole="radio"
    accessibilityLabel={sub ? `${label}. ${sub}` : label}
    accessibilityState={{ checked: selected, disabled }}
    testID={testID}
  >
    <Icon
      name={selected ? 'radiobox-marked' : 'radiobox-blank'}
      size={26}
      color={disabled ? AGENT_COLORS.disabled : selected ? AGENT_COLORS.primary : AGENT_COLORS.muted}
      accessibilityElementsHidden
    />
    <View style={styles.rowText}>
      <ThemedText style={[styles.name, disabled ? styles.off : null]}>{label}</ThemedText>
      {sub ? <ThemedText style={styles.sub}>{sub}</ThemedText> : null}
    </View>
  </Pressable>
)

export interface GiveToAgentRowProps {
  /** `useGivableCredential(credentialId)` for the credential the details show. */
  givable: GivableCredential
  /** Opens `GiveCredentialPickView` for that credential. */
  onPress: () => void
}

/** Frame 41's row, "Give to an agent", for a credential's details. Nothing unless the switch is on and it is givable. */
export const GiveToAgentRow: React.FC<GiveToAgentRowProps> = ({ givable, onPress }) => {
  const { t } = useTranslation()
  if (!isAgentRoomsEnabled() || !givable.givable) return null
  return (
    <Pressable
      style={styles.entry}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={t('ConnectedAgents.GiveToAnAgent')}
      testID={testIdWithKey('GiveToAnAgent')}
    >
      <Icon name={AGENT_ICON} size={24} color={AGENT_COLORS.primary} accessibilityElementsHidden />
      <ThemedText style={styles.entryText}>{t('ConnectedAgents.GiveToAnAgent')}</ThemedText>
      <Icon name="chevron-right" size={24} color="#8E8E93" accessibilityElementsHidden />
    </Pressable>
  )
}

export interface GiveCredentialPickViewProps {
  /** The credential's display name. */
  credentialName: string
  /** `useGiveTargets().agents`. */
  agents: GiveTarget[]
  /** Already chosen: frame 43's "Add a credential" comes here with its agent picked. */
  agentId?: string
  onNext: (choice: { agentId: string; memoryId: string }) => void
}

/** Frame 42: the agent, then the memory it is kept in. */
const GiveCredentialPickView: React.FC<GiveCredentialPickViewProps> = ({ credentialName, agents, agentId, onNext }) => {
  const { t } = useTranslation()
  // Only the owner's own picks are state; the defaults are worked out on each draw, so a list that arrives after the
  // first draw (the hook still reading) still gets them. An agent named by "Add a credential" is the only default it
  // may have: when it cannot be picked, nothing is chosen for the owner in its place.
  const [picked, setPicked] = useState<string>()
  const [pickedMemory, setPickedMemory] = useState<{ agentId: string; memoryId: string }>()
  if (!isAgentRoomsEnabled()) return null

  const chosen = picked ?? (agentId !== undefined ? agentId : onlyChoice(agents, (a) => a.pickable))
  const agent = agents.find((a) => a.id === chosen && a.pickable)
  const memoryId = !agent
    ? undefined
    : pickedMemory?.agentId === agent.id && agent.memories.some((m) => m.id === pickedMemory.memoryId)
      ? pickedMemory.memoryId
      : onlyChoice(agent.memories)

  return (
    <View style={styles.screen} testID={testIdWithKey('GiveCredentialPick')}>
      <ScrollView contentContainerStyle={styles.body}>
        <ThemedText style={styles.title} accessibilityRole="header">
          {t('ConnectedAgents.GivePickTitle', { credential: credentialName, ...RAW })}
        </ThemedText>
        <ThemedText style={styles.section} accessibilityRole="header">
          {t('ConnectedAgents.GivePickAgent')}
        </ThemedText>
        <View style={styles.card} accessibilityRole="radiogroup">
          {agents.map((a, i) => (
            <RadioRow
              key={a.id}
              label={a.name}
              sub={a.pickable ? undefined : t('ConnectedAgents.AgentHasNoMemory', { agent: a.name, ...RAW })}
              selected={a.pickable && a.id === chosen}
              disabled={!a.pickable}
              first={i === 0}
              onPress={() => setPicked(a.id)}
              testID={testIdWithKey('GivePickAgentRow')}
            />
          ))}
        </View>
        {agent ? (
          <>
            <ThemedText style={styles.section} accessibilityRole="header">
              {t('ConnectedAgents.KeepItIn')}
            </ThemedText>
            <View style={styles.card} accessibilityRole="radiogroup">
              {agent.memories.map((m, i) => (
                <RadioRow
                  key={m.id}
                  label={m.name}
                  selected={m.id === memoryId}
                  first={i === 0}
                  onPress={() => setPickedMemory({ agentId: agent.id, memoryId: m.id })}
                  testID={testIdWithKey('GivePickMemoryRow')}
                />
              ))}
            </View>
            <ThemedText style={styles.helper}>
              {t('ConnectedAgents.CanUseOnlyMemories', { agent: agent.name, ...RAW })}
            </ThemedText>
          </>
        ) : null}
      </ScrollView>
      <View style={styles.footer}>
        <Button
          title={t('Global.Next')}
          buttonType={ButtonType.Primary}
          disabled={!agent || !memoryId}
          onPress={() => agent && memoryId && onNext({ agentId: agent.id, memoryId })}
          testID={testIdWithKey('GivePickNext')}
          accessibilityLabel={t('Global.Next')}
        />
      </View>
    </View>
  )
}

export default GiveCredentialPickView
