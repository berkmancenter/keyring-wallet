/**
 * D63's code, the agent-connect flow at 0.2 (bam-4 finding 3; bam-5 R10): read only while the D63 switch is on, with
 * `_m` read to a mediator host and `_n` kept as the agent's own name. With the switch off, 0.2 is refused as before,
 * and 0.1 reads the same either way. The link is built from `vectors/pairing.json`'s, and `_m` is held to
 * `vectors/mediators.json`.
 */
import { readFileSync } from 'fs'
import { join } from 'path'

import { setAgentConnectEnabled } from '../agentConnectFlag'
import { setD63PairingEnabled } from '../d63Flag'
import { pairingLinkFromTrigger } from '../pairing'
import {
  AGENT_CONNECT_FLOW,
  AGENT_CONNECT_MAX_LINK_BYTES,
  readTrigger,
  triggerAction,
  utf8ByteLength,
  type TriggerAccept,
} from '../../trust-tasks/module/triggerLink'

const read = <T>(name: string): T => JSON.parse(readFileSync(join(__dirname, '..', 'vectors', name), 'utf8')) as T

const pairing = read<{ link: { _id: string; _from: string; _m: string; _n: string } }>('pairing.json')
const mediators = read<{
  mediators: Record<string, string>
  links: { _m: string; outcome: 'host' | 'unknownId' | 'malformed'; host?: string }[]
}>('mediators.json')

const now = 1791460800
const { _from: K_T, _id: ID } = pairing.link

/** A link of the vectors' agent, with each fragment member as given (already encoded), in order. */
const link = (version: string, members: string[] = [], exp: number = now + 120) =>
  [
    `https://link.trustoverip.org/t#_from=${K_T}`,
    `_id=${ID}`,
    `_exp=${exp}`,
    `_type=${AGENT_CONNECT_FLOW}/${version}`,
    ...members,
  ].join('&')

const M = `_m=${pairing.link._m}`
const N = `_n=${encodeURIComponent(pairing.link._n)}`
const D63_LINK = link('0.2', [M, N])

const switches = (agentConnect: boolean, d63: boolean) => {
  setAgentConnectEnabled(agentConnect)
  setD63PairingEnabled(d63)
}

afterEach(() => switches(false, false))

describe('with the D63 switch off', () => {
  beforeEach(() => switches(true, false))

  it('a 0.2 code is refused as one this version cannot read, as before', () => {
    expect(readTrigger(D63_LINK, { now })).toEqual({ outcome: 'reject', reason: 'unsupported-version', ui: 'update' })
  })

  it('CONTROL: the same code at 0.1 is read', () => {
    expect(readTrigger(link('0.1', [M, N]), { now })).toMatchObject({ outcome: 'accept', flow: 'agent-connect' })
  })
})

