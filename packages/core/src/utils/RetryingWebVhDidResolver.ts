import { DidDocument, Kms, type AgentContext, type DidResolutionResult } from '@credo-ts/core'
import { WebVhDidResolver } from '@credo-ts/webvh'
import { resolveDID } from 'didwebvh-ts'

/**
 * `did:webvh` resolution that checks the log is the DID's own, and retries a `421 Misdirected Request`.
 *
 * **The log's SCID.** A `did:webvh` names its SCID, and the SCID is a hash of the log's first entry. A document is
 * returned only when the log's SCID is the DID's, the document's own `id` carries that SCID, and the log does not end
 * deactivated. Anything else is refused as an invalid DID, whatever the library answered.
 *
 * **421.** A 421 means the client sent the request on a connection it opened for another host behind the same
 * certificate and address (HTTP/2 coalescing), and the server wants it on a fresh one — RFC 9110 §15.5.20 allows the
 * retry. iOS coalesces across hosts that share a wildcard certificate, so a lab whose DIDs live on several
 * `*.ngrok.app` hosts meets it intermittently: on 2026-09-22 it failed a persona mint at "Unable to resolve did
 * document … HTTP error! status: 421", the same fault the status-list fetch already retries. `didwebvh-ts` does its
 * own fetching and reports the status only in its message, so that is what is read here.
 *
 * Credo's own resolver answers only the document, so the call it makes is made here, with the same signature check
 * (the agent's KMS) and the same answers for a failure.
 */
export class RetryingWebVhDidResolver extends WebVhDidResolver {
  public async resolve(agentContext: AgentContext, did: string): Promise<DidResolutionResult> {
    const first = await resolveChecked(agentContext, did)
    if (!isMisdirected(first)) return first
    agentContext.config.logger.debug(`did:webvh resolution of ${did} was misdirected (421); retrying once`)
    return resolveChecked(agentContext, did)
  }
}

export function isMisdirected(result: DidResolutionResult): boolean {
  const message = result.didResolutionMetadata?.message
  return !result.didDocument && typeof message === 'string' && /\bstatus:? 421\b/.test(message)
}

/** The SCID a `did:webvh:<scid>:<host>…` names, or undefined. */
function scidOf(did: unknown): string | undefined {
  if (typeof did !== 'string') return undefined
  const parts = did.split('#')[0].split(':')
  return parts[0] === 'did' && parts[1] === 'webvh' && parts[2] ? parts[2] : undefined
}

/** Why a resolved log is not `did`'s own, or undefined when it is. */
export function logProblem(did: string, doc: { id?: unknown }, resolvedMeta: unknown): string | undefined {
  const meta = (resolvedMeta ?? {}) as { scid?: unknown; deactivated?: unknown }
  const scid = scidOf(did)
  if (!scid || meta.scid !== scid) return 'the DID log does not belong to this DID'
  if (scidOf(doc.id) !== scid) return 'the DID document does not belong to this DID'
  if (meta.deactivated === true) return 'the DID is deactivated'
  return undefined
}

const failure = (did: string, error: string, detail: string): DidResolutionResult => ({
  didDocument: null,
  didDocumentMetadata: {},
  didResolutionMetadata: { error, message: `resolver_error: Unable to resolve did '${did}': ${detail}` },
})

/** The log's signatures, checked with the agent's KMS (as Credo's own `WebVhDidCrypto` does). */
const kmsVerifier = (agentContext: AgentContext) => ({
  async verify(signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array): Promise<boolean> {
    try {
      const kms = agentContext.dependencyManager.resolve(Kms.KeyManagementApi)
      const publicJwk = Kms.PublicJwk.fromPublicKey({ kty: 'OKP', crv: 'Ed25519', publicKey })
      const { verified } = await kms.verify({
        key: { publicJwk: publicJwk.toJson() },
        algorithm: 'EdDSA',
        signature,
        data: message,
      })
      return verified
    } catch (error) {
      agentContext.config.logger.error('KMS verification failed:', { error })
      return false
    }
  },
})

async function resolveChecked(agentContext: AgentContext, did: string): Promise<DidResolutionResult> {
  try {
    const { doc, meta } = await resolveDID(did, { verifier: kmsVerifier(agentContext) })
    if (!doc) {
      const error = meta.error && /not_?found/i.test(meta.error) ? 'notFound' : 'invalidDid'
      return failure(did, error, meta.problemDetails?.detail ?? meta.error ?? 'no did document returned')
    }
    const problem = logProblem(did, doc, meta)
    if (problem) return failure(did, 'invalidDid', problem)
    return { didDocument: DidDocument.fromJSON(doc), didDocumentMetadata: {}, didResolutionMetadata: {} }
  } catch (error) {
    agentContext.config.logger.error(`Error resolving DID ${did}: ${error}`)
    return failure(did, 'notFound', String(error))
  }
}
