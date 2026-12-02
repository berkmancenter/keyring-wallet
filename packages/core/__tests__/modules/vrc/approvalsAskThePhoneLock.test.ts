/**
 * Every approval always asks for the phone's lock before approving. An agent's screens ask it with `confirmOwner`
 * (screens/agents/askOwner), and the community and room screens with vrc-biometric's requestOwnerConfirmationWithUI.
 * This reads the source: none of these screens may reach a confirmation that reads the wallet key instead.
 */
import { readdirSync, readFileSync, statSync } from 'fs'
import path from 'path'

const SRC = path.resolve(__dirname, '../../../src')

/** Where an agent is approved, or a community or room joined: every file, tests left out. */
const DIRS = ['screens/agents', 'modules/connected-agents', 'modules/rooms']
const VTI_SCREENS = ['VtiJoin.tsx', 'VtiInvited.tsx', 'VtiVetting.tsx'].map((f) => `modules/trust-tasks/screens/${f}`)

/** A confirmation that reads the wallet key, or the sheet that does, reached from a screen. */
const WALLET_KEY_CONFIRM =
  /\b(requestBiometricConfirmationWithUI|requestBiometricConfirmationUI|loadWalletKey|BiometricConfirmationModal|useBiometricConfirmation)\b/

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return name === '__tests__' ? [] : sourceFiles(full)
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : []
  })

const files = [...DIRS.flatMap((d) => sourceFiles(path.join(SRC, d))), ...VTI_SCREENS.map((f) => path.join(SRC, f))]
const offenders = (list: string[]) =>
  list.filter((f) => WALLET_KEY_CONFIRM.test(readFileSync(f, 'utf8'))).map((f) => path.relative(SRC, f))

describe("approvals always ask for the phone's lock before approving", () => {
  it('reads a real set of files (the agent screens, the room screens, the three community screens)', () => {
    expect(files.length).toBeGreaterThan(50)
    expect(files.map((f) => path.relative(SRC, f))).toEqual(
      expect.arrayContaining([
        'screens/agents/AgentDetailsScreen.tsx',
        'modules/rooms/screens/RoomOffer.tsx',
        'modules/connected-agents/screens/AnswersOthersConfirmSheet.tsx',
        'modules/connected-agents/hcp/screens/HcpAnswersSheet.tsx',
        ...VTI_SCREENS,
      ])
    )
  })

  it('none of them reaches a confirmation that reads the wallet key', () => {
    expect(offenders(files)).toEqual([])
  })

  it('the room offer and the three community screens confirm with requestOwnerConfirmationWithUI', () => {
    for (const f of ['modules/rooms/screens/RoomOffer.tsx', ...VTI_SCREENS]) {
      expect([f, /\brequestOwnerConfirmationWithUI\(/.test(readFileSync(path.join(SRC, f), 'utf8'))]).toEqual([f, true])
    }
  })

  it('both "Turn on" sheets ask the phone (askOwnerQuietly) before turning on', () => {
    for (const f of [
      'modules/connected-agents/screens/AnswersOthersConfirmSheet.tsx',
      'modules/connected-agents/hcp/screens/HcpAnswersSheet.tsx',
    ]) {
      expect([f, /\baskOwnerQuietly\(/.test(readFileSync(path.join(SRC, f), 'utf8'))]).toEqual([f, true])
    }
  })

  it('CONTROL: the same check catches a screen that does reach one (the wallet-key sheet, today)', () => {
    // vrc-biometric holds both helpers; the old one still opens the sheet that reads the wallet key.
    expect(offenders([path.join(SRC, 'modules/vrc/vrc-biometric.ts')])).toEqual(['modules/vrc/vrc-biometric.ts'])
    expect(
      WALLET_KEY_CONFIRM.test("import { requestBiometricConfirmationWithUI } from '../../vrc/vrc-biometric'")
    ).toBe(true)
  })
})
