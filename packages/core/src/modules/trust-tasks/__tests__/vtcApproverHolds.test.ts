/**
 * The holds on approver keys (vtcApprover/holds): when an agent is held, when the hold is lifted, and when its keys
 * end. Each test loads the module fresh, as the app does when it starts, so no hold or yes is left over from another
 * test.
 */
import type * as HoldsModule from '../vtcApprover/holds'

const A = 'did:web:a.example'
const B = 'did:web:b.example'

type Fresh = typeof HoldsModule & {
  emit: (event: string, payload: unknown) => void
  begin: (token: string, vtaDid: string | undefined) => void
  over: (token: string, vtaDid?: string) => void
  refuse: (vtaDid?: string) => void
  /** The agent answered a request with no refusal. */
  accept: (...vtaDids: string[]) => void
  read: (linked: string[]) => Promise<boolean>
  readWith: (links: () => Promise<{ vtaDid: string }[]>) => Promise<boolean>
  /** Linked, read, and every one let this phone in: nothing held. */
  ready: (...vtaDids: string[]) => Promise<void>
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
    const readWith = (links: () => Promise<{ vtaDid: string }[]>) => holds.refreshHolds(links, { endForAgent })
    const read = (linked: string[]) => readWith(async () => linked.map((vtaDid) => ({ vtaDid })))
    const accept = (...vtaDids: string[]) => {
      for (const vtaDid of vtaDids) expect(holds.noteAccepted(holds.acceptTicket(vtaDid))).toEqual(expect.any(Function))
    }
    loaded = {
      ...holds,
      emit,
      begin: (token, vtaDid) => emit(events.VTA_UNLINK_BEGUN_EVENT, { token, vtaDid }),
      over: (token, vtaDid) => emit(events.VTA_UNLINK_OVER_EVENT, { token, vtaDid }),
      refuse: (vtaDid) => emit(events.VTA_UNLINKING_EVENT, { vtaDid, revoked: true }),
      accept,
      read,
      readWith,
      ready: async (...vtaDids) => {
        expect(await read(vtaDids)).toBe(true)
        accept(...vtaDids)
      },
      endForAgent,
    }
  })
  return loaded
}

describe('when the app starts', () => {
  it('holds every agent until the links are read and it has let this phone in', async () => {
    const h = fresh()
    h.accept(A)
    expect(h.isHeld(A)).toBe(true)
    expect(await h.read([A, B])).toBe(true)
    expect(h.isHeld(A)).toBe(false)
    // Linked and read, but it has not let this phone in yet.
    expect(h.isHeld(B)).toBe(true)
  })

  it('keeps holding when the read fails', async () => {
    const h = fresh()
    h.accept(A)
    expect(await h.readWith(() => Promise.reject(new Error('locked')))).toBe(false)
    expect(h.isHeld(A)).toBe(true)
  })

  it('remembers no yes from before: an agent that refused before a restart is held until it lets the phone in', async () => {
    const before = fresh()
    await before.ready(A)
    before.refuse(A)
    // The app starts again with A's link still stored.
    const after = fresh()
    expect(await after.read([A])).toBe(true)
    expect(after.isHeld(A)).toBe(true)
    after.accept(A)
    expect(after.isHeld(A)).toBe(false)
  })
})

describe('an unlink', () => {
  it('holds its agent from its start, still after its end, and lifts when the link is read back', async () => {
    const h = fresh()
    await h.ready(A, B)
    h.begin('t1', A)
    expect(h.isHeld(A)).toBe(true)
    expect(h.isHeld(B)).toBe(false)
    h.over('t1', A)
    expect(h.isHeld(A)).toBe(true)
    await h.read([A, B])
    expect(h.isHeld(A)).toBe(false)
    expect(h.endForAgent).not.toHaveBeenCalled()
  })

  it('is not lifted by a yes from its agent', async () => {
    const h = fresh()
    await h.ready(A)
    h.begin('t1', A)
    h.accept(A)
    expect(h.isHeld(A)).toBe(true)
    h.over('t1', A)
    h.accept(A)
    expect(h.isHeld(A)).toBe(true)
  })

  it('ends the keys when the read shows the link gone', async () => {
    const h = fresh()
    await h.ready(A)
    h.begin('t1', A)
    h.over('t1', A)
    await h.read([])
    expect(h.endForAgent).toHaveBeenCalledWith(A)
  })

  it('ends nothing and keeps holding when the read fails', async () => {
    const h = fresh()
    await h.ready(A)
    h.begin('t1', A)
    h.over('t1', A)
    expect(await h.readWith(() => Promise.reject(new Error('x')))).toBe(false)
    expect(h.endForAgent).not.toHaveBeenCalled()
    expect(h.isHeld(A)).toBe(true)
  })

  it('keeps holding when the keys could not be ended, and ends them on the next read', async () => {
    const h = fresh()
    await h.ready(A)
    h.begin('t1', A)
    h.over('t1', A)
    h.endForAgent.mockRejectedValueOnce(new Error('store'))
    await h.read([])
    expect(h.isHeld(A)).toBe(true)
    await h.read([])
    expect(h.endForAgent).toHaveBeenCalledTimes(2)
  })

  it('is matched by its token: a second unlink of the same agent keeps it held', async () => {
    const h = fresh()
    await h.ready(A)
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
    await h.ready(A, B)
    h.begin('t1', A)
    h.over('t1', B)
    await h.read([B])
    expect(h.endForAgent).toHaveBeenCalledWith(A)
    expect(h.endForAgent).not.toHaveBeenCalledWith(B)
  })

  it('an end with no start of its own holds nothing, and closes nothing', async () => {
    const h = fresh()
    await h.ready(A)
    h.over('t9', A)
    expect(h.isHeld(A)).toBe(false)
    h.begin('t2', A)
    h.over('t9', A)
    await h.read([A])
    expect(h.isHeld(A)).toBe(true)
  })

  it('that names no agent holds every agent until the links are read after it', async () => {
    const h = fresh()
    await h.ready(A, B)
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
    await h.ready(A)
    h.begin('t1', A)
    let answer!: (links: { vtaDid: string }[]) => void
    const reading = h.readWith(() => new Promise((resolve) => (answer = resolve)))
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
    await h.ready(A)
    h.begin('t1', A)
    h.over('t1', A)
    let answer!: (links: { vtaDid: string }[]) => void
    const reading = h.readWith(() => new Promise((resolve) => (answer = resolve)))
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
    await h.ready(A)
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    h.emit(require('../module/unlinkEvent').VTA_UNLINKING_EVENT, { vtaDid: A })
    expect(h.isHeld(A)).toBe(false)
  })
})

