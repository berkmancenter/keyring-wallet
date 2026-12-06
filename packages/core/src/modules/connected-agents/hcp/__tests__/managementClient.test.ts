/**
 * The Management Client tasks (`hcp/management-client/get` and `set`, VTI 0.97.0): the payloads Keyring builds and the
 * answers it reads are checked against the two vendored bundles (`fixtures/vti-management-client-0.97.0`), the first
 * set is sent only where the VTA names no Management Client, and each refusal is read as the spec names it.
 */
import Ajv from 'ajv/dist/2020'
import { readFileSync } from 'fs'
import { join } from 'path'

import {
  ensureManagementClient,
  getManagementClient,
  managementClientError,
  managementClientSetPayload,
  MC_ERRORS,
  readManagementClient,
  removalHours,
  setManagementClient,
} from '../managementClient'
import { HCP_MANAGEMENT_CLIENT_GET, HCP_MANAGEMENT_CLIENT_SET } from '../types'
import { HcpOffError, type HcpVtaPort } from '../vtaPort'

const bundle = (name: string) =>
  JSON.parse(
    readFileSync(join(__dirname, 'fixtures', 'vti-management-client-0.97.0', `${name}-0.1.bundle.json`), 'utf8')
  )
const GET = bundle('get')
const SET = bundle('set')
const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false, logger: false })
const validate = (schema: Record<string, unknown>) => {
  const { $id: _id, ...rest } = schema as { $id?: string }
  return ajv.compile(rest)
}
const setRequest = validate(SET.schema)
const setResponse = validate(SET.responseSchema)
const getRequest = validate(GET.schema)
const getResponse = validate(GET.responseSchema)

const PHONE = 'did:peer:2.Vz6MkPhoneOwnLongTermKeyAAAA'
const PHONE_2 = 'did:peer:2.Vz6MkSecondPhoneLongTermKeyBBBB'
const T0 = '2026-12-06T10:00:00Z'

const key = (did: string, by: string | null = null) => ({ did, addedAt: by ? T0 : null, addedBy: by })
const getAnswer = (change: Record<string, unknown> = {}) => ({
  managementClient: null,
  keys: [],
  maxKeys: 8,
  removalDelaySeconds: 86400,
  maxPendingRemovals: 8,
  pendingRemovals: [],
  formerKeys: [],
  source: 'none',
  hcpServed: true,
  reachable: [],
  readiness: { ready: false, reason: 'noCandidate' },
  ...change,
})
const setAnswer = (change: Record<string, unknown> = {}) => ({
  managementClient: PHONE,
  keys: [key(PHONE, PHONE)],
  source: 'store',
  changed: true,
  ...change,
})

const refusal = (code: string) => Object.assign(new Error(code), { name: 'VtiRefusal', code })

type Sent = { type: string; payload: Record<string, unknown> }
function fakePort(
  answers: Record<string, unknown>,
  types: string[] | null = [HCP_MANAGEMENT_CLIENT_GET, HCP_MANAGEMENT_CLIENT_SET]
) {
  const sent: Sent[] = []
  const port: HcpVtaPort = {
    task: async (type, payload) => {
      sent.push({ type, payload })
      const answer = answers[type]
      if (answer instanceof Error) throw answer
      return answer
    },
    supportedTypes: async () => types ?? undefined,
  }
  return { port, sent }
}
const session = (managerDid: string | null = PHONE) => ({
  getState: () => ({ managerDid: managerDid ?? undefined }) as never,
})

describe('fixtures are the VTI shapes', () => {
  it('are the 0.1 bundles of the two tasks', () => {
    expect(GET.typeUri).toBe(HCP_MANAGEMENT_CLIENT_GET)
    expect(SET.typeUri).toBe(HCP_MANAGEMENT_CLIENT_SET)
  })
  it('the answers used below are valid against them', () => {
    expect(getResponse(getAnswer())).toBe(true)
    expect(getResponse(getAnswer({ source: 'store', managementClient: PHONE, keys: [key(PHONE, PHONE)] }))).toBe(true)
    expect(setResponse(setAnswer())).toBe(true)
    expect(setResponse(setAnswer({ source: 'config' }))).toBe(false)
  })
  it('lists the refusals Keyring reads', () => {
    const names = (SET.errorCodes as { code: string }[]).map((e) => e.code.split(':')[1]).sort()
    expect([...MC_ERRORS].sort()).toEqual(names)
  })
})

