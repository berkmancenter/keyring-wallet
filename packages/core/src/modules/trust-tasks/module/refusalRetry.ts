/**
 * What a trust-task-error says about sending again: `retryable`, and `retryAfter`, the earliest time to do it (an RFC
 * 3339 time, a member of the payload itself, never of `details`; trust-tasks-rs 0.43 `ErrorPayload`).
 *
 * A VTA and, since VTI #2860, a community answer a client over its operation budget (VTI-TRN-029) with `unavailable`,
 * "temporarily unavailable", `retryable: true` and a `retryAfter` (vti-trust-task-server `spine.rs`, step 3a''; over
 * HTTPS it is a 503 with no `Retry-After` header). That is "busy, ask again soon", not a refusal: this is where it is
 * read, so the code that shows it can tell the two apart.
 *
 * No imports, on purpose: VtaClient and foreignApproval read it, and suites stub vtiAgent with hand-written factories.
 */
export type RefusalRetry = {
  /** The producer may send the same document again. False when the refusal does not say. */
  retryable: boolean
  /** When it may, if the refusal names a time that parses. */
  retryAfter?: string
}

/** `retryable` and `retryAfter` from a trust-task-error's payload; nothing when it carries neither. */
export function refusalRetryOf(payload: unknown): RefusalRetry {
  const p = (payload && typeof payload === 'object' ? payload : {}) as { retryable?: unknown; retryAfter?: unknown }
  const retryAfter =
    typeof p.retryAfter === 'string' && !Number.isNaN(Date.parse(p.retryAfter)) ? p.retryAfter : undefined
  return { retryable: p.retryable === true, ...(retryAfter ? { retryAfter } : {}) }
}

/** A refusal that means "busy, ask again" by what it says, never by its words: `unavailable`, or marked retryable. */
export function isBusyRefusal(error: unknown): boolean {
  if (!(error instanceof Error) || error.name !== 'VtiRefusal') return false
  const e = error as Error & { code?: unknown; retryable?: unknown }
  const code = typeof e.code === 'string' ? e.code.slice(e.code.lastIndexOf(':') + 1) : ''
  return code === 'unavailable' || e.retryable === true
}
