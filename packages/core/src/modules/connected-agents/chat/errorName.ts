/** What a log line says of a failure: its error's name. Never its words, which can hold an identifier or an address. */
export const errorName = (error: unknown): string => (error instanceof Error ? error.name : typeof error)
