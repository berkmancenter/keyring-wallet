/**
 * Who may mark a document as this flow's own or as signed, have one signed, or send one: read with TypeScript's own
 * parser from every source file, so no spelling of an import gets past it.
 */
import { existsSync, readdirSync, readFileSync } from 'fs'
import path from 'path'
import ts from 'typescript'

const ROOT = path.resolve(__dirname, '../../../../../..')

/** The only files that may take anything from each of these. */
const MAY_IMPORT: Record<string, string[]> = {
  outgoing: ['approverStatement', 'enrolRequest', 'gate', 'identitySignature', 'signedDocument'],
  signedDocument: ['communityPost', 'identitySignature'],
  identitySignature: ['approveFlow', 'approverStatus', 'enrolFlow'],
}
/** The only files that may take these names. Nobody outside its own file may call the rest. */
const MAY_TAKE: Record<string, string[]> = {
  outgoing: ['approverStatement', 'enrolRequest'],
  markSigned: ['identitySignature'],
  signedOnce: [],
  spendSigned: ['communityPost'],
  signAsIdentity: [],
  withIdentityAgent: ['approveFlow', 'approverStatus', 'enrolFlow'],
}
const PROTECTED = new RegExp(`(^|/)(${Object.keys(MAY_IMPORT).join('|')})(\\.[jt]sx?)?$`)
const moduleOf = (specifier: string) => PROTECTED.exec(specifier)?.[2]

/** What a source does that it may not. `own` is its file's name without the ending. */
function problems(own: string, text: string): string[] {
  const source = ts.createSourceFile('x.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: string[] = []
  const taken = new Set<string>()
  const from = (module: string) => {
    if (module !== own && !MAY_IMPORT[module].includes(own)) found.push(`imports ${module}`)
  }
  const take = (name: string) => {
    if (name in MAY_TAKE && !MAY_TAKE[name].includes(own)) found.push(`takes ${name}`)
  }
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
      const module = moduleOf(node.moduleSpecifier.text)
      if (module) {
        from(module)
        const bindings = node.importClause?.namedBindings
        if (bindings && ts.isNamespaceImport(bindings)) found.push(`takes all of ${module}`)
        if (node.importClause?.name) found.push(`takes a default from ${module}`)
        if (bindings && ts.isNamedImports(bindings)) {
          for (const { propertyName, name } of bindings.elements) {
            take((propertyName ?? name).text)
            if ((propertyName ?? name).text in MAY_TAKE) taken.add(name.text)
          }
        }
      }
    } else if (ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
        const module = moduleOf(node.moduleSpecifier.text)
        if (module) found.push(`passes on ${module}`)
      }
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      const specifier = node.moduleReference.expression
      if (ts.isStringLiteralLike(specifier) && moduleOf(specifier.text))
        found.push(`requires ${moduleOf(specifier.text)}`)
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression
      const loads =
        callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require')
      const [specifier] = node.arguments
      if (loads && specifier) {
        if (ts.isStringLiteralLike(specifier)) {
          if (moduleOf(specifier.text)) found.push(`requires ${moduleOf(specifier.text)}`)
        } else if (/vtcApprover|outgoing|signedDocument|identitySignature/.test(specifier.getText())) {
          found.push('requires what it works out')
        }
      }
    } else if (ts.isIdentifier(node) && taken.has(node.text)) {
      // Once taken it may only be called: handed on, kept or exported, anybody could call it.
      const called = ts.isCallExpression(node.parent) && node.parent.expression === node
      if (!called && !ts.isImportSpecifier(node.parent)) found.push(`hands on ${node.text}`)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

function* sources(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (/^(__tests__|__mocks__|node_modules|build|lib|dist)$/.test(entry.name)) continue
    const file = path.join(dir, entry.name)
    if (entry.isDirectory()) yield* sources(file)
    else if (/\.[cm]?[jt]sx?$/.test(entry.name)) yield file
  }
}

test('only where a document is made, checked or sent, in the app and every package', () => {
  const packages = readdirSync(path.join(ROOT, 'packages')).map((name) => path.join(ROOT, 'packages', name, 'src'))
  const found: string[] = []
  let seen = 0
  let read = 0
  for (const dir of [path.join(ROOT, 'app', 'src'), ...packages].filter((d) => existsSync(d))) {
    for (const file of sources(dir)) {
      seen++
      const text = readFileSync(file, 'utf8')
      if (!/outgoing|signedDocument|identitySignature/.test(text)) continue
      read++
      const own = path.basename(file).replace(/\.[^.]+$/, '')
      found.push(...problems(own, text).map((problem) => `${path.relative(ROOT, file)}: ${problem}`))
    }
  }
  expect(seen).toBeGreaterThan(1000)
  // This flow's own files are among them, or nothing was looked at.
  expect(read).toBeGreaterThanOrEqual(6)
  expect(found).toEqual([])
}, 60000)

describe('what it finds', () => {
  test.each([
    ["import { outgoing } from './outgoing'"],
    ["import{outgoing}from'./outgoing'"],
    ["import { outgoing /* its */ as mine } from './outgoing'"],
    ["import { frozen, // it's\n outgoing as mine } from '../vtcApprover/outgoing'"],
    ["import { outgoing } from './outgoing.ts'"],
    ["import type { Outgoing } from './outgoing'"],
    ["import './outgoing'"],
    ["import * as all from './outgoing'"],
    ["import all from './signedDocument'"],
    ["import { signedOnce } from './signedDocument'"],
    ["import all = require('./outgoing')"],
    ["const { outgoing } = require('./outgoing',)"],
    ['const { outgoing } = require(`./outgoing`)'],
    ["const all = require('./vtcApprover/' + name)"],
    ["const all = await import(/* c */ './identitySignature')"],
    ["export { signAsIdentity } from './identitySignature'"],
    ["export * from './signedDocument'"],
    ["export type A = number\nexport {} \nexport * as all from './outgoing'"],
  ])('anybody else: %s', (text) => {
    expect(problems('anyFile', text)).not.toEqual([])
  })

  test.each([
    ['approverStatement', "import { outgoing } from './outgoing'\nexport { outgoing }"],
    ['approverStatement', "import { outgoing as o } from './outgoing'\nexport const mine = o"],
    ['approverStatement', "import { outgoing } from './outgoing'\nexport default outgoing"],
    ['approverStatement', "import { outgoing } from './outgoing'\nregister(outgoing)"],
    ['approverStatement', "export { outgoing } from './outgoing'"],
    ['gate', "import { outgoing } from './outgoing'"],
    ['communityPost', "import { markSigned } from './signedDocument'"],
    ['identitySignature', "import { signedOnce } from './signedDocument'"],
  ])('%s, where it may not: %s', (own, text) => {
    expect(problems(own, text)).not.toEqual([])
  })

  test.each([
    ['approverStatement', "import { frozen, outgoing, type About } from './outgoing'\noutgoing(frozen({}), {})"],
    ['identitySignature', "import { markSigned } from './signedDocument'\nreturn markSigned(a, b)"],
    ['communityPost', "import { spendSigned } from './signedDocument'\nif (!spendSigned(d)) throw e"],
    ['gate', "import type { MadeAbout } from './outgoing'"],
    ['anyFile', "import { outgoing } from './somethingElse'\n// import { outgoing } from './outgoing'"],
    ['anyFile', 'const text = "import { outgoing } from \'./outgoing\'"'],
  ])('nothing wrong in %s: %s', (own, text) => {
    expect(problems(own, text)).toEqual([])
  })
})
