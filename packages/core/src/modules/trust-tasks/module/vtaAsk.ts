/**
 * Answering a "which VTA?" code (vtaAskFlow.ts): read it for the screen, and on Yes send the site the address of the
 * VTA this phone is linked to.
 *
 * - **Read:** the link reader checks the code offline (its type, a `did:peer` sender, a one-time id, an expiry at
 *   most 10 minutes ahead). Nothing is sent while the person reads the question.
 * - **Yes:** the code is read again (it may have expired while the question was open), then one message goes to the
 *   site's `did:peer`: `{ id, vtaDid, decision: 'yes' }`, of type {@link VTA_ASK_ANSWER_TYPE}. It is sent from a one-time address
 *   made for this answer alone (vtaAskSend.ts), never from one of the person's identities, so nothing else about
 *   the person reaches the site.
 * - **Once per code:** the phone keeps each answered code's id until the code expires, so scanning the same code
 *   again cannot send a second answer. A send that fails frees its id, so the person can try again.
 * - **No:** the site is told no, and nothing else: `{ id, decision: 'no' }`, from a one-time address too, so it can
 *   stop waiting. If that cannot be sent, the code simply expires on the site's side.
 * - **One scan for an agent:** a code may also name the agent the site connects, by its `did:key` in `_agent`, with the
 *   agent's request id (a lower-case v4 UUID) as the code's `_id`. Then, once the address is sent, the answer carries
 *   the HCP connect link for that agent and request ({@link hcpConnectLink}), and the screen goes straight on to
 *   "Connect an agent": the name, the number, Approve. The site's agent sends its request to the VTA as soon as it
 *   has the address. What the site is sent is the same either way: `{ id, vtaDid, decision: 'yes' }`, nothing else.
 *   The code's name for the site (`_label`) and its word that the site is a website (`_c=site`) go on with the link
 *   to that screen: the name only as a suggestion the person can change, and `_c=site` as the code's own word, which
 *   that screen carries. A code without `_c=site` (the plugin's, for an AI agent) goes on as an agent.
 *
 * Telling a site the wrong VTA does no harm: the site can do nothing at that VTA until the person approves it there
 * in the next step (the number check and Approve).
 *
 * The sending is passed in ({@link VtaAskDeps}), so this is tested without a network.
 *
 * @module trust-tasks/module/vtaAsk
 */

import { hcpConnectLink, readHcpConnectLink } from '../../connected-agents/hcp/connectLink'
import { PersistentStorage } from '../../../services/storage'

import { didPrefix } from './didPrefix'
import { readTrigger, triggerAction, type TriggerUi } from './triggerLink'
import { VTA_ASK_ANSWER_TYPE } from './vtaAskFlow'

/** What the screen shows before the person answers. */
export type VtaAskPreview = {
  /** The site's name, as the site wrote it: sanitised by the reader, never checked. */
  label?: string
  /** The site's `did:peer`, shortened for the screen. */
  didShort: string
  /** When the code stops working, in seconds since the epoch. */
  exp: number
  /** The code also names an agent to connect: after Yes, the screen goes on to "Connect an agent". */
  connectsAgent?: boolean
}

export type VtaAskPreviewResult =
  | { kind: 'ready'; preview: VtaAskPreview }
  | { kind: 'say'; ui: Exclude<TriggerUi, 'pass-on'> }

/** How a Yes ended. */
export type VtaAskSendResult =
  /**
   * Sent. `hcpLink`: the code also names an agent, and this is its HCP connect link, for "Connect an agent"; with it,
   * `site` when the code said `_c=site`, and `label`, the name the code gave (unverified), when it gave one.
   */
  | { kind: 'sent'; hcpLink?: string; site?: true; label?: string }
  /** The code expired before Yes was pressed. */
  | { kind: 'expired' }
  /** This phone is not linked to a VTA, so there is no address to send. */
  | { kind: 'no-vta' }
  /** The code could not be read again (it should not happen: it was read for the question). */
  | { kind: 'invalid' }
  /** This code was answered already: nothing is sent again. */
  | { kind: 'used' }
  /** The message could not be sent (no connection, or the mediator could not be reached). */
  | { kind: 'failed' }

