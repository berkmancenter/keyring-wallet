// yarn-install.sh tries a failed install again, and the workflows that use it restore the one dependency cache.
//
// Two halves. The script, run with a `yarn` and a `sleep` of the test's own on PATH, so nothing is installed and
// nothing waits. And the workflows: every step that saves or restores the framework's dependency cache must name the
// same paths and the same key, or a restore silently matches nothing and the job is back to downloading on every
// run; and that key must hash everything an install script reads, or a restored entry stands in for a tree it is not.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '..', '..')
const SCRIPT = path.join(here, 'yarn-install.sh')

/**
 * Run the script with a fake `yarn` that fails its first `failures` calls (printing `says` each time it fails) and a
 * fake `sleep` that only writes down what it was asked. Returns the result, yarn's calls and the waits asked for.
 */
function run({ failures = 0, says = 'YN0009: a package could not be built', exitWith = 1, env = {} } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'yarn-install-'))
  const bin = path.join(dir, 'bin')
  spawnSync('mkdir', ['-p', bin])
  const calls = path.join(dir, 'calls')
  const sleeps = path.join(dir, 'sleeps')
  writeFileSync(
    path.join(bin, 'yarn'),
    `#!/usr/bin/env bash
echo "$*" >> "${calls}"
n=$(wc -l < "${calls}" | tr -d ' ')
if [ "$n" -le ${failures} ]; then echo "${says}" >&2; exit ${exitWith}; fi
echo "Done in 1s"
`
  )
  writeFileSync(path.join(bin, 'sleep'), `#!/usr/bin/env bash\necho "$1" >> "${sleeps}"\n`)
  chmodSync(path.join(bin, 'yarn'), 0o755)
  chmodSync(path.join(bin, 'sleep'), 0o755)
  const result = spawnSync('bash', [SCRIPT], { cwd: dir, encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}`, ...env } })
  const lines = (file) => (existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n').filter(Boolean) : [])
  return { status: result.status, out: `${result.stdout}${result.stderr}`, calls: lines(calls), sleeps: lines(sleeps) }
}

test('an install that works is run once, as `yarn install --immutable`, and says nothing more', () => {
  const r = run()
  assert.equal(r.status, 0)
  assert.deepEqual(r.calls, ['install --immutable'])
  assert.deepEqual(r.sleeps, [])
  assert.match(r.out, /Done in 1s/)
  assert.doesNotMatch(r.out, /::(warning|notice|error)::/)
})

test('an install that fails twice and then works: three tries, a wait of 20 s then 60 s, and the run passes', () => {
  const r = run({ failures: 2 })
  assert.equal(r.status, 0)
  assert.deepEqual(r.calls, ['install --immutable', 'install --immutable', 'install --immutable'])
  assert.deepEqual(r.sleeps, ['20', '60'])
  assert.match(r.out, /::warning::yarn install failed \(exit 1\) on try 1 of 3; trying again in 20s/)
  assert.match(r.out, /::warning::yarn install failed \(exit 1\) on try 2 of 3; trying again in 60s/)
  assert.match(r.out, /::notice::yarn install succeeded on try 3 of 3/)
  // What yarn printed is passed through, so the reason for each failed try is in the log.
  assert.match(r.out, /YN0009: a package could not be built/)
})

test("an install that fails every time fails the step, with yarn's own exit status, after three tries and no more", () => {
  const r = run({ failures: 99, exitWith: 7 })
  assert.equal(r.status, 7)
  assert.equal(r.calls.length, 3)
  assert.deepEqual(r.sleeps, ['20', '60'])
  assert.match(r.out, /::error::yarn install failed on every one of 3 tries \(last exit 7\)/)
})

test('a lockfile that would change is not tried again', () => {
  const r = run({ failures: 99, says: 'YN0028: The lockfile would have been modified by this install, which is explicitly forbidden.' })
  assert.equal(r.status, 1)
  assert.equal(r.calls.length, 1)
  assert.deepEqual(r.sleeps, [])
  assert.match(r.out, /::error::.*YN0028.*Not tried again/)
})

test('the number of tries and the wait are settable, and a bad setting is refused before anything runs', () => {
  const once = run({ failures: 99, env: { YARN_INSTALL_TRIES: '1' } })
  assert.equal(once.status, 1)
  assert.equal(once.calls.length, 1)
  assert.deepEqual(once.sleeps, [])
  const quick = run({ failures: 3, env: { YARN_INSTALL_TRIES: '4', YARN_INSTALL_WAIT: '1' } })
  assert.equal(quick.status, 0)
  assert.equal(quick.calls.length, 4)
  assert.deepEqual(quick.sleeps, ['1', '3', '9'])
  for (const env of [{ YARN_INSTALL_TRIES: '0' }, { YARN_INSTALL_TRIES: 'many' }, { YARN_INSTALL_WAIT: '-1' }, { YARN_INSTALL_WAIT: '1.5' }]) {
    const bad = run({ env })
    assert.equal(bad.status, 2, JSON.stringify(env))
    assert.deepEqual(bad.calls, [], JSON.stringify(env))
  }
})

// ───────────────────────────────────────────────────────────────── the workflows

const workflow = (file) => readFileSync(path.join(repo, '.github', 'workflows', file), 'utf8')

/**
 * Every step of a workflow that names the dependency cache's key: what it uses, its paths, its key, whether it has
 * restore-keys, and what its job runs on.
 */
function cacheSteps(file) {
  const lines = workflow(file).split('\n')
  const steps = []
  lines.forEach((line, at) => {
    const key = line.match(/^\s+key: (framework-deps-v2-.*)$/)
    if (!key) return
    // Back to the step's own `- name:` line, and forward to the next step.
    let start = at
    while (start > 0 && !/^\s+- (name|uses):/.test(lines[start])) start -= 1
    let end = at + 1
    while (end < lines.length && !/^\s+- (name|uses):/.test(lines[end]) && !/^ {2}\S/.test(lines[end])) end += 1
    const step = lines.slice(start, end)
    const pathAt = step.findIndex((l) => /^\s+path: \|\s*$/.test(l))
    const paths = []
    for (const l of step.slice(pathAt + 1)) {
      if (/^\s+key:/.test(l)) break
      if (l.trim()) paths.push(l.trim())
    }
    let job = at
    while (job > 0 && !/^ {4}runs-on:/.test(lines[job])) job -= 1
    steps.push({
      file,
      line: at + 1,
      uses: step.map((l) => l.match(/^\s+uses: (\S+)/)?.[1]).find(Boolean),
      paths: pathAt < 0 ? undefined : paths,
      key: key[1],
      restoreKeys: step.some((l) => /^\s+restore-keys:/.test(l)),
      runsOn: lines[job].trim(),
    })
  })
  return steps
}

const SAVES = 'actions/cache@v4'
const RESTORES = 'actions/cache/restore@v4'
const PATHS = ['node_modules', 'app/node_modules', 'packages/*/node_modules', '.yarn/cache', '.yarn/install-state.gz']

/** Every workflow file there is, so that one added later is read too. */
const workflowFiles = () =>
  readdirSync(path.join(repo, '.github', 'workflows'))
    .filter((name) => /\.ya?ml$/.test(name))
    .sort()

test('every workflow file is read: the key is named only where this suite holds it, and nowhere in another form', () => {
  const files = workflowFiles()
  assert.ok(files.length >= 20, `only ${files.length} workflow files were found: the directory was not read`)
  const steps = files.flatMap(cacheSteps)
  // The files that use the cache, by name. A workflow that starts to use it shows up here and must be added on
  // purpose, with its steps held to the rules below.
  assert.deepEqual([...new Set(steps.map((s) => s.file))].sort(), ['framework-full.yml', 'framework.yml', 'quality.yml'])
  // Every mention of the key's name, in any file, is one of those steps' `key:` lines: none in a `restore-keys`, a
  // `run` script or another version of the name, which the rules below would never see.
  const mentions = files.flatMap((file) =>
    workflow(file)
      .split('\n')
      .map((line, at) => ({ file, line: at + 1, text: line }))
      .filter((l) => /framework-deps/.test(l.text) && !/^\s*#/.test(l.text))
  )
  assert.deepEqual(
    mentions.map((m) => `${m.file}:${m.line}`),
    steps.map((s) => `${s.file}:${s.line}`)
  )
})

test('every step that saves or restores the dependency cache names the same paths and the same key', () => {
  const steps = workflowFiles().flatMap(cacheSteps)
  const uses = (file) => steps.filter((s) => s.file === file).map((s) => s.uses)
  // Two steps save. framework-full.yml runs on main, so its entry is the one every pull request and the merge queue
  // can read. framework.yml's test-part job saves on a miss, where only its own pull request or queue entry reads it.
  assert.deepEqual(uses('framework-full.yml'), [SAVES])
  assert.deepEqual(uses('framework.yml').sort(), [RESTORES, RESTORES, SAVES])
  // quality.yml: Lint+Format+Types and Testing only restore.
  assert.deepEqual(uses('quality.yml'), [RESTORES, RESTORES])
  assert.equal(steps.length, 6)
  const saver = steps.find((s) => s.file === 'framework-full.yml')
  assert.deepEqual(saver.paths, PATHS)
  for (const step of steps) {
    const where = `${step.file}:${step.line}`
    assert.equal(step.key, saver.key, where)
    // The paths are part of what an entry is found by, in their order: a different list matches nothing.
    assert.deepEqual(step.paths, PATHS, where)
    // An entry for another lockfile, or other patches, is another tree: never a fallback.
    assert.equal(step.restoreKeys, false, where)
    // The entry holds native builds, and the key names the system, not the image: every job is on the one image.
    assert.equal(step.runsOn, 'runs-on: ubuntu-22.04', where)
  }
})

test('the key hashes everything an install script reads, since no install script runs when an entry is restored', () => {
  const [saver] = cacheSteps('framework-full.yml')
  const hashed = [...saver.key.matchAll(/'([^']+)'/g)].map((m) => m[1])
  assert.deepEqual(hashed, [
    'yarn.lock',
    '.yarnrc.yml',
    '.yarn/patches/**',
    'app/patches/**',
    'package.json',
    'app/package.json',
    'packages/*/package.json',
    '.github/workflows/actions/setup-node/action.yml',
  ])
  assert.match(saver.key, /^framework-deps-v2-\$\{\{ runner\.os \}\}-\$\{\{ hashFiles\(/)
  // The install scripts of every workspace, all of them. On a restored entry yarn runs none, so whatever one reads
  // must be in the key, or an entry made from other inputs is used as if it were this checkout's. A script added
  // here means reading the key again.
  const manifests = ['package.json', 'app/package.json', ...readdirSync(path.join(repo, 'packages')).map((name) => `packages/${name}/package.json`)]
  const scripts = {}
  for (const file of manifests) {
    if (!existsSync(path.join(repo, file))) continue
    const found = Object.entries(JSON.parse(readFileSync(path.join(repo, file), 'utf8')).scripts ?? {}).filter(([name]) => ['preinstall', 'install', 'postinstall'].includes(name))
    if (found.length) scripts[file] = Object.fromEntries(found)
  }
  assert.deepEqual(scripts, {
    // Sets up the git hooks; writes nothing under node_modules.
    'package.json': { preinstall: 'npx husky install .husky' },
    // Applies app/patches to node_modules: the reason 'app/patches/**' is in the key.
    'app/package.json': { postinstall: 'patch-package' },
  })
  assert.ok(readdirSync(path.join(repo, 'app', 'patches')).some((name) => name.endsWith('.patch')))
})

test('the installs of the two pull-request workflows go through yarn-install.sh, each from its own directory', () => {
  const installs = (file) => {
    const lines = readFileSync(path.join(repo, '.github', 'workflows', file), 'utf8').split('\n')
    const found = []
    lines.forEach((line, at) => {
      if (!/^\s+- name: Install dependencies\s*$/.test(line)) return
      const step = []
      for (let i = at + 1; i < lines.length && !/^\s+- (name|uses):/.test(lines[i]); i += 1) step.push(lines[i].trim())
      found.push({ run: step.find((l) => l.startsWith('run:')), inApp: step.includes('working-directory: app') })
    })
    return found
  }
  assert.deepEqual(installs('framework.yml'), [
    { run: 'run: bash scripts/ci/yarn-install.sh', inApp: false },
    { run: 'run: bash scripts/ci/yarn-install.sh', inApp: false },
    { run: 'run: bash scripts/ci/yarn-install.sh', inApp: false },
  ])
  assert.deepEqual(installs('quality.yml'), [
    { run: 'run: bash ../scripts/ci/yarn-install.sh', inApp: true },
    { run: 'run: bash ../scripts/ci/yarn-install.sh', inApp: true },
  ])
  for (const file of ['framework.yml', 'quality.yml']) {
    assert.doesNotMatch(readFileSync(path.join(repo, '.github', 'workflows', file), 'utf8'), /yarn install --immutable/, file)
  }
  assert.ok(existsSync(path.join(repo, 'scripts', 'ci', 'yarn-install.sh')))
})
