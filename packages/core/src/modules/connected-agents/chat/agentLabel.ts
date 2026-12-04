/**
 * How a log line names an agent: "agent 1", "agent 2", in the order they are first named since the app started. It
 * tells the lines of two agents apart and says nothing of who they are. Kept in memory only: after a restart the same
 * agent may have another number. Not cleared when the wallet locks, so a log that spans a lock still names each agent
 * one way; the map holds no more than the chat's own records in memory do.
 */
const numbers = new Map<string, number>()

export function agentLabel(agentId: string): string {
  let n = numbers.get(agentId)
  if (n === undefined) numbers.set(agentId, (n = numbers.size + 1))
  return `agent ${n}`
}

/** For tests: a new launch, with no agent named yet. */
export function agentLabelsForTests(): void {
  numbers.clear()
}
