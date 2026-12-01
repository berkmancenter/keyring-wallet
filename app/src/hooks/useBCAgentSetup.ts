import {
  createLinkSecretIfRequired,
  DispatchAction,
  migrateRCardTemplateProofs,
  migrateToAskar,
  PersistentStorage,
  runDataIntegritySelfTest,
  TOKENS,
  useServices,
  useStore,
  WalletSecret,
  setupVrcConnectionHandler,
  setupTrustTasksInbound,
  registerRoomsService,
  AgentRoomsService,
  createAgentRoomsBackend,
  useContainer,
  type Container,
  setTspCarriageEnabled,
  setDidCommV2Enabled,
  openWalletMailbox,
  vtaAgent,
  isWalletStoreMissing,
  startAgentOverItsStore,
  thenWalletMadeHere,
  useWalletMadeHere,
} from '@bifold/core'
import { Agent } from '@credo-ts/core'
import {
  DidCommHttpOutboundTransport,
  DidCommMediatorPickupStrategy,
  DidCommWsOutboundTransport,
} from '@credo-ts/didcomm'
import { IndyVdrPoolConfig, IndyVdrPoolService } from '@credo-ts/indy-vdr'
import { agentDependencies } from '@credo-ts/react-native'
import { GetCredentialDefinitionRequest, GetSchemaRequest } from '@hyperledger/indy-vdr-shared'
import moment from 'moment'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppState } from 'react-native'
import Config from 'react-native-config'
import { CachesDirectoryPath } from 'react-native-fs'
import { appWakeHandles } from '@/push/pushDefaults'
import { shutdownAgent } from '@/utils/agentShutdown'
import { getBCAgentModules } from '@/utils/bc-agent-modules'
import {
  appRestartsPickupOnReturn,
  disarmLivePickup,
  isLivePickupEnabled,
  livePickupFor,
  trackingWebSocketClass,
} from '@/utils/livePickup'
import BCLogger from '@/utils/logger'
import { chooseMediator } from '@/utils/mediatorPreference'
import { singleFlight } from '@/utils/singleFlight'
import { BCState, BCLocalStorageKeys } from '@/store'

/**
 * NSURLSession (iOS) reuses idle keep-alive sockets the mediator side has
 * already reset (~45-50s idle); the POST then fails with "Network request
 * failed" and CFNetwork never retries non-idempotent requests, so a single
 * stale socket kills a DIDComm exchange. OkHttp on Android retries stale
 * pooled connections transparently — this restores parity by retrying the
 * send once on a fresh connection. See docs/spikes/e2e-vrc-connect-findings.md.
 *
 * Only that specific symptom is retried: CredoError wraps the fetch-layer
 * failure as `cause`, and "Network request failed" is thrown before any
 * response is received, so the POST body was never delivered. Any other
 * failure (including one after a response came back, e.g. a body-parsing
 * error) is rethrown as-is rather than resending an already-delivered,
 * non-idempotent message.
 */
class RetryingHttpOutboundTransport extends DidCommHttpOutboundTransport {
  public async sendMessage(outboundPackage: Parameters<DidCommHttpOutboundTransport['sendMessage']>[0]) {
    try {
      return await super.sendMessage(outboundPackage)
    } catch (error) {
      const cause = error instanceof Error ? error.cause : undefined
      const causeMessage = cause instanceof Error ? cause.message : undefined
      if (causeMessage !== 'Network request failed') {
        throw error
      }
      return await super.sendMessage(outboundPackage)
    }
  }
}

const loadCachedLedgers = async (): Promise<IndyVdrPoolConfig[] | undefined> => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cachedTransactions = await PersistentStorage.fetchValueForKey<any>(BCLocalStorageKeys.GenesisTransactions)
  if (cachedTransactions) {
    const { timestamp, transactions } = cachedTransactions
    return moment().diff(moment(timestamp), 'days') >= 1 ? undefined : transactions
  }
}

