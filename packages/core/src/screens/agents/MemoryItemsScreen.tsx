/**
 * A memory, read only (agent-connect plan §3.19 "Showing memories", step 7.31 part 2): `MemoryItemsView` over
 * `useMemoryItems(memoryId)`, opened from a row of "Your memories". A container only: it reads hooks and passes props.
 *
 * "Add to my profile" (§3.19, the bridge until the VTA serves one store) is drawn on an item only where
 * `addToProfileOffered` says so: the memory is bound to one of this phone's agents (`useMemoryBoundToAgent`), the item
 * is a fact about the person (`profileFact`: a `user/` key or a value that is not a record), and the VTA serves HCP
 * (`useHcpLane()` is `'hcp'`, the gate "Notes about you" and "Add a note" are drawn under). Its sheet starts with the
 * item's `profileText` (a record's fact, never the agent's description or guidance), and its "Add" calls only "Add a
 * note"'s own save, `useHcpActions().newMemory`, with the words as the person left them: an HCP note
 * (`hcp/entries/create`, `general_preferences`). Nothing is sent before "Add". An item added reads "On your profile"
 * for the rest of the session (`addedToProfile.ts`), so it is not offered again.
 *
 * "On your profile" is also read from the profile itself (`profileNotes.ts`): where the VTA serves HCP, the person's
 * notes are read as "Your profile" reads them, once when the screen opens and again after each "Add" that came back
 * added, and a fact whose words are a note's (trimmed, spaces collapsed, the case kept) reads "On your profile", so a
 * wallet lock, which forgets the session's record, does not offer it again. Until a read lands (none has, or each
 * failed) the session's record alone decides; after one, a note or the session's record marks an item, and a read again
 * that fails keeps the notes last read. A note deleted on "Your profile" un-marks its item on the next read (the next
 * opening, or the next "Add"), unless it was added this session.
 *
 * "Add a memory", Edit and Delete (step 7.31 part 3) go through `useMemoryItemWrites`: "Add a memory" puts the text
 * under a fresh `user/note-<10 base32>` key with `expectedVersion` 0, the key kept for the sheet's life so a retry after
 * no answer never makes a second copy; Edit puts with the version listed; Delete asks first, then sends
 * `vta/memory/delete/0.3`. Each re-reads the memory after. Edit is offered only on an item shaped as one the person
 * added here (`editOffered`); that shape decides the actions only, and no item is labelled by it.
 *
 * Registered beside "Your memories" in both stacks that show it (`MyAgentStack`, `VtaStack`), only with the agent
 * connect switch on. The HCP ports `useHcpActions` needs are mounted by `ConnectedAgentsRoot` only with HCP on, which
 * the lane being `'hcp'` implies, so the sheet's container is mounted only then.
 */
