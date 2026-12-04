/**
 * A `fetch` that goes to the address asked and to no other: a redirect ends it. React Native's own follows redirects
 * whatever it is asked.
 *
 * @module trust-tasks/vtcApprover/strictFetch
 */
export type StrictResponse = { text: () => Promise<string>; redirected?: boolean }
export type StrictFetch = (
  url: string,
  init: {
    method: 'POST'
    headers: Record<string, string>
    body: string
    redirect: 'error'
    credentials: 'omit'
    signal: AbortSignal
  }
) => Promise<StrictResponse>

/** Read when it is used, never at import: importing @bifold/core must not touch a native module. */
export function strictFetch(): StrictFetch {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return (require('expo/fetch') as { fetch: StrictFetch }).fetch
}