describe('payloads', () => {
  it('a first set is the phone DID with action set, and validates', () => {
    const payload = managementClientSetPayload({ action: 'set', did: PHONE })
    expect(payload).toEqual({ did: PHONE, action: 'set' })
    expect(setRequest(payload)).toBe(true)
  })
  it.each(['add', 'remove', 'primary', 'cancelRemoval'] as const)('%s names the key and nothing else', (action) => {
    const payload = managementClientSetPayload({ action, did: PHONE_2 })
    expect(payload).toEqual({ did: PHONE_2, action })
    expect(setRequest(payload)).toBe(true)
  })
  it('a compromised remove carries the mark and the instant; the mark is never sent on another action', () => {
    const payload = managementClientSetPayload({
      action: 'remove',
      did: PHONE_2,
      compromised: true,
      compromisedSince: T0,
    })
    expect(payload).toEqual({ did: PHONE_2, action: 'remove', compromised: true, compromisedSince: T0 })
    expect(setRequest(payload)).toBe(true)
    expect(managementClientSetPayload({ action: 'add', did: PHONE_2, compromised: true })).toEqual({
      did: PHONE_2,
      action: 'add',
    })
  })
  it('a get names nothing and validates', () => {
    expect(getRequest({})).toBe(true)
  })
})

describe('reading an answer', () => {
  it('reads none, the list, and the pending removals', () => {
    expect(readManagementClient(getAnswer())).toMatchObject({ primary: null, keys: [], source: 'none', maxKeys: 8 })
    const state = readManagementClient(
      getAnswer({
        source: 'store',
        managementClient: PHONE,
        keys: [key(PHONE, PHONE), key(PHONE_2, PHONE)],
        pendingRemovals: [
          {
            did: PHONE_2,
            requestedBy: PHONE,
            requestedAt: T0,
            effectiveAt: '2026-12-07T10:00:00Z',
            compromised: false,
          },
        ],
      })
    )
    expect(state?.keys.map((k) => k.did)).toEqual([PHONE, PHONE_2])
    expect(state?.pendingRemovals[0]).toMatchObject({ did: PHONE_2, compromised: false })
  })
  it.each([
    undefined,
    null,
    'x',
    [],
    { keys: 'no', source: 'none', managementClient: null },
    getAnswer({ source: 'other' }),
    getAnswer({ managementClient: 'nope' }),
    getAnswer({ keys: [{ did: 'x' }] }),
  ])('an answer that is not the shape is no answer: %j', (value) => {
    expect(readManagementClient(value)).toBeUndefined()
  })
  it('reads a refusal code by the part after the colon; any other is other', () => {
    expect(managementClientError('hcp/management-client/set:fixedByProvider')).toBe('fixedByProvider')
    expect(managementClientError('tooManyKeys')).toBe('tooManyKeys')
    expect(managementClientError('malformedRequest')).toBe('other')
    expect(managementClientError('permissionDenied')).toBe('other')
    expect(managementClientError('hcp/management-client/set:somethingNew')).toBe('other')
  })
})

describe('get', () => {
  it('asks once with an empty payload and reads the answer', async () => {
    const { port, sent } = fakePort({ [HCP_MANAGEMENT_CLIENT_GET]: getAnswer() })
    const got = await getManagementClient(port)
    expect(got).toMatchObject({ ok: true, state: { source: 'none' } })
    expect(sent).toEqual([{ type: HCP_MANAGEMENT_CLIENT_GET, payload: {} }])
  })
  it('fails closed: no task list, or one without both tasks, sends nothing', async () => {
    for (const types of [null, [HCP_MANAGEMENT_CLIENT_GET], [HCP_MANAGEMENT_CLIENT_SET]]) {
      const { port, sent } = fakePort({}, types)
      expect(await getManagementClient(port)).toEqual({ ok: false, notServed: true })
      expect(sent).toEqual([])
    }
  })
  it('an unreadable answer, a refusal and a failure are told apart', async () => {
    expect(await getManagementClient(fakePort({ [HCP_MANAGEMENT_CLIENT_GET]: { nope: 1 } }).port)).toEqual({
      ok: false,
      unreadable: true,
    })
    expect(
      await getManagementClient(fakePort({ [HCP_MANAGEMENT_CLIENT_GET]: refusal('permissionDenied') }).port)
    ).toEqual({
      ok: false,
      refused: 'permissionDenied',
    })
    expect(await getManagementClient(fakePort({ [HCP_MANAGEMENT_CLIENT_GET]: new Error('down') }).port)).toEqual({
      ok: false,
      unreachable: true,
    })
    expect(await getManagementClient(fakePort({ [HCP_MANAGEMENT_CLIENT_GET]: new HcpOffError() }).port)).toEqual({
      ok: false,
      off: true,
    })
  })
})

