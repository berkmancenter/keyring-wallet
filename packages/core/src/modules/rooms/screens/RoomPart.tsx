/**
 * One part of a room, opened from its details (rooms in Messages, R2): its files, the room's library; its notes, the
 * titled records and the markers of removed ones, which the chat leaves out; or its members, the member's own access
 * and the community's list. Each was a tab of the room's screen (data rooms mock), and reads only its own list.
 *
 * Files: opening one shows the attachment sheet; "Add a file" goes back to the chat with its "+" open, since a file is
 * posted from the composer. Notes: a member who may write adds a titled note and edits their own, through the note
 * editor's check before posting; the notes are read again while they are in view, as the chat's posts are. Members: a
 * name opens that member's sheet, and leaving is on the community's screen. With agent connect's rooms tier on, the
 * room's agents (`useMemberListAgents`) are given to the members tab, and one opens the same sheet as an agent's.
 *
 * @module rooms/screens/RoomPart
 */
import { useNavigation, useRoute } from '@react-navigation/native'
import type { TFunction } from 'i18next'
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import Button, { ButtonType } from '../../../components/buttons/Button'
import { ThemedText } from '../../../components/texts/ThemedText'
import { useTheme } from '../../../contexts/theme'
import { Screens } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import { useDirectoryNames, useDirectoryService } from '../../directory/useDirectory'
import { useMemberListAgentsNamed } from '../components/roomAgentsNamed'
import { PetnamesProvider } from '../components/memberWords'
import { RoomFileSheet } from '../components/RoomFileSheet'
import { RoomFilesTab } from '../components/RoomFilesTab'
import { isUnconfirmed, RoomFromLastTime } from '../components/RoomFromLastTime'
import { RoomIdentitySheet } from '../components/RoomIdentitySheet'
import { RoomMembersTab } from '../components/RoomMembersTab'
import { type NoteEditorTarget, RoomNoteEditor } from '../components/RoomNoteEditor'
import { RoomNotJoined } from '../components/RoomNotJoined'
import { RoomNotesTab } from '../components/RoomNotesTab'
import { roomsStatusText } from '../components/roomsStatusText'
import { isNote } from '../roomPosts'
import { openInMyAgent } from '../roomLinks'
import type { Identity, RoomFile } from '../types'
import { useInViewAndActive } from '../useInViewAndActive'
import { useMyName } from '../useMyName'
import { usePetnames } from '../usePetname'
import { type RoomListing, useRoom } from '../useRoom'
import { keptRoomNames } from '../roomNames'
import { useRoomPosts } from '../useRoomPosts'
import { useRoomNameWrite } from '../useRoomNameWrite'
import { useRoomsService } from '../useRoomsService'

export type RoomPartName = 'files' | 'notes' | 'members'

const LISTINGS: Record<RoomPartName, readonly RoomListing[]> = { files: ['files'], notes: [], members: [] }
const NO_DIDS: readonly string[] = []
const TITLES: Record<RoomPartName, string> = { files: 'Rooms.Files', notes: 'Rooms.Notes', members: 'Rooms.Members' }

/** The part's name as its screen's title. */
export const roomPartTitle = (t: TFunction, part: RoomPartName | undefined): string =>
  t(TITLES[part ?? 'files']) as string

