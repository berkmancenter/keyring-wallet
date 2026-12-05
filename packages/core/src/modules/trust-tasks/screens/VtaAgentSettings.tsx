/**
 * Agent settings — its own screen, opened from the gear in "Your agent"'s
 * header (Alberto, 10-06). What used to unfold under a row at the foot of
 * "Your agent": naming the agent, the other agents and unlinking them, the
 * cards the agent keeps, unlinking this one, what it did lately, and the
 * operator's details. Requests are not here: they are on "Your agent".
 *
 * Test ids are the ones these parts had on "Your agent" (`AgentUnlink`,
 * `AgentUnlinkCard`, `AgentActivity`, `AgentDetailsToggle`, …), so a driver
 * that opens settings first finds them; new: `AgentSettingsScreen`,
 * `AgentNameInput`, `AgentNameSave`, `AgentNameReset`, `AgentOtherRow_<i>`.
 * `AgentSwitcherUnlink_<i>` stays on another agent's Unlink, `<i>` its place
 * among every linked agent as on the chips.
 *
 * @module trust-tasks/screens/VtaAgentSettings
 */
import { useAgent } from '@bifold/react-hooks'
import Clipboard from '@react-native-clipboard/clipboard'
import { useNavigation, useRoute } from '@react-navigation/native'
import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import Button, { ButtonType } from '../../../components/buttons/Button'
import { ThemedText } from '../../../components/texts/ThemedText'
import { useTheme } from '../../../contexts/theme'
import { Screens } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import { GenericRecordsIdentityStore, type VtiPersona } from '../module/VtiIdentityStore'
import { communityJourneys } from '../module/communityJourney'
import { AGENT_NICKNAME_MAX, agentTransition, vtaAgent, type VtaActivity } from '../module/vtaAgent'

import { agentDisplayName, withAgentName } from './agentName'
import { agentHomeScreen } from './agentHome'
import { GetCardsFromAgent } from './GetCardsFromAgent'
import { shortTask } from './RequestCard'
import { forgetAgentHoldings, ownHoldings } from './VtaAgentHome'
import { VtaAgentSettingsIds } from './VtaAgentSettings.ids'
import { useVtaLinkWithClock } from './VtaStatus'
import { useRoomAboveTabBar } from './aboveTabBar'
import { SectionRule } from './SectionRule'
import { appDateWords, dateTime, phoneUses24HourClock, timeLabel } from '../../../utils/localDay'

