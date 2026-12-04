import { ed25519 } from '@noble/curves/ed25519.js'

import { RetryingWebVhDidResolver, isMisdirected } from '../../src/utils/RetryingWebVhDidResolver'

import logs from './fixtures/webvhLogs.json'

// Made-up DIDs on example hosts, each log signed with a throwaway key; no private key is kept.
type Fixture = { did?: string; log: unknown[] }
const fixtures = logs as Record<string, Fixture>
const DID = fixtures.asked.did as string

const jsonl = (log: unknown[]) => log.map((entry) => JSON.stringify(entry)).join('\n')
const answer = (status: number, body = '') => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => body,
  json: async () => JSON.parse(body),
})

// A stand-in for the agent's KMS that checks each Ed25519 signature for real.
const kms = {
  verify: jest.fn(
    async ({
      key,
      signature,
      data,
    }: {
      key: { publicJwk: { x: string } }
      signature: Uint8Array
      data: Uint8Array
    }) => ({
      verified: ed25519.verify(signature, data, Buffer.from(key.publicJwk.x, 'base64url')),
    })
  ),
}
const agentContext = {
  config: { logger: { debug: jest.fn(), error: jest.fn() } },
  dependencyManager: { resolve: () => kms },
} as never

const realFetch = global.fetch
let fetchMock: jest.Mock
const serve = (...bodies: Array<number | unknown[]>) => {
  for (const body of bodies) {
    fetchMock.mockResolvedValueOnce(typeof body === 'number' ? answer(body) : answer(200, jsonl(body)))
  }
}
const resolve = (did: string) => new RetryingWebVhDidResolver().resolve(agentContext, did)

beforeEach(() => {
  fetchMock = jest.fn()
  global.fetch = fetchMock as never
  kms.verify.mockClear()
})
afterAll(() => {
  global.fetch = realFetch
})

describe('RetryingWebVhDidResolver: the log', () => {
  it("resolves a DID from its own log, checking the log's signature", async () => {
    serve(fixtures.asked.log)
    const result = await resolve(DID)
    expect(result.didDocument?.id).toBe(DID)
    expect(kms.verify).toHaveBeenCalled()
  })

  it('resolves a DID from its own log (a second log)', async () => {
    const did = fixtures.second.did as string
    serve(fixtures.second.log)
    const result = await resolve(did)
    expect(result.didDocument?.id).toBe(did)
  })

  it.each(['otherA', 'otherB'])("refuses a log that is not the DID's own (%s)", async (name) => {
    serve(fixtures[name].log)
    const result = await resolve(DID)
    expect(result.didDocument).toBeNull()
    expect(result.didResolutionMetadata.error).toBe('invalidDid')
  })

  it.each(['asked', 'second'])("refuses a DID's own log looked up under another host (%s)", async (name) => {
    const did = fixtures[name].did as string
    const elsewhere = did.split(':').slice(0, 3).concat('other.example.net').join(':')
    serve(fixtures[name].log)
    const refused = await resolve(elsewhere)
    expect(refused.didDocument).toBeNull()
    expect(refused.didResolutionMetadata.error).toBe('invalidDid')

    // CONTROL: the same log under its own host resolves.
    serve(fixtures[name].log)
    expect((await resolve(did)).didDocument?.id).toBe(did)
  })

  it('refuses a deactivated DID', async () => {
    serve(fixtures.deactivated.log)
    const result = await resolve(fixtures.deactivated.did as string)
    expect(result.didDocument).toBeNull()
    expect(result.didResolutionMetadata.error).toBe('invalidDid')
  })

  it('CONTROL: refuses its own log once a signed value is changed', async () => {
    const changed = JSON.parse(JSON.stringify(fixtures.asked.log))
    changed[0].proof[0].created = '2020-01-01T00:00:00Z'
    serve(changed)
    expect((await resolve(DID)).didDocument).toBeNull()
  })
})

describe('RetryingWebVhDidResolver: 421', () => {
  it('recognizes a 421 and nothing else', () => {
    const at = (message: string) => ({ didDocument: null, didDocumentMetadata: {}, didResolutionMetadata: { message } })
    expect(isMisdirected(at(`resolver_error: Unable to resolve did '${DID}': HTTP error! status: 421`) as never)).toBe(
      true
    )
    expect(isMisdirected(at(`resolver_error: Unable to resolve did '${DID}': HTTP error! status: 404`) as never)).toBe(
      false
    )
    expect(
      isMisdirected({ didDocument: { id: DID }, didDocumentMetadata: {}, didResolutionMetadata: {} } as never)
    ).toBe(false)
  })

  it('retries a misdirected resolution once and returns the retry', async () => {
    serve(421, fixtures.asked.log)
    const result = await resolve(DID)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(result.didDocument?.id).toBe(DID)
  })

  it('does not retry other failures, and retries a 421 only once', async () => {
    serve(404)
    const notFound = await resolve(DID)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(notFound.didResolutionMetadata.error).toBe('notFound')

    fetchMock.mockReset()
    serve(421, 421)
    const result = await resolve(DID)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(isMisdirected(result)).toBe(true)
  })
})
