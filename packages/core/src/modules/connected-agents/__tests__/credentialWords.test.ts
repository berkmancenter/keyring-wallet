/**
 * Step 7.23's words (the 7.23 brief, U23-0): "Give a credential" in §6 and Alberto's wording of 2026-11-25, in en, fr
 * and pt-br, with ruling 7's words and the outcome lines §6 does not cover listed in PROPOSED_COPY. Every fr and pt-br
 * string here is PROPOSED until native readers have read them.
 *
 * components.test.tsx holds the rule for every ConnectedAgents.* string (the three files carry the same keys, and each
 * English string is quoted in §6 or listed as a proposal); this file holds the 7.23 keys to it by name, and to the copy
 * rules in all three languages (§3.15, §6: never "encrypted", "private" or "no trace").
 */
import en from '../../../localization/en/en.json'
import fr from '../../../localization/fr/fr.json'
import ptBr from '../../../localization/pt-br/pt-br.json'
import { CREDENTIAL_COPY_KEYS, PROPOSED_COPY } from '../proposedCopy'

type Strings = Record<string, string>
const LANGS: Array<[string, Strings]> = [
  ['en', (en as unknown as { ConnectedAgents: Strings }).ConnectedAgents],
  ['fr', (fr as unknown as { ConnectedAgents: Strings }).ConnectedAgents],
  ['pt-br', (ptBr as unknown as { ConnectedAgents: Strings }).ConnectedAgents],
]

/** The keys of `keys` that some language lacks, or holds empty, as "lang:key". */
const missing = (langs: Array<[string, Strings]>, keys: readonly string[]) =>
  langs.flatMap(([lang, words]) =>
    keys.filter((key) => typeof words[key] !== 'string' || words[key].trim() === '').map((key) => `${lang}:${key}`)
  )

// The copy rules' words in each language: "encrypted", "private", "no trace" and their forms, and "instant" (§7.10:
// it appears nowhere in the locale files), which French says even as "pour l'instant", so it is kept out there too.
const FORBIDDEN: Record<string, RegExp> = {
  en: /\bencrypt|\bprivate\b|\bprivately\b|\bno trace\b|\binstant/i,
  fr: /chiffr|crypt|\bprivée?s?\b|sans (?:laisser de )?trace|aucune trace|instant/i,
  'pt-br': /criptograf|cifrad|\bprivad[oa]s?\b|sem (?:deixar )?rastro|nenhum rastro|instant/i,
}
const forbiddenHits = (langs: Array<[string, Strings]>, keys: readonly string[]) =>
  langs.flatMap(([lang, words]) =>
    keys.filter((key) => FORBIDDEN[lang].test(words[key] ?? '')).map((key) => `${lang}:${key}`)
  )

// The brief's U23-0 list: the keys §6 words. Each is settled (components.test.tsx proves it is quoted in §6), so none
// may sit in PROPOSED_COPY. GivePickAgent is the "Agent" section §6 names and the brief's list leaves out.
const SETTLED_7_23 = [
  'GiveToAnAgent',
  'GiveCredentialTitle',
  'GiveCredentialBody',
  'ShareTheseTitle',
  'ShareTheseBody',
  'SeesOnlyTheseFields',
  'Share',
  'NotNow',
  'CredentialValidUntil',
  'CredentialRevokedRemoved',
  'GivePickTitle',
  'GivePickAgent',
  'KeepItIn',
  'CanUseOnlyMemories',
  'AgentHasNoMemory',
  'AddACredential',
  'PickCredentialFor',
  'NoCredentialsToGive',
  'WhatItsFor',
  'WhatItsForHint',
  'MemoryCredentials',
  'OtherThingsItRemembers',
  'NoCredentialsInMemory',
  'CredentialRevokedChat',
]
// The brief's PROPOSED English (ruling 7), by the names it gives.
const RULING_7 = [
  'CredentialExpiredRemoved',
  'WholeCredentialShared',
  'CredentialChanged',
  'CredentialTooLarge',
  'CredentialNotPresentable',
  'CredentialCannotBeGivenYet',
]

