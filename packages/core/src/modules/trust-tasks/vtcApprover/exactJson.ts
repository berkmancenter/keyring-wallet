/**
 * Reading JSON as it was received, or not at all.
 *
 * What a person approves must be what the digest covers, so a reply is read only when nothing in it changes by being
 * read: no member named twice in one object, no number JavaScript would round, no text that is not whole characters.
 * It is also read only up to a size and depth no real reply comes near.
 * Text is never normalised: the digest covers the characters as they came.
 *
 * @module trust-tasks/vtcApprover/exactJson
 */

export type InexactJsonReason = 'tooBig' | 'tooDeep' | 'syntax' | 'duplicateMember' | 'memberName' | 'number' | 'text'

/** The longest reply read, in characters. */
export const MAX_REPLY_LENGTH = 256 * 1024
/** How many objects and lists may be open at once. */
export const MAX_DEPTH = 64
/** The longest number read, in characters. A number the phone holds needs no more. */
const MAX_NUMBER_LENGTH = 25

/**
 * Names JavaScript gives a meaning of its own. `toJSON` also makes our canonical JSON skip sorting
 * (canonicalize 1.0.8), so the digest would not be the community's.
 */
export const SPECIAL_MEMBERS: readonly string[] = ['__proto__', 'toJSON']

export class InexactJson extends Error {
  constructor(readonly reason: InexactJsonReason) {
    super(`JSON not read: ${reason}`)
    this.name = 'InexactJson'
  }
}

/** A decimal as its sign, its digits without zeros at either end, and the power of ten of the last one. */
function decimalOf(text: string): string {
  const [, sign, whole, fraction = '', power = '0'] = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(
    text
  ) as string[]
  const digits = `${whole}${fraction}`.replace(/^0+/, '')
  const trimmed = digits.replace(/0+$/, '')
  if (trimmed === '') return '0'
  return `${sign}${trimmed}e${Number(power) - fraction.length + digits.length - trimmed.length}`
}

/** Whether JavaScript holds the number a JSON token names, and no other whole number reads the same. */
function holdsNumber(token: string): boolean {
  if (token.length > MAX_NUMBER_LENGTH) return false
  const value = Number(token)
  if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) return false
  return decimalOf(String(value)) === decimalOf(token)
}

/** Whether a string is whole characters: no half of a surrogate pair on its own. */
function isWholeText(text: string): boolean {
  try {
    encodeURIComponent(text)
    return true
  } catch {
    return false
  }
}

const TOKEN = /"[^"\\]*(?:\\.[^"\\]*)*"|-?\d[\d.eE+-]*|[{}[\],:]/g

/** The value of `text`, or an {@link InexactJson} when reading it would change it. */
export function readExactJson(text: string): unknown {
  if (text.length > MAX_REPLY_LENGTH) throw new InexactJson('tooBig')
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new InexactJson('syntax')
  }
  // The text is valid JSON, so its tokens are all that need looking at. One entry for each open object (the names it
  // has used) or list (undefined); a stack, not recursion, so depth costs nothing.
  const open: (Set<string> | undefined)[] = []
  let nameNext = false
  for (const [token] of text.matchAll(TOKEN)) {
    if (open.length > MAX_DEPTH) throw new InexactJson('tooDeep')
    const names = open[open.length - 1]
    if (token[0] === '"') {
      const string = JSON.parse(token) as string
      if (!isWholeText(string)) throw new InexactJson('text')
      if (nameNext && names) {
        if (SPECIAL_MEMBERS.includes(string)) throw new InexactJson('memberName')
        if (names.has(string)) throw new InexactJson('duplicateMember')
        names.add(string)
        nameNext = false
      }
    } else if (token === '{') {
      open.push(new Set())
      nameNext = true
    } else if (token === '[') {
      open.push(undefined)
      nameNext = false
    } else if (token === '}' || token === ']') {
      open.pop()
      nameNext = false
    } else if (token === ',') {
      nameNext = names !== undefined
    } else if (token !== ':' && !holdsNumber(token)) {
      throw new InexactJson('number')
    }
  }
  return value
}
