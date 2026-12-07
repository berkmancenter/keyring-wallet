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
 * - **The suggested notes** (plugin #110, `chat/suggestNote.ts`): each is a card among the messages, right after the
 *   agent's reply it came with, or by its time when no reply came soon after it ({@link chatItems}), with the agent's
 *   words, who will be able to read them, and "Add" / "Don't add", in the bridge's words (`AddToProfileSheet`).
 *   Tapping the words opens that sheet to change them first. Nothing is written before "Add", which is the
 *   container's `onAddSuggestion` ("Add a note"'s own save); its answer is said on the card. Where the VTA does not
 *   serve the profile, the card says so and offers no "Add"; while that is not known yet, it offers neither. One
 *   added says so in place of its buttons; one the person chose not to add is not drawn.
 * - **What a sent message shows** (the accepted-wording brief of 2026-12-01, part 2): one line under the newest message
 *   the person sent, and under that one only, drawn from that send's delivery state ({@link DELIVERY_KEY}):
 *   "Sending…", "Sent", "Waiting to send", or "Not sent". "Sent" is the carrier's `sent` and nothing else. "Try again"
 *   is a link beside "Not sent" for `notSent` only, and one press is one retry.
 * - **A changed key**: when the agent's record says its key changed, a strip above the messages says so, in the words
 *   of the list row and the details (`ConnectedAgents.KeyChanged`), and the "not answered" strip is not drawn.
 * - **The states** (frame 10c, with #1332's and #1368's words):
 *   - `notConnected`: a strip above the messages saying the agent has not answered, "yet" or "in a while", and where it
 *     answers. Never that it "isn't running" nor "Not connected right now". The composer stays. Not drawn while
 *     `quietGrace` (a new pairing's agent, never heard from yet: the hook's own);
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
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Pressable, StyleSheet, TouchableOpacity, View } from 'react-native'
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
import type { HcpAddMemoryResult } from '../hcp/newMemory'

import { type AddToProfileOutcome, addToProfileOutcome } from './AddToProfileSheet'
import ReadRequestCard, { type AgentChatViewReadRequest } from './ReadRequestCard'

export type { AgentChatViewReadRequest } from './ReadRequestCard'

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

/** One suggested note as the view draws it: the agent's words, its envelope id, when it came (ISO), what was done. */
export interface AgentChatViewSuggestion {
  id: string
  at: string
  text: string
  settled?: 'added' | 'dismissed'
}

/**
 * Whether a suggestion can be added here: `offered`, the VTA serves the profile; `notServed`, it does not (the card
 * says so, with no "Add"); `checking`, not known yet (neither is drawn).
 */
export type AgentChatViewProfile = 'offered' | 'notServed' | 'checking'

/** One row of the chat: a message, a mention report, a suggested note or the agent's request to read the profile. */
export type ChatItem =
  | { kind: 'message'; message: AgentChatViewMessage }
  | { kind: 'report'; report: AgentChatViewReport }
  | { kind: 'suggestion'; suggestion: AgentChatViewSuggestion }
  | { kind: 'readRequest'; request: AgentChatViewReadRequest }

type KeyringItem = Exclude<ChatItem, { kind: 'message' }>

const itemAt = (item: KeyringItem) =>
  Date.parse(
    item.kind === 'report' ? item.report.at : item.kind === 'readRequest' ? item.request.at : item.suggestion.at
  )

/**
 * How long after a suggestion the agent's next message still counts as the reply it came with. The agent's plugin
 * sends the suggestion during its turn, before its words, so by time alone the card sits above that reply.
 */
export const SUGGESTION_REPLY_WINDOW_MS = 60_000

/**
 * The messages, the reports and the suggestions as one list. Each list is oldest first.
 *
 * - A suggestion goes right after the agent's next message when that message came within
 *   {@link SUGGESTION_REPLY_WINDOW_MS} of it (the reply of the same turn); several of one turn follow that reply in
 *   their own order. Otherwise, as with no reply at all, it goes by its time.
 * - Everything else by time: at the same instant a message comes before Keyring's own items, so none sits above what
 *   it arrived after, and a report before a suggestion.
 *
 * - A request to read the profile goes by its time, as a report does, and stays once answered (it says what was done).
 *
 * A suggestion the person chose not to add is left out. Pure: the same lists give the same order.
 */
