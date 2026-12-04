/**
 * The holds on approver keys (vtcApprover/holds): when an agent is held, when the hold is lifted, and when its keys
 * end. Each test loads the module fresh, so no hold is left over from another test.
 */
import type * as HoldsModule from '../vtcApprover/holds'

const A = 'did:web:a.example'
const B = 'did:web:b.example'

type Fresh = typeof HoldsModule & {
  emit: (event: string, payload: unknown) => void
  begin: (token: string, vtaDid: string | undefined) => void
  over: (token: string, vtaDid?: string) => void
  refuse: (vtaDid: string) => void
  read: (linked: string[], refusedNow?: (vtaDid: string) => boolean) => Promise<boolean>
  endForAgent: jest.Mock
}

function fresh(): Fresh {
  let loaded!: Fresh
  jest.isolateModules(() => {
    /* eslint-disable @typescript-eslint/no-var-requires */
    const { DeviceEventEmitter } = require('react-native')
    const events = require('../module/unlinkEvent')
    const holds = require('../vtcApprover/holds') as typeof HoldsModule
    /* eslint-enable @typescript-eslint/no-var-requires */
    const endForAgent = jest.fn(async () => undefined)
    const emit = (event: string, payload: unknown) => DeviceEventEmitter.emit(event, payload)
    loaded = {
      ...holds,
      emit,
      begin: (token, vtaDid) => emit(events.VTA_UNLINK_BEGUN_EVENT, { token, vtaDid }),
      over: (token, vtaDid) => emit(events.VTA_UNLINK_OVER_EVENT, { token, vtaDid }),
      refuse: (vtaDid) => emit(events.VTA_UNLINKING_EVENT, { vtaDid, revoked: true }),
      read: (linked, refusedNow = () => false) =>
        holds.refreshHolds({ links: async () => linked.map((vtaDid) => ({ vtaDid })), refusedNow }, { endForAgent }),
      endForAgent,
    }
  })
  return loaded
}

describe('before the stored links are read', () => {
  it('holds every agent, and lifts it once they are read', async () => {
    const h = fresh()
    expect(h.isHeld(A)).toBe(true)
    expect(await h.read([A])).toBe(true)
    expect(h.isHeld(A)).toBe(false)
    // An agent not linked is not held either: the gate's own check says it is gone.
    expect(h.isHeld(B)).toBe(false)
  })

  it('keeps holding when the read fails', async () => {
    const h = fresh()
    const failed = await h.refreshHolds(
      { links: () => Promise.reject(new Error('locked')), refusedNow: () => false },
      { endForAgent: h.endForAgent }
    )
    expect(failed).toBe(false)
    expect(h.isHeld(A)).toBe(true)
  })
})

