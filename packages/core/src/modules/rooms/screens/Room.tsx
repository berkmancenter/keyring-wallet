/**
 * A room as a conversation (rooms member sprint, RoomView), read as the person-to-person chat reads: newest at the
 * bottom, where it opens, a day pill above each day's posts, and "Load older" at the top. Nothing pushes a post to a
 * phone, so while the room is in view and the app in the foreground, new posts are asked for every few seconds
 * (`useRoomPosts`); one arrives at the bottom, in view only if the member is there already. Sending goes to the
 * bottom, as the person-to-person chat does. Pull to refresh is offered while there are no posts to show; with posts,
 * a poll that fails says "Couldn't refresh · Try again" at the bottom until one succeeds. The room's name, community and
 * kind are in the bar (RoomBarTitle), and who the member posts as is in the composer. Above the posts, a warning when the
 * member's agent found the host's answer inconsistent (records dropped or replayed).
 *
 * A post's words are its chat message, or the record as it was written: inert either way, never followed. Below the
 * posts, the composer: a post shows at once as sending, and stays, marked, if it could not be sent. Where the member
 * may not post, the composer gives the reason instead. A post's files show as chips; a tap opens the attachment sheet
 * (download, then share), and "+" posts one.
 *
 * A long press on a post offers Copy. Where sending is on and the room takes them (useRecordSending), it also offers a
 * reaction, a reply, and on the member's own message an edit or a withdrawal; where sending is on and the room takes
 * neither, the sheet says they aren't on in this room yet, or, in a room this phone saw take them, that they were on
 * and are off now (`RecordFeatures.wereOn`). A file or photo with no words has nothing to copy or edit:
 * its sheet offers a reaction and a reply where the room takes them, and otherwise says they aren't on here yet. A post
 * that carries a file is never edited (an edit writes new words alone, and would drop the file); the member's own may
 * be withdrawn, with words or without, as their message may. A reaction or a change shows at once, and the room's own
 * list takes over once it has stored it; one that fails is taken back, and the screen says why (pendingRecordWrites).
 *
 * The screen is the chat alone (rooms in Messages, R2, chat B). The bar's title opens the room's details (RoomInfo), and
 * from there its files, its notes (titled records and the markers of removed ones, which the chat leaves out) and its
 * members, each a screen of its own. The files' "Add a file" comes back here with `attach`, and the composer's "+"
 * opens. Reached only while the rooms flag is on.
 *
 * The screen is drawn at once from what this phone already has, before the room itself is read (a cold start waits
 * for the first rooms listing): the bar's title from the room's row on Messages, the posts from the wallet's kept
 * copy, their senders' kept names, and the composer, where the member may type while Send waits for the room. It is
 * one layout and one list before and after the room arrives, so nothing on it is drawn again or moves when it does.
 *
 * @module rooms/screens/Room
 */
import { useAgent } from '@bifold/react-hooks'
import Clipboard from '@react-native-clipboard/clipboard'
import { BottomTabBarHeightContext } from '@react-navigation/bottom-tabs'
import { useHeaderHeight } from '@react-navigation/elements'
import { useNavigation, useRoute } from '@react-navigation/native'
import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ActivityIndicator,
  Animated,
  FlatList,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  View,
} from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { type Edge, SafeAreaView } from 'react-native-safe-area-context'
import Toast from 'react-native-toast-message'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import Button, { ButtonType } from '../../../components/buttons/Button'
import { DayPill } from '../../../components/chat/DayPill'
import MessageActions from '../../../components/chat/MessageActions'
import { ReactionChips, reactionChipsLabel } from '../../../components/chat/ReactionChips'
import { ToastType } from '../../../components/toast/BaseToast'
import { ThemedText } from '../../../components/texts/ThemedText'
import { useTheme } from '../../../contexts/theme'
import { Screens } from '../../../types/navigators'
import { useMeasuredKeyboardOffset } from '../../trust-tasks/screens/keyboardOffset'
import { localDayKey } from '../../../utils/localDay'
import { testIdWithKey } from '../../../utils/testable'
import EmojiPickerSheet from '../../chat/emoji/EmojiPickerSheet'
import { isAgentRoomsEnabled } from '../../connected-agents/agentRoomsFlag'
import { useRoomMentionables } from '../../connected-agents/rooms/hooks'
import { useOwnAgentNames } from '../../connected-agents/rooms/ownAgentNames'
import { useMemberListAgentsNamed, useRoomAgentsNamed } from '../components/roomAgentsNamed'
import { AddAgentFlowFor, openConnectAgentFor } from '../components/AddAgentFlow'
import { agentsElsewhereOf } from '../components/AgentsElsewhereLine'
import { type ComposerContext, RoomComposer, type RoomComposerProps } from '../components/RoomComposer'
import { RoomFileSheet } from '../components/RoomFileSheet'
import { isUnconfirmed, RoomFromLastTime } from '../components/RoomFromLastTime'
import { RoomSaved } from '../components/RoomSaved'
import { useFloatingDay } from '../components/useFloatingDay'
import { isComingSoon, RoomFeatureCard } from '../components/RoomFeatureCard'
import { RoomBarTitle } from '../components/RoomBarTitle'
import { RoomNotJoined } from '../components/RoomNotJoined'
import { RoomIdentitySheet } from '../components/RoomIdentitySheet'
import { useDirectoryNames, useDirectoryService } from '../../directory/useDirectory'
import { PetnamesProvider } from '../components/memberWords'
import { RoomNoteMarker } from '../components/RoomNoteMarker'
import { RoomNotesWaiting } from '../components/RoomNotesWaiting'
import { RoomThreadPost, RoomThreadReactions } from '../components/RoomThreadPost'
import { RoomWithdrawSheet } from '../components/RoomWithdrawSheet'
import { memberText } from '../components/roomWords'
import { roomTitle } from '../components/RoomRow'
import { roomsStatusText } from '../components/roomsStatusText'
import { SampleDataBanner } from '../components/SampleDataBanner'
import { type InertText, toInertText } from '../inertText'
import { permanentRefusal, postRefusalWhy } from '../postRefusal'
import { isChatPost, isNoteMarker, reactionValueOfBody, readMarkerOf, type RoomPost } from '../roomPosts'
import { byArrival, drawnInChat, quotedWords, type RoomReactionTally } from '../roomThread'
import { openInMyAgent } from '../roomLinks'
import { publicCardNameOf } from '../publicCardName'
import type { Identity, RecordFeatures, RoomFile, RoomSummary } from '../types'
import { useMyName } from '../useMyName'
import { usePetnames } from '../usePetname'
import { useInViewAndActive } from '../useInViewAndActive'
import { useRoomEntered } from '../useRoomEntered'
import { type RoomListing, useRoom } from '../useRoom'
import { OLDER_PAGE_AHEAD_SCREENS, POSTS_PAGE, ROOM_POLL_MS, useRoomPosts } from '../useRoomPosts'
import { useRoomNameWrite } from '../useRoomNameWrite'
import { markRoomSeen, useRoomRows } from '../useRoomRows'
import { useRoomDraft } from '../useRoomDraft'
import { listedKeyOf, type PendingPost, useRoomSend } from '../useRoomSend'
import { useRoomsService } from '../useRoomsService'
import { useRoomThread } from '../useRoomThread'
import { isPendingRecordKey, usePendingWrites, withPendingWrites } from '../pendingRecordWrites'
import { useRecordSending } from '../useRecordSending'

