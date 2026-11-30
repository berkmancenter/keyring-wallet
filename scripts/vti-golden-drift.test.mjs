// node --test scripts/vti-golden-drift.test.mjs
// Every fetch is faked: nothing here touches the network.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import {
  EXIT,
  FIXTURE_DIR,
  GOLDEN_PATH,
  REPLAY_TEST,
  check,
  parseGolden,
  rawUrl,
  replayFixtureName,
  sourceLine,
  sourceRef,
  writeFixture,
} from './vti-golden-drift.mjs'

const REF = '3a1abb27'
const HEAD = 'f'.repeat(40)
const LAST = 'e'.repeat(40)

// A golden in VTI's shape: a section line, a header, one JSON document, and a trailing note the parser ignores.
const GOLDEN = [
  'HCP demo transcript',
  '=== 1. Grant request ===',
  '--> Agent client -> VTA (TSP) https://trusttasks.org/spec/hcp/grants/request/0.1',
  '{',
  '  "id": "urn:uuid:id-1",',
  '  "note": "a } and a ] in a string, and an \\" escape"',
  '}',
  '',
  '--> VTA -> Agent client (TSP) https://trusttasks.org/spec/trust-task-next-step/0.1',
  '[1, {"a": []}]',
  '(status 200)',
  '=== 2. Consent ===',
  '--> VTA -> Keyring (DIDComm) https://trusttasks.org/spec/task-consent/request/0.1',
  '{"x": 1}',
  '',
].join('\n')
const CHANGED = GOLDEN.replace('{"x": 1}', '{"x": 1, "attempts": 1}')

/** A repo with c6Replay.test.ts loading one fixture, built from GOLDEN at REF (or the given fixture). */
const repo = (fixture = parseGolden(GOLDEN, REF), name = `a9-golden-${REF}.json`) => {
  const root = mkdtempSync(path.join(tmpdir(), 'vti-drift-test-'))
  mkdirSync(path.join(root, FIXTURE_DIR), { recursive: true })
  writeFileSync(path.join(root, REPLAY_TEST), `const GOLDEN = load('${name}').exchanges\n`)
  writeFileSync(path.join(root, FIXTURE_DIR, name), `${JSON.stringify(fixture, null, 2)}\n`)
  return root
}

const response = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  arrayBuffer: async () => new TextEncoder().encode(typeof body === 'string' ? body : JSON.stringify(body)).buffer,
  json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
})

/** A fake fetch serving routes {url: body | response | Error}; records every call with its headers. */
const fakeFetch = (routes) => {
  const calls = []
  const fetch = async (url, init) => {
    calls.push({ url, headers: init?.headers ?? {} })
    const r = routes[url]
    if (typeof r === 'function') return r()
    if (r instanceof Error) throw r
    if (r === undefined) return response(404, 'Not Found')
    return r.status ? r : response(200, r)
  }
  return { fetch, calls }
}

const API = 'https://api.github.com/repos/OpenVTC/verifiable-trust-infrastructure'
const HISTORY = `${API}/commits?sha=main&per_page=1&path=${encodeURIComponent(GOLDEN_PATH)}`
const history = [
  {
    sha: LAST,
    html_url: `https://github.com/x/commit/${LAST}`,
    commit: {
      message: 'fix(hcp): attempts (#2935)\n\nbody',
      committer: { date: '2026-11-30T17:46:26Z' },
    },
  },
]

const run = async (routes, { root = repo(), env = {} } = {}) => {
  const out = []
  const err = []
  const slept = []
  const f = fakeFetch(routes)
  const code = await check({
    root,
    env,
    fetch: f.fetch,
    sleep: async (ms) => slept.push(ms),
    log: (l) => out.push(l),
    error: (l) => err.push(l),
  })
  return {
    code,
    out: out.join('\n'),
    err: err.join('\n'),
    slept,
    calls: f.calls,
  }
}

test('the parser reads sections, headers and one JSON document each, ignoring what follows it', () => {
  const g = parseGolden(GOLDEN, REF)
  assert.equal(g.source, sourceLine(REF))
  assert.equal(sourceRef(g.source), REF)
  assert.deepEqual(
    g.exchanges.map((e) => [e.section, e.from, e.to, e.transport, e.type]),
    [
      ['1. Grant request', 'Agent client', 'VTA', 'TSP', 'https://trusttasks.org/spec/hcp/grants/request/0.1'],
      ['1. Grant request', 'VTA', 'Agent client', 'TSP', 'https://trusttasks.org/spec/trust-task-next-step/0.1'],
      ['2. Consent', 'VTA', 'Keyring', 'DIDComm', 'https://trusttasks.org/spec/task-consent/request/0.1'],
    ],
  )
  assert.deepEqual(g.exchanges[0].doc, {
    id: 'urn:uuid:id-1',
    note: 'a } and a ] in a string, and an " escape',
  })
  assert.deepEqual(g.exchanges[1].doc, [1, { a: [] }])
})

test('the current fixture is the one c6Replay.test.ts loads, and the real one rebuilds from its golden name', () => {
  assert.equal(replayFixtureName("x = load('a9-golden-3a1abb27.json').exchanges"), 'a9-golden-3a1abb27.json')
  assert.throws(() => replayFixtureName("load('a9-golden-1.json'); load('a9-golden-2.json')"), /exactly one/)
  // The real test file in this tree names a fixture that exists, with a source this script can read.
  const real = path.resolve(import.meta.dirname, '..')
  const name = replayFixtureName(readFileSync(path.join(real, REPLAY_TEST), 'utf8'))
  const fixture = JSON.parse(readFileSync(path.join(real, FIXTURE_DIR, name), 'utf8'))
  assert.match(sourceRef(fixture.source), /^[0-9a-f]{7,40}$/)
  assert.equal(name, `a9-golden-${sourceRef(fixture.source)}.json`)
})

