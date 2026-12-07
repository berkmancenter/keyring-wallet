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

/**
 * Alberto's exception to D16, 2026-12-02: "English-only exception: agents in rooms go on with the rest". Agents in
 * rooms are on for everyone (they left Developer options) while `others-reply.json` is still PROPOSED for these two
 * locales. Scoped to exactly these, and to the state they are in: a locale is set aside only while its source entry is
 * the literal string "PROPOSED". A missing or unreadable source, any other value, and any other locale still fail.
 */
export const D16_EXCEPTION = {
  locales: ['fr', 'pt-br'] as readonly string[],
  by: 'Alberto',
  date: '2026-12-02',
  reason: 'English-only exception: agents in rooms go on with the rest',
}

/** The app's start-up switches: agent connect, the HCP lane and the rooms tier (Alberto, 2026-12-02). */
const STARTUP_SETTERS = ['setAgentConnectEnabled', 'setHcpEnabled', 'setAgentRoomsEnabled'] as const

/** Each call of `name` in the file's code, as the text of its first argument (TypeScript's parser: never a comment). */
export function callArguments(path: string, text: string, name: string): string[] {
  const kind = /\.[jt]sx$/.test(path) ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind)
  const found: string[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression
      const called = ts.isIdentifier(callee)
        ? callee.text
        : ts.isPropertyAccessExpression(callee)
          ? callee.name.text
          : ''
      if (called === name) found.push(node.arguments[0]?.getText(source) ?? '')
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

/**
 * What keeps agent connect, the HCP lane and the rooms tier on for everyone (Alberto, 2026-12-02): the app's start-up
 * (`app/container-imp.ts`) calls each setter, and only ever with the literal `true`. A saved value, a condition or a
 * missing call each names its setter.
 */
export function startUpApply(path: string, text: string): string[] {
  const problems: string[] = []
  for (const setter of STARTUP_SETTERS) {
    const args = callArguments(path, text, setter)
    if (args.length === 0) problems.push(`${setter} is not called at start-up`)
    else if (args.some((a) => a !== 'true')) problems.push(`${setter} is called with something other than true`)
  }
  return problems
}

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

/** A locale's entry in `others-reply.json`'s `source`, or undefined: no file, not JSON, or no such entry. */
export function sourceEntry(othersReply: string | undefined, locale: string): unknown {
  try {
    const parsed = othersReply === undefined ? undefined : (JSON.parse(othersReply) as { source?: unknown })
    const source = parsed?.source
    return source && typeof source === 'object' ? (source as Record<string, unknown>)[locale] : undefined
  } catch {
    return undefined
  }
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
 * The release gate's room conditions (fb-P1h). Conditions 1 and 2 apply while the P1 switch is reachable
 * (`setAgentRoomsEnabled` mentioned outside the tests and its file, or its initial value not the literal `false`, read
 * as `SETTER` and `defaultOn` are); `assumeReachable` asks them of a tree where it is not yet, to show they hold.
 * Condition 3 applies always. Condition 4, the native read (D16), applies while the rooms switch could be on by
 * default: its initial value not the literal `false`, or its file not found. Alberto, 2026-12-01: B, re-scope condition 4
 * to D16. Every build carries both switches, off by default (Alberto, 2026-11-30), so a store build is no longer what
 * it reads; D16's own gate, the plugin's release checklist, is not this test's.
 *
 * The tree's files it reads (`roomSources`) are the P0 conditions' (`packages/core/src` and `app/src`) and also
 * `app/container-imp.ts` (GATE-CI), where the app's start-up apply sits, outside `app/src`: a setter named there makes
 * the switch reachable as one named anywhere else does, whether it goes through `index.ts`'s wrapper or not.
 */
export function roomGate(
  files: SourceFile[],
  native: { othersReply?: string },
  options: { assumeReachable?: boolean; d16Exception?: readonly string[] } = {}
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
  // 4. The native read (D16), while the rooms switch could be on by default. Strict: a flag file not found counts as on.
  // On for everyone counts too: the app's start-up turning it on with the literal true (Alberto, 2026-12-02). Alberto's
  // exception to D16 of that day (`D16_EXCEPTION`) sets aside exactly fr and pt-br.
  const startUpOn = raw.some(
    (f) => f.path.endsWith('container-imp.ts') && callArguments(f.path, f.text, 'setAgentRoomsEnabled').includes('true')
  )
  const roomsOnByDefault = !flagFile || !/let agentRoomsEnabled = false\b/.test(flagFile.text) || startUpOn
  // Set aside only a locale the exception names whose entry is literally "PROPOSED".
  const excepted = (options.d16Exception ?? D16_EXCEPTION.locales).filter(
    (l) => sourceEntry(native.othersReply, l) === 'PROPOSED'
  )
  const proposed = proposedLocales(native.othersReply).filter((l) => !excepted.includes(l))
  if (proposed.length > 0 && roomsOnByDefault)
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
 * Agent connect and its rooms tier are in every build, store builds included, behind their Developer switches and off
 * by default (Alberto, 2026-11-30: "lets start the build process no flag needed", then "we dont need to gate the room
 * too"). The facts the gate holds, read as strictly as above:
 *
 * - no build value decides them: no `agentConnectBuild.ts`, and no file outside the tests names the old build key in
 *   live code (comments set aside, strings not: `Config['…']` is a read too);
 * - each switch starts as the literal `false`;
 * - each switch's setter is the bare assignment, with nothing in front of it that a build could answer.
 */
const OLD_BUILD_FILE = join('connected-agents', 'agentConnectBuild.ts')
const ROOMS_FLAG_FILE = join('connected-agents', 'agentRoomsFlag.ts')
/** The build key #1131 read, written so that this file's own text does not count as a read of it. */
const OLD_BUILD_KEY = ['KEYRING', 'AGENT', 'CONNECT', 'BUILD'].join('_')
const SWITCHES = [
  { file: FLAG_FILE, state: 'agentConnectEnabled', setter: 'setAgentConnectEnabled' },
  { file: ROOMS_FLAG_FILE, state: 'agentRoomsEnabled', setter: 'setAgentRoomsEnabled' },
] as const
const BARE_SETTER = (setter: string, state: string) =>
  new RegExp(`export function ${setter}\\(enabled: boolean\\): void \\{\\s*${state} = enabled\\s*\\}`)

/** What keeps both switches in every build and off by default, as problems found in a set of source files. */
export function everyBuildGate(files: SourceFile[]): string[] {
  const raw = files.filter((f) => !isTest(f.path))
  const live = new Map(raw.map((f) => [f.path, blanked(f.path, f.text, false)]))
  const problems: string[] = []
  for (const f of raw) {
    if (f.path.endsWith(OLD_BUILD_FILE)) problems.push(`${OLD_BUILD_FILE} is back: a build value decides agent connect`)
    if ((live.get(f.path) ?? '').includes(OLD_BUILD_KEY)) problems.push(`${f.path} reads ${OLD_BUILD_KEY}`)
  }
  for (const { file, state, setter } of SWITCHES) {
    const f = raw.find((x) => x.path.endsWith(file))
    const code = f ? (live.get(f.path) ?? '') : ''
    if (!new RegExp(`let ${state} = false\\b`).test(code)) problems.push(`${state} does not start as false`)
    if (!BARE_SETTER(setter, state).test(code)) problems.push(`${setter} is not the bare assignment`)
  }
  return problems
}

// Alberto, 2026-11-30: in every build, no build value. Alberto, 2026-12-02: no longer Developer switches, on for
// everyone. The package's switches still start false (its own tests rely on it); the app's start-up turns them on.
describe('agent connect and its rooms tier are in every build, with no build value (Alberto, 2026-11-30)', () => {
  it('the tree holds it: no build value, both switches start false, both setters bare', () => {
    const files = [...sources(CORE_SRC), ...sources(APP_SRC)]
    expect(files.some((f) => f.path.endsWith(FLAG_FILE))).toBe(true)
    expect(files.some((f) => f.path.endsWith(ROOMS_FLAG_FILE))).toBe(true)
    expect(everyBuildGate(files)).toEqual([])
  })
})

describe("agent connect, the HCP lane and agents in rooms are on for everyone: the app's start-up (Alberto, 2026-12-02)", () => {
  const container = (text: string) => startUpApply('container-imp.ts', text)
  const ALL_ON = ['setAgentConnectEnabled(true)', 'setHcpEnabled(true)', 'setAgentRoomsEnabled(true)'].join('\n')

  it('app/container-imp.ts calls each setter, with the literal true only', () => {
    expect(existsSync(APP_CONTAINER)).toBe(true)
    expect(startUpApply(APP_CONTAINER, readFileSync(APP_CONTAINER, 'utf8'))).toEqual([])
  })

  it('CONTROL: a saved value, a missing call, or a call only in a comment fails, naming its setter', () => {
    expect(container(ALL_ON)).toEqual([])
    expect(container(ALL_ON.replace('setHcpEnabled(true)', 'setHcpEnabled(state.developer.enableHcp)'))).toEqual([
      'setHcpEnabled is called with something other than true',
    ])
    expect(container(ALL_ON.replace('setAgentRoomsEnabled(true)', ''))).toEqual([
      'setAgentRoomsEnabled is not called at start-up',
    ])
    expect(container(ALL_ON.replace('setAgentConnectEnabled(true)', '// setAgentConnectEnabled(true)'))).toEqual([
      'setAgentConnectEnabled is not called at start-up',
    ])
    // A second call with another value is caught too: the start-up may not turn one off again.
    expect(container(`${ALL_ON}\nsetAgentRoomsEnabled(false)`)).toEqual([
      'setAgentRoomsEnabled is called with something other than true',
    ])
  })
})

describe('control: the every-build gate bites', () => {
  const root = join('/r', 'packages', 'core', 'src', 'modules')
  const flag = (file: string, state: string, setter: string, start = 'false'): SourceFile => ({
    path: join(root, file),
    text: `let ${state} = ${start}\nexport function ${setter}(enabled: boolean): void {\n  ${state} = enabled\n}`,
  })
  const connect = flag(FLAG_FILE, 'agentConnectEnabled', 'setAgentConnectEnabled')
  const rooms = flag(ROOMS_FLAG_FILE, 'agentRoomsEnabled', 'setAgentRoomsEnabled')

  it('the two plain switches hold', () => {
    expect(everyBuildGate([connect, rooms])).toEqual([])
  })

  it('a switch that starts true, or from anything but the literal false, fails, naming it', () => {
    const on = flag(ROOMS_FLAG_FILE, 'agentRoomsEnabled', 'setAgentRoomsEnabled', 'true')
    expect(everyBuildGate([connect, on])).toEqual(['agentRoomsEnabled does not start as false'])
    const computed = flag(FLAG_FILE, 'agentConnectEnabled', 'setAgentConnectEnabled', 'Config.X === "1"')
    expect(everyBuildGate([computed, rooms])).toEqual(['agentConnectEnabled does not start as false'])
  })

  it('a false that is only in a comment does not count', () => {
    const commented = {
      ...rooms,
      text: rooms.text.replace(
        'let agentRoomsEnabled = false',
        '// let agentRoomsEnabled = false\nlet agentRoomsEnabled = on'
      ),
    }
    expect(everyBuildGate([connect, commented])).toEqual(['agentRoomsEnabled does not start as false'])
  })

  it('a setter with a gate in front fails, naming it', () => {
    const gated = {
      ...connect,
      text: connect.text.replace('{\n  agentConnectEnabled', '{\n  if (!inBuild()) return\n  agentConnectEnabled'),
    }
    expect(everyBuildGate([gated, rooms])).toEqual(['setAgentConnectEnabled is not the bare assignment'])
  })

  it('the old build key read again fails, in code or as a string; in a comment or a test it does not count', () => {
    const read = { ...connect, text: `${connect.text}\nconst b = Config.${OLD_BUILD_KEY}` }
    expect(everyBuildGate([read, rooms])).toEqual([`${read.path} reads ${OLD_BUILD_KEY}`])
    const quoted = { ...connect, text: `${connect.text}\nconst b = Config['${OLD_BUILD_KEY}']` }
    expect(everyBuildGate([quoted, rooms])).toEqual([`${quoted.path} reads ${OLD_BUILD_KEY}`])
    const commented = { ...connect, text: `// ${OLD_BUILD_KEY} is gone\n${connect.text}` }
    expect(everyBuildGate([commented, rooms])).toEqual([])
    const inTest = { path: join(root, '__tests__', 'x.test.ts'), text: `Config.${OLD_BUILD_KEY}` }
    expect(everyBuildGate([connect, rooms, inTest])).toEqual([])
  })

  it('the old build file back fails; a switch file not found fails both of its facts', () => {
    const back = { path: join(root, OLD_BUILD_FILE), text: 'export const x = 1' }
    expect(everyBuildGate([connect, rooms, back])).toEqual([
      `${OLD_BUILD_FILE} is back: a build value decides agent connect`,
    ])
    expect(everyBuildGate([connect])).toEqual([
      'agentRoomsEnabled does not start as false',
      'setAgentRoomsEnabled is not the bare assignment',
    ])
  })
})

/** The tree's own file for the room conditions: `others-reply.json` (fb-P1g's). */
const REPO_ROOT = join(CORE_SRC, '..', '..', '..')
const nativeOfTree = () => {
  const read = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : undefined)
  return {
    othersReply: read(join(CORE_SRC, 'modules', 'connected-agents', 'vectors', 'others-reply.json')),
  }
}

/**
 * The app's container, outside `app/src`: its start-up apply names each switch's setter (GATE-CI; the "not blocking"
 * point of #1177's reviews 6104229539 and 6104635543). Only the room conditions read it: the P0 conditions' file set
 * (`releaseGate`'s and `buildGate`'s) is unchanged.
 */
const APP_CONTAINER = join(APP_SRC, '..', 'container-imp.ts')
/** The room conditions' file set: the P0 conditions' (`packages/core/src` and `app/src`) and `app/container-imp.ts`. */
const roomSources = (): SourceFile[] => [
  ...sources(CORE_SRC),
  ...sources(APP_SRC),
  ...(existsSync(APP_CONTAINER) ? [{ path: APP_CONTAINER, text: readFileSync(APP_CONTAINER, 'utf8') }] : []),
]

describe("the release gate's room conditions (backlog 3, fb-P1h)", () => {
  const treeFiles = roomSources

  it('the wired tree passes, with the switch reachable or not', () => {
    const files = treeFiles()
    expect(roomGate(files, nativeOfTree()).missing).toEqual([])
    expect(roomGate(files, nativeOfTree(), { assumeReachable: true }).missing).toEqual([])
  })

  it('B3-Z makes the P1 switch reachable; control: a tree without the Developer row, the index.ts export and the start-up apply is not', () => {
    const files = treeFiles()
    expect(roomGate(files, nativeOfTree()).roomsReachable).toBe(true)
    const developerRow = join(APP_SRC, 'screens', 'Developer.tsx')
    const coreIndex = join(CORE_SRC, 'index.ts')
    // B3-Z's third caller, the start-up apply in app/container-imp.ts, which the room file set reads (GATE-CI).
    const withoutB3Z = files.filter((f) => f.path !== developerRow && f.path !== coreIndex && f.path !== APP_CONTAINER)
    expect(withoutB3Z).toHaveLength(files.length - 3)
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
  const native = { othersReply: reviewed }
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

  describe('the file set also reads app/container-imp.ts (GATE-CI)', () => {
    const container = (text: string): SourceFile => ({ path: join('/r', 'app', 'container-imp.ts'), text })
    // The flag's own setter, imported from its file rather than through `index.ts`'s wrapper.
    const direct = container(
      [
        "import { setAgentRoomsEnabled } from '@bifold/core/src/modules/connected-agents/agentRoomsFlag'",
        'setAgentRoomsEnabled(state.developer.enableAgentRooms)',
      ].join('\n')
    )
    const grant: SourceFile = {
      path: join(root, 'connected-agents', 'grant.ts'),
      text: "capabilities: ['room-present']",
    }

    it('the room file set holds it, which packages/core/src and app/src (the P0 file set) do not', () => {
      const rooms = roomSources()
      const p0 = [...sources(CORE_SRC), ...sources(APP_SRC)]
      expect(rooms.filter((f) => f.path === APP_CONTAINER)).toHaveLength(1)
      expect(p0.some((f) => f.path === APP_CONTAINER)).toBe(false)
      expect(rooms.map((f) => f.path)).toEqual([...p0.map((f) => f.path), APP_CONTAINER])
    })

    it('control: a container-imp.ts that calls the setter directly, not through the wrapper, is caught', () => {
      // Unreachable, the unwired grant is not asked about; the direct call makes the switch reachable, and it is.
      expect(roomGate([flagOff, types, grant], native)).toEqual({ roomsReachable: false, missing: [] })
      expect(roomGate([flagOff, types, grant, direct], native)).toEqual({
        roomsReachable: true,
        missing: [
          `room condition 1: ${grant.path} names room-present and does not call requireAiAgentKind(`,
          'room condition 2: no file exports addAgentToRoom',
        ],
      })
      // In the tree: the real container-imp.ts swapped for the fixture, every other caller of the setter set aside.
      const files = treeFiles()
      const others = files.filter(
        (f) =>
          f.path !== APP_CONTAINER && !isTest(f.path) && !f.path.endsWith(ROOMS_FLAG_FILE) && ROOMS_SETTER.test(f.text)
      )
      const tree = (text: string) =>
        files.filter((f) => !others.includes(f)).map((f) => (f.path === APP_CONTAINER ? { ...f, text } : f))
      expect(roomGate(tree(''), nativeOfTree()).roomsReachable).toBe(false)
      expect(roomGate(tree(direct.text), nativeOfTree()).roomsReachable).toBe(true)
    })

    it("B3-Z's reachability still holds with it read: its files make the switch reachable, and without them it is not", () => {
      // B3-Z's three callers: the Developer row, index.ts's gated wrapper, and the start-up apply through the wrapper.
      const developerRow: SourceFile = {
        path: join('/r', 'app', 'src', 'screens', 'Developer.tsx'),
        text: '<Row onToggle={(v) => setAgentRoomsEnabled(v)} />',
      }
      const wrapper: SourceFile = {
        path: join('/r', 'packages', 'core', 'src', 'index.ts'),
        text: [
          "import { setAgentRoomsEnabled as setAgentRoomsFlag } from './modules/connected-agents/agentRoomsFlag'",
          'export const setAgentRoomsEnabled = (enabled: boolean): void => setAgentRoomsFlag(enabled)',
        ].join('\n'),
      }
      const startUp = container(
        "import { setAgentRoomsEnabled } from '@bifold/core'\nsetAgentRoomsEnabled(state.developer.enableAgentRooms)"
      )
      const b3z = [developerRow, wrapper, startUp]
      expect(roomGate([flagOff, types, add, vdc, ...b3z], native)).toEqual({ roomsReachable: true, missing: [] })
      for (const one of b3z) expect(roomGate([flagOff, types, one], native).roomsReachable).toBe(true)
      // Without them, as before B3-Z: the container with no setter named is read, and the switch is not reachable.
      expect(roomGate([flagOff, types, add, vdc, container('setLivePickupEnabled(on)')], native).roomsReachable).toBe(
        false
      )
    })
  })

  describe('condition 4: the native read (D16), while the rooms switch could be on by default or for everyone', () => {
    const withSource = (source: unknown) => JSON.stringify(source === undefined ? {} : { source })
    const flagOn: SourceFile = { ...flagOff, text: flagOff.text.replace('= false', '= true') }
    const proposed = withSource({ fr: 'PROPOSED', 'pt-br': 'PROPOSED' })
    // On by default the switch is reachable, so conditions 1 and 2 apply too: the wired add file holds them.

    // The mechanism, with no exception: the tree's two native locales are reviewed; PROPOSED ones are under Alberto's exception (below).
    const NO_EXCEPTION = { d16Exception: [] as string[] }

    it("the tree: agents in rooms are on for everyone (the app's start-up), and passes because fr and pt-br are reviewed", () => {
      // Both were approved on 2026-12-06 (the maintainer's note): nothing is PROPOSED, so no exception is needed.
      expect(proposedLocales(nativeOfTree().othersReply)).toEqual([])
      expect(roomGate(treeFiles(), nativeOfTree()).missing).toEqual([])
      expect(roomGate(treeFiles(), nativeOfTree(), NO_EXCEPTION).missing).toEqual([])
      // CONTROL: the same tree with both locales back at PROPOSED fails without the exception, naming both.
      expect(roomGate(treeFiles(), { othersReply: proposed }, NO_EXCEPTION).missing).toEqual([
        'room condition 4: others-reply.json still PROPOSED for fr, pt-br',
      ])
      // Off by default and not turned on at start-up, nothing is asked.
      expect(roomGate([flagOff, types], { othersReply: proposed }, NO_EXCEPTION).missing).toEqual([])
    })

    it("Alberto's exception is exactly fr and pt-br, of 2026-12-02, and sets aside only the locales it names", () => {
      expect(D16_EXCEPTION).toEqual({
        locales: ['fr', 'pt-br'],
        by: 'Alberto',
        date: '2026-12-02',
        reason: 'English-only exception: agents in rooms go on with the rest',
      })
      // Scoped: an exception naming fr alone still fails on pt-br.
      expect(roomGate([flagOn, types, add, vdc], { othersReply: proposed }, { d16Exception: ['fr'] }).missing).toEqual([
        'room condition 4: others-reply.json still PROPOSED for pt-br',
      ])
      expect(roomGate([flagOn, types, add, vdc], { othersReply: proposed }).missing).toEqual([])
    })

    it('the exception sets aside only an entry that is literally "PROPOSED": under the default options', () => {
      const on = [flagOn, types, add, vdc]
      // A missing source, an unreadable file, and no file at all: nothing is set aside, so both still fail.
      for (const othersReply of [withSource(undefined), '{ not json', undefined])
        expect(roomGate(on, { othersReply }).missing).toEqual([
          'room condition 4: others-reply.json still PROPOSED for fr, pt-br',
        ])
      // Another value that is not a review ("soon", a lower-case "proposed", an object) is not the exception's state.
      for (const fr of ['soon', 'proposed', { reviewed: 'soon' }])
        expect(roomGate(on, { othersReply: withSource({ fr, 'pt-br': 'PROPOSED' }) }).missing).toEqual([
          'room condition 4: others-reply.json still PROPOSED for fr',
        ])
      // CONTROL: both literally "PROPOSED", as in the tree today, are set aside; one reviewed and one PROPOSED pass too.
      expect(roomGate(on, { othersReply: proposed }).missing).toEqual([])
      const one = withSource({ fr: { reviewed: '2026-12-01' }, 'pt-br': 'PROPOSED' })
      expect(roomGate(on, { othersReply: one }).missing).toEqual([])
    })

    it('a locale the exception does not name is not set aside, even when literally "PROPOSED"', () => {
      // Read through the exception's own scope: naming only pt-br leaves a PROPOSED fr failing.
      expect(
        roomGate([flagOn, types, add, vdc], { othersReply: proposed }, { d16Exception: ['pt-br'] }).missing
      ).toEqual(['room condition 4: others-reply.json still PROPOSED for fr'])
    })

    it("the app's start-up turning rooms on with the literal true counts as on; a saved value or none does not", () => {
      const container = (text: string): SourceFile => ({ path: join('/r', 'app', 'container-imp.ts'), text })
      const on = container('setAgentRoomsEnabled(true)')
      expect(roomGate([flagOff, types, add, vdc, on], { othersReply: proposed }, NO_EXCEPTION).missing).toEqual([
        'room condition 4: others-reply.json still PROPOSED for fr, pt-br',
      ])
      const saved = container('setAgentRoomsEnabled(state.developer.enableAgentRooms)')
      expect(roomGate([flagOff, types, add, vdc, saved], { othersReply: proposed }, NO_EXCEPTION).missing).toEqual([])
      const commented = container('// setAgentRoomsEnabled(true)')
      expect(roomGate([flagOff, types, add, vdc, commented], { othersReply: proposed }, NO_EXCEPTION).missing).toEqual(
        []
      )
    })

    it('with the rooms switch on by default, PROPOSED fails and names each locale still PROPOSED', () => {
      expect(roomGate([flagOn, types, add, vdc], { othersReply: proposed }, NO_EXCEPTION).missing).toEqual([
        'room condition 4: others-reply.json still PROPOSED for fr, pt-br',
      ])
      const fr = withSource({ fr: 'PROPOSED', 'pt-br': { reviewed: '2026-12-01' } })
      expect(roomGate([flagOn, types, add, vdc], { othersReply: fr }, NO_EXCEPTION).missing).toEqual([
        'room condition 4: others-reply.json still PROPOSED for fr',
      ])
    })

    it('controls: both reviewed with a date passes on by default; "soon" fails; a missing source fails', () => {
      const ok = withSource({ fr: { reviewed: '2026-12-01' }, 'pt-br': { reviewed: '2026-12-01' } })
      expect(roomGate([flagOn, types, add, vdc], { othersReply: ok }, NO_EXCEPTION).missing).toEqual([])
      const soon = withSource({ fr: { reviewed: 'soon' }, 'pt-br': { reviewed: '2026-12-01' } })
      expect(roomGate([flagOn, types, add, vdc], { othersReply: soon }, NO_EXCEPTION).missing).toEqual([
        'room condition 4: others-reply.json still PROPOSED for fr',
      ])
      expect(roomGate([flagOn, types, add, vdc], { othersReply: withSource(undefined) }, NO_EXCEPTION).missing).toEqual(
        ['room condition 4: others-reply.json still PROPOSED for fr, pt-br']
      )
    })

    it('a default that is not the literal false counts as on: a computed one, a false only in a comment, no flag file', () => {
      const computed = { ...flagOff, text: flagOff.text.replace('= false', '= Boolean(x)') }
      const commented = {
        ...flagOff,
        text: `// let agentRoomsEnabled = false\n${flagOff.text.replace('= false', '= x')}`,
      }
      for (const flag of [computed, commented])
        expect(roomGate([flag, types, add, vdc], { othersReply: proposed }, NO_EXCEPTION).missing).toEqual([
          'room condition 4: others-reply.json still PROPOSED for fr, pt-br',
        ])
      expect(roomGate([types], { othersReply: proposed }, NO_EXCEPTION).missing).toEqual([
        'room condition 4: others-reply.json still PROPOSED for fr, pt-br',
      ])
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
  })
})

// ---- 7.23's credential conditions (docs/briefs/2026-11-29-agent-connect-7.23.md, K23-f) -------------------------
//
// Additive: the conditions above stay as written. Both apply always, switch or not: 7.23's rule is that no part of it
// writes the agent's `act`, and §3.15 and §6 keep the words out of its copy whatever builds carry it.

const CREDENTIALS_DIR = `${join('connected-agents', 'credentials')}${sep}`
const inCredentials = (path: string) => path.includes(CREDENTIALS_DIR) && !isTest(path)

/**
 * An `acl/` task named in live code: its URI or path (`'https://trusttasks.org/spec/acl/list/0.4'`, `` `acl/${verb}` ``),
 * or its client constant or version family (`VTA_TASK.aclGrant03`, `versions.ask('aclRevoke', …)`). Any verb, reads
 * included: a file under `credentials/` names none, and reads the agent's entry through `entryRead.ts`'s reader.
 */
const ACL_TASK_NAMED = /\bacl\/(?:[a-z][\w-]*|\$\{[^}]*\})|\bacl[A-Z]\w*/
/** What writes the agent's entry (`act`, its keys or its expiry): an `acl/` write by URI, path or client name. */
const ACL_WRITE_NAMED = /\bacl\/(?:grant|revoke|update|swap-key)(?![\w-])|\bacl(?:Grant|Revoke|Update|SwapKey)\w*/

/** The name a function-like node is called by: a declaration, a method, or a function bound to a name or a key. */
function functionName(node: ts.Node): string | undefined {
  const named = (n: ts.Node | undefined) =>
    n && (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isPrivateIdentifier(n)) ? n.text : undefined
  if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) return named(node.name)
  if (
    (ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node)) &&
    node.initializer &&
    (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
  )
    return named(node.name)
  return undefined
}

/** A module-scope `const`/`let` that is not a function, or a module-scope class: what an import can name besides one. */
function containerName(node: ts.Node): string | undefined {
  if (
    ts.isVariableDeclaration(node) &&
    ts.isIdentifier(node.name) &&
    ts.isVariableDeclarationList(node.parent) &&
    ts.isVariableStatement(node.parent.parent) &&
    ts.isSourceFile(node.parent.parent.parent)
  )
    return node.name.text
  if (ts.isClassDeclaration(node) && node.name && ts.isSourceFile(node.parent)) return node.name.text
  return undefined
}

/**
 * A named piece of a file: a function (`fn`), or a module-scope value or class. `code` is its own live code (comments
 * blanked, strings kept), less the named pieces declared inside it, which are `nested` and read on their own; a
 * nameless callback's code and calls are its encloser's. `calls` are the plain calls it makes (`f(…)`), `methodCalls`
 * the calls on a receiver (`a.b.f(…)`, read as `f`).
 */
type Entity = {
  name: string
  fn: boolean
  code: string
  calls: Set<string>
  methodCalls: Set<string>
  nested: Entity[]
}

const parse = (file: SourceFile) =>
  ts.createSourceFile(
    file.path,
    file.text,
    ts.ScriptTarget.Latest,
    true,
    /\.[jt]sx$/.test(file.path) ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  )

/** Record a call on whichever set it belongs in: a plain call by its name, a call on a receiver by its member. */
function noteCall(node: ts.Node, calls: Set<string>, methodCalls: Set<string>): void {
  if (!ts.isCallExpression(node)) return
  const callee = node.expression
  if (ts.isIdentifier(callee)) calls.add(callee.text)
  else if (ts.isPropertyAccessExpression(callee)) methodCalls.add(callee.name.text)
}

/** Every named piece of a file, at any depth (see {@link Entity}). */
function entitiesOf(file: SourceFile): Entity[] {
  const source = parse(file)
  const live = blanked(file.path, file.text, false)
  const all: Entity[] = []
  type Frame = { entity: Entity; cut: [number, number][] }
  const visit = (node: ts.Node, owner: Frame | undefined): void => {
    const fnName = functionName(node)
    const name = fnName ?? containerName(node)
    if (name !== undefined) {
      const entity: Entity = {
        name,
        fn: fnName !== undefined,
        code: '',
        calls: new Set(),
        methodCalls: new Set(),
        nested: [],
      }
      const start = node.getStart(source)
      if (owner) {
        owner.entity.nested.push(entity)
        owner.cut.push([start, node.end])
      }
      const frame: Frame = { entity, cut: [] }
      ts.forEachChild(node, (child) => visit(child, frame))
      const parts: string[] = []
      let at = start
      for (const [from, to] of frame.cut) {
        parts.push(live.slice(at, from))
        at = to
      }
      parts.push(live.slice(at, node.end))
      entity.code = parts.join(' ')
      all.push(entity)
      return
    }
    if (owner) noteCall(node, owner.entity.calls, owner.entity.methodCalls)
    ts.forEachChild(node, (child) => visit(child, owner))
  }
  visit(source, undefined)
  return all
}

/** Every call a whole file makes, module scope included, split as {@link Entity}'s are. */
function callsOf(file: SourceFile): { calls: Set<string>; methodCalls: Set<string> } {
  const calls = new Set<string>()
  const methodCalls = new Set<string>()
  const visit = (node: ts.Node): void => {
    noteCall(node, calls, methodCalls)
    ts.forEachChild(node, visit)
  }
  visit(parse(file))
  return { calls, methodCalls }
}

/**
 * The file of the tree a module path lands on, tried the way `importedFiles` does, and first, for a path written with
 * a `.js` or `.jsx` extension (`'../revoke.js'`), the TypeScript source it names, as `tsc` maps one: `.js` to `.ts`
 * or `.tsx`, `.jsx` to `.tsx`.
 */
function fileAt(base: string, byPath: Map<string, SourceFile>): SourceFile | undefined {
  const path = resolve(base)
  const js = /\.jsx?$/.exec(path)
  const mapped = js ? (js[0] === '.js' ? ['.ts', '.tsx'] : ['.tsx']).map((ext) => path.slice(0, js.index) + ext) : []
  return [...mapped, ...EXTENSIONS.map((ext) => path + ext)].map((p) => byPath.get(p)).find((f) => f !== undefined)
}

/** A relative module specifier, resolved to a file of the tree ({@link fileAt}). */
function resolveSpecifier(from: SourceFile, spec: string, byPath: Map<string, SourceFile>): SourceFile | undefined {
  if (!spec.startsWith('.')) return undefined
  return fileAt(resolve(dirname(from.path), spec), byPath)
}

type Binding = { file: SourceFile; name: string; spec: string }

/** A hop to one of ours that lands on no file the gate reads (`@bifold/core/lib/…`): the walk cannot read past it. */
const LOST = 'lost' as const
type Lost = typeof LOST

/**
 * Where a specifier leads: a file of the tree, {@link LOST}, or nothing to follow (a third-party package; a relative
 * path on no file, which the gate reports where a credentials file writes it).
 */
type Resolve = (from: SourceFile, spec: string) => SourceFile | Lost | undefined

/**
 * The values a file imports, by local name: the file they resolve to (by `follow`) and the name exported there
 * (`default` for a default import), or {@link LOST}. A type-only import is left out: it sends nothing.
 */
function valueImports(file: SourceFile, follow: Resolve): Map<string, Binding | Lost> {
  const found = new Map<string, Binding | Lost>()
  for (const statement of parse(file).statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue
    const clause = statement.importClause
    if (!clause || clause.isTypeOnly) continue
    const spec = statement.moduleSpecifier.text
    const target = follow(file, spec)
    if (!target) continue
    const bound = (name: string) => (target === LOST ? LOST : { file: target, name, spec })
    if (clause.name) found.set(clause.name.text, bound('default'))
    const bindings = clause.namedBindings
    if (bindings && ts.isNamedImports(bindings))
      for (const element of bindings.elements)
        if (!element.isTypeOnly) found.set(element.name.text, bound((element.propertyName ?? element.name).text))
  }
  return found
}

/**
 * Where a name a file exports but does not declare comes from: `export { a as b } from './x'`, `export * from './x'`,
 * `export { a as b }`, or, for `default`, `export default a` and `export default function a`, each specifier read by
 * `follow`. A star re-export is followed to any depth (`export * from './b'`, where `b.ts` holds `export * from
 * './c'`); a cycle of stars ends. A name re-exported from a {@link LOST} module, or one nothing else names while a
 * star re-export reaches a {@link LOST} module, is {@link LOST}: it may come from there.
 */
function exportedFrom(
  file: SourceFile,
  name: string,
  follow: Resolve,
  declares: (f: SourceFile, n: string) => boolean,
  seen: Set<string> = new Set()
): Omit<Binding, 'spec'> | Lost | undefined {
  const key = `${file.path}#${name}`
  if (seen.has(key)) return undefined
  seen.add(key)
  let lost = false
  for (const statement of parse(file).statements) {
    if (name === 'default') {
      if (ts.isExportAssignment(statement) && ts.isIdentifier(statement.expression))
        return { file, name: statement.expression.text }
      if (
        (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
        statement.name &&
        statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)
      )
        return { file, name: statement.name.text }
    }
    if (!ts.isExportDeclaration(statement) || statement.isTypeOnly) continue
    const spec =
      statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)
        ? statement.moduleSpecifier.text
        : undefined
    const target = spec === undefined ? file : follow(file, spec)
    if (!target) continue
    const clause = statement.exportClause
    if (!clause) {
      // `export *` does not carry `default`.
      if (name === 'default' || target === file) continue
      if (target === LOST) lost = true
      else if (declares(target, name) || exportedFrom(target, name, follow, declares, seen) !== undefined)
        return { file: target, name }
    } else if (ts.isNamedExports(clause)) {
      for (const element of clause.elements)
        if (element.name.text === name)
          return target === LOST ? LOST : { file: target, name: (element.propertyName ?? element.name).text }
    }
  }
  return lost ? LOST : undefined
}

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind) =>
  ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((m) => m.kind === kind)

/** The names a binding pattern binds (`const { a, b: [c] } = …` binds `a` and `c`). */
function boundNames(name: ts.BindingName): string[] {
  if (ts.isIdentifier(name)) return [name.text]
  return name.elements.flatMap((e) => (ts.isBindingElement(e) ? boundNames(e.name) : []))
}

/**
 * Every value name a file exports: its own exported declarations, `default`, its named re-exports, and, followed to any
 * depth, its star re-exports' names. Type-only exports are left out: they send nothing.
 */
function exportedNames(file: SourceFile, follow: Resolve, seen: Set<string> = new Set()): Set<string> {
  const names = new Set<string>()
  if (seen.has(file.path)) return names
  seen.add(file.path)
  for (const statement of parse(file).statements) {
    if (ts.isExportAssignment(statement)) names.add('default')
    else if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly) continue
      const clause = statement.exportClause
      if (clause && ts.isNamedExports(clause)) {
        for (const element of clause.elements) if (!element.isTypeOnly) names.add(element.name.text)
      } else if (clause) names.add(clause.name.text)
      else if (statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)) {
        // A star re-export of a LOST module names nothing here; `wholeModule` reads that hop itself.
        const target = follow(file, statement.moduleSpecifier.text)
        if (target && target !== LOST)
          for (const n of exportedNames(target, follow, seen)) if (n !== 'default') names.add(n)
      }
    } else if (hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
      if (hasModifier(statement, ts.SyntaxKind.DefaultKeyword)) names.add('default')
      else if ((ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) && statement.name)
        names.add(statement.name.text)
      else if (ts.isVariableStatement(statement))
        for (const d of statement.declarationList.declarations) for (const n of boundNames(d.name)) names.add(n)
    }
  }
  return names
}

