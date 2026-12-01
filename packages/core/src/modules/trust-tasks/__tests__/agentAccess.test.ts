/**
 * Agent connect's VTA client additions (docs/plans/agent-connect-plan.md §3.3, §3.9, §3.15, step 7.4): an agent's
 * entry written at `acl/grant` 0.3, its contexts narrowed through `acl/revoke` 0.3 and widened through `acl/update`
 * 0.3, never stepping down to 0.1 or 0.2, and `device/list` read to its last page.
 *
 * Every payload sent, and every answer the fake VTA gives, at a version the fixtures carry, is validated against the
 * specification's own schemas at the pin (`fixtures/acl-schemas-0.3`, `dtgwg-trust-tasks-tf` 2a66a0351): `acl/grant`,
 * `acl/update` and `acl/revoke` 0.3, `acl/list` 0.4, `device/list` 0.3 and 0.2. So neither side of a test can take a
 * shape the VTA would not. A refusal the fake throws is not a payload and is not checked.
 */
import Ajv from 'ajv/dist/2020'
import { readFileSync } from 'fs'
import { join } from 'path'

import {
  AGENT_LISTING_MAX_PAGES,
  AgentAccessUnsupportedError,
  VTA_TASK,
  VtaClient,
  ACL_KEY_ID_MAX,
  agentAccessWrites,
  agentGrantPayload,
  capabilityScopeOf,
  keyScopeAllows,
  keyScopeListsExactly,
  pageContinuation,
} from '../module/VtaClient'
import { VtiRefusal } from '../module/vtiAgent'
import { expectNoDrift, registryPath } from './fixtures/registryDrift'

jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))

const DIR = join(__dirname, 'fixtures', 'acl-schemas-0.3')
const read = (file: string) => JSON.parse(readFileSync(join(DIR, file), 'utf8')) as Record<string, unknown>

/**
 * The schemas' `$ref`s are relative paths; each referenced schema is registered under the URL its referrers resolve
 * it to (and without its own `$id`, which names another path), so Ajv finds it exactly where a referrer looks.
 */
function schemas() {
  const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false, logger: false })
  const asKey = (file: string, key: string) => {
    const schema = { ...read(file) }
    delete schema.$id
    ajv.addSchema(schema, key)
  }
  asKey('framework-0.4.schema.json', 'https://trusttasks.org/_framework/0.4/framework.schema.json')
  asKey('framework-0.2.schema.json', 'https://trusttasks.org/_framework/0.2/framework.schema.json')
  asKey('acl-entry-0.3.schema.json', 'https://trusttasks.org/spec/_shared/0.3/acl-entry.schema.json')
  asKey('device-binding-0.2.schema.json', 'https://trusttasks.org/spec/_shared/0.2/device-binding.schema.json')
  const payloads: Record<string, string> = {
    [VTA_TASK.aclGrant03]: 'acl-grant-0.3.payload.schema.json',
    [VTA_TASK.aclUpdate03]: 'acl-update-0.3.payload.schema.json',
    [VTA_TASK.aclRevoke03]: 'acl-revoke-0.3.payload.schema.json',
    [VTA_TASK.aclList04]: 'acl-list-0.4.payload.schema.json',
    'https://trusttasks.org/spec/device/list/0.3': 'device-list-0.3.payload.schema.json',
    'https://trusttasks.org/spec/device/list/0.2': 'device-list-0.2.payload.schema.json',
  }
  for (const file of Object.values(payloads)) ajv.addSchema(read(file))
  const request = (type: string) => {
    const validate = ajv.getSchema(type)
    if (!validate) throw new Error(`no schema for ${type}`)
    return validate
  }
  const response = (type: string) => ajv.compile({ $ref: `${type}#/$defs/Response` })
  return { request, response, known: (type: string) => type in payloads }
}

const S = schemas()

/** Fail with the validator's errors, so a shape mismatch names its member. */
function expectValid(validate: ReturnType<typeof S.request>, value: unknown) {
  const ok = validate(value)
  if (!ok) throw new Error(JSON.stringify(validate.errors, null, 1))
}

const K_A = 'did:key:z6MkiTBz1ymuepAQ4HEHYSF1H8quG5GLVVQR3djdX3mDooWp'
const K_B = 'did:key:z6MkjchhfUsD6mmvni8mCdXHw216Xrm9bQe2mBH1P5RDjVJG'
const K_T = 'did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK'
const OTHER = 'did:key:z6MkpTHR8VNsBxYAAWHut2Geadd9jSwuBV8xRoAnwWsdvktH'

/** An AclEntry 0.3 as the VTA would answer it. */
const wireEntry = (subject: string, contexts: string[], capabilities: string[] = ['memory-read', 'memory-write']) => ({
  subject,
  role: 'application',
  act: { scope: 'contexts', contexts },
  keys: { scope: 'none' },
  capabilities:
    capabilities.length > 0
      ? { scope: 'listed', grants: capabilities.map((capability) => ({ capability })) }
      : { scope: 'none' },
  purposes: { scope: 'listed', purposes: ['personalisation', 'taskExecution'] },
  label: 'Notes helper',
  expiresAt: '2026-11-25T16:00:00Z',
})

const binding = (deviceId: string, consumerDid: string, serviceKind: 'aiAgent' | 'mediator' = 'aiAgent') => ({
  deviceId,
  consumerDid,
  consumerKind: { kind: 'service', serviceKind },
  displayName: 'Notes helper',
  registeredAt: '2026-11-25T12:00:00Z',
})

