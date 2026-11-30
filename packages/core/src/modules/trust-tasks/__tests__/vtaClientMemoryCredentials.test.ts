/**
 * Step 7.23's VTA calls (the 7.23 brief, K23-a): `memoryPut`, `memoryGet`, `memoryDelete` and `presentCredential`.
 * Each sends its exact, version-pinned task URI and payload; a VTA that answers `unsupportedVersion` is refused, never
 * asked an older version; and a refusal keeps the VTA's code and `details`, so the give flow can map it.
 *
 * Only the wire is faked (`enqueue`, what sends one task and waits for its answer): `task()` itself runs, with its
 * consent handling, as it does in the app. The fake VTA answers as vta 0.87.2 did on the lab (K23-0): its answers and
 * the present request are held to the registry's own `vault/credentials/present/0.1` schemas.
 */
import Ajv from 'ajv/dist/2020'
import {
  PAYLOAD_SCHEMA as PRESENT_0_1,
  RESPONSE_PAYLOAD_SCHEMA as PRESENT_0_1_RESPONSE,
  TYPE_URI as PRESENT_0_1_TYPE,
} from '@openvtc/trust-tasks/vault/credentials/present/0.1/payload'

import { VTA_TASK, VtaClient, consentPendingOf, vtaTaskRefusal } from '../module/VtaClient'
import { PHONE_SENDS } from '../module/approvalRules'
import { VtiRefusal } from '../module/vtiAgent'

jest.mock('react-native-config', () => ({ __esModule: true, default: {} }))
jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const VTA = 'did:webvh:QmVta:dids.example:sams-agent'
const AGENT = 'did:key:z6MkAgent'
const MEMORY = 'keyring-memory-abcdefghij'
const KEY = 'credential/urn%3Auuid%3Acard-1'
const logger = { info: jest.fn(), warn: jest.fn(), debug: jest.fn(), error: jest.fn() }
const SPEC = 'https://trusttasks.org/spec/'
const TASK_ERROR = `${SPEC}trust-task-error/0.1`

type Wire = (type: string, payload: Record<string, unknown>) => unknown

/**
 * A client whose wire is `answer`: each task sent is recorded with its payload, and answered (or refused, when
 * `answer` throws) by it.
 */
function client(answer: Wire, options: { consentWaitMs?: number } = {}) {
  const vta = new VtaClient({ config: { logger } } as never, VTA, {} as never, { consentWaitMs: 0, ...options })
  const internals = vta as unknown as Record<'enqueue' | 'sendTask' | 'relayConsentRequests' | 'awaitGrant', unknown>
  const sent: { type: string; payload: Record<string, unknown> }[] = []
  const wire = async (type: string, payload: Record<string, unknown>) => {
    sent.push({ type, payload })
    return answer(type, payload)
  }
  jest.spyOn(internals as never, 'enqueue' as never).mockImplementation(wire as never)
  // A consent grant's re-submit goes straight to the wire (task(), sendTask), not through the queue.
  jest.spyOn(internals as never, 'sendTask' as never).mockImplementation(wire as never)
  const relay = jest
    .spyOn(internals as never, 'relayConsentRequests' as never)
    .mockImplementation((async () => undefined) as never)
  jest.spyOn(internals as never, 'awaitGrant' as never).mockImplementation((async () => undefined) as never)
  return { vta, sent, relay }
}

/** The refusal a VTA's trust-task-error document is, read as the client reads every answer (`vtaTaskRefusal`). */
const refusal = (type: string, code: string, details?: Record<string, unknown>) =>
  vtaTaskRefusal(
    { type: TASK_ERROR, payload: { code, message: `refused: ${code}`, ...(details ? { details } : {}) } },
    type
  ) as VtiRefusal

const held = () =>
  new VtiRefusal('taskFailed', 'task failed: auth:consent_required', {
    reason: 'auth:consent_required',
    payloadDigest: 'digest-1',
    challenge: 'c-1',
    consentRequests: [],
  })

