/**
 * What the agent chat logs: outcomes and errors by name, never a DID or a part of one, a record's id, or an error's
 * words. Read from the source, so a line added later is held to it too.
 */
import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'

import { errorName } from '../errorName'

const DIR = join(__dirname, '..')
const CALL = /(?:logger\??\.(?:info|warn|error|debug)|releaseWarn)\(/g

/** The text of each logging call in `source`, from its name to its closing bracket. */
function loggingCalls(source: string): string[] {
  return [...source.matchAll(CALL)].map((match) => {
    let depth = 0
    for (let i = (match.index as number) + match[0].length - 1; i < source.length; i++) {
      if (source[i] === '(') depth++
      if (source[i] === ')' && --depth === 0) return source.slice(match.index, i + 1)
    }
    return source.slice(match.index)
  })
}

/** What a logging call may not read. */
const FORBIDDEN =
  /didPrefix|[dD]id\b|[rR]ecord\b|\b(?:agentId|chatDid|id|label)\b(?=[^a-zA-Z(]*\})|\.message\b|String\(error/

describe('the agent chat logs names only', () => {
  const files = readdirSync(DIR).filter((f) => /\.tsx?$/.test(f))
  const calls = files.flatMap((f) => loggingCalls(readFileSync(join(DIR, f), 'utf8')).map((c) => [f, c] as const))

  it('finds the logging calls', () => {
    expect(calls.length).toBeGreaterThanOrEqual(15)
    expect(new Set(calls.map(([f]) => f))).toEqual(
      new Set(['carrier.ts', 'control.ts', 'introduce.ts', 'useAgentChat.ts'])
    )
  })

  it.each(calls)('%s: %s', (_file, call) => {
    expect(call).not.toMatch(FORBIDDEN)
  })

  it.each([
    'releaseWarn(`x to ${didPrefix(record.agentDid)}: y`)',
    'this.deps.logger?.info(`a chat event from ${agentId} was dropped`)',
    'logger.info(`refused a document from ${record.id}`)',
    'logger.info(`${type} to ${id} refused`)',
    'logger.warn(`chat session: ${error.message}`)',
    'logger.info(`a send: ${String(error)}`)',
    'logger.info(`resending ${label} failed`)',
  ])('CONTROL: %s is refused', (call) => {
    expect(loggingCalls(call)).toEqual([call])
    expect(call).toMatch(FORBIDDEN)
  })

  it('an error is said by its name, anything else by its type, and never by its words', () => {
    expect(errorName(new TypeError('no route to did:key:z6Mk'))).toBe('TypeError')
    expect(errorName('no route to did:key:z6Mk')).toBe('string')
    expect(errorName(undefined)).toBe('undefined')
  })
})
