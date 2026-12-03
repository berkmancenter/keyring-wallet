/**
 * A task asked again is a new document, never the same one sent again: the presence loop's register after the agent
 * lost this phone's binding (vtaPresence), like every other ask, goes through `VtaClient.task`, which mints the
 * document's id and its thread each time. A re-send of a mutating task would reach an agent that already acted on it.
 */
jest.mock('@bifold/trust-tasks', () => ({
  ...jest.requireActual('@bifold/trust-tasks'),
  signDocumentProof: jest.fn(async (_agent: unknown, doc: Record<string, unknown>) => doc),
}))
jest.mock('../module/tspCapability', () => ({ chooseCarriage: jest.fn(async () => 'didcomm') }))
jest.mock('../module/vtaReplyProof', () => ({ checkVtaReply: jest.fn(async () => ({ kind: 'unsigned' })) }))

import { VtaClient } from '../module/VtaClient'
import { AGENT_DEVICE_TASK } from '../module/vtaDevices'

const AGENT = 'did:webvh:agent'

function harness() {
  const logger = { warn: jest.fn(), info: jest.fn(), debug: jest.fn() }
  const client = new VtaClient({ config: { logger } } as never, AGENT, {} as never, {})
  const docs: Record<string, unknown>[] = []
  const sendTo = jest.fn(async (_to: string, message: { body: Record<string, unknown> }) => {
    docs.push(message.body)
  })
  const internals = client as unknown as {
    session: unknown
    identity: unknown
    mediator: unknown
    deliver: (m: unknown) => void
  }
  internals.session = { sendTo, isOpen: true, checkAlive: jest.fn() }
  internals.identity = { did: 'did:peer:2.phone' }
  internals.mediator = { did: 'did:web:mediator' }
  /** The agent's answer to the latest document. */
  const answerLatest = () => {
    const doc = docs[docs.length - 1] as { type: string; threadId: string }
    internals.deliver({
      id: `urn:uuid:reply-${docs.length}`,
      type: 'https://trusttasks.org/binding/didcomm/v2',
      from: AGENT,
      thid: doc.threadId,
      created_time: Math.floor(Date.now() / 1000),
      body: { type: `${doc.type}#response`, threadId: doc.threadId, payload: {} },
    })
  }
  return { client, docs, answerLatest }
}
const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

describe('a task asked again', () => {
  it('device/register asked twice: two documents, each with its own id and thread', async () => {
    const h = harness()
    const payload = { consumerKind: { kind: 'companion', formFactor: 'mobile' }, displayName: 'Phone', platform: 'ios' }
    const first = h.client.task(AGENT_DEVICE_TASK.register, payload, 30_000)
    await flush()
    h.answerLatest()
    await first
    const second = h.client.task(AGENT_DEVICE_TASK.register, payload, 30_000)
    await flush()
    h.answerLatest()
    await second
    expect(h.docs).toHaveLength(2)
    const [a, b] = h.docs as { id: string; threadId: string; type: string }[]
    expect(a.type).toBe(AGENT_DEVICE_TASK.register)
    expect(b.type).toBe(AGENT_DEVICE_TASK.register)
    expect(a.id).toEqual(expect.stringMatching(/^urn:uuid:/))
    expect(b.id).not.toBe(a.id)
    expect(b.threadId).not.toBe(a.threadId)
  })
})