describe('set', () => {
  it('sends the phone DID read from the session now, and reads the list', async () => {
    const { port, sent } = fakePort({ [HCP_MANAGEMENT_CLIENT_SET]: setAnswer() })
    const result = await setManagementClient({ port, session: session() }, 'set')
    expect(result).toMatchObject({ ok: true, changed: true, primary: PHONE })
    expect(sent[0].payload).toEqual({ did: PHONE, action: 'set' })
  })
  it('sends nothing while the phone is not signed in', async () => {
    const { port, sent } = fakePort({})
    expect(await setManagementClient({ port, session: session(null) }, 'set')).toEqual({ ok: false, noManager: true })
    expect(sent).toEqual([])
  })
  it.each(MC_ERRORS)('reads the refusal %s', async (name) => {
    const code = `hcp/management-client/set:${name}`
    const { port } = fakePort({ [HCP_MANAGEMENT_CLIENT_SET]: refusal(code) })
    expect(await setManagementClient({ port, session: session() }, 'add', { did: PHONE_2 })).toEqual({
      ok: false,
      error: name,
      refused: code,
    })
  })
  it('a VTA that took the task and did not answer says so', async () => {
    const silent = Object.assign(new Error('no answer'), { name: 'VtaNoAnswer' })
    const { port } = fakePort({ [HCP_MANAGEMENT_CLIENT_SET]: silent })
    expect(await setManagementClient({ port, session: session() }, 'set')).toEqual({
      ok: false,
      unreachable: true,
      noAnswer: true,
    })
  })
  it('an answer that is not a store list is unreadable', async () => {
    const { port } = fakePort({ [HCP_MANAGEMENT_CLIENT_SET]: setAnswer({ source: 'config' }) })
    expect(await setManagementClient({ port, session: session() }, 'set')).toEqual({ ok: false, unreadable: true })
  })
})

describe('every action', () => {
  it.each([
    ['add', { did: PHONE_2 }, { did: PHONE_2, action: 'add' }],
    ['remove', { did: PHONE_2 }, { did: PHONE_2, action: 'remove' }],
    ['remove', { did: PHONE_2, compromised: true }, { did: PHONE_2, action: 'remove', compromised: true }],
    ['primary', { did: PHONE_2 }, { did: PHONE_2, action: 'primary' }],
    ['cancelRemoval', { did: PHONE_2 }, { did: PHONE_2, action: 'cancelRemoval' }],
    ['remove', {}, { did: PHONE, action: 'remove' }],
  ] as const)('%s sends exactly its members, valid against the spec', async (action, options, sent) => {
    const { port, sent: log } = fakePort({
      [HCP_MANAGEMENT_CLIENT_SET]: setAnswer({ keys: [key(PHONE, PHONE), key(PHONE_2, PHONE)] }),
    })
    const result = await setManagementClient({ port, session: session() }, action, options)
    expect(result.ok).toBe(true)
    expect(log[0].payload).toEqual(sent)
    expect(setRequest(log[0].payload)).toBe(true)
  })
  it('a compromised mark is never sent with another action', () => {
    expect(managementClientSetPayload({ action: 'add', did: PHONE_2, compromised: true })).toEqual({
      did: PHONE_2,
      action: 'add',
    })
  })
  it('the wait is shown in whole hours, at least one', () => {
    expect(removalHours({ removalDelaySeconds: 86400 })).toBe(24)
    expect(removalHours({ removalDelaySeconds: 60 })).toBe(1)
  })
})

