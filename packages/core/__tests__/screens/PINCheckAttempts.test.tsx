/**
 * The PIN check counts attempts, like the unlock screen: the PIN asked inside the app (PINVerify, used by the confirm
 * sheet, the Biometric Unlock switch and the hardware-attestation switch) and the old PIN when changing it (PINChange)
 * share the unlock screen's count and lockout rules (attemptLockoutConfig: a lockout at 5, 10 and 15 wrong PINs, then
 * every 5 from 20, each longer). A lockout locks the app; the unlock flow then shows the lockout screen.
 */
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'
import { DeviceEventEmitter } from 'react-native'
import { container } from 'tsyringe'

import { ContainerProvider } from '../../src/container-api'
import { MainContainer } from '../../src/container-impl'
import * as authModule from '../../src/contexts/auth'
import { AuthContext, LockoutReason } from '../../src/contexts/auth'
import {
  BiometricConfirmationProvider,
  requestBiometricConfirmationUI,
} from '../../src/contexts/biometric-confirmation'
import { StoreProvider, defaultState, useStore } from '../../src/contexts/store'
import PINChange from '../../src/screens/PINChange'
import PINVerify, { PINEntryUsage } from '../../src/screens/PINVerify'
import { State } from '../../src/types/state'
import { testIdWithKey } from '../../src/utils/testable'
import { WALLET_LOCKED_EVENT } from '../../src/utils/walletLocked'
import authContext from '../contexts/auth'

jest.mock('../../src/components/modals/BiometricConfirmationModal', () => () => null)

const MINUTE = 60 * 1000
let seen: State | undefined
const Spy: React.FC = () => {
  const [state] = useStore()
  seen = state
  return null
}

const lockOutUser = jest.fn()
const setup = (loginAttempts: number, pinRight: boolean) => {
  const main = new MainContainer(container.createChildContainer()).init()
  const auth = { ...authContext, verifyPIN: jest.fn().mockResolvedValue(pinRight), lockOutUser }
  const setAuthenticated = jest.fn()
  const tree = render(
    <ContainerProvider value={main}>
      <StoreProvider initialState={{ ...defaultState, loginAttempt: { loginAttempts, servedPenalty: true } }}>
        <AuthContext.Provider value={auth}>
          <Spy />
          <PINVerify setAuthenticated={setAuthenticated} usage={PINEntryUsage.ConfirmAction} />
        </AuthContext.Provider>
      </StoreProvider>
    </ContainerProvider>
  )
  const enter = async () => {
    await act(async () => {
      fireEvent.changeText(tree.getByTestId(testIdWithKey('ConfirmActionEnterPIN')), '123456')
    })
    await act(async () => {
      fireEvent.press(tree.getByTestId(testIdWithKey('ConfirmActionWithPIN')))
    })
  }
  return { tree, auth, setAuthenticated, enter }
}

beforeEach(() => {
  jest.clearAllMocks()
  seen = undefined
})

describe('the PIN asked inside the app counts attempts, like the unlock screen', () => {
  it('a wrong PIN adds one to the unlock count, and says how many tries are left', async () => {
    const { tree, setAuthenticated, enter } = setup(0, false)
    await enter()
    await waitFor(() => expect(seen?.loginAttempt.loginAttempts).toBe(1))
    expect(lockOutUser).not.toHaveBeenCalled()
    expect(setAuthenticated).not.toHaveBeenCalledWith(true)
    expect(tree.queryAllByText(/PINEnter\.IncorrectPINTries/).length).toBeGreaterThan(0)
  })

  it('the wrong PIN that reaches a lockout records it and locks the app', async () => {
    const before = Date.now()
    const { setAuthenticated, enter } = setup(4, false)
    await enter()
    await waitFor(() => expect(lockOutUser).toHaveBeenCalledWith(LockoutReason.Logout))
    expect(seen?.loginAttempt.loginAttempts).toBe(5)
    expect(seen?.loginAttempt.servedPenalty).toBe(false)
    expect(seen?.loginAttempt.lockoutDate).toBeGreaterThanOrEqual(before + MINUTE)
    expect(seen?.loginAttempt.lockoutDate).toBeLessThan(before + 2 * MINUTE)
    expect(setAuthenticated).not.toHaveBeenCalledWith(true)
  })

  it('each lockout is longer: the tenth wrong PIN locks for ten minutes', async () => {
    const before = Date.now()
    const { enter } = setup(9, false)
    await enter()
    await waitFor(() => expect(lockOutUser).toHaveBeenCalledTimes(1))
    expect(seen?.loginAttempt.lockoutDate).toBeGreaterThanOrEqual(before + 10 * MINUTE)
  })

  it('CONTROL: a wrong PIN between lockouts (the sixth) counts, and does not lock', async () => {
    const { enter } = setup(5, false)
    await enter()
    await waitFor(() => expect(seen?.loginAttempt.loginAttempts).toBe(6))
    expect(lockOutUser).not.toHaveBeenCalled()
  })

  it('a right PIN sets the count back to 0, as at the unlock screen', async () => {
    const { setAuthenticated, enter } = setup(3, true)
    await enter()
    await waitFor(() => expect(setAuthenticated).toHaveBeenCalledWith(true))
    expect(seen?.loginAttempt.loginAttempts).toBe(0)
    expect(lockOutUser).not.toHaveBeenCalled()
  })
})

