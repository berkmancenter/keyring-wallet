/**
 * A text split into pieces for the approve screen, with every character that could mislead a reader tagged where it
 * stands: characters that turn text around (bidirectional controls), and characters that can't be seen. Nothing is
 * removed, replaced or reordered: the pieces join back into the exact text, in its stored order.
 *
 * @module trust-tasks/vtcApprover/screens/markedText
 */

export type MarkKind =
  /** Changes the direction text is shown in (Unicode bidirectional controls). */
  | 'turnsAround'
  /** Takes no visible space, or is a control character. */
  | 'hidden'

export type TextPiece = { text: string; mark?: MarkKind }

/** Embeddings, overrides and isolates (U+202A–U+202E, U+2066–U+2069) and the three direction marks. */
const TURNS_AROUND = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/

/**
 * Zero-width and other invisible characters, controls other than tab and line breaks, and the line and paragraph
 * separators: shown as a tag, never as nothing.
 */
// Control characters, joiners and selectors are what this finds, each one on its own, so they are in the pattern on
// purpose.
/* eslint-disable no-control-regex, no-misleading-character-class */
const HIDDEN =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u00AD\u034F\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200D\u2028-\u202F\u205F-\u2064\u206A-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF0-\uFFFB]/
/* eslint-enable no-control-regex, no-misleading-character-class */

/** The mark a single character takes, if any. Direction first: those are the ones that change what a reader sees. */
export function markOf(character: string): MarkKind | undefined {
  if (TURNS_AROUND.test(character)) return 'turnsAround'
  if (HIDDEN.test(character)) return 'hidden'
  // Tag characters (U+E0000–U+E007F) and variation selectors supplement (U+E0100–U+E01EF), outside the BMP.
  const code = character.codePointAt(0) ?? 0
  if ((code >= 0xe0000 && code <= 0xe007f) || (code >= 0xe0100 && code <= 0xe01ef)) return 'hidden'
  return undefined
}

/** Split `text` into plain runs and one piece per marked character. Joined, the pieces are `text` exactly. */
export function markedText(text: string): TextPiece[] {
  const pieces: TextPiece[] = []
  let plain = ''
  // By code point, so a character outside the BMP is never split in half.
  for (const character of text) {
    const mark = markOf(character)
    if (!mark) {
      plain += character
      continue
    }
    if (plain) pieces.push({ text: plain })
    plain = ''
    pieces.push({ text: character, mark })
  }
  if (plain) pieces.push({ text: plain })
  return pieces
}

/** Whether a text has any marked character. */
export const hasMarks = (text: string): boolean => markedText(text).some((piece) => piece.mark)
