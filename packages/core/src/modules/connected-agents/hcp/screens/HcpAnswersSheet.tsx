import React, { useCallback, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native'

import { ThemedText } from '../../../../components/texts/ThemedText'
import { askOwnerQuietly } from '../../../../screens/agents/askOwner'
import { testIdWithKey } from '../../../../utils/testable'
import { AGENT_COLORS } from '../../components/agentStyle'
import ConnectNotice from '../../components/ConnectNotice'
import OwnerCheckLine, { type OwnerCheckFailure, ownerCheckFailureOf } from '../../components/OwnerCheckLine'
import type { AnswersCopyKey } from '../answersOn/copy'
import type { HcpAnswersChange, HcpAnswersConfirm } from '../answersOn/view'

import { useAnswersCopy } from './useAnswersCopy'

// Canvas frame 15 (the base path's turn-on sheet, which plan §6 gives the HCP row too): 16 pt sides, a 22 pt title,
// the risk in the warning box, then two full-width 52 pt buttons, "Keep it off" filled in Keyring's purple and "Turn
// on" outlined. The turn-off sheet has no frame and takes the same layout.
const styles = StyleSheet.create({
  sheet: { gap: 16, paddingHorizontal: 16, paddingTop: 20, paddingBottom: 16 },
  title: { fontFamily: 'SourceSans3-Bold', fontSize: 22, lineHeight: 28, color: AGENT_COLORS.text },
  directive: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: '#C9C9CF',
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  directiveText: { fontFamily: 'SourceSans3-Regular', fontSize: 18, lineHeight: 25, color: AGENT_COLORS.text },
  buttons: { gap: 12 },
  button: { minHeight: 52, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  keep: { backgroundColor: AGENT_COLORS.primary },
  keepText: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: '#FFFFFF' },
  change: { backgroundColor: '#FFFFFF', borderWidth: 2, borderColor: AGENT_COLORS.primary },
  changeText: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: AGENT_COLORS.primary },
  off: { opacity: 0.5 },
})

/**
 * The line a change that did not go through shows, by its case. `spent` is true where pressing again would meet the
 * same answer (`locked`, `refused`): the change button then stays off and "Keep" closes the sheet. Typed by case, so a
 * case added to `HcpAnswersChange` fails the type check here until it has its line.
 */
type FailureCase = 'locked' | 'notSaved' | 'refused' | 'unreachable' | 'off' | 'threw'
export const ANSWERS_SHEET_OUTCOMES: Record<FailureCase, { key: AnswersCopyKey; spent: boolean }> = {
  locked: { key: 'AnswersLocked', spent: true },
  notSaved: { key: 'AnswersNotSaved', spent: false },
  refused: { key: 'AnswersRefused', spent: true },
  unreachable: { key: 'AnswersUnreachable', spent: false },
  // No copy exists for either (and no part may add one). Both are "we can't tell whether this changed": `off` cannot
  // happen while the sheet is reachable, and a throw may come after the directive was sent.
  off: { key: 'AnswersUnreachable', spent: false },
  threw: { key: 'AnswersUnreachable', spent: false },
}

/** The case of a change that did not go through. */
export function answersFailureCase(change: Exclude<HcpAnswersChange, { ok: true }> | undefined): FailureCase {
  if (change === undefined) return 'threw'
  if ('locked' in change) return 'locked'
  if ('notSaved' in change) return 'notSaved'
  if ('refused' in change) return 'refused'
  if ('unreachable' in change) return 'unreachable'
  return 'off'
}

export interface HcpAnswersSheetProps {
  /** The view model's `confirm`: what a tap on the switch asks before the change. */
  confirm: HcpAnswersConfirm
  /**
   * "Turn on" or "Turn off": makes the change and answers what it came to. The wiring passes `changeHcpAnswers`
   * (hcp/answersOn/view.ts) bound to the connection and `confirm.turn`; this view never imports it.
   */
  onChange: () => Promise<HcpAnswersChange>
  /** Every answer `onChange` gave, so the row can show the state it left (a `view`, where the answer has one). */
  onSettled?: (change: HcpAnswersChange) => void
  /** "Keep it off" or "Keep it on": closes the sheet; nothing changes. */
  onKeep: () => void
  /** The change went through: the caller closes the sheet. */
  onDone: () => void
}

