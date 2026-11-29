/**
 * The release gate the plan owner requires (#1060 findings 15, 19 and 21, relayed): the build fails while the
 * agent-connect developer flag can be on before Revoke (step 7.10) and the chat's VDC acceptance (step 7.9) are
 * wired. A check, not a convention.
 *
 * - **"The flag can be on":** any mention of `setAgentConnectEnabled` outside the tests and the flag's own file, in
 *   `packages/core/src` or `app/src`. A call, an import, or an aliased import all count, and a developer-setting row,
 *   a start-up apply, and a remote or build-time switch each has to reach the setter. Or the flag's initial value not
 *   being the literal `false`, which catches a default read from an environment value or a build constant.
 * - **Revoke wired:** `connected-agents` exports `revokeAgentConnection` from a file that reaches the VTA's revoke
 *   (`.revokeSubject(` or an `acl/revoke` task), so a no-op export is not enough; and a ROUTED file outside
 *   `connected-agents` calls it: the wiring that mounts the Revoke sheet, which itself is a view taking `onRevoke`. A
 *   caller counts only if a navigator file (one registering `.Screen` elements or creating a navigator) is it, imports
 *   it, or imports a file that imports it, so an unrouted file calling it does not satisfy the gate.
 * - **The acceptance wired:** a file that handles `keyring/agent/vdc-acceptance/1.0` also calls `verifyVdcPair`.
 *
 * It reads code by name: a refactor that renames the setter or these actions must update the names here, and the
 * failure message says so. **What it cannot see:**
 * - a setter reached from outside `packages/core/src` and `app/src` (another package, native code);
 * - one reached by a computed name (`module['set' + name]`);
 * - the module's state changed by anything but its setter and its initialiser;
 * - a caller more than two imports below a navigator file (a deeper one does not count: put the call in the routed
 *   container rather than loosen this);
 * - an import through a package specifier (`@bifold/core`) or a path alias: only relative imports are resolved, by
 *   path, so a caller reached only through one does not count. This fails closed (a real caller is missed, and the
 *   gate stays red), never open: two files of one name are told apart. That is safe only while every navigator is in
 *   `packages/core/src`, so the Revoke wiring is a relative import: were one in `app/src`, it would import through
 *   `@bifold/core` and the gate could never be satisfied. A test below fails when a navigator appears outside the
 *   package, which is the moment to teach the gate that import;
 * - the one way it can admit a caller it should not: any file whose live code contains `.Screen` (or creates a
 *   navigator) counts as a navigator and seeds the search, so a stray `.Screen` token in code outside navigation would
 *   count a file as routed. It over-counts navigators, which fails open on "is Revoke wired". Every file it seeds from
 *   today is a real navigator. Comments and strings no longer count: each pattern that could count a step as wired, or
 *   the flag as off, reads the file with its comments blanked, and the revoke call and export with its strings blanked
 *   too (`blanked`, TypeScript's own parser). The setter is still read raw, since a mention there only errs strict.
 *
 * **The invariant each pattern's view follows:** a false match in either direction must make the gate stricter, never
 * looser. So a pattern that would count a step as wired, or the flag as off, reads live code; a pattern whose false
 * match only makes the flag look reachable may read more. A new pattern picks its view by that rule.
 *
 * A new way of turning the flag on must come through the setter or be added here.
 */
import { existsSync, readdirSync, readFileSync } from 'fs'
import { dirname, join, relative, resolve, sep } from 'path'
import ts from 'typescript'

type SourceFile = { path: string; text: string }

/**
 * `text` with every comment blanked, and with `strings` also every string literal, template part and JSX text: the
 * same length, newlines kept, so a pattern can match only live code. Read with TypeScript's own parser, so a `//` or a
 * `/*` inside a string is not a comment.
 */
export function blanked(path: string, text: string, strings: boolean): string {
  const kind = /\.[jt]sx$/.test(path) ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, false, kind)
  const ranges: [number, number][] = []
  const comments = (pos: number) => {
    for (const r of [
      ...(ts.getLeadingCommentRanges(text, pos) ?? []),
      ...(ts.getTrailingCommentRanges(text, pos) ?? []),
    ])
      ranges.push([r.pos, r.end])
  }
  // Every token, punctuation included (`getChildren`), so a comment before a closing `}` with nothing after it is
  // found too: each comment is in the leading trivia of the token after it, the end-of-file token last.
  const visit = (node: ts.Node) => {
    const children = node.getChildren(source)
    if (children.length === 0) comments(node.pos)
    const literal =
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node) ||
      node.kind === ts.SyntaxKind.JsxText
    if (strings && literal) ranges.push([node.getStart(source), node.end])
    for (const child of children) visit(child)
  }
  visit(source)
  const out = text.split('')
  for (const [from, to] of ranges) for (let i = from; i < to; i++) if (out[i] !== '\n') out[i] = ' '
  return out.join('')
}

const SETTER = /\bsetAgentConnectEnabled\b/
const FLAG_FILE = join('connected-agents', 'agentConnectFlag.ts')
const REVOKE_EXPORT =
  /export\s+(?:async\s+)?function\s+revokeAgentConnection\b|export\s+const\s+revokeAgentConnection\b/