export type VtaAskDeps = {
  /** The VTA this phone is linked to, or undefined. */
  vtaDid: () => string | undefined
  /** Send one message to the site from a one-time address made for it alone (vtaAskSend.ts). */
  sendOnce: (
    siteDid: string,
    type: string,
    body: Record<string, unknown>,
    options: { expiresInSec: number }
  ) => Promise<void>
  /** The ids of codes already answered, each kept until its code expires. */
  used: UsedVtaAskIds
  /** Now, in seconds since the epoch. */
  now?: () => number
}

/** The ids of "which VTA?" codes already answered. */
export interface UsedVtaAskIds {
  has: (id: string, now: number) => Promise<boolean>
  /** Keep `id` until `exp` (seconds since the epoch). */
  add: (id: string, exp: number, now: number) => Promise<void>
  remove: (id: string) => Promise<void>
}

/** Where the phone keeps the ids it answered: a small map of id to expiry, so a restart does not forget them. */
export const USED_VTA_ASK_IDS_KEY = 'keyring.vtaAsk.usedIds'

/** The ids kept on the phone (app storage). Expired ones are dropped whenever the list is written. */
export const appUsedVtaAskIds: UsedVtaAskIds = {
  has: async (id, now) => {
    const kept = (await PersistentStorage.fetchValueForKey<Record<string, number>>(USED_VTA_ASK_IDS_KEY)) ?? {}
    return kept[id] !== undefined && kept[id] > now
  },
  add: async (id, exp, now) => {
    const kept = (await PersistentStorage.fetchValueForKey<Record<string, number>>(USED_VTA_ASK_IDS_KEY)) ?? {}
    const live = Object.fromEntries(Object.entries(kept).filter(([, until]) => until > now))
    await PersistentStorage.storeValueForKey(USED_VTA_ASK_IDS_KEY, { ...live, [id]: exp })
  },
  remove: async (id) => {
    const kept = (await PersistentStorage.fetchValueForKey<Record<string, number>>(USED_VTA_ASK_IDS_KEY)) ?? {}
    if (kept[id] === undefined) return
    const { [id]: _gone, ...rest } = kept
    await PersistentStorage.storeValueForKey(USED_VTA_ASK_IDS_KEY, rest)
  },
}

/** The answer to Yes: the code's one-time id, the VTA's DID and the decision, nothing else. */
export const vtaAskAnswer = (id: string, vtaDid: string): Record<string, unknown> => ({ id, vtaDid, decision: 'yes' })

/** The answer to No: the code's one-time id and the decision, with no VTA address. */
export const vtaAskDecline = (id: string): Record<string, unknown> => ({ id, decision: 'no' })

/** How a No ended. */
export type VtaAskDeclineResult =
  | { kind: 'declined' }
  | { kind: 'expired' }
  | { kind: 'invalid' }
  | { kind: 'used' }
  | { kind: 'failed' }

/** The value of one fragment member, decoded, or undefined (absent, twice, or not decodable). */
function fragmentValue(link: string, name: string): string | undefined {
  const at = link.indexOf('#')
  if (at === -1) return undefined
  const values = link
    .slice(at + 1)
    .split('&')
    .filter((pair) => pair.split('=')[0] === name)
    .map((pair) => pair.slice(name.length + 1))
  if (values.length !== 1) return undefined
  try {
    return decodeURIComponent(values[0])
  } catch {
    return undefined
  }
}

/**
 * The HCP connect link a code names, or undefined: its `_agent` must be an agent's `did:key` and its `_id` a lower-case
 * v4 UUID, exactly as an HCP connect link of their own would need (`readHcpConnectLink`, the one check).
 */
function hcpLinkOf(link: string, id: string): string | undefined {
  const clientVid = fragmentValue(link, '_agent')
  if (!clientVid) return undefined
  try {
    // The writer refuses (throws on) anything its reader would not read back.
    const built = hcpConnectLink({ clientVid, uuid: id })
    return readHcpConnectLink(built) ? built : undefined
  } catch {
    return undefined
  }
}

