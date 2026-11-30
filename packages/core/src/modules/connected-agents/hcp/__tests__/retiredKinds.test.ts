/**
 * No fixture or vector still feeds the pre-§5.1 effect kinds (backlog 5 part 4, HCP-U1R; review 6096127799 on #1130,
 * check 3). §5.1 renamed the old client and use-until kinds, split the old access kind and dropped the old "not
 * signing in" kind (`HCP_EFFECT_KINDS` and its doc comment in `hcp/types.ts`). A source that still sends them would
 * test a VTA that no longer exists. The sweep reads every source, fixture and vector file under `packages/` and `tsp-reference/`, and
 * the old names may appear only where they are deliberately the pre-§5.1 record, listed below with why.
 *
 * The names are built here rather than written out, so this file is not itself a hit.
 */
import { readdirSync, readFileSync } from 'fs'
import { join, relative, sep } from 'path'

import { HCP_EFFECT_KINDS } from '../types'

const OLD = 'hcpGrant'
/** The pre-§5.1 kinds that are gone or renamed (`hcpGrantTerm` kept its name, so it is not one of them). */
const RETIRED_KINDS = ['Client', 'UseUntil', 'Access', 'NotSignIn'].map((tail) => OLD + tail)
const RETIRED = new RegExp(`\\b(${RETIRED_KINDS.join('|')})\\b`, 'g')

const REPO = join(__dirname, '..', '..', '..', '..', '..', '..', '..')
const ROOTS = ['packages', 'tsp-reference']
const SKIP_DIRS = new Set(['node_modules', 'lib', 'build', 'dist', 'coverage', '.git'])
const SWEPT = /\.(ts|tsx|js|jsx|mjs|cjs|json)$/

/** Every swept file under `dir`, repo-relative with `/`. */
const filesUnder = (dir: string, out: string[] = []): string[] => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) filesUnder(join(dir, entry.name), out)
    } else if (entry.isFile() && SWEPT.test(entry.name)) {
      out.push(relative(REPO, join(dir, entry.name)).split(sep).join('/'))
    }
  }
  return out
}

/** Each line of `text` naming a retired kind, with the names it holds. */
const hitsIn = (text: string) =>
  text
    .split('\n')
    .map((line, i) => ({ line: i + 1, text: line, kinds: [...new Set(line.match(RETIRED) ?? [])] }))
    .filter((hit) => hit.kinds.length > 0)

const HCP = 'packages/core/src/modules/connected-agents/hcp'
/** Where an old name is the pre-§5.1 record on purpose, and the only names allowed there. */
const DELIBERATE: Record<string, { kinds: string[]; why: string; comment?: true }> = {
  [`${HCP}/__tests__/approveView.test.ts`]: {
    kinds: [OLD + 'NotSignIn'],
    why: 'an older VTA still sending the retired effect: its summary is a row, and Keyring still draws its own line',
  },
  [`${HCP}/types.ts`]: {
    kinds: RETIRED_KINDS,
    why: "HCP_EFFECT_KINDS' doc comment, recording what §5.1 changed",
    comment: true,
  },
}

describe('no fixture or vector feeds the pre-§5.1 effect kinds', () => {
  const files = ROOTS.flatMap((root) => filesUnder(join(REPO, root)))
  const hits = Object.fromEntries(
    files.map((file) => [file, hitsIn(readFileSync(join(REPO, file), 'utf8'))] as const).filter(([, h]) => h.length)
  )

  it('names them only where the old record is deliberate', () => {
    expect(Object.keys(hits).sort()).toEqual(Object.keys(DELIBERATE).sort())
  })

  it.each(Object.entries(DELIBERATE))('%s holds only its allowed names (%#)', (file, allowed) => {
    for (const hit of hits[file] ?? []) {
      expect(allowed.kinds).toEqual(expect.arrayContaining(hit.kinds))
      // A doc comment may name them; code there may not.
      if (allowed.comment) expect(hit.text.trim()).toMatch(/^(\*|\/\/|\/\*)/)
    }
  })

  it('the retired names are none of the six §5.1 kinds', () => {
    for (const kind of RETIRED_KINDS) expect(HCP_EFFECT_KINDS as readonly string[]).not.toContain(kind)
  })

  // Positive controls: an empty sweep would pass the checks above, so show it reads what it must and finds what is there.
  describe('control', () => {
    it('the sweep reads the HCP fixtures, the screen states, the c6 replay and ref-25, each carrying a §5.1 kind', () => {
      const reached = [
        `${HCP}/__tests__/fixtures/hcpApproval.ts`,
        `${HCP}/__tests__/fixtures/c6-replay/lab-run1.json`,
        'packages/core/src/modules/connected-agents/__tests__/fixtures/screenStatesHcpApprove.tsx',
        'tsp-reference/ref-25-agent-pairing/fixtures/hcp-consent-request.json',
        'tsp-reference/ref-25-agent-pairing/hcp/consent.mjs',
      ]
      expect(files).toEqual(expect.arrayContaining(reached))
      for (const file of reached) expect(readFileSync(join(REPO, file), 'utf8')).toContain('hcpDirectives')
    })

    it('the sweep finds the deliberate case, on the line that feeds it', () => {
      const [hit] = hits[`${HCP}/__tests__/approveView.test.ts`].filter((h) => /kind:/.test(h.text))
      expect(hit.kinds).toEqual([OLD + 'NotSignIn'])
    })

    it('a fixture feeding each old kind would be a hit', () => {
      for (const kind of RETIRED_KINDS) {
        const fixture = JSON.stringify({ effects: [{ kind, summary: 'Old.', detail: {} }] })
        expect(hitsIn(fixture).flatMap((h) => h.kinds)).toEqual([kind])
      }
      // and a §5.1 kind, or a longer name that only starts like one, is not.
      expect(hitsIn(`{"kind":"hcpGrantTerm"} {"kind":"${OLD}AccessLog"}`)).toEqual([])
    })
  })
})
