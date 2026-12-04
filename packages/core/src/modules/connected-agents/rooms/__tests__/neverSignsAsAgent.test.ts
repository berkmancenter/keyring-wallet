/**
 * Plan §7.14, clause 9: "the plugin, which holds the agent's key, writes the record: 7.15; Keyring never signs as the
 * agent". A static check, in the style of the release gate's walk (`../../__tests__/releaseGate.test.ts`): no non-test
 * file under `connected-agents/` makes a signature or a proof whose signer is the agent's DID or key.
 *
 * **What counts as a signing call.** Each signing primitive the module reaches, and where its signer is:
 * - `signDocumentProof(agent, document, SIGNER, options)`, `signEnvelope(agent, doc, SIGNER)` and
 *   `signIntroduction(agent, doc, SIGNER)`: the DID whose key signs;
 * - `signForMediator(document, SIGNER)`, the carrier's injected signer;
 * - `vtaVdcSigner(port, SIGNER)`, the key id the owner's VTA signs a VDC with, and the `keyId` of a
 *   `KEYS_SIGN_DOCUMENT_TASK` task;
 * - `personaSigningKeyId(SIGNER)` and a port's `signingKeyIdOf(SIGNER)`, which turn a DID into the key id that signs;
 * - `SIGNER.sign(...)`, a signer object (the deviceEnrol lock, the administrator, a `VdcSigner`).
 *
 * **The rule, per call.** The signer expression is read with TypeScript's parser, and every local name in it is
 * followed to its declaration in the enclosing scopes (a `const`, a `let`, a parameter). Then:
 * - no name in it is the agent's: `agentDid`, `authorDid` (the delegation record's author is the agent), a grant's
 *   `credentialSubject` (the agent), or an `agentKey…` / `agentVerificationMethod…`. This is the claim;
 * - and it names a signer this test knows as the owner's persona or the phone (`SIGNS_AS` below), or it is a parameter
 *   of one of the signing primitives themselves (a pass-through: the callers are what is checked). A signing call
 *   whose signer is neither fails, so a new signer must be classified here before it lands. That keeps the check
 *   closed: an unknown signer is never taken to be the owner.
 *
 * And the files that only verify (`rooms/delegationRecord.ts`, `rooms/hooks.ts`) import no signing primitive at all.
 *
 * Test files are files under a `__tests__` directory, `*.test.ts(x)` files, and the `testing/` fixtures.
 *
 * **What it cannot see:** a signature made outside `connected-agents/` with the agent's DID passed in from here under
 * another name (the name is followed only within the file); a binding followed only to its initialiser (a later
 * assignment to a `let`, and a destructured name, are taken by their own name); a signer reached by a computed name
 * (`obj['si' + 'gn']`); and a signing primitive not listed in `SIGNING_CALLS`. Like the release gate, it reads code by name: a refactor that
 * renames a primitive or a field must update the names here.
 */
import { readdirSync, readFileSync } from 'fs'
import { join, relative, resolve, sep } from 'path'
import ts from 'typescript'

type SourceFile = { path: string; text: string }

const MODULE_ROOT = resolve(__dirname, '..', '..')

/** The signing primitives: the callee's name, and which argument is the signer. */
const SIGNING_CALLS: Record<string, number> = {
  signDocumentProof: 2,
  signEnvelope: 2,
  signIntroduction: 2,
  signForMediator: 1,
  vtaVdcSigner: 1,
  personaSigningKeyId: 0,
  signingKeyIdOf: 0,
}

/** The values a verifying file must not import. */
const SIGNER_IMPORTS = new Set([
  ...Object.keys(SIGNING_CALLS),
  'issueVdc',
  'administratorSigner',
  'chatIdentityKms',
  'KEYS_SIGN_DOCUMENT_TASK',
])

/** Files that only verify: they import no signing primitive. */
const VERIFY_ONLY = ['rooms/delegationRecord.ts', 'rooms/hooks.ts']

/** The functions whose own parameters are signers passed through: their callers are what is checked. */
const PASS_THROUGH = new Set(['signEnvelope', 'signIntroduction', 'vtaVdcSigner', 'issueVdc', 'signPairMessage'])

/** A name that is the agent's DID or key. */
const AGENT = /^(agentDid|authorDid|credentialSubject|agentKey\w*|agentVerificationMethod\w*)$/

/** The names a signer may resolve to, each the owner's persona or the phone. */
const SIGNS_AS: Record<string, string> = {
  ownerPersonaDid: "the owner's persona",
  personaDid: "the owner's persona (the room's or the persona's own)",
  actingAs: 'the persona the owner acts as in the room',
  managerDid: "the phone's administrator DID",
  administrator: "the phone's administrator signer (it signs as `managerDid`)",
  lock: "the phone's deviceEnrol lock key",
  chatDid: "Keyring's chat identity (`K_c`), a key the phone minted",
  granterDid: 'the granter, a DID the phone created (`signIntroduction` checks it is held)',
  pairingKey: "the phone's pairing key (`K_p`), a fresh did:key the phone minted for one D63 pairing",
}

