/**
 * What the agent chat logs: outcomes and errors by name, never a DID or a part of one, a record's id, or an error's
 * words. Read from the source, so a line added later is held to it too.
 */
import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'

import { agentLabel, agentLabelsForTests } from '../agentLabel'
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

/** What a call reads, an agent's number left out: that is the one thing said of an agent. */
const readsOf = (call: string): string => call.replace(/agentLabel\([\w.]+\)/g, '')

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
    expect(readsOf(call)).not.toMatch(FORBIDDEN)
  })

  it.each([
    'releaseWarn(`x to ${didPrefix(record.agentDid)}: y`)',
    'this.deps.logger?.info(`a chat event from ${agentId} was dropped`)',
    'logger.info(`refused a document from ${record.id}`)',
    'logger.info(`${type} to ${id} refused`)',
    'logger.warn(`chat session: ${error.message}`)',
    'logger.info(`a send: ${String(error)}`)',
    'logger.info(`resending ${label} failed`)',
    'logger.info(`to ${agentLabel(id)}, ${record.id}`)',
  ])('CONTROL: %s is refused', (call) => {
    expect(loggingCalls(call)).toEqual([call])
    expect(readsOf(call)).toMatch(FORBIDDEN)
  })

  it('an error is said by its name, anything else by its type, and never by its words', () => {
    expect(errorName(new TypeError('no route to did:key:z6Mk'))).toBe('TypeError')
    expect(errorName('no route to did:key:z6Mk')).toBe('string')
    expect(errorName(undefined)).toBe('undefined')
  })

  describe("an agent's number", () => {
    beforeEach(() => agentLabelsForTests())

    it('in the order they are first named, and the same each time', () => {
      expect(agentLabel('did:key:z6MkB')).toBe('agent 1')
      expect(agentLabel('did:key:z6MkA')).toBe('agent 2')
      expect(agentLabel('did:key:z6MkB')).toBe('agent 1')
    })

    it('starts again with a new launch, whoever is named first', () => {
      agentLabel('did:key:z6MkB')
      agentLabelsForTests()
      expect(agentLabel('did:key:z6MkA')).toBe('agent 1')
    })
  })
})
