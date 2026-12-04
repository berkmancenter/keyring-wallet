/**
 * A VTA that restarted forgets the TSP relationship and drops what the phone
 * sends in silence (al-phone, 10-05): every ask went "over rev3" and none was
 * answered until the app was force-quit. The phone greets once per session, so
 * an ask over TSP that gets no answer clears the greeting and the next ask
 * sends the XRFI invite again before its task.
 */
jest.mock('@bifold/trust-tasks', () => {
  const actual = jest.requireActual('@bifold/trust-tasks')
  return {
    ...actual,
    signDocumentProof: jest.fn(async (_agent: unknown, doc: Record<string, unknown>) => doc),
    tsp: {
      ...actual.tsp,
      CODEC_FORMS_RELATIONSHIPS: true,
      // The agent leg greets in TSP 1.0 (cutover plan §6.2).
      packInviteV1: jest.fn(async () => ({ bytes: new Uint8Array([0x49]) })),
    },
  }
})
jest.mock('../module/tspCapability', () => ({ chooseCarriage: jest.fn(async () => 'tsp') }))
jest.mock('../module/vtaReplyProof', () => ({ checkVtaReply: jest.fn(async () => ({ kind: 'unsigned' })) }))
jest.mock('../module/vtiTsp', () => ({
  ...jest.requireActual('../module/vtiTsp'),
  packTrustTaskForPeer: jest.fn(async (_tsp: unknown, _from: string, _to: string, doc: Record<string, unknown>) => ({
    bytes: new Uint8Array([0x54]),
    revision: 'rev3',
    doc,
  })),
}))

import { REPLIES_STALLED_STEPS_MS, VtaClient, VtaNoAnswer, VtaRepliesNotArriving } from '../module/VtaClient'

const HEARTBEAT = 'https://trusttasks.org/spec/vta/device/heartbeat/0.1'

function tspClient(options: { onRepliesStalled?: (stalled: boolean) => void } = {}) {
  const logger = { warn: jest.fn(), info: jest.fn(), debug: jest.fn() }
  const client = new VtaClient({ config: { logger } } as never, 'did:webvh:agent', {} as never, options)
  // What went out, in order: 'invite' or the task's type.
  const frames: string[] = []
  const tasks: Record<string, unknown>[] = []
  const sendTspFrame = jest.fn(async (bytes: Uint8Array) => {
    if (bytes[0] === 0x49) frames.push('invite')
    else frames.push(String(tasks.at(-1)?.type))
  })
  const internals = client as unknown as {
    session: unknown
    identity: unknown
    tsp: unknown
    mediator: unknown
    deliver: (m: unknown) => void
  }
  internals.session = { sendTspFrame, isOpen: true, checkAlive: jest.fn() }
  internals.identity = { did: 'did:peer:2.phone' }
  internals.tsp = { identity: {}, resolver: {} }
  internals.mediator = { did: 'did:web:mediator' }
  const { packTrustTaskForPeer } = jest.requireMock('../module/vtiTsp') as {
    packTrustTaskForPeer: jest.Mock
  }
  packTrustTaskForPeer.mockImplementation(
    async (_tsp: unknown, _from: string, _to: string, doc: Record<string, unknown>) => {
      tasks.push(doc)
      return { bytes: new Uint8Array([0x54]), revision: 'rev3' }
    }
  )
  const answerLast = () => {
    const doc = tasks.at(-1) as { type: string; threadId: string }
    internals.deliver({
      id: 'urn:uuid:reply',
      type: 'https://trusttasks.org/binding/didcomm/v2',
      from: 'did:webvh:agent',
      thid: doc.threadId,
      created_time: Math.floor(Date.now() / 1000),
      body: { type: `${doc.type}#response`, threadId: doc.threadId, payload: { ok: true } },
    })
  }
  return { client, frames, answerLast, logger, deliver: internals.deliver.bind(client) }
}
const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}

