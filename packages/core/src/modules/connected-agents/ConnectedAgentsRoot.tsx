/**
 * The root that makes the agent-connect screens' hooks work (backlog 2, fb-W1): it builds the production services for
 * the VTA this phone administers and mounts them, so the routes the UI/UX lane registers inside it (`MyAgentStack`)
 * reach real logic. Behind the developer switch: with `isAgentConnectEnabled()` false it renders nothing, and the
 * release gate keeps that switch off in every release.
 *
 * - `connectedAgentsServices(agent, vtaDid, vtaAgent, personas)`: the app's Credo agent, the VTA the phone is linked
 *   to (its administrator), `vtaAgent` for the signed-in session, and the phone's personas. Also the rooms service
 *   registered on the container, asked at each read, for the rooms port's delegation read (§3.16; backlog 6, DLG-P).
 * - With `isHcpEnabled()`, also the HCP ports (`hcpVtaPort`, `HcpConnectionStore`, `vtaAgent`'s approvals), given to
 *   the services (their reconcile runs `reconcileHcpApprovals`) and mounted for the HCP hooks. With HCP off none is
 *   built.
 * - **Decided here:** with no administered VTA (no agent, or no link in the `linked` state) it renders nothing too,
 *   never an error screen.
 * - **Decided here:** once mounted, it runs the services' reconcile once, so the repairs it holds (the pairing, the
 *   revoke, the HCP approvals in flight, the sweep, Keep it connected, the VDC re-issue) run when the agent surface
 *   opens and not only when a list is opened. "Approved but not recorded" relies on this (`hcp/reconcile.ts`).
 * - **The agent chat (fb-C5):** built once next to the services, only when `isAgentConnectEnabled()` and
 *   `agentConnectAvailableInBuild()` both hold, and mounted with `AgentChatProvider`, so `useAgentChat` works and Message
 *   and Open chat can be offered. Started in an effect (the control, then the chat, whose start resends a crash's
 *   `sending` messages) and stopped on unmount. With either gate off nothing is built and `useAgentChatService()` is
 *   undefined.
 *
 * @module connected-agents/ConnectedAgentsRoot
 */
import { useAgent } from '@bifold/react-hooks'
import React, { useContext, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'

import { type Container, ContainerContext, TOKENS } from '../../container-api'
import type { RoomsService } from '../rooms/types'
import { vtaAgent, type VtaAgentState } from '../trust-tasks/module/vtaAgent'
import { GenericRecordsIdentityStore } from '../trust-tasks/module/VtiIdentityStore'
import { agentConnectAvailableInBuild } from './agentConnectBuild'
import { isAgentConnectEnabled } from './agentConnectFlag'
import { chatIdentityKms } from './chat/chatIdentity'
import { createAgentChat } from './chat/mountChat'
import { AgentChatProvider, chatModuleEvents } from './chat/useAgentChat'
import { ConnectedAgentsProvider, useSettingsLocale } from './ConnectedAgentsProvider'
import { isHcpEnabled } from './hcp/hcpFlag'
import { HcpPortsProvider, hcpPorts } from './hcp/hooks'
import { connectedAgentsServices } from './services'
import { AgentConnectionStore } from './store'

/**
 * The VTA this phone administers: the linked agent's DID while the link is `linked`, else undefined (not linked, still
 * linking, or revoked, when the phone no longer holds an entry there).
 */
export function administeredVtaDid(state: Pick<VtaAgentState, 'link'>): string | undefined {
  return state.link.kind === 'linked' ? state.link.vtaDid : undefined
}

const administered = () => administeredVtaDid(vtaAgent.getState())

/**
 * The rooms service the app registered on the container (`rooms/register.ts`), or undefined: none registered, or no
 * container. A development build may register the sample service, which gives no `memberProfileOf`, so nothing is
 * read through it.
 */
export function registeredRoomsService(container: Container | undefined): RoomsService | undefined {
  try {
    return container?.resolve(TOKENS.UTIL_ROOMS_SERVICE)
  } catch {
    return undefined
  }
}

const Mounted: React.FC<{ children: React.ReactNode; noVta?: React.ReactNode }> = ({ children, noVta }) => {
  const { agent } = useAgent()
  const vtaDid = useSyncExternalStore(vtaAgent.subscribe, administered)
  // The rooms service registered now, asked at each read (backlog 6, DLG-P), so registering one later rebuilds nothing.
  const container = useContext(ContainerContext)
  const containerRef = useRef(container)
  containerRef.current = container
  const built = useMemo(() => {
    if (!agent || !vtaDid) return undefined
    const personas = () => new GenericRecordsIdentityStore(agent).listPersonas()
    const hcp = isHcpEnabled() ? hcpPorts(agent, vtaDid, vtaAgent) : undefined
    const roomRecords = () => registeredRoomsService(containerRef.current)
    return { services: connectedAgentsServices(agent, vtaDid, vtaAgent, personas, Date.now, hcp, roomRecords), hcp }
  }, [agent, vtaDid])

  // The agent chat, once per services: behind both gates, or nothing is built and no session opens. Measured in #1159:
  // under the root's own gate this check is redundant (`isAgentConnectEnabled()` already requires the build), so
  // removing it alone leaves every test green; it is kept as defence in depth should the root's gate ever move.
  const chat = useMemo(() => {
    if (!agent || !built || !isAgentConnectEnabled() || !agentConnectAvailableInBuild()) return undefined
    return createAgentChat({
      agent,
      store: new AgentConnectionStore(agent),
      kms: chatIdentityKms(agent),
      events: chatModuleEvents(agent),
    })
  }, [agent, built])

  useEffect(() => {
    void built?.services.reconcile().catch(() => undefined)
  }, [built])

  useEffect(() => {
    if (!chat) return undefined
    void chat.start().catch(() => undefined)
    return () => chat.stop()
  }, [chat])

  // P1's room add sends its offer and grant through the chat's control (backlog 3, fb-P1c): bound while both live.
  useEffect(() => {
    if (!chat || !built) return undefined
    return built.services.bindControl?.(chat.control)
  }, [chat, built])

  // fb-P1e: an app-language change sends the settings again in that locale (behind the P1 switch).
  const { i18n } = useTranslation()
  useSettingsLocale(built?.services, i18n?.language)

  // No services without an administered VTA. A screen that asked for `noVta` says so (the 7.11 walk found the agent
  // screens blank); the rest (the Contacts rows) draw nothing, as before. Not while the app's agent is still starting:
  // that is a wait, not a missing VTA.
  if (!built) return agent && !vtaDid ? <>{noVta ?? null}</> : null
  const withChat = chat ? <AgentChatProvider chat={chat.chat}>{children}</AgentChatProvider> : children
  const inner = built.hcp ? <HcpPortsProvider ports={built.hcp}>{withChat}</HcpPortsProvider> : withChat
  return <ConnectedAgentsProvider services={built.services}>{inner}</ConnectedAgentsProvider>
}

/**
 * Renders `children` inside the agent-connect services, only when agent connect is on and a VTA is administered. With
 * agent connect on and no VTA administered, it renders `noVta` (default nothing): the agent screens pass a view that
 * says what is missing, and the Contacts rows pass none.
 */
export const ConnectedAgentsRoot: React.FC<{ children: React.ReactNode; noVta?: React.ReactNode }> = ({
  children,
  noVta,
}) => (isAgentConnectEnabled() ? <Mounted noVta={noVta}>{children}</Mounted> : null)