describe('with the D63 switch on', () => {
  beforeEach(() => switches(true, true))

  it("reads a 0.2 code: _m to the mediator's host, _n as the agent's name", () => {
    expect(utf8ByteLength(D63_LINK)).toBeLessThanOrEqual(AGENT_CONNECT_MAX_LINK_BYTES)
    expect(readTrigger(D63_LINK, { now })).toEqual({
      outcome: 'accept',
      via: 'url',
      from: K_T,
      id: ID,
      exp: now + 120,
      flow: 'agent-connect',
      task: { uri: `${AGENT_CONNECT_FLOW}/0.2`, major: 0, minor: 2 },
      ignored: [],
      mediator: mediators.mediators[pairing.link._m],
      agentName: pairing.link._n,
    })
  })

  it('still ignores any other unknown _ member, and the scanner still does not carry the code through', () => {
    const read = readTrigger(link('0.2', ['_x=1', M, '_scope=rwpo', N]), { now })
    expect(read).toMatchObject({ outcome: 'accept', ignored: ['fragment._x', 'fragment._scope'] })
    expect(triggerAction(read)).toEqual({ kind: 'say', ui: 'update' })
  })

  it("is not taken as the fallback's code, which grants with no number", () => {
    const read = readTrigger(D63_LINK, { now }) as TriggerAccept
    expect(pairingLinkFromTrigger(read)).toBeUndefined()
    // CONTROL: the 0.1 code still is.
    const old = readTrigger(link('0.1'), { now }) as TriggerAccept
    expect(pairingLinkFromTrigger(old)).toEqual({ kind: 'fallback', agentDid: K_T, requestId: ID, exp: now + 120 })
  })

  it.each(mediators.links.map((l) => [l._m, l] as const))('_m=%s reads as mediators.json records', (m, l) => {
    const read = readTrigger(link('0.2', [`_m=${encodeURIComponent(m)}`]), { now })
    if (l.outcome === 'host') expect(read).toMatchObject({ outcome: 'accept', mediator: l.host })
    if (l.outcome === 'unknownId') expect(read).toEqual({ outcome: 'reject', reason: 'unknown-mediator', ui: 'update' })
    if (l.outcome === 'malformed') expect(read).toEqual({ outcome: 'reject', reason: 'bad-mediator', ui: 'invalid' })
  })

  it.each([
    ['no _m', link('0.2', [N]), 'missing-mediator'],
    ['an empty _m', link('0.2', ['_m=']), 'bad-mediator'],
    ['_m twice', link('0.2', [M, N, M]), 'repeated-param'],
    ['_n twice', link('0.2', [M, N, N]), 'repeated-param'],
    ['over 251 bytes', link('0.2', [M, `_x=${'a'.repeat(40)}`, N]), 'too-long'],
    ['no expiry', link('0.2', [M]).replace(`&_exp=${now + 120}`, ''), 'missing-exp'],
    ['an expiry over 5 minutes ahead', link('0.2', [M], now + 600), 'exp-too-far'],
    ['an expired code', link('0.2', [M], now - 120), 'expired'],
    ['a contact that is not a did:key', link('0.2', [M]).replace(K_T, 'did:web:agent.example.org'), 'from-not-allowed'],
    ['a version it does not read', link('0.3', [M, N]), 'unsupported-version'],
  ])('refuses a 0.2 code with %s', (_, text, reason) => {
    expect(readTrigger(text, { now })).toMatchObject({ outcome: 'reject', reason })
  })

  it.each([
    ['no _n', [M], undefined],
    ['an _n of spaces only', [M, '_n=%20%20'], undefined],
    ['a long _n, cut to 20 characters', [M, `_n=${'a'.repeat(30)}`], 'a'.repeat(20)],
    ['control and direction characters, dropped', [M, '_n=Bell%07%E2%80%AEname'], 'Bellname'],
    ['a name written with +', [M, '_n=Claude+Code'], 'Claude Code'],
  ])('reads %s', (_, members, agentName) => {
    const read = readTrigger(link('0.2', members), { now }) as TriggerAccept
    expect(read.outcome).toBe('accept')
    expect(read.agentName).toBe(agentName)
    expect('agentName' in read).toBe(agentName !== undefined)
  })
})

describe('a 0.1 code reads the same with the D63 switch on or off', () => {
  it.each([
    ['with no _m or _n', link('0.1')],
    ['with _m and _n, which 0.1 ignores', link('0.1', [M, N])],
    ['with a malformed _m and _m twice, which 0.1 ignores', link('0.1', ['_m=Bad.Host', '_m=zz'])],
  ])('%s', (_, text) => {
    switches(true, false)
    const off = readTrigger(text, { now })
    switches(true, true)
    const on = readTrigger(text, { now })
    expect(on).toEqual(off)
    expect(on).toMatchObject({ outcome: 'accept', task: { minor: 1 } })
    expect(on).not.toHaveProperty('mediator')
    expect(on).not.toHaveProperty('agentName')
  })
})

describe('with agent connect off', () => {
  it('the D63 switch alone does not make the flow known', () => {
    switches(false, true)
    expect(readTrigger(D63_LINK, { now })).toEqual({ outcome: 'reject', reason: 'unknown-flow', ui: 'update' })
  })
})

describe('other flows', () => {
  it('ignore _m and _n with the D63 switch on, as before', () => {
    switches(true, true)
    const signIn =
      'https://link.trustoverip.org/t#_from=did:web:vta.example.org&_id=' +
      `${ID}&_exp=${now + 120}&_type=https://link.trustoverip.org/vti/flow/sign-in/0.1&${M}&${N}`
    const read = readTrigger(signIn, { now })
    expect(read).toMatchObject({ outcome: 'accept', flow: 'sign-in', ignored: ['fragment._m', 'fragment._n'] })
    expect(read).not.toHaveProperty('mediator')
  })
})