/** The VTA client and its ports: where a method name means one thing, the call that reaches the VTA. */
const VTA_LAYER = (path: string) =>
  path.includes(`${join('trust-tasks', 'module')}${sep}`) || path.endsWith(join('connected-agents', 'services.ts'))

/**
 * The methods that send an `acl/` write, read from the VTA layer's live code rather than kept as a list (`VtaClient`,
 * `vtaDevices.ts` and the rest of `trust-tasks/module/`, and `services.ts`'s ports): a function there whose own code
 * names an `acl/` write (`ACL_WRITE_NAMED`), and then, within the same file, to a fixpoint, one that calls one of
 * those by name. The ports file is read last and against the client's writers too: a port that wraps a client
 * writer under a name of its own (`revokeEntryPort: () => c.revokeSubject(…)`) is a writer. Read across files by
 * name, the closure would join every `get` and `set` of the tree; read within a file, a name means the file's own
 * function. A port declared only as a type (`AgentAccessPort`'s members) has no code, and is found through the
 * implementation that has (`services.ts`, `VtaClient`), which shares its name.
 */
export function aclWriterMethods(files: SourceFile[]): Set<string> {
  const names = new Set<string>()
  const closeOver = (f: SourceFile, outside: Set<string>) => {
    const fns = entitiesOf(f).filter((e) => e.fn)
    const writers = new Set(
      fns
        .filter((e) => ACL_WRITE_NAMED.test(e.code) || [...e.methodCalls].some((m) => outside.has(m)))
        .map((e) => e.name)
    )
    for (let grew = true; grew; ) {
      grew = false
      for (const e of fns)
        if (!writers.has(e.name) && [...e.calls, ...e.methodCalls].some((c) => writers.has(c))) {
          writers.add(e.name)
          grew = true
        }
    }
    return writers
  }
  const layer = files.filter((f) => !isTest(f.path) && VTA_LAYER(f.path))
  const isPorts = (f: SourceFile) => f.path.endsWith(join('connected-agents', 'services.ts'))
  for (const f of layer.filter((g) => !isPorts(g))) for (const name of closeOver(f, new Set())) names.add(name)
  const client = new Set(names)
  for (const f of layer.filter(isPorts)) for (const name of closeOver(f, client)) names.add(name)
  return names
}

