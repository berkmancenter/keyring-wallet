/**
 * While another VTA is being added (WJR2-5FZ8): the one being left is current no more, and the screens that would say
 * "Link your VTA first" say an add is under way instead, with the way back to the VTA before.
 *
 * Which VTA that is: the controller keeps it privately (`addingFrom`), so it is named only when the phone holds
 * exactly one VTA, which can only be it. With more, no name is guessed: the screens use their no-name words.
 *
 * @module trust-tasks/screens/addingVta
 */
import type { VtaAgentState } from '../module/vtaAgent'

/**
 * Whether an add of another VTA is under way: through every step of its link (not linked, confirming, awaiting the
 * grant, showing the key, linking), until it is linked or given up. Not `agentTransition`, which says 'adding' only
 * while the link is "not linked": once an offer was scanned the screens said "Link your VTA first" again (#1446's
 * review, measured).
 */
export const addingAnotherVta = (state: Pick<VtaAgentState, 'addingAgent' | 'link'>): boolean =>
  state.addingAgent === true && state.link.kind !== 'linked'

/** The name of the VTA being left, when it is the phone's only one; otherwise undefined. */
export const vtaBeingLeft = (state: Pick<VtaAgentState, 'agents'>): string | undefined => {
  const only = state.agents?.length === 1 ? state.agents[0] : undefined
  return only?.label ? only.label : undefined
}
