import {
  reducer as bifoldReducer,
  State as BifoldState,
  defaultState,
  mergeReducers,
  PersistentStorage,
  ReducerAction,
} from '@bifold/core'
import Config from 'react-native-config'

export interface IASEnvironment {
  name: string
  iasAgentInviteUrl: string
  iasPortalUrl: string
  appToAppUrl: string
  iasApiBaseUrl: string
}

export type RemoteDebuggingState = {
  enabledAt?: Date
  sessionId?: number
}

export interface Developer {
  environment: IASEnvironment
  remoteDebugging: RemoteDebuggingState
  enableProxy: boolean
  enableAppToAppPersonFlow: boolean
  /** Wallet-to-wallet TSP carriage, to contacts that read it (bifold contactTspCapability.ts). On unless opted out. */
  enableTspCarriage: boolean
  /** Accept DIDComm v2 (the agent's didcommVersions ['v1','v2']). On unless opted out. */
  enableDidCommV2: boolean
  /** The wallet mailbox (bifold walletMailbox.ts), needed to mint v2 invitations. On unless opted out (281.2). */
  enableV2Mailbox: boolean
  /** Mediator pickup over a live WebSocket instead of polling (utils/livePickup.ts). */
  enableLivePickup: boolean
  /** Connecting from a code someone shared (shared-connect, keyring-wallet #853): bifold's setSharedConnectEnabled. */
  enableSharedConnect: boolean
  /**
   * Showing a shared-connect code for someone else to scan ("Show a code", plan WP9): bifold's
   * setSharedConnectInviteEnabled. Only takes effect while enableSharedConnect is on too.
   */
  enableSharedConnectInvite: boolean
  /** D63 pairing, sign-in style with a number check: bifold's setD63PairingEnabled. Off by default. */
  enableD63Pairing: boolean
  /** OpenID offers and presentation requests (OID4VCI, OID4VP): bifold's setOpenIdLinksEnabled. Off by default. */
  enableOpenIdLinks: boolean
  /** Room names: the member sends their own name into a room. bifold's setRoomNameWritingEnabled. Off by default. */
  enableRoomNameWriting: boolean
  /** Room reads for agents: the room reads steps behind bifold's setRoomReadsEnabled. Off by default. */
  enableRoomReads: boolean
  /**
   * Trusted approvers (docs/plans/trusted-approver-plan.md): naming someone to approve sensitive actions on this
   * person's agent, and approving for someone else's. bifold's setTrustedApproversEnabled.
   */
  enableTrustedApprovers: boolean
  /**
   * State-verified approvers (trusted-approver plan, stage 2, S1): an approver's state Guardian card, checked on the
   * phone of the person they approve for. bifold's setStateVerifiedApproversEnabled; holds only with trusted approvers.
   */
  enableStateVerifiedApprovers: boolean
  /**
   * "Trust the test state (K0)": a tester build trusts the K0 test State root, so a K0 test card can verify. bifold's
   * setTrustTestStateEnabled; holds only with trusted approvers and state-verified approvers both on.
   */
  enableTrustTestState: boolean
  /**
   * "State card (demo)": the person holding a state Guardian card sees it in Credentials. bifold's
   * setStateCardEnabled; needs neither approver switch (the card says when it can't be checked yet).
   */
  enableStateCard: boolean
  /** Developer "Demo state host": where a demo state root's did:webs is fetched while testing; '' for none. */
  demoStateHost: string
  /**
   * Developer › Demos: which side of the SEDI demo this phone takes ('' for neither). bifold's setSediDemoSide at
   * start-up, so the codes screen shows this side's code after a restart.
   */
  sediDemoSide: '' | 'guardian' | 'ward'
}

export interface DismissPersonCredentialOffer {
  personCredentialOfferDismissed: boolean
}

export interface BCState extends BifoldState {
  developer: Developer
  dismissPersonCredentialOffer: DismissPersonCredentialOffer
}