/**
 * What a name can reach: an `acl/` write (`'writes'`), or, with none found, a {@link LOST} hop the gate cannot read
 * past (`'lost'`), or neither (`false`). Both truthy answers fail condition 1: a hop it cannot read is not a pass.
 */
type Reach = 'writes' | Lost | false

/** The first `'writes'` among lazily read answers, else `'lost'` if any was, else `false`. */
function strongest(answers: Iterable<() => Reach>): Reach {
  let lost = false
  for (const answer of answers) {
    const reach = answer()
    if (reach === 'writes') return reach
    if (reach === LOST) lost = true
  }
  return lost ? LOST : false
}

/**
 * Whether a name, as one file declares or re-exports it, can send an `acl/` write ({@link Reach}): its own code names
 * one, it calls a method of {@link aclWriterMethods}, it makes a plain call to a name that can (declared in the same
 * file, or imported and read in that file, the same way), or a named piece declared inside it can (a component's
 * callback, a class's method, an object's member). Imports and re-exports are followed by `follow`: relative paths,
 * package specifiers and path aliases alike, so a module outside `credentials/` that gets a writer by an alias is read
 * through. Over-counting errs strict: any piece of that name in the file counts.
 */
function writerCheck(
  files: SourceFile[],
  methods: Set<string>,
  follow: Resolve
): (file: SourceFile, name: string) => Reach {
  const entities = new Map<string, Entity[]>()
  const imports = new Map<string, Map<string, Binding | Lost>>()
  const entitiesIn = (f: SourceFile) => {
    if (!entities.has(f.path)) entities.set(f.path, entitiesOf(f))
    return entities.get(f.path)!
  }
  const importsIn = (f: SourceFile) => {
    if (!imports.has(f.path)) imports.set(f.path, valueImports(f, follow))
    return imports.get(f.path)!
  }
  const declares = (f: SourceFile, n: string) => entitiesIn(f).some((e) => e.name === n)
  const memo = new Map<string, Reach>()
  const entityWrites = (f: SourceFile, e: Entity, seen: Set<string>): Reach =>
    ACL_WRITE_NAMED.test(e.code) || [...e.methodCalls].some((m) => methods.has(m))
      ? 'writes'
      : strongest([
          ...[...e.calls].map((c) => () => nameWrites(f, c, seen)),
          ...e.nested.map((n) => () => entityWrites(f, n, seen)),
        ])
  const nameWrites = (f: SourceFile, name: string, seen: Set<string>): Reach => {
    const key = `${f.path}#${name}`
    const known = memo.get(key)
    if (known !== undefined) return known
    // A cycle (mutual recursion) adds nothing the first visit does not already read.
    if (seen.has(key)) return false
    seen.add(key)
    const local = entitiesIn(f).filter((e) => e.name === name)
    let writes: Reach
    if (local.length > 0) writes = strongest(local.map((e) => () => entityWrites(f, e, seen)))
    else {
      const from = importsIn(f).get(name) ?? exportedFrom(f, name, follow, declares)
      writes =
        from === LOST
          ? LOST
          : from !== undefined && !(from.file === f && from.name === name) && nameWrites(from.file, from.name, seen)
    }
    memo.set(key, writes)
    return writes
  }
  return (file, name) => nameWrites(file, name, new Set())
}

