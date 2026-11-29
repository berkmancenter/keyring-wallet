/**
 * The production services for the agent-connect hooks: the owner's VTA through `vtaAgent`'s signed-in session, the
 * phone's administrator key for its signatures, and the connection records in the wallet (plan §7.7, #1060 finding
 * 11). Every VTA call goes through `withAgentSession`, so a call made while the session is closed signs in first.
 *
 * @module connected-agents/services
 */

import type { Agent } from '@credo-ts/core'

import { signDocumentProof, verifyDocumentProof } from '../trust-tasks/documentProof'
import { getKeyed, putKeyed } from '../trust-tasks/module/keyedRecords'
import { consentPendingOf, VTA_TASK, type VtaClient } from '../trust-tasks/module/VtaClient'
import { type AgentContextSweepPorts, sweepAgentContexts } from './agentContextSweep'
import { AgentActions, type RevokeEntryPort } from './actions'
import type { AgentAccessPort } from './carriage'
import type { AdministratorSigner } from './deviceEnrolDraft'
import type { AgentActionsPort, ConnectedAgentsServices } from './ConnectedAgentsProvider'
import type { HcpPorts } from './hcp/hooks'
import { reconcileHcpApprovals } from './hcp/reconcile'
import { deleteMemory, previewDelete, type DeleteMemoryPorts } from './deleteMemory'
import { AgentConnectDriver } from './driver'
import { entryContexts, readAgentEntries, type EntryRead } from './entryRead'
import {
  keepConnected,
  KeepConnectedIntentStore,
  keepConnectedOffered,
  settleKeepConnected,
  type KeepConnectedPorts,
} from './keepConnected'
import {
  connectGuard,
  countMemory,
  createAgentContext,
  createMemory,
  pickerMemories,
  type MemoryPort,
} from './memories'
import { reconcileAgents, removeAgentEntries, type RevokeDeps, type RevokeVta } from './revoke'
import { AgentConnectionStore, KeyedLockoutStore, KeyedSpentRequestStore } from './store'
import type { AgentConnection } from './types'
import type { VdcSignPort } from './vdc'
import { reissueDueGrants } from './vdcReissue'
// Step 7.23 (the credentials' block at the end of this file).
import { TypedArrayEncoder } from '@credo-ts/core'
import { VAULT_GET_02 } from '../trust-tasks/module/vtiCardVault'
import { isAgentRoomsEnabled } from './agentRoomsFlag'
import { credentialFactsOf, giveCredential, type GiveOutcome, type GivePorts } from './credentials/give'
import { GivenCredentialStore, type GiveInput, type GivenCredentialPort } from './credentials/givenStore'
import { readAgentEntry } from './entryRead'
import { VAULT_QUERY } from '../trust-tasks/module/vtiCardVault'
import {
  credentialRemovedText,
  reconcileGivenCredentials,
  RemovalIntentStore,
  type ReconcileGivenPorts,
  type RemovalIntentPort,
  type VaultStatus,
} from './credentials/reconcile'

/** The part of `vtaAgent` these services use. */
export interface VtaSession {
  withAgentSession<T>(agent: Agent, vtaDid: string, use: (client: VtaClient) => Promise<T>): Promise<T>
  getState(): { managerDid?: string }
}

/** The personas this phone holds (`VtiIdentityStore.listPersonas`). */
export type PersonaSource = () => Promise<{ did: string; vtaDid?: string; label?: string }[]>

/**
 * The phone's administrator signer for `deviceEnrol` (`identify` for `authentication`, the grant for `assertionMethod`,
 * §7.5): the session's manager DID, read when it signs, since it changes when the phone's key is rotated. With none,
 * it refuses rather than sign as anyone else.
 */
export function administratorSigner(agent: Agent, session: Pick<VtaSession, 'getState'>): AdministratorSigner {
  const managerDid = () => {
    const did = session.getState().managerDid
    if (!did) throw new Error('no administrator key on this phone for that VTA')
    return did
  }
  return {
    get did() {
      return managerDid()
    },
    sign: async (document, proofPurpose) => signDocumentProof(agent, document, managerDid(), { proofPurpose }),
  }
}

const COUNT_RECORD_TYPE = 'keyring/agent-connection'
const COUNT_KIND = 'memory-count'

