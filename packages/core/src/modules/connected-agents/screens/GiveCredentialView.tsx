/**
 * What to share (§6 "Give a credential" and Alberto's wording of 2026-11-25, "The purpose"; canvas frame 44; the 7.23
 * brief, U23-b): "Give "<credential>" to "<agent>"", "It will be kept in the memory "<memory>". Pick what to share.",
 * the field rows from `useCredentialFields(credentialId)`, "What it's for" with the hint "For example: applying for a
 * course", and "Continue", off until the purpose is filled and at least one field is ticked. "Continue" opens the
 * approval (`ShareCredentialSheet`, frame 45), whose "Share" asks for the phone's face or fingerprint check and only
 * then calls `give`; a declined or failed check sends nothing.
 *
 * Ruling 2's interim (a): a row the VTA always discloses (`fixed`) is drawn ticked and cannot be unticked; when every
 * row is fixed (a credential with no selective disclosure, a Data Integrity card) the line "This credential can only be
 * shared whole, so every field is ticked." is drawn above the rows. The issuer is shown above the rows as the
 * credential's issuer ("Issued by <issuer>"), not as a field to pick. The rows are the claims the VTA would disclose.
 *
 * Decided here: a row that can be left out starts unticked, so the owner ticks what to share (the frame's ticks are a
 * sample); the purpose is sent trimmed, at most 256 characters (`present`'s `purpose`, fact 5 of the brief).
 *
 * A view only, over the seam's result types (declared here as the brief gives them), tested with fakes; the hooks are
 * the core lane's (K23-e). Nothing is drawn unless `isAgentRoomsEnabled()` (ruling 9's interim).
 *
 * @module connected-agents/screens/GiveCredentialView
 */
import React, { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import Button, { ButtonType } from '../../../components/buttons/Button'
import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { isAgentRoomsEnabled } from '../agentRoomsFlag'
import { AgentAvatar } from '../components/AgentMark'
import { AGENT_COLORS } from '../components/agentStyle'

import { RAW } from './GiveCredentialPickView'
import ShareCredentialSheet, { GiveOutcome } from './ShareCredentialSheet'

/** One row of `useCredentialFields(credentialId).fields`: `fixed` is a claim every presentation carries (ruling 2). */
export type CredentialField = { claim: string; label: string; value: string; fixed: boolean }

/** `useCredentialFields(credentialId)` (the 7.23 brief, "The seam"). `validUntil` is ISO 8601. */
export type CredentialFields = { fields: CredentialField[]; issuer: string; validUntil?: string }

/** `useGiveCredential().give`'s input (the 7.23 brief, "The seam"). */
export type GiveInput = { credentialId: string; agentId: string; memoryId: string; claims: string[]; purpose: string }

/** `present`'s `purpose`: 1 to 256 characters. */
export const PURPOSE_MAX = 256

export interface GiveCredentialViewProps {
  credentialId: string
  agentId: string
  memoryId: string
  credentialName: string
  agentName: string
  memoryName: string
  /** `useCredentialFields(credentialId)`. */
  credential: CredentialFields
  /** A date as this phone writes it. */
  formatDate: (iso: string) => string
  /** The phone's face or fingerprint check (`askBiometric`); true only when it passed. */
  confirm: () => Promise<boolean>
  /** `useGiveCredential().give`. */
  give: (input: GiveInput) => Promise<GiveOutcome>
  /** After a give, "Done". */
  onDone: () => void
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { padding: 16, gap: 12, paddingBottom: 24 },
  head: { flexDirection: 'row', gap: 14, alignItems: 'center' },
  title: { flex: 1, fontFamily: 'SourceSans3-Bold', fontSize: 24, lineHeight: 30, color: AGENT_COLORS.text },
  line: { fontFamily: 'SourceSans3-Regular', fontSize: 18, lineHeight: 24, color: AGENT_COLORS.text },
  small: { fontFamily: 'SourceSans3-Regular', fontSize: 16, lineHeight: 21, color: AGENT_COLORS.muted },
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
  label: { fontFamily: 'SourceSans3-Regular', fontSize: 18, color: AGENT_COLORS.text },
  value: { fontFamily: 'SourceSans3-Regular', fontSize: 15, color: AGENT_COLORS.muted },
  purposeLabel: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: AGENT_COLORS.text, marginTop: 6 },
  input: {
    borderWidth: 1.5,
    borderColor: '#B9B9C0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontFamily: 'SourceSans3-Regular',
    fontSize: 18,
    color: AGENT_COLORS.text,
    backgroundColor: '#FFFFFF',
  },
  footer: { padding: 16, borderTopWidth: 1, borderTopColor: '#E7E7E9' },
  scrim: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' },
})

