import {
  AnonCredsDidCommCredentialFormatService,
  AnonCredsDidCommProofFormatService,
  AnonCredsModule,
  DataIntegrityDidCommCredentialFormatService,
  DidCommCredentialV1Protocol,
  DidCommProofV1Protocol,
  LegacyIndyDidCommCredentialFormatService,
  LegacyIndyDidCommProofFormatService,
} from '@credo-ts/anoncreds'
import { AskarKeyManagementService, AskarModule } from '@credo-ts/askar'
import {
  PeerDidNumAlgo,
  Agent,
  DidsModule,
  JwkDidResolver,
  KeyDidResolver,
  Kms,
  PeerDidResolver,
  W3cCredentialsModule,
  WebDidResolver,
} from '@credo-ts/core'
import {
  DidCommAutoAcceptCredential,
  DidCommAutoAcceptProof,
  DidCommCredentialV2Protocol,
  DidCommDifPresentationExchangeProofFormatService,
  DidCommJsonLdCredentialFormatService,
  DidCommMediatorPickupStrategy,
  DidCommModule,
  DidCommProofV2Protocol,
} from '@credo-ts/didcomm'
import { IndyVdrAnonCredsRegistry, IndyVdrModule, IndyVdrPoolConfig } from '@credo-ts/indy-vdr'
import { OpenId4VcModule } from '@credo-ts/openid4vc'
import { SecureEnvironmentKeyManagementService } from '@credo-ts/react-native'
import { WebVhAnonCredsRegistry } from '@credo-ts/webvh'
import { anoncreds } from '@hyperledger/anoncreds-react-native'
import { indyVdr } from '@hyperledger/indy-vdr-react-native'
import { askar } from '@openwallet-foundation/askar-react-native'
import * as BifoldCore from '@bifold/core'

import { PICKUP_IDLE_INTERVAL_MS } from './pickupBoost'

export type BCAgent = Agent<ReturnType<typeof getBCAgentModules>>

interface GetBCAgentModulesOptions {
  walletSecret: { id: string; key: string }
  indyNetworks: IndyVdrPoolConfig[]
  mediatorInvitationUrl?: string
  txnCache?: { capacity: number; expiryOffsetMs: number; path?: string }
  /** Accept DIDComm v2 beside v1 (didcomm_v2_subtask.md C12): on as shipped. */
  enableDidCommV2?: boolean
  /** The wallet mailbox, needed to mint v2 invitations: on as shipped (281.2), and only with v2 on. */
  enableV2Mailbox?: boolean
}

/**
 * Constructs the modules to be used in the agent setup (credo 0.6).
 * The phone builds its agent from this list, never from @bifold/core's
 * getAgentModules (container-imp.ts registers useBCAgentSetup). It differs
 * from that one: the Keyring additions (JSON-LD credential format for VRC,
 * the VRC document loader, RelationshipDidModule, AttestationStorageModule,
 * the data-integrity suite), no X509Module of its own (Credo adds x509, with
 * no trusted certificates, and dcql as default modules), and openid4vc as a
 * holder only.
 * @returns modules to be used in agent setup
 */