/**
 * How the tree resolves a specifier that is not relative: the workspace packages (`@bifold/core`, by its `main` and
 * `exports`, or by a path inside the package as `tsc` reads one) and each project's path aliases (its tsconfig's
 * `paths`, then its `baseUrl` as the alias `*`). `roots` are the source roots the gate reads.
 */
export type ModuleMap = {
  roots: string[]
  packages: { name: string; dir: string; main?: string; exports: Record<string, string> }[]
  projects: { dir: string; aliases: { pattern: string; targets: string[] }[] }[]
}
export const NO_MODULE_MAP: ModuleMap = { roots: [], packages: [], projects: [] }

type Followed = { form: 'a package specifier' | 'a path alias'; file?: SourceFile; cannotFollow: boolean }

/** `spec` against a `paths` pattern with at most one `*`: what the `*` stands for, or undefined when it does not match. */
function aliasMatch(pattern: string, spec: string): string | undefined {
  const star = pattern.indexOf('*')
  if (star < 0) return pattern === spec ? '' : undefined
  const [head, tail] = [pattern.slice(0, star), pattern.slice(star + 1)]
  return spec.length >= head.length + tail.length && spec.startsWith(head) && spec.endsWith(tail)
    ? spec.slice(head.length, spec.length - tail.length)
    : undefined
}

/**
 * A specifier that is not relative, followed through {@link ModuleMap}: the file of the tree it lands on, and whether
 * it is one of ours that lands on no file the gate reads (`@bifold/core/lib/…`), which the gate cannot follow. A
 * specifier that is neither a workspace package nor an alias (`react`, `@noble/hashes/sha2.js`) is not followed.
 */
function bareSpecifier(
  from: SourceFile,
  spec: string,
  map: ModuleMap,
  byPath: Map<string, SourceFile>
): Followed | undefined {
  if (spec.startsWith('.')) return undefined
  const ours = (path: string) =>
    [...map.roots, ...map.packages.filter((p) => map.roots.some((r) => r.startsWith(p.dir + sep))).map((p) => p.dir)]
      .map((d) => resolve(d))
      .some((d) => resolve(path) === d || resolve(path).startsWith(d + sep))
  const first = (candidates: string[]) => candidates.map((c) => fileAt(c, byPath)).find((f) => f !== undefined)
  const pkg = map.packages.find((p) => spec === p.name || spec.startsWith(`${p.name}/`))
  if (pkg) {
    const sub = `.${spec.slice(pkg.name.length)}`
    const candidates: string[] = []
    for (const [key, target] of Object.entries(pkg.exports)) {
      const rest = aliasMatch(key, sub)
      if (rest !== undefined) candidates.push(join(pkg.dir, target.replace('*', rest)))
    }
    if (sub === '.' && pkg.main) candidates.push(join(pkg.dir, pkg.main))
    if (sub !== '.') candidates.push(join(pkg.dir, sub))
    const file = first(candidates)
    return { form: 'a package specifier', file, cannotFollow: !file && ours(pkg.dir) }
  }
  const project = map.projects
    .filter((p) => resolve(from.path).startsWith(resolve(p.dir) + sep))
    .sort((a, b) => b.dir.length - a.dir.length)[0]
  for (const alias of project?.aliases ?? []) {
    const rest = aliasMatch(alias.pattern, spec)
    if (rest === undefined) continue
    const candidates = alias.targets.map((t) => t.replace('*', rest))
    const file = first(candidates)
    if (file) return { form: 'a path alias', file, cannotFollow: false }
    // `baseUrl` (the alias `*`) matches every package name too: one it does not land on is a package, not ours.
    if (alias.pattern !== '*') return { form: 'a path alias', cannotFollow: candidates.some(ours) }
  }
  return undefined
}

/** The walk's {@link Resolve}: a relative path as `resolveSpecifier` reads it, any other by {@link bareSpecifier}. */
const follower =
  (map: ModuleMap, byPath: Map<string, SourceFile>): Resolve =>
  (from, spec) => {
    if (spec.startsWith('.')) return resolveSpecifier(from, spec, byPath)
    const followed = bareSpecifier(from, spec, map, byPath)
    return followed?.file ?? (followed?.cannotFollow ? LOST : undefined)
  }

/**
 * How a file brings in another module: a namespace (`import * as x`, `export * as x`, `import x = require('…')`,
 * `import('…')`, `require('…')`), a re-export (`export { a } from`, `export * from`), an import for its side effects
 * only (`import './x'`, which runs the whole module), a named or default import, or an import at run time by a
 * computed path (`import(name)`, `` require(`../${name}`) ``), which has no specifier to read. A relative named or
 * default import is listed so that one resolving to no file is seen; what it sends is `relativeImports`'. Type-only
 * forms are left out: they send nothing.
 */
type ModuleUse =
  | ({ spec: string } & (
      | { kind: 'namespace'; local: string; verb: 'imports' | 're-exports' }
      | { kind: 'all'; verb: 'imports' | 're-exports' }
      | { kind: 'named'; local: string; name: string; verb: 'imports' | 're-exports' }
    ))
  | { kind: 'computed'; local: string }

function moduleUses(file: SourceFile): ModuleUse[] {
  const uses: ModuleUse[] = []
  const source = parse(file)
  for (const statement of source.statements) {
    if (
      ts.isImportEqualsDeclaration(statement) &&
      !statement.isTypeOnly &&
      ts.isExternalModuleReference(statement.moduleReference)
    ) {
      const reference = statement.moduleReference.expression
      uses.push(
        ts.isStringLiteralLike(reference)
          ? { spec: reference.text, kind: 'namespace', local: statement.name.text, verb: 'imports' }
          : { kind: 'computed', local: statement.name.text }
      )
    }
    // `import './x'`: no binding, but the module runs, so the whole of it is reached.
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier) && !statement.importClause)
      uses.push({ spec: statement.moduleSpecifier.text, kind: 'all', verb: 'imports' })
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.importClause &&
      !statement.importClause.isTypeOnly
    ) {
      const spec = statement.moduleSpecifier.text
      const { name, namedBindings } = statement.importClause
      if (name) uses.push({ spec, kind: 'named', local: name.text, name: 'default', verb: 'imports' })
      if (namedBindings && ts.isNamespaceImport(namedBindings))
        uses.push({ spec, kind: 'namespace', local: namedBindings.name.text, verb: 'imports' })
      else if (namedBindings)
        for (const element of namedBindings.elements)
          if (!element.isTypeOnly)
            uses.push({
              spec,
              kind: 'named',
              local: element.name.text,
              name: (element.propertyName ?? element.name).text,
              verb: 'imports',
            })
    }
    if (
      ts.isExportDeclaration(statement) &&
      !statement.isTypeOnly &&
      statement.moduleSpecifier &&
      ts.isStringLiteral(statement.moduleSpecifier)
    ) {
      const spec = statement.moduleSpecifier.text
      const clause = statement.exportClause
      if (!clause) uses.push({ spec, kind: 'all', verb: 're-exports' })
      else if (ts.isNamespaceExport(clause))
        uses.push({ spec, kind: 'namespace', local: clause.name.text, verb: 're-exports' })
      else
        for (const element of clause.elements)
          if (!element.isTypeOnly)
            uses.push({
              spec,
              kind: 'named',
              local: element.name.text,
              name: (element.propertyName ?? element.name).text,
              verb: 're-exports',
            })
    }
  }
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
    ) {
      const local = `${node.expression.kind === ts.SyntaxKind.ImportKeyword ? 'import' : 'require'}()`
      const arg = node.arguments[0]
      uses.push(
        arg && ts.isStringLiteralLike(arg)
          ? { spec: arg.text, kind: 'namespace', local, verb: 'imports' }
          : { kind: 'computed', local }
      )
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return uses
}

