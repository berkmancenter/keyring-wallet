/**
 * The VtaClient calls trigger-link sign-in makes on the member's VTA:
 * `vault/sign-trust-task` (0.2 first, not held for consent), `vault/list`,
 * `vault/upsert` (0.3 first: every VTA in use serves it), each spelled for the
 * version it is sent in, and sealing a vault secret to the VTA as a
 * `didcomm-authcrypt` JWE from the manager identity.
 */
import Ajv from 'ajv/dist/2020'
import { PAYLOAD_SCHEMA as UPSERT_0_3 } from '@openvtc/trust-tasks/vault/upsert/0.3/payload'
import { PAYLOAD_SCHEMA as UPSERT_0_4 } from '@openvtc/trust-tasks/vault/upsert/0.4/payload'

import { VAULT_SECRET_MESSAGE_TYPE, VTA_TASK, VtaClient, vaultPayloadFor } from '../module/VtaClient'
import { AGENT_DEVICE_TASK } from '../module/vtaDevices'
import { vtaSignInPort } from '../module/oobSignInAgent'
import { authcryptTo } from '../module/VtiMediatorTransport'
import { VtiRefusal } from '../module/vtiAgent'

jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))
jest.mock('../module/VtiMediatorTransport', () => ({
  ...jest.requireActual('../module/VtiMediatorTransport'),
  authcryptTo: jest.fn(async () => ({ protected: 'eyJ…', recipients: [], iv: 'i', ciphertext: 'c', tag: 't' })),
}))

const VTA = 'did:webvh:agent'
const PHONE = 'did:peer:2.phone'

const logger = { info: jest.fn(), warn: jest.fn() }

function client() {
  const vta = new VtaClient({ config: { logger } } as never, VTA, {} as never, {})
  jest.spyOn(vta, 'managerDid', 'get').mockReturnValue(PHONE)
  return vta
}

