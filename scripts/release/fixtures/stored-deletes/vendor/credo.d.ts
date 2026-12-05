// A stand-in for Credo's record API: the test's sink (storedDeletes.test.mjs passes it in place of SINKS).
export declare class GenericRecordsApi {
  delete(record: unknown): Promise<void>
  deleteById(id: string): Promise<void>
  save(record: unknown): Promise<void>
  findAll(): Promise<unknown[]>
}
