import { useCallback } from 'react'
import { useNavigation, CommonActions } from '@react-navigation/native'
import { useStore } from '../contexts/store'
import { DispatchAction } from '../contexts/reducers/store'
import { Screens } from '../types/navigators'
import { TOKENS, useServices } from '../container-api'
import { attemptLockoutConfig } from '../constants'

export const useAttemptLockout = () => {
  const [store, dispatch] = useStore()
  const navigation = useNavigation()
  // set the attempt lockout time
  return useCallback(
    async (penalty: number) => {
      dispatch({
        type: DispatchAction.ATTEMPT_UPDATED,
        payload: [
          {
            loginAttempts: store.loginAttempt.loginAttempts + 1,
            lockoutDate: Date.now() + penalty,
            servedPenalty: false,
          },
        ],
      })
      navigation.dispatch(
        CommonActions.reset({
          index: 0,
          routes: [{ name: Screens.AttemptLockout }],
        })
      )
    },
    [store, dispatch, navigation]
  )
}

export const useGetLockoutPenalty = () => {
  const [{ attemptLockoutConfig: { baseRules, thresholdRules } = attemptLockoutConfig }] = useServices([TOKENS.CONFIG])
  return useCallback(
    (attempts: number) => {
      let penalty = baseRules[attempts]
      if (!penalty && attempts >= thresholdRules.threshold && !(attempts % thresholdRules.increment)) {
        penalty = thresholdRules.thresholdPenaltyDuration
      }
      return penalty
    },
    [baseRules, thresholdRules]
  )
}

// This method is used to notify the app that the user is able to receive
// another lockout penalty
export const useUnMarkServedPenalty = () => {
  const [store, dispatch] = useStore()
  return useCallback(() => {
    dispatch({
      type: DispatchAction.ATTEMPT_UPDATED,
      payload: [
        {
          loginAttempts: store.loginAttempt.loginAttempts,
          lockoutDate: undefined,
          servedPenalty: undefined,
        },
      ],
    })
  }, [dispatch, store.loginAttempt.loginAttempts])
}

export const useLockout = () => {
  const getLockoutPenalty = useGetLockoutPenalty()
  const attemptLockout = useAttemptLockout()
  const unMarkServedPenalty = useUnMarkServedPenalty()
  return {
    getLockoutPenalty,
    attemptLockout,
    unMarkServedPenalty,
  }
}

/** What a PIN check is told after a wrong PIN: how many tries are left before a lockout, or that it locked. */
export type WrongPINOutcome = { lockedOut: true } | { lockedOut: false; attemptsLeft: number }

/**
 * The unlock screen's attempt count, for every other PIN check (the PIN asked inside the app, and the old PIN when
 * changing it): the PIN check counts attempts, like the unlock screen, on the same count and with the same lockout
 * rules (`attemptLockoutConfig`).
 *
 * - `wrong()` adds one to the count. When the count reaches a lockout, it records the lockout as the unlock screen does
 *   and locks the app: the unlock flow then shows the lockout screen first (onboarding's AttemptLockout task, while
 *   `servedPenalty` is false). No navigation is needed, so a check drawn outside the navigator (a sheet) can use it.
 * - `right()` sets the count back to 0, as a right PIN at the unlock screen does.
 *
 * `lockApp` is the caller's `useAuth().lockOutUser` with its reason, passed in: this file does not import the auth
 * context, which would close an import cycle through it.
 */
export const usePINCheckAttempts = (lockApp: () => void) => {
  const [store, dispatch] = useStore()
  const getLockoutPenalty = useGetLockoutPenalty()
  const [{ attemptLockoutConfig: { thresholdRules } = attemptLockoutConfig }] = useServices([TOKENS.CONFIG])
  const wrong = useCallback((): WrongPINOutcome => {
    const loginAttempts = store.loginAttempt.loginAttempts + 1
    const penalty = getLockoutPenalty(loginAttempts)
    if (penalty !== undefined) {
      dispatch({
        type: DispatchAction.ATTEMPT_UPDATED,
        payload: [{ loginAttempts, lockoutDate: Date.now() + penalty, servedPenalty: false }],
      })
      lockApp()
      return { lockedOut: true }
    }
    dispatch({ type: DispatchAction.ATTEMPT_UPDATED, payload: [{ loginAttempts }] })
    const attemptsLeft =
      (thresholdRules.increment - (loginAttempts % thresholdRules.increment)) % thresholdRules.increment
    return { lockedOut: false, attemptsLeft }
  }, [store.loginAttempt.loginAttempts, getLockoutPenalty, dispatch, lockApp, thresholdRules.increment])
  const right = useCallback(() => {
    dispatch({ type: DispatchAction.ATTEMPT_UPDATED, payload: [{ loginAttempts: 0 }] })
  }, [dispatch])
  return { wrong, right }
}
