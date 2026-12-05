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
 * Registered beside "Your memories" in both stacks that show it (`MyAgentStack`, `VtaStack`), only with the agent
 * connect switch on. The HCP ports `useHcpActions` needs are mounted by `ConnectedAgentsRoot` only with HCP on, which
 * the lane being `'hcp'` implies, so the sheet's container is mounted only then.
 */
import type { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal } from 'react-native'

import { markAddedToProfile, useAddedToProfile } from '../../modules/connected-agents/addedToProfile'
import { useMemoryBoundToAgent, useMemoryItems } from '../../modules/connected-agents/ConnectedAgentsProvider'
import { useHcpActions } from '../../modules/connected-agents/hcp/hooks'
import { useHcpLane } from '../../modules/connected-agents/hcp/useHcpLane'
import { addToProfileOffered, type MemoryItemView } from '../../modules/connected-agents/memoryItems'
import AddToProfileSheet from '../../modules/connected-agents/screens/AddToProfileSheet'
import MemoryItemsView from '../../modules/connected-agents/screens/MemoryItemsView'
import { MyAgentStackParams, Screens } from '../../types/navigators'

import { hcpMemoryLanguageOf } from './HcpNewMemoryScreen'

type MemoryItemsScreenProps = StackScreenProps<MyAgentStackParams, Screens.MemoryItems>

/**
 * The sheet with "Add a note"'s save: mounted only where the VTA serves HCP, so the HCP ports are there. A save that
 * comes back `ok` is recorded for this session, so the item reads "On your profile".
 */
const AddToProfile: React.FC<{ memoryId: string; item: MemoryItemView; onClose: () => void }> = ({
  memoryId,
  item,
  onClose,
}) => {
  const { i18n } = useTranslation()
  const { newMemory } = useHcpActions()
  const onAdd = useCallback(
    async (text: string) => {
      const result = await newMemory({ text, language: hcpMemoryLanguageOf(i18n?.language ?? 'en'), now: new Date() })
      if (result.ok) markAddedToProfile(memoryId, item.key)
      return result
    },
    [newMemory, i18n?.language, memoryId, item.key]
  )
  return <AddToProfileSheet initialText={item.profileText ?? item.text} onAdd={onAdd} onClose={onClose} />
}

const MemoryItemsScreen: React.FC<MemoryItemsScreenProps> = ({ route }) => {
  const memoryId = route.params.memoryId
  const { items, failed, refresh } = useMemoryItems(memoryId)
  const memoryBound = useMemoryBoundToAgent(memoryId)
  const hcpServed = useHcpLane() === 'hcp'
  const addedKeys = useAddedToProfile(memoryId)
  const [adding, setAdding] = useState<MemoryItemView>()
  const offered = memoryBound && hcpServed
  const close = useCallback(() => setAdding(undefined), [])
  return (
    <>
      <MemoryItemsView
        items={items}
        failed={failed}
        onTryAgain={() => void refresh()}
        onAddToProfile={offered ? setAdding : undefined}
        addedKeys={addedKeys}
      />
      {adding && addToProfileOffered(adding, { memoryBound, hcpServed }) ? (
        <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
          <AddToProfile memoryId={memoryId} item={adding} onClose={close} />
        </Modal>
      ) : null}
    </>
  )
}

export default MemoryItemsScreen
