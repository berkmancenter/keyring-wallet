/**
 * Answering a "which VTA?" code (vtaAskFlow.ts): read it for the screen, and on Yes send the site the address of the
 * VTA this phone is linked to.
 *
 * - **Read:** the link reader checks the code offline (its type, a `did:peer` sender, a one-time id, an expiry at
 *   most 10 minutes ahead). Nothing is sent while the person reads the question.
 * - **Yes:** the code is read again (it may have expired while the question was open), then one message goes to the
 *   site's `did:peer`: `{ id, vtaDid }`, of type {@link VTA_ASK_ANSWER_TYPE}. It is sent from a one-time address
 *   made for this answer alone (vtaAskSend.ts), never from one of the person's identities, so nothing else about
 *   the person reaches the site.
 * - **Once per code:** the phone keeps each answered code's id until the code expires, so scanning the same code
 *   again cannot send a second answer. A send that fails frees its id, so the person can try again.
 * - **No:** nothing is sent. The code expires on the site's side.
 *
 * Telling a site the wrong VTA does no harm: the site can do nothing at that VTA until the person approves it there
 * in the next step (the number check and Approve).
 *
 * The sending is passed in ({@link VtaAskDeps}), so this is tested without a network.
 *
 * @module trust-tasks/module/vtaAsk
 */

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
}

export type VtaAskPreviewResult =
  | { kind: 'ready'; preview: VtaAskPreview }
  | { kind: 'say'; ui: Exclude<TriggerUi, 'pass-on'> }

/** How a Yes ended. */
export type VtaAskSendResult =
  | { kind: 'sent' }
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

/** The answer's body: the code's one-time id and the VTA's DID, nothing else. */
export const vtaAskAnswer = (id: string, vtaDid: string): Record<string, unknown> => ({ id, vtaDid })

/** The reader's verdict on a "which VTA?" code: its fields when it is one this build carries through, else the words. */
function readVtaAsk(
  link: string,
  now: number
): { ok: true; from: string; id: string; exp: number; label?: string } | { ok: false; ui: TriggerUi } {
  const result = readTrigger(link, { now })
  const action = triggerAction(result)
  if (action.kind === 'say') return { ok: false, ui: action.ui }
  if (action.flow !== 'vta-ask' || action.trigger.exp === null) return { ok: false, ui: 'invalid' }
  const { from, id, exp, label } = action.trigger
  return { ok: true, from, id, exp, ...(label ? { label } : {}) }
}

const nowSeconds = () => Math.floor(Date.now() / 1000)

/** Read a "which VTA?" code for the question. Offline: nothing is sent. */
export function previewVtaAsk(link: string, now: number = nowSeconds()): VtaAskPreviewResult {
  const read = readVtaAsk(link, now)
  if (!read.ok) return { kind: 'say', ui: read.ui === 'pass-on' ? 'invalid' : read.ui }
  return {
    kind: 'ready',
    preview: { didShort: didPrefix(read.from), exp: read.exp, ...(read.label ? { label: read.label } : {}) },
  }
}

/** The person said Yes: read the code again and send the site the VTA's address. */
export async function answerVtaAsk(link: string, deps: VtaAskDeps): Promise<VtaAskSendResult> {
  const now = (deps.now ?? nowSeconds)()
  const read = readVtaAsk(link, now)
  if (!read.ok) return read.ui === 'expired' ? { kind: 'expired' } : { kind: 'invalid' }
  const vtaDid = deps.vtaDid()
  if (!vtaDid) return { kind: 'no-vta' }
  // Kept before sending, so a second scan of the same code cannot send while the first is on its way.
  if (await deps.used.has(read.id, now)) return { kind: 'used' }
  await deps.used.add(read.id, read.exp, now)
  try {
    // The message lives no longer than the code: an answer that arrives after it is of no use to the site.
    await deps.sendOnce(read.from, VTA_ASK_ANSWER_TYPE, vtaAskAnswer(read.id, vtaDid), {
      expiresInSec: Math.max(1, read.exp - now),
    })
    return { kind: 'sent' }
  } catch {
    // Not sent: the id is free again, so the person can scan the code and try once more.
    await deps.used.remove(read.id).catch(() => undefined)
    return { kind: 'failed' }
  }
}
