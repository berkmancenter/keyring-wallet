#!/usr/bin/env node
/* eslint-disable no-console -- a command-line gate: its output is console output */
// vti-golden-drift.mjs — tells us the same day when VTI main changes the HCP demo golden transcript.
//
// Keyring's C6 replay (packages/core/src/modules/connected-agents/hcp/__tests__/c6Replay.test.ts) reads a fixture
// parsed from VTI's A9 golden, vta-service/tests/it/hcp_demo.transcript.golden.txt in
// OpenVTC/verifiable-trust-infrastructure. The fixture's `source` names the VTI commit it was built from. This fetches
// the golden at that commit and at VTI main and compares them byte for byte, and checks that the parser below still
// rebuilds the fixture from the golden at its source commit (so the fixture itself has not been hand-edited or
// mis-parsed). .github/workflows/vti-golden-drift.yml runs it daily; the c6-replay README says what to do when it fires.
//
//   node scripts/vti-golden-drift.mjs                 check (the fixture c6Replay.test.ts loads)
//   node scripts/vti-golden-drift.mjs --write <ref>   write fixtures/c6-replay/a9-golden-<sha8>.json from the golden
//                                                     at <ref> (a VTI commit or `main`); run prettier on it after
//
// Exit codes:
//   0  the golden at VTI main is byte-identical to the fixture's source, and the fixture rebuilds from it
//   1  DRIFT: VTI main's golden differs. Prints VTI main's head, the newest commit touching the golden, and a
//      unified diff (also to $GITHUB_STEP_SUMMARY in Actions)
//   2  NETWORK: a fetch failed (after one retry); nothing was compared, so this is never a pass
//   3  FIXTURE: the fixture or its `source` can't be read, or the parser no longer rebuilds it from its source golden
//   4  ERROR: the script itself failed (a bug, a missing `diff`); never a pass either
//
// GH_TOKEN or GITHUB_TOKEN, when set, is sent to api.github.com only (the raw files are public and need none).
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

export const VTI_REPO = 'OpenVTC/verifiable-trust-infrastructure'
export const GOLDEN_PATH = 'vta-service/tests/it/hcp_demo.transcript.golden.txt'
export const EXIT = { OK: 0, DRIFT: 1, NETWORK: 2, FIXTURE: 3, ERROR: 4 }

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const HCP_TESTS = 'packages/core/src/modules/connected-agents/hcp/__tests__'
export const FIXTURE_DIR = `${HCP_TESTS}/fixtures/c6-replay`
export const REPLAY_TEST = `${HCP_TESTS}/c6Replay.test.ts`
// The step summary takes 1 MiB; a diff past this is cut, and the log still has all of it.
const SUMMARY_DIFF_MAX = 60000
const RETRY_MS = 10000

export class NetworkError extends Error {}
export class FixtureError extends Error {}

export const rawUrl = (ref) => `https://raw.githubusercontent.com/${VTI_REPO}/${ref}/${GOLDEN_PATH}`
export const sourceLine = (label) =>
  `verifiable-trust-infrastructure main ${label}, ${GOLDEN_PATH} (normalised by hcp_demo.rs Transcript::normalise)`

/** The VTI commit a fixture's `source` names ("verifiable-trust-infrastructure main <hex>, ..."), or undefined. */
export const sourceRef = (source) =>
  /^verifiable-trust-infrastructure main ([0-9a-f]{7,40}), /.exec(String(source ?? ''))?.[1]

/** The fixture c6Replay.test.ts loads: its `load('a9-golden-<ref>.json')`. */
export const replayFixtureName = (testSource) => {
  const names = [...testSource.matchAll(/load\('(a9-golden-[0-9a-f]+\.json)'\)/g)].map((m) => m[1])
  if (names.length !== 1)
    throw new FixtureError(`${REPLAY_TEST} must load exactly one a9-golden fixture (found ${names.length})`)
  return names[0]
}

/** Where the first JSON value in text ends: the parser takes one document per exchange and ignores what follows. */
const jsonEnd = (text) => {
  if (text[0] !== '{' && text[0] !== '[') return text.length
  let depth = 0
  let inString = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (inString) {
      if (c === '\\') i++
      else if (c === '"') inString = false
    } else if (c === '"') inString = true
    else if (c === '{' || c === '[') depth++
    else if (c === '}' || c === ']') {
      depth--
      if (depth === 0) return i + 1
    }
  }
  return text.length
}

/**
 * The golden parsed into the fixture's shape: `=== <section> ===` lines name the section, and each
 * `--> <from> -> <to> (<transport>) <type>` header is followed by one JSON document. Labels are the golden's own,
 * unchanged. This is the parser every a9-golden fixture was built with (a JavaScript port of the original Python,
 * which it reproduces exactly: checked against all three fixtures).
 */
