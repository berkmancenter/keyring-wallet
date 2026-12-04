/**
 * The phone's prompt shows the title Keyring gives it, also the first time, when the item it reads is stored first
 * (`ownerConfirm.ts`). On Android, storing it can show the prompt too.
 */
import * as Keychain from 'react-native-keychain'

import { confirmOwner } from '../module/ownerConfirm'

jest.mock('react-native-keychain', () => ({
  ACCESS_CONTROL: { BIOMETRY_ANY_OR_DEVICE_PASSCODE: 'BiometryAnyOrDevicePasscode' },
  ACCESSIBLE: { WHEN_PASSCODE_SET_THIS_DEVICE_ONLY: 'WhenPasscodeSetThisDeviceOnly' },
  isPasscodeAuthAvailable: jest.fn(async () => true),
  hasGenericPassword: jest.fn(async () => false),
  setGenericPassword: jest.fn(async () => ({ service: 'keyring.owner-confirm' })),
  getGenericPassword: jest.fn(async () => ({ username: 'owner', password: 'confirm' })),
}))

const stored = Keychain.setGenericPassword as jest.Mock
const read = Keychain.getGenericPassword as jest.Mock
const present = Keychain.hasGenericPassword as jest.Mock

beforeEach(() => jest.clearAllMocks())

it('the first time: storing and reading both carry the title given', async () => {
  present.mockResolvedValueOnce(false)
  await expect(confirmOwner('Approve "Notes helper"?')).resolves.toEqual({ ok: true })
  expect(stored).toHaveBeenCalledTimes(1)
  expect(stored.mock.calls[0][2].authenticationPrompt).toEqual({ title: 'Approve "Notes helper"?' })
  expect(read.mock.calls[0][0].authenticationPrompt).toEqual({ title: 'Approve "Notes helper"?' })
})

it('CONTROL: once stored, it is only read, with the title given', async () => {
  present.mockResolvedValueOnce(true)
  await confirmOwner('Approve "Notes helper"?')
  expect(stored).not.toHaveBeenCalled()
  expect(read.mock.calls[0][0].authenticationPrompt).toEqual({ title: 'Approve "Notes helper"?' })
})