const NO_LISTINGS: readonly RoomListing[] = []

type Item = { kind: 'day'; key: string; date: Date } | { kind: 'post'; key: string; post: RoomPost }

/**
 * Posts newest first, for a list drawn from the bottom up (`inverted`, as the person-to-person chat's): each day's
 * pill comes after that day's posts, so it shows above them. Posts with no time take no pill.
 */
export const withDayPills = (posts: RoomPost[]): Item[] => {
  const items: Item[] = []
  let day: { key: string; date: Date } | undefined
  const pill = (d: { key: string; date: Date }): Item => ({ kind: 'day', key: `day-${d.key}`, date: d.date })
  for (const post of posts) {
    const key = post.at ? localDayKey(post.at) : undefined
    if (post.at && key && key !== day?.key) {
      if (day) items.push(pill(day))
      day = { key, date: post.at }
    }
    items.push({ kind: 'post', key: `post-${post.key}-${post.version}`, post })
  }
  if (day) items.push(pill(day))
  return items
}

/** A post on its way, drawn as the member's own until the room's list carries it. */
export const pendingAsPost = (
  pending: PendingPost,
  actingAs: RoomPost['author'],
  /** The room is open: a reply its host itself refused says the room did not accept it. */
  open = false
): RoomPost => ({
  key: pending.localId,
  version: 0,
  author: actingAs,
  byAgent: false,
  mine: true,
  at: pending.at,
  text: toInertText(pending.text),
  isChatMessage: true,
  ...(pending.inReplyTo ? { inReplyTo: pending.inReplyTo } : {}),
  retracted: false,
  pinned: false,
  unread: false,
  delivery: pending.state === 'sent' ? undefined : pending.state,
  ...(pending.state === 'failed' && pending.refused ? { refused: pending.refused } : {}),
  ...(open &&
  pending.state === 'failed' &&
  pending.inReplyTo &&
  pending.refused &&
  'code' in pending.refused &&
  pending.refused.fromHost
    ? { replyRefused: true as const }
    : {}),
  files: pending.file
    ? [
        {
          fileId: pending.localId,
          name: toInertText(pending.file.name),
          mediaType: pending.file.mimeType,
          size: pending.file.size,
        },
      ]
    : [],
  progress:
    pending.state === 'sending' && pending.progress && pending.progress.total > 0
      ? Math.min(1, pending.progress.sent / pending.progress.total)
      : undefined,
})

/** Whether a post has words: what Copy copies, and what an edit changes. A file's name is not one. */
const hasWords = (post: RoomPost): boolean => !!String(post.text)

/** A post already in the room with words or a file to act on. A withdrawn message has neither. */
export const canActOn = (post: RoomPost): boolean =>
  !post.delivery && !post.retracted && !post.unread && (hasWords(post) || post.files.length > 0)

/** What a note's line says when the note has no title: the start of its text, cut by the line itself. */
const firstLineOf = (text: InertText): InertText | undefined =>
  (String(text)
    .split('\n')
    .find((line) => line.trim()) as InertText | undefined) ?? undefined

/** A note's reactions, under its line in the chat. */
const RoomMarkerChips: React.FC<{ tallies: readonly RoomReactionTally[]; onOpen: () => void }> = ({
  tallies,
  onOpen,
}) => {
  const { t } = useTranslation()
  const chips = tallies.map((tally) => ({ value: tally.shown, count: tally.count, mine: tally.mine }))
  return (
    <View style={{ marginLeft: 12, marginBottom: 4 }}>
      <ReactionChips
        chips={chips}
        isMe={false}
        label={reactionChipsLabel(t, chips)}
        onPress={onOpen}
        testID={testIdWithKey('RoomNoteReactions')}
      />
    </View>
  )
}

/**
 * The composer with P1's "+" sheet and mentions (steps 7.13 and 7.14; backlog 3, Section B, Part T2), fed by fb's
 * `useRoomAgents` and `useRoomMentionables`. "Add my agent" starts T1's add flow on the same answer.
 *
 * - The "+" opens the sheet only when the room is offered and the owner has an `active` agent here: one addable, or
 *   one already in the room (**decided here**: an active agent of another persona can't be added to this room, so it
 *   gives no sheet). Otherwise the "+" picks a file at once, as on the tip.
 * - "@" offers the owner's active agents in this room, only when the room is offered.
 */
const AgentRoomComposer: React.FC<RoomComposerProps & { roomId: string }> = ({ roomId, ...props }) => {
  const room = useRoomAgentsNamed(roomId)
  const mentionables = useRoomMentionables(roomId)
  // Other members' agents in this room whose handle is known (283.14, Alberto: "Agents and people"). Offered whatever
  // the room's agent setting: that decides whether the owner may ADD an agent, not whether one already here may be named.
  // One with no known handle has nothing whole to insert and is left out. Picked, it is "@handle" as text, which is how
  // that agent finds a mention in an open room; `mentions` stays the owner's own agents (useRoomSend).
  const others = useMemberListAgentsNamed(roomId).others
  const agentMentions = useMemo(() => {
    const own = room.offered ? mentionables.map((m) => ({ name: m.name, handle: m.handle })) : []
    const taken = new Set(own.map((m) => m.handle.toLowerCase()))
    const theirs = others
      .filter((a) => a.handle && !taken.has(a.handle.toLowerCase()))
      .map((a) => ({ name: a.name, handle: a.handle }))
    return [...own, ...theirs]
  }, [room.offered, mentionables, others])
  const [adding, setAdding] = useState(false)
  const hasAgent = room.offered && (room.addable.length > 0 || mentionables.length > 0)
  // Agents, but none of this room's persona (283.7): the sheet says why none can be added, and the way on.
  const elsewhere = hasAgent ? undefined : agentsElsewhereOf(room)
  const navigation = useNavigation()
  return (
    <>
      <RoomComposer
        {...props}
        moreSheet={
          hasAgent || elsewhere
            ? {
                showAddAgent: room.addable.length > 0,
                setting: room.setting,
                tier: room.tier,
                ...(room.role ? { role: room.role } : {}),
                onAddAgent: () => setAdding(true),
                elsewhere,
                onConnectAgent: () => openConnectAgentFor(navigation, room.personaDid),
              }
            : undefined
        }
        mentionables={agentMentions.length > 0 ? agentMentions : undefined}
      />
      <AddAgentFlowFor roomId={roomId} room={room} start={adding} onEnd={() => setAdding(false)} />
    </>
  )
}