/**
 * Condition 1: no file under `connected-agents/credentials/` sends an `acl/` task (7.23's rule: the agent's `act` is
 * never written by any part of 7.23). Read from live code (comments blanked, strings kept, since a task URI is one), a
 * file fails when it:
 *
 * - names an `acl/` task of any verb (`ACL_TASK_NAMED`);
 * - calls a method that sends an `acl/` write ({@link aclWriterMethods}), on a port, the client or anything else;
 * - imports, from a relative path outside `credentials/`, a value that can send one ({@link writerCheck}): a helper
 *   such as `revokeAgentConnection`, or a component or a service holding one. Imported or called, it counts. A star
 *   re-export on the way (`export * from …`) is followed to any depth, and a cycle of stars ends. Past that first
 *   module, every hop is followed however it is written: a relative path, a package specifier or a path alias
 *   (`export { a } from 'modules/…'`, `export * from '@bifold/core'`, or a wrapper calling what it imports so);
 * - imports the VTA layer (`trust-tasks/module/`, `services.ts`) as a namespace (`import * as x`, `export * as x`,
 *   `import x = require(…)`, `import('…')`, `require('…')`), or a module that is, re-exports or holds a writer that
 *   way, or imports such a module for its side effects (`import '…'`); or re-exports such a module (`export * from`)
 *   or a value that can send one (`export { a } from`). A barrel inside `credentials/` is read itself, so the relay
 *   is the file named, not the file importing through it from `./…`;
 * - imports a value from the VTA layer through a package specifier (`@bifold/core`, `@bifold/core/src/…`) or a path
 *   alias (a tsconfig `paths` entry, or a path under its `baseUrl`) that resolves there, followed through re-exports
 *   written in any of those forms; or through either, a value elsewhere that can send one ({@link ModuleMap});
 * - brings in a module by a form the gate cannot follow to a file: a relative path that lands on none (a path written
 *   with `.js` is first read as the `.ts` it names), one of ours that lands on no file the gate reads
 *   (`@bifold/core/lib/…`), or an import at run time by a computed path (`import(name)`); or a module outside
 *   `credentials/` whose walk, with no writer found, meets such a hop of ours ({@link LOST}). A form it cannot follow
 *   is a failure, not a pass.
 *
 * Each failure names the file and the form. Reading the agent's entry (`entryRead.ts`'s `readAgentEntry`, over
 * `findAgentEntries`) is not a write, and is what §7.23's acceptance asks for: `act` read before and after. `files` is
 * the whole tree, so the writers are read from it; `map` is how the tree resolves a specifier that is not relative.
 *
 * **What it cannot see:** a call by a computed name (`x[name](…)`); a write sent by code handed in at run time under a
 * method name no file of the VTA layer declares; a value a credentials file imports by name from a module outside
 * `credentials/`, when that value reaches a writer only through its own module's namespace or run-time import and
 * calls it as a member (`ns.f(…)`, read as a method call only; a namespace of that module is caught); an alias that
 * only a bundler or a test runner knows (a Babel `module-resolver` alias, Metro's resolver, jest's
 * `moduleNameMapper`): `packages/core`'s Babel config has none, and a test below fails if one appears.
 */
export function credentialAclSends(files: SourceFile[], map: ModuleMap = NO_MODULE_MAP): string[] {
  const methods = aclWriterMethods(files)
  const byPath = new Map(files.map((f) => [resolve(f.path), f] as const))
  const follow = follower(map, byPath)
  const writes = writerCheck(files, methods, follow)
  const declares = (f: SourceFile, n: string) => entitiesOf(f).some((e) => e.name === n)
  /** How a truthy {@link Reach} reads in a problem. */
  const reaching = (reach: Reach) =>
    reach === LOST
      ? 'which goes on through one of ours the gate cannot follow to a file'
      : 'which can send an acl/ write'
  /** Whether a name, as a file exports it, is declared in the VTA layer or re-exported through it. */
  const fromVtaLayer = (file: SourceFile, name: string, seen = new Set<string>()): boolean => {
    const key = `${file.path}#${name}`
    if (seen.has(key)) return false
    seen.add(key)
    if (VTA_LAYER(file.path)) return true
    if (declares(file, name)) return false
    const from = exportedFrom(file, name, follow, declares)
    // A LOST hop is not known to be the VTA layer; `writes` reads it as the hop it is.
    if (from === undefined || from === LOST) return false
    return !(from.file === file && from.name === name) && fromVtaLayer(from.file, from.name, seen)
  }
  /**
   * What a whole module brings to a namespace: the VTA layer itself, or a writer it declares, exports (an imported
   * writer passed on by `export { a }` included) or re-exports, star chains followed to any depth; with neither found,
   * a {@link LOST} hop on the way.
   */
  const wholeModule = (file: SourceFile, seen = new Set<string>()): 'the VTA layer' | 'a writer' | Lost | false => {
    if (seen.has(file.path)) return false
    seen.add(file.path)
    if (VTA_LAYER(file.path)) return 'the VTA layer'
    let lost = false
    const declared = strongest(entitiesOf(file).map((e) => () => writes(file, e.name)))
    if (declared === 'writes') return 'a writer'
    if (declared === LOST) lost = true
    for (const use of moduleUses(file)) {
      if (use.kind === 'computed' || (use.kind === 'named' && use.verb === 'imports')) continue
      const target = follow(file, use.spec)
      if (!target) continue
      const found =
        target === LOST
          ? LOST
          : use.kind === 'named'
            ? fromVtaLayer(target, use.name)
              ? 'the VTA layer'
              : writes(target, use.name)
            : wholeModule(target, seen)
      if (found === 'writes') return 'a writer'
      if (found === LOST) lost = true
      else if (found) return found
    }
    // What the walk does not name: an imported writer passed on by `export { a }`.
    const passedOn = strongest([...exportedNames(file, follow)].map((n) => () => writes(file, n)))
    if (passedOn === 'writes') return 'a writer'
    return lost || passedOn === LOST ? LOST : false
  }
  const problems: string[] = []
  for (const f of files.filter((g) => inCredentials(g.path))) {
    const named = blanked(f.path, f.text, false).match(ACL_TASK_NAMED)
    if (named) problems.push(`credential condition 1: ${f.path} names an acl/ task (${named[0]})`)
    for (const name of [...callsOf(f).methodCalls].filter((m) => methods.has(m)).sort())
      problems.push(`credential condition 1: ${f.path} calls ${name}(, which sends an acl/ write`)
    // Its own named imports by a relative path; one by a package specifier or an alias is read below, by its form.
    for (const [local, from] of valueImports(f, (g, spec) => resolveSpecifier(g, spec, byPath))) {
      // A relative path never resolves to LOST; the guard is for the type.
      if (from === LOST || inCredentials(from.file.path)) continue
      const reach = writes(from.file, from.name)
      if (reach)
        problems.push(`credential condition 1: ${f.path} imports ${local} from ${from.spec}, ${reaching(reach)}`)
    }
    for (const use of moduleUses(f)) {
      const problem = (what: string) => problems.push(`credential condition 1: ${f.path} ${what}`)
      if (use.kind === 'computed') {
        problem(`imports by a computed path (${use.local}), which the gate cannot follow to a file`)
        continue
      }
      const isRelative = use.spec.startsWith('.')
      const followed = isRelative ? undefined : bareSpecifier(f, use.spec, map, byPath)
      if (!isRelative && !followed) continue
      // The form, named after the specifier: `@bifold/core, a package specifier`.
      const via = followed ? `, ${followed.form}` : ''
      const target = isRelative ? resolveSpecifier(f, use.spec, byPath) : followed!.file
      if (!target) {
        // A relative path that lands on no file of the tree (`'../revoke.mjs'`) is not followed, so it fails.
        if (isRelative || followed?.cannotFollow)
          problem(`imports from ${use.spec}${via}, which the gate cannot follow to a file`)
        continue
      }
      if (inCredentials(target.path)) continue
      // A relative named or default import is the finding above.
      if (use.kind === 'named' && use.verb === 'imports' && isRelative) continue
      if (use.kind === 'named') {
        // A relative named import or re-export of the VTA layer is read as the one above is: by what it sends.
        const reach = writes(target, use.name)
        if (!isRelative && fromVtaLayer(target, use.name))
          problem(`${use.verb} ${use.local} from ${use.spec}${via}, which resolves to the VTA layer`)
        else if (reach) problem(`${use.verb} ${use.local} from ${use.spec}${via}, ${reaching(reach)}`)
        continue
      }
      const found = wholeModule(target)
      if (!found) continue
      const how =
        use.kind === 'namespace'
          ? `${use.verb} ${use.spec}${via}${via && ','} as a namespace (${use.local})`
          : use.verb === 're-exports'
            ? `re-exports all of ${use.spec}${via}`
            : `imports ${use.spec}${via}${via && ','} for its side effects`
      const what =
        found === 'the VTA layer'
          ? 'which reaches the VTA layer'
          : found === 'a writer'
            ? 'which holds an acl/ writer'
            : reaching(found)
      problem(`${how}, ${what}`)
    }
  }
  return problems
}

/**
 * The tree's {@link ModuleMap}: every workspace package under `packages/`, and the tsconfig of each source root's
 * project (`packages/core`, `app`), read with TypeScript's own reader (comments, `extends`, `baseUrl`, `paths`).
 */
export function moduleMapOfTree(repoRoot: string, roots: string[]): ModuleMap {
  const packagesDir = join(repoRoot, 'packages')
  const packages = readdirSync(packagesDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(packagesDir, e.name, 'package.json')))
    .map((e) => {
      const dir = join(packagesDir, e.name)
      const json = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
        name: string
        main?: string
        exports?: unknown
      }
      const exports: Record<string, string> = {}
      if (typeof json.exports === 'string') exports['.'] = json.exports
      else if (json.exports && typeof json.exports === 'object')
        for (const [key, value] of Object.entries(json.exports as Record<string, unknown>)) {
          // A conditional entry ({ types, import, default }): its first path is a file the import may land on.
          const target =
            typeof value === 'string'
              ? value
              : Object.values((value ?? {}) as Record<string, unknown>).find((v) => typeof v === 'string')
          if (typeof target === 'string') exports[key] = target
        }
      return { name: json.name, dir, main: json.main, exports }
    })
  const projects = roots
    .map((root) => dirname(root))
    .filter((dir) => existsSync(join(dir, 'tsconfig.json')))
    .map((dir) => {
      const path = join(dir, 'tsconfig.json')
      const { config } = ts.readConfigFile(path, ts.sys.readFile)
      const { options } = ts.parseJsonConfigFileContent(config, ts.sys, dir, undefined, path)
      const base = options.baseUrl ?? (options.pathsBasePath as string | undefined) ?? dir
      // tsc tries the pattern with the longest prefix first; `baseUrl` (the alias `*`) comes after every `paths` one.
      const aliases = Object.entries(options.paths ?? {})
        .sort(([a], [b]) => b.split('*')[0].length - a.split('*')[0].length)
        .map(([pattern, targets]) => ({ pattern, targets: targets.map((t) => resolve(base, t)) }))
      if (options.baseUrl) aliases.push({ pattern: '*', targets: [join(resolve(options.baseUrl), '*')] })
      return { dir, aliases }
    })
  return { roots, packages, projects }
}

/**
 * U23-0's credential keys (the 7.23 brief's list). A credential string is a `ConnectedAgents` string under one of
 * these keys, under any other key naming a credential, or whose text names one in its own language. Reading more
 * strings than the list errs strict.
 */