/** The owner's VTA as the ports the logic takes, each call on a signed-in session. */
export function vtaPorts(agent: Agent, vtaDid: string, session: VtaSession) {
  const on = <T>(use: (client: VtaClient) => Promise<T>) => session.withAgentSession(agent, vtaDid, use)
  const access: AgentAccessPort = {
    grantApplication: (grant) => on((c) => c.grantApplication(grant)),
    findAgentEntries: (query) =>
      on((c) => c.findAgentEntries(query)) as ReturnType<AgentAccessPort['findAgentEntries']>,
    narrowOrWidenCapabilities: (change) => on((c) => c.narrowOrWidenCapabilities(change)),
  }
  const vdcSign: VdcSignPort = { task: (type, payload) => on((c) => c.task(type, payload)) }
  const memory: MemoryPort = {
    listContexts: () => on((c) => c.listContexts()),
    createContext: (id, name) => on((c) => c.createContext(id, name)),
    whoAmI: () => on((c) => c.whoAmI()),
    task: (type, payload) => on((c) => c.task(type, payload)),
  }
  // Step 7.10's two calls (#1077): the listing by device and key, and `acl/revoke` of one subject.
  const revokeVta: RevokeVta = {
    findAgentEntries: (query) => on((c) => c.findAgentEntries(query)),
    revokeSubject: (did) => on((c) => c.revokeSubject(did)),
  }
  // Tasks this phone sends about its own VTA's access list or contexts: a rule that holds them may name this phone as
  // the approver, so a hold is refused at once rather than waited on (approvalRules.ts, PHONE_SENDS).
  const ownTask = (type: string, payload: Record<string, unknown>) =>
    on((c) => c.task(type, payload, 30000, {}, undefined, { waitForConsent: false }))
  const listAcl = () => on((c) => c.listAcl())
  const listAclChecked = () => on((c) => c.listAclChecked())
  return { access, vdcSign, memory, revokeVta, ownTask, listAcl, listAclChecked }
}

/**
 * Remove's revoke of a listed entry (`AgentActions`' `revokeEntry`): `gone` only when a full listing no longer shows
 * it, and a VTA that gave no answer throws, which Remove answers as `unreachable`.
 *
 * With a `deviceId`, `removeAgentEntries` (#1077) revokes and re-lists by the device. Without one it would answer
 * `noDeviceId` at once, so here the stored key is revoked (a refusal, such as `subjectNotPresent`, is ignored: the
 * listing decides) and the VTA is listed by that key: `gone` only when that listing is complete and shows no entry
 * under it. Remove reaches this only once its own listing showed the entry, so this does not prove a rotated entry
 * gone; it proves the stored key no longer holds one.
 */
export function revokeEntryPort(vta: RevokeVta): RevokeEntryPort {
  return async (record) => {
    if (record.deviceId) {
      const outcome = await removeAgentEntries(vta, record)
      if (outcome.kind === 'unreachable') throw new Error('the VTA did not answer the revoke')
      return { gone: outcome.kind === 'revoked' }
    }
    try {
      await vta.revokeSubject(record.agentDid)
    } catch {
      // A refusal or a lost call: the listing below decides.
    }
    const found = await vta.findAgentEntries({ subject: record.agentDid })
    return { gone: found.complete && found.matches.length === 0 }
  }
}

/**
 * The services for the VTA this phone administers. The administrator DID is read from the session when it signs
 * (it changes when the phone's key is rotated); with none, signing fails and the pairing fails as unreachable.
 *
 * `hcp` is given only with `isHcpEnabled()` (`ConnectedAgentsRoot` builds it): the reconcile then also runs
 * `reconcileHcpApprovals` over those ports. Without it no HCP port is built and the reconcile has no HCP step.
 */
