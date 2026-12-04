/** A reply is read only when nothing in it changes by being read. */
import { MAX_DEPTH, MAX_REPLY_LENGTH, readExactJson } from '../vtcApprover/exactJson'
import { stepUpDigest } from '../vtcApprover/stepUpDigest'

const outcome = (text: string) => {
  try {
    return readExactJson(text)
  } catch (error) {
    return `refused: ${(error as { reason: string }).reason}`
  }
}

describe('readExactJson', () => {
  test('reads ordinary JSON as JSON.parse does', () => {
    const text = ' {"a": [1, {"b": null}, true, [], {}], "c": "x\\"},{[:1e400", "d": {"a": -2.5}, "e": "é\\n", "": 0} '
    expect(readExactJson(text)).toEqual(JSON.parse(text))
    for (const one of ['1', '"x"', 'null', '[]', '{}']) expect(readExactJson(one)).toEqual(JSON.parse(one))
  })

  test.each(['', '{', '{"a":1,}', "{'a':1}", '[01]', 'undefined'])('not JSON: %s', (text) => {
    expect(outcome(text)).toBe('refused: syntax')
  })

  test.each([
    ['in the outer object', '{"a":1,"a":1}'],
    ['in an inner object', '[{"x":{"b":1,"c":2,"b":3}}]'],
    ['after an inner object', '{"a":{"b":1},"c":[{"d":1}],"a":2}'],
    ['spelled with an escape', '{"a":1,"\\u0061":2}'],
  ])('a member named twice is refused: %s', (_where, text) => {
    expect(outcome(text)).toBe('refused: duplicateMember')
  })

  test.each([
    ['in two objects', '{"a":{"b":1},"c":{"b":2}}'],
    ['in a list of objects', '[{"a":1},{"a":2}]'],
    ['as a name and as a value', '{"a":"a","b":["a","a"]}'],
    ['composed and decomposed, which are different text', '{"\\u00e9":1,"e\\u0301":2}'],
  ])('a name used again elsewhere is read: %s', (_where, text) => {
    expect(outcome(text)).toEqual(JSON.parse(text))
  })

  test.each([
    '0',
    '-0',
    '1',
    '1.0',
    '1e2',
    '1E+2',
    '12.50',
    '0.1',
    '1e-7',
    '-1.5e3',
    '0e999',
    '9007199254740991',
    '-9007199254740991',
  ])('a number that is held exactly is read: %s', (token) => {
    expect(outcome(`{"n":[${token}]}`)).toEqual({ n: [Number(token)] })
  })

  test.each([
    '9007199254740992',
    '9007199254740993',
    '-9007199254740992',
    '-9007199254740993',
    '1e16',
    '1e400',
    '-1e400',
    '1e-400',
    '0.1000000000000000055',
    '0.30000000000000001',
    '1.00000000000000000001',
    // 26 characters: longer than any number read, though its value would be held.
    '1.000000000000000000000000',
  ])('a number outside the safe integer range, or that does not keep its value, is refused: %s', (token) => {
    expect(outcome(`{"n":[${token}]}`)).toBe('refused: number')
  })

  test.each(['"\\ud800"', '"\\udc00x"', '{"\\ud800":1}'])(
    'text that is not whole characters is refused: %s',
    (text) => {
      expect(outcome(text)).toBe('refused: text')
    }
  )

  test('a whole pair is read', () => {
    expect(outcome('"\\ud83d\\ude00"')).toBe('😀')
  })

  test('a reply as deep as allowed is read, and one deeper is not', () => {
    const nested = (depth: number) => `${'['.repeat(depth)}1${']'.repeat(depth)}`
    expect(outcome(nested(MAX_DEPTH))).toEqual(JSON.parse(nested(MAX_DEPTH)))
    expect(outcome(nested(MAX_DEPTH + 1))).toBe('refused: tooDeep')
  })

  test('a reply as long as allowed is read, and one longer is not', () => {
    const long = (length: number) => `"${'x'.repeat(length - 2)}"`
    expect(outcome(long(MAX_REPLY_LENGTH))).toHaveLength(MAX_REPLY_LENGTH - 2)
    expect(outcome(long(MAX_REPLY_LENGTH + 1))).toBe('refused: tooBig')
  })

  test('a long reply of one kind is read without trouble', () => {
    expect(outcome(`"${'\\n'.repeat(100_000)}"`)).toHaveLength(100_000)
    const digits = `[1${'0'.repeat(200_000)}]`
    expect(outcome(digits)).toBe('refused: number')
  })

  test.each(['{"__proto__":{"a":1}}', '[{"a":{"toJSON":1}}]', '{"\\u0074oJSON":null}'])(
    'a name JavaScript gives a meaning of its own is refused: %s',
    (text) => {
      expect(outcome(text)).toBe('refused: memberName')
    }
  )

  test('those names are read as values', () => {
    expect(outcome('["__proto__","toJSON"]')).toEqual(['__proto__', 'toJSON'])
  })
})

describe('text is never normalised', () => {
  test('composed and decomposed text have different digests', () => {
    const digest = (text: string) => stepUpDigest('https://trusttasks.org/spec/acl/grant/0.1', { label: text }, 'chal')
    expect('é'.normalize('NFD')).toBe('é')
    expect(digest('é')).not.toBe(digest('é'))
  })
})
