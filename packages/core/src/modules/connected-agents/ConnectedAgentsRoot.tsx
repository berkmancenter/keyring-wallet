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
 * - **Decided here:** each root, as it mounts, asks the services to reconcile, so the repairs it holds (the pairing,
 *   the revoke, the HCP approvals in flight, the sweep, Keep it connected, the VDC re-issue) run whenever an agent
 *   screen opens (the chat, HCP connect, the details) and not only when a list is opened. "Approved but not recorded"
 *   relies on this (`hcp/reconcile.ts`). With the build shared, a reconcile asked while one runs joins it (the
 *   services' own one-at-a-time rule), so several screens opening at once cost one.
 * - **One build per wallet and VTA, shared by every root mounted (run 1 on 283, M2).** Each agent screen carries its own
 *   root (`inConnectedAgentsRoot`, since a stack's children can only be screens), and so do the Contacts rows, so
 *   several roots are mounted at once (a pushed screen keeps the one under it). They share one build, ref-counted:
 *   one services object, so one reconcile at a time (the services' own join) and one VDC/settings state; one agent
 *   chat, so one control and one resend of a crash's `sending` messages, started at the first mount and started again
 *   at a later mount if that start failed. The build is made at the first mount and torn down a microtask after the
 *   last unmount, so a root that mounts in the same commit (a replace, a remount) keeps it. What the services do is
 *   unchanged; only how many copies exist.
 * - **The agent chat (fb-C5):** built once next to the services, only when `isAgentConnectEnabled()` holds, and
 *   mounted with `AgentChatProvider`, so `useAgentChat` works and Message and Open chat can be offered. Started in an
 *   effect (the control, then the chat, whose start resends a crash's `sending` messages) and stopped on unmount. With
 *   the switch off nothing is built and `useAgentChatService()` is undefined.
 *
 * @module connected-agents/ConnectedAgentsRoot
 */
import { useAgent } from '@bifold/react-hooks'
import type { Agent } from '@credo-ts/core'
import React, { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'

import { type Container, ContainerContext, TOKENS } from '../../container-api'
import type { RoomsService } from '../rooms/types'
import { vtaAgent, type VtaAgentState } from '../trust-tasks/module/vtaAgent'
import { GenericRecordsIdentityStore } from '../trust-tasks/module/VtiIdentityStore'
import { isAgentConnectEnabled } from './agentConnectFlag'
import { errorName } from './chat/errorName'
import { chatIdentityKms } from './chat/chatIdentity'
import { createAgentChat } from './chat/mountChat'
import { AgentChatProvider, chatModuleEvents } from './chat/useAgentChat'
import { ConnectedAgentsProvider, type ConnectedAgentsServices, useSettingsLocale } from './ConnectedAgentsProvider'
import { isHcpEnabled } from './hcp/hcpFlag'
import { HcpPortsProvider, hcpPorts } from './hcp/hooks'
import { registerHcpDecideHook } from './hcp/requestsHook'
import { removalsOf } from './removals'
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

/** One shared build (see the module note): the services, the HCP ports and the chat, with the roots that hold it. */
interface SharedBuild {
  services: ConnectedAgentsServices
  hcp: ReturnType<typeof hcpPorts> | undefined
  /** Takes away the HCP hook on `vtaAgent.decide` (Requests approvals), set while the build is held and HCP is on. */
  unregisterDecide?: () => void
  chat: ReturnType<typeof createAgentChat> | undefined
  /** The services as `useSettingsLocale` is given them: a locale already sent by this build is not sent again. */
  localeOnce: ConnectedAgentsServices
  /** The roots mounted on it now. */
  holders: number
  /** The chat started (or starting); set back when its start fails, so the next root's mount starts it again. */
  chatStarted: boolean
  /** P1's control bound, at the first mount; unbound at the teardown. */
  bound: boolean
  unbind?: () => void
}

/** The builds alive now, by wallet agent and VTA. */
const builds = new WeakMap<object, Map<string, SharedBuild>>()

/**
 * The build for this wallet agent and VTA: the one alive now, or a new one (not yet started; `holdBuild` starts it).
 * Reads the room service through `containerRef`, asked at each read (backlog 6, DLG-P).
 */
function buildFor(agent: Agent, vtaDid: string, containerRef: { current: Container | undefined }): SharedBuild {
  let byVta = builds.get(agent)
  if (!byVta) builds.set(agent, (byVta = new Map()))
  const alive = byVta.get(vtaDid)
  if (alive) return alive
  const personas = () => new GenericRecordsIdentityStore(agent).listPersonas()
  const hcp = isHcpEnabled() ? hcpPorts(agent, vtaDid, vtaAgent) : undefined
  const roomRecords = () => registeredRoomsService(containerRef.current)
  const services = connectedAgentsServices(agent, vtaDid, vtaAgent, personas, Date.now, hcp, roomRecords)
  // Where the agents list says why it drew nothing (283.7); the line carries no ids.
  services.log = (line) => agent.config?.logger?.warn(line)
  // The agent chat, once per build: behind the switch, or nothing is built and no session opens. Under the root's
  // own gate this check is redundant (#1159); it is kept as defence in depth should the root's gate ever move.
  const chat = isAgentConnectEnabled()
    ? createAgentChat({
        agent,
        store: new AgentConnectionStore(agent),
        kms: chatIdentityKms(agent),
        events: chatModuleEvents(agent),
        vtaDid,
      })
    : undefined
  let sentLocale: string | undefined
  const localeOnce: ConnectedAgentsServices = Object.create(services)
  if (services.setSettingsLocale) {
    const send = services.setSettingsLocale
    localeOnce.setSettingsLocale = async (locale) => {
      if (sentLocale === locale) return
      sentLocale = locale
      try {
        await send(locale)
      } catch (error) {
        // Not sent: the next root's mount, or the next change, asks again.
        sentLocale = undefined
        throw error
      }
    }
  }
  const build: SharedBuild = { services, hcp, chat, localeOnce, holders: 0, chatStarted: false, bound: false }
  byVta.set(vtaDid, build)
  return build
}

/**
 * One more root holds `build`; the returned release lets go. Every hold asks the services to reconcile (an agent screen
 * opened; one asked while one runs joins it). The chat is started (the control, then the chat, whose start resends a
 * crash's `sending` messages) unless it is started already, so a start that failed is tried again at the next hold.
 * The first hold binds P1's room add to the chat's control (fb-P1c). A release that leaves no holder tears it down a
 * microtask later, unless a root took it again meanwhile: the chat stops, then the control is unbound.
 */
function holdBuild(agent: Agent, vtaDid: string, build: SharedBuild): () => void {
  build.holders += 1
  // Approving an HCP grant from Requests goes through `vtaAgent.decide`: its record is written by this hook.
  if (build.hcp && !build.unregisterDecide) {
    build.unregisterDecide = registerHcpDecideHook((type, hook) => vtaAgent.registerDecideHook(type, hook), build.hcp)
  }
  void build.services.reconcile().catch(() => undefined)
  const chat = build.chat
  if (chat && !build.chatStarted) {
    build.chatStarted = true
    void chat.start().catch((error: unknown) => {
      build.chatStarted = false
      // Said where a release build keeps it: the next agent screen's mount starts the chat again.
      agent.config?.logger?.warn(
        `[ConnectedAgents:Root] the agent chat did not start; the next agent screen tries again: ${errorName(error)}`
      )
    })
  }
  if (chat && !build.bound) {
    build.bound = true
    build.unbind = build.services.bindControl?.(chat.control)
  }
  return () => {
    build.holders -= 1
    void Promise.resolve().then(() => {
      if (build.holders > 0 || builds.get(agent)?.get(vtaDid) !== build) return
      builds.get(agent)?.delete(vtaDid)
      build.chat?.stop()
      build.unbind?.()
      build.unregisterDecide?.()
      build.unregisterDecide = undefined
    })
  }
}

const Mounted: React.FC<{ children: React.ReactNode; noVta?: React.ReactNode }> = ({ children, noVta }) => {
  const { agent } = useAgent()
  const vtaDid = useSyncExternalStore(vtaAgent.subscribe, administered)
  // The rooms service registered now, asked at each read (backlog 6, DLG-P), so registering one later rebuilds nothing.
  const container = useContext(ContainerContext)
  const containerRef = useRef(container)
  containerRef.current = container
  // A build torn down between this root's render and its mount (its last holder left first): render again for a
  // fresh one.
  const [generation, setGeneration] = useState(0)
  const built = useMemo(
    () => (agent && vtaDid ? buildFor(agent, vtaDid, containerRef) : undefined),
    // `generation` asks for the build again after a teardown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [agent, vtaDid, generation]
  )

  useEffect(() => {
    if (!agent || !vtaDid || !built) return undefined
    if (builds.get(agent)?.get(vtaDid) !== built) {
      setGeneration((g) => g + 1)
      return undefined
    }
    return holdBuild(agent, vtaDid, built)
  }, [agent, vtaDid, built])

  // In the layout phase: before the effects of the screens inside, whose list is told every reason kept as it subscribes.
  useLayoutEffect(() => {
    if (agent && vtaDid) removalsOf(agent, vtaDid)
  }, [agent, vtaDid])

  // fb-P1e: an app-language change sends the settings again in that locale (behind the P1 switch); once per build.
  const { i18n } = useTranslation()
  useSettingsLocale(built?.localeOnce, i18n?.language)
  const chat = built?.chat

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