const isTestPath = (rel: string) =>
  rel.split('/').includes('__tests__') || /\.test\.[jt]sx?$/.test(rel) || rel.split('/')[0] === 'testing'

/** Every `.ts`/`.tsx` file under `root`, its path relative to `root` with `/` separators. */
export function readTree(root: string): SourceFile[] {
  const out: SourceFile[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts'))
        out.push({ path: relative(root, full).split(sep).join('/'), text: readFileSync(full, 'utf8') })
    }
  }
  walk(root)
  return out
}

const parse = (file: SourceFile) =>
  ts.createSourceFile(
    file.path,
    file.text,
    ts.ScriptTarget.Latest,
    true,
    file.path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  )

/** The callee's last name: `f(…)` → `f`, `a.b.f(…)` → `f`, `(a.f ?? g)(…)` → both. */
function calleeNames(callee: ts.Expression): string[] {
  if (ts.isIdentifier(callee)) return [callee.text]
  if (ts.isPropertyAccessExpression(callee)) return [callee.name.text]
  if (ts.isParenthesizedExpression(callee)) return calleeNames(callee.expression)
  if (ts.isBinaryExpression(callee)) return [...calleeNames(callee.left), ...calleeNames(callee.right)]
  if (ts.isConditionalExpression(callee)) return [...calleeNames(callee.whenTrue), ...calleeNames(callee.whenFalse)]
  return []
}

type Binding = { kind: 'variable'; init?: ts.Expression } | { kind: 'parameter'; owner?: string }

const functionName = (fn: ts.SignatureDeclaration): string | undefined => {
  if (fn.name && ts.isIdentifier(fn.name)) return fn.name.text
  const parent = fn.parent
  if (parent && ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) return parent.name.text
  return undefined
}

/** The binding of `name` as seen from `at`: the nearest enclosing parameter or variable declaration. */
function lookup(name: string, at: ts.Node): Binding | undefined {
  for (let node: ts.Node | undefined = at.parent; node; node = node.parent) {
    if (ts.isFunctionLike(node)) {
      for (const p of node.parameters) {
        if (ts.isIdentifier(p.name) && p.name.text === name) return { kind: 'parameter', owner: outerSigner(node) }
      }
    }
    const statements =
      ts.isBlock(node) || ts.isSourceFile(node) || ts.isModuleBlock(node) || ts.isCaseClause(node)
        ? node.statements
        : undefined
    for (const s of statements ?? []) {
      if (!ts.isVariableStatement(s)) continue
      for (const d of s.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.name.text === name) return { kind: 'variable', init: d.initializer }
      }
    }
  }
  return undefined
}

/** The name of the nearest pass-through primitive enclosing `fn`, if any (a signer's `sign` method is inside one). */
function outerSigner(fn: ts.Node): string | undefined {
  for (let node: ts.Node | undefined = fn; node; node = node.parent) {
    if (ts.isFunctionLike(node)) {
      const name = functionName(node)
      if (name && PASS_THROUGH.has(name)) return name
    }
  }
  return undefined
}

type Resolved = { names: Set<string>; inCallees: Set<string>; passThrough?: string }

/**
 * Every name the signer expression mentions, following local bindings. A local helper called in it (`managerDid()`)
 * is read too, but its names go to `inCallees`: they count against the signer (a helper returning the agent's DID),
 * never for it (`personaSigningKeyId`'s own `personaDid` parameter is not who signs).
 */
function resolveSigner(expr: ts.Node): Resolved {
  const out: Resolved = { names: new Set(), inCallees: new Set() }
  const seen = new Set<ts.Node>()
  const visit = (node: ts.Node, inCallee: boolean) => {
    if (seen.has(node)) return
    seen.add(node)
    const names = inCallee ? out.inCallees : out.names
    if (ts.isCallExpression(node)) {
      for (const name of calleeNames(node.expression)) names.add(name)
      const callee = node.expression
      const inner = ts.isParenthesizedExpression(callee) ? callee.expression : callee
      for (const side of ts.isBinaryExpression(inner) ? [inner.left, inner.right] : [inner]) {
        // `a.f(…)`: `a` is read as the signer's own; a local `f`'s body only against it.
        if (ts.isPropertyAccessExpression(side)) visit(side.expression, inCallee)
        if (ts.isIdentifier(side)) {
          const binding = lookup(side.text, side)
          if (binding?.kind === 'variable' && binding.init) visit(binding.init, true)
        }
      }
      node.arguments.forEach((a) => visit(a, inCallee))
      return
    }
    if (ts.isIdentifier(node)) {
      names.add(node.text)
      // A property name (`a.b`'s `b`, `{ b: … }`'s `b`) is a name, not a binding to follow.
      const parent = node.parent
      const isMember =
        (parent && ts.isPropertyAccessExpression(parent) && parent.name === node) ||
        (parent && ts.isPropertyAssignment(parent) && parent.name === node)
      if (isMember) return
      const binding = lookup(node.text, node)
      if (binding?.kind === 'variable' && binding.init) visit(binding.init, inCallee)
      if (binding?.kind === 'parameter' && binding.owner && !inCallee) out.passThrough ??= binding.owner
      return
    }
    node.forEachChild((child) => visit(child, inCallee))
  }
  visit(expr, false)
  return out
}

