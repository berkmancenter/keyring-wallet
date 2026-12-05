import { useAgent, useConnections } from '@bifold/react-hooks'
import { useIsFocused } from '@react-navigation/native'
import { StackNavigationProp } from '@react-navigation/stack'
import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import Button, { ButtonType } from '../components/buttons/Button'
import {
  ALL,
  communityChips,
  itemsForChip,
  mergeByTime,
  sameChip,
  searchItems,
  type MessagesChip,
} from '../components/listItems/messagesListItems'
import { rowTime } from '../components/listItems/messagesListRow'
import { isAgentConnectEnabled } from '../modules/connected-agents/agentConnectFlag'
import {
  AGENT_MESSAGE_ROW_KIND,
  useAgentMessageRows,
  type AgentMessageRow,
} from '../modules/connected-agents/chat/messageRows'
import IconButton, { ButtonLocation } from '../components/buttons/IconButton'
import { ThemedText } from '../components/texts/ThemedText'
import { useStore } from '../contexts/store'
import { connectionDisplayName } from '../hooks/connections'
import { useConnectionActivity } from '../hooks/useConnectionActivity'
import { pendingChatDeletes } from '../modules/chat/pendingChatDeletes'
import { useUnreadMessages } from '../hooks/useUnreadMessages'
import RoomMessageRow from '../modules/rooms/components/RoomMessageRow'
import WaitingForYou from '../components/messages/WaitingForYou'
import { roomTitle } from '../modules/rooms/components/RoomRow'
import { openInMyAgent } from '../modules/rooms/roomLinks'
import { useOffersInView } from '../modules/rooms/useRoomOffersCount'
import { useHiddenRoomCount, useRoomRows } from '../modules/rooms/useRoomRows'
import { namesShownLine } from '../modules/trust-tasks/module/communityNamesLog'
import { loadSavedCommunityNames } from '../modules/trust-tasks/module/savedCommunityNames'
import { useCommunityNamesLearned } from '../modules/trust-tasks/screens/useCommunity'
import { communityTarget } from '../modules/trust-tasks/module/vtiCommunityLink'
import { communityLabelAloneOf } from '../modules/trust-tasks/screens/communityName'
import {
  conversations,
  isConversationPartner,
  messageRows,
  searchRows,
  type MessageRow,
} from '../modules/vrc/contacts/messageRows'
import { useVrcNameCache } from '../modules/vrc/context/VrcNameCacheProvider'
import { useConnectionRelationships } from '../modules/vrc/contacts/useContactFacts'
import { useContactLinks } from '../modules/vrc/contacts/useContactLinks'
import { useTheme } from '../contexts/theme'
import { MessageStackParams, Screens, Stacks } from '../types/navigators'
import { useDateWords, useUses24HourClock } from '../utils/localDay'
import { messageWakeFetching, useReportMessagesListFocus } from '../utils/messageWake'
import { testIdWithKey } from '../utils/testable'
import { TOKENS, useServices } from '../container-api'

const SEARCH_FIELD = '#EAE6EA'
const SEARCH_HINT = '#666666'
const CHIP_BORDER = '#D3CCD3'

interface MessagesProps {
  navigation: StackNavigationProp<MessageStackParams, Screens.Messages>
}

/** An agent chat's row in the list (§3.14, §7.9): fb-C4's row, under its own kind. */
export type AgentItem = { kind: typeof AGENT_MESSAGE_ROW_KIND; key: string; row: AgentMessageRow }

const NO_AGENT_ROWS: AgentMessageRow[] = []

/**
 * The agent chats merged by time among the list's items (already newest first, as `mergeByTime` ordered them, by
 * `itemAt`): an agent's row by its last message, one with no message yet below everything that has a time. Equal
 * times keep the people and rooms first, and each in their own order, as `mergeByTime` does.
 */
