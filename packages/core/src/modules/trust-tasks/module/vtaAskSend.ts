/**
 * Sending a "which VTA?" answer (vtaAsk.ts) from a one-time address.
 *
 * The answer never comes from one of the person's identities. For each answer Keyring makes a fresh `did:peer` on
 * the site's own mediator (the one the site's code names), opens a session as it, sends the one message, waits a
 * moment for the mediator to refuse it, and closes the session. The site learns the VTA's address and nothing else
 * about the person.
 *
 * Bounded from start to end ({@link VTA_ASK_LIMIT_MS}): the screen waits on this, and must never wait for ever. No
 * delivery fence is asked for after the message: on a lab run the message reached the site, but sending the fence
 * (which reopens a socket the mediator had closed) never ended, and the screen stayed on its spinner.
 *
 * Like shared connect's one-time addresses, the new DID stays in the wallet afterwards; nothing uses it again.
 *
 * @module trust-tasks/module/vtaAskSend
 */
import { utils } from '@credo-ts/core'
import type { Agent } from '@credo-ts/core'

import { createEncounterDid } from './sharedConnectEncounter'
import { resolveVtiMediator, vtiClientIdentityFromDid, VtiMediatorSession } from './VtiMediatorTransport'

/** How long to wait, after the message has left, for our mediator to refuse it before calling it sent. */
export const VTA_ASK_SEND_WAIT_MS = 3_000

/** The most the whole send may take: finding the mediator, opening the session, sending. Then it has failed. */
export const VTA_ASK_LIMIT_MS = 25_000

/** `work`, or a failure once `ms` have passed without it ending. */
function withinLimit<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`vtaAsk: the answer was not sent within ${ms} ms`)), ms)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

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
  options: { expiresInSec: number; limitMs?: number }
): Promise<void> {
  let session: VtiMediatorSession | undefined
  try {
    await withinLimit(
      openAndSend(agent, siteDid, type, body, options.expiresInSec, (opened) => (session = opened)),
      options.limitMs ?? VTA_ASK_LIMIT_MS
    )
  } finally {
    await session?.stop().catch(() => undefined)
  }
}

/** The send itself: the mediator, a one-time address on it, its session, and the one message. */
async function openAndSend(
  agent: Agent,
  siteDid: string,
  type: string,
  body: Record<string, unknown>,
  expiresInSec: number,
  opened: (session: VtiMediatorSession) => void
): Promise<void> {
  const mediatorDid = await siteMediatorDid(agent, siteDid)
  if (!mediatorDid) throw new Error('vtaAsk: the site names no mediator')
  const mediator = await resolveVtiMediator(agent, mediatorDid)
  const oneTime = await createEncounterDid(agent, mediator, { tsp: false })
  const session = new VtiMediatorSession(agent, await vtiClientIdentityFromDid(agent, oneTime), mediator, {
    owner: 'vta-ask',
  })
  // Known to the caller at once, so the session is stopped even when what follows never ends.
  opened(session)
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
      expires_time: now + expiresInSec,
      body,
    },
    // No fence: its send can reopen a closed socket and never end. A refusal from our mediator still comes back.
    { fence: false, withinMs: VTA_ASK_SEND_WAIT_MS }
  )
}
