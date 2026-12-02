/**
 * The "No internet connection" banner (283.5): stayed up on 283.4 because the mediator's `/invitation` answers 404
 * and only a 2xx counted. Any answer from the mediator's https host now counts; an http (local) one still needs a 2xx.
 */
jest.mock('react-native-config', () => ({
  MEDIATOR_URL: 'https://credo-mediator.asml.berkmancenter.org/invitation?oob=abc',
}))

// eslint-disable-next-line import/first
import { isReachableAnswer, netInfoConfig } from './net-info-config'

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

  it('keeps its 3 s timeout and its own (not native) reachability: no answer in time is not reachable', () => {
    expect(netInfoConfig.reachabilityRequestTimeout).toBe(3000)
    expect(netInfoConfig.useNativeReachability).toBe(false)
  })
})
