// node --test scripts/ci/docs-only.test.mjs
// The docs fast lane's guard (docs-only.mjs), with controls: each kind of change it must call code is checked to be
// called code, against a real git repository, alongside the changes it must call docs-only.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { after, test } from 'node:test'

import { changedPaths, classify, judge, READ_BY_CODE } from './docs-only.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')
const docs = (p) => classify(p).docs

test('on the list: docs/** documents and images, and *.md outside the code trees', () => {
  for (const p of [
    'docs/plans/x-plan.md',
    'docs/plans/agent-connect-plan/2026-11-30-bam.md',
    'docs/plans/x-plan/mockups/01-a.svg',
    'docs/framework/images/a.png',
    'docs/framework/design/diags/a.puml',
    'README.md',
    'CHANGELOG.md',
    'e2e/README.md',
    'deploy/keyring-ota/README.md',
    'tsp-reference/ref-25-agent-pairing/README.md',
  ])
    assert.ok(docs(p), p)
})

test('off the list: workflows, scripts, package files, lockfiles, agent files, docs that code reads', () => {
  for (const p of [
    '.github/workflows/quality.yml',
    '.github/pull_request_template.md',
    '.claude/skills/new-game/SKILL.md',
    '.yarn/patches/README.md',
    '.gitignore',
    'CLAUDE.md',
    'docs/plans/CLAUDE.md',
    'AGENTS.md',
    'docs/skills/x.md',
    'scripts/ci/docs-only.mjs',
    'scripts/openvtc/README.md',
    'package.json',
    'yarn.lock',
    'app/package.json',
    'app/README.md',
    'packages/witness-server/examples/event-context.md',
    'eslint-rules/README.md',
    'docs/plans/agent-connect-plan.md',
    'docs/plans/agent-connect-plan/mockups/mockups.ts',
    'docs/plans/agent-connect-plan/mockups/sheet.manifest.json',
    'docs/spikes/consent-flip-explainer.html',
    'docs/bifold-origin/LICENSE',
    'e2e/lib/config.js',
    'docs/node_modules/x.md',
    '../docs/x.md',
    '/docs/x.md',
    '',
  ])
    assert.ok(!docs(p), p)
})

test('an empty change is never docs-only', () => {
  assert.equal(judge([]).docsOnly, false)
})

// A real repository for the controls: base has docs, code and the plan the tests read.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-only-'))
after(() => fs.rmSync(dir, { recursive: true, force: true }))
const git = (...a) =>
  execFileSync('git', a, {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' },
  }).trim()
const put = (p, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true })
  fs.writeFileSync(path.join(dir, p), text)
}
git('init', '-q', '-b', 'main')
git('config', 'commit.gpgsign', 'false')
put('docs/guide.md', '# guide\n')
put('docs/plans/agent-connect-plan.md', '# plan\n')
put('app/src/a.ts', 'export const a = 1\n')
put('README.md', '# readme\n')
git('add', '-A')
git('commit', '-q', '-m', 'base')
const BASE = git('rev-parse', 'HEAD')

/** A branch off the base with `change` applied; the verdict for base...branch. */
const branch = (name, change) => {
  git('checkout', '-q', '-b', name, BASE)
  change()
  git('add', '-A')
  git('commit', '-q', '--allow-empty', '-m', name)
  const head = git('rev-parse', 'HEAD')
  git('checkout', '-q', 'main')
  return judge(changedPaths(BASE, head, dir))
}

test('control: a docs-only change is docs-only', () => {
  const v = branch('docs', () => {
    put('docs/guide.md', '# guide, revised\n')
    put('docs/new/notes.md', '# notes\n')
    put('README.md', '# readme, revised\n')
  })
  assert.equal(v.docsOnly, true, JSON.stringify(v))
  assert.equal(v.count, 3)
})

test('control: a mixed change is code', () => {
  const v = branch('mixed', () => {
    put('docs/guide.md', '# guide, again\n')
    put('app/src/a.ts', 'export const a = 2\n')
  })
  assert.equal(v.docsOnly, false)
  assert.deepEqual(v.offList.map((r) => r.path), ['app/src/a.ts'])
})

test('control: a rename out of docs/ is code', () => {
  const v = branch('rename', () => {
    fs.mkdirSync(path.join(dir, 'app/src'), { recursive: true })
    git('mv', 'docs/guide.md', 'app/src/guide.md')
  })
  assert.equal(v.docsOnly, false)
  assert.deepEqual(v.offList.map((r) => r.path), ['app/src/guide.md'])
})

test('control: a deleted code file is code', () => {
  const v = branch('delete', () => git('rm', '-q', 'app/src/a.ts'))
  assert.equal(v.docsOnly, false)
  assert.deepEqual(v.offList.map((r) => r.path), ['app/src/a.ts'])
})

test('control: an off-list .md file is code', () => {
  for (const [name, p] of [['claude', 'CLAUDE.md'], ['plan-read-by-tests', 'docs/plans/agent-connect-plan.md'], ['app-md', 'app/NOTES.md']]) {
    const v = branch(`offlist-${name}`, () => put(p, '# changed\n'))
    assert.equal(v.docsOnly, false, p)
    assert.deepEqual(v.offList.map((r) => r.path), [p])
  }
})

test('control: a commit that changes nothing is code', () => {
  assert.equal(branch('empty', () => {}).docsOnly, false)
})

test('an unknown revision throws (the CLI turns that into code), never an empty list', () => {
  assert.throws(() => changedPaths(BASE, '0'.repeat(40), dir))
})