describe('the 7.23 words', () => {
  it('has every 7.23 key in en, fr and pt-br, none empty', () => {
    expect(CREDENTIAL_COPY_KEYS).toHaveLength(new Set(CREDENTIAL_COPY_KEYS).size)
    expect(missing(LANGS, CREDENTIAL_COPY_KEYS)).toEqual([])
  })

  it('control: a key missing from one language, or empty in one, is caught by name', () => {
    const [, words] = LANGS[1]
    const withoutOne = { ...words }
    delete withoutOne.ShareTheseTitle
    expect(missing([LANGS[0], ['fr', withoutOne], LANGS[2]], CREDENTIAL_COPY_KEYS)).toEqual(['fr:ShareTheseTitle'])
    expect(missing([['pt-br', { ...LANGS[2][1], WhatItsFor: ' ' }]], CREDENTIAL_COPY_KEYS)).toEqual([
      'pt-br:WhatItsFor',
    ])
  })

  it('lists every key §6 words as settled, and every other one as a proposal', () => {
    expect(SETTLED_7_23.filter((key) => key in PROPOSED_COPY)).toEqual([])
    const proposed = CREDENTIAL_COPY_KEYS.filter((key) => !SETTLED_7_23.includes(key))
    expect(proposed.filter((key) => !(key in PROPOSED_COPY))).toEqual([])
    expect(RULING_7.filter((key) => !proposed.includes(key))).toEqual([])
    // Control: the list holds the settled keys too, so the filter above is not vacuous.
    expect(SETTLED_7_23.filter((key) => !CREDENTIAL_COPY_KEYS.includes(key))).toEqual([])
  })

  it('says none of "encrypted", "private" or "no trace", in any language', () => {
    expect(forbiddenHits(LANGS, CREDENTIAL_COPY_KEYS)).toEqual([])
  })

  it('control: a string in each language that says one of them is caught', () => {
    const fixture: Array<[string, Strings]> = [
      ['en', { Share: 'Shared privately, encrypted on your VTA.' }],
      ['fr', { Share: 'Partagée de façon chiffrée, sans laisser de trace.' }],
      ['pt-br', { Share: 'Compartilhada de forma privada.' }],
    ]
    expect(forbiddenHits(fixture, ['Share'])).toEqual(['en:Share', 'fr:Share', 'pt-br:Share'])
    const instant: Array<[string, Strings]> = [
      ['en', { Share: 'Shared instantly.' }],
      ['fr', { Share: "Pas pour l'instant." }],
      ['pt-br', { Share: 'Compartilhada instantaneamente.' }],
    ]
    expect(forbiddenHits(instant, ['Share'])).toEqual(['en:Share', 'fr:Share', 'pt-br:Share'])
  })

  it("never offers to try again when the owner's VTA holds a give for approval, in any language", () => {
    const retry: Record<string, RegExp> = { en: /try again/i, fr: /réessa/i, 'pt-br': /tente de novo|tentar de novo/i }
    for (const [lang, words] of LANGS) {
      expect([lang, retry[lang].test(words.CredentialHeldForApproval)]).toEqual([lang, false])
      // Control: the pattern bites on the words that do offer it.
      expect([lang, retry[lang].test(words.TryAgain)]).toEqual([lang, true])
    }
  })

  it('carries one placeholder set per key across the languages (the give body names fields, purpose, memory, date)', () => {
    const names = (text: string) => (text.match(/{{\s*\w+\s*}}/g) ?? []).map((p) => p.replace(/\s/g, '')).sort()
    expect(names(LANGS[0][1].ShareTheseBody)).toEqual(['{{date}}', '{{fields}}', '{{memory}}', '{{purpose}}'])
    for (const key of CREDENTIAL_COPY_KEYS)
      for (const [lang, words] of LANGS.slice(1))
        expect([key, lang, names(words[key])]).toEqual([key, lang, names(LANGS[0][1][key])])
  })
})
