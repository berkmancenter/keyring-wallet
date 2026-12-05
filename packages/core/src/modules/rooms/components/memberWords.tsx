/**
 * The member's own names for the people in the room on screen, the names those people gave themselves in this room
 * (their `memberProfile` records), and the names they wrote on their own directory cards, given once by the room
 * screen and read by every label that names someone: the chat, notes, files and members. One read for the room, not
 * one per row. Order: the member's own name for someone, then their name in the room, then their directory card.
 *
 * Before all of them, one of the phone's own connected agents is named by its Keyring name, from the phone's own
 * record (`useOwnAgentNames`), never from anything the room says (report T6GD-RSA4: the owner saw their own agent's
 * replies as "Member …{tail}").
 *
 * @module rooms/components/memberWords
 */
import React, { createContext, useCallback, useContext } from 'react'
import { useTranslation } from 'react-i18next'

import { useOwnAgentNames } from '../../connected-agents/rooms/ownAgentNames'
import type { Identity } from '../types'

import { memberText } from './roomWords'

const NONE: ReadonlyMap<string, string> = new Map()
const Petnames = createContext<ReadonlyMap<string, string>>(NONE)
const DirectoryNames = createContext<ReadonlyMap<string, string>>(NONE)
const RoomNames = createContext<ReadonlyMap<string, string>>(NONE)
const OwnAgentNames = createContext<ReadonlyMap<string, string>>(NONE)

/**
 * Gives the screen below it the member's names for this community's members, the names members gave themselves in
 * this room, and the names members wrote on their own directory cards, each by member DID; and the phone's own
 * agents' names, which it reads itself from the phone's records.
 */
export const PetnamesProvider: React.FC<{
  names: ReadonlyMap<string, string>
  directoryNames?: ReadonlyMap<string, string>
  roomNames?: ReadonlyMap<string, string>
  children: React.ReactNode
}> = ({ names, directoryNames, roomNames, children }) => {
  const ownAgentNames = useOwnAgentNames()
  return (
    <Petnames.Provider value={names}>
      <DirectoryNames.Provider value={directoryNames ?? NONE}>
        <RoomNames.Provider value={roomNames ?? NONE}>
          <OwnAgentNames.Provider value={ownAgentNames}>{children}</OwnAgentNames.Provider>
        </RoomNames.Provider>
      </DirectoryNames.Provider>
    </Petnames.Provider>
  )
}

/**
 * The words for another member: one of the phone's own agents by its Keyring name, else the member's own name for
 * them, else the name they gave themselves in this room, else the name on their directory card, when there is one.
 */
export const useMemberWords = (): ((identity: Identity) => string) => {
  const { t } = useTranslation()
  const names = useContext(Petnames)
  const directoryNames = useContext(DirectoryNames)
  const roomNames = useContext(RoomNames)
  const ownAgentNames = useContext(OwnAgentNames)
  return useCallback(
    (identity: Identity) =>
      ownAgentNames.get(identity.did) ??
      memberText(t, identity, names.get(identity.did), directoryNames.get(identity.did), roomNames.get(identity.did)),
    [t, names, directoryNames, roomNames, ownAgentNames]
  )
}

/** The name this member gave themselves in this room, if the room screen has it. */
export const useRoomName = (did?: string): string | undefined => {
  const roomNames = useContext(RoomNames)
  return did ? roomNames.get(did) : undefined
}

/** The name this member wrote on their own directory card, if the room screen has it. */
export const useDirectoryName = (did?: string): string | undefined => {
  const directoryNames = useContext(DirectoryNames)
  return did ? directoryNames.get(did) : undefined
}
