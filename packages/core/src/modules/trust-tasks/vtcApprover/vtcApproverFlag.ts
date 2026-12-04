/**
 * The switch for approving a community's step-ups on this phone. Off unless a developer turns it on, and only ever
 * turned off by a release, whatever was saved (as sharedConnectFlag.ts).
 *
 * @module trust-tasks/vtcApprover/vtcApproverFlag
 */

/** A release sets this to `true` to turn it off for everyone. Tests that flip it must put it back. */
export const VTC_APPROVER_REMOTE_OFF: { all: boolean } = { all: false }

let enabled = false

/** Turn it on or off (developer setting). */
export function setVtcApproverEnabled(on: boolean): void {
  enabled = on
}

export const isVtcApproverEnabled = (): boolean => enabled && !VTC_APPROVER_REMOTE_OFF.all
