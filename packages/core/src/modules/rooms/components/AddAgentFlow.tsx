/**
 * The one add flow (D28; step 7.13; backlog 3, Section B, Part T1): hooks in, views out. It takes an agent of the
 * owner's into a room, from room info's "Add an agent" and from the composer's "Add my agent" (T2).
 *
 * The steps: the picker when more than one agent is addable (PLAN:592), the add sheet, and on `'added'` "What it
 * remembers" on that agent (PLAN:596). Anything but `'added'` is drawn on the add sheet as that outcome's own line with
 * one "Done": a refusal spends the action, and there is no "Try again". Starting again from room info is a new flow.
 *
 * The three sheets are drawn in one Modal, one after another, so iOS never has to present a sheet while another is
 * being dismissed.
 *
 * Also here, `RoomInfoAgents`: room info's "Agents in this room" fed by fb's `useRoomAgents`, with a row opening "What
 * it remembers" and "Add an agent" starting the flow. RoomInfo mounts it only when `isAgentRoomsEnabled()`, so with
 * either switch off no hook here runs and room info is as on the tip.
 *
 * @module rooms/components/AddAgentFlow
 */
import { useNavigation } from '@react-navigation/native'
import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal, Pressable, StyleSheet, View } from 'react-native'

import { askOwner } from '../../../screens/agents/askOwner'
import { Screens, Stacks, TabStacks } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import {
  type AddRoomOutcome as HookOutcome,
  type RoomAgentAddable,
  type RoomAgentInRoom,
  type RoomAgents,
  useAddAgentToRoom,
  useRoomAgents,
  useRoomReadsPort,
} from '../../connected-agents/rooms/hooks'

import { useRoomAgentsNamed } from './roomAgentsNamed'
import WhatItRemembersSheet from '../../connected-agents/screens/WhatItRemembersSheet'
import { RoomReadLogLink } from '../../connected-agents/screens/RoomReadLogView'
import { isRoomReadsEnabled } from '../../connected-agents/roomReadsFlag'
import { releaseWarn } from '../../trust-tasks/module/releaseLog'
import AgentContextOptOut from './AgentContextOptOut'
import AgentPickerSheet from './AgentPickerSheet'
import RoomAgentReadsCeilingSetting from './RoomAgentReadsCeiling'
import AgentRoomSection, { agentRoomSection } from './AgentRoomSection'
import RoomReadControls, { noticeTextFor } from './RoomReadControls'
import AgentRoomSheet, { type AddRoomOutcome } from './AgentRoomSheet'

type Navigates = { navigate: (name: string, params?: object) => void }

/**
 * The hook's outcome as the add sheet draws it. Every value but one is the seam's own. fb's `'offerRefused'` (the room
 * is recorded, and the agent's chat refused this room's offer, which is spent and never sent again) has no words of
 * its own in B3-0 or #1124, and a new word is a stop-and-say (Section B, "Do not touch"). Until one is settled it is
 * drawn as `'added'`: the room is recorded once the VTA update succeeds (PLAN:597), and the section lists the agent
 * from then on, so any "wasn't added" line would contradict it. Said in the PR.
 */
export const sheetOutcomeOf = (outcome: Exclude<HookOutcome, 'notConfirmed'>): AddRoomOutcome =>
  outcome === 'offerRefused' ? 'added' : outcome

/**
 * The room info's agents section, as one line with no ids or names: whether the room offers agents, whether the
 * persona the owner writes as here is one of this VTA's, and how many of the owner's agents are here, addable, and of
 * other personas.
 */
export const roomAgentsLine = (room: RoomAgents): string =>
  `${ROOM_AGENTS_LOG_PREFIX} offered ${room.offered ? 'yes' : 'no'}, persona matched ${room.persona ? 'yes' : 'no'}, ` +
  `here ${room.inRoom.length}, addable ${room.addable.length}, elsewhere ${room.elsewhere?.agents ?? 0}`
export const ROOM_AGENTS_LOG_PREFIX = '[Rooms:Agents]'

/** Opens a screen of the My Agent stack, where the agents' screens are, above what it already shows (as ListContacts). */
const openAgentScreen = (navigation: unknown, screen: Screens, params?: object) =>
  (navigation as Navigates).navigate(Stacks.TabStack, {
    screen: TabStacks.MyAgentStack,
    params: { screen, params, initial: false },
  })

/** "Connect an agent for <persona>" (283.7): Connect an agent, acting as this room's persona. */
export const openConnectAgentFor = (navigation: unknown, personaDid: string | undefined) =>
  openAgentScreen(navigation, Screens.ConnectAgent, personaDid ? { actingAs: personaDid } : undefined)

const styles = StyleSheet.create({
  // The sheets sit at the bottom over a scrim, white as the canvas draws them (frames 34 to 36).
  scrim: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0, 0, 0, 0.4)' },
  backdrop: { flex: 1 },
  sheet: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingBottom: 16 },
})

