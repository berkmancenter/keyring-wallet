/**
 * Every approval always asks for the phone's lock before approving. An agent's screens ask it with `confirmOwner`
 * (screens/agents/askOwner), and the community and room screens with vrc-biometric's requestOwnerConfirmationWithUI.
 * This reads the source.
 *
 * The older confirmation (requestBiometricConfirmationWithUI, and the sheet request under it) stays for the
 * relationship-credential exchange. Only an allowlist of files may name it, read as code by TypeScript's parser: an
 * import, an export, a re-export under another name and a call all count; a comment or a string does not.
 */
import { readdirSync, readFileSync, statSync } from 'fs'
import path from 'path'
import ts from 'typescript'

const CORE = path.resolve(__dirname, '../../../src')
const APP = path.resolve(__dirname, '../../../../../app/src')

/** The older confirmation's names. */
const OLD_CONFIRM = new Set(['requestBiometricConfirmationWithUI', 'requestBiometricConfirmationUI'])

/** The only files that may name it: where it is defined, the helper that uses it, and the package's exports. */
const ALLOWED = [
  'packages/core/src/contexts/biometric-confirmation.tsx',
  'packages/core/src/modules/vrc/vrc-biometric.ts',
  'packages/core/src/index.ts',
]

/** Where an agent is approved: these may not even reach the sheet's plumbing or the key read under it. */
const AGENT_DIRS = ['screens/agents', 'modules/connected-agents', 'modules/rooms']
const SHEET_PLUMBING = /\b(loadWalletKey|BiometricConfirmationModal|useBiometricConfirmation)\b/

const REPO = path.resolve(CORE, '../../..')
const rel = (f: string) => path.relative(REPO, f).split(path.sep).join('/')

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return name === '__tests__' || name === 'node_modules' ? [] : sourceFiles(full)
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : []
  })

/** Whether the code names the older confirmation: any identifier of that name, comments and strings aside. */
export function namesOldConfirm(file: string, text: string): boolean {
  const kind = /\.[jt]sx$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, kind)
  let found = false
  const visit = (node: ts.Node): void => {
    if (found) return
    if (ts.isIdentifier(node) && OLD_CONFIRM.has(node.text)) {
      found = true
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

const everyFile = [...sourceFiles(CORE), ...sourceFiles(APP)]

describe("approvals always ask for the phone's lock before approving", () => {
  it('reads every source file of the package and the app', () => {
    expect(everyFile.length).toBeGreaterThan(500)
    const names = everyFile.map(rel)
    expect(names).toEqual(expect.arrayContaining([...ALLOWED, 'packages/core/src/modules/rooms/screens/RoomOffer.tsx']))
  })

  it('only the allowlisted files name the older confirmation', () => {
    const naming = everyFile.filter((f) => namesOldConfirm(f, readFileSync(f, 'utf8'))).map(rel)
    expect(naming.sort()).toEqual([...ALLOWED].sort())
  })

  it('CONTROL: a re-export under another name is caught; a comment or a string naming it is not', () => {
    const reexport = "export { requestBiometricConfirmationWithUI as confirmSoftly } from '../vrc/vrc-biometric'"
    const aliased = "import { requestBiometricConfirmationUI as ask } from '../../contexts/biometric-confirmation'"
    expect(namesOldConfirm('x.ts', reexport)).toBe(true)
    expect(namesOldConfirm('x.tsx', aliased)).toBe(true)
    expect(namesOldConfirm('x.ts', '// requestBiometricConfirmationWithUI is the older one')).toBe(false)
    expect(namesOldConfirm('x.ts', "const s = 'requestBiometricConfirmationWithUI'")).toBe(false)
  })

  it('no agent or room screen reaches the sheet plumbing or the key read under it', () => {
    const files = AGENT_DIRS.flatMap((d) => sourceFiles(path.join(CORE, d)))
    expect(files.length).toBeGreaterThan(50)
    expect(files.filter((f) => SHEET_PLUMBING.test(readFileSync(f, 'utf8'))).map(rel)).toEqual([])
  })

  it('the room offer and the three community screens confirm with requestOwnerConfirmationWithUI', () => {
    for (const f of [
      'modules/rooms/screens/RoomOffer.tsx',
      'modules/trust-tasks/screens/VtiJoin.tsx',
      'modules/trust-tasks/screens/VtiInvited.tsx',
      'modules/trust-tasks/screens/VtiVetting.tsx',
    ]) {
      expect([f, /\brequestOwnerConfirmationWithUI\(/.test(readFileSync(path.join(CORE, f), 'utf8'))]).toEqual([
        f,
        true,
      ])
    }
  })

  it('both "Turn on" sheets ask the phone (askOwnerQuietly) before turning on', () => {
    for (const f of [
      'modules/connected-agents/screens/AnswersOthersConfirmSheet.tsx',
      'modules/connected-agents/hcp/screens/HcpAnswersSheet.tsx',
    ]) {
      expect([f, /\baskOwnerQuietly\(/.test(readFileSync(path.join(CORE, f), 'utf8'))]).toEqual([f, true])
    }
  })
})
