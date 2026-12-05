/**
 * The room-name switch, as the D63 pairing switch: off by default in every build, and a Developer toggle that is
 * saved.
 */
const loadRoomNameStore = () => {
  let store: (typeof import('./store') & { PersistentStorage: any }) | undefined
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires -- isolateModules needs require to load fresh copies
    store = { ...require('./store'), PersistentStorage: require('@bifold/core').PersistentStorage }
  })
  return store as typeof import('./store') & { PersistentStorage: any }
}

describe('room-name switch', () => {
  it('is off by default', () => {
    expect(loadRoomNameStore().initialState.developer.enableRoomNameWriting).toBe(false)
  }, 30_000)

  it('the Developer toggle sets it and saves it', () => {
    const { reducer, initialState, BCDispatchAction, BCLocalStorageKeys, PersistentStorage } = loadRoomNameStore()
    const save = jest.spyOn(PersistentStorage, 'storeValueForKey').mockImplementation(async () => undefined)

    const on = reducer(initialState, { type: BCDispatchAction.TOGGLE_ROOM_NAME_WRITING, payload: [true] })
    expect(on.developer.enableRoomNameWriting).toBe(true)
    expect(save).toHaveBeenCalledWith(BCLocalStorageKeys.EnableRoomNameWriting, true)

    const off = reducer(on, { type: BCDispatchAction.TOGGLE_ROOM_NAME_WRITING, payload: [false] })
    expect(off.developer.enableRoomNameWriting).toBe(false)
    save.mockRestore()
  }, 30_000)
})
