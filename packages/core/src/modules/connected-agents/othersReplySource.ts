/**
 * The `source` of each locale in the others-reply vectors (`vectors/others-reply.json`, version 2; §3.13, step 7.15).
 * One member per locale, of one of three arms:
 *
 * - `"plan §3.13"`: en only. The text is the plan's own, which the test checks against §3.13's table.
 * - `"PROPOSED"`: a translation not yet read. fr and pt-br start here (D16).
 * - `{ "reviewed": "<YYYY-MM-DD>" }`: a translation approved on that day. Set only on the plan owner's word: it is the
 *   record that the translation was approved. Only the date is held here: the reviewer's name is recorded in the
 *   plugin's release checklist (§3.13, D16). The date must be a real calendar date; it is not range-checked against
 *   today, so this module's answer does not depend on the clock.
 *
 * The release gate (fb-P1h, not built yet) is to read this, not a free-text status, and is written the strict way round: a locale passes
 * only on a value recognised as approved for it. A typo, an empty string, a missing locale, the plan arm on a
 * translation, and any shape not listed above all fail.
 *
 * @module connected-agents/othersReplySource
 */

export const OTHERS_REPLY_PLAN_SOURCE = 'plan §3.13'
export const OTHERS_REPLY_PROPOSED = 'PROPOSED'

export type OthersReplySourceArm = 'plan' | 'proposed' | 'reviewed'

/** A calendar date as `YYYY-MM-DD` that exists (no 2026-02-30). */
const isCalendarDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const time = Date.parse(`${value}T00:00:00Z`)
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value
}

/** Which arm a `source` value is, or undefined for a value that is none of them. */
export function othersReplySourceArm(value: unknown): OthersReplySourceArm | undefined {
  if (value === OTHERS_REPLY_PLAN_SOURCE) return 'plan'
  if (value === OTHERS_REPLY_PROPOSED) return 'proposed'
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const keys = Object.keys(value)
  if (keys.length !== 1 || keys[0] !== 'reviewed') return undefined
  return isCalendarDate((value as { reviewed: unknown }).reviewed) ? 'reviewed' : undefined
}

/** The locales the vectors carry: the three Keyring is localized in. */
export const OTHERS_REPLY_LOCALES = ['en', 'fr', 'pt-br'] as const

/**
 * Whether a locale's `source` lets it ship: the plan arm for en, a reviewed date for fr and pt-br. A locale outside
 * those three (another language, or a different spelling such as `pt-BR`) never passes.
 */
export function othersReplyApproved(locale: string, value: unknown): boolean {
  if (!(OTHERS_REPLY_LOCALES as readonly string[]).includes(locale)) return false
  const arm = othersReplySourceArm(value)
  return locale === 'en' ? arm === 'plan' : arm === 'reviewed'
}