export function chatItems(
  messages: readonly AgentChatViewMessage[],
  reports: readonly AgentChatViewReport[],
  suggestions: readonly AgentChatViewSuggestion[] = [],
  readRequests: readonly AgentChatViewReadRequest[] = []
): ChatItem[] {
  const messageAt = messages.map((message) => Date.parse(message.at))
  // The suggestions placed after a reply, by that reply's index; the others go by time with the reports.
  const afterReply = new Map<number, KeyringItem[]>()
  const own: KeyringItem[] = [
    ...reports.map((report) => ({ kind: 'report' as const, report })),
    ...readRequests.map((request) => ({ kind: 'readRequest' as const, request })),
  ]
  for (const suggestion of suggestions) {
    if (suggestion.settled === 'dismissed') continue
    const item = { kind: 'suggestion' as const, suggestion }
    const at = Date.parse(suggestion.at)
    const reply = messages.findIndex((message, i) => !message.mine && messageAt[i] >= at)
    if (reply >= 0 && messageAt[reply] - at <= SUGGESTION_REPLY_WINDOW_MS) {
      afterReply.set(reply, [...(afterReply.get(reply) ?? []), item])
    } else own.push(item)
  }
  // Stable: at the same instant the reports, listed first, stay first; so do suggestions after one reply.
  own.sort((a, b) => itemAt(a) - itemAt(b))
  for (const placed of afterReply.values()) placed.sort((a, b) => itemAt(a) - itemAt(b))
  const items: ChatItem[] = []
  let r = 0
  messages.forEach((message, i) => {
    const at = messageAt[i]
    while (r < own.length && itemAt(own[r]) < at) items.push(own[r++])
    items.push({ kind: 'message', message })
    const placed = afterReply.get(i)
    if (!placed) return
    // A report of the reply's own instant still comes before the suggestions.
    while (r < own.length && itemAt(own[r]) <= at) items.push(own[r++])
    items.push(...placed)
  })
  while (r < own.length) items.push(own[r++])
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
  /** The agent's suggested notes, oldest first. Absent or empty: none is drawn. */
  suggestions?: AgentChatViewSuggestion[]
  /** Whether a suggestion can be added here. Default `checking`: no "Add" until it is known. */
  suggestionProfile?: AgentChatViewProfile
  /**
   * "Add" on a suggestion's card: the container's call to "Add a note"'s own save, with the card's words. Called only
   * on the tap, once while one is open. Left out, no "Add" is drawn.
   */
  onAddSuggestion?: (id: string, text: string) => Promise<HcpAddMemoryResult>
  /** "Don't add" on a suggestion's card: nothing is sent, and the card is not drawn again. */
  onDismissSuggestion?: (id: string) => void
  /** A tap on a suggestion's words: the container opens the bridge's sheet to change them before adding. */
  onEditSuggestion?: (id: string) => void
  /**
   * The agent's requests to read the person's profile, oldest first (`ReadRequestCard`). Drawn only with
   * `ownReadRequestsInChat` on and both callbacks given; otherwise none is drawn.
   */
  readRequests?: AgentChatViewReadRequest[]
  /**
   * Whether the agent's requests to read the profile are drawn in its chat. Off by default: the Approve wiring (the
   * phone's lock, then the grant) and the check that the request is this agent's own are the caller's, not built yet.
   */
  ownReadRequestsInChat?: boolean
  /** Approve on a request's card: the caller asks the phone's lock and grants; `true` when approved. */
  onApproveReadRequest?: (id: string) => Promise<boolean>
  /** Decline on a request's card: nothing is granted. */
  onDeclineReadRequest?: (id: string) => void
  state: AgentChatViewState
  /**
   * Whether the chat holds a message received from the agent: which of the two `notConnected` sentences is drawn.
   * The container reads the chat's received messages for it, not the record's last reply, which also counts the
   * pairing's acceptance. Undefined while the chat has not been read: not known is not "none", so no strip is drawn.
   */
  heardFromAgent?: boolean
  /**
   * The agent has never been heard from and its pairing is new (`useAgentChat`'s `quietGrace`): the "not answered"
   * strip is not drawn yet. Left out, it is drawn as `state` says.
   */
  quietGrace?: boolean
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

/** What "Add" on a card came to, in the bridge's words (`AddToProfileSheet`). */
const SUGGESTION_OUTCOME: Record<AddToProfileOutcome, string> = {
  added: 'ConnectedAgents.AddToProfileDone',
  failed: 'ConnectedAgents.AddToProfileFailed',
  noAnswer: 'ConnectedAgents.AddToProfileNoAnswer',
}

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
  cardTitle: { fontFamily: 'SourceSans3-Bold', fontSize: 18, lineHeight: 24, color: AGENT_COLORS.text },
  cardText: { fontFamily: 'SourceSans3-Regular', fontSize: 17, lineHeight: 24, color: AGENT_COLORS.text },
  cardWords: { borderLeftWidth: 3, borderLeftColor: AGENT_COLORS.primary, paddingLeft: 10 },
  cardBody: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 21, color: AGENT_COLORS.muted },
  cardOutcome: { fontFamily: 'SourceSans3-Bold', fontSize: 15, lineHeight: 21, color: AGENT_COLORS.text },
  cardButtons: { flexDirection: 'row', gap: 10 },
  cardButton: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    paddingHorizontal: 10,
  },
  cardAdd: { backgroundColor: AGENT_COLORS.primary },
  cardAddText: { fontFamily: 'SourceSans3-Bold', fontSize: 16, color: '#FFFFFF' },
  cardKeep: { backgroundColor: '#FFFFFF', borderWidth: 2, borderColor: AGENT_COLORS.primary },
  cardKeepText: { fontFamily: 'SourceSans3-Bold', fontSize: 16, color: AGENT_COLORS.primary },
  cardOff: { opacity: 0.4 },
})