export function connectedAgentsServices(
  agent: Agent,
  vtaDid: string,
  session: VtaSession,
  personas: PersonaSource,
  clock: () => number = Date.now,
  hcp?: HcpPorts
): ConnectedAgentsServices {
  const { access, vdcSign, memory, revokeVta, ownTask, listAcl, listAclChecked } = vtaPorts(agent, vtaDid, session)
  const connections = new AgentConnectionStore(agent)
  const randomBytes = (length: number) => agent.kms.randomBytes({ length })
  const agentActions = new AgentActions({
    clock,
    access,
    connections,
    vdcSign,
    revokeEntry: revokeEntryPort(revokeVta),
  })
  // Step 7.16's delete (#1090). The delete is sent with `waitForConsent: false`; `approvalRules.test.ts` scans only
  // `trust-tasks/module`, so `services.test.ts` checks it.
  const deletePorts: DeleteMemoryPorts = {
    listEntries: listAcl,
    deleteContext: async (id, force) => {
      // version-pinned: §3.15 names vta/contexts/delete/1.2
      await ownTask(VTA_TASK.contextsDelete12, { id, force })
    },
    isHeld: (error) => consentPendingOf(error) !== undefined,
    task: memory.task,
    store: connections,
  }
  // Step 7.28's "Keep it connected" (fb-4): built, and offered only once `KEEP_CONNECTED_MEASURED` is true. Its intent
  // is written under `keyring/keep-connected` before the update is sent, and the reconcile settles any it left.
  const keepIntents = new KeepConnectedIntentStore(agent)
  const keepPorts: KeepConnectedPorts = { clock, access, task: ownTask, vdcSign, connections, intents: keepIntents }
  const actions: AgentActionsPort = {
    widen: (agentId, memoryId) => agentActions.widen(agentId, memoryId),
    narrow: (agentId, memoryId) => agentActions.narrow(agentId, memoryId),
    restore: (agentId) => agentActions.restore(agentId),
    retryPending: (agentId) => agentActions.retryPending(agentId),
    extend: (agentId) => agentActions.extend(agentId),
    remove: (agentId) => agentActions.remove(agentId),
    // The one path for the act (fb-W1): a screen asks `useKeepConnectedOffered` first, then calls this, and
    // `keepConnected` itself refuses an agent it is not offered for (`notOffered`).
    keepConnected: (agentId) => keepConnected(keepPorts, agentId),
  }
  // Step 7.10's revoke, for the routed container's own `revokeAgentConnection(deps, id)` (`useRevokeDeps`): the same
  // store and VTA calls the reconcile uses, so a revoke left `revoking` is the one the reconcile runs again. `tellAgent`
  // stays absent until the chat's control messages (fb-C3) give one.
  const revokeDeps: RevokeDeps<AgentConnection> = { store: connections, vta: revokeVta, now: clock }
  // The entries as the last reconcile read them, by record id: the details' drift reads these, never a fresh listing.
  let lastReads: ReadonlyMap<string, EntryRead> = new Map()
  const step = async (run: () => Promise<unknown>) => {
    try {
      await run()
    } catch {
      // Each step stands alone: one failing (the VTA not answering, a record that cannot be written) does not stop
      // the next, and the reconcile is asked again at the next opening.
    }
  }
  const contextSweepPorts: AgentContextSweepPorts = {
    agent,
    listContexts: memory.listContexts,
    listEntries: listAclChecked,
    records: () => connections.list(),
    countItems: (contextId) => countMemory(memory, contextId),
    deleteContext: async (id) => {
      // Without force, so the VTA itself refuses a context its counter finds anything in.
      // version-pinned: §3.15 names vta/contexts/delete/1.2
      await ownTask(VTA_TASK.contextsDelete12, { id, force: false })
    },
    isHeld: (error) => consentPendingOf(error) !== undefined,
    clock,
  }
  // Step 7.23 (K23-d): its own block's ports, used only with the P1 switch on.
  const credentialReconcile = credentialReconcilePorts(agent, vtaDid, session, { connections, memory, clock })
  const reconcileOnce = async () => {
    await step(async () => (await driverFor(() => undefined)).reconcilePairing())
    await step(() => reconcileAgents(revokeDeps))
    // Only with the HCP ports, which the root builds only with `isHcpEnabled()`: no HCP port, no HCP step.
    if (hcp) {
      await step(() =>
        reconcileHcpApprovals({ store: hcp.store, source: hcp.source, port: hcp.port, clock: hcp.clock })
      )
    }
    await step(() => agentActions.sweepNotFinished())
    // The leftover agent contexts (#1143's repair): after the leftover pairings, never on a partial listing, and only
    // past a grace longer than any pairing, so a pairing in flight is never swept.
    await step(() => sweepAgentContexts(contextSweepPorts))
    await step(() => settleKeepConnected({ access, connections, intents: keepIntents }))
    // A store that cannot be read leaves no reads: no drift is shown from an older reconcile, and nothing is due.
    let records: AgentConnection[] = []
    lastReads = new Map()
    await step(async () => {
      records = await connections.list()
      lastReads = await readAgentEntries(access, records)
    })
    // Step 7.23's given credentials (K23-d), after the entry reads and only with the P1 switch on.
    if (isAgentRoomsEnabled()) await step(() => reconcileGivenCredentials(credentialReconcile))
    await step(() => reissueDueGrants({ clock, vdcSign, connections }, records, lastReads))
  }
  // One reconcile at a time: one asked while another runs joins it, so the root's opening reconcile and a list's own
  // never run the same repairs side by side (`reconcileHcpApprovals` sends each revoke once per run).
  let reconciling: Promise<void> | undefined
  return {
    clock,
    listConnections: () => connections.list(),
    memoryNames: async () =>
      Object.fromEntries(
        (await memory.listContexts()).filter((c) => typeof c.name === 'string').map((c) => [c.id, c.name as string])
      ),
    pickerMemories: () => pickerMemories(memory),
    createMemory: (name) => createMemory(memory, name, randomBytes, (error) => consentPendingOf(error) !== undefined),
    countMemory: (contextId) => countMemory(memory, contextId),
    lastCount: async (agentId, contextId) =>
      (await getKeyed<{ count?: number }>(agent, COUNT_RECORD_TYPE, COUNT_KIND, `${agentId}|${contextId}`))?.count,
    saveCount: (agentId, contextId, count) =>
      putKeyed(agent, COUNT_RECORD_TYPE, COUNT_KIND, `${agentId}|${contextId}`, { count }),
    connectGuard: () => connectGuard(memory),
    personas: async () =>
      (await personas())
        .filter((p) => p.vtaDid === undefined || p.vtaDid === vtaDid)
        .map((p) => ({ did: p.did, name: p.label ?? '' })),
    // In order, each step catching its own failure: records still pairing get their grant or become Not finished; a
    // revoke left `revoking` runs again and an active or expired agent is listed (§3.9, #1077); with the HCP ports, the
    // HCP approvals in flight are completed or their grants revoked, and retiring grants revoked (§7.27 track C, part
    // 3); those Not finished for 10 minutes are removed (§3.10); a "Keep it connected" left unfinished is settled from a
    // fresh read of its entry (§7.28, fb-4), before the reads below so a record it makes persistent is read and
    // re-issued as one; each active or expired agent's entry is read once, kept for drift; and grants with 48 hours or
    // less left are re-issued from those reads (§3.4).
    reconcile: () => {
      if (!reconciling) reconciling = reconcileOnce().finally(() => (reconciling = undefined))
      return reconciling
    },
    entryContexts: (agentId) => entryContexts(lastReads.get(agentId)),
    previewDelete: (memoryId) => previewDelete(deletePorts, memoryId),
    deleteMemory: (memoryId, confirmed) => deleteMemory(deletePorts, memoryId, confirmed),
    keepConnectedOffered: async (agentId) => {
      const record = await connections.get(agentId)
      return record !== undefined && keepConnectedOffered(record, clock())
    },
    actions,
    revokeDeps,
    driver: (onState) => driverFor(onState),
  }

  function driverFor(onState: Parameters<typeof AgentConnectDriver.create>[1]) {
    return AgentConnectDriver.create(
      {
        clock,
        vtaDid,
        access,
        vdcSign,
        verify: (answer, did) => verifyDocumentProof(agent, answer, did, { proofPurpose: 'assertionMethod' }),
        administrator: administratorSigner(agent, session),
        connections,
        lockoutStore: new KeyedLockoutStore(agent),
        spent: new KeyedSpentRequestStore(agent, clock),
        // A connect with no memory gets its own empty context (§3.3), made as a memory is (step 5).
        createAgentContext: (name) =>
          createAgentContext(memory, name, randomBytes, (error) => consentPendingOf(error) !== undefined),
      },
      onState
    )
  }
}

