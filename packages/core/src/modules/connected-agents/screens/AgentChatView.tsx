/**
 * The agent chat (plan §3.5, §6, §7.9; frames 27 and 28): a view from props, over fb-C4's `useAgentChat(agentId)`
 * (the route's container, `screens/agents/AgentChatScreen.tsx`, maps the hook to these props).
 *
 * - **The header** is the view's own: back, the robot, the name with "AI agent", and "Belongs to {owner}" (frame 27),
 *   left out when no owner's name is given. The navigator's header is hidden for this screen.
 * - **The bubbles** are plain, like a person's chat: only the header differs (§6). Mine on the right, the agent's on
 *   the left, each with its time.
 * - **The mention reports** (backlog 3 B2 = (a), Part T5; frame 27): each is its own line, centred among the bubbles
 *   by its time, in Keyring's words (`mentionReportLines`: "<member> mentioned you in <room>.", with a count when there
 *   were several, and "Sent the fixed reply to <member> in <room>." when it was). Never a bubble, never on either side,
 *   with no sender: the member did not write it and the agent's words are not in it.
 * - **What a sent message shows** (the accepted-wording brief of 2026-12-01, part 2): one line under the newest
 *   message the person sent, and under that one only, drawn from that send's delivery state ({@link DELIVERY_KEY}):
 *   "Sending…", "Sent", "Waiting to send", or "Not sent". "Sent" is the carrier's `sent` and nothing else: the
 *   message is at the mediator, not that the agent has it, so it is never "Delivered" or "Read". "Try again" is a
 *   link beside "Not sent" for `notSent` only (the hook offers no retry for a refusal), and one press is one retry.
 * - **The states** (frame 28), each with its own words, never a generic failure:
 *   - `notConnected`: a strip under the header saying the agent has not answered: "yet" while the chat holds no
 *     message received from it, "in a while" once it does. Never that the agent "isn't running": Keyring cannot tell
 *     a closed session from a busy one. The composer stays (the message waits for the agent);
 *   - `stopped` (20 with no reply): "Waiting for your session" above the composer, and the composer disabled;
 *   - `versionMismatch`: its line in place of the composer;
 *   - `waiting`: no line; the messages show.
 *
 * @module connected-agents/screens/AgentChatView
 */
import React, { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FlatList, Pressable, StyleSheet, TextInput, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { useMeasuredKeyboardOffset } from '../../trust-tasks/screens/keyboardOffset'
import { type MentionReport, mentionReportLines } from '../chat/mentionReport'
import { AgentAvatar, AgentTag } from '../components/AgentMark'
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
  name: string
  /** The persona the agent belongs to. With none, "Belongs to" is left out rather than drawn with no name. */
  ownerName?: string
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
  onSend: (text: string) => void
  /** "Try again" on a message not sent. Left out, no link is drawn. One press calls it once, until it settles. */
  onRetry?: (id: string) => Promise<unknown> | void
  formatTime: (iso: string) => string
  /** The header's back arrow (the navigator's header is hidden for this screen). */
  onBack: () => void
}

