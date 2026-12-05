/**
 * The agent chat's route (plan §7.9; backlog 2 R3): `AgentChatView` over fb-C4's `useAgentChat(agentId)`, registered
 * in MessageStack, ContactStack and MyAgentStack with the developer switch on. The header is the stack's, as a contact
 * chat's is (run 1 on 283, F3): `AgentChatHeaderTitle` (the robot, the name, "AI agent", "Belongs to {owner}") as its
 * title and a Details button on its right, each opening the agent's details. Every stack with the chat registers the
 * details too, so they open in the same stack and Back returns to the chat; and when the details are the screen this
 * chat was opened from (their Message button), it goes back to them rather than stack a second copy.
 *
 * A container only: it reads the hook and passes props.
 * - Each message the person sent carries the hook's delivery state, and "Try again" is the hook's `retry`.
 * - A message the agent sent with no text (a photo or a file, not carried in P0) shows `Chat.UnsupportedAttachment`,
 *   as a person's chat does.
 * - The agent's mention reports (backlog 3 T5) pass through as the hook gives them; the view draws each as its own line.
 * - "Belongs to {owner}": `useAgentOwnerName` (F6), from the phone's records and personas; left out with none.
 * - The agent's suggested notes (plugin #110) pass through as the hook gives them. Whether one can be added is the
 *   HCP lane (`useHcpLane`, the gate "Notes about you" is drawn under): `hcp` offers "Add", `base` says the profile is
 *   not available here, `checking` offers neither. "Add", on the card or in the bridge's sheet that a tap on the words
 *   opens, is "Add a note"'s own save (`useHcpActions().newMemory`), called only on that tap and read only with the
 *   lane `hcp`, where the HCP ports are mounted; an `ok` answer records the suggestion as added. "Don't add" records it
 *   as not added. Nothing is sent to the agent either way.
 * - **Decided here:** with no `AgentChatProvider` mounted (`useAgentChatService()` undefined) there is no chat to show
 *   and no true words for that, so the screen goes back and draws nothing. Nothing mounts the provider yet: fb-C4 says
 *   it goes in `ConnectedAgentsRoot` or above it, at the app's root (it must be above Messages too, for
 *   `useAgentMessageRows`).
 */
import { HeaderHeightContext } from '@react-navigation/elements'
import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from 'react-native'

import IconButton, { ButtonLocation } from '../../components/buttons/IconButton'
import { useChatAttended } from '../../components/chat/useChatAttended'
import { agentChatConnectionId } from '../../modules/connected-agents/chat/chatIdentity'
import { useAgentChat, useAgentChatService } from '../../modules/connected-agents/chat/useAgentChat'
import { AgentChatHeaderTitle } from '../../modules/connected-agents/components/AgentChatHeaderTitle'
import { useHcpActions } from '../../modules/connected-agents/hcp/hooks'
import type { HcpAddMemoryResult } from '../../modules/connected-agents/hcp/newMemory'
import { useHcpLane } from '../../modules/connected-agents/hcp/useHcpLane'
import { useAgentOwnerName } from '../../modules/connected-agents/ownerName'
import AddToProfileSheet from '../../modules/connected-agents/screens/AddToProfileSheet'
import AgentChatView, {
  type AgentChatViewMessage,
  type AgentChatViewProfile,
} from '../../modules/connected-agents/screens/AgentChatView'
import { Screens, Stacks, TabStacks } from '../../types/navigators'
import { getActiveChatConnectionId, setActiveChatConnectionId } from '../../utils/activeChatTracker'
import { formatTime } from '../../utils/helpers'
import { testIdWithKey } from '../../utils/testable'

import { hcpMemoryLanguageOf } from './HcpNewMemoryScreen'

type HeaderParts = { tintColor?: string; style?: React.ComponentProps<typeof AgentChatHeaderTitle>['style'] }

/** The route's params and the navigation it uses, the same in MessageStack, ContactStack and MyAgentStack. */
export interface AgentChatScreenProps {
  navigation: {
    goBack: () => void
    navigate: (name: string, params?: object) => void
    setOptions: (options: object) => void
    getState?: () => { routeNames?: string[]; routes?: { name: string; params?: object }[]; index?: number } | undefined
  }
  route: { params: { agentId: string; name: string } }
}

