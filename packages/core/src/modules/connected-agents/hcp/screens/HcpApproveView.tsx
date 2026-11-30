import React, { useState } from 'react'
import { ScrollView, StyleSheet, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import Button, { ButtonType } from '../../../../components/buttons/Button'
import { ThemedText } from '../../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../../utils/testable'
import { AgentAvatar } from '../../components/AgentMark'
import { AGENT_COLORS } from '../../components/agentStyle'
import ConnectNotice from '../../components/ConnectNotice'
import type { HcpApprovalView, HcpEffectKind } from '../types'

import { useHcpCopy } from './useHcpCopy'

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { padding: 16, gap: 16, paddingBottom: 28 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  title: { flex: 1, fontFamily: 'SourceSans3-Bold', fontSize: 24, lineHeight: 30, color: AGENT_COLORS.text },
  card: { backgroundColor: '#FFFFFF', borderRadius: 12, borderWidth: 1, borderColor: '#D9D9DE', paddingHorizontal: 14 },
  row: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', paddingVertical: 12 },
  rule: { borderTopWidth: 1, borderTopColor: '#E7E7E9' },
  // The card's padding and its 1px border, so this line's icon and text sit under the card rows'.
  own: { paddingHorizontal: 15 },
  words: { fontFamily: 'SourceSans3-Regular', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.text },
  text: { flex: 1 },
  lead: { paddingTop: 12, paddingBottom: 4 },
  bar: { padding: 16, borderTopWidth: 1, borderTopColor: '#E7E7E9' },
})

/**
 * The icon for each row, by the row's effect kind (`view.rowKinds`), never its position: the VTA sends the kinds in
 * any order and as many categories and purposes as it likes. Typed over every `HcpEffectKind`, so a kind added to
 * `HCP_EFFECT_KINDS` without an icon here does not compile. A row of a kind Keyring does not know takes a plain dot.
 */
export const HCP_ROW_ICONS: Record<HcpEffectKind, string> = {
  hcpClient: 'office-building-outline',
  hcpCategory: 'eye-outline',
  hcpPurpose: 'target',
  hcpUseUntil: 'timer-sand',
  hcpGrantTerm: 'clock-outline',
  hcpDirectives: 'clipboard-check-outline',
}
/** A row whose kind Keyring does not know. */
export const HCP_UNKNOWN_ROW_ICON = 'circle-small'
const iconOf = (kind: HcpEffectKind | null | undefined): string =>
  kind && Object.prototype.hasOwnProperty.call(HCP_ROW_ICONS, kind) ? HCP_ROW_ICONS[kind] : HCP_UNKNOWN_ROW_ICON
/** Keyring's own "not signing in" line (frame 50 drew it as the last row, when it was still an effect). */
const NOT_SIGN_IN_ICON = 'key-outline'

/** A row's icon: decoration, hidden from screen readers on both platforms (the row's text is its label). */
const RowIcon: React.FC<{ name: string }> = ({ name }) => (
  <Icon
    name={name}
    size={22}
    color={AGENT_COLORS.primary}
    accessibilityElementsHidden
    importantForAccessibility="no-hide-descendants"
  />
)

export interface HcpApproveViewProps {
  /** The name the person gave the agent (Keyring's, never the request's). */
  name: string
  /** The VTA's rows. They carry the grant's time (the term row, verbatim), so this view takes no `until` of its own. */
  view: HcpApprovalView
  /** The flow is approving (`approving`): Approve is disabled. */
  busy?: boolean
  /** Asks the phone's face or fingerprint check; true only when it passed (ApproveView's contract). */
  confirm: () => Promise<boolean>
  /** Called only after `confirm` resolved exactly `true`, and once. */
  onApprove: () => void
}

/**
 * HCP Approve (canvas frame 50; plan §6 "HCP lane screens"): "Connect "<name>"?", the VTA's effect summaries as rows,
 * verbatim and in order (data, not words: drawn as plain text, never interpreted), each with its kind's icon, then
 * the purposes approving allows when the request named none (`purposesAllowed`), Keyring's own "not signing in" line
 * outside those rows, the "Only continue if…" warning box, and Approve. Approve asks the phone's face or fingerprint
 * check and approves only when it resolves exactly `true`: once while a check is open, and spent after success.
 */
const HcpApproveView: React.FC<HcpApproveViewProps> = ({ name, view, busy, confirm, onApprove }) => {
  const hcp = useHcpCopy()
  const [asking, setAsking] = useState(false)
  // Spent once approved: the button disables, and approve() returns early as a backstop (ApproveView's two layers).
  const [done, setDone] = useState(false)

  const approve = async () => {
    if (asking || done || busy) return
    setAsking(true)
    let passed = false
    try {
      passed = (await confirm()) === true
    } catch {
      passed = false
    } finally {
      setAsking(false)
    }
    if (passed) {
      setDone(true)
      onApprove()
    }
  }

  const approveWord = hcp(view.approve.key)
  return (
    <View style={styles.screen} testID={testIdWithKey('HcpApprove')}>
      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.head}>
          <AgentAvatar size={56} />
          <ThemedText style={styles.title} accessibilityRole="header">
            {hcp(view.title.key, { name })}
          </ThemedText>
        </View>
        {view.rows.length > 0 && (
          <View style={styles.card} testID={testIdWithKey('HcpApproveRows')}>
            {view.rows.map((row, i) => (
              <View
                // The rows do not change while shown; the index is a stable key.
                key={i}
                style={[styles.row, i > 0 && styles.rule]}
                accessible
                testID={testIdWithKey('HcpApproveRow')}
              >
                <RowIcon name={iconOf(view.rowKinds[i])} />
                <ThemedText style={[styles.words, styles.text]}>{row}</ThemedText>
              </View>
            ))}
          </View>
        )}
        {view.purposesAllowed && (
          // The request named no purpose: what approving allows, by the `choose: true` effects' own summaries.
          <View style={styles.card} testID={testIdWithKey('HcpApprovePurposesAllowed')}>
            <ThemedText style={[styles.words, styles.lead]}>{hcp(view.purposesAllowed.key, { name })}</ThemedText>
            {view.purposesAllowed.rows.map((row, i) => (
              <View
                key={i}
                style={[styles.row, styles.rule]}
                accessible
                testID={testIdWithKey('HcpApprovePurposeAllowed')}
              >
                <RowIcon name={HCP_ROW_ICONS.hcpPurpose} />
                <ThemedText style={[styles.words, styles.text]}>{row}</ThemedText>
              </View>
            ))}
          </View>
        )}
        {/* Keyring's own line, outside the VTA's rows: on every consent, whatever rows arrive (none included). */}
        <View style={[styles.row, styles.own]} accessible testID={testIdWithKey('HcpApproveNotSignIn')}>
          <RowIcon name={NOT_SIGN_IN_ICON} />
          <ThemedText style={[styles.words, styles.text]}>{hcp(view.notSignIn.key)}</ThemedText>
        </View>
        <ConnectNotice tone="warn" text={hcp(view.warning.key)} />
      </ScrollView>
      <View style={styles.bar}>
        <Button
          title={approveWord}
          buttonType={ButtonType.Primary}
          onPress={approve}
          disabled={!!busy || asking || done}
          testID={testIdWithKey('HcpApproveButton')}
          accessibilityLabel={approveWord}
        />
      </View>
    </View>
  )
}

export default HcpApproveView
