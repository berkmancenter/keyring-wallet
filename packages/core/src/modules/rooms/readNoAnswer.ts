/**
 * Whether a room read's failure says that nobody answered it, and nothing else. Only these, by name: anything else is
 * an answer, or may be one.
 *
 * - `VtaNoAnswer`: the member's agent did not answer in time (the app not running for part of it included);
 * - `VtaTaskDropped`: the task was dropped before it was sent;
 * - `VtiSentNoAnswer`: the community did not answer;
 * - `RoomsNoAnswer`: the rooms were listed short, and only of communities that did not answer. It says so of a room of
 *   one of those only ({@link silentCommunities}): another room is not among what its own community listed;
 * - `RoomsUnavailable` marked `noAnswer`: no community answered for the rooms;
 * - `DeviceActionRefused` with reason `unreachable`: the agent could not be reached.
 *
 * @module rooms/readNoAnswer
 */
const NO_ANSWER: ReadonlySet<string> = new Set(['VtaNoAnswer', 'VtaTaskDropped', 'VtiSentNoAnswer', 'RoomsNoAnswer'])

export function nobodyAnswered(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  if (NO_ANSWER.has(error.name)) return true
  if (error.name === 'RoomsUnavailable') return (error as Error & { noAnswer?: unknown }).noAnswer === true
  return error.name === 'DeviceActionRefused' && (error as Error & { reason?: unknown }).reason === 'unreachable'
}

/** The communities a failure says nothing was heard from, when it is of those alone; undefined when it is of everyone. */
export function silentCommunities(error: unknown): readonly string[] | undefined {
  if (!(error instanceof Error) || error.name !== 'RoomsNoAnswer') return undefined
  const { communities } = error as Error & { communities?: unknown }
  return Array.isArray(communities) ? communities.filter((did): did is string => typeof did === 'string') : []
}