/** A bottom sheet over a scrim; pressing the scrim closes it, as the screen reader's escape gesture does. */
const Sheet: React.FC<{ onClose: () => void; children: React.ReactNode }> = ({ onClose, children }) => (
  <Modal visible transparent animationType="slide" onRequestClose={onClose}>
    <View style={styles.scrim}>
      <Pressable
        style={styles.backdrop}
        onPress={onClose}
        accessible={false}
        importantForAccessibility="no"
        testID={testIdWithKey('AddAgentFlowScrim')}
      />
      <View style={styles.sheet}>{children}</View>
    </View>
  </Modal>
)

type Step =
  | { kind: 'idle' }
  | { kind: 'picker'; agents: RoomAgentAddable[] }
  | { kind: 'sheet'; agent: RoomAgentAddable; outcome?: AddRoomOutcome; asked?: number }
  | { kind: 'remembers'; agent: RoomAgentAddable }

export interface AddAgentFlowProps {
  roomId: string
  /** True starts the flow (on the change from false). It reads the addable agents as they are at that moment. */
  start: boolean
  /** The flow has ended, however: the caller sets `start` back to false. */
  onEnd: () => void
}

/** The add flow: picker, add sheet, "What it remembers". Draws nothing until `start`. */
const AddAgentFlow: React.FC<AddAgentFlowProps> = (props) => (
  <AddAgentFlowFor {...props} room={useRoomAgentsNamed(props.roomId)} />
)

/**
 * The add flow over a `useRoomAgents` answer the caller already holds (room info's section, the composer), so the
 * flow starts from the very list the owner pressed on, not from a second load that may not have come back yet.
 */
