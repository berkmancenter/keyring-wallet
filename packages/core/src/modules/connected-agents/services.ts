/**
 * The production services for the agent-connect hooks: the owner's VTA through `vtaAgent`'s signed-in session, the
 * phone's administrator key for its signatures, and the connection records in the wallet (plan §7.7, #1060 finding
 * 11). Every VTA call goes through `withAgentSession`, so a call made while the session is closed signs in first.
 *
 * @module connected-agents/services
 */

import { KeyedRoomReadLogStore } from './rooms/roomReadLog'
import { taskDigestMultibase } from '@bifold/trust-tasks'
import type { Agent } from '@credo-ts/core'
import i18n from 'i18next'

import type { RoomsService } from '../rooms/types'
import { signDocumentProof, verifyDocumentProof } from '../trust-tasks/documentProof'
import { type AgentNameDocument, verifiedAgentName } from '../trust-tasks/module/agentLabel'
import { getKeyed, putKeyed } from '../trust-tasks/module/keyedRecords'
import { consentPendingOf, VTA_TASK, type VtaClient } from '../trust-tasks/module/VtaClient'
import { GenericRecordsCommunityStore } from '../trust-tasks/module/VtiCommunityStore'
import { type AgentContextSweepPorts, removeRefusedAgentContext, sweepAgentContexts } from './agentContextSweep'
import { AgentActions, type RevokeEntryPort } from './actions'
import { isAgentRoomsEnabled } from './agentRoomsFlag'
import { isRoomReadsEnabled } from './roomReadsFlag'
import { type AnswersOthersPorts, setAnswersOthers } from './answersOthers'
import { agentLabel } from './chat/agentLabel'
import { ownerMediatorOf } from './chat/carrier'
import { KeyedPairingFacts } from './pairingFacts'
import { guardFor, type Guard, unguarded } from './reconcileGuard'
import { releaseWarn } from '../trust-tasks/module/releaseLog'
import { type AgentControl, type SettingsLocale, settingsMemories } from './chat/control'
import { INTRODUCTION_LOG_PREFIX, introductionAnswered } from './chat/introduce'
import { granterOf } from './chat/introduction'
import { ENVELOPE_TYPE } from './chat/envelope'
import type { AgentAccessPort } from './carriage'
import {
  credentialFactsOf,
  giveCredential,
  type GiveInput,
  type GiveOutcome,
  type GivePorts,
  pendingGives,
} from './credentials/give'
import { KeyedGivenStore, KeyedGiveIntentStore } from './credentials/givenStore'
import { vaultCardsOf } from './credentials/hooks'
import {
  GIVEN_STATUS_FILTERS,
  KeyedRemovalIntentStore,
  queryDescriptors,
  reconcileGivenCredentials,
  type ReconcileGivenPorts,
} from './credentials/reconcile'
import type { AdministratorSigner } from './deviceEnrolDraft'
import type { AgentActionsPort, ConnectedAgentsServices, CredentialsPort } from './ConnectedAgentsProvider'
import type { HcpPorts } from './hcp/hooks'
import { adoptListedHcpGrants, HCP_LISTED_EVERY_MS } from './hcp/listedGrants'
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
import { revokeLinkedAgent } from './linked/revoke'
import {
  connectGuard,
  countMemory,
  createAgentContext,
  createMemory,
  isOwnMemory,
  listedMemories,
  ownMemoryName,
  pickerMemories,
  type MemoryPort,
} from './memories'
import { deleteMemoryItem, listMemoryItems, type MemoryWritePort, newNoteKey, saveMemoryItem } from './memoryItems'
import { reconcileAgents, removeAgentEntries, type RevokeDeps, type RevokeVta } from './revoke'
import { addAgentToRoom, type RoomAddPorts, type RoomAgentsPort, settleRoomAdds } from './rooms/addToRoom'
import { type RoomListPorts, syncRoomLists } from './rooms/roomList'
import {
  endEndedRoomReads,
  optOutState,
  resendOffersForOptOut,
  setOptOut,
  writeDueOfferNotices,
  writeOfferNotice,
  type RoomReadPorts,
  turnOffRoomReads,
  turnOnRoomReads,
  uuidV4,
} from './rooms/roomReadSwitch'
import { roomRecordAgentsSetting } from './rooms/communitySetting'
import { optedOutOf } from './rooms/roomOptOut'
import { type RoomAgentReadsCeiling, roomAgentReadsCeilingMembers, type RoomRecordSettings } from './rooms/roomReads'
import { DELEGATION_MEMBER, WEBVH_PREFIX } from './rooms/delegationRecord'
import { KeyedRoomAddIntentStore } from './rooms/roomIntent'
import { roomContextsOf } from './status'
import { AgentConnectionStore, KeyedLockoutStore, KeyedSpentRequestStore } from './store'
import type { AgentConnection, AgentRoom } from './types'
import type { VdcSignPort } from './vdc'
import { reissueDueGrants } from './vdcReissue'

/** Whether `told` (a settings intent's `memories`, as stored) is exactly `memories`, in the same order. */
const sameList = (told: unknown, memories: readonly string[]): boolean =>
  Array.isArray(told) && told.length === memories.length && told.every((m, i) => m === memories[i])

/** The leftover agent contexts are swept at most this often, so a slow agent isn't asked for every list each time. */
export const CONTEXT_SWEEP_EVERY_MS = 5 * 60 * 1000

/** The part of `vtaAgent` these services use. */
export interface VtaSession {
  withAgentSession<T>(agent: Agent, vtaDid: string, use: (client: VtaClient) => Promise<T>): Promise<T>
  getState(): { managerDid?: string }
}

/** The receipts of a document the agent sent and the control accepted. */
const HEARD: ReadonlySet<string> = new Set([
  'heartbeat',
  'accepted',
  'chat',
  'mentionReport',
  'suggestNote',
  'roomReadReport',
])

/** What the services use of the chat's control (`ConnectedAgentsRoot` binds it once the chat is built). */
export type BoundControl = Pick<
  AgentControl,
  'sendRoomOffer' | 'sendVdcGrant' | 'sendSettings' | 'resendPending' | 'intentFor'
> &
  // Step 7.23's line (K23-d). Optional, so a control bound before it (or a test's) still binds: then no line is sent
  // and the credential reconcile's intents wait.
  Partial<Pick<AgentControl, 'sendCredentialRemoved'>> &
  // The introduction (plan §3.2 step 13, D51). Optional for the same reason: without it no agent is introduced.
  Partial<Pick<AgentControl, 'sendIntroduction'>> &
  // What the agent sent and was accepted. Optional for the same reason: without it an answer is found at a reconcile.
  Partial<Pick<AgentControl, 'onReceipt'>>

/**
 * The rooms service's reads the rooms port's delegation read uses (§3.16), asked for at each read: the service the app
 * registered then, or undefined (none registered).
 */
export type RoomRecordSource = () =>
  | (Pick<RoomsService, 'recordFeaturesIn' | 'memberProfileOf' | 'memberProfiles'> &
      // The room reads notice's write and read back, and the members' opt-outs (R6). Optional: without them no notice
      // is written and no opt-out is read (checked at use).
      Partial<Pick<RoomsService, 'sendRecord' | 'readNote' | 'agentContextOptOuts'>>)
  | undefined