const putAnswer = { contextId: MEMORY, key: KEY, version: 7, wasCreated: true, updatedAt: '2026-11-29T20:00:00Z' }
const getAnswer = (record: Record<string, unknown>) => ({
  items: [{ contextId: MEMORY, key: KEY, updatedAt: '2026-11-29T20:00:00Z', ...record }],
  missing: [],
})
const PRESENTED = {
  presentation: {
    '@context': ['https://www.w3.org/ns/credentials/v2'],
    type: ['VerifiablePresentation'],
    verifiableCredential: [{ credentialSubject: { id: 'did:key:z6MkHolder', givenName: 'Sam', memberOf: 'Lab' } }],
  },
  disclosed: ['givenName', 'memberOf'],
}
const presentRequest = {
  id: 'urn:uuid:card-1',
  audience: AGENT,
  nonce: 'bm9uY2Utbm9uY2Utbm9uY2U',
  claims: ['givenName', 'memberOf'],
  purpose: 'To book my lab visits',
}

afterEach(() => jest.restoreAllMocks())

describe('the pinned task URIs', () => {
  it('are the versions §3.15 names, written out', () => {
    // Literal on purpose: a mutation to vta/memory/put/0.2 (or any other version) turns this red.
    expect(VTA_TASK.memoryPut03).toBe('https://trusttasks.org/spec/vta/memory/put/0.3')
    expect(VTA_TASK.memoryGet02).toBe('https://trusttasks.org/spec/vta/memory/get/0.2')
    expect(VTA_TASK.memoryDelete03).toBe('https://trusttasks.org/spec/vta/memory/delete/0.3')
    expect(VTA_TASK.credentialsPresent01).toBe(PRESENT_0_1_TYPE)
  })

  it('are on the list of what the phone sends, so a rule set elsewhere on one is shown as holding this phone', () => {
    for (const uri of [
      VTA_TASK.memoryPut03,
      VTA_TASK.memoryGet02,
      VTA_TASK.memoryDelete03,
      VTA_TASK.credentialsPresent01,
    ])
      expect(PHONE_SENDS).toContain(uri)
    // control: the versions never sent are not.
    expect(PHONE_SENDS).not.toContain(`${SPEC}vta/memory/put/0.2`)
    expect(PHONE_SENDS).not.toContain(`${SPEC}vta/memory/get/0.1`)
  })
})

describe('memoryPut', () => {
  it('sends vta/memory/put/0.3 with the item and no purpose, and answers the version it took', async () => {
    const { vta, sent } = client(() => putAnswer)
    await expect(
      vta.memoryPut({ contextId: MEMORY, key: KEY, value: '{"type":"keyring/credential-copy"}' })
    ).resolves.toEqual({
      version: 7,
    })
    expect(sent).toEqual([
      {
        type: 'https://trusttasks.org/spec/vta/memory/put/0.3',
        payload: { contextId: MEMORY, key: KEY, value: '{"type":"keyring/credential-copy"}' },
      },
    ])
    // Keyring's own write names no purpose (the brief, K23-a, "Decided here").
    expect(sent[0].payload).not.toHaveProperty('purpose')
    // control: a first write sends no expectedVersion at all, not an undefined one.
    expect(Object.keys(sent[0].payload)).toEqual(['contextId', 'key', 'value'])
  })

  it('names expectedVersion when given, 0 included (create only)', async () => {
    const { vta, sent } = client(() => putAnswer)
    await vta.memoryPut({ contextId: MEMORY, key: KEY, value: 'v', expectedVersion: 6 })
    await vta.memoryPut({ contextId: MEMORY, key: KEY, value: 'v', expectedVersion: 0 })
    expect(sent.map((s) => s.payload.expectedVersion)).toEqual([6, 0])
  })

  it('keeps valueTooLarge and its details (control: versionConflict keeps its current version)', async () => {
    const tooLarge = client(() => {
      throw refusal(VTA_TASK.memoryPut03, 'vta/memory/put:valueTooLarge', { limitBytes: 65536, actualBytes: 65537 })
    })
    await expect(tooLarge.vta.memoryPut({ contextId: MEMORY, key: KEY, value: 'x' })).rejects.toMatchObject({
      name: 'VtiRefusal',
      code: 'vta/memory/put:valueTooLarge',
      details: { limitBytes: 65536, actualBytes: 65537 },
    })
    const conflict = client(() => {
      throw refusal(VTA_TASK.memoryPut03, 'vta/memory/put:versionConflict', {
        reason: 'versionMismatch',
        currentVersion: 9,
      })
    })
    await expect(
      conflict.vta.memoryPut({ contextId: MEMORY, key: KEY, value: 'x', expectedVersion: 7 })
    ).rejects.toMatchObject({
      code: 'vta/memory/put:versionConflict',
      details: { reason: 'versionMismatch', currentVersion: 9 },
    })
  })

  it('refuses an answer without a version (control: one with a version is answered)', async () => {
    await expect(
      client(() => ({ contextId: MEMORY, key: KEY })).vta.memoryPut({ contextId: MEMORY, key: KEY, value: 'x' })
    ).rejects.toThrow(/without a version/)
    await expect(client(() => putAnswer).vta.memoryPut({ contextId: MEMORY, key: KEY, value: 'x' })).resolves.toEqual({
      version: 7,
    })
  })
})

