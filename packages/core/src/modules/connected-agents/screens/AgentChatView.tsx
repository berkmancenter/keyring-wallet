/**
 * The agent chat (plan §3.5, §6, §7.9; canvas frames 10b and 10c): a view from props, over fb-C4's
 * `useAgentChat(agentId)` (the route's container, `screens/agents/AgentChatScreen.tsx`, maps the hook to these props).
 *
 * **The contact chat's view, reused (run 1 on 283, F3).** The list, the day markers, the bubbles and the composer are
 * the contact chat's own (`screens/Chat.tsx`): `GiftedChat` with the shared `renderInputToolbar`, `renderComposer` and
 * `renderSend`, `renderDayPill`, and `ChatMessage`'s bubbles. The header is the stack's, drawn by the screen with
 * `AgentChatHeaderTitle` (the robot, the name, "AI agent", "Belongs to {owner}"), as a contact chat's is. Left out, as
 * an agent chat has none of them in P0: photos, the camera, emoji, the "+" actions, reactions and replies.
 *
 * - **The mention reports** (backlog 3 B2 = (a), Part T5): each is Keyring's own line, centred among the messages by its
 *   time, drawn as the contact chat draws a system line (`ChatMessage`, `kind: 'system'`), in Keyring's words
 *   (`mentionReportLines`). Never a bubble, never on either side, with no sender.
 * - **What a sent message shows** (the accepted-wording brief of 2026-12-01, part 2): one line under the newest message
 *   the person sent, and under that one only, drawn from that send's delivery state ({@link DELIVERY_KEY}):
 *   "Sending…", "Sent", "Waiting to send", or "Not sent". "Sent" is the carrier's `sent` and nothing else. "Try again"
 *   is a link beside "Not sent" for `notSent` only, and one press is one retry.
 * - **A changed key**: when the agent's record says its key changed, a strip above the messages says so, in the words
 *   of the list row and the details (`ConnectedAgents.KeyChanged`), and the "not answered" strip is not drawn.
 * - **The states** (frame 10c, with #1332's and #1368's words):
 *   - `notConnected`: a strip above the messages saying the agent has not answered, "yet" or "in a while", and where it
 *     answers. Never that it "isn't running" nor "Not connected right now". The composer stays;
 *   - `stopped` (20 with no reply): "Waiting for your session" under the messages, and the composer disabled;
 *   - `versionMismatch`: its line in place of the composer;
 *   - `waiting`: no line; the messages show.
 * - **The keyboard**: GiftedChat's own avoider (`Chat.tsx`'s note explains why there is never a second one around it),
 *   offset by where GiftedChat starts on screen, measured (`useMeasuredKeyboardOffset`, as a room does). The contact
 *   chat opens on the root stack, where the header's height is that place; this chat opens inside a tab, under the
 *   tabs' safe area and banners, where the header's height leaves them out, and the keyboard covered the message box
 *   (283.4, iPhone).
 *
 * @module connected-agents/screens/AgentChatView
 */