describe('ensure', () => {
  it('names the phone where the VTA names none, with one get and one set', async () => {
    const { port, sent } = fakePort({
      [HCP_MANAGEMENT_CLIENT_GET]: getAnswer(),
      [HCP_MANAGEMENT_CLIENT_SET]: setAnswer(),
    })
    const result = await ensureManagementClient({ port, session: session() })
    expect(result).toMatchObject({ kind: 'listed', set: true, state: { primary: PHONE, source: 'store' } })
    expect(sent.map((s) => s.type)).toEqual([HCP_MANAGEMENT_CLIENT_GET, HCP_MANAGEMENT_CLIENT_SET])
  })
  it('sends no set where the phone is already listed', async () => {
    const { port, sent } = fakePort({
      [HCP_MANAGEMENT_CLIENT_GET]: getAnswer({
        source: 'store',
        managementClient: PHONE_2,
        keys: [key(PHONE_2, PHONE_2), key(PHONE, PHONE_2)],
      }),
    })
    expect(await ensureManagementClient({ port, session: session() })).toMatchObject({ kind: 'listed', set: false })
    expect(sent.map((s) => s.type)).toEqual([HCP_MANAGEMENT_CLIENT_GET])
  })
  it('sends no set where another key is the Management Client (a store list, a lone administrator)', async () => {
    for (const source of ['store', 'soleAdmin']) {
      const { port, sent } = fakePort({
        [HCP_MANAGEMENT_CLIENT_GET]: getAnswer({ source, managementClient: PHONE_2, keys: [key(PHONE_2)] }),
      })
      expect(await ensureManagementClient({ port, session: session() })).toMatchObject({ kind: 'other' })
      expect(sent).toHaveLength(1)
    }
  })
  it('sends no set where the VTA setup names it (the config line is still set)', async () => {
    const { port, sent } = fakePort({
      [HCP_MANAGEMENT_CLIENT_GET]: getAnswer({ source: 'config', managementClient: PHONE_2, keys: [key(PHONE_2)] }),
    })
    expect(await ensureManagementClient({ port, session: session() })).toMatchObject({ kind: 'config' })
    expect(sent).toHaveLength(1)
  })
  it('reports a refused first set with the state it saw', async () => {
    const { port } = fakePort({
      [HCP_MANAGEMENT_CLIENT_GET]: getAnswer(),
      [HCP_MANAGEMENT_CLIENT_SET]: refusal('hcp/management-client/set:fixedByProvider'),
    })
    expect(await ensureManagementClient({ port, session: session() })).toMatchObject({
      kind: 'setFailed',
      failure: { ok: false, error: 'fixedByProvider' },
    })
  })
  it('draws nothing where the tasks are not served, and reports a get that failed', async () => {
    expect(await ensureManagementClient({ port: fakePort({}, []).port, session: session() })).toEqual({
      kind: 'notServed',
    })
    const failed = await ensureManagementClient({
      port: fakePort({ [HCP_MANAGEMENT_CLIENT_GET]: new Error('x') }).port,
      session: session(),
    })
    expect(failed).toEqual({ kind: 'getFailed', failure: { ok: false, unreachable: true } })
  })
})

describe('answers recorded from a real vta-service 0.97.0', () => {
  const live = (name: string) =>
    JSON.parse(readFileSync(join(__dirname, 'fixtures', 'live-0.97.0', `${name}.json`), 'utf8'))

  it('get under a configured line: valid by the schema, and the removals left from an earlier list are not read', () => {
    const answer = live('get-config-stale-store')
    expect(getResponse(answer)).toBe(true)
    expect(answer.pendingRemovals.length).toBeGreaterThan(0)
    expect(answer.keys).toHaveLength(1)
    const state = readManagementClient(answer)
    expect(state?.source).toBe('config')
    expect(state?.keys.map((k) => k.did)).toEqual([answer.managementClient])
    expect(state?.pendingRemovals).toEqual([])
  })

  it('alreadySet naming the caller itself is read as alreadySet, and its details are never used', async () => {
    const recorded = live('set-alreadySet-caller')
    expect(recorded.error.details.current).toBe(recorded.caller)
    const { port } = fakePort({ [HCP_MANAGEMENT_CLIENT_SET]: refusal(recorded.error.code) })
    const result = await setManagementClient({ port, session: session() }, 'remove', { did: recorded.caller })
    expect(result).toMatchObject({ ok: false, error: 'alreadySet' })
    expect(JSON.stringify(result)).not.toContain(recorded.caller)
  })
})