// ─── Step 7.23: giving a credential to an agent's memory (the brief's K23-c) ────────────────────────────────────────
// Its own block, behind the P1 switch as the rooms ports are (ruling 9's interim: `isAgentRoomsEnabled()`), so a merge
// with the P0 side's edits to this file stays line-disjoint.

/** The ports the give takes, over the administered VTA's signed-in session. */
export function credentialGivePorts(
  agent: Agent,
  vtaDid: string,
  session: VtaSession,
  deps: {
    connections: Pick<AgentConnectionStore, 'get'>
    access: Pick<AgentAccessPort, 'findAgentEntries'>
    given?: GivenCredentialPort
    clock?: () => number
  }
): GivePorts {
  const on = <T>(use: (client: VtaClient) => Promise<T>) => session.withAgentSession(agent, vtaDid, use)
  return {
    clock: deps.clock ?? Date.now,
    connections: deps.connections,
    readEntry: (record) => readAgentEntry(deps.access, record),
    vta: {
      presentCredential: (request) => on((c) => c.presentCredential(request)),
      memoryGet: (item) => on((c) => c.memoryGet(item)),
      memoryPut: (item) => on((c) => c.memoryPut(item)),
    },
    describe: async (credentialId) =>
      credentialFactsOf(
        await on((c) =>
          c.task(
            // version-pinned: present/0.1 is served from vta 0.87.2, which serves vault/credentials/get only at 0.2
            VAULT_GET_02,
            { id: credentialId },
            undefined,
            {},
            undefined,
            { waitForConsent: false }
          )
        )
      ),
    nonce: async () => TypedArrayEncoder.toBase64Url(agent.kms.randomBytes({ length: 16 })),
    given: deps.given ?? new GivenCredentialStore(agent),
    isHeld: (error) => consentPendingOf(error) !== undefined,
    log: (line) => agent.config?.logger?.warn(line),
  }
}

