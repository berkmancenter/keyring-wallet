/**
 * A document signed as the person's identity at a community, by the agent that holds its key.
 *
 * What comes back is checked before it counts: the same document, the identity's own proof, for the purpose its type
 * is signed for. A copy of `signedByAgent` (oobSignInAgent.ts) and `withMember` (signInSteps.ts), which are private
 * there, with words of its own. The copy goes once those are exported.
 *
 * @module trust-tasks/vtcApprover/identitySignature
 */
import type { Agent } from '@credo-ts/core'
import { Platform } from 'react-native'

import { jcsCanonicalize, type ProofPurpose } from '../documentProof'
import { SignInError, type SignInDeps, type SignInFailure } from '../module/oobSignIn'
import {
  ensureSignInVaultEntry,
  proofVerifies,
  resolveOrUnreachable,
  signInAgentDeps,
  signInFailureFromAgent,
  type SignInPersona,
  type SignInVta,
} from '../module/oobSignInAgent'
import type { PersonaSignInIdentity } from '../module/signInSteps'
import { vtaAgent } from '../module/vtaAgent'
import { consentPendingOf } from '../module/VtaClient'
import { DeviceActionRefused, deviceRefusalOf } from '../module/vtaOwner'

import { APPROVE_RESPONSE_TYPE } from './approverStatement'
import type { ApproverKeys } from './approverKey'
import { assertStillAllowed, NotAllowed, refuseLeavingAgent } from './gate'
import { acceptTicket, noteAccepted, noteRefused } from './holds'
import { aboutOutgoing, type Outgoing } from './outgoing'
import { markSigned, type SignedDocument } from './signedDocument'
import { isVtcApproverEnabled } from './vtcApproverFlag'

export type IdentitySignFailure =
  /** Not one of this flow's own documents, or for another identity or community. Nothing was asked. */
  | 'notThisIdentity'
  /**
   * That agent was not found among this phone's links. The links may only have been unreadable just now, so no key is
   * ever ended on this.
   */
  | 'agentNotFound'
  | 'agentUnreachable'
  | 'agentRefused'
  /** The agent wants the person's approval before it signs this. */
  | 'agentNeedsApproval'
  | 'agentNeedsUpdate'
  /** The agent could not set up signing for this community. */
  | 'noVaultEntry'
  /** The identity has no key for signing approvals. */
  | 'identityCannotApprove'
  /** The identity's own document could not be read. */
  | 'identityUnreachable'
  /** What came back is another document, or not properly signed. */
  | 'notSignedAsAsked'

export class IdentitySignError extends Error {
  constructor(readonly reason: IdentitySignFailure) {
    super(`not signed as the identity: ${reason}`)
    this.name = 'IdentitySignError'
  }
}

const FROM_SIGN_IN: Partial<Record<SignInFailure, IdentitySignFailure>> = {
  agentUnreachable: 'agentUnreachable',
  agentNeedsUpdate: 'agentNeedsUpdate',
  noVaultEntry: 'noVaultEntry',
  assertionMethodMissing: 'identityCannotApprove',
}

/** A failed call to the agent, in this flow's own reasons. */
/** The agent no longer accepts this phone: the words that say so, however they come. */
const refusesThisPhone = (error: unknown) => deviceRefusalOf(error).reason === 'accessRevoked'

/** Said for the agent a session was with, before its error is put in this flow's words, which lose who refused. */
function noteIfRefused(error: unknown, vtaDid: string): void {
  if (refusesThisPhone(error)) noteRefused(vtaDid)
}

export function identitySignErrorFrom(error: unknown): IdentitySignError {
  if (error instanceof IdentitySignError) return error
  if (error instanceof DeviceActionRefused) {
    if (error.reason === 'notLinked') return new IdentitySignError('agentNotFound')
    return new IdentitySignError(error.reason === 'unreachable' ? 'agentUnreachable' : 'agentRefused')
  }
  if (consentPendingOf(error)) return new IdentitySignError('agentNeedsApproval')
  return new IdentitySignError(FROM_SIGN_IN[signInFailureFromAgent(error).reason] ?? 'agentRefused')
}

/** The purpose an agent signs a type for (VTI `purpose_for_document_type`): of what this flow sends, only the answer is an approval. */
export const proofPurposeFor = (type: unknown): ProofPurpose =>
  type === APPROVE_RESPONSE_TYPE ? 'assertionMethod' : 'authentication'

/** The identity as one community knows it, its signing entry there, and the agent that holds it. */
export type CommunityPersona = SignInPersona & { communityDid: string; vtaDid: string }

export type IdentitySigner = {
  vta: Pick<SignInVta, 'signTrustTask'>
  resolveDid: SignInDeps['resolveDid']
  keys: ApproverKeys
  clock: () => number
}

