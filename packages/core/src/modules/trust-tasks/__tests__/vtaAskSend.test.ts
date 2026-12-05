/**
 * Sending a "which VTA?" answer (vtaAskSend.ts): it goes from a one-time address made on the site's mediator, never
 * from the identity the shared session holds at that moment, and the session it opens is always closed.
 */
import type { Agent } from '@credo-ts/core'

import { createEncounterDid } from '../module/sharedConnectEncounter'
import { VtiMediatorSession } from '../module/VtiMediatorTransport'
import { sendFromOneTimeAddress, siteMediatorDid, VTA_ASK_SEND_WAIT_MS } from '../module/vtaAskSend'
import { vtiAgent } from '../module/vtiAgent'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const SITE = 'did:peer:2.Ez6LSsite.Vz6Mksite'
const MEDIATOR = 'did:web:mediator.example.org'
const ONE_TIME = 'did:peer:2.Ez6LSonetime.Vz6Mkonetime'
const PERSONA = 'did:peer:2.Ez6LSpersona.Vz6Mkpersona'

const mockSessions: { identity: { did: string }; start: jest.Mock; stop: jest.Mock; sendToSettled: jest.Mock }[] = []

jest.mock('../module/sharedConnectEncounter', () => ({
  createEncounterDid: jest.fn(async () => 'did:peer:2.Ez6LSonetime.Vz6Mkonetime'),
}))
jest.mock('../module/VtiMediatorTransport', () => ({
  resolveVtiMediator: jest.fn(async (_agent: unknown, did: string) => ({
    did,
    wsEndpoint: 'wss://mediator.example.org',
  })),
  vtiClientIdentityFromDid: jest.fn(async (_agent: unknown, did: string) => ({ did })),
  VtiMediatorSession: jest.fn().mockImplementation((_agent: unknown, identity: { did: string }) => {
    const session = {
      identity,
      start: jest.fn(async () => undefined),
      stop: jest.fn(async () => undefined),
      sendToSettled: jest.fn(async () => 'fenced'),
    }
    mockSessions.push(session)
    return session
  }),
}))

const agentWith = (service: unknown[]): Agent =>
  ({ dids: { resolveDidDocument: jest.fn(async () => ({ service })) } }) as unknown as Agent
const siteDoc = [{ type: 'DIDCommMessaging', serviceEndpoint: { uri: MEDIATOR, accept: ['didcomm/v2'] } }]
const BODY = { id: 'OQyt0-RiESmbfGEqFQ0bpw', vtaDid: 'did:webvh:QmExample:vta.example.org' }

beforeEach(() => {
  mockSessions.length = 0
  jest.clearAllMocks()
})
afterEach(() => jest.restoreAllMocks())

describe('the answer is sent from a one-time address', () => {
  it('opens a session as a new did:peer on the site mediator, sends once from it, and closes it', async () => {
    await sendFromOneTimeAddress(agentWith(siteDoc), SITE, 'the-type', BODY, { expiresInSec: 300 })
    expect(createEncounterDid).toHaveBeenCalledTimes(1)
    expect((createEncounterDid as jest.Mock).mock.calls[0][1]).toMatchObject({ did: MEDIATOR })
    expect(mockSessions).toHaveLength(1)
    const [session] = mockSessions
    expect(session.identity.did).toBe(ONE_TIME)
    expect(session.start).toHaveBeenCalledTimes(1)
    expect(session.sendToSettled).toHaveBeenCalledTimes(1)
    const [to, message, sendOptions] = session.sendToSettled.mock.calls[0]
    // No delivery fence, and only a short wait for a refusal: the screen waits on this.
    expect(sendOptions).toEqual({ fence: false, withinMs: VTA_ASK_SEND_WAIT_MS })
    expect(to).toBe(SITE)
    expect(message).toMatchObject({ type: 'the-type', from: ONE_TIME, to: [SITE], body: BODY })
    expect(session.stop).toHaveBeenCalledTimes(1)
  })

  it('never uses the identity the shared session holds at that moment', async () => {
    // The shared session is signed in as some other persona just as Yes is pressed.
    jest.spyOn(vtiAgent, 'did', 'get').mockReturnValue(PERSONA)
    const send = jest.spyOn(vtiAgent, 'send').mockResolvedValue(undefined)
    await sendFromOneTimeAddress(agentWith(siteDoc), SITE, 'the-type', BODY, { expiresInSec: 300 })
    expect(send).not.toHaveBeenCalled()
    const message = mockSessions[0].sendToSettled.mock.calls[0][1]
    expect(JSON.stringify(message)).not.toContain(PERSONA)
    expect(mockSessions[0].identity.did).not.toBe(PERSONA)
  })

  it('closes the session when the mediator refuses the message, and says it failed', async () => {
    ;(VtiMediatorSession as unknown as jest.Mock).mockImplementationOnce(
      (_agent: unknown, identity: { did: string }) => {
        const session = {
          identity,
          start: jest.fn(async () => undefined),
          stop: jest.fn(async () => undefined),
          sendToSettled: jest.fn(async () => Promise.reject(new Error('refused'))),
        }
        mockSessions.push(session)
        return session
      }
    )
    await expect(
      sendFromOneTimeAddress(agentWith(siteDoc), SITE, 'the-type', BODY, { expiresInSec: 300 })
    ).rejects.toThrow('refused')
    expect(mockSessions[0].stop).toHaveBeenCalledTimes(1)
  })

  it('sends nothing, and makes no address, when the site names no mediator', async () => {
    await expect(sendFromOneTimeAddress(agentWith([]), SITE, 'the-type', BODY, { expiresInSec: 300 })).rejects.toThrow(
      'names no mediator'
    )
    expect(createEncounterDid).not.toHaveBeenCalled()
    expect(mockSessions).toHaveLength(0)
  })
})

describe('the send never keeps the screen waiting', () => {
  const never = () => new Promise<never>(() => undefined)
  const stuckSession = (stuck: 'start' | 'sendToSettled') =>
    (VtiMediatorSession as unknown as jest.Mock).mockImplementationOnce(
      (_agent: unknown, identity: { did: string }) => {
        const session = {
          identity,
          start: jest.fn(stuck === 'start' ? never : async () => undefined),
          stop: jest.fn(async () => undefined),
          sendToSettled: jest.fn(stuck === 'sendToSettled' ? never : async () => 'notRefusedWithin'),
        }
        mockSessions.push(session)
        return session
      }
    )

  it.each(['start', 'sendToSettled'] as const)(
    'gives up at its limit when %s never ends, and closes the session',
    async (stuck) => {
      stuckSession(stuck)
      await expect(
        sendFromOneTimeAddress(agentWith(siteDoc), SITE, 'the-type', BODY, { expiresInSec: 300, limitMs: 50 })
      ).rejects.toThrow('was not sent within 50 ms')
      expect(mockSessions[0].stop).toHaveBeenCalledTimes(1)
    }
  )
})

describe("the site's mediator", () => {
  it('is the DID its DIDComm service names', async () => {
    expect(await siteMediatorDid(agentWith(siteDoc), SITE)).toBe(MEDIATOR)
  })

  it('is none when the service names a URL rather than a DID', async () => {
    const doc = [{ type: 'DIDCommMessaging', serviceEndpoint: 'https://mediator.example.org' }]
    expect(await siteMediatorDid(agentWith(doc), SITE)).toBeUndefined()
  })
})
