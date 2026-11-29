/**
 * The HCP views' words, as a word source for the screen catalogue (see `./wordSource.ts`): the HCP views draw
 * finished text from `hcp/copy.ts` (through `useHcpCopy`), never a `t()` key, so the catalogue reads a rendered
 * string back to its `Hcp.<key>` id here. The step 7.29 views do the same from their own tables: "What my agent saw"
 * (`hcp/whatItSaw/copy.ts`, ids `HcpWhatItSaw.<key>`) and "Answers on" (`hcp/answersOn/copy.ts`, ids
 * `HcpAnswers.<key>`), one source each.
 *
 * Derived, never written out: `wordOf` is built from `HCP_COPY`'s English texts alone, each `{{x}}` a wildcard. A
 * table where two keys' English texts match one another (identical, or one template matching the other's text) fails
 * to build, naming both keys, so the catalogue never resolves to whichever key came first. A rendered string that two
 * templates both match makes `wordOf` throw, naming the string and both keys; it is never read as no word.
 */
import { ANSWERS_COPY } from '../../hcp/answersOn/copy'
import { HCP_COPY } from '../../hcp/copy'
import { WHAT_IT_SAW_COPY } from '../../hcp/whatItSaw/copy'

import type { WordSource } from './wordSource'

const HCP_PREFIX = 'Hcp.'
const PLACEHOLDER = /\{\{\w+\}\}/g

type Table = Record<string, { en: string }>

/** A whole-string pattern for an English template: its text literally, each `{{x}}` as `wildcard`. */
const patternOf = (text: string, wildcard: string) =>
  new RegExp(
    '^' +
      text
        .split(PLACEHOLDER)
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join(wildcard) +
      '$'
  )

/**
 * Builds a word source over `table`'s English texts; throws, naming both keys, when two of them match one another.
 * `prefix` names the table: `Hcp.` for `hcp/copy.ts`, and a prefix of its own for each other HCP copy table, since the
 * catalogue finds a word's source by its prefix. `wildcard` is what a `{{x}}` matches: anything (`.+`) unless a table
 * has a template that is another's first sentence, where a value must stop at a full stop (`[^.]+`) or the shorter
 * template would take the longer one's text. A value with a full stop in it is then read as no word, and the catalogue
 * fails on the word it misses, never passing it.
 */
export function buildHcpWordSource(table: Table, prefix: string = HCP_PREFIX, wildcard: string = '.+'): WordSource {
  const entries = Object.entries(table).map(([key, { en }]) => ({ key, text: en, pattern: patternOf(en, wildcard) }))
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i]
      const b = entries[j]
      if (a.text === b.text || a.pattern.test(b.text) || b.pattern.test(a.text)) {
        throw new Error(`hcpWordSource: ${prefix}${a.key} and ${prefix}${b.key} have the same English text`)
      }
    }
  }
  return {
    prefix,
    // Three cases. No match: not an HCP word. One match: that key. Two or more: a throw naming the string and the keys,
    // because a string read as no word is invisible to the catalogue, and if the manifest also left it out it would
    // pass unchecked. Two matches can only be two templates (say "Hello {{a}} x" and "Hello y {{b}}" on "Hello y x"):
    // a string matching a key with no placeholders is that key's own text, so a template matching it too is a pair the
    // build above has already refused.
    wordOf: (text) => {
      const matches = entries.filter((e) => e.pattern.test(text))
      if (matches.length > 1) {
        const keys = matches.map((e) => prefix + e.key).join(' and ')
        throw new Error(`hcpWordSource: "${text}" matches ${keys}; it is no one word`)
      }
      return matches.length === 1 ? prefix + matches[0].key : undefined
    },
    exists: (word) => word.startsWith(prefix) && Object.prototype.hasOwnProperty.call(table, word.slice(prefix.length)),
  }
}

export const HCP_WORD_SOURCE: WordSource = buildHcpWordSource(HCP_COPY)

/**
 * "What my agent saw" (hcp/whatItSaw/copy.ts), step 7.29, C4: ids `HcpWhatItSaw.<key>`. Values stop at a full stop:
 * `WhatItSawSummaryNoUntil` is `WhatItSawSummary`'s first sentence (and the same for the singular pair).
 */
export const HCP_WHAT_IT_SAW_WORD_SOURCE: WordSource = buildHcpWordSource(WHAT_IT_SAW_COPY, 'HcpWhatItSaw.', '[^.]+')

/** "Answers on" (hcp/answersOn/copy.ts), step 7.29, C5: ids `HcpAnswers.<key>`. */
export const HCP_ANSWERS_WORD_SOURCE: WordSource = buildHcpWordSource(ANSWERS_COPY, 'HcpAnswers.')

/**
 * The HCP copy tables, by the prefix of their word source, so a test can show no English text of one table is read
 * as a word of another: the catalogue asks every source and keeps the first word, so a text two tables share would
 * resolve to whichever source came first.
 */
export const HCP_COPY_TABLES: Record<string, Table> = {
  'Hcp.': HCP_COPY,
  'HcpWhatItSaw.': WHAT_IT_SAW_COPY,
  'HcpAnswers.': ANSWERS_COPY,
}