const RoomPartScreen: React.FC = () => {
  const { t } = useTranslation()
  const { ColorPalette } = useTheme()
  const params = useRoute()?.params as { roomId?: string; part?: RoomPartName } | undefined
  const roomId = params?.roomId ?? ''
  const part = params?.part ?? 'files'
  const navigation = useNavigation() as unknown as { navigate: (name: string, params: object) => void }
  const service = useRoomsService()
  const state = useRoom(service, roomId, LISTINGS[part])
  const { room, roomCapabilities, reload } = state
  const inView = useInViewAndActive()
  // Only the notes read the room's posts: they come from the same reading as the chat's.
  const canList = roomCapabilities?.listNotes.status === 'available'
  const feed = useRoomPosts(service, roomId, room?.actingAs, part === 'notes' && !!room && canList, inView)
  const [openedFile, setOpenedFile] = useState<RoomFile>()
  const [noteEditor, setNoteEditor] = useState<NoteEditorTarget>()
  const [sheetFor, setSheetFor] = useState<Identity>()
  const me = useMyName(room?.communityDid)
  const petnames = usePetnames(room?.communityDid)
  // The names members gave themselves in this room: this part's own read (Notes), else what the room's chat kept this
  // run (rooms/roomNames), so the Members and Files parts name people too without reading the room again.
  const kept = keptRoomNames(service, roomId)
  const roomNames = feed.roomNames.size > 0 ? feed.roomNames : kept
  // The member's own name in this room, for their sheet: undefined where none can be sent (useRoomNameWrite).
  const nameWrite = useRoomNameWrite(
    service,
    roomId,
    room?.tier,
    room ? roomNames.get(room.actingAs.did) : undefined,
    feed.refresh
  )
  // The members the Members part lists (283.14): asked about in the community's directory, so each one who shows a card
  // to members is named by it, and their row and their sheet offer "View card". The other parts ask about no one.
  const [memberDids, setMemberDids] = useState<readonly string[]>(NO_DIDS)
  const directoryNames = useDirectoryNames(
    useDirectoryService(),
    room?.communityDid,
    part === 'members' ? memberDids : NO_DIDS
  )
  // The members' Agents section (step 7.14): empty with agent connect's rooms tier off, and the tab draws it only on.
  const agents = useMemberListAgentsNamed(roomId)
  // An agent opened from that section: the sheet is told it is an agent's, with the name it goes by.
  const sheetAgent = sheetFor && [...agents.own, ...agents.others].find((a) => a.did === sheetFor.did)

  const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: ColorPalette.brand.primaryBackground },
    centered: { padding: 16, gap: 8 },
  })

  if (!service)
    return (
      <SafeAreaView style={styles.container} edges={['left', 'right', 'bottom']}>
        <ThemedText style={styles.centered} testID={testIdWithKey('RoomsOff')}>
          {t('Rooms.Off')}
        </ThemedText>
      </SafeAreaView>
    )

  if (!room || !roomCapabilities)
    return (
      <SafeAreaView style={styles.container} edges={['left', 'right', 'bottom']} testID={testIdWithKey('RoomPart')}>
        {state.unreachable ? (
          <View style={styles.centered}>
            <ThemedText testID={testIdWithKey('RoomReadFailed')}>{t('Rooms.RoomReadFailed')}</ThemedText>
            <Button
              title={t('Rooms.TryAgain')}
              buttonType={ButtonType.Secondary}
              onPress={reload}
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

  // Not joined yet: its notes and files cannot be read, and trying again cannot help (RoomNotJoined). Its members are
  // the community's, and show.
  if (room.joined === false && part !== 'members')
    return (
      <SafeAreaView style={styles.container} edges={['left', 'right', 'bottom']} testID={testIdWithKey('RoomPart')}>
        <RoomNotJoined room={room} />
      </SafeAreaView>
    )

  const unavailable = roomsStatusText(t, roomCapabilities.listNotes, 'listNotes')
  const cannotPost = roomsStatusText(t, roomCapabilities.write, 'write')
  // Notes are written wherever the room's write status allows; where it does not, the notes say why.
  const canWriteNotes = !unavailable && !cannotPost
  const canOpenFiles = roomCapabilities.openFile.status === 'available'
  // As the composer's "+": where the room takes a file and its files can be listed (see Room).
  const canAttach =
    roomCapabilities.uploadFile.status === 'available' && roomCapabilities.listFiles.status === 'available'
  // A member's card in the community's directory, by their DID: from their sheet, or from their row in Members.
  const communityDid = room.communityDid
  const viewCard = communityDid
    ? (memberDid: string, standIn: string) => {
        setSheetFor(undefined)
        openInMyAgent(navigation, Screens.CommunityMemberCard, { communityDid, memberDid, standIn })
      }
    : undefined

  return (
    <PetnamesProvider names={petnames} directoryNames={directoryNames} roomNames={roomNames}>
      <SafeAreaView style={styles.container} edges={['left', 'right', 'bottom']} testID={testIdWithKey('RoomPart')}>
        {part === 'files' ? (
          <RoomFilesTab
            files={state.files}
            failed={state.filesFailed}
            status={roomCapabilities.listFiles}
            refreshing={state.refreshing}
            onRefresh={reload}
            onOpenFile={canOpenFiles ? setOpenedFile : undefined}
            onAddFile={
              unavailable || cannotPost || !canAttach
                ? undefined
                : // Back to the chat below, with a new number: its composer opens the file picker.
                  () => navigation.navigate(Screens.Room, { roomId, attach: Date.now() })
            }
          />
        ) : null}
        {/* Notes drawn from this run's last listing, before the room's first listing answers. */}
        {part === 'notes' && isUnconfirmed(feed) && feed.posts?.some(isNote) ? <RoomFromLastTime /> : null}
        {part === 'notes' ? (
          <RoomNotesTab
            notes={feed.posts?.filter(isNote)}
            feed={feed}
            unavailable={unavailable}
            onOpenFile={canOpenFiles ? setOpenedFile : undefined}
            onNewNote={canWriteNotes ? () => setNoteEditor({ kind: 'new' }) : undefined}
            onEditNote={canWriteNotes ? (note) => setNoteEditor({ kind: 'edit', note }) : undefined}
            cannotWrite={cannotPost}
            writeStatus={roomCapabilities.write}
          />
        ) : null}
        {part === 'members' ? (
          <RoomMembersTab
            me={me}
            onOpenIdentity={setSheetFor}
            agents={agents}
            onMembers={setMemberDids}
            onViewCard={viewCard}
            service={service}
            room={room}
            status={roomCapabilities.listCommunityMembers}
            onLeave={
              room.communityDid
                ? () => openInMyAgent(navigation, Screens.VtiCommunity, { communityDid: room.communityDid })
                : undefined
            }
          />
        ) : null}
        <RoomFileSheet service={service} roomId={roomId} file={openedFile} onClose={() => setOpenedFile(undefined)} />
        <RoomIdentitySheet
          roomName={nameWrite}
          identity={sheetFor}
          roomId={roomId}
          byAgent={sheetAgent ? true : undefined}
          calledName={sheetAgent?.name}
          communityDid={room.communityDid}
          mine={sheetFor?.did === room.actingAs.did}
          me={me}
          onClose={() => setSheetFor(undefined)}
          onOpenProfile={(profileId) => openInMyAgent(navigation, Screens.EditRCard, profileId ? { profileId } : {})}
          onViewCard={viewCard}
        />
        <RoomNoteEditor
          service={service}
          roomId={roomId}
          communityDid={room.communityDid}
          target={noteEditor}
          onClose={() => setNoteEditor(undefined)}
          onSaved={feed.refresh}
        />
      </SafeAreaView>
    </PetnamesProvider>
  )
}

/** A room's screen starts new for each room: the navigator keeps one route and changes its params. */
const RoomPart: React.FC = () => {
  const params = useRoute()?.params as { roomId?: string; part?: RoomPartName } | undefined
  return <RoomPartScreen key={JSON.stringify([params?.roomId, params?.part])} />
}

export default RoomPart
