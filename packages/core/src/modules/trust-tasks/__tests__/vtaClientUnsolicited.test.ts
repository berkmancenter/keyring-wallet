/**
 * What the agent sends of its own accord is never the answer to a task.
 *
 * Push finding F3 (09-29, iPhone 11, the push-test agent): a consent request
 * for this phone was delivered and collected, and no approval ever showed.
 * The app had just come to the foreground and sent its heartbeat; the client,
 * waiting for that answer, took the next message — the consent request,
 * minted 4 s before the heartbeat — as the heartbeat's reply, so it never
 * reached the agent home. Any consent request that lands while a task waits
 * went the same way.
 */
import { VTA_TASK, VtaClient } from '../module/VtaClient'

const nowSec = () => Math.floor(Date.now() / 1000)
const message = (body: Record<string, unknown>, createdAgo = 0) => ({
  id: `urn:uuid:${Math.random().toString(16).slice(2)}`,
  type: 'https://trusttasks.org/binding/didcomm/v2',
  from: 'did:webvh:agent',
  created_time: nowSec() - createdAgo,
  body,
})

// The ids the waiting task sent: its DIDComm message, its document, its thread.
const SENT = { envelopeId: 'urn:uuid:envelope-hb', docId: 'urn:uuid:doc-hb', threadId: 'urn:uuid:thread-hb' }

function waitingClient() {
  const onInbound = jest.fn()
  const warn = jest.fn()
  const client = new VtaClient(
    { config: { logger: { warn, info: jest.fn(), debug: jest.fn() } } } as never,
    'did:webvh:agent',
    {} as never,
    {
      onInbound,
    }
  )
  const resolve = jest.fn()
  const internals = client as unknown as {
    pendings: Map<number, { resolve: (m: unknown) => void; sentAt: number; ids: Set<string> }>
    deliver: (m: unknown) => void
  }
  internals.pendings.set(1, { resolve, sentAt: Date.now(), ids: new Set(Object.values(SENT)) })
  return { onInbound, resolve, warn, deliver: (m: unknown) => internals.deliver(m), internals }
}
const reply = (
  body: Record<string, unknown>,
  thread: { thid?: string; threadId?: string } = { thid: SENT.envelopeId }
) => ({
  ...message({ ...body, ...(thread.threadId ? { threadId: thread.threadId } : {}) }),
  ...(thread.thid ? { thid: thread.thid } : {}),
})
const HEARTBEAT = 'https://trusttasks.org/spec/device/heartbeat/0.2'

describe('a message the agent sends of its own accord, while a task waits for its answer', () => {
  it('a consent request goes to the approvals, not to the waiting task', () => {
    const { onInbound, resolve, deliver, internals } = waitingClient()
    const request = message({ type: VTA_TASK.consentRequest, payload: { challenge: 'c'.repeat(32) } }, 4)
    deliver(request)
    expect(onInbound).toHaveBeenCalledWith(request)
    expect(resolve).not.toHaveBeenCalled()
    // The task still waits for its own answer, and gets it.
    expect(internals.pendings.size).toBe(1)
    const answer = reply({ type: HEARTBEAT, payload: { ok: true } })
    deliver(answer)
    expect(resolve).toHaveBeenCalledWith(answer)
  })

  it('so does a step-up approve-request, of every version this phone reads', () => {
    for (const v of ['0.1', '0.2', '0.3', '0.4', '0.5']) {
      const { onInbound, resolve, deliver } = waitingClient()
      const request = message({ type: `https://trusttasks.org/spec/auth/step-up/approve-request/${v}`, payload: {} })
      deliver(request)
      expect(onInbound).toHaveBeenCalledWith(request)
      expect(resolve).not.toHaveBeenCalled()
    }
  })

  it("so does a room's change signal, which carries no thread: it is the room's, never the task's answer", () => {
    const { onInbound, resolve, deliver, internals } = waitingClient()
    const signal = message({
      type: VTA_TASK.roomsKeysChanged,
      payload: { roomId: 'did:webvh:room:a', member: 'did:key:me', host: 'did:webvh:host', latestVersion: 4 },
    })
    deliver(signal)
    expect(onInbound).toHaveBeenCalledWith(signal)
    expect(resolve).not.toHaveBeenCalled()
    expect(internals.pendings.size).toBe(1)
  })

  it('so does its notice that a read marker moved on another device: no answer to anything', () => {
    const { onInbound, resolve, deliver, internals } = waitingClient()
    const notice = message({
      type: VTA_TASK.roomsKeysReadMarkerMoved,
      payload: { roomId: 'did:webvh:room:a', member: 'did:key:me', readMarker: { version: 9 } },
    })
    deliver(notice)
    expect(onInbound).toHaveBeenCalledWith(notice)
    expect(resolve).not.toHaveBeenCalled()
    expect(internals.pendings.size).toBe(1)
  })

  it('an answer is still the answer', () => {
    const { onInbound, resolve, deliver } = waitingClient()
    const answer = reply({ type: 'https://trusttasks.org/spec/acl/list/0.1', payload: { entries: [] } })
    deliver(answer)
    expect(resolve).toHaveBeenCalledWith(answer)
    expect(onInbound).not.toHaveBeenCalled()
  })
})