// Before this, a task that was sent and never answered threw a bare `Error`
// with no code, and off TSP it logged nothing at all. A ninety-second silence
// therefore left nothing in a tester's report to read, which is why we could
// not say why `vta/pcs/prove` did not answer on 2026-10-15.
describe('a task that is never answered', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it('is a coded error a screen can word, and says how long it waited', async () => {
    const { client } = tspClient()
    const asked = client.task('https://t/vta/pcs/prove', {}, 90_000)
    await flush()
    jest.advanceTimersByTime(90_001)
    const error = await asked.then(() => undefined).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(VtaNoAnswer)
    expect(error).toMatchObject({ code: 'vta:noAnswer', taskType: 'https://t/vta/pcs/prove', waitedMs: 90_000 })
  })

  it('records the silence at Info, so a release log on iOS keeps it', async () => {
    // The line sits outside the TSP branch deliberately: the carriage that
    // logged nothing was DIDComm, and a silence must be readable on both.
    const { client, logger } = tspClient()
    const asked = client.task('https://t/vta/pcs/prove', {}, 90_000)
    await flush()
    jest.advanceTimersByTime(90_001)
    await asked.catch(() => undefined)
    const said = logger.info.mock.calls.map((c) => String(c[0])).join('\n')
    expect(said).toContain('no answer to https://t/vta/pcs/prove after 90 s')
  })
})

describe('a task that is answered', () => {
  const answered = async (type: string) => {
    const { client, answerLast, logger } = tspClient()
    const asked = client.task(type, {}, 5_000)
    await flush()
    answerLast()
    await asked
    return logger.info.mock.calls.map((c) => String(c[0])).filter((line) => line.includes('answer to '))
  }

  it('says, at Info, which task it was and how long the answer took, with no id and no DID', async () => {
    const lines = await answered('https://trusttasks.org/spec/rooms/keys/browse/0.6')
    expect(lines).toEqual([expect.stringMatching(/answer to rooms\/keys\/browse\/0\.6 in \d+ ms$/)])
    expect(lines.join('\n')).not.toMatch(/did:|urn:uuid/)
  })

  it('names a hidden vetting task only as one, never by its type', async () => {
    const lines = await answered('https://trusttasks.org/spec/vta/pcs/prove/0.1')
    expect(lines).toEqual([expect.stringMatching(/answer to a hidden task in \d+ ms$/)])
    expect(lines.join('\n')).not.toContain('pcs')
  })
})

describe('greeting the VTA again after an ask over TSP got no answer', () => {
  afterEach(() => jest.useRealTimers())

  it('greets once while the VTA answers', async () => {
    const { client, frames, answerLast } = tspClient()
    const first = client.task('https://t/whoami', {}, 5_000)
    await flush()
    answerLast()
    await expect(first).resolves.toEqual({ ok: true })
    const second = client.task('https://t/acl-list', {}, 5_000)
    await flush()
    answerLast()
    await expect(second).resolves.toEqual({ ok: true })
    expect(frames).toEqual(['invite', 'https://t/whoami', 'https://t/acl-list'])
  })

  it('a heartbeat that times out makes the next heartbeat greet first, and that one is answered', async () => {
    jest.useFakeTimers()
    const { client, frames, answerLast } = tspClient()
    const first = client.task(HEARTBEAT, {}, 1_000)
    await flush()
    expect(frames).toEqual(['invite', HEARTBEAT])
    // The VTA restarted: nothing comes back.
    jest.advanceTimersByTime(1_000)
    await expect(first).rejects.toThrow(/did not answer/)

    const next = client.task(HEARTBEAT, {}, 1_000)
    await flush()
    // Not resent on its own; the next ask greets before its task.
    expect(frames).toEqual(['invite', HEARTBEAT, 'invite', HEARTBEAT])
    answerLast()
    await expect(next).resolves.toEqual({ ok: true })

    // Greeted again, so the ask after that does not.
    const after = client.task('https://t/whoami', {}, 1_000)
    await flush()
    answerLast()
    await expect(after).resolves.toEqual({ ok: true })
    expect(frames).toEqual(['invite', HEARTBEAT, 'invite', HEARTBEAT, 'https://t/whoami'])
  })

  it('an invite that failed to send is tried again on the next ask', async () => {
    const { client, frames, answerLast } = tspClient()
    const session = (client as unknown as { session: { sendTspFrame: jest.Mock } }).session
    const send = session.sendTspFrame.getMockImplementation()!
    session.sendTspFrame.mockImplementationOnce(async () => {
      throw new Error('socket closed')
    })
    await expect(client.task('https://t/whoami', {}, 5_000)).rejects.toThrow(/socket closed/)
    session.sendTspFrame.mockImplementation(send)
    const next = client.task('https://t/whoami', {}, 5_000)
    await flush()
    answerLast()
    await expect(next).resolves.toEqual({ ok: true })
    expect(frames).toEqual(['invite', 'https://t/whoami'])
  })
})