// Mediator pickup, by the Developer option "Live message pickup"
// (developer.enableLivePickup; LIVE_MESSAGE_PICKUP in app/.env sets the
// build's default). Off: Pickup V2 polling, every 5 s with a 1 s window while
// in use (utils/pickupBoost.ts); each poll is request/ack'd against the
// mediator's queue. On: Pickup V2 live mode over a WebSocket, with a status
// check every 60 s and on each return that closes a dead socket and starts
// again (utils/livePickup.ts). Live mode was dropped on 2026-08-18 because
// the mediator then lost pushes into a dead socket; its Postgres pickup queue
// now requeues them when the live session ends (measured:
// docs/plans/mediator-migration-plan/2026-10-25-al.md part 7).
export const configureMessagePickup = async (agent: Agent): Promise<void> => {
  // Stop the pickup credo already started during agent.initialize() before
  // starting ours. Stock initiateMessagePickup SUBSCRIBES A NEW polling
  // interval on every call without replacing the previous one — two loops
  // doubled this wallet's request rate against the shared mediator (observed
  // on the witness-server 2026-08-31). Our credo patch now makes
  // initiateMessagePickup stop any running loop itself (guarded by
  // mediatorPickupStrategy.guard.test.ts); the explicit stop stays as the
  // belt to that suspender.
  await agent.modules.didcomm.mediationRecipient.stopMessagePickup()

  if (isLivePickupEnabled()) {
    await livePickupFor(agent, BCLogger).start()
  } else {
    disarmLivePickup()
    // Pass the strategy EXPLICITLY: credo otherwise resolves it as
    // `mediationRecord.pickupStrategy ?? moduleConfig`, and a value persisted in
    // the wallet outranks the config — which is how the same code ends up
    // receiving messages on one wallet and deaf on another.
    await agent.modules.didcomm.mediationRecipient.initiateMessagePickup(
      undefined,
      DidCommMediatorPickupStrategy.PickUpV2
    )
  }
}

/**
 * Restart message pickup on a return to the foreground: a stop first, so a
 * resumed loop never stacks on a stale one, then the app's own start, in live
 * mode or polling. Never throws. Run once per return, by whichever handler owns
 * it (livePickup.ts appRestartsPickupOnReturn).
 */
export const restartPickupOnReturn = async (
  agent: Agent,
  logger: { info(message: string): void; warn(message: string): void }
): Promise<void> => {
  try {
    await agent.modules.didcomm.mediationRecipient.stopMessagePickup()
    await configureMessagePickup(agent)
    logger.info('Message pickup restarted after returning to the foreground')
  } catch (error) {
    logger.warn(`Could not restart message pickup on foreground: ${(error as Error).message}`)
  }
}

/** The saved DIDComm switches (store.tsx Developer): what bifold is told at every agent start. */
export interface DidCommSwitches {
  enableTspCarriage?: boolean
  enableDidCommV2?: boolean
  enableV2Mailbox?: boolean
}

/** The v2 mailbox is used only with DIDComm v2 accepted: its own switch (off as shipped) AND v2 on. */
export const v2MailboxOn = (switches: DidCommSwitches): boolean =>
  !!switches.enableDidCommV2 && !!switches.enableV2Mailbox

/**
 * Tell bifold the saved switches, before the agent's inbound handlers start: setupTrustTasksInbound reads the carriage
 * setting. TSP and v2 are on as shipped. The v2 mailbox switch is not bifold's to know: it decides only whether this
 * app opens the wallet mailbox (openWalletMailboxIfConfigured).
 */
export const applyDidCommSwitches = (switches: DidCommSwitches): void => {
  setTspCarriageEnabled(!!switches.enableTspCarriage)
  setDidCommV2Enabled(!!switches.enableDidCommV2)
}

/**
 * Open the wallet mailbox (bifold walletMailbox.ts): one mailbox DID per phone at an Affinidi mediator, through which
 * this phone mints and answers DIDComm v2 invitations. Testers first: only with the Developer "DIDComm v2 mailbox"
 * switch on (off as shipped) and a mediator named by MAILBOX_MEDIATOR_DID, which is blank until Keyring's own
 * Affinidi mediator is deployed. Without both, nothing opens and the phone mints v1 invitations. Never throws: a
 * mediator that cannot be reached is one warning, and the phone carries on over v1.
 */
