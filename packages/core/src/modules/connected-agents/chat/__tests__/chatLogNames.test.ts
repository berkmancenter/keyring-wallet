/**
 * What the agent chat logs: outcomes and errors by name, and an agent by its number. Read from the source, so a line
 * added later is held to it too. An allow list: a logging call takes one text, and what is put into that text is one of
 * the helpers or named outcomes below. Anything else is refused, whatever it is.
 *
 * It reads names, not values: a variable on the list that is given something else is not seen.
 */
import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import * as ts from 'typescript'

import { agentLabel, agentLabelsForTests } from '../agentLabel'
import { errorName } from '../errorName'

const CHAT = join(__dirname, '..')
const MODULE = join(CHAT, '..')
/** The files outside the chat that log for it. */
const OUTSIDE = ['ConnectedAgentsRoot.tsx', 'ConnectedAgentsProvider.tsx', 'services.ts']

const METHODS = new Set(['trace', 'debug', 'info', 'log', 'warn', 'error', 'fatal', 'test'])
/** Each makes a fixed word of what it is given. */
const HELPERS = new Set(['agentLabel', 'errorName', 'errorLine', 'sendOutcomeName', 'printableCode', 'messageKind'])
/** Per file: its outcomes, counts and times, and its prefix. A name is safe only where it is known what it holds. */
const NAMED: Record<string, readonly string[]> = {
  'carrier.ts': ['LOG_PREFIX', 'outcome', 'outcome.result', 'bits'],
  'control.ts': ['LOG_PREFIX', 'check.result', 'parsed.reason', 'reason', 'type', 'intent.type', 'result.result'],
  'introduce.ts': ['INTRODUCTION_LOG_PREFIX', 'outcome', 'kept'],
  'useAgentChat.ts': ['LOG_PREFIX', 'delivery', 'reason', 'parsed.reason'],
  'services.ts': [
    ...['INTRODUCTION_LOG_PREFIX', 'PAIRING_LOG_PREFIX', 'RECONCILE_LOG_PREFIX'],
    ...['label', 'stepMs', 'runMs', 'endsNotWritten'],
  ],
  'ConnectedAgentsProvider.tsx': ['LIST_LOG_PREFIX', 'skipped'],
}

/** As its own kind: a `.ts` file read as `.tsx` is misread from its first generic arrow on. */
const parse = (source: string, kind: ts.ScriptKind) =>
  ts.createSourceFile('x', source, ts.ScriptTarget.Latest, true, kind)

/** The expression inside any `!`, brackets or type cast around it: `logger!`, `(logger)`, `logger as L` are `logger`. */
function unwrap(e: ts.Expression): ts.Expression {
  while (
    ts.isNonNullExpression(e) ||
    ts.isParenthesizedExpression(e) ||
    ts.isAsExpression(e) ||
    ts.isTypeAssertionExpression(e) ||
    ts.isSatisfiesExpression(e)
  )
    e = e.expression
  return e
}

/** The last name of what a method is taken from: `this.deps.logger` is `logger`. */
function receiverName(on: ts.Expression): string {
  const e = unwrap(on)
  if (ts.isIdentifier(e)) return e.text
  if (ts.isPropertyAccessExpression(e)) return e.name.text
  return ''
}

/** Whether `callee` logs: `releaseWarn`, or a method of a logger, of the console, or `services.log`. */
function logs(target: ts.Expression): boolean {
  const callee = unwrap(target)
  if (ts.isIdentifier(callee)) return callee.text === 'releaseWarn'
  const [on, method] = ts.isPropertyAccessExpression(callee)
    ? [callee.expression, callee.name.text]
    : ts.isElementAccessExpression(callee)
      ? [callee.expression, undefined]
      : [undefined, undefined]
  if (!on) return false
  const receiver = receiverName(on)
  if (!/^(logger|console)$/i.test(receiver)) return receiver === 'services' && method === 'log'
  // A method taken by a computed name is a logging call too, and is never allowed.
  return method === undefined || METHODS.has(method)
}

/**
 * A logging function handed on rather than called (`p.catch(console.error)`, `then(logger.warn)`,
 * `onError: releaseWarn`): whatever it is later given is logged, unread here. Never allowed.
 */
