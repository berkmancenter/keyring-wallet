/**
 * The rooms key watch beside the agent client's queue (vtaReadLane.ts, isWatchTask). In a problem report (283.7) a
 * `rooms/keys/watch/0.2` the host never answered held device/list, acl/list and auth/whoami behind it for its whole
 * 60 s, so the agents list spun. Once the session's agent threads its replies, a watch starts at once and nothing but
 * another watch waits for it.
 */
jest.mock('@bifold/trust-tasks', () => {
  const actual = jest.requireActual('@bifold/trust-tasks')
  return {
    ...actual,
    signDocumentProof: jest.fn(async (_agent: unknown, doc: Record<string, unknown>) => doc),
  }
})
jest.mock('../module/tspCapability', () => ({ chooseCarriage: jest.fn(async () => 'didcomm') }))
jest.mock('../module/vtaReplyProof', () => ({ checkVtaReply: jest.fn(async () => ({ kind: 'unsigned' })) }))

import { VtaClient } from '../module/VtaClient'
import { isWatchTask, VTA_WATCH_BESIDE, VTA_WATCH_TYPES } from '../module/vtaReadLane'

const WATCH02 = 'https://trusttasks.org/spec/rooms/keys/watch/0.2'
const WATCH01 = 'https://trusttasks.org/spec/rooms/keys/watch/0.1'
const WHOAMI = 'https://trusttasks.org/spec/auth/whoami/0.1'
const DEVICE_LIST = 'https://trusttasks.org/spec/device/list/0.3'
const ACL_LIST = 'https://trusttasks.org/spec/acl/list/0.1'

type Doc = { type: string; threadId: string; payload: Record<string, unknown> }

// Every client a test makes, so that one failing part way leaves nothing on the wire: an ask still out would time
// out 30 s later, in whatever suite the worker runs then.
const clients: VtaClient[] = []
afterEach(() => {
  for (const client of clients.splice(0)) client.dropQueued()
})

function harness(options: { watchBeside?: boolean } = {}) {
  const logger = { warn: jest.fn(), info: jest.fn(), debug: jest.fn() }
  const client = new VtaClient({ config: { logger } } as never, 'did:webvh:agent', {} as never, {
    onInbound: jest.fn(),
    ...options,
  })
  clients.push(client)
  // A task dropped after a failed test has no one awaiting it: its refusal is handled here.
  const task = client.task.bind(client)
  client.task = ((...args: Parameters<VtaClient['task']>) => {
    const asked = task(...args)
    asked.catch(() => undefined)
    return asked
  }) as VtaClient['task']
  const docs: Doc[] = []
  const internals = client as unknown as { session: unknown; identity: unknown; deliver: (m: unknown) => void }
  internals.session = {
    sendTo: jest.fn(async (_to: string, message: { body: Doc }) => void docs.push(message.body)),
    sendTspFrame: jest.fn(async () => undefined),
    isOpen: true,
    checkAlive: jest.fn(),
    stop: jest.fn(async () => undefined),
  }
  internals.identity = { did: 'did:peer:2.phone' }
  const sent = () => docs.map((d) => d.type.split('/spec/')[1])
  const reply = (index: number, threaded = true) => {
    const doc = docs[index]
    internals.deliver({
      id: `urn:uuid:reply-${index}-${Math.random()}`,
      type: 'https://trusttasks.org/binding/didcomm/v2',
      from: 'did:webvh:agent',
      ...(threaded ? { thid: doc.threadId } : {}),
      created_time: Math.floor(Date.now() / 1000),
      body: { type: `${doc.type}#response`, ...(threaded ? { threadId: doc.threadId } : {}), payload: { ok: index } },
    })
  }
  return { client, logger, docs, sent, reply }
}

const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

/** Answer a whoami, threaded or not, so the session knows how its agent replies. */
async function session(h: ReturnType<typeof harness>, threaded = true) {
  const who = h.client.task(WHOAMI, {}, 30_000)
  await flush()
  h.reply(h.docs.length - 1, threaded)
  await who
  await flush()
}

