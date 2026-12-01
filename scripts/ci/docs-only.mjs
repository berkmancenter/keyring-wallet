#!/usr/bin/env node
// docs-only.mjs: the docs fast lane's guard. Is this change documentation only, so the heavy jobs (the app's lint
// and tests, the framework's lint, tests and type check) can be skipped by condition while the required checks still
// report?
//
// From git alone: the files changed between the merge base of --base and --head, and --head. Never a label, the
// title or the PR's description. Renames are split into a deletion and an addition (--no-renames), so both sides
// are judged: a file moved out of docs/ adds a path outside the list. Deleted files are judged like any other.
//
// An allow-list, and fail safe: a change is docs-only only when it changes at least one file and EVERY path it
// touches passes isDocsPath(). An empty diff, an unknown object, a git error or anything else unexpected is a code
// change, and everything runs.
//
// The workflows run this file as it is on the BASE (the branch the PR targets, or the merge queue's base), never the
// PR's own copy: a PR that changes the guard is judged by the reviewed guard (and, touching scripts/, is code). When
// the base has no copy, the workflow treats the change as code.
//
//   node scripts/ci/docs-only.mjs --base <rev> --head <rev>
//     prints the verdict and why; writes docs_only=true|false to $GITHUB_OUTPUT and a line to
//     $GITHUB_STEP_SUMMARY when they are set. Exit 0 with a verdict (either one), 1 on a usage error.

import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

// Documents and the images they show. Under docs/ only; nothing else in docs/ (mockups.ts, a manifest, an HTML
// page, a file with no extension) is on the list.
const DOCS_EXT = /\.(md|markdown|txt|png|jpe?g|gif|webp|svg|pdf|puml)$/i

// Outside docs/, a *.md file is docs unless it sits under a tree whose heavy jobs read or lint it: app/ (the app's
// prettier checks **/*.md there), packages/ (the framework's prettier checks changed *.md; witness-server's tests
// read its examples/*.md), scripts/ and eslint-rules/ (code, never docs).
const CODE_ROOTS = ['app/', 'packages/', 'scripts/', 'eslint-rules/']

// Files that look like documents but change behaviour: agent instruction files, wherever they are.
const AGENT_FILES = new Set(['claude.md', 'agents.md', 'gemini.md', 'skill.md', 'copilot-instructions.md'])

// Documents a test or the app reads. Each is read by a test in a skipped job, so a change to it must run them.
// docs-only.test.mjs scans the tree for code that reads a file this list would let through, and fails on one.
export const READ_BY_CODE = new Set([
  // packages/core connected-agents tests (othersReply, answersOthers, components, removedLine) and
  // e2e/lab-agent-connect/lib/walk.test.mjs quote its tables.
  'docs/plans/agent-connect-plan.md',
])

/** `{ docs, why }` for one repository path. */
export const classify = (p) => {
  if (typeof p !== 'string' || p === '' || p.startsWith('/') || p.split('/').includes('..')) return { docs: false, why: 'not a plain repository path' }
  const segs = p.split('/')
  const base = segs[segs.length - 1].toLowerCase()
  // .github/, .claude/, .yarn/, .husky/, and every dotfile (.gitignore, .nvmrc, …).
  if (segs.some((s) => s.startsWith('.'))) return { docs: false, why: 'a dot-file or under a dot-directory (.github/, .claude/, …)' }
  if (segs.includes('node_modules')) return { docs: false, why: 'under node_modules/' }
  if (AGENT_FILES.has(base)) return { docs: false, why: 'an agent instruction file' }
  if (segs.slice(0, -1).includes('skills')) return { docs: false, why: 'under a skills/ directory' }
  if (READ_BY_CODE.has(p)) return { docs: false, why: 'a document a test or the app reads' }
  if (p.startsWith('docs/')) {
    return DOCS_EXT.test(p) ? { docs: true, why: 'under docs/' } : { docs: false, why: 'under docs/ but not a document or image' }
  }
  if (CODE_ROOTS.some((r) => p.startsWith(r))) return { docs: false, why: `under ${CODE_ROOTS.find((r) => p.startsWith(r))}` }
  if (/\.md$/i.test(p)) return { docs: true, why: 'a *.md file' }
  return { docs: false, why: 'not on the allow-list (docs/** and *.md)' }
}

/** The verdict for a list of changed paths: `{ docsOnly, offList: [{ path, why }] , count }`. */
export const judge = (paths) => {
  const offList = paths.map((path) => ({ path, ...classify(path) })).filter((r) => !r.docs).map(({ path, why }) => ({ path, why }))
  if (paths.length === 0) return { docsOnly: false, count: 0, offList: [{ path: '(none)', why: 'the diff is empty; an empty diff is never proof of docs-only' }] }
  return { docsOnly: offList.length === 0, count: paths.length, offList }
}

/** Every path the range touches, both sides of a rename, deletions included. Throws on any git error. */
export const changedPaths = (base, head, cwd = process.cwd()) => {
  const git = (...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 })
  // Both ends must be commits we have; a shallow or partial checkout fails here, not as an empty list.
  for (const rev of [base, head]) git('rev-parse', '--verify', '--quiet', `${rev}^{commit}`)
  git('merge-base', base, head)
  const out = git('diff', '--no-renames', '--name-only', '-z', `${base}...${head}`)
  return [...new Set(out.split('\0').filter(Boolean))].sort()
}

const main = (argv) => {
  const arg = (name) => {
    const i = argv.indexOf(name)
    return i >= 0 ? argv[i + 1] : undefined
  }
  const base = arg('--base')
  const head = arg('--head')
  if (!base || !head) {
    console.error('usage: node scripts/ci/docs-only.mjs --base <rev> --head <rev>')
    return 1
  }
  let verdict
  try {
    verdict = judge(changedPaths(base, head))
  } catch (e) {
    verdict = { docsOnly: false, count: 0, offList: [{ path: '(git)', why: `could not list the change: ${String(e.stderr || e.message).trim().split('\n')[0]}` }] }
  }
  const line = verdict.docsOnly
    ? `Docs-only: all ${verdict.count} changed file(s) are on the allow-list; the heavy jobs are skipped.`
    : `Code change: everything runs. ${verdict.offList.length} file(s) off the docs allow-list.`
  console.log(line)
  for (const r of verdict.offList.slice(0, 50)) console.log(`  ${r.path}: ${r.why}`)
  if (verdict.offList.length > 50) console.log(`  … and ${verdict.offList.length - 50} more`)
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `docs_only=${verdict.docsOnly}\n`)
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`)
  return 0
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2))
