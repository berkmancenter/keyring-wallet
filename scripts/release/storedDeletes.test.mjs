// The type-aware "deletes stored records" pass (storedDeletes.mjs), on a fixture project with a stand-in for Credo's
// record API, and its shadow wiring in tier.mjs. Needs typescript (the repository's own), so it runs where the
// dependencies are installed (framework.yml's lint job); quality.yml's scripts job lists it in tests-need-install.json.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { addedLineNumbers, treeIsTip, typePass, wouldHold } from './storedDeletes.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../..');
const fixture = path.join(here, 'fixtures', 'stored-deletes');
const typescript = createRequire(path.join(repoRoot, 'package.json'))('typescript');
const SINKS = [{ file: /vendor\/credo\.d\.ts$/, owner: /GenericRecordsApi/, name: /^(delete|deleteById)$/ }];

/** Every line of the fixture's use.ts as added, and the pass's findings by the marker ending each line. */
function run() {
  const lines = readFileSync(path.join(fixture, 'src', 'use.ts'), 'utf8').split('\n').map((text, i) => ({ line: i + 1, text }));
  const r = typePass({ root: fixture, project: 'tsconfig.json', include: (f) => f.startsWith('src/'), added: { 'src/use.ts': lines }, sinks: SINKS, typescript });
  assert.equal(r.available, true);
  const at = (needle) => {
    const line = lines.find((l) => l.text.includes(needle)).line;
    return r.findings.filter((f) => f.line === line);
  };
  return { r, at };
}

test('a Map or a Set delete, and an in-memory forget, are not stored deletes', () => {
  const { at } = run();
  assert.deepEqual(at('// A'), []);
  assert.deepEqual(at('// B'), []);
  assert.deepEqual(at('// C'), []);
});

test("connections.remove through an interface-typed port is a stored delete (the store matches it by shape)", () => {
  const { at } = run();
  const [d] = at('// D');
  assert.ok(d, 'flagged');
  assert.equal(d.via, 'ConnectionRecords.remove');
  assert.equal(d.exempt, undefined);
});

test('CONTROL: the same call on a store whose remove only touches a Map is not one', () => {
  const { at } = run();
  assert.deepEqual(at('// E'), []);
});

test('an exemption naming the flag exactly is honoured, and printed; CONTROL: a wrong flag name is not', () => {
  const { at } = run();
  const [ok] = at('the row was never shown');
  assert.equal(ok.exempt, 'the row was never shown, a test case');
  const [wrong] = at('a wrong flag name');
  assert.ok(wrong, 'still flagged');
  assert.equal(wrong.exempt, undefined);
});

test('a tier-transient store method covers its callers, and each one is still listed as exempt via it', () => {
  const { at } = run();
  const [h] = at('// H');
  assert.ok(h, 'listed');
  assert.match(h.transient, /^exempt via IntentStore\.remove: an intent is rebuilt/);
});

test("a call the checker cannot resolve (an any receiver) counts by its name, and says so", () => {
  const { at } = run();
  const [i] = at('// I');
  assert.ok(i);
  assert.equal(i.via, 'unresolved deleteById');
});

test('a storage delete called directly is one; a save that repairs duplicates is not a delete', () => {
  const { at } = run();
  assert.equal(at('// J')[0].via, 'GenericRecordsApi.deleteById');
  assert.deepEqual(at('// K'), []);
});

test('would hold: a flagged line with no exemption; CONTROL: only exempt and transient ones do not', () => {
  const { r } = run();
  assert.equal(wouldHold(r), true);
  assert.equal(wouldHold({ available: true, findings: r.findings.filter((f) => f.exempt || f.transient) }), false);
  assert.equal(wouldHold({ available: false, reason: 'x' }), false);
});

/** A throwaway repository: two commits, the second adding lines at known places. */
function tempRepo(t) {
  // The real path: tier.mjs runs as a command only when argv[1] is its own real path (macOS's /var is a link).
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'stored-deletes-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' }).trim();
  git('init', '-q');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'test');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(path.join(dir, 'a.ts'), 'one\ntwo\nthree\n');
  git('add', '.');
  git('commit', '-q', '-m', 'base');
  const base = git('rev-parse', 'HEAD');
  writeFileSync(path.join(dir, 'a.ts'), 'one\nadded A\ntwo\nthree\nadded B\n');
  git('commit', '-q', '-am', 'tip');
  return { dir, git, base, tip: git('rev-parse', 'HEAD') };
}

test("the added lines carry their numbers at the range's tip", (t) => {
  const { dir, base, tip } = tempRepo(t);
  assert.deepEqual(addedLineNumbers(`${base}..${tip}`, { repo: dir }), {
    'a.ts': [
      { line: 2, text: 'added A' },
      { line: 5, text: 'added B' },
    ],
  });
});

