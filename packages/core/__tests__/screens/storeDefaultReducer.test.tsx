/**
 * StoreProvider's default reducer is there at its first render, whatever order the modules load in.
 *
 * contexts/auth imports contexts/reducers/store, which reaches PINVerify (through components/views/Banner); PINVerify
 * reads the store (its attempt count), so contexts/store first loads while reducers/store is still loading. A copy of
 * the reducer taken at that moment is empty, and StoreProvider then failed with "reducer is not a function". It reads
 * the import when it renders instead.
 *
 * This file's first import is contexts/auth, so the modules load in that order here.
 */
/* eslint-disable import/order */
import '../../src/contexts/auth'
import { defaultReducer, defaultState, StoreProvider, useStore } from '../../src/contexts/store'
import { act, render } from '@testing-library/react-native'
import React from 'react'
/* eslint-enable import/order */

describe("StoreProvider's default reducer", () => {
  it('is there at the first render when the store loads through the import cycle, and dispatching works', () => {
    let seen: ReturnType<typeof useStore> | undefined
    const Probe = () => {
      seen = useStore()
      return null
    }
    render(
      <StoreProvider initialState={{ ...defaultState, loginAttempt: { loginAttempts: 0, servedPenalty: true } }}>
        <Probe />
      </StoreProvider>
    )
    act(() => {
      seen?.[1]({ type: 'loginAttempt/loginAttemptUpdated', payload: [{ loginAttempts: 2 }] } as never)
    })
    expect(seen?.[0].loginAttempt.loginAttempts).toBe(2)
  })

  it('CONTROL: the copy taken at load is empty in that order, which is why the provider does not use it', () => {
    expect(defaultReducer).toBeUndefined()
  })
})