enum DeveloperDispatchAction {
  UPDATE_ENVIRONMENT = 'developer/updateEnvironment',
  TOGGLE_PROXY = 'developer/toggleProxy',
  TOGGLE_APP_TO_APP_PERSON_FLOW = 'developer/toggleAppToAppPersonFlow',
  TOGGLE_TSP_CARRIAGE = 'developer/toggleTspCarriage',
  TOGGLE_DIDCOMM_V2 = 'developer/toggleDidCommV2',
  TOGGLE_V2_MAILBOX = 'developer/toggleV2Mailbox',
  TOGGLE_LIVE_PICKUP = 'developer/toggleLivePickup',
  TOGGLE_SHARED_CONNECT = 'developer/toggleSharedConnect',
  TOGGLE_SHARED_CONNECT_INVITE = 'developer/toggleSharedConnectInvite',
  TOGGLE_D63_PAIRING = 'developer/toggleD63Pairing',
  TOGGLE_OPENID_LINKS = 'developer/toggleOpenIdLinks',
  TOGGLE_ROOM_NAME_WRITING = 'developer/toggleRoomNameWriting',
  TOGGLE_ROOM_READS = 'developer/toggleRoomReads',
  TOGGLE_TRUSTED_APPROVERS = 'developer/toggleTrustedApprovers',
  TOGGLE_STATE_VERIFIED_APPROVERS = 'developer/toggleStateVerifiedApprovers',
  TOGGLE_TRUST_TEST_STATE = 'developer/toggleTrustTestState',
  TOGGLE_STATE_CARD = 'developer/toggleStateCard',
  SET_DEMO_STATE_HOST = 'developer/setDemoStateHost',
  SET_SEDI_DEMO_SIDE = 'developer/setSediDemoSide',
}

enum DismissPersonCredentialOfferDispatchAction {
  PERSON_CREDENTIAL_OFFER_DISMISSED = 'dismissPersonCredentialOffer/personCredentialOfferDismissed',
}

enum RemoteDebuggingDispatchAction {
  REMOTE_DEBUGGING_STATUS_UPDATE = 'remoteDebugging/enable',
}

export type BCDispatchAction =
  | DeveloperDispatchAction
  | DismissPersonCredentialOfferDispatchAction
  | RemoteDebuggingDispatchAction

export const BCDispatchAction = {
  ...DeveloperDispatchAction,
  ...DismissPersonCredentialOfferDispatchAction,
  ...RemoteDebuggingDispatchAction,
}

