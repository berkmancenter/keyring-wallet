/**
 * Sending a document to the community it was made for, and reading its answer as it was received.
 *
 * Sign-in's `httpsPost` answers JSON already read; here the text is read, so that `readExactJson` sees what came.
 *
 * @module trust-tasks/vtcApprover/communityPost
 */
import type { Agent } from '@credo-ts/core'

import { SIGN_IN_POST_TIMEOUT_MS, tasksUrl, TRUST_TASK_HTTPS, type SignInDidDocument } from '../module/oobSignIn'
import { serviceEndpointOfType } from '../module/triggerLink'

import { readExactJson } from './exactJson'
import type { ApproverKeys } from './approverKey'
import { assertStillAllowed } from './gate'
import { aboutSigned, NotSigned, spendSigned, type SignedDocument } from './signedDocument'
import { strictFetch, type StrictFetch, type StrictResponse } from './strictFetch'

export type NotSentReason =
  /** Addressed to another community than the one it was made for. */
  | 'otherCommunity'
  /** The community's own document could not be read, or cannot be verified. */
  | 'communityUnread'
  /** The community publishes no address to send to. */
  | 'noAddress'
  /** This phone has no way to send to one address only. */
  | 'noStrictSender'

/** Certain: nothing left the phone. */
export class NotSent extends Error {
  constructor(readonly reason: NotSentReason) {
    super(`not sent to the community: ${reason}`)
    this.name = 'NotSent'
  }
}

/**
 * It may have reached the community, and the community may have acted on it: the answer did not come, was not the
 * community's, or could not be read. Never said as "not sent", or as a reason to simply try again.
 */
export class OutcomeUnknown extends Error {
  constructor(readonly because: unknown) {
    super('sent to the community; what came of it is not known')
    this.name = 'OutcomeUnknown'
  }
}

/** How long a community's document is waited for. */
export const READ_COMMUNITY_TIMEOUT_MS = 15_000

/** `work`, or a throw of `late` once the time is up. Leaves no timer behind. */
async function inTime<T>(work: Promise<T>, ms: number, late: () => unknown): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const time = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(late()), ms)
  })
  try {
    return await Promise.race([work, time])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Reads a community's DID document afresh. Only a `did:webvh`: its resolver answers a document only when its log
 * verifies. Never from the cache, which keeps an answer for minutes, nor from this wallet's own records.
 */
export class CommunityReader {
  constructor(private readonly agent: Agent) {}

  async read(communityDid: string): Promise<SignInDidDocument> {
    if (!communityDid.startsWith('did:webvh:')) throw new NotSent('communityUnread')
    const resolved = this.agent.dids.resolve(communityDid, {
      useCache: false,
      persistInCache: false,
      useLocalCreatedDidRecord: false,
    })
    const unread = () => new NotSent('communityUnread')
    const { didDocument } = await inTime(resolved, READ_COMMUNITY_TIMEOUT_MS, unread).catch(() => {
      throw unread()
    })
    if (!didDocument) throw unread()
    return didDocument.toJSON() as SignInDidDocument
  }
}

export type Sending = {
  communities: CommunityReader
  keys: ApproverKeys
  clock?: () => number
}

/**
 * POST a signed document, once, to the community it was made for, at the address its own document publishes now; the
 * answer, error documents included. The answer is only what came: whoever reads it checks that the community signed
 * it. `NotSent` and what the gate throws are certain; after sending begins, any failure is an {@link OutcomeUnknown}.
 */
export async function sendToTheCommunity(
  document: SignedDocument,
  { communities, keys, clock = Date.now }: Sending
): Promise<unknown> {
  const about = aboutSigned(document)
  if (!about) throw new NotSigned()
  if (document.recipient !== about.communityDid) throw new NotSent('otherCommunity')
  if (!(communities instanceof CommunityReader)) throw new TypeError('a community is read by CommunityReader')
  const community = await communities.read(about.communityDid)
  if (community.id !== about.communityDid) throw new NotSent('communityUnread')
  const base = serviceEndpointOfType(community, TRUST_TASK_HTTPS)
  if (!base) throw new NotSent('noAddress')
  const url = tasksUrl(base)
  const body = JSON.stringify(document)
  let send: StrictFetch
  try {
    send = strictFetch()
  } catch {
    throw new NotSent('noStrictSender')
  }
  // Last, with nothing awaited between it and sending.
  await assertStillAllowed(about, keys, clock)
  if (!spendSigned(document)) throw new NotSigned()

  const controller = new AbortController()
  const exchange = async () => {
    const response: StrictResponse = await send(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      redirect: 'error',
      credentials: 'omit',
      signal: controller.signal,
    })
    if (response.redirected) throw new Error('redirected')
    return readExactJson(await response.text())
  }
  try {
    // Its own time, over reading too: a body that breaks off need never end.
    return await inTime(exchange(), SIGN_IN_POST_TIMEOUT_MS, () => {
      controller.abort()
      return new Error('no answer in time')
    })
  } catch (error) {
    throw new OutcomeUnknown(error)
  }
}