describe("the sign-in's VTA calls", () => {
  it('signs a trust task at 0.2, steps down to 0.1, and never waits for consent', async () => {
    const vta = client()
    const signed = { id: 'urn:uuid:x', proof: { proofPurpose: 'authentication' } }
    const task = jest
      .spyOn(vta, 'task')
      .mockRejectedValueOnce(
        new VtiRefusal('unsupportedVersion', 'no', { servedVersions: [VTA_TASK.vaultSignTrustTask] })
      )
      .mockResolvedValueOnce({ signedEnvelope: signed })
    const ext = { 'org.openvtc.uv-consent': { decision: { id: 'd' } } }
    await expect(vta.signTrustTask({ entryId: 'vault_1', unsignedEnvelope: { id: 'urn:uuid:x' }, ext })).resolves.toBe(
      signed
    )
    expect(task.mock.calls.map((c) => c[0])).toEqual([VTA_TASK.vaultSignTrustTask02, VTA_TASK.vaultSignTrustTask])
    expect(task.mock.calls[1][1]).toEqual({ entryId: 'vault_1', unsignedEnvelope: { id: 'urn:uuid:x' }, ext })
    expect(task.mock.calls[1][5]).toEqual({ waitForConsent: false })
  })

  it('refuses an answer without a signed envelope', async () => {
    const vta = client()
    jest.spyOn(vta, 'task').mockResolvedValueOnce({})
    await expect(vta.signTrustTask({ entryId: 'vault_1', unsignedEnvelope: {} })).rejects.toThrow(/signedEnvelope/)
  })

  it('lists and upserts vault entries at 0.4, and logs the version each was answered in', async () => {
    logger.info.mockClear()
    const vta = client()
    const task = jest
      .spyOn(vta, 'task')
      .mockResolvedValueOnce({ entries: [{ id: 'vault_1' }] })
      .mockResolvedValueOnce({ entry: { id: 'vault_2' }, wasCreated: true })
    await expect(vta.vaultList({ targetDid: 'did:web:vtc' })).resolves.toEqual([{ id: 'vault_1' }])
    await expect(vta.vaultUpsert({ label: 'x' })).resolves.toEqual({ entry: { id: 'vault_2' }, created: true })
    expect(task.mock.calls.map((c) => c[0])).toEqual([VTA_TASK.vaultList04, VTA_TASK.vaultUpsert04])
    expect(logger.info).toHaveBeenCalledWith(expect.stringContaining(`vaultList answered in ${VTA_TASK.vaultList04}`))
    expect(logger.info).toHaveBeenCalledWith(
      expect.stringContaining(`vaultUpsert answered in ${VTA_TASK.vaultUpsert04}`)
    )
  })

  // The sign-in's entry, built in 0.1's spelling as ensureSignInVaultEntry builds it.
  const signInEntry = {
    contextId: 'personal',
    targets: [{ kind: 'did', did: 'did:web:vtc' }],
    label: 'Keyring sign-in',
    secretKind: 'did-self-issued',
    sealedSecret: { envelope: 'didcomm-authcrypt' as const, jwe: '{"ciphertext":"c"}' },
  }

  it("sends the sign-in's entry at 0.4 in its spelling, which 0.4's and 0.3's own schemas accept", async () => {
    const vta = client()
    const task = jest.spyOn(vta, 'task').mockResolvedValueOnce({ entry: { id: 'vault_3' }, wasCreated: true })
    await vta.vaultUpsert(signInEntry)
    const [type, sent] = task.mock.calls[0]
    expect(type).toBe(VTA_TASK.vaultUpsert04)
    const ajv = new Ajv({ strict: false, allErrors: true, logger: false })
    expect(ajv.compile(UPSERT_0_4 as object)(sent)).toBe(true)
    const valid = ajv.compile(UPSERT_0_3 as object)
    expect(valid(sent)).toBe(true)
    // The control: the same entry as built, in 0.1's spelling, is what 0.3 refuses.
    expect(valid(signInEntry)).toBe(false)
    expect(sent).toMatchObject({ secretKind: 'didSelfIssued', sealedSecret: { envelope: 'didcommAuthcrypt' } })
  })

  it('steps down 0.4 → 0.3 → 0.2 → 0.1 on version refusals, each in its own spelling', async () => {
    const vta = client()
    const task = jest
      .spyOn(vta, 'task')
      .mockRejectedValueOnce(new VtiRefusal('unsupportedVersion', 'no'))
      .mockRejectedValueOnce(new VtiRefusal('unsupportedVersion', 'no'))
      .mockRejectedValueOnce(new VtiRefusal('unsupportedVersion', 'no'))
      .mockResolvedValueOnce({ entry: { id: 'vault_4' } })
    await vta.vaultUpsert(signInEntry)
    expect(task.mock.calls.map((c) => c[0])).toEqual([
      VTA_TASK.vaultUpsert04,
      VTA_TASK.vaultUpsert03,
      VTA_TASK.vaultUpsert02,
      VTA_TASK.vaultUpsert,
    ])
    expect(task.mock.calls.map((c) => (c[1] as { secretKind: string }).secretKind)).toEqual([
      'didSelfIssued',
      'didSelfIssued',
      'didSelfIssued',
      'did-self-issued',
    ])
  })

  it('never retries in another version when the refusal is about the request itself', async () => {
    const vta = client()
    const task = jest.spyOn(vta, 'task').mockRejectedValueOnce(new VtiRefusal('forbidden', 'not yours'))
    await expect(vta.vaultUpsert(signInEntry)).rejects.toThrow(/not yours/)
    expect(task).toHaveBeenCalledTimes(1)
  })

  it('seals a vault secret to the VTA from the manager identity, as a didcomm-authcrypt JWE', async () => {
    const vta = client()
    const identity = { did: PHONE, kid: `${PHONE}#key-2`, senderKey: {} }
    Object.assign(vta as unknown as Record<string, unknown>, { identity, session: { isOpen: true } })
    const secret = { kind: 'did-self-issued', did: 'did:webvh:persona', signingKeyId: 'did:webvh:persona#key-0' }
    const sealed = await vta.sealVaultSecret(secret)
    expect(authcryptTo).toHaveBeenCalledWith(
      expect.anything(),
      identity,
      VTA,
      expect.objectContaining({ type: VAULT_SECRET_MESSAGE_TYPE, from: PHONE, to: [VTA], body: secret })
    )
    expect(sealed.envelope).toBe('didcomm-authcrypt')
    expect(JSON.parse(sealed.jwe)).toMatchObject({ ciphertext: 'c' })
    expect(sealed.jwe).not.toContain('signingKeyId')
  })

  it('does not seal without a session', async () => {
    await expect(client().sealVaultSecret({ kind: 'did-self-issued' })).rejects.toThrow(/not connected/)
  })
})

