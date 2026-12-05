/**
 * The approve screen's rows, made from the effects' structured detail. `rowWords` words a row from its effect's
 * detail in Keyring's own copy; where it cannot, the row is the VTA's summary, and the two readable forms below
 * (`readableClientRow`, `readableTermRow`) change only what they can match in it, returning it unchanged otherwise.
 *
 * @module connected-agents/hcp/screens/approveRows
 */
import type { HcpCopyKey } from '../copy'
import type { HcpOperator, HcpRowDetail } from '../types'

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

/** The HCP copy in the screen's language (`useHcpCopy`). */
export type HcpWords = (key: HcpCopyKey, params?: Record<string, string>) => string

/**
 * The Client Operator's name to show, or none: an operator the VTA reports as not configured, one given only by an id,
 * or one whose name cleans to nothing, gives no line.
 */
export function operatorName(operator: HcpOperator | undefined): string | undefined {
  const name = typeof operator === 'string' ? (operator.startsWith('did:') ? undefined : operator) : operator?.name
  if (!name || /not configured/i.test(name)) return undefined
  const clean = cleanName(name)
  return clean === '—' ? undefined : nameForLine(name)
}

/** How long a copy may be kept, in the largest whole unit, with the singular for 1 ("1 hour", "2 hours"). */
function keepWords(seconds: number, hcp: HcpWords): string {
  const [n, one, many]: [number, HcpCopyKey, HcpCopyKey] =
    seconds % 3600 === 0
      ? [seconds / 3600, 'ApproveKeepHour', 'ApproveKeepHours']
      : seconds % 60 === 0
        ? [seconds / 60, 'ApproveKeepMinute', 'ApproveKeepMinutes']
        : [seconds, 'ApproveKeepSecond', 'ApproveKeepSeconds']
  return n === 1 ? hcp(one) : hcp(many, { n: String(n) })
}

/** A description as the middle of a sentence: one clean line, without its own closing full stop. */
const phrase = (text: string) => cleanName(text).replace(/[.\s]+$/u, '')

/**
 * A row in Keyring's words, made from its effect's detail (`HcpApprovalView.details`): one line, or for the client
 * the name line and, when an operator is configured, the operator line. Undefined where the screen shows the VTA's
 * summary instead: a row with no detail, a category asking for more than reading, a grant that is not temporary
 * (Approve declines it), or a term with no formatter for its end.
 */
export function rowWords(
  detail: HcpRowDetail | undefined,
  hcp: HcpWords,
  formatTime?: (iso: string) => string
): string[] | undefined {
  switch (detail?.kind) {
    case 'client': {
      const { name, clientId, operator } = detail.detail
      const by = operatorName(operator)
      return [
        hcp('ApproveClientName', { name: nameForLine(name), key: shortClientId(clientId) }),
        ...(by ? [hcp('ApproveRunBy', { operator: by })] : []),
      ]
    }
    case 'category': {
      const { actions, description } = detail.detail
      if (!actions.every((a) => a === 'read') || !phrase(description)) return undefined
      return [hcp('ApproveCanRead', { what: phrase(description) })]
    }
    case 'purpose':
      return phrase(detail.detail.description)
        ? [hcp('ApprovePurpose', { why: phrase(detail.detail.description) })]
        : undefined
    case 'useUntil':
      return [keepWords(detail.detail.maxUseSeconds, hcp)]
    case 'term': {
      if (detail.detail.persistence !== 'temporary' || !formatTime) return undefined
      let time = ''
      try {
        time = formatTime(detail.detail.expiresAt)
      } catch {
        time = ''
      }
      return time ? [hcp('ApproveTermEnds', { time })] : undefined
    }
    case 'directives':
      return [hcp(detail.detail.followsDirectives ? 'ApproveFollowsDirectives' : 'ApproveNoDirectives')]
    default:
      return undefined
  }
}