/**
 * A room author's verified agent name (§3.16 layer 3), as `VtaClient.agentLabel` reads a VTA's: the DID document's
 * `alsoKnownAs` claims, each counted only when it resolves forward to the same DID (`verifiedAgentName`). Only for a
 * `did:webvh`: any other DID answers undefined at once, with nothing resolved or fetched. Never throws: a document
 * that cannot be resolved, or a name that does not check out, is no name. `fetchImpl` is for tests.
 */
export function verifiedAgentNameOf(
  agent: Pick<Agent, 'dids'>,
  fetchImpl?: Parameters<typeof verifiedAgentName>[2]
): (did: string) => Promise<string | undefined> {
  return async (did) => {
    if (!did.startsWith(WEBVH_PREFIX)) return undefined
    try {
      const doc = await agent.dids.resolveDidDocument(did)
      return await verifiedAgentName(did, doc as AgentNameDocument, fetchImpl)
    } catch {
      return undefined
    }
  }
}

/**
 * Step 7.23's give port (the brief's K23-c), over the same VTA session; K23-e's `useGiveCredential` calls it. With the
 * P1 switch off (ruling 9's interim, `isAgentRoomsEnabled()`) `give` sends nothing and answers `notActive`, and nothing
 * is pending.
 */
export type CredentialGivePort = Pick<CredentialsPort, 'give' | 'pendingGives'>

/** The services with step 7.23's port, which `ConnectedAgentsProvider` exposes to the hooks (K23-e). */
export type ConnectedAgentsServicesWithCredentials = ConnectedAgentsServices & { credentials: CredentialsPort }

/** `vault/credentials/get/0.2`: the version vta 0.87.2 serves, the build `present` is measured on (§2.6). */
const VAULT_CREDENTIALS_GET_02 = 'https://trusttasks.org/spec/vault/credentials/get/0.2'

/** The personas this phone holds (`VtiIdentityStore.listPersonas`); `contextId` is the VTA context its keys are in. */
export type PersonaSource = () => Promise<
  { did: string; vtaDid?: string; label?: string; contextId?: string; vtaKeyIds?: { signing?: string } }[]
>

/**
 * The persona's signing key as its VTA names it: the record's `vtaKeyIds.signing`, the keyId the mint answer (or the DID
 * list) gave and the phone borrows the key by. That is the id a room add lists on the agent's entry and the VDC is signed
 * with: VTI 3a1abb27 matches a listed key scope against the VTA's keyId exactly, so a `<did>#key-0` assumed here would
 * leave the agent unable to present (`rooms/keys/present`: "signing key … not in the caller's allowed keys"). A persona
 * with no record, or a record with no signing keyId, throws: nothing is listed or signed under a guessed key.
 */
export function personaKeyIdFrom(personas: PersonaSource): (personaDid: string) => Promise<string> {
  return async (personaDid) => {
    const keyId = (await personas()).find((p) => p.did === personaDid)?.vtaKeyIds?.signing
    if (!keyId) throw new Error(`no VTA signing keyId recorded for persona ${personaDid}`)
    return keyId
  }
}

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
    // The pairing's re-list (plan §3.2 step 10): every entry, to find the one this phone granted after its key swap.
    listAgentEntries: () =>
      on((c) => c.listAgentEntries()) as ReturnType<NonNullable<AgentAccessPort['listAgentEntries']>>,
    // `VtaClient`'s `AgentAccessChange.keys` (#1174) carries the listed keys a room add writes.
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
  // Step 7.23's calls (K23-a): the present, the agent's memory item, and the vault credential's facts.
  const give: Pick<GivePorts, 'presenter' | 'memory' | 'credentialFacts'> & Pick<ReconcileGivenPorts, 'descriptors'> = {
    presenter: { present: (request) => on((c) => c.presentCredential(request)) },
    memory: {
      get: (item) => on((c) => c.memoryGet(item)),
      put: (item) => on((c) => c.memoryPut(item)),
    },
    credentialFacts: async (id) =>
      // version-pinned: vault/credentials/get/0.2, as vta 0.87.2 serves it
      credentialFactsOf(await ownTask(VAULT_CREDENTIALS_GET_02, { id }), id),
    // K23-d-Q: never an empty filter, which vta 0.87.2 refuses (filterRequired); the query has no per-id filter, so
    // it is asked with AGENT_CARD_QUERIES' filters and read by id. get/0.2 answers no status (see reconcile.ts).
    // version-pinned: vault/credentials/query/0.1, as vta 0.87.2 serves it
    descriptors: (ids) => queryDescriptors(ownTask, GIVEN_STATUS_FILTERS, ids),
  }
  // Step 7.31 part 3's writes ("Add a memory", Edit, Delete): VtaClient's own calls, pinned to 0.3, never waiting for
  // consent (the phone's own housekeeping of a memory, as the give's put).
  const memoryWrites: MemoryWritePort = {
    put: (item) => on((c) => c.memoryPut(item)),
    delete: (item) => on((c) => c.memoryDelete(item)),
  }
  return { access, vdcSign, memory, revokeVta, ownTask, listAcl, listAclChecked, give, memoryWrites }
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

/** The prefix of the one line the pairing reconcile prints in a release build. */
export const PAIRING_LOG_PREFIX = '[ConnectedAgents:Pairing]'

/** The prefix of the lines the reconcile and the connection list print in a release build when something fails. */
export const RECONCILE_LOG_PREFIX = '[ConnectedAgents:Reconcile]'

/**
 * How long one reconcile step may run before the reconcile stops waiting for it (45 s). A VTA call can wait up to 30 s
 * for its answer, so this is past a single call that is working and short of one that never answers; a step of
 * several calls that is working but slower than this is retried at the next reconcile. A step that runs out of time
 * ends like one that threw: nothing is revoked, removed or marked, and it is run again at the next reconcile.
 */
export const RECONCILE_STEP_TIMEOUT_MS = 45_000

/**
 * How long the whole reconcile may run (90 s). Past it the run is abandoned whatever step it is in, so `reconciling`
 * clears and the next refresh starts a fresh run instead of joining one that will not finish.
 */
export const RECONCILE_RUN_TIMEOUT_MS = 90_000

/** The reconcile's time limits; the defaults above, given in tests. */
export interface ReconcileLimits {
  stepMs?: number
  runMs?: number
}

/** One run's flag: set when the whole run is abandoned, which every step of it (and its late answers) then sees. */
interface RunScope {
  abandoned: boolean
}

/**
 * A failure for the log: its class name and, when it has one, a short code. Never its message: an error from the VTA
 * or an HTTP client can carry a URL or a response body.
 */
function errorLine(error: unknown): string {
  const name = error instanceof Error ? error.name : typeof error
  const code = (error as { code?: unknown } | null)?.code
  const safe = typeof code === 'string' || typeof code === 'number' ? String(code) : ''
  return (/^[\w.-]{1,40}$/.test(safe) ? `${name} ${safe}` : name).slice(0, 80)
}

/**
 * The services for the VTA this phone administers. The administrator DID is read from the session when it signs
 * (it changes when the phone's key is rotated); with none, signing fails and the pairing fails as unreachable.
 *
 * `hcp` is given only with `isHcpEnabled()` (`ConnectedAgentsRoot` builds it): the reconcile then also runs
 * `reconcileHcpApprovals` over those ports. Without it no HCP port is built and the reconcile has no HCP step.
 *
 * `roomRecords` is the rooms service registered now, asked at each read (`ConnectedAgentsRoot` passes the container's):
 * the rooms port reads an author's delegation through it (§3.16). Without it, or without the reads it needs, nothing
 * is read and no author is `verified`.
 */
