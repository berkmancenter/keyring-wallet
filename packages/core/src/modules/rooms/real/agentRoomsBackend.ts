/**
 * The rooms backend on the app's existing legs: the person's own agent through `vtaAgent`, and each
 * community through `vtiAgent`, connected as the persona the phone joined it with. Nothing new is
 * opened: these are the clients joining and leaving a community already use.
 */
import { TypedArrayEncoder, utils, type Agent } from '@credo-ts/core'
import RNFS from 'react-native-fs'

import { listKeyed, putKeyed } from '../../trust-tasks/module/keyedRecords'
import { vtaAgent } from '../../trust-tasks/module/vtaAgent'
import { GenericRecordsCommunityStore } from '../../trust-tasks/module/VtiCommunityStore'
import { GenericRecordsIdentityStore } from '../../trust-tasks/module/VtiIdentityStore'
import {
  canConnectAs,
  personaForCommunity,
  VtiKeysNotHeld,
  VtiNoIdentity,
} from '../../trust-tasks/module/sharedIdentity'
import { leaveCommunity } from '../../trust-tasks/module/vtiJoin'
import { GenericRecordsVettingStore } from '../../trust-tasks/module/vtiVetting'
import { isSessionsPerIdentityOn } from '../../trust-tasks/module/sessionsPerIdentitySwitch'
import type { VtiPersona } from '../../trust-tasks/module/VtiIdentityStore'
import { vtiAgent, VtiNoOwnSession } from '../../trust-tasks/module/vtiAgent'
import { GenericRecordsTspPeerRevisionStore } from '../../trust-tasks/module/vtiTsp'

import { isRoomLiveDeliveryOn } from '../liveDeliverySwitch'
import { isRoomRecordSendingOn } from '../recordSendingSwitch'
import { afterLeavingCommunity } from '../roomsLeave'
import { bindMessageCache, standingMemberships } from '../messageCache'
import { cardStandingOf } from '../../trust-tasks/module/vtiCardStanding'

import type { RoomsBackend, RoomsCommunity, RoomsUploadBackend } from './agentRoomsService'
import { storedConsentHolds } from './consentHolds'
import { createRoomDoors } from './files/door'
import { senderResolver } from './files/senderDocuments'
import { createOpenedCopy, releaseOpenedCopy } from './files/openedCopy'

/** A rooms listing (`vtc/rooms/memberships/list`, `vtc/rooms/offers/list`, any version): what the rooms screens poll. */
export const isRoomsListing = (type: string): boolean => /\/vtc\/rooms\/[a-z-]+\/list\/[\d.]+$/.test(type)

/**
 * vtiAgent's `VtiSessionHeld`, read by its name as the persona inbox reads it; the literal must match the one its
 * constructor sets (pinned in sharedSessionHolds.test.ts).
 */
const isSessionKept = (e: unknown): boolean => e instanceof Error && e.name === 'VtiSessionHeld'

/** This phone's own rooms records: today only the offers the person hid, which no community is told of. */
const RECORD_TYPE = 'keyring/rooms'