const logger = { info: jest.fn(), warn: jest.fn() }
const client = () => new VtaClient({ config: { logger } } as never, 'did:webvh:agent', {} as never, {})

/**
 * A VTA client whose `task` answers from `answer(type, payload)`, after checking the payload against the request
 * schema of its type and the answer against the response schema, wherever the pin has them.
 */
function withVta(answer: (type: string, payload: Record<string, unknown>) => unknown) {
  const vta = client()
  const sent: { type: string; payload: Record<string, unknown> }[] = []
  jest.spyOn(vta, 'task').mockImplementation(async (type: string, payload: Record<string, unknown>) => {
    sent.push({ type, payload })
    if (S.known(type)) expectValid(S.request(type), payload)
    const out = answer(type, payload)
    if (out instanceof Error) throw out
    if (S.known(type)) expectValid(S.response(type), out)
    return out as never
  })
  return { vta, sent }
}

const GRANT = {
  subject: K_T,
  contexts: ['keyring-memory-abcdefghij'],
  capabilities: ['memory-read', 'memory-write'],
  purposes: ['personalisation', 'taskExecution'],
  label: 'Notes helper',
  expiresAt: '2026-11-25T16:00:00Z',
}

const unsupported = (served: string[]) => new VtiRefusal('unsupportedVersion', 'not served', { servedVersions: served })

describe('grantApplication: acl/grant 0.3 only', () => {
  it("sends the entry of §3.3 in 0.3's shape, and reads the entry the VTA answers", async () => {
    const { vta, sent } = withVta(() => ({ entry: wireEntry(K_T, ['keyring-memory-abcdefghij']) }))
    const entry = await vta.grantApplication(GRANT)
    expect(sent.map((s) => s.type)).toEqual([VTA_TASK.aclGrant03])
    expect(sent[0].payload).toEqual({
      entry: {
        subject: K_T,
        role: 'application',
        act: { scope: 'contexts', contexts: ['keyring-memory-abcdefghij'] },
        keys: { scope: 'none' },
        capabilities: { scope: 'listed', grants: [{ capability: 'memory-read' }, { capability: 'memory-write' }] },
        purposes: { scope: 'listed', purposes: ['personalisation', 'taskExecution'] },
        label: 'Notes helper',
        expiresAt: '2026-11-25T16:00:00Z',
      },
    })
    expect(entry).toMatchObject({
      subject: K_T,
      role: 'application',
      act: { stated: 'contexts', contexts: ['keyring-memory-abcdefghij'] },
      capabilityScope: { stated: 'listed', capabilities: ['memory-read', 'memory-write'] },
      purposes: { scope: 'listed', purposes: ['personalisation', 'taskExecution'] },
    })
  })

  it('with no capability, no entry is built: a VTA cannot hold one with none', () => {
    // The schema allows `{ scope: 'none' }`, and a VTA refuses it all the same: acl/grant 0.3 answers
    // `malformedRequest`, "this VTA cannot hold an entry with no capabilities at all" (measured on a lab VTA 0.87.2,
    // 2026-11-30; the same text in vta-service at 0.84.0 and 0.87.0). So it is refused here, before anything is sent.
    expect(() => agentGrantPayload({ ...GRANT, capabilities: [] })).toThrow('at least one capability')
    expect(() => capabilityScopeOf([])).toThrow('a VTA cannot hold an entry with none')
    expectValid(S.request(VTA_TASK.aclGrant03), {
      entry: { ...(agentGrantPayload(GRANT).entry as object), capabilities: { scope: 'none' } },
    })
    // CONTROL: one capability is an entry, and the least an agent with no memory holds.
    expect(agentGrantPayload({ ...GRANT, capabilities: ['memory-read'] })).toMatchObject({
      entry: { capabilities: { scope: 'listed', grants: [{ capability: 'memory-read' }] } },
    })
    expectValid(S.request(VTA_TASK.aclGrant03), agentGrantPayload({ ...GRANT, capabilities: ['memory-read'] }))
  })

  it('a grant with no capability sends nothing to the VTA', async () => {
    const { vta, sent } = withVta(() => ({}))
    await expect(vta.grantApplication({ ...GRANT, capabilities: [] })).rejects.toThrow('at least one capability')
    expect(sent).toEqual([])
  })

  it('a VTA that serves no 0.3 is refused, and no older version is asked', async () => {
    const { vta, sent } = withVta(() => unsupported([VTA_TASK.aclGrant02, VTA_TASK.aclGrant]))
    await expect(vta.grantApplication(GRANT)).rejects.toBeInstanceOf(AgentAccessUnsupportedError)
    expect(sent.map((s) => s.type)).toEqual([VTA_TASK.aclGrant03])
  })

  it('control: any other refusal is passed on as it came', async () => {
    const { vta } = withVta(() => new VtiRefusal('forbidden', 'no'))
    await expect(vta.grantApplication(GRANT)).rejects.toMatchObject({ name: 'VtiRefusal', code: 'forbidden' })
  })

  it.each([
    ['no context', { contexts: [] }],
    ['no purpose', { purposes: [] }],
    ['modelTraining', { purposes: ['personalisation', 'modelTraining'] }],
  ])('refuses %s before anything is sent', async (_, over) => {
    const { vta, sent } = withVta(() => ({ entry: wireEntry(K_T, ['x']) }))
    await expect(vta.grantApplication({ ...GRANT, ...over })).rejects.toThrow()
    expect(sent).toEqual([])
  })

  it('control: the schema refuses a payload 0.3 does not allow', () => {
    const bad = agentGrantPayload(GRANT) as { entry: Record<string, unknown> }
    expect(
      S.request(VTA_TASK.aclGrant03)({ entry: { ...bad.entry, capabilities: { scope: 'listed', grants: [] } } })
    ).toBe(false)
  })
})