describe('a refusal', () => {
  it('holds until the agent lets the phone in again, and a read alone lifts nothing', async () => {
    const h = fresh()
    await h.ready(A)
    h.refuse(A)
    expect(h.isHeld(A)).toBe(true)
    await h.read([A])
    expect(h.isHeld(A)).toBe(true)
    h.accept(A)
    expect(h.isHeld(A)).toBe(false)
  })

  it('never ends the keys, even with the link gone', async () => {
    const h = fresh()
    await h.ready(A)
    h.refuse(A)
    await h.read([])
    expect(h.isHeld(A)).toBe(true)
    expect(h.endForAgent).not.toHaveBeenCalled()
  })

  it('is not lifted by a yes from another agent', async () => {
    const h = fresh()
    await h.ready(A, B)
    h.refuse(A)
    // The phone moves on to B, which answers.
    h.accept(B)
    await h.read([A, B])
    expect(h.isHeld(A)).toBe(true)
    expect(h.isHeld(B)).toBe(false)
  })

  it('that comes between a request and its answer wins over that answer', async () => {
    const h = fresh()
    await h.ready(A)
    h.refuse(A)
    const ticket = h.acceptTicket(A)
    h.refuse(A)
    expect(h.noteAccepted(ticket)).toBeUndefined()
    expect(h.isHeld(A)).toBe(true)
  })

  it('of another agent does not spoil a request in flight', async () => {
    const h = fresh()
    await h.read([A, B])
    const ticket = h.acceptTicket(A)
    h.refuse(B)
    expect(h.noteAccepted(ticket)).toEqual(expect.any(Function))
    expect(h.isHeld(A)).toBe(false)
  })

  it('that names no agent takes back every yes, and spoils every request in flight', async () => {
    const h = fresh()
    await h.ready(A, B)
    const ticket = h.acceptTicket(B)
    h.refuse(undefined)
    expect(h.isHeld(A)).toBe(true)
    expect(h.noteAccepted(ticket)).toBeUndefined()
    expect(h.isHeld(B)).toBe(true)
  })

  it('then an unlink proven done ends the keys', async () => {
    const h = fresh()
    await h.ready(A)
    h.refuse(A)
    h.begin('t1', A)
    h.over('t1', A)
    await h.read([])
    expect(h.endForAgent).toHaveBeenCalledWith(A)
  })
})

describe('a yes', () => {
  it('lasts only as long as the session it was earned in', async () => {
    const h = fresh()
    await h.read([A])
    const endYes = h.noteAccepted(h.acceptTicket(A))!
    expect(h.isHeld(A)).toBe(false)
    endYes()
    expect(h.isHeld(A)).toBe(true)
  })

  it('from one session ending leaves the yes of another session open', async () => {
    const h = fresh()
    await h.read([A])
    const first = h.noteAccepted(h.acceptTicket(A))!
    const second = h.noteAccepted(h.acceptTicket(A))!
    first()
    expect(h.isHeld(A)).toBe(false)
    second()
    expect(h.isHeld(A)).toBe(true)
  })

  it('is taken back by a refusal the session itself was given, and its end brings nothing back', async () => {
    const h = fresh()
    await h.read([A, B])
    const endA = h.noteAccepted(h.acceptTicket(A))!
    h.accept(B)
    // A refusal from A, though the phone's link is with another agent.
    h.noteRefused(A)
    expect(h.isHeld(A)).toBe(true)
    expect(h.isHeld(B)).toBe(false)
    endA()
    expect(h.isHeld(A)).toBe(true)
    // A new session after the refusal earns a new yes.
    h.accept(A)
    expect(h.isHeld(A)).toBe(false)
  })

  it('earned after a refusal is not ended by an older session’s end', async () => {
    const h = fresh()
    await h.read([A])
    const old = h.noteAccepted(h.acceptTicket(A))!
    h.noteRefused(A)
    const fresher = h.noteAccepted(h.acceptTicket(A))!
    old()
    expect(h.isHeld(A)).toBe(false)
    fresher()
    expect(h.isHeld(A)).toBe(true)
  })

  it('a refusal said by a session is counted as a hold, like one said by the link', async () => {
    const h = fresh()
    const before = h.holdCount()
    h.noteRefused(A)
    expect(h.holdCount()).toBe(before + 1)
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
    h.accept(A)
    expect(h.holdCount()).toBe(1)
    h.refuse(B)
    expect(h.holdCount()).toBe(2)
    h.over('t1', A)
    expect(h.holdCount()).toBe(2)
  })
})