// VTI #1978: a VTA that finds a peer not collecting its inbox drops its replies
// and sends it no accept for 5 min. vta-sdk's client stops after two reply
// timeouts in a row (REPLY_TIMEOUT_BREAKER); Keyring does the same.
describe('the breaker, when replies stop reaching this phone', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  const silence = async (client: VtaClient, type = HEARTBEAT) => {
    const asked = client.task(type, {}, 1_000)
    await flush()
    jest.advanceTimersByTime(1_000)
    await expect(asked).rejects.toThrow(/did not answer/)
  }

  it('opens after two asks in a row go unanswered: the next fails at once, sending nothing', async () => {
    const stalled = jest.fn()
    const { client, frames } = tspClient({ onRepliesStalled: stalled })
    await silence(client)
    expect(stalled).not.toHaveBeenCalled()
    await silence(client)
    expect(stalled).toHaveBeenCalledWith(true)
    expect(client.repliesStalled).toBe(true)
    const sentBefore = frames.length
    await expect(client.task('https://t/whoami', {}, 1_000)).rejects.toBeInstanceOf(VtaRepliesNotArriving)
    expect(frames).toHaveLength(sentBefore)
  })

  it('after the window, one ask goes as the probe, greeting first; its answer closes the breaker', async () => {
    const stalled = jest.fn()
    const { client, frames, answerLast } = tspClient({ onRepliesStalled: stalled })
    await silence(client)
    await silence(client)
    jest.advanceTimersByTime(REPLIES_STALLED_STEPS_MS[0])
    const sentBefore = frames.length
    const probe = client.task('https://t/whoami', {}, 1_000)
    await flush()
    expect(frames.slice(sentBefore)).toEqual(['invite', 'https://t/whoami'])
    answerLast()
    await expect(probe).resolves.toEqual({ ok: true })
    expect(stalled).toHaveBeenLastCalledWith(false)
    expect(client.repliesStalled).toBe(false)
    // Closed: the next ask goes as usual, with no second greeting.
    const next = client.task('https://t/acl-list', {}, 1_000)
    await flush()
    expect(frames.at(-1)).toBe('https://t/acl-list')
    expect(frames.at(-2)).not.toBe('invite')
    answerLast()
    await expect(next).resolves.toEqual({ ok: true })
  })

  it('a probe that is not answered either holds asks for another window', async () => {
    const { client } = tspClient()
    await silence(client)
    await silence(client)
    jest.advanceTimersByTime(REPLIES_STALLED_STEPS_MS[0])
    await silence(client)
    await expect(client.task(HEARTBEAT, {}, 1_000)).rejects.toBeInstanceOf(VtaRepliesNotArriving)
    // The next step is longer: the first step's 30 s no longer clears it.
    jest.advanceTimersByTime(REPLIES_STALLED_STEPS_MS[0])
    await expect(client.task(HEARTBEAT, {}, 1_000)).rejects.toBeInstanceOf(VtaRepliesNotArriving)
  })

  it('any reply resets the count: one silence, an answer, one silence does not open it', async () => {
    const stalled = jest.fn()
    const { client, answerLast } = tspClient({ onRepliesStalled: stalled })
    await silence(client)
    const answered = client.task('https://t/whoami', {}, 1_000)
    await flush()
    answerLast()
    await expect(answered).resolves.toEqual({ ok: true })
    await silence(client)
    expect(stalled).not.toHaveBeenCalled()
    expect(client.repliesStalled).toBe(false)
  })

  it('anything the agent sends of its own accord closes it too', async () => {
    const stalled = jest.fn()
    const { client, deliver } = tspClient({ onRepliesStalled: stalled })
    await silence(client)
    await silence(client)
    deliver({
      id: 'urn:uuid:notice',
      type: 'https://trusttasks.org/binding/didcomm/v2',
      from: 'did:webvh:agent',
      created_time: Math.floor(Date.now() / 1000),
      body: { type: 'https://trusttasks.org/spec/task-consent/request/0.1', payload: {} },
    })
    expect(stalled).toHaveBeenLastCalledWith(false)
    expect(client.repliesStalled).toBe(false)
  })
})
