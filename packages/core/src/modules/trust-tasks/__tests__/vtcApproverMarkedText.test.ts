/**
 * Marked text (vtcApprover/screens/markedText): every character that turns text around, or can't be seen, is tagged
 * where it stands, and the pieces always join back into the exact text, in its stored order.
 */
import { approvalText } from '../vtcApprover/screens/copy'
import { hasMarks, markedText, markOf } from '../vtcApprover/screens/markedText'

const joined = (text: string) =>
  markedText(text)
    .map((piece) => piece.text)
    .join('')

describe('markedText', () => {
  test('plain text is one piece, unmarked', () => {
    expect(markedText('Make Sam an admin')).toEqual([{ text: 'Make Sam an admin' }])
    expect(hasMarks('Make Sam an admin')).toBe(false)
  })

  test.each([
    ['right-to-left override', '\u202E'],
    ['left-to-right override', '\u202D'],
    ['right-to-left embedding', '\u202B'],
    ['pop directional formatting', '\u202C'],
    ['right-to-left isolate', '\u2067'],
    ['first strong isolate', '\u2068'],
    ['pop directional isolate', '\u2069'],
    ['left-to-right mark', '\u200E'],
    ['right-to-left mark', '\u200F'],
    ['Arabic letter mark', '\u061C'],
  ])('a %s turns text around', (_name, character) => {
    expect(markOf(character)).toBe('turnsAround')
  })

  test.each([
    ['zero width space', '\u200B'],
    ['zero width joiner', '\u200D'],
    ['byte order mark', '\uFEFF'],
    ['soft hyphen', '\u00AD'],
    ['word joiner', '\u2060'],
    ['null', '\u0000'],
    ['escape', '\u001B'],
    ['line separator', '\u2028'],
    ['variation selector', '\uFE0F'],
    ['tag character', '\u{E0041}'],
  ])('a %s is hidden', (_name, character) => {
    expect(markOf(character)).toBe('hidden')
  })

  test('ordinary letters, digits, spaces and line breaks are not marked', () => {
    for (const character of ['a', 'Z', '7', ' ', '\n', '\t', 'é', 'ß', '日', 'ع', 'ש', '😀']) {
      expect(markOf(character)).toBeUndefined()
    }
  })

  test('a mark is tagged where it stands, and the pieces join back exactly', () => {
    const text = 'role: member\u202Eowner\u202C note: ok\u200Bgo'
    expect(markedText(text)).toEqual([
      { text: 'role: member' },
      { text: '\u202E', mark: 'turnsAround' },
      { text: 'owner' },
      { text: '\u202C', mark: 'turnsAround' },
      { text: ' note: ok' },
      { text: '\u200B', mark: 'hidden' },
      { text: 'go' },
    ])
    expect(joined(text)).toBe(text)
  })

  test('mixed right-to-left text: the letters stay in their stored order, and only the controls are tagged', () => {
    // Hebrew and Arabic letters are text, not marks; the override between them is a mark.
    const text = 'admin שלום\u202Eمرحبا abc\u2066x\u2069'
    const pieces = markedText(text)
    expect(pieces.filter((piece) => piece.mark).map((piece) => piece.text)).toEqual(['\u202E', '\u2066', '\u2069'])
    expect(pieces.filter((piece) => !piece.mark).map((piece) => piece.text)).toEqual(['admin שלום', 'مرحبا abc', 'x'])
    expect(joined(text)).toBe(text)
  })

  test('a character outside the basic plane is never split in half', () => {
    const text = '😀\u{E0041}😀'
    expect(markedText(text)).toEqual([{ text: '😀' }, { text: '\u{E0041}', mark: 'hidden' }, { text: '😀' }])
    expect(joined(text)).toBe(text)
  })

  test('marks side by side are each their own piece', () => {
    expect(markedText('\u202E\u200B')).toEqual([
      { text: '\u202E', mark: 'turnsAround' },
      { text: '\u200B', mark: 'hidden' },
    ])
  })
})

describe('the tags are words in every language', () => {
  test.each(['en', 'fr', 'ptBr'] as const)('%s', (lang) => {
    for (const key of ['markTurnsAround', 'markHidden'] as const) {
      const word = approvalText(key, lang)
      expect(word.trim().length).toBeGreaterThan(3)
      expect(hasMarks(word)).toBe(false)
    }
    expect(approvalText('markTurnsAround', lang)).not.toBe(approvalText('markHidden', lang))
  })
})
