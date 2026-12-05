/**
 * C (12-05 run): 'Revoked. Telling "<name>"…' stayed for 2 minutes while the site was offline. Ten seconds after the
 * line first shows with no confirmation, it says the site will be told when it is next online (the access has already
 * ended; only the notice waits); a confirmation after that shows "was told at" as before. The 10 s are measured once,
 * from the revoke (or from when the line first showed, if earlier), so re-renders, re-reads and polls do not restart
 * them, and a screen opened again later shows the later line at once. Fake timers: the 10 s are the phone's clock.
 */
import { act, render } from '@testing-library/react-native'
import React from 'react'
import { ActivityIndicator } from 'react-native'

import { BasicAppContext } from '../../../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../../../utils/testable'
import MemoryAccessRow from '../../../components/MemoryAccessRow'
import { hcpText } from '../../copy'
import { hcpNoticeLine } from '../../status'
import type { HcpConnection, HcpNoticeState } from '../../types'
import HcpNoticeLine, { HCP_TELLING_LATER_MS } from '../HcpNoticeLine'

const T0 = Date.parse('2026-12-05T11:00:00.000Z')
const NAME = 'Riverside School'
const en = (key: Parameters<typeof hcpText>[0], params?: Record<string, string>) => hcpText(key, 'en', params)
const formatTime = (iso: string) => iso.slice(11, 16)
const TELLING = en('RevokeTelling', { name: NAME })
const LATER = en('RevokeTellingLater', { name: NAME })
const TOLD_AT = '2026-12-05T11:03:00.000Z'
const TOLD = en('RevokeTold', { name: NAME, time: '11:03' })

const revoked = (
  notice?: HcpNoticeState,
  revokedAt: string | undefined = new Date(T0).toISOString()
): HcpConnection => ({
  id: 'did:key:z6MkSchool',
  name: NAME,
  grantId: 'urn:uuid:3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b',
  threadId: 'urn:uuid:7c2a9e41-5b3d-4f6a-8e1c-0a9b8d7c6e51',
  approvedAt: '2026-12-05T10:00:00.000Z',
  expiresAt: '2026-12-05T12:00:00.000Z',
  ...(revokedAt ? { revokedAt } : {}),
  ...(notice ? { notice } : {}),
})
// A poll that read nothing new writes the record again: a new object, the same notice.
const polled = () => revoked({ state: 'telling', lastPolledAt: new Date(Date.now()).toISOString() })
const told = () => revoked({ state: 'told', at: TOLD_AT })

const line = (c: HcpConnection, withRevokedAt = true) => (
  <BasicAppContext>
    <HcpNoticeLine
      line={hcpNoticeLine(c)}
      formatTime={formatTime}
      {...(withRevokedAt && c.revokedAt ? { revokedAt: c.revokedAt } : {})}
    />
  </BasicAppContext>
)

type Shown = ReturnType<typeof render>
const said = (view: Shown) => view.getByTestId(testIdWithKey('HcpNoticeLine')).props.accessibilityLabel
const spinning = (view: Shown) => view.UNSAFE_queryAllByType(ActivityIndicator).length > 0
const advance = (ms: number) =>
  act(() => {
    jest.advanceTimersByTime(ms)
  })

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] })
  jest.setSystemTime(T0)
})
afterEach(() => {
  jest.useRealTimers()
})

