/**
 * Agent connect, the screen catalogue: every P0 state in e2e/lib/agent-connect-screens.json is drawn from props
 * (fixtures/screenStates.tsx), its steps taken, and checked to show exactly the translated words the manifest lists
 * (not literal content: see shownKeys), with its marker on screen and its canvas frame and kit mockup on disk. A
 * failure names the state and its frame.
 *
 * The manifest is a curated list of the states chosen for the catalogue. Its agreement with the drawings, which this
 * checks both ways, is not coverage of every state the screens have. And it proves a state shows the words the
 * manifest lists, not that those are the right words for that state: a settled string shown in the wrong case passes
 * the copy test and this one alike (the Revoke notice's title was such a case, settled by the plan owner).
 *
 * This is a check on words and states before the emulator walk of step 7.11, not 7.11's evidence: that is the
 * screenshot pairs on the emulator and the simulator. The walk reads the same manifest.
 */
import { act, fireEvent, render } from '@testing-library/react-native'
import { existsSync, readdirSync, readFileSync } from 'fs'
import path from 'path'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import en from '../../../localization/en/en.json'
import { testIdWithKey } from '../../../utils/testable'

import type { WordSource } from './fixtures/wordSource'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))
// "Turn on" asks for the phone's lock first (`confirmOwner`): it confirms here, so a state reached by turning on is drawn.
jest.mock('../../trust-tasks/module/ownerConfirm', () => ({
  ...jest.requireActual('../../trust-tasks/module/ownerConfirm'),
  confirmOwner: jest.fn(async () => ({ ok: true })),
}))

type Step = { press?: string; pressLabel?: string; within?: string }
type ScreenState = {
  id: string
  marker: string
  steps?: Step[]
  frame: string | null
  noFrame?: string
  kit: string | null
  words: string[]
  noWords?: string
  frameOnly?: Array<{ what: string; why: string }>
  appOnly?: Array<{ what: string; why: string }>
}
type Manifest = { canvas: string; kit: string; states: ScreenState[] }

const ROOT = path.resolve(__dirname, '../../../../../..')
/**
 * The manifest is every `e2e/lib/agent-connect-screens*.json`, and the drawings every `fixtures/screenStates*.tsx`
 * (each exporting SCREEN_STATES), so a piece of work adds its own pair of files and writes no file another writes. The
 * first is the base file, `agent-connect-screens.json`; the others add states and name the same canvas and kit folders.
 */
// The base manifest is found by its name, not by sort position: a part's suffix that sorts before "json" (".acting-as",
// ".delete", ".hcp-…") would otherwise come first and be taken for the base.
const BASE_MANIFEST = 'agent-connect-screens.json'
const manifestOrder = (names: string[]) => [
  ...names.filter((n) => n === BASE_MANIFEST),
  ...names.filter((n) => n !== BASE_MANIFEST).sort(),
]
const MANIFEST_FILES = manifestOrder(
  readdirSync(path.join(ROOT, 'e2e/lib')).filter((name) => /^agent-connect-screens.*\.json$/.test(name))
)
const MANIFESTS: Array<{ file: string } & Manifest> = MANIFEST_FILES.map((file) => ({
  file,
  ...JSON.parse(readFileSync(path.join(ROOT, 'e2e/lib', file), 'utf8')),
}))
const MANIFEST: Manifest = {
  canvas: MANIFESTS[0].canvas,
  kit: MANIFESTS[0].kit,
  states: MANIFESTS.flatMap((m) => m.states),
}
const FIXTURES = path.join(__dirname, 'fixtures')
const DRAWING_FILES = readdirSync(FIXTURES)
  .filter((name) => /^screenStates.*\.tsx$/.test(name))
  .sort()
// A drawing file may also export WORD_SOURCES (see fixtures/wordSource.ts): words that do not come through t().
type DrawingFile = {
  SCREEN_STATES: Record<string, () => React.ReactElement>
  WORD_SOURCES?: WordSource[]
}
const DRAWINGS: Array<{ file: string; states: Record<string, () => React.ReactElement>; sources: WordSource[] }> =
  DRAWING_FILES.map((file) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const loaded = require(path.join(FIXTURES, file)) as DrawingFile
    return { file, states: loaded.SCREEN_STATES, sources: loaded.WORD_SOURCES ?? [] }
  })
const WORD_SOURCES: WordSource[] = DRAWINGS.flatMap((d) => d.sources)
const SCREEN_STATES: Record<string, () => React.ReactElement> = Object.assign({}, ...DRAWINGS.map((d) => d.states))
const id = (key: string) => testIdWithKey(key)

/**
 * Every "Section.Key" string in the rendered tree, in order, once each: the translated words a state shows (the test
 * i18n returns keys). It checks words, not literal content: a name, a digit or the "7 / 64" counter is not collected,
 * so a wrong counter or a wrong name passes here.
 */
const shownKeys = (node: unknown, out: string[] = [], sources: WordSource[] = WORD_SOURCES): string[] => {
  if (node == null) return out
  if (typeof node === 'string') {
    const word = /^[A-Z]\w*\.[A-Z]\w*$/.test(node) ? node : sources.map((s) => s.wordOf(node)).find(Boolean)
    if (word && !out.includes(word)) out.push(word)
    return out
  }
  if (Array.isArray(node)) {
    node.forEach((child) => shownKeys(child, out, sources))
    return out
  }
  const children = (node as { children?: unknown }).children
  if (children) shownKeys(children, out, sources)
  return out
}

