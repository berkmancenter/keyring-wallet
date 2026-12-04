/**
 * The owner's fresh confirmation (own_agent_subtask.md §3): Face ID,
 * fingerprint or the phone's passcode, asked at the moment the phone acts as
 * the owner of its agent, not only at app unlock.
 *
 * No new dependency: react-native-keychain already in core. A sentinel item is
 * stored once under its own service with BIOMETRY_ANY_OR_DEVICE_PASSCODE, and
 * reading it back shows the system prompt. The item holds nothing secret; the
 * read is the confirmation.
 *
 * @module trust-tasks/module/ownerConfirm
 */
import * as Keychain from 'react-native-keychain'

import type { ConfirmOwner, DeviceCanOwn, OwnerConfirmation, OwnerNotConfirmedReason } from './vtaOwner'

/** Why a confirmation did not happen, so the screen can say it (§7). */
export type OwnerConfirmFailure = OwnerNotConfirmedReason

const SERVICE = 'keyring.owner-confirm'
const SENTINEL_USER = 'owner'

/**
 * Whether this phone can hold an owner key at all: it has biometrics or a
 * passcode. Without one, "Create my agent" refuses and says why (§3).
 */
export async function deviceCanOwn(): Promise<boolean> {
  return Keychain.isPasscodeAuthAvailable().catch(() => false)
}

/**
 * Cancelling is not an error (§7: no message, the button stays). The two platforms say it differently.
 *
 * - **Android** reports a prompt's error as `code: <n>, msg: <text>`. The text is the system's, in the phone's
 *   language, so it cannot be read for a cancel; the number can. A cancel is one of three codes of the system's
 *   prompt: 5 (the system closed the prompt, for example the app went to the background), 10 (the person
 *   cancelled) and 13 (the prompt's own cancel button). With a code, the code decides, whatever the text says.
 * - **iOS**, and an error with no code, are read by their words: "User canceled the operation"
 *   (errSecUserCanceled), "cancel", or the prompt's negative button.
 *
 * This only decides whether the screen says something: a cancel says nothing, any other failure says the check did
 * not confirm. Neither lets the act go on.
 */
const PROMPT_CODE = /^\s*code:\s*(\d+)\b/
const CANCEL_CODES: ReadonlySet<number> = new Set([5, 10, 13])
const CANCELLED_WORDS = /cancel|negative button/i

/** Whether a failed confirmation's message says the prompt was cancelled, not that the check failed. */
export function isCancelled(message: string): boolean {
  const code = PROMPT_CODE.exec(message)
  if (code) return CANCEL_CODES.has(Number(code[1]))
  return CANCELLED_WORDS.test(message)
}

/**
 * Store the item the first time. On Android, storing it can show the system prompt too, so it carries the same title
 * as the read: without one, the library's own default title shows ("Authenticate to retrieve secret").
 */
async function ensureSentinel(reason: string): Promise<void> {
  const present = await Keychain.hasGenericPassword({ service: SERVICE }).catch(() => false)
  if (present) return
  await Keychain.setGenericPassword(SENTINEL_USER, 'confirm', {
    service: SERVICE,
    accessControl: Keychain.ACCESS_CONTROL.BIOMETRY_ANY_OR_DEVICE_PASSCODE,
    accessible: Keychain.ACCESSIBLE.WHEN_PASSCODE_SET_THIS_DEVICE_ONLY,
    authenticationPrompt: { title: reason },
  })
}

/**
 * Ask the person to confirm an owner act. `reason` is the line the system
 * prompt shows ("Create your agent with this phone").
 */
export async function confirmOwner(reason: string): Promise<OwnerConfirmation> {
  if (!(await deviceCanOwn())) return { ok: false, reason: 'unavailable' }
  try {
    await ensureSentinel(reason)
    const read = await Keychain.getGenericPassword({
      service: SERVICE,
      accessControl: Keychain.ACCESS_CONTROL.BIOMETRY_ANY_OR_DEVICE_PASSCODE,
      authenticationPrompt: { title: reason },
    })
    return read ? { ok: true } : { ok: false, reason: 'failed' }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, reason: isCancelled(message) ? 'cancelled' : 'failed' }
  }
}

/** The pair the controller takes (`vtaAgent.setOwnerChecks`), for the app to plug in once. */
export const ownerChecks: { confirmOwner: ConfirmOwner; deviceCanOwn: DeviceCanOwn } = { confirmOwner, deviceCanOwn }

/**
 * What protects the owner code on this phone, so the words name the person's
 * own lock and not always "Face ID": Touch ID on older iPhones, a fingerprint
 * or face unlock on Android, the screen lock when there is no biometry.
 */
export type OwnerLockKind =
  | 'faceId'
  | 'touchId'
  | 'opticId'
  | 'fingerprint'
  | 'face'
  | 'iris'
  | 'screenLock'
  | 'unknown'

/** The lock from the keychain's biometry type (its string values), a passcode alone being the screen lock. */
export function lockKindFrom(biometry: string | null | undefined, passcode: boolean): OwnerLockKind {
  switch (biometry) {
    case 'FaceID':
      return 'faceId'
    case 'TouchID':
      return 'touchId'
    case 'OpticID':
      return 'opticId'
    case 'Fingerprint':
      return 'fingerprint'
    case 'Face':
      return 'face'
    case 'Iris':
      return 'iris'
    default:
      return passcode ? 'screenLock' : 'unknown'
  }
}

export async function ownerLockKind(): Promise<OwnerLockKind> {
  try {
    const [biometry, passcode] = await Promise.all([
      Keychain.getSupportedBiometryType(),
      Keychain.isPasscodeAuthAvailable().catch(() => false),
    ])
    return lockKindFrom(biometry, passcode)
  } catch {
    return 'unknown'
  }
}