describe('a revoke whose notice waits (C)', () => {
  it('the later line reads as agreed', () => {
    expect(HCP_TELLING_LATER_MS).toBe(10_000)
    expect(LATER).toBe('Revoked. "Riverside School" will be told when it\'s next online.')
  })

  it('before 10 s it says "Telling…", with its spinner', () => {
    const view = render(line(revoked()))
    expect(said(view)).toBe(TELLING)
    expect(spinning(view)).toBe(true)
    advance(HCP_TELLING_LATER_MS - 1)
    expect(said(view)).toBe(TELLING)
    expect(spinning(view)).toBe(true)
  })

  it('after 10 s with no confirmation it says the site will be told when it is next online, with no spinner', () => {
    const view = render(line(revoked()))
    advance(HCP_TELLING_LATER_MS)
    expect(said(view)).toBe(LATER)
    expect(view.getByText(LATER)).toBeTruthy()
    expect(spinning(view)).toBe(false)
  })

  it('a confirmation after that shows "was told at", as before', () => {
    const view = render(line(revoked()))
    advance(HCP_TELLING_LATER_MS + 5_000)
    expect(said(view)).toBe(LATER)
    view.rerender(line(told()))
    expect(said(view)).toBe(TOLD)
    advance(60_000)
    expect(said(view)).toBe(TOLD)
  })

  // control: the later line never hides a confirmation, nor shows once one has come.
  it('control: a confirmation inside 10 s never shows the later line', () => {
    const view = render(line(revoked()))
    advance(5_000)
    view.rerender(line(told()))
    expect(said(view)).toBe(TOLD)
    for (let s = 0; s < 30; s++) {
      advance(1_000)
      expect(said(view)).toBe(TOLD)
    }
  })

  it('re-renders and polls do not restart the 10 s', () => {
    const view = render(line(revoked()))
    advance(6_000)
    view.rerender(line(polled()))
    advance(3_000)
    view.rerender(line(polled()))
    expect(said(view)).toBe(TELLING)
    advance(1_000)
    expect(said(view)).toBe(LATER)
    // Polls after the switch keep it.
    view.rerender(line(polled()))
    expect(said(view)).toBe(LATER)
  })

  it('a screen opened again is measured from the revoke: the rest of the 10 s, or the later line at once', () => {
    const first = render(line(revoked()))
    advance(6_000)
    first.unmount()
    const again = render(line(polled()))
    expect(said(again)).toBe(TELLING)
    advance(4_000)
    expect(said(again)).toBe(LATER)
    again.unmount()
    advance(60 * 60 * 1000)
    expect(said(render(line(polled())))).toBe(LATER)
  })

  // control: without the revoke's time the wait runs from when the line first showed, and still is not restarted.
  it('control: with no revokedAt it is measured from when the line first showed', () => {
    advance(60 * 60 * 1000)
    const view = render(line(revoked(), false))
    expect(said(view)).toBe(TELLING)
    advance(6_000)
    view.rerender(line(polled(), false))
    advance(3_999)
    expect(said(view)).toBe(TELLING)
    advance(1)
    expect(said(view)).toBe(LATER)
  })

  // control: only "Telling…" waits for the switch; every other line is drawn as before, whatever the time.
  it('control: the other outcomes are unchanged after 10 s', () => {
    const cases: Array<[HcpNoticeState, string]> = [
      [
        { state: 'notTold', usableUntil: '2026-12-05T13:00:00.000Z' },
        en('RevokeNotTold', { name: NAME, time: '13:00' }),
      ],
      [{ state: 'nothingDisclosed' }, en('RevokeNothingDisclosed')],
      [{ state: 'ended' }, en('RevokeAlreadyEnded', { name: NAME })],
      [{ state: 'disconnected' }, en('RevokeAlreadyDisconnected', { name: NAME })],
    ]
    for (const [notice, words] of cases) {
      const view = render(line(revoked(notice)))
      advance(HCP_TELLING_LATER_MS * 3)
      expect(said(view)).toBe(words)
      view.unmount()
    }
  })

  // The VTA's grant list shows the grant revoked while the notice still waits (`vtaRevoked`, read from about 2 minutes):
  // the same waiting notice, so the same rule, "Telling…" before 10 s and the later line from then.
  const waiting = () =>
    revoked({ state: 'telling', lastPolledAt: new Date(Date.now()).toISOString(), vtaRevoked: true })
  const WAITING = en('RevokeWaitingForAgent')

  it('the waiting state after 10 s shows the later line, with no spinner, never "Waiting for the agent"', () => {
    const view = render(line(revoked()))
    advance(30_000)
    view.rerender(line(waiting()))
    expect(said(view)).toBe(LATER)
    expect(spinning(view)).toBe(false)
    expect(view.queryByText(WAITING)).toBeNull()
  })

  it('the waiting state before 10 s shows "Telling…", as the other waiting state does', () => {
    const view = render(line(waiting(), false))
    expect(said(view)).toBe(TELLING)
    expect(spinning(view)).toBe(true)
    advance(HCP_TELLING_LATER_MS)
    expect(said(view)).toBe(LATER)
  })

  it('no Telling, later, Waiting sequence: an offline site stays on the later line until the notice settles', () => {
    const view = render(line(revoked()))
    const seen: string[] = [said(view)]
    // Polled every 5 s for the first 2 minutes, then the poll learns the VTA lists the grant revoked.
    for (let t = 5_000; t <= 120_000; t += 5_000) {
      advance(5_000)
      view.rerender(line(polled()))
      seen.push(said(view))
    }
    for (let m = 0; m < 5; m++) {
      advance(60_000)
      view.rerender(line(waiting()))
      seen.push(said(view))
    }
    expect([...new Set(seen)]).toEqual([TELLING, LATER])
    expect(seen).not.toContain(WAITING)
    view.rerender(line(told()))
    expect(said(view)).toBe(TOLD)
  })

  // control: a confirmation still wins over the waiting state, before and after the later line.
  it('control: Told still wins over the waiting state', () => {
    const view = render(line(waiting()))
    advance(HCP_TELLING_LATER_MS)
    expect(said(view)).toBe(LATER)
    view.rerender(line(told()))
    expect(said(view)).toBe(TOLD)
    const early = render(line(waiting(), false))
    early.rerender(line(told(), false))
    advance(HCP_TELLING_LATER_MS * 3)
    expect(said(early)).toBe(TOLD)
  })

  it('in the AI agents list row: the poll’s re-reads keep the 10 s, and the later line shows at 10 s', () => {
    const row = (c: HcpConnection) => (
      <BasicAppContext>
        <MemoryAccessRow
          connection={c}
          now={new Date(Date.now())}
          formatTime={formatTime}
          onOpen={() => undefined}
          onRevoke={() => undefined}
          onWhatItSaw={() => undefined}
        />
      </BasicAppContext>
    )
    const view = render(row(revoked()))
    expect(said(view)).toBe(TELLING)
    for (let polls = 0; polls < 3; polls++) {
      advance(3_000)
      view.rerender(row(polled()))
    }
    expect(said(view)).toBe(TELLING)
    advance(1_000)
    expect(said(view)).toBe(LATER)
    view.rerender(row(told()))
    expect(said(view)).toBe(TOLD)
  })
})