/**
 * The ports the reconcile of given credentials takes (K23-d), over the same session. `tell` is the chat control's
 * `sendCredentialRemoved`; the services do not hold the chat's control (`ConnectedAgentsRoot` builds it, and no part
 * of 7.23 writes that file), so until a caller gives it the removal intents wait and the agent is told at the first
 * reconcile that has it.
 */
export function credentialReconcilePorts(
  agent: Agent,
  vtaDid: string,
  session: VtaSession,
  deps: {
    connections: Pick<AgentConnectionStore, 'get'>
    memory: Pick<MemoryPort, 'listContexts'>
    given?: GivenCredentialPort
    intents?: RemovalIntentPort
    clock?: () => number
    tell?: ReconcileGivenPorts['tell']
  }
): ReconcileGivenPorts {
  const on = <T>(use: (client: VtaClient) => Promise<T>) => session.withAgentSession(agent, vtaDid, use)
  const query = (status: VaultStatus['status']) =>
    on((c) =>
      c.task<{ credentials?: { id?: unknown; status?: unknown; lifecycle?: unknown }[] }>(
        VAULT_QUERY,
        { status, includeArchived: true, includeDeleted: true },
        undefined,
        {},
        undefined,
        { waitForConsent: false }
      )
    )
  return {
    clock: deps.clock ?? Date.now,
    given: deps.given ?? new GivenCredentialStore(agent),
    intents: deps.intents ?? new RemovalIntentStore(agent),
    connections: deps.connections,
    vta: {
      memoryGet: (item) => on((c) => c.memoryGet(item)),
      memoryPut: (item) => on((c) => c.memoryPut(item)),
      memoryDelete: (item) => on((c) => c.memoryDelete(item)),
    },
    // One listing per status that matters (the query needs a filter, and has none by id): `unknown` changes nothing.
    statuses: async () => {
      const statuses = new Map<string, VaultStatus>()
      for (const status of ['revoked', 'expired', 'valid'] as const) {
        for (const d of (await query(status))?.credentials ?? []) {
          if (typeof d.id !== 'string') continue
          const lifecycle = d.lifecycle === 'archived' || d.lifecycle === 'deleted' ? d.lifecycle : 'active'
          statuses.set(d.id, { status, lifecycle })
        }
      }
      return statuses
    },
    removedText: async (intent) => {
      const memory = (await deps.memory.listContexts()).find((c) => c.id === intent.memoryId)
      return credentialRemovedText(
        intent.name,
        typeof memory?.name === 'string' ? memory.name : intent.memoryId,
        intent.reason
      )
    },
    ...(deps.tell ? { tell: deps.tell } : {}),
    log: (line) => agent.config?.logger?.warn(line),
  }
}

/** The P1 switch is off: nothing of step 7.23 runs. */
export class AgentCredentialsOffError extends Error {
  public constructor() {
    super('giving a credential is off: agent connect P1 is not on')
    this.name = 'AgentCredentialsOffError'
  }
}

/** The give, as the hooks call it (K23-e). With the P1 switch off it sends nothing and throws. */
export function credentialGiveService(ports: GivePorts) {
  return {
    give: (input: GiveInput): Promise<GiveOutcome> => {
      if (!isAgentRoomsEnabled()) return Promise.reject(new AgentCredentialsOffError())
      return giveCredential(ports, input)
    },
  }
}
