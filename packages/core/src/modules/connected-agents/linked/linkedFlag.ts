/**
 * The developer switch for linked agents (plan §11 Q11; docs/plans/agent-connect-plan/2026-12-01-bam-3.md section 1):
 * one row for an agent that holds both an agent-connect record and an HCP connection, once a verified link joins them.
 * Off by default, in every build. Off means the AI agents screen draws both kinds of record as it does today.
 *
 * A module-level switch, like `d63Flag`: the Developer screen's row sets it.
 *
 * @module connected-agents/linked/linkedFlag
 */

let linkedAgentsEnabled = false

/** Turn linked agents on or off (developer setting). */
export function setLinkedAgentsEnabled(enabled: boolean): void {
  linkedAgentsEnabled = enabled
}

/** Whether linked agents are on. */
export function isLinkedAgentsEnabled(): boolean {
  return linkedAgentsEnabled
}