const REVOKE_CALL = /\brevokeAgentConnection\s*\(/
const REVOKE_REACHES_VTA = /\.revokeSubject\s*\(|acl\/revoke\//
const ACCEPTANCE_TYPE = 'keyring/agent/vdc-acceptance/1.0'

const NAVIGATOR = /\.Screen\b|create(?:Native)?StackNavigator\s*\(|createBottomTabNavigator\s*\(/

const IMPORT = /(?:from\s+|require\(\s*|import\(\s*)['"]([^'"]+)['"]/g
const EXTENSIONS = ['', '.ts', '.tsx', '.js', '.jsx', `${sep}index.ts`, `${sep}index.tsx`]

/**
 * The files a source imports, by resolved path. Only relative specifiers are followed: a package specifier
 * (`@bifold/core`, `react-native`) is not, so a caller reached only through one does not count (it fails closed).
 */
function importedFiles(from: SourceFile, byPath: Map<string, SourceFile>): SourceFile[] {
  const found: SourceFile[] = []
  for (const m of from.text.matchAll(IMPORT)) {
    if (!m[1].startsWith('.')) continue
    const base = resolve(dirname(from.path), m[1])
    const hit = EXTENSIONS.map((ext) => byPath.get(base + ext)).find((f) => f !== undefined)
    if (hit) found.push(hit)
  }
  return found
}

/** The files a navigator reaches within two imports: navigators, what they import, and what those import. */
function routed(code: SourceFile[]): Set<string> {
  const byPath = new Map(code.map((f) => [resolve(f.path), f] as const))
  let frontier = code.filter((f) => NAVIGATOR.test(f.text))
  const reached = new Set(frontier.map((f) => f.path))
  for (let hop = 0; hop < 2; hop++) {
    const next: SourceFile[] = []
    for (const f of frontier)
      for (const g of importedFiles(f, byPath))
        if (!reached.has(g.path)) {
          reached.add(g.path)
          next.push(g)
        }
    frontier = next
  }
  return reached
}

const isTest = (path: string) => path.split(sep).includes('__tests__') || /\.test\.tsx?$/.test(path)
const inModule = (path: string) => path.includes(`connected-agents${sep}`)

/** What the gate finds, as pure facts about a set of source files. */
export function releaseGate(files: SourceFile[]): {
  flagReachable: boolean
  revokeWired: boolean
  acceptanceWired: boolean
  missing: string[]
} {
  const raw = files.filter((f) => !isTest(f.path))
  // Each pattern reads the view where a false match errs strict, never open. The setter: any mention, raw, comments
  // included (a mention only makes the flag look reachable). Everything that would count a step as wired, or the flag
  // as off: comments blanked (`live`), and for the revoke call and export also strings blanked (`bare`), so a comment
  // or a string that names a call is not a call.
  const live = raw.map((f) => ({ path: f.path, text: blanked(f.path, f.text, false) }))
  const bare = new Map(raw.map((f) => [f.path, blanked(f.path, f.text, true)]))
  const flagFile = live.find((f) => f.path.endsWith(FLAG_FILE))
  const setterCalls = raw.filter((f) => !f.path.endsWith(FLAG_FILE) && SETTER.test(f.text))
  const defaultOn = !!flagFile && !/let agentConnectEnabled = false\b/.test(flagFile.text)
  const flagReachable = setterCalls.length > 0 || defaultOn
  const revokeWired =
    live.some(
      (f) => inModule(f.path) && REVOKE_EXPORT.test(bare.get(f.path) ?? '') && REVOKE_REACHES_VTA.test(f.text)
    ) &&
    (() => {
      const reach = routed(live)
      return live.some((f) => !inModule(f.path) && REVOKE_CALL.test(bare.get(f.path) ?? '') && reach.has(f.path))
    })()
  const acceptanceWired = live.some((f) => f.text.includes(ACCEPTANCE_TYPE) && /\bverifyVdcPair\s*\(/.test(f.text))
  const missing = flagReachable
    ? [
        ...(revokeWired
          ? []
          : [
              'Revoke (step 7.10): revokeAgentConnection exported, and called from routed wiring outside connected-agents',
            ]),
        ...(acceptanceWired
          ? []
          : [`the chat's VDC acceptance (step 7.9): ${ACCEPTANCE_TYPE} handled with verifyVdcPair`]),
      ]
    : []
  return { flagReachable, revokeWired, acceptanceWired, missing }
}

// ---- P1's room conditions (backlog 3, fb-P1h) --------------------------------------------------------------------

// The switch's own file is `ROOMS_FLAG_FILE`, declared with the build gate below (read at call time).
const ROOMS_SETTER = /\bsetAgentRoomsEnabled\b/
// A string naming the capability, in any quote a source can use (a template literal included).
const ROOM_PRESENT_NAMED = /[`'"]room-present[`'"]/
const ROOM_OPEN_NAMED = /[`'"](?:room-open|roomOpen)[`'"]/
const ADD_EXPORT = /export\s+(?:async\s+)?function\s+addAgentToRoom\b|export\s+const\s+addAgentToRoom\b/
/**
 * Condition 3's one exception: the type declaration in the package's `rooms/types.ts`, which names the capability
 * upstream has. Only the declaration itself, up to its end, is set aside.
 */
export const ROOM_OPEN_EXCEPTION = {
  file: join('packages', 'core', 'src', 'modules', 'rooms', 'types.ts'),
  declaration: /export\s+type\s+AgentRoomCapability\s*=[^;\n]*/,
}
const NATIVE_LOCALES = ['fr', 'pt-br'] as const
const STORE_REFUSAL_NAME = /^\s*-?\s*name:\s*Refuse agent connect in a store build\s*$/m
const STORE_REFUSAL_CHECK = /grep -qE '\^KEYRING_AGENT_CONNECT_BUILD' app\/\.env[^\n]*exit 1/

/**
 * Whether the file calls `name` (a call expression, read with TypeScript's parser): a declaration, a method or type
 * signature, a comment and a string never count, and a call split across lines does.
 */
export function callsNamed(path: string, text: string, name: string): boolean {
  const kind = /\.[jt]sx$/.test(path) ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, false, kind)
  let found = false
  const visit = (node: ts.Node): void => {
    if (found) return
    if (ts.isCallExpression(node)) {
      const callee = node.expression
      if (
        (ts.isIdentifier(callee) && callee.text === name) ||
        (ts.isPropertyAccessExpression(callee) && callee.name.text === name)
      ) {
        found = true
        return
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

/** The locales of `others-reply.json` still not read by a native reader: anything but `{ "reviewed": "<ISO date>" }`. */
export function proposedLocales(othersReply: string | undefined): string[] {
  let source: Record<string, unknown> | undefined
  try {
    const parsed = othersReply === undefined ? undefined : (JSON.parse(othersReply) as { source?: unknown })
    source =
      parsed?.source && typeof parsed.source === 'object' ? (parsed.source as Record<string, unknown>) : undefined
  } catch {
    source = undefined
  }
  // Exactly `{ "reviewed": "<a real ISO date>" }`: no other key, and a date that round-trips (no 2026-02-31).
  const reviewed = (value: unknown) => {
    if (!value || typeof value !== 'object' || Object.keys(value).join() !== 'reviewed') return false
    const date = (value as { reviewed?: unknown }).reviewed
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
    const ms = Date.parse(`${date}T00:00:00Z`)
    return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === date
  }
  return NATIVE_LOCALES.filter((locale) => !reviewed(source?.[locale]))
}

/**
 * Whether a store build can carry agent connect: `staging.yaml` no longer carries both refusals (#1131). A refusal
 * counts only as a live step: its name and its check in the same step, not commented out, and with no `if:` or
 * `continue-on-error:` that could skip or soften it. Anything else errs strict (the build can carry it).
 */
export function storeBuildCanCarry(staging: string | undefined): boolean {
  if (staging === undefined) return true
  const lines = staging.split('\n').filter((l) => !/^\s*#/.test(l))
  // Steps start at a `- ` list item; each block runs to the next one.
  const blocks: string[] = []
  for (const line of lines) {
    if (/^\s*-\s/.test(line) || blocks.length === 0) blocks.push(line)
    else blocks[blocks.length - 1] += `\n${line}`
  }
  const refusals = blocks.filter(
    (b) => STORE_REFUSAL_NAME.test(b) && STORE_REFUSAL_CHECK.test(b) && !/^\s*(?:if|continue-on-error)\s*:/m.test(b)
  )
  return refusals.length < 2
}

/**
 * The release gate's room conditions (fb-P1h). Conditions 1 and 2 apply while the P1 switch is reachable
 * (`setAgentRoomsEnabled` mentioned outside the tests and its file, or its initial value not the literal `false`, read
 * as `SETTER` and `defaultOn` are); `assumeReachable` asks them of a tree where it is not yet, to show they hold.
 * Condition 3 applies always. Condition 4, the native read, applies whenever a store build can carry agent connect:
 * a false match errs strict.
 */
export function roomGate(
  files: SourceFile[],
  native: { othersReply?: string; staging?: string },
  options: { assumeReachable?: boolean } = {}
): { roomsReachable: boolean; missing: string[] } {
  const raw = files.filter((f) => !isTest(f.path))
  const live = raw.map((f) => ({ path: f.path, text: blanked(f.path, f.text, false) }))
  const bare = new Map(raw.map((f) => [f.path, blanked(f.path, f.text, true)]))
  const flagFile = live.find((f) => f.path.endsWith(ROOMS_FLAG_FILE))
  const setterCalls = raw.filter((f) => !f.path.endsWith(ROOMS_FLAG_FILE) && ROOMS_SETTER.test(f.text))
  const defaultOn = !!flagFile && !/let agentRoomsEnabled = false\b/.test(flagFile.text)
  const roomsReachable = setterCalls.length > 0 || defaultOn
  const missing: string[] = []
  // A call, as the parser reads it: never a comment, a string, a declaration or a signature.
  const rawText = new Map(raw.map((f) => [f.path, f.text]))
  const calls = (path: string, name: string) => callsNamed(path, rawText.get(path) ?? '', name)
  if (roomsReachable || options.assumeReachable) {
    // 1. Every file naming room-present calls the kind check.
    for (const f of live)
      if (ROOM_PRESENT_NAMED.test(f.text) && !calls(f.path, 'requireAiAgentKind'))
        missing.push(`room condition 1: ${f.path} names room-present and does not call requireAiAgentKind(`)
    // 2. addAgentToRoom is exported from a file that calls both checks.
    const adds = live.filter((f) => ADD_EXPORT.test(bare.get(f.path) ?? ''))
    if (adds.length === 0) missing.push('room condition 2: no file exports addAgentToRoom')
    for (const f of adds) {
      if (!calls(f.path, 'requireAiAgentKind'))
        missing.push(`room condition 2: ${f.path} does not call requireAiAgentKind(`)
      if (!calls(f.path, 'communityAgentsSetting'))
        missing.push(`room condition 2: ${f.path} does not call communityAgentsSetting(`)
    }
  }
  // 3. Always: nothing names room-open in a string but the type declaration upstream's capability is read by.
  for (const f of live) {
    const text = f.path.endsWith(ROOM_OPEN_EXCEPTION.file)
      ? f.text.replace(ROOM_OPEN_EXCEPTION.declaration, (m) => ' '.repeat(m.length))
      : f.text
    if (ROOM_OPEN_NAMED.test(text)) missing.push(`room condition 3: ${f.path} names room-open (never an agent's)`)
  }
  // 4. The native read (ruling 2's release gate).
  const proposed = proposedLocales(native.othersReply)
  if (proposed.length > 0 && storeBuildCanCarry(native.staging))
    missing.push(`room condition 4: others-reply.json still PROPOSED for ${proposed.join(', ')}`)
  return { roomsReachable, missing }
}

function sources(root: string): SourceFile[] {
  if (!existsSync(root)) return []
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory()
        ? e.name === 'node_modules'
          ? []
          : walk(join(dir, e.name))
        : /\.tsx?$/.test(e.name)
          ? [join(dir, e.name)]
          : []
    )
  return walk(root).map((path) => ({ path, text: readFileSync(path, 'utf8') }))
}

const CORE_SRC = join(__dirname, '..', '..', '..')
const APP_SRC = join(__dirname, '..', '..', '..', '..', '..', '..', 'app', 'src')

describe('the agent-connect release gate (#1060 finding 21)', () => {
  it('the flag cannot be on in any build while Revoke (7.10) or the chat acceptance (7.9) is missing', () => {
    const files = [...sources(CORE_SRC), ...sources(APP_SRC)]
    expect(files.length).toBeGreaterThan(500)
    expect(files.some((f) => f.path.endsWith(FLAG_FILE))).toBe(true)
    const { missing } = releaseGate(files)
    if (missing.length) {
      const callers = files
        .filter((f) => !isTest(f.path) && !f.path.endsWith(FLAG_FILE) && SETTER.test(f.text))
        .map((f) => relative(join(CORE_SRC, '..', '..', '..'), f.path))
      throw new Error(
        `agent connect can be switched on (${callers.join(', ') || 'its default is not false'}) before: ${missing.join('; ')}. ` +
          'Wire them, or keep the flag unreachable. If they were renamed, update releaseGate.test.ts.'
      )
    }
  })

  // The gate is open from backlog 2's R4 (the Developer rows reach the setter), with both wirings it waited for in
  // place. The verdict in full, so a later change that quietly unwires either one fails here, not only above.
  it('today the gate is open: the flag is reachable, Revoke and the acceptance are wired, and nothing is missing', () => {
    expect(releaseGate([...sources(CORE_SRC), ...sources(APP_SRC)])).toEqual({
      flagReachable: true,
      revokeWired: true,
      acceptanceWired: true,
      missing: [],
    })
  })

  it('every navigator is in packages/core/src, so the Revoke wiring is an import the gate can follow', () => {
    const navigators = (root: string) =>
      sources(root)
        .filter((f) => !isTest(f.path) && NAVIGATOR.test(f.text))
        .map((f) => relative(join(CORE_SRC, '..', '..', '..'), f.path))
    // Controls, one per root: app/src resolves and holds code (a root that does not exist reads as no files, and then
    // as no navigators), and the same reading finds the package's navigators. So an empty app list is a measured zero.
    expect(sources(APP_SRC).length).toBeGreaterThan(0)
    expect(navigators(CORE_SRC).length).toBeGreaterThan(0)
    // A navigator in app/src reaches the package through `@bifold/core`, which the gate does not follow: teach it that
    // import before adding one, or Revoke can never count as wired.
    expect(navigators(APP_SRC)).toEqual([])
  })
})

describe('control: the gate bites', () => {
  const flag: SourceFile = {
    path: join('/r', 'packages', 'core', 'src', 'modules', FLAG_FILE),
    text: 'let agentConnectEnabled = false\nexport function setAgentConnectEnabled(e: boolean) { agentConnectEnabled = e }',
  }
  const devRow: SourceFile = {
    path: join('/r', 'app', 'src', 'screens', 'Developer.tsx'),
    text: 'onToggle={(v) => setAgentConnectEnabled(v)}',
  }
  const revokeExport: SourceFile = {
    path: join('/r', 'packages', 'core', 'src', 'modules', 'connected-agents', 'actions.ts'),
    text: 'export async function revokeAgentConnection(id: string) { await client.revokeSubject(id) }',
  }
  const revokeSheet: SourceFile = {
    path: join('/r', 'packages', 'core', 'src', 'screens', 'AgentDetailsContainer.tsx'),
    text: '<AgentDetailsView onRevoke={() => revokeAgentConnection(agent.id)} />',
  }
  const navigator: SourceFile = {
    path: join('/r', 'packages', 'core', 'src', 'navigators', 'MyAgentStack.tsx'),
    text: 'import AgentDetailsContainer from \'../screens/AgentDetailsContainer\'\n<Stack.Screen name="AgentDetails" component={AgentDetailsContainer} />',
  }
  const acceptance: SourceFile = {
    path: join('/r', 'packages', 'core', 'src', 'modules', 'connected-agents', 'chatControl.ts'),
    text: `if (type === '${ACCEPTANCE_TYPE}') await verifyVdcPair({ grant, acceptance })`,
  }

  const wiredTree = () => [flag, devRow, revokeExport, revokeSheet, navigator, acceptance]
  const revokeMissing = [expect.stringMatching(/Revoke \(step 7\.10\)/)]

  describe('a comment or a string that names a call is not the call (found by the review lane on #1082)', () => {
    it('control: the tree wired for real passes', () => {
      expect(releaseGate(wiredTree()).missing).toEqual([])
    })

    it('a routed caller whose call is only in a comment, a block comment or a JSX comment is not wired', () => {
      for (const text of [
        '// onRevoke calls revokeAgentConnection(agent.id) once 7.10 lands\n<AgentDetailsView />',
        '/* revokeAgentConnection(agent.id) */\n<AgentDetailsView />',
        '<View>{/* revokeAgentConnection(agent.id) */}<AgentDetailsView /></View>',
      ]) {
        const tree = wiredTree().map((f) => (f === revokeSheet ? { ...f, text } : f))
        expect([text, releaseGate(tree).missing]).toEqual([text, revokeMissing])
      }
    })

    it('a call named in a string, a template or JSX text is not wired either', () => {
      for (const text of [
        "const hint = 'revokeAgentConnection(agent.id)'",
        'const hint = `revokeAgentConnection(${agent.id})`',
        '<Text>revokeAgentConnection(id) is step 7.10</Text>',
      ]) {
        const tree = wiredTree().map((f) => (f === revokeSheet ? { ...f, text } : f))
        expect([text, releaseGate(tree).missing]).toEqual([text, revokeMissing])
      }
    })

    it('an export only in a comment, or reaching the VTA only in a comment, is not wired', () => {
      const commentedExport = {
        ...revokeExport,
        text: '// export async function revokeAgentConnection(id) {}\nclient.revokeSubject(id)',
      }
      expect(releaseGate(wiredTree().map((f) => (f === revokeExport ? commentedExport : f))).missing).toEqual(
        revokeMissing
      )
      const noOp = {
        ...revokeExport,
        text: 'export async function revokeAgentConnection(id: string) { /* client.revokeSubject(id) */ }',
      }
      expect(releaseGate(wiredTree().map((f) => (f === revokeExport ? noOp : f))).missing).toEqual(revokeMissing)
      // control: an acl/revoke task named in a string still reaches the VTA (strings are kept for that pattern)
      const byTask = {
        ...revokeExport,
        text: "export async function revokeAgentConnection(id: string) { await task('https://trusttasks.org/spec/acl/revoke/0.3', id) }",
      }
      expect(releaseGate(wiredTree().map((f) => (f === revokeExport ? byTask : f))).missing).toEqual([])
    })

    it('a default turned on beside a commented "= false" is still reachable', () => {
      const hidden = { ...flag, text: '// let agentConnectEnabled = false\nlet agentConnectEnabled = true' }
      expect(releaseGate([hidden]).flagReachable).toBe(true)
    })

    it('a .Screen or an import only in a comment seeds and follows nothing', () => {
      const commentedNav = {
        ...navigator,
        text: "// import AgentDetailsContainer from '../screens/AgentDetailsContainer'\n// <Stack.Screen />",
      }
      expect(releaseGate(wiredTree().map((f) => (f === navigator ? commentedNav : f))).missing).toEqual(revokeMissing)
    })

    it('blanked keeps the length and the lines, and a // inside a string is not a comment', () => {
      const text = "const u = 'https://x.example/a' // note\n/* b */ f()"
      const out = blanked('a.ts', text, false)
      expect(out).toHaveLength(text.length)
      expect(out.split('\n')).toHaveLength(2)
      expect(out).toContain("'https://x.example/a'")
      expect(out).not.toContain('note')
      expect(out).toContain('f()')
      expect(blanked('a.ts', text, true)).not.toContain('x.example')
    })
  })

  it('a developer-setting row with neither step wired fails, naming both', () => {
    const { flagReachable, missing } = releaseGate([flag, devRow])
    expect(flagReachable).toBe(true)
    expect(missing).toHaveLength(2)
    expect(missing[0]).toMatch(/Revoke \(step 7\.10\)/)
    expect(missing[1]).toMatch(/acceptance \(step 7\.9\)/)
  })

  it('a default turned on is reachable too', () => {
    expect(releaseGate([{ ...flag, text: 'let agentConnectEnabled = true' }]).flagReachable).toBe(true)
  })

  it('a revoke exported but never called from a screen is not wired', () => {
    expect(releaseGate([flag, devRow, revokeExport, acceptance]).missing).toEqual([
      expect.stringMatching(/Revoke \(step 7\.10\)/),
    ])
  })

  it('with both wired, the setting may exist', () => {
    expect(releaseGate([flag, devRow, revokeExport, revokeSheet, navigator, acceptance]).missing).toEqual([])
  })

  it('an aliased import of the setter makes the flag reachable, though no call names it', () => {
    const aliased = {
      path: join('/r', 'app', 'src', 'remote', 'flags.ts'),
      text: "import { setAgentConnectEnabled as on } from '@bifold/core'\nexport const apply = (v: boolean) => on(v)",
    }
    expect(releaseGate([flag, aliased]).flagReachable).toBe(true)
  })

  it('a default read from an environment value or a build constant is reachable', () => {
    expect(
      releaseGate([{ ...flag, text: "let agentConnectEnabled = process.env.AGENT_CONNECT === '1'" }]).flagReachable
    ).toBe(true)
    expect(releaseGate([{ ...flag, text: 'let agentConnectEnabled = Config.AGENT_CONNECT' }]).flagReachable).toBe(true)
  })

  it('a no-op revokeAgentConnection, called from a screen but reaching no revoke, is not wired', () => {
    const noop = { ...revokeExport, text: 'export async function revokeAgentConnection(id: string) {}' }
    expect(releaseGate([flag, devRow, noop, revokeSheet, navigator, acceptance]).missing).toEqual([
      expect.stringMatching(/Revoke \(step 7\.10\)/),
    ])
  })

  it('an unrouted caller of revokeAgentConnection does not satisfy the gate', () => {
    expect(releaseGate([flag, devRow, revokeExport, revokeSheet, acceptance]).missing).toEqual([
      expect.stringMatching(/Revoke \(step 7\.10\)/),
    ])
  })

  it('a caller one import below the routed screen counts; three imports down does not', () => {
    const screen: SourceFile = {
      path: join('/r', 'packages', 'core', 'src', 'screens', 'AgentDetailsScreen.tsx'),
      text: "import AgentRevoke from './AgentRevoke'",
    }
    const container: SourceFile = {
      path: join('/r', 'packages', 'core', 'src', 'screens', 'AgentRevoke.tsx'),
      text: 'export default () => <Sheet onRevoke={() => revokeAgentConnection(id)} />',
    }
    const nav: SourceFile = {
      ...navigator,
      text: "import AgentDetailsScreen from '../screens/AgentDetailsScreen'\n<Stack.Screen component={AgentDetailsScreen} />",
    }
    expect(releaseGate([flag, devRow, revokeExport, screen, container, nav, acceptance]).missing).toEqual([])
    const middle: SourceFile = {
      path: join('/r', 'packages', 'core', 'src', 'screens', 'Middle.tsx'),
      text: "import AgentRevoke from './AgentRevoke'",
    }
    const deeper: SourceFile = { ...screen, text: "import Middle from './Middle'" }
    expect(releaseGate([flag, devRow, revokeExport, deeper, middle, container, nav, acceptance]).missing).toEqual([
      expect.stringMatching(/Revoke \(step 7\.10\)/),
    ])
  })

  it('a file that only shares its name with one a screen imports is not routed', () => {
    const screen: SourceFile = {
      path: join('/r', 'packages', 'core', 'src', 'screens', 'AgentDetailsScreen.tsx'),
      text: "import AgentRevoke from '../hooks/AgentRevoke'",
    }
    const sameNameHook: SourceFile = {
      path: join('/r', 'packages', 'core', 'src', 'hooks', 'AgentRevoke.ts'),
      text: 'export const useNothing = () => undefined',
    }
    const unroutedCaller: SourceFile = {
      path: join('/r', 'packages', 'core', 'src', 'screens', 'AgentRevoke.tsx'),
      text: 'export default () => <Sheet onRevoke={() => revokeAgentConnection(id)} />',
    }
    const nav: SourceFile = {
      ...navigator,
      text: "import AgentDetailsScreen from '../screens/AgentDetailsScreen'\n<Stack.Screen component={AgentDetailsScreen} />",
    }
    expect(
      releaseGate([flag, devRow, revokeExport, screen, sameNameHook, unroutedCaller, nav, acceptance]).missing
    ).toEqual([expect.stringMatching(/Revoke \(step 7\.10\)/)])
    // Control: the screen importing the caller itself, by its own path, does count.
    const importsCaller = { ...screen, text: "import AgentRevoke from './AgentRevoke'" }
    expect(
      releaseGate([flag, devRow, revokeExport, importsCaller, sameNameHook, unroutedCaller, nav, acceptance]).missing
    ).toEqual([])
  })

  it('a setter called only from a test does not make the flag reachable', () => {
    const inTest = {
      path: join('/r', 'packages', 'core', 'src', '__tests__', 'x.test.ts'),
      text: 'setAgentConnectEnabled(true)',
    }
    expect(releaseGate([flag, inTest]).flagReachable).toBe(false)
  })
})

/**
 * Agent connect is absent from a store build (decided 2026-11-28 by Alberto): with `KEYRING_AGENT_CONNECT_BUILD` off,
 * neither agent connect's switch nor the P1 rooms switch can be on, and no Developer row for either renders. The facts
 * the gate holds, read the same strict way as above (comments and strings blanked where a match would count as wired):
 *
 * - `agentConnectBuild.ts` reads the build value from `react-native-config` and compares it to `'1'`, and exports no way
 *   to change it (no exported `let` or `var`, no assignment to the key);
 * - each switch's setter opens with `if (!agentConnectAvailableInBuild()) return`, and its getter returns
 *   `agentConnectAvailableInBuild() && …`;
 * - every non-test file outside the two switch files that names either setter (a Developer row, a start-up apply) also
 *   calls `agentConnectAvailableInBuild()`, which is how a row is hidden in a build without agent connect.
 */
const BUILD_FILE = join('connected-agents', 'agentConnectBuild.ts')
const ROOMS_FLAG_FILE = join('connected-agents', 'agentRoomsFlag.ts')
const ANY_SETTER = /\bset(?:AgentConnect|AgentRooms)Enabled\b/
const AVAILABLE_CALL = /\bagentConnectAvailableInBuild\s*\(/
const SETTER_GATED = (name: string) =>
  new RegExp(`export function ${name}\\([^)]*\\)[^{]*\\{\\s*if \\(!agentConnectAvailableInBuild\\(\\)\\) return\\b`)
const GETTER_GATED = (name: string) =>
  new RegExp(`export function ${name}\\(\\)[^{]*\\{\\s*return agentConnectAvailableInBuild\\(\\) &&`)

/** What keeps agent connect out of a store build, as problems found in a set of source files (none: it holds). */
export function buildGate(files: SourceFile[]): string[] {
  const raw = files.filter((f) => !isTest(f.path))
  const live = new Map(raw.map((f) => [f.path, blanked(f.path, f.text, false)]))
  const bare = new Map(raw.map((f) => [f.path, blanked(f.path, f.text, true)]))
  const find = (end: string) => raw.find((f) => f.path.endsWith(end))
  const problems: string[] = []

  const build = find(BUILD_FILE)
  if (!build) problems.push(`${BUILD_FILE} is missing`)
  else {
    const code = live.get(build.path) ?? ''
    if (!/Config\.KEYRING_AGENT_CONNECT_BUILD\?\.trim\(\) === '1'/.test(code))
      problems.push(`${BUILD_FILE} does not read Config.KEYRING_AGENT_CONNECT_BUILD as exactly '1'`)
    if (/export\s+(?:let|var)\b/.test(code) || /KEYRING_AGENT_CONNECT_BUILD\s*=[^=]/.test(code))
      problems.push(`${BUILD_FILE} lets the build value be changed`)
  }
  for (const [file, setter, getter] of [
    [FLAG_FILE, 'setAgentConnectEnabled', 'isAgentConnectEnabled'],
    [ROOMS_FLAG_FILE, 'setAgentRoomsEnabled', 'isAgentRoomsEnabled'],
  ] as const) {
    const f = find(file)
    const code = f ? (bare.get(f.path) ?? '') : ''
    if (!SETTER_GATED(setter).test(code)) problems.push(`${setter} does not refuse when the build lacks agent connect`)
    if (!GETTER_GATED(getter).test(code))
      problems.push(`${getter} does not read false when the build lacks agent connect`)
  }
  for (const f of raw) {
    if (f.path.endsWith(FLAG_FILE) || f.path.endsWith(ROOMS_FLAG_FILE)) continue
    if (ANY_SETTER.test(f.text) && !AVAILABLE_CALL.test(bare.get(f.path) ?? ''))
      problems.push(`${f.path} sets a switch but does not hide it with agentConnectAvailableInBuild()`)
  }
  return problems
}

describe('agent connect is absent from a store build (decided 2026-11-28)', () => {
  it('the tree holds it: the build value, both switches, and every row that sets one', () => {
    const files = [...sources(CORE_SRC), ...sources(APP_SRC)]
    expect(files.some((f) => f.path.endsWith(BUILD_FILE))).toBe(true)
    expect(files.some((f) => f.path.endsWith(ROOMS_FLAG_FILE))).toBe(true)
    expect(buildGate(files)).toEqual([])
  })
})

describe('control: the build gate bites', () => {
  const root = join('/r', 'packages', 'core', 'src', 'modules')
  const build: SourceFile = {
    path: join(root, BUILD_FILE),
    text: "export function agentConnectAvailableInBuild(): boolean {\n  return Config.KEYRING_AGENT_CONNECT_BUILD?.trim() === '1'\n}",
  }
  const gatedFlag = (setter: string, getter: string, file: string): SourceFile => ({
    path: join(root, file),
    text:
      `export function ${setter}(enabled: boolean): void {\n  if (!agentConnectAvailableInBuild()) return\n  x = enabled\n}\n` +
      `export function ${getter}(): boolean {\n  return agentConnectAvailableInBuild() && x\n}`,
  })
  const connect = gatedFlag('setAgentConnectEnabled', 'isAgentConnectEnabled', FLAG_FILE)
  const rooms = gatedFlag('setAgentRoomsEnabled', 'isAgentRoomsEnabled', ROOMS_FLAG_FILE)
  const hiddenRow: SourceFile = {
    path: join('/r', 'app', 'src', 'screens', 'Developer.tsx'),
    text: '{agentConnectAvailableInBuild() && <Row onToggle={(v) => setAgentRoomsEnabled(v)} />}',
  }

  it('the gated files and a hidden row hold', () => {
    expect(buildGate([build, connect, rooms, hiddenRow])).toEqual([])
  })

  it('a setter without the build check fails, naming it', () => {
    const open = { ...connect, text: connect.text.replace('if (!agentConnectAvailableInBuild()) return\n  ', '') }
    expect(buildGate([build, open, rooms])).toEqual([
      'setAgentConnectEnabled does not refuse when the build lacks agent connect',
    ])
  })

  it('a getter without the build check fails, naming it', () => {
    const open = { ...rooms, text: rooms.text.replace('return agentConnectAvailableInBuild() && x', 'return x') }
    expect(buildGate([build, connect, open])).toEqual([
      'isAgentRoomsEnabled does not read false when the build lacks agent connect',
    ])
  })

  it('a Developer row that sets a switch without hiding it fails; one hidden only in a comment or a string fails too', () => {
    const shown = { ...hiddenRow, text: '<Row onToggle={(v) => setAgentConnectEnabled(v)} />' }
    expect(buildGate([build, connect, rooms, shown])).toEqual([
      `${shown.path} sets a switch but does not hide it with agentConnectAvailableInBuild()`,
    ])
    const commented = { ...shown, text: `// agentConnectAvailableInBuild()\n${shown.text}` }
    const quoted = { ...shown, text: `const s = 'agentConnectAvailableInBuild()'\n${shown.text}` }
    expect(buildGate([build, connect, rooms, commented])).toHaveLength(1)
    expect(buildGate([build, connect, rooms, quoted])).toHaveLength(1)
  })

  it('a build value that can be changed, or read as anything but 1, fails', () => {
    const settable = { ...build, text: `${build.text}\nexport let override = false` }
    expect(buildGate([settable, connect, rooms])).toEqual([`${BUILD_FILE} lets the build value be changed`])
    const loose = { ...build, text: build.text.replace("=== '1'", '!== undefined') }
    expect(buildGate([loose, connect, rooms])).toEqual([
      `${BUILD_FILE} does not read Config.KEYRING_AGENT_CONNECT_BUILD as exactly '1'`,
    ])
  })

  it('a missing build file fails, and a setter named only in a test does not count as a row', () => {
    expect(buildGate([connect, rooms])).toEqual([`${BUILD_FILE} is missing`])
    const inTest = { path: join(root, '__tests__', 'x.test.ts'), text: 'setAgentConnectEnabled(true)' }
    expect(buildGate([build, connect, rooms, inTest])).toEqual([])
  })
})

/** The tree's own files for the room conditions: `others-reply.json` (fb-P1g's, absent until it lands) and staging. */
const REPO_ROOT = join(CORE_SRC, '..', '..', '..')
const nativeOfTree = () => {
  const read = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : undefined)
  return {
    othersReply: read(join(CORE_SRC, 'modules', 'connected-agents', 'vectors', 'others-reply.json')),
    staging: read(join(REPO_ROOT, '.github', 'workflows', 'staging.yaml')),
  }
}

describe("the release gate's room conditions (backlog 3, fb-P1h)", () => {
  const treeFiles = () => [...sources(CORE_SRC), ...sources(APP_SRC)]

  it('the wired tree passes, with the switch reachable or not', () => {
    const files = treeFiles()
    expect(roomGate(files, nativeOfTree()).missing).toEqual([])
    expect(roomGate(files, nativeOfTree(), { assumeReachable: true }).missing).toEqual([])
  })

  it('B3-Z makes the P1 switch reachable; control: a tree without the Developer row and the index.ts export is not', () => {
    const files = treeFiles()
    expect(roomGate(files, nativeOfTree()).roomsReachable).toBe(true)
    const developerRow = join(APP_SRC, 'screens', 'Developer.tsx')
    const coreIndex = join(CORE_SRC, 'index.ts')
    const withoutB3Z = files.filter((f) => f.path !== developerRow && f.path !== coreIndex)
    expect(withoutB3Z).toHaveLength(files.length - 2)
    expect(roomGate(withoutB3Z, nativeOfTree()).roomsReachable).toBe(false)
  })

  const root = join('/r', 'packages', 'core', 'src', 'modules')
  const flagOff: SourceFile = {
    path: join(root, ROOMS_FLAG_FILE),
    text: 'let agentRoomsEnabled = false\nexport function setAgentRoomsEnabled(e: boolean) { agentRoomsEnabled = e }',
  }
  const row: SourceFile = { path: join('/r', 'app', 'src', 'Developer.tsx'), text: 'setAgentRoomsEnabled(v)' }
  const add: SourceFile = {
    path: join(root, 'connected-agents', 'rooms', 'addToRoom.ts'),
    text: [
      "export const ROOM_PRESENT = 'room-present'",
      'export function requireAiAgentKind(m: { kind?: string }) { return m.kind === KIND }',
      'export async function addAgentToRoom(p: P) {',
      '  communityAgentsSetting(await p.communitySetting())',
      '  if (!requireAiAgentKind(device)) return',
      '}',
    ].join('\n'),
  }
  const vdc: SourceFile = {
    path: join(root, 'connected-agents', 'vdc.ts'),
    text: "export const AGENT_VDC_SCOPE = { roomPresent: 'keyring.agent.room-present' }",
  }
  const types: SourceFile = {
    path: join(root, 'rooms', 'types.ts'),
    text: "export type AgentRoomCapability = 'roomPresent' | 'roomOpen'",
  }
  const wired = () => [flagOff, row, add, vdc, types]
  const reviewed = JSON.stringify({
    source: { en: 'plan §3.13', fr: { reviewed: '2026-12-01' }, 'pt-br': { reviewed: '2026-12-01' } },
  })
  const native = { othersReply: reviewed, staging: nativeOfTree().staging }
  const swap = (from: SourceFile, to: Partial<SourceFile>) => wired().map((f) => (f === from ? { ...f, ...to } : f))

  it('control: the wired fixture passes, and vdc.ts’s keyring.agent.room-present does not trip condition 1', () => {
    expect(roomGate(wired(), native)).toEqual({ roomsReachable: true, missing: [] })
  })

  it('condition 1: a file naming room-present without the kind check fails and names its file', () => {
    const grant: SourceFile = {
      path: join(root, 'connected-agents', 'grant.ts'),
      text: "capabilities: ['room-present']",
    }
    expect(roomGate([...wired(), grant], native).missing).toEqual([
      `room condition 1: ${grant.path} names room-present and does not call requireAiAgentKind(`,
    ])
  })

  it('condition 2: removing either call fails and names it; a call only in a comment or a string does not count', () => {
    const noKind = add.text.replace('if (!requireAiAgentKind(device)) return', '// requireAiAgentKind(device)')
    expect(roomGate(swap(add, { text: noKind }), native).missing).toEqual([
      `room condition 1: ${add.path} names room-present and does not call requireAiAgentKind(`,
      `room condition 2: ${add.path} does not call requireAiAgentKind(`,
    ])
    const noSetting = add.text.replace(
      'communityAgentsSetting(await p.communitySetting())',
      "const hint = 'communityAgentsSetting(x)'"
    )
    expect(roomGate(swap(add, { text: noSetting }), native).missing).toEqual([
      `room condition 2: ${add.path} does not call communityAgentsSetting(`,
    ])
    expect(
      roomGate(
        wired().filter((f) => f !== add),
        native
      ).missing
    ).toEqual(['room condition 2: no file exports addAgentToRoom'])
  })

  it('conditions 1 and 2 are not asked while the switch is unreachable; control: reachable, they are', () => {
    const grant: SourceFile = {
      path: join(root, 'connected-agents', 'grant.ts'),
      text: "capabilities: ['room-present']",
    }
    const unreachable = [flagOff, grant, types]
    expect(roomGate(unreachable, native).missing).toEqual([])
    expect(roomGate(unreachable, native, { assumeReachable: true }).missing.length).toBeGreaterThan(0)
    // A default turned on is reachable, as `defaultOn` reads agent connect's.
    const on = { ...flagOff, text: 'let agentRoomsEnabled = true' }
    expect(roomGate([on, grant, types], native).roomsReachable).toBe(true)
  })

  it("condition 3: a source that writes ['room-present', 'room-open'] fails and names its file, switch or not", () => {
    const writer: SourceFile = {
      path: join(root, 'connected-agents', 'writer.ts'),
      text: "access.narrowOrWidenCapabilities({ capabilities: ['room-present', 'room-open'] })",
    }
    const missing = [`room condition 3: ${writer.path} names room-open (never an agent's)`]
    expect(roomGate([...wired(), writer], native).missing).toEqual(expect.arrayContaining([...missing]))
    expect(roomGate([flagOff, types, writer], native).missing).toEqual(missing)
    const camel = { ...writer, text: "grant('roomOpen')" }
    expect(roomGate([flagOff, types, camel], native).missing).toEqual(missing)
  })

  it('condition 3, controls: the AgentRoomCapability declaration passes, and a comment naming roomOpen passes', () => {
    const comment: SourceFile = {
      path: join(root, 'connected-agents', 'note.ts'),
      text: "// never 'roomOpen' for an agent",
    }
    expect(roomGate([flagOff, types, comment], native).missing).toEqual([])
    // The same declaration in any other file is not the exception.
    const elsewhere = { ...types, path: join(root, 'connected-agents', 'types.ts') }
    expect(roomGate([flagOff, elsewhere], native).missing).toEqual([
      `room condition 3: ${elsewhere.path} names room-open (never an agent's)`,
    ])
  })

  it('condition 3: without the exception, the real tree fails on rooms/types.ts', () => {
    const files = treeFiles()
    const real = files.find((f) => f.path.endsWith(ROOM_OPEN_EXCEPTION.file))
    expect(real).toBeDefined()
    // The same file, at a path the exception does not name: the declaration now counts.
    const moved = { ...real!, path: real!.path.replace(/types\.ts$/, 'typesMoved.ts') }
    const tree = files.map((f) => (f === real ? moved : f))
    expect(roomGate(tree, nativeOfTree()).missing).toEqual([
      `room condition 3: ${moved.path} names room-open (never an agent's)`,
    ])
  })

  it('conditions 1 and 3 read every quote: a template literal and a double-quoted string count', () => {
    for (const text of ['grant(`room-open`)', 'grant("roomOpen")']) {
      const writer = { path: join(root, 'connected-agents', 'writer.ts'), text }
      expect([text, roomGate([flagOff, types, writer], native).missing]).toEqual([
        text,
        [`room condition 3: ${writer.path} names room-open (never an agent's)`],
      ])
    }
    const grant = { path: join(root, 'connected-agents', 'grant.ts'), text: 'caps.push(`room-present`)' }
    expect(roomGate([...wired(), grant], native).missing).toEqual([
      `room condition 1: ${grant.path} names room-present and does not call requireAiAgentKind(`,
    ])
  })

  it('condition 2: a string naming requireAiAgentKind, a comment naming communityAgentsSetting, or a signature does not count', () => {
    const kindInString = add.text.replace(
      'if (!requireAiAgentKind(device)) return',
      "const hint = 'requireAiAgentKind(x)'"
    )
    expect(roomGate(swap(add, { text: kindInString }), native).missing).toContain(
      `room condition 2: ${add.path} does not call requireAiAgentKind(`
    )
    const settingInComment = add.text.replace(
      'communityAgentsSetting(await p.communitySetting())',
      '// communityAgentsSetting(await p.communitySetting())'
    )
    expect(roomGate(swap(add, { text: settingInComment }), native).missing).toEqual([
      `room condition 2: ${add.path} does not call communityAgentsSetting(`,
    ])
    // A method shorthand or a type signature by that name is not a call either.
    const signatures = add.text.replace(
      'communityAgentsSetting(await p.communitySetting())',
      'const o = { communityAgentsSetting(v: unknown) { return v } }\ntype T = { communityAgentsSetting(v: unknown): string }'
    )
    expect(roomGate(swap(add, { text: signatures }), native).missing).toEqual([
      `room condition 2: ${add.path} does not call communityAgentsSetting(`,
    ])
    // control: a call split across lines counts.
    const split = add.text.replace(
      'communityAgentsSetting(await p.communitySetting())',
      'communityAgentsSetting(\n  x\n)'
    )
    expect(roomGate(swap(add, { text: split }), native).missing).toEqual([])
  })

  describe('condition 4: the native read', () => {
    const staging = nativeOfTree().staging ?? ''
    const unrefused = staging
      .split('\n')
      .filter((l) => !/KEYRING_AGENT_CONNECT_BUILD/.test(l))
      .join('\n')
    const withSource = (source: unknown) => JSON.stringify(source === undefined ? {} : { source })

    it('the wired tree passes: PROPOSED (or no file yet) while both refusals are present', () => {
      expect(storeBuildCanCarry(staging)).toBe(false)
      expect(proposedLocales(nativeOfTree().othersReply)).toEqual(['fr', 'pt-br'])
      expect(
        roomGate([flagOff, types], { othersReply: withSource({ fr: 'PROPOSED', 'pt-br': 'PROPOSED' }), staging })
          .missing
      ).toEqual([])
    })

    it('with the refusals removed, PROPOSED fails and names each locale still PROPOSED', () => {
      expect(storeBuildCanCarry(unrefused)).toBe(true)
      const fr = withSource({ fr: 'PROPOSED', 'pt-br': { reviewed: '2026-12-01' } })
      expect(roomGate([flagOff, types], { othersReply: fr, staging: unrefused }).missing).toEqual([
        'room condition 4: others-reply.json still PROPOSED for fr',
      ])
      const both = withSource({ fr: 'PROPOSED', 'pt-br': 'PROPOSED' })
      expect(roomGate([flagOff, types], { othersReply: both, staging: unrefused }).missing).toEqual([
        'room condition 4: others-reply.json still PROPOSED for fr, pt-br',
      ])
    })

    it('controls: both reviewed with a date passes; "soon" fails; a missing source fails rather than passing', () => {
      const ok = withSource({ fr: { reviewed: '2026-12-01' }, 'pt-br': { reviewed: '2026-12-01' } })
      expect(roomGate([flagOff, types], { othersReply: ok, staging: unrefused }).missing).toEqual([])
      const soon = withSource({ fr: { reviewed: 'soon' }, 'pt-br': { reviewed: '2026-12-01' } })
      expect(roomGate([flagOff, types], { othersReply: soon, staging: unrefused }).missing).toEqual([
        'room condition 4: others-reply.json still PROPOSED for fr',
      ])
      expect(roomGate([flagOff, types], { othersReply: withSource(undefined), staging: unrefused }).missing).toEqual([
        'room condition 4: others-reply.json still PROPOSED for fr, pt-br',
      ])
    })

    it('refusals commented out, or made skippable, do not count; control: the real file counts both', () => {
      expect(storeBuildCanCarry(staging)).toBe(false)
      const commented = staging.replace(/^(\s*)(- name: Refuse agent connect in a store build)$/gm, '$1# $2')
      expect(storeBuildCanCarry(commented)).toBe(true)
      const commentedChecks = staging
        .split('\n')
        .map((l) => (/KEYRING_AGENT_CONNECT_BUILD' app/.test(l) ? `# ${l}` : l))
        .join('\n')
      expect(storeBuildCanCarry(commentedChecks)).toBe(true)
      const skippable = staging.replace(
        /^(\s*)- name: Refuse agent connect in a store build$/gm,
        '$1- name: Refuse agent connect in a store build\n$1  continue-on-error: true'
      )
      expect(storeBuildCanCarry(skippable)).toBe(true)
      const guarded = staging.replace(
        /^(\s*)- name: Refuse agent connect in a store build$/gm,
        '$1- name: Refuse agent connect in a store build\n$1  if: ${{ false }}'
      )
      expect(storeBuildCanCarry(guarded)).toBe(true)
    })

    it('an impossible date, or a key beside reviewed, is still PROPOSED', () => {
      expect(
        proposedLocales(withSource({ fr: { reviewed: '2026-02-31' }, 'pt-br': { reviewed: '2026-12-01' } }))
      ).toEqual(['fr'])
      expect(
        proposedLocales(withSource({ fr: { reviewed: '2026-12-01', by: 'x' }, 'pt-br': { reviewed: '2026-12-01' } }))
      ).toEqual(['fr'])
      // control: both clean dates are read.
      expect(
        proposedLocales(withSource({ fr: { reviewed: '2026-12-01' }, 'pt-br': { reviewed: '2026-02-28' } }))
      ).toEqual([])
    })

    it('one refusal removed is enough to count as a store build that can carry agent connect', () => {
      const lines = staging.split('\n')
      const first = lines.findIndex((l) => /KEYRING_AGENT_CONNECT_BUILD/.test(l))
      const oneLeft = lines.filter((_l, i) => i !== first).join('\n')
      expect(storeBuildCanCarry(oneLeft)).toBe(true)
      // control: no staging file read at all errs strict too.
      expect(storeBuildCanCarry(undefined)).toBe(true)
    })
  })
})
