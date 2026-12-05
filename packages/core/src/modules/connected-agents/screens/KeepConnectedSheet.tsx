import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import Button, { ButtonType } from '../../../components/buttons/Button'
import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { AGENT_COLORS } from '../components/agentStyle'
import AgentActionNotice, { AgentActionLine } from '../components/AgentActionNotice'
import OwnerCheckLine, {
  type OwnerAnswer,
  type OwnerCheckFailure,
  ownerCheckFailureOf,
} from '../components/OwnerCheckLine'

export interface KeepConnectedSheetProps {
  /** The agent's name, as the title quotes it. */
  name: string
  /**
   * The phone's face or fingerprint check, passed in so the view cannot keep an agent connected on its own; the one
   * biometric of a Keep it connected (the act itself takes none). True only when it was confirmed.
   */
  confirm: () => Promise<OwnerAnswer>
  /**
   * Called once, and only after `confirm` resolved true: the container runs the act and hands back its `line`. The
   * container must catch the act's failure itself (as `lineOfAction` does, a throw becoming ActionNotConfirmed): if
   * this rejects, the sheet only re-enables "Not now" and draws no line, so the failure would go unsaid.
   */
  onConfirmed: () => void | Promise<void>
  /** "Not now": closes, sends nothing, and leaves the agent temporary. */
  onNotNow: () => void
  /** The act's line when it did not fully happen (`agentActionLine('keepConnected', code)`): drawn in place of
   * "Keep connected", which it spends. */
  line?: AgentActionLine
}

/** Names are shown as typed: i18next's escaping would print an apostrophe as &#39; (as the agent list does). */
const RAW = { interpolation: { escapeValue: false } }

const styles = StyleSheet.create({
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    padding: 16,
    gap: 12,
    borderTopWidth: 1,
    borderTopColor: '#E7E7E9',
  },
  title: { fontFamily: 'SourceSans3-Bold', fontSize: 21, lineHeight: 27, color: AGENT_COLORS.text },
  body: { fontFamily: 'SourceSans3-Regular', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.text },
})

/**
 * Keep it connected (§6; step 7.28, D42; canvas frame 5c): "Keep "<name>" connected until you revoke it?", "It stays
 * connected after these 4 hours, until you revoke it. Nothing ends it on its own.", "Keep connected" (the phone's face
 * or fingerprint check, then the act) and "Not now". The container opens it only while the agent is temporary
 * (`useKeepConnectedOffered`) and wraps it in its own modal; nothing here is pre-selected. A check that is declined
 * leaves the question open; once confirmed, it is never asked again on this sheet.
 */
const KeepConnectedSheet: React.FC<KeepConnectedSheetProps> = ({ name, confirm, onConfirmed, onNotNow, line }) => {
  const { t } = useTranslation()
  const [working, setWorking] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  // The phone's check did not confirm: its line, under the button, until the next press. A cancel leaves none.
  const [check, setCheck] = useState<OwnerCheckFailure>()

  const keep = async () => {
    if (working || confirmed || line) return
    setWorking(true)
    setCheck(undefined)
    let passed = false
    try {
      const answer = await confirm()
      passed = answer === true
      setCheck(ownerCheckFailureOf(answer))
    } catch {
      // A confirmation that throws is not a cancel: it is shown.
      passed = false
      setCheck('checkError')
    }
    if (!passed) {
      setWorking(false)
      return
    }
    setConfirmed(true)
    try {
      await onConfirmed()
    } finally {
      setWorking(false)
    }
  }

  return (
    <View style={styles.sheet} testID={testIdWithKey('KeepConnectedSheet')} accessibilityViewIsModal>
      <ThemedText style={styles.title} accessibilityRole="header">
        {t('ConnectedAgents.KeepConnectedTitle', { name, ...RAW })}
      </ThemedText>
      <ThemedText style={styles.body}>{t('ConnectedAgents.KeepConnectedBody')}</ThemedText>
      {line ? (
        <AgentActionNotice line={line} testID={testIdWithKey('KeepConnectedSheetLine')} />
      ) : (
        <Button
          title={t('ConnectedAgents.KeepConnectedConfirm')}
          buttonType={ButtonType.Primary}
          onPress={keep}
          disabled={working || confirmed}
          testID={testIdWithKey('KeepConnectedSheetConfirm')}
          accessibilityLabel={t('ConnectedAgents.KeepConnectedConfirm')}
        />
      )}
      <OwnerCheckLine failure={check} testID={testIdWithKey('KeepConnectedSheetCheckLine')} />
      <Button
        title={t('Global.NotNow')}
        buttonType={ButtonType.Secondary}
        onPress={onNotNow}
        disabled={working}
        testID={testIdWithKey('KeepConnectedSheetNotNow')}
        accessibilityLabel={t('Global.NotNow')}
      />
    </View>
  )
}

export default KeepConnectedSheet