/**
 * One suggestion's card. "Add" calls `onAdd` once while one is open, and says what it came to: added (the container
 * then records it, and the card shows so in place of its buttons), not added, or not known; the last two keep "Add".
 */
const SuggestionCard: React.FC<{
  suggestion: AgentChatViewSuggestion
  profile: AgentChatViewProfile
  onAdd?: (id: string, text: string) => Promise<HcpAddMemoryResult>
  onDismiss?: (id: string) => void
  onEdit?: (id: string) => void
}> = ({ suggestion, profile, onAdd, onDismiss, onEdit }) => {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<AddToProfileOutcome | undefined>()
  // Once while open: the ref holds before the re-render that disables "Add", so a second press sends nothing.
  const open = useRef(false)
  const mounted = useRef(true)
  useEffect(
    () => () => {
      mounted.current = false
    },
    []
  )
  const added = suggestion.settled === 'added' || outcome === 'added'
  const offered = profile === 'offered' && onAdd !== undefined
  const add = useCallback(async () => {
    if (!onAdd || open.current || added) return
    open.current = true
    setBusy(true)
    let result: HcpAddMemoryResult | undefined
    try {
      result = await onAdd(suggestion.id, suggestion.text)
    } catch {
      result = undefined
    }
    open.current = false
    if (!mounted.current) return
    setBusy(false)
    setOutcome(addToProfileOutcome(result))
  }, [onAdd, added, suggestion.id, suggestion.text])

  const words = (
    <View style={styles.cardWords}>
      <ThemedText style={styles.cardText} testID={testIdWithKey('AgentChatSuggestionText')}>
        {suggestion.text}
      </ThemedText>
    </View>
  )
  const editable = offered && !added && !busy && onEdit !== undefined
  return (
    <View style={styles.card} testID={testIdWithKey('AgentChatSuggestion')}>
      <ThemedText style={styles.cardTitle} accessibilityRole="header">
        {t('ConnectedAgents.AddToProfileTitle')}
      </ThemedText>
      {editable ? (
        <TouchableOpacity
          onPress={() => onEdit(suggestion.id)}
          accessibilityRole="button"
          accessibilityHint={t('ConnectedAgents.AddToProfileCanEdit')}
          testID={testIdWithKey('AgentChatSuggestionEdit')}
        >
          {words}
        </TouchableOpacity>
      ) : (
        words
      )}
      <ThemedText style={styles.cardBody}>{t('ConnectedAgents.AddToProfileWhoReads')}</ThemedText>
      {added ? (
        <ThemedText style={styles.cardOutcome} testID={testIdWithKey('AgentChatSuggestionOutcome')}>
          {t(SUGGESTION_OUTCOME.added)}
        </ThemedText>
      ) : profile === 'notServed' ? (
        <ThemedText style={styles.cardOutcome} testID={testIdWithKey('AgentChatSuggestionNoProfile')}>
          {t('ConnectedAgents.SuggestNoteNoProfile')}
        </ThemedText>
      ) : offered ? (
        <>
          {outcome ? (
            <ThemedText
              style={styles.cardOutcome}
              accessibilityRole="alert"
              testID={testIdWithKey('AgentChatSuggestionOutcome')}
            >
              {t(SUGGESTION_OUTCOME[outcome])}
            </ThemedText>
          ) : null}
          <View style={styles.cardButtons}>
            <TouchableOpacity
              style={[styles.cardButton, styles.cardAdd, busy && styles.cardOff]}
              onPress={add}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={t('ConnectedAgents.AddToProfileButton')}
              accessibilityState={{ disabled: busy, busy }}
              testID={testIdWithKey('AgentChatSuggestionAdd')}
            >
              {busy ? <ActivityIndicator color="#FFFFFF" style={{ marginRight: 8 }} /> : null}
              <ThemedText style={styles.cardAddText}>{t('ConnectedAgents.AddToProfileButton')}</ThemedText>
            </TouchableOpacity>
            {onDismiss ? (
              <TouchableOpacity
                style={[styles.cardButton, styles.cardKeep, busy && styles.cardOff]}
                onPress={() => onDismiss(suggestion.id)}
                // While "Add" is open, closing would say nothing of what it came to.
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={t('ConnectedAgents.AddToProfileDontAdd')}
                accessibilityState={{ disabled: busy }}
                testID={testIdWithKey('AgentChatSuggestionDontAdd')}
              >
                <ThemedText style={styles.cardKeepText}>{t('ConnectedAgents.AddToProfileDontAdd')}</ThemedText>
              </TouchableOpacity>
            ) : null}
          </View>
        </>
      ) : null}
    </View>
  )
}