export type SigningSite = { file: string; line: number; signer: string; verdict: string }
export type Finding = { file: string; line: number; signer: string; problem: string }

/** Each signing call in `file`, with its signer expression. */
function signingCalls(source: ts.SourceFile): { node: ts.Node; signer: ts.Node }[] {
  const out: { node: ts.Node; signer: ts.Node }[] = []
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      // Once per call: `(ports.signingKeyIdOf ?? personaSigningKeyId)(did)` names two primitives with one signer.
      const index = calleeNames(node.expression)
        .map((name) => SIGNING_CALLS[name])
        .find((i) => i !== undefined)
      if (index !== undefined && node.arguments[index]) out.push({ node, signer: node.arguments[index] })
      if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'sign')
        out.push({ node, signer: node.expression.expression })
      const [task, body] = node.arguments
      if (task && ts.isIdentifier(task) && task.text === 'KEYS_SIGN_DOCUMENT_TASK' && body) {
        const keyId =
          ts.isObjectLiteralExpression(body) &&
          body.properties.find((p) => p.name && ts.isIdentifier(p.name) && p.name.text === 'keyId')
        out.push({ node, signer: keyId || body })
      }
    }
    node.forEachChild(visit)
  }
  visit(source)
  return out
}

/** Every signing call in the non-test files of `files`, and what is wrong with it, if anything. */
export function checkTree(files: SourceFile[]): { sites: SigningSite[]; findings: Finding[] } {
  const sites: SigningSite[] = []
  const findings: Finding[] = []
  for (const file of files) {
    if (isTestPath(file.path)) continue
    const source = parse(file)
    for (const { node, signer } of signingCalls(source)) {
      const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
      const text = signer.getText(source)
      const { names, inCallees, passThrough } = resolveSigner(signer)
      const agent = [...new Set([...names, ...inCallees])].filter((n) => AGENT.test(n))
      const known = [...names].filter((n) => n in SIGNS_AS)
      let verdict: string
      if (agent.length) {
        verdict = `signs as the agent (${agent.join(', ')})`
        findings.push({ file: file.path, line, signer: text, problem: verdict })
      } else if (known.length) verdict = known.map((n) => SIGNS_AS[n]).join('; ')
      else if (passThrough) verdict = `a parameter of ${passThrough}, checked at its callers`
      else {
        verdict = 'a signer this test does not know as the owner or the phone'
        findings.push({ file: file.path, line, signer: text, problem: verdict })
      }
      sites.push({ file: file.path, line, signer: text, verdict })
    }
  }
  for (const path of VERIFY_ONLY) {
    const file = files.find((f) => f.path === path)
    if (!file) {
      findings.push({ file: path, line: 0, signer: '', problem: 'the verifying file is missing: update VERIFY_ONLY' })
      continue
    }
    const source = parse(file)
    for (const s of source.statements) {
      if (!ts.isImportDeclaration(s) || s.importClause?.isTypeOnly) continue
      const named = s.importClause?.namedBindings
      const names: { name: string; node: ts.Node }[] = []
      if (s.importClause?.name) names.push({ name: s.importClause.name.text, node: s.importClause.name })
      if (named && ts.isNamedImports(named)) {
        for (const e of named.elements)
          if (!e.isTypeOnly) names.push({ name: (e.propertyName ?? e.name).text, node: e })
      }
      if (named && ts.isNamespaceImport(named)) names.push({ name: '*', node: named })
      for (const { name, node } of names) {
        if (SIGNER_IMPORTS.has(name) || /^sign[A-Z]/.test(name) || /Signer$/.test(name) || name === '*') {
          const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
          findings.push({ file: path, line, signer: name, problem: 'a verifying file imports a signer' })
        }
      }
    }
  }
  return { sites, findings }
}