export const CREDENTIAL_KEYS = [
  'GiveToAnAgent',
  'GiveCredentialTitle',
  'GiveCredentialBody',
  'ShareTheseTitle',
  'ShareTheseBody',
  'SeesOnlyTheseFields',
  'Share',
  'NotNow',
  'CredentialValidUntil',
  'CredentialRevokedRemoved',
  'GivePickTitle',
  'KeepItIn',
  'CanUseOnlyMemories',
  'AgentHasNoMemory',
  'AddACredential',
  'PickCredentialFor',
  'NoCredentialsToGive',
  'WhatItsFor',
  'WhatItsForHint',
  'MemoryCredentials',
  'OtherThingsItRemembers',
  'NoCredentialsInMemory',
  'CredentialRevokedChat',
  'CredentialExpiredRemoved',
  'WholeCredentialShared',
  'CredentialChanged',
  'CredentialTooLarge',
  'CredentialNotPresentable',
  'CredentialCannotBeGivenYet',
] as const
const NAMES_A_CREDENTIAL = /credential|credencia|attestation/i

/**
 * The words §3.15 and §6 keep out of the copy: "encrypted", "private" and "no trace", in English and as French and
 * Portuguese say them, each read in all three files (a PROPOSED string may still be English). French "chiffre" (a
 * digit) is not "chiffré" (encrypted), and the number step says it, so only the second is read.
 */
const FORBIDDEN_WORDS: RegExp[] = [
  /\bencrypt/i,
  /\bprivate/i,
  /\bno trace\b/i,
  /chiffr(?:é|ement)/i,
  /(?<!\p{L})privée?s?(?!\p{L})/iu,
  /\b(?:sans|aucune) (?:laisser de )?traces?\b/i,
  /criptograf/i,
  /(?<!\p{L})privad[oa]s?(?!\p{L})/iu,
  /\b(?:sem|nenhum) (?:deixar )?rastros?\b/i,
]

const isCredentialString = (key: string, text: string) =>
  (CREDENTIAL_KEYS as readonly string[]).includes(key) || /credential/i.test(key) || NAMES_A_CREDENTIAL.test(text)

/**
 * The keys of the credential strings condition 2 reads in one locale file's parsed JSON (see {@link CREDENTIAL_KEYS}),
 * or `undefined` when the file was not read or holds no `ConnectedAgents` object. The tree test counts them, so a
 * condition that reads nothing does not pass.
 */
export function credentialStringsRead(json: unknown): string[] | undefined {
  const strings = (json as { ConnectedAgents?: unknown } | undefined)?.ConnectedAgents
  if (!strings || typeof strings !== 'object') return undefined
  return Object.entries(strings as Record<string, unknown>)
    .filter(([key, text]) => typeof text === 'string' && isCredentialString(key, text))
    .map(([key]) => key)
}

/**
 * Condition 2: no credential string in a locale file says a forbidden word. `locales` is each file's parsed JSON by
 * language; a file not read (`undefined`) or holding no `ConnectedAgents` object fails, so a moved file is not a pass.
 */
export function credentialCopyProblems(locales: Record<string, unknown>): string[] {
  const problems: string[] = []
  for (const [lang, json] of Object.entries(locales)) {
    const strings = (json as { ConnectedAgents?: unknown } | undefined)?.ConnectedAgents
    if (!strings || typeof strings !== 'object') {
      problems.push(`credential condition 2: ${lang} has no ConnectedAgents strings to read`)
      continue
    }
    for (const [key, text] of Object.entries(strings as Record<string, unknown>)) {
      if (typeof text !== 'string' || !isCredentialString(key, text)) continue
      const word = FORBIDDEN_WORDS.map((w) => text.match(w)).find((m) => m !== null)
      if (word) problems.push(`credential condition 2: ${lang} ConnectedAgents.${key} says "${word[0]}"`)
    }
  }
  return problems
}

const LOCALES = ['en', 'fr', 'pt-br'] as const
const localesOfTree = (): Record<string, unknown> =>
  Object.fromEntries(
    LOCALES.map((lang) => {
      const path = join(CORE_SRC, 'localization', lang, `${lang}.json`)
      return [lang, existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as unknown) : undefined]
    })
  )