/** The room's composer: P1's, only when `isAgentRoomsEnabled()`; with either switch off, the tip's, and no hook runs. */
const Composer: React.FC<RoomComposerProps & { roomId: string }> = ({ roomId, ...props }) =>
  isAgentRoomsEnabled() ? <AgentRoomComposer roomId={roomId} {...props} /> : <RoomComposer {...props} />

/**
 * The room's safe-area edges. Inside a tab navigator (Messages, My Agent, Settings' My VTA) the tab bar is under the
 * screen and already stands over the home indicator, so a bottom edge drew an empty band between the composer and the
 * tab bar (283.7). Outside one, the bottom edge keeps the composer above the home indicator, as before.
 */
export const roomEdges = (inTab: boolean): Edge[] => (inTab ? ['left', 'right'] : ['left', 'right', 'bottom'])

const RoomScreen: React.FC = () => {
  const { t } = useTranslation()
  const { ColorPalette } = useTheme()
  const params = useRoute()?.params as { roomId?: string; attach?: number } | undefined
  const roomId = params?.roomId ?? ''
  const navigation = useNavigation() as unknown as {
    navigate: (name: string, params: object) => void
    setOptions: (options: { title: string; headerTitle: (props: { tintColor?: string }) => React.ReactNode }) => void
  }
  const service = useRoomsService()
  // The composer rides above the keyboard. The view's offset is where its parent starts on screen, measured: on iOS 26
  // the header height a screen is told is the status bar alone, and the composer stayed under the keyboard.
  const headerHeight = useHeaderHeight()
  const keyboard = useMeasuredKeyboardOffset(headerHeight)
  // A tab bar under the screen: the bottom-tabs navigator gives its height to its screens, and nothing outside one.
  const edges = roomEdges(useContext(BottomTabBarHeightContext) !== undefined)
  // The chat lists no files or notes of its own: its posts are the feed's, and the other parts have their screens.
  const state = useRoom(service, roomId, NO_LISTINGS)
  const { room, roomCapabilities } = state
  const canList = roomCapabilities?.listNotes.status === 'available'
  const inView = useInViewAndActive()
  // The chat draws its posts and not the room's notes: a page is counted in chat posts.
  const feed = useRoomPosts(
    service,
    roomId,
    room?.actingAs,
    !!room && canList && room.joined !== false,
    inView,
    isChatPost,
    // The chat of an open, attributed or private room is kept in the wallet and opens on it (rooms/messageCache;
    // Alberto, 11-18: private rooms too). Never a room whose tier is unknown (custody-only): the tiers are named, never
    // "not unknown".
    {
      ...((room?.tier === 'open' || room?.tier === 'attributed' || room?.tier === 'private') && room.communityDid
        ? { messageCache: { communityDid: room.communityDid, validUntil: room.validUntil } }
        : {}),
      // Before the room is known, its kept copy is drawn by the identity this phone says acts there, and taken down if
      // the room, once read, says otherwise or cannot be read (useRoomPosts `seedBeforeRoom`).
      seedBeforeRoom: true,
      roomNotRead: state.failed && !room && !state.noAnswer,
      roomNoAnswer: state.failed && !room && state.noAnswer,
      roomNoAnswerOf: state.noAnswerOf,
    }
  )
  // The posts drawn are the phone's own copy from before (the kept copy, or this run's last listing), and the room's
  // first listing has not answered yet (useRoomPosts `unconfirmed`). Said under the newest post until it has.
  const unconfirmed = isUnconfirmed(feed)
  // Nobody answered, and the kept posts stay (useRoomPosts `saved`). While the member's own retry of the room is out it
  // is said as updating; a retry nobody asked for leaves the line as it is.
  const [retrying, setRetrying] = useState(false)
  useEffect(() => {
    if (retrying && !state.reading && !state.refreshing) setRetrying(false)
  }, [retrying, state.reading, state.refreshing])
  const saved = feed.saved === true && !retrying
  const { reload: reloadRoom } = state
  const { pollNow: askListing } = feed
  const trySavedAgain = useCallback(() => {
    if (room) return askListing()
    setRetrying(true)
    reloadRoom()
  }, [room, askListing, reloadRoom])
  // The room as Messages' row has it (kept across runs, rowsAtStart): what the bar's title is drawn from until the room
  // itself is read. Never a room not joined: that one says so in place of its posts, once read.
  const row = useRoomRows().rows.find((shownRow) => shownRow.roomId === roomId)
  const lastKnown = useMemo<RoomSummary | undefined>(
    () =>
      row && !row.notJoined
        ? {
            roomId: row.roomId,
            name: row.roomName,
            nameFrom: row.nameFrom,
            source: 'community',
            communityDid: row.communityDid,
            ...(row.communityName !== undefined ? { communityName: row.communityName } : {}),
            // No badge for a row kept before the tier was (a build before 282), as for a room whose tier is unknown.
            tier: row.tier ?? 'unknown',
            ...(row.validUntil !== undefined ? { validUntil: row.validUntil } : {}),
            standing: 'member',
          }
        : undefined,
    [row]
  )
  // The community the names on this screen are read by: the room's, and the row's until the room is read.
  const communityDid = room?.communityDid ?? lastKnown?.communityDid
  // A reaction, edit or withdrawal the member just asked for, laid over the posts until the room's list carries it.
  const pendingWrites = usePendingWrites(feed.posts)
  // The member's own writes that succeeded but have not landed in the posts: the room keeps its 10 s poll for them, so a
  // lost signal never leaves a reaction off the screen past its overlay (useRoomPosts awaitWrites).
  const { awaitWrites } = feed
  useEffect(
    () => awaitWrites(pendingWrites.writes.flatMap((w) => (w.written ? [w.written] : []))),
    [awaitWrites, pendingWrites.writes]
  )
  const posts = useMemo(
    () => (feed.posts ? withPendingWrites(feed.posts, pendingWrites.writes) : undefined),
    [feed.posts, pendingWrites.writes]
  )
  // What the records say about each other: reactions, the quotes above replies, and who wrote a record first.
  const thread = useRoomThread(service, roomId, room?.actingAs, posts)
  // The post a long press is on, and the post whose chips were tapped.
  const [actionFor, setActionFor] = useState<RoomPost>()
  const [reactionsFor, setReactionsFor] = useState<readonly RoomReactionTally[]>()
  // What else the sheet may offer: replies, reactions, and changing the member's own message. Off in every build.
  const records = useRecordSending(service, state.room, roomId)
  // What the next Send answers, the message it rewrites, the one being withdrawn, and the one the full picker is for.
  const [replyTo, setReplyTo] = useState<RoomPost>()
  const [editing, setEditing] = useState<RoomPost>()
  const [withdrawing, setWithdrawing] = useState<RoomPost>()
  const [pickerFor, setPickerFor] = useState<RoomPost>()
  // On screen, a post that fails is marked in the list; away from it, a notice says so (useRoomNotices).
  const outbox = useRoomSend(service, roomId, feed.refresh, {
    onScreen: inView,
    roomName: room ? roomTitle(t, room) : undefined,
  })
  // The post being written is kept per room (useRoomDraft), so it comes back with the room after an inactivity lock.
  const { agent } = useAgent()
  const draft = useRoomDraft(agent, roomId)
  const [openedFile, setOpenedFile] = useState<RoomFile>()
  // Whose sheet is open: the member's own, from the composer, or another member's, from their name.
  const [sheetFor, setSheetFor] = useState<Identity>()
  const me = useMyName(communityDid)
  // The member's own names for the community's members, read once for every label on this screen.
  const petnames = usePetnames(communityDid)
  // The phone's own agents by their Keyring names, for the reply bar, which sits above the screen's PetnamesProvider:
  // the same read the provider makes, joined (T6GD-RSA4).
  const ownAgentNames = useOwnAgentNames()
  // The names other authors wrote on their own directory cards, where they show them to members.
  const directory = useDirectoryService()
  // The room's other writers: the posts drawn, then everyone else the room's listing names, such as a member who only
  // reacted, wrote a note or posted further up. Agents are not people here (they are offered by handle).
  const { listedAuthors } = feed
  const writers = useMemo(() => {
    const agents = new Set<string>()
    const people: string[] = []
    for (const p of feed.posts ?? []) {
      const did = p.author?.did
      if (p.mine || !did) continue
      if (p.byAgent) agents.add(did)
      else if (!people.includes(did)) people.push(did)
    }
    for (const did of listedAuthors) if (!agents.has(did) && !people.includes(did)) people.push(did)
    return people.filter((did) => !agents.has(did))
  }, [feed.posts, listedAuthors])
  // The posts' authors as before, then only the writers not among them: the list is unchanged where no one else wrote.
  const authors = useMemo(() => {
    const drawn = (feed.posts ?? []).flatMap((p) => (!p.mine && p.author ? [p.author.did] : []))
    return drawn.concat(writers.filter((did) => !drawn.includes(did)))
  }, [feed.posts, writers])
  const directoryNames = useDirectoryNames(directory, communityDid, authors)
  // The names members gave themselves in this room (their `memberProfile` records the screen holds).
  const { roomNames } = feed
  // The name on the member's own community card, offered in their name box as one tap only where the card shows it
  // to the public (publicCardNameOf). Read when they open the box, not here.
  const publicCardName = useCallback(
    () => (directory && communityDid ? publicCardNameOf(directory, communityDid) : Promise.resolve(undefined)),
    [directory, communityDid]
  )
  // The member's own name in this room, for their sheet: undefined where none can be sent (useRoomNameWrite).
  const nameWrite = useRoomNameWrite(
    service,
    roomId,
    room?.tier,
    room ? roomNames.get(room.actingAs.did) : undefined,
    feed.refresh,
    directory && communityDid ? publicCardName : undefined
  )
  // The people "@" offers (283.14): the room's other writers this phone has a name for: the member's own name for them
  // first, then the name they gave themselves in this room, then the one on their directory card. One known only as
  // "Member …xxxx" is left out: that is not a name anyone would write. Plain text when picked.
  const mentionPeople = useMemo(() => {
    const people: { name: string }[] = []
    for (const did of writers) {
      const name = petnames.get(did) ?? roomNames.get(did) ?? directoryNames.get(did)
      if (name) people.push({ name })
    }
    return people.length > 0 ? people : undefined
  }, [writers, petnames, roomNames, directoryNames])
  const { reload } = state
  // A room that could not be read is read again while it is in view, at the posts' pace: nothing else reads it (the
  // posts poll waits for the room). useRoom reads it again the moment the agent's session opens; this is the fallback
  // for a read that failed with nothing to wait for (#772, 10-30). Once per failed read, never while one is out: the
  // agent's client sends one task at a time, and reads piled up behind a slow one would hold a post behind them.
  const readFailed = state.failed && !room
  useEffect(() => {
    if (!readFailed || !inView || state.reading) return
    const timer = setTimeout(reload, ROOM_POLL_MS)
    return () => clearTimeout(timer)
  }, [readFailed, inView, state.reading, reload])
  const canOpenFiles = roomCapabilities?.openFile.status === 'available'
  // How large a file this room's host takes, asked once posting a file is possible here.
  const uploadOn = roomCapabilities?.uploadFile.status === 'available'
  const [fileLimit, setFileLimit] = useState<number>()
  useEffect(() => {
    if (!uploadOn || !service?.fileLimit) return
    let live = true
    service
      .fileLimit(roomId)
      .then((limit) => live && setFileLimit(limit))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [uploadOn, service, roomId])
  const { settle } = outbox
  // A post leaves the outbox once the room's own list shows it, whatever its own answer said (useRoomSend, IN-736).
  useEffect(() => {
    if (feed.posts) settle(new Set(feed.posts.map((p) => p.key)))
  }, [feed.posts, settle])
  // Before the effect below, so that entering the room counts what it shows: a room marked unread on another device
  // stays unread here until the person navigates to it again (useRoomEntered), whatever a screen left open shows.
  useRoomEntered(service, roomId)
  // What the member has on screen is seen: Messages counts only the posts after it (rooms in Messages, R1).
  useEffect(() => {
    if (!inView || !feed.posts?.length) return
    const seen = readMarkerOf(feed.posts)
    markRoomSeen(service, roomId, seen.version, seen.createdAt)
  }, [inView, feed.posts, service, roomId])
  // A sent post leaves the outbox in the effect above, so one frame after the list first carries it. Drawn for that
  // frame it showed twice, and the chat jumped up a bubble and back (279.3): it is left out here as soon as it is listed.
  const pendingPosts = useMemo(() => {
    const listed = new Set(feed.posts?.map((p) => p.key))
    return outbox.pending
      .filter((p) => {
        const key = listedKeyOf(p)
        return !(key && listed.has(key))
      })
      .map((p) => pendingAsPost(p, room?.actingAs, room?.tier === 'open'))
  }, [outbox.pending, feed.posts, room?.actingAs, room?.tier])
  // The list is drawn from the bottom up, so offset 0 is the newest post: a post just sent shows there.
  const list = useRef<FlatList<Item>>(null)
  // The day of the posts at the top of the screen, floated while the member scrolls (as the person-to-person chat's).
  const floating = useFloatingDay()
  const { send: outboxSend } = outbox
  const { send: sendRecord, learn, typedMessages } = records
  const { track } = pendingWrites
  const actingAs = room?.actingAs
  const { refresh } = feed
  // A write refused or failed: said in the words a post uses. A room that no longer takes it is read again.
  const notSent = useCallback(
    (e: unknown, words: string) => {
      if (e instanceof Error && e.name === 'RecordMembersNotPermitted') {
        // The refusal says what the room takes now (`RecordMembersNotPermitted.features`): the sheet follows it, and so
        // do the words, for a room this phone saw take them (`RecordFeatures.wereOn`).
        const told = (e as Error & { features?: RecordFeatures }).features
        learn(told)
        // The member's agent is what can't write it: the words say so, rather than blame the room.
        const agentCannot = !!told && !told.unresolved && !told.canSeal && !told.hostTakesNone
        Toast.show({
          type: ToastType.Error,
          text1: t(
            told?.wereOn ? 'Rooms.RecordsTurnedOff' : agentCannot ? 'Rooms.AgentNeedsUpdate' : 'Rooms.RecordsNotOn'
          ) as string,
        })
        return
      }
      const refusal = permanentRefusal(e)
      Toast.show({
        type: ToastType.Error,
        text1: t(words) as string,
        ...(refusal ? { text2: postRefusalWhy(t, refusal) } : {}),
      })
    },
    [learn, t]
  )
  const send = useCallback(
    (text: string, file?: Parameters<typeof outboxSend>[1]): boolean | Promise<boolean> => {
      if (editing) {
        const target = editing
        const body = text.trim()
        if (!body) return false
        return track({ type: 'edit', key: target.key, body, at: new Date().toISOString() }, () =>
          sendRecord({ type: 'edit', key: target.key, body })
        ).then(
          () => {
            setEditing(undefined)
            refresh()
            return true
          },
          (e: unknown) => {
            notSent(e, 'Rooms.EditNotSent')
            return false
          }
        )
      }
      const sending = outboxSend(text, file, {
        ...(replyTo && !file ? { inReplyTo: { key: replyTo.key, version: replyTo.version } } : {}),
        ...(typedMessages && !file ? { asRecord: true } : {}),
      })
      if (sending) {
        setReplyTo(undefined)
        list.current?.scrollToOffset({ offset: 0, animated: true })
      }
      return sending
    },
    [outboxSend, editing, replyTo, typedMessages, sendRecord, refresh, notSent, track]
  )
  /**
   * One reaction per person, as in chat: a new value rewrites the member's reaction to this post, the value they already
   * chose takes it back, and a first one is a new record. Another app may have left several: each holding the value
   * goes, and a new value rewrites the newest.
   */
  const react = useCallback(
    async (target: RoomPost, emoji: string) => {
      const value = reactionValueOfBody(emoji)
      if (!value) return
      const held = thread.mine.get(target.key) ?? []
      // One change at a time on a post: a reaction still on its way has no record to rewrite or take back yet.
      if (held.some((r) => isPendingRecordKey(r.key))) return
      const same = held.filter((r) => r.value === value)
      try {
        if (same.length > 0)
          await Promise.all(
            same.map((r) => track({ type: 'withdraw', key: r.key }, () => sendRecord({ type: 'withdraw', key: r.key })))
          )
        else if (held.length > 0)
          await track({ type: 'changeReaction', key: held[0].key, value: emoji }, () =>
            sendRecord({ type: 'changeReaction', key: held[0].key, value: emoji })
          )
        else {
          const write = {
            type: 'reaction',
            value: emoji,
            target: { key: target.key, version: target.version },
          } as const
          if (actingAs) await track({ ...write, author: actingAs }, () => sendRecord(write))
          else await sendRecord(write)
        }
        refresh()
      } catch (e) {
        notSent(e, 'Chat.ReactionNotSent')
      }
    },
    [thread.mine, sendRecord, refresh, notSent, track, actingAs]
  )
  const withdraw = useCallback(
    async (target: RoomPost) => {
      setWithdrawing(undefined)
      try {
        await track({ type: 'withdraw', key: target.key }, () => sendRecord({ type: 'withdraw', key: target.key }))
        refresh()
      } catch (e) {
        notSent(e, 'Rooms.WithdrawNotSent')
      }
    },
    [sendRecord, refresh, notSent, track]
  )
  // The room in the bar above, once it is known (the room, or Messages' row until it is read): its name, where it is and
  // its kind, and a tap opens its details (RoomBarTitle). "Room" until then. Only this room's own: a room opened in place
  // of another (the same route, another roomId, as an ending-access notice does) keeps the one before in `room` until
  // its own read answers, or for good if that read fails, so the bar would have named, and opened, the room left.
  const titled = room?.roomId === roomId ? room : lastKnown
  const barTitle = titled ? roomTitle(t, titled) : t('Rooms.Room')
  // Before paint, so a switched room's bar is never drawn with the one before.
  useLayoutEffect(() => {
    navigation.setOptions({
      // `title` stays: it names the screen for Back and the OS.
      title: barTitle,
      headerTitle: ({ tintColor }) => (
        <RoomBarTitle
          room={titled}
          onOpenDetails={() => navigation.navigate(Screens.RoomInfo, { roomId })}
          tintColor={tintColor}
        />
      ),
    })
  }, [navigation, barTitle, titled, roomId])
  const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: ColorPalette.brand.primaryBackground },
    list: { paddingHorizontal: 12, paddingBottom: 16, gap: 2 },
    muted: { color: ColorPalette.grayscale.mediumGrey },
    centered: { padding: 16, gap: 8 },
    floatingDay: { position: 'absolute', top: 0, left: 0, right: 0, alignItems: 'center' },
    warn: {
      flexDirection: 'row',
      gap: 10,
      marginHorizontal: 16,
      padding: 12,
      borderRadius: 8,
      borderWidth: 1,
      backgroundColor: ColorPalette.notification.warn,
      borderColor: ColorPalette.notification.warnBorder,
    },
    warnText: { flex: 1, color: ColorPalette.notification.warnText },
    pollFailed: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: 6, paddingVertical: 8 },
    tryAgain: { color: ColorPalette.brand.primary, fontWeight: 'bold' },
  })

  if (!service)
    return (
      <SafeAreaView style={styles.container} edges={edges}>
        <ThemedText style={styles.centered} testID={testIdWithKey('RoomsOff')}>
          {t('Rooms.Off')}
        </ThemedText>
      </SafeAreaView>
    )

  // The room read, with what may be done in it. Before that (a cold start waits for the first rooms listing to say which
  // identity acts here), the screen is drawn from what the phone has: the row in the bar's title, the kept posts read-only
  // (useRoomPosts `seedBeforeRoom`) and the composer with Send held. Until 279.5 this drew only a spinner (YJPT-6WC8);
  // until 282 the posts under a plain name, with no header card, composer or sender names, for the ~3 s the room took.
  const known = room && roomCapabilities ? { room, capabilities: roomCapabilities } : undefined
  const drawnEarly =
    !known && (!state.unreachable || feed.saved === true) && (!!lastKnown || (unconfirmed && !!feed.posts?.length))
  if (!known && !drawnEarly)
    return (
      <SafeAreaView style={styles.container} edges={edges} testID={testIdWithKey('RoomScreen')}>
        <SampleDataBanner service={service} />
        {state.unreachable ? (
          <View style={styles.centered}>
            <ThemedText testID={testIdWithKey('RoomReadFailed')}>{t('Rooms.RoomReadFailed')}</ThemedText>
            <Button
              title={t('Rooms.TryAgain')}
              buttonType={ButtonType.Secondary}
              onPress={state.reload}
              testID={testIdWithKey('RoomTryAgain')}
            />
          </View>
        ) : (
          <ActivityIndicator
            style={styles.centered}
            color={ColorPalette.brand.primary}
            testID={testIdWithKey('RoomReading')}
          />
        )}
      </SafeAreaView>
    )
  const capabilities = known?.capabilities

  // The member's value on the post the sheet is for, in the form the quick reactions are written in.
  const myValue = actionFor ? thread.mine.get(actionFor.key)?.[0]?.value : undefined
  const selectedReaction = myValue
    ? (thread.reactions.get(actionFor?.key ?? '')?.find((tally) => tally.value === myValue)?.shown ?? myValue)
    : undefined
  const composerContext: ComposerContext | undefined = editing
    ? { kind: 'edit', text: String(editing.text), onCancel: () => setEditing(undefined) }
    : replyTo
      ? {
          kind: 'reply',
          name: replyTo.mine
            ? (t('Rooms.You') as string)
            : replyTo.author
              ? (ownAgentNames.get(replyTo.author.did) ??
                memberText(
                  t,
                  replyTo.author,
                  petnames.get(replyTo.author.did),
                  directoryNames.get(replyTo.author.did),
                  roomNames.get(replyTo.author.did)
                ))
              : (t('Rooms.QuoteNoAuthor') as string),
          text: quotedWords(replyTo),
          onCancel: () => setReplyTo(undefined),
        }
      : undefined
  // The member's own message, words or a file: a withdrawal takes the post back whole, so a file with no words may go
  // too (posting the wrong file is the likelier slip). A post with neither is already withdrawn and opens no sheet.
  const changing = actionFor && records.canChange(actionFor) ? actionFor : undefined
  // An edit writes new words alone, so on a post that carries a file it would drop the file: withdrawn, never edited.
  const editable = changing && changing.files.length === 0 ? changing : undefined
  // A file with no words: with no reply or reaction to offer, the sheet would be empty, so it says why instead.
  const nothingToOffer = !!actionFor && !hasWords(actionFor) && !records.replies && !records.reactions
  const unavailable = capabilities ? roomsStatusText(t, capabilities.listNotes, 'listNotes') : undefined
  const cannotPost = capabilities ? roomsStatusText(t, capabilities.write, 'write') : undefined
  // A file is posted from the composer, so "Add a file" is offered only where the room takes one (`uploadFile`) and
  // its files can be listed, so a posted file is seen.
  const canAttach = capabilities?.uploadFile.status === 'available' && capabilities.listFiles.status === 'available'
  // Titled records and removed ones are the room's notes, on their own screen; the chat shows the rest.
  const chatPosts = posts?.filter(isChatPost)
  // The notes the chat leaves out, said under an empty chat: a note from the web page read as an empty room (IN-434).
  const notesHere = posts?.filter(isNoteMarker) ?? []
  // In a chat with messages, a note is one line at its time (RoomNoteMarker). In a chat with none, the card below says it.
  const hasMessages = !!chatPosts?.length || pendingPosts.length > 0
  const items = hasMessages
    ? withDayPills([
        ...pendingPosts,
        ...byArrival(thread.posts.filter((post) => drawnInChat(post, thread, thread.held.get(post.key)))),
      ])
    : []
  const shown = unavailable ? [] : items

  const empty = !capabilities ? (
    // The room not read yet and nothing kept to draw: its posts are being read, under the header the phone already has.
    <ActivityIndicator
      style={styles.centered}
      color={ColorPalette.brand.primary}
      testID={testIdWithKey('RoomPostsReading')}
    />
  ) : isComingSoon(capabilities.listNotes) ? (
    <RoomFeatureCard status={capabilities.listNotes} feature="notes" />
  ) : unavailable ? (
    <ThemedText style={[styles.muted, styles.centered]} testID={testIdWithKey('RoomPostsUnavailable')}>
      {unavailable}
    </ThemedText>
  ) : feed.failed && !feed.posts ? (
    <ThemedText style={[styles.muted, styles.centered]} testID={testIdWithKey('RoomPostsFailed')}>
      {t('Rooms.PostsFailed')}
    </ThemedText>
  ) : feed.posts ? (
    <View style={styles.centered}>
      <ThemedText style={styles.muted} testID={testIdWithKey('RoomPostsNone')}>
        {t('Rooms.PostsNone')}
      </ThemedText>
      {notesHere.length > 0 ? (
        <RoomNotesWaiting
          count={notesHere.length}
          newest={notesHere[0].title ?? firstLineOf(notesHere[0].text)}
          onOpen={() => navigation.navigate(Screens.RoomPart, { roomId, part: 'notes' })}
        />
      ) : null}
    </View>
  ) : (
    <ActivityIndicator
      style={styles.centered}
      color={ColorPalette.brand.primary}
      testID={testIdWithKey('RoomPostsReading')}
    />
  )

  return (
    <PetnamesProvider names={petnames} directoryNames={directoryNames} roomNames={roomNames}>
      <SafeAreaView style={styles.container} edges={edges} testID={testIdWithKey('RoomScreen')}>
        <SampleDataBanner service={service} />
        {feed.check?.verdict === 'conflict' ? (
          <View style={styles.warn} accessibilityRole="alert" testID={testIdWithKey('RoomHostConflict')}>
            <Icon name="alert-outline" size={22} color={ColorPalette.notification.warnText} />
            <ThemedText style={styles.warnText}>{t('Rooms.HostConflict')}</ThemedText>
          </View>
        ) : null}
        {/* Not joined yet: nothing here can be read or sent, and trying again cannot help. Said in place of all of it. */}
        {known?.room.joined === false ? (
          <RoomNotJoined room={known.room} />
        ) : (
          /* keyboard-controller's view, which lifts on Android too: the app draws under the system bars there. */
          <KeyboardAvoidingView
            ref={keyboard.ref}
            onLayout={keyboard.onLayout}
            style={{ flex: 1 }}
            behavior="padding"
            keyboardVerticalOffset={keyboard.offset}
          >
            {/* One list, before the room is read and after: its posts stay where they are when the room arrives. */}
            {known ? null : <View testID={testIdWithKey('RoomBeforeKnown')} />}
            <FlatList
              ref={list}
              testID={testIdWithKey('RoomPosts')}
              data={shown}
              keyExtractor={(item) => item.key}
              // Newest at the bottom, as the person-to-person chat (gifted-chat's list is inverted too). Only with posts:
              // an empty list's message reads from the top.
              inverted={shown.length > 0}
              // The keyboard goes down with a drag on the chat (on iOS it follows the finger, as Messages does), or with a
              // tap on its empty space; a tap on a post's own buttons still does what it says (IN-1248: it could not be
              // put away at all).
              keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
              keyboardShouldPersistTaps="handled"
              // A page is small (POSTS_PAGE posts and their day pills): draw it whole, so "Load older" sits above it.
              initialNumToRender={POSTS_PAGE * 2}
              contentContainerStyle={styles.list}
              renderItem={({ item }) =>
                item.kind === 'day' ? (
                  <DayPill date={item.date} />
                ) : isNoteMarker(item.post) ? (
                  <View>
                    <RoomNoteMarker
                      title={item.post.title ?? firstLineOf(item.post.text)}
                      onOpen={() => navigation.navigate(Screens.RoomPart, { roomId, part: 'notes' })}
                    />
                    {thread.reactions.get(item.post.key) ? (
                      <RoomMarkerChips
                        tallies={thread.reactions.get(item.post.key) ?? []}
                        onOpen={() => setReactionsFor(thread.reactions.get(item.post.key))}
                      />
                    ) : null}
                  </View>
                ) : (
                  <RoomThreadPost
                    thread={thread}
                    post={item.post}
                    // Read-only until the room is read: nothing to act on a post with, and no sheet for its author.
                    onLongPress={known && canActOn(item.post) ? () => setActionFor(item.post) : undefined}
                    onOpenReactions={() => setReactionsFor(thread.reactions.get(item.post.key))}
                    onRetry={
                      item.post.delivery === 'failed'
                        ? () => (item.post.files.length > 0 ? outbox.cancel : outbox.retry)(item.post.key)
                        : undefined
                    }
                    onCancel={item.post.files.length > 0 ? () => outbox.cancel(item.post.key) : undefined}
                    onOpenFile={canOpenFiles ? setOpenedFile : undefined}
                    onOpenAuthor={known ? setSheetFor : undefined}
                  />
                )
              }
              ListEmptyComponent={empty}
              // Only while there are no posts, where it is the way to try again. Drawn bottom up, a list would put the
              // control at the bottom; with posts, the room is read again every few seconds while it is in view.
              refreshControl={
                !known || unavailable || shown.length > 0 ? undefined : (
                  <RefreshControl
                    refreshing={feed.refreshing}
                    onRefresh={feed.refresh}
                    tintColor={ColorPalette.brand.primary}
                  />
                )
              }
              // The header of a list drawn bottom up is at its bottom, under the newest post: where a failed poll is said, and
              // that the posts are the phone's copy from last time until the room's first listing answers.
              ListHeaderComponent={
                feed.pollFailed && shown.length > 0 ? (
                  <View style={styles.pollFailed} testID={testIdWithKey('RoomPollFailed')}>
                    <ThemedText style={styles.muted}>{t('Rooms.RefreshFailed')}</ThemedText>
                    <ThemedText style={styles.muted}>·</ThemedText>
                    <Pressable
                      onPress={feed.pollNow}
                      accessibilityRole="button"
                      hitSlop={12}
                      testID={testIdWithKey('RoomPollTryAgain')}
                    >
                      <ThemedText style={styles.tryAgain}>{t('Rooms.TryAgain')}</ThemedText>
                    </Pressable>
                  </View>
                ) : saved && shown.length > 0 ? (
                  <RoomSaved onTryAgain={trySavedAgain} />
                ) : unconfirmed && shown.length > 0 ? (
                  <RoomFromLastTime />
                ) : null
              }
              // Older posts load as the member scrolls up to them, as a chat's do: the end of a list drawn bottom up is
              // its top. No button.
              onEndReached={feed.hasOlder && !feed.loadingOlder ? feed.loadOlder : undefined}
              onEndReachedThreshold={OLDER_PAGE_AHEAD_SCREENS}
              // Laid out with posts: they are on the screen, and only now is the opening said (useRoomPosts `painted`).
              onContentSizeChange={(_w, h) => {
                if (h > 0 && shown.length > 0) feed.painted()
              }}
              onViewableItemsChanged={floating.onViewableItemsChanged}
              viewabilityConfig={floating.viewabilityConfig}
              onScrollBeginDrag={floating.onScrollStart}
              onMomentumScrollBegin={floating.onScrollStart}
              onScrollEndDrag={floating.onScrollStop}
              onMomentumScrollEnd={floating.onScrollStop}
              // The footer of a list drawn bottom up is at its top, above the oldest post shown: the app's spinner while
              // older posts are read.
              ListFooterComponent={
                feed.loadingOlder ? (
                  <ActivityIndicator
                    style={styles.centered}
                    color={ColorPalette.brand.primary}
                    accessibilityLabel={t('Rooms.Reading')}
                    testID={testIdWithKey('RoomLoadingOlder')}
                  />
                ) : feed.incomplete && !feed.hasOlder && !unconfirmed ? (
                  // Only of the room's own listing: the phone's copy from last time is never a listing that stopped
                  // early, and said so above its posts until the room answered (281.2).
                  <ThemedText style={[styles.muted, styles.centered]} testID={testIdWithKey('RoomPostsIncomplete')}>
                    {t('Rooms.PostsIncomplete')}
                  </ThemedText>
                ) : null
              }
            />
            {/* Over the top of the list, which is the top of this view: pinned there, never in the way of a tap. */}
            {floating.day && shown.length > 0 ? (
              <Animated.View
                pointerEvents="none"
                style={[styles.floatingDay, { opacity: floating.opacity }]}
                testID={testIdWithKey('RoomFloatingDay')}
              >
                <DayPill date={floating.day} />
              </Animated.View>
            ) : null}
            {unavailable ? null : capabilities && isComingSoon(capabilities.write) ? (
              <RoomFeatureCard status={capabilities.write} feature="write" strip />
            ) : (
              <Composer
                // A screen reused for another room (navigating to a room already in the stack updates its params)
                // starts its field afresh: the last room's words never sit in this one's, or are saved as its draft.
                key={roomId}
                roomId={roomId}
                onSend={send}
                context={composerContext}
                unavailable={cannotPost}
                postingAs={
                  me.name
                    ? (t('Rooms.PostingAs', { who: me.name, interpolation: { escapeValue: false } }) as string)
                    : (t('Rooms.PostingAsAddName') as string)
                }
                postingAsName={me.name}
                onPressPostingAs={known ? () => setSheetFor(known.room.actingAs) : undefined}
                canAttach={canAttach}
                maxFileBytes={fileLimit}
                // Asked once the room is read: a request the composer saw before it could attach would be spent.
                attachRequest={known ? params?.attach : undefined}
                // The member may type before the room is read; nothing is sent until it is.
                waiting={!known}
                draft={draft.saved}
                onTextChange={draft.onTextChange}
                mentionPeople={mentionPeople}
              />
            )}
          </KeyboardAvoidingView>
        )}
        <RoomFileSheet service={service} roomId={roomId} file={openedFile} onClose={() => setOpenedFile(undefined)} />
        {/* Copy only, until sending is on and the room takes replies and reactions (useRecordSending); a file with no
            words, the notice alone. */}
        <MessageActions
          visible={!!actionFor}
          onClose={() => setActionFor(undefined)}
          onReact={
            actionFor && records.reactions
              ? (emoji) => {
                  setActionFor(undefined)
                  void react(actionFor, emoji)
                }
              : undefined
          }
          selectedReaction={selectedReaction}
          onMoreReactions={
            actionFor && records.reactions
              ? () => {
                  setActionFor(undefined)
                  setPickerFor(actionFor)
                }
              : undefined
          }
          onReply={
            actionFor && records.replies
              ? () => {
                  setActionFor(undefined)
                  setEditing(undefined)
                  setReplyTo(actionFor)
                }
              : undefined
          }
          onCopy={
            actionFor && hasWords(actionFor)
              ? () => {
                  Clipboard.setString(String(actionFor.text))
                  setActionFor(undefined)
                  Toast.show({ type: ToastType.Success, text1: t('Chat.Copied') as string })
                }
              : undefined
          }
          onEdit={
            editable
              ? () => {
                  setActionFor(undefined)
                  setReplyTo(undefined)
                  setEditing(editable)
                }
              : undefined
          }
          onWithdraw={
            changing
              ? () => {
                  setActionFor(undefined)
                  setWithdrawing(changing)
                }
              : undefined
          }
          notice={
            records.notChecked
              ? (t('Rooms.RecordsNotChecked') as string)
              : records.wereOn
                ? (t('Rooms.RecordsTurnedOff') as string)
                : records.agentCannot
                  ? (t('Rooms.RepliesAgentCannot') as string)
                  : records.notOn || nothingToOffer
                    ? (t('Rooms.RecordsNotOn') as string)
                    : undefined
          }
        />
        <EmojiPickerSheet
          visible={!!pickerFor}
          onSelect={(emoji) => {
            const target = pickerFor
            setPickerFor(undefined)
            if (target) void react(target, emoji)
          }}
          onClose={() => setPickerFor(undefined)}
        />
        <RoomWithdrawSheet
          visible={!!withdrawing}
          onWithdraw={() => withdrawing && void withdraw(withdrawing)}
          onKeep={() => setWithdrawing(undefined)}
        />
        <RoomThreadReactions tallies={reactionsFor} onClose={() => setReactionsFor(undefined)} />
        {known ? (
          <RoomIdentitySheet
            roomName={nameWrite}
            identity={sheetFor}
            // Step 7.14: the room, and whether this author's posts here are an agent's, so the sheet can tell another
            // party's agent from a person (fb's useAgentIdentity). Read by the sheet only with the rooms switch on.
            roomId={roomId}
            byAgent={sheetFor && posts?.some((p) => p.byAgent && p.author?.did === sheetFor.did) ? true : undefined}
            communityDid={known.room.communityDid}
            mine={sheetFor?.did === known.room.actingAs.did}
            me={me}
            onClose={() => setSheetFor(undefined)}
            onOpenProfile={(profileId) => openInMyAgent(navigation, Screens.EditRCard, profileId ? { profileId } : {})}
            onViewCard={
              known.room.communityDid
                ? (memberDid, standIn) => {
                    setSheetFor(undefined)
                    openInMyAgent(navigation, Screens.CommunityMemberCard, {
                      communityDid: known.room.communityDid,
                      memberDid,
                      standIn,
                    })
                  }
                : undefined
            }
          />
        ) : null}
      </SafeAreaView>
    </PetnamesProvider>
  )
}

/** A room's screen starts new for each room: the navigator keeps one route and changes its params. */
const Room: React.FC = () => {
  const params = useRoute()?.params as { roomId?: string } | undefined
  return <RoomScreen key={params?.roomId ?? ''} />
}

export default Room
