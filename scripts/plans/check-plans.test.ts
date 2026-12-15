// Tests for check-plans.ts. Run: node --experimental-strip-types --test scripts/plans/check-plans.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { sha256, sheetManifest } from './mockup-kit/kit.ts'
import { fingerprint } from './mockup-kit/tokens.ts'
import { ALTERNATE_STATES, ASKS_COLUMNS, checkText, FLOW_WALKTHROUGH_ALLOW, NON_HAPPY, STORY_COLUMNS, USER_STORIES_ALLOW, UI_MARKER, classify, ROLE_CHECK_START, ROLE_CREDIT_ALLOW, ROLE_HINT, TIERS_MARKER, mockupProblem, FORMAT_START, HUMAN_MARKER, isExternalRef, namedDocuments, PRECISION_MARKER, run, sectionRefs } from './check-plans.ts'

const HUMAN = `${HUMAN_MARKER}\n\n> **Human part: for people deciding and reviewing.** The precision part wins.\n`
const PRECISION = `${PRECISION_MARKER}\n\n> **Precision part: for implementers and agents.** Implement from this.\n`

/** A plan with the given precision body. Fixtures that link mockups for other rules carry the walkthrough exemption line. */
const plan = (body: string, overview = 'A short overview (§1).\n', walkthrough = NOT_APPLICABLE): string =>
  `# Thing — does a thing\n\n**Status:** Draft.\n\n## Overview\n${HUMAN}\n${overview}\n---\n\n${PRECISION}\n${body}\n${walkthrough}`

const NOT_APPLICABLE = 'Flow walkthroughs: not applicable, because this fixture tests another rule.\n'

const companion = (summary: string, findings = '## Findings\n\n### 1. A finding\n'): string =>
  `# 2026 — t\n\n## Summary\n${HUMAN}\n${summary}\n\n${PRECISION}\n${findings}`

const GOOD = plan('## 1. Scope\n\nSee §2 and §2.1.\n\n## 2. Design\n\n### 2.1 Detail\n\nText.\n')

const CHROME_OK = '<!-- mockup-chrome: title=drawn tabBar=omitted primary=assumed --><!-- mockup-omits tabBar: outside the tabs. -->'
const KIT_SVG = `<svg><!-- mockup-kit tokens:${fingerprint()} -->${CHROME_OK}</svg>`

/** A plan's mockups folder with SVGs, sheet.png and a manifest that matches them, as fake file-system access. */
const sheetFs = (svgs: Record<string, string> = { '01-a.svg': KIT_SVG }, edit: (m: ReturnType<typeof sheetManifest>) => void = () => {}) => {
  const dir = path.join('docs/plans', 'x-plan/mockups')
  const manifest = sheetManifest('docs/plans/x-plan/mockups', svgs, sha256('png'), 3)
  edit(manifest)
  const files: Record<string, string> = { ...Object.fromEntries(Object.entries(svgs).map(([n, v]) => [path.join(dir, n), v])), [path.join(dir, 'sheet.png')]: 'png', [path.join(dir, 'sheet.manifest.json')]: JSON.stringify(manifest) }
  return {
    files,
    exists: (p: string): boolean => p in files,
    read: (p: string): string => files[p] ?? '',
    io: { list: (d: string) => (d === dir ? Object.keys(svgs) : []), hash: (p: string) => sha256(files[p] ?? '') },
  }
}
const SHEET_MD = '![1. A screen](./x-plan/mockups/sheet.png)\n\nSources: [01-a.svg](./x-plan/mockups/01-a.svg)'
const sheetMessages = (text: string, f = sheetFs()): string[] =>
  checkText('docs/plans/x-plan.md', 'plan', text, f.exists, f.read, f.io).map((p) => `${p.line}: ${p.message}`)

const messages = (text: string, exists: (p: string) => boolean = () => true, read: (p: string) => string = () => KIT_SVG): string[] =>
  checkText('docs/plans/x-plan.md', 'plan', text, exists, read).map((p) => `${p.line}: ${p.message}`)

test('classify: legacy plans, guidance files and old companions are skipped', () => {
  assert.equal(classify('x-plan.md', '# X\n\n## 1. Overview\n'), 'skip')
  assert.equal(classify('x-plan.md', '# X\n\n## Summary\n'), 'skip')
  assert.equal(classify('CLAUDE.md', '## Overview\n'), 'skip')
  assert.equal(classify('PLAN_TEMPLATE.md', '## Overview\n'), 'skip')
  assert.equal(classify('README.md', '## Overview\n'), 'skip')
  assert.equal(classify('x-plan/2026-11-16-al.md', '## Summary\n'), 'skip')
  assert.equal(classify('x-plan/mockups/notes.md', '## Overview\n'), 'skip')
})

test('classify: a plan with ## Overview and a companion dated from FORMAT_START are checked', () => {
  assert.equal(classify('x-plan.md', GOOD), 'plan')
  assert.equal(classify('x-plan/y_subtask.md', GOOD), 'plan')
  assert.equal(classify('x-plan/CLAUDE.md', GOOD), 'plan') // only the top-level guidance files are exempt
  assert.equal(classify(`x-plan/${FORMAT_START}-bam.md`, 'anything'), 'companion')
  assert.equal(classify('x-plan/2027-01-02-al.md', 'anything'), 'companion')
})

test('a well-formed plan passes', () => {
  assert.deepEqual(messages(GOOD), [])
})

test('the Overview must be first, single and unnumbered', () => {
  assert.match(messages(`# T\n\n## Background\n\n${GOOD.slice(GOOD.indexOf('## Overview'))}`).join('\n'), /must be the first/)
  assert.match(messages(GOOD.replace('## 1. Scope', '## Overview\n\n## 1. Scope')).join('\n'), /more than one/)
  assert.match(messages(GOOD.replace('## 1. Scope', '## 1. Overview')).join('\n'), /unnumbered/)
})

test('the Overview ends with a --- rule before ## 1.', () => {
  assert.match(messages(GOOD.replace('\n---\n', '\n')).join('\n'), /end with a `---` rule/)
})

test('the precision section is numbered from 1 without gaps', () => {
  assert.match(messages(GOOD.replace('## 2. Design', '## 3. Design').replace('§2 and §2.1', 'x')).join('\n'), /numbered 3, expected 2/)
  assert.match(messages(GOOD.replace('## 2. Design', '## Design').replace('§2 and §2.1', 'x')).join('\n'), /must be numbered/)
  assert.match(messages(plan('Just prose.\n')).join('\n'), /no numbered precision section/)
  assert.match(messages(GOOD.replace('## 2. Design', '## 2.1 Design')).join('\n'), /whole number/)
})

test('an appendix may follow the numbered sections', () => {
  assert.deepEqual(messages(`${GOOD}\n## Appendix A — raw data\n\nx\n`), [])
  assert.match(messages(`${GOOD}\n## Appendix A\n\n## 3. Late\n`).join('\n'), /after an appendix/)
})

