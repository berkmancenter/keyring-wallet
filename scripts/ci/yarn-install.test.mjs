// yarn-install.sh tries a failed install again, and the workflows that use it restore the one dependency cache.
//
// Two halves. The script, run with a `yarn` and a `sleep` of the test's own on PATH, so nothing is installed and
// nothing waits. And the workflows: every job that restores the framework tests' dependency cache must name the same
// paths and the same key as the step that saves it, or its restore silently matches nothing and the job is back to
// downloading on every run.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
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

/** Every step of a workflow that names the dependency cache's key: what it uses, its paths, its key, and whether it has restore-keys. */
function cacheSteps(file) {
  const lines = readFileSync(path.join(repo, '.github', 'workflows', file), 'utf8').split('\n')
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
    steps.push({
      file,
      line: at + 1,
      uses: step.map((l) => l.match(/^\s+uses: (\S+)/)?.[1]).find(Boolean),
      paths: pathAt < 0 ? undefined : paths,
      key: key[1],
      restoreKeys: step.some((l) => /^\s+restore-keys:/.test(l)),
    })
  })
  return steps
}

test('every job that restores the dependency cache names the paths and the key of the step that saves it', () => {
  const framework = cacheSteps('framework.yml')
  const quality = cacheSteps('quality.yml')
  // framework.yml: the test-part job saves and restores; the lint and typecheck jobs only restore.
  assert.deepEqual(framework.map((s) => s.uses).sort(), ['actions/cache/restore@v4', 'actions/cache/restore@v4', 'actions/cache@v4'])
  // quality.yml: Lint+Format+Types and Testing only restore.
  assert.deepEqual(quality.map((s) => s.uses), ['actions/cache/restore@v4', 'actions/cache/restore@v4'])
  const saver = framework.find((s) => s.uses === 'actions/cache@v4')
  assert.deepEqual(saver.paths, ['node_modules', 'app/node_modules', 'packages/*/node_modules', '.yarn/cache', '.yarn/install-state.gz'])
  for (const step of [...framework, ...quality]) {
    const where = `${step.file}:${step.line}`
    assert.equal(step.key, saver.key, where)
    // The paths are part of what an entry is found by, in their order: a different list matches nothing.
    assert.deepEqual(step.paths, saver.paths, where)
    // An entry for another lockfile is another tree: never a fallback.
    assert.equal(step.restoreKeys, false, where)
  }
  // The other workflow that names the key agrees with it too.
  for (const step of cacheSteps('framework-full.yml')) assert.equal(step.key, saver.key, `${step.file}:${step.line}`)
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