export const iasEnvironments: Array<IASEnvironment> = [
  {
    name: 'Production',
    iasAgentInviteUrl:
      'https://idim-agent.apps.silver.devops.gov.bc.ca?c_i=eyJAdHlwZSI6ICJkaWQ6c292OkJ6Q2JzTlloTXJqSGlxWkRUVUFTSGc7c3BlYy9jb25uZWN0aW9ucy8xLjAvaW52aXRhdGlvbiIsICJAaWQiOiAiNWY2NTYzYWItNzEzYi00YjM5LWI5MTUtNjY2YjJjNDc4M2U2IiwgImxhYmVsIjogIlNlcnZpY2UgQkMiLCAicmVjaXBpZW50S2V5cyI6IFsiN2l2WVNuN3NocW8xSkZyYm1FRnVNQThMNDhaVnh2TnpwVkN6cERSTHE4UmoiXSwgInNlcnZpY2VFbmRwb2ludCI6ICJodHRwczovL2lkaW0tYWdlbnQuYXBwcy5zaWx2ZXIuZGV2b3BzLmdvdi5iYy5jYSIsICJpbWFnZVVybCI6ICJodHRwczovL2lkLmdvdi5iYy5jYS9zdGF0aWMvR292LTIuMC9pbWFnZXMvZmF2aWNvbi5pY28ifQ==',
    iasPortalUrl: 'https://id.gov.bc.ca/issuer/v1/dids',
    appToAppUrl: 'ca.bc.gov.id.servicescard.v2://credentials/person/v1',
    iasApiBaseUrl: 'https://idsit.gov.bc.ca',
  },
  {
    name: 'Development',
    iasAgentInviteUrl:
      'https://idim-agent-dev.apps.silver.devops.gov.bc.ca?c_i=eyJAdHlwZSI6ICJkaWQ6c292OkJ6Q2JzTlloTXJqSGlxWkRUVUFTSGc7c3BlYy9jb25uZWN0aW9ucy8xLjAvaW52aXRhdGlvbiIsICJAaWQiOiAiY2U1NWFiZDctNWRmYy00YjQ5LWExODYtOWUzMzQ1ZjEyZThkIiwgImxhYmVsIjogIlNlcnZpY2UgQkMgKERldikiLCAicmVjaXBpZW50S2V5cyI6IFsiM0I0bnlDMVg4R1E0M0NLczR4clVXOFdnbWE5MUpMem50cVVYdlo0UjQ4TXQiXSwgInNlcnZpY2VFbmRwb2ludCI6ICJodHRwczovL2lkaW0tYWdlbnQtZGV2LmFwcHMuc2lsdmVyLmRldm9wcy5nb3YuYmMuY2EiLCAiaW1hZ2VVcmwiOiAiaHR0cHM6Ly9pZC5nb3YuYmMuY2Evc3RhdGljL0dvdi0yLjAvaW1hZ2VzL2Zhdmljb24uaWNvIn0=',
    iasPortalUrl: 'https://iddev.gov.bc.ca/issuer/v1/dids',
    appToAppUrl: 'ca.bc.gov.iddev.servicescard.v2://credentials/person/v1',
    iasApiBaseUrl: 'https://idsit.gov.bc.ca',
  },
  {
    name: 'Test',
    iasAgentInviteUrl:
      'https://idim-sit-agent-dev.apps.silver.devops.gov.bc.ca?c_i=eyJAdHlwZSI6ICJkaWQ6c292OkJ6Q2JzTlloTXJqSGlxWkRUVUFTSGc7c3BlYy9jb25uZWN0aW9ucy8xLjAvaW52aXRhdGlvbiIsICJAaWQiOiAiZDFkMDk5MDQtN2ZlOC00YzlkLTk4YjUtZmNmYmEwODkzZTAzIiwgImxhYmVsIjogIlNlcnZpY2UgQkMgKFNJVCkiLCAicmVjaXBpZW50S2V5cyI6IFsiNVgzblBoZkVIOU4zb05kcHdqdUdjM0ZhVzNQbmhiY05QemRGbzFzS010dEoiXSwgInNlcnZpY2VFbmRwb2ludCI6ICJodHRwczovL2lkaW0tc2l0LWFnZW50LWRldi5hcHBzLnNpbHZlci5kZXZvcHMuZ292LmJjLmNhIiwgImltYWdlVXJsIjogImh0dHBzOi8vaWQuZ292LmJjLmNhL3N0YXRpYy9Hb3YtMi4wL2ltYWdlcy9mYXZpY29uLmljbyJ9',
    iasPortalUrl: 'https://idsit.gov.bc.ca/issuer/v1/dids',
    appToAppUrl: 'ca.bc.gov.iddev.servicescard.v2://credentials/person/v1',
    iasApiBaseUrl: 'https://idsit.gov.bc.ca',
  },
]

const remoteDebuggingState: RemoteDebuggingState = {
  enabledAt: undefined,
  sessionId: undefined,
}

const developerState: Developer = {
  enableProxy: false,
  environment: iasEnvironments[0],
  remoteDebugging: remoteDebuggingState,
  enableAppToAppPersonFlow: false,
  // On for everyone. The saved opt-outs live under new keys (below), so a value saved while these were opt-in
  // switches, off by default, is never read: a false saved against an unfinished experiment is not an opt-out of what
  // now ships.
  enableTspCarriage: true,
  enableDidCommV2: true,
  // On for everyone from 281.2, once the two-phone mailbox test passed on 281.1. Same rule as the two above: a false
  // saved under the old key, while the mailbox was testers-only, is not an opt-out of what now ships.
  enableV2Mailbox: true,
  // Off unless the build says otherwise: LIVE_MESSAGE_PICKUP=true in app/.env
  // turns it on for a review build with no code change. A value saved from
  // Developer options wins over this at startup (container-imp.ts).
  enableLivePickup: Config.LIVE_MESSAGE_PICKUP === 'true',
  // On for everyone. A saved choice, off included, wins on load (container-imp.ts).
  enableSharedConnect: true,
  // On for everyone from 278.6 (WP9's live run passed on 2026-11-07). This default is the one place it is turned on.
  // A saved choice wins on load, so someone who switched it off keeps it off. To turn it off for everyone, use
  // bifold's SHARED_CONNECT_REMOTE_OFF.invite, which beats a saved "on"; changing this default cannot.
  enableSharedConnectInvite: true,
  enableD63Pairing: false,
  // Off by default: the OpenID screens have never run in Keyring and call out to whatever a link names.
  enableOpenIdLinks: false,
  enableRoomNameWriting: false,
  enableRoomReads: false,
  // Off by default. A saved choice wins on load. To turn it off for everyone, whatever was saved, use bifold's
  // TRUSTED_APPROVERS_REMOTE_OFF, which beats a saved "on"; changing this default cannot.
  enableTrustedApprovers: false,
  // Off by default, as above: STATE_VERIFIED_APPROVERS_REMOTE_OFF (or SEDI_KERI_REMOTE_OFF) beats a saved "on".
  enableStateVerifiedApprovers: false,
  // Off by default; it holds only while the two switches above hold, so their remote offs beat a saved "on" here too.
  enableTrustTestState: false,
  // Off by default: STATE_CARD_REMOTE_OFF (or SEDI_KERI_REMOTE_OFF) beats a saved "on"; changing this default cannot.
  enableStateCard: false,
  demoStateHost: '',
  sediDemoSide: '',
}