describe('the rooms key watch beside the queue', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it('names the watch at both versions, and is on by default', () => {
    expect(VTA_WATCH_BESIDE).toBe(true)
    expect(isWatchTask(WATCH02)).toBe(true)
    expect(isWatchTask(WATCH01)).toBe(true)
    expect(isWatchTask(DEVICE_LIST)).toBe(false)
    expect([...VTA_WATCH_TYPES].sort()).toEqual([WATCH01, WATCH02])
  })

  it('a watch that never answers does not delay device/list, acl/list or whoami; its late reply is its own', async () => {
    const h = harness()
    await session(h)
    const watch = h.client.task(WATCH02, { rooms: ['r1'] }, 60_000)
    await flush()
    const who = h.client.task(WHOAMI, {}, 30_000)
    const devices = h.client.task(DEVICE_LIST, {}, 30_000)
    const acl = h.client.task(ACL_LIST, {}, 30_000)
    await flush()
    // Reads still run one at a time among themselves: whoami goes out first, beside the watch.
    expect(h.sent().slice(1)).toEqual(['rooms/keys/watch/0.2', 'auth/whoami/0.1'])
    jest.advanceTimersByTime(1_000)
    h.reply(2)
    await expect(who).resolves.toEqual({ ok: 2 })
    await flush()
    h.reply(3)
    await expect(devices).resolves.toEqual({ ok: 3 })
    await flush()
    h.reply(4)
    await expect(acl).resolves.toEqual({ ok: 4 })
    expect(h.sent().slice(1)).toEqual(['rooms/keys/watch/0.2', 'auth/whoami/0.1', 'device/list/0.3', 'acl/list/0.1'])
    // The watch is still out; its answer reaches the rooms code that asked.
    h.reply(1)
    await expect(watch).resolves.toEqual({ ok: 1 })
    expect(h.logger.info.mock.calls.flat().join('\n')).not.toMatch(
      /waits behind https:\/\/trusttasks\.org\/spec\/rooms\/keys\/watch/
    )
  })

  it('a watch with no answer still ends at its own timeout, and reads were answered long before', async () => {
    const h = harness()
    await session(h)
    const watch = h.client.task(WATCH02, {}, 60_000)
    watch.catch(() => undefined)
    await flush()
    const devices = h.client.task(DEVICE_LIST, {}, 30_000)
    await flush()
    h.reply(2)
    await expect(devices).resolves.toEqual({ ok: 2 })
    jest.advanceTimersByTime(61_000)
    await expect(watch).rejects.toBeDefined()
  })

  it('watches keep their order among themselves: the next goes out when the one before has ended', async () => {
    const h = harness()
    await session(h)
    const first = h.client.task(WATCH02, { rooms: ['a'] }, 60_000)
    const second = h.client.task(WATCH01, { rooms: ['a'] }, 60_000)
    await flush()
    expect(h.sent().slice(1)).toEqual(['rooms/keys/watch/0.2'])
    h.reply(1)
    await first
    await flush()
    expect(h.sent().slice(1)).toEqual(['rooms/keys/watch/0.2', 'rooms/keys/watch/0.1'])
    h.reply(2)
    await expect(second).resolves.toEqual({ ok: 2 })
  })

  it('before the session has threaded a reply, the watch runs alone and a read waits for it', async () => {
    const h = harness()
    const watch = h.client.task(WATCH02, {}, 60_000)
    const who = h.client.task(WHOAMI, {}, 30_000)
    await flush()
    expect(h.sent()).toEqual(['rooms/keys/watch/0.2'])
    h.reply(0, false)
    await watch
    await flush()
    expect(h.sent()).toEqual(['rooms/keys/watch/0.2', 'auth/whoami/0.1'])
    h.reply(1, false)
    await who
  })

  it('in a session whose agent answered unthreaded, the watch runs alone', async () => {
    const h = harness()
    await session(h, false)
    const watch = h.client.task(WATCH02, {}, 60_000)
    await flush()
    const who = h.client.task(WHOAMI, {}, 30_000)
    await flush()
    expect(h.sent().slice(1)).toEqual(['rooms/keys/watch/0.2'])
    h.reply(1, false)
    await watch
    await flush()
    expect(h.sent().slice(1)).toEqual(['rooms/keys/watch/0.2', 'auth/whoami/0.1'])
    h.reply(2, false)
    await who
  })

  it('switched off (the rollback), the watch runs alone in the queue as before', async () => {
    const h = harness({ watchBeside: false })
    await session(h)
    const watch = h.client.task(WATCH02, {}, 60_000)
    await flush()
    const who = h.client.task(WHOAMI, {}, 30_000)
    await flush()
    expect(h.sent().slice(1)).toEqual(['rooms/keys/watch/0.2'])
    h.reply(1)
    await watch
    await flush()
    expect(h.sent().slice(1)).toEqual(['rooms/keys/watch/0.2', 'auth/whoami/0.1'])
    h.reply(2)
    await who
  })
})
