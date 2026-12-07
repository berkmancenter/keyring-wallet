/**
 * A request from the person's own agent, in its chat, to read part of their profile: a card like the suggested note's
 * ("<agent>, your AI agent, asks to read your <what> for <n> hours"), with Approve and Decline. There is no link, no
 * "Name this site" and no number: the person is in their own agent's chat.
 *
 * UI only. The card claims nothing of who asks beyond the chat's agent name and the words its caller passes in, and it
 * calls nothing itself: Approve and Decline are the caller's (`onApprove`, `onDecline`). The caller decides whether a
 * request may be drawn here at all; it must pass only one from an agent whose verified binding names the requester,
 * and its Approve asks the phone's lock (Face ID or fingerprint) before anything is granted. Until that wiring exists,
 * `AgentChatView` draws no card (`ownReadRequestsInChat` is off by default).
 *
 * @module connected-agents/screens/ReadRequestCard
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { AGENT_COLORS } from '../components/agentStyle'

/** One request from the chat's own agent to read part of the profile, as the chat draws it. */
export interface AgentChatViewReadRequest {
  /** The request's id: what Approve and Decline are called with. */
  id: string
  /** When it came (ISO): where it sits among the messages. */
  at: string
  /** What it asks to read, in the person's words (for example "general preferences"). Drawn as given. */
  what: string
  /** For how long, in whole hours. */
  hours: number
  /** What was done with it, once the caller knows. Absent: not yet answered, and the buttons are drawn. */
  settled?: 'approved' | 'declined'
}

/** Names are shown as typed: i18next's escaping would print an apostrophe as &#39;. */
const RAW = { interpolation: { escapeValue: false } }

// As the suggested note's card (`AgentChatView`), so the two read as one kind of thing in the chat.
const styles = StyleSheet.create({
  card: {
    marginHorizontal: 16,
    marginVertical: 8,
    padding: 16,
    gap: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D3CCD3',
    backgroundColor: '#FFFFFF',
  },
  title: { fontFamily: 'SourceSans3-Bold', fontSize: 18, lineHeight: 24, color: AGENT_COLORS.text },
  body: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 21, color: AGENT_COLORS.muted },
  outcome: { fontFamily: 'SourceSans3-Bold', fontSize: 15, lineHeight: 21, color: AGENT_COLORS.text },
  buttons: { flexDirection: 'row', gap: 10 },
  button: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    paddingHorizontal: 10,
  },
  approve: { backgroundColor: AGENT_COLORS.primary },
  approveText: { fontFamily: 'SourceSans3-Bold', fontSize: 16, color: '#FFFFFF' },
  decline: { backgroundColor: '#FFFFFF', borderWidth: 2, borderColor: AGENT_COLORS.primary },
  declineText: { fontFamily: 'SourceSans3-Bold', fontSize: 16, color: AGENT_COLORS.primary },
  off: { opacity: 0.4 },
})

export interface ReadRequestCardProps {
  /** The chat's agent, as the chat names it. */
  name: string
  request: AgentChatViewReadRequest
  /**
   * Approve: the caller asks the phone's lock and grants. `true` when it was approved; `false` (or a failure) leaves
   * the buttons, with a line saying it was not approved. Called once while one is open.
   */
  onApprove: (id: string) => Promise<boolean>
  /** Decline: nothing is granted; the caller records it and passes `settled: 'declined'`. */
  onDecline: (id: string) => void
}

const ReadRequestCard: React.FC<ReadRequestCardProps> = ({ name, request, onApprove, onDecline }) => {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<'approved' | 'notApproved' | undefined>()
  // Once while open: the ref holds before the re-render that disables Approve, so a second press asks nothing more.
  const open = useRef(false)
  const mounted = useRef(true)
  useEffect(
    () => () => {
      mounted.current = false
    },
    []
  )
  const settled = request.settled ?? (outcome === 'approved' ? 'approved' : undefined)
  const approve = useCallback(async () => {
    if (open.current || settled) return
    open.current = true
    setBusy(true)
    let approved = false
    try {
      approved = (await onApprove(request.id)) === true
    } catch {
      approved = false
    }
    open.current = false
    if (!mounted.current) return
    setBusy(false)
    setOutcome(approved ? 'approved' : 'notApproved')
  }, [onApprove, request.id, settled])

  const title = t('ConnectedAgents.OwnReadRequestTitle', { name, what: request.what, count: request.hours, ...RAW })
  return (
    <View style={styles.card} testID={testIdWithKey('AgentChatReadRequest')}>
      <ThemedText style={styles.title} accessibilityRole="header" testID={testIdWithKey('AgentChatReadRequestTitle')}>
        {title}
      </ThemedText>
      {settled ? (
        <ThemedText style={styles.outcome} testID={testIdWithKey('AgentChatReadRequestOutcome')}>
          {t(
            settled === 'approved' ? 'ConnectedAgents.OwnReadRequestApproved' : 'ConnectedAgents.OwnReadRequestDeclined'
          )}
        </ThemedText>
      ) : (
        <>
          <ThemedText style={styles.body}>{t('ConnectedAgents.OwnReadRequestCheck')}</ThemedText>
          {outcome === 'notApproved' ? (
            <ThemedText
              style={styles.outcome}
              accessibilityRole="alert"
              testID={testIdWithKey('AgentChatReadRequestOutcome')}
            >
              {t('ConnectedAgents.OwnReadRequestNotApproved')}
            </ThemedText>
          ) : null}
          <View style={styles.buttons}>
            <TouchableOpacity
              style={[styles.button, styles.approve, busy && styles.off]}
              onPress={approve}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={t('ConnectedAgents.OwnReadRequestApprove')}
              accessibilityState={{ disabled: busy, busy }}
              testID={testIdWithKey('AgentChatReadRequestApprove')}
            >
              {busy ? <ActivityIndicator color="#FFFFFF" style={{ marginRight: 8 }} /> : null}
              <ThemedText style={styles.approveText}>{t('ConnectedAgents.OwnReadRequestApprove')}</ThemedText>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.button, styles.decline, busy && styles.off]}
              onPress={() => onDecline(request.id)}
              // While Approve is open, declining would say nothing of what it came to.
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={t('ConnectedAgents.OwnReadRequestDecline')}
              accessibilityState={{ disabled: busy }}
              testID={testIdWithKey('AgentChatReadRequestDecline')}
            >
              <ThemedText style={styles.declineText}>{t('ConnectedAgents.OwnReadRequestDecline')}</ThemedText>
            </TouchableOpacity>
          </View>
        </>
      )}
    </View>
  )
}

export default ReadRequestCard
