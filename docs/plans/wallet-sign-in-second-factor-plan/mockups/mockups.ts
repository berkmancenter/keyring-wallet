// The mockups for wallet-sign-in-second-factor-plan.md, drawn with scripts/plans/mockup-kit. Every visible string is
// copied from the plan's section 6 copy (or is the app's own string); `<…>` stand-ins mark what the plan does not
// define and carry the "assumed" marker. The website, community and persona ("https://vtc.example", "Example
// Community", "Ada") are sample data. The notes are annotations. Regenerate after any change here, to section 6's
// copy, or to the theme tokens:
//   node --experimental-strip-types docs/plans/wallet-sign-in-second-factor-plan/mockups/mockups.ts
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { CONTENT_W, HEADER_BOTTOM, type Screen, TAB_TOP, type Mockup, writeMockups } from '../../../../scripts/plans/mockup-kit/kit.ts'

const PLAN = 'wallet-sign-in-second-factor-plan'
const TOP = HEADER_BOTTOM + 24
const BOTTOM = TAB_TOP - 64 // where the last control starts: above the tab bar
const APP_TITLE = 'the screen’s own title is the app’s string ("Sign in"), and the kit has no token for it yet.'
const IN_MY_AGENT = 'The sign-in screen sits in the My Agent tab’s stack, so My Agent is active.'

/** A review row as SignIn.tsx draws it: the muted small label, then the value. */
const row = (s: Screen, label: string, value: string, y: number): number => s.body(value, s.label(label, y)) + 8

/** The review step's rows, then "Is this your browser?" with the reported facts as grey bars. */
const review = (s: Screen, audience: string, after?: (y: number) => number): void => {
  s.header(undefined, { placeholder: '<title>', assumed: APP_TITLE })
  let y = s.heading('Sign in this browser?', TOP) + 8
  y = row(s, 'Website', 'https://vtc.example', y)
  y = row(s, 'Signing in to', audience, y)
  y = row(s, 'Community', 'Example Community', y)
  y = row(s, 'Signing in as', 'Ada', y)
  if (after) y = after(y) + 8
  y = s.text('Is this your browser?', y + 4, { bold: true, lineHeight: 24 }) + 8
  s.placeholder(y, [CONTENT_W * 0.6, CONTENT_W * 0.5, CONTENT_W * 0.55, CONTENT_W * 0.4])
  const b = s.primaryButton('Approve', BOTTOM - 56)
  s.secondaryButton('Decline', b + 12)
  s.tabBar('myAgent')
}

export const MOCKUPS: Mockup[] = [
  {
    file: '01-review-member.svg',
    title: `Sign in: review, member audience (${PLAN} §6)`,
    draw: (s) => review(s, 'Member portal'),
    notes: [
      'New row "Signing in to", directly under "Website" (plan §6.1). Read aloud as "Signing in to, Member portal". Sample data.',
      'The grey bars stand for the reported browser facts (browser, system, location, same network), which are unchanged.',
      IN_MY_AGENT,
    ],
  },
  {
    file: '02-review-admin.svg',
    title: `Sign in: review, admin audience (${PLAN} §6)`,
    draw: (s) => review(s, 'Operator console', (y) => s.body('This browser will be able to administer this community as you.', y)),
    notes: [
      'For the admin audience only, the line under the rows (plan §6.1). Read after the row.',
      'Sample data. The grey bars stand for the reported browser facts, unchanged.',
      IN_MY_AGENT,
    ],
  },
  {
    file: '03-unknown-audience.svg',
    title: `Sign in: result, unknown audience (${PLAN} §6)`,
    draw: (s) => {
      s.header(undefined, { placeholder: '<title>', assumed: APP_TITLE })
      const y = s.heading('Not signed in', TOP) + 8
      s.errorNotice("This community asked to sign you in to a part of its website Keyring doesn't know, so nothing was signed in.", y)
      s.primaryButton('Done', BOTTOM)
      s.tabBar('myAgent')
    },
    notes: [
      'New failure unknownAudience (plan §6.2). A step-2 audience that differs from step 1 shows the existing badAnswer copy instead.',
      IN_MY_AGENT,
    ],
  },
  {
    file: '04-approver-request.svg',
    title: `Approve a community's request, as step-up approver (${PLAN} §6.4)`,
    draw: (s) => {
      s.header('Approve a request')
      let y = s.heading('Approve this in Example Community?', TOP) + 8
      y = row(s, 'Community', 'Example Community', y)
      y = row(s, 'Request', 'Set up console signing in a browser', y)
      y = row(s, 'Reason', 'Let the signing key z6Mk… (Mac) act as you in the administration console', y)
      y = s.label('Details', y)
      y = row(s, 'New signing key', 'Q4tT 9xKe', y + 4)
      y = row(s, 'As', 'Ada', y)
      s.body('Approve only if you started setting up signing just now, on a screen showing this signing key.', y + 4)
      const b = s.primaryButton('Approve', BOTTOM - 56)
      s.secondaryButton('Decline', b + 12)
      s.tabBar('myAgent')
    },
    notes: [
      'New screen, opened from a step-up link the console shows as a code (plan §6.4). Approve asks for biometrics before the approver key signs.',
      'Sample data. The key is shown as its fingerprint; its other terms are not drawn. The last line is for an enrolment only.',
      'Loading and every result (approved, declined, expired, not the subject, not checked, unknown community, approver revoked) reuse this screen; not drawn.',
      'The screen sits in the My Agent tab’s stack beside Sign in, so My Agent is active.',
    ],
  },
  {
    file: '05-console-key.svg',
    title: `Sign in: allow this browser's console signing key (${PLAN} §6.5)`,
    draw: (s) => {
      s.header(undefined, { placeholder: '<title>', assumed: APP_TITLE })
      let y = s.heading('Let this browser sign for you?', TOP) + 8
      y = row(s, 'Community', 'Example Community', y)
      y = row(s, 'Signing key', 'Q4tT 9xKe', y)
      y = row(s, 'Allowed', 'Operator console', y)
      y = row(s, 'Until', '17 Dec 2026, 10:30', y)
      y = row(s, 'Device', 'Chrome on Mac', y)
      s.body('Check that the website shows the same signing key. This browser will be able to sign changes to this community as you until then, even after you sign out.', y + 4)
      const b = s.primaryButton('Allow signing', BOTTOM - 56)
      s.secondaryButton('Sign in without it', b + 12)
      s.tabBar('myAgent')
    },
    notes: [
      'New step of the sign-in screen after Approve, for an Operator console sign-in whose step 2 carries console-key terms (plan §6.5).',
      'Sample data, with no key replaced, so no Replaces row; Device is absent too when the terms have none. The refusal and the result are not drawn.',
      IN_MY_AGENT,
    ],
  },
]

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const f of writeMockups(path.dirname(fileURLToPath(import.meta.url)), MOCKUPS)) console.log(f)
}
