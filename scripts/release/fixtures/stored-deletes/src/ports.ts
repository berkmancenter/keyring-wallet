// A port typed by an interface that no store says it implements: the stores below match it by shape.
export interface ConnectionRecords {
  remove(id: string): Promise<void>
}
