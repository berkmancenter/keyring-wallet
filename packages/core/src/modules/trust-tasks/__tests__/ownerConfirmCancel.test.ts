/**
 * The owner's confirmation, when the phone's prompt ends without confirming: a cancel says nothing, any other
 * failure says the check did not confirm (`ownerConfirm.ts`). Neither lets the act go on. On Android a cancel is
 * told by the prompt's numeric code, since the text after it is in the phone's language.
 */
import * as Keychain from 'react-native-keychain'

import { confirmOwner, isCancelled } from '../module/ownerConfirm'

jest.mock('react-native-keychain', () => ({
  ACCESS_CONTROL: { BIOMETRY_ANY_OR_DEVICE_PASSCODE: 'BiometryAnyOrDevicePasscode' },
  ACCESSIBLE: { WHEN_PASSCODE_SET_THIS_DEVICE_ONLY: 'WhenPasscodeSetThisDeviceOnly' },
  isPasscodeAuthAvailable: jest.fn(async () => true),
  hasGenericPassword: jest.fn(async () => true),
  setGenericPassword: jest.fn(async () => ({ service: 'keyring.owner-confirm' })),
  getGenericPassword: jest.fn(),
}))

const read = Keychain.getGenericPassword as jest.Mock

/**
 * As the library rejects on Android: `code: <n>, msg: <the system's text>`. The texts below are examples written for
 * this test, in several languages; they are not captured from a phone. What they stand for is a text with no English
 * word in it.
 */
const android = (code: number, text: string) => `code: ${code}, msg: ${text}`

describe("a cancel, by the Android prompt's code", () => {
  it.each([
    [5, 'the system closed the prompt', android(5, 'Fingerprint operation canceled.')],
    [10, 'the person cancelled', android(10, 'Fingerprint operation canceled by user.')],
    [13, "the prompt's own cancel button", android(13, 'Cancel')],
  ])('code %i (%s) is a cancel', (_code, _what, message) => {
    expect(isCancelled(message)).toBe(true)
  })

  it.each([
    ['Spanish', android(10, 'El usuario ha cancelado la operación de huella digital.')],
    ['German', android(10, 'Fingerabdruckvorgang vom Nutzer abgebrochen.')],
    ['French', android(10, "Opération d'empreinte digitale annulée par l'utilisateur.")],
    ['Japanese', android(10, '指紋認証操作がユーザーによりキャンセルされました。')],
    ['Portuguese', android(5, 'Operação de impressão digital cancelada.')],
    ['German, the button', android(13, 'Abbrechen')],
  ])('a cancel in %s, with no English word in its text, is a cancel', (_language, message) => {
    // CONTROL: read by its words alone, as before, most of these would not be.
    expect(isCancelled(message)).toBe(true)
  })

  it('CONTROL: the German, French and Japanese texts hold no word the old reading knew', () => {
    for (const text of [
      'Fingerabdruckvorgang vom Nutzer abgebrochen.',
      "Opération d'empreinte digitale annulée par l'utilisateur.",
      '指紋認証操作がユーザーによりキャンセルされました。',
      'Abbrechen',
    ])
      expect(/cancel|negative button/i.test(text)).toBe(false)
  })

  it.each([
    [1, 'the hardware is unavailable', android(1, 'Fingerprint hardware not available.')],
    [3, 'the prompt timed out', android(3, 'Fingerprint time out reached. Try again.')],
    [7, 'too many attempts', android(7, 'Too many attempts. Try again later.')],
    [9, 'locked out', android(9, 'Too many attempts. Fingerprint sensor disabled.')],
    [11, 'no biometric enrolled', android(11, 'No fingerprints enrolled.')],
    [14, 'no screen lock', android(14, 'No PIN, pattern, or password set.')],
  ])('code %i (%s) is not a cancel', (_code, _what, message) => {
    expect(isCancelled(message)).toBe(false)
  })

  it('with a code, the code decides: "cancel" in the system\'s text under another code is not a cancel', () => {
    expect(isCancelled(android(7, 'Too many attempts. Cancel and try again later.'))).toBe(false)
    expect(isCancelled(android(9, 'Operation canceled: sensor disabled.'))).toBe(false)
    expect(isCancelled(android(2, 'negative button'))).toBe(false)
  })

  it('reads the whole number, and only at the start of the message', () => {
    // 100, 105 and 130 are not 10, 5 or 13.
    for (const code of [100, 105, 130, 51, 135, 0, -10]) expect(isCancelled(android(code, 'x'))).toBe(false)
    // Written tighter or looser, it is the same code.
    expect(isCancelled('code:10, msg: x')).toBe(true)
    expect(isCancelled('  code:  13 , msg: x')).toBe(true)
    // A number later in the text is not the prompt's code: such a message is read by its words.
    expect(isCancelled('Wrapped error: code: 10, msg: x')).toBe(false)
    expect(isCancelled('the keystore failed with code: 13')).toBe(false)
  })
})

describe('a message with no code is read by its words, as before', () => {
  it("iOS's fixed string is a cancel", () => {
    expect(isCancelled('User canceled the operation.')).toBe(true)
    expect(isCancelled('The user name or passphrase you entered is not correct.')).toBe(false)
  })

  it('"cancel", in either spelling and any case, and the negative button, are a cancel', () => {
    for (const message of ['Cancelled', 'operation CANCELED', 'Negative Button pressed', 'user cancel'])
      expect(isCancelled(message)).toBe(true)
  })

  it('anything else is not', () => {
    for (const message of ['', 'Authentication failed', 'Wrapped error: User not authenticated', 'code', 'code: x'])
      expect(isCancelled(message)).toBe(false)
  })
})

describe('confirmOwner, over the keychain', () => {
  beforeEach(() => read.mockReset())
  const rejects = (message: unknown) => read.mockRejectedValue(message)

  it.each([
    [
      'a cancel by code, in another language',
      new Error(android(10, 'Fingerabdruckvorgang vom Nutzer abgebrochen.')),
      'cancelled',
    ],
    ['the system closing the prompt', new Error(android(5, 'Vorgang abgebrochen.')), 'cancelled'],
    ['the cancel button', new Error(android(13, 'Abbrechen')), 'cancelled'],
    [
      'too many attempts, with "cancel" in the text',
      new Error(android(7, 'Too many attempts. Cancel and try again later.')),
      'failed',
    ],
    ['a lockout', new Error(android(9, 'Sensor disabled.')), 'failed'],
    ["iOS's cancel", new Error('User canceled the operation.'), 'cancelled'],
    ['an error with no code and no such word', new Error('Authentication failed'), 'failed'],
    ['a rejection that is not an error', 'code: 10, msg: x', 'cancelled'],
    ['a rejection that is not an error, with no code', 'nope', 'failed'],
  ])('%s: not confirmed, reason %s', async (_name, rejection, reason) => {
    rejects(rejection)
    expect(await confirmOwner('Connect "Notes helper"?')).toEqual({ ok: false, reason })
  })

  it('never confirms on a rejection, whatever its code', async () => {
    for (let code = -1; code <= 20; code++) {
      rejects(new Error(android(code, 'x')))
      expect((await confirmOwner('reason')).ok).toBe(false)
    }
  })

  it('CONTROL: an item read back is a confirmation, and an empty read is a failed check', async () => {
    read.mockResolvedValue({ username: 'owner', password: 'confirm', service: 'keyring.owner-confirm' })
    expect(await confirmOwner('reason')).toEqual({ ok: true })
    read.mockResolvedValue(false)
    expect(await confirmOwner('reason')).toEqual({ ok: false, reason: 'failed' })
  })
})