export const parseGolden = (golden, label) => {
  const lines = golden.split('\n')
  const header = /^--> (.+?) -> (.+?) \((\w+)\) (\S+)$/
  const exchanges = []
  let section = null
  let i = 0
  while (i < lines.length) {
    const s = /^=== (.+) ===$/.exec(lines[i])
    if (s) {
      section = s[1]
      i++
      continue
    }
    const h = header.exec(lines[i])
    if (!h) {
      i++
      continue
    }
    i++
    const body = []
    while (i < lines.length && !lines[i].startsWith('-->') && !lines[i].startsWith('===')) body.push(lines[i++])
    const text = body.join('\n').trim()
    let doc
    try {
      doc = JSON.parse(text.slice(0, jsonEnd(text)))
    } catch (e) {
      throw new FixtureError(`the golden's exchange "${h[0]}" (section ${section}) is not JSON: ${e.message}`)
    }
    exchanges.push({
      section,
      from: h[1],
      to: h[2],
      transport: h[3],
      type: h[4],
      doc,
    })
  }
  return { source: sourceLine(label), exchanges }
}

/** fetch with one retry on a dropped connection, a 5xx or a 429. Resolves to the Response; throws NetworkError. */
export async function fetchOnce(url, { fetch = globalThis.fetch, sleep, headers = {}, log = console.log }) {
  for (let attempt = 0; ; attempt++) {
    let res
    let failure
    try {
      res = await fetch(url, { headers })
      if (res.ok) return res
      failure = `HTTP ${res.status}`
    } catch (e) {
      failure = `${e?.message ?? e}${e?.cause?.code ? ` (${e.cause.code})` : ''}`
    }
    const transient = !res || res.status >= 500 || res.status === 429
    if (!transient || attempt >= 1) throw new NetworkError(`could not fetch ${url}: ${failure}`)
    log(`fetching ${url} failed (${failure}); trying again in ${RETRY_MS / 1000} s`)
    await sleep(RETRY_MS)
  }
}

const apiHeaders = (env) => {
  const token = env.GH_TOKEN || env.GITHUB_TOKEN
  return {
    accept: 'application/vnd.github+json',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  }
}

const fetchGolden = async (ref, io) => Buffer.from(await (await fetchOnce(rawUrl(ref), io)).arrayBuffer())

const fetchJson = async (url, io) => {
  const res = await fetchOnce(url, { ...io, headers: apiHeaders(io.env) })
  try {
    return await res.json()
  } catch (e) {
    throw new NetworkError(`${url} did not return JSON: ${e.message}`)
  }
}

/** VTI main's head and the newest commit on main touching the golden, for the drift report. */
export async function driftContext(io) {
  const api = `https://api.github.com/repos/${VTI_REPO}`
  const head = await fetchJson(`${api}/commits/main`, io)
  const touched = await fetchJson(`${api}/commits?sha=main&per_page=1&path=${encodeURIComponent(GOLDEN_PATH)}`, io)
  const last = Array.isArray(touched) ? touched[0] : undefined
  return {
    head: head?.sha,
    last: last && {
      sha: last.sha,
      date: last.commit?.committer?.date,
      subject: String(last.commit?.message ?? '').split('\n')[0],
      url: last.html_url,
    },
  }
}

/** `diff -u` of two buffers: the unified diff, or '' when they're the same. */
export const unifiedDiff = (a, b, labelA, labelB) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'vti-golden-'))
  try {
    writeFileSync(path.join(dir, 'a'), a)
    writeFileSync(path.join(dir, 'b'), b)
    try {
      execFileSync('diff', ['-u', '--label', labelA, '--label', labelB, path.join(dir, 'a'), path.join(dir, 'b')], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
      })
      return ''
    } catch (e) {
      if (e.status === 1) return e.stdout
      throw e
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** The step-summary markdown for a drift. */
export const driftSummary = ({ fixture, ref, context, diff }) => {
  const cut = diff.length > SUMMARY_DIFF_MAX
  const shown = cut ? `${diff.slice(0, SUMMARY_DIFF_MAX)}\n... (cut; the job log has the whole diff)\n` : diff
  const last = context?.last
  return [
    '## VTI HCP golden drift',
    '',
    `VTI main's \`${GOLDEN_PATH}\` differs from the one \`${fixture}\` was built from (VTI \`${ref}\`).`,
    '',
    `- VTI main head: ${context?.head ? `\`${context.head}\`` : '(could not read)'}`,
    `- Newest commit touching the golden: ${
      last
        ? `[\`${String(last.sha).slice(0, 10)}\`](${last.url}) ${last.date ?? ''} ${last.subject}`
        : '(could not read)'
    }`,
    `- What to do: \`${FIXTURE_DIR}/README.md\`, "When the drift alarm fires".`,
    '',
    // Four backticks: a golden line with three can't close the fence.
    '````diff',
    shown,
    '````',
    '',
  ].join('\n')
}

