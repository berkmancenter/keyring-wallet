import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal, StyleSheet, TouchableOpacity, View } from 'react-native'

import { ThemedText } from '../../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../../utils/testable'
import { AGENT_COLORS } from '../../components/agentStyle'
import ConnectNotice from '../../components/ConnectNotice'
import type { AnswersCopyKey } from '../answersOn/copy'
import type { HcpAnswersChange, HcpAnswersConfirm, HcpAnswersView } from '../answersOn/view'

import HcpAnswersSheet, { ANSWERS_SHEET_OUTCOMES, answersFailureCase } from './HcpAnswersSheet'
import { useAnswersCopy } from './useAnswersCopy'

// Canvas frame 14's setting card: the row's name in bold, its value and the switch on the right, the help line under
// them. The switch is drawn, not React Native's, so a locked one reads as off and disabled on both platforms alike.
const styles = StyleSheet.create({
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#D9D9DE',
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 10,
  },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  label: { flex: 1, fontFamily: 'SourceSans3-Bold', fontSize: 19, color: AGENT_COLORS.text },
  value: { fontFamily: 'SourceSans3-Regular', fontSize: 19, color: AGENT_COLORS.muted },
  track: { width: 52, height: 32, borderRadius: 16, padding: 3, justifyContent: 'center' },
  trackOn: { backgroundColor: AGENT_COLORS.primary, alignItems: 'flex-end' },
  trackOff: { backgroundColor: '#8E8E93', alignItems: 'flex-start' },
  trackLocked: { backgroundColor: '#D5D5DA', alignItems: 'flex-start' },
  thumb: { width: 26, height: 26, borderRadius: 13, backgroundColor: '#FFFFFF' },
  help: { fontFamily: 'SourceSans3-Regular', fontSize: 17, lineHeight: 24, color: AGENT_COLORS.muted },
  retry: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  retryText: { fontFamily: 'SourceSans3-Bold', fontSize: 17, color: AGENT_COLORS.primary },
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(1, 11, 19, 0.45)' },
  sheet: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 20, borderTopRightRadius: 20 },
})

export interface HcpAnswersRowProps {
  /** `hcpAnswersView` (or `loadHcpAnswersView`) for this connection. */
  view: HcpAnswersView
  /**
   * Makes the change `turn` names and answers what it came to. The wiring passes `changeHcpAnswers`
   * (hcp/answersOn/view.ts) bound to the connection and the person's language; this view never imports it. It is
   * called only after the person confirmed (`view.confirm`), or from "Try again" on a directive sent with no answer
   * known (`view.unconfirmed`), which sends that one again.
   */
  onChange: (turn: 'on' | 'off') => Promise<HcpAnswersChange>
}

/**
 * "Answers other people" on an HCP agent (plan §6 "HCP lane screens"; step 7.29, C5), as a setting card for the
 * agent's details, drawn from `hcpAnswersView` (hcp/answersOn/view.ts).
 *
 * - `off`: "Off", the switch off, and the base path's Off help. A tap asks first, with the turn-on sheet (frame 15).
 * - `on`: "On", the switch on, and the On help. A tap asks first too: Off is final for the connection in P1.
 * - `offForGood`: "Off", the switch off and disabled, and "Off for this connection. Connect it again to change this."
 *   A tap does nothing.
 * - `unconfirmed`: a directive was sent with no answer known. The row reads as if it was set, and shows
 *   "We couldn't reach your VTA, so we can't tell whether this changed." with "Try again", which sends it again with
 *   no second confirmation (the person confirmed it once).
 *
 * After a change the row shows the view the change answered with, until the caller passes a new `view`; so a confirmed
 * Off shows locked at once. The sheet is the row's own, in a modal. A view: it reads no store and sends nothing but
 * through `onChange`. Unreachable: no details screen draws it yet, and it sits behind the HCP flag with the rest of
 * the lane.
 */
