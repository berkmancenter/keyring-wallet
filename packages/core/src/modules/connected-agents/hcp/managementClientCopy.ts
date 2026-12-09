/**
 * The words for the Management Client card (first drafts in en, fr and pt-br): which line a refusal or a failure gets.
 * Pure, so every code has a line and none falls through to a blank.
 *
 * @module connected-agents/hcp/managementClientCopy
 */
import type { McEnsure, McError, McSetResult } from './managementClient'

export type McLine = { key: string; values?: Record<string, string | number> }

const ERROR_KEYS: Record<McError, string> = {
  alreadySet: 'ConnectedAgents.MgmtClientOther',
  fixedByProvider: 'ConnectedAgents.MgmtClientConfig',
  notEligible: 'ConnectedAgents.MgmtClientNotEligible',
  tooManyKeys: 'ConnectedAgents.MgmtClientTooMany',
  notListed: 'ConnectedAgents.MgmtClientNotListed',
  lastKey: 'ConnectedAgents.MgmtClientLastKey',
  removalPending: 'ConnectedAgents.MgmtClientRemovalPending',
  tooManyPendingRemovals: 'ConnectedAgents.MgmtClientTooManyRemovals',
  noPendingRemoval: 'ConnectedAgents.MgmtClientNoPendingRemoval',
  otherKeysListed: 'ConnectedAgents.MgmtClientOthersListed',
  other: 'ConnectedAgents.MgmtClientFailed',
}

/** The line for a `set` that did not succeed. `maxKeys` is what the VTA last said, for "at most N phones". */
export function failureLine(failure: Exclude<McSetResult, { ok: true }>, maxKeys = 8): McLine {
  if ('error' in failure) {
    return failure.error === 'tooManyKeys'
      ? { key: ERROR_KEYS.tooManyKeys, values: { max: maxKeys } }
      : { key: ERROR_KEYS[failure.error] }
  }
  if ('unreachable' in failure) return { key: 'ConnectedAgents.MgmtClientUnreachable' }
  return { key: 'ConnectedAgents.MgmtClientFailed' }
}

/** The line a result of {@link ensureManagementClient} draws above the list, or none where the list says it all. */
export function ensureLine(result: McEnsure): McLine | undefined {
  switch (result.kind) {
    case 'config':
      return { key: ERROR_KEYS.fixedByProvider }
    case 'other':
      return { key: ERROR_KEYS.alreadySet }
    case 'none':
      return { key: 'ConnectedAgents.MgmtClientNone' }
    case 'setFailed':
      return failureLine(result.failure, result.state.maxKeys)
    case 'getFailed':
      return { key: 'ConnectedAgents.MgmtClientUnreachable' }
    case 'listed':
      // This phone is the configured one: the list is fixed by the VTA's setup, so no change is offered.
      return result.state.source === 'config' ? { key: ERROR_KEYS.fixedByProvider } : undefined
    default:
      return undefined
  }
}
