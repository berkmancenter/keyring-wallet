/**
 * The OpenID links switch: off by default in every build, and a Developer toggle that is saved.
 */
const loadOpenIdStore = () => {
  let store: (typeof import('./store') & { PersistentStorage: any }) | undefined
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires -- isolateModules needs require to load fresh copies
    store = { ...require('./store'), PersistentStorage: require('@bifold/core').PersistentStorage }
  })
  return store as typeof import('./store') & { PersistentStorage: any }
}

describe('OpenID links switch', () => {
  it('is off by default', () => {
    expect(loadOpenIdStore().initialState.developer.enableOpenIdLinks).toBe(false)
  }, 30_000)

  it('the Developer toggle sets it and saves it', () => {
    const { reducer, initialState, BCDispatchAction, BCLocalStorageKeys, PersistentStorage } = loadOpenIdStore()
    const save = jest.spyOn(PersistentStorage, 'storeValueForKey').mockImplementation(async () => undefined)

    const on = reducer(initialState, { type: BCDispatchAction.TOGGLE_OPENID_LINKS, payload: [true] })
    expect(on.developer.enableOpenIdLinks).toBe(true)
    expect(save).toHaveBeenCalledWith(BCLocalStorageKeys.EnableOpenIdLinks, true)

    const off = reducer(on, { type: BCDispatchAction.TOGGLE_OPENID_LINKS, payload: [false] })
    expect(off.developer.enableOpenIdLinks).toBe(false)
    save.mockRestore()
  }, 30_000)
})