/**
 * The confirmation before "Answers other people" changes on an HCP agent (plan §6 "HCP lane screens"; step 7.29, C5).
 * The contents only: the caller presents it in a bottom sheet.
 *
 * - Turning on (frame 15): "Let "<name>" answer other people?", the risk in the warning box, the directive's own text,
 *   "Keep it off" and "Turn on".
 * - Turning off: "Turn off answers for "<name>"? You can't turn them back on for this connection yet.", the directive's
 *   own text, "Keep it on" and "Turn off". Off is final for the connection in P1 (HCP 6.4: `deny` prevails, and
 *   `directives/remove` is P2), so unlike the base path it asks first.
 * - The directive's text is shown because HCP requires it in the person's own words, shown to them when it is set.
 * - `ok`: calls `onDone`, once, and the sheet is spent. Otherwise the case's line (`ANSWERS_SHEET_OUTCOMES`), with the
 *   change button still there where pressing again can help (unreachable: the same directive is sent again).
 *
 * One change at a time: while one is open, both buttons are disabled and a second press sends nothing.
 *
 * "Turn on" always asks for the phone's lock first (`askOwnerQuietly`: face, fingerprint or passcode), as every approval
 * of an agent does; only a confirmation calls `onChange`. A cancel says nothing and the buttons come back; any other
 * answer shows the owner-check line, for another try. "Turn off" narrows what the agent may do and asks nothing more.
 */
const HcpAnswersSheet: React.FC<HcpAnswersSheetProps> = ({ confirm, onChange, onSettled, onKeep, onDone }) => {
  const words = useAnswersCopy()
  const [busy, setBusy] = useState(false)
  const [spent, setSpent] = useState<'closing' | 'final' | undefined>()
  const [outcome, setOutcome] = useState<AnswersCopyKey | undefined>()
  const [ownerFailure, setOwnerFailure] = useState<OwnerCheckFailure | undefined>()
  // The state above disables the buttons; the ref stops a second press that lands before the re-render.
  const open = useRef(false)
  const mounted = useRef(true)
  useEffect(
    () => () => {
      mounted.current = false
    },
    []
  )

  const change = useCallback(async () => {
    if (open.current || spent) return
    open.current = true
    setBusy(true)
    setOwnerFailure(undefined)
    if (confirm.turn === 'on') {
      const answer = await askOwnerQuietly(words(confirm.title))()
      if (answer !== true) {
        open.current = false
        if (!mounted.current) return
        setBusy(false)
        setOwnerFailure(ownerCheckFailureOf(answer))
        return
      }
    }
    let result: HcpAnswersChange | undefined
    try {
      result = await onChange()
    } catch {
      result = undefined
    }
    open.current = false
    if (!mounted.current) return
    setBusy(false)
    if (result) onSettled?.(result)
    if (result?.ok) {
      setSpent('closing')
      setOutcome(undefined)
      onDone()
      return
    }
    const failure = ANSWERS_SHEET_OUTCOMES[answersFailureCase(result)]
    if (failure.spent) setSpent('final')
    setOutcome(failure.key)
  }, [spent, confirm, words, onChange, onSettled, onDone])

  const changeWord = words(confirm.confirm)
  const keepWord = words(confirm.keep)
  const changeOff = busy || spent !== undefined
  const keepOff = busy || spent === 'closing'
  return (
    <View style={styles.sheet} testID={testIdWithKey('HcpAnswersSheet')}>
      <ThemedText style={styles.title} accessibilityRole="header">
        {words(confirm.title)}
      </ThemedText>
      {confirm.turn === 'on' ? <ConnectNotice text={words(confirm.body)} tone="warn" /> : null}
      <View style={styles.directive} accessible accessibilityLabel={words(confirm.directiveText)}>
        <ThemedText style={styles.directiveText}>{words(confirm.directiveText)}</ThemedText>
      </View>
      {outcome ? <ConnectNotice text={words({ key: outcome })} testID={testIdWithKey('HcpAnswersOutcome')} /> : null}
      <OwnerCheckLine failure={ownerFailure} />
      <View style={styles.buttons}>
        <TouchableOpacity
          style={[styles.button, styles.keep, keepOff && styles.off]}
          onPress={onKeep}
          disabled={keepOff}
          testID={testIdWithKey('HcpAnswersKeep')}
          accessibilityRole="button"
          accessibilityLabel={keepWord}
          accessibilityState={{ disabled: keepOff }}
        >
          <ThemedText style={styles.keepText}>{keepWord}</ThemedText>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.button, styles.change, changeOff && styles.off]}
          onPress={change}
          disabled={changeOff}
          testID={testIdWithKey('HcpAnswersConfirm')}
          accessibilityRole="button"
          accessibilityLabel={changeWord}
          accessibilityState={{ disabled: changeOff, busy }}
        >
          {busy ? (
            <ActivityIndicator color={AGENT_COLORS.primary} />
          ) : (
            <ThemedText style={styles.changeText}>{changeWord}</ThemedText>
          )}
        </TouchableOpacity>
      </View>
    </View>
  )
}

export default HcpAnswersSheet