// Upstream threads every reply to its request: the DIDComm reply's `thid` names
// the request message (vta-service messaging/service.rs:673-677), and the reply
// document's `threadId` names the request (vta-mobile-core reply.rs:124-203).
describe('a reply is matched to its request by thread', () => {
  it('matched by the reply message thid', () => {
    const { resolve, deliver } = waitingClient()
    const answer = reply({ type: HEARTBEAT }, { thid: SENT.envelopeId })
    deliver(answer)
    expect(resolve).toHaveBeenCalledWith(answer)
  })

  it('matched by the reply document threadId, as a TSP reply carries it', () => {
    const { resolve, deliver } = waitingClient()
    const answer = reply({ type: HEARTBEAT }, { threadId: SENT.docId })
    deliver(answer)
    expect(resolve).toHaveBeenCalledWith(answer)
  })

  // VTI #2906 (the V0 demo contract): a reply's threadId is the request's threadId when it has one, else its id.
  // Keyring always sends a threadId, and takes either.
  it("matched by the reply document threadId naming the request's threadId, as the VTA threads an HCP reply", () => {
    const { resolve, deliver } = waitingClient()
    const answer = reply(
      { type: 'https://trusttasks.org/spec/hcp/grants/revoke/0.1#response' },
      { threadId: SENT.threadId }
    )
    deliver(answer)
    expect(resolve).toHaveBeenCalledWith(answer)
  })

  it("a task-consent/granted notice for another hold is never a waiting task's answer, and is handed on", () => {
    const { onInbound, resolve, deliver, internals } = waitingClient()
    const granted = message({
      type: VTA_TASK.consentGranted,
      payload: { payloadDigest: 'zQmNotAHoldOfThisPhone' },
      threadId: SENT.threadId,
    })
    deliver(granted)
    expect(resolve).not.toHaveBeenCalled()
    expect(onInbound).toHaveBeenCalledWith(granted)
    expect(internals.pendings.size).toBe(1)
  })

  it("a stale reply to an earlier task is not this task's answer", () => {
    const { onInbound, resolve, deliver, internals } = waitingClient()
    const stale = reply(
      { type: 'https://trusttasks.org/spec/acl/list/0.1' },
      { thid: 'urn:uuid:envelope-of-an-earlier-task' }
    )
    deliver(stale)
    expect(resolve).not.toHaveBeenCalled()
    expect(onInbound).toHaveBeenCalledWith(stale)
    expect(internals.pendings.size).toBe(1)
  })

  it('a reply with no thread at all falls back to arriving next, and says so', () => {
    const { resolve, warn, deliver } = waitingClient()
    const unthreaded = message({ type: HEARTBEAT })
    deliver(unthreaded)
    expect(resolve).toHaveBeenCalledWith(unthreaded)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('no thread'))
  })

  it('an unthreaded message older than the request is still not its answer', () => {
    const { onInbound, resolve, deliver } = waitingClient()
    const old = message({ type: HEARTBEAT }, 60)
    deliver(old)
    expect(resolve).not.toHaveBeenCalled()
    expect(onInbound).toHaveBeenCalledWith(old)
  })
})

// Two-phone gate trial 2 (09-29): a phone sent nothing to its agent for three
// minutes while its device list waited. The queue is one task at a time, so a
// task that queues behind another says what it waits on.
describe('a task that queues behind another says what it waits on', () => {
  it('logs the task in flight: its type, how long it has waited, its id', async () => {
    const info = jest.fn()
    const client = new VtaClient(
      { config: { logger: { warn: jest.fn(), info, debug: jest.fn() } } } as never,
      'did:webvh:agent',
      {} as never,
      {}
    )
    const internals = client as unknown as {
      sendTask: (...a: unknown[]) => Promise<unknown>
    }
    let release: (v: unknown) => void = () => undefined
    const first = new Promise((r) => (release = r))
    const send = jest
      .spyOn(internals, 'sendTask')
      .mockImplementationOnce(async function (this: unknown) {
        const internal = client as unknown as { inFlight: Map<number, object> }
        internal.inFlight.set(1, {
          type: HEARTBEAT,
          since: Date.now() - 2000,
          id: 'urn:uuid:doc-hb',
        })
        return first
      })
      .mockResolvedValueOnce({ entries: [] })
    const a = client.task(HEARTBEAT, {})
    await Promise.resolve()
    const b = client.task('https://trusttasks.org/spec/device/list/0.2', {})
    expect(info).toHaveBeenCalledWith(
      expect.stringMatching(/device\/list\/0\.2 waits behind .*heartbeat\/0\.2.*urn:uuid:doc-hb/)
    )
    release({ ok: true })
    await a
    await b
    expect(send).toHaveBeenCalledTimes(2)
  })
})