function handedOn(source: string, kind = ts.ScriptKind.TS): ts.Node[] {
  const found: ts.Node[] = []
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      let outer: ts.Node = node
      while (
        ts.isNonNullExpression(outer.parent) ||
        ts.isParenthesizedExpression(outer.parent) ||
        ts.isAsExpression(outer.parent) ||
        ts.isTypeAssertionExpression(outer.parent) ||
        ts.isSatisfiesExpression(outer.parent)
      )
        outer = outer.parent
      const called = ts.isCallExpression(outer.parent) && outer.parent.expression === outer
      // `services.log = (line) => ...` sets the function up; it does not hand one on.
      const assignedTo =
        ts.isBinaryExpression(outer.parent) &&
        outer.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        outer.parent.left === outer
      const isPartOfLonger = ts.isPropertyAccessExpression(node.parent) && node.parent.expression === node
      const declared =
        ts.isImportSpecifier(node.parent) ||
        ts.isImportClause(node.parent) ||
        ts.isExportSpecifier(node.parent) ||
        ts.isFunctionDeclaration(node.parent) ||
        (ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)
      if (!called && !assignedTo && !isPartOfLonger && !declared && logs(node as ts.Expression)) found.push(node)
    }
    ts.forEachChild(node, visit)
  }
  visit(parse(source, kind))
  return found
}

function loggingCalls(source: string, kind = ts.ScriptKind.TS): ts.CallExpression[] {
  const found: ts.CallExpression[] = []
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && logs(node.expression)) found.push(node)
    ts.forEachChild(node, visit)
  }
  visit(parse(source, kind))
  return found
}

function allowedText(e: ts.Expression, file: string): boolean {
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return true
  if (ts.isTemplateExpression(e)) return e.templateSpans.every((span) => allowedText(span.expression, file))
  if (ts.isParenthesizedExpression(e)) return allowedText(e.expression, file)
  if (ts.isConditionalExpression(e)) return allowedText(e.whenTrue, file) && allowedText(e.whenFalse, file)
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken)
    return allowedText(e.left, file) && allowedText(e.right, file)
  if (ts.isCallExpression(e)) return ts.isIdentifier(e.expression) && HELPERS.has(e.expression.text)
  return (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e)) && (NAMED[file] ?? []).includes(e.getText())
}

function allowed(call: ts.CallExpression, file: string): boolean {
  if (ts.isElementAccessExpression(call.expression) || call.arguments.length !== 1) return false
  const [text] = call.arguments
  // A text alone, not a name: what is logged is read where it is logged.
  return (
    (ts.isStringLiteral(text) || ts.isNoSubstitutionTemplateLiteral(text) || ts.isTemplateExpression(text)) &&
    allowedText(text, file)
  )
}

