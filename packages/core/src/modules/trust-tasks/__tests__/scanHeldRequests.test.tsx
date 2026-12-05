/**
 * The one-scan hold (scanHeldRequests.ts): from Yes on a site's "which VTA?" code until "Connect an agent" closes, the
 * one request that code brings is neither shown nor counted, so it is answered on that screen only. Every other
 * request shows as always; the held one comes back when the hold is released, and on its own after five minutes.
 */
import { act, renderHook } from '@testing-library/react-native'

import { HCP_SCAN_WAIT_MS } from '../../connected-agents/hcp/approveFlow'
import {
  CLIENT_VID,
  HELD_AT,
  LINK,
  OTHER_THREAD,
  OTHER_VID,
  hcpApproval,
} from '../../connected-agents/hcp/__tests__/fixtures/hcpApproval'
import { holdForScan, isHeldForScan, releaseScanHold, subscribe } from '../module/scanHeldRequests'
import { setTrustedApproversEnabled } from '../module/trustedApproversFlag'
import { vtaAgent, type VtiApproval } from '../module/vtaAgent'
import { shownApprovals, useWaitingRequestsCount, waitingRequests } from '../module/waitingRequests'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

type Setter = { set(next: Record<string, unknown>): void }
const controller = vtaAgent as unknown as Setter

// The request the scan brings, and requests that are not it, one thing changed each.
const scanned = hcpApproval({ id: 'scanned' })
const others: [string, VtiApproval][] = [
  ['another thread (another scan)', hcpApproval({ id: 'thread', parentThreadId: OTHER_THREAD })],
  ['another client', hcpApproval({ id: 'client', requester: OTHER_VID })],
  [
    "from someone else's agent",
    hcpApproval({ id: 'agent', forAgent: { agentDid: 'did:peer:2.x', asker: 'did:peer:2.y' } }),
  ],
  ['another kind of request', hcpApproval({ id: 'kind', taskType: 'https://trusttasks.org/spec/vta/x/1.0' })],
]

// The clock the fixtures use: the request was held at HELD_AT and expires five minutes later.
const NOW = HELD_AT + 10 * 1000

beforeEach(() => {
  jest.useFakeTimers()
  jest.setSystemTime(NOW)
  setTrustedApproversEnabled(true)
})
afterEach(() => {
  releaseScanHold()
  controller.set({ approvals: [], otherRequests: undefined })
  jest.useRealTimers()
})

describe('which request is held', () => {
  it("the scan's own request, while the hold lasts", () => {
    holdForScan(LINK, NOW + HCP_SCAN_WAIT_MS)
    expect(scanned.requester).toBe(CLIENT_VID)
    expect(isHeldForScan(scanned)).toBe(true)
    expect(shownApprovals([scanned])).toEqual([])
    expect(waitingRequests([scanned], NOW)).toEqual([])
  })

  it.each(others)('control: a request with %s is never held', (_what, other) => {
    holdForScan(LINK, NOW + HCP_SCAN_WAIT_MS)
    expect(isHeldForScan(other)).toBe(false)
    expect(shownApprovals([scanned, other])).toEqual([other])
  })

  it("control: with no hold, the scan's request shows as always, and the list is the same list", () => {
    const list = [scanned]
    expect(isHeldForScan(scanned)).toBe(false)
    expect(shownApprovals(list)).toBe(list)
  })
})

describe('when it shows again', () => {
  it('when the hold is released (Connect an agent closed: done, cancelled, failed or left)', () => {
    holdForScan(LINK, NOW + HCP_SCAN_WAIT_MS)
    const told = jest.fn()
    const stop = subscribe(told)
    releaseScanHold(LINK)
    stop()
    expect(told).toHaveBeenCalledTimes(1)
    expect(shownApprovals([scanned])).toEqual([scanned])
  })

  it("control: a release for another scan's link leaves this hold as it is", () => {
    holdForScan(LINK, NOW + HCP_SCAN_WAIT_MS)
    releaseScanHold({ ...LINK, uuid: 'x', threadId: OTHER_THREAD })
    releaseScanHold({ ...LINK, clientVid: OTHER_VID })
    expect(isHeldForScan(scanned)).toBe(true)
  })

  it('after five minutes on its own, and says so', () => {
    holdForScan(LINK, NOW + HCP_SCAN_WAIT_MS)
    const told = jest.fn()
    const stop = subscribe(told)
    act(() => jest.advanceTimersByTime(HCP_SCAN_WAIT_MS - 1))
    expect(isHeldForScan(scanned)).toBe(true)
    expect(told).not.toHaveBeenCalled()
    act(() => jest.advanceTimersByTime(1))
    stop()
    expect(told).toHaveBeenCalledTimes(1)
    expect(isHeldForScan(scanned)).toBe(false)
  })

  it('a new scan replaces the hold before it', () => {
    holdForScan({ ...LINK, uuid: 'x', threadId: OTHER_THREAD }, NOW + HCP_SCAN_WAIT_MS)
    holdForScan(LINK, NOW + HCP_SCAN_WAIT_MS)
    expect(isHeldForScan(scanned)).toBe(true)
    expect(isHeldForScan(others[0][1])).toBe(false)
  })
})

describe('the badge (useWaitingRequestsCount)', () => {
  it('does not count the held request, counts every other one, and counts it again on release', () => {
    const other = others[0][1]
    controller.set({ approvals: [scanned, other] })
    const clock = () => NOW
    const { result } = renderHook(() => useWaitingRequestsCount(clock))
    expect(result.current).toBe(2)
    act(() => holdForScan(LINK, NOW + HCP_SCAN_WAIT_MS))
    expect(result.current).toBe(1)
    act(() => releaseScanHold(LINK))
    expect(result.current).toBe(2)
  })
})