const report = (findings: Finding[]) =>
  findings.map((f) => `${f.file}:${f.line} ${f.problem}${f.signer ? `: ${f.signer}` : ''}`)

describe('Keyring never signs as the agent (plan §7.14, clause 9)', () => {
  const tree = readTree(MODULE_ROOT)

  it('CONTROL: the real tree passes, and every signing call in it is classified', () => {
    const { sites, findings } = checkTree(tree)
    expect(report(findings)).toEqual([])
    // The walk sees the module's signing calls: a check that found none would pass on anything.
    const files = new Set(sites.map((s) => s.file))
    for (const f of ['driver.ts', 'vdc.ts', 'services.ts', 'deviceEnrolDraft.ts', 'rooms/addToRoom.ts'])
      expect(files).toContain(f)
  })

  it('a fixture file that signs with the agent DID fails, naming the file', () => {
    const fixture: SourceFile = {
      path: 'rooms/signsAsAgent.ts',
      text: [
        "import { signDocumentProof } from '../../trust-tasks/documentProof'",
        'export async function sign(agent: unknown, record: { agentDid: string }, doc: Record<string, unknown>) {',
        "  return signDocumentProof(agent, doc, record.agentDid, { proofPurpose: 'assertionMethod' })",
        '}',
      ].join('\n'),
    }
    const { findings } = checkTree([...tree, fixture])
    expect(report(findings)).toEqual(['rooms/signsAsAgent.ts:3 signs as the agent (agentDid): record.agentDid'])
  })

  it("a fixture that signs with the agent's key, through a local, fails too", () => {
    const fixture: SourceFile = {
      path: 'keepAgent.ts',
      text: [
        'export async function f(ports: any, record: { agentDid: string }, unsigned: any) {',
        '  const keyId = (ports.signingKeyIdOf ?? personaSigningKeyId)(record.agentDid)',
        '  return issueVdc(unsigned, vtaVdcSigner(ports.vdcSign, keyId))',
        '}',
      ].join('\n'),
    }
    const { findings } = checkTree([...tree, fixture])
    expect(report(findings)).toEqual([
      'keepAgent.ts:2 signs as the agent (agentDid): record.agentDid',
      'keepAgent.ts:3 signs as the agent (agentDid): keyId',
    ])
  })

  it("a local helper named like the phone's signer but returning the agent's DID fails", () => {
    const fixture: SourceFile = {
      path: 'helper.ts',
      text: [
        'export async function f(agent: any, doc: any, record: { agentDid: string }) {',
        '  const managerDid = () => record.agentDid',
        '  return signDocumentProof(agent, doc, managerDid(), {})',
        '}',
      ].join('\n'),
    }
    expect(report(checkTree([...tree, fixture]).findings)).toEqual([
      'helper.ts:3 signs as the agent (agentDid): managerDid()',
    ])
  })

  it('a signing call whose signer is not known as the owner or the phone fails (the check stays closed)', () => {
    const fixture: SourceFile = {
      path: 'mystery.ts',
      text: 'export const f = (agent: any, doc: any, someone: string) => signDocumentProof(agent, doc, someone, {})\n',
    }
    expect(report(checkTree([...tree, fixture]).findings)).toEqual([
      'mystery.ts:1 a signer this test does not know as the owner or the phone: someone',
    ])
  })

  it("a test file under __tests__ doesn't count", () => {
    const text =
      'export const f = (agent: any, doc: any, agentDid: string) => signDocumentProof(agent, doc, agentDid, {})\n'
    const fixtures: SourceFile[] = [
      { path: 'rooms/__tests__/signsAsAgent.test.ts', text },
      { path: 'rooms/__tests__/helpers.ts', text },
    ]
    expect(report(checkTree([...tree, ...fixtures]).findings)).toEqual([])
    // The same text outside __tests__ is caught, so the exclusion is what lets it through.
    expect(report(checkTree([...tree, { path: 'rooms/helpers.ts', text }]).findings)).toEqual([
      'rooms/helpers.ts:1 signs as the agent (agentDid): agentDid',
    ])
  })

  it('MUTATION: a copy of delegationRecord.ts with a signer import goes red', () => {
    const real = tree.find((f) => f.path === 'rooms/delegationRecord.ts')!
    const marker = "from '../vdc'\n"
    expect(real.text).toContain(marker)
    const mutated = real.text.replace(
      marker,
      `${marker}import { signDocumentProof } from '../../trust-tasks/documentProof'\n`
    )
    const fixtureTree = tree.map((f) => (f === real ? { ...f, text: mutated } : f))
    const findings = report(checkTree(fixtureTree).findings)
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatch(
      /^rooms\/delegationRecord\.ts:\d+ a verifying file imports a signer: signDocumentProof$/
    )
  })
})