/** An upload's legs off the session: the picked file on disk, and the room host's HTTPS Trust Task door. */
function createUploadBackend(agent: Agent): RoomsUploadBackend {
  return {
    // All at once: `RNFS.read` takes a position, but on iOS its NSInteger arguments cannot cross the bridge in this
    // React Native ("Objective C type NSInteger is unsupported"). A file is within `FILE_BYTES`, and sealed in memory.
    readFile: async (uri) =>
      TypedArrayEncoder.fromBase64(await RNFS.readFile(decodeURIComponent(uri.replace(/^file:\/\//, '')), 'base64')),
    ...createRoomDoors(agent),
  }
}

export function createAgentRoomsBackend(agent: Agent, options: { mediatorDid?: string } = {}): RoomsBackend {
  const identityStore = new GenericRecordsIdentityStore(agent)
  const communityStore = new GenericRecordsCommunityStore(agent)
  // The session to a community is the persona the phone joined it with, held while the task runs. A listing is a poll:
  // it never takes the session from a step holding it as another identity (VtiSessionHeld, nothing disconnected), and
  // one persona's listings run together, so a phone in two communities switches once per persona, not once per task
  // (two communities' polls flipped it every 4 s and stopped each other's asks, 10-31). An accept is the person's own
  // act, and holds the session as an ordinary caller does.
  const asPersona = async <T>(
    communityDid: string,
    poll: boolean,
    fn: () => Promise<T>,
    own?: (persona: VtiPersona) => Promise<T>
  ): Promise<T> => {
    // The identity kept for this community, or the one its membership names when it was kept only for another
    // community (sharedIdentity, IN-517). None: a named refusal the screens word, not a community that didn't answer.
    const persona = await personaForCommunity(identityStore, communityStore, communityDid)
    if (!persona) {
      // The kind only: which community is not logged (log privacy rule).
      agent.config?.logger?.warn?.('[Rooms] no identity for the community: nothing asked (noIdentity)')
      throw new VtiNoIdentity('rooms: this phone holds no identity for that community')
    }
    // Its keys not on the phone yet (an identity brought back, or kept for a second community while the first held
    // its copies in the wallet's store): the session could not open, and would say only that it failed. The agent's
    // session-open sweep borrows them (sharedIdentity).
    if (!canConnectAs(persona)) {
      agent.config?.logger?.warn?.("[Rooms] the identity's keys are not on the phone yet: nothing asked (keysNotHeld)")
      throw new VtiKeysNotHeld("rooms: this identity's keys are not on this phone yet")
    }
    // Sessions phase B: the identity's own session, where it is open, so no sign-in or hold of the shared session is
    // needed and one community's ask no longer waits on another's (rooms-slow §8b). Only a session that turned out not
    // to be open falls back, and that is said before anything is sent: a write never goes out twice.
    // A listing also waits, bounded, for that session while it is opening (the seconds after launch): signing the
    // shared session in as the same identity then put two sockets on one DID and lost the answer (QG4P-MQCT, 11-17).
    // Never an accept or a write: those go at once, as before.
    if (
      own &&
      isSessionsPerIdentityOn() &&
      (vtiAgent.ownSessionOpen(persona.did) || (poll && (await vtiAgent.ownSessionOnceOpen(persona.did))))
    ) {
      try {
        return await own(persona)
      } catch (error) {
        if (!(error instanceof VtiNoOwnSession)) throw error
      }
    }
    return vtiAgent.holding(agent, options.mediatorDid, persona, fn, {
      peerRevisionStore: new GenericRecordsTspPeerRevisionStore(agent),
      reason: poll ? 'rooms listing' : 'rooms',
      background: poll,
    })
  }
  const client = async () => {
    const c = await vtaAgent.roomsClient(agent)
    if (!c) throw new Error('rooms: no agent is linked to this phone')
    return c
  }

  // The rooms' kept posts answer to this agent, and are swept as it starts: a copy whose membership no longer stands (a
  // removal or an identity let go with the app closed) is emptied before any room can show it (rooms/messageCache).
  void bindMessageCache(
    agent,
    async () => {
      const out: { communityDid: string; personaDid: string }[] = []
      for (const membership of await communityStore.listMemberships()) {
        if (membership.removal) continue
        // A card the community revoked, as its status list was last read, stands no more, notice or not (b0's finding).
        if (cardStandingOf(membership.vmc).state === 'revoked') continue
        const persona = await personaForCommunity(identityStore, communityStore, membership.communityDid)
        if (persona?.did === membership.personaDid)
          out.push({ communityDid: membership.communityDid, personaDid: membership.personaDid })
      }
      // An agent that no longer accepts this phone leaves no membership standing here.
      return standingMemberships(vtaAgent.getState().link.kind, out)
    },
    (line) => agent.config?.logger?.warn?.(line)
  )

  return {
    runsOn: agent,
    agentLinked: () => vtaAgent.agentAddress() !== undefined,
    // A rooms task this agent held for consent is not sent to it again for a day (consentHolds.ts): by the agent linked
    // at each ask, so another agent linked later starts clear.
    consentHolds: storedConsentHolds(() => vtaAgent.agentAddress()),
    // A watched room's change, pushed by the linked agent on this phone's own channel: no identity switch to hear it.
    onRoomSignal: (listener) => vtaAgent.onRoomSignal(listener),
    // The session to the agent renewed: a watch asked on the old socket may never be answered.
    onAgentSessionRenewed: (listener) => vtaAgent.onSessionRenewed(listener),
    // A read marker moved on another of the person's devices, pushed the same way.
    onRoomReadMarkerMoved: (listener) => vtaAgent.onRoomReadMarkerMoved(listener),
    // The agent's last answer, asked again behind the session's first work (agentLastKnownSwitch.ts); the stamp
    // moves when asking again found a different one.
    agentServedTypes: () => vtaAgent.servedTypes(agent),
    agentServedStamp: () => vtaAgent.servedTypesStamp(),
    agentTask: async (type, payload, options) => {
      try {
        return await (
          await client()
        ).task(
          type,
          payload,
          options?.timeoutMs,
          undefined,
          undefined,
          options?.waitForConsent === undefined && !options?.inView && !options?.personStarted
            ? undefined
            : {
                ...(options?.waitForConsent === undefined ? {} : { waitForConsent: options.waitForConsent }),
                // The open room's read (vtaReadLane VTA_ROOM_IN_VIEW_FIRST), or a step of an action the person started
                // (VTA_PERSON_ACTION_FIRST): either may go ahead of the queue.
                ...(options?.inView || options?.personStarted
                  ? {
                      priority: {
                        first: false,
                        ...(options.inView ? { inView: true } : {}),
                        ...(options.personStarted ? { person: true } : {}),
                      },
                    }
                  : {}),
              }
        )
      } catch (error) {
        // Refused as a task the agent does not serve: what was kept of its answer is asked for again now.
        vtaAgent.servedRefused(agent, error)
        throw error
      }
    },

    // The communities this phone holds a membership in under the agent it acts with now, as the
    // persona that holds it. A membership the community has ended (its removal notice) is left out.
    communities: async () => {
      const out: RoomsCommunity[] = []
      for (const membership of await communityStore.listMemberships()) {
        if (membership.removal) continue
        const persona = await personaForCommunity(identityStore, communityStore, membership.communityDid)
        if (persona?.did === membership.personaDid)
          out.push({ did: membership.communityDid, personaDid: membership.personaDid })
      }
      return out
    },

    communityTask: (communityDid, type, payload) =>
      asPersona(
        communityDid,
        isRoomsListing(type),
        () => vtiAgent.communityTask(communityDid, type, payload),
        (persona) => vtiAgent.communityTaskAs(persona, communityDid, type, payload)
      ),

    sendCompleted: (communityDid, recipientDid, document) =>
      asPersona(
        communityDid,
        false,
        () => vtiAgent.sendCompleted(recipientDid, document),
        (persona) => vtiAgent.sendCompletedAs(persona, recipientDid, document)
      ),

    newId: () => utils.uuid(),

    fileCopies: { create: createOpenedCopy, release: releaseOpenedCopy },

    leaveCommunity: async (communityDid) => {
      await leaveCommunity(
        {
          agent,
          identityStore,
          communityStore,
          vettingStore: new GenericRecordsVettingStore(agent),
          mediatorDid: options.mediatorDid,
        },
        communityDid
      )
      await afterLeavingCommunity(agent, communityDid)
    },
    departedPersonas: async () => {
      const held = new Set((await identityStore.listPersonas()).map((p) => p.did))
      const left = await listKeyed<{ personaDid?: unknown }>(agent, 'keyring/vti-community', 'departure')
      // An identity left one community and still held for another keeps its rooms.
      const forgotten = left.flatMap((d) =>
        typeof d.personaDid === 'string' && !held.has(d.personaDid) ? [d.personaDid] : []
      )
      // A removal keeps the identity, and the rooms listing skips its community (`communities`), so its rooms came
      // back from the agent's keys: "Rooms · 3 rooms" after First VTC removed the member (277.7, 11-03). The keys name
      // the identity, not the community, so an identity still a member of another community keeps all its rooms: never
      // one Keyring makes (one per community, VtaClient `ensurePersona`), possibly one another client made and adopted.
      const memberships = await communityStore.listMemberships()
      const member = new Set(memberships.filter((m) => !m.removal).map((m) => m.personaDid))
      const removed = memberships.filter((m) => m.removal && !member.has(m.personaDid)).map((m) => m.personaDid)
      return [...new Set([...forgotten, ...removed])]
    },

    decodeBase64Url: (value) => TypedArrayEncoder.toUtf8String(TypedArrayEncoder.fromBase64Url(value)),
    encodeBase64Url: (text) => TypedArrayEncoder.toBase64Url(TypedArrayEncoder.fromUtf8String(text)),

    hiddenOffers: async () =>
      (await listKeyed<{ offerId?: unknown }>(agent, RECORD_TYPE, 'hiddenOffer')).flatMap((r) =>
        typeof r.offerId === 'string' ? [r.offerId] : []
      ),
    hideOffer: (offerId) => putKeyed(agent, RECORD_TYPE, 'hiddenOffer', offerId, { offerId }),

    warn: (message) => agent.config.logger.warn(message),

    uploads: createUploadBackend(agent),
    resolveSender: senderResolver(agent),
    // Read on every send, never kept: a release that turns sending off has it off at the next start (recordSendingSwitch).
    get recordSending() {
      return isRoomRecordSendingOn()
    },
    // Read at each arming and each signal, never kept: a release that turns it off has every room polled at the next
    // start (liveDeliverySwitch).
    get liveDelivery() {
      return isRoomLiveDeliveryOn()
    },
    sessionKept: isSessionKept,
    sessionFree: async (communityDid) => {
      const persona = await identityStore.getPersona(communityDid)
      if (persona) await vtiAgent.whenFree(persona.did)
    },
  }
}
