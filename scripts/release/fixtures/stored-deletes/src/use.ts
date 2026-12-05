import type { GenericRecordsApi } from '../vendor/credo'
import type { ConnectionRecords } from './ports'
import { forgetAll, IntentStore, MemoryConnectionStore, AgentConnectionStore } from './stores'

// Each call sits on its own line; storedDeletes.test.mjs names the lines by their text.
export async function use(
  records: GenericRecordsApi,
  ports: { connections: ConnectionRecords },
  memory: MemoryConnectionStore,
  store: AgentConnectionStore,
  intents: IntentStore,
  agent: any, // eslint-disable-line @typescript-eslint/no-explicit-any
  id: string
): Promise<void> {
  const m = new Map<string, number>()
  m.delete('k') // A
  const s = new Set<number>()
  s.delete(1) // B
  forgetAll() // C
  await ports.connections.remove(id) // D
  await memory.remove(id) // E
  await ports.connections.remove(id) // tier-exempt(deletes stored records): the row was never shown, a test case
  await ports.connections.remove(id) // tier-exempt(deletes stored record): a wrong flag name is no exemption
  await intents.remove(id) // H
  await agent.modules.didcomm.connections.deleteById(id) // I
  await records.deleteById(id) // J
  await store.saveAll([]) // K
}
