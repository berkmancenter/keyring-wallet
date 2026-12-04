import { HeaderHeightContext } from '@react-navigation/elements'
import React, { useContext, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, ScrollView, StyleSheet, TextInput, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import Button, { ButtonType } from '../../../components/buttons/Button'
import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { useMeasuredKeyboardOffset } from '../../trust-tasks/screens/keyboardOffset'
import ActingAsRow, { ActingAsPersona } from '../components/ActingAsRow'
import { AGENT_COLORS } from '../components/agentStyle'
import MemoryPicker, { CreateMemoryResult, PickerMemory } from '../components/MemoryPicker'
import { AGENT_PURPOSES, AgentPurpose } from '../pairing'

import AgentPrerequisiteView from './AgentPrerequisiteView'
import ConnectFailureView from './ConnectFailureView'

/** The agent's name: 1 to 64 characters (the pairing machine's `choiceProblem` checks it again). */
export const AGENT_NAME_MAX = 64

/** The connect guard, run before the picker shows (§1.5, §2.6, §3.15). */
export type ConnectGuard =
  | 'checking'
  | 'ok'
  | 'notAdministrator'
  | 'vtaTooOld'
  | 'unreachable'
  | 'noPersona'
  | 'personasUnread'

/**
 * What the name step hands on. The logic fills the persona and the empty context (seam, point 4); with more than one
 * persona the person picks it here ("Acting as", finding 18), and it comes as `ownerPersonaDid`. It is defined whenever
 * the form asked and undefined only when it never did; the logic fills the only persona only when it is undefined.
 */
export type ConnectFormChoice = {
  name: string
  memoryContexts: string[]
  purposes: AgentPurpose[]
  ownerPersonaDid?: string
}

const NO_PERSONAS: ActingAsPersona[] = []
const NO_MEMORIES: PickerMemory[] = []

const PURPOSE_KEY: Record<AgentPurpose, string> = {
  personalisation: 'ConnectedAgents.PurposePersonalisation',
  taskExecution: 'ConnectedAgents.PurposeTaskExecution',
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { padding: 16, gap: 10, paddingBottom: 28 },
  section: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: AGENT_COLORS.text, marginTop: 8 },
  input: {
    borderWidth: 1.5,
    borderColor: '#8E8E93',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontFamily: 'SourceSans3-Regular',
    fontSize: 17,
    color: AGENT_COLORS.text,
    backgroundColor: '#FFFFFF',
  },
  helper: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.muted },
  box: { backgroundColor: '#FFFFFF', borderRadius: 12, borderWidth: 1, borderColor: '#D9D9DE', paddingHorizontal: 14 },
  purpose: { flexDirection: 'row', gap: 12, alignItems: 'center', minHeight: 46, paddingVertical: 8 },
  rule: { borderTopWidth: 1, borderTopColor: '#E7E7E9' },
  purposeText: { flex: 1, fontFamily: 'SourceSans3-Regular', fontSize: 17, color: AGENT_COLORS.text },
  iconLine: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', marginTop: 8 },
  hours: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: AGENT_COLORS.text },
  center: { padding: 32, alignItems: 'center' },
  bar: { padding: 16, borderTopWidth: 1, borderTopColor: '#E7E7E9' },
})

export interface ConnectAgentFormProps {
  guard: ConnectGuard
  /** The owner's memories; undefined until they are listed. */
  memories?: PickerMemory[]
  /** They could not be listed: "Continue" does not wait for them, and the agent has no memory until one is added. */
  memoriesFailed?: boolean
  /** Lists them again. */
  onReadMemories?: () => void
  /**
   * The owner's personas. With more than one, "Acting as" asks which; with 0 or 1 from the start nothing is asked. Once
   * it has asked, it keeps asking for this connect even if the list shrinks.
   */
  personas?: ActingAsPersona[]
  onCreateMemory: (name: string) => Promise<CreateMemoryResult>
  onContinue: (choice: ConnectFormChoice) => void
  onClose: () => void
  /**
   * With `guard` `'noPersona'`: opens Settings' "My VTA", where a community is joined or its identities brought back.
   * Left out, a phone without a persona still gets the words, with no button.
   */
  onOpenMyVta?: () => void
  /** With `guard` `'noPersona'`: opens joining a community, the first way on (IN-1213). */
  onJoinCommunity?: () => void
  /** With `guard` `'personasUnread'`: reads the phone's personas again. Left out, the words stand with no button. */
  onCheckAgain?: () => void
  /**
   * Opened for a persona (a room's "Connect an agent for <persona>", 283.7): it starts chosen in "Acting as", once it is
   * in the list. The person can still choose another. Left out, nothing is pre-selected (§7.7).
   */
  initialPersonaDid?: string
  /**
   * Opened for a room whose persona is held by another VTA, so it is not in this VTA's list (283.9, eb): said above
   * "Acting as" instead of choosing nothing in silence. `who` names it as the picker would; `canSwitch` adds how to
   * connect one for it, only when that VTA is still linked to this phone. Nothing is pre-selected and the list stays.
   */
  otherVta?: { who: string; canSwitch: boolean; menu: string }
}