const HcpAnswersRow: React.FC<HcpAnswersRowProps> = ({ view, onChange }) => {
  const { t } = useTranslation()
  const words = useAnswersCopy()
  const [shown, setShown] = useState<HcpAnswersView>(view)
  // The confirmation asked, kept as it was asked: a change the sheet settles must not turn it into the other one.
  const [asking, setAsking] = useState<HcpAnswersConfirm | undefined>()
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<AnswersCopyKey | undefined>()
  const open = useRef(false)
  const mounted = useRef(true)
  useEffect(
    () => () => {
      mounted.current = false
    },
    []
  )
  // A new view from the caller is the truth: it replaces what the last change answered.
  useEffect(() => {
    setShown(view)
    setOutcome(undefined)
  }, [view])

  const settle = useCallback((change: HcpAnswersChange) => {
    if (!mounted.current) return
    if ('view' in change) setShown(change.view)
  }, [])

  const resend = useCallback(async () => {
    const turn = shown.unconfirmed?.turn
    if (turn === undefined || open.current) return
    open.current = true
    setBusy(true)
    let result: HcpAnswersChange | undefined
    try {
      result = await onChange(turn)
    } catch {
      result = undefined
    }
    open.current = false
    if (!mounted.current) return
    setBusy(false)
    if (result) settle(result)
    // The row's own line for a resend that failed in a way the unconfirmed line does not already say.
    const failure = result?.ok ? undefined : ANSWERS_SHEET_OUTCOMES[answersFailureCase(result)].key
    setOutcome(failure === 'AnswersUnreachable' ? undefined : failure)
  }, [shown, onChange, settle])

  const confirm = shown.confirm
  const canAsk = shown.switch.enabled && confirm !== undefined && !busy
  const label = words(shown.row)
  const value = words(shown.value)
  const switchTrack = !shown.switch.enabled ? styles.trackLocked : shown.switch.on ? styles.trackOn : styles.trackOff

  return (
    <View style={styles.card} testID={testIdWithKey('HcpAnswersRow')}>
      <View style={styles.top}>
        <ThemedText style={styles.label}>{label}</ThemedText>
        <ThemedText style={styles.value}>{value}</ThemedText>
        <TouchableOpacity
          onPress={() => {
            if (!canAsk) return
            setOutcome(undefined)
            setAsking(confirm)
          }}
          disabled={!canAsk}
          accessibilityRole="switch"
          accessibilityLabel={label}
          accessibilityValue={{ text: value }}
          accessibilityState={{ checked: shown.switch.on, disabled: !shown.switch.enabled }}
          testID={testIdWithKey('HcpAnswersSwitch')}
        >
          <View style={[styles.track, switchTrack]}>
            <View style={styles.thumb} />
          </View>
        </TouchableOpacity>
      </View>
      <ThemedText style={styles.help} testID={testIdWithKey('HcpAnswersHelp')}>
        {words(shown.help)}
      </ThemedText>
      {shown.unconfirmed ? (
        <View>
          <ConnectNotice
            text={words(shown.unconfirmed.message)}
            tone="warn"
            icon="wifi-off"
            testID={testIdWithKey('HcpAnswersUnconfirmed')}
          />
          <TouchableOpacity
            style={styles.retry}
            onPress={resend}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={t('ConnectedAgents.TryAgain')}
            accessibilityState={{ disabled: busy, busy }}
            testID={testIdWithKey('HcpAnswersRetry')}
          >
            <ThemedText style={styles.retryText}>{t('ConnectedAgents.TryAgain')}</ThemedText>
          </TouchableOpacity>
        </View>
      ) : null}
      {outcome ? <ConnectNotice text={words({ key: outcome })} testID={testIdWithKey('HcpAnswersRowOutcome')} /> : null}
      {asking ? (
        <Modal transparent animationType="slide" visible onRequestClose={() => setAsking(undefined)}>
          <View style={styles.backdrop}>
            <View style={styles.sheet}>
              <HcpAnswersSheet
                confirm={asking}
                onChange={() => onChange(asking.turn)}
                onSettled={settle}
                onKeep={() => setAsking(undefined)}
                onDone={() => setAsking(undefined)}
              />
            </View>
          </View>
        </Modal>
      ) : null}
    </View>
  )
}

export default HcpAnswersRow