describe('narrowOrWidenCapabilities: narrow through acl/revoke 0.3, widen through acl/update 0.3', () => {
  const answerFor = (contexts: string[]) => (type: string, payload: Record<string, unknown>) => {
    if (type === VTA_TASK.aclRevoke03) {
      const act = (payload.revocation as { act: { scope: string; contexts?: string[] } }).act
      return { entry: wireEntry(K_A, act.scope === 'contexts' ? (act.contexts as string[]) : ['unused']) }
    }
    return { entry: wireEntry(K_A, contexts) }
  }

  it('widening only: one update', async () => {
    const { vta, sent } = withVta(answerFor(['a', 'b']))
    const entry = await vta.narrowOrWidenCapabilities({ subject: K_A, act: { from: ['a'], to: ['a', 'b'] } })
    expect(sent).toEqual([
      { type: VTA_TASK.aclUpdate03, payload: { subject: K_A, act: { scope: 'contexts', contexts: ['a', 'b'] } } },
    ])
    expect(entry.act).toEqual({ stated: 'contexts', contexts: ['a', 'b'] })
  })

  it('narrowing only: one revoke of the act scope, never an update', async () => {
    const { vta, sent } = withVta(answerFor(['a']))
    await vta.narrowOrWidenCapabilities({ subject: K_A, act: { from: ['a', 'b'], to: ['a'] } })
    expect(sent).toEqual([
      {
        type: VTA_TASK.aclRevoke03,
        payload: { subject: K_A, revocation: { kind: 'act', act: { scope: 'contexts', contexts: ['a'] } } },
      },
    ])
  })

  it('both: narrows first, then widens, so it never holds more than either end', async () => {
    const { vta, sent } = withVta(answerFor(['a', 'c']))
    const entry = await vta.narrowOrWidenCapabilities({ subject: K_A, act: { from: ['a', 'b'], to: ['a', 'c'] } })
    expect(sent.map((s) => s.type)).toEqual([VTA_TASK.aclRevoke03, VTA_TASK.aclUpdate03])
    expect(sent[0].payload).toMatchObject({ revocation: { kind: 'act', act: { scope: 'contexts', contexts: ['a'] } } })
    expect(sent[1].payload).toMatchObject({ act: { scope: 'contexts', contexts: ['a', 'c'] } })
    expect(entry.act).toEqual({ stated: 'contexts', contexts: ['a', 'c'] })
  })

  it('every context replaced: narrowed to none, then widened to the new set', () => {
    expect(agentAccessWrites({ subject: K_A, act: { from: ['a'], to: ['b'] } })).toEqual([
      { type: VTA_TASK.aclRevoke03, payload: { subject: K_A, revocation: { kind: 'act', act: { scope: 'none' } } } },
      { type: VTA_TASK.aclUpdate03, payload: { subject: K_A, act: { scope: 'contexts', contexts: ['b'] } } },
    ])
  })

  it('capabilities, either way, through acl/update (a reduction is accepted there)', async () => {
    const { vta, sent } = withVta(answerFor(['a']))
    await vta.narrowOrWidenCapabilities({ subject: K_A, capabilities: ['memory-read', 'memory-write'] })
    await vta.narrowOrWidenCapabilities({ subject: K_A, capabilities: ['memory-read'] })
    expect(sent.map((s) => s.payload.capabilities)).toEqual([
      { scope: 'listed', grants: [{ capability: 'memory-read' }, { capability: 'memory-write' }] },
      { scope: 'listed', grants: [{ capability: 'memory-read' }] },
    ])
    // A reduction to nothing is not one a VTA can hold: refused before it is sent.
    await expect(vta.narrowOrWidenCapabilities({ subject: K_A, capabilities: [] })).rejects.toThrow(
      'at least one capability'
    )
    expect(sent).toHaveLength(2)
  })

  it('a half-applied change: the narrowing stays, and only a retry computed from the entry as it now is goes through', async () => {
    // the revoke lands, the update is refused
    const failing = withVta((type, payload) =>
      type === VTA_TASK.aclRevoke03 ? answerFor(['a'])(type, payload) : new VtiRefusal('forbidden', 'no')
    )
    const change = { subject: K_A, act: { from: ['a', 'b'], to: ['a', 'c'] } }
    await expect(failing.vta.narrowOrWidenCapabilities(change)).rejects.toMatchObject({ code: 'forbidden' })
    expect(failing.sent.map((s) => s.type)).toEqual([VTA_TASK.aclRevoke03, VTA_TASK.aclUpdate03])
    // the same change again would ask to narrow to what the entry already holds, which acl/revoke 0.3 refuses
    expect(agentAccessWrites(change)[0]).toMatchObject({ type: VTA_TASK.aclRevoke03 })
    // control: computed from the entry as it now holds (['a']), the retry is the widening alone
    expect(agentAccessWrites({ ...change, act: { from: ['a'], to: ['a', 'c'] } })).toEqual([
      { type: VTA_TASK.aclUpdate03, payload: { subject: K_A, act: { scope: 'contexts', contexts: ['a', 'c'] } } },
    ])
  })

  it("a new expiry is one acl/update 0.3 expiresAt; a value that isn't a time is refused, and nothing sends a null", () => {
    const at = '2026-11-27T05:00:00.000Z'
    expect(agentAccessWrites({ subject: K_A, expiresAt: at })).toEqual([
      { type: VTA_TASK.aclUpdate03, payload: { subject: K_A, expiresAt: at } },
    ])
    // with a widening, both in the one update
    expect(agentAccessWrites({ subject: K_A, act: { from: ['a'], to: ['a', 'b'] }, expiresAt: at })).toEqual([
      {
        type: VTA_TASK.aclUpdate03,
        payload: { subject: K_A, act: { scope: 'contexts', contexts: ['a', 'b'] }, expiresAt: at },
      },
    ])
    expect(() => agentAccessWrites({ subject: K_A, expiresAt: 'tomorrow' })).toThrow('not a time')
    // control: no expiry asked, none sent
    expect(agentAccessWrites({ subject: K_A, capabilities: ['memory-read'] })[0].payload).not.toHaveProperty(
      'expiresAt'
    )
  })

  it('nothing to change sends nothing', async () => {
    const { vta, sent } = withVta(answerFor(['a']))
    await expect(vta.narrowOrWidenCapabilities({ subject: K_A, act: { from: ['a'], to: ['a'] } })).rejects.toThrow(
      'nothing to change'
    )
    expect(sent).toEqual([])
  })

  it('an empty target set is refused: an entry names at least one context', () => {
    expect(() => agentAccessWrites({ subject: K_A, act: { from: ['a'], to: [] } })).toThrow('at least one context')
  })

  it('a VTA that serves no 0.3 is refused at the first write, and nothing older is asked', async () => {
    const { vta, sent } = withVta(() => unsupported([VTA_TASK.aclRevoke02]))
    await expect(
      vta.narrowOrWidenCapabilities({ subject: K_A, act: { from: ['a', 'b'], to: ['a', 'c'] } })
    ).rejects.toBeInstanceOf(AgentAccessUnsupportedError)
    expect(sent.map((s) => s.type)).toEqual([VTA_TASK.aclRevoke03])
  })
})