/** The reader's verdict on a "which VTA?" code: its fields when it is one this build carries through, else the words. */
function readVtaAsk(
  link: string,
  now: number
):
  | { ok: true; from: string; id: string; exp: number; label?: string; site?: true; hcpLink?: string }
  | { ok: false; ui: TriggerUi } {
  const result = readTrigger(link, { now })
  const action = triggerAction(result)
  if (action.kind === 'say') return { ok: false, ui: action.ui }
  if (action.flow !== 'vta-ask' || action.trigger.exp === null) return { ok: false, ui: 'invalid' }
  const { from, id, exp, label, site } = action.trigger
  const hcpLink = hcpLinkOf(link, id)
  return {
    ok: true,
    from,
    id,
    exp,
    ...(label ? { label } : {}),
    ...(site ? { site } : {}),
    ...(hcpLink ? { hcpLink } : {}),
  }
}

const nowSeconds = () => Math.floor(Date.now() / 1000)

/** Read a "which VTA?" code for the question. Offline: nothing is sent. */
export function previewVtaAsk(link: string, now: number = nowSeconds()): VtaAskPreviewResult {
  const read = readVtaAsk(link, now)
  if (!read.ok) return { kind: 'say', ui: read.ui === 'pass-on' ? 'invalid' : read.ui }
  return {
    kind: 'ready',
    preview: {
      didShort: didPrefix(read.from),
      exp: read.exp,
      ...(read.label ? { label: read.label } : {}),
      ...(read.hcpLink ? { connectsAgent: true } : {}),
    },
  }
}

/**
 * Send one answer for a code that was read: once per code (the id is kept before sending, so a second scan cannot
 * send while the first is on its way), from a one-time address, living no longer than the code. A send that fails
 * frees the id, so the person can scan the code and try once more.
 */
async function sendAnswer(
  read: { from: string; id: string; exp: number },
  body: Record<string, unknown>,
  deps: VtaAskDeps,
  now: number
): Promise<'sent' | 'used' | 'failed'> {
  if (await deps.used.has(read.id, now)) return 'used'
  await deps.used.add(read.id, read.exp, now)
  try {
    await deps.sendOnce(read.from, VTA_ASK_ANSWER_TYPE, body, { expiresInSec: Math.max(1, read.exp - now) })
    return 'sent'
  } catch {
    await deps.used.remove(read.id).catch(() => undefined)
    return 'failed'
  }
}

/** The person said Yes: read the code again and send the site the VTA's address. */
export async function answerVtaAsk(link: string, deps: VtaAskDeps): Promise<VtaAskSendResult> {
  const now = (deps.now ?? nowSeconds)()
  const read = readVtaAsk(link, now)
  if (!read.ok) return read.ui === 'expired' ? { kind: 'expired' } : { kind: 'invalid' }
  const vtaDid = deps.vtaDid()
  if (!vtaDid) return { kind: 'no-vta' }
  const sent = await sendAnswer(read, vtaAskAnswer(read.id, vtaDid), deps, now)
  if (sent !== 'sent') return { kind: sent }
  if (!read.hcpLink) return { kind: 'sent' }
  return {
    kind: 'sent',
    hcpLink: read.hcpLink,
    ...(read.site ? { site: read.site } : {}),
    ...(read.label ? { label: read.label } : {}),
  }
}

/** The person said No: tell the site no, so it can stop waiting. No VTA address goes with it. */
export async function declineVtaAsk(link: string, deps: VtaAskDeps): Promise<VtaAskDeclineResult> {
  const now = (deps.now ?? nowSeconds)()
  const read = readVtaAsk(link, now)
  if (!read.ok) return read.ui === 'expired' ? { kind: 'expired' } : { kind: 'invalid' }
  const sent = await sendAnswer(read, vtaAskDecline(read.id), deps, now)
  return sent === 'sent' ? { kind: 'declined' } : { kind: sent }
}
