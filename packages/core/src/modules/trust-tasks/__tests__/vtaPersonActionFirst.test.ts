/**
 * A step of an action the person started and is watching goes ahead of what is queued on the agent's channel
 * (vtaReadLane VTA_PERSON_ACTION_FIRST, VtaClient Priority.person). Accepting a room offer took 8.6 s on a tester's
 * phone, its first credential store waiting behind a device list a background refresh had queued (8SGA-SEZ8, 12-05).
 * Never ahead of a task on the wire, and in order among what goes first. Each task's queue and timing lines name the
 * client they ran on by its number, never by a DID.
 */
jest.mock('@bifold/trust-tasks', () => {
  const actual = jest.requireActual('@bifold/trust-tasks')
  return {
    ...actual,
    signDocumentProof: jest.fn(async (_agent: unknown, doc: Record<string, unknown>) => doc),
    tsp: {
      ...actual.tsp,
      CODEC_FORMS_RELATIONSHIPS: true,
      packInviteV1: jest.fn(async () => ({ bytes: new Uint8Array([0x49]) })),
    },
  }
})
const mockCarriage = { value: 'didcomm' as 'didcomm' | 'tsp' }
jest.mock('../module/tspCapability', () => ({ chooseCarriage: jest.fn(async () => mockCarriage.value) }))
jest.mock('../module/vtaReplyProof', () => ({ checkVtaReply: jest.fn(async () => ({ kind: 'unsigned' })) }))
jest.mock('../module/vtiTsp', () => ({
  ...jest.requireActual('../module/vtiTsp'),
  packTrustTaskForPeer: jest.fn(),
}))

import { type TspReplyBreaker, VtaClient } from '../module/VtaClient'
import { isPersonActionFirstOn, VTA_PERSON_ACTION_FIRST } from '../module/vtaReadLane'

type Doc = { type: string; threadId: string; payload: Record<string, unknown> }

function harness(options: { readLaneSize?: number; breaker?: TspReplyBreaker } = {}) {
  const logger = { warn: jest.fn(), info: jest.fn(), debug: jest.fn() }
  const onInbound = jest.fn()
  const client = new VtaClient({ config: { logger } } as never, 'did:webvh:agent', {} as never, {
    onInbound,
    ...options,
  })
  const docs: Doc[] = []
  const sendTo = jest.fn(async (_to: string, message: { body: Doc }) => {
    docs.push(message.body)
  })
  const sendTspFrame = jest.fn(async () => undefined)
  const internals = client as unknown as {
    session: unknown
    identity: unknown
    tsp: unknown
    mediator: unknown
    deliver: (m: unknown) => void
  }
  internals.session = {
    sendTo,
    sendTspFrame,
    isOpen: true,
    stop: jest.fn(async () => undefined),
    checkAlive: jest.fn(),
  }
  internals.identity = { did: 'did:peer:2.phone' }
  internals.tsp = { identity: {}, resolver: {} }
  internals.mediator = { did: 'did:web:mediator' }
  const { packTrustTaskForPeer } = jest.requireMock('../module/vtiTsp') as { packTrustTaskForPeer: jest.Mock }
  packTrustTaskForPeer.mockImplementation(async (_t: unknown, _f: string, _to: string, doc: Doc) => {
    docs.push(doc)
    return { bytes: new Uint8Array([0x54]), revision: 'v1' }
  })
  /** What was sent, in order: the type and, for a read, its key. */
  const sent = () =>
    docs.map((d) =>
      d.payload.key ? `${d.type.split('/spec/')[1]}:${String(d.payload.key)}` : d.type.split('/spec/')[1]
    )
  /** Answer what was sent `index`-th, threaded to it, with `payload`. */
  const answer = (index: number, payload: Record<string, unknown> = { ok: index }) => {
    const doc = docs[index]
    internals.deliver({
      id: `urn:uuid:reply-${index}-${Math.random()}`,
      type: 'https://trusttasks.org/binding/didcomm/v2',
      from: 'did:webvh:agent',
      thid: doc.threadId,
      created_time: Math.floor(Date.now() / 1000),
      body: { type: `${doc.type}#response`, threadId: doc.threadId, payload },
    })
  }
  /** A reply naming no thread at all. */
  const unthreaded = () =>
    internals.deliver({
      id: `urn:uuid:unthreaded-${Math.random()}`,
      type: 'https://trusttasks.org/binding/didcomm/v2',
      from: 'did:webvh:agent',
      created_time: Math.floor(Date.now() / 1000),
      body: { type: 'https://trusttasks.org/spec/whatever#response', payload: {} },
    })
  return { client, logger, onInbound, sent, answer, unthreaded, docs }
}

const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

const CONFIG = 'https://trusttasks.org/spec/config/show/0.1'
const DEVICES = 'https://trusttasks.org/spec/device/list/0.3'
const WHOAMI_ = 'https://trusttasks.org/spec/auth/whoami/0.1'

