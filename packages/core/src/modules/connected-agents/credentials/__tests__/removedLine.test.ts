/**
 * The credential-removed lines held to their words (backlog 6, part K23-d-W). The agent reads these lines, so they are
 * not locale strings and `components.test.tsx`'s copy checks do not see them; this test reads the plan's §6 as that
 * file does.
 *
 * - The revoked line is §6's ("Telling the agent a credential was revoked"): `removedLineText` builds exactly that
 *   text, with the placeholders filled. Control: any one changed word fails.
 * - The expired line is ruling 7's PROPOSED English, listed in `PROPOSED_REMOVED_LINES`, so it is found when ruling 7
 *   settles: a listed line that §6 now quotes fails here until it leaves the list.
 */
import { readFileSync } from 'fs'
import path from 'path'

import type { MarkReason } from '../envelope'
import { PROPOSED_REMOVED_LINES, removedLineText } from '../reconcile'

const PLAN = readFileSync(path.resolve(__dirname, '../../../../../../../docs/plans/agent-connect-plan.md'), 'utf8')
const SECTION_6 = PLAN.slice(PLAN.indexOf('\n## 6. UX'), PLAN.indexOf('\n## 7. Steps'))

/** §6's revoked line, as the plan quotes it (with "<credential>" and "<memory>"). */
const REVOKED_LINES = [
  ...SECTION_6.matchAll(/^\s*- \*Telling the agent a credential was revoked\*[^\n]*?: "(Keyring: [^\n]*)"[ \t]*$/gm),
].map((m) => m[1])
const PLAN_REVOKED = REVOKED_LINES[0]

const CREDENTIAL = 'Member'
const MEMORY = 'Education'
const fill = (planLine: string) => planLine.replace('<credential>', CREDENTIAL).replace('<memory>', MEMORY)
/** Whether the built line is the plan line word for word, with its placeholders filled. */
const holdsTo = (planLine: string, built: string) => built === fill(planLine)

/** Every removal reason, once (a reason added to `MarkReason` fails to compile here until it is listed). */
const REASONS: Readonly<Record<MarkReason, true>> = { revoked: true, expired: true }
/** A reason's line in the plan's form: the placeholders as §6 writes them. */
const inPlanForm = (reason: MarkReason) => removedLineText('<credential>', '<memory>', reason)
const quotedIn6 = (line: string) => SECTION_6.includes(`"${line}"`)

describe('the revoked line is §6 word for word', () => {
  it('reads the plan: §6 is found and has the one revoked line, with its two placeholders', () => {
    expect(SECTION_6.length).toBeGreaterThan(10000)
    expect(REVOKED_LINES).toHaveLength(1)
    expect([...PLAN_REVOKED.matchAll(/<[^>"]+>/g)].map((m) => m[0])).toEqual(['<credential>', '<memory>'])
  })

  it('builds exactly that text, with the placeholders filled', () => {
    const built = removedLineText(CREDENTIAL, MEMORY, 'revoked')
    expect(holdsTo(PLAN_REVOKED, built)).toBe(true)
    expect(built).toBe(fill(PLAN_REVOKED))
  })

  it('control: one changed word in the plan line fails, whichever word it is', () => {
    const built = removedLineText(CREDENTIAL, MEMORY, 'revoked')
    const words = PLAN_REVOKED.split(' ')
    expect(words.length).toBeGreaterThan(10)
    const stillHolding = words
      .map((_, i) => words.map((w, j) => (j === i ? `${w}x` : w)).join(' '))
      .filter((changed) => holdsTo(changed, built))
    expect(stillHolding).toEqual([])
    // And the other way: a built line with one word changed is not the plan's.
    expect(holdsTo(PLAN_REVOKED, built.replace('revoked', 'withdrawn'))).toBe(false)
  })
})

describe('the lines §6 does not word are listed as PROPOSED', () => {
  it('lists the expired line, ruling 7', () => {
    expect(Object.keys(PROPOSED_REMOVED_LINES)).toEqual(['expired'])
    expect(PROPOSED_REMOVED_LINES.expired).toMatch(/^ruling 7\b/)
  })

  it('every reason is §6 word for word or listed, and a listed one §6 does not quote yet', () => {
    const rows = (Object.keys(REASONS) as MarkReason[]).map((reason) => [
      reason,
      reason in PROPOSED_REMOVED_LINES,
      quotedIn6(inPlanForm(reason)),
    ])
    // Listed and not quoted, or quoted and not listed: never both, never neither.
    expect(rows).toEqual([
      ['revoked', false, true],
      ['expired', true, false],
    ])
  })
})
