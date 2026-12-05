/**
 * Which items of a memory read "On your profile" (`profileNotes.ts`): this session's record, and, once the notes are
 * read, each fact whose words are a note's (trimmed, spaces collapsed, the case kept). The hook's read is exercised by
 * the memory screen's suite (`memoryItemsScreen.test.tsx`).
 */
import type { MemoryItemView } from '../memoryItems'
import { keysOnProfile, noteWords } from '../profileNotes'

const DIET: MemoryItemView = {
  key: 'user/diet',
  title: 'Diet',
  text: 'Vegetarian',
  record: true,
  profileText: 'Vegetarian since 2019',
}
const MINE: MemoryItemView = { key: 'user/note-abcdefghij', text: 'I prefer mornings.' }
const FEEDBACK: MemoryItemView = {
  key: 'feedback/terse',
  title: 'Terse',
  text: 'Be terse',
  record: true,
  profileText: 'Be terse',
}
const NONE: ReadonlySet<string> = new Set()
const note = (text?: string) => ({ id: 'urn:uuid:1', text })

describe('noteWords', () => {
  it('trims and makes each run of white space one space, keeping the case', () => {
    expect(noteWords('  Vegetarian \t since\n\n2019  ')).toBe('Vegetarian since 2019')
    // CONTROL: the case is kept.
    expect(noteWords('VEGETARIAN')).toBe('VEGETARIAN')
  })
})

describe('keysOnProfile', () => {
  it("marks a fact whose words (profileText, else text) are a note's", () => {
    expect([...keysOnProfile([DIET, MINE], [note('Vegetarian since 2019')], NONE)]).toEqual(['user/diet'])
    expect([...keysOnProfile([DIET, MINE], [note('I prefer mornings.')], NONE)]).toEqual([MINE.key])
    // CONTROL: a record's row text alone is not its fact.
    expect([...keysOnProfile([DIET], [note('Vegetarian')], NONE)]).toEqual([])
  })

  it('spaces count once; CONTROL: the case counts', () => {
    expect(keysOnProfile([DIET], [note(' Vegetarian\n since  2019 ')], NONE).has('user/diet')).toBe(true)
    expect(keysOnProfile([DIET], [note('vegetarian since 2019')], NONE).has('user/diet')).toBe(false)
  })

  it("keeps this session's keys beside the notes' and, with no notes or no items, is the session's set itself", () => {
    const added = new Set([MINE.key])
    expect([...keysOnProfile([DIET, MINE], [note('Vegetarian since 2019')], added)].sort()).toEqual([
      'user/diet',
      MINE.key,
    ])
    expect(keysOnProfile([DIET, MINE], undefined, added)).toBe(added)
    expect(keysOnProfile(undefined, [note('Vegetarian since 2019')], added)).toBe(added)
    // Nothing new: the same set, so the view is not drawn again for nothing.
    expect(keysOnProfile([DIET, MINE], [note('I prefer mornings.')], added)).toBe(added)
  })

  it('never marks an item that is not a fact about the person, nor anything by an empty note', () => {
    expect(keysOnProfile([FEEDBACK], [note('Be terse')], NONE).size).toBe(0)
    const blank: MemoryItemView = { key: 'user/blank', text: '  ' }
    expect(keysOnProfile([blank], [note(''), note(' '), note(undefined)], NONE).size).toBe(0)
  })
})