describe('memoryGet', () => {
  it('sends vta/memory/get/0.2 for the one key, with no purpose, and answers its value and version', async () => {
    const { vta, sent } = client(() => getAnswer({ version: 7, value: 'the text', deleted: false }))
    await expect(vta.memoryGet({ contextId: MEMORY, key: KEY })).resolves.toEqual({ value: 'the text', version: 7 })
    expect(sent).toEqual([
      { type: 'https://trusttasks.org/spec/vta/memory/get/0.2', payload: { contextId: MEMORY, keys: [KEY] } },
    ])
  })

  it('answers undefined for a missing key and for a tombstone (control: a live item is answered)', async () => {
    const missing = client(() => ({ items: [], missing: [KEY] }))
    await expect(missing.vta.memoryGet({ contextId: MEMORY, key: KEY })).resolves.toBeUndefined()
    const tombstone = client(() => getAnswer({ version: 8, deleted: true, deletedAt: '2026-11-29T20:01:00Z' }))
    await expect(tombstone.vta.memoryGet({ contextId: MEMORY, key: KEY })).resolves.toBeUndefined()
    const live = client(() => getAnswer({ version: 8, value: '', deleted: false }))
    await expect(live.vta.memoryGet({ contextId: MEMORY, key: KEY })).resolves.toEqual({ value: '', version: 8 })
  })

  it('throws when the key was deferred, rather than answering it absent', async () => {
    // An absent answer would let a caller write over an item it never read.
    const { vta } = client(() => ({ items: [], missing: [], deferred: [KEY] }))
    await expect(vta.memoryGet({ contextId: MEMORY, key: KEY })).rejects.toThrow(/deferred/)
  })

  it('refuses an answer that is not a get answer', async () => {
    await expect(client(() => ({ items: [] })).vta.memoryGet({ contextId: MEMORY, key: KEY })).rejects.toThrow(
      /without items and missing/
    )
  })
})

describe('memoryDelete', () => {
  it('sends vta/memory/delete/0.3 for the key and answers whether an item was there', async () => {
    const { vta, sent } = client(() => ({ contextId: MEMORY, key: KEY, existed: true, version: 9 }))
    await expect(vta.memoryDelete({ contextId: MEMORY, key: KEY })).resolves.toEqual({ existed: true })
    expect(sent).toEqual([
      { type: 'https://trusttasks.org/spec/vta/memory/delete/0.3', payload: { contextId: MEMORY, key: KEY } },
    ])
    // control: a key with nothing under it.
    const none = client(() => ({ contextId: MEMORY, key: KEY, existed: false }))
    await expect(none.vta.memoryDelete({ contextId: MEMORY, key: KEY })).resolves.toEqual({ existed: false })
  })
})