describe('vaultPayloadFor', () => {
  const entry = {
    secretKind: 'did-self-issued',
    targets: [
      { kind: 'web-origin', origin: 'https://x' },
      { kind: 'did', did: 'did:web:v' },
    ],
    sealedSecret: { envelope: 'didcomm-authcrypt', jwe: 'j' },
    label: 'keep-me-as-is',
  }

  it("leaves 0.1's spelling at 0.1, and changes nothing that has no camel form", () => {
    expect(vaultPayloadFor(VTA_TASK.vaultUpsert, entry)).toEqual(entry)
    expect(vaultPayloadFor(VTA_TASK.vaultUpsert03, { secretKind: 'custom' })).toEqual({ secretKind: 'custom' })
  })

  it('spells 0.2 and 0.3 in camel case, without touching other fields or the input', () => {
    for (const uri of [VTA_TASK.vaultUpsert02, VTA_TASK.vaultUpsert03, VTA_TASK.vaultList03]) {
      expect(vaultPayloadFor(uri, entry)).toEqual({
        secretKind: 'didSelfIssued',
        targets: [
          { kind: 'webOrigin', origin: 'https://x' },
          { kind: 'did', did: 'did:web:v' },
        ],
        sealedSecret: { envelope: 'didcommAuthcrypt', jwe: 'j' },
        label: 'keep-me-as-is',
      })
    }
    expect(entry.secretKind).toBe('did-self-issued')
  })
})

describe("the sign-in's port onto VtaClient", () => {
  const ext = { 'org.openvtc.uv-key': { kind: 'hardwareKey', did: 'did:key:z6MkUv' } }

  it('beats with the extension, and registers the phone with it', async () => {
    const vta = client()
    const task = jest.spyOn(vta, 'task').mockResolvedValue({})
    const port = vtaSignInPort(vta, { platform: 'ios', now: () => new Date(2026, 9, 11) })
    expect(port.did).toBe(VTA)
    await port.heartbeat(ext)
    await expect(port.register(ext)).resolves.toBe('registered')
    expect(task.mock.calls[0].slice(0, 2)).toEqual([AGENT_DEVICE_TASK.heartbeat03, { ext }])
    expect(task.mock.calls[1].slice(0, 2)).toEqual([
      AGENT_DEVICE_TASK.register,
      {
        consumerKind: { kind: 'companion', formFactor: 'mobile' },
        displayName: 'iPhone · added 11 Oct',
        platform: 'ios',
        ext,
      },
    ])
  })

  // IN-390 (276.9): a website sign-in beats before every grant, and it beat only at device/heartbeat/0.2. From
  // vta-service 0.67 (#2309) the agent serves heartbeat only at 0.3, refused 0.2 as unsupportedVersion, and the
  // sign-in ended "Your agent needs an update" before any grant was asked, with the agent the current side.
  const beatsAt = (served: string) => (type: string) =>
    type === served || !type.includes('/device/heartbeat/')
      ? Promise.resolve({})
      : Promise.reject(new VtiRefusal('unsupportedVersion', `device/heartbeat: ${type} is not served`))

  it('beats an agent that serves only heartbeat 0.3 (vta-service 0.67) at 0.3, so the sign-in goes on', async () => {
    const vta = client()
    jest.spyOn(vta, 'managerDid', 'get').mockReturnValue('did:peer:2.phone-on-067')
    const task = jest.spyOn(vta, 'task').mockImplementation(beatsAt(AGENT_DEVICE_TASK.heartbeat03) as never)
    await expect(vtaSignInPort(vta, { platform: 'ios' }).heartbeat(ext)).resolves.toBeUndefined()
    expect(task.mock.calls.map(([type]) => type)).toEqual([AGENT_DEVICE_TASK.heartbeat03])
    expect(task.mock.calls[0][1]).toEqual({ ext })
  })

  it('beats an agent from before 0.3 (vta-service 0.66) at 0.2, once 0.3 is refused', async () => {
    const vta = client()
    jest.spyOn(vta, 'managerDid', 'get').mockReturnValue('did:peer:2.phone-on-066')
    const task = jest.spyOn(vta, 'task').mockImplementation(beatsAt(AGENT_DEVICE_TASK.heartbeat) as never)
    await expect(vtaSignInPort(vta, { platform: 'ios' }).heartbeat(ext)).resolves.toBeUndefined()
    expect(task.mock.calls.map(([type]) => type)).toEqual([AGENT_DEVICE_TASK.heartbeat03, AGENT_DEVICE_TASK.heartbeat])
    expect(task.mock.calls[1][1]).toEqual({ ext })
  })

  it('remembers what the agent serves: a pre-0.3 agent pays the refused 0.3 beat once, not before every grant', async () => {
    const vta = client()
    jest.spyOn(vta, 'managerDid', 'get').mockReturnValue('did:peer:2.phone-on-066-twice')
    const task = jest.spyOn(vta, 'task').mockImplementation(beatsAt(AGENT_DEVICE_TASK.heartbeat) as never)
    const port = vtaSignInPort(vta, { platform: 'ios' })
    await port.heartbeat(ext)
    await port.heartbeat(ext)
    expect(task.mock.calls.map(([type]) => type)).toEqual([
      AGENT_DEVICE_TASK.heartbeat03,
      AGENT_DEVICE_TASK.heartbeat,
      AGENT_DEVICE_TASK.heartbeat,
    ])
  })

  it('steps down only for a version the agent does not serve: any other refusal at 0.3 is the answer', async () => {
    const vta = client()
    jest.spyOn(vta, 'managerDid', 'get').mockReturnValue('did:peer:2.phone-other-refusal')
    const refused = new VtiRefusal('permissionDenied', 'device/heartbeat: forbidden')
    const task = jest.spyOn(vta, 'task').mockRejectedValue(refused)
    await expect(vtaSignInPort(vta, { platform: 'ios' }).heartbeat(ext)).rejects.toBe(refused)
    // Not retried at 0.2, which a 0.67 agent refuses as unsupportedVersion: that would read as "needs an update".
    expect(task.mock.calls.map(([type]) => type)).toEqual([AGENT_DEVICE_TASK.heartbeat03])
  })

  it('says alreadyRegistered when the agent does', async () => {
    const vta = client()
    jest
      .spyOn(vta, 'task')
      .mockRejectedValue(new VtiRefusal('conflict', 'device/register:alreadyRegistered — did:peer:2.phone'))
    await expect(vtaSignInPort(vta, { platform: 'ios' }).register(ext)).resolves.toBe('alreadyRegistered')
  })
})