const BUBBLE_MINE = AGENT_COLORS.primary
const BUBBLE_THEIRS = '#FFFFFF'
const BUBBLE_EDGE = '#D3CCD3'
const BACKGROUND = '#F4F4F4'

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: BACKGROUND },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: AGENT_COLORS.primary,
  },
  back: { padding: 4 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  name: { fontFamily: 'SourceSans3-Bold', fontSize: 20, color: '#FFFFFF' },
  owner: { fontSize: 15, color: '#FFFFFF' },
  tagOnDark: { backgroundColor: '#FFFFFF', borderRadius: 7 },
  unreachable: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 8,
    backgroundColor: AGENT_COLORS.warnBg,
    borderBottomWidth: 1,
    borderBottomColor: '#E8B64A',
  },
  unreachableText: { fontFamily: 'SourceSans3-Bold', fontSize: 16, color: AGENT_COLORS.warnText },
  unreachableWords: { flexShrink: 1, gap: 2 },
  unreachableNext: { fontFamily: 'SourceSans3-Regular', fontSize: 15, color: AGENT_COLORS.warnText },
  list: { flexGrow: 1, justifyContent: 'flex-end', padding: 12, gap: 10 },
  bubbleRow: { gap: 2 },
  bubble: { maxWidth: '78%', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 18 },
  mine: { alignSelf: 'flex-end', backgroundColor: BUBBLE_MINE },
  theirs: { alignSelf: 'flex-start', backgroundColor: BUBBLE_THEIRS, borderWidth: 1, borderColor: BUBBLE_EDGE },
  mineText: { fontSize: 17, color: '#FFFFFF' },
  theirsText: { fontSize: 17, color: AGENT_COLORS.text },
  time: { fontSize: 12, color: AGENT_COLORS.muted },
  delivery: { flexDirection: 'row', alignSelf: 'flex-end', alignItems: 'center', gap: 4 },
  deliveryText: { fontSize: 13, color: AGENT_COLORS.muted },
  deliveryFailed: { color: AGENT_COLORS.danger },
  deliveryLink: { fontFamily: 'SourceSans3-Bold', fontSize: 13, color: AGENT_COLORS.danger },
  timeMine: { alignSelf: 'flex-end' },
  timeTheirs: { alignSelf: 'flex-start' },
  waiting: {
    alignSelf: 'center',
    marginVertical: 8,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: AGENT_COLORS.quietBg,
  },
  waitingText: { fontSize: 15, color: AGENT_COLORS.quietText },
  // Frame 27: a quiet pill in the middle, as the waiting line, with no time and no sender.
  report: {
    alignSelf: 'center',
    maxWidth: '88%',
    gap: 2,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: AGENT_COLORS.quietBg,
  },
  reportText: { fontSize: 15, color: AGENT_COLORS.quietText, textAlign: 'center' },
  composer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: BUBBLE_EDGE,
    backgroundColor: '#FFFFFF',
  },
  input: {
    flex: 1,
    minHeight: 40,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: BUBBLE_EDGE,
    borderRadius: 20,
    fontSize: 17,
    color: AGENT_COLORS.text,
  },
  inputOff: { backgroundColor: BACKGROUND, color: AGENT_COLORS.disabled },
  send: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  versionMismatch: { padding: 16, borderTopWidth: 1, borderTopColor: BUBBLE_EDGE, backgroundColor: '#FFFFFF' },
  versionMismatchText: { fontSize: 15, color: AGENT_COLORS.text, textAlign: 'center' },
})

