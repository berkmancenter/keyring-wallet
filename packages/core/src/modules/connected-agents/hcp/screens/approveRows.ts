/**
 * The approve screen's two readable rows (the VTA's `hcpClient` and `hcpGrantTerm` summaries), made from the effects'
 * structured detail. Each returns the VTA's summary unchanged whenever the detail does not match it, so a summary
 * this cannot improve is shown exactly as sent; nothing is ever dropped or reworded.
 *
 * @module connected-agents/hcp/screens/approveRows
 */
const RFC3339_TOKEN = /\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})/g

/**
 * The term summary with the grant's end, where it states it as a raw timestamp, in the person's own format. Only a
 * timestamp that is the same instant as the structured `expiresAt` is replaced; the rest of the VTA's words stay.
 */
export function readableTermRow(summary: string, expiresAt: string, formatTime?: (iso: string) => string): string {
  if (!formatTime) return summary
  const end = Date.parse(expiresAt)
  if (Number.isNaN(end)) return summary
  try {
    return summary.replace(RFC3339_TOKEN, (token) => {
      if (Date.parse(token) !== end) return token
      const shown = formatTime(expiresAt)
      return shown ? shown : token
    })
  } catch {
    return summary
  }
}

/**
 * The key as this screen shows it. `did:key` ids share their first 12 characters (`did:key:z6Mk`), so little is left
 * of a 16 + 8 elision: keep 8 more characters after that part and the last 12. Any other id (a `did:web` host could
 * hide behind an elision) and any short one is shown whole. Local to this screen; `shortDid` is unchanged.
 */
export function shortClientId(id: string): string {
  if (!id.startsWith('did:key:') || id.length <= 40) return id
  return `${id.slice(0, 20)}…${id.slice(-12)}`
}

/** The client summary with the full key, wherever it is written, shortened (`shortClientId`). */
export function readableClientRow(summary: string, clientId: string): string {
  return clientId ? summary.split(clientId).join(shortClientId(clientId)) : summary
}

// Control characters (newlines and tabs included), line and paragraph separators, bidi marks and overrides, and
// zero-width or invisible format characters: none can be part of a name the person reads on one line.
const SPACES = /[\p{Cc}\u2028\u2029]+/gu
const INVISIBLE = /[\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/gu

/** The agent-supplied name made safe to draw: one line, nothing invisible or reordering, whitespace collapsed. */
export function cleanName(name: string): string {
  const clean = name.replace(INVISIBLE, '').replace(SPACES, ' ').replace(/\s+/g, ' ').trim()
  return clean === '' ? '\u2014' : clean
}

/** A name long enough to push the key off the line is cut for the line (after cleaning); the full one is in the full ID view. */
export const NAME_LINE_MAX = 48
export function nameForLine(name: string): string {
  const clean = cleanName(name)
  return clean.length > NAME_LINE_MAX ? `${clean.slice(0, NAME_LINE_MAX)}…` : clean
}

/** A name shorter than this is too likely to sit inside any summary to count as "the summary names the agent". */
export const NAME_MATCH_MIN = 4