import React, { useCallback, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'
import { GiftedChat, type MessageProps } from 'react-native-gifted-chat'
import { SafeAreaView } from 'react-native-safe-area-context'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { renderComposer, renderInputToolbar, renderSend } from '../../../components/chat'
import { ChatMessage, type ExtendedChatMessage } from '../../../components/chat/ChatMessage'
import { renderDayPill } from '../../../components/chat/DayPill'
import { ThemedText } from '../../../components/texts/ThemedText'
import { useTheme } from '../../../contexts/theme'
import { useMeasuredKeyboardOffset } from '../../trust-tasks/screens/keyboardOffset'
import { Role } from '../../../types/chat'
import { testIdWithKey } from '../../../utils/testable'
import { type MentionReport, mentionReportLines } from '../chat/mentionReport'
import { AGENT_COLORS } from '../components/agentStyle'

/** Where a message the person sent stands, as the chat hook gives it (`AgentChatDelivery`). */
export type AgentChatViewDelivery = 'sending' | 'sent' | 'paced' | 'refused' | 'notSent'

/**
 * The words for each delivery state. A record over the type, so a new state fails the type check here instead of
 * showing nothing. A refusal and a message not sent read the same; only the second is offered again.
 */
export const DELIVERY_KEY: Readonly<Record<AgentChatViewDelivery, string>> = {
  sending: 'ConnectedAgents.ChatSending',
  sent: 'ConnectedAgents.ChatSent',
  paced: 'ConnectedAgents.ChatPaced',
  notSent: 'ConnectedAgents.ChatNotSent',
  refused: 'ConnectedAgents.ChatNotSent',
}

/** One message as the view draws it: `at` is an ISO instant, formatted by `formatTime`. */
export interface AgentChatViewMessage {
  id: string
  mine: boolean
  text: string
  at: string
  /** Where a message the person sent stands. Absent on a received one, and on one with no delivery recorded. */
  delivery?: AgentChatViewDelivery
  /** A line Keyring sent itself, not one the person wrote: it never carries the delivery line, nor takes its place. */
  byKeyring?: boolean
}

/** One mention report as the view draws it (T5): the parsed report, its envelope id, and when it came (ISO). */
export interface AgentChatViewReport extends MentionReport {
  id: string
  at: string
}

type ChatItem = { kind: 'message'; message: AgentChatViewMessage } | { kind: 'report'; report: AgentChatViewReport }

/**
 * The messages and the reports as one list, by time. Each list is oldest first; at the same instant a message comes
 * before a report, so a report never sits above what it arrived after.
 */
function chatItems(messages: readonly AgentChatViewMessage[], reports: readonly AgentChatViewReport[]): ChatItem[] {
  const items: ChatItem[] = []
  let r = 0
  for (const message of messages) {
    const at = Date.parse(message.at)
    while (r < reports.length && Date.parse(reports[r].at) < at) items.push({ kind: 'report', report: reports[r++] })
    items.push({ kind: 'message', message })
  }
  while (r < reports.length) items.push({ kind: 'report', report: reports[r++] })
  return items
}

export type AgentChatViewState = 'connected' | 'waiting' | 'notConnected' | 'versionMismatch'

export interface AgentChatViewProps {
  /** The agent's name, as the strip says it. The header, the name's other place, is the stack's (the screen's). */
  name: string
  /** Oldest first. */
  messages: AgentChatViewMessage[]
  /** The agent's mention reports, oldest first (T5). Absent or empty: none is drawn. */
  reports?: AgentChatViewReport[]
  state: AgentChatViewState
  /**
   * Whether the chat holds a message received from the agent: which of the two `notConnected` sentences is drawn.
   * The container reads the chat's received messages for it, not the record's last reply, which also counts the
   * pairing's acceptance. Undefined while the chat has not been read: not known is not "none", so no strip is drawn.
   */
  heardFromAgent?: boolean
  /** Stopped at 20 messages with no reply. */
  stopped: boolean
  /** The agent's record says its key changed: its own strip is drawn, in place of the "not answered" one. */
  keyChanged?: boolean
  onSend: (text: string) => void
  /** "Try again" on a message not sent. Left out, no link is drawn. One press calls it once, until it settles. */
  onRetry?: (id: string) => Promise<unknown> | void
  /** A message's time, for a screen reader's label of it. The bubble draws its own, as a contact chat's does. */
  formatTime: (iso: string) => string
  /** The stack header's height: the keyboard avoider's offset until GiftedChat's place on screen is measured. */
  keyboardOffset?: number
}

const BACKGROUND = '#F5F5F5'

/** Names are shown as typed: i18next's escaping would print an apostrophe as &#39; (as the details do). */
const RAW = { interpolation: { escapeValue: false } }

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: BACKGROUND },
  chat: { flex: 1 },
  unreachable: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
    backgroundColor: AGENT_COLORS.warnBg,
    borderBottomWidth: 1,
    borderBottomColor: '#E8B64A',
  },
  unreachableText: { fontFamily: 'SourceSans3-Bold', fontSize: 16, color: AGENT_COLORS.warnText },
  unreachableWords: { flexShrink: 1, gap: 2 },
  unreachableNext: { fontFamily: 'SourceSans3-Regular', fontSize: 15, color: AGENT_COLORS.warnText },
  keyChangedText: { flexShrink: 1 },
  delivery: { flexDirection: 'row', alignSelf: 'flex-end', alignItems: 'center', gap: 4, marginRight: 12 },
  deliveryText: { fontSize: 13, color: AGENT_COLORS.muted },
  deliveryFailed: { color: AGENT_COLORS.danger },
  deliveryLink: { fontFamily: 'SourceSans3-Bold', fontSize: 13, color: AGENT_COLORS.danger },
  waiting: {
    alignSelf: 'center',
    marginVertical: 8,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: AGENT_COLORS.quietBg,
  },
  waitingText: { fontSize: 15, color: AGENT_COLORS.quietText },
  versionMismatch: { padding: 16, borderTopWidth: 1, borderTopColor: '#D3CCD3', backgroundColor: '#FFFFFF' },
  versionMismatchText: { fontSize: 15, color: AGENT_COLORS.text, textAlign: 'center' },
})

/** One row as GiftedChat holds it: the contact chat's message, with the agent chat's own item beside it. */
type AgentGiftedMessage = ExtendedChatMessage & { agentItem: ChatItem }

