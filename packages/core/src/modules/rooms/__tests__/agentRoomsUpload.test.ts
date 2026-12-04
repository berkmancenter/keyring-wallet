/**
 * Posting a file through the service: where it is offered, what it refuses before anything is sent, and the order
 * of the legs for a post that goes (the file key, begin through act, the chunks and commit at the host's door, then
 * the sealed record naming the blob, put at 0.3).
 */
import { AgentRoomsService, type RoomsBackend, type RoomsCommunity } from '../real/agentRoomsService'
import { FILE_BYTES, SLOW_HOST_FILE_BYTES, UPLOAD_TASK } from '../real/files/upload'
import { MAX_SEGMENT_SIZE, blobRefOf } from '../real/files/stream'
import { ROOMS_TASK } from '../real/wire'
import { RoomsRefused, RoomsUnavailable } from '../types'

const COMMUNITY: RoomsCommunity = { did: 'did:webvh:community:a', name: 'Garden club', personaDid: 'did:key:persona-a' }
const HOST = COMMUNITY.did
const OPEN_ROOM = 'did:webvh:room:open1'
const SEALED_ROOM = 'did:webvh:room:attributed1'
const PRIVATE_ROOM = 'did:webvh:room:private1'
const BASE = 'https://community.example/v1'
const FILE_KEY = Buffer.alloc(32, 9).toString('base64url')
const CONTENT = Buffer.from('the minutes of the garden club, in full')

const SERVED = [
  ROOMS_TASK.keysList02,
  ROOMS_TASK.keysBrowse,
  ROOMS_TASK.keysRead,
  ROOMS_TASK.keysAct08,
  ROOMS_TASK.keysSeal02,
  UPLOAD_TASK.fileKey,
]

