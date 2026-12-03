/**
 * The two names on the AI agents switch fit on one line on a 320 pt phone at normal text size, in all three languages,
 * measured with the app's own font (the widths are read from the font file). Each side of the switch has half of the
 * bar: 320 less the bar's 14 pt margins and 3 pt padding (`switchStyles` in core's AiAgentsScreen).
 */
import { readFileSync } from 'fs'
import path from 'path'

import en from '../../../packages/core/src/localization/en/en.json'
import fr from '../../../packages/core/src/localization/fr/fr.json'
import ptBr from '../../../packages/core/src/localization/pt-br/pt-br.json'

const FONT = readFileSync(path.resolve(__dirname, '../../src/assets/fonts/SourceSans3-Bold.ttf'))
const SCREEN = readFileSync(
  path.resolve(__dirname, '../../../packages/core/src/screens/agents/AiAgentsScreen.tsx'),
  'utf8'
)
// The picked side is drawn bold, the wider of its two looks.
const SIDE_WIDTH = (320 - 2 * 14 - 2 * 3) / 2
const FONT_SIZE = 15

const table = (tag: string) => {
  for (let i = 0; i < FONT.readUInt16BE(4); i++) {
    const at = 12 + 16 * i
    if (FONT.toString('latin1', at, at + 4) === tag) return FONT.readUInt32BE(at + 8)
  }
  throw new Error(`the font has no ${tag} table`)
}

/** The font's glyph for a character, from its format 4 character map. */
const glyphOf = (code: number): number => {
  const cmap = table('cmap')
  for (let i = 0; i < FONT.readUInt16BE(cmap + 2); i++) {
    const sub = cmap + FONT.readUInt32BE(cmap + 4 + 8 * i + 4)
    if (FONT.readUInt16BE(sub) !== 4) continue
    const twice = FONT.readUInt16BE(sub + 6)
    for (let s = 0; s < twice; s += 2) {
      if (code > FONT.readUInt16BE(sub + 14 + s)) continue
      const start = FONT.readUInt16BE(sub + 16 + twice + s)
      if (code < start) return 0
      const delta = FONT.readUInt16BE(sub + 16 + 2 * twice + s)
      const rangeAt = sub + 16 + 3 * twice + s
      const range = FONT.readUInt16BE(rangeAt)
      if (range === 0) return (code + delta) & 0xffff
      const glyph = FONT.readUInt16BE(rangeAt + range + 2 * (code - start))
      return glyph === 0 ? 0 : (glyph + delta) & 0xffff
    }
  }
  throw new Error('the font has no format 4 character map')
}

const widthOf = (words: string) => {
  const perEm = FONT.readUInt16BE(table('head') + 18)
  const metrics = FONT.readUInt16BE(table('hhea') + 34)
  const hmtx = table('hmtx')
  let units = 0
  for (const letter of words) {
    const glyph = glyphOf(letter.codePointAt(0) as number)
    if (glyph === 0) throw new Error(`the font has no "${letter}"`)
    units += FONT.readUInt16BE(hmtx + 4 * Math.min(glyph, metrics - 1))
  }
  return (units / perEm) * FONT_SIZE
}

describe('the AI agents switch on a 320 pt phone', () => {
  it('is drawn as this test measures it', () => {
    expect(SCREEN).toMatch(/margin: 14,\n\s+marginBottom: 0,\n\s+padding: 3,/)
    expect(SCREEN).toMatch(/word: \{ fontFamily: 'SourceSans3-Regular', fontSize: 15,/)
    expect(SCREEN).toMatch(/pickedWord: \{ fontFamily: 'SourceSans3-Bold'/)
  })

  it.each([
    ['en', en],
    ['fr', fr],
    ['pt-BR', ptBr],
  ])('%s: each name fits its side on one line', (_, words) => {
    for (const name of [words.ConnectedAgents.ListSwitchBase, words.ConnectedAgents.ListSwitchHcp])
      expect([name, widthOf(name) <= SIDE_WIDTH]).toEqual([name, true])
  })

  it('CONTROL: a longer name does not', () => {
    expect(widthOf('Tools with access to memories')).toBeGreaterThan(SIDE_WIDTH)
  })
})
