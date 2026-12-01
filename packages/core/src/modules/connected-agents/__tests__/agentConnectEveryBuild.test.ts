/**
 * Agent connect and its rooms tier are in every build, store builds included, and off by default (Alberto,
 * 2026-11-30): with no build value at all, as a store build has none, both switches start off, and each setter
 * turns its switch on and off. The rooms tier reads on only while agent connect is on.
 */
jest.mock('react-native-config', () => ({ __esModule: true, default: {}, Config: {} }))

type Switches = {
  connect: typeof import('../agentConnectFlag')
  rooms: typeof import('../agentRoomsFlag')
}

/** The two switch modules, fresh, as a build loads them on start. */
function load(): Switches {
  let loaded: Switches | undefined
  jest.isolateModules(() => {
    loaded = { connect: require('../agentConnectFlag'), rooms: require('../agentRoomsFlag') }
  })
  return loaded as Switches
}

describe('a build with no build value, as every store build is', () => {
  it('both switches start off', () => {
    const m = load()
    expect(m.connect.isAgentConnectEnabled()).toBe(false)
    expect(m.rooms.isAgentRoomsEnabled()).toBe(false)
  })

  it("the rooms tier starts off even with agent connect turned on: its own default, not only agent connect's", () => {
    const m = load()
    m.connect.setAgentConnectEnabled(true)
    expect(m.rooms.isAgentRoomsEnabled()).toBe(false)
  })

  it("agent connect's setter turns it on and off", () => {
    const m = load()
    m.connect.setAgentConnectEnabled(true)
    expect(m.connect.isAgentConnectEnabled()).toBe(true)
    m.connect.setAgentConnectEnabled(false)
    expect(m.connect.isAgentConnectEnabled()).toBe(false)
  })

  it("the rooms tier's setter turns it on, read only while agent connect is on (control: agent connect off)", () => {
    const m = load()
    m.rooms.setAgentRoomsEnabled(true)
    expect(m.rooms.isAgentRoomsEnabled()).toBe(false)
    m.connect.setAgentConnectEnabled(true)
    expect(m.rooms.isAgentRoomsEnabled()).toBe(true)
    m.rooms.setAgentRoomsEnabled(false)
    expect(m.rooms.isAgentRoomsEnabled()).toBe(false)
  })

  it("the package's own exports set the same switches, with nothing in front of them", () => {
    let core: typeof import('../../../index') | undefined
    let m: Switches | undefined
    jest.isolateModules(() => {
      core = require('../../../index')
      m = { connect: require('../agentConnectFlag'), rooms: require('../agentRoomsFlag') }
    })
    const { setAgentConnectEnabled, setAgentRoomsEnabled } = core as typeof import('../../../index')
    const s = m as Switches
    setAgentConnectEnabled(true)
    setAgentRoomsEnabled(true)
    expect([s.connect.isAgentConnectEnabled(), s.rooms.isAgentRoomsEnabled()]).toEqual([true, true])
    setAgentConnectEnabled(false)
    expect([s.connect.isAgentConnectEnabled(), s.rooms.isAgentRoomsEnabled()]).toEqual([false, false])
  })
})
