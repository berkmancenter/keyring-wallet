/**
 * The approve screen's two readable rows (the VTA's `hcpClient` and `hcpGrantTerm` summaries), made from the effects'
 * structured detail. Each returns the VTA's summary unchanged whenever the detail does not match it, so a summary
 * this cannot improve is shown exactly as sent; nothing is ever dropped or reworded.
 *
 * @module connected-agents/hcp/screens/approveRows
 */
import { shortDid } from '../../../trust-tasks/screens/communityName'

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

/** The client summary with the full key, wherever it is written, shortened (`shortDid`). */
export function readableClientRow(summary: string, clientId: string): string {
  return clientId ? summary.split(clientId).join(shortDid(clientId)) : summary
}

/** A name long enough to push the key off the line is cut for the line; the full one is in the full ID view. */
export const NAME_LINE_MAX = 48
export function nameForLine(name: string): string {
  return name.length > NAME_LINE_MAX ? `${name.slice(0, NAME_LINE_MAX)}…` : name
}