import type { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from 'react-native'

import { markAddedToProfile, useAddedToProfile } from '../../modules/connected-agents/addedToProfile'
import {
  useMemoryBoundToAgent,
  useMemoryItems,
  useMemoryItemWrites,
} from '../../modules/connected-agents/ConnectedAgentsProvider'
import { useHcpActions } from '../../modules/connected-agents/hcp/hooks'
import { useHcpLane } from '../../modules/connected-agents/hcp/useHcpLane'
import { addToProfileOffered, editOffered, type MemoryItemView } from '../../modules/connected-agents/memoryItems'
import { keysOnProfile, useProfileNotes } from '../../modules/connected-agents/profileNotes'
import AddToProfileSheet from '../../modules/connected-agents/screens/AddToProfileSheet'
import {
  MemoryItemDeleteSheet,
  MemoryItemEditSheet,
  memoryItemSaveOutcome,
} from '../../modules/connected-agents/screens/MemoryItemSheets'
import MemoryItemsView from '../../modules/connected-agents/screens/MemoryItemsView'
import type { ProfileNote } from '../../modules/connected-agents/screens/YourProfileView'
import { MyAgentStackParams, Screens } from '../../types/navigators'

import { hcpMemoryLanguageOf } from './HcpNewMemoryScreen'

type MemoryItemsScreenProps = StackScreenProps<MyAgentStackParams, Screens.MemoryItems>

/**
 * The sheet with "Add a note"'s save: mounted only where the VTA serves HCP, so the HCP ports are there. A save that
 * comes back `ok` is recorded for this session, so the item reads "On your profile".
 */
const AddToProfile: React.FC<{ memoryId: string; item: MemoryItemView; onAdded: () => void; onClose: () => void }> = ({
  memoryId,
  item,
  onAdded,
  onClose,
}) => {
  const { i18n } = useTranslation()
  const { newMemory } = useHcpActions()
  const onAdd = useCallback(
    async (text: string) => {
      const result = await newMemory({ text, language: hcpMemoryLanguageOf(i18n?.language ?? 'en'), now: new Date() })
      if (result.ok) {
        markAddedToProfile(memoryId, item.key)
        onAdded()
      }
      return result
    },
    [newMemory, i18n?.language, memoryId, item.key, onAdded]
  )
  return <AddToProfileSheet initialText={item.profileText ?? item.text} onAdd={onAdd} onClose={onClose} />
}

/**
 * The person's notes (`useProfileNotes`), told to the screen: mounted only where the VTA serves HCP, so the HCP ports
 * are there. Read when mounted, and again each time `readAgain` changes. Until a read lands it tells none, so the
 * session's record decides; a read again that fails keeps the notes last read.
 */
const ProfileNotesRead: React.FC<{ readAgain: number; onNotes: (notes: ProfileNote[] | undefined) => void }> = ({
  readAgain,
  onNotes,
}) => {
  const { notes, read } = useProfileNotes()
  const asked = useRef(readAgain)
  useEffect(() => {
    if (asked.current === readAgain) return
    asked.current = readAgain
    void read()
  }, [readAgain, read])
  useEffect(() => {
    onNotes(notes)
  }, [notes, onNotes])
  return null
}

type Writes = NonNullable<ReturnType<typeof useMemoryItemWrites>>

/**
 * "Add a memory" (§6): one key for the sheet's life, drawn when it opens, so a retry under it never makes a second copy
 * (`expectedVersion` 0). A conflict after a try of this sheet that had no answer is that try's write, so it is saved;
 * one with no such try means the key was taken, and a new key is drawn for the next try.
 */
const AddMemory: React.FC<{ writes: Writes; memoryName: string; onSaved: () => void; onClose: () => void }> = ({
  writes,
  memoryName,
  onSaved,
  onClose,
}) => {
  const key = useRef<string | undefined>(undefined)
  if (key.current === undefined) key.current = writes.newKey()
  const unanswered = useRef(false)
  const onSave = useCallback(
    async (text: string) => {
      const result = await writes.save(key.current as string, text, 0)
      const outcome = memoryItemSaveOutcome(result, 'add', unanswered.current)
      if (!result.ok && result.reason === 'noAnswer') unanswered.current = true
      if (!result.ok && result.reason === 'conflict' && outcome !== 'saved') key.current = writes.newKey()
      return outcome
    },
    [writes]
  )
  return <MemoryItemEditSheet mode="add" memoryName={memoryName} onSave={onSave} onSaved={onSaved} onClose={onClose} />
}

type Sheet = { kind: 'profile' | 'edit' | 'delete'; item: MemoryItemView } | { kind: 'add' }

const MemoryItemsScreen: React.FC<MemoryItemsScreenProps> = ({ route }) => {
  const { t } = useTranslation()
  const memoryId = route.params.memoryId
  const memoryName = route.params.name ?? t('ConnectedAgents.UnnamedMemory')
  const { items, failed, refresh } = useMemoryItems(memoryId)
  const memoryBound = useMemoryBoundToAgent(memoryId)
  const hcpServed = useHcpLane() === 'hcp'
  const addedKeys = useAddedToProfile(memoryId)
  const [notes, setNotes] = useState<ProfileNote[]>()
  const [readNotesAgain, setReadNotesAgain] = useState(0)
  const notesAgain = useCallback(() => setReadNotesAgain((n) => n + 1), [])
  const onProfileKeys = useMemo(
    () => keysOnProfile(items, hcpServed ? notes : undefined, addedKeys),
    [items, hcpServed, notes, addedKeys]
  )
  const writes = useMemoryItemWrites(memoryId)
  const [sheet, setSheet] = useState<Sheet>()
  const [notice, setNotice] = useState<string>()
  const offered = memoryBound && hcpServed
  const close = useCallback(() => setSheet(undefined), [])
  // A sheet closed after a save that did not come back saved: what it did is read again, so the list is the truth.
  const closeAndRead = useCallback(() => {
    setSheet(undefined)
    void refresh()
  }, [refresh])
  const saved = useCallback(() => {
    setSheet(undefined)
    setNotice(t('ConnectedAgents.MemorySavedToast'))
    void refresh()
  }, [refresh, t])
  const open = useCallback((next: Sheet) => {
    setNotice(undefined)
    setSheet(next)
  }, [])
  const confirmDelete = useCallback(
    async (item: MemoryItemView) => {
      setSheet(undefined)
      if (!writes) return
      const result = await writes.remove(item.key)
      if (!result.ok) setNotice(t('ConnectedAgents.MemoryItemDeleteFailed'))
      await refresh()
    },
    [writes, refresh, t]
  )
  const profileItem = sheet?.kind === 'profile' ? sheet.item : undefined
  return (
    <>
      <MemoryItemsView
        items={items}
        failed={failed}
        onTryAgain={() => void refresh()}
        onAddToProfile={offered ? (item) => open({ kind: 'profile', item }) : undefined}
        addedKeys={onProfileKeys}
        onAddMemory={writes ? () => open({ kind: 'add' }) : undefined}
        onEdit={writes ? (item) => open({ kind: 'edit', item }) : undefined}
        onDelete={writes ? (item) => open({ kind: 'delete', item }) : undefined}
        notice={notice}
      />
      {hcpServed ? <ProfileNotesRead readAgain={readNotesAgain} onNotes={setNotes} /> : null}
      {profileItem && addToProfileOffered(profileItem, { memoryBound, hcpServed }) ? (
        <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
          <AddToProfile memoryId={memoryId} item={profileItem} onAdded={notesAgain} onClose={close} />
        </Modal>
      ) : null}
      {writes && sheet?.kind === 'add' ? (
        <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={closeAndRead}>
          <AddMemory writes={writes} memoryName={memoryName} onSaved={saved} onClose={closeAndRead} />
        </Modal>
      ) : null}
      {writes && sheet?.kind === 'edit' && editOffered(sheet.item) ? (
        <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={closeAndRead}>
          <MemoryItemEditSheet
            mode="edit"
            memoryName={memoryName}
            initialText={sheet.item.text}
            onSave={async (text) =>
              memoryItemSaveOutcome(await writes.save(sheet.item.key, text, sheet.item.version as number), 'edit')
            }
            onSaved={saved}
            onClose={closeAndRead}
          />
        </Modal>
      ) : null}
      {writes && sheet?.kind === 'delete' ? (
        <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
          <MemoryItemDeleteSheet
            memoryName={memoryName}
            onConfirm={() => void confirmDelete(sheet.item)}
            onKeep={close}
          />
        </Modal>
      ) : null}
    </>
  )
}

export default MemoryItemsScreen