const AgentChatView: React.FC<AgentChatViewProps> = ({
  name,
  ownerName,
  messages,
  reports,
  state,
  heardFromAgent,
  stopped,
  onSend,
  onRetry,
  formatTime,
  onBack,
}) => {
  const { t } = useTranslation()
  const items = useMemo(() => chatItems(messages, reports ?? []), [messages, reports])
  // The composer rides above the keyboard (run 1 on 283, F4: the keyboard covered it). As in a room's chat
  // (`Room.tsx`): keyboard-controller's view, which lifts on Android too, by where its parent starts on screen,
  // measured. This screen hides the navigator's header and draws its own, so there is no header height to start from.
  const keyboard = useMeasuredKeyboardOffset(0)
  // The newest message the person sent: the one message that carries the delivery line. A line Keyring sent itself
  // is not the person's, so it does not take that place from the message before it.
  const newestMine = useMemo(() => [...messages].reverse().find((m) => m.mine && !m.byKeyring)?.id, [messages])
  // A retry on its way: a second press on the link sends nothing more until it has settled.
  const retrying = useRef(new Set<string>())
  const retry = (id: string) => {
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
  }
  const [text, setText] = useState('')
  // Stopped at 20: nothing more is sent until the agent answers, so the composer takes nothing.
  const composerOff = stopped
  const canSend = !composerOff && text.trim().length > 0
  const send = () => {
    if (!canSend) return
    onSend(text.trim())
    setText('')
  }

  return (
    <View style={styles.screen} testID={testIdWithKey('AgentChat')}>
      <View style={styles.header} testID={testIdWithKey('AgentChatHeader')}>
        <Pressable
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel={t('Global.Back')}
          testID={testIdWithKey('AgentChatBack')}
          hitSlop={8}
          style={styles.back}
        >
          <Icon name="arrow-left" size={26} color="#FFFFFF" />
        </Pressable>
        <AgentAvatar size={44} />
        <View style={{ flex: 1, gap: 2 }}>
          <View style={styles.nameRow}>
            <ThemedText style={styles.name} accessibilityRole="header">
              {name}
            </ThemedText>
            <View style={styles.tagOnDark}>
              <AgentTag />
            </View>
          </View>
          {ownerName ? (
            <ThemedText style={styles.owner}>{t('ConnectedAgents.BelongsTo', { owner: ownerName })}</ThemedText>
          ) : null}
        </View>
      </View>

      <KeyboardAvoidingView
        ref={keyboard.ref}
        onLayout={keyboard.onLayout}
        style={{ flex: 1 }}
        behavior="padding"
        keyboardVerticalOffset={keyboard.offset}
      >
        {state === 'notConnected' && heardFromAgent !== undefined ? (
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

        <FlatList
          data={items}
          keyExtractor={(item) => (item.kind === 'message' ? `m ${item.message.id}` : `r ${item.report.id}`)}
          contentContainerStyle={styles.list}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item: listItem }) => {
            if (listItem.kind === 'report') {
              // Keyring's own line: no side, no bubble, no sender (T5).
              return (
                <View style={styles.report} accessible testID={testIdWithKey('AgentChatMentionReport')}>
                  {mentionReportLines(listItem.report, t).map((line) => (
                    <ThemedText key={line} style={styles.reportText}>
                      {line}
                    </ThemedText>
                  ))}
                </View>
              )
            }
            const item = listItem.message
            const lineKey = item.id === newestMine && item.delivery ? DELIVERY_KEY[item.delivery] : undefined
            const failed = item.delivery === 'notSent' || item.delivery === 'refused'
            return (
              <View style={styles.bubbleRow}>
                {/* The bubble, its time and its delivery line are one thing to a screen reader, read in that order.
                  "Try again" stays a control of its own below, so it can still be reached and pressed. */}
                <View
                  accessible
                  accessibilityLabel={[item.text, formatTime(item.at), lineKey ? t(lineKey) : undefined]
                    .filter(Boolean)
                    .join(', ')}
                  style={styles.bubbleRow}
                  testID={testIdWithKey('AgentChatMessage')}
                >
                  <View
                    style={[styles.bubble, item.mine ? styles.mine : styles.theirs]}
                    testID={testIdWithKey('AgentChatBubble')}
                  >
                    <ThemedText style={item.mine ? styles.mineText : styles.theirsText}>{item.text}</ThemedText>
                  </View>
                  <ThemedText style={[styles.time, item.mine ? styles.timeMine : styles.timeTheirs]}>
                    {formatTime(item.at)}
                  </ThemedText>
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
                    {item.delivery === 'notSent' && onRetry ? (
                      <>
                        <ThemedText
                          style={[styles.deliveryText, styles.deliveryFailed]}
                          accessibilityElementsHidden
                          importantForAccessibility="no"
                        >
                          ·
                        </ThemedText>
                        <Pressable
                          onPress={() => retry(item.id)}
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
          }}
          ListFooterComponent={
            stopped && state !== 'versionMismatch' ? (
              <View style={styles.waiting} testID={testIdWithKey('AgentChatState')}>
                <ThemedText style={styles.waitingText}>{t('ConnectedAgents.ChatWaiting')}</ThemedText>
              </View>
            ) : null
          }
        />

        {state === 'versionMismatch' ? (
          <View style={styles.versionMismatch} testID={testIdWithKey('AgentChatState')}>
            <ThemedText style={styles.versionMismatchText}>{t('ConnectedAgents.VersionMismatch')}</ThemedText>
          </View>
        ) : (
          <View style={styles.composer}>
            <TextInput
              style={[styles.input, composerOff && styles.inputOff]}
              value={text}
              onChangeText={setText}
              placeholder={t('Chat.MessagePlaceholder')}
              placeholderTextColor={AGENT_COLORS.disabled}
              editable={!composerOff}
              accessibilityLabel={t('Chat.MessagePlaceholder')}
              accessibilityState={{ disabled: composerOff }}
              testID={testIdWithKey('AgentChatInput')}
              onSubmitEditing={send}
              returnKeyType="send"
            />
            <Pressable
              onPress={send}
              disabled={!canSend}
              accessibilityRole="button"
              accessibilityLabel={t('Global.Send')}
              accessibilityState={{ disabled: !canSend }}
              testID={testIdWithKey('AgentChatSend')}
              style={[styles.send, { backgroundColor: canSend ? AGENT_COLORS.primary : AGENT_COLORS.quietBg }]}
            >
              <Icon name="arrow-up" size={22} color={canSend ? '#FFFFFF' : AGENT_COLORS.disabled} />
            </Pressable>
          </View>
        )}
      </KeyboardAvoidingView>
    </View>
  )
}

export default AgentChatView