export const openWalletMailboxIfConfigured = async (agent: Agent, enabled: boolean): Promise<void> => {
  const mediatorDid = Config.MAILBOX_MEDIATOR_DID
  if (!enabled || !mediatorDid) {
    agent.config.logger.info(
      `[WalletMailbox] not opening: switch=${enabled ? 'on' : 'off'}, MAILBOX_MEDIATOR_DID=${
        mediatorDid ? 'set' : 'unset'
      }`
    )
    return
  }
  try {
    await openWalletMailbox(agent, mediatorDid, {
      // The push handle this phone already holds for its linked agent, left at the mailbox's mediator too, so a
      // sender's wake request there rings the phone (pushWake.ts leaves it as well whenever the handle changes).
      wakeHandle: async () => {
        const agentDid = vtaAgent.agentAddress()
        const kept = agentDid ? await appWakeHandles.get(agentDid) : undefined
        return kept?.handle
      },
    })
  } catch (error) {
    agent.config.logger.warn(`[WalletMailbox] could not open, continuing on v1 only: ${(error as Error).message}`)
  }
}

/**
 * Rooms read and write through the person's own agent and communities (bifold rooms/register.ts): without
 * this, `TOKENS.UTIL_ROOMS_SERVICE` stays empty and a store build, which carries no sample rooms, shows none.
 *
 * Called before every `setAgent` with a live agent, the restarted one included, so the service is never built
 * on an agent other than the one the app runs. Screens resolve the service once (`useRoomsService` memoises on
 * the container, not the agent). That is safe because `initializeAgent` is reachable only from the onboarding
 * stack: RootStack renders the main stack only while an agent is set, and a lock-out sets none. So every rooms
 * screen mounts after this registration.
 *
 * `container` is the app's container as `useContainer` gives it, bifold's wrapper: the registration goes into the
 * tsyringe container it wraps, which is where `useRoomsService` resolves the service from.
 */
export function registerRealRooms(container: Container, agent: Agent): void {
  const backend = createAgentRoomsBackend(agent, { mediatorDid: Config.VTI_MEDIATOR_DID || undefined })
  registerRoomsService(container.container, new AgentRoomsService(backend))
}

