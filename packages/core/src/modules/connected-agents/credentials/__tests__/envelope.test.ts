/**
 * The credential envelope (7.23 brief, part K23-b): the size rule measured in UTF-8 bytes at the memory's cap, the
 * claims-only form, ruling 4's marker, the reader, and the shared vectors (`vectors/credential-envelope.json`,
 * generated independently of `envelope.ts`) rebuilt byte for byte.
 */
import { createHash } from 'crypto'
import { readFileSync } from 'fs'
import { join } from 'path'

import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'

import {
  buildEnvelope,
  type CredentialEnvelope,
  ENVELOPE_TYPE,
  type EnvelopeInput,
  EnvelopePresentationError,
  envelopeText,
  markRevoked,
  MEMORY_VALUE_MAX_BYTES,
  readEnvelope,
  utf8ByteLength,
} from '../envelope'

type Pad = { path: (string | number)[]; char: string; count: number }
interface SizeCase {
  name: string
  input: EnvelopeInput
  pad: Pad
  expect: {
    storedAs?: 'presentation' | 'claimsOnly'
    tooLarge: boolean
    bytes?: number
    characters?: number
    sha256?: string
  }
}
const vectors = JSON.parse(
  readFileSync(join(__dirname, '..', '..', 'vectors', 'credential-envelope.json'), 'utf8')
) as {
  version: number
  rules: Record<string, string>
  full: { input: EnvelopeInput; storedAs: string; bytes: number; text: string }
  claimsOnly: { input: EnvelopeInput; pad: Pad; storedAs: string; bytes: number; text: string }
  sdJwt: { input: EnvelopeInput; storedAs: string; bytes: number; text: string }
  marker: { of: 'full'; at: string; reason: 'revoked' | 'expired'; bytes: number; text: string }
  sizes: SizeCase[]
}

/** The vectors' pad rule: the string at `pad.path` under `presentation` becomes `pad.char` repeated `pad.count` times. */
function expand(input: EnvelopeInput, pad: Pad): EnvelopeInput {
  const out = JSON.parse(JSON.stringify(input)) as EnvelopeInput
  let at = out.presentation as unknown as Record<string | number, unknown>
  for (const p of pad.path.slice(0, -1)) at = at[p] as Record<string | number, unknown>
  at[pad.path[pad.path.length - 1]] = pad.char.repeat(pad.count)
  return out
}

const sizeCase = (name: string): SizeCase => {
  const c = vectors.sizes.find((s) => s.name.startsWith(name))
  if (!c) throw new Error(`no size case "${name}"`)
  return c
}
const built = (c: SizeCase) => buildEnvelope(expand(c.input, c.pad))
const textOf = (r: ReturnType<typeof buildEnvelope>) => {
  if ('tooLarge' in r) throw new Error('too large')
  return r
}
const hex = (s: string) => bytesToHex(sha256(utf8ToBytes(s)))

const b64url = (s: string) => Buffer.from(s, 'utf8').toString('base64url')
const jwt = (payload: Record<string, unknown>) =>
  `${b64url(JSON.stringify({ alg: 'EdDSA', typ: 'dc+sd-jwt' }))}.${b64url(JSON.stringify(payload))}.c2lnbmF0dXJl`
const disclosure = (...d: unknown[]) => b64url(JSON.stringify(d))
/** RFC 9901's digest of a disclosure, by Node's own SHA-256 (not the one envelope.ts uses). */
const digest = (d: string) => createHash('sha256').update(d, 'ascii').digest('base64url')
const KB_JWT = 'eyJhbGciOiJFZERTQSJ9.eyJub25jZSI6Im4ifQ.a2Ita3NpZw'

