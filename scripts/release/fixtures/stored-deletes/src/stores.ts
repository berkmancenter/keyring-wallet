import type { GenericRecordsApi } from '../vendor/credo'

/** A store of records: its remove deletes stored records. */
export class AgentConnectionStore {
  public constructor(private readonly records: GenericRecordsApi) {}
  public async remove(id: string): Promise<void> {
    await this.records.deleteById(id)
  }
  /** Saves, and repairs duplicates on the way: it deletes, but it is not a delete. */
  public async saveAll(items: unknown[]): Promise<void> {
    for (const old of await this.records.findAll()) await this.records.delete(old)
    for (const item of items) await this.records.save(item)
  }
}

/** The same shape in memory: its remove touches a Map only. */
export class MemoryConnectionStore {
  private readonly rows = new Map<string, unknown>()
  public async remove(id: string): Promise<void> {
    this.rows.delete(id)
  }
}

/** Intents, rebuilt from the agent's record at every reconcile. */
export class IntentStore {
  public constructor(private readonly records: GenericRecordsApi) {}
  // tier-transient: an intent is rebuilt from the agent's record at the next reconcile
  public async remove(id: string): Promise<void> {
    await this.records.deleteById(id)
  }
}

const cache = new Map<string, number>()
/** In memory only. */
export function forgetAll(): void {
  cache.clear()
}
