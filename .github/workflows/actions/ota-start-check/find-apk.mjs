#!/usr/bin/env node
// find-apk.mjs: the newest successful Test builds run whose Android APK has the same native code as HEAD, so the
// OTA start check can swap the new JS bundle into it. Prints one line, `run=<id> artifact=<name> sha=<commit>`, or
// `none` with exit 3 when no run in reach matches.
//
// "Same native code" is test-builds.yml's own native fingerprint (its `heads` job): the sha256 of
// `git ls-files -s app/ios app/android app/package.json yarn.lock 'packages/react-native-*/ios'
// 'packages/react-native-*/android'` without .md/.txt lines, first 12 hex. For any commit it is worked out with that
// same command over a throwaway index holding the commit's tree (`git read-tree` into GIT_INDEX_FILE), so the pathspec
// rules (a `*` that also matches `/`) are git's own and no APK is downloaded to compare. HEAD is also worked out from
// the checkout's own index and must agree, or this stops: a fingerprint that drifted from the Test builds' would match
// the wrong APK.
//
//   node find-apk.mjs [--runs 60]   (GH_TOKEN and GITHUB_REPOSITORY set, run at the repository root)
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
const gh = (...a) => execFileSync('gh', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
const sha12 = (text) => createHash('sha256').update(text).digest('hex').slice(0, 12)
/** test-builds.yml's command, word for word. */
const LS_NATIVE =
  "git ls-files -s app/ios app/android app/package.json yarn.lock 'packages/react-native-*/ios' 'packages/react-native-*/android' | grep -vE '\\.(md|txt)$'"
const lsNative = (env = process.env) =>
  sha12(execFileSync('bash', ['-c', LS_NATIVE], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env }))
const scratch = mkdtempSync(path.join(os.tmpdir(), 'start-check-index-'))
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }))

/** The native fingerprint of a commit: test-builds.yml's command over a throwaway index of the commit's tree. */
export function nativeOfCommit(rev) {
  const index = path.join(scratch, 'index')
  const env = { ...process.env, GIT_INDEX_FILE: index }
  execFileSync('git', ['read-tree', rev], { env })
  return lsNative(env)
}

/** The native fingerprint of the checkout, exactly as test-builds.yml works it out. */
const nativeOfCheckout = () => lsNative()

const runsArg = process.argv.indexOf('--runs')
const RUNS = runsArg > 0 ? Number(process.argv[runsArg + 1]) : 60
const repo = process.env.GITHUB_REPOSITORY

const want = nativeOfCheckout()
const fromTree = nativeOfCommit('HEAD')
if (want !== fromTree) {
  console.error(`::error::native fingerprint drift: checkout ${want}, from the tree ${fromTree}; fix find-apk.mjs`)
  process.exit(2)
}
console.error(`HEAD native fingerprint ${want}`)

const runs = JSON.parse(
  gh('api', `repos/${repo}/actions/workflows/test-builds.yml/runs?status=success&per_page=${RUNS}`, '--jq', '.workflow_runs')
)
for (const run of runs) {
  const sha = run.head_sha
  try {
    git('cat-file', '-e', `${sha}^{commit}`)
  } catch {
    try {
      git('fetch', '--quiet', '--no-tags', '--depth=1', 'origin', sha)
    } catch {
      continue
    }
  }
  if (nativeOfCommit(sha) !== want) continue
  const artifacts = JSON.parse(gh('api', `repos/${repo}/actions/runs/${run.id}/artifacts`, '--jq', '.artifacts'))
  const apk = artifacts
    .filter((a) => a.name.startsWith('keyring-android-') && !a.expired)
    .sort((a, b) => Number(a.name.includes('-push-on')) - Number(b.name.includes('-push-on')))[0]
  if (!apk) continue
  console.log(`run=${run.id} artifact=${apk.name} sha=${sha}`)
  process.exit(0)
}
console.log('none')
process.exit(3)