test('the same golden at the source commit and at main: exit 0, and no API call', async () => {
  const r = await run({ [rawUrl(REF)]: GOLDEN, [rawUrl('main')]: GOLDEN })
  assert.equal(r.code, EXIT.OK)
  assert.match(r.out, /No drift/)
  assert.deepEqual(
    r.calls.map((c) => c.url),
    [rawUrl(REF), rawUrl('main')],
  )
})

test('a changed golden at main: exit 1, with main head, newest commit, the diff, and a step summary', async () => {
  const root = repo()
  const summary = path.join(root, 'summary.md')
  const r = await run(
    {
      [rawUrl(REF)]: GOLDEN,
      [rawUrl('main')]: CHANGED,
      [`${API}/commits/main`]: { sha: HEAD },
      [HISTORY]: history,
    },
    { root, env: { GITHUB_STEP_SUMMARY: summary, GITHUB_TOKEN: 'tok' } },
  )
  assert.equal(r.code, EXIT.DRIFT)
  assert.match(r.err, /DRIFT/)
  assert.match(r.err, new RegExp(`VTI main head: ${HEAD}`))
  assert.match(r.err, new RegExp(`${LAST} 2026-11-30T17:46:26Z fix\\(hcp\\): attempts \\(#2935\\)`))
  assert.match(r.out, /^--- golden@3a1abb27$/m)
  assert.match(r.out, /^\+\+\+ golden@main$/m)
  assert.match(r.out, /^-\{"x": 1\}$/m)
  assert.match(r.out, /^\+\{"x": 1, "attempts": 1\}$/m)
  const md = readFileSync(summary, 'utf8')
  assert.match(md, /## VTI HCP golden drift/)
  assert.match(md, /````diff\n--- golden@3a1abb27/)
  assert.match(md, new RegExp(HEAD))
  // The token goes to the API only, never to raw.githubusercontent.com.
  for (const c of r.calls)
    assert.equal(Boolean(c.headers.authorization), c.url.startsWith('https://api.github.com/'), c.url)
})

test('drift is still exit 1 when the API is down: the report says what it could not read', async () => {
  const r = await run({
    [rawUrl(REF)]: GOLDEN,
    [rawUrl('main')]: CHANGED,
    [`${API}/commits/main`]: response(403, 'rate limited'),
  })
  assert.equal(r.code, EXIT.DRIFT)
  assert.match(r.err, /VTI main head: \(could not read\)/)
  assert.match(r.out, /attempts/)
})

test('a network failure is exit 2, never a pass, after one retry for a transient one', async () => {
  const down = await run({
    [rawUrl(REF)]: GOLDEN,
    [rawUrl('main')]: new TypeError('fetch failed'),
  })
  assert.equal(down.code, EXIT.NETWORK)
  assert.match(down.err, /NETWORK: could not fetch .*main.*fetch failed.*not a pass/)
  assert.deepEqual(down.slept, [10000])
  assert.equal(down.calls.filter((c) => c.url === rawUrl('main')).length, 2)

  const gone = await run({
    [rawUrl(REF)]: response(404, 'Not Found'),
    [rawUrl('main')]: GOLDEN,
  })
  assert.equal(gone.code, EXIT.NETWORK)
  assert.match(gone.err, /HTTP 404/)
  assert.deepEqual(gone.slept, [], 'a 404 is not retried')

  let n = 0
  const flaky = await run({
    [rawUrl(REF)]: () => (n++ ? response(200, GOLDEN) : response(502, 'Bad Gateway')),
    [rawUrl('main')]: GOLDEN,
  })
  assert.equal(flaky.code, EXIT.OK, 'one 502 then a good answer passes')
})

test('a fixture the parser no longer rebuilds from its source golden is exit 3, even with no drift', async () => {
  const edited = parseGolden(GOLDEN, REF)
  edited.exchanges[2].doc.x = 2
  const r = await run({ [rawUrl(REF)]: GOLDEN, [rawUrl('main')]: GOLDEN }, { root: repo(edited) })
  assert.equal(r.code, EXIT.FIXTURE)
  assert.match(r.err, /does not rebuild a9-golden-3a1abb27\.json/)
})

test('a fixture whose source names no VTI commit is exit 3, before any fetch', async () => {
  const r = await run({}, { root: repo({ source: 'somewhere else', exchanges: [] }) })
  assert.equal(r.code, EXIT.FIXTURE)
  assert.match(r.err, /does not name a VTI commit/)
  assert.equal(r.calls.length, 0)
})

test('--write resolves the ref and writes a9-golden-<sha8>.json that the check then accepts', async () => {
  const root = repo()
  const sha = '1234abcd'.padEnd(40, '0')
  const f = fakeFetch({
    [`${API}/commits/main`]: { sha },
    [rawUrl(sha)]: CHANGED,
  })
  const file = await writeFixture('main', {
    root,
    env: {},
    fetch: f.fetch,
    sleep: async () => {},
    log: () => {},
  })
  assert.equal(path.basename(file), 'a9-golden-1234abcd.json')
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), parseGolden(CHANGED, '1234abcd'))
  writeFileSync(path.join(root, REPLAY_TEST), "load('a9-golden-1234abcd.json')\n")
  const r = await run({ [rawUrl('1234abcd')]: CHANGED, [rawUrl('main')]: CHANGED }, { root })
  assert.equal(r.code, EXIT.OK)
})