const dName = disclosure('salt-1', 'name', 'Ana Gonçalves')
const dRole = disclosure('salt-2', 'role', 'member')
const dNationality = disclosure('salt-3', 'PT')
const dStreet = disclosure('salt-4', 'street', 'Rua Augusta 1')
/** In the presentation, but no digest refers to it: not a claim. */
const dUnreferenced = disclosure('salt-9', 'email', 'ana@example.org')
const sdPayload = {
  iss: 'did:key:z6MkIssuer',
  vct: 'https://example.org/membership',
  memberOf: 'Riverside Food Co-op',
  // The third digest is undisclosed (or a decoy): no disclosure in the presentation answers it.
  _sd: [digest(dName), digest(dRole), 'bm90LWRpc2Nsb3NlZC1kaWdlc3QtMDAwMDAwMDAwMDA'],
  _sd_alg: 'sha-256',
  nationalities: [{ '...': digest(dNationality) }, { '...': 'dW5kaXNjbG9zZWQtZWxlbWVudC0wMDAwMDAwMDAwMDA' }],
  address: { country: 'PT', _sd: [digest(dStreet)] },
}

/**
 * A small SD-JWT-VC as `present` would answer it: claims in the clear, two disclosed at the top, one nested, an array
 * element, an unreferenced disclosure, and (unless `kb` is false) a key-binding JWT.
 */
const sdJwtOf = (
  kb = true,
  payload: Record<string, unknown> = sdPayload,
  disclosures = [dName, dRole, dNationality, dStreet, dUnreferenced]
) => [jwt(payload), ...disclosures, kb ? KB_JWT : ''].join('~')
const sdJwt = sdJwtOf()

const sdInput = (disclosed: string[], presentation = sdJwt): EnvelopeInput => ({
  credentialId: 'cred-sd',
  name: 'Co-op membership',
  format: 'sd-jwt-vc',
  issuer: 'did:key:z6MkIssuer',
  presentation,
  disclosed,
  audience: 'did:key:z6MkAgent',
  givenAt: '2026-11-29T09:00:00Z',
  givenFor: 'Booking shifts',
})

describe('the size rule: UTF-8 bytes, at most 65,536', () => {
  it('keeps an envelope of exactly 65,536 bytes whole', () => {
    const r = textOf(built(sizeCase('exactly 65,536 bytes')))
    expect(r.storedAs).toBe('presentation')
    expect(utf8ByteLength(r.text)).toBe(MEMORY_VALUE_MAX_BYTES)
  })

  it('// control: one byte more, 65,537, drops the presentation', () => {
    const c = sizeCase('65,537 bytes')
    const r = textOf(built(c))
    expect(r.storedAs).toBe('claimsOnly')
    expect(JSON.parse(r.text)).not.toHaveProperty('presentation')
    // The whole envelope it was rebuilt from is that one byte over.
    const whole = envelopeText({
      ...(JSON.parse(r.text) as CredentialEnvelope),
      presentation: expand(c.input, c.pad).presentation,
    })
    expect(utf8ByteLength(whole)).toBe(MEMORY_VALUE_MAX_BYTES + 1)
  })

  it('measures a multi-byte value in bytes, not characters', () => {
    const c = sizeCase('a multi-byte claim value')
    const input = expand(c.input, c.pad)
    const r = textOf(buildEnvelope(input))
    expect(r.storedAs).toBe('claimsOnly')
    // The whole envelope is under the cap counted in characters, so only a byte count drops the presentation.
    const whole = envelopeText({ ...(JSON.parse(r.text) as CredentialEnvelope), presentation: input.presentation })
    expect(whole.length).toBeLessThanOrEqual(MEMORY_VALUE_MAX_BYTES)
    expect(utf8ByteLength(whole)).toBeGreaterThan(MEMORY_VALUE_MAX_BYTES)
  })

  it('// control: the same count in ASCII is kept whole', () => {
    const r = textOf(built(sizeCase('the same count in ASCII')))
    expect(r.storedAs).toBe('presentation')
  })

  it('answers tooLarge when even the claims are over the cap, and gives no text', () => {
    expect(built(sizeCase('too large even as claims'))).toEqual({ tooLarge: true })
  })

  it('counts UTF-8 bytes as the VTA does: 2 for é, 3 for €, 4 for an astral character, 3 for a lone surrogate', () => {
    expect(utf8ByteLength('é')).toBe(2)
    expect(utf8ByteLength('€')).toBe(3)
    expect(utf8ByteLength('😀')).toBe(4)
    expect(utf8ByteLength('\ud800')).toBe(3)
    expect(utf8ByteLength('a\udc00b')).toBe(5)
    // control: ASCII is one byte a character, and the encoder Node uses agrees on a mixed text.
    expect(utf8ByteLength('abc')).toBe(3)
    const mixed = 'Ana Gonçalves € 😀 ok'
    expect(utf8ByteLength(mixed)).toBe(Buffer.byteLength(mixed, 'utf8'))
  })
})

