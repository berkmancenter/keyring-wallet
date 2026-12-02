/**
 * The "No internet connection" banner (283.5): stayed up on 283.4 because the mediator's `/invitation` answers 404
 * and only a 2xx counted. Any answer from the mediator's https host now counts; an http (local) one still needs a 2xx.
 */
jest.mock('react-native-config', () => ({
  MEDIATOR_URL: 'https://credo-mediator.asml.berkmancenter.org/invitation?oob=abc',
}))
jest.mock('@react-native-community/netinfo', () => ({
  __esModule: true,
  NetInfoStateType: { wifi: 'wifi' },
  default: { configure: jest.fn(), addEventListener: jest.fn() },
}))
jest.mock('./logger', () => ({ __esModule: true, default: { info: jest.fn() } }))

/* eslint-disable import/first */
import NetInfo, { NetInfoStateType, type NetInfoState } from '@react-native-community/netinfo'

import BCLogger from './logger'
import { configureNetInfo, isReachableAnswer, netInfoConfig, reachabilityUrlOf } from './net-info-config'
/* eslint-enable import/first */

const configure = NetInfo.configure as jest.Mock
const addEventListener = NetInfo.addEventListener as jest.Mock
const info = BCLogger.info as jest.Mock
beforeEach(() => jest.clearAllMocks())

const HTTPS = 'https://credo-mediator.asml.berkmancenter.org/invitation'
const HTTP = 'http://localhost:3010/invitation'
const answer = (status: number) => ({ status } as Response)

describe('the reachability test', () => {
  it("https: the mediator's 404 means online (what every tester's phone met on 283.4)", () => {
    expect(isReachableAnswer(HTTPS, 404)).toBe(true)
  })

  it("https: a 200, and the health path's 202, mean online", () => {
    expect(isReachableAnswer(HTTPS, 200)).toBe(true)
    expect(isReachableAnswer(HTTPS, 202)).toBe(true)
  })

  it('https: a 5xx (503) does not count: the server answered, but not as itself', () => {
    expect(isReachableAnswer(HTTPS, 503)).toBe(false)
    expect(isReachableAnswer(HTTPS, 500)).toBe(false)
  })

  it('http (a local yarn mediator): only a 2xx, as before, since a captive portal can answer a plain request', () => {
    expect(isReachableAnswer(HTTP, 200)).toBe(true)
    // CONTROL: the same 404 that counts over https does not over http.
    expect(isReachableAnswer(HTTP, 404)).toBe(false)
    expect(isReachableAnswer(HTTP, 302)).toBe(false)
  })

  it('the configured test reads the configured URL: the mediator URL up to its "?", over https', async () => {
    expect(netInfoConfig.reachabilityUrl).toBe(HTTPS)
    expect(await netInfoConfig.reachabilityTest?.(answer(404))).toBe(true)
    expect(await netInfoConfig.reachabilityTest?.(answer(503))).toBe(false)
  })

  it('waits 10 s, and uses its own (not native) reachability: no answer in time is not reachable', () => {
    expect(netInfoConfig.reachabilityRequestTimeout).toBe(10 * 1000)
    expect(netInfoConfig.useNativeReachability).toBe(false)
  })

  it('logs the host and the answer once per change, never the path or the query', async () => {
    await netInfoConfig.reachabilityTest?.(answer(404))
    await netInfoConfig.reachabilityTest?.(answer(404))
    await netInfoConfig.reachabilityTest?.(answer(503))
    expect(info.mock.calls).toEqual([
      [
        '[NetInfo] reachability check answered',
        { host: 'credo-mediator.asml.berkmancenter.org', status: 404, reachable: true },
      ],
      [
        '[NetInfo] reachability check answered',
        { host: 'credo-mediator.asml.berkmancenter.org', status: 503, reachable: false },
      ],
    ])
    expect(JSON.stringify(info.mock.calls)).not.toMatch(/invitation|oob/)
  })
})

// 283.5: netInfoConfig was never applied, so netinfo ran its default check (clients3.google.com, which timed out on a
// tester's network while the internet worked) and the banner stayed. App.tsx calls this at start (netInfoAtStart.test).
describe('configureNetInfo', () => {
  it('applies our configuration to netinfo', () => {
    expect(configureNetInfo()).toBe(true)
    expect(configure).toHaveBeenCalledTimes(1)
    expect(configure).toHaveBeenCalledWith(netInfoConfig)
  })

  it('logs each change of reachability once, with what netinfo saw', () => {
    configureNetInfo()
    const listener = addEventListener.mock.calls[0][0] as (state: Partial<NetInfoState>) => void
    info.mockClear()
    listener({ isInternetReachable: false, isConnected: true, type: NetInfoStateType.wifi })
    listener({ isInternetReachable: false, isConnected: true, type: NetInfoStateType.wifi })
    listener({ isInternetReachable: true, isConnected: true, type: NetInfoStateType.wifi })
    expect(info.mock.calls.map(([line, data]) => [line, data.isInternetReachable])).toEqual([
      ['[NetInfo] internet reachable changed', false],
      ['[NetInfo] internet reachable changed', true],
    ])
  })

  it('CONTROL: with no mediator URL, netinfo keeps its defaults (a blank URL would read as offline for ever)', () => {
    expect(configureNetInfo('')).toBe(false)
    expect(configure).not.toHaveBeenCalled()
    expect(addEventListener).not.toHaveBeenCalled()
  })

  it('a build with no MEDIATOR_URL at all (undefined) has no URL to check', () => {
    expect(reachabilityUrlOf(undefined)).toBe('')
    expect(reachabilityUrlOf('')).toBe('')
  })

  it("checks the mediator's URL without its query, whatever URL it is given", () => {
    expect(configureNetInfo('https://mediator.example.org/invitation?oob=xyz')).toBe(true)
    expect(configure.mock.calls[0][0].reachabilityUrl).toBe('https://mediator.example.org/invitation')
  })
})