test('the CLI writes docs_only to GITHUB_OUTPUT, and false when git fails', () => {
  const out = path.join(dir, 'out.txt')
  const cli = (head) => {
    fs.writeFileSync(out, '')
    execFileSync(process.execPath, [path.join(here, 'docs-only.mjs'), '--base', BASE, '--head', head], {
      cwd: dir,
      env: { ...process.env, GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: '' },
      stdio: 'pipe',
    })
    return fs.readFileSync(out, 'utf8')
  }
  assert.equal(cli('docs'), 'docs_only=true\n')
  assert.equal(cli('mixed'), 'docs_only=false\n')
  assert.equal(cli('no-such-branch'), 'docs_only=false\n')
})

// Code that reads a document must name it in READ_BY_CODE (or the document must be off the list for another reason),
// or a docs-only PR could change what a skipped test reads. Finds a path in a line that also reads, joins or resolves
// a path, as a literal ("../../docs/plans/x.md") or as join() segments ("docs", "plans", "x.md").
const CODE_EXT = /\.(m?[jt]sx?|cjs|sh|py|rs|kt|swift|rb)$/
const READS = /readFile|readFileSync|createReadStream|\bread\(|\bjoin\(|\bresolve\(|\bopen\(|\brequire\(|\bimport\b|\bcat\b|<\s*["$]/

const unlistedReads = (root, files) => {
  const listed = files.filter((f) => f.includes('/') && docs(f))
  const found = []
  for (const f of files) {
    if (!CODE_EXT.test(f) || docs(f) || f === 'scripts/ci/docs-only.test.mjs') continue
    let text
    try {
      text = fs.readFileSync(path.join(root, f), 'utf8')
    } catch {
      continue
    }
    if (!text.includes('.md') && !/\.(png|svg|txt|puml|pdf)/.test(text)) continue
    for (const raw of text.split('\n')) {
      const line = raw.trim()
      if (/^(\/\/|\*|\/\*|#)/.test(line) || !READS.test(line)) continue
      const joined = line.replace(/["'`]\s*,\s*["'`]/g, '/')
      for (const p of listed) if (joined.includes(p)) found.push(`${f} reads ${p}`)
    }
  }
  return found
}

test('every document that code reads is off the list', () => {
  const files = execFileSync('git', ['ls-files'], { cwd: repoRoot, encoding: 'utf8' }).split('\n').filter(Boolean)
  assert.deepEqual(unlistedReads(repoRoot, files), [])
})

test('the reader scan finds a read, both as a path and as join() segments', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-only-scan-'))
  try {
    fs.mkdirSync(path.join(root, 'app'), { recursive: true })
    fs.writeFileSync(path.join(root, 'app/a.test.ts'), "const t = readFileSync(join(__dirname, '..', 'docs', 'plans', 'y.md'))\n")
    fs.writeFileSync(path.join(root, 'app/b.mjs'), 'const t = read("../docs/guide.md")\n// read("../docs/z.md") in a comment is not a read\n')
    const found = unlistedReads(root, ['app/a.test.ts', 'app/b.mjs', 'docs/plans/y.md', 'docs/guide.md', 'docs/z.md'])
    assert.deepEqual(found, ['app/a.test.ts reads docs/plans/y.md', 'app/b.mjs reads docs/guide.md'])
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
  assert.ok(READ_BY_CODE.has('docs/plans/agent-connect-plan.md'))
})

// Every job the guard gates fails safe and is not red after a cancel: its condition tests docs_only with != 'true' (a
// failed or missing guard leaves it empty, so the job runs), runs after a failure with !cancelled(), and never uses
// always(), which also runs it after a cancel and turns a cancelled run's required check red. The condition is
// wrapped in ${{ }}: a bare "!" starts a YAML tag.
const gatedConditions = (text) =>
  text
    .split('\n')
    .map((line, i) => ({ line: i + 1, text: line.trim() }))
    .filter(({ text }) => text.startsWith('if:') && text.includes('docs_only'))

const unsafeGates = (text) =>
  gatedConditions(text)
    .filter(
      ({ text }) =>
        !text.includes("docs_only != 'true'") ||
        !text.includes('!cancelled()') ||
        text.includes('always()') ||
        !/^if: \$\{\{.*\}\}$/.test(text)
    )
    .map(({ line }) => line)

test('every job gated on the guard runs unless it said docs-only, and is not run after a cancel', () => {
  for (const wf of ['framework.yml', 'quality.yml']) {
    const text = fs.readFileSync(path.join(repoRoot, '.github/workflows', wf), 'utf8')
    assert.ok(gatedConditions(text).length >= 2, `${wf}: gated jobs found`)
    assert.deepEqual(unsafeGates(text), [], wf)
  }
  // The two required framework checks are among them, under the names the ruleset requires.
  const fw = fs.readFileSync(path.join(repoRoot, '.github/workflows/framework.yml'), 'utf8')
  for (const name of ['name: Framework tests\n', 'name: Type check (ratchet)\n']) assert.ok(fw.includes(name), name)
})

test('control: the gate check catches always(), a missing !cancelled(), an == test and a bare ! condition', () => {
  assert.deepEqual(unsafeGates("    if: ${{ !cancelled() && needs.docs.outputs.docs_only != 'true' }}"), [])
  for (const bad of [
    "    if: always() && needs.docs.outputs.docs_only != 'true'",
    "    if: ${{ needs.docs.outputs.docs_only != 'true' }}",
    "    if: ${{ !cancelled() && needs.docs.outputs.docs_only == 'false' }}",
    "    if: !cancelled() && needs.docs.outputs.docs_only != 'true'",
  ])
    assert.deepEqual(unsafeGates(bad), [1], bad)
})
