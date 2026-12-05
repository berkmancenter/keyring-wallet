/**
 * The "which VTA?" code: a site that wants to ask a person's VTA for something (the HCP test site, step W9 of
 * docs/plans/agent-connect-plan/2026-12-03-bam-2.md) shows this code first, so the person does not have to paste
 * their VTA's address. Keyring reads it, asks "Tell <site> which VTA to ask?", and on Yes sends the site the
 * address of the VTA this phone is linked to (vtaAsk.ts).
 *
 * The flow is Keyring's proposal and is not in the VTI links specification. Its link names a `did:peer` of the site
 * (reached through the mediator its document names), a one-time id, an expiry of at most 10 minutes and the site's
 * name (`_label`), and may say the site is a website (`_c=site`; an AI agent's code, from the plugin, does not). On No
 * the site is told no and nothing else (`{ id, decision: 'no' }`, vtaAsk.ts), so it can stop waiting; if that cannot be
 * sent, the code simply expires.
 *
 * Its switch: on in this build, and only while agent connect is on. An update can turn it off with
 * {@link VTA_ASK_ON}; a test turns it with {@link setVtaAskEnabled}.
 *
 * Kept apart from vtaAsk.ts so triggerLink.ts can list the flow without importing the sending code.
 *
 * @module trust-tasks/module/vtaAskFlow
 */

import { isAgentConnectEnabled } from '../../connected-agents/agentConnectFlag'

import type { TriggerFlow } from './triggerLink'

/** The flow's type, as a link names it (without its version). Keyring's proposal, not registered. */
export const VTA_ASK_FLOW = 'https://link.trustoverip.org/vti/flow/vta-ask'

/**
 * The type of the answer Keyring sends, as the plugin side named it: `{ id, vtaDid, decision: 'yes' }` on Yes, and
 * `{ id, decision: 'no' }` on No. One constant, so it changes in one place.
 */
export const VTA_ASK_ANSWER_TYPE = 'keyring/hcp/vta-answer/1.0'

/** The longest a "which VTA?" code may live: 10 minutes, like a code shown on a screen for one visit. */
export const VTA_ASK_MAX_LIFETIME_SECONDS = 10 * 60

/** A "which VTA?" link's length limit, in code points: the same as shared-connect's, so it stays scannable. */
export const VTA_ASK_MAX_LINK_LENGTH = 1000

/** The flow as the link reader takes it: a `did:peer` contact, an expiry required and capped, a name read. */
export const VTA_ASK_TRIGGER_FLOW: TriggerFlow = {
  flow: 'vta-ask',
  typeBase: VTA_ASK_FLOW,
  status: 'draft',
  expRequired: true,
  allowedVidTypes: ['did:peer'],
  supported: { '0': [1] },
  implemented: true,
  readsLabel: true,
  // `_c=site`: the code says it is a website's; it goes on with the link to "Connect an agent".
  readsSite: true,
  // Its did:peer sender and its name are read only on a link that names this flow: other links read as before.
  ownLinksOnly: true,
  maxLinkLength: VTA_ASK_MAX_LINK_LENGTH,
  maxLifetimeSeconds: VTA_ASK_MAX_LIFETIME_SECONDS,
}

/** Whether this build reads "which VTA?" codes. An update sets it to false to turn the flow off for everyone. */
export const VTA_ASK_ON = true

let vtaAskEnabled = VTA_ASK_ON

/** Turn the flow on or off (tests). */
export function setVtaAskEnabled(enabled: boolean): void {
  vtaAskEnabled = enabled
}

/** Whether a "which VTA?" code is read and opens its screen: switched on, and agent connect on. */
export function isVtaAskEnabled(): boolean {
  return vtaAskEnabled && isAgentConnectEnabled()
}