describe("the release gate's credential conditions (7.23, K23-f)", () => {
  const treeFiles = () => [...sources(CORE_SRC), ...sources(APP_SRC)]
  const treeMap = () =>
    moduleMapOfTree(
      REPO_ROOT,
      [CORE_SRC, APP_SRC].filter((r) => existsSync(r))
    )

  describe('condition 1: no file under connected-agents/credentials/ sends an acl/ task', () => {
    it('the tree holds it, and the reading is not empty', () => {
      const files = treeFiles()
      // Controls: the module is read (give, the reconcile and the hooks are there), and the writers are found.
      const credentials = files.filter((f) => inCredentials(f.path)).map((f) => relative(CORE_SRC, f.path))
      expect(credentials).toEqual(
        expect.arrayContaining(
          ['give.ts', 'reconcile.ts', 'hooks.ts'].map((n) => join('modules', 'connected-agents', 'credentials', n))
        )
      )
      const methods = aclWriterMethods(files)
      for (const name of ['revokeSubject', 'narrowOrWidenCapabilities', 'grantApplication', 'grantAdmin'])
        expect([name, methods.has(name)]).toEqual([name, true])
      // A read is not a write: the give reads the entry before and after, through entryRead's reader.
      expect(methods.has('findAgentEntries')).toBe(false)
      expect(credentialAclSends(files, treeMap())).toEqual([])
    })

    it("the tree's module map is read: @bifold/core, and core's baseUrl; control: core's Babel config has no alias", () => {
      const map = treeMap()
      const core = map.packages.find((p) => p.name === '@bifold/core')
      expect(core && [resolve(core.dir), core.exports['.']]).toEqual([resolve(CORE_SRC, '..'), './src/index.ts'])
      const project = map.projects.find((p) => resolve(p.dir) === resolve(CORE_SRC, '..'))
      expect(project?.aliases.at(-1)).toEqual({ pattern: '*', targets: [join(resolve(CORE_SRC), '*')] })
      // A Babel alias is one the gate does not read: one appearing in core is the moment to teach it that form.
      const babel = join(CORE_SRC, '..', 'babel.config.js')
      // Comments blanked, strings kept: the plugin is named by a string, and a key may be quoted.
      const aliasing = /module-resolver|\balias\b/
      expect(blanked(babel, readFileSync(babel, 'utf8'), false)).not.toMatch(aliasing)
      // Controls: the plugin by name, a quoted key and a bare one are each seen; one named only in a comment is not.
      for (const [text, seen] of [
        ["plugins.push(['module-resolver', { root: ['./src'] }])", true],
        ["const options = { 'alias': { x: './src/x' } }", true],
        ["const options = { alias: { x: './src/x' } }", true],
        ['// No module-resolver here.', false],
      ] as const)
        expect([text, aliasing.test(blanked(babel, text, false))]).toEqual([text, seen])
    })

    it('the real give.ts with a namespace, package or alias import of the VTA layer fails, naming the form', () => {
      const files = treeFiles()
      const map = treeMap()
      const real = files.find((f) => f.path.endsWith(join('connected-agents', 'credentials', 'give.ts')))!
      const swap = (line: string) => files.map((f) => (f === real ? { ...real, text: `${line}\n${real.text}` } : f))
      for (const [line, problem] of [
        [
          "import * as ports from '../services'",
          'imports ../services as a namespace (ports), which reaches the VTA layer',
        ],
        [
          "import { vtaPorts } from 'modules/connected-agents/services'",
          'imports vtaPorts from modules/connected-agents/services, a path alias, which resolves to the VTA layer',
        ],
        // index.ts re-exports ownerChecks from trust-tasks/module/ownerConfirm.
        [
          "import { ownerChecks } from '@bifold/core'",
          'imports ownerChecks from @bifold/core, a package specifier, which resolves to the VTA layer',
        ],
      ] as const)
        expect([line, credentialAclSends(swap(line), map)]).toEqual([
          line,
          [`credential condition 1: ${real.path} ${problem}`],
        ])
      // Controls: a type-only namespace import of the ports passes, and so does the tree unchanged.
      expect(credentialAclSends(swap("import type * as Ports from '../services'"), map)).toEqual([])
      expect(credentialAclSends(files, map)).toEqual([])
    })

    it('the real tree with a writer called or imported in give.ts fails, naming it; control: unchanged, it passes', () => {
      const files = treeFiles()
      const real = files.find((f) => f.path.endsWith(join('connected-agents', 'credentials', 'give.ts')))
      expect(real).toBeDefined()
      const swap = (text: string) => files.map((f) => (f === real ? { ...real!, text } : f))
      expect(credentialAclSends(swap(`${real!.text}\nexport const drop = (v: V) => v.revokeSubject(did)\n`))).toEqual([
        `credential condition 1: ${real!.path} calls revokeSubject(, which sends an acl/ write`,
      ])
      // Read through revoke.ts's own code: revokeAgentConnection reaches the VTA's revoke.
      expect(credentialAclSends(swap(`import { revokeAgentConnection } from '../revoke'\n${real!.text}`))).toEqual([
        `credential condition 1: ${real!.path} imports revokeAgentConnection from ../revoke, which can send an acl/ write`,
      ])
      // A barrel inside the module, relaying the writer to give.ts: the relay is read and named.
      const relay = {
        path: join(dirname(real!.path), 'relay.ts'),
        text: "export { revokeAgentConnection } from '../revoke'\n",
      }
      const relayed = swap(`import { revokeAgentConnection } from './relay'\n${real!.text}`)
      expect(credentialAclSends([...relayed, relay])).toEqual([
        `credential condition 1: ${relay.path} re-exports revokeAgentConnection from ../revoke, which can send an acl/ write`,
      ])
      // Keyring's note on #1228: a run-time import written with .js is read as the .ts it names.
      expect(
        credentialAclSends(swap(`${real!.text}\nexport const drop = async () => (await import('../revoke.js')).x\n`))
      ).toEqual([
        `credential condition 1: ${real!.path} imports ../revoke.js as a namespace (import()), which holds an acl/ writer`,
      ])
      expect(credentialAclSends(files)).toEqual([])
    })

    const root = join('/r', 'packages', 'core', 'src', 'modules')
    const client: SourceFile = {
      path: join(root, 'trust-tasks', 'module', 'VtaClient.ts'),
      text: [
        'export class VtaClient {',
        '  async narrowOrWidenCapabilities(change: Change) {',
        '    return this.accessWrites(change)',
        '  }',
        '  private async accessWrites(change: Change) {',
        '    return this.task(VTA_TASK.aclUpdate03, change)',
        '  }',
        '  async findAgentEntries(query: Query) {',
        "    return this.versions.ask('aclList', VTA_TASK_VERSIONS.aclList, (type) => this.task(type, query))",
        '  }',
        '}',
      ].join('\n'),
    }
    const ports: SourceFile = {
      path: join(root, 'connected-agents', 'services.ts'),
      text: 'export const access = {\n  widen: (c: Change) => on((v) => v.narrowOrWidenCapabilities(c)),\n}',
    }
    const actions: SourceFile = {
      path: join(root, 'connected-agents', 'actions.ts'),
      text: [
        'export async function removeMemory(p: Ports, change: Change) {',
        '  await p.access.narrowOrWidenCapabilities(change)',
        '}',
        'export const helpers = { drop: (p: Ports) => removeMemory(p, change) }',
        'export function countMemories(p: Ports) { return p.records.length }',
      ].join('\n'),
    }
    const barrel: SourceFile = {
      path: join(root, 'connected-agents', 'index.ts'),
      text: "export { removeMemory as dropMemory } from './actions'\nexport * from './entryRead'",
    }
    const entryRead: SourceFile = {
      path: join(root, 'connected-agents', 'entryRead.ts'),
      text: 'export async function readAgentEntry(access: Access, record: R) {\n  return access.findAgentEntries({ deviceId: record.deviceId })\n}',
    }
    const give: SourceFile = {
      path: join(root, 'connected-agents', 'credentials', 'give.ts'),
      text: [
        "import { readAgentEntry } from '../entryRead'",
        "import { countMemories } from '../actions'",
        "import type { removeMemory } from '../actions'",
        '// Nothing here sends an acl/ task: no acl/update, no VTA_TASK.aclUpdate03.',
        'export async function giveCredential(p: Ports) {',
        '  const before = await readAgentEntry(p.access, record)',
        '  await p.memory.put(item)',
        '}',
      ].join('\n'),
    }
    const tree = (...extra: SourceFile[]) => [client, ports, actions, barrel, entryRead, give, ...extra]
    const swapGive = (text: string) => tree().map((f) => (f === give ? { ...give, text } : f))

    it('control: the fixture tree passes, reading the entry and a comment naming acl/update included', () => {
      expect(credentialAclSends(tree())).toEqual([])
      // Within the client's file, a method calling a method that names the write is a writer; the read is not.
      expect([...aclWriterMethods(tree())].sort()).toEqual(['accessWrites', 'narrowOrWidenCapabilities', 'widen'])
    })

    it('a file under credentials/ naming an acl/ task by URI, path or client name is caught', () => {
      for (const [text, match] of [
        ["await vta.task('https://trusttasks.org/spec/acl/update/0.3', change)", 'acl/update'],
        ['await vta.task(`acl/${verb}`, change)', 'acl/${verb}'],
        ['await vta.task(VTA_TASK.aclGrant03, grant)', 'aclGrant03'],
        ["await versions.ask('aclRevoke', ladder, send)", 'aclRevoke'],
        // A read named directly counts too: the module reads the entry only through entryRead's reader.
        ['await vta.task(VTA_TASK.aclList04, query)', 'aclList04'],
      ] as const) {
        expect([text, credentialAclSends(swapGive(text))]).toEqual([
          text,
          [`credential condition 1: ${give.path} names an acl/ task (${match})`],
        ])
      }
    })

    it('a file under credentials/ calling a writer method, on the client or a port, is caught and names it', () => {
      expect(credentialAclSends(swapGive('await p.access.narrowOrWidenCapabilities(change)'))).toEqual([
        `credential condition 1: ${give.path} calls narrowOrWidenCapabilities(, which sends an acl/ write`,
      ])
      // A port wrapping the client's writer under a name of its own is a writer by that name.
      expect(credentialAclSends(swapGive('await access.widen(change)'))).toEqual([
        `credential condition 1: ${give.path} calls widen(, which sends an acl/ write`,
      ])
    })

    it('importing a helper that can send one is caught: directly, renamed, inside an object, or re-exported', () => {
      for (const [text, local, spec] of [
        ["import { removeMemory } from '../actions'", 'removeMemory', '../actions'],
        ["import { removeMemory as rm } from '../actions'", 'rm', '../actions'],
        ["import { helpers } from '../actions'", 'helpers', '../actions'],
        ["import { dropMemory } from '..'", 'dropMemory', '..'],
      ] as const) {
        expect([text, credentialAclSends(swapGive(text))]).toEqual([
          text,
          [`credential condition 1: ${give.path} imports ${local} from ${spec}, which can send an acl/ write`],
        ])
      }
    })

    const inModule = (name: string, text: string): SourceFile => ({
      path: join(root, 'connected-agents', 'credentials', name),
      text,
    })
    const outside = (name: string, text: string): SourceFile => ({ path: join(root, 'connected-agents', name), text })

    it('a barrel inside credentials/ relaying a writer is caught and named; control: one relaying a read passes', () => {
      const viaRelay = (relayText: string) => [
        ...swapGive("import { removeMemory } from './relay'\nawait removeMemory(p, change)"),
        inModule('relay.ts', relayText),
      ]
      const relayPath = join(root, 'connected-agents', 'credentials', 'relay.ts')
      for (const [text, problem] of [
        [
          "export { removeMemory } from '../actions'",
          're-exports removeMemory from ../actions, which can send an acl/ write',
        ],
        [
          "export { removeMemory as rm } from '../actions'",
          're-exports rm from ../actions, which can send an acl/ write',
        ],
        ["export * from '../actions'", 're-exports all of ../actions, which holds an acl/ writer'],
        [
          "export * as acts from '../actions'",
          're-exports ../actions as a namespace (acts), which holds an acl/ writer',
        ],
        ["export * from '..'", 're-exports all of .., which holds an acl/ writer'],
      ] as const)
        expect([text, credentialAclSends(viaRelay(text))]).toEqual([
          text,
          [`credential condition 1: ${relayPath} ${problem}`],
        ])
      for (const text of [
        "export { countMemories, readAgentEntry } from '..'",
        "export { countMemories } from '../actions'",
        "export * from '../entryRead'",
        "export type { removeMemory } from '../actions'",
        "export { type removeMemory } from '../actions'",
      ])
        expect([text, credentialAclSends(viaRelay(text))]).toEqual([text, []])
    })

    it('a star re-export chain of any depth is followed; control: a chain ending in a read passes', () => {
      const chain = [outside('mutA.ts', "export * from './mutB'"), outside('mutB.ts', "export * from './actions'")]
      expect(credentialAclSends([...swapGive("import { removeMemory } from '../mutA'"), ...chain])).toEqual([
        `credential condition 1: ${give.path} imports removeMemory from ../mutA, which can send an acl/ write`,
      ])
      const toRead = [outside('mutA.ts', "export * from './mutB'"), outside('mutB.ts', "export * from './entryRead'")]
      expect(credentialAclSends([...swapGive("import { readAgentEntry } from '../mutA'"), ...toRead])).toEqual([])
      // A cycle of stars ends, and names nothing that is not there.
      const cycle = [outside('mutA.ts', "export * from './mutB'"), outside('mutB.ts', "export * from './mutA'")]
      expect(credentialAclSends([...swapGive("import { removeMemory } from '../mutA'"), ...cycle])).toEqual([])
    })

    it('an import at run time of a module that exports a writer is caught; a computed path fails closed', () => {
      // A module that passes on a writer it imports (`export { a }`) exports one too.
      const passOn = outside('passOn.ts', "import { removeMemory } from './actions'\nexport { removeMemory }")
      for (const [text, problem] of [
        [
          "const { removeMemory } = await import('../actions')",
          'imports ../actions as a namespace (import()), which holds an acl/ writer',
        ],
        [
          "(await import('../actions')).removeMemory(p, change)",
          'imports ../actions as a namespace (import()), which holds an acl/ writer',
        ],
        [
          "const a = require('../actions')",
          'imports ../actions as a namespace (require()), which holds an acl/ writer',
        ],
        ["import a = require('../actions')", 'imports ../actions as a namespace (a), which holds an acl/ writer'],
        [
          'const m = await import(`../actions`)',
          'imports ../actions as a namespace (import()), which holds an acl/ writer',
        ],
        ["const m = await import('..')", 'imports .. as a namespace (import()), which holds an acl/ writer'],
        [
          "const m = await import('../passOn')",
          'imports ../passOn as a namespace (import()), which holds an acl/ writer',
        ],
        // Computed paths: there is nothing to follow, so they fail closed.
        [
          'const m = await import(where)',
          'imports by a computed path (import()), which the gate cannot follow to a file',
        ],
        [
          'const m = require(`../${name}`)',
          'imports by a computed path (require()), which the gate cannot follow to a file',
        ],
        [
          'const later = (name: string) => import(name)',
          'imports by a computed path (import()), which the gate cannot follow to a file',
        ],
      ] as const)
        expect([text, credentialAclSends([...swapGive(text), passOn])]).toEqual([
          text,
          [`credential condition 1: ${give.path} ${problem}`],
        ])
      // Controls: a module holding only reads, one inside credentials/ (read itself), and a package.
      const envelope = inModule('envelope.ts', 'export const seal = (x: string) => x')
      for (const text of [
        "const { readAgentEntry } = await import('../entryRead')",
        "const m = await import('./envelope')",
        "const r = require('react')",
      ])
        expect([text, credentialAclSends([...swapGive(text), envelope])]).toEqual([text, []])
    })

    it('a path written with .js is read as the .ts it names; a relative path that lands on no file fails closed', () => {
      for (const [text, problem] of [
        [
          "(await import('../actions.js')).removeMemory(p, change)",
          'imports ../actions.js as a namespace (import()), which holds an acl/ writer',
        ],
        [
          "import { removeMemory } from '../actions.js'",
          'imports removeMemory from ../actions.js, which can send an acl/ write',
        ],
        ["export * from '../actions.js'", 're-exports all of ../actions.js, which holds an acl/ writer'],
        // Nothing to read at the path: not a pass.
        ["const m = await import('../revoke.js')", 'imports from ../revoke.js, which the gate cannot follow to a file'],
        ["import { removeMemory } from '../gone'", 'imports from ../gone, which the gate cannot follow to a file'],
        ["import '../gone.mjs'", 'imports from ../gone.mjs, which the gate cannot follow to a file'],
      ] as const)
        expect([text, credentialAclSends(swapGive(text))]).toEqual([
          text,
          [`credential condition 1: ${give.path} ${problem}`],
        ])
      // Controls: a read-only module by its .js name, and a type-only import of a path that is not there.
      for (const text of [
        "const { readAgentEntry } = await import('../entryRead.js')",
        "import { readAgentEntry } from '../entryRead.js'",
        "import type { Gone } from '../gone'",
      ])
        expect([text, credentialAclSends(swapGive(text))]).toEqual([text, []])
    })

    it('an import for its side effects runs the whole module, so one holding a writer is caught', () => {
      expect(credentialAclSends(swapGive("import '../actions'"))).toEqual([
        `credential condition 1: ${give.path} imports ../actions for its side effects, which holds an acl/ writer`,
      ])
      // Controls: a read-only module, and a package.
      for (const text of ["import '../entryRead'", "import 'react-native-get-random-values'"])
        expect([text, credentialAclSends(swapGive(text))]).toEqual([text, []])
    })

    it('controls: a read through a re-export, a type-only import, a comment, a string or a signature does not count', () => {
      for (const text of [
        "import { readAgentEntry } from '..'",
        "import type { removeMemory } from '../actions'",
        "import { type removeMemory } from '../actions'",
        '// p.access.narrowOrWidenCapabilities(change)',
        "const hint = 'narrowOrWidenCapabilities(change)'",
        'type T = { narrowOrWidenCapabilities(c: Change): Promise<void> }',
      ])
        expect([text, credentialAclSends(swapGive(text))]).toEqual([text, []])
    })

    it('controls: a file outside credentials/, and a test under it, are not this condition', () => {
      const elsewhere = { ...give, path: join(root, 'connected-agents', 'keep.ts'), text: 'access.widen(change)' }
      expect(credentialAclSends(tree(elsewhere))).toEqual([])
      // A test under credentials/ is not read: its fakes may name acl tasks.
      const inTest = { ...give, path: join(root, 'connected-agents', 'credentials', '__tests__', 'give.test.ts') }
      expect(credentialAclSends(tree({ ...inTest, text: 'VTA_TASK.aclGrant03' }))).toEqual([])
    })

    // K23-f-R (backlog 6 part 4): the import forms K23-f listed as unseen, a namespace, a package specifier and a path
    // alias, now fail when they reach the VTA layer or a writer, each naming the file and the form.
    const coreDir = join('/r', 'packages', 'core')
    const index: SourceFile = {
      path: join(coreDir, 'src', 'index.ts'),
      text: [
        "export { VtaClient } from './modules/trust-tasks/module/VtaClient'",
        "export { readAgentEntry } from './modules/connected-agents/entryRead'",
        "export { dropMemory } from './modules/connected-agents'",
      ].join('\n'),
    }
    const map: ModuleMap = {
      roots: [join(coreDir, 'src')],
      packages: [
        { name: '@bifold/core', dir: coreDir, main: 'src/index.ts', exports: { '.': './src/index.ts' } },
        // A workspace package the gate does not read: its specifiers are not ours to follow.
        { name: '@bifold/oca', dir: join('/r', 'packages', 'oca'), main: 'src/index.ts', exports: {} },
      ],
      projects: [
        {
          dir: coreDir,
          aliases: [
            { pattern: '@vta/*', targets: [join(root, 'trust-tasks', 'module', '*')] },
            { pattern: '*', targets: [join(coreDir, 'src', '*')] },
          ],
        },
      ],
    }
    const withIndex = (text: string) => [...swapGive(text), index]
    const failsAs = (cases: (readonly [string, string])[]) => {
      for (const [text, problem] of cases)
        expect([text, credentialAclSends(withIndex(text), map)]).toEqual([
          text,
          [`credential condition 1: ${give.path} ${problem}`],
        ])
    }

    it('a namespace of the VTA layer, or of a module holding a writer, is caught in each form, naming it', () => {
      failsAs([
        [
          "import * as vta from '../../trust-tasks/module/VtaClient'",
          'imports ../../trust-tasks/module/VtaClient as a namespace (vta), which reaches the VTA layer',
        ],
        [
          "import * as ports from '../services'",
          'imports ../services as a namespace (ports), which reaches the VTA layer',
        ],
        [
          "export * as ports from '../services'",
          're-exports ../services as a namespace (ports), which reaches the VTA layer',
        ],
        [
          "import ports = require('../services')",
          'imports ../services as a namespace (ports), which reaches the VTA layer',
        ],
        [
          "const ports = await import('../services')",
          'imports ../services as a namespace (import()), which reaches the VTA layer',
        ],
        [
          "const ports = require('../services')",
          'imports ../services as a namespace (require()), which reaches the VTA layer',
        ],
        // Not the VTA layer itself, but a module that holds a writer, or re-exports one (the barrel).
        [
          "import * as actions from '../actions'",
          'imports ../actions as a namespace (actions), which holds an acl/ writer',
        ],
        ["import * as agents from '..'", 'imports .. as a namespace (agents), which holds an acl/ writer'],
        ["export * from '../actions'", 're-exports all of ../actions, which holds an acl/ writer'],
        [
          "export { removeMemory } from '../actions'",
          're-exports removeMemory from ../actions, which can send an acl/ write',
        ],
      ])
    })

    it('a package specifier or a path alias that resolves to the VTA layer, or to a writer, is caught, naming the form', () => {
      failsAs([
        [
          "import { VtaClient } from '@bifold/core'",
          'imports VtaClient from @bifold/core, a package specifier, which resolves to the VTA layer',
        ],
        [
          "import { access } from '@bifold/core/src/modules/connected-agents/services'",
          'imports access from @bifold/core/src/modules/connected-agents/services, a package specifier, which resolves to the VTA layer',
        ],
        [
          "import { dropMemory } from '@bifold/core'",
          'imports dropMemory from @bifold/core, a package specifier, which can send an acl/ write',
        ],
        [
          "import * as core from '@bifold/core'",
          'imports @bifold/core, a package specifier, as a namespace (core), which reaches the VTA layer',
        ],
        [
          "import { access } from 'modules/connected-agents/services'",
          'imports access from modules/connected-agents/services, a path alias, which resolves to the VTA layer',
        ],
        [
          "import { VtaClient } from '@vta/VtaClient'",
          'imports VtaClient from @vta/VtaClient, a path alias, which resolves to the VTA layer',
        ],
        [
          "import { removeMemory } from 'modules/connected-agents/actions'",
          'imports removeMemory from modules/connected-agents/actions, a path alias, which can send an acl/ write',
        ],
        // One of ours that lands on no file the gate reads fails rather than passing.
        [
          "import { access } from '@bifold/core/lib/modules/connected-agents/services'",
          'imports from @bifold/core/lib/modules/connected-agents/services, a package specifier, which the gate cannot follow to a file',
        ],
        [
          "import { VtaClient } from '@vta/Gone'",
          'imports from @vta/Gone, a path alias, which the gate cannot follow to a file',
        ],
      ])
    })

    // Review of #1243: a module outside credentials/ that gets a writer by a package specifier or an alias is read
    // through, however give.ts reaches it; one of ours past it that lands on no file fails rather than passing.
    it('past a module outside credentials/, a hop by a package specifier or an alias is followed; a lost one fails', () => {
      const lostHop = 'which goes on through one of ours the gate cannot follow to a file'
      const modules = [
        outside('viaAlias.ts', "export { removeMemory } from 'modules/connected-agents/actions'"),
        outside('viaPkg.ts', "export { dropMemory } from '@bifold/core'"),
        outside('viaStar.ts', "export * from 'modules/connected-agents/actions'"),
        outside(
          'wrap.ts',
          "import { removeMemory } from 'modules/connected-agents/actions'\nexport const go = (p: Ports) => removeMemory(p, change)"
        ),
        outside(
          'wrapPkg.ts',
          "import { dropMemory } from '@bifold/core'\nexport const go = (p: Ports) => dropMemory(p, change)"
        ),
        outside('wrapLost.ts', "import { access } from '@bifold/core/lib/gone'\nexport const go = () => access()"),
        outside('starLost.ts', "export * from '@bifold/core/lib/gone'"),
        // Controls: a wrapper of a read by an alias, and of a third-party package or a package the gate does not read.
        outside(
          'wrapRead.ts',
          "import { readAgentEntry } from 'modules/connected-agents/entryRead'\nexport const go = () => readAgentEntry(a, r)"
        ),
        outside(
          'wrapThird.ts',
          "import { sha256 } from '@noble/hashes/sha2.js'\nimport { legacy } from '@bifold/oca/build/legacy'\nexport const go = () => sha256(legacy())"
        ),
      ]
      const check = (text: string) => credentialAclSends([...withIndex(text), ...modules], map)
      for (const [text, problem] of [
        [
          "import { removeMemory } from '../viaAlias'",
          'imports removeMemory from ../viaAlias, which can send an acl/ write',
        ],
        ["import { dropMemory } from '../viaPkg'", 'imports dropMemory from ../viaPkg, which can send an acl/ write'],
        [
          "import { removeMemory } from '../viaStar'",
          'imports removeMemory from ../viaStar, which can send an acl/ write',
        ],
        ["import { go } from '../wrap'", 'imports go from ../wrap, which can send an acl/ write'],
        ["import { go } from '../wrapPkg'", 'imports go from ../wrapPkg, which can send an acl/ write'],
        ["import * as w from '../wrap'", 'imports ../wrap as a namespace (w), which holds an acl/ writer'],
        [
          "import { go } from 'modules/connected-agents/wrap'",
          'imports go from modules/connected-agents/wrap, a path alias, which can send an acl/ write',
        ],
        [
          "import { removeMemory } from 'modules/connected-agents/viaAlias'",
          'imports removeMemory from modules/connected-agents/viaAlias, a path alias, which can send an acl/ write',
        ],
        // One of ours on no file, met past the first module: not a pass.
        ["import { go } from '../wrapLost'", `imports go from ../wrapLost, ${lostHop}`],
        ["import { anything } from '../starLost'", `imports anything from ../starLost, ${lostHop}`],
        ["import * as s from '../starLost'", `imports ../starLost as a namespace (s), ${lostHop}`],
      ] as const)
        expect([text, check(text)]).toEqual([text, [`credential condition 1: ${give.path} ${problem}`]])
      for (const text of [
        '',
        "import { go } from '../wrapRead'",
        "import * as r from '../wrapRead'",
        "import { go } from '../wrapThird'",
        "import { readAgentEntry } from '../viaAlias'",
      ])
        expect([text, check(text)]).toEqual([text, []])
    })

    it('controls: a type-only namespace or import, a harmless namespace or package import, and a third-party package pass', () => {
      expect(credentialAclSends(withIndex(''), map)).toEqual([])
      for (const text of [
        "import type * as Ports from '../services'",
        "export type * as Ports from '../services'",
        "export type { access } from '../services'",
        "import type { VtaClient } from '@bifold/core'",
        "import { type VtaClient } from '@bifold/core'",
        "import * as read from '../entryRead'",
        "import { readAgentEntry } from '@bifold/core'",
        "import { readAgentEntry } from 'modules/connected-agents/entryRead'",
        "import { sha256 } from '@noble/hashes/sha2.js'",
        "import React from 'react'",
        "import { legacy } from '@bifold/oca/build/legacy'",
        "// import * as ports from '../services'",
        'const hint = "require(\'../services\')"',
      ])
        expect([text, credentialAclSends(withIndex(text), map)]).toEqual([text, []])
    })

    it('controls: a test under credentials/ using the new forms is not read', () => {
      const inTest: SourceFile = {
        path: join(root, 'connected-agents', 'credentials', '__tests__', 'give.test.ts'),
        text: "import * as ports from '../../services'\nimport { VtaClient } from '@bifold/core'",
      }
      expect(credentialAclSends([...tree(inTest), index], map)).toEqual([])
    })
  })

  describe('condition 2: no credential string says "encrypted", "private" or "no trace"', () => {
    it('the three locale files hold it', () => {
      const locales = localesOfTree()
      expect(Object.keys(locales)).toEqual(['en', 'fr', 'pt-br'])
      // Control: each file is read and has the namespace (a missing one is a problem, not a pass).
      for (const lang of LOCALES)
        expect([
          lang,
          Object.keys((locales[lang] as { ConnectedAgents?: object }).ConnectedAgents ?? {}).length > 0,
        ]).toEqual([lang, true])
      // Control: the condition reads credential strings in each file (3 today: VerifiedFromDelegation,
      // ExtendNoCredential, KeepNoCredential), so strings moved or renamed away do not leave it reading none.
      const read = Object.fromEntries(LOCALES.map((lang) => [lang, credentialStringsRead(locales[lang]) ?? []]))
      for (const lang of LOCALES) expect([lang, read[lang].length > 0]).toEqual([lang, true])
      // Once U23-0's keys land (any one of them in any file), every one of them is read in all three files.
      if (LOCALES.some((lang) => read[lang].some((k) => (CREDENTIAL_KEYS as readonly string[]).includes(k))))
        for (const lang of LOCALES)
          expect([lang, CREDENTIAL_KEYS.filter((k) => !read[lang].includes(k))]).toEqual([lang, []])
      expect(credentialCopyProblems(locales)).toEqual([])
    })

    it('control: the strings read are counted by file, and none are read in a file without them', () => {
      expect(credentialStringsRead(clean().en)).toEqual(['GiveCredentialBody'])
      expect(credentialStringsRead({ ConnectedAgents: { Other: 'Hello' } })).toEqual([])
      expect(credentialStringsRead({ Global: {} })).toBeUndefined()
      expect(credentialStringsRead(undefined)).toBeUndefined()
    })

    const clean = () => ({
      en: { ConnectedAgents: { GiveCredentialBody: 'Your agent sees only the fields you pick.', Other: 'Hello' } },
      fr: { ConnectedAgents: { GiveCredentialBody: 'Votre agent ne voit que les champs choisis.', Other: 'Bonjour' } },
      'pt-br': { ConnectedAgents: { GiveCredentialBody: 'Seu agente vê só os campos escolhidos.', Other: 'Olá' } },
    })
    const withString = (lang: 'en' | 'fr' | 'pt-br', key: string, text: string) => {
      const l = clean()
      ;(l[lang].ConnectedAgents as Record<string, string>)[key] = text
      return l
    }

    it('control: clean credential strings pass, and "chiffre" (a digit) is not "chiffré"', () => {
      expect(credentialCopyProblems(clean())).toEqual([])
      expect(credentialCopyProblems(withString('fr', 'NumberDigitFilled', 'Chiffre 1 sur 4'))).toEqual([])
    })

    it('a fixture credential string with each word is caught, in each language, naming the file and the key', () => {
      for (const [lang, key, text, word] of [
        ['en', 'GiveCredentialBody', 'Your credential is encrypted end to end.', 'encrypt'],
        ['en', 'WholeCredentialShared', 'Kept private to your agent.', 'private'],
        ['en', 'CredentialRevokedRemoved', 'Removed with no trace.', 'no trace'],
        ['fr', 'GiveCredentialBody', 'Votre attestation est chiffrée.', 'chiffré'],
        ['fr', 'ShareTheseBody', 'Ces champs restent privés.', 'privés'],
        ['fr', 'CredentialRevokedRemoved', 'Supprimée sans laisser de trace.', 'sans laisser de trace'],
        ['pt-br', 'GiveCredentialBody', 'Sua credencial é criptografada.', 'criptograf'],
        ['pt-br', 'ShareTheseBody', 'Estes campos ficam privados.', 'privados'],
        ['pt-br', 'CredentialRevokedRemoved', 'Removida sem deixar rastro.', 'sem deixar rastro'],
        // A PROPOSED string still in English is read in its file too.
        ['pt-br', 'CredentialChanged', 'Changed (private)', 'private'],
      ] as const) {
        expect([lang, key, credentialCopyProblems(withString(lang, key, text))]).toEqual([
          lang,
          key,
          [`credential condition 2: ${lang} ConnectedAgents.${key} says "${word}"`],
        ])
      }
    })

    it('a string is a credential string by U23-0 key, by a key naming a credential, or by naming one itself', () => {
      // U23-0's `Share` names no credential, but is on the list.
      expect(credentialCopyProblems(withString('en', 'Share', 'Share privately'))).toHaveLength(1)
      expect(credentialCopyProblems(withString('en', 'KeepNoCredential', 'No trace left'))).toHaveLength(1)
      expect(credentialCopyProblems(withString('fr', 'Something', 'Une attestation privée'))).toHaveLength(1)
      // Control: a string that is none of these is not this condition's (components.test.tsx holds the English ones).
      expect(credentialCopyProblems(withString('en', 'Something', 'A private room'))).toEqual([])
    })

    it('a locale file not read, or without the namespace, fails rather than passing', () => {
      expect(credentialCopyProblems({ ...clean(), fr: undefined })).toEqual([
        'credential condition 2: fr has no ConnectedAgents strings to read',
      ])
      expect(credentialCopyProblems({ ...clean(), 'pt-br': { Global: {} } })).toEqual([
        'credential condition 2: pt-br has no ConnectedAgents strings to read',
      ])
    })
  })
})