describe("an agent's key scope (rule A: a room add lists the persona's signing key)", () => {
  const PERSONA_KEY = 'did:webvh:QmPersona:example.org:alice#key-0'
  const OTHER_KEY = 'did:webvh:QmPersona:example.org:bob#key-0'
  const listing = (keys: Record<string, unknown>) => ({ entry: { ...wireEntry(K_A, ['a']), keys } })

  it('writes a listed key scope as one acl/update 0.3, the schema holds it, and the answer reads it back', async () => {
    const { vta, sent } = withVta(() => listing({ scope: 'listed', keys: [PERSONA_KEY] }))
    const entry = await vta.narrowOrWidenCapabilities({ subject: K_A, keys: [PERSONA_KEY] })
    expect(sent).toEqual([
      { type: VTA_TASK.aclUpdate03, payload: { subject: K_A, keys: { scope: 'listed', keys: [PERSONA_KEY] } } },
    ])
    expect(entry.keys).toEqual({ scope: 'listed', keys: [PERSONA_KEY] })
    expect(keyScopeAllows(entry.keys, PERSONA_KEY)).toBe(true)
    // control: a key it does not list is not reachable
    expect(keyScopeAllows(entry.keys, OTHER_KEY)).toBe(false)
  })

  it("'none' is written as {scope: none}; with a widening, both go in the one update", () => {
    expect(agentAccessWrites({ subject: K_A, keys: 'none' })).toEqual([
      { type: VTA_TASK.aclUpdate03, payload: { subject: K_A, keys: { scope: 'none' } } },
    ])
    expect(agentAccessWrites({ subject: K_A, act: { from: ['a'], to: ['a', 'room'] }, keys: [PERSONA_KEY] })).toEqual([
      {
        type: VTA_TASK.aclUpdate03,
        payload: {
          subject: K_A,
          act: { scope: 'contexts', contexts: ['a', 'room'] },
          keys: { scope: 'listed', keys: [PERSONA_KEY] },
        },
      },
    ])
    // control: no key scope asked, none sent
    expect(agentAccessWrites({ subject: K_A, act: { from: ['a'], to: ['a', 'room'] } })[0].payload).not.toHaveProperty(
      'keys'
    )
  })

  it('a repeated id is sent once; an empty list, a blank id or one too long is refused before anything is sent', () => {
    expect(agentAccessWrites({ subject: K_A, keys: [PERSONA_KEY, PERSONA_KEY] })[0].payload.keys).toEqual({
      scope: 'listed',
      keys: [PERSONA_KEY],
    })
    expect(() => agentAccessWrites({ subject: K_A, keys: [] })).toThrow("ask for 'none' instead")
    expect(() => agentAccessWrites({ subject: K_A, keys: [' '] })).toThrow('non-empty string')
    expect(() => agentAccessWrites({ subject: K_A, keys: ['k'.repeat(ACL_KEY_ID_MAX + 1)] })).toThrow(
      'non-empty string'
    )
    // control: the longest id the schema accepts is written, and the schema holds the payload
    const longest = 'k'.repeat(ACL_KEY_ID_MAX)
    const [write] = agentAccessWrites({ subject: K_A, keys: [longest] })
    expectValid(S.request(VTA_TASK.aclUpdate03), write.payload)
  })

  it("CONTROL: the refusals are the schema's: acl/update 0.3 itself rejects an empty list and a blank id", () => {
    const validate = S.request(VTA_TASK.aclUpdate03)
    expect(validate({ subject: K_A, keys: { scope: 'listed', keys: [] } })).toBe(false)
    expect(validate({ subject: K_A, keys: { scope: 'listed', keys: [''] } })).toBe(false)
    expect(validate({ subject: K_A, keys: { scope: 'listed', keys: [PERSONA_KEY] } })).toBe(true)
  })

  it('findAgentEntries reads the listed ids off acl/list 0.4, its answer held to the schema', async () => {
    const { vta } = withVta((type) => {
      if (type.includes('/device/list/')) return { devices: [binding('dev-1', K_A)] }
      if (type.includes('/acl/list/'))
        return { entries: [{ ...wireEntry(K_A, ['a']), keys: { scope: 'listed', keys: [PERSONA_KEY, OTHER_KEY] } }] }
      throw new Error(`unexpected ${type}`)
    })
    const [match] = (await vta.findAgentEntries({ deviceId: 'dev-1' })).matches
    expect(match.entry.keys).toEqual({ scope: 'listed', keys: [PERSONA_KEY, OTHER_KEY] })
    expect(keyScopeAllows(match.entry.keys, PERSONA_KEY)).toBe(true)
  })

  it('a malformed listed scope (no list, an empty one, only blanks) reads as naming none, never as all', async () => {
    // Off the schema on purpose: the parser's own answer to what a VTA should never send.
    const vta = client()
    for (const keys of [{ scope: 'listed' }, { scope: 'listed', keys: [] }, { scope: 'listed', keys: ['', 7] }]) {
      jest.spyOn(vta, 'task').mockResolvedValueOnce({ entry: { ...wireEntry(K_A, ['a']), keys } } as never)
      const entry = await vta.narrowOrWidenCapabilities({ subject: K_A, keys: 'none' })
      expect(entry.keys).toEqual({ scope: 'listed', keys: [] })
      expect(keyScopeAllows(entry.keys, PERSONA_KEY)).toBe(false)
    }
  })

  it('two keys written in one order are read back sorted, as the VTA answers, and still read as the set written', async () => {
    // The double answers as acl/show 0.3 and acl/list 0.4 do on the 0.87.2 lab: the listed ids sorted.
    const written = [PERSONA_KEY, OTHER_KEY].sort().reverse()
    const { vta, sent } = withVta((_type, payload) => {
      const keys = (payload.keys as { keys: string[] }).keys
      return listing({ scope: 'listed', keys: [...keys].sort() })
    })
    const entry = await vta.narrowOrWidenCapabilities({ subject: K_A, keys: written })
    expect((sent[0].payload.keys as { keys: string[] }).keys).toEqual(written)
    // The answer's order is not the written order: an array comparison would call this a different set.
    expect(entry.keys?.keys).not.toEqual(written)
    expect(keyScopeListsExactly(entry.keys, written)).toBe(true)
    for (const id of written) expect(keyScopeAllows(entry.keys, id)).toBe(true)
  })

  it('keyScopeListsExactly is a set comparison; CONTROL: one key more, one fewer, or another scope is not the set', () => {
    const both = { scope: 'listed', keys: [OTHER_KEY, PERSONA_KEY] }
    expect(keyScopeListsExactly(both, [PERSONA_KEY, OTHER_KEY])).toBe(true)
    expect(keyScopeListsExactly(both, [PERSONA_KEY, OTHER_KEY, PERSONA_KEY])).toBe(true)
    expect(keyScopeListsExactly(both, [PERSONA_KEY])).toBe(false)
    expect(keyScopeListsExactly({ scope: 'listed', keys: [PERSONA_KEY] }, [PERSONA_KEY, OTHER_KEY])).toBe(false)
    expect(keyScopeListsExactly({ scope: 'all' }, [PERSONA_KEY])).toBe(false)
    expect(keyScopeListsExactly({ scope: 'none' }, [])).toBe(false)
    expect(keyScopeListsExactly(undefined, [PERSONA_KEY])).toBe(false)
  })

  it("a non-array key scope (the string 'all', any other string, an object) is refused before anything is sent", async () => {
    const { vta, sent } = withVta(() => listing({ scope: 'none' }))
    for (const keys of ['all', PERSONA_KEY, { scope: 'all' }, 7])
      await expect(vta.narrowOrWidenCapabilities({ subject: K_A, keys: keys as never })).rejects.toThrow(
        "an array of key ids or 'none'"
      )
    expect(sent).toEqual([])
    // control: 'none' and an array still write
    await vta.narrowOrWidenCapabilities({ subject: K_A, keys: 'none' })
    await vta.narrowOrWidenCapabilities({ subject: K_A, keys: [PERSONA_KEY] })
    expect(sent.map((s) => s.payload.keys)).toEqual([{ scope: 'none' }, { scope: 'listed', keys: [PERSONA_KEY] }])
  })

  it('a read {scope: all} carrying a key list is all, never those keys listed', async () => {
    // Off the schema on purpose (KeyScopeAll has no keys): the parser keeps the scope and drops the stray list.
    const vta = client()
    jest.spyOn(vta, 'task').mockResolvedValueOnce({
      entry: { ...wireEntry(K_A, ['a']), keys: { scope: 'all', keys: [OTHER_KEY] } },
    } as never)
    const read = (await vta.narrowOrWidenCapabilities({ subject: K_A, keys: 'none' })).keys
    expect(read).toEqual({ scope: 'all' })
    expect(keyScopeListsExactly(read, [OTHER_KEY])).toBe(false)
    // control: as the VTA reads `all`, every key passes the key scope (reach still needs the context)
    expect(keyScopeAllows(read, PERSONA_KEY)).toBe(true)
  })

  it('an empty set on either side is never "already listed": a malformed listed scope reads as an empty list', async () => {
    // What a malformed listed scope reads as, off the schema on purpose (as in the malformed-read test above).
    const vta = client()
    jest
      .spyOn(vta, 'task')
      .mockResolvedValueOnce({ entry: { ...wireEntry(K_A, ['a']), keys: { scope: 'listed' } } } as never)
    const malformed = (await vta.narrowOrWidenCapabilities({ subject: K_A, keys: 'none' })).keys
    expect(malformed).toEqual({ scope: 'listed', keys: [] })
    expect(keyScopeListsExactly(malformed, [])).toBe(false)
    expect(keyScopeListsExactly(malformed, [PERSONA_KEY])).toBe(false)
    expect(keyScopeListsExactly({ scope: 'listed', keys: [PERSONA_KEY] }, [])).toBe(false)
    // control: a well-formed list against the same set is still the set
    expect(keyScopeListsExactly({ scope: 'listed', keys: [PERSONA_KEY] }, [PERSONA_KEY])).toBe(true)
  })

  it('keyScopeAllows reads a scope as the VTA does; CONTROL: absent or unknown reaches nothing', () => {
    expect(keyScopeAllows({ scope: 'all' }, PERSONA_KEY)).toBe(true)
    expect(keyScopeAllows({ scope: 'none' }, PERSONA_KEY)).toBe(false)
    expect(keyScopeAllows({ scope: 'listed', keys: [PERSONA_KEY] }, PERSONA_KEY)).toBe(true)
    expect(keyScopeAllows(undefined, PERSONA_KEY)).toBe(false)
    expect(keyScopeAllows({ scope: 'someday' }, PERSONA_KEY)).toBe(false)
  })
})

