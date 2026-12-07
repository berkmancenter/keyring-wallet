/**
 * Keyring's side of 7.15 (backlog 3, fb-P1g): the fixed reply to another person (plan §3.13), checked against the
 * shared vector file `vectors/others-reply.json`, so Keyring's preview (`ConnectedAgents.OthersReply`, one per locale
 * file) and the plugin's `src/connect/others/messages.json` cannot drift (§8.1). The plugin's test is the other side's.
 *
 * The vector is §3.13's table, verbatim; its `source` says the English is the plan's and fr and pt-br are reviewed
 * (`{ "reviewed": "2026-12-06" }`, from the maintainer's note that both were approved that day, neither text changed).
 * A wording still PROPOSED becomes `{ "reviewed": "<ISO date>" }` only on the maintainers' word, in a pull request
 * that says so.
 */
import { readFileSync } from 'fs'
import { join } from 'path'

import { SETTLED_ELSEWHERE } from '../proposedCopy'

const LOCALES = ['en', 'fr', 'pt-br'] as const
type Locale = (typeof LOCALES)[number]
type Source = string | { reviewed: string }
type Vector = Record<Locale, string> & { version: number; description: string; source: Record<Locale, Source> }

const readJson = (...parts: string[]) => JSON.parse(readFileSync(join(__dirname, ...parts), 'utf8'))
const vector = readJson('..', 'vectors', 'others-reply.json') as Vector
const localeFile = (locale: Locale) =>
  readJson('..', '..', '..', 'localization', locale, `${locale}.json`) as { ConnectedAgents: { OthersReply?: unknown } }
const PLAN = readFileSync(
  join(__dirname, '..', '..', '..', '..', '..', '..', 'docs', 'plans', 'agent-connect-plan.md'),
  'utf8'
)

/** The locales whose `ConnectedAgents.OthersReply` is not the vector's string, exactly. */
function driftedLocales(
  v: Record<Locale, string>,
  read: (locale: Locale) => unknown = (l) => localeFile(l).ConnectedAgents.OthersReply
) {
  return LOCALES.filter((locale) => read(locale) !== v[locale])
}

/** `YYYY-MM-DD` naming a real day: it round-trips through `Date` (which would otherwise roll 02-30 into March). */
function isIsoDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const ms = Date.parse(`${value}T00:00:00Z`)
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === value
}

/** §3.13's table rows, `| <locale> | "<text>" |`, inside that section only. */
function planTable(): Partial<Record<Locale, string>> {
  const start = PLAN.indexOf('### 3.13 "Answers other people"')
  const end = PLAN.indexOf('\n### ', start + 1)
  const section = PLAN.slice(start, end)
  const rows: Partial<Record<Locale, string>> = {}
  for (const locale of LOCALES) {
    const match = new RegExp(`^\\| ${locale.replace('-', '\\-')} \\| "(.*)" \\|$`, 'm').exec(section)
    if (match) rows[locale] = match[1]
  }
  return rows
}

describe('the fixed reply to another person, against vectors/others-reply.json (§3.13)', () => {
  it('is the version this reader knows, with exactly the three locales Keyring is localized in', () => {
    expect(vector.version).toBe(1)
    expect(Object.keys(vector).sort()).toEqual(['description', 'en', 'fr', 'pt-br', 'source', 'version'])
    expect(Object.keys(vector.source).sort()).toEqual([...LOCALES].sort())
  })

  it("is §3.13's table, verbatim", () => {
    const table = planTable()
    expect(Object.keys(table).sort()).toEqual([...LOCALES].sort())
    for (const locale of LOCALES) expect(vector[locale]).toBe(table[locale])
  })

  it('names its source per locale: the English is the plan, fr and pt-br are PROPOSED or reviewed on a date', () => {
    expect(vector.source.en).toBe('plan §3.13')
    for (const locale of ['fr', 'pt-br'] as const) {
      const source = vector.source[locale]
      if (source === 'PROPOSED') continue
      expect(typeof source).toBe('object')
      expect(Object.keys(source)).toEqual(['reviewed'])
      expect(isIsoDate((source as { reviewed: string }).reviewed)).toBe(true)
    }
  })

  // control: the date check refuses what is not a real calendar date.
  it('control: a reviewed date must be a real ISO calendar date', () => {
    expect(isIsoDate('2026-12-01')).toBe(true)
    for (const bad of ['soon', '2026-02-30', '2026-02-31', '2026-13-01', '2026-12-1', '2026-12-01T00:00:00Z'])
      expect(isIsoDate(bad)).toBe(false)
  })

  it("each locale file's ConnectedAgents.OthersReply is the vector's string, exactly", () => {
    for (const locale of LOCALES) expect(localeFile(locale).ConnectedAgents.OthersReply).toBe(vector[locale])
    expect(driftedLocales(vector)).toEqual([])
  })

  // control: one changed French character fails, and names fr alone.
  it('control: one changed French character fails, and names fr alone', () => {
    const changed = { ...vector, fr: vector.fr.replace('é', 'e') }
    expect(changed.fr).not.toBe(vector.fr)
    expect(changed.fr).toHaveLength(vector.fr.length)
    expect(driftedLocales(changed)).toEqual(['fr'])
    const frFileChanged = (locale: Locale) =>
      locale === 'fr' ? vector.fr.replace("qu'à", "qu'a") : localeFile(locale).ConnectedAgents.OthersReply
    expect(driftedLocales(vector, frFileChanged)).toEqual(['fr'])
  })

  it('carries no DID and no placeholder to fill in (§3.13: "The text names no owner and no DID")', () => {
    for (const locale of LOCALES) expect(vector[locale]).not.toMatch(/did:|<|\{/)
  })

  it('is settled outside §6, at §3.13, in proposedCopy', () => {
    expect(SETTLED_ELSEWHERE.OthersReply).toBe('§3.13')
  })
})