/** The whole check. Returns the exit code; every side effect goes through io, so the tests can fake it. */
export async function check(io) {
  const { root = repoRoot, env = process.env, log = console.log, error = console.error } = io
  let fixture
  let ref
  let expected
  try {
    fixture = replayFixtureName(readFileSync(path.join(root, REPLAY_TEST), 'utf8'))
    expected = JSON.parse(readFileSync(path.join(root, FIXTURE_DIR, fixture), 'utf8'))
    ref = sourceRef(expected.source)
    if (!ref)
      throw new FixtureError(`${fixture}'s source does not name a VTI commit: ${JSON.stringify(expected.source)}`)
  } catch (e) {
    error(`FIXTURE: ${e.message}`)
    return EXIT.FIXTURE
  }
  log(`Fixture ${fixture}, built from VTI ${ref}`)

  let atSource
  let atMain
  try {
    atSource = await fetchGolden(ref, io)
    atMain = await fetchGolden('main', io)
  } catch (e) {
    if (!(e instanceof NetworkError)) throw e
    error(`NETWORK: ${e.message}. Nothing was compared; this is not a pass.`)
    return EXIT.NETWORK
  }

  try {
    if (!isDeepStrictEqual(parseGolden(atSource.toString('utf8'), ref), expected))
      throw new FixtureError(
        `the parser does not rebuild ${fixture} from the golden at VTI ${ref}: the fixture was edited, or the parser changed`,
      )
    log(`The parser rebuilds ${fixture} from the golden at VTI ${ref}.`)
  } catch (e) {
    if (!(e instanceof FixtureError)) throw e
    error(`FIXTURE: ${e.message}`)
    return EXIT.FIXTURE
  }

  if (atSource.equals(atMain)) {
    log(`No drift: the golden at VTI main is byte-identical to the one at ${ref} (${atMain.length} bytes).`)
    return EXIT.OK
  }

  let context
  try {
    context = await driftContext(io)
  } catch (e) {
    if (!(e instanceof NetworkError)) throw e
    error(`(could not read VTI main's head or the golden's history: ${e.message})`)
  }
  const diff = unifiedDiff(atSource, atMain, `golden@${ref}`, 'golden@main')
  error(`DRIFT: VTI main's ${GOLDEN_PATH} differs from the one ${fixture} was built from (VTI ${ref}).`)
  error(`VTI main head: ${context?.head ?? '(could not read)'}`)
  const last = context?.last
  error(
    `Newest commit touching the golden: ${last ? `${last.sha} ${last.date ?? ''} ${last.subject}` : '(could not read)'}`,
  )
  error(`What to do: ${FIXTURE_DIR}/README.md, "When the drift alarm fires".\n`)
  log(diff)
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, driftSummary({ fixture, ref, context, diff }))
  return EXIT.DRIFT
}

/** --write <ref>: the fixture for the golden at <ref>, named by the commit's first 8 hex digits. Returns its path. */
export async function writeFixture(ref, io) {
  const { root = repoRoot, log = console.log } = io
  const commit = await fetchJson(`https://api.github.com/repos/${VTI_REPO}/commits/${encodeURIComponent(ref)}`, io)
  const sha = String(commit?.sha ?? '')
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new NetworkError(`VTI ref ${ref} did not resolve to a commit`)
  const label = sha.slice(0, 8)
  const golden = await fetchGolden(sha, io)
  const file = path.join(root, FIXTURE_DIR, `a9-golden-${label}.json`)
  writeFileSync(file, `${JSON.stringify(parseGolden(golden.toString('utf8'), label), null, 2)}\n`)
  log(`Wrote ${path.relative(root, file)} from VTI ${sha} (golden ${golden.length} bytes). Run prettier on it next.`)
  return file
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const io = {
    env: process.env,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  }
  const args = process.argv.slice(2)
  if (args[0] === '--write' && args[1] && args.length === 2) {
    writeFixture(args[1], io).then(
      () => process.exit(EXIT.OK),
      (e) => {
        console.error(`${e instanceof NetworkError ? 'NETWORK' : 'FIXTURE'}: ${e.message}`)
        process.exit(e instanceof NetworkError ? EXIT.NETWORK : EXIT.FIXTURE)
      },
    )
  } else if (args.length === 0) {
    check(io).then(
      (code) => process.exit(code),
      (e) => {
        console.error(`ERROR: ${e?.stack ?? e}`)
        process.exit(EXIT.ERROR)
      },
    )
  } else {
    console.error('usage: node scripts/vti-golden-drift.mjs [--write <vti ref>]')
    process.exit(64)
  }
}