/** whoami on the wire, then config/show and device/list queued: the start's reads a sign-in waited behind. */
async function busyStart(h: ReturnType<typeof harness>) {
  const tasks = [
    h.client.task(WHOAMI_, {}, 30_000),
    h.client.task(CONFIG, {}, 30_000),
    h.client.task(DEVICES, {}, 30_000),
  ]
  await flush()
  return tasks
}

/** Answer each task as it reaches the wire until `n` have been sent; the order they went in. */
async function drain(h: ReturnType<typeof harness>, n: number) {
  for (let i = 0; i < n; i++) {
    await flush()
    h.answer(i)
  }
  await flush()
  return h.sent()
}

const RECEIVE = 'https://trusttasks.org/spec/vault/credentials/receive/0.1'
const WELCOME = 'https://trusttasks.org/spec/rooms/keys/welcome/0.1'
const step = (client: VtaClient, person: boolean, type = RECEIVE) =>
  client.task(type, { credential: {} }, 30_000, {}, undefined, person ? { priority: { first: false, person } } : {})

afterEach(() => {
  VTA_PERSON_ACTION_FIRST.on = true
  VTA_PERSON_ACTION_FIRST.remoteOff = false
})

describe("the person's own action on the agent's channel", () => {
  it('a step of it goes ahead of what is queued, never ahead of what is on the wire', async () => {
    const h = harness()
    const start = await busyStart(h)
    const receive = step(h.client, true)
    expect(await drain(h, 4)).toEqual([
      'auth/whoami/0.1',
      'vault/credentials/receive/0.1',
      'config/show/0.1',
      'device/list/0.3',
    ])
    expect(h.logger.info).toHaveBeenCalledWith(
      expect.stringMatching(
        /client \d+: https:\/\/trusttasks\.org\/spec\/vault\/credentials\/receive\/0\.1 goes ahead of 2 queued/
      )
    )
    await Promise.all([...start, receive])
  })

  it("control: the same task not asked as the person's keeps the order asked", async () => {
    const h = harness()
    const start = await busyStart(h)
    const receive = step(h.client, false)
    expect(await drain(h, 4)).toEqual([
      'auth/whoami/0.1',
      'config/show/0.1',
      'device/list/0.3',
      'vault/credentials/receive/0.1',
    ])
    await Promise.all([...start, receive])
  })

  it.each([
    ['switched off', { on: false, remoteOff: false }],
    ['remoteOff set', { on: true, remoteOff: true }],
    ['on not a boolean', { on: 'true', remoteOff: false }],
    ['remoteOff missing', { on: true, remoteOff: undefined }],
  ])("fails closed (%s): the person's step keeps the order asked", async (_name, values) => {
    Object.assign(VTA_PERSON_ACTION_FIRST, values)
    expect(isPersonActionFirstOn()).toBe(false)
    const h = harness()
    const start = await busyStart(h)
    const receive = step(h.client, true)
    expect(await drain(h, 4)).toEqual([
      'auth/whoami/0.1',
      'config/show/0.1',
      'device/list/0.3',
      'vault/credentials/receive/0.1',
    ])
    await Promise.all([...start, receive])
  })

  it("in order among what goes first: two of the person's steps keep theirs", async () => {
    const h = harness()
    const start = await busyStart(h)
    const first = step(h.client, true)
    const second = step(h.client, true, WELCOME)
    expect(await drain(h, 5)).toEqual([
      'auth/whoami/0.1',
      'vault/credentials/receive/0.1',
      'rooms/keys/welcome/0.1',
      'config/show/0.1',
      'device/list/0.3',
    ])
    await Promise.all([...start, first, second])
  })

  it('names the client on its queue and timing lines, by number only, and two clients apart', async () => {
    const a = harness()
    const b = harness()
    expect(a.client.logName).toMatch(/^client \d+$/)
    expect(b.client.logName).toMatch(/^client \d+$/)
    expect(a.client.logName).not.toBe(b.client.logName)
    const start = await busyStart(a)
    // Asked while whoami is on the wire: it says what it waits behind.
    const later = a.client.task(DEVICES, {}, 30_000)
    await drain(a, 4)
    await Promise.all([...start, later])
    const lines = a.logger.info.mock.calls.map((c) => String(c[0]))
    const timing = lines.filter((l) => l.includes('answer to '))
    expect(timing).toHaveLength(4)
    for (const line of timing) expect(line).toContain(`${a.client.logName}: answer to `)
    const waits = lines.filter((l) => l.includes(' waits behind '))
    expect(waits.length).toBeGreaterThan(0)
    for (const line of waits) expect(line).toContain(`${a.client.logName}: `)
    // No DID or key of the phone's or the agent's in what was added: only the client's number.
    for (const line of [...timing, ...waits]) {
      expect(line).not.toContain('did:peer:2.phone')
      expect(line).not.toContain('did:webvh:agent')
    }
  })
})