describe('devicesByKind: device/list, every page', () => {
  const pages03 = [
    { devices: [binding('dev-1', K_A)], nextCursor: 'c1' },
    { devices: [binding('dev-2', K_B, 'mediator')], nextCursor: 'c2' },
    { devices: [{ ...binding('dev-3', OTHER), disabledAt: '2026-11-25T13:00:00Z' }] },
  ]

  it('reads 0.3 to its last page, with the cursor each page gave, disabled and wiped devices included', async () => {
    const { vta, sent } = withVta((_, p) => pages03[p.cursor === 'c1' ? 1 : p.cursor === 'c2' ? 2 : 0])
    const listed = await vta.devicesByKind()
    expect(sent.map((s) => s.payload)).toEqual([
      { includeDisabled: true, includeWiped: true },
      { includeDisabled: true, includeWiped: true, cursor: 'c1' },
      { includeDisabled: true, includeWiped: true, cursor: 'c2' },
    ])
    expect(listed).toEqual({
      complete: true,
      devices: [
        { deviceId: 'dev-1', consumerDid: K_A, kind: 'ai-agent', disabled: false, wiped: false },
        { deviceId: 'dev-2', consumerDid: K_B, kind: 'mediator', disabled: false, wiped: false },
        { deviceId: 'dev-3', consumerDid: OTHER, kind: 'ai-agent', disabled: true, wiped: false },
      ],
    })
  })

  it('asks for one service kind when told', async () => {
    const { vta, sent } = withVta(() => ({ devices: [] }))
    await vta.devicesByKind('aiAgent')
    expect(sent[0].payload).toMatchObject({ consumerKindFilter: 'service', serviceKindFilter: 'aiAgent' })
  })

  it('steps down to 0.2 and pages it with truncated and cursor', async () => {
    const { vta, sent } = withVta((type, p) => {
      if (type.endsWith('/0.3')) return unsupported(['https://trusttasks.org/spec/device/list/0.2'])
      return p.cursor === 'p2'
        ? { devices: [binding('dev-2', K_B)], truncated: false }
        : { devices: [binding('dev-1', K_A)], truncated: true, cursor: 'p2' }
    })
    const listed = await vta.devicesByKind()
    expect(sent.map((s) => s.type)).toEqual([
      'https://trusttasks.org/spec/device/list/0.3',
      'https://trusttasks.org/spec/device/list/0.2',
      'https://trusttasks.org/spec/device/list/0.2',
    ])
    expect(listed.complete).toBe(true)
    expect(listed.devices.map((d) => d.deviceId)).toEqual(['dev-1', 'dev-2'])
  })

  it('a page that says it is truncated and gives no cursor leaves the listing incomplete', async () => {
    const { vta } = withVta((type) =>
      type.endsWith('/0.3') ? unsupported([]) : { devices: [binding('dev-1', K_A)], truncated: true }
    )
    expect((await vta.devicesByKind()).complete).toBe(false)
  })

  it('a cursor given twice ends the listing as incomplete', async () => {
    const { vta, sent } = withVta(() => ({ devices: [binding('dev-1', K_A)], nextCursor: 'same' }))
    expect((await vta.devicesByKind()).complete).toBe(false)
    expect(sent).toHaveLength(2)
  })

  it(`stops after ${AGENT_LISTING_MAX_PAGES} pages as incomplete`, async () => {
    let n = 0
    const { vta, sent } = withVta(() => ({ devices: [], nextCursor: `c${++n}` }))
    expect((await vta.devicesByKind()).complete).toBe(false)
    expect(sent).toHaveLength(AGENT_LISTING_MAX_PAGES)
  })

  it('pageContinuation reads both spellings', () => {
    expect(pageContinuation({ nextCursor: 'x' })).toEqual({ next: 'x', complete: false })
    expect(pageContinuation({ truncated: true, cursor: 'y' })).toEqual({ next: 'y', complete: false })
    expect(pageContinuation({ truncated: true })).toEqual({ complete: false })
    expect(pageContinuation({ truncated: false, cursor: 'stale' })).toEqual({ complete: true })
    expect(pageContinuation({})).toEqual({ complete: true })
  })
})

