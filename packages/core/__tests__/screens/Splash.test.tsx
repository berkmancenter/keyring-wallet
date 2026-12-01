import { act, render, waitFor } from '@testing-library/react-native'
import React from 'react'
import { DeviceEventEmitter } from 'react-native'
import { container } from 'tsyringe'

import { EventTypes } from '../../src/constants'
import { AuthContext } from '../../src/contexts/auth'
import { StoreContext, defaultState } from '../../src/contexts/store'
import Splash from '../../src/screens/Splash'
import authContext from '../contexts/auth'
import { CustomBasicAppContext } from '../helpers/app'
import { TOKENS } from '../../src/container-api'
import { MainContainer } from '../../src/container-impl'
import { BifoldError } from '../../src/types/error'
import { WalletStoreMissingError } from '../../src/utils/walletStoreAtStart'

jest.mock('../../src/services/keychain', () => ({
  loadLoginAttempt: jest.fn(),
}))

describe('Splash Screen', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })
  beforeAll(() => {
    jest.useFakeTimers()
  })
  afterEach(() => {
    jest.clearAllTimers()
  })
  afterAll(() => {
    jest.useRealTimers()
  })
  test('Renders default correctly', async () => {
    const context = new MainContainer(container.createChildContainer()).init()
    const config = context.resolve(TOKENS.CONFIG)
    context.container.registerInstance(TOKENS.CONFIG, { ...config, enableAttestation: false })
    context.container.registerInstance(TOKENS.FN_ATTESTATION_GET_CHALLENGE, () => '')
    context.container.registerInstance(TOKENS.FN_ATTESTATION_GET_JWT, () => '')
    const tree = render(
      <CustomBasicAppContext container={context}>
        <AuthContext.Provider value={authContext}>
          <Splash initializeAgent={jest.fn()} />
        </AuthContext.Provider>
      </CustomBasicAppContext>
    )
    await act(() => {
      jest.runAllTimers()
    })
    expect(tree).toMatchSnapshot()
  })
})

// A start that fails, as the screen reports it. The person is authenticated and the key is in memory, so the screen
// starts the agent with the function it was given.
describe('a start that fails', () => {
  const shown = async (failure: unknown): Promise<BifoldError> => {
    const context = new MainContainer(container.createChildContainer()).init()
    const config = context.resolve(TOKENS.CONFIG)
    context.container.registerInstance(TOKENS.CONFIG, { ...config, enableAttestation: false })
    context.container.registerInstance(TOKENS.FN_ATTESTATION_GET_CHALLENGE, () => '')
    context.container.registerInstance(TOKENS.FN_ATTESTATION_GET_JWT, () => '')
    const errors: BifoldError[] = []
    const sub = DeviceEventEmitter.addListener(EventTypes.ERROR_ADDED, (error: BifoldError) => errors.push(error))
    const state = { ...defaultState, stateLoaded: true, authentication: { didAuthenticate: true } }
    const auth = { ...authContext, walletSecret: { id: 'wallet', key: 'key', salt: 'salt' } }
    const start = jest.fn(async () => {
      throw failure
    })
    const view = render(
      <CustomBasicAppContext container={context}>
        <StoreContext.Provider value={[state, jest.fn()]}>
          <AuthContext.Provider value={auth as unknown as AuthContext}>
            <Splash initializeAgent={start} />
          </AuthContext.Provider>
        </StoreContext.Provider>
      </CustomBasicAppContext>
    )
    await waitFor(() => expect(errors).toHaveLength(1))
    expect(start).toHaveBeenCalledTimes(1)
    sub.remove()
    view.unmount()
    return errors[0]
  }

  test('nobody is authenticated: the screen starts nothing; CONTROL: authenticated, it starts once', async () => {
    const context = new MainContainer(container.createChildContainer()).init()
    const config = context.resolve(TOKENS.CONFIG)
    context.container.registerInstance(TOKENS.CONFIG, { ...config, enableAttestation: false })
    context.container.registerInstance(TOKENS.FN_ATTESTATION_GET_CHALLENGE, () => '')
    context.container.registerInstance(TOKENS.FN_ATTESTATION_GET_JWT, () => '')
    const start = jest.fn(async () => undefined)
    const auth = { ...authContext, walletSecret: { id: 'wallet', key: 'key', salt: 'salt' } }
    const tree = (didAuthenticate: boolean) => (
      <CustomBasicAppContext container={context}>
        <StoreContext.Provider
          value={[{ ...defaultState, stateLoaded: true, authentication: { didAuthenticate } }, jest.fn()]}
        >
          <AuthContext.Provider value={auth as unknown as AuthContext}>
            <Splash initializeAgent={start} />
          </AuthContext.Provider>
        </StoreContext.Provider>
      </CustomBasicAppContext>
    )
    const view = render(tree(false))
    await act(async () => void (await new Promise((resolve) => setImmediate(resolve))))
    expect(start).not.toHaveBeenCalled()
    view.rerender(tree(true))
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    view.unmount()
  })

  test('the wallet store is missing after setup: the words and the number the PIN screen shows for it', async () => {
    const error = await shown(new WalletStoreMissingError(new Error('no such store')))
    expect([error.code, error.title, error.description]).toEqual([1041, 'Error.Title1041', 'Error.Message1041'])
  })

  test('the same, when it is the cause of the error the start threw', async () => {
    const wrapped = new Error('the start failed') as Error & { cause?: unknown }
    wrapped.cause = new WalletStoreMissingError(new Error('no such store'))
    expect((await shown(wrapped)).code).toBe(1041)
  })

  test("CONTROL: any other failure is the start's own problem, as before", async () => {
    const error = await shown(new Error('the message service did not answer'))
    expect([error.code, error.title, error.description]).toEqual([1045, 'Error.Title1045', 'Error.Message1045'])
  })
})