export function getBCAgentModules({
  walletSecret,
  indyNetworks,
  mediatorInvitationUrl,
  txnCache,
  enableDidCommV2 = false,
  enableV2Mailbox = false,
}: GetBCAgentModulesOptions) {
  // Minting v2 invitations, and so being their inviter, needs the v2 mailbox (bifold canMintV2Invitation).
  const mintsV2 = enableDidCommV2 && enableV2Mailbox
  const indyCredentialFormat = new LegacyIndyDidCommCredentialFormatService()
  const indyProofFormat = new LegacyIndyDidCommProofFormatService()

  if (txnCache) {
    indyVdr.setLedgerTxnCache({
      capacity: txnCache.capacity,
      expiry_offset_ms: txnCache.expiryOffsetMs,
      path: txnCache.path,
    })
  }

  const { RelationshipDidModule, AttestationStorageModule, DataIntegritySuiteModule } = BifoldCore as any

  const modules = {
    askar: new AskarModule({
      enableKms: false,
      askar,
      store: { id: walletSecret.id, key: walletSecret.key },
    }),
    kms: new Kms.KeyManagementModule({
      backends: [
        // Persona keys borrowed from the agent for this session, never stored
        // (#10). First and the default: Credo tries the default backend, then
        // the first capable one, and routes key-agreement by neither key id. It
        // claims only its own ("vta-copy:") keys, so key creation, the wallet's
        // imports and everything else fall through to askar, and new keys stay
        // in the wallet store.
        new BifoldCore.EphemeralKeyManagementService(),
        new AskarKeyManagementService(),
        new SecureEnvironmentKeyManagementService({ biometricsBacked: false }),
      ],
      defaultBackend: BifoldCore.EPHEMERAL_KMS_BACKEND,
    }),
    anoncreds: new AnonCredsModule({
      anoncreds,
      registries: [new IndyVdrAnonCredsRegistry(), new WebVhAnonCredsRegistry()],
    }),
    indyVdr: new IndyVdrModule({
      indyVdr,
      networks: indyNetworks as [IndyVdrPoolConfig],
    }),
    didcomm: new DidCommModule({
      useDidSovPrefixWhereAllowed: true,
      // DIDComm v2 (credo-ts PR #2704) beside v1 when the developer flag is on;
      // did:peer:2 for v2 invitations because the VTI stack resolves numalgo 2 only.
      didcommVersions: enableDidCommV2 ? ['v1', 'v2'] : ['v1'],
      peerDidNumAlgoForV2OOB: PeerDidNumAlgo.MultipleInceptionKeyWithoutDoc,
      connections: {
        autoAcceptConnections: true,
        // DIDComm v2 OOB has no handshake: the inviter's connection record is
        // created by Credo when the invitee's first authenticated message
        // arrives on one of our v2 invitations (ref-15 finding 1 was this
        // option's default, false). Only an inviter of v2 invitations needs it, and only a phone with the v2
        // mailbox mints them: v1, and accepting someone else's v2 invitation, never need it.
        autoCreateConnectionOnFirstMessage: mintsV2,
      },
      credentials: {
        autoAcceptCredentials: DidCommAutoAcceptCredential.ContentApproved,
        credentialProtocols: [
          new DidCommCredentialV1Protocol({ indyCredentialFormat }),
          new DidCommCredentialV2Protocol({
            credentialFormats: [
              indyCredentialFormat,
              new AnonCredsDidCommCredentialFormatService(),
              new DataIntegrityDidCommCredentialFormatService(),
              new DidCommJsonLdCredentialFormatService(),
            ],
          }),
        ],
      },
      proofs: {
        autoAcceptProofs: DidCommAutoAcceptProof.ContentApproved,
        proofProtocols: [
          new DidCommProofV1Protocol({ indyProofFormat }),
          new DidCommProofV2Protocol({
            proofFormats: [
              indyProofFormat,
              new AnonCredsDidCommProofFormatService(),
              new DidCommDifPresentationExchangeProofFormatService(),
            ],
          }),
        ],
      },
      mediationRecipient: {
        mediatorInvitationUrl: mediatorInvitationUrl,
        // Coordinate Mediation 2.0 handlers exist only when v2 is listed here
        // (Credo's default is ['v1']): without it the v2 mediator's
        // mediate-grant is answered with "message type is not supported" and
        // provisionV2Mediation times out (didcomm_v2_subtask.md V2 step 4).
        // Only with the v2 mailbox: without it no phone provisions Coordinate Mediation 2.0.
        mediationProtocolVersions: mintsV2 ? ['v1', 'v2'] : ['v1'],
        // PickUpV2, matching the runtime start in configureMessagePickup. This
        // said Implicit until 2026-08-31 — harmless here only because the runtime
        // override happened to correct it, but it meant the declared config was a
        // lie, and copying this block into a new agent (as the witness-server
        // effectively had) produced an agent that could never receive anything.
        mediatorPickupStrategy: DidCommMediatorPickupStrategy.PickUpV2,
        // Pickup V2 polling cadence (see configureMessagePickup): each poll is
        // a status-request the mediator answers from its queue, so delivery is
        // request/ack'd instead of live-pushed into a websocket that may have
        // died silently (docs/spikes/e2e-vrc-connect-findings.md).
        // 1s, MEASURED. A non-witnessed v4 exchange is four mediated round
        // trips (didexchange, discovery, propose, issue-receipt). A send is an
        // immediate HTTP POST, but the peer only *discovers* it on its next
        // poll and its reply only reaches us on ours, so one round trip costs
        // up to TWO intervals and the exchange is bounded by ~8x the interval,
        // not 4x. Device logs 2026-08-26, full exchange end to end:
        //   10s interval → ~41s (four waits of 9.85 + 9.6 + 10.8 + 8.0s
        //                        against <1s of local work)
        //    2s interval → 16.1-19.4s, hops ~3-4s
        //    1s interval → targets ~10-12s
        // (An earlier reading that 5s "wasn't faster" came from witnessed
        // runs, where the direct-HTTP witness ceremony dominated and masked
        // this.) Hardware attestation adds ~2s on top, nearly all of it the
        // passcode/biometric prompt, which is user time anyway.
        //
        // That 1s is now the ACTIVE rate only (utils/pickupBoost.ts): for 30 s
        // after the agent starts, the app returns to the foreground, or it
        // sends a message, a second timer asks every second. Both phones in an
        // exchange are sending, so both stay inside that window and the hops
        // above keep their ~1 s. This steady loop is the idle rate: 5 s, one
        // fifth of the 3,600 asks an hour a 1 s loop sent from every open app
        // (measured 1.00/s, 2026-10-25), which were nearly all of the shared
        // mediator's inbound traffic.
        //
        // The witness-server carried this same bug on Implicit until 2026-08-31 and
        // received nothing at all through the mediator — the wallet's runtime
        // override is the ONLY reason this side was unaffected. Anything new that
        // talks to this mediator must start pickup explicitly too; the reusable
        // guard is startMediatorMessagePickup in @bifold/vrc-shared (src/mediation.ts),
        // and the diagnosis is docs/spikes/e2e-vrc-connect-findings.md.
        //
        // Safe since the mediator pickup queue moved off askar to postgres on
        // 2026-08-26; before that a faster cadence tripped rate-correlated
        // queue failures. Note mediatorPickupStrategy above is overridden at
        // runtime by configureMessagePickup (useBCAgentSetup), which starts
        // PickUpV2 explicitly — this interval is what governs.
        mediatorPollingInterval: PICKUP_IDLE_INTERVAL_MS,
        // Live pickup (utils/livePickup.ts, behind its switch) reconnects its
        // WebSocket through credo's monitor, whose backoff doubles from 100 ms
        // with NO ceiling by default: a mediator down for a few minutes would
        // leave the phone waiting hours to try again. 30 s caps it. Unused while
        // pickup polls. Study: docs/plans/mediator-migration-plan/2026-10-25-al.md part 7.
        maximumMediatorReconnectionIntervalMs: 30_000,
      },
    }),
    dids: new DidsModule({
      resolvers: [
        new BifoldCore.RetryingWebVhDidResolver(),
        new BifoldCore.WebsDidResolver(),
        new WebDidResolver(),
        new JwkDidResolver(),
        new KeyDidResolver(),
        new PeerDidResolver(),
      ],
    }),
    w3cCredentials: new W3cCredentialsModule({
      documentLoader: (BifoldCore as any).createVrcDocumentLoader,
    }),
    // The OpenID holder (OID4VCI offers, OID4VP requests), no issuer or verifier: it only registers its services and
    // does nothing at start. Until 2026-12-05 it was missing, so every OpenID screen failed at its first call. Opening
    // an OpenID link still waits on its Developer switch (bifold's setOpenIdLinksEnabled), off by default.
    openid4vc: new OpenId4VcModule(),
    relationshipDid: new RelationshipDidModule(),
    attestationStorage: new AttestationStorageModule(),
    // Registers DataIntegrityProof/eddsa-rdfc-2022 in the signature suite
    // registry (verify + w3cCredentials sign). DIDComm issuance stays on
    // Ed25519Signature2018 until the format-service work lands
    // (docs/CRYPTO_SUITE_FOLLOWUP.md, Decision 5).
    dataIntegritySuite: new DataIntegritySuiteModule(),
  }

  return modules
}
