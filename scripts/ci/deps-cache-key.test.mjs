// The framework's dependency cache is one entry, saved and restored by key. On a restored entry yarn runs no install
// script, so the key must hash everything an install script reads: an entry made from other inputs would stand in,
// silently, for a tree it is not. This holds the two steps that name the key to one key and one list of paths, and
// the key to the install scripts the repository has.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const PATHS = ['node_modules', 'app/node_modules', 'packages/*/node_modules', '.yarn/cache', '.yarn/install-state.gz']

/** Every step of a workflow that names the dependency cache's key: its paths, its key and whether it has restore-keys. */
function cacheSteps(file) {
  const lines = readFileSync(path.join(repo, '.github', 'workflows', file), 'utf8').split('\n')
  const steps = []
  lines.forEach((line, at) => {
    const key = line.match(/^\s+key: (framework-deps-v2-.*)$/)
    if (!key) return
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
    steps.push({ file, line: at + 1, paths: pathAt < 0 ? undefined : paths, key: key[1], restoreKeys: step.some((l) => /^\s+restore-keys:/.test(l)) })
  })
  return steps
}

test('the two steps that save the dependency cache name the same paths and the same key', () => {
  const steps = ['framework-full.yml', 'framework.yml'].flatMap(cacheSteps)
  // framework-full saves the entry once; framework.yml restores it in each job that installs (one on main, more on
  // feat/agent-connect). Every one of them must name the same key and paths.
  assert.equal(steps.filter((s) => s.file === 'framework-full.yml').length, 1)
  assert.ok(steps.some((s) => s.file === 'framework.yml'), 'framework.yml names the dependency cache')
  for (const step of steps) {
    const where = `${step.file}:${step.line}`
    assert.equal(step.key, steps[0].key, where)
    // The paths are part of what an entry is found by, in their order: a different list matches nothing.
    assert.deepEqual(step.paths, PATHS, where)
    // An entry for another lockfile, or other patches, is another tree: never a fallback.
    assert.equal(step.restoreKeys, false, where)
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
  // The install scripts of every workspace, all of them. Whatever one reads must be in the key. A script added here
  // means reading the key again.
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