describe('an unlink', () => {
  it('holds its agent from its start, still after its end, and lifts when the link is read back', async () => {
    const h = fresh()
    await h.read([A, B])
    h.begin('t1', A)
    expect(h.isHeld(A)).toBe(true)
    expect(h.isHeld(B)).toBe(false)
    h.over('t1', A)
    expect(h.isHeld(A)).toBe(true)
    await h.read([A, B])
    expect(h.isHeld(A)).toBe(false)
    expect(h.endForAgent).not.toHaveBeenCalled()
  })

  it('ends the keys when the read shows the link gone', async () => {
    const h = fresh()
    await h.read([A])
    h.begin('t1', A)
    h.over('t1', A)
    await h.read([])
    expect(h.endForAgent).toHaveBeenCalledWith(A)
    expect(h.isHeld(A)).toBe(false)
  })

  it('ends nothing and keeps holding when the read fails', async () => {
    const h = fresh()
    await h.read([A])
    h.begin('t1', A)
    h.over('t1', A)
    const failed = await h.refreshHolds(
      { links: () => Promise.reject(new Error('x')), refusedNow: () => false },
      { endForAgent: h.endForAgent }
    )
    expect(failed).toBe(false)
    expect(h.endForAgent).not.toHaveBeenCalled()
    expect(h.isHeld(A)).toBe(true)
  })

  it('keeps holding when the keys could not be ended, and ends them on the next read', async () => {
    const h = fresh()
    await h.read([A])
    h.begin('t1', A)
    h.over('t1', A)
    h.endForAgent.mockRejectedValueOnce(new Error('store'))
    await h.read([])
    expect(h.isHeld(A)).toBe(true)
    await h.read([])
    expect(h.endForAgent).toHaveBeenCalledTimes(2)
    expect(h.isHeld(A)).toBe(false)
  })

  it('is matched by its token: a second unlink of the same agent keeps it held', async () => {
    const h = fresh()
    await h.read([A])
    h.begin('t1', A)
    h.begin('t2', A)
    h.over('t1', A)
    await h.read([A])
    expect(h.isHeld(A)).toBe(true)
    h.over('t2', A)
    await h.read([A])
    expect(h.isHeld(A)).toBe(false)
  })

  it('ends the agent its start named, whatever its end names', async () => {
    const h = fresh()
    await h.read([A, B])
    h.begin('t1', A)
    h.over('t1', B)
    await h.read([B])
    expect(h.endForAgent).toHaveBeenCalledWith(A)
    expect(h.endForAgent).not.toHaveBeenCalledWith(B)
  })

  it('an end with no start of its own holds nothing', async () => {
    const h = fresh()
    await h.read([A])
    h.over('t9', A)
    expect(h.isHeld(A)).toBe(false)
  })

  it('an end with no start of its own, or naming another agent, closes nothing', async () => {
    const h = fresh()
    await h.read([A, B])
    h.begin('t1', A)
    h.over('t9', A)
    h.over('t1', B)
    await h.read([A, B])
    // The end named B, but its token's start named A: A is what was over.
    expect(h.isHeld(A)).toBe(false)
    expect(h.isHeld(B)).toBe(false)
    h.begin('t2', A)
    h.over('t9', A)
    await h.read([A, B])
    expect(h.isHeld(A)).toBe(true)
  })

  it('that names no agent holds every agent until the links are read after it', async () => {
    const h = fresh()
    await h.read([A, B])
    h.begin('t1', undefined)
    expect(h.isHeld(A)).toBe(true)
    expect(h.isHeld(B)).toBe(true)
    h.over('t1')
    expect(h.isHeld(A)).toBe(true)
    await h.read([A, B])
    expect(h.isHeld(A)).toBe(false)
    expect(h.isHeld(B)).toBe(false)
    expect(h.endForAgent).not.toHaveBeenCalled()
  })

  it('over during a read waits for the next read', async () => {
    const h = fresh()
    await h.read([A])
    h.begin('t1', A)
    let answer!: (links: { vtaDid: string }[]) => void
    const reading = h.refreshHolds(
      { links: () => new Promise((resolve) => (answer = resolve)), refusedNow: () => false },
      { endForAgent: h.endForAgent }
    )
    h.over('t1', A)
    // Read before the unlink took the link away: it must not lift the hold.
    answer([{ vtaDid: A }])
    await reading
    expect(h.isHeld(A)).toBe(true)
    await h.read([])
    expect(h.endForAgent).toHaveBeenCalledWith(A)
  })

  it('a second unlink over during a read waits for the next read', async () => {
    const h = fresh()
    await h.read([A])
    h.begin('t1', A)
    h.over('t1', A)
    let answer!: (links: { vtaDid: string }[]) => void
    const reading = h.refreshHolds(
      { links: () => new Promise((resolve) => (answer = resolve)), refusedNow: () => false },
      { endForAgent: h.endForAgent }
    )
    h.begin('t2', A)
    h.over('t2', A)
    // This read was asked before the second unlink ended: it can't say whether that one worked.
    answer([{ vtaDid: A }])
    await reading
    expect(h.isHeld(A)).toBe(true)
    await h.read([A])
    expect(h.isHeld(A)).toBe(false)
  })

  it('the rooms’ word alone (no pair) holds nothing', async () => {
    const h = fresh()
    await h.read([A])
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    h.emit(require('../module/unlinkEvent').VTA_UNLINKING_EVENT, { vtaDid: A })
    expect(h.isHeld(A)).toBe(false)
  })
})

describe('a refusal', () => {
  it('holds until the agent accepts this phone again, and never ends the keys', async () => {
    const h = fresh()
    await h.read([A])
    h.refuse(A)
    expect(h.isHeld(A)).toBe(true)
    await h.read([A], () => true)
    expect(h.isHeld(A)).toBe(true)
    // The link gone with the refusal still standing: held, not ended.
    await h.read([], () => false)
    expect(h.isHeld(A)).toBe(true)
    expect(h.endForAgent).not.toHaveBeenCalled()
    await h.read([A], () => false)
    expect(h.isHeld(A)).toBe(false)
  })

  it('then an unlink proven done ends the keys and the hold', async () => {
    const h = fresh()
    await h.read([A])
    h.refuse(A)
    h.begin('t1', A)
    h.over('t1', A)
    await h.read([], () => true)
    expect(h.endForAgent).toHaveBeenCalledWith(A)
    expect(h.isHeld(A)).toBe(false)
  })
})

describe('the count of holds started', () => {
  it('goes up with every unlink and refusal started, and never down', async () => {
    const h = fresh()
    expect(h.holdCount()).toBe(0)
    h.begin('t1', A)
    expect(h.holdCount()).toBe(1)
    h.over('t1', A)
    await h.read([A])
    expect(h.holdCount()).toBe(1)
    h.refuse(B)
    expect(h.holdCount()).toBe(2)
    h.over('t1', A)
    expect(h.holdCount()).toBe(2)
  })
})
