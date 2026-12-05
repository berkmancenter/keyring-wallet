/**
 * A message that reaches a replaced client stays queued for the client in use, and costs the rest of the queue
 * nothing: the real controller, its real clients, and the real mediator session's delivery handling.
 *
 * Limits: the drain path only, never a message pushed live; the server and the decryption are faked, so the order of
 * a redelivery and what a real mediator does with a message left queued are not shown here.
 */
jest.mock('@bifold/trust-tasks', () => {
  const actual = jest.requireActual('@bifold/trust-tasks')
  return {
    ...actual,
    tsp: {
      ...actual.tsp,
      isTspFrameText: (text: unknown) => typeof text === 'string' && text.startsWith('TSP-'),
      fromBase64Url: (text: string) => Uint8Array.from(Buffer.from(text)),
    },
  }
})

import { VtaAgentController } from '../module/vtaAgent'
import { VtiMediatorSession, type VtiClientIdentity, type VtiMediatorEndpoints } from '../module/VtiMediatorTransport'

const VTA = 'did:webvh:QmAgent:host'
const logger = { info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }
const appAgent = () => ({ config: { logger } }) as never
const identity: VtiClientIdentity = { did: 'did:peer:2:phone', kid: 'did:peer:2:phone#key-2', senderKey: {} as never }
const mediator: VtiMediatorEndpoints = {
  did: 'did:peer:2:mediator',
  authEndpoint: 'https://mediator.example/v1',
  wsEndpoint: 'wss://mediator.example/v1/ws',
  publicJwk: {} as never,
  kid: 'did:peer:2:mediator#key-1',
}

const plaintext = (id: string) => ({ id, type: 't', from: VTA, body: { type: 'https://example.org/notice/0.1' } })

function controller() {
  const vta = new VtaAgentController()
  vta.configure({ identityStore: () => ({ listPersonas: async () => [] }) as never })
  return vta
}

/** A session that hands what it opens to `client`, as `VtaClient.openAs` wires one; its acknowledgements kept. */
function sessionOf(client: unknown, beforeEach: (id: string) => void = () => undefined) {
  const deliver = (m: { id: string }) => {
    beforeEach(m.id)
    return (client as { deliver(m: unknown): void }).deliver(m)
  }
  const onError = jest.fn()
  const session = new VtiMediatorSession(appAgent(), identity, mediator, {
    onMessage: (m) => deliver(m as never),
    onTspFrame: async (bytes: Uint8Array) => deliver(plaintext(Buffer.from(bytes).toString())),
    onError,
  })
  const acked: string[] = []
  const internals = session as unknown as {
    unpack(jwe: { marker: string }): Promise<unknown>
    acknowledge(ids: string[]): Promise<void>
    handleDelivery(d: unknown): Promise<void>
  }
  internals.unpack = async (jwe) => plaintext(jwe.marker)
  internals.acknowledge = async (ids) => void acked.push(...ids)
  const attach = (id: string) =>
    id.startsWith('TSP-') ? { id, data: { base64: id } } : { id, data: { json: { marker: id, protected: 'e30' } } }
  return { acked, onError, drain: (...ids: string[]) => internals.handleDelivery({ attachments: ids.map(attach) }) }
}

describe('the queue, when the client that drains it was replaced', () => {
  let warn: jest.SpyInstance
  beforeEach(() => (warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)))
  afterEach(() => warn.mockRestore())

  it('nothing it is handed is acknowledged, and the client in use takes all of it', async () => {
    const vta = controller()
    const old = vta.client(appAgent(), VTA)
    const inUse = vta.client(appAgent(), VTA)
    expect(inUse).not.toBe(old)
    const late = sessionOf(old)
    await late.drain('a', 'TSP-b', 'c')
    expect(late.acked).toEqual([])
    expect(late.onError).toHaveBeenCalledTimes(3)
    const now = sessionOf(inUse)
    await now.drain('a', 'TSP-b', 'c')
    expect(now.acked).toEqual(['a', 'TSP-b', 'c'])
    expect(now.onError).not.toHaveBeenCalled()
  })

  it('replaced part-way: what was taken before is acknowledged, only the rest stays queued', async () => {
    const vta = controller()
    const old = vta.client(appAgent(), VTA)
    let inUse: unknown
    const late = sessionOf(old, (id) => {
      if (id === 'b') inUse = vta.client(appAgent(), VTA)
    })
    await late.drain('a', 'b', 'TSP-c')
    expect(late.acked).toEqual(['a'])
    const now = sessionOf(inUse)
    await now.drain('b', 'TSP-c')
    expect(now.acked).toEqual(['b', 'TSP-c'])
  })

  it('CONTROL: a client in use takes the whole queue, in one acknowledgement each', async () => {
    const s = sessionOf(controller().client(appAgent(), VTA))
    await s.drain('a', 'TSP-b', 'c')
    expect(s.acked).toEqual(['a', 'TSP-b', 'c'])
    expect(s.onError).not.toHaveBeenCalled()
  })
})