describe('presentCredential', () => {
  const ajv = new Ajv({ strict: false, allErrors: true, logger: false })

  it("sends vault/credentials/present/0.1 with the request, which the registry's schema accepts", async () => {
    const { vta, sent } = client(() => PRESENTED)
    await expect(vta.presentCredential(presentRequest)).resolves.toEqual(PRESENTED)
    expect(sent).toEqual([
      { type: 'https://trusttasks.org/spec/vault/credentials/present/0.1', payload: presentRequest },
    ])
    expect(ajv.compile(PRESENT_0_1 as object)(sent[0].payload)).toBe(true)
    // The fake's answer is one the registry's response schema accepts.
    expect(ajv.compile(PRESENT_0_1_RESPONSE as object)(PRESENTED)).toBe(true)
    // control: the schema refuses a request with no claims, so it is not accepting anything.
    expect(ajv.compile(PRESENT_0_1 as object)({ ...presentRequest, claims: [] })).toBe(false)
  })

  it("answers an SD-JWT-VC's compact presentation as the string it is", async () => {
    const compact = 'eyJhbGciOiJFZERTQSJ9.e30.sig~WyJzYWx0IiwiZ2l2ZW5OYW1lIiwiU2FtIl0~eyJhbGciOiJFZERTQSJ9.e30.kb'
    const { vta } = client(() => ({ presentation: compact, disclosed: ['givenName'] }))
    await expect(vta.presentCredential({ ...presentRequest, claims: ['givenName'] })).resolves.toEqual({
      presentation: compact,
      disclosed: ['givenName'],
    })
  })

  it('refuses an answer without a presentation or its disclosed names (control: a whole answer is answered)', async () => {
    for (const answer of [{ disclosed: ['givenName'] }, { presentation: {}, disclosed: [] }, { presentation: 'x' }])
      await expect(client(() => answer).vta.presentCredential(presentRequest)).rejects.toThrow(/without a presentation/)
    await expect(client(() => PRESENTED).vta.presentCredential(presentRequest)).resolves.toEqual(PRESENTED)
  })

  it('keeps wouldOverDisclose with details.undisclosed (control: claimNotHeld keeps details.claims)', async () => {
    // K23-0: naming one claim on a Data Integrity credential.
    const over = client(() => {
      throw refusal(VTA_TASK.credentialsPresent01, 'vault/credentials/present:wouldOverDisclose', {
        undisclosed: ['memberOf'],
      })
    })
    await expect(over.vta.presentCredential({ ...presentRequest, claims: ['givenName'] })).rejects.toMatchObject({
      name: 'VtiRefusal',
      code: 'vault/credentials/present:wouldOverDisclose',
      details: { undisclosed: ['memberOf'] },
    })
    const notHeld = client(() => {
      throw refusal(VTA_TASK.credentialsPresent01, 'vault/credentials/present:claimNotHeld', { claims: ['birthDate'] })
    })
    await expect(
      notHeld.vta.presentCredential({ ...presentRequest, claims: ['givenName', 'memberOf', 'birthDate'] })
    ).rejects.toMatchObject({
      code: 'vault/credentials/present:claimNotHeld',
      details: { claims: ['birthDate'] },
    })
  })

  it("keeps VTI-45's malformedRequest as the VTA said it, for a persona subject", async () => {
    // K23-0's (t): the vault's consent proof check reads the subject as a did:key only.
    const { vta } = client(() => {
      throw refusal(VTA_TASK.credentialsPresent01, 'malformedRequest')
    })
    const error = await vta.presentCredential(presentRequest).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(VtiRefusal)
    expect((error as VtiRefusal).code).toBe('malformedRequest')
  })
})