// A step may start work that answers later (Revoke's outcome): each is followed by a flush, so the state the manifest
// names is the one on screen when its words are read.
const draw = async (state: ScreenState) => {
  const tree = render(<BasicAppContext>{SCREEN_STATES[state.id]()}</BasicAppContext>)
  // A chat drawn with gifted-chat shows its list and composer only after its first layout (as Chat.test.tsx does).
  const gifted = tree.queryByTestId('GC_WRAPPER', { includeHiddenElements: true })
  if (gifted) fireEvent(gifted, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } } })
  for (const step of state.steps ?? []) {
    if (step.press) fireEvent.press(tree.getByTestId(id(step.press), { includeHiddenElements: true }))
    await act(async () => undefined)
    if (step.pressLabel) {
      const target = tree
        .getAllByTestId(id(step.within ?? ''), { includeHiddenElements: true })
        .find((node) => node.props.accessibilityLabel === step.pressLabel)
      if (!target) throw new Error(`${state.id}: no ${step.within} labelled "${step.pressLabel}"`)
      fireEvent.press(target)
    }
  }
  return tree
}

describe('agent connect screen catalogue (a check on words, not 7.11 evidence)', () => {
  it('has a drawing for every state in the manifest, and a manifest state for every drawing', () => {
    const listed = MANIFEST.states.map((s) => s.id).sort()
    expect(Object.keys(SCREEN_STATES).sort()).toEqual(listed)
    expect(new Set(listed).size).toBe(listed.length)
  })

  it('reads every manifest and drawing file, names one canvas and kit folder, and draws no state twice', () => {
    expect(MANIFEST_FILES[0]).toBe(BASE_MANIFEST)
    // Control: a part whose suffix sorts before ".json" still comes after the base, and a missing base is not invented.
    expect(
      manifestOrder(['agent-connect-screens.acting-as.json', BASE_MANIFEST, 'agent-connect-screens.z.json'])
    ).toEqual([BASE_MANIFEST, 'agent-connect-screens.acting-as.json', 'agent-connect-screens.z.json'])
    expect(manifestOrder(['agent-connect-screens.acting-as.json'])[0]).not.toBe(BASE_MANIFEST)
    expect(DRAWING_FILES).toContain('screenStates.tsx')
    expect(MANIFESTS.filter((m) => m.canvas !== MANIFEST.canvas || m.kit !== MANIFEST.kit).map((m) => m.file)).toEqual(
      []
    )
    // Two drawing files may not both draw one state: Object.assign would silently keep the later one.
    const drawn = DRAWINGS.flatMap((d) => Object.keys(d.states))
    expect(drawn.filter((key, i) => drawn.indexOf(key) !== i)).toEqual([])
    // Control: the patterns do not take a file that only starts the same.
    expect(/^agent-connect-screens.*\.json$/.test('agent-connect-screensaver.txt')).toBe(false)
  })

  it('names a frame and a kit mockup that exist, or says why a state has no frame or no words', () => {
    const problems = MANIFEST.states.flatMap((s) => {
      const out: string[] = []
      if (s.frame && !existsSync(path.join(ROOT, MANIFEST.canvas, s.frame))) out.push(`${s.id}: no frame ${s.frame}`)
      if (s.kit && !existsSync(path.join(ROOT, MANIFEST.kit, s.kit))) out.push(`${s.id}: no kit mockup ${s.kit}`)
      if (!s.frame && !s.noFrame) out.push(`${s.id}: no frame and no reason`)
      if (s.frame && s.noFrame) out.push(`${s.id}: a frame and a no-frame reason`)
      // An empty word list makes the words check vacuous for that state, so it must say why.
      if (s.words.length === 0 && !s.noWords) out.push(`${s.id}: no words and no reason`)
      if (s.words.length > 0 && s.noWords) out.push(`${s.id}: words and a no-words reason`)
      return out
    })
    expect(problems).toEqual([])
    // Control: a frame name that is not in the export is caught.
    expect(existsSync(path.join(ROOT, MANIFEST.canvas, '99-not-a-frame.png'))).toBe(false)
  })

  it('collects words from a word source as it does t() keys, and only what the source names', () => {
    const fake: WordSource = {
      prefix: 'Fake.',
      wordOf: (text) => (text === 'Hello there.' ? 'Fake.Hello' : undefined),
      exists: (word) => word === 'Fake.Hello',
    }
    const tree = { children: ['ConnectedAgents.Revoke', 'Hello there.', 'Some name', { children: ['Hello there.'] }] }
    expect(shownKeys(tree, [], [fake])).toEqual(['ConnectedAgents.Revoke', 'Fake.Hello'])
    // Control: without the source, the finished text is not a word.
    expect(shownKeys(tree, [], [])).toEqual(['ConnectedAgents.Revoke'])
  })

  it('lists only words that exist in the English strings, or in the word source their prefix names', () => {
    const missing = MANIFEST.states.flatMap((s) =>
      s.words
        .filter((key) => {
          const source = WORD_SOURCES.find((w) => key.startsWith(w.prefix))
          if (source) return !source.exists(key)
          const [section, name] = key.split('.')
          const strings = (en as unknown as Record<string, Record<string, string>>)[section] ?? {}
          return !(name in strings) && !(`${name}_other` in strings)
        })
        .map((key) => `${s.id}: ${key}`)
    )
    expect(missing).toEqual([])
  })

  it.each(MANIFEST.states.map((s) => [s.id, s] as const))(
    '%s shows exactly its words, with its marker',
    async (_, state) => {
      const tree = await draw(state)
      const where = { state: state.id, frame: state.frame ?? `(no frame: ${state.noFrame})` }
      expect({
        ...where,
        marker: tree.queryAllByTestId(id(state.marker), { includeHiddenElements: true }).length > 0,
      }).toEqual({
        ...where,
        marker: true,
      })
      expect({ ...where, words: [...shownKeys(tree.toJSON())].sort() }).toEqual({
        ...where,
        words: [...state.words].sort(),
      })
      tree.unmount()
    }
  )
})