describe('entryKind and findAgentEntries: found by deviceId after the subject changed', () => {
  // The agent registered as K_A (dev-1), then swapped to K_B: the device's consumerDid is K_B now.
  const vtaAfterSwap = (
    aclPages: Record<string, unknown>[] = [{ entries: [wireEntry(K_B, ['a']), wireEntry(OTHER, ['z'])] }]
  ) =>
    withVta((type, p) => {
      if (type.includes('/device/list/')) return { devices: [binding('dev-1', K_B), binding('dev-9', OTHER)] }
      if (type.includes('/acl/list/')) return aclPages[p.cursor === 'n1' ? 1 : 0]
      throw new Error(`unexpected ${type}`)
    })

  it('the kind of the device a subject now authenticates as', async () => {
    const { vta } = vtaAfterSwap()
    expect(await vta.entryKind(K_B)).toEqual({ kind: 'ai-agent', deviceId: 'dev-1', complete: true })
    // control: the old key has no device any more
    expect(await vta.entryKind(K_A)).toEqual({ complete: true })
  })

  it('the stored deviceId finds the entry under its new key; the old subject alone finds nothing', async () => {
    const { vta } = vtaAfterSwap()
    const found = await vta.findAgentEntries({ deviceId: 'dev-1', subject: K_A })
    expect(found.complete).toBe(true)
    expect(found.matches.map((m) => [m.entry.subject, m.deviceId, m.kind])).toEqual([[K_B, 'dev-1', 'ai-agent']])
    // control: without the deviceId, the stored subject K_A matches nothing (the swap moved the entry away from it)
    expect((await vta.findAgentEntries({ subject: K_A })).matches).toEqual([])
  })

  it('listAgentEntries gives every entry with its device, and is incomplete when either listing is', async () => {
    const whole = vtaAfterSwap()
    const listed = await whole.vta.listAgentEntries()
    expect(listed.complete).toBe(true)
    expect(listed.matches.map((m) => m.entry.subject)).toEqual([K_B, OTHER])
    expect(listed.matches[0]).toMatchObject({ deviceId: 'dev-1', kind: 'ai-agent' })
    // CONTROL: the same entries by a query still give only the agent's.
    expect((await whole.vta.findAgentEntries({ deviceId: 'dev-1' })).matches.map((m) => m.entry.subject)).toEqual([K_B])
    // Every page is read before anything is said to be complete: two pages give both entries.
    const paged = vtaAfterSwap([
      { entries: [wireEntry(OTHER, ['z'])], nextCursor: 'n1' },
      { entries: [wireEntry(K_B, ['a'])] },
    ])
    expect(await paged.vta.listAgentEntries()).toMatchObject({
      complete: true,
      matches: [{ entry: { subject: OTHER } }, { entry: { subject: K_B } }],
    })
    // A listing that cannot be continued is said to be incomplete, so nothing is decided from it.
    const cut = vtaAfterSwap([{ entries: [wireEntry(K_B, ['a'])], nextCursor: 'again' }])
    expect((await cut.vta.listAgentEntries()).complete).toBe(false)
  })

  // A subject with more than one device row, and a device the VTA refuses.
  describe('the device of a subject with several rows, or a disabled or wiped one', () => {
    const listingWith = (devices: Record<string, unknown>[]) =>
      withVta((type) => {
        if (type.includes('/device/list/')) return { devices }
        if (type.includes('/acl/list/')) return { entries: [wireEntry(K_B, ['a'])] }
        throw new Error(`unexpected ${type}`)
      })
    const gone = (row: Record<string, unknown>, how: 'disabledAt' | 'wipedAt') => ({
      ...row,
      [how]: '2026-11-25T13:00:00Z',
    })

    it("a live AI agent's row is taken whatever order the VTA lists the rows in", async () => {
      const rows = [binding('dev-m', K_B, 'mediator'), binding('dev-a', K_B)]
      for (const devices of [rows, [...rows].reverse()]) {
        const { vta } = listingWith(devices)
        expect((await vta.listAgentEntries()).matches[0]).toMatchObject({ deviceId: 'dev-a', kind: 'ai-agent' })
        expect(await vta.entryKind(K_B)).toMatchObject({ deviceId: 'dev-a', kind: 'ai-agent' })
        expect((await vta.findAgentEntries({ subject: K_B })).matches[0]).toMatchObject({ deviceId: 'dev-a' })
      }
    })

    it.each(['disabledAt', 'wipedAt'] as const)('a row that is %s gives way to a live one', async (how) => {
      const rows = [gone(binding('dev-old', K_B), how), binding('dev-new', K_B)]
      for (const devices of [rows, [...rows].reverse()]) {
        const { vta } = listingWith(devices)
        expect((await vta.listAgentEntries()).matches[0]).toMatchObject({ deviceId: 'dev-new', kind: 'ai-agent' })
      }
    })

    it.each(['disabledAt', 'wipedAt'] as const)(
      'a device that is %s and alone still finds its entry, and does not make it a registered agent',
      async (how) => {
        const { vta } = listingWith([gone(binding('dev-1', K_B), how)])
        const [match] = (await vta.listAgentEntries()).matches
        expect(match.deviceId).toBe('dev-1')
        expect(match.kind).toBeUndefined()
        expect(await vta.entryKind(K_B)).toEqual({ deviceId: 'dev-1', complete: true })
        // The entry is still found by that device, so it can be removed.
        expect((await vta.findAgentEntries({ deviceId: 'dev-1' })).matches.map((m) => m.entry.subject)).toEqual([K_B])
      }
    )

    it('CONTROL: one live row is taken as it is, and a subject with none has no device', async () => {
      const { vta } = listingWith([binding('dev-1', K_B)])
      expect((await vta.listAgentEntries()).matches[0]).toMatchObject({ deviceId: 'dev-1', kind: 'ai-agent' })
      const none = listingWith([])
      expect((await none.vta.listAgentEntries()).matches[0]).toEqual({
        entry: expect.objectContaining({ subject: K_B }),
      })
      expect(await none.vta.entryKind(K_B)).toEqual({ complete: true })
    })
  })

  // The other half of "either listing": the access list read to its end, and the DEVICE list cut short. An entry's
  // device and kind come from the device list, so a missing device would read as "not registered yet".
  it('listAgentEntries is incomplete when the device list is cut short, though the access list is whole', async () => {
    const devicesCut = withVta((type) => {
      // A cursor the VTA gives twice cannot be followed to an end (as the paging test above has it).
      if (type.includes('/device/list/')) return { devices: [binding('dev-9', OTHER)], nextCursor: 'same' }
      if (type.includes('/acl/list/')) return { entries: [wireEntry(K_B, ['a']), wireEntry(OTHER, ['z'])] }
      throw new Error(`unexpected ${type}`)
    })
    const listed = await devicesCut.vta.listAgentEntries()
    expect(listed.matches.map((m) => m.entry.subject)).toEqual([K_B, OTHER])
    expect(listed.complete).toBe(false)
    // CONTROL: the same two listings with the device list whole are complete.
    expect((await vtaAfterSwap().vta.listAgentEntries()).complete).toBe(true)
  })

  it('reads every page of the access list, and says incomplete when it cannot', async () => {
    const paged = vtaAfterSwap([
      { entries: [wireEntry(OTHER, ['z'])], nextCursor: 'n1' },
      { entries: [wireEntry(K_B, ['a'])] },
    ])
    const found = await paged.vta.findAgentEntries({ deviceId: 'dev-1' })
    expect(found).toMatchObject({ complete: true, matches: [{ entry: { subject: K_B } }] })
    // acl/list 0.4 says "more" only with nextCursor; a cursor given twice cannot be continued
    const cut = vtaAfterSwap([{ entries: [wireEntry(OTHER, ['z'])], nextCursor: 'again' }])
    expect((await cut.vta.findAgentEntries({ deviceId: 'dev-1' })).complete).toBe(false)
  })
})