const GiveCredentialView: React.FC<GiveCredentialViewProps> = ({
  credentialId,
  agentId,
  memoryId,
  credentialName,
  agentName,
  memoryName,
  credential,
  formatDate,
  confirm,
  give,
  onDone,
}) => {
  const { t } = useTranslation()
  // The owner's ticks; a fixed row is ticked whatever this holds.
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [purpose, setPurpose] = useState('')
  const [asking, setAsking] = useState(false)
  // The last answer a sheet got: a reopened sheet starts from it, so a refusal or a hold stays spent. "unreachable" is
  // offered again, so it is not kept.
  const [lastOutcome, setLastOutcome] = useState<GiveOutcome>()
  // While a share runs, the sheet is not closed under it (Android's back), or its answer would be lost.
  const sharing = useRef(false)
  if (!isAgentRoomsEnabled()) return null

  const { fields } = credential
  const isTicked = (f: CredentialField) => f.fixed || ticked.has(f.claim)
  const chosen = fields.filter(isTicked)
  const wholeOnly = fields.length > 0 && fields.every((f) => f.fixed)
  // At most PURPOSE_MAX characters, counted as code points (the input's maxLength counts UTF-16 units).
  const trimmed = Array.from(purpose.trim()).slice(0, PURPOSE_MAX).join('')
  const close = () => {
    if (!sharing.current) setAsking(false)
  }
  const canContinue = trimmed.length > 0 && chosen.length > 0

  const toggle = (f: CredentialField) => {
    if (f.fixed) return
    setTicked((now) => {
      const next = new Set(now)
      if (next.has(f.claim)) next.delete(f.claim)
      else next.add(f.claim)
      return next
    })
  }

  // The check first, and only then the give: declined, failed or thrown, nothing is sent.
  const share = async (): Promise<GiveOutcome | undefined> => {
    let confirmed = false
    try {
      confirmed = await confirm()
    } catch {
      confirmed = false
    }
    if (!confirmed) return undefined
    return give({ credentialId, agentId, memoryId, claims: chosen.map((f) => f.claim), purpose: trimmed })
  }

  return (
    <View style={styles.screen} testID={testIdWithKey('GiveCredential')}>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <View style={styles.head}>
          <AgentAvatar size={56} />
          <ThemedText style={styles.title} accessibilityRole="header">
            {t('ConnectedAgents.GiveCredentialTitle', { credential: credentialName, agent: agentName, ...RAW })}
          </ThemedText>
        </View>
        <ThemedText style={styles.line}>
          {t('ConnectedAgents.GiveCredentialBody', { memory: memoryName, ...RAW })}
        </ThemedText>
        <ThemedText style={styles.small} testID={testIdWithKey('GiveCredentialIssuer')}>
          {t('ConnectedAgents.CredentialIssuedBy', { issuer: credential.issuer, ...RAW })}
        </ThemedText>
        {wholeOnly ? (
          <ThemedText style={styles.small} testID={testIdWithKey('GiveCredentialWhole')}>
            {t('ConnectedAgents.WholeCredentialShared')}
          </ThemedText>
        ) : null}
        {fields.length > 0 ? (
          <View style={styles.card}>
            {fields.map((f, i) => {
              const on = isTicked(f)
              return (
                <Pressable
                  key={f.claim}
                  style={[styles.row, i === 0 ? null : styles.rule]}
                  onPress={f.fixed ? undefined : () => toggle(f)}
                  disabled={f.fixed}
                  accessibilityRole="checkbox"
                  accessibilityLabel={`${f.label}. ${f.value}`}
                  accessibilityState={{ checked: on, disabled: f.fixed }}
                  testID={testIdWithKey('GiveCredentialField')}
                >
                  <Icon
                    name={on ? 'checkbox-marked' : 'checkbox-blank-outline'}
                    size={28}
                    color={f.fixed ? AGENT_COLORS.disabled : on ? AGENT_COLORS.primary : AGENT_COLORS.muted}
                    accessibilityElementsHidden
                  />
                  <View style={styles.rowText}>
                    <ThemedText style={styles.label}>{f.label}</ThemedText>
                    <ThemedText style={styles.value}>{f.value}</ThemedText>
                  </View>
                </Pressable>
              )
            })}
          </View>
        ) : null}
        <ThemedText style={styles.purposeLabel} nativeID="give-credential-purpose">
          {t('ConnectedAgents.WhatItsFor')}
        </ThemedText>
        <TextInput
          style={styles.input}
          value={purpose}
          onChangeText={setPurpose}
          placeholder={t('ConnectedAgents.WhatItsForHint')}
          placeholderTextColor={AGENT_COLORS.disabled}
          maxLength={PURPOSE_MAX}
          accessibilityLabel={t('ConnectedAgents.WhatItsFor')}
          accessibilityHint={t('ConnectedAgents.WhatItsForHint')}
          accessibilityLabelledBy="give-credential-purpose"
          testID={testIdWithKey('GiveCredentialPurpose')}
        />
      </ScrollView>
      <View style={styles.footer}>
        <Button
          title={t('Global.Continue')}
          buttonType={ButtonType.Primary}
          disabled={!canContinue}
          onPress={() => canContinue && setAsking(true)}
          testID={testIdWithKey('GiveCredentialContinue')}
          accessibilityLabel={t('Global.Continue')}
        />
      </View>
      <Modal visible={asking} transparent animationType="slide" onRequestClose={close}>
        <View style={styles.scrim}>
          <ShareCredentialSheet
            credentialName={credentialName}
            agentName={agentName}
            memoryName={memoryName}
            fieldLabels={chosen.map((f) => f.label)}
            purpose={trimmed}
            date={credential.validUntil ? formatDate(credential.validUntil) : undefined}
            onShare={share}
            onNotNow={close}
            onDone={onDone}
            initialOutcome={lastOutcome}
            onOutcome={(o) => setLastOutcome(o.result === 'unreachable' ? undefined : o)}
            onBusyChange={(busy) => {
              sharing.current = busy
            }}
          />
        </View>
      </Modal>
    </View>
  )
}

export default GiveCredentialView