export function connectedAgentsServices(
  agent: Agent,
  vtaDid: string,
  session: VtaSession,
  personas: PersonaSource,
  clock: () => number = Date.now,
  hcp?: HcpPorts,
  roomRecords?: RoomRecordSource,
  limits: ReconcileLimits = {},
  // R6: where the room record's ceiling is read and written. No caller passes one yet: this codebase has no room-record
  // write path (see `rooms/roomReads.ts` RoomRecordSettings), so the ceiling setting is not drawn.
  roomSettings?: () => RoomRecordSettings | undefined
): ConnectedAgentsServicesWithCredentials {
  const stepMs = limits.stepMs ?? RECONCILE_STEP_TIMEOUT_MS
  const runMs = limits.runMs ?? RECONCILE_RUN_TIMEOUT_MS
  const { access, vdcSign, memory, revokeVta, ownTask, listAcl, listAclChecked, give, memoryWrites } = vtaPorts(
    agent,
    vtaDid,
    session
  )
  const agentNameOf = verifiedAgentNameOf(agent)
  // Every grant, re-issue and room add names the persona's key by its VTA keyId, read from the persona record.
  const signingKeyIdOf = personaKeyIdFrom(personas)
  const connections = new AgentConnectionStore(agent)
  // The pairings a Connect screen is driving in this session, by the key each entry was made for.
  const livePairings = new Set<string>()
  const randomBytes = (length: number) => agent.kms.randomBytes({ length })
  // What is known of each pairing as a whole: one store, for the driver that confirms and the actions that remove.
  const pairings = new KeyedPairingFacts(agent, clock)
  const actionPorts: ConstructorParameters<typeof AgentActions>[0] = {
    clock,
    vtaDid,
    access,
    connections,
    vdcSign,
    signingKeyIdOf,
    revokeEntry: revokeEntryPort(revokeVta),
    pairings,
    // The rooms' persona contexts are allowed on the entry: Restore never narrows them away (fb-P1c).
    roomContextsOf,
    // Clearing an agent's own context once its last memory is gone (`clearOwnContext`): never waits on a consent.
    memoryTask: ownTask,
    // Extend's new grant, to the agent through the control bound now (GTZW-ARKP).
    sendVdcGrant: (id) => sendToBoundControl(id),
  }
  const agentActions = new AgentActions(actionPorts)
  // P1's room add (backlog 3, fb-P1c). Its offer and grant go through the chat's control, which the root builds after
  // these services and binds here (an effect, so the root's opening reconcile may run before it: its settle step then
  // waits for the next reconcile); with none bound the add writes nothing and answers `unreachable`.
  let control: BoundControl | undefined
  /**
   * A stored grant, to its agent through the control bound now (Extend, Keep it connected). Nothing is sent, and the
   * reconcile's re-issue step finds it later (Brendan's side, IN-1230):
   * - with no control bound yet;
   * - while a first-sends run is going for the agent (`firstSending`), which sends the record's grant as it is then,
   *   so the two never both send it;
   * - to an agent whose introduction is not answered (`introductionAnswered`, the one check every grant send asks);
   *   `firstSends` sends it once it is.
   */
  async function sendToBoundControl(id: string): Promise<void> {
    const bound = control
    if (!bound || typeof bound.sendVdcGrant !== 'function') return
    if (firstSending.has(id)) return
    const record = await connections.get(id)
    if (!record || !introductionAnswered(record, clock())) return
    // Asked again after the read: a first-sends run that began meanwhile sends the grant itself.
    if (firstSending.has(id)) return
    await bound.sendVdcGrant(id)
  }
  /**
   * The agent's settings go again when the memories they name (`settingsMemories`, settings 1.0 `memories`) differ
   * from what the agent was last told, so the plugin's recall follows a Change memories or a Restore. Through the
   * control bound now; nothing with none bound, to an agent no longer active, or when nothing differs (a change that
   * did not land leaves the record, and so the memories, as they were). An agent never told anything is told only once
   * it holds a memory. A send that fails is the reconcile's (`syncSettings` compares the memories too).
   */
  async function tellMemories(id: string): Promise<void> {
    const bound = control
    if (!bound) return
    const record = await connections.get(id)
    if (!record || record.state !== 'active') return
    const memories = settingsMemories(record)
    const intent = await bound.intentFor(id, ENVELOPE_TYPE.settings)
    if (intent ? sameList(intent.payload.memories, memories) : memories.length === 0) return
    await bound.sendSettings(id, { locale })
  }
  /** A memory action's answer, unchanged; once it is in, the settings follow (`tellMemories`), never holding it up. */
  async function afterMemoryChange<T>(id: string, change: Promise<T>): Promise<T> {
    const result = await change
    void tellMemories(id).catch(() => undefined)
    return result
  }
  // Whether the reconcile has said that no introduction was tried for want of a control: once per stretch without one.
  let saidNoControl = false
  // The VTA's grant list (`./hcp/listedGrants.ts`): when it was last asked, whether a pull to refresh asked for it now,
  // and whether this build has said once that it could not be read.
  let lastListedAt: number | undefined
  let listedAskedNow = false
  let saidListedNotRead = false
  // "Answers other people" (fb-P1e): agents whose change was stored while no control was bound, sent once one is;
  // and the app's language as the settings document names it, which `setSettingsLocale` keeps current.
  const untold = new Set<string>()
  // The agents whose first grant and settings are being sent now (`firstSends`): one run per agent at a time.
  const firstSending = new Set<string>()
  let locale: SettingsLocale = 'en'
  const answersPorts = (): AnswersOthersPorts => ({
    clock,
    connections,
    ...(control ? { control } : {}),
    locale: () => locale,
    untold: (agentId) => untold.add(agentId),
  })
  const roomIntents = new KeyedRoomAddIntentStore(agent)
  // Ruling 7's interim: the room-record member `agents`. No listing Keyring reads carries it yet, so every room reads
  // `notStated` until a community sets it.
  const communitySetting: RoomAddPorts['communitySetting'] = async () => roomRecordAgentsSetting(undefined)
  // The persona store's context for the persona (as `personaForCommunity` reads it for polls).
  const personaContextOf: RoomAddPorts['personaContextOf'] = async (personaDid) =>
    (await personas()).find((p) => p.did === personaDid)?.contextId
  // The room profile's listing as this phone reads it, for the offer (room-offer 1.2). An unresolved read sends none.
  const recordMembersOf: RoomAddPorts['recordMembersOf'] = async (roomId) => {
    const reader = isAgentRoomsEnabled() ? roomRecords?.() : undefined
    if (!reader?.recordFeaturesIn) return undefined
    const features = await reader.recordFeaturesIn(roomId)
    return features.unresolved ? undefined : features.listed
  }
  // R5's labels: what the agent's entry held at the last room list write or check, and its leaf-lifetime cap.
  const rememberRoomList: RoomListPorts['remember'] = (id, state) =>
    connections.update(id, (r) => ({ ...r, roomList: { ...state, checkedAt: new Date(clock()).toISOString() } }))
  const roomPorts = (bound: RoomAddPorts['control']): RoomAddPorts => ({
    clock,
    access,
    connections,
    vdcSign,
    signingKeyIdOf,
    intents: roomIntents,
    control: bound,
    communitySetting,
    personaContextOf,
    vtaDid,
    recordMembersOf,
    // R5a: the agent entry's room list, written before each offer, only with the room reads switch on; R5: the offer
    // notice before the offer.
    ...(isRoomReadsEnabled() ? { writeRoomList: true, remember: rememberRoomList } : {}),
    ...(isRoomReadsEnabled()
      ? {
          offerNotice: async (record: AgentConnection, row: AgentRoom) => {
            const ports = roomReadPorts()
            return ports ? writeOfferNotice(ports, record, row) : undefined
          },
        }
      : {}),
  })
  // Room reads R5 (`rooms/roomReadSwitch.ts`): only with its switch on, a bound chat, and a rooms service that writes
  // records. `words` and `owner` come from the screen (the owner's language); the end pass uses the words stored at on.
  const roomReadPorts = (words?: RoomReadPorts['noticeText'], owner?: string): RoomReadPorts | undefined => {
    const reader = isRoomReadsEnabled() ? roomRecords?.() : undefined
    const bound = control
    if (!bound || !reader?.recordFeaturesIn || !reader.sendRecord || !reader.readNote) return undefined
    const { recordFeaturesIn, sendRecord, readNote } = reader
    return {
      clock,
      connections,
      control: bound,
      features: (roomId) => recordFeaturesIn.call(reader, roomId),
      writeNotice: (roomId, write) => sendRecord.call(reader, roomId, write),
      readBack: async (roomId, key) => {
        const note = await readNote.call(reader, roomId, key)
        return { ...(note.createdAt ? { createdAt: note.createdAt } : {}), version: note.version }
      },
      newGrantId: () => uuidV4(randomBytes(16)),
      noticeText: words ?? ((w) => (w.state === 'off' ? `${w.owner}'s agent no longer reads messages here.` : '')),
      offerNoticeText: ({ owner: name, agent: agentName }) =>
        i18n.t('ConnectedAgents.RoomReadOfferNotice', { owner: name, agent: agentName }),
      ownerName: async (row) =>
        owner ?? (await personas()).find((p) => p.did === row.personaDid)?.label ?? row.personaDid,
      // R6: the members who opted out, by the reading rule, from the room's opt-out records.
      ...(reader.agentContextOptOuts
        ? {
            optedOut: async (roomId: string) =>
              optedOutOf((await reader.agentContextOptOuts?.call(reader, roomId)) ?? []),
          }
        : {}),
    }
  }
  // The owner's under-18 answer per room, on this phone only (section 8.3: where the profile does not list
  // `agentReadsAudience`). A "yes" keeps the room mentions only.
  const ROOM_READS_RECORD = 'keyring/room-reads'
  const CLASS_ROOM = 'class-room'
  const reads: RoomAgentsPort['reads'] = () => {
    if (!roomReadPorts()) return undefined
    return {
      turnOn: async ({ noticeText, owner, ...input }) => {
        const ports = roomReadPorts(noticeText, owner)
        return ports ? turnOnRoomReads(ports, input) : { ok: false, code: 'notOffered' }
      },
      turnOff: async ({ noticeText, owner, ...input }) => {
        const ports = roomReadPorts(noticeText, owner)
        return ports ? turnOffRoomReads(ports, input) : { ok: false, code: 'notOn' }
      },
      features: async (roomId) => roomReadPorts()?.features(roomId),
      classRoom: async (roomId) =>
        (await getKeyed<{ answer: 'minors' | 'notMinors' }>(agent, ROOM_READS_RECORD, CLASS_ROOM, roomId))?.answer,
      setClassRoom: async (roomId, answer) => {
        await putKeyed(agent, ROOM_READS_RECORD, CLASS_ROOM, roomId, { answer })
      },
      // R6: the room record's ceiling, only where a room-record source is given.
      ...(roomSettings?.()
        ? {
            roomRecord: async (roomId: string) => roomSettings()?.read(roomId),
            setCeiling: async (roomId: string, ceiling: RoomAgentReadsCeiling) => {
              const settings = roomSettings()
              if (!settings) throw new Error('no room-record source')
              await settings.write(roomId, roomAgentReadsCeilingMembers(ceiling))
            },
          }
        : {}),
      // R6 "Posts it was shown here": what the agent reported it was shown, kept by the chat's control.
      readLog: (agentId, roomId) => new KeyedRoomReadLogStore(agent).list(agentId, roomId),
      // R6: the member's own opt-out toggle, then the room's offers sent again so this phone's agents see it at once.
      optOut: async (roomId, memberDid) => {
        const ports = roomReadPorts()
        return ports ? optOutState(ports, roomId, memberDid) : { show: false }
      },
      setOptOut: async (input) => {
        const ports = roomReadPorts()
        const reader = roomRecords?.()
        if (!ports || !reader?.sendRecord) return { ok: false, code: 'notListed' }
        const sendRecord = reader.sendRecord
        return setOptOut(
          {
            ...ports,
            writeOptOut: (roomId, write) => sendRecord.call(reader, roomId, write),
            resendOffers: (roomId) => resendOffersForOptOut(ports, roomId),
          },
          input
        )
      },
    }
  }
  const rooms: RoomAgentsPort = {
    reads,
    add: (input) =>
      !isAgentRoomsEnabled()
        ? Promise.resolve({ ok: false, code: 'notOffered' })
        : control
          ? addAgentToRoom(roomPorts(control), input)
          : Promise.resolve({ ok: false, code: 'unreachable' }),
    communitySetting,
    personaContextOf,
    // §3.16 layer 2 (backlog 6, DLG-P): the author's `memberProfile` body, read only where the room's profile lists
    // `delegation` (`verifyDelegationRecord` then answers `notListed`, and the record is not read). Nothing is read
    // with the P1 switch off or with no rooms service registered.
    memberDelegation: async (roomId, authorDid) => {
      const reader = isAgentRoomsEnabled() ? roomRecords?.() : undefined
      if (!reader?.recordFeaturesIn || !reader.memberProfileOf) return undefined
      const { listed } = await reader.recordFeaturesIn(roomId)
      if (!listed.includes(DELEGATION_MEMBER)) return { profileBody: {}, roomListsDelegation: false }
      const profileBody = await reader.memberProfileOf(roomId, authorDid)
      return profileBody ? { profileBody, roomListsDelegation: true } : undefined
    },
    // The same for every author in the room, for the member list's Agents section (backlog 6, DLG-L).
    memberDelegations: async (roomId) => {
      const reader = isAgentRoomsEnabled() ? roomRecords?.() : undefined
      if (!reader?.recordFeaturesIn || !reader.memberProfiles) return undefined
      const { listed } = await reader.recordFeaturesIn(roomId)
      if (!listed.includes(DELEGATION_MEMBER)) return { roomListsDelegation: false, profiles: [] }
      return { roomListsDelegation: true, profiles: await reader.memberProfiles(roomId) }
    },
    // As the chat's control checks an acceptance (`chat/control.ts`, `defaultVdcVerifier`).
    verifyVdc: (credential, controller) =>
      verifyDocumentProof(agent, credential, controller, { proofPurpose: 'assertionMethod' }),
    // §3.16 layer 3 (backlog 6, DLG-N): nothing is resolved or fetched with the P1 switch off.
    verifiedName: (did) => (isAgentRoomsEnabled() ? agentNameOf(did) : Promise.resolve(undefined)),
  }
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
  // Step 7.28's "Keep it connected" (fb-4): offered now that `KEEP_CONNECTED_MEASURED` is true (measured at 0.87.2). Its intent
  // is written under `keyring/keep-connected` before the update is sent, and the reconcile settles any it left.
  const keepIntents = new KeepConnectedIntentStore(agent)
  const keepPorts: KeepConnectedPorts = {
    clock,
    vtaDid,
    access,
    task: ownTask,
    vdcSign,
    signingKeyIdOf,
    connections,
    intents: keepIntents,
    // The persistent grant, to the agent through the control bound now (GTZW-ARKP).
    sendVdcGrant: (id) => sendToBoundControl(id),
  }
  const actions: AgentActionsPort = {
    // A change of the agent's memories also goes to the agent, in its settings (`tellMemories`).
    widen: (agentId, memoryId) => afterMemoryChange(agentId, agentActions.widen(agentId, memoryId)),
    narrow: (agentId, memoryId) => afterMemoryChange(agentId, agentActions.narrow(agentId, memoryId)),
    restore: (agentId) => afterMemoryChange(agentId, agentActions.restore(agentId)),
    retryPending: (agentId) => agentActions.retryPending(agentId),
    extend: (agentId) => agentActions.extend(agentId),
    remove: (agentId) => agentActions.remove(agentId),
    // The one path for the act (fb-W1): a screen asks `useKeepConnectedOffered` first, then calls this, and
    // `keepConnected` itself refuses an agent it is not offered for (`notOffered`).
    keepConnected: (agentId) => keepConnected(keepPorts, agentId),
    // fb-P1e: the record first, then the settings through the control's intent.
    setAnswersOthers: (agentId, on) =>
      isAgentRoomsEnabled()
        ? setAnswersOthers(answersPorts(), agentId, on)
        : Promise.resolve({ ok: false, code: 'notOffered' }),
    // Q11: the combined Revoke, over the same deps each half's own Revoke uses (`useRevokeDeps`, `useHcpActions`).
    revokeLinked: (agentId) =>
      revokeLinkedAgent(
        {
          base: revokeDeps,
          ...(hcp ? { hcp: { port: hcp.port, store: hcp.store, clock: hcp.clock, vtaDid: hcp.vtaDid } } : {}),
        },
        agentId
      ),
  }
  // Step 7.10's revoke, for the routed container's own `revokeAgentConnection(deps, id)` (`useRevokeDeps`): the same
  // store and VTA calls the reconcile uses, so a revoke left `revoking` is the one the reconcile runs again. `tellAgent`
  // stays absent until the chat's control messages (fb-C3) give one.
  const revokeDeps: RevokeDeps<AgentConnection> = { store: connections, vta: revokeVta, now: clock, vtaDid }
  // Step 7.23's give (K23-c). Its intents and local records are keyed records; the act drift it reports is logged
  // only, and left to the details' drift (`entryContexts`, from the next reconcile's reads).
  const giveIntents = new KeyedGiveIntentStore(agent)
  const givenStore = new KeyedGivenStore(agent)
  const givePorts: GivePorts = {
    clock,
    vtaDid,
    randomBytes,
    connections,
    access,
    ...give,
    intents: giveIntents,
    given: givenStore,
    onActDrift: (agentId) =>
      agent.config?.logger?.warn(
        `[connected-agents] the entry's act read after a give differs for ${agentLabel(agentId)}`
      ),
  }
  // K23-e's reads, for the hooks: the cards the phone filed in this VTA's vault (its own records, for this VTA's
  // personas), one vault credential, the local records and one memory item. The VTA calls send nothing with the switch
  // off.
  const communityStore = new GenericRecordsCommunityStore(agent)
  const credentials: CredentialsPort = {
    give: (input: GiveInput): Promise<GiveOutcome> =>
      isAgentRoomsEnabled()
        ? giveCredential(givePorts, input)
        : Promise.resolve({ result: 'refused', code: 'notActive' }),
    pendingGives: async () => (isAgentRoomsEnabled() ? pendingGives(giveIntents) : []),
    vaultCards: async () => {
      if (!isAgentRoomsEnabled()) return []
      const holders = (await personas()).filter((p) => p.vtaDid === undefined || p.vtaDid === vtaDid).map((p) => p.did)
      return vaultCardsOf(communityStore, holders)
    },
    vaultCredential: async (id) =>
      // version-pinned: vault/credentials/get/0.2, as vta 0.87.2 serves it
      isAgentRoomsEnabled() ? ownTask(VAULT_CREDENTIALS_GET_02, { id }) : undefined,
    given: async () => (isAgentRoomsEnabled() ? givenStore.list() : []),
    memoryItem: async (item) => (isAgentRoomsEnabled() ? give.memory.get(item) : undefined),
  }
  // Step 7.23's reconcile (K23-d): the given credentials' vault status, ruling 4's marker, ruling 6's changed item,
  // and ruling 5's chat line through the bound control (none bound: the lines wait for the next reconcile).
  const removalIntents = new KeyedRemovalIntentStore(agent)
  const credentialReconcilePorts = (bound: BoundControl | undefined): ReconcileGivenPorts => {
    const send = bound?.sendCredentialRemoved?.bind(bound)
    return {
      clock,
      connections,
      given: givenStore,
      descriptors: give.descriptors,
      memory: give.memory,
      memoryName: async (memoryId) => {
        const name = (await memory.listContexts()).find((c) => c.id === memoryId)?.name
        return typeof name === 'string' ? name : undefined
      },
      intents: removalIntents,
      ...(send ? { tell: send } : {}),
    }
  }
  // The entries as the last reconcile read them, by record id: the details' drift reads these, never a fresh listing.
  let lastReads: ReadonlyMap<string, EntryRead> = new Map()
  /**
   * One reconcile step, bounded. It is given a guard for the ports it uses (`reconcileGuard`): when it runs out of time
   * or the run is abandoned, the guard shuts those ports, so the call it was waiting for cannot write anything when it
   * finally answers. A step that throws or runs out of time is only logged: each step stands alone, and the reconcile
   * is asked again at the next opening.
   */
  const step = async (scope: RunScope, label: string, run: (guard: Guard) => Promise<unknown>): Promise<void> => {
    if (scope.abandoned) return
    let stepAbandoned = false
    const guard = guardFor(() => stepAbandoned || scope.abandoned)
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), stepMs)
    })
    try {
      const outcome = await Promise.race([run(guard).then(() => 'done' as const), timeout])
      if (outcome === 'timeout') {
        stepAbandoned = true
        releaseWarn(
          `${RECONCILE_LOG_PREFIX} step ${label} gave no answer in ${stepMs} ms and was left for the next run`
        )
      }
    } catch {
      // Each step stands alone: one failing (the VTA not answering, a record that cannot be written) does not stop
      // the next, and the reconcile is asked again at the next opening.
    } finally {
      if (timer) clearTimeout(timer)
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
  let lastContextSweepAt: number | undefined
  const reconcileOnce = async (scope: RunScope) => {
    await step(scope, 'pairing', async (g) => {
      const { endsNotWritten } = await (await driverFor(() => undefined, g)).reconcilePairing()
      // Said where a release build keeps it: a pairing was given up and that could not be written this time. The
      // next reconcile asks again; until then its row shows "Not finished" with Remove not offered.
      if (endsNotWritten > 0) releaseWarn(`${PAIRING_LOG_PREFIX} ${endsNotWritten} pairing end(s) not written`)
    })
    await step(scope, 'revoke', (g) => reconcileAgents(g(revokeDeps)))
    // The room adds a crash cut short (fb-P1c's repair, `settleRoomAdds`), right after `reconcileAgents`. Only with the
    // chat's control bound: it sends the offer, so without it the intents wait for the next reconcile.
    // P1's steps run only with `isAgentRoomsEnabled()` (final review): nothing P1 is done with the switch off.
    const bound = control
    if (bound && isAgentRoomsEnabled()) await step(scope, 'roomAdds', (g) => settleRoomAdds(g(roomPorts(bound))))
    // R5a's start-up pass (room reads proposal 2026-12-07-bam.md section 4.2): each active agent's room list on its
    // entry from the rooms already offered, the backfill for agents paired before it and the retry for a withdrawal's
    // list. Only with the room reads switch on (off in every build): with it off nothing is read or written.
    if (isRoomReadsEnabled())
      await step(scope, 'roomLists', (g) =>
        syncRoomLists(g({ clock, access, vtaDid, connections, remember: rememberRoomList }))
      )
    // Room reads R5: grants past their end time are turned off and `off` notices left due are written. Only with the
    // room reads switch on and a rooms service that writes records.
    const endPorts = roomReadPorts()
    if (endPorts) await step(scope, 'roomReadEnds', () => endEndedRoomReads(endPorts))
    // R5: the offer notice for each room offered before it, or whose notice was not written or read back at the add.
    if (endPorts) await step(scope, 'offerNotices', () => writeDueOfferNotices(endPorts))
    // Each active agent's settings against what its intent carried (fb-P1e): a change lost before its intent. Before
    // the resend, so a locale change is one send, not the old locale's resend and then the new one.
    if (bound) await step(scope, 'settings', (g) => syncSettings(g(bound), g))
    // The introduction, to every connected agent not heard from since it was first sent. Before the resend below: the
    // agent takes nothing else until it has one.
    if (bound) await step(scope, 'introductions', (g) => introduceAgents(g(bound), undefined, g))
    if (!bound && !saidNoControl) releaseWarn(`${INTRODUCTION_LOG_PREFIX} not tried: no chat control bound`)
    saidNoControl = !bound
    // The control's repair (fb-C3's `resendPending`, its caller named in fb-P1e): every intent the carrier has not
    // taken, settings, room offers, grants and revokes, is sent again. Not P1's alone, so not behind its switch.
    if (bound) await step(scope, 'resend', (g) => g(bound).resendPending())
    // Only with the HCP ports, which the root builds only with `isHcpEnabled()`: no HCP port, no HCP step.
    if (hcp) {
      await step(scope, 'hcp', (g) =>
        reconcileHcpApprovals(g({ store: hcp.store, source: hcp.source, port: hcp.port, clock: hcp.clock, vtaDid }))
      )
      // Rows for the live grants this phone has no record of, from the VTA's own grant list, after the approvals in
      // flight are settled. At most once per HCP_LISTED_EVERY_MS, as the context sweep below, unless a pull to refresh
      // asked (`askListedGrantsNow`). A VTA that does not list the task (0.90.0 to 0.92.0) is silent; any other failure
      // is said once per build, with no ids.
      const management = hcp.management
      const listedAt = clock()
      if (
        management &&
        (listedAskedNow || lastListedAt === undefined || listedAt - lastListedAt >= HCP_LISTED_EVERY_MS)
      ) {
        await step(scope, 'hcpListed', async (g) => {
          // Counted once the step starts, as the sweep is: a VTA that fails is not asked again at once.
          lastListedAt = listedAt
          listedAskedNow = false
          const outcome = await adoptListedHcpGrants(
            g({ management, store: hcp.store, clock: hcp.clock, vtaDid, language: () => i18n.language ?? 'en' })
          )
          if (!outcome.ok && outcome.kind !== 'unsupported' && !saidListedNotRead) {
            saidListedNotRead = true
            releaseWarn(`${RECONCILE_LOG_PREFIX} the VTA's grant list was not read`)
          }
        })
      }
    }
    // The actions for these two steps are built on the step's guarded ports, so what they write after a late answer is
    // refused like any other.
    await step(scope, 'sweepNotFinished', (g) => new AgentActions(g(actionPorts)).sweepNotFinished())
    // A take-back of `memory-write` that landed only in part (D61): the agent has no memory left and still writes. And
    // the agent's own context, once its last memory is gone and the take-back shows (`clearOwnContext`).
    await step(scope, 'takeBacks', (g) => new AgentActions(g(actionPorts)).finishTakeBacks())
    // The leftover agent contexts (#1143's repair): after the leftover pairings, never on a partial listing, and only
    // past a grace longer than any pairing, so a pairing in flight is never swept. At most once per
    // CONTEXT_SWEEP_EVERY_MS: each sweep lists every context and its entries, which a slow agent answers slowly. When
    // it runs, it lists afresh, since it deletes.
    const sweepAt = clock()
    if (lastContextSweepAt === undefined || sweepAt - lastContextSweepAt >= CONTEXT_SWEEP_EVERY_MS) {
      await step(scope, 'contextSweep', (g) => {
        // Counted only once the sweep starts: a run given up before it counts none. One that starts and then fails or
        // runs out of time still counts, so a struggling agent is not asked again at once.
        lastContextSweepAt = sweepAt
        return sweepAgentContexts(g(contextSweepPorts))
      })
    }
    await step(scope, 'keepConnected', (g) =>
      settleKeepConnected(g({ access, connections, intents: keepIntents, vtaDid }))
    )
    // A store that cannot be read leaves no reads: no drift is shown from an older reconcile, and nothing is due.
    let records: AgentConnection[] = []
    // An abandoned run goes no further: this and the hand-over below are shared, and a newer run may own them now.
    if (scope.abandoned) return
    lastReads = new Map()
    await step(scope, 'entryReads', async (g) => {
      const listed = await g(connections).list()
      const reads = await readAgentEntries(g(access), listed, vtaDid)
      // Only a step still waited for hands over what it read.
      if (!g.live()) return
      records = listed
      lastReads = reads
    })
    // Step 7.23's reconcile of the given credentials (K23-d), after the entries are read, P1's switch on only. Its
    // lines go through the control bound now; one it hands over is resent by the next run's `resendPending`.
    if (isAgentRoomsEnabled()) {
      await step(scope, 'givenCredentials', (g) => reconcileGivenCredentials(g(credentialReconcilePorts(control))))
    }
    await step(scope, 'reissue', async (g) => {
      const { reissued } = await reissueDueGrants(
        g({ clock, vdcSign, signingKeyIdOf, connections }),
        records,
        lastReads
      )
      // A re-issued grant is sent to its agent (control.ts: "after each re-issue"), so fb-P1c's `vdc` repair ends with
      // the agent holding the grant that names room-present. Without the chat's control it waits in the record, and
      // the next connect's send carries it.
      const sender = control
      if (sender)
        for (const id of reissued) {
          // The same check as every grant send: a re-issued grant waits in the record until the introduction is answered.
          const record = await g(connections).get(id)
          if (!record || !introductionAnswered(record, clock()) || firstSending.has(id)) continue
          await g(sender)
            .sendVdcGrant(id)
            .catch(() => undefined)
        }
      // A stored grant whose digest is not the one its intent carries (or with no intent at all) was never handed to
      // the carrier: an act's send started with no control bound, or a stop between the store and the intent (Brendan's
      // side, IN-1230). Sent now, to an active agent that has taken its introduction and has no first-sends run going.
      if (sender && typeof sender.intentFor === 'function')
        for (const record of await g(connections).list()) {
          if (reissued.includes(record.id) || record.state !== 'active' || !record.vdcGrant) continue
          if (!introductionAnswered(record, clock()) || firstSending.has(record.id)) continue
          const intent = await g(sender)
            .intentFor(record.id, ENVELOPE_TYPE.vdcGrant)
            .catch(() => undefined)
          if (intent?.grantDigest === taskDigestMultibase(record.vdcGrant)) continue
          await g(sender)
            .sendVdcGrant(record.id)
            .catch(() => undefined)
        }
    })
  }
  // The run, bounded as a whole: past `runMs` it is abandoned and its promise settles, so `reconciling` clears.
  const boundedReconcile = (): Promise<void> => {
    const scope: RunScope = { abandoned: false }
    return new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        scope.abandoned = true
        releaseWarn(`${RECONCILE_LOG_PREFIX} run gave no end in ${runMs} ms and was left for the next run`)
        resolve()
      }, runMs)
      reconcileOnce(scope)
        .catch(() => undefined)
        .finally(() => {
          clearTimeout(timer)
          resolve()
        })
    })
  }
  // One reconcile at a time: one asked while another runs joins it, so the root's opening reconcile and a list's own
  // never run the same repairs side by side (`reconcileHcpApprovals` sends each revoke once per run).
  let reconciling: Promise<void> | undefined
  return {
    clock,
    vtaDid,
    listConnections: async () => {
      try {
        return await connections.list()
      } catch (error) {
        // Said where a release build keeps it: a list that came up blank left no line in the device log. The class and
        // code only; the record, the store's contents and anything it carried stay out.
        releaseWarn(`${RECONCILE_LOG_PREFIX} listConnections failed: ${errorLine(error)}`)
        throw error
      }
    },
    memoryNames: async () =>
      Object.fromEntries(
        (await memory.listContexts()).filter((c) => typeof c.name === 'string').map((c) => [c.id, c.name as string])
      ),
    pickerMemories: () => pickerMemories(memory),
    // Each D68 agent's own memory is listed with the rest: the own contexts the records name as memories. The records
    // unread, the rest is still listed.
    listedMemories: async () => {
      const own = await connections.list().then(
        (records) => new Set(records.flatMap((r) => r.memoryContexts.filter(isOwnMemory))),
        () => new Set<string>()
      )
      return listedMemories(memory, own)
    },
    createMemory: (name) => createMemory(memory, name, randomBytes, (error) => consentPendingOf(error) !== undefined),
    countMemory: (contextId) => countMemory(memory, contextId),
    listMemoryItems: (contextId) => listMemoryItems(memory, contextId),
    newMemoryNoteKey: () => newNoteKey(randomBytes),
    saveMemoryItem: (item) => saveMemoryItem(memoryWrites, item),
    deleteMemoryItem: (item) => deleteMemoryItem(memoryWrites, item),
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
    // re-issued as one; each active or expired agent's entry is read once, kept for drift; with the P1 switch on, each
    // given credential's vault status is reconciled with its memory item and the agent told (§3.15, 7.23 K23-d); and
    // grants with 48 hours or less left are re-issued from those reads (§3.4).
    askListedGrantsNow: () => {
      listedAskedNow = true
    },
    reconcile: () => {
      if (!reconciling) {
        // Cleared by this run's own end only: an abandoned run ending late must not clear a newer one.
        const mine: Promise<void> = boundedReconcile().finally(() => {
          if (reconciling === mine) reconciling = undefined
        })
        reconciling = mine
      }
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
    credentials,
    driver: async (onState) => {
      // Once a pairing is confirmed and recorded, its agent is introduced at once, so the chat can start without
      // waiting for the next reconcile. With no control bound yet, the bind or the next reconcile does it.
      const driver = await driverFor((state) => {
        onState?.(state)
        if (state.phase !== 'confirmed') return
        const agentId = state.agent.agentDid
        void driver
          .settled()
          .then(() =>
            control
              ? introduceAgents(control, agentId)
              : releaseWarn(`${INTRODUCTION_LOG_PREFIX} to ${agentLabel(agentId)}: notTried/noControl`)
          )
          .catch(() => undefined)
      })
      return driver
    },
    rooms,
    bindControl: (next) => {
      control = next
      // In sequence (review of #1469, IN-1228): an agent connected before any control was bound is introduced, and
      // sent its first grant and settings, before the settings sync, so the two never both send one agent's settings.
      void (async () => {
        // An agent connected before any control was bound has not been introduced yet: it is now.
        await introduceAgents(next).catch(() => undefined)
        // What was stored or changed before any control was bound goes now (fb-P1e).
        await syncSettings(next).catch(() => undefined)
      })()
      // An agent heard from has taken its introduction: found now, not at the next reconcile, so what waits for it goes.
      const stopHearing = next.onReceipt?.((receipt) => {
        if (control === next && HEARD.has(receipt.result) && 'agentId' in receipt) void heardFrom(next, receipt.agentId)
      })
      return () => {
        stopHearing?.()
        if (control === next) control = undefined
      }
    },
    // fb-P1e: stored, and not yet taken by the carrier (an intent neither sent nor refused, or no control yet).
    settingsPending: async (agentId) => {
      if (untold.has(agentId)) return true
      const intent = await control?.intentFor(agentId, ENVELOPE_TYPE.settings)
      return intent !== undefined && !intent.sentAt && !intent.refusedAt
    },
    // fb-P1e: an app-language change sends the settings again, with the same `answersOthers`, to the active agents
    // whose last settings named another locale (`syncSettings`). Without a control yet, the bind does it.
    setSettingsLocale: async (next) => {
      locale = next
      const bound = control
      if (bound) await syncSettings(bound)
    },
  }

  /**
   * The settings each active agent should hold, against what its intent last carried (fb-P1e's repair, from the review):
   * sent when `answersOthers` or the locale differs, or when there is no intent and the setting is On (an agent never
   * told reads Off, the plugin's default). So a change the app stored and then lost before its intent (a crash, or
   * no control yet) still reaches the agent. **Its callers:** `bindControl`, `setSettingsLocale` and the reconcile.
   */
  async function syncSettings(bound: BoundControl, g: Guard = unguarded): Promise<void> {
    // P1's: nothing is sent with the switch off (final review).
    if (!isAgentRoomsEnabled()) return
    for (const record of await g(connections).list()) {
      // An agent no longer active is never told, so it is not waiting either.
      untold.delete(record.id)
      if (record.state !== 'active') continue
      const intent = await bound.intentFor(record.id, ENVELOPE_TYPE.settings)
      // The handle too (Brendan's side, 01:54Z): a changed handle goes out, as a changed setting or locale does.
      const needed = intent
        ? intent.payload.answersOthers !== record.answersOthers ||
          intent.payload.locale !== locale ||
          intent.payload.handle !== record.handle ||
          // The memories too: a Change memories whose own send was lost goes at the next reconcile.
          !sameList(intent.payload.memories, settingsMemories(record))
        : record.answersOthers
      if (needed) await bound.sendSettings(record.id, { locale }).catch(() => undefined)
    }
  }

  /** An accepted document of `id`: the introduction's answer is looked for, unless it is known already. */
  async function heardFrom(bound: BoundControl, id: string): Promise<void> {
    try {
      const record = await connections.get(id)
      const kept = record?.introduction as { answeredAt?: unknown } | undefined
      if (!kept || typeof kept.answeredAt === 'string') return
      // Under a reconcile step's own time limit: what it waits for writes nothing once it is over.
      await step({ abandoned: false }, 'heard', (g) => introduceAgents(g(bound), id, g))
    } catch {
      // The next reconcile looks for it.
    }
  }

  /**
   * The introduction to each connected agent (or to `only`), if it is due (`chat/introduce.ts`). What it needs of the
   * VTA is asked only when one is due: the entry's granter, read from the entry as the VTA lists it now (on the
   * fallback path, the administrator that created it), and the mediator the chat runs through. No document and no
   * type is passed: the sender builds the one document it signs, from the record.
   */
  async function introduceAgents(bound: BoundControl, only?: string, g: Guard = unguarded): Promise<void> {
    if (!bound.sendIntroduction) return
    for (const record of await g(connections).list()) {
      if (only !== undefined && record.id !== only) continue
      // Every record, not only the connected ones: for one no longer connected the sender signs and sends nothing,
      // asks nothing below, and drops the document it kept.
      const result = await bound
        .sendIntroduction(record.id, {
          // The DID this phone administers the VTA with, and signs its grants as: the only signer of an introduction.
          administratorDid: session.getState().managerDid,
          granterDid: async () => {
            const found = await g(access).findAgentEntries({
              ...(record.deviceId ? { deviceId: record.deviceId } : {}),
              subject: record.agentDid,
            })
            // Only from a listing read to its end, and only when it shows one entry: never a guess between two.
            if (!found.complete || found.matches.length !== 1) return undefined
            return granterOf(found.matches[0].entry)
          },
          mediatorDid: () => ownerMediatorOf(g(agent))(record),
        })
        .catch(() => undefined)
      // The agent took its introduction: now it takes the rest, its first grant and its first settings, once each.
      if (result?.result === 'answered') await firstSends(bound, record.id, g).catch(() => undefined)
    }
  }

  /**
   * An agent that has taken its introduction is sent its stored grant and its settings, once each (Brendan's side's
   * OK, Notes 01:54Z). Before the introduction the agent drops anything else (`NotIntroduced`), and a new agent was
   * sent neither: nothing sent the grant after a pairing, and settings went only on a change from On, so it kept
   * whatever its last pairing left. Each is marked on the record only once the carrier took it (`firstSent`), so a
   * repeat answer sends nothing more and a restart sends only what did not go. The reconcile's order, and its
   * re-issue of a grant that is due, are as they were.
   *
   * Review of #1469 (IN-1228):
   * - One run per agent at a time. `introduceAgents` is called by the reconcile, by `bindControl` and by the driver's
   *   confirmed callback, which are not joined, so two answers close together would each read no mark and both send.
   *   A run for an agent already running returns at once.
   * - Each send has its own catch: a grant that throws does not keep the settings from going, and is tried again at
   *   the next answer, unmarked.
   * - The mark is written after the carrier took the send, never before: a stop between the two sends it again at the
   *   next start (a duplicate the agent can take), and never loses it.
   * - No other writer erases the mark: every other write of a connection record reads, changes and writes it under
   *   the record's lock, keeping the fields it does not change, and the driver's whole-record writes replace only a
   *   `pairing` or `notFinished` row, which is a new pairing that is sent its first grant and settings again.
   */
  async function firstSends(bound: BoundControl, id: string, g: Guard = unguarded): Promise<void> {
    if (firstSending.has(id)) return
    firstSending.add(id)
    try {
      await firstSendsOnce(bound, id, g)
    } finally {
      firstSending.delete(id)
    }
  }

  async function firstSendsOnce(bound: BoundControl, id: string, g: Guard): Promise<void> {
    const record = await g(connections).get(id)
    if (!record || record.state !== 'active') return
    const done = record.firstSent ?? {}
    const mark = (key: 'grantAt' | 'settingsAt') =>
      g(connections).update(id, (r) => ({
        ...r,
        firstSent: { ...(r.firstSent ?? {}), [key]: new Date(clock()).toISOString() },
      }))
    if (!done.grantAt && record.vdcGrant && typeof bound.sendVdcGrant === 'function') {
      try {
        const sent = await bound.sendVdcGrant(id)
        if (sent.result === 'sent') await mark('grantAt')
      } catch {
        // Not marked: tried again at the next answer.
      }
    }
    // Settings are P1's, as in the sync: nothing is sent with the rooms switch off, and nothing marked, so they go at
    // the first answer once it is on. An agent with its own memory gets them either way: they name its default memory.
    const ownsMemory = record.memoryContexts.some(isOwnMemory)
    if (!done.settingsAt && (isAgentRoomsEnabled() || ownsMemory) && typeof bound.sendSettings === 'function') {
      // The answersOthers, the locale and the handle the record and the app hold now, whatever they are.
      try {
        const sent = await bound.sendSettings(id, { locale })
        if (sent.result === 'sent') {
          untold.delete(id)
          await mark('settingsAt')
        }
      } catch {
        // Not marked: tried again at the next answer.
      }
    }
  }

  function driverFor(onState: Parameters<typeof AgentConnectDriver.create>[1], g: Guard = unguarded) {
    return AgentConnectDriver.create(
      g({
        clock,
        vtaDid,
        access,
        vdcSign,
        signingKeyIdOf,
        verify: (answer, did) => verifyDocumentProof(agent, answer, did, { proofPurpose: 'assertionMethod' }),
        administrator: administratorSigner(agent, session),
        connections,
        lockoutStore: new KeyedLockoutStore(agent),
        spent: new KeyedSpentRequestStore(agent, clock),
        // A connect with no memory gets its own empty context (§3.3), made as a memory is (step 5).
        // Named "<name>'s memory" in the app's language: it is the agent's own memory, listed and shown as one.
        createAgentContext: (name) =>
          createAgentContext(
            memory,
            ownMemoryName(name, (key, options) => i18n.t(key, options)),
            randomBytes,
            (error) => consentPendingOf(error) !== undefined
          ),
        // A refused grant leaves that context named by nothing: removed at once, by the sweep's own delete and under
        // the sweep's own rule, that a context holding anything is a memory and is kept. Without `force`, so the VTA
        // refuses one an entry names. What is not removed here is the sweep's (#1143).
        removeAgentContext: async (id) => {
          await removeRefusedAgentContext(contextSweepPorts, id)
        },
        // An entry that came back differing from the grant is removed at once, by the actions' own Remove.
        removeLeftover: (id) => agentActions.remove(id),
        // The pairings a screen is driving: the reconcile takes up only the others.
        live: livePairings,
        pairings,
      }),
      onState
    )
  }
}
