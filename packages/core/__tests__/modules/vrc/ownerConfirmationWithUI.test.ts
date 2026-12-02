/**
 * requestOwnerConfirmationWithUI: the confirmation joining a room, joining or being invited to a community, and a
 * vetting step ask for. It always asks for the phone's lock before approving, whatever the state of the wallet key on
 * this phone: the wallet key is never read, and only the phone's own check (ownerConfirm's sentinel) confirms.
 */

const mockIsBiometricsActive = jest.fn(async () => true)
const mockWalletKeyRead = jest.fn()
const mockPasscodeAvailable = jest.fn(async () => true)
const mockOwnerRead = jest.fn()
const mockSheet = jest.fn()

jest.mock('../../../src/services/keychain', () => ({
  isBiometricsActive: () => mockIsBiometricsActive(),
  loadWalletKey: (...args: unknown[]) => mockWalletKeyRead(...args),
}))

jest.mock('react-native-keychain', () => ({
  ACCESS_CONTROL: { BIOMETRY_ANY_OR_DEVICE_PASSCODE: 'BiometryAnyOrDevicePasscode' },
  ACCESSIBLE: { WHEN_PASSCODE_SET_THIS_DEVICE_ONLY: 'AccessibleWhenPasscodeSetThisDeviceOnly' },
  isPasscodeAuthAvailable: () => mockPasscodeAvailable(),
  hasGenericPassword: jest.fn(async () => true),
  setGenericPassword: jest.fn(async () => true),
  // Only the phone's own check is read here; any other service read is the wallet key's.
  getGenericPassword: (opts: { service?: string }) =>
    opts?.service === 'keyring.owner-confirm' ? mockOwnerRead(opts) : mockWalletKeyRead(opts),
}))

jest.mock('../../../src/services/storage', () => ({
  PersistentStorage: { fetchValueForKey: jest.fn(async () => ({ useBiometry: true })) },
}))

jest.mock('../../../src/constants', () => ({
  LocalStorageKeys: { Preferences: 'PreferencesState' },
}))

jest.mock('../../../src/contexts/biometric-confirmation', () => ({
  requestBiometricConfirmationUI: (...args: unknown[]) => mockSheet(...args),
}))

jest.mock('../../../src/modules/vrc/vrc-hardware-signing', () => ({
  signVrcWithHardwareKey: jest.fn(),
  isHardwareSigningAvailable: jest.fn(),
}))

jest.mock('@bifold/react-native-attestation', () => ({ isHardwareAttestationAvailable: jest.fn() }))

jest.mock('i18next', () => ({ t: (key: string) => key }))

// eslint-disable-next-line import/order
import Toast from 'react-native-toast-message'

import { requestOwnerConfirmationWithUI } from '../../../src/modules/vrc/vrc-biometric'

jest.spyOn(Toast, 'show').mockImplementation(() => undefined)

const agent = { config: { logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() } } } as never
const copy = { title: 'Join.ConfirmTitle', description: 'Join.ConfirmBody' }
const ask = () => requestOwnerConfirmationWithUI(agent, 'Keyring Lab Community', 'join', copy)
const sheetSays = (status: string) => mockSheet.mockResolvedValue({ status, timestamp: '2026-12-02T12:00:00.000Z' })

/** The wallet key as a phone can hold it. None of them changes what the confirmation asks. */
const KEY_STATES: [string, () => void][] = [
  ['answering with a key', () => mockWalletKeyRead.mockResolvedValue({ username: 'wallet', password: 'k' })],
  ['answering with an error', () => mockWalletKeyRead.mockRejectedValue(new Error('User canceled the operation'))],
  ['answering with nothing', () => mockWalletKeyRead.mockResolvedValue(false)],
]

beforeEach(() => {
  jest.clearAllMocks()
  mockPasscodeAvailable.mockResolvedValue(true)
  sheetSays('confirmed')
})

describe.each(KEY_STATES)('the wallet key store %s', (_state, setKey) => {
  beforeEach(setKey)

  it("always asks for the phone's lock before approving, and approves on its confirmation", async () => {
    mockOwnerRead.mockResolvedValue({ username: 'owner', password: 'confirm' })
    const result = await ask()
    expect(result).toMatchObject({ success: true, reason: 'confirmed' })
    expect(mockOwnerRead).toHaveBeenCalledTimes(1)
    expect(mockOwnerRead.mock.calls[0][0]).toMatchObject({
      service: 'keyring.owner-confirm',
      authenticationPrompt: { title: 'Join.ConfirmTitle' },
    })
    expect(mockWalletKeyRead).not.toHaveBeenCalled()
  })

  it('the sheet first, saying what is approved; its confirm only closes it, and the lock is asked next', async () => {
    mockOwnerRead.mockResolvedValue({ username: 'owner', password: 'confirm' })
    await ask()
    expect(mockSheet).toHaveBeenCalledWith('Keyring Lab Community', 'join', true, 'biometric', copy)
    expect(mockSheet.mock.invocationCallOrder[0]).toBeLessThan(mockOwnerRead.mock.invocationCallOrder[0])
  })

  it('a cancel at the lock does not approve, and says nothing', async () => {
    mockOwnerRead.mockRejectedValue(new Error('User canceled the operation'))
    expect(await ask()).toMatchObject({ success: false, reason: 'cancelled' })
    expect(Toast.show).not.toHaveBeenCalled()
    expect(mockWalletKeyRead).not.toHaveBeenCalled()
  })

  it('a failed check does not approve, and says it could not confirm', async () => {
    mockOwnerRead.mockRejectedValue(new Error('code: 7, msg: Too many attempts'))
    expect(await ask()).toMatchObject({ success: false, reason: 'error' })
    expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ text1: 'CreateAgent.NotConfirmed' }))
    expect(mockWalletKeyRead).not.toHaveBeenCalled()
  })

  it('the lock answering nothing does not approve', async () => {
    mockOwnerRead.mockResolvedValue(false)
    expect(await ask()).toMatchObject({ success: false })
  })

  it('a cancelled sheet asks nothing more and does not approve', async () => {
    sheetSays('cancelled')
    expect(await ask()).toMatchObject({ success: false, reason: 'cancelled' })
    expect(mockOwnerRead).not.toHaveBeenCalled()
    expect(mockWalletKeyRead).not.toHaveBeenCalled()
  })
})

describe('a phone that cannot ask for its lock', () => {
  beforeEach(() => mockPasscodeAvailable.mockResolvedValue(false))

  it('the sheet asks for the Keyring PIN (typed there), and nothing else is read', async () => {
    mockWalletKeyRead.mockResolvedValue({ username: 'wallet', password: 'k' })
    expect(await ask()).toMatchObject({ success: true })
    expect(mockSheet).toHaveBeenCalledWith('Keyring Lab Community', 'join', false, 'keyringPinFallback', copy)
    expect(mockOwnerRead).not.toHaveBeenCalled()
    expect(mockWalletKeyRead).not.toHaveBeenCalled()
  })

  it('no PIN confirmed in the sheet: not approved', async () => {
    sheetSays('cancelled')
    expect(await ask()).toMatchObject({ success: false })
  })

  it('nothing could ask (the sheet is not mounted): not approved, and the person is told', async () => {
    sheetSays('not_available')
    expect(await ask()).toMatchObject({ success: false, reason: 'not_available' })
    expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ text1: 'Biometry.ConfirmNobodyAsked' }))
  })
})
