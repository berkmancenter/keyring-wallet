/**
 * The words for an agent action that did not fully happen (ac's #1122 obligation 1): each failure code an action
 * returns, mapped to the line the screen draws in place of the control it spends. The keys and their words are the
 * views' (`components/AgentActionNotice.tsx`); this map is the logic's.
 *
 * It is total by type: the table is a `Record` over every code `actions.ts` (`ActionFailure`) and `keepConnected.ts`
 * (`KeepConnectedResult`) can return, so a new code is a type error here, never a silent fallback. Each code means one
 * thing wherever it appears, so the shared `Action*` lines serve every action that returns it; the few that depend on
 * the action (a VDC not issued after Extend or Keep it connected) are chosen by the action.
 *
 * Null means "keep the screen as it is": only `retryPending` answering `unreachable`, whose line and "Try again" the
 * plan settles (§6: "Doesn't have "<memory>" yet." with "Try again"; "a failed retry keeps the line").
 *
 * @module connected-agents/actionLine
 */
import type { ActionFailure } from './actions'
import type { AgentActionLine, AgentActionLineKey, AgentActionName } from './components/AgentActionNotice'
import type { KeepConnectedResult } from './keepConnected'

/** Every code an agent action can fail with. */
export type AgentActionCode = ActionFailure | Extract<KeepConnectedResult, { ok: false }>['code']

/** What each code means, whichever action returned it. `vdc` is told by the action (Extend or Keep it connected). */
const BY_CODE: Record<Exclude<AgentActionCode, 'vdc'>, AgentActionLineKey> = {
  noRecord: 'ActionGone',
  notOffered: 'ActionNotOffered',
  notListed: 'ActionNotListed',
  expired: 'ActionExpired',
  // Not "couldn't reach": `unreachable` also covers a write that was sent and not answered, so only "didn't confirm"
  // is true in every case.
  unreachable: 'ActionNotConfirmed',
  notApplied: 'ActionNotApplied',
  // The memories changed and the capability change with them did not. Until the views have a line of their own for
  // it, the shared "not applied" line: the VTA does not show the whole change.
  capabilitiesNotApplied: 'ActionNotApplied',
  lastMemory: 'RestoreLastMemory',
  revokeUnavailable: 'RemoveNotAvailable',
  revokeNotConfirmed: 'RemoveNotConfirmed',
  goneUnproven: 'RemoveGoneUnproven',
  otherVta: 'RemoveOtherVta',
  notSaved: 'KeepNotSaved',
  notRecorded: 'KeepNotRecorded',
}

/**
 * The line for `action` failing with `code`, carrying the agent's name for the lines whose words take it (a line
 * whose words do not ignores it); null where the screen keeps what it shows (`retryPending`'s `unreachable`).
 */
// Only retryPending can answer with no line (an unreachable retry keeps what the screen shows), so every other action's
// line is typed as present: a caller drawing one never needs a fallback for a null that cannot come.
export function agentActionLine(
  action: Exclude<AgentActionName, 'retryPending'>,
  code: AgentActionCode,
  name?: string
): AgentActionLine
export function agentActionLine(action: AgentActionName, code: AgentActionCode, name?: string): AgentActionLine | null
export function agentActionLine(action: AgentActionName, code: AgentActionCode, name?: string): AgentActionLine | null {
  if (action === 'retryPending' && code === 'unreachable') return null
  // A memory change the VTA answered, where the memories the entry reads back are not as asked: trying again is the
  // right advice, and it is the one case with words of its own. A change the VTA did not confirm (`unreachable`) keeps the shared
  // line, which is true whether or not the change landed.
  if ((action === 'addMemory' || action === 'removeMemory') && code === 'notApplied') {
    return name === undefined ? { key: 'MemoriesNotChanged' } : { key: 'MemoriesNotChanged', name }
  }
  // The Remove line names a removal; any other action on such a record is told as not available.
  const key: AgentActionLineKey =
    code === 'vdc'
      ? action === 'keepConnected'
        ? 'KeepNoCredential'
        : 'ExtendNoCredential'
      : code === 'otherVta' && action !== 'remove'
        ? 'ActionNotOffered'
        : BY_CODE[code]
  return name === undefined ? { key } : { key, name }
}

/**
 * The line for an action's result, or undefined when it succeeded or the screen keeps what it shows. A promise that
 * threw is told as not confirmed: the action may have reached the VTA, and nothing says it did not.
 */
export async function lineOfAction(
  action: AgentActionName,
  run: Promise<{ ok: true } | { ok: false; code: AgentActionCode }>,
  name?: string
): Promise<AgentActionLine | undefined> {
  try {
    const result = await run
    return result.ok ? undefined : (agentActionLine(action, result.code, name) ?? undefined)
  } catch {
    return { key: 'ActionNotConfirmed' }
  }
}
