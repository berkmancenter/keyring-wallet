/**
 * Sending a "which VTA?" answer (vtaAsk.ts) from a one-time address.
 *
 * The answer never comes from one of the person's identities. For each answer Keyring makes a fresh `did:peer` on
 * the site's own mediator (the one the site's code names), opens a session as it, sends the one message, waits for
 * the mediator to take it, and closes the session. The site learns the VTA's address and nothing else about the
 * person.
 *
 * Like shared connect's one-time addresses, the new DID stays in the wallet afterwards; nothing uses it again.
 *
 * @module trust-tasks/module/vtaAskSend
 */
import { utils } from '@credo-ts/core'
import type { Agent } from '@credo-ts/core'

import { createEncounterDid } from './sharedConnectEncounter'
import { resolveVtiMediator, vtiClientIdentityFromDid, VtiMediatorSession } from './VtiMediatorTransport'

/** How long to wait for the mediator to take the answer before calling it sent anyway (it did not refuse it). */
export const VTA_ASK_SEND_WAIT_MS = 10_000

/** The mediator a peer's DID document names in its DIDComm service, by DID, or undefined. */
export async function siteMediatorDid(agent: Agent, siteDid: string): Promise<string | undefined> {
  const doc = await agent.dids.resolveDidDocument(siteDid)
  const services = (doc.service ?? []) as { type?: unknown; serviceEndpoint?: unknown }[]
  const isDidComm = (s: { type?: unknown }) =>
    [s.type].flat().some((t) => String(t) === 'DIDCommMessaging' || String(t) === 'dm')
  return services
    .filter(isDidComm)
    .flatMap((s) => (Array.isArray(s.serviceEndpoint) ? s.serviceEndpoint : [s.serviceEndpoint]))
    .map((e) => (typeof e === 'string' ? e : (e as { uri?: string } | undefined)?.uri))
    .find((uri): uri is string => typeof uri === 'string' && uri.startsWith('did:'))
}

/**
 * Send one message to the site from a one-time address made for it alone. Throws when the site names no mediator,
 * the mediator cannot be reached, or it refuses the message.
 */
export async function sendFromOneTimeAddress(
  agent: Agent,
  siteDid: string,
  type: string,
  body: Record<string, unknown>,
  options: { expiresInSec: number }
): Promise<void> {
  const mediatorDid = await siteMediatorDid(agent, siteDid)
  if (!mediatorDid) throw new Error('vtaAsk: the site names no mediator')
  const mediator = await resolveVtiMediator(agent, mediatorDid)
  const oneTime = await createEncounterDid(agent, mediator, { tsp: false })
  const session = new VtiMediatorSession(agent, await vtiClientIdentityFromDid(agent, oneTime), mediator, {
    owner: 'vta-ask',
  })
  try {
    await session.start()
    const now = Math.floor(Date.now() / 1000)
    await session.sendToSettled(
      siteDid,
      {
        id: `urn:uuid:${utils.uuid()}`,
        typ: 'application/didcomm-plain+json',
        type,
        from: oneTime,
        to: [siteDid],
        created_time: now,
        expires_time: now + options.expiresInSec,
        body,
      },
      { withinMs: VTA_ASK_SEND_WAIT_MS }
    )
  } finally {
    await session.stop().catch(() => undefined)
  }
}