function setup(
  o: {
    served?: string[]
    version?: string
    uploads?: boolean
    putRefused?: string
    /** The `rooms/records/put` versions the host serves; any other is refused as unsupported. All, when absent. */
    putServed?: string[]
    beginRefused?: Error
    plain?: Uint8Array
  } = {}
) {
  const calls: string[] = []
  let manifest: unknown
  const agentTask = jest.fn(async (type: string, payload: Record<string, unknown>): Promise<unknown> => {
    switch (type) {
      case ROOMS_TASK.keysList02:
        return { rooms: [] }
      case ROOMS_TASK.keysBrowse:
        return { records: [] }
      case UPLOAD_TASK.fileKey:
        calls.push('file-key')
        return { key: FILE_KEY, epoch: 2 }
      case ROOMS_TASK.keysSeal02:
        calls.push('seal')
        return { sealed: { ciphertext: `sealed:${String(payload.plaintext)}`, nonce: 'nonce', epoch: 2 } }
      case ROOMS_TASK.keysAct06:
      case ROOMS_TASK.keysAct08:
      case ROOMS_TASK.keysAct11: {
        const document = payload.document as Record<string, unknown>
        calls.push(`act ${String(document.type).replace('https://trusttasks.org/spec/', '')}`)
        return { principal: COMMUNITY.personaDid, document: { ...document, proof: { type: 'DataIntegrityProof' } } }
      }
      default:
        throw new Error(`unexpected agent task ${type}`)
    }
  })
  const communityTask = jest.fn(async () => ({
    items: [
      { roomId: OPEN_ROOM, host: HOST, visibility: 'open', actions: ['read', 'write'], state: 'admitted' },
      { roomId: SEALED_ROOM, host: HOST, visibility: 'attributed', actions: ['read', 'write'], state: 'admitted' },
      { roomId: PRIVATE_ROOM, host: HOST, visibility: 'private', actions: ['read', 'write'], state: 'admitted' },
    ],
  }))
  const sendCompleted = jest.fn(async (_did: string, _to: string, document: Record<string, unknown>) => {
    const payload = document.payload as Record<string, unknown>
    if (document.type === UPLOAD_TASK.begin) {
      if (o.beginRefused) throw o.beginRefused
      manifest = payload.manifest
      return { uploadId: 'up-1', mode: 'proxied', missing: [0], expiresAt: '2030-01-01T00:00:00Z' }
    }
    if (o.putRefused) throw Object.assign(new Error('refused'), { name: 'VtiRefusal', code: o.putRefused })
    if (o.putServed && !o.putServed.includes(String(document.type)))
      throw Object.assign(new Error('refused'), { name: 'VtiRefusal', code: 'unsupportedVersion' })
    return { key: payload.key, version: 1, epoch: 2 }
  })
  const postToDoor = jest.fn(async (base: string, document: Record<string, unknown>) => {
    calls.push(`door ${String(document.type).replace('https://trusttasks.org/spec/', '')}`)
    expect(base).toBe(BASE)
    const payload = document.payload as Record<string, unknown>
    if (document.type === UPLOAD_TASK.chunk)
      return { status: 200, body: { uploadId: 'up-1', index: payload.index, stored: true } }
    return { status: 200, body: { blobRef: blobRefOf(manifest as never), size: 1 } }
  })
  let ids = 0
  const backend: RoomsBackend = {
    agentLinked: () => true,
    agentServedTypes: async () => o.served ?? SERVED,
    agentTask,
    communities: async () => [COMMUNITY],
    communityTask,
    sendCompleted,
    newId: () => `id-${++ids}`,
    leaveCommunity: jest.fn(async () => undefined),
    decodeBase64Url: (s) => Buffer.from(s, 'base64url').toString('utf8'),
    encodeBase64Url: (text) => Buffer.from(text, 'utf8').toString('base64url'),
    hiddenOffers: async () => [],
    hideOffer: jest.fn(async () => undefined),
    warn: jest.fn(),
    ...(o.uploads === false
      ? {}
      : {
          uploads: {
            readFile: async () => (o.plain = Uint8Array.from(CONTENT)),
            hostDoor: async () => ({ base: BASE, version: o.version ?? '0.12.0' }),
            postToDoor,
          },
        }),
  }
  const service = new AgentRoomsService(backend, undefined, { now: () => Date.UTC(2026, 9, 29) })
  return { service, agentTask, sendCompleted, postToDoor, calls }
}

const attachment = (size = CONTENT.length) => ({
  uri: 'file:///minutes.txt',
  name: 'minutes.txt',
  mimeType: 'text/plain',
  size,
})
const sealedBody = (agentTask: jest.Mock) => {
  const seal = agentTask.mock.calls.find((c) => c[0] === ROOMS_TASK.keysSeal02)![1] as { plaintext: string }
  return JSON.parse(Buffer.from(seal.plaintext, 'base64url').toString('utf8')) as Record<string, unknown>
}