// Agent connect's credentials (plan §7.23, the brief's K23-a). The fake answers as the lab measured on vta 0.87.2,
// `bf35b6787` (the brief's K23-0 results): a `did:key` subject the VTA holds presents, disclosing `givenName` and
// `memberOf`; a persona subject is refused `malformedRequest` at the consent proof check (VTI-45); naming one claim of a
// Data Integrity credential is `wouldOverDisclose { undisclosed: ['memberOf'] }`.
describe("agent connect's credential calls", () => {
  const AGENT = 'did:key:z6MkAgent'
  const vaultCredentials: Record<string, { subject: string; claims: string[] }> = {
    'urn:uuid:held': { subject: 'did:key:z6MkHeldByTheVta', claims: ['givenName', 'memberOf'] },
    'urn:uuid:persona-card': { subject: 'did:webvh:persona.example', claims: ['givenName', 'memberOf'] },
  }
  const PRESENT = 'vault/credentials/present'

  /** `vault/credentials/present/0.1` as the lab measured it. */
  function labPresent(payload: Record<string, unknown>) {
    const credential = vaultCredentials[payload.id as string]
    if (!credential) throw new VtiRefusal(`${PRESENT}:notFound`, 'no such credential')
    if (!credential.subject.startsWith('did:key:'))
      throw new VtiRefusal(`${PRESENT}:malformedRequest`, 'consent dataSubject not a did:key')
    const named = payload.claims as string[]
    const notHeld = named.filter((c) => !credential.claims.includes(c))
    if (notHeld.length) throw new VtiRefusal(`${PRESENT}:claimNotHeld`, 'claims not held', { claims: notHeld })
    const undisclosed = credential.claims.filter((c) => !named.includes(c))
    if (undisclosed.length) throw new VtiRefusal(`${PRESENT}:wouldOverDisclose`, 'would disclose more', { undisclosed })
    return {
      presentation: { type: ['VerifiablePresentation'], proof: { domain: payload.audience, nonce: payload.nonce } },
      disclosed: [...credential.claims],
    }
  }

  /** A VTA serving only the tasks in `answers`; any other is refused `unsupportedVersion`. */
  function fakeVta(answers: Record<string, (payload: Record<string, unknown>) => unknown>) {
    const vta = client()
    const task = jest.spyOn(vta, 'task').mockImplementation((async (type: string, payload: Record<string, unknown>) => {
      const answer = answers[type]
      if (!answer) throw new VtiRefusal('unsupportedVersion', `${type} is not served`)
      return answer(payload)
    }) as never)
    return { vta, task }
  }

  const present = { id: 'urn:uuid:held', audience: AGENT, nonce: 'bm9uY2U', purpose: 'For booking travel' }
  const both = ['givenName', 'memberOf']

  it('sends each call at its pinned URI with its exact payload, never waiting for consent', async () => {
    const { vta, task } = fakeVta({
      [VTA_TASK.memoryPut03]: () => ({ contextId: 'keyring-memory-a', key: 'credential/x', version: 4 }),
      [VTA_TASK.memoryGet02]: () => ({ items: [{ key: 'credential/x', value: 'text', version: 4, deleted: false }] }),
      [VTA_TASK.memoryDelete03]: () => ({ key: 'credential/x' }),
      [VTA_TASK.credentialsPresent01]: labPresent,
    })
    const item = { contextId: 'keyring-memory-a', key: 'credential/x' }
    await expect(vta.memoryPut({ ...item, value: 'text' })).resolves.toEqual({ version: 4 })
    await vta.memoryPut({ ...item, value: 'text 2', expectedVersion: 4 })
    await expect(vta.memoryGet(item)).resolves.toEqual({ value: 'text', version: 4 })
    await vta.memoryDelete(item)
    await expect(vta.presentCredential({ ...present, claims: both })).resolves.toEqual({
      presentation: { type: ['VerifiablePresentation'], proof: { domain: AGENT, nonce: 'bm9uY2U' } },
      disclosed: both,
    })
    // the pinned URI: each written out here, not read from VTA_TASK, so a changed constant is caught
    expect(task.mock.calls.map((c) => [c[0], c[1]])).toEqual([
      ['https://trusttasks.org/spec/vta/memory/put/0.3', { ...item, value: 'text' }],
      ['https://trusttasks.org/spec/vta/memory/put/0.3', { ...item, value: 'text 2', expectedVersion: 4 }],
      ['https://trusttasks.org/spec/vta/memory/get/0.2', { contextId: 'keyring-memory-a', keys: ['credential/x'] }],
      ['https://trusttasks.org/spec/vta/memory/delete/0.3', item],
      [
        'https://trusttasks.org/spec/vault/credentials/present/0.1',
        { id: 'urn:uuid:held', audience: AGENT, nonce: 'bm9uY2U', claims: both, purpose: 'For booking travel' },
      ],
    ])
    // No call waits for a consent hold: each is refused at once, as held.
    expect(task.mock.calls.map((c) => (c[5] as { waitForConsent?: boolean } | undefined)?.waitForConsent)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ])
  })

  it('takes a VTA that answers only unsupportedVersion as a refusal, never a step down to an older version', async () => {
    const { vta, task } = fakeVta({})
    const unsupported = { code: 'unsupportedVersion' }
    await expect(vta.memoryPut({ contextId: 'c', key: 'k', value: 'v' })).rejects.toMatchObject(unsupported)
    await expect(vta.memoryGet({ contextId: 'c', key: 'k' })).rejects.toMatchObject(unsupported)
    await expect(vta.memoryDelete({ contextId: 'c', key: 'k' })).rejects.toMatchObject(unsupported)
    await expect(vta.presentCredential({ ...present, claims: both })).rejects.toMatchObject(unsupported)
    // One call each, at the pinned version: nothing was asked again at an older one.
    expect(task.mock.calls.map((c) => c[0])).toEqual([
      VTA_TASK.memoryPut03,
      VTA_TASK.memoryGet02,
      VTA_TASK.memoryDelete03,
      VTA_TASK.credentialsPresent01,
    ])
  })

  it('control: a VTA serving the pinned versions answers them', async () => {
    const { vta } = fakeVta({
      [VTA_TASK.memoryPut03]: () => ({ version: 1 }),
      [VTA_TASK.memoryGet02]: () => ({ items: [{ key: 'k', value: 'v', version: 1 }], missing: [] }),
      [VTA_TASK.memoryDelete03]: () => ({ key: 'k' }),
      [VTA_TASK.credentialsPresent01]: labPresent,
    })
    await expect(vta.memoryPut({ contextId: 'c', key: 'k', value: 'v' })).resolves.toEqual({ version: 1 })
    await expect(vta.memoryGet({ contextId: 'c', key: 'k' })).resolves.toEqual({ value: 'v', version: 1 })
    await expect(vta.memoryDelete({ contextId: 'c', key: 'k' })).resolves.toBeUndefined()
    await expect(vta.presentCredential({ ...present, claims: both })).resolves.toMatchObject({ disclosed: both })
  })

  it('keeps wouldOverDisclose with its code and details.undisclosed, as the lab measured naming one claim', async () => {
    const { vta } = fakeVta({ [VTA_TASK.credentialsPresent01]: labPresent })
    const refused = vta.presentCredential({ ...present, claims: ['givenName'] })
    await expect(refused).rejects.toBeInstanceOf(VtiRefusal)
    await expect(refused).rejects.toMatchObject({
      code: `${PRESENT}:wouldOverDisclose`,
      details: { undisclosed: ['memberOf'] },
    })
  })

  it('control: claimNotHeld keeps its own code and details.claims', async () => {
    const { vta } = fakeVta({ [VTA_TASK.credentialsPresent01]: labPresent })
    await expect(vta.presentCredential({ ...present, claims: [...both, 'age'] })).rejects.toMatchObject({
      code: `${PRESENT}:claimNotHeld`,
      details: { claims: ['age'] },
    })
  })

  it('keeps a persona subject refused as the lab measured it: malformedRequest (VTI-45)', async () => {
    const { vta } = fakeVta({ [VTA_TASK.credentialsPresent01]: labPresent })
    await expect(
      vta.presentCredential({ ...present, id: 'urn:uuid:persona-card', claims: both })
    ).rejects.toMatchObject({ code: `${PRESENT}:malformedRequest`, message: 'consent dataSubject not a did:key' })
  })

  it('control: a notFound from present stays notFound, never read as claimNotHeld', async () => {
    const { vta } = fakeVta({ [VTA_TASK.credentialsPresent01]: labPresent })
    const refused = vta.presentCredential({ ...present, id: 'urn:uuid:not-in-the-vault', claims: ['givenName'] })
    await expect(refused).rejects.toMatchObject({ code: `${PRESENT}:notFound` })
    await expect(refused).rejects.not.toMatchObject({ code: `${PRESENT}:claimNotHeld` })
  })

  it('keeps a valueTooLarge refusal from put as sent', async () => {
    const tooLarge = new VtiRefusal('vta/memory/put:valueTooLarge', 'too large', { maxBytes: 65536 })
    const { vta } = fakeVta({
      [VTA_TASK.memoryPut03]: () => {
        throw tooLarge
      },
    })
    await expect(vta.memoryPut({ contextId: 'c', key: 'k', value: 'v' })).rejects.toBe(tooLarge)
  })

  it('answers a key the VTA lists as missing as undefined', async () => {
    const { vta } = fakeVta({ [VTA_TASK.memoryGet02]: () => ({ items: [], missing: ['credential/x'] }) })
    await expect(vta.memoryGet({ contextId: 'c', key: 'credential/x' })).resolves.toBeUndefined()
  })

  it('control: a key neither returned nor listed missing (deferred) throws, never read as absent', async () => {
    const { vta } = fakeVta({ [VTA_TASK.memoryGet02]: () => ({ items: [], missing: [], deferred: ['credential/x'] }) })
    await expect(vta.memoryGet({ contextId: 'c', key: 'credential/x' })).rejects.toThrow(/neither returned/)
  })

  it('refuses a present answer with no presentation, and a put answer with no version', async () => {
    const { vta } = fakeVta({
      [VTA_TASK.credentialsPresent01]: () => ({ disclosed: ['givenName'] }),
      [VTA_TASK.memoryPut03]: () => ({ key: 'k' }),
    })
    await expect(vta.presentCredential({ ...present, claims: ['givenName'] })).rejects.toThrow(/no presentation/)
    await expect(vta.memoryPut({ contextId: 'c', key: 'k', value: 'v' })).rejects.toThrow(/no version/)
  })
})