const dismissPersonCredentialOfferState: DismissPersonCredentialOffer = {
  personCredentialOfferDismissed: false,
}

export enum BCLocalStorageKeys {
  PersonCredentialOfferDismissed = 'PersonCredentialOfferDismissed',
  Environment = 'Environment',
  GenesisTransactions = 'GenesisTransactions',
  RemoteDebugging = 'RemoteDebugging',
  EnableProxy = 'EnableProxy',
  EnableAppToAppPersonFlow = 'EnableAppToAppPersonFlow',
  // New keys for switches that are now on by default. The old 'EnableTspCarriage' and 'EnableDidCommV2' values a phone
  // saved while they were opt-in are left where they are and ignored (container-imp.ts).
  EnableTspCarriage = 'TspCarriageOnByDefault',
  EnableDidCommV2 = 'DidCommV2OnByDefault',
  // The same for the mailbox: 'EnableV2Mailbox' held the testers-only switch and is ignored from 281.2.
  EnableV2Mailbox = 'V2MailboxOnByDefault',
  EnableLivePickup = 'EnableLivePickup',
  EnableSharedConnect = 'EnableSharedConnect',
  EnableSharedConnectInvite = 'EnableSharedConnectInvite',
  EnableD63Pairing = 'EnableD63Pairing',
  EnableOpenIdLinks = 'EnableOpenIdLinks',
  EnableRoomNameWriting = 'EnableRoomNameWriting',
  EnableRoomReads = 'EnableRoomReads',
  // Agent connect, its rooms and HCP were Developer switches until 2026-12-02 and are on for everyone now
  // (container-imp): what a phone saved under these three keys is left and not read.
  EnableAgentConnect = 'EnableAgentConnect',
  EnableHcp = 'EnableHcp',
  EnableAgentRooms = 'EnableAgentRooms',
  EnableTrustedApprovers = 'EnableTrustedApprovers',
  EnableStateVerifiedApprovers = 'EnableStateVerifiedApprovers',
  EnableTrustTestState = 'EnableTrustTestState',
  EnableStateCard = 'EnableStateCard',
  // 'EnableConfirmItsYou' was here: the Developer switch for "Confirm it's you" while it was a demo. It is part of the
  // app now, with no setting (Alberto, 2026-11-18), so the key is no longer read or written. A phone that saved it
  // keeps the value; it is left and ignored, never migrated: a saved "off" cannot be told from one never touched.
  DemoStateHost = 'DemoStateHost',
  SediDemoSide = 'SediDemoSide',
}

export const initialState: BCState = {
  ...defaultState,
  preferences: {
    ...defaultState.preferences,
    useDataRetention: false,
    disableDataRetentionOption: true,
    // Rooms are on for everyone from 276; Developer settings has the off switch. A saved choice still wins on load.
    featureRooms: true,
  },
  developer: developerState,
  dismissPersonCredentialOffer: dismissPersonCredentialOfferState,
}