const VtaAgentSettings: React.FC = () => {
  // The tab bar draws over the page: the last line scrolls clear of it.
  const roomAboveTabBar = useRoomAboveTabBar()
  const { t } = useTranslation()
  const { agent } = useAgent()
  const navigation = useNavigation()
  const route = useRoute()
  const { ColorPalette, TextTheme } = useTheme()
  const { state } = useVtaLinkWithClock()
  const { link } = state
  const linkedDid = link.kind === 'linked' ? link.vtaDid : undefined
  // "Link a new agent" on a gone agent opens this screen at its unlink.
  const askedToUnlink = Boolean((route.params as { unlink?: boolean } | undefined)?.unlink)
  const [unlinkOpen, setUnlinkOpen] = useState(askedToUnlink)
  const [unlinkTarget, setUnlinkTarget] = useState<string>()
  const [detailsOpen, setDetailsOpen] = useState(false)
  // The agent whose address was last copied: "Copied" belongs to that agent
  // only, so a switch to another one shows "Copy" again.
  const [copiedDid, setCopiedDid] = useState<string>()
  // "Copy address" in the address card, apart from Details' own Copy.
  const [addressCopied, setAddressCopied] = useState<string>()
  const [personas, setPersonas] = useState<VtiPersona[]>()
  const scrollRef = useRef<ScrollView>(null)

  const currentName = link.kind === 'linked' ? state.agentNames?.[link.vtaDid] : undefined
  const [nameDraft, setNameDraft] = useState(currentName?.source === 'nickname' ? currentName.label : '')
  const [savingName, setSavingName] = useState(false)

  useEffect(() => {
    if (!agent) return
    let live = true
    void new GenericRecordsIdentityStore(agent)
      .listPersonas()
      .then((all) => live && setPersonas(ownHoldings(all, [], linkedDid).personas))
      .catch(() => live && setPersonas([]))
    return () => {
      live = false
    }
  }, [agent, linkedDid])

  // The card opens at the foot of the screen: bring it into view.
  useEffect(() => {
    if (!unlinkOpen) return
    const timer = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50)
    return () => clearTimeout(timer)
  }, [unlinkOpen])

  const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: ColorPalette.brand.primaryBackground },
    content: { padding: 20, paddingBottom: 20 + roomAboveTabBar, gap: 16 },
    card: { backgroundColor: ColorPalette.brand.secondaryBackground, borderRadius: 8, padding: 16, gap: 8 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
    muted: { color: ColorPalette.grayscale.mediumGrey },
    mono: { ...TextTheme.normal, fontFamily: 'Menlo', fontSize: 12 },
    link: { color: ColorPalette.brand.link, textDecorationLine: 'underline' },
    input: {
      ...TextTheme.normal,
      borderWidth: 1,
      borderColor: ColorPalette.grayscale.mediumGrey,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 10,
      color: TextTheme.normal.color,
    },
  })

  const go = (screen: Screens) => (navigation as unknown as { navigate: (name: string) => void }).navigate(screen)

  if (link.kind !== 'linked') {
    // An unlink (or a switch) passing through "not linked" is not "nothing to link" (Phase 1). It is said, with a
    // spinner: telling the agent first can take up to ten seconds (UNLINK_TELL_QUEUE_MS), and a blank page that long
    // reads as a frozen app.
    const changing = agentTransition(state)
    return (
      <SafeAreaView style={styles.container} edges={['left', 'right', 'bottom']}>
        <View style={styles.content} testID={testIdWithKey(VtaAgentSettingsIds.screen)}>
          {changing ? (
            <>
              <ActivityIndicator color={ColorPalette.brand.primary} />
              <ThemedText>
                {changing === 'switching' && state.switchingTo
                  ? t('VtaLink.Switching', {
                      agent: agentDisplayName(withAgentName({ vtaDid: state.switchingTo }, state.agentNames), t),
                      interpolation: { escapeValue: false },
                    })
                  : changing === 'adding'
                    ? t('VtaLink.AddingAgent')
                    : t('VtaLink.Unlinking')}
              </ThemedText>
            </>
          ) : (
            <ThemedText>{t('VtaLink.NothingToLink')}</ThemedText>
          )}
        </View>
      </SafeAreaView>
    )
  }

  const agents = state.agents?.length ? state.agents : [{ vtaDid: link.vtaDid, label: link.label }]
  const nameOf = (vtaDid: string) =>
    agentDisplayName(withAgentName(agents.find((a) => a.vtaDid === vtaDid) ?? { vtaDid }, state.agentNames), t)
  const thisName = agentDisplayName(withAgentName(link, state.agentNames), t)
  const otherAgents = agents.map((a, i) => ({ ...a, i })).filter((a) => a.vtaDid !== link.vtaDid)
  const activityText = (a: VtaActivity) => t(`VtaLink.Activity.${a.kind}`)

  const saveName = async (name: string) => {
    if (!agent) return
    setSavingName(true)
    try {
      await vtaAgent.nameAgent(agent, link.vtaDid, name)
      setNameDraft(name.trim())
    } finally {
      setSavingName(false)
    }
  }

  // Unlinking is local: this phone forgets the agent and its own key for it.
  // The agent keeps the key on its list until its owner removes it — a client
  // cannot remove its own entry (VTI-Q23) — and the confirmation says so.
  const unlink = () => {
    if (!agent) return
    setUnlinkOpen(false)
    forgetAgentHoldings()
    // Its communities' readings too: kept, they lived for as long as the app did. And those read with no agent
    // current (kept under no agent): a later stretch with none would be shown them, read for whoever it was then.
    communityJourneys.forget(link.vtaDid)
    communityJourneys.forget('')
    // To the agent home when another agent is now current: the link screen opened on the next agent's state and
    // said "Linked ✓" for an agent nobody had just linked (Phase 1). With none left, to the link screen, which offers
    // the way to link one, as before Phase 1: the old panel it went to instead said "Connected" over a community's
    // session (269 gate, agents R4).
    void vtaAgent
      .unlink(agent)
      .then(() => go(vtaAgent.getState().link.kind === 'linked' ? agentHomeScreen() : Screens.VtaLink))
  }

  return (
    <SafeAreaView style={styles.container} edges={['left', 'right']}>
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.content}
        testID={testIdWithKey(VtaAgentSettingsIds.screen)}
      >
        {/* What to call it on this phone: an agent made with pnm gives no name. */}
        <View style={styles.card} testID={testIdWithKey(VtaAgentSettingsIds.nameCard)}>
          <ThemedText variant="labelTitle" accessibilityRole="header">
            {t('VtaLink.NameAgent')}
          </ThemedText>
          <ThemedText style={styles.muted}>{t('VtaLink.NameAgentHint')}</ThemedText>
          <TextInput
            style={styles.input}
            value={nameDraft}
            onChangeText={setNameDraft}
            placeholder={thisName}
            placeholderTextColor={ColorPalette.grayscale.mediumGrey}
            maxLength={AGENT_NICKNAME_MAX}
            autoCapitalize="words"
            returnKeyType="done"
            onSubmitEditing={() => void saveName(nameDraft)}
            accessibilityLabel={t('VtaLink.NameAgent')}
            testID={testIdWithKey(VtaAgentSettingsIds.nameInput)}
          />
          <Button
            title={t('VtaLink.NameAgentSave')}
            buttonType={ButtonType.Primary}
            disabled={savingName || !nameDraft.trim() || nameDraft.trim() === currentName?.label}
            onPress={() => void saveName(nameDraft)}
            testID={testIdWithKey(VtaAgentSettingsIds.nameSave)}
          />
          {currentName?.source === 'nickname' ? (
            <Pressable
              onPress={() => void saveName('')}
              accessibilityRole="button"
              style={styles.row}
              testID={testIdWithKey(VtaAgentSettingsIds.nameReset)}
            >
              <ThemedText style={styles.link}>{t('VtaLink.NameAgentReset')}</ThemedText>
            </Pressable>
          ) : null}
        </View>

        {/* The agent's address in view, to copy into another tool (a tester checking their VTA's version found it
            nowhere, 12-05: it was only under Details, collapsed). No host line: the did:webvh's host is where its
            document lives, not always where the VTA answers, and nothing here resolves the document. */}
        <SectionRule />
        <View style={styles.card} testID={testIdWithKey(VtaAgentSettingsIds.addressCard)}>
          <ThemedText variant="labelTitle" accessibilityRole="header">
            {t('VtaLink.AddressTitle')}
          </ThemedText>
          <ThemedText style={styles.mono} selectable testID={testIdWithKey(VtaAgentSettingsIds.address)}>
            {link.vtaDid}
          </ThemedText>
          <Button
            title={addressCopied === link.vtaDid ? t('VtaLink.AddressCopied') : t('VtaLink.CopyAddress')}
            buttonType={ButtonType.Secondary}
            onPress={() => {
              Clipboard.setString(link.vtaDid)
              setAddressCopied(link.vtaDid)
            }}
            testID={testIdWithKey(VtaAgentSettingsIds.addressCopy)}
          />
        </View>

        {/* The other agents: unlinked from here; switched to from the chips. */}
        {otherAgents.length > 0 ? (
          <>
            <SectionRule />
            <View style={styles.card} testID={testIdWithKey(VtaAgentSettingsIds.others)}>
              <ThemedText variant="labelTitle" accessibilityRole="header">
                {t('VtaLink.OtherAgents')}
              </ThemedText>
              <ThemedText style={styles.muted}>{t('VtaLink.SwitcherOnlyCurrent')}</ThemedText>
              {otherAgents.map((a) => {
                // Unlinking another agent tells it first, which takes up to ten seconds: the row says so from the
                // tap (IN-379), and an agent still listed after it offers the unlink again.
                const mark = state.unlinkingOthers?.[a.vtaDid]
                return (
                  <View key={a.vtaDid} testID={testIdWithKey(`AgentOtherRow_${a.i}`)}>
                    <View style={styles.row}>
                      <ThemedText variant="bold" style={{ flex: 1, opacity: mark === 'unlinking' ? 0.5 : 1 }}>
                        {nameOf(a.vtaDid)}
                      </ThemedText>
                      {mark === 'unlinking' ? (
                        <View style={[styles.row, { gap: 8 }]} accessibilityLiveRegion="polite">
                          <ActivityIndicator color={ColorPalette.brand.primary} />
                          <ThemedText style={styles.muted}>{t('VtaLink.UnlinkingOther')}</ThemedText>
                        </View>
                      ) : (
                        <Pressable
                          onPress={() => {
                            // Already confirmed once: a retry goes straight to the unlink.
                            if (mark !== 'failed') setUnlinkTarget(a.vtaDid)
                            else if (agent) void vtaAgent.unlinkAgent(agent, a.vtaDid)
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={t('VtaLink.UnlinkTitle', {
                            agent: nameOf(a.vtaDid),
                            interpolation: { escapeValue: false },
                          })}
                          hitSlop={8}
                          testID={testIdWithKey(`AgentSwitcherUnlink_${a.i}`)}
                        >
                          <ThemedText style={styles.link}>
                            {mark === 'failed' ? t('VtaLink.TryAgain') : t('VtaLink.UnlinkConfirm')}
                          </ThemedText>
                        </Pressable>
                      )}
                    </View>
                    {mark === 'failed' ? (
                      <ThemedText style={styles.muted} accessibilityLiveRegion="polite">
                        {t('VtaLink.UnlinkOtherFailed')}
                      </ThemedText>
                    ) : null}
                  </View>
                )
              })}
              {unlinkTarget ? (
                <View style={{ gap: 8 }} testID={testIdWithKey(VtaAgentSettingsIds.unlinkOtherCard)}>
                  <ThemedText variant="labelTitle" accessibilityRole="header">
                    {t('VtaLink.UnlinkTitle', { agent: nameOf(unlinkTarget), interpolation: { escapeValue: false } })}
                  </ThemedText>
                  <ThemedText>
                    {t('VtaLink.UnlinkOtherBody', {
                      agent: nameOf(unlinkTarget),
                      interpolation: { escapeValue: false },
                    })}
                  </ThemedText>
                  <Button
                    title={t('VtaLink.UnlinkConfirm')}
                    buttonType={ButtonType.Critical}
                    onPress={() => {
                      const target = unlinkTarget
                      setUnlinkTarget(undefined)
                      if (agent && target) void vtaAgent.unlinkAgent(agent, target)
                    }}
                    testID={testIdWithKey(VtaAgentSettingsIds.unlinkOtherConfirm)}
                  />
                  <Button
                    title={t('Global.Cancel')}
                    buttonType={ButtonType.Secondary}
                    onPress={() => setUnlinkTarget(undefined)}
                    testID={testIdWithKey(VtaAgentSettingsIds.unlinkOtherCancel)}
                  />
                </View>
              ) : null}
            </View>
          </>
        ) : null}

        {/* A task of this phone's that waits on someone else's consent: not a
            decision for this person, so it is not under Requests. */}
        {state.awaitingConsentFor ? (
          <View style={[styles.card, styles.row]}>
            <ActivityIndicator color={ColorPalette.brand.primary} />
            <ThemedText style={{ flex: 1 }} testID={testIdWithKey(VtaAgentSettingsIds.awaitingConsent)}>
              {t('MyAgent.AwaitingConsent', {
                task: shortTask(state.awaitingConsentFor),
                interpolation: { escapeValue: false },
              })}
            </ThemedText>
          </View>
        ) : null}

        {/* The cards the agent keeps, back on this phone (226). */}
        {agent && personas ? (
          <>
            <SectionRule />
            <GetCardsFromAgent agent={agent} personas={personas} vtaDid={linkedDid} />
          </>
        ) : null}

        {/* Each section set apart, its heading in one style, as on "Your agent" (Alberto, 238). */}
        <SectionRule />
        <View style={styles.card} testID={testIdWithKey(VtaAgentSettingsIds.activity)}>
          <ThemedText variant="labelTitle" accessibilityRole="header">
            {t('VtaLink.Did')}
          </ThemedText>
          {state.activity.length === 0 ? (
            <ThemedText style={styles.muted}>{t('VtaLink.DidNothing')}</ThemedText>
          ) : (
            state.activity.slice(0, 6).map((a) => (
              <ThemedText key={`${a.at}-${a.kind}`}>
                {timeLabel(new Date(a.at), appDateWords(), phoneUses24HourClock())} · {activityText(a)}
              </ThemedText>
            ))
          )}
        </View>

        <SectionRule />
        <View style={styles.card}>
          <Pressable
            style={styles.row}
            onPress={() => setDetailsOpen(!detailsOpen)}
            accessibilityRole="button"
            accessibilityState={{ expanded: detailsOpen }}
            testID={testIdWithKey(VtaAgentSettingsIds.detailsToggle)}
          >
            <Icon name={detailsOpen ? 'chevron-down' : 'chevron-right'} size={20} color={TextTheme.normal.color} />
            <ThemedText variant="labelTitle">{t('VtaLink.Details')}</ThemedText>
          </Pressable>
          {detailsOpen ? (
            <View testID={testIdWithKey(VtaAgentSettingsIds.details)}>
              <ThemedText style={styles.muted}>{t('VtaLink.DetailsAgent')}</ThemedText>
              <ThemedText style={styles.mono} selectable>
                {link.vtaDid}
              </ThemedText>
              {/* Copy the agent's address (its DID), to paste into a site or
                  form that asks for it. Before, the only Copy was on the
                  screens that set up a new agent. */}
              <Pressable
                style={styles.row}
                onPress={() => {
                  Clipboard.setString(link.vtaDid)
                  setCopiedDid(link.vtaDid)
                }}
                accessibilityRole="button"
                testID={testIdWithKey(VtaAgentSettingsIds.detailsCopyAgent)}
              >
                <Icon
                  name={copiedDid === link.vtaDid ? 'check' : 'content-copy'}
                  size={16}
                  color={ColorPalette.brand.link}
                />
                <ThemedText style={{ color: ColorPalette.brand.link }}>
                  {copiedDid === link.vtaDid ? t('VtaLink.KeyCopied') : t('VtaLink.CopyKey')}
                </ThemedText>
              </Pressable>
              <ThemedText style={styles.muted}>{t('VtaLink.DetailsPhoneKey')}</ThemedText>
              <ThemedText style={styles.mono} selectable>
                {state.managerDid ?? '—'}
              </ThemedText>
              <ThemedText style={styles.muted}>{t('VtaLink.DetailsLinkedAt')}</ThemedText>
              <ThemedText>{dateTime(new Date(link.linkedAt), appDateWords(), phoneUses24HourClock())}</ThemedText>
            </View>
          ) : null}
        </View>

        <SectionRule />
        <Button
          title={t('VtaLink.Unlink')}
          buttonType={ButtonType.Tertiary}
          onPress={() => setUnlinkOpen(true)}
          testID={testIdWithKey(VtaAgentSettingsIds.unlink)}
        />
        {unlinkOpen ? (
          <View style={styles.card} testID={testIdWithKey(VtaAgentSettingsIds.unlinkCard)}>
            <ThemedText
              variant="labelTitle"
              accessibilityRole="header"
              testID={testIdWithKey(VtaAgentSettingsIds.unlinkTitle)}
            >
              {t('VtaLink.UnlinkTitle', { agent: thisName, interpolation: { escapeValue: false } })}
            </ThemedText>
            <ThemedText testID={testIdWithKey(VtaAgentSettingsIds.unlinkBody)}>
              {t(link.connection.kind === 'gone' ? 'VtaLink.UnlinkBodyGone' : 'VtaLink.UnlinkBody')}
            </ThemedText>
            {otherAgents.length > 0 ? (
              <ThemedText testID={testIdWithKey(VtaAgentSettingsIds.unlinkNext)}>
                {t('VtaLink.UnlinkNext', {
                  agent: nameOf(otherAgents[0].vtaDid),
                  interpolation: { escapeValue: false },
                })}
              </ThemedText>
            ) : null}
            <Button
              title={t('VtaLink.UnlinkConfirm')}
              buttonType={ButtonType.Critical}
              onPress={unlink}
              testID={testIdWithKey(VtaAgentSettingsIds.unlinkConfirm)}
            />
            <Button
              title={t('Global.Cancel')}
              buttonType={ButtonType.Secondary}
              onPress={() => setUnlinkOpen(false)}
              testID={testIdWithKey(VtaAgentSettingsIds.unlinkCancel)}
            />
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  )
}

export default VtaAgentSettings