describe('posting a file to a room', () => {
  it('is offered on an attributed room only', async () => {
    const { service } = setup()
    expect((await service.roomCapabilities(SEALED_ROOM)).uploadFile).toMatchObject({ status: 'available' })
    expect((await service.roomCapabilities(OPEN_ROOM)).uploadFile).toMatchObject({ reason: 'notOnThisTier' })
    expect((await service.roomCapabilities(PRIVATE_ROOM)).uploadFile).toMatchObject({ reason: 'tierNotYet' })
  })

  it('is not offered where the agent gives no file keys, or this phone has no upload leg', async () => {
    const old = setup({ served: SERVED.filter((t) => t !== UPLOAD_TASK.fileKey) })
    expect((await old.service.roomCapabilities(SEALED_ROOM)).uploadFile).toMatchObject({ reason: 'agentDoesNotServe' })
    const none = setup({ uploads: false })
    expect((await none.service.roomCapabilities(SEALED_ROOM)).uploadFile).toMatchObject({ reason: 'clientNotBuilt' })
  })

  it('is not offered where the agent cannot complete a record with a file, and nothing is sent', async () => {
    const old = setup({ served: SERVED.map((t) => (t === ROOMS_TASK.keysAct08 ? ROOMS_TASK.keysAct06 : t)) })
    expect((await old.service.roomCapabilities(SEALED_ROOM)).uploadFile).toMatchObject({
      status: 'unavailable',
      reason: 'agentDoesNotServe',
    })
    await expect(
      old.service.prepareWrite(SEALED_ROOM, { title: '', body: '', attachment: attachment() })
    ).rejects.toBeInstanceOf(RoomsUnavailable)
    expect(old.calls).toEqual([])
  })

  it('uploads the file, then writes a sealed record naming it at put 0.3', async () => {
    const { service, agentTask, sendCompleted, calls } = setup()
    const preview = await service.prepareWrite(SEALED_ROOM, { title: '', body: '', attachment: attachment() })
    const progress: number[] = []
    const written = await service.confirmWrite(preview.token, { onProgress: (p) => progress.push(p.sent) })

    expect(calls).toEqual([
      'file-key',
      'act rooms/blobs/upload/begin/0.2',
      'door rooms/blobs/upload/chunk/0.2',
      'door rooms/blobs/upload/commit/0.2',
      'seal',
      'act rooms/records/put/0.3',
    ])
    const body = sealedBody(agentTask)
    expect(body).toMatchObject({ roomId: SEALED_ROOM, author: COMMUNITY.personaDid, version: 1 })
    expect(body).not.toHaveProperty('body')
    expect(body.file).toMatchObject({ name: 'minutes.txt', mediaType: 'text/plain', size: CONTENT.length, epoch: 2 })

    const put = sendCompleted.mock.calls.find((c) => c[2].type === ROOMS_TASK.recordsPut03)![2]
    const blobRef = (body.file as { blobRef: string }).blobRef
    expect((put.payload as Record<string, unknown>).blobs).toEqual([blobRef])
    // The backend's random id, with no descriptive prefix (it was "note/…" before 277.8).
    expect(written).toEqual({ key: expect.stringMatching(/^id-\d+$/), version: 1 })
    expect(progress.length).toBeGreaterThan(0)
  })

  it('from act 0.11, a file record goes at put 0.5 first, then 0.3 for a host without it, and never at 0.1', async () => {
    const served = SERVED.map((t) => (t === ROOMS_TASK.keysAct08 ? ROOMS_TASK.keysAct11 : t))
    const { service, calls, sendCompleted } = setup({
      served,
      putServed: [ROOMS_TASK.recordsPut03, ROOMS_TASK.recordsPut],
    })
    const preview = await service.prepareWrite(SEALED_ROOM, { title: '', body: '', attachment: attachment() })
    await expect(service.confirmWrite(preview.token)).resolves.toMatchObject({ version: 1 })
    expect(calls.filter((c) => c.startsWith('act rooms/records/put'))).toEqual([
      'act rooms/records/put/0.5',
      'act rooms/records/put/0.3',
    ])
    const put = sendCompleted.mock.calls.find((c) => c[2].type === ROOMS_TASK.recordsPut03)![2]
    expect((put.payload as Record<string, unknown>).blobs).toHaveLength(1)

    const only01 = setup({ served, putServed: [ROOMS_TASK.recordsPut] })
    const preview01 = await only01.service.prepareWrite(SEALED_ROOM, { title: '', body: '', attachment: attachment() })
    await expect(only01.service.confirmWrite(preview01.token)).rejects.toThrow()
    expect(only01.calls.filter((c) => c.startsWith('act rooms/records/put'))).toEqual([
      'act rooms/records/put/0.5',
      'act rooms/records/put/0.3',
    ])
  })

  it('does not keep the file in the clear in memory once it is sealed and sent', async () => {
    const held: { plain?: Uint8Array } = {}
    const { service } = setup(held)
    const preview = await service.prepareWrite(SEALED_ROOM, { title: '', body: '', attachment: attachment() })
    await service.confirmWrite(preview.token)
    expect(held.plain?.length).toBe(CONTENT.length)
    expect(held.plain?.every((byte) => byte === 0)).toBe(true)
  })

  it('a host refusing put 0.3 is that refusal: 0.1 has no blobs, so the post is never stored without its file', async () => {
    const { service, sendCompleted } = setup({ putRefused: 'unsupportedVersion' })
    const preview = await service.prepareWrite(SEALED_ROOM, { title: '', body: '', attachment: attachment() })
    await expect(service.confirmWrite(preview.token)).rejects.toBeTruthy()
    expect(sendCompleted.mock.calls.map((c) => c[2].type)).not.toContain(ROOMS_TASK.recordsPut)
  })

  it('a host refusing the upload is that refusal by its code, carrying the refusal for a log to read', async () => {
    const refusal = Object.assign(new Error('slow down'), {
      name: 'VtiRefusal',
      code: 'taskFailed',
      details: { code: 'rooms/files/upload/begin:rateLimited' },
    })
    const { service } = setup({ beginRefused: refusal })
    const preview = await service.prepareWrite(SEALED_ROOM, { title: '', body: '', attachment: attachment() })
    const err = await service.confirmWrite(preview.token).catch((e: unknown) => e)
    expect(err).toMatchObject({ name: 'RoomsRefused', operation: 'write', code: 'rateLimited', retryable: true })
    expect((err as { refusal?: unknown }).refusal).toBe(refusal)
  })

  it('seals in the large segment for a host from VTC 0.15, and the small one before it', async () => {
    const sealedFor = async (version: string) => {
      const { service, agentTask } = setup({ version })
      const preview = await service.prepareWrite(SEALED_ROOM, { title: '', body: '', attachment: attachment() })
      await service.confirmWrite(preview.token)
      return (sealedBody(agentTask).file as { segmentSize: number }).segmentSize
    }
    expect(await sealedFor('0.17.0')).toBe(MAX_SEGMENT_SIZE)
    expect(await sealedFor('0.12.0')).toBeLessThan(MAX_SEGMENT_SIZE)
  })

  it('refuses a file over the limit on a current host too, before anything is sent', async () => {
    const { service, calls } = setup({ version: '0.17.0' })
    const err = await service
      .prepareWrite(SEALED_ROOM, { title: '', body: '', attachment: attachment(FILE_BYTES + 1) })
      .catch((e) => e)
    expect(err).toMatchObject({ code: 'fileTooLarge' })
    expect(calls).toEqual([])
  })

  it('refuses a file larger than a host before VTC 0.15 takes, before anything is sent', async () => {
    const { service, calls } = setup({ version: '0.12.0' })
    const err = await service
      .prepareWrite(SEALED_ROOM, { title: '', body: '', attachment: attachment(SLOW_HOST_FILE_BYTES + 1) })
      .catch((e) => e)
    expect(err).toBeInstanceOf(RoomsRefused)
    expect(err).toMatchObject({ code: 'fileTooLarge' })
    expect(calls).toEqual([])
  })

  it('takes the larger file where the host is VTC 0.15 or later', async () => {
    const { service } = setup({ version: '0.15.0' })
    await expect(
      service.prepareWrite(SEALED_ROOM, { title: '', body: '', attachment: attachment(SLOW_HOST_FILE_BYTES + 1) })
    ).resolves.toMatchObject({ tier: 'attributed' })
  })

  it('refuses a file for an open room before anything is sent', async () => {
    const { service, calls } = setup()
    const err = await service
      .prepareWrite(OPEN_ROOM, { title: '', body: 'see attached', attachment: attachment() })
      .catch((e) => e)
    expect(err).toBeInstanceOf(RoomsUnavailable)
    expect(calls).toEqual([])
  })
})