export const AddAgentFlowFor: React.FC<AddAgentFlowProps & { room: ReturnType<typeof useRoomAgents> }> = ({
  roomId,
  start,
  onEnd,
  room,
}) => {
  const navigation = useNavigation()
  const { t } = useTranslation()
  const { add } = useAddAgentToRoom(roomId)
  const [step, setStep] = useState<Step>({ kind: 'idle' })
  // The flow outlives no screen: an answer arriving after the flow ended, or after unmount, changes nothing.
  const live = useRef(0)
  const roomRef = useRef(room)
  roomRef.current = room

  const end = () => {
    live.current += 1
    setStep({ kind: 'idle' })
    onEnd()
  }

  useEffect(() => {
    if (!start) return
    const { addable } = roomRef.current
    if (addable.length === 0) {
      // Nothing to add any more (the list changed since the press): the flow ends with nothing drawn.
      onEnd()
      return
    }
    live.current += 1
    // With exactly one agent addable the picker is skipped (PLAN:592).
    setStep(addable.length === 1 ? { kind: 'sheet', agent: addable[0] } : { kind: 'picker', agents: addable })
    // Only the change of `start` begins a flow; `onEnd` changing identity does not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start])

  useEffect(
    () => () => {
      live.current += 1
    },
    []
  )

  const runAdd = async (agent: RoomAgentAddable, asked = 0) => {
    const mine = live.current
    let outcome: AddRoomOutcome
    try {
      // The owner confirms on the phone before the add (the hook asks first); the prompt carries the sheet's title.
      const confirm = askOwner(t, t('ConnectedAgents.AddToRoomTitle', { name: agent.name }))
      const came = await add(agent.agentId, confirm)
      if (came === 'notConfirmed') {
        // Nothing was sent: the same sheet again with its button, as a new sheet (its own press is spent).
        if (mine === live.current) setStep({ kind: 'sheet', agent, asked: asked + 1 })
        return
      }
      outcome = sheetOutcomeOf(came)
    } catch {
      // The hook answers rather than throws; a throw is drawn as the VTA not reached, never as nothing.
      outcome = 'unreachable'
    }
    if (mine !== live.current) return
    if (outcome === 'added') {
      void room.refresh()
      setStep({ kind: 'remembers', agent })
    } else setStep({ kind: 'sheet', agent, outcome })
  }

  if (step.kind === 'idle') return null

  if (step.kind === 'picker')
    return (
      <Sheet onClose={end}>
        <AgentPickerSheet
          agents={step.agents}
          onPick={(agentId) => {
            const agent = step.agents.find((a) => a.agentId === agentId)
            if (agent) setStep({ kind: 'sheet', agent })
          }}
          onClose={end}
        />
      </Sheet>
    )

  if (step.kind === 'sheet')
    return (
      <Sheet onClose={end}>
        <AgentRoomSheet
          key={step.asked ?? 0}
          name={step.agent.name}
          persona={room.persona}
          widensContext={step.agent.widens?.context}
          outcome={step.outcome}
          onAdd={() => void runAdd(step.agent, step.asked)}
          onClose={end}
          onSeeDetails={() => {
            // A repair: `'accessChanged'` (the read-back of `act` was not exactly the bound memories plus the persona's
            // context). Its caller is `useAgentActions().restore`, from AgentDetails' "Restore", which this opens.
            const { agentId, name } = step.agent
            end()
            openAgentScreen(navigation, Screens.AgentDetails, { agentId, name })
          }}
        />
      </Sheet>
    )

  // 'added': "What it remembers" on that agent, as the room now lists it when the reload has come back.
  const listed = room.inRoom.find((a) => a.agentId === step.agent.agentId)
  return (
    <Sheet onClose={end}>
      <WhatItRemembersSheet
        name={step.agent.name}
        persona={room.persona}
        memoryNames={(listed ?? step.agent).memoryNames}
        roomContext={listed?.roomContext ?? step.agent.widens?.context}
        onDone={end}
        onConnectAnother={() => {
          end()
          openAgentScreen(navigation, Screens.ConnectAgent)
        }}
      />
    </Sheet>
  )
}

export default AddAgentFlow

/**
 * Room info's "Agents in this room", fed by `useRoomAgents(roomId)`. Draws nothing when the section is absent (not
 * offered, or no agent in the room and none to add). Mounted by RoomInfo only when `isAgentRoomsEnabled()`.
 */
export const RoomInfoAgents: React.FC<{ roomId: string; roomName?: string }> = ({ roomId, roomName = '' }) => {
  const navigation = useNavigation()
  const room = useRoomAgentsNamed(roomId)
  const [adding, setAdding] = useState(false)
  const [open, setOpen] = useState<RoomAgentInRoom>()
  // Room reads R5: only with the room reads switch on (`useRoomReadsPort` answers undefined otherwise).
  const readsPort = useRoomReadsPort()
  const { t, i18n } = useTranslation()
  const section = agentRoomSection(room)
  // What the section is drawn from, said once per change (283.11: every room was silent, and nothing said why).
  const line = roomAgentsLine(room)
  const said = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (said.current === line) return
    said.current = line
    releaseWarn(line)
  }, [line])
  return (
    <>
      {section ? (
        <AgentRoomSection
          {...section}
          onOpenAgent={(agentId) => setOpen(room.inRoom.find((a) => a.agentId === agentId))}
          onAdd={() => setAdding(true)}
          onConnectAgent={() => openConnectAgentFor(navigation, room.personaDid)}
          readsLine={isRoomReadsEnabled()}
        />
      ) : null}
      {readsPort ? (
        <RoomReadControls
          agents={room.inRoom}
          actions={{
            turnOn: async (agentId, choice) => {
              if (choice.under18 !== undefined)
                await readsPort.setClassRoom(roomId, choice.under18 ? 'minors' : 'notMinors')
              if (choice.under18) {
                await room.refresh()
                return true
              }
              const out = await readsPort.turnOn({
                agentId,
                roomId,
                end: choice.end,
                owner: room.persona,
                noticeText: noticeTextFor(t, i18n.language),
              })
              await room.refresh()
              return out.ok
            },
            turnOff: async (agentId) => {
              const out = await readsPort.turnOff({
                agentId,
                roomId,
                owner: room.persona,
                noticeText: noticeTextFor(t, i18n.language),
              })
              await room.refresh()
              return out.ok
            },
          }}
        />
      ) : null}
      {readsPort?.readLog
        ? // R6 "Posts it was shown here": one line per agent of the owner's that the switch is drawn for.
          room.inRoom
            .filter((a) => a.reads)
            .map((a) => (
              <RoomReadLogLink
                key={a.agentId}
                agentId={a.agentId}
                agentName={a.name}
                roomId={roomId}
                roomName={roomName}
                port={readsPort}
              />
            ))
        : null}
      {readsPort?.setCeiling && room.role ? (
        <RoomAgentReadsCeilingSetting roomId={roomId} port={readsPort} onChanged={() => void room.refresh()} />
      ) : null}
      {readsPort && room.personaDid ? (
        <AgentContextOptOut roomId={roomId} memberDid={room.personaDid} member={room.persona} port={readsPort} />
      ) : null}
      <AddAgentFlowFor roomId={roomId} room={room} start={adding} onEnd={() => setAdding(false)} />
      {open ? (
        <Sheet onClose={() => setOpen(undefined)}>
          <WhatItRemembersSheet
            name={open.name}
            persona={room.persona}
            memoryNames={open.memoryNames}
            roomContext={open.roomContext}
            onDone={() => setOpen(undefined)}
            onConnectAnother={() => {
              setOpen(undefined)
              openAgentScreen(navigation, Screens.ConnectAgent)
            }}
          />
        </Sheet>
      ) : null}
    </>
  )
}