const AgentChatView: React.FC<AgentChatViewProps> = ({
  name,
  messages,
  reports,
  state,
  heardFromAgent,
  stopped,
  keyChanged = false,
  onSend,
  onRetry,
  formatTime,
  keyboardOffset = 0,
}) => {
  const { t } = useTranslation()
  const { ChatTheme: theme } = useTheme()
  const items = useMemo(() => chatItems(messages, reports ?? []), [messages, reports])
  // The newest message the person sent: the one message that carries the delivery line. A line Keyring sent itself
  // is not the person's, so it does not take that place from the message before it.
  const newestMine = useMemo(() => [...messages].reverse().find((m) => m.mine && !m.byKeyring)?.id, [messages])
  // A retry on its way: a second press on the link sends nothing more until it has settled.
  const retrying = useRef(new Set<string>())
  const retry = useCallback(
    (id: string) => {
      if (!onRetry || retrying.current.has(id)) return
      retrying.current.add(id)
      let asked: Promise<unknown> | void
      try {
        asked = onRetry(id)
      } catch {
        asked = undefined
      }
      void Promise.resolve(asked)
        .catch(() => undefined)
        .finally(() => retrying.current.delete(id))
    },
    [onRetry]
  )
  // Stopped at 20: nothing more is sent until the agent answers, so the composer takes nothing.
  const composerOff = stopped
  // keyboard-controller lifts the avoider by where it starts on screen. GiftedChat draws its avoider at its own top, so
  // that place is the view around GiftedChat's, measured each time the avoider is laid out: below the header, the
  // strip, and in a tab the tabs' safe area and banners, none of which the header's height counts. The view is
  // measured, not the avoider, which moves itself up while the keyboard is open.
  const keyboard = useMeasuredKeyboardOffset(keyboardOffset)
  const strip = !keyChanged && state === 'notConnected' && heardFromAgent !== undefined

  // GiftedChat lists newest first. Each message is the contact chat's, drawn by its bubble; a report is a system line.
  const gifted = useMemo<AgentGiftedMessage[]>(
    () =>
      [...items].reverse().map((item) =>
        item.kind === 'message'
          ? {
              _id: `m ${item.message.id}`,
              text: item.message.text,
              createdAt: new Date(item.message.at),
              user: { _id: item.message.mine ? Role.me : Role.them },
              // The contact chat's text styles (chat-messages.tsx): ChatMessage draws the text through renderEvent, so
              // the bubble's own textStyle never reaches it, and an unstyled text is dark on the purple bubble.
              renderEvent: () => (
                <ThemedText
                  style={item.message.mine ? theme.rightText : theme.leftText}
                  testID={testIdWithKey('AgentChatBubble')}
                >
                  {item.message.text}
                </ThemedText>
              ),
              agentItem: item,
            }
          : {
              _id: `r ${item.report.id}`,
              text: mentionReportLines(item.report, t).join(' '),
              createdAt: new Date(item.report.at),
              user: { _id: Role.them },
              kind: 'system',
              renderEvent: () => <></>,
              agentItem: item,
            }
      ),
    [items, t, theme]
  )

  const renderMessage = useCallback(
    (props: MessageProps<AgentGiftedMessage>) => {
      const current = props.currentMessage
      if (!current) return <></>
      // The contact chat's renderer takes its own message type; ours only adds `agentItem`, which it never reads.
      const asContact = props as unknown as MessageProps<ExtendedChatMessage>
      const item = current.agentItem
      if (item.kind === 'report') {
        // Keyring's own line (T5): the contact chat's system line, one for each of its sentences, read as one thing.
        return (
          <View accessible testID={testIdWithKey('AgentChatMentionReport')}>
            {mentionReportLines(item.report, t).map((line) => (
              <ChatMessage key={line} messageProps={{ ...asContact, currentMessage: { ...current, text: line } }} />
            ))}
          </View>
        )
      }
      const message = item.message
      const lineKey = message.id === newestMine && message.delivery ? DELIVERY_KEY[message.delivery] : undefined
      const failed = message.delivery === 'notSent' || message.delivery === 'refused'
      return (
        <View>
          {/* The bubble, its time and its delivery line are one thing to a screen reader, read in that order. "Try
              again" stays a control of its own below, so it can still be reached and pressed. */}
          <View
            accessible
            accessibilityLabel={[message.text, formatTime(message.at), lineKey ? t(lineKey) : undefined]
              .filter(Boolean)
              .join(', ')}
            testID={testIdWithKey('AgentChatMessage')}
          >
            <ChatMessage messageProps={asContact} />
          </View>
          {lineKey ? (
            <View style={styles.delivery} testID={testIdWithKey('AgentChatDelivery')}>
              {/* Already read with the message above: hidden here, so it is not read twice. */}
              <ThemedText
                style={[styles.deliveryText, failed ? styles.deliveryFailed : null]}
                accessibilityElementsHidden
                importantForAccessibility="no"
              >
                {t(lineKey)}
              </ThemedText>
              {message.delivery === 'notSent' && onRetry ? (
                <>
                  <ThemedText
                    style={[styles.deliveryText, styles.deliveryFailed]}
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                  >
                    ·
                  </ThemedText>
                  <Pressable
                    onPress={() => retry(message.id)}
                    hitSlop={14}
                    accessibilityRole="button"
                    accessibilityLabel={t('ConnectedAgents.TryAgain')}
                    testID={testIdWithKey('AgentChatRetry')}
                  >
                    <ThemedText style={styles.deliveryLink}>{t('ConnectedAgents.TryAgain')}</ThemedText>
                  </Pressable>
                </>
              ) : null}
            </View>
          ) : null}
        </View>
      )
    },
    [newestMine, formatTime, onRetry, retry, t]
  )

  return (
    <SafeAreaView edges={['bottom', 'left', 'right']} style={styles.screen} testID={testIdWithKey('AgentChat')}>
      {keyChanged ? (
        <View
          style={styles.unreachable}
          accessible
          accessibilityRole="alert"
          testID={testIdWithKey('AgentChatKeyChanged')}
        >
          <Icon name="alert-outline" size={18} color={AGENT_COLORS.warnText} accessibilityElementsHidden />
          <ThemedText style={[styles.unreachableText, styles.keyChangedText]}>
            {t('ConnectedAgents.KeyChanged', { name, ...RAW })}
          </ThemedText>
        </View>
      ) : null}
      {strip ? (
        <View style={styles.unreachable} testID={testIdWithKey('AgentChatState')}>
          <Icon name="clock-outline" size={18} color={AGENT_COLORS.warnText} />
          <View style={styles.unreachableWords}>
            <ThemedText style={styles.unreachableText}>
              {t(heardFromAgent ? 'ConnectedAgents.ChatNotAnsweredInAWhile' : 'ConnectedAgents.ChatNotAnsweredYet', {
                name,
              })}
            </ThemedText>
            {/* The way forward, without saying the session is closed, which Keyring cannot tell (run 1, F5). */}
            <ThemedText style={styles.unreachableNext}>{t('ConnectedAgents.ChatWhereItAnswers')}</ThemedText>
          </View>
        </View>
      ) : null}
      <View ref={keyboard.ref} style={styles.chat} collapsable={false}>
        <GiftedChat<AgentGiftedMessage>
          // The contact chat's avoider (Chat.tsx), never a second one around it, by the measured offset.
          keyboardAvoidingViewProps={{ keyboardVerticalOffset: keyboard.offset, onLayout: keyboard.onLayout }}
          messages={gifted}
          user={{ _id: Role.me }}
          renderAvatar={() => null}
          renderDay={renderDayPill}
          renderMessage={renderMessage}
          renderInputToolbar={(props) =>
            state === 'versionMismatch' ? (
              <View style={styles.versionMismatch} testID={testIdWithKey('AgentChatState')}>
                <ThemedText style={styles.versionMismatchText}>{t('ConnectedAgents.VersionMismatch')}</ThemedText>
              </View>
            ) : (
              renderInputToolbar(props, theme)
            )
          }
          // No emoji button, no camera, no "+": an agent chat carries text only in P0.
          renderComposer={(props) => renderComposer(props, theme, t('Chat.MessagePlaceholder'), composerOff)}
          // Stopped: Send is drawn greyed and sends nothing, so it never clears what was typed before the stop.
          renderSend={(props) => renderSend(composerOff ? { ...props, text: '' } : props, theme)}
          // The field keeps the agent chat's own id, which the tests and the screen catalogue read.
          textInputProps={{ testID: testIdWithKey('AgentChatInput') }}
          onSend={(sent) => {
            const text = sent[0]?.text?.trim()
            if (text && !composerOff) onSend(text)
          }}
          renderChatFooter={() =>
            stopped && state !== 'versionMismatch' ? (
              <View style={styles.waiting} testID={testIdWithKey('AgentChatState')}>
                <ThemedText style={styles.waitingText}>{t('ConnectedAgents.ChatWaiting')}</ThemedText>
              </View>
            ) : null
          }
          listProps={{ keyboardShouldPersistTaps: 'handled', style: { backgroundColor: BACKGROUND } }}
        />
      </View>
    </SafeAreaView>
  )
}

export default AgentChatView