/** Have the agent sign one of this flow's documents as the identity, and check what comes back. */
export async function signAsIdentity(
  signer: IdentitySigner,
  persona: CommunityPersona,
  unsigned: Outgoing
): Promise<SignedDocument> {
  const about = aboutOutgoing(unsigned)
  if (
    !about ||
    about.identityDid !== persona.did ||
    about.communityDid !== persona.communityDid ||
    unsigned.issuer !== about.identityDid ||
    unsigned.recipient !== about.communityDid
  ) {
    throw new IdentitySignError('notThisIdentity')
  }
  const purpose = proofPurposeFor(unsigned.type)
  const asked = jcsCanonicalize(unsigned)

  const signedBy = { ...about, vtaDid: persona.vtaDid }
  await assertStillAllowed(signedBy, signer.keys, signer.clock)
  let signed: Record<string, unknown>
  try {
    // A copy: what is compared with the answer is not the agent's side to change.
    signed = await signer.vta.signTrustTask({
      entryId: persona.entryId,
      unsignedEnvelope: JSON.parse(JSON.stringify(unsigned)),
    })
  } catch (error) {
    noteIfRefused(error, persona.vtaDid)
    throw identitySignErrorFrom(error)
  }
  if (!signed || typeof signed !== 'object') throw new IdentitySignError('notSignedAsAsked')
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { proof, ...rest } = signed
  if (jcsCanonicalize(rest) !== asked) throw new IdentitySignError('notSignedAsAsked')
  // One proof, by a key named in full: `#key-0` alone does not say whose.
  const method = (proof as { verificationMethod?: unknown } | undefined)?.verificationMethod
  if (Array.isArray(proof) || typeof method !== 'string' || !method.startsWith(`${persona.did}#`)) {
    throw new IdentitySignError('notSignedAsAsked')
  }

  const identityDocument = await resolveOrUnreachable(signer, persona.did).catch((error) => {
    const other = error instanceof SignInError && error.reason === 'badAnswer'
    throw new IdentitySignError(other ? 'notSignedAsAsked' : 'identityUnreachable')
  })
  const verifiesFor = (wanted: ProofPurpose) => proofVerifies(signed, persona.did, identityDocument, wanted)
  if (!(await verifiesFor(purpose))) {
    // An agent from before VTI #1997 signs everything for `authentication`.
    const older = purpose === 'assertionMethod' && (await verifiesFor('authentication'))
    throw new IdentitySignError(older ? 'agentNeedsUpdate' : 'notSignedAsAsked')
  }
  return markSigned(signed, signedBy)
}

/** Carries what `use` threw past the agent's own errors, unchanged. */
class FromUse {
  constructor(readonly error: unknown) {}
}

/**
 * `use` with one way to ask the agent that holds an identity: have it sign one of this flow's documents. Its signing
 * entry there is made if it is missing.
 */
export async function withIdentityAgent<T>(
  agent: Agent,
  communityDid: string,
  identity: Pick<PersonaSignInIdentity, 'vtaDid' | 'did' | 'contextId' | 'entryId'>,
  { keys, clock = Date.now }: { keys: ApproverKeys; clock?: () => number },
  use: (sign: (document: Outgoing) => Promise<SignedDocument>) => Promise<T>
): Promise<T> {
  // Before the agent is asked anything: an entry may be made there.
  if (!isVtcApproverEnabled()) throw new NotAllowed('off')
  refuseLeavingAgent(identity.vtaDid)
  try {
    return await vtaAgent.withAgentSession(agent, identity.vtaDid, async (client) => {
      const deps = signInAgentDeps(agent, client, { platform: Platform.OS })
      const { did, contextId, vtaDid } = identity
      // The session may have been waited for.
      refuseLeavingAgent(vtaDid)
      // The agent lets this phone in only once it has answered: a session that connected says nothing yet. A refusal
      // that comes before the answer wins (holds).
      const ticket = acceptTicket(vtaDid)
      await client.whoAmI()
      // The yes lasts as long as this session: a removal between two approvals can't ride on an old one.
      const endYes = noteAccepted(ticket)
      try {
        const entryId =
          identity.entryId ??
          (await ensureSignInVaultEntry(communityDid, { did, contextId, signingKeyId: `${did}#key-0` }, deps))
        const signer = { vta: deps.vta, resolveDid: deps.resolveDid, keys, clock }
        const persona = { did, entryId, communityDid, vtaDid }
        return await use((document) => signAsIdentity(signer, persona, document)).catch((error) => {
          throw new FromUse(error)
        })
      } finally {
        endYes?.()
      }
    })
  } catch (error) {
    if (error instanceof FromUse) throw error.error
    noteIfRefused(error, identity.vtaDid)
    throw error instanceof NotAllowed ? error : identitySignErrorFrom(error)
  }
}
