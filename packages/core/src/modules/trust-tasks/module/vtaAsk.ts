/**
 * Answering a "which VTA?" code (vtaAskFlow.ts): read it for the screen, and on Yes send the site the address of the
 * VTA this phone is linked to.
 *
 * - **Read:** the link reader checks the code offline (its type, a `did:peer` sender, a one-time id, an expiry at
 *   most 10 minutes ahead). Nothing is sent while the person reads the question.
 * - **Yes:** the code is read again (it may have expired while the question was open), then one message goes to the
 *   site's `did:peer`, authcrypted from the person's signed-in identity and forwarded through the mediators:
 *   `{ id, vtaDid }`, of type {@link VTA_ASK_ANSWER_TYPE}. Nothing else about the person is in it.
 * - **No:** nothing is sent. The code expires on the site's side.
 *
 * Telling a site the wrong VTA does no harm: the site can do nothing at that VTA until the person approves it there
 * in the next step (the number check and Approve).
 *
 * The sending is passed in ({@link VtaAskDeps}), so this is tested without a network.
 *
 * @module trust-tasks/module/vtaAsk
 */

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
  /** The message could not be sent (no connection, or the mediator could not be reached). */
  | { kind: 'failed' }

export type VtaAskDeps = {
  /** The VTA this phone is linked to, or undefined. */
  vtaDid: () => string | undefined
  /** Send one message to a DID without waiting for an answer (the signed-in identity's `vtiAgent.send`). */
  send: (toDid: string, type: string, body: Record<string, unknown>, options: { expiresInSec: number }) => Promise<void>
  /** Now, in seconds since the epoch. */
  now?: () => number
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
  try {
    // The message lives no longer than the code: an answer that arrives after it is of no use to the site.
    await deps.send(read.from, VTA_ASK_ANSWER_TYPE, vtaAskAnswer(read.id, vtaDid), {
      expiresInSec: Math.max(1, read.exp - now),
    })
    return { kind: 'sent' }
  } catch {
    return { kind: 'failed' }
  }
}
