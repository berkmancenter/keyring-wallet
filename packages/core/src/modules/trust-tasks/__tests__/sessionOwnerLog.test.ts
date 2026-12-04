/**
 * A mediator session says whose it is when it starts and when it renews: its owner's tag and the last 6 characters of
 * its DID, never the whole DID. A mediator keeps one socket per DID; two sessions of one DID renewing in the same
 * millisecond is how a `duplicate-channel` begins (report JCVS-7Z5K), and these lines say whose the second one is.
 */
import { VtiMediatorSession, type VtiClientIdentity, type VtiMediatorEndpoints } from '../module/VtiMediatorTransport'

const DID = 'did:peer:2.Vz6MkExampleExampleExampleExampleTail42'
const identity: VtiClientIdentity = { did: DID, kid: `${DID}#key-2`, senderKey: {} as never }
const mediator: VtiMediatorEndpoints = {
  did: 'did:peer:2:mediator',
  authEndpoint: 'https://mediator.example/mediator/v1',
  wsEndpoint: 'wss://mediator.example/mediator/v1/ws',
  publicJwk: {} as never,
  kid: 'did:peer:2:mediator#key-1',
}
const agent = {
  config: { logger: { info: () => undefined, debug: () => undefined, warn: () => undefined, error: () => undefined } },
} as never

/** A token whose payload says it expires `inSecs` from now (the only claim the renewal reads). */
function tokenExpiringIn(inSecs: number): string {
  const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + inSecs })).toString('base64url')
  return `e30.${payload}.sig`
}

type Internals = {
  startOnce: () => Promise<void>
  reopen: () => Promise<void>
  scheduleRenewal: () => void
  accessToken?: string
}

describe('a mediator session names its owner', () => {
  let warned: string[]
  beforeEach(() => {
    warned = []
    jest.spyOn(console, 'warn').mockImplementation((m: unknown) => void warned.push(String(m)))
  })
  afterEach(() => {
    jest.restoreAllMocks()
    jest.useRealTimers()
  })

  it('when it starts: the owner and the DID ending, not the whole DID', async () => {
    const s = new VtiMediatorSession(agent, identity, mediator, { owner: 'vta-client' })
    ;(s as unknown as Internals).startOnce = async () => undefined
    await s.start()
    const line = warned.find((w) => w.includes('session starting'))
    expect(line).toContain('owner vta-client …Tail42')
    expect(warned.join('\n')).not.toContain(DID)
  })

  it('when it renews: the same tag on the renewal line', async () => {
    jest.useFakeTimers()
    const s = new VtiMediatorSession(agent, identity, mediator, { owner: 'wallet-mailbox' })
    const internals = s as unknown as Internals
    internals.reopen = jest.fn(async () => undefined)
    internals.accessToken = tokenExpiringIn(61)
    internals.scheduleRenewal()
    jest.advanceTimersByTime(2000)
    const line = warned.find((w) => w.includes('renewing the socket'))
    expect(line).toContain('(owner wallet-mailbox …Tail42)')
    expect(warned.join('\n')).not.toContain(DID)
    expect(internals.reopen).toHaveBeenCalledTimes(1)
  })

  it('a session nobody named says so', async () => {
    const s = new VtiMediatorSession(agent, identity, mediator)
    ;(s as unknown as Internals).startOnce = async () => undefined
    await s.start()
    expect(warned.find((w) => w.includes('session starting'))).toContain('owner unnamed …Tail42')
  })
})