const useBCAgentSetup = () => {
  const [agent, setAgent] = useState<Agent | null>(null)
  const agentInstanceRef = useRef<Agent | null>(null)
  const [store, dispatch] = useStore<BCState>()
  const walletMadeHere = useWalletMadeHere()
  const container = useContainer()
  const [logger, indyLedgers, credDefs, schemas] = useServices([
    TOKENS.UTIL_LOGGER,
    TOKENS.UTIL_LEDGERS,
    TOKENS.CACHE_CRED_DEFS,
    TOKENS.CACHE_SCHEMAS,
  ])

  const restartExistingAgent = useCallback(
    async (agent: Agent): Promise<Agent | undefined> => {
      try {
        // credo 0.6: the askar store config (id/key) lives on the AskarModule,
        // so re-initializing reopens the wallet. A wallet store missing after setup is reported, not recreated
        // (bifold's utils/walletStoreAtStart.ts).
        await startAgentOverItsStore(agent, await walletMadeHere.whenKnown())
      } catch (error) {
        // No other agent would find the store either: this is the start's answer.
        if (isWalletStoreMissing(error)) throw error
        logger.warn(`Agent restart failed with error ${error}`)
        // if the existing agents wallet cannot be opened or initialize() fails it was
        // again not a clean shutdown and the agent should be replaced, not restarted
        return
      }

      return agent
    },
    [logger, walletMadeHere]
  )

  const createNewAgent = useCallback(
    async (ledgers: IndyVdrPoolConfig[], walletSecret: WalletSecret, mediatorUrl: string): Promise<Agent> => {
      const options = {
        config: {
          logger,
          autoUpdateStorageOnStartup: true,
          // credo 0.6: wallet id/key live on the AskarModule store config,
          // mediation + auto-accept live on the DidCommModule (see bc-agent-modules.ts)
          // Document loader is configured in W3cCredentialsModule (see bc-agent-modules.ts)
        },
        // The agent's sockets are remembered, so live pickup can close a dead
        // one on purpose (utils/livePickup.ts). Only a list; harmless when polling.
        dependencies: {
          ...agentDependencies,
          WebSocketClass: trackingWebSocketClass(agentDependencies.WebSocketClass),
        },
        modules: getBCAgentModules({
          walletSecret,
          indyNetworks: ledgers,
          mediatorInvitationUrl: mediatorUrl,
          enableDidCommV2: !!store.developer.enableDidCommV2,
          enableV2Mailbox: v2MailboxOn({
            enableDidCommV2: store.developer.enableDidCommV2,
            enableV2Mailbox: store.developer.enableV2Mailbox,
          }),
          txnCache: {
            capacity: 1000,
            expiryOffsetMs: 1000 * 60 * 60 * 24 * 7,
            path: CachesDirectoryPath + '/txn-cache',
          },
        }),
      }

      const newAgent = new Agent(options)
      const wsTransport = new DidCommWsOutboundTransport()
      const httpTransport = new RetryingHttpOutboundTransport()

      newAgent.modules.didcomm.registerOutboundTransport(wsTransport)
      newAgent.modules.didcomm.registerOutboundTransport(httpTransport)

      return newAgent
    },
    [logger, store.developer.enableDidCommV2, store.developer.enableV2Mailbox]
  )

  const migrateIfRequired = useCallback(
    async (newAgent: Agent, walletSecret: WalletSecret) => {
      // If we haven't migrated to Aries Askar yet, we need to do this before we initialize the agent.
      if (!store.migration.didMigrateToAskar) {
        await migrateToAskar(walletSecret.id, walletSecret.key, newAgent)
        dispatch({
          type: DispatchAction.DID_MIGRATE_TO_ASKAR,
        })
      }
    },
    [store.migration.didMigrateToAskar, dispatch]
  )

  const warmUpCache = useCallback(
    async (newAgent: Agent, cachedLedgers?: IndyVdrPoolConfig[]) => {
      const poolService = newAgent.dependencyManager.resolve(IndyVdrPoolService)
      // refreshPoolConnections/getAllPoolTransactions came from the BC indy-vdr
      // patch (credo 0.5); the unpatched 0.6.3 pool service does not have them
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore:next-line
      if (!cachedLedgers && typeof poolService.refreshPoolConnections === 'function') {
        // eslint-disable-next-line @typescript-eslint/ban-ts-comment
        // @ts-ignore:next-line
        await poolService.refreshPoolConnections()
        // eslint-disable-next-line @typescript-eslint/ban-ts-comment
        // @ts-ignore:next-line
        const raw_transactions = await poolService.getAllPoolTransactions()
        const transactions = raw_transactions
          // eslint-disable-next-line @typescript-eslint/ban-ts-comment
          // @ts-ignore:next-line
          .map((item) => item.value)
          .map(({ config, transactions }) => ({
            ...config,
            // eslint-disable-next-line @typescript-eslint/ban-ts-comment
            // @ts-ignore:next-line
            genesisTransactions: transactions.reduce((prev, curr) => {
              return prev + JSON.stringify(curr)
            }, ''),
          }))
        if (transactions) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await PersistentStorage.storeValueForKey<any>(BCLocalStorageKeys.GenesisTransactions, {
            timestamp: moment().toISOString(),
            transactions,
          })
        }
      }

      credDefs.forEach(async ({ did, id }) => {
        const pool = await poolService.getPoolForDid(newAgent.context, did)
        const credDefRequest = new GetCredentialDefinitionRequest({ credentialDefinitionId: id })
        await pool.pool.submitRequest(credDefRequest)
      })

      schemas.forEach(async ({ did, id }) => {
        const pool = await poolService.getPoolForDid(newAgent.context, did)
        const schemaRequest = new GetSchemaRequest({ schemaId: id })
        await pool.pool.submitRequest(schemaRequest)
      })
    },
    [credDefs, schemas]
  )

  const initializeAgentOnce = useCallback(
    async (walletSecret: WalletSecret): Promise<void> => {
      // The stored mediator outlives the build that chose it: one an older
      // build baked in can be retired, or unreadable to this Credo, and then
      // every start fails in 'onInitializeContext' (7MCB-MF6G). Use the
      // build's mediator instead, and store that choice (mediatorPreference).
      const mediator = chooseMediator(
        store.preferences.selectedMediator,
        Config.MEDIATOR_URL,
        store.preferences.availableMediators
      )
      if (mediator.replaced) {
        logger.warn(
          `Stored mediator can't be used (${mediator.replaced}); using this build's mediator and resetting the stored one`
        )
        dispatch({ type: DispatchAction.RESET_MEDIATORS })
      }
      const mediatorUrl = mediator.url
      const didcommSwitches = {
        enableTspCarriage: store.developer.enableTspCarriage,
        enableDidCommV2: store.developer.enableDidCommV2,
        enableV2Mailbox: store.developer.enableV2Mailbox,
      }
      applyDidCommSwitches(didcommSwitches)
      logger.info('Checking for existing agent...')
      if (agentInstanceRef.current) {
        const restartedAgent = await restartExistingAgent(agentInstanceRef.current)
        if (restartedAgent) {
          logger.info('Successfully restarted existing agent...')
          await configureMessagePickup(restartedAgent)
          registerRealRooms(container, restartedAgent)
          agentInstanceRef.current = restartedAgent
          setAgent(restartedAgent)
          return
        }
      }

      logger.info('Checking for cached ledgers...')
      const cachedLedgers = await loadCachedLedgers()
      const ledgers = cachedLedgers ?? indyLedgers

      logger.info('Creating new agent...')
      const newAgent = await createNewAgent(ledgers, walletSecret, mediatorUrl)

      logger.info('Migrating agent if required...')
      await migrateIfRequired(newAgent, walletSecret)

      logger.info('Initializing agent...')
      try {
        await startAgentOverItsStore(newAgent, await walletMadeHere.whenKnown())
      } catch (error) {
        // Credo wraps module-init failures ("Error during call to
        // 'onInitializeContext' method in module 'didcomm'") and puts the
        // real reason on `cause`. Log the whole chain at info as well: on iOS
        // dev builds console.error is captured by LogBox and never reaches
        // the device log, so an error-only line leaves nothing to read.
        const chain: string[] = []
        let current: unknown = error
        while (current instanceof Error && chain.length < 6) {
          chain.push(`${current.name}: ${current.message}`)
          current = (current as Error & { cause?: unknown }).cause
        }
        logger.error(`Agent initialization failed: ${chain.join(' <- ')}`)
        logger.info(`[AgentInit] failure chain: ${chain.join(' <- ')}`)
        throw error
      }

      // Fix up R-Card template records stored by pre-credo-0.6 versions (no
      // proof) before any UI provider reads W3C credential records
      await migrateRCardTemplateProofs(newAgent)

      logger.info(`configuring message pickup for ${mediatorUrl}`)
      await configureMessagePickup(newAgent)
      // Not awaited: an unreachable mailbox mediator must never hold up start-up (a sign-in is several round trips).
      void openWalletMailboxIfConfigured(newAgent, v2MailboxOn(didcommSwitches))

      logger.info('Warming up cache...')
      await warmUpCache(newAgent, cachedLedgers)

      logger.info('Creating link secret if required...')
      await createLinkSecretIfRequired(newAgent)

      logger.info('Setting up VRC connection handler...')
      setupVrcConnectionHandler(newAgent)

      // The carriage switches were applied at the top (applyDidCommSwitches). The TSP envelope's handler is
      // registered whatever they say; what a send uses follows the setting and the contact's own answer.
      logger.info('Setting up Trust Tasks inbound handler (binding 0.2)...')
      setupTrustTasksInbound(newAgent)

      if (__DEV__) {
        // Level 2b probe: prove eddsa-rdfc-2022 sign/verify on-device
        // (expo-crypto SHA-256, askar KMS, RDFC on Hermes). Fire-and-forget;
        // results in the agent log (docs/CRYPTO_SUITE_FOLLOWUP.md).
        void runDataIntegritySelfTest(newAgent)
      }

      registerRealRooms(container, newAgent)

      logger.info('Setting new agent...')
      agentInstanceRef.current = newAgent
      setAgent(newAgent)
    },
    [
      store.preferences.selectedMediator,
      store.preferences.availableMediators,
      dispatch,
      store.developer.enableTspCarriage,
      store.developer.enableDidCommV2,
      store.developer.enableV2Mailbox,
      logger,
      indyLedgers,
      createNewAgent,
      migrateIfRequired,
      warmUpCache,
      restartExistingAgent,
      container,
      walletMadeHere,
    ]
  )

  // One agent start at a time. Resetting a stored mediator that can't be used
  // (just above) changes the preferences this callback depends on, so it is
  // rebuilt mid-start; the navigator then remounts Splash with the new one, and
  // the fresh Splash starts the agent again while the first start still runs.
  // Two or three starts opened the same Askar store at once, and one read it
  // half-created ("no such table: config"). Every phone whose stored mediator
  // is not the build's (a mediator move) takes that reset on its next start.
  // The guard is kept in a ref here, outside the rebuilt callback: a call made
  // while a start is in flight waits for that start instead of beginning one.
  const initializeInFlight = useRef<Promise<void> | null>(null)
  //
  // The whole start, and only when it has resolved: this phone's wallet is made, and from now on its store must be
  // there (bifold's hooks/useWalletMadeHere.ts). Written nowhere else, so no failed or half-finished start writes it.
  const initializeAgent = useMemo(
    () => singleFlight(initializeInFlight, thenWalletMadeHere(walletMadeHere, initializeAgentOnce)),
    [initializeAgentOnce, walletMadeHere]
  )

  const shutdownAndClearAgentIfExists = useCallback(async () => {
    if (agent) {
      try {
        await shutdownAgent(agent)
      } catch (error) {
        logger.error(`Error shutting down agent with shutdownAndClearAgentIfExists: ${error}`)
      } finally {
        setAgent(null)
      }
    }
  }, [agent, logger])

  // Restart message pickup when the app returns to the foreground.
  //
  // configureMessagePickup starts a PickUpV2 polling loop built on JS timers.
  // The OS suspends those while the app is backgrounded, and nothing restarted
  // them on resume — so inbound messages piled up in the mediator's queue and
  // the wallet sat there ("Establishing connection…") until the app was killed
  // and a fresh agent re-initiated pickup. Observed on device 2026-08-26; a
  // 24-minute stall that drained instantly on restart.
  //
  // ONE restart per return (restartPickupOnReturn). bifold core's
  // ActivityProvider used to restart pickup on the same transition, always as
  // polling; both handlers racing their stop→start once left a Galaxy A03s with
  // two loops and 50 s of inbound lag (2026-09-13), and its hard-coded PickUpV2
  // would undo live mode. It now hands the transition to
  // TOKENS.UTIL_MESSAGE_PICKUP, the app's own lifecycle (livePickup.ts), and a
  // return it handles is its: a restart through the same function, or a lock-out
  // (appRestartsPickupOnReturn). This handler covers the returns it doesn't see,
  // while onboarding. In live mode the restart is also the check on return: it
  // closes the socket, which may have died while suspended, and starts on a
  // fresh one.
  useEffect(() => {
    let last = AppState.currentState
    const subscription = AppState.addEventListener('change', async (nextAppState) => {
      const from = last
      last = nextAppState
      if (!appRestartsPickupOnReturn(from, nextAppState)) return
      const activeAgent = agentInstanceRef.current
      if (!activeAgent?.isInitialized) return
      await restartPickupOnReturn(activeAgent, logger)
    })

    return () => subscription.remove()
  }, [logger])

  return { agent, initializeAgent, shutdownAndClearAgentIfExists }
}

export default useBCAgentSetup