export function withAgentRows<I extends { key: string }>(
  items: readonly I[],
  itemAt: (item: I) => number,
  agents: readonly AgentMessageRow[]
): Array<I | AgentItem> {
  if (agents.length === 0) return [...items]
  const timed = [
    ...items.map((item, index) => ({ item: item as I | AgentItem, at: itemAt(item), index })),
    ...agents.map((row, index) => ({
      item: { kind: AGENT_MESSAGE_ROW_KIND, key: `agent:${row.agentId}`, row } as AgentItem,
      at: row.lastAt ? Date.parse(row.lastAt) : -Infinity,
      index: items.length + index,
    })),
  ]
  return timed.sort((a, b) => b.at - a.at || a.index - b.index).map(({ item }) => item)
}

const Messages: React.FC<MessagesProps> = ({ navigation }) => {
  const { ColorPalette } = useTheme()
  const { t } = useTranslation()
  const { records: connectionRecords } = useConnections()
  // A tapped message notification is being resolved (utils/messageWake.ts):
  // said here, so the list is not a blank wait while the messages come in.
  const fetchingNew = useSyncExternalStore(messageWakeFetching.subscribe, messageWakeFetching.get)
  // A tapped message notification waits for this list to have focus before
  // it opens a chat, and stays put if the person leaves it (messageWake.ts).
  useReportMessagesListFocus()
  const [store] = useStore()
  const [{ contactHideList }, ContactListItem, defaultScreenOptionsDict, AgentContactCard] = useServices([
    TOKENS.CONFIG,
    TOKENS.COMPONENT_CONTACT_LIST_ITEM,
    TOKENS.OBJECT_SCREEN_CONFIG,
    TOKENS.COMPONENT_AGENT_CONTACT_CARD,
  ])
  // Agent connect's developer switch, read once when the list mounts, as the stacks read it.
  const [agentConnect] = useState(isAgentConnectEnabled)

  // People only: never the mediator, a witness service or another hidden connection, never one not yet completed
  // (isConversationPartner). The same in developer mode: a conversation list is not where infrastructure is inspected.
  const connections = useMemo(
    () => connectionRecords.filter((r) => isConversationPartner(r, contactHideList)),
    [connectionRecords, contactHideList]
  )

  // One row per contact, as the Contacts list groups them (a merged contact has a connection per exchange). Re-read
  // the links on focus, so a merge or separation made on a contact's page shows on return.
  const isFocused = useIsFocused()
  const contactLinks = useContactLinks(isFocused)
  const relationshipOf = useConnectionRelationships()
  const activity = useConnectionActivity()
  const { unreadByConnection } = useUnreadMessages()
  const dateWords = useDateWords()
  const use24h = useUses24HourClock()
  // A chat being deleted (L4) leaves the list at once; it comes back on Undo, or if deleting it fails.
  const deleting = useSyncExternalStore(pendingChatDeletes.subscribe, pendingChatDeletes.get)
  // Conversations only, newest first (L3): a contact appears once a message has been exchanged with them; a chat
  // cleared on this phone leaves the list until either side writes again. New ones start from New message.
  const rows = useMemo(
    () =>
      conversations(
        messageRows(
          connections,
          relationshipOf,
          contactLinks,
          (connection) => activity(connection.id, connection.createdAt),
          (connection) => unreadByConnection[connection.id] ?? 0
        ),
        (connectionId) => activity(connectionId)
      ).filter((row) => !row.connectionIds.some((id) => deleting.has(id))),
    [connections, relationshipOf, contactLinks, activity, unreadByConnection, deleting]
  )

  // Rooms in Messages (R1): every room the member holds is a row too, merged with the conversations newest first.
  const { rows: roomRows, failed: roomsFailed, reload: reloadRooms } = useRoomRows()
  // While Messages is on screen, a new room offer shows within the in-view cadence (offersInViewSwitch, 12-05).
  useOffersInView()
  const hiddenRooms = useHiddenRoomCount()
  const items = useMemo(
    () => mergeByTime(rows, (row) => Math.max(...row.connectionIds.map((id) => activity(id))), roomRows),
    [rows, roomRows, activity]
  )
  // The chips: All, People, then one per community that has a room. Only shown once there is a room to tell apart.
  const chips = useMemo(() => communityChips(roomRows), [roomRows])
  // A chip is named from the names kept in memory (`communityTarget`), through a label function that reads them
  // without subscribing. So a name learned while Messages was on screen did not reach its chip until something else
  // redrew the list, and after a start of the app the names were not in memory at all until My Agent had been opened
  // (IN-814). The names saved on the phone are now read at app start (the tab navigator's `useSavedCommunityNames`),
  // and Messages redraws whenever one is learned.
  useCommunityNamesLearned()
  const { agent } = useAgent()
  const chipDids = useMemo(() => chips.map((c) => c.communityDid).join('\n'), [chips])
  useEffect(() => {
    if (!agent || !isFocused || !chipDids) return
    const shown = chipDids.split('\n')
    // The same read the tab navigator started (it is made once), so this is said after it: a report then tells an
    // unnamed chip whose name is not on the phone from one that was not loaded.
    void loadSavedCommunityNames(agent).then(() => {
      const unnamed = shown.filter((did) => !communityTarget.publishedNameOf(did))
      agent.config?.logger?.info?.(namesShownLine('Messages', shown, unnamed))
    })
  }, [agent, isFocused, chipDids])
  const [picked, setPicked] = useState<MessagesChip>(ALL)
  // The agent chats (§7.9), with the switch on. Read here, before the chip, for whether there is an Agents chip.
  const agentRows = useAgentMessageRows()
  // Agents (Alberto, 283.7: "people and all but not agents"): a chip only with the switch on and an agent row to show.
  const hasAgentsChip = agentConnect && agentRows.length > 0
  // A community chip whose last room has gone, or Agents with no agent row left, falls back to All.
  const chip =
    (picked.kind === 'community' && !chips.some((c) => c.communityDid === picked.communityDid)) ||
    (picked.kind === 'agents' && !hasAgentsChip)
      ? ALL
      : picked
  const chipItems = useMemo(() => itemsForChip(items, chip), [items, chip])

  // Search (L5): by name only, as approved, never the words of a message, within the chip. A person by the name their
  // row shows; a room by the title its row shows, or its community's name.
  const [query, setQuery] = useState('')
  const { getVrcName } = useVrcNameCache()
  const shown = useMemo(
    () =>
      searchItems(
        chipItems,
        (row: MessageRow) =>
          connectionDisplayName(row.connection, store.preferences.alternateContactNames, getVrcName(row.connection.id)),
        query,
        (room) => roomTitle(t, { name: room.roomName, nameFrom: room.nameFrom })
      ),
    [chipItems, query, store.preferences.alternateContactNames, getVrcName, t]
  )

  // The agent chats (§7.9, frames 26 and 29), with the switch on: under All and Agents, never under People (283.7,
  // Alberto) or a community chip, searched by name as a person is, and merged by time with the rest. With it off the
  // list is as it was.
  const chipAgents = useMemo(
    () => (agentConnect && (chip.kind === 'all' || chip.kind === 'agents') ? agentRows : NO_AGENT_ROWS),
    [agentConnect, chip.kind, agentRows]
  )
  const listed = useMemo(
    () =>
      agentConnect
        ? withAgentRows(
            shown,
            (item) =>
              item.kind === 'room'
                ? item.row.lastActivityAt
                  ? item.row.lastActivityAt.getTime()
                  : -Infinity
                : Math.max(...item.row.connectionIds.map((id) => activity(id))),
            searchRows(chipAgents, (row) => row.name, query)
          )
        : shown,
    [agentConnect, shown, chipAgents, query, activity]
  )

  const style = StyleSheet.create({
    list: {
      backgroundColor: ColorPalette.brand.secondaryBackground,
    },
    fetching: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16 },
    search: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      height: 36,
      marginHorizontal: 16,
      marginTop: 10,
      marginBottom: 6,
      paddingHorizontal: 10,
      borderRadius: 10,
      backgroundColor: SEARCH_FIELD,
    },
    searchInput: { flex: 1, minWidth: 0, fontSize: 16, color: '#010B13', paddingVertical: 0 },
    noMatch: { padding: 24, textAlign: 'center', color: '#4A4A4A' },
    chips: { gap: 8, paddingHorizontal: 16, paddingTop: 6, paddingBottom: 8 },
    chip: {
      minHeight: 32,
      paddingHorizontal: 14,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: CHIP_BORDER,
      backgroundColor: '#FFFFFF',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    chipOn: { backgroundColor: ColorPalette.brand.primary, borderColor: ColorPalette.brand.primary },
    chipText: { fontSize: 15, color: '#4A4A4A' },
    chipTextOn: { color: '#FFFFFF', fontWeight: '600' },
    roomsFailed: { flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 16, marginVertical: 6 },
    roomsFailedText: { flex: 1, fontSize: 14, lineHeight: 19, color: '#4A4A4A' },
    roomsFailedAction: { fontSize: 14, fontWeight: '700', color: ColorPalette.brand.primary },
    hiddenRooms: { flexDirection: 'row', justifyContent: 'center', gap: 6, paddingVertical: 16 },
    hiddenRoomsText: { fontSize: 14, lineHeight: 19, color: '#4A4A4A' },
    fetchingText: { color: ColorPalette.grayscale.mediumGrey },
    empty: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      gap: 12,
      paddingHorizontal: 40,
      paddingBottom: 80,
    },
    emptyMark: {
      width: 88,
      height: 88,
      borderRadius: 44,
      backgroundColor: '#F0E6F0',
      alignItems: 'center',
      justifyContent: 'center',
      marginBottom: 6,
    },
    emptyTitle: { fontSize: 22, lineHeight: 28, fontWeight: '700', textAlign: 'center' },
    emptyBody: { fontSize: 16, lineHeight: 23, color: '#4A4A4A', textAlign: 'center' },
    emptyActions: { alignSelf: 'stretch', gap: 10, marginTop: 10 },
  })

  const onPressAddContact = useCallback(() => {
    navigation.getParent()?.navigate(Stacks.ConnectStack, { screen: Screens.Scan, params: { defaultToConnect: true } })
  }, [navigation])
  const onPressNewMessage = useCallback(() => navigation.navigate(Screens.NewMessage), [navigation])

  useEffect(() => {
    navigation.setOptions({
      // The tab's own name, in the app's language: encryption is said once, in the empty state.
      title: t('MessagesList.Title'),
      headerTitleAlign: 'center',
    })

    // New message beside whatever the header already offered (Add contact, or the app's own button).
    const defaultRight = defaultScreenOptionsDict[Screens.Messages]?.headerRight as
      | ((props: Record<string, unknown>) => React.ReactNode)
      | undefined
    navigation.setOptions({
      headerRight: (props: Record<string, unknown>) => (
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <IconButton
            buttonLocation={ButtonLocation.Right}
            accessibilityLabel={t('MessagesList.NewMessage')}
            testID={testIdWithKey('MessagesNewMessage')}
            onPress={onPressNewMessage}
            icon="square-edit-outline"
          />
          {store.preferences.useConnectionInviterCapability ? (
            <IconButton
              buttonLocation={ButtonLocation.Right}
              accessibilityLabel={t('Contacts.AddContact')}
              testID={testIdWithKey('AddContact')}
              onPress={onPressAddContact}
              icon="plus-circle-outline"
            />
          ) : (
            defaultRight?.(props)
          )}
        </View>
      ),
    })
  }, [
    store.preferences.useConnectionInviterCapability,
    navigation,
    t,
    onPressAddContact,
    onPressNewMessage,
    defaultScreenOptionsDict,
  ])

  // The rows swipe to delete (L4): gesture-handler needs a root view above them, and the app has none of its own.
  return (
    <GestureHandlerRootView style={{ flex: 1 }} testID={testIdWithKey('MessagesGestureRoot')}>
      <FlatList
        style={style.list}
        contentContainerStyle={{ flexGrow: 1 }}
        data={listed}
        keyboardShouldPersistTaps="handled"
        keyExtractor={(item) => item.key}
        renderItem={({ item }) =>
          item.kind === AGENT_MESSAGE_ROW_KIND ? (
            // An agent's chat: its card, with its last message under the name, opening the agent chat.
            <AgentContactCard
              name={item.row.name}
              subtitle={item.row.lastText}
              // Its time and unread count as a person's row has them, from the same sources as the badge (283.14).
              time={item.row.lastAt ? rowTime(new Date(item.row.lastAt), dateWords, use24h) : undefined}
              unread={item.row.connectionId ? (unreadByConnection[item.row.connectionId] ?? 0) : 0}
              onPress={() => navigation.navigate(Screens.AgentChat, { agentId: item.row.agentId, name: item.row.name })}
            />
          ) : item.kind === 'room' ? (
            <RoomMessageRow row={item.row} onOpen={(roomId) => navigation.navigate(Screens.Room, { roomId })} />
          ) : (
            <ContactListItem
              contact={item.row.connection}
              connectionIds={item.row.connectionIds}
              navigation={navigation as any}
            />
          )
        }
        ListEmptyComponent={() =>
          // Something under this chip, but nothing by that name: said so, not the "no chats yet" state.
          chipItems.length + chipAgents.length > 0 ? (
            <ThemedText style={style.noMatch} testID={testIdWithKey('MessagesNoMatch')}>
              {t('MessagesList.NoMatch', { query: query.trim(), interpolation: { escapeValue: false } })}
            </ThemedText>
          ) : // Not while a tapped notification's messages are still coming in: the list is about to fill.
          fetchingNew ? null : (
            <View style={style.empty} testID={testIdWithKey('MessagesEmpty')}>
              <View style={style.emptyMark}>
                <Icon name="message-text-lock-outline" size={40} color={ColorPalette.brand.primary} />
              </View>
              <ThemedText style={style.emptyTitle} accessibilityRole="header">
                {t('MessagesList.EmptyTitle')}
              </ThemedText>
              <ThemedText style={style.emptyBody}>{t('MessagesList.EmptyBody')}</ThemedText>
              <View style={style.emptyActions}>
                <Button
                  title={t('MessagesList.NewMessage')}
                  buttonType={ButtonType.Primary}
                  onPress={onPressNewMessage}
                  testID={testIdWithKey('MessagesEmptyNewMessage')}
                />
                <Button
                  title={t('MessagesList.AddContact')}
                  buttonType={ButtonType.Secondary}
                  onPress={onPressAddContact}
                  testID={testIdWithKey('MessagesEmptyAddContact')}
                />
              </View>
            </View>
          )
        }
        showsVerticalScrollIndicator={false}
        // Hidden rooms are said once, quietly, at the end, with the way to them: the Rooms list marks each one, and its
        // Room info shows it again (tester feedback, 11-02: a hidden room had no way back).
        ListFooterComponent={
          hiddenRooms > 0 && chip.kind !== 'people' && chip.kind !== 'agents' && !query.trim() ? (
            <View style={style.hiddenRooms} testID={testIdWithKey('MessagesHiddenRooms')}>
              <ThemedText style={style.hiddenRoomsText}>{t('Rooms.HiddenCount', { count: hiddenRooms })}</ThemedText>
              <ThemedText style={style.hiddenRoomsText}>·</ThemedText>
              <Pressable
                onPress={() => openInMyAgent(navigation, Screens.RoomsHome)}
                accessibilityRole="button"
                accessibilityLabel={t('Rooms.HiddenShowLabel') as string}
                hitSlop={8}
                testID={testIdWithKey('MessagesHiddenRoomsShow')}
              >
                <ThemedText style={style.roomsFailedAction}>{t('Rooms.HiddenShow')}</ThemedText>
              </Pressable>
            </View>
          ) : null
        }
        ListHeaderComponent={
          <>
            {items.length > 0 ? (
              <View style={style.search}>
                <Icon name="magnify" size={20} color={SEARCH_HINT} />
                <TextInput
                  value={query}
                  onChangeText={setQuery}
                  placeholder={t('MessagesList.Search')}
                  placeholderTextColor={SEARCH_HINT}
                  accessibilityLabel={t('MessagesList.Search')}
                  autoCorrect={false}
                  autoCapitalize="none"
                  returnKeyType="search"
                  clearButtonMode="never"
                  style={style.searchInput}
                  testID={testIdWithKey('MessagesSearch')}
                />
                {query ? (
                  <Pressable
                    onPress={() => setQuery('')}
                    accessibilityRole="button"
                    accessibilityLabel={t('MessagesList.SearchClear')}
                    hitSlop={8}
                    testID={testIdWithKey('MessagesSearchClear')}
                  >
                    <Icon name="close-circle" size={18} color={SEARCH_HINT} />
                  </Pressable>
                ) : null}
              </View>
            ) : null}
            {chips.length > 0 || hasAgentsChip ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={style.chips}
                accessibilityLabel={t('MessagesList.ChipsLabel')}
                testID={testIdWithKey('MessagesChips')}
              >
                {[
                  { chip: ALL, label: t('MessagesList.ChipAll'), id: 'All' },
                  { chip: { kind: 'people' } as MessagesChip, label: t('MessagesList.ChipPeople'), id: 'People' },
                  ...(hasAgentsChip
                    ? [{ chip: { kind: 'agents' } as MessagesChip, label: t('MessagesList.ChipAgents'), id: 'Agents' }]
                    : []),
                  ...chips.map((c) => ({
                    chip: { kind: 'community', communityDid: c.communityDid } as MessagesChip,
                    label: c.communityName ? String(c.communityName) : communityLabelAloneOf(c.communityDid, t),
                    id: 'Community',
                  })),
                ].map(({ chip: option, label, id }) => {
                  const on = sameChip(option, chip)
                  return (
                    <Pressable
                      key={option.kind === 'community' ? option.communityDid : option.kind}
                      onPress={() => setPicked(option)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={label}
                      hitSlop={{ top: 6, bottom: 6 }}
                      style={[style.chip, on && style.chipOn]}
                      testID={testIdWithKey(`MessagesChip${id}`)}
                    >
                      {on && option.kind === 'community' ? <Icon name="check" size={14} color="#FFFFFF" /> : null}
                      <Text style={[style.chipText, on && style.chipTextOn]} maxFontSizeMultiplier={1.5}>
                        {label}
                      </Text>
                    </Pressable>
                  )
                })}
              </ScrollView>
            ) : null}
            {/* Rooms that couldn't be read are said once, above the list; the people, and any rooms read before, stay. Not
                under People or Agents, which list no room. */}
            {roomsFailed && chip.kind !== 'people' && chip.kind !== 'agents' ? (
              <View style={style.roomsFailed} testID={testIdWithKey('MessagesRoomsFailed')}>
                <ThemedText style={style.roomsFailedText}>{t('MessagesList.RoomsFailed')}</ThemedText>
                <Pressable
                  onPress={reloadRooms}
                  accessibilityRole="button"
                  hitSlop={8}
                  testID={testIdWithKey('MessagesRoomsTryAgain')}
                >
                  <ThemedText style={style.roomsFailedAction}>{t('Rooms.TryAgain')}</ThemedText>
                </Pressable>
              </View>
            ) : null}
            {/* Room offers and polls wait at the top: every one under All (a first room arrives as one, so with no chips
                too), a community's under its chip, none under People or Agents. */}
            {chip.kind === 'people' || chip.kind === 'agents' ? null : (
              <WaitingForYou
                communityDid={chip.kind === 'community' ? chip.communityDid : undefined}
                onOpenOffer={(offerId) => navigation.navigate(Screens.RoomOffer, { offerRef: offerId })}
                onOpenPoll={(poll) =>
                  openInMyAgent(navigation, Screens.Poll, {
                    communityDid: poll.communityDid,
                    electionId: poll.electionId,
                  })
                }
              />
            )}
            {fetchingNew ? (
              <View style={style.fetching} testID={testIdWithKey('MessagesFetchingNew')}>
                <ActivityIndicator color={ColorPalette.brand.primary} />
                <Text style={style.fetchingText}>{t('MessageWake.Fetching')}</Text>
              </View>
            ) : null}
          </>
        }
      />
    </GestureHandlerRootView>
  )
}

export default Messages
