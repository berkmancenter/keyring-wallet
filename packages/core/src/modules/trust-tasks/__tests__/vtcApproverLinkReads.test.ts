/**
 * The holds' read of the stored links (vtcApprover/linkReads): the wallet's own records, and a read that fails says so
 * instead of answering with no links.
 */
import { DeviceEventEmitter } from 'react-native'

import { VTA_UNLINK_BEGUN_EVENT, VTA_UNLINK_OVER_EVENT } from '../module/unlinkEvent'
import { acceptTicket, isHeld, noteAccepted } from '../vtcApprover/holds'
import { readHolds } from '../vtcApprover/linkReads'

const A = 'did:web:a.example'
const B = 'did:web:b.example'

/** A wallet whose stored links are `linked`, or whose read fails. */
const wallet = (linked: string[] | Error) =>
  ({
    genericRecords: {
      findAllByQuery: jest.fn(async () => {
        if (linked instanceof Error) throw linked
        return linked.map((vtaDid) => ({ content: { vtaDid, label: vtaDid, linkedAt: '2026-12-04T00:00:00Z' } }))
      }),
    },
  }) as never

test('reads the wallet’s stored links: the first read lifts what it settles', async () => {
  const keys = { endForAgent: jest.fn(async () => undefined) }
  noteAccepted(acceptTicket(A))
  expect(isHeld(A)).toBe(true)
  expect(await readHolds(wallet([A]), keys)).toBe(true)
  expect(isHeld(A)).toBe(false)
})

test('a link gone after an unlink ends that agent’s keys, and only that agent’s', async () => {
  const keys = { endForAgent: jest.fn(async () => undefined) }
  noteAccepted(acceptTicket(B))
  const pair = { token: 'reads-1', vtaDid: B }
  DeviceEventEmitter.emit(VTA_UNLINK_BEGUN_EVENT, pair)
  DeviceEventEmitter.emit(VTA_UNLINK_OVER_EVENT, pair)
  expect(await readHolds(wallet([A]), keys)).toBe(true)
  expect(keys.endForAgent).toHaveBeenCalledTimes(1)
  expect(keys.endForAgent).toHaveBeenCalledWith(B)
})

test('a read that fails ends nothing and changes nothing', async () => {
  const keys = { endForAgent: jest.fn(async () => undefined) }
  const pair = { token: 'reads-2', vtaDid: A }
  DeviceEventEmitter.emit(VTA_UNLINK_BEGUN_EVENT, pair)
  DeviceEventEmitter.emit(VTA_UNLINK_OVER_EVENT, pair)
  expect(await readHolds(wallet(new Error('wallet locked')), keys)).toBe(false)
  expect(keys.endForAgent).not.toHaveBeenCalled()
  expect(isHeld(A)).toBe(true)
})
