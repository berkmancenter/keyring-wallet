/**
 * Keyring's side of step 7.15 (backlog 3, fb-P1g): the fixed reply of §3.13 ("Answers other people" off), shown by
 * Keyring as a preview in the agent's details from `ConnectedAgents.OthersReply`, and sent by the plugin from its own
 * `src/core/others/messages.json`. Both are checked against one shared vector file, `vectors/others-reply.json`; the
 * plugin's test of its copy is the other side's.
 */
import { readFileSync } from 'fs'
import path from 'path'

import en from '../../../localization/en/en.json'
import fr from '../../../localization/fr/fr.json'
import ptBr from '../../../localization/pt-br/pt-br.json'
import {
  OTHERS_REPLY_LOCALES,
  OTHERS_REPLY_PLAN_SOURCE,
  OTHERS_REPLY_PROPOSED,
  othersReplyApproved,
  othersReplySourceArm,
} from '../othersReplySource'
import { SETTLED_ELSEWHERE } from '../proposedCopy'
import vectors from '../vectors/others-reply.json'

const LOCALES = OTHERS_REPLY_LOCALES
type Locale = (typeof LOCALES)[number]

const othersReply = (file: unknown) =>
  (file as { ConnectedAgents: { OthersReply?: string } }).ConnectedAgents.OthersReply
const KEYRING: Record<Locale, string | undefined> = {
  en: othersReply(en),
  fr: othersReply(fr),
  'pt-br': othersReply(ptBr),
}

/** The locales whose text differs from the vector's. */
const drift = (vector: Record<Locale, string>, copy: Record<Locale, string | undefined>) =>
  LOCALES.filter((locale) => copy[locale] !== vector[locale])

// Six levels up from __tests__: connected-agents, modules, src, core, packages, then the repository root.
const PLAN = readFileSync(path.resolve(__dirname, '../../../../../../docs/plans/agent-connect-plan.md'), 'utf8')
/** §3.13's table row for a locale: `| fr | "…" |`. */
const planRow = (locale: Locale) => {
  const start = PLAN.indexOf('\n### 3.13 ')
  const section = PLAN.slice(start, PLAN.indexOf('\n#', start + 1))
  return section.match(new RegExp(`^\\| ${locale.replace('-', '\\-')} \\| "(.*)" \\|$`, 'm'))?.[1]
}

describe('the others-reply vectors', () => {
  it('carry the three locales Keyring is localized in, and a source for each, at version 2', () => {
    expect(Object.keys(vectors).filter((key) => (LOCALES as readonly string[]).includes(key))).toEqual([...LOCALES])
    for (const locale of LOCALES) expect(vectors[locale]).toMatch(/\S/)
    expect(vectors.version).toBe(2)
    expect(Object.keys(vectors.source)).toEqual([...LOCALES])
    // one place for the review state: no free-text status beside source
    expect('status' in vectors).toBe(false)
  })

  it('name the plan as the source of en, and fr and pt-br as PROPOSED until the plan owner approves them (D16)', () => {
    // A tripwire: a reviewed date is set only on the plan owner's word, and this test changes with it.
    expect(vectors.source).toEqual({
      en: OTHERS_REPLY_PLAN_SOURCE,
      fr: OTHERS_REPLY_PROPOSED,
      'pt-br': OTHERS_REPLY_PROPOSED,
    })
    expect(LOCALES.filter((locale) => !othersReplyApproved(locale, vectors.source[locale]))).toEqual(['fr', 'pt-br'])
  })

  it('a source is one of three arms, and only the arm approved for its locale passes', () => {
    const reviewed = { reviewed: '2026-12-01' }
    expect(othersReplySourceArm('plan §3.13')).toBe('plan')
    expect(othersReplySourceArm('PROPOSED')).toBe('proposed')
    expect(othersReplySourceArm(reviewed)).toBe('reviewed')
    expect(othersReplyApproved('en', 'plan §3.13')).toBe(true)
    expect(othersReplyApproved('fr', reviewed)).toBe(true)
    expect(othersReplyApproved('pt-br', reviewed)).toBe(true)
    expect(othersReplyApproved('fr', 'PROPOSED')).toBe(false)
    expect(othersReplyApproved('en', 'PROPOSED')).toBe(false)
    // an arm on the wrong locale: the plan is en's source alone, and en is the source, not a reviewed translation
    expect(othersReplyApproved('fr', 'plan §3.13')).toBe(false)
    expect(othersReplyApproved('en', reviewed)).toBe(false)
    expect(othersReplyApproved('pt-br', 'plan §3.13')).toBe(false)
    expect(othersReplyApproved('pt-br', 'PROPOSED')).toBe(false)
    // a locale the vectors do not carry, or a different spelling of one, never passes
    for (const locale of ['de', 'pt-BR', 'FR', ''])
      expect([locale, othersReplyApproved(locale, reviewed)]).toEqual([locale, false])
    expect(othersReplyApproved('EN', 'plan §3.13')).toBe(false)
  })

  it('control: a value that is none of the arms is no arm, and fails for every locale', () => {
    // control: a typo, an empty or missing value, and shapes nobody listed are refused, not read as approved
    const neither: unknown[] = [
      'PROPOSD',
      '',
      'plan §3.14',
      undefined,
      null,
      42,
      ['PROPOSED'],
      {},
      { reviewed: 'yes' },
      { reviewed: '2026-02-30' },
      { reviewed: '2026-12-01T00:00:00Z' },
      { reviewed: 20261201 },
      { reviewed: '2026-12-01', by: 'someone' },
      { Reviewed: '2026-12-01' },
    ]
    for (const value of neither) {
      expect([value, othersReplySourceArm(value)]).toEqual([value, undefined])
      for (const locale of LOCALES)
        expect([locale, value, othersReplyApproved(locale, value)]).toEqual([locale, value, false])
    }
  })

  it("are §3.13's table, word for word", () => {
    for (const locale of LOCALES) expect([locale, vectors[locale]]).toEqual([locale, planRow(locale)])
  })

  it("match Keyring's ConnectedAgents.OthersReply in every locale file", () => {
    expect(drift(vectors, KEYRING)).toEqual([])
  })

  it('is the key the copy rule counts as settled by §3.13', () => {
    expect(SETTLED_ELSEWHERE.OthersReply).toBe('§3.13')
  })

  it('control: one changed French character fails, and names fr alone', () => {
    // control: the same check, with "à" changed to "a" in the French copy only
    const changed = { ...KEYRING, fr: KEYRING.fr?.replace('à', 'a') }
    expect(changed.fr).not.toBe(KEYRING.fr)
    expect(drift(vectors, changed)).toEqual(['fr'])
    // control: the plan reader finds a row, and none for a locale the table lacks
    expect(planRow('en')).toBe(vectors.en)
    expect(planRow('de' as Locale)).toBeUndefined()
  })
})
