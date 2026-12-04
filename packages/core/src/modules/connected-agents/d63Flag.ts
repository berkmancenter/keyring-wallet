/**
 * The developer switch for D63 pairing (sign-in style, with a number check; docs/plans/agent-connect-plan/
 * 2026-12-01-bam-4.md). Off by default, in every build. Off means today's pairing stays as it is. The default flips only
 * after D63 has worked on a real VTA.
 *
 * A module-level switch, like `agentConnectFlag`: the Developer screen's row sets it.
 *
 * @module connected-agents/d63Flag
 */

let d63PairingEnabled = false

/** Turn D63 pairing on or off (developer setting). */
export function setD63PairingEnabled(enabled: boolean): void {
  d63PairingEnabled = enabled
}

/** Whether D63 pairing is on. */
export function isD63PairingEnabled(): boolean {
  return d63PairingEnabled
}
