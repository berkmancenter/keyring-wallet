/**
 * Report G6FD-X4NA (283.14): back from the background, the session's receive socket read open and answered nothing.
 * Every reply waited behind it for over a minute (device/list answered 70 s after it queued), until two backstop polls
 * 15 s apart caught it. Now an ask left ASK_STALL_CHECK_MS with no answer asks the session to prove its socket answers
 * (`checkAlive`), which reopens a silent one 10 s later. The ask itself is not cut short or sent again.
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

import { ASK_STALL_CHECK_MS, VtaClient } from '../module/VtaClient'

const DEVICE_LIST = 'https://trusttasks.org/spec/device/list/0.3'

type Doc = { type: string; threadId: string; payload: Record<string, unknown> }

const clients: VtaClient[] = []
afterEach(() => {
  for (const client of clients.splice(0)) client.dropQueued()
})

function harness() {
  const logger = { warn: jest.fn(), info: jest.fn(), debug: jest.fn() }
  const client = new VtaClient({ config: { logger } } as never, 'did:webvh:agent', {} as never, {
    onInbound: jest.fn(),
  })
  clients.push(client)
  const docs: Doc[] = []
  const checkAlive = jest.fn()
  const internals = client as unknown as { session: unknown; identity: unknown; deliver: (m: unknown) => void }
  internals.session = {
    sendTo: jest.fn(async (_to: string, message: { body: Doc }) => void docs.push(message.body)),
    sendTspFrame: jest.fn(async () => undefined),
    isOpen: true,
    stop: jest.fn(async () => undefined),
    checkAlive,
  }
  internals.identity = { did: 'did:peer:2.phone' }
  const reply = (index: number) => {
    const doc = docs[index]
    internals.deliver({
      id: `urn:uuid:reply-${index}`,
      type: 'https://trusttasks.org/binding/didcomm/v2',
      from: 'did:webvh:agent',
      thid: doc.threadId,
      created_time: Math.floor(Date.now() / 1000),
      body: { type: `${doc.type}#response`, threadId: doc.threadId, payload: { ok: index } },
    })
  }
  const ask = (timeoutMs = 30_000) => {
    const asked = client.task(DEVICE_LIST, {}, timeoutMs)
    asked.catch(() => undefined)
    return asked
  }
  const said = () => logger.info.mock.calls.map(([line]) => String(line))
  return { client, docs, checkAlive, reply, ask, said }
}

const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

describe('an ask with no answer for a few seconds', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it('is about 5 s', () => {
    expect(ASK_STALL_CHECK_MS).toBe(5_000)
  })

  it('asks the session to prove its socket answers, once, and says so; the ask still waits and takes a late answer', async () => {
    const h = harness()
    const asked = h.ask()
    await flush()
    await jest.advanceTimersByTimeAsync(ASK_STALL_CHECK_MS - 1)
    expect(h.checkAlive).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(1)
    expect(h.checkAlive).toHaveBeenCalledTimes(1)
    expect(h.checkAlive).toHaveBeenCalledWith(expect.stringContaining('no answer in 5 s'))
    expect(h.said()).toContainEqual(expect.stringMatching(/no answer to .*device\/list.* in 5 s; asking the socket/))
    // Names no DID: the line reaches a tester's report.
    expect(
      h
        .said()
        .filter((l) => l.includes('asking the socket'))
        .join('\n')
    ).not.toMatch(/did:/)
    await jest.advanceTimersByTimeAsync(10_000)
    expect(h.checkAlive).toHaveBeenCalledTimes(1)
    h.reply(0)
    await expect(asked).resolves.toEqual({ ok: 0 })
    // Sent once: the check sends no ask again.
    expect(h.docs).toHaveLength(1)
  })

  it('CONTROL: an ask answered within the wait asks nothing of the session, then or later', async () => {
    const h = harness()
    const asked = h.ask()
    await flush()
    await jest.advanceTimersByTimeAsync(ASK_STALL_CHECK_MS - 1)
    h.reply(0)
    await asked
    await jest.advanceTimersByTimeAsync(60_000)
    expect(h.checkAlive).not.toHaveBeenCalled()
  })

  it('CONTROL: an ask that gives up within the wait asks nothing of the session', async () => {
    const h = harness()
    const asked = h.ask(ASK_STALL_CHECK_MS)
    await flush()
    await jest.advanceTimersByTimeAsync(ASK_STALL_CHECK_MS)
    await expect(asked).rejects.toThrow()
    await jest.advanceTimersByTimeAsync(60_000)
    expect(h.checkAlive).not.toHaveBeenCalled()
  })
})