test('§ references must resolve to a numbered heading', () => {
  const out = messages(GOOD.replace('See §2 and §2.1.', 'See §2.2, §§7 and §9 of this plan.'))
  assert.deepEqual(
    out.map((m) => m.replace(/^\d+: /, '')),
    [
      '§2.2 does not match any numbered heading in this file',
      '§7 does not match any numbered heading in this file',
      '§9 does not match any numbered heading in this file',
    ],
  )
})

test('§ references to other documents, in code, or in fences are not checked', () => {
  const body =
    '## 1. Scope\n\n' +
    'See [the release plan](./release-flow-plan.md) §5, `vta-carriage_subtask.md` §3, locality-plan §2.1,\n' +
    'locality-plan.md §4, framework 0.3 §7.3, RFC 9110 §15, §5.3 there, (§6 of the rooms subtask) and `§99`.\n\n' +
    '```text\n§42 in a fence\n```\n'
  assert.deepEqual(messages(plan(body)), [])
})

test('isExternalRef', () => {
  assert.equal(isExternalRef('see [x](./a.md) '), true)
  assert.equal(isExternalRef('see `a.md` '), true)
  assert.equal(isExternalRef('see (locality-plan '), true)
  assert.equal(isExternalRef('see trust_tasks_subtask '), true)
  assert.equal(isExternalRef('see its '), false)
  assert.equal(isExternalRef('('), false)
})

test('mermaid blocks must be non-empty and start with a diagram type', () => {
  const ok = GOOD.replace('Text.', '```mermaid\n%%{init: {}}%%\nflowchart TD\n  a --> b\n```\n\n```mermaid\n---\ntitle: x\n---\nsequenceDiagram\n  A->>B: hi\n```')
  assert.deepEqual(messages(ok), [])
  assert.match(messages(GOOD.replace('Text.', '```mermaid\n\n%% nothing\n```')).join('\n'), /mermaid block is empty/)
  assert.match(messages(GOOD.replace('Text.', '```mermaid\nflowchat TD\n  a --> b\n```')).join('\n'), /starts with "flowchat"/)
  assert.match(messages(GOOD.replace('Text.', '~~~~mermaid\ngraf\n~~~~')).join('\n'), /starts with "graf"/)
})

test('referenced SVGs and mockups must exist; other links and URLs are left alone', () => {
  const body = GOOD.replace(
    'Text.',
    '![a](./x-plan/mockups/01-a.svg)\n![b](./x-plan/mockups/02-b.svg "title")\n' +
      '[proto](./x-plan/mockups/flow.html#start)\n<img src="x-plan/pic.png">\n' +
      '[doc](./other.md) [web](https://example.com/a.svg) ![remote](https://example.com/b.png) `![c](./nope.svg)`',
  )
  const seen: string[] = []
  const exists = (p: string): boolean => {
    seen.push(p)
    return p.endsWith('01-a.svg')
  }
  // The contact-sheet rules are tested below.
  const out = messages(body, exists).filter((m) => !/sheet/.test(m))
  assert.deepEqual(
    out.map((m) => m.replace(/^\d+: /, '')),
    [
      './x-plan/mockups/02-b.svg does not exist',
      './x-plan/mockups/flow.html#start does not exist',
      'x-plan/pic.png does not exist',
    ],
  )
  assert.ok(seen.includes(path.join('docs/plans', 'x-plan/mockups/01-a.svg')))
  assert.ok(!seen.some((p) => p.includes('other.md') || p.includes('example.com') || p.includes('nope')))
})

test('linked mockups must come from the mockup kit, drawn with the current tokens', () => {
  const body = GOOD.replace('Text.', '![a](./x-plan/mockups/01-a.svg)')
  assert.deepEqual(sheetMessages(GOOD.replace('Text.', SHEET_MD)), [])
  assert.match(messages(body, () => true, () => '<svg/>').join('\n'), /not drawn with scripts\/plans\/mockup-kit/)
  assert.match(messages(body, () => true, () => '<svg><!-- mockup-kit tokens:000000000000 --></svg>').join('\n'), /drawn with theme tokens 000000000000, now [0-9a-f]{12}: regenerate/)
  assert.equal(mockupProblem('a.svg', KIT_SVG), null)
  // An SVG outside a mockups/ folder (a diagram export, say) is only checked for existence.
  assert.deepEqual(messages(GOOD.replace('Text.', '![d](./x-plan/diagram.svg)'), () => true, () => '<svg/>'), [])
})

test('a new companion must open with ## Summary; § references in it are not checked', () => {
  const file = `docs/plans/x-plan/${FORMAT_START}-bam.md`
  assert.deepEqual(checkText(file, 'companion', companion('Changes §42.')), [])
  const bad = checkText(file, 'companion', '# t\n\n## Findings\n\n## Summary\n')
  assert.equal(bad.length, 1)
  assert.match(bad[0].message, /opens with `## Summary`/)
  assert.equal(checkText(file, 'companion', '# t\n\nno headings').length, 1)
})

const companionMessages = (text: string): string[] =>
  checkText(`docs/plans/x-plan/${FORMAT_START}-bam.md`, 'companion', text).map((p) => p.message)