test("the type pass reads the working tree only when it is the range's tip", (t) => {
  const { dir, git, base, tip } = tempRepo(t);
  assert.equal(treeIsTip(dir, tip), null);
  git('checkout', '-q', base);
  assert.match(treeIsTip(dir, tip), /not the range's tip/);
});

/** tier.mjs --range --json in a throwaway repository with the release tooling, a store delete by name added. */
function tierRun(t, extraEnv = {}, { pass = 'copied' } = {}) {
  const { dir, git } = tempRepo(t);
  // A copy of the release tooling in a repository with no node_modules: the type pass is unavailable there.
  const release = path.join(dir, 'scripts', 'release');
  execFileSync('mkdir', ['-p', release]);
  writeFileSync(path.join(release, 'tier.mjs'), readFileSync(path.join(here, 'tier.mjs')));
  // The pass as it is, broken (a syntax error, as a bad later edit could leave it), or not there at all.
  if (pass === 'copied') writeFileSync(path.join(release, 'storedDeletes.mjs'), readFileSync(path.join(here, 'storedDeletes.mjs')));
  if (pass === 'broken') writeFileSync(path.join(release, 'storedDeletes.mjs'), 'export const = ;\n');
  writeFileSync(path.join(dir, 'package.json'), '{}');
  // packages/ at both ends, so the range is graded file by file (a base without it reads as before the move).
  execFileSync('mkdir', ['-p', path.join(dir, 'packages', 'core', 'src')]);
  writeFileSync(path.join(dir, 'packages', 'core', 'src', 'keep.ts'), 'export {}\n');
  git('add', '.');
  git('commit', '-q', '-m', 'tooling');
  const base = git('rev-parse', 'HEAD');
  execFileSync('mkdir', ['-p', path.join(dir, 'packages', 'core', 'src')]);
  writeFileSync(path.join(dir, 'packages', 'core', 'src', 'x.ts'), 'export const x = () => store.remove(1)\n');
  git('add', '.');
  git('commit', '-q', '-m', 'a store delete by name');
  const tip = git('rev-parse', 'HEAD');
  let out = '';
  try {
    // Without the test runner's own variable: a child node that inherits it reports to the runner, not to stdout.
    const env = { ...process.env, ...extraEnv };
    delete env.NODE_TEST_CONTEXT;
    out = execFileSync('node', [path.join(release, 'tier.mjs'), '--range', `${base}..${tip}`, '--json'], { encoding: 'utf8', env });
  } catch (e) {
    out = e.stdout;
    if (!out) throw new Error(`tier.mjs printed nothing: ${e.stderr}`);
  }
  return JSON.parse(out);
}

test('tier.mjs: the shadow is printed beside the verdict and never changes it (here, the pass cannot run)', (t) => {
  const r = tierRun(t);
  assert.equal(r.tier, 'store', "the regex's verdict, unchanged: store.remove( reads as a stored delete");
  assert.deepEqual(r.held, ['deletes stored records']);
  // Unavailable either way: no typescript reachable from this repository, or (one found above it) no core tsconfig here.
  assert.equal(r.shadow.available, false);
  assert.match(r.shadow.reason, /typescript is not installed|no packages\/core\/tsconfig\.json/);
  assert.equal(r.shadow.wouldHold, false);
});

test('tier.mjs: a type pass that dies (out of memory) or runs out of time reads unavailable; the verdict stands', (t) => {
  for (const [env, why] of [
    [{ TIER_SHADOW_HEAP_MB: '1' }, /exited|ended on/],
    [{ TIER_SHADOW_TIMEOUT_MS: '1' }, /ran past 1 ms/],
  ]) {
    const r = tierRun(t, env);
    assert.equal(r.tier, 'store', `the regex's verdict, unchanged (${JSON.stringify(env)})`);
    assert.deepEqual(r.held, ['deletes stored records']);
    assert.equal(r.shadow.available, false);
    assert.match(r.shadow.reason, why);
    assert.equal(r.error, undefined, 'tier.mjs itself did not fail');
  }
});

test('tier.mjs gives its verdict with storedDeletes.mjs missing or broken: it imports nothing from it', (t) => {
  for (const [pass, why] of [
    ['absent', /storedDeletes\.mjs is not here/],
    ['broken', /exited 1/],
  ]) {
    const r = tierRun(t, {}, { pass });
    assert.equal(r.tier, 'store', `the regex's verdict, unchanged (pass ${pass})`);
    assert.deepEqual(r.held, ['deletes stored records']);
    assert.equal(r.error, undefined, `tier.mjs itself did not fail (pass ${pass})`);
    assert.equal(r.shadow.available, false);
    assert.match(r.shadow.reason, why);
  }
});