describe('the agent chat logs names only', () => {
  const files = [
    ...readdirSync(CHAT)
      .filter((f) => /\.tsx?$/.test(f))
      .map((f) => join(CHAT, f)),
    ...OUTSIDE.map((f) => join(MODULE, f)),
  ]
  // The one line passed on as it is: `services.log` of the root, whose only caller is read here as well.
  const PASSED_ON = 'agent.config?.logger?.warn(line)'
  const calls = files.flatMap((f) =>
    loggingCalls(readFileSync(f, 'utf8'), f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
      .filter((c) => c.getText() !== PASSED_ON)
      .map((c) => [f.split('/').pop() as string, c.getText().replace(/\s+/g, ' '), c] as const)
  )

  it('finds the logging calls, in each file that has some', () => {
    // 30 with services.ts's line for a VTA grant list that could not be read (fixed words, no ids); 31 with
    // control.ts's refused suggested note (the agent's label and the reason, never the text); 32 with control.ts's
    // refused HCP binding (the agent's label and the reason, never a DID); 33 with control.ts's refused room read report
    // (room reads R6: the agent's label and the reason, never a key or an author).
    expect(calls).toHaveLength(33)
    expect([...new Set(calls.map(([f]) => f))].sort()).toEqual(
      [...OUTSIDE, 'carrier.ts', 'control.ts', 'introduce.ts', 'useAgentChat.ts'].sort()
    )
  })

  it.each(calls)('%s: %s', (file, _text, call) => {
    expect(allowed(call, file)).toBe(true)
  })

  it('no file hands a logging function on to be called later', () => {
    const handed = files.flatMap((f) =>
      handedOn(readFileSync(f, 'utf8'), f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS).map(
        (n) => `${f.split('/').pop()}: ${n.getText()}`
      )
    )
    expect(handed).toEqual([])
  })

  it.each([
    'releaseWarn(`x to ${didPrefix(record.agentDid)}: y`)',
    'this.deps.logger?.info(`a chat event from ${agentId} was dropped`)',
    'logger.info(`refused a document from ${record.id}`)',
    'logger.info(`${type} to ${id} refused`)',
    'logger.warn(`chat session: ${error.message}`)',
    'logger.warn(`chat session: ${error}`)',
    'logger.warn(`chat session: ${error.stack}`)',
    'logger.warn(`chat session: ${JSON.stringify(error)}`)',
    'logger.info(`a send: ${String(e)}`)',
    "logger.warn('x', error)",
    "logger.warn('x', { error })",
    'logger.info(`to ${agentId.slice(0, 24)}`)',
    "logger.info('x ' + agentId)",
    'logger.info(`from ${envelope.issuer}`)',
    'logger.info(`refused: ${check.detail}`)',
    'logger.info(`to ${agentLabel(id)}, ${record.id}`)',
    'logger.info(`to ${agentLabel(id) + id}`)',
    'logger.info(`x ${kept ? id : outcome}`)',
    'logger.info(`x ${code ?? id}`)',
    'logger.info(`x ${other.agentLabel(id)}`)',
    'logger.info(line)',
    'logger.info()',
    "logger['info'](`x`)",
    'logger.trace(`x ${agentId}`)',
    'logger.fatal(`x ${agentId}`)',
    'logger.log(`x ${agentId}`)',
    'console.log(agentId)',
    'console.warn(`x ${agentId}`)',
    'console.error(error)',
    'services.log?.(`x ${agentId}`)',
    // Wrapped: a `!`, brackets or a type cast around the logger still log.
    'logger!.info(`x ${agentId}`)',
    'this.deps.logger!.warn(`x ${agentId}`)',
    '(logger).info(`x ${agentId}`)',
    '(logger as Logger).info(`x ${agentId}`)',
    '(<Logger>logger).info(`x ${agentId}`)',
    '(console.warn)(`x ${agentId}`)',
    '(releaseWarn)(`x ${agentId}`)',
  ])('CONTROL: %s is refused', (source) => {
    const found = loggingCalls(source)
    expect(found).toHaveLength(1)
    for (const file of Object.keys(NAMED)) expect(allowed(found[0], file)).toBe(false)
  })

  it.each([
    ['useAgentChat.ts', 'logger.info(`${LOG_PREFIX} to ${agentLabel(record.id)}: ${delivery} (${reason})`)'],
    ['carrier.ts', "releaseWarn('x')"],
    ['carrier.ts', "logger.info(`x ${printableCode(code) ?? 'none'}`)"],
    ['introduce.ts', 'logger.info(`x${kept ? ` (${kept})` : ``}`)'],
  ])('CONTROL: in %s, %s is allowed', (file, source) => {
    const found = loggingCalls(source)
    expect(found).toHaveLength(1)
    expect(allowed(found[0], file)).toBe(true)
  })

  it("CONTROL: a name that is safe in one file is refused in another, where it holds an agent's id", () => {
    const [call] = loggingCalls('logger.info(`resending ${label} failed`)')
    expect(allowed(call, 'services.ts')).toBe(true)
    expect(allowed(call, 'control.ts')).toBe(false)
  })

  it.each([
    'p.catch(console.error)',
    'p.then(undefined, logger.warn)',
    'p.catch(this.deps.logger!.warn)',
    'p.catch((logger as Logger).info)',
    'const onError = releaseWarn',
    'setOnError(console.log)',
  ])('CONTROL: %s hands a logging function on, and is found', (source) => {
    expect(handedOn(source)).toHaveLength(1)
  })

  it('CONTROL: a logging call, an import of the logger and a method of something else are not handed on', () => {
    expect(
      handedOn(
        "import { releaseWarn } from './releaseLog'\nreleaseWarn('x')\nlogger.info('x')\np.catch(store.save)\nconst l = logger\nservices.log = (line) => logger.warn(line)"
      )
    ).toEqual([])
  })

  it('CONTROL: a call that does not log is not read', () => {
    expect(loggingCalls('info(x); store.warn(x); services.other(x); logger.child(x)')).toEqual([])
  })

  it('the errors thrown by the files that log hold no identifier', () => {
    const held = files
      .filter((f) => /\/(carrier|control|introduce|useAgentChat)\.ts$/.test(f))
      .flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/new Error\(\s*`([^`]*)`/g)].map((m) => m[1]))
      .flatMap((text) => [...text.matchAll(/\$\{([^}]*)\}/g)].map((m) => m[1]))
      .filter((read) => /[dD]id\b|[rR]ecord\b|\.id\b|[iI]d$/.test(read))
    expect(held).toEqual([])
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
