import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../../utils/testable'
import { AGENT_COLORS } from '../../components/agentStyle'
import ConnectNotice from '../../components/ConnectNotice'
import type { HalfState } from '../rows'

import { LinkedHalfLines } from './LinkedParts'

const DONE_TEXT = '#1F4A1A'

/** Names are shown as typed: i18next's escaping would print an apostrophe as &#39; (as the agent list does). */
const RAW = { interpolation: { escapeValue: false } }

// As the HCP sheet (hcp/screens/HcpRevokeSheet, canvas frame 54): 16 pt sides, a 22 pt title, a 17 pt body, and two
// full-width 52 pt buttons, "Revoke" filled in the danger red and "Keep" outlined in Keyring's purple.
const styles = StyleSheet.create({
  sheet: { gap: 16, paddingHorizontal: 16, paddingTop: 20, paddingBottom: 16 },
  title: { fontFamily: 'SourceSans3-Bold', fontSize: 22, lineHeight: 28, color: AGENT_COLORS.text },
  body: { fontFamily: 'SourceSans3-Regular', fontSize: 17, lineHeight: 24, color: AGENT_COLORS.text },
  buttons: { gap: 12 },
  button: { minHeight: 52, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  revoke: { backgroundColor: AGENT_COLORS.danger },
  revokeText: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: '#FFFFFF' },
  keep: { backgroundColor: '#FFFFFF', borderWidth: 2, borderColor: AGENT_COLORS.primary },
  keepText: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: AGENT_COLORS.primary },
  // The green of HcpNoticeLine's "told" (canvas frame 55): both halves ended.
  done: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'flex-start',
    borderWidth: 1.5,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: '#EEF6EA',
    borderColor: '#7FB27A',
  },
  doneText: { flex: 1, fontFamily: 'SourceSans3-Bold', fontSize: 17, lineHeight: 23, color: DONE_TEXT },
})

/** What one Revoke of both halves came to. */
export type LinkedRevokeAnswer = { grant: HalfState; entry: HalfState }

/** What the sheet shows after a Revoke: both ended, a half that did not, or a Revoke that threw. */
type Outcome = { kind: 'done' } | { kind: 'halves'; answer: LinkedRevokeAnswer } | { kind: 'failed' }

export interface LinkedRevokeSheetProps {
  /** The name the person gave the agent. */
  name: string
  /**
   * "Revoke" and "Try again": revokes both halves and answers where each stands. The wiring passes the combined
   * Revoke (section 1.2), which retries only a half that has not ended; this view never imports it.
   */
  onRevoke: () => Promise<LinkedRevokeAnswer>
  /** "Keep": closes the sheet; nothing changes. */
  onKeep: () => void
  /** "Done", once both halves ended: the caller closes the sheet. */
  onDone: () => void
}

/**
 * One Revoke for both halves of an agent linked both ways (plan §11 Q11; 2026-12-01-bam-3.md sections 1.2 and 4.2):
 * "Revoke "<name>"?", a line that says both halves end, "Revoke" and "Keep". The contents only: the caller presents
 * it in a bottom sheet.
 *
 * - Both halves ended: "Revoked." with "Done".
 * - A half did not end: a line for each half that did not, and "Try again" in place of "Revoke".
 * - The Revoke threw: a short line, and "Try again".
 *
 * One Revoke at a time: while one is open, both buttons are off and a second press sends nothing.
 */
const LinkedRevokeSheet: React.FC<LinkedRevokeSheetProps> = ({ name, onRevoke, onKeep, onDone }) => {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<Outcome | undefined>()
  // The state above turns the buttons off; the ref stops a second press that lands before the re-render.
  const open = useRef(false)
  const mounted = useRef(true)
  useEffect(
    () => () => {
      mounted.current = false
    },
    []
  )

  const revoke = useCallback(async () => {
    if (open.current) return
    open.current = true
    setBusy(true)
    let answer: LinkedRevokeAnswer | undefined
    try {
      answer = await onRevoke()
    } catch {
      answer = undefined
    }
    open.current = false
    if (!mounted.current) return
    setBusy(false)
    if (!answer) setOutcome({ kind: 'failed' })
    else if (answer.grant === 'ended' && answer.entry === 'ended') setOutcome({ kind: 'done' })
    else setOutcome({ kind: 'halves', answer })
  }, [onRevoke])

  const done = outcome?.kind === 'done'
  const again = outcome !== undefined && !done
  const pressWord = again ? t('ConnectedAgents.TryAgain') : t('ConnectedAgents.Revoke')
  const keepWord = t('ConnectedAgents.Keep')
  const doneWord = t('Global.Done')
  const doneLine = t('LinkedAgents.RevokeDone', { name, ...RAW })
  return (
    <View style={styles.sheet} testID={testIdWithKey('LinkedRevokeSheet')}>
      <ThemedText style={styles.title} accessibilityRole="header">
        {t('ConnectedAgents.RevokeTitle', { name, ...RAW })}
      </ThemedText>
      <ThemedText style={styles.body}>{t('LinkedAgents.RevokeBody')}</ThemedText>
      {outcome?.kind === 'done' ? (
        <View style={styles.done} accessible accessibilityLabel={doneLine} testID={testIdWithKey('LinkedRevokeDone')}>
          <Icon name="check" size={22} color={DONE_TEXT} accessibilityElementsHidden />
          <ThemedText style={styles.doneText}>{doneLine}</ThemedText>
        </View>
      ) : null}
      {outcome?.kind === 'halves' ? (
        <LinkedHalfLines grant={outcome.answer.grant} entry={outcome.answer.entry} />
      ) : null}
      {outcome?.kind === 'failed' ? (
        <ConnectNotice text={t('LinkedAgents.RevokeFailed')} tone="warn" testID={testIdWithKey('LinkedRevokeFailed')} />
      ) : null}
      <View style={styles.buttons}>
        {done ? (
          <TouchableOpacity
            style={[styles.button, styles.keep]}
            onPress={onDone}
            testID={testIdWithKey('LinkedRevokeClose')}
            accessibilityRole="button"
            accessibilityLabel={doneWord}
          >
            <ThemedText style={styles.keepText}>{doneWord}</ThemedText>
          </TouchableOpacity>
        ) : (
          <>
            <TouchableOpacity
              style={[styles.button, styles.revoke]}
              onPress={revoke}
              disabled={busy}
              testID={again ? testIdWithKey('LinkedRevokeTryAgain') : testIdWithKey('LinkedRevokeConfirm')}
              accessibilityRole="button"
              accessibilityLabel={pressWord}
              accessibilityState={{ disabled: busy, busy }}
            >
              {busy ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <ThemedText style={styles.revokeText}>{pressWord}</ThemedText>
              )}
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.button, styles.keep]}
              onPress={onKeep}
              disabled={busy}
              testID={testIdWithKey('LinkedRevokeKeep')}
              accessibilityRole="button"
              accessibilityLabel={keepWord}
              accessibilityState={{ disabled: busy }}
            >
              <ThemedText style={styles.keepText}>{keepWord}</ThemedText>
            </TouchableOpacity>
          </>
        )}
      </View>
    </View>
  )
}

export default LinkedRevokeSheet