/**
 * Connect, the first step (§6 "Connect, name step"; canvas frames 1 and 1b): "Name this agent"; "Memory it can use"
 * as the memory picker, with its helper; "What it can use them for", the two purposes shown, not picked (D44); "For 4
 * hours" with its helper, with no expiry choice (D42); the terminal helper; and "Continue". With more than one persona,
 * "Acting as" sits above "Memory it can use" (finding 18, §7.7; canvas frame 58), nothing is pre-selected, and
 * "Continue" waits for a choice that is in the current list, which it hands on as `ownerPersonaDid`. Once asked, the
 * row stays for the rest of the connect: a list that shrinks, even to one, does not end the question.
 *
 * Before any of that the connect guard runs: a phone that is not a full administrator, a VTA too old for agents, or a
 * VTA it cannot reach, ends the connect here, with no name field, no picker and no "New memory" (canvas frame K23).
 */
const ConnectAgentForm: React.FC<ConnectAgentFormProps> = ({
  guard,
  memories,
  memoriesFailed = false,
  onReadMemories,
  personas = NO_PERSONAS,
  onCreateMemory,
  onContinue,
  onClose,
  onOpenMyVta,
  onJoinCommunity,
  onCheckAgain,
  otherVta,
  initialPersonaDid,
}) => {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [naming, setNaming] = useState(false)
  const [personaDid, setPersonaDid] = useState<string | undefined>()
  // Once this connect has asked "Acting as" (more than one persona at any point), it keeps asking until it ends; a
  // chosen persona that leaves the list clears the choice, so a shrinking list never drops a choice silently (§7.7).
  const [asksPersona, setAsksPersona] = useState(personas.length > 1)
  if (!asksPersona && personas.length > 1) setAsksPersona(true)
  if (personaDid !== undefined && !personas.some((p) => p.did === personaDid)) setPersonaDid(undefined)
  // The persona it was opened for, chosen once, when the list holds it (the list may still be read at the mount).
  const [initialApplied, setInitialApplied] = useState(false)
  if (
    !initialApplied &&
    initialPersonaDid !== undefined &&
    personaDid === undefined &&
    personas.some((p) => p.did === initialPersonaDid)
  ) {
    setInitialApplied(true)
    setPersonaDid(initialPersonaDid)
  }

  // The keyboard covered Continue while the agent was named, as on the HCP name step (#1447): the same lift, from where
  // the view sits on screen, measured (the header height a screen is told can leave out the status bar).
  const keyboard = useMeasuredKeyboardOffset(useContext(HeaderHeightContext) ?? 0)

  if (guard === 'checking') {
    return (
      <View style={styles.center} testID={testIdWithKey('ConnectAgentChecking')}>
        <ActivityIndicator accessibilityLabel={t('ConnectedAgents.ConnectAnAgent')} />
      </View>
    )
  }
  // No persona, read to the end: the agent acts for one (§3.4), so the connect cannot start. Says so and where to get one,
  // in place of a "checking" spinner that never ended (the 7.11 walk, companion 2026-11-28-al-2, finding 8).
  if (guard === 'noPersona') {
    return <AgentPrerequisiteView kind="noPersona" onOpenMyVta={onOpenMyVta} onJoinCommunity={onJoinCommunity} />
  }
  // The personas could not be read: whether there is one is unknown, so the words say it could not check, never that
  // one is missing, and offer to read again (a local read that failed may well work the next time).
  if (guard === 'personasUnread') {
    return <AgentPrerequisiteView kind="personasUnread" onCheckAgain={onCheckAgain} />
  }
  if (guard !== 'ok') {
    return <ConnectFailureView end={guard === 'unreachable' ? 'vta-unreachable' : guard} onClose={onClose} />
  }

  const trimmed = name.trim()
  // Memories still being listed: wait for them, so a memory cannot be missed by a quick "Continue".
  // Once the connect has asked, "Continue" waits for a choice that is in the current list (§7.7).
  const ownerPersonaDid = asksPersona ? personas.find((p) => p.did === personaDid)?.did : undefined
  const ready =
    trimmed.length > 0 &&
    !naming &&
    (memories !== undefined || memoriesFailed) &&
    (!asksPersona || ownerPersonaDid !== undefined)
  const choice = (): ConnectFormChoice => ({
    name: trimmed,
    memoryContexts: selected,
    purposes: [...AGENT_PURPOSES],
    ...(ownerPersonaDid !== undefined ? { ownerPersonaDid } : {}),
  })
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))

  return (
    <KeyboardAvoidingView
      ref={keyboard.ref}
      onLayout={keyboard.onLayout}
      style={styles.screen}
      behavior="padding"
      keyboardVerticalOffset={keyboard.offset}
      testID={testIdWithKey('ConnectAgentForm')}
    >
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <ThemedText style={styles.section} nativeID="ConnectAgentNameLabel">
          {t('ConnectedAgents.NameThisAgent')}
        </ThemedText>
        <TextInput
          style={styles.input}
          value={name}
          onChangeText={setName}
          maxLength={AGENT_NAME_MAX}
          accessibilityLabel={t('ConnectedAgents.NameThisAgent')}
          accessibilityLabelledBy="ConnectAgentNameLabel"
          testID={testIdWithKey('ConnectAgentName')}
        />

        {otherVta ? (
          <View testID={testIdWithKey('ConnectAgentOtherVta')}>
            <ThemedText style={styles.helper}>
              {t('ConnectedAgents.ActingAsOtherVta', { who: otherVta.who })}
            </ThemedText>
            {otherVta.canSwitch ? (
              <ThemedText style={styles.helper}>
                {t('ConnectedAgents.ActingAsOtherVtaSwitch', { menu: otherVta.menu })}
              </ThemedText>
            ) : null}
          </View>
        ) : null}
        <ActingAsRow personas={personas} selected={ownerPersonaDid} onSelect={setPersonaDid} ask={asksPersona} />

        <ThemedText style={styles.section}>{t('ConnectedAgents.MemoryItCanUse')}</ThemedText>
        <MemoryPicker
          memories={memories ?? NO_MEMORIES}
          loading={memories === undefined && !memoriesFailed}
          failed={memories === undefined && memoriesFailed}
          onTryAgain={onReadMemories}
          selected={selected}
          onToggle={toggle}
          onCreate={onCreateMemory}
          onNamingChange={setNaming}
        />
        <ThemedText style={styles.helper}>{t('ConnectedAgents.NameHelper')}</ThemedText>

        <ThemedText style={styles.section}>{t('ConnectedAgents.PurposesTitle')}</ThemedText>
        <View style={styles.box} testID={testIdWithKey('ConnectAgentPurposes')}>
          {AGENT_PURPOSES.map((purpose, i) => (
            <View key={purpose} style={[styles.purpose, i > 0 && styles.rule]} accessible>
              <Icon name="check" size={22} color={AGENT_COLORS.primary} accessibilityElementsHidden />
              <ThemedText style={styles.purposeText}>{t(PURPOSE_KEY[purpose])}</ThemedText>
            </View>
          ))}
        </View>

        <View style={styles.iconLine}>
          <Icon name="clock-outline" size={24} color={AGENT_COLORS.primary} accessibilityElementsHidden />
          <View style={{ flex: 1 }} accessible>
            <ThemedText style={styles.hours}>{t('ConnectedAgents.ForFourHours')}</ThemedText>
            <ThemedText style={styles.helper}>{t('ConnectedAgents.ForFourHoursHelper')}</ThemedText>
          </View>
        </View>
      </ScrollView>
      <View style={styles.bar}>
        <Button
          title={t('Global.Continue')}
          buttonType={ButtonType.Primary}
          disabled={!ready}
          onPress={() => ready && onContinue(choice())}
          testID={testIdWithKey('ConnectAgentContinue')}
          accessibilityLabel={t('Global.Continue')}
        />
      </View>
    </KeyboardAvoidingView>
  )
}

export default ConnectAgentForm
