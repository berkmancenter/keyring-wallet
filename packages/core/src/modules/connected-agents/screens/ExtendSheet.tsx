import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'

import Button, { ButtonType } from '../../../components/buttons/Button'
import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { AGENT_COLORS } from '../components/agentStyle'
import OwnerCheckLine, {
  type OwnerAnswer,
  type OwnerCheckFailure,
  ownerCheckFailureOf,
} from '../components/OwnerCheckLine'

export interface ExtendSheetProps {
  /** The agent's name, as the title quotes it. */
  name: string
  /** When the extended grant will end, formatted for this phone. */
  until: string
  /**
   * The phone's own check (face, fingerprint or passcode), passed in so the view cannot extend an agent on its own.
   * True only when it confirmed; false is a cancel; a failure is drawn under the button.
   */
  confirm: () => Promise<OwnerAnswer>
  /** Called once, and only after `confirm` answered true: the container runs the act and closes the sheet. */
  onConfirmed: () => void | Promise<void>
  /** "Not now": closes and sends nothing. */
  onNotNow: () => void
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
 * Extend, as a sheet of its own (the accepted-wording brief of 2026-12-01, part 3 point 2): "Extend "<name>"?", "It
 * stays connected for 4 more hours, until <time>. Nothing else changes.", then "Extend" and "Not now".
 *
 * It is not the connect approval drawn again: nothing here is being connected, so it says none of Approve's lines,
 * and not "Only continue if you ran the command in your own terminal just now.". "Extend" asks the phone's own check
 * first and acts only on a yes; a second press asks nothing while the first is on its way, and once confirmed it is
 * never asked again on this sheet. The title is this screen's: the phone's prompt has its own.
 */
const ExtendSheet: React.FC<ExtendSheetProps> = ({ name, until, confirm, onConfirmed, onNotNow }) => {
  const { t } = useTranslation()
  const [working, setWorking] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  // The phone's check did not confirm: its line, under the button, until the next press. A cancel leaves none.
  const [check, setCheck] = useState<OwnerCheckFailure>()

  const extend = async () => {
    if (working || confirmed) return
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
    <View style={styles.sheet} testID={testIdWithKey('ExtendSheet')} accessibilityViewIsModal>
      <ThemedText style={styles.title} accessibilityRole="header">
        {t('ConnectedAgents.ExtendTitle', { name, ...RAW })}
      </ThemedText>
      <ThemedText style={styles.body}>{t('ConnectedAgents.ExtendBody', { time: until })}</ThemedText>
      <Button
        title={t('ConnectedAgents.Extend')}
        buttonType={ButtonType.Primary}
        onPress={extend}
        disabled={working || confirmed}
        testID={testIdWithKey('ExtendSheetConfirm')}
        accessibilityLabel={t('ConnectedAgents.Extend')}
      />
      <OwnerCheckLine failure={check} testID={testIdWithKey('ExtendSheetCheckLine')} />
      <Button
        title={t('Global.NotNow')}
        buttonType={ButtonType.Secondary}
        onPress={onNotNow}
        disabled={working}
        testID={testIdWithKey('ExtendSheetNotNow')}
        accessibilityLabel={t('Global.NotNow')}
      />
    </View>
  )
}

export default ExtendSheet
