/**
 * The D63 pairing switch: off by default in every build, and a Developer toggle that is saved.
 */
const loadD63Store = () => {
  let store: (typeof import('./store') & { PersistentStorage: any }) | undefined
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires -- isolateModules needs require to load fresh copies
    store = { ...require('./store'), PersistentStorage: require('@bifold/core').PersistentStorage }
  })
  return store as typeof import('./store') & { PersistentStorage: any }
}

describe('D63 pairing switch', () => {
  it('is off by default', () => {
    expect(loadD63Store().initialState.developer.enableD63Pairing).toBe(false)
  }, 30_000)

  it('the Developer toggle sets it and saves it', () => {
    const { reducer, initialState, BCDispatchAction, BCLocalStorageKeys, PersistentStorage } = loadD63Store()
    const save = jest.spyOn(PersistentStorage, 'storeValueForKey').mockImplementation(async () => undefined)

    const on = reducer(initialState, { type: BCDispatchAction.TOGGLE_D63_PAIRING, payload: [true] })
    expect(on.developer.enableD63Pairing).toBe(true)
    expect(save).toHaveBeenCalledWith(BCLocalStorageKeys.EnableD63Pairing, true)

    const off = reducer(on, { type: BCDispatchAction.TOGGLE_D63_PAIRING, payload: [false] })
    expect(off.developer.enableD63Pairing).toBe(false)
    save.mockRestore()
  }, 30_000)
})
