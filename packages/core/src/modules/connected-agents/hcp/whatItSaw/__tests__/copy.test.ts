/**
 * `copy.ts` held to the brief's "Copy" table: every key present, the three languages non-empty and distinct, the same
 * placeholder names in all three, the brief's English where it fixes it, none of the words plan §6's copy rules
 * forbid, and a refusal that offers no retry.
 */
import en from '../../../../../localization/en/en.json'
import fr from '../../../../../localization/fr/fr.json'
import ptBr from '../../../../../localization/pt-br/pt-br.json'
import { hcpPlaceholders } from '../../copy'
import { WHAT_IT_SAW_COPY, WHAT_IT_SAW_REFUSAL_KEYS, whatItSawText, type WhatItSawCopyKey } from '../copy'

const BRIEF: [WhatItSawCopyKey, string][] = [
  ['WhatItSawTitle', 'What "{{name}}" read'],
  ['WhatItSawSummary', '{{n}} reads of {{categories}}, last at {{last}}. It can use what it read until {{until}}.'],
  ['WhatItSawRead', 'Read your {{category}} to {{purpose}}, {{time}}'],
  ['WhatItSawConnected', 'Connected, {{time}}'],
  ['WhatItSawRevoked', 'Revoked, {{time}}'],
  ['WhatItSawTold', 'Told it was revoked, {{time}}'],
  ['WhatItSawEmpty', "It hasn't read anything yet."],
  ['WhatItSawUnreachable', "We couldn't reach your VTA, so this list may be out of date."],
  ['WhatItSawRefused', "Your VTA didn't share this list."],
]
/**
 * Beyond the brief's table, each PROPOSED: the singular, no `until`, an unlabelled purpose, `More` reworded, and an
 * abandoned revoke notice.
 */
const ADDED: WhatItSawCopyKey[] = [
  'WhatItSawSummaryOne',
  'WhatItSawSummaryNoUntil',
  'WhatItSawSummaryOneNoUntil',
  'WhatItSawReadOther',
  'WhatItSawMore',
  'WhatItSawNotTold',
  'WhatItSawUnknown',
  'WhatItSawReadNth',
  'WhatItSawNotesOne',
  'WhatItSawNotesMany',
]
/** The design's own words, beyond the brief: frame 52's shorter label for the action that opens the screen. */
const DESIGN: [WhatItSawCopyKey, string][] = [['WhatItSawAction', 'What it read']]
/** The notes behind an opened read: two lines of approved English, and two small PROPOSED ones. */
const NOTES_APPROVED: [WhatItSawCopyKey, string][] = [
  ['WhatItSawNoteChanged', 'Changed since it was read'],
  ['WhatItSawNoteDeleted', "A note you've since deleted"],
]
const NOTES_PROPOSED: [WhatItSawCopyKey, string][] = [
  ['WhatItSawNoteFailed', "Couldn't load this note"],
  ['WhatItSawShowAll', 'Show all'],
]
const KEYS = [
  ...BRIEF.map(([k]) => k),
  ...ADDED,
  ...DESIGN.map(([k]) => k),
  ...[...NOTES_APPROVED, ...NOTES_PROPOSED].map(([k]) => k),
]
const RETRY = /try again|again|retry|réessa|relance|de nouveau|à nouveau|tente de novo|novamente|de novo/i
const FORBIDDEN = /instant|encrypted|private|no trace/i

describe('WHAT_IT_SAW_COPY', () => {
  it('has exactly the brief’s keys and the ones added beyond it', () => {
    expect(Object.keys(WHAT_IT_SAW_COPY).sort()).toEqual([...KEYS].sort())
  })

  it.each(BRIEF)('%s holds the brief’s English', (key, en) => {
    expect(WHAT_IT_SAW_COPY[key].en).toBe(en)
  })

  it.each(KEYS)('%s: three non-empty, distinct strings with the same placeholders, none forbidden', (key) => {
    const { en, fr, ptBr } = WHAT_IT_SAW_COPY[key]
    for (const text of [en, fr, ptBr]) {
      expect(text.trim()).not.toBe('')
      expect(text).not.toMatch(FORBIDDEN)
    }
    expect(new Set([en, fr, ptBr]).size).toBe(3)
    expect(hcpPlaceholders(fr)).toEqual(hcpPlaceholders(en))
    expect(hcpPlaceholders(ptBr)).toEqual(hcpPlaceholders(en))
  })

  it('sources each key as the brief does, and every added one as PROPOSED', () => {
    expect(WHAT_IT_SAW_COPY.WhatItSawRead.source).toBe('plan §6')
    expect(WHAT_IT_SAW_COPY.WhatItSawTitle.source).toBe('companion finding 6')
    expect(WHAT_IT_SAW_COPY.WhatItSawConnected.source).toBe('companion finding 6, the time PROPOSED')
    for (const key of ADDED) expect(WHAT_IT_SAW_COPY[key].source).toBe('PROPOSED')
    for (const [key, english] of DESIGN) {
      expect(WHAT_IT_SAW_COPY[key].source).toBe('canvas frame 52')
      expect(WHAT_IT_SAW_COPY[key].en).toBe(english)
    }
  })

  it('the notes lines hold their English: the two approved ones as approved, the two small ones PROPOSED', () => {
    for (const [key, english] of NOTES_APPROVED) {
      expect(WHAT_IT_SAW_COPY[key]).toMatchObject({ en: english, source: 'approved English (2026-12-05)' })
    }
    for (const [key, english] of NOTES_PROPOSED)
      expect(WHAT_IT_SAW_COPY[key]).toMatchObject({ en: english, source: 'PROPOSED' })
  })

  it('the refusal is a key of its own, distinct from unreachable, and offers no retry in any language', () => {
    expect([...WHAT_IT_SAW_REFUSAL_KEYS]).toEqual(['WhatItSawRefused'])
    const { en, fr, ptBr, source } = WHAT_IT_SAW_COPY.WhatItSawRefused
    expect(source).toBe('PROPOSED')
    for (const text of [en, fr, ptBr]) expect(text).not.toMatch(RETRY)
    expect(en).not.toBe(WHAT_IT_SAW_COPY.WhatItSawUnreachable.en)
  })

  it('control: the checks bite on a string that breaks them', () => {
    expect('Please try again.').toMatch(RETRY)
    expect(hcpPlaceholders('Ce que « {{nom}} » a lu')).not.toEqual(hcpPlaceholders(WHAT_IT_SAW_COPY.WhatItSawTitle.en))
  })

  it('WhatItSawNotTold is in the localization files as ConnectedAgents.WhatItSawNotTold, word for word', () => {
    const { en: enText, fr: frText, ptBr: ptBrText } = WHAT_IT_SAW_COPY.WhatItSawNotTold
    expect(en.ConnectedAgents.WhatItSawNotTold).toBe(enText)
    expect(fr.ConnectedAgents.WhatItSawNotTold).toBe(frText)
    expect(ptBr.ConnectedAgents.WhatItSawNotTold).toBe(ptBrText)
  })

  it('fills placeholders, and leaves a missing one showing', () => {
    expect(whatItSawText('WhatItSawTitle', 'fr', { name: 'Notes' })).toBe('Ce que « Notes » a lu')
    expect(whatItSawText('WhatItSawConnected', 'en')).toBe('Connected, {{time}}')
  })
})