/**
 * Open the agent's details: back to them when they are the screen below (their Message button opened this chat), the
 * stack's own when this stack has them (My Agent, Messages and Contacts all do), else My Agent's over its own screens.
 */
export function openAgentDetails(navigation: AgentChatScreenProps['navigation'], agentId: string, name: string): void {
  const state = navigation.getState?.()
  const below = state?.routes && state.index !== undefined ? state.routes[state.index - 1] : undefined
  if (below?.name === Screens.AgentDetails && (below.params as { agentId?: string } | undefined)?.agentId === agentId) {
    navigation.goBack()
    return
  }
  if (state?.routeNames?.includes(Screens.AgentDetails)) {
    navigation.navigate(Screens.AgentDetails, { agentId, name })
    return
  }
  navigation.navigate(Stacks.TabStack, {
    screen: TabStacks.MyAgentStack,
    params: { screen: Screens.AgentDetails, params: { agentId, name }, initial: false },
  })
}

type SaveNote = (text: string) => Promise<HcpAddMemoryResult>

/**
 * "Add a note"'s own save, handed up while mounted: mounted only with the HCP lane `hcp`, where the HCP ports are
 * (`useHcpActions` throws outside them). Rendered beside the view, so the view is never drawn anew when the lane is
 * learnt.
 */
const NoteSaver: React.FC<{ onSave: React.Dispatch<React.SetStateAction<SaveNote | undefined>> }> = ({ onSave }) => {
  const { i18n } = useTranslation()
  const { newMemory } = useHcpActions()
  const language = i18n?.language ?? 'en'
  useEffect(() => {
    onSave(() => (text: string) => newMemory({ text, language: hcpMemoryLanguageOf(language), now: new Date() }))
    return () => onSave(undefined)
  }, [newMemory, language, onSave])
  return null
}

const PROFILE: Readonly<Record<ReturnType<typeof useHcpLane>, AgentChatViewProfile>> = {
  hcp: 'offered',
  base: 'notServed',
  checking: 'checking',
}

/** A message's time, in the app's own time format. */
export const formatChatTime = (iso: string): string => formatTime(new Date(iso), { includeHour: true, trim: true })