test('plan parts: each opens with its marker and banner', () => {
  assert.match(messages(GOOD.replace(HUMAN, '\n')).join('\n'), /must be followed by `<!-- plan-part: human -->`/)
  assert.match(messages(GOOD.replace(PRECISION, '')).join('\n'), /precision part must open with/)
  assert.match(messages(GOOD.replace(`## Overview\n${HUMAN}`, `## Overview\n\nIntro.\n\n${HUMAN}`)).join('\n'), /must be the first line after `## Overview`/)
  assert.match(messages(GOOD.replace('> **Human part', '> **For people')).join('\n'), /human part's banner/)
  assert.match(messages(GOOD.replace('> **Precision part', 'Implement this.')).join('\n'), /precision part's banner/)
  // The precision marker above the rule, or after `## 1.`.
  assert.match(messages(GOOD.replace(`\n---\n\n${PRECISION}`, `\n${PRECISION}\n---\n`)).join('\n'), /after the Overview's closing `---` rule/)
  assert.match(messages(GOOD.replace(PRECISION, '').replace('Text.', `Text.\n\n${PRECISION}`)).join('\n'), /must sit between/)
  assert.match(messages(GOOD.replace('Text.', `Text.\n\n${HUMAN_MARKER}`)).join('\n'), /more than one `<!-- plan-part: human -->`/)
  // A marker inside a code fence does not count.
  assert.match(messages(GOOD.replace(PRECISION, '```\n' + PRECISION + '```\n')).join('\n'), /precision part must open with/)
})

test('companion parts: Summary is human, findings are precision', () => {
  assert.deepEqual(companionMessages(companion('One paragraph.')), [])
  assert.match(companionMessages(companion('x').replace(HUMAN, '\n')).join('\n'), /`## Summary` must be followed by/)
  assert.match(companionMessages(companion('x').replace(PRECISION, '')).join('\n'), /before "## Findings"/)
})

test('legacy plans and old companions need no markers', () => {
  assert.equal(classify('x-plan/2026-11-19-al.md', '## Summary\n'), 'skip')
  assert.deepEqual(checkText('docs/plans/x-plan.md', 'skip', '## Overview\n'), [])
})

test('a bare § on a line that names another plan is flagged, with the explicit form suggested', () => {
  const out = messages(GOOD.replace('See §2 and §2.1.', 'This follows locality-plan.md, so see §2.'))
  assert.equal(out.length, 1)
  assert.match(out[0], /bare §2 on a line that names locality-plan: write `locality-plan §2`/)
  // The same with a link, a subtask, an RFC, and the plan named in a code span.
  for (const line of ['[the locality plan](./locality-plan.md) says so (§2).', 'trust_tasks_subtask has it; see §2.', 'RFC 9110 covers it; §2 here does not.', 'As `locality-plan.md` says; §2.']) {
    const m = messages(GOOD.replace('See §2 and §2.1.', line))
    if (line.includes('here')) assert.deepEqual(m, [], line)
    else assert.equal(m.length, 1, line)
  }
})

test('the explicit local forms are accepted on a line that names another plan', () => {
  for (const line of [
    "locality-plan §2.1 and this plan's §2 agree.",
    'locality-plan §2.1 and §2 of this plan agree.',
    "locality-plan §2.1 and the plan's §2 agree.",
    'locality-plan §2.1 agrees with §2 above.',
  ]) {
    assert.deepEqual(messages(GOOD.replace('See §2 and §2.1.', line)), [], line)
  }
})

test('the plan’s own name and folder are not another document', () => {
  const own = GOOD.replace('See §2 and §2.1.', 'The mockups in [x-plan/mockups](./x-plan/mockups/) follow §2.')
  assert.deepEqual(messages(own), [])
  assert.deepEqual(namedDocuments('see x-plan.md and §2', ['x-plan']), [])
  assert.deepEqual(namedDocuments('see [a](./locality-plan.md), `rooms_subtask.md` and RFC 6189', ['x-plan']).sort(), ['RFC 6189', 'locality-plan', 'rooms_subtask'])
})

test('a link or document name split from its § by a line break is still another document’s', () => {
  const split = GOOD.replace('See §2 and §2.1.', 'See [the locality\nplan](./locality-plan.md) §9 and\n[`locality-plan.md`](./locality-plan.md)\n§9.2, then locality-plan\n§8.')
  assert.deepEqual(messages(split), [])
  const refs = sectionRefs('a [b](./locality-plan.md)\n§9.2 c\n', ['x-plan'])
  assert.deepEqual(refs.map((r) => [r.line, r.external]), [[2, true]])
  // A bare § opening the line after one that names a plan is ambiguous too.
  assert.match(messages(GOOD.replace('See §2 and §2.1.', 'This is what locality-plan.md describes.\n(§2) applies.')).join('\n'), /bare §2/)
})

test('ranges and lists inherit the document of their first reference', () => {
  assert.deepEqual(messages(GOOD.replace('See §2 and §2.1.', 'See `locality-plan.md` §5.1–§5.4, locality-plan §9.1, §9.2 and §9.3.')), [])
  assert.deepEqual(messages(GOOD.replace('See §2 and §2.1.', 'See locality-plan.md §5.1–5.4.')), [])
  // A local range is checked at both ends.
  assert.deepEqual(
    messages(GOOD.replace('See §2 and §2.1.', 'See §1–§3.')).map((m) => m.replace(/^\d+: /, '')),
    ['§3 does not match any numbered heading in this file'],
  )
  assert.deepEqual(messages(GOOD.replace('See §2 and §2.1.', 'See §1–2.')), [])
})

test('companions: bare § means the parent plan, but ambiguity is still flagged', () => {
  assert.deepEqual(companionMessages(companion('Changes plan §4 and §99; locality-plan §2.1 and plan §7.')), [])
  assert.deepEqual(companionMessages(companion('In x-plan, §4 changed.')), []) // the parent plan's own name
  const out = companionMessages(companion('`locality-plan/2026-07-20-bam.md` §8.5 is one line; §4.4 says nothing.'))
  assert.equal(out.length, 1)
  assert.match(out[0], /bare §4.4 .* "plan §4.4" for the parent plan's/)
})

test('run: walks docs/plans, skips legacy files, reports problems with repo-relative paths', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'check-plans-'))
  try {
    const plans = path.join(root, 'docs', 'plans')
    fs.mkdirSync(path.join(plans, 'good-plan', 'mockups'), { recursive: true })
    fs.writeFileSync(path.join(plans, 'good-plan', 'mockups', '01-a.svg'), KIT_SVG)
    fs.writeFileSync(path.join(plans, 'good-plan', 'mockups', 'sheet.png'), 'png')
    fs.writeFileSync(
      path.join(plans, 'good-plan', 'mockups', 'sheet.manifest.json'),
      JSON.stringify(sheetManifest('docs/plans/good-plan/mockups', { '01-a.svg': KIT_SVG }, sha256('png'), 3)),
    )
    fs.writeFileSync(path.join(plans, 'good-plan.md'), GOOD.replace('Text.', '![1. A](./good-plan/mockups/sheet.png) [01-a.svg](./good-plan/mockups/01-a.svg)'))
    fs.writeFileSync(path.join(plans, 'legacy-plan.md'), '# Legacy\n\n## 1. Overview\n\n§99 and ![x](./missing.svg)\n')
    fs.writeFileSync(path.join(plans, 'CLAUDE.md'), '## Overview\n\n§99\n')
    fs.writeFileSync(path.join(plans, 'bad-plan.md'), GOOD.replace('See §2', 'See §8'))
    fs.mkdirSync(path.join(plans, 'bad-plan'))
    fs.writeFileSync(path.join(plans, 'bad-plan', '2026-01-01-al.md'), 'old, no summary')
    fs.writeFileSync(path.join(plans, 'bad-plan', `${FORMAT_START}-bam.md`), '# t\n\n## Findings\n')
    fs.writeFileSync(path.join(plans, 'good-plan', `${FORMAT_START}-bam.md`), companion('Fine.'))

    const all = run(root)
    assert.equal(all.checked.length, 4)
    assert.deepEqual(
      all.problems.map((p) => p.file).sort(),
      [path.join('docs/plans/bad-plan.md'), path.join('docs/plans/bad-plan', `${FORMAT_START}-bam.md`)].sort(),
    )

    const one = run(root, [path.join(plans, 'good-plan.md'), path.join(plans, 'legacy-plan.md')])
    assert.equal(one.checked.length, 1)
    assert.deepEqual(one.problems, [])
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

test('a linked mockup must draw, assume or declare why it omits its header title, tab bar and primary button', () => {
  const kit = `<!-- mockup-kit tokens:${fingerprint()} -->`
  assert.match(mockupProblem('a.svg', `<svg>${kit}</svg>`) ?? '', /does not record its header title, tab bar and primary button/)
  assert.match(mockupProblem('a.svg', `<svg>${kit}<!-- mockup-chrome: title=drawn primary=drawn --></svg>`) ?? '', /says nothing about its tabBar/)
  assert.match(mockupProblem('a.svg', `<svg>${kit}<!-- mockup-chrome: title=drawn tabBar=omitted primary=drawn --></svg>`) ?? '', /omits its tabBar without saying why/)
  assert.match(mockupProblem('a.svg', `<svg>${kit}<!-- mockup-chrome: title=drawn tabBar=omitted primary=drawn --><!-- mockup-omits tabBar:   --></svg>`) ?? '', /without saying why/)
  assert.equal(mockupProblem('a.svg', `<svg>${kit}<!-- mockup-chrome: title=assumed tabBar=drawn primary=drawn --></svg>`), null)
})

test('contact sheet: a file that links mockups embeds a current sheet.png and links every SVG', () => {
  const ok = GOOD.replace('Text.', SHEET_MD)
  assert.deepEqual(sheetMessages(ok), [])
  // Linked with an <img> or a plain link counts the same; a title on the image is allowed.
  assert.deepEqual(sheetMessages(GOOD.replace('Text.', '![1. A](x-plan/mockups/sheet.png "all screens")\n<img src="./x-plan/mockups/01-a.svg">')), [])
})

test('contact sheet: missing sheet.png', () => {
  const f = sheetFs()
  delete f.files[path.join('docs/plans', 'x-plan/mockups/sheet.png')]
  const out = sheetMessages(GOOD.replace('Text.', SHEET_MD), f).join('\n')
  assert.match(out, /x-plan\/mockups\/sheet\.png does not exist: the contact sheet is what reviewers see; generate it with `node --experimental-strip-types scripts\/plans\/mockup-kit\/kit\.ts sheet docs\/plans\/x-plan\/mockups`/)
  // Linking only an SVG still asks for the sheet.
  assert.match(sheetMessages(GOOD.replace('Text.', '[01-a.svg](./x-plan/mockups/01-a.svg)'), f).join('\n'), /sheet\.png does not exist/)
})

test('contact sheet: missing embed, alt text that does not list the screens, an unlinked SVG', () => {
  assert.match(sheetMessages(GOOD.replace('Text.', '[01-a.svg](./x-plan/mockups/01-a.svg)')).join('\n'), /embed the contact sheet for x-plan\/mockups: `!\[<the screens/)
  // A plain link to the sheet is not an embed.
  assert.match(sheetMessages(GOOD.replace('Text.', '[sheet](./x-plan/mockups/sheet.png) [01-a.svg](./x-plan/mockups/01-a.svg)')).join('\n'), /embed the contact sheet/)
  const two = sheetFs({ '01-a.svg': KIT_SVG, '02-b.svg': KIT_SVG })
  const both = '[01-a.svg](./x-plan/mockups/01-a.svg) [02-b.svg](./x-plan/mockups/02-b.svg)'
  assert.deepEqual(sheetMessages(GOOD.replace('Text.', `![1. A; 2. B](./x-plan/mockups/sheet.png)\n${both}`), two), [])
  assert.match(sheetMessages(GOOD.replace('Text.', `![Mockups](./x-plan/mockups/sheet.png)\n${both}`), two).join('\n'), /alt text lists 1 screen\(s\), but x-plan\/mockups has 2/)
  assert.match(sheetMessages(GOOD.replace('Text.', `![](./x-plan/mockups/sheet.png)\n${both}`), two).join('\n'), /alt text lists 0 screen/)
  assert.match(sheetMessages(GOOD.replace('Text.', '![1. A; 2. B](./x-plan/mockups/sheet.png) [01-a.svg](./x-plan/mockups/01-a.svg)'), two).join('\n'), /not linked: 02-b\.svg/)
})

test('contact sheet: a stale sheet fails with the regeneration command; no browser is needed', () => {
  const md = GOOD.replace('Text.', SHEET_MD)
  const stale = (f: ReturnType<typeof sheetFs>): string => sheetMessages(md, f).join('\n')
  const changed = sheetFs()
  changed.files[path.join('docs/plans', 'x-plan/mockups/01-a.svg')] = KIT_SVG.replace('</svg>', '<text>new</text></svg>')
  assert.match(stale(changed), /x-plan\/mockups\/sheet\.png is stale \(01-a\.svg changed\): regenerate it with `node --experimental-strip-types scripts\/plans\/mockup-kit\/kit\.ts sheet docs\/plans\/x-plan\/mockups` and commit it with the SVGs/)
  assert.match(stale(sheetFs(undefined, (m) => (m.tokens = '000000000000'))), /stale \(theme tokens 000000000000, now [0-9a-f]{12}\)/)
  assert.match(stale(sheetFs(undefined, (m) => (m.layout = 0))), /stale \(sheet layout 0, now 1\)/)
  assert.match(stale(sheetFs(undefined, (m) => (m.sheet.sha256 = 'f'.repeat(64)))), /sheet\.png is not the image the manifest describes/)
  assert.match(stale(sheetFs(undefined, (m) => (m.svgs['00-gone.svg'] = 'x'))), /00-gone\.svg is on it but no longer in the folder/)
  const added = sheetFs()
  const io = { ...added.io, list: () => ['01-a.svg', '02-b.svg'] }
  added.files[path.join('docs/plans', 'x-plan/mockups/02-b.svg')] = KIT_SVG
  assert.match(sheetMessages(GOOD.replace('Text.', '![1. A; 2. B](./x-plan/mockups/sheet.png) [01-a.svg](./x-plan/mockups/01-a.svg) [02-b.svg](./x-plan/mockups/02-b.svg)'), { ...added, io }).join('\n'), /stale \(02-b\.svg is not on it\)/)
  const noManifest = sheetFs()
  delete noManifest.files[path.join('docs/plans', 'x-plan/mockups/sheet.manifest.json')]
  assert.match(stale(noManifest), /sheet\.manifest\.json is missing or unreadable: regenerate it/)
})

test('contact sheet: legacy plans and files without mockups are not asked for one', () => {
  assert.deepEqual(checkText('docs/plans/x-plan.md', 'skip', '# Legacy\n\n![a](./x-plan/mockups/01-a.svg)\n'), [])
  assert.deepEqual(sheetMessages(GOOD.replace('Text.', '[web](https://example.com/mockups/01-a.svg)')), [])
})

// ---- tiers, lanes and upstream asks (opt-in by marker) ----

const FINDINGS = '## VTI-01\n\nVTI-Q8 and VTI-Q9 are open questions.\n'
const tfs = { exists: (p: string): boolean => p === 'docs/VTI_UPSTREAM_FINDINGS.md' || true, read: (p: string): string => (p === 'docs/VTI_UPSTREAM_FINDINGS.md' ? FINDINGS : KIT_SVG) }

const OVERVIEW_OK = 'Overview text.\n\n**Open decisions**\n\n| Question | Recommendation | Who decides | By when |\n|---|---|---|---|\n| q | r | w | d |\n\n**Decisions made**\n\n| Decision | Who | When | Why |\n|---|---|---|---|\n| None yet | | | |\n'

const ZERO = `### 7.0 Tiers, lanes and order

| Tier | Exit criterion | Demo or test |
|---|---|---|
| P0 | works alone | demo A |
| P1 | works alone, richer | demo B |
| P2 | works alone, richest | demo C |

| Lane | Owner | Steps |
|---|---|---|
| Core | bam | 7.1, 7.2 |

\`\`\`mermaid
flowchart LR
    s1[7.1] --> s2[7.2]
    style s1 stroke-width:4px
\`\`\`

| PR n of N | Step | Tier | Base | Can start after |
|---|---|---|---|---|
| 1 of 2 | 7.1 | P0 | feat/x | none |
| 2 of 2 | 7.2 | P1 | PR 1 | PR 1 |
`

const STEPS = `${ZERO}
### 7.1 First step (P0)

**Owner:** bam

Do it. **Fallback:** none needed.

### 7.2 Second step (P1)

**Owner:** bam

Needs VTI-Q8.

**Fallback:** do it locally.
`

const ASKS = `## 10. Upstream asks and blocked on whom

| Ask | Id | Blocks (step, tier) | Fallback meanwhile |
|---|---|---|---|
| a thing | VTI-Q8 | 7.2, P1 | do it locally |
`

const FILLER = (a: number, b: number): string => Array.from({ length: b - a + 1 }, (_, i) => `## ${a + i}. Section\n\nText.\n\n`).join('')
const tiered = (steps = STEPS, asks = ASKS, overview = OVERVIEW_OK, marker = TIERS_MARKER): string =>
  plan(`${FILLER(1, 6)}## 7. Steps and acceptance criteria\n\n${steps}\n${FILLER(8, 9)}${asks}`, overview).replace('**Status:** Draft.\n', `**Status:** Draft.\n${marker}\n`)
const tmsgs = (text: string): string[] => checkText('docs/plans/x-plan.md', 'plan', text, tfs.exists, tfs.read).map((p) => p.message)

test('tiers: a plan with the marker and the full format passes', () => {
  assert.deepEqual(tmsgs(tiered()), [])
})

test('tiers: without the marker none of the new rules apply (existing plans keep passing)', () => {
  assert.deepEqual(tmsgs(plan(`${FILLER(1, 6)}## 7. Steps\n\nSee VTI-Q404.\n\n### 7.1 A step\n`)), [])
})

test('tiers: §7 must open with 7.0, hold tiers, lanes, graph and stack table', () => {
  const noZero = tmsgs(tiered(STEPS.replace(ZERO, '')))
  assert.ok(noZero.some((m) => m.includes('### 7.0 Tiers, lanes and order')))
  const noGraph = tmsgs(tiered(STEPS.replace(/```mermaid[\s\S]*?```/, '')))
  assert.ok(noGraph.some((m) => m.includes('mermaid dependency graph')))
  const noLanes = tmsgs(tiered(STEPS.replace('| Lane | Owner | Steps |', '| Lane | Who | Steps |')))
  assert.ok(noLanes.some((m) => m.includes('lanes table')))
  const noStack = tmsgs(tiered(STEPS.replace('| PR n of N |', '| PR |')))
  assert.ok(noStack.some((m) => m.includes('stack table')))
  const noP2 = tmsgs(tiered(STEPS.replace('| P2 | works alone, richest | demo C |\n', '')))
  assert.ok(noP2.some((m) => m.includes('no row for P2')))
})

test('tiers: a step heading needs a tier and an owner', () => {
  assert.ok(tmsgs(tiered(STEPS.replace('First step (P0)', 'First step'))).some((m) => m.includes('must end with its tier')))
  assert.ok(tmsgs(tiered(STEPS.replace('**Owner:** bam\n\nDo it', 'Do it'))).some((m) => m.includes('names no owner')))
})

test('tiers: no step starts after a later-tier step; tiers must agree with the headings', () => {
  const bad = STEPS.replace('| 1 of 2 | 7.1 | P0 | feat/x | none |', '| 1 of 2 | 7.1 | P0 | feat/x | PR 2 |')
  assert.ok(tmsgs(tiered(bad)).some((m) => m.includes('no tier depends on a later tier')))
  const ghost = STEPS.replace('| PR 1 | PR 1 |', '| PR 1 | PR 9 |')
  assert.ok(tmsgs(tiered(ghost)).some((m) => m.includes('PR 9')))
  const mismatch = STEPS.replace('| 2 of 2 | 7.2 | P1 |', '| 2 of 2 | 7.2 | P2 |')
  assert.ok(tmsgs(tiered(mismatch)).some((m) => m.includes('is P1 in its heading but P2')))
  const missingRow = STEPS.replace(/\| 2 of 2 .*\n/, '')
  assert.ok(tmsgs(tiered(missingRow)).some((m) => m.includes('step 7.2 is not in the stack table')))
})

test('tiers: a step that names a VTI id needs a fallback, and the id must be in the asks table', () => {
  assert.ok(tmsgs(tiered(STEPS.replace('**Fallback:** do it locally.', ''))).some((m) => m.includes('no `**Fallback:**`')))
  const unlisted = ASKS.replace('VTI-Q8', 'VTI-Q9')
  assert.ok(tmsgs(tiered(STEPS, unlisted)).some((m) => m.includes('VTI-Q8 is named in §7 but is not in the asks table')))
})

test('tiers: every VTI id the plan names is registered in the findings file', () => {
  const m = tmsgs(tiered(STEPS.replace(/VTI-Q8/g, 'VTI-Q77'), ASKS.replace('VTI-Q8', 'VTI-Q77')))
  assert.ok(m.some((x) => x.startsWith('VTI-Q77 is not registered')))
})

test('tiers: the upstream section and its table are exact, and an ask carries tier and fallback', () => {
  assert.ok(tmsgs(tiered(STEPS, ASKS.replace('Upstream asks and blocked on whom', 'Blocked, and on whom'))).some((m) => m.includes('Upstream asks and blocked on whom')))
  assert.ok(tmsgs(tiered(STEPS, ASKS.replace('| Fallback meanwhile |', '| Fallback meanwhile | Status |').replace('| do it locally |', '| do it locally | open |'))).some((m) => m.includes(ASKS_COLUMNS.join(' | '))))
  assert.ok(tmsgs(tiered(STEPS, ASKS.replace('7.2, P1', '7.2'))).some((m) => m.includes('step and tier')))
  assert.ok(tmsgs(tiered(STEPS, ASKS.replace('| do it locally |', '|  |'))).some((m) => m.includes('fallback')))
})

test('tiers: the Overview needs the decisions register', () => {
  assert.ok(tmsgs(tiered(STEPS, ASKS, 'Overview text.\n')).some((m) => m.includes('Decisions made')))
})

test('tiers: a Decisions made Who cell names the person, never the role', () => {
  const row = (who: string): string => OVERVIEW_OK.replace('| None yet | | | |', `| Use X (D1) | ${who} | 2026-11-25 | because |`)
  assert.deepEqual(tmsgs(tiered(STEPS, ASKS, row('Brendan and Alberto'))), [])
  for (const who of ['the user', 'Product owner (Alberto)', 'the owner']) {
    assert.ok(tmsgs(tiered(STEPS, ASKS, row(who))).some((m) => m.includes('name the person who decided')), who)
  }
  // Only the Who cell is read: the decision's own text may speak of the owner.
  assert.deepEqual(tmsgs(tiered(STEPS, ASKS, OVERVIEW_OK.replace('| None yet | | | |', '| The owner approves (D2) | Brendan | 2026-11-25 | the user asked |'))), [])
})

// Role credits beyond the Who cell: a living plan's text, and dated companions from ROLE_CHECK_START on.
const roleHits = (file: string, kind: 'plan' | 'companion', text: string): number[] =>
  checkText(file, kind, text, () => true, () => KIT_SVG)
    .filter((p) => p.message.includes(ROLE_HINT))
    .map((p) => p.line)
const inPlan = (line: string): number[] => roleHits('docs/plans/x-plan.md', 'plan', plan(`## 1. Scope\n\n${line}\n`))
const NEW_COMPANION = `docs/plans/x-plan/${ROLE_CHECK_START}-bam.md`

test('roles: a phrase crediting a decision, ask or word to a role is flagged in a plan', () => {
  for (const line of [
    'The product owner\'s ask, 2026-11-23.',
    'Decided with the product owner on 2026-11-23.',
    'Shipped on the product owner\'s word.',
    'Decided with the user on 2026-11-23.',
    'This was suggested by the user.',
    'Kept on the user\'s word.',
    'Applied on the owner\'s word.',
    'Decided (the user, 2026-11-25).',
    'Alberto, as product owner, chose it.',
  ]) {
    assert.equal(inPlan(line).length, 1, line)
  }
  const m = checkText('docs/plans/x-plan.md', 'plan', plan('## 1. Scope\n\nDecided with the product owner.\n'), () => true, () => KIT_SVG)
  assert.ok(m[0].message.includes('name the person, e.g. Brendan or Alberto') && m[0].message.includes('Collaborative plan branches'))
})

test('roles: the product\'s owner and the app\'s user, quoted or backticked phrases are not flagged', () => {
  for (const line of [
    'The owner\'s agent signs the request.',
    'The user taps Approve and the owner is notified.',
    'The name is confirmed by the user before it is stored.',
    '"the product owner" in Alberto\'s files means Alberto.',
    'The old text said “the product owner” throughout.',
    'Write a name, not `the product owner`.',
  ]) {
    assert.deepEqual(inPlan(line), [], line)
  }
  // A fenced block is not prose.
  assert.deepEqual(inPlan('```text\nDecided with the product owner.\n```'), [])
})

test('roles: a Who / Owner / Decided by / By cell that is just a role is flagged, in any table', () => {
  const table = (col: string, v: string): string => `| Question | ${col} |\n|---|---|\n| Q1 | ${v} |`
  for (const [col, v] of [['Owner', 'the user'], ['Who', 'The owner'], ['Decided by', '**the user**'], ['By', 'Product owner (the user)'], ['Owner', 'Product owner']]) {
    assert.equal(inPlan(table(col, v)).length, 1, `${col}: ${v}`)
  }
  assert.deepEqual(inPlan(table('Owner', 'Alberto')), [])
  assert.deepEqual(inPlan(table('Answer', 'the user')), []) // not a credit column
})

test('roles: companions are checked only from ROLE_CHECK_START on; allowlisted plans are exempt', () => {
  const body = companion('Decided (the user, as product owner, 2026-11-25).\n\n| Item | Owner |\n|---|---|\n| apply | the user |\n')
  assert.equal(roleHits(NEW_COMPANION, 'companion', body).length, 2)
  assert.deepEqual(roleHits('docs/plans/x-plan/2026-11-22-al.md', 'companion', companion('The product owner read the plan.')), [])
  assert.deepEqual(roleHits('docs/plans/x-plan/2026-11-25-bam.md', 'companion', companion('The product owner read the plan.')), [])
  assert.ok(ROLE_CREDIT_ALLOW.size > 0)
  const allowed = [...ROLE_CREDIT_ALLOW][0]
  assert.deepEqual(roleHits(allowed, 'plan', plan('## 1. Scope\n\nDecided with the product owner.\n')), [])
})

test('roles: a tiers Who cell that names a role is reported once', () => {
  const row = OVERVIEW_OK.replace('| None yet | | | |', '| Use X (D1) | the user | 2026-11-25 | decided with the product owner |')
  const m = tmsgs(tiered(STEPS, ASKS, row)).filter((x) => x.includes(ROLE_HINT))
  assert.equal(m.length, 1)
  assert.ok(m[0].includes('name the person who decided'))
})

// Flow walkthroughs (docs/plans/CLAUDE.md, "Flow walkthroughs").

const UX = '## 1. Scope\n\nText.\n\n## 2. UX: screens, states, copy, accessibility\n\nThe connect screen.\n\n'
const ALT = '**Alternate states:** empty none, because the list is never empty · error A2e · waiting A1w · expired A2x · cancel A1c · permission denied A1p\n'
const FLOW_HEAD = '#### Flow A: Connect an agent\n\n**Who:** the holder\n**Entry:** My Agent, "Connect an agent"\n**Preconditions:** onboarded, online\n\n'
const FRAMES =
  '| Frame | Screen | Sees | Does | System does | Next | Step, test |\n|---|---|---|---|---|---|---|\n' +
  '| A1 | [01 connect](./x-plan/mockups/01-a.svg) | "Connect an agent" | taps Scan | opens the camera | A2 | 7.1, ConnectAgent.test.tsx |\n' +
  '| A2 | scanner | "Point at the code" | scans | sends the request | end | 7.2, e2e connect |\n'
const VIDEO = '**Video:** [connect prototype](https://example.org/v/1), kept by the project\'s plans folder, recorded 2026-12-10\n\n'
const TRANSCRIPT =
  '| Time | Frame | Sees | Does | System does | Step, test |\n|---|---|---|---|---|---|\n' +
  '| 0:00 | A1 | "Connect an agent" | taps Scan | opens the camera | 7.1, ConnectAgent.test.tsx |\n' +
  '| 0:07 | A2 | Face ID prompt | looks at the phone | unlocks the key | 7.2, devices run |\n'
const walk = (flow: string): string => `## 3. Flow walkthroughs\n\n${flow}`
const wmsgs = (body: string, walkthrough = '', file = 'docs/plans/x-plan.md'): string[] =>
  checkText(file, 'plan', plan(body, undefined, walkthrough), () => true, () => KIT_SVG).map((p) => p.message).filter((m) => !m.startsWith('user stories:') && /walkthrough|flow|frame|transcript|alternate|video/i.test(m))

test('walkthroughs: a UI plan with a frames table, its fields and its alternate states passes', () => {
  assert.deepEqual(wmsgs(UX + walk(FLOW_HEAD + FRAMES + '\n' + ALT)), [])
})

test('walkthroughs: a UI plan without a walkthrough fails, whichever signal says it has UI', () => {
  for (const [why, body] of [
    ['UX section', UX],
    ['mockups link', '## 1. Scope\n\nSee [01](./x-plan/mockups/01-a.svg).\n'],
    ['marker', '## 1. Scope\n\nText.\n'],
  ]) {
    const text = why === 'marker' ? plan(body, undefined, '').replace('**Status:** Draft.', `**Status:** Draft.\n${UI_MARKER}`) : plan(body, undefined, '')
    const m = checkText('docs/plans/x-plan.md', 'plan', text, () => true, () => KIT_SVG).map((p) => p.message)
    assert.ok(m.some((x) => x.includes('no walkthrough')), why)
  }
})

test('walkthroughs: a plan with no UI signal, or a UX section marked not applicable, is not asked for one', () => {
  assert.deepEqual(wmsgs('## 1. Scope\n\nText.\n'), [])
  assert.deepEqual(wmsgs('## 1. Scope\n\nText.\n\n## 2. UX: screens\n\nNot applicable: no screens change.\n'), [])
})

test('walkthroughs: "Flow walkthroughs: not applicable, because …" exempts a plan, but only with a reason', () => {
  assert.deepEqual(wmsgs(UX, 'Flow walkthroughs: not applicable, because the screens only change colour.\n'), [])
  assert.deepEqual(wmsgs(UX, '**Flow walkthroughs:** not applicable, because nothing a person does changes.\n'), [])
  assert.ok(wmsgs(UX, 'Flow walkthroughs: not applicable.\n').some((m) => m.includes('no walkthrough')))
})

test('walkthroughs: allowlisted plans are exempt, and the list is not empty', () => {
  assert.ok(FLOW_WALKTHROUGH_ALLOW.size > 0)
  assert.deepEqual(wmsgs(UX, '', [...FLOW_WALKTHROUGH_ALLOW][0]), [])
})

test('walkthroughs: a section with no flow, a flow with no frames, and missing fields fail', () => {
  assert.ok(wmsgs(UX + walk('Text only.\n')).some((m) => m.includes('names no flow')))
  const m = wmsgs(UX + walk('#### Flow A: Connect\n\nThe person connects an agent.\n'))
  assert.ok(m.some((x) => x.includes('needs `**Who:**`, `**Entry:**`, `**Preconditions:**`')))
  assert.ok(m.some((x) => x.includes('has no frames')))
  assert.ok(m.some((x) => x.includes('**Alternate states:**')))
})

test('walkthroughs: every frame names what is seen, done and next, and the step and test behind it', () => {
  const bad = FRAMES.replace('| 7.2, e2e connect |', '| TBD |').replace('| "Connect an agent" | taps Scan |', '| | taps Scan |')
  const m = wmsgs(UX + walk(FLOW_HEAD + bad + '\n' + ALT))
  assert.ok(m.some((x) => x.startsWith('frame A1: say what the person sees')))
  assert.ok(m.some((x) => x.startsWith('frame A2: name the step')))
})

test('walkthroughs: the alternate states line accounts for each state', () => {
  assert.deepEqual(ALTERNATE_STATES, ['empty', 'error', 'waiting', 'expired', 'cancel', 'permission'])
  const m = wmsgs(UX + walk(FLOW_HEAD + FRAMES + '\n**Alternate states:** error A2e · cancel A1c\n'))
  assert.ok(m.some((x) => x.includes('does not account for empty, waiting, expired, permission')))
})

test('walkthroughs: a video with a timestamped transcript passes; without the transcript, the keeper or m:ss times it fails', () => {
  assert.deepEqual(wmsgs(UX + walk(FLOW_HEAD + VIDEO + TRANSCRIPT + '\n' + ALT)), [])
  assert.ok(wmsgs(UX + walk(FLOW_HEAD + VIDEO + ALT)).some((m) => m.includes('a video needs a transcript')))
  assert.ok(wmsgs(UX + walk(FLOW_HEAD + TRANSCRIPT + '\n' + ALT)).some((m) => m.includes('needs a `**Video:**` line')))
  assert.ok(wmsgs(UX + walk(FLOW_HEAD + '**Video:** [v](https://example.org/v)\n\n' + TRANSCRIPT + '\n' + ALT)).some((m) => m.includes('kept by')))
  assert.ok(wmsgs(UX + walk(FLOW_HEAD + VIDEO + TRANSCRIPT.replace('| 0:07 |', '| 7s |') + '\n' + ALT)).some((m) => m.includes('must read m:ss')))
})

test('walkthroughs: a flow whose screens are unchanged links the walkthrough it reuses', () => {
  assert.deepEqual(wmsgs(UX + walk('#### Flow B: Revoke an agent\n\n**Unchanged from:** [agent-connect-plan Flow C](./agent-connect-plan.md#flow-c-revoke)\n')), [])
})

// User stories (docs/plans/CLAUDE.md, "User stories").

const STORIES =
  '### 1.1 User stories\n\n**Personas:** holder: a person with the app who connects their own agent.\n\n' +
  `| ${STORY_COLUMNS.join(' | ')} |\n|---|---|---|---|---|---|---|\n` +
  '| US-1 | holder | As a holder, I want to connect my agent, so that it can act for me | P0 | The agent shows as connected | A | 7.1, ConnectAgent.test.tsx |\n' +
  '| US-2 | holder | As a holder, I want to know when the connection is lost mid-scan, so that I can retry | P0 | An error with Try again | A2e | 7.2, e2e connect |\n' +
  '| US-3 | holder | As a holder, I want to connect a second agent, so that each device has one | P2 | Two agents listed | A | not claimed, because P2 is not built yet |\n'
const STORY_UX = UX.replace('## 1. Scope\n\nText.\n\n', `## 1. Scope\n\nText.\n\n${STORIES}\n`)
const STORY_FLOW = FLOW_HEAD.replace('**Preconditions:** onboarded, online\n', '**Preconditions:** onboarded, online\n**Stories:** US-1, US-2, US-3\n')
const FRAMES_E = FRAMES + '| A2e | scanner, error | "Connection lost" | taps Try again | retries | A2 | 7.2, e2e connect |\n'
const storyText = (body: string): string => plan(body, undefined, '')
const smsgs = (body: string, file = 'docs/plans/x-plan.md'): string[] =>
  checkText(file, 'plan', storyText(body), () => true, () => KIT_SVG).map((p) => p.message).filter((m) => m.startsWith('user stories:'))
const GOOD_STORIES = STORY_UX + walk(STORY_FLOW + FRAMES_E + '\n' + ALT)

test('user stories: a UI plan whose stories and flows trace both ways passes, with the walkthrough rules too', () => {
  // The contact-sheet rules (tested above) are left out: the fixture's frame links a mockup without a sheet.
  const all = checkText('docs/plans/x-plan.md', 'plan', storyText(GOOD_STORIES), () => true, () => KIT_SVG).map((p) => p.message)
  assert.deepEqual(all.filter((m) => !/sheet/.test(m)), [])
})

test('user stories: a UI plan without a stories section fails; with no UI signal it is not asked for one', () => {
  const m = smsgs(UX + walk(STORY_FLOW.replace('**Stories:** US-1, US-2, US-3\n', '') + FRAMES_E + '\n' + ALT))
  assert.equal(m.length, 1)
  assert.match(m[0], /user-facing flow .* but no stories: add a numbered "User stories" section/)
  assert.deepEqual(smsgs('## 1. Scope\n\nText.\n'), [])
})

test('user stories: "User stories: not applicable, because …" exempts a plan, but only with a reason; so does a walkthrough not applicable', () => {
  const noStories = UX + walk(STORY_FLOW + FRAMES_E + '\n' + ALT)
  assert.deepEqual(smsgs(noStories + '\nUser stories: not applicable, because the flow is unchanged for every person.\n'), [])
  assert.ok(smsgs(noStories + '\nUser stories: not applicable.\n').some((m) => m.includes('no stories')))
  assert.deepEqual(smsgs(UX + '\n' + NOT_APPLICABLE), [])
})

test('user stories: allowlisted plans are exempt, and the list is not empty', () => {
  assert.ok(USER_STORIES_ALLOW.size > 0)
  assert.deepEqual(smsgs(UX, [...USER_STORIES_ALLOW][0]), [])
})

test('user stories: a story without a flow, or naming a flow or frame the walkthrough lacks, fails', () => {
  const none = smsgs(GOOD_STORIES.replace('| P0 | The agent shows as connected | A |', '| P0 | The agent shows as connected | |'))
  assert.ok(none.some((m) => m.includes('US-1 names no flow')))
  const unknown = smsgs(GOOD_STORIES.replace('| An error with Try again | A2e |', '| An error with Try again | C, A9 |'))
  assert.ok(unknown.some((m) => m.includes('US-2 names flow "C", which is not a flow or frame')))
  assert.ok(unknown.some((m) => m.includes('US-2 names flow "A9"')))
  // "Flow A" and a parenthetical note are read as the id A.
  assert.deepEqual(smsgs(GOOD_STORIES.replace('| The agent shows as connected | A |', '| The agent shows as connected | Flow A (main path) |')), [])
})

test('user stories: a flow that cites no story, or a story not in the table, fails', () => {
  const m = smsgs(GOOD_STORIES.replace('**Stories:** US-1, US-2, US-3\n', ''))
  assert.ok(m.some((x) => x.includes('flow "Flow A: Connect an agent" cites no story')))
  const ghost = smsgs(GOOD_STORIES.replace('**Stories:** US-1, US-2, US-3', '**Stories:** US-1, US-9'))
  assert.ok(ghost.some((x) => x.includes('cites US-9, not in the stories table')))
})

test('user stories: ids are US-n and unique; a dropped story keeps its row and is not traced', () => {
  const dup = smsgs(GOOD_STORIES.replace('| US-3 |', '| US-2 |'))
  assert.ok(dup.some((m) => m.includes('US-2 is used twice')))
  assert.ok(smsgs(GOOD_STORIES.replace('| US-3 |', '| S3 |')).some((m) => m.includes('story id "S3" must read US-<n>')))
  const dropped = GOOD_STORIES.replace(
    '| US-3 | holder | As a holder, I want to connect a second agent, so that each device has one | P2 | Two agents listed | A | not claimed, because P2 is not built yet |',
    '| US-3 | holder | Connect a second agent | dropped | Dropped 2026-12-15: one agent per holder | — | — |',
  )
  assert.deepEqual(smsgs(dropped), [])
  // A flow that cites only a dropped story cites no live story.
  assert.ok(smsgs(dropped.replace('**Stories:** US-1, US-2, US-3', '**Stories:** US-3')).some((m) => m.includes('cites no story')))
})

test('user stories: each live story has the As a / I want / so that form, a tier, an acceptance and a step or "not claimed" with a reason', () => {
  const row = (cells: string): string[] =>
    smsgs(GOOD_STORIES.replace('| US-1 | holder | As a holder, I want to connect my agent, so that it can act for me | P0 | The agent shows as connected | A | 7.1, ConnectAgent.test.tsx |', `| US-1 | ${cells} |`))
  assert.ok(row('holder | Connect my agent | P0 | Connected | A | 7.1, t').some((m) => m.includes('"As a <persona>, I want <goal>, so that <reason>"')))
  assert.ok(row('holder | As a holder, I want x, so that y | P3 | Connected | A | 7.1, t').some((m) => m.includes('tier "P3"')))
  assert.ok(row('holder | As a holder, I want x, so that y | P0 | | A | 7.1, t').some((m) => m.includes('acceptance sentence')))
  assert.ok(row(' | As a holder, I want x, so that y | P0 | Connected | A | 7.1, t').some((m) => m.includes('name the persona')))
  assert.ok(row('holder | As a holder, I want x, so that y | P0 | Connected | A | TBD').some((m) => m.includes('"Step / test"')))
  assert.ok(row('holder | As a holder, I want x, so that y | P0 | Connected | A | not claimed').some((m) => m.includes('needs its reason')))
  assert.ok(row('holder | As a holder, I want x, so that y | P0 | Connected | A | an e2e test').some((m) => m.includes('names no step id')))
})

test('user stories: a personas line and the table are required', () => {
  assert.ok(smsgs(GOOD_STORIES.replace('**Personas:** holder', 'holder')).some((m) => m.includes('**Personas:**')))
  assert.ok(smsgs(GOOD_STORIES.replace('| Step / test |', '| Step |')).some((m) => m.includes('add the table')))
})

test('user stories: at least one story names a failure or edge state', () => {
  const happy = GOOD_STORIES.replace('I want to know when the connection is lost mid-scan, so that I can retry | P0 | An error with Try again', 'I want to see my agent, so that I trust it | P0 | The agent is listed')
  assert.ok(smsgs(happy).some((m) => m.includes('every story is a happy path')))
  for (const s of ['access revoked mid-action', 'the connection is lost', 'a second device joins', 'the list is empty', 'on first run', 'the camera is denied']) {
    assert.ok(NON_HAPPY.test(s), s)
  }
  assert.ok(!NON_HAPPY.test('As a holder, I want to connect my agent, so that it can act for me'))
})