/** One row as GiftedChat holds it: the contact chat's message, with the agent chat's own item beside it. */
type AgentGiftedMessage = ExtendedChatMessage & { agentItem: ChatItem }

const AgentChatView: React.FC<AgentChatViewProps> = ({
  name,
  messages,
  reports,
  suggestions,
  suggestionProfile = 'checking',
  onAddSuggestion,
  onDismissSuggestion,
  onEditSuggestion,
  readRequests,
  ownReadRequestsInChat = false,
  onApproveReadRequest,
  onDeclineReadRequest,
  state,
  heardFromAgent,
  quietGrace = false,
  stopped,
  keyChanged = false,
  onSend,
  onRetry,
  formatTime,
  keyboardOffset = 0,
}) => {
  const { t } = useTranslation()
  const { ChatTheme: theme } = useTheme()
  // The read requests' cards are drawn only when switched on and answerable: never a card whose buttons do nothing.
  const requestsShown =
    ownReadRequestsInChat && onApproveReadRequest !== undefined && onDeclineReadRequest !== undefined
  const items = useMemo(
    () => chatItems(messages, reports ?? [], suggestions, requestsShown ? readRequests : []),
    [messages, reports, suggestions, requestsShown, readRequests]
  )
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
  const strip = !keyChanged && state === 'notConnected' && heardFromAgent !== undefined && !quietGrace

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
          : item.kind === 'readRequest'
            ? {
                _id: `q ${item.request.id}`,
                text: t('ConnectedAgents.OwnReadRequestTitle', {
                  name,
                  what: item.request.what,
                  count: item.request.hours,
                  ...RAW,
                }),
                createdAt: new Date(item.request.at),
                user: { _id: Role.them },
                kind: 'system',
                renderEvent: () => <></>,
                agentItem: item,
              }
            : item.kind === 'suggestion'
              ? {
                  _id: `s ${item.suggestion.id}`,
                  text: item.suggestion.text,
                  createdAt: new Date(item.suggestion.at),
                  user: { _id: Role.them },
                  kind: 'system',
                  renderEvent: () => <></>,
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
    [items, t, theme, name]
  )

  const renderMessage = useCallback(
    (props: MessageProps<AgentGiftedMessage>) => {
      const current = props.currentMessage
      if (!current) return <></>
      // The contact chat's renderer takes its own message type; ours only adds `agentItem`, which it never reads.
      const asContact = props as unknown as MessageProps<ExtendedChatMessage>
      const item = current.agentItem
      if (item.kind === 'suggestion') {
        return (
          <SuggestionCard
            suggestion={item.suggestion}
            profile={suggestionProfile}
            onAdd={onAddSuggestion}
            onDismiss={onDismissSuggestion}
            onEdit={onEditSuggestion}
          />
        )
      }
      if (item.kind === 'readRequest') {
        if (!onApproveReadRequest || !onDeclineReadRequest) return <></>
        return (
          <ReadRequestCard
            name={name}
            request={item.request}
            onApprove={onApproveReadRequest}
            onDecline={onDeclineReadRequest}
          />
        )
      }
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
    [
      newestMine,
      formatTime,
      onRetry,
      retry,
      t,
      suggestionProfile,
      onAddSuggestion,
      onDismissSuggestion,
      onEditSuggestion,
      name,
      onApproveReadRequest,
      onDeclineReadRequest,
    ]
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
                ...RAW,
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