const bcReducer = (state: BCState, action: ReducerAction<BCDispatchAction>): BCState => {
  switch (action.type) {
    case RemoteDebuggingDispatchAction.REMOTE_DEBUGGING_STATUS_UPDATE: {
      const { enabledAt, sessionId } = (action.payload || []).pop()
      const developer = { ...state.developer, remoteDebugging: { enabledAt, sessionId } }
      const newState = { ...state, developer }

      if (enabledAt) {
        PersistentStorage.storeValueForKey<RemoteDebuggingState>(
          BCLocalStorageKeys.RemoteDebugging,
          developer.remoteDebugging
        )
      } else {
        PersistentStorage.removeValueForKey(BCLocalStorageKeys.RemoteDebugging)
      }

      return newState
    }
    case DeveloperDispatchAction.UPDATE_ENVIRONMENT: {
      const environment: IASEnvironment = (action?.payload || []).pop()
      const developer = { ...state.developer, environment }

      // Persist IAS environment between app restarts
      PersistentStorage.storeValueForKey<IASEnvironment>(BCLocalStorageKeys.Environment, developer.environment)

      return { ...state, developer }
    }
    case DeveloperDispatchAction.TOGGLE_PROXY: {
      const enableProxy: boolean = (action?.payload || []).pop() || false
      const developer = { ...state.developer, enableProxy }

      PersistentStorage.storeValueForKey<boolean>(BCLocalStorageKeys.EnableProxy, developer.enableProxy)

      return { ...state, developer }
    }
    case DeveloperDispatchAction.TOGGLE_APP_TO_APP_PERSON_FLOW: {
      const enableAppToAppPersonFlow: boolean = (action?.payload || []).pop() || false
      const developer = { ...state.developer, enableAppToAppPersonFlow }

      PersistentStorage.storeValueForKey<boolean>(
        BCLocalStorageKeys.EnableAppToAppPersonFlow,
        developer.enableAppToAppPersonFlow
      )

      return { ...state, developer }
    }
    case DeveloperDispatchAction.TOGGLE_TSP_CARRIAGE: {
      const enableTspCarriage: boolean = (action?.payload || []).pop() || false
      const developer = { ...state.developer, enableTspCarriage }

      PersistentStorage.storeValueForKey<boolean>(BCLocalStorageKeys.EnableTspCarriage, developer.enableTspCarriage)

      return { ...state, developer }
    }
    case DeveloperDispatchAction.TOGGLE_DIDCOMM_V2: {
      const enableDidCommV2: boolean = (action?.payload || []).pop() || false
      const developer = { ...state.developer, enableDidCommV2 }

      PersistentStorage.storeValueForKey<boolean>(BCLocalStorageKeys.EnableDidCommV2, developer.enableDidCommV2)

      return { ...state, developer }
    }
    case DeveloperDispatchAction.TOGGLE_V2_MAILBOX: {
      const enableV2Mailbox: boolean = (action?.payload || []).pop() || false
      const developer = { ...state.developer, enableV2Mailbox }

      PersistentStorage.storeValueForKey<boolean>(BCLocalStorageKeys.EnableV2Mailbox, developer.enableV2Mailbox)

      return { ...state, developer }
    }
    case DeveloperDispatchAction.TOGGLE_LIVE_PICKUP: {
      const enableLivePickup: boolean = (action?.payload || []).pop() || false
      const developer = { ...state.developer, enableLivePickup }

      PersistentStorage.storeValueForKey<boolean>(BCLocalStorageKeys.EnableLivePickup, developer.enableLivePickup)

      return { ...state, developer }
    }
    case DeveloperDispatchAction.TOGGLE_SHARED_CONNECT: {
      const enableSharedConnect: boolean = (action?.payload || []).pop() || false
      const developer = { ...state.developer, enableSharedConnect }

      PersistentStorage.storeValueForKey<boolean>(BCLocalStorageKeys.EnableSharedConnect, developer.enableSharedConnect)

      return { ...state, developer }
    }
    case DeveloperDispatchAction.TOGGLE_SHARED_CONNECT_INVITE: {
      const enableSharedConnectInvite: boolean = (action?.payload || []).pop() || false
      const developer = { ...state.developer, enableSharedConnectInvite }

      PersistentStorage.storeValueForKey<boolean>(
        BCLocalStorageKeys.EnableSharedConnectInvite,
        developer.enableSharedConnectInvite
      )

      return { ...state, developer }
    }
    case DeveloperDispatchAction.TOGGLE_D63_PAIRING: {
      const enableD63Pairing: boolean = (action?.payload || []).pop() || false
      const developer = { ...state.developer, enableD63Pairing }

      PersistentStorage.storeValueForKey<boolean>(BCLocalStorageKeys.EnableD63Pairing, developer.enableD63Pairing)

      return { ...state, developer }
    }
    case DeveloperDispatchAction.TOGGLE_OPENID_LINKS: {
      const enableOpenIdLinks: boolean = (action?.payload || []).pop() || false
      const developer = { ...state.developer, enableOpenIdLinks }

      PersistentStorage.storeValueForKey<boolean>(BCLocalStorageKeys.EnableOpenIdLinks, developer.enableOpenIdLinks)

      return { ...state, developer }
    }
    case DeveloperDispatchAction.TOGGLE_ROOM_NAME_WRITING: {
      const enableRoomNameWriting: boolean = (action?.payload || []).pop() || false
      const developer = { ...state.developer, enableRoomNameWriting }

      PersistentStorage.storeValueForKey<boolean>(
        BCLocalStorageKeys.EnableRoomNameWriting,
        developer.enableRoomNameWriting
      )

      return { ...state, developer }
    }
    case DeveloperDispatchAction.TOGGLE_ROOM_READS: {
      const enableRoomReads: boolean = (action?.payload || []).pop() || false
      const developer = { ...state.developer, enableRoomReads }

      PersistentStorage.storeValueForKey<boolean>(BCLocalStorageKeys.EnableRoomReads, developer.enableRoomReads)

      return { ...state, developer }
    }
    case DeveloperDispatchAction.TOGGLE_TRUSTED_APPROVERS: {
      const enableTrustedApprovers: boolean = (action?.payload || []).pop() || false
      const developer = { ...state.developer, enableTrustedApprovers }

      PersistentStorage.storeValueForKey<boolean>(
        BCLocalStorageKeys.EnableTrustedApprovers,
        developer.enableTrustedApprovers
      )

      return { ...state, developer }
    }
    case DeveloperDispatchAction.TOGGLE_STATE_VERIFIED_APPROVERS: {
      const enableStateVerifiedApprovers: boolean = (action?.payload || []).pop() || false
      const developer = { ...state.developer, enableStateVerifiedApprovers }

      PersistentStorage.storeValueForKey<boolean>(
        BCLocalStorageKeys.EnableStateVerifiedApprovers,
        developer.enableStateVerifiedApprovers
      )

      return { ...state, developer }
    }
    case DeveloperDispatchAction.TOGGLE_TRUST_TEST_STATE: {
      const enableTrustTestState: boolean = (action?.payload || []).pop() || false
      const developer = { ...state.developer, enableTrustTestState }

      PersistentStorage.storeValueForKey<boolean>(
        BCLocalStorageKeys.EnableTrustTestState,
        developer.enableTrustTestState
      )

      return { ...state, developer }
    }
    case DeveloperDispatchAction.TOGGLE_STATE_CARD: {
      const enableStateCard: boolean = (action?.payload || []).pop() || false
      const developer = { ...state.developer, enableStateCard }

      PersistentStorage.storeValueForKey<boolean>(BCLocalStorageKeys.EnableStateCard, developer.enableStateCard)

      return { ...state, developer }
    }
    case DeveloperDispatchAction.SET_DEMO_STATE_HOST: {
      const demoStateHost: string = (action?.payload || []).pop() || ''
      const developer = { ...state.developer, demoStateHost }

      PersistentStorage.storeValueForKey<string>(BCLocalStorageKeys.DemoStateHost, developer.demoStateHost)

      return { ...state, developer }
    }
    case DeveloperDispatchAction.SET_SEDI_DEMO_SIDE: {
      const value = (action?.payload || []).pop()
      const sediDemoSide: Developer['sediDemoSide'] = value === 'guardian' || value === 'ward' ? value : ''
      const developer = { ...state.developer, sediDemoSide }

      PersistentStorage.storeValueForKey<string>(BCLocalStorageKeys.SediDemoSide, developer.sediDemoSide)

      return { ...state, developer }
    }
    case DismissPersonCredentialOfferDispatchAction.PERSON_CREDENTIAL_OFFER_DISMISSED: {
      const { personCredentialOfferDismissed } = (action?.payload || []).pop()
      const dismissPersonCredentialOffer = { ...state.dismissPersonCredentialOffer, personCredentialOfferDismissed }
      const newState = { ...state, dismissPersonCredentialOffer }

      // save to storage so notification doesn't reapper on app restart
      PersistentStorage.storeValueForKey<DismissPersonCredentialOffer>(
        BCLocalStorageKeys.PersonCredentialOfferDismissed,
        newState.dismissPersonCredentialOffer
      )

      return newState
    }
    default:
      return state
  }
}

// @ts-expect-error - states for the bifoldReducer and bcReducer are different, still works though
export const reducer = mergeReducers(bifoldReducer, bcReducer)