const Chat: React.FC<AgentChatScreenProps> = ({ navigation, route }) => {
  const { agentId, name } = route.params
  const { t } = useTranslation()
  const chat = useAgentChat(agentId)
  const service = useAgentChatService()
  const ownerName = useAgentOwnerName(agentId)
  // The header's height for the keyboard avoider; none outside a navigator's header (useHeaderHeight would throw).
  const headerHeight = useContext(HeaderHeightContext) ?? 0
  const openDetails = useCallback(() => openAgentDetails(navigation, agentId, name), [navigation, agentId, name])

  // The stack's header, as a contact chat's (Chat.tsx): the title opens the details, and so does Details on its right.
  useLayoutEffect(() => {
    navigation.setOptions({
      headerShown: true,
      title: name,
      headerTitle: ({ tintColor, style }: HeaderParts) => (
        <AgentChatHeaderTitle
          name={name}
          ownerName={ownerName}
          onOpenDetails={openDetails}
          tintColor={tintColor}
          style={style}
        />
      ),
      // The contact chat's header button (InfoIcon's), so its colour is the header's own (review of #1384, eb).
      headerRight: () => (
        <IconButton
          buttonLocation={ButtonLocation.Right}
          accessibilityLabel={t('Chat.Details')}
          testID={testIdWithKey('AgentChatDetails')}
          onPress={openDetails}
          icon="information-outline"
        />
      ),
    })
  }, [navigation, name, ownerName, openDetails, t])

  // While the person is looking at the chat, its replies are seen: the Messages badge stops counting them (283.5).
  // Again whenever the messages change, since one may have just arrived; as the contact chat does (Chat.tsx).
  const attended = useChatAttended()
  useEffect(() => {
    if (attended && service) void service.markSeen(agentId).catch(() => undefined)
  }, [attended, service, agentId, chat.messages])

  // The chat someone is looking at, so the agent's replies raise no toast while it is open, as a contact chat
  // (Chat.tsx): only while attended, and clearing only its own entry.
  useEffect(() => {
    if (!attended) return
    const connectionId = agentChatConnectionId(agentId)
    setActiveChatConnectionId(connectionId)
    return () => {
      if (getActiveChatConnectionId() === connectionId) setActiveChatConnectionId(undefined)
    }
  }, [attended, agentId])

  const messages = useMemo<AgentChatViewMessage[]>(
    () =>
      (chat.messages ?? []).flatMap((m) => {
        const text = m.text ?? (m.unsupportedAttachment ? t('Chat.UnsupportedAttachment') : undefined)
        return text === undefined
          ? []
          : [
              {
                id: m.eventId,
                mine: m.role === 'sent',
                text,
                at: m.at,
                delivery: m.delivery,
                ...(m.byKeyring ? { byKeyring: true } : {}),
              },
            ]
      }),
    [chat.messages, t]
  )
  // Whether the chat holds a message received from the agent: the strip says "yet" until it does. Read from the
  // chat's own messages, not from the record's last reply, which also counts the pairing's acceptance. The hook gives
  // no messages until the chat has been read, and not known is not "none": no strip is drawn until then.
  const heardFromAgent = useMemo(
    () => (chat.messages === undefined ? undefined : chat.messages.some((m) => m.role === 'received')),
    [chat.messages]
  )

  const lane = useHcpLane()
  const [save, setSave] = useState<SaveNote>()
  const { settleSuggestion } = chat
  // Added only on the person's tap; an `ok` answer is recorded, so the card says so from now on.
  const addSuggestion = useCallback(
    async (id: string, text: string): Promise<HcpAddMemoryResult> => {
      if (!save) throw new Error('no profile to add to')
      const result = await save(text)
      if (result.ok) await settleSuggestion(id, 'added').catch(() => undefined)
      return result
    },
    [save, settleSuggestion]
  )
  const dismissSuggestion = useCallback(
    (id: string) => void settleSuggestion(id, 'dismissed').catch(() => undefined),
    [settleSuggestion]
  )
  const [editing, setEditing] = useState<string>()
  const edited = editing ? chat.suggestions?.find((s) => s.id === editing) : undefined
  const closeSheet = useCallback(() => setEditing(undefined), [])
  const offered = lane === 'hcp' && save !== undefined

  return (
    <>
      {lane === 'hcp' ? <NoteSaver onSave={setSave} /> : null}
      <AgentChatView
        name={name}
        messages={messages}
        reports={chat.reports}
        suggestions={chat.suggestions}
        suggestionProfile={lane === 'hcp' && !save ? 'checking' : PROFILE[lane]}
        onAddSuggestion={offered ? addSuggestion : undefined}
        onDismissSuggestion={dismissSuggestion}
        onEditSuggestion={offered ? setEditing : undefined}
        state={chat.state}
        heardFromAgent={heardFromAgent}
        quietGrace={chat.quietGrace}
        stopped={chat.stopped}
        keyChanged={chat.keyChanged}
        onSend={(text) => void chat.send(text).catch(() => undefined)}
        onRetry={(id) => chat.retry(id)}
        formatTime={formatChatTime}
        keyboardOffset={headerHeight}
      />
      {edited && offered ? (
        <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={closeSheet}>
          <AddToProfileSheet
            initialText={edited.text}
            onAdd={(text) => addSuggestion(edited.id, text)}
            onClose={closeSheet}
          />
        </Modal>
      ) : null}
    </>
  )
}

/** With no chat service mounted, back to where it was opened from. */
const NoChat: React.FC<{ goBack: () => void }> = ({ goBack }) => {
  useEffect(() => goBack(), [goBack])
  return null
}

/**
 * A chat starts new for each agent. A message notice opens an agent's chat on the route that is already open, with the
 * new agent in its params, rather than mounting a new screen. So the chat is drawn again from the start for each agent,
 * and what was typed for one agent never stays in the field of another.
 */
const AgentChatScreen: React.FC<AgentChatScreenProps> = (props) =>
  useAgentChatService() ? (
    <Chat key={props.route.params.agentId} {...props} />
  ) : (
    <NoChat goBack={props.navigation.goBack} />
  )

export default AgentChatScreen