describe('a VTA that answers only unsupportedVersion', () => {
  // Each call with another version the VTA names as served (an older one, or for present a newer one): the one a
  // version ladder would have asked next.
  const calls: [string, string, (vta: VtaClient) => Promise<unknown>, unknown][] = [
    [
      'memoryPut',
      `${SPEC}vta/memory/put/0.2`,
      (vta) => vta.memoryPut({ contextId: MEMORY, key: KEY, value: 'x' }),
      putAnswer,
    ],
    [
      'memoryGet',
      `${SPEC}vta/memory/get/0.1`,
      (vta) => vta.memoryGet({ contextId: MEMORY, key: KEY }),
      getAnswer({ version: 7, value: 'x', deleted: false }),
    ],
    [
      'memoryDelete',
      `${SPEC}vta/memory/delete/0.2`,
      (vta) => vta.memoryDelete({ contextId: MEMORY, key: KEY }),
      { contextId: MEMORY, key: KEY, existed: true },
    ],
    [
      'presentCredential',
      `${SPEC}vault/credentials/present/0.2`,
      (vta) => vta.presentCredential(presentRequest),
      PRESENTED,
    ],
  ]

  it.each(calls)('%s is refused, and never asked again in another version', async (_name, older, call) => {
    const { vta, sent } = client((type) => {
      throw new VtiRefusal('unsupportedVersion', `not served: ${type}`, { servedVersions: [older] })
    })
    await expect(call(vta)).rejects.toMatchObject({ code: 'unsupportedVersion', details: { servedVersions: [older] } })
    expect(sent).toHaveLength(1)
    expect(sent.map((s) => s.type)).not.toContain(older)
  })

  it.each(calls)('control: %s at its pinned version is answered, in one ask', async (_name, _older, call, answer) => {
    const { vta, sent } = client(() => answer)
    await expect(call(vta)).resolves.toBeDefined()
    expect(sent).toHaveLength(1)
  })
})

describe('a call held for consent', () => {
  // The fake VTA holds the first ask and lets a re-submit through, as it does once a grant exists: a call that waited
  // would be answered, so only one that is refused at once leaves the hold to its caller.
  const memoryCalls: [string, (vta: VtaClient) => Promise<unknown>, unknown][] = [
    ['memoryPut', (vta) => vta.memoryPut({ contextId: MEMORY, key: KEY, value: 'x' }), putAnswer],
    [
      'memoryGet',
      (vta) => vta.memoryGet({ contextId: MEMORY, key: KEY }),
      getAnswer({ version: 7, value: 'x', deleted: false }),
    ],
    [
      'memoryDelete',
      (vta) => vta.memoryDelete({ contextId: MEMORY, key: KEY }),
      { contextId: MEMORY, key: KEY, existed: true },
    ],
  ]

  it.each(memoryCalls)(
    '%s is refused at once, as held, and never waited on or relayed',
    async (_name, call, answer) => {
      // Even with a wait configured: the phone's own housekeeping of the agent's memory never waits on an approval.
      let asked = 0
      const { vta, sent, relay } = client(
        () => {
          if (asked++ === 0) throw held()
          return answer
        },
        { consentWaitMs: 60_000 }
      )
      const error = await call(vta).catch((e: unknown) => e)
      expect(consentPendingOf(error)).toBeDefined()
      expect(sent).toHaveLength(1)
      expect(relay).not.toHaveBeenCalled()
    }
  )

  it("control: a present a trusted approver's rule holds is relayed and waited on, and answered once approved", async () => {
    let asked = 0
    const { vta, sent, relay } = client(
      () => {
        if (asked++ === 0) throw held()
        return PRESENTED
      },
      { consentWaitMs: 60_000 }
    )
    await expect(vta.presentCredential(presentRequest)).resolves.toEqual(PRESENTED)
    expect(relay).toHaveBeenCalledTimes(1)
    // The same request re-submitted, which consumes the grant.
    expect(sent.map((s) => s.payload)).toEqual([presentRequest, presentRequest])
  })

  it('a present still held when the wait ends is the hold, for the give flow to keep its intent', async () => {
    const { vta } = client(() => {
      throw held()
    })
    // consentWaitMs 0: no wait at all, so the first hold is what the caller gets.
    expect(consentPendingOf(await vta.presentCredential(presentRequest).catch((e: unknown) => e))).toBeDefined()
  })
})
