/**
 * "Connect an agent" (agent-connect plan §3.2, §3.15, §6; backlog 2 R1): drives `useAgentPairing()` and draws one view
 * per pairing phase. A container only: it reads hooks and passes props.
 *
 * | phase | view |
 * |---|---|
 * | `idle` | `ConnectAgentForm`, guarded by `useConnectGuard()` |
 * | `awaitingScan` | `ConnectScanView`, with the app's camera |
 * | `awaitingNumber` | `ConnectNumberView` |
 * | `awaitingApproval` | `ApproveView`, confirmed on the phone (`askOwnerQuietly`: face, fingerprint or passcode) |
 * | `awaitingEnrolment` | `ConnectingView` |
 * | `confirmed` | `ConnectedView` |
 * | `failed`, `expired`, `locked` | `ConnectFailureView`, with the end the pairing reports |
 * | `cancelled`, `notFinished` | back to "AI agents" |
 *
 * Every failure has its own words (`failureCopy.ts`'s `ConnectEnd`): no generic line here. A scanned code that is not a
 * pairing code ends as `not-a-pairing-code` (an expired one as `expired`), before anything is sent.
 */
import type { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { Platform } from 'react-native'
import { PERMISSIONS, RESULTS, request } from 'react-native-permissions'

import ScanCamera from '../../components/misc/ScanCamera'
import {
  useAgentPairing,
  useConnectGuard,
  useKeepConnectedOffered,
  useMemories,
  usePersonaList,
} from '../../modules/connected-agents/ConnectedAgentsProvider'
import { useConnectRunning, useHoldsAgentCode } from '../../modules/connected-agents/agentCodeHooks'
import { useAgentChatService } from '../../modules/connected-agents/chat/useAgentChat'
import type { AgentActionLine } from '../../modules/connected-agents/components/AgentActionNotice'
import { MATCH_NUMBER_DIGITS, aclScopeFor, pairingLinkFromTrigger } from '../../modules/connected-agents/pairing'
import ApproveView from '../../modules/connected-agents/screens/ApproveView'
import ConnectAgentForm, { type ConnectFormChoice } from '../../modules/connected-agents/screens/ConnectAgentForm'
import ConnectedView, { ConnectingView } from '../../modules/connected-agents/screens/ConnectedView'
import ConnectFailureView from '../../modules/connected-agents/screens/ConnectFailureView'
import ConnectNumberView from '../../modules/connected-agents/screens/ConnectNumberView'
import ConnectScanView from '../../modules/connected-agents/screens/ConnectScanView'
import { usePairCommand } from '../../modules/connected-agents/pairCommand'
import { dropRemovalReason } from '../../modules/connected-agents/removals'
import { usePersonaNames } from '../../modules/connected-agents/usePersonaNames'
import { readTrigger } from '../../modules/trust-tasks/module/triggerLink'
import { vtaAgent } from '../../modules/trust-tasks/module/vtaAgent'
import { MyAgentStackParams, Screens } from '../../types/navigators'

import { AgentKeepConnectedSheet, askOwnerQuietly, formatAgentTime } from './AgentDetailsScreen'
import { otherVtaLine } from './actingAsOtherVta'
import { useOpenJoinCommunity, useOpenMyVta } from './AgentNoVta'

type ConnectAgentScreenProps = StackScreenProps<MyAgentStackParams, Screens.ConnectAgent>

/** Names are shown as typed: i18next's escaping would print an apostrophe as &#39; (as the agent list does). */
const RAW = { interpolation: { escapeValue: false } }

/** Why a connect ended (`failureCopy.ts`'s `ConnectEnd`), as the failure view takes it. */
type ConnectEnd = React.ComponentProps<typeof ConnectFailureView>['end']

/**
 * The camera, once the phone allows it; without it the slot is empty and "Paste the link instead" still works. Exported
 * for "AI agents"' HCP scanner, so both lanes scan with the same camera.
 */
export const AgentScanCamera: React.FC<{ onLink: (link: string) => void }> = ({ onLink }) => {
  const [allowed, setAllowed] = useState(false)
  useEffect(() => {
    let live = true
    const camera = Platform.OS === 'ios' ? PERMISSIONS.IOS.CAMERA : PERMISSIONS.ANDROID.CAMERA
    request(camera)
      .then((result) => live && setAllowed(result === RESULTS.GRANTED))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  // One code per scan step: the camera keeps reading, and the pairing takes one scan.
  const read = useRef(false)
  const handleCodeScan = useCallback(
    async (value: string) => {
      if (read.current) return
      read.current = true
      onLink(value)
    },
    [onLink]
  )
  return allowed ? <ScanCamera handleCodeScan={handleCodeScan} /> : null
}

/** "Keep it connected" on the Connected screen: offered only when `useKeepConnectedOffered` says so (step 7.28). */
const Connected: React.FC<{
  agentId: string
  name: string
  until: string
  onSeeDetails: () => void
  onOpenChat: () => void
}> = ({ agentId, name, until, onSeeDetails, onOpenChat }) => {
  const offered = useKeepConnectedOffered(agentId)
  const [asking, setAsking] = useState(false)
  useHoldsAgentCode(asking)
  // Keep it connected's line, kept for this visit: it spends the control, and a re-read does not bring it back.
  const [keepConnectedLine, setKeepConnectedLine] = useState<AgentActionLine>()
  // The sheet says what it means and takes the owner's confirmation (AgentKeepConnectedSheet); "Not now" leaves it temporary.
  const keepConnected = useCallback(() => setAsking(true), [])
  const closeAsk = useCallback(() => setAsking(false), [])
  // "Open chat" only while the chat service is mounted: until then See details stays the main action.
  const chat = useAgentChatService()
  return (
    <>
      <ConnectedView
        name={name}
        until={until}
        onOpenChat={chat ? onOpenChat : undefined}
        onSeeDetails={onSeeDetails}
        onKeepConnected={offered && !keepConnectedLine ? keepConnected : undefined}
        keepConnectedLine={keepConnectedLine}
      />
      {asking ? (
        <AgentKeepConnectedSheet
          agentId={agentId}
          name={name}
          onClose={closeAsk}
          onLine={setKeepConnectedLine}
          // An act that outlasted the sheet's wait has ended: its line, or none (the control comes back if still offered).
          onSettled={setKeepConnectedLine}
        />
      ) : null}
    </>
  )
}

/** The phases after the form in which the pairing is under way; any other has ended. */
const RUNNING: ReadonlySet<string> = new Set([
  'awaitingScan',
  'awaitingNumber',
  'awaitingApproval',
  'awaitingEnrolment',
])

const ConnectAgentScreen: React.FC<ConnectAgentScreenProps> = ({ navigation, route }) => {
  // The pairing command on the form and the paste step, a stopgap until D63. TODO(D63): remove.
  const pairCommand = usePairCommand()
  const { t } = useTranslation()
  const pairing = useAgentPairing()
  const guard = useConnectGuard()
  const openMyVta = useOpenMyVta()
  const openJoinCommunity = useOpenJoinCommunity()
  // Read for the approve step's names only: the connect form offers no memory (each new agent gets its own).
  const { memories } = useMemories()
  const { personas, loading: personasLoading, failed: personasFailed, refresh: readPersonasAgain } = usePersonaList()
  // Named for the person, never by their labels (283.9, eb): this VTA's personas, as `usePersonaList` gives them, each by
  // the name joined as and its community.
  const names = usePersonaNames()
  const named = useMemo(() => names.displaysOf(personas.map((p) => p.did)), [names, personas])
  const vtaState = useSyncExternalStore(vtaAgent.subscribe, vtaAgent.getState)
  // Opened with a code already scanned (283.9: the AI agents tab's one scanner routed it here). Checked at once, as a
  // scan is, so a code the pairing cannot take ends the connect before the form; a good one is used at the scan step
  // with no second scan.
  const given = route?.params?.link
  const givenCode = useMemo(():
    | { link: ReturnType<typeof pairingLinkFromTrigger> }
    | { refused: ConnectEnd }
    | undefined => {
    if (given === undefined) return undefined
    const trigger = readTrigger(given)
    if (trigger.outcome === 'reject')
      return { refused: trigger.reason === 'expired' ? 'expired' : 'not-a-pairing-code' }
    const link = pairingLinkFromTrigger(trigger)
    return link ? { link } : { refused: 'not-a-pairing-code' }
  }, [given])
  // A scanned code the pairing cannot take, and the digits typed (kept under a wrong number, §6).
  const [refused, setRefused] = useState<ConnectEnd | undefined>(
    givenCode && 'refused' in givenCode ? givenCode.refused : undefined
  )
  const [typed, setTyped] = useState('')
  const { state } = pairing

  const back = useCallback(() => navigation.navigate(Screens.AiAgents), [navigation])
  useEffect(() => {
    if (state.phase === 'cancelled' || state.phase === 'notFinished') back()
  }, [state.phase, back])

  // Opened for a persona (a room's "Connect an agent for <persona>", 283.7): the form starts with it chosen.
  const actingAs = route?.params?.actingAs
  // The room's persona held by another VTA (283.9, eb): not in this VTA's list, so it is said rather than nothing chosen
  // in silence; how to connect one for it only while that VTA is still linked here.
  const otherVta = useMemo(() => {
    const line = otherVtaLine({
      actingAs,
      personas: personasLoading || !names.ready ? undefined : personas,
      displayOf: names.displayOf,
      vtaOf: names.vtaOf,
      linkedVtas: vtaState.agents ?? [],
    })
    return line ? { ...line, menu: t('Screens.Settings') } : undefined
  }, [actingAs, personasLoading, names, personas, vtaState.agents, t])
  // "Connect again" from an ended agent: its row id goes with the pairing, so the driver can drop that row once the new
  // record is saved. The pairing itself runs in full, as any other.
  const againFrom = route?.params?.againFrom
  const onContinue = useCallback(
    (choice: ConnectFormChoice) => {
      // The persona the owner acts as (283.7: the form's "Acting as" pick was dropped, and only the first persona
      // could be given an agent): the form's pick, else the one this screen was opened for, else the only (or first)
      // one. Only ever one of the phone's own personas, and only one the person was shown: one added since the names
      // were read is not in `named`, so it is never chosen unseen (review of #1461).
      const own = (did: string | undefined) => named.find((p) => p.did === did)?.did
      const owner = own(choice.ownerPersonaDid) ?? own(actingAs) ?? named[0]?.did ?? ''
      void pairing
        .start({ ...choice, ownerPersonaDid: owner, ...(againFrom ? { againFrom } : {}) })
        .catch(() => undefined)
    },
    [pairing, named, actingAs, againFrom]
  )

  const onLink = useCallback(
    (text: string) => {
      const trigger = readTrigger(text)
      if (trigger.outcome === 'reject') {
        setRefused(trigger.reason === 'expired' ? 'expired' : 'not-a-pairing-code')
        return
      }
      const link = pairingLinkFromTrigger(trigger)
      if (!link) {
        setRefused('not-a-pairing-code')
        return
      }
      void pairing.scan(link).catch(() => undefined)
    },
    [pairing]
  )

  // Connected (again): why an earlier Remove of this agent failed is no longer said on its row.
  const connectedId = state.phase === 'confirmed' ? state.agent.agentDid : undefined
  useEffect(() => {
    if (connectedId) dropRemovalReason(connectedId)
  }, [connectedId])

  // The code given is the scan: used once, when the pairing reaches its scan step.
  const givenUsed = useRef(false)
  useEffect(() => {
    if (state.phase !== 'awaitingScan' || givenUsed.current || !givenCode || !('link' in givenCode)) return
    const link = givenCode.link
    if (!link) return
    givenUsed.current = true
    void pairing.scan(link).catch(() => undefined)
  }, [state.phase, givenCode, pairing])

  const approve = useMemo(() => {
    if (state.phase !== 'awaitingApproval') return undefined
    const { choice, disclosure } = state
    const names = new Map(memories.map((m) => [m.id, m.name]))
    // The time the grant will run to, from the logic's own scope for this choice.
    const until = formatAgentTime(Date.parse(aclScopeFor(choice, Date.now()).expiresAt))
    return {
      name: choice.name,
      // The agent's own memory, made at this pairing, is in no list yet: named as it was created.
      memoryNames: choice.memoryContexts.map((id) =>
        id === choice.agentContext
          ? t('ConnectedAgents.AgentOwnMemory', { name: choice.name, ...RAW })
          : (names.get(id) ?? id)
      ),
      purposes: choice.purposes,
      until,
      requester: disclosure?.requester,
      sameNetwork: disclosure?.sameNetwork,
      confirm: askOwnerQuietly(t('ConnectedAgents.ApproveTitle', { name: choice.name, ...RAW })),
    }
  }, [state, memories, t])

  const formGuard =
    guard !== 'ok'
      ? guard
      : personasLoading || !names.ready
        ? 'checking'
        : personasFailed || names.failed
          ? 'personasUnread'
          : named.length === 0
            ? 'noPersona'
            : 'ok'
  // Only while it runs: a code that arrives meanwhile does not take its place (agentCode.ts).
  useConnectRunning(
    refused === undefined &&
      (state.phase === 'idle' ? formGuard === 'ok' || formGuard === 'checking' : RUNNING.has(state.phase))
  )

  // A refused scan is closed by its button, which cancels the pairing; one left another way (a code opened from outside
  // takes the person to the list) marks its pairing cancelled as the screen goes. Only a pairing that waits for its
  // scan; marking it sends and stores nothing.
  const leaveRefused = useRef<() => void>(() => undefined)
  leaveRefused.current = () => {
    if (refused !== undefined && state.phase === 'awaitingScan') void pairing.cancel().catch(() => undefined)
  }
  useEffect(() => () => leaveRefused.current(), [])

  if (refused)
    return (
      <ConnectFailureView
        end={refused}
        onClose={() =>
          void pairing
            .cancel()
            .catch(() => undefined)
            .finally(back)
        }
      />
    )

  switch (state.phase) {
    case 'idle':
      return (
        <ConnectAgentForm
          // Held at "checking" while the personas are read; read to the end with none, the connect cannot start (an agent
          // acts for a persona), so the form says so and where to get one instead of "checking" for good (the 7.11 walk,
          // companion 2026-11-28-al-2, finding 8).
          guard={formGuard}
          onContinue={onContinue}
          onClose={back}
          onOpenMyVta={openMyVta}
          onJoinCommunity={openJoinCommunity}
          // The phone's personas: with more than one, "Acting as" asks which (#1101's row, finding 18).
          personas={named}
          initialPersonaDid={actingAs}
          otherVta={otherVta}
          // Both reads again: a names read that failed recovers here too (review of #1461).
          onCheckAgain={() => {
            void readPersonasAgain()
            names.refresh()
          }}
        />
      )
    case 'awaitingScan':
      return <ConnectScanView camera={<AgentScanCamera onLink={onLink} />} onLink={onLink} pairCommand={pairCommand} />
    case 'awaitingNumber':
      return (
        <ConnectNumberView
          cells={MATCH_NUMBER_DIGITS}
          onSubmit={(digits) => {
            setTyped(digits)
            void pairing.enterNumber(digits).catch(() => undefined)
          }}
          onCancel={() => void pairing.cancel().catch(() => undefined)}
        />
      )
    case 'awaitingApproval':
      return approve ? (
        <ApproveView {...approve} onApproved={() => void pairing.approve().catch(() => undefined)} />
      ) : null
    case 'awaitingEnrolment':
      return <ConnectingView name={state.choice.name} />
    case 'confirmed':
      return (
        <Connected
          agentId={state.agent.agentDid}
          name={state.agent.name}
          until={formatAgentTime(Date.parse(state.agent.expiresAt))}
          onSeeDetails={() =>
            navigation.replace(Screens.AgentDetails, { agentId: state.agent.agentDid, name: state.agent.name })
          }
          onOpenChat={() =>
            navigation.replace(Screens.AgentChat, { agentId: state.agent.agentDid, name: state.agent.name })
          }
        />
      )
    case 'failed':
      return (
        <ConnectFailureView
          end={state.reason}
          typed={state.reason === 'wrong-number' ? typed : undefined}
          cells={state.reason === 'wrong-number' ? MATCH_NUMBER_DIGITS : undefined}
          onClose={back}
        />
      )
    case 'expired':
      return <ConnectFailureView end="expired" onClose={back} />
    case 'locked':
      return <ConnectFailureView end="locked" minutesLeft={state.lockout.minutesLeft} onClose={back} />
    case 'cancelled':
    case 'notFinished':
      // Leaving for "AI agents" (the effect above).
      return null
  }
}

export default ConnectAgentScreen
