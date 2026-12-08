/**
 * The room reads switch: off by default in every build, and a Developer toggle that is saved.
 */
const loadRoomReadsStore = () => {
  let store: (typeof import('./store') & { PersistentStorage: any }) | undefined
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires -- isolateModules needs require to load fresh copies
    store = { ...require('./store'), PersistentStorage: require('@bifold/core').PersistentStorage }
  })
  return store as typeof import('./store') & { PersistentStorage: any }
}

describe('room reads switch', () => {
  it('is off by default', () => {
    expect(loadRoomReadsStore().initialState.developer.enableRoomReads).toBe(false)
  }, 30_000)

  it('the Developer toggle sets it and saves it', () => {
    const { reducer, initialState, BCDispatchAction, BCLocalStorageKeys, PersistentStorage } = loadRoomReadsStore()
    const save = jest.spyOn(PersistentStorage, 'storeValueForKey').mockImplementation(async () => undefined)

    const on = reducer(initialState, { type: BCDispatchAction.TOGGLE_ROOM_READS, payload: [true] })
    expect(on.developer.enableRoomReads).toBe(true)
    expect(save).toHaveBeenCalledWith(BCLocalStorageKeys.EnableRoomReads, true)

    const off = reducer(on, { type: BCDispatchAction.TOGGLE_ROOM_READS, payload: [false] })
    expect(off.developer.enableRoomReads).toBe(false)
    save.mockRestore()
  }, 30_000)
})