describe("the old PIN's check, when changing the PIN, counts attempts too", () => {
  const useAuthSpy = jest.spyOn(authModule, 'useAuth')
  afterAll(() => useAuthSpy.mockRestore())

  const change = (loginAttempts: number, valid: boolean) => {
    const checkWalletPIN = jest.fn().mockResolvedValue(valid)
    useAuthSpy.mockReturnValue({ checkWalletPIN, rekeyWallet: jest.fn(), lockOutUser } as never)
    const main = new MainContainer(container.createChildContainer()).init()
    const tree = render(
      <ContainerProvider value={main}>
        <StoreProvider initialState={{ ...defaultState, loginAttempt: { loginAttempts, servedPenalty: true } }}>
          <Spy />
          <PINChange route={{} as never} navigation={{ navigate: jest.fn() } as never} />
        </StoreProvider>
      </ContainerProvider>
    )
    const submit = async () => {
      await act(async () => {
        fireEvent.changeText(tree.getByTestId(testIdWithKey('EnterOldPIN')), '123456')
        fireEvent.changeText(tree.getByTestId(testIdWithKey('EnterPIN')), '654321')
        fireEvent.changeText(tree.getByTestId(testIdWithKey('ReenterPIN')), '654321')
      })
      await act(async () => {
        fireEvent(tree.getByTestId(testIdWithKey('ReenterPIN')), 'submitEditing')
      })
    }
    return { checkWalletPIN, submit }
  }

  it('a wrong old PIN adds one to the count', async () => {
    const { checkWalletPIN, submit } = change(1, false)
    await submit()
    expect(checkWalletPIN).toHaveBeenCalledWith('123456')
    await waitFor(() => expect(seen?.loginAttempt.loginAttempts).toBe(2))
    expect(lockOutUser).not.toHaveBeenCalled()
  })

  it('the wrong old PIN that reaches a lockout locks the app', async () => {
    const { submit } = change(4, false)
    await submit()
    await waitFor(() => expect(lockOutUser).toHaveBeenCalledWith(LockoutReason.Logout))
    expect(seen?.loginAttempt.servedPenalty).toBe(false)
  })

  it('CONTROL: a right old PIN sets the count back to 0', async () => {
    const { submit } = change(3, true)
    await submit()
    await waitFor(() => expect(seen?.loginAttempt.loginAttempts).toBe(0))
  })
})

describe('an open confirmation ends when the app locks', () => {
  it('the request answers cancelled, so nothing goes ahead', async () => {
    render(
      <BiometricConfirmationProvider>
        <></>
      </BiometricConfirmationProvider>
    )
    let answer: { status: string } | undefined
    await act(async () => {
      void requestBiometricConfirmationUI('Keyring Lab Community', 'join', false, 'keyringPin').then(
        (r) => (answer = r)
      )
    })
    expect(answer).toBeUndefined()
    await act(async () => {
      DeviceEventEmitter.emit(WALLET_LOCKED_EVENT, LockoutReason.Logout)
    })
    expect(answer).toMatchObject({ status: 'cancelled' })
  })
})