describe('the vendored acl 0.3 and device/list schemas still match the registry', () => {
  // Runs where the registry clone is found (registryPath); CI has none and skips. Byte comparison: the folder is in
  // packages/.prettierignore and vendored verbatim, so a reformatting is drift.
  const maybe = registryPath() ? it : it.skip

  maybe('byte-identical to the commit PROVENANCE names', () => {
    expectNoDrift(DIR, {
      'acl-entry-0.3.schema.json': 'specs/acl/_shared/0.3/acl-entry.schema.json',
      'acl-grant-0.3.payload.schema.json': 'specs/acl/grant/0.3/payload.schema.json',
      'acl-update-0.3.payload.schema.json': 'specs/acl/update/0.3/payload.schema.json',
      'acl-revoke-0.3.payload.schema.json': 'specs/acl/revoke/0.3/payload.schema.json',
      'acl-list-0.4.payload.schema.json': 'specs/acl/list/0.4/payload.schema.json',
      'device-list-0.3.payload.schema.json': 'specs/device/list/0.3/payload.schema.json',
      'device-list-0.2.payload.schema.json': 'specs/device/list/0.2/payload.schema.json',
      'device-binding-0.2.schema.json': 'specs/device/_shared/0.2/device-binding.schema.json',
      'framework-0.4.schema.json': 'specs/_framework/0.4/framework.schema.json',
      'framework-0.2.schema.json': 'specs/_framework/0.2/framework.schema.json',
    })
  })
})