describe('the claims: read from the presentation, only those disclosed', () => {
  it('holds only the names in disclosed in the claims-only form', () => {
    const r = textOf(buildEnvelope(expand(vectors.claimsOnly.input, vectors.claimsOnly.pad)))
    expect(r.storedAs).toBe('claimsOnly')
    expect(Object.keys((JSON.parse(r.text) as CredentialEnvelope).claims)).toEqual(vectors.claimsOnly.input.disclosed)
  })

  it('// control: a claim the presentation carries but disclosed does not name is absent', () => {
    // The vectors' subject carries its `id`, which disclosed does not name.
    const subject = (vectors.full.input.presentation as { verifiableCredential: { credentialSubject: object }[] })
      .verifiableCredential[0].credentialSubject
    expect(subject).toHaveProperty('id')
    const claims = (JSON.parse(textOf(buildEnvelope(vectors.full.input)).text) as CredentialEnvelope).claims
    expect(claims).not.toHaveProperty('id')
    // And once named, it is there: the filter is disclosed, nothing else.
    const named = buildEnvelope({ ...vectors.full.input, disclosed: [...vectors.full.input.disclosed, 'id'] })
    expect((JSON.parse(textOf(named).text) as CredentialEnvelope).claims).toHaveProperty('id')
  })

  it("reads an SD-JWT-VC's clear claims and its disclosures, in disclosed's order", () => {
    const env = JSON.parse(textOf(buildEnvelope(sdInput(['role', 'memberOf', 'name']))).text) as CredentialEnvelope
    expect(env.claims).toEqual({ role: 'member', memberOf: 'Riverside Food Co-op', name: 'Ana Gonçalves' })
    expect(Object.keys(env.claims)).toEqual(['role', 'memberOf', 'name'])
    expect(env.presentation).toBe(sdJwt)
  })

  it('// control: an SD-JWT claim not disclosed, its structure and a name it does not carry are absent', () => {
    const env = JSON.parse(textOf(buildEnvelope(sdInput(['name', '_sd', '_sd_alg', 'nonce', 'missing']))).text)
    expect(env.claims).toEqual({ name: 'Ana Gonçalves' })
  })

  it('resolves SD-JWT digests at every depth, as the agent is shown them, and leaves out what no digest names', () => {
    const env = JSON.parse(
      textOf(buildEnvelope(sdInput(['nationalities', 'address', 'email', 'street']))).text
    ) as CredentialEnvelope
    // The nested disclosure stays under address, the array element replaces its digest, the undisclosed one is gone;
    // the unreferenced disclosure (email) and the nested name (street) are not top-level claims.
    expect(env.claims).toEqual({ nationalities: ['PT'], address: { country: 'PT', street: 'Rua Augusta 1' } })
    // control: without its disclosures in the presentation, only what is in the clear is left.
    const bare = sdJwtOf(true, sdPayload, [])
    const env2 = JSON.parse(textOf(buildEnvelope(sdInput(['nationalities', 'address', 'name'], bare))).text)
    expect(env2.claims).toEqual({ nationalities: [], address: { country: 'PT' } })
  })

  it('reads the last disclosure of an SD-JWT with no key-binding JWT', () => {
    const noKb = sdJwtOf(false, sdPayload, [dRole, dName])
    expect(noKb.endsWith(`~${dName}~`)).toBe(true)
    const env = JSON.parse(textOf(buildEnvelope(sdInput(['role', 'name'], noKb))).text) as CredentialEnvelope
    expect(env.claims).toEqual({ role: 'member', name: 'Ana Gonçalves' })
    // control: with a key-binding JWT after it, the same.
    const withKb = sdJwtOf(true, sdPayload, [dRole, dName])
    expect(JSON.parse(textOf(buildEnvelope(sdInput(['role', 'name'], withKb))).text).claims).toEqual(env.claims)
  })

  it('keeps a claim named __proto__ as a claim, not a prototype', () => {
    const input: EnvelopeInput = {
      ...vectors.full.input,
      presentation: JSON.parse(
        '{"verifiableCredential":{"credentialSubject":{"__proto__":{"polluted":true},"role":"member"}}}'
      ) as Record<string, unknown>,
      disclosed: ['__proto__', 'role'],
    }
    const text = textOf(buildEnvelope(input)).text
    expect(text).toContain('"claims":{"__proto__":{"polluted":true},"role":"member"}')
    // control: nothing reached Object's prototype.
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('refuses a presentation it cannot read as its format, by throwing EnvelopePresentationError', () => {
    const bad: [EnvelopeInput['format'], EnvelopeInput['presentation']][] = [
      ['sd-jwt-vc', { not: 'text' }],
      ['sd-jwt-vc', 'only.a.jwt'],
      ['sd-jwt-vc', `${jwt({ a: 1 })}~not base64!~`],
      ['sd-jwt-vc', `${jwt({ a: 1 })}~${disclosure('salt')}~`],
      ['sd-jwt-vc', `${jwt({ a: 1 })}~${disclosure('salt', 7, 'x')}~`],
      ['sd-jwt-vc', `${b64url('{}')}.${b64url('[1]')}.sig~`],
      ['sd-jwt-vc', sdJwtOf(true, { ...sdPayload, _sd_alg: 'sha-512' })],
      ['sd-jwt-vc', sdJwtOf(true, { ...sdPayload, _sd: 'not a list' })],
      // A digest used twice (in two objects, so no name collides), a disclosure of the wrong kind for its place, a
      // disclosed name already in the clear.
      ['sd-jwt-vc', sdJwtOf(true, { ...sdPayload, address: { _sd: [digest(dName)] } })],
      ['sd-jwt-vc', sdJwtOf(true, { ...sdPayload, _sd: [digest(dNationality)] })],
      ['sd-jwt-vc', sdJwtOf(true, { ...sdPayload, name: 'Clear Name' })],
      ['eddsa-jcs-2022', '{not json'],
      ['eddsa-jcs-2022', { verifiableCredential: [] }],
      ['eddsa-jcs-2022', { verifiableCredential: [{ credentialSubject: {} }, { credentialSubject: {} }] }],
      ['eddsa-jcs-2022', { verifiableCredential: { credentialSubject: [{}, {}] } }],
    ]
    for (const [format, presentation] of bad)
      expect(() => buildEnvelope({ ...vectors.full.input, format, presentation })).toThrow(EnvelopePresentationError)
    // control: the same shapes, well formed, build.
    expect(() => buildEnvelope(sdInput(['name']))).not.toThrow()
    expect(() =>
      buildEnvelope({ ...vectors.full.input, presentation: JSON.stringify(vectors.full.input.presentation) })
    ).not.toThrow()
    expect(() =>
      buildEnvelope({
        ...vectors.full.input,
        presentation: { verifiableCredential: { credentialSubject: [{ role: 'm' }] } },
      })
    ).not.toThrow()
  })
})

describe("ruling 4's marker", () => {
  const live = JSON.parse(vectors.full.text) as CredentialEnvelope
  // Each value as the text carries it, quoted: the credential's name may contain one ("Riverside Food Co-op membership").
  const claimValues = Object.values(live.claims).map((v) => JSON.stringify(v))

  it('holds no claim value and no presentation', () => {
    const text = envelopeText(markRevoked(live, '2026-12-03T08:15:00Z', 'revoked'))
    for (const v of claimValues) expect(text).not.toContain(v)
    expect(JSON.parse(text)).toMatchObject({ claims: {}, revoked: { at: '2026-12-03T08:15:00Z', reason: 'revoked' } })
    expect(JSON.parse(text)).not.toHaveProperty('presentation')
  })

  it('// control: the live envelope does hold them', () => {
    expect(claimValues.length).toBeGreaterThan(0)
    for (const v of claimValues) expect(vectors.full.text).toContain(v)
  })

  it('keeps the credentialId, name, audience and givenAt, and drops validUntil and status', () => {
    const m = markRevoked(live, '2026-12-03T08:15:00Z', 'expired')
    expect(m).toMatchObject({
      credentialId: live.credentialId,
      name: live.name,
      audience: live.audience,
      givenAt: live.givenAt,
      revoked: { reason: 'expired' },
    })
    expect(m).not.toHaveProperty('validUntil')
    expect(m).not.toHaveProperty('status')
  })
})

describe('readEnvelope', () => {
  it("answers frame 46's state: a live envelope valid, a marker by its reason", () => {
    expect(readEnvelope(vectors.full.text)).toMatchObject({ ok: true, state: 'valid' })
    expect(readEnvelope(vectors.claimsOnly.text)).toMatchObject({ ok: true, state: 'valid' })
    expect(readEnvelope(vectors.marker.text)).toMatchObject({ ok: true, state: 'revoked' })
    const expired = envelopeText(markRevoked(JSON.parse(vectors.full.text), '2027-11-01T00:00:00Z', 'expired'))
    expect(readEnvelope(expired)).toMatchObject({ ok: true, state: 'expired' })
  })

  it('reads a live envelope past its validUntil as expired, given now', () => {
    expect(readEnvelope(vectors.full.text, new Date('2027-11-01T00:00:01Z'))).toMatchObject({ state: 'expired' })
    // control: up to that instant it is valid.
    expect(readEnvelope(vectors.full.text, new Date('2027-11-01T00:00:00Z'))).toMatchObject({ state: 'valid' })
  })

  it('accepts only its type and version, with exactly its fields', () => {
    const env = JSON.parse(vectors.full.text) as Record<string, unknown>
    const marker = JSON.parse(vectors.marker.text) as Record<string, unknown>
    const t = (o: unknown) => JSON.stringify(o)
    expect(readEnvelope('not json')).toEqual({ ok: false, reason: 'notJson' })
    expect(readEnvelope('[]')).toEqual({ ok: false, reason: 'notEnvelope' })
    expect(readEnvelope('"plain text"')).toEqual({ ok: false, reason: 'notEnvelope' })
    expect(readEnvelope(t({ ...env, type: 'keyring/credential' }))).toEqual({ ok: false, reason: 'notEnvelope' })
    expect(readEnvelope(t({ ...env, version: 2 }))).toEqual({ ok: false, reason: 'unsupportedVersion' })
    expect(readEnvelope(t({ ...env, version: '1' }))).toEqual({ ok: false, reason: 'unsupportedVersion' })
    const malformed = [
      { ...env, extra: true },
      { ...env, credentialId: 7 },
      { ...env, givenFor: undefined },
      { ...env, format: 'jwt-vc' },
      { ...env, claims: [] },
      { ...env, presentation: 5 },
      { ...env, validUntil: 1 },
      { ...env, validUntil: 'never' },
      { ...env, validUntil: '2027-13-45T00:00:00Z' },
      { ...env, givenAt: 'yesterday' },
      // Real times to Date.parse, but with no offset: read as local time or as UTC depending on the form, so the
      // instant would depend on the phone's time zone. Only the ISO pattern refuses them.
      { ...env, validUntil: '2027-11-01T00:00:00' },
      { ...env, validUntil: '2027-11-01' },
      { ...env, givenAt: '2026-11-29T09:00:00' },
      { ...marker, revoked: { at: '2026-12-03', reason: 'revoked' } },
      { ...env, status: 'valid' },
      { ...marker, claims: { name: 'x' } },
      { ...marker, presentation: 'x' },
      { ...marker, validUntil: '2027-11-01T00:00:00Z' },
      { ...marker, status: {} },
      { ...marker, revoked: { at: 'soon', reason: 'revoked' } },
      { ...marker, revoked: { at: '2026-12-03T08:15:00Z', reason: 'deleted' } },
      { ...marker, revoked: { at: '2026-12-03T08:15:00Z', reason: 'revoked', by: 'agent' } },
      { ...marker, revoked: true },
    ]
    for (const o of malformed) expect(readEnvelope(t(o))).toEqual({ ok: false, reason: 'malformed' })
    // control: the unaltered envelope and marker are read.
    expect(readEnvelope(t(env)).ok).toBe(true)
    expect(readEnvelope(t(marker)).ok).toBe(true)
    expect(env.type).toBe(ENVELOPE_TYPE)
  })
})

describe('the shared vectors (vectors/credential-envelope.json), rebuilt by envelope.ts', () => {
  it('is the version this reader knows, with the cases it was made for', () => {
    expect(vectors.version).toBe(1)
    // A file cut short would pass the loop below on fewer cases: the count is part of the check.
    expect(vectors.sizes).toHaveLength(5)
    expect(vectors.rules.measure).toMatch(/UTF-8 byte length.*65536/)
  })

  it('rebuilds the full envelope byte for byte', () => {
    const r = textOf(buildEnvelope(vectors.full.input))
    expect(r).toEqual({ text: vectors.full.text, storedAs: vectors.full.storedAs })
    expect(utf8ByteLength(r.text)).toBe(vectors.full.bytes)
  })

  it('rebuilds the claims-only envelope byte for byte', () => {
    const r = textOf(buildEnvelope(expand(vectors.claimsOnly.input, vectors.claimsOnly.pad)))
    expect(r).toEqual({ text: vectors.claimsOnly.text, storedAs: vectors.claimsOnly.storedAs })
    expect(utf8ByteLength(r.text)).toBe(vectors.claimsOnly.bytes)
  })

  it('rebuilds the SD-JWT-VC envelope byte for byte, its digests resolved at every depth', () => {
    const r = textOf(buildEnvelope(vectors.sdJwt.input))
    expect(r).toEqual({ text: vectors.sdJwt.text, storedAs: vectors.sdJwt.storedAs })
    expect(utf8ByteLength(r.text)).toBe(vectors.sdJwt.bytes)
    expect(readEnvelope(vectors.sdJwt.text)).toMatchObject({ ok: true, state: 'valid' })
    // control: the generator's own reading, written out. The nested and array-element disclosures are resolved, the
    // undisclosed digests and the disclosure no digest names are left out, and a named but undisclosed claim is absent.
    expect((JSON.parse(vectors.sdJwt.text) as CredentialEnvelope).claims).toEqual({
      name: 'Ana Gonçalves',
      memberOf: 'Riverside Food Co-op',
      role: 'member',
      address: { country: 'PT', street: 'Rua Augusta 1' },
      nationalities: ['PT'],
    })
    expect(vectors.sdJwt.input.disclosed).toContain('birthdate')
  })

  it('rebuilds the marker byte for byte', () => {
    const m = markRevoked(JSON.parse(vectors.full.text), vectors.marker.at, vectors.marker.reason)
    expect(envelopeText(m)).toBe(vectors.marker.text)
    expect(utf8ByteLength(vectors.marker.text)).toBe(vectors.marker.bytes)
  })

  it.each(vectors.sizes.map((c) => [c.name, c] as const))('size case: %s', (_name, c) => {
    const r = built(c)
    if (c.expect.tooLarge) {
      expect(r).toEqual({ tooLarge: true })
      return
    }
    const { text, storedAs } = textOf(r)
    expect(storedAs).toBe(c.expect.storedAs)
    expect(utf8ByteLength(text)).toBe(c.expect.bytes)
    expect(text).toHaveLength(c.expect.characters as number)
    expect(hex(text)).toBe(c.expect.sha256)
  })
})
