/**
 * The credential envelope (docs/briefs/2026-11-29-agent-connect-7.23.md, part K23-b; the plan's §3.15 step (4)): the
 * JSON text Keyring writes with `vta/memory/put/0.3` under `credential/<id>` in an agent's memory when the owner gives
 * the agent a credential, and the marker it overwrites that item with once the credential is revoked or expired
 * (ruling 4's interim (a)).
 *
 * - `buildEnvelope` makes the text from the presentation the VTA's `vault/credentials/present/0.1` answered and the
 *   claim names it says it `disclosed`. The size rule is the memory's own: the UTF-8 byte length of the text, as
 *   `vta/memory/put/0.3` measures a value (`ValueMeasure::Utf8Text`), at most {@link MEMORY_VALUE_MAX_BYTES}. Over it,
 *   the envelope is rebuilt without `presentation` (`storedAs: 'claimsOnly'`); still over it, `{ tooLarge: true }`.
 * - `claims` are read from that presentation (an SD-JWT-VC's issuer-signed JWT and its disclosures, or a Data
 *   Integrity presentation's `credentialSubject`), limited to the names in `disclosed`, in `disclosed`'s order (as
 *   JSON text orders an object's keys: an integer-like name, which no claim name is expected to be, would come first).
 *   The presentation itself is kept as `present` answered it (a Data Integrity presentation given as JSON text stays
 *   text), so the envelope's copy is the agent's exact copy.
 *   Decided in the brief: the values come from the presentation, never from the phone's own copy, so the envelope says
 *   exactly what the agent was shown.
 * - `readEnvelope` accepts only this `type` and `version` and answers the item's state for frame 46. The fourth state
 *   frame 46 draws, `changed` (ruling 6), is the reconcile's (K23-d): it compares a digest of what Keyring wrote, which
 *   an envelope cannot carry about itself.
 * - `markRevoked` makes ruling 4's marker: no presentation, no claim value.
 *
 * The field order of the text is fixed (that of {@link CredentialEnvelope}), so the same input always gives the same
 * bytes. The cases the agent-connect plugin reads (C23-a) are in `vectors/credential-envelope.json`, generated
 * independently of this file by `scripts/agent-connect/credential_envelope_vectors.py`.
 *
 * Its input is limited upstream: at VTI-Fig `bf35b6787`, `present` refuses a credential whose subject is a persona the
 * VTA holds (VTI-45 in `docs/VTI_UPSTREAM_FINDINGS.md`), so until that is fixed the give only reaches this module
 * for a `did:key` subject. The vectors' subjects are `did:key`s for that reason, and do not cover a persona-subject card.
 *
 * Pure: no storage, no network, no clock (every time is an input).
 *
 * @module connected-agents/credentials/envelope
 */

import { sha256 } from '@noble/hashes/sha2.js'
import { utf8ToBytes } from '@noble/hashes/utils.js'

/** The envelope's `type`. */
export const ENVELOPE_TYPE = 'keyring/credential-copy'

/** The one envelope version this module writes and reads. */
export const ENVELOPE_VERSION = 1

/** `vta/memory/put/0.3`'s cap on a value: 64 KiB of UTF-8 text (§3.15, "Memory is a text store"). */
export const MEMORY_VALUE_MAX_BYTES = 65_536

/** The two formats `vault/credentials/present/0.1` presents (the brief's fact 3). */
export type EnvelopeFormat = 'sd-jwt-vc' | 'eddsa-jcs-2022'

/** Why a marker was written (ruling 4). */
export type MarkReason = 'revoked' | 'expired'

export type CredentialEnvelope = {
  type: typeof ENVELOPE_TYPE
  version: typeof ENVELOPE_VERSION
  /** The vault credential's id. */
  credentialId: string
  /** The credential's display name at the give (inert text). */
  name: string
  format: EnvelopeFormat
  /** The issuer DID. */
  issuer: string
  /** The presentation `present` answered: the SD-JWT-VC's compact text, or the Data Integrity presentation. Absent in the claims-only form and in a marker. */
  presentation?: string | Record<string, unknown>
  /** The disclosed claims, name to value. `{}` in a marker. */
  claims: Record<string, unknown>
  /** The credential's own end of validity, ISO 8601. */
  validUntil?: string
  /** Its status reference, as the credential carries it. */
  status?: Record<string, unknown>
  /** The agent DID it was presented to. */
  audience: string
  /** ISO 8601. */
  givenAt: string
  /** The owner's "What it's for" (ruling 8). */
  givenFor: string
  /** Ruling 4's marker: when set, there is no presentation and `claims` is `{}`. */
  revoked?: { at: string; reason: MarkReason }
}

/** What `buildEnvelope` needs: the give's facts and `present`'s answer (`{ presentation, disclosed }`). */
export interface EnvelopeInput {
  credentialId: string
  name: string
  format: EnvelopeFormat
  issuer: string
  /** `present`'s `presentation`: the compact SD-JWT-VC, or the Data Integrity presentation (an object, or its JSON text). */
  presentation: string | Record<string, unknown>
  /** `present`'s `disclosed`: the claim names. */
  disclosed: readonly string[]
  validUntil?: string
  status?: Record<string, unknown>
  audience: string
  givenAt: string
  givenFor: string
}

export type BuildResult = { text: string; storedAs: 'presentation' | 'claimsOnly' } | { tooLarge: true }

/**
 * A presentation that cannot be read as its format says: not an SD-JWT-VC's compact form, a disclosure that is not
 * base64url JSON, or a Data Integrity presentation with no credential subject. Thrown by `buildEnvelope`, never
 * written: what the give flow tells the owner then is K23-c's (the brief's mapping has no row for it).
 */
export class EnvelopePresentationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EnvelopePresentationError'
  }
}

/** What frame 46 draws for an item it can read (`changed` is the reconcile's, see the module header). */
export type EnvelopeState = 'valid' | MarkReason

export type ReadResult =
  | { ok: true; envelope: CredentialEnvelope; state: EnvelopeState }
  | { ok: false; reason: 'notJson' | 'notEnvelope' | 'unsupportedVersion' | 'malformed' }

/** The UTF-8 byte length of `text`, as the VTA measures a memory value. A lone surrogate counts as U+FFFD (3 bytes). */
export function utf8ByteLength(text: string): number {
  let bytes = 0
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c < 0x80) bytes += 1
    else if (c < 0x800) bytes += 2
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4
        i++
      } else bytes += 3
    } else bytes += 3
  }
  return bytes
}

/** The envelope's text: compact JSON, fields in {@link CredentialEnvelope}'s order, absent ones omitted. */
export function envelopeText(envelope: CredentialEnvelope): string {
  const ordered: Record<string, unknown> = {
    type: envelope.type,
    version: envelope.version,
    credentialId: envelope.credentialId,
    name: envelope.name,
    format: envelope.format,
    issuer: envelope.issuer,
    presentation: envelope.presentation,
    claims: envelope.claims,
    validUntil: envelope.validUntil,
    status: envelope.status,
    audience: envelope.audience,
    givenAt: envelope.givenAt,
    givenFor: envelope.givenFor,
    revoked: envelope.revoked && { at: envelope.revoked.at, reason: envelope.revoked.reason },
  }
  for (const key of Object.keys(ordered)) if (ordered[key] === undefined) delete ordered[key]
  return JSON.stringify(ordered)
}

/**
 * Builds the envelope `vta/memory/put/0.3` writes. The whole envelope if its text fits the cap; else the claims-only
 * form; else `{ tooLarge: true }`, and nothing is to be written.
 *
 * @throws EnvelopePresentationError if the presentation cannot be read as `input.format`
 */
export function buildEnvelope(input: EnvelopeInput): BuildResult {
  const base: CredentialEnvelope = {
    type: ENVELOPE_TYPE,
    version: ENVELOPE_VERSION,
    credentialId: input.credentialId,
    name: input.name,
    format: input.format,
    issuer: input.issuer,
    presentation: input.presentation,
    claims: disclosedClaims(input.format, input.presentation, input.disclosed),
    validUntil: input.validUntil,
    status: input.status,
    audience: input.audience,
    givenAt: input.givenAt,
    givenFor: input.givenFor,
  }
  const whole = envelopeText(base)
  if (utf8ByteLength(whole) <= MEMORY_VALUE_MAX_BYTES) return { text: whole, storedAs: 'presentation' }
  const claimsOnly = envelopeText({ ...base, presentation: undefined })
  if (utf8ByteLength(claimsOnly) <= MEMORY_VALUE_MAX_BYTES) return { text: claimsOnly, storedAs: 'claimsOnly' }
  return { tooLarge: true }
}

/**
 * Ruling 4's marker for a given credential now revoked or expired: the same `credentialId`, `name`, `audience` and
 * `givenAt` (and the `format`, `issuer` and `givenFor` the type requires), no `presentation`, `claims` `{}`, and
 * `revoked` set. `validUntil` and `status` are dropped too: the marker says the credential is gone, and carries
 * nothing to use. Write it with {@link envelopeText}.
 */
export function markRevoked(envelope: CredentialEnvelope, at: string, reason: MarkReason): CredentialEnvelope {
  return {
    type: ENVELOPE_TYPE,
    version: ENVELOPE_VERSION,
    credentialId: envelope.credentialId,
    name: envelope.name,
    format: envelope.format,
    issuer: envelope.issuer,
    claims: {},
    audience: envelope.audience,
    givenAt: envelope.givenAt,
    givenFor: envelope.givenFor,
    revoked: { at, reason },
  }
}

const FIELDS = new Set([
  'type',
  'version',
  'credentialId',
  'name',
  'format',
  'issuer',
  'presentation',
  'claims',
  'validUntil',
  'status',
  'audience',
  'givenAt',
  'givenFor',
  'revoked',
])
const REQUIRED_TEXT = ['credentialId', 'name', 'issuer', 'audience', 'givenAt', 'givenFor'] as const
const FORMATS: readonly string[] = ['sd-jwt-vc', 'eddsa-jcs-2022']
const REASONS: readonly string[] = ['revoked', 'expired']

/**
 * Reads a memory item's text as an envelope. Only `type` {@link ENVELOPE_TYPE} at `version` 1, with exactly the fields
 * of {@link CredentialEnvelope}, is accepted: the item may have been rewritten by the agent (ruling 6), so nothing
 * else is taken for one. A marker is `revoked` or `expired` by its reason; a live envelope is `expired` when `now` is
 * given and is past its `validUntil`, else `valid`.
 */
export function readEnvelope(text: string, now?: Date): ReadResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'notJson' }
  }
  if (!isPlainObject(parsed) || parsed.type !== ENVELOPE_TYPE) return { ok: false, reason: 'notEnvelope' }
  if (parsed.version !== ENVELOPE_VERSION) return { ok: false, reason: 'unsupportedVersion' }
  if (!isWellFormed(parsed)) return { ok: false, reason: 'malformed' }
  const envelope = parsed as unknown as CredentialEnvelope
  if (envelope.revoked) return { ok: true, envelope, state: envelope.revoked.reason }
  const until = envelope.validUntil === undefined ? NaN : Date.parse(envelope.validUntil)
  const state = now && !Number.isNaN(until) && now.getTime() > until ? 'expired' : 'valid'
  return { ok: true, envelope, state }
}

function isWellFormed(o: Record<string, unknown>): boolean {
  if (Object.keys(o).some((k) => !FIELDS.has(k))) return false
  if (REQUIRED_TEXT.some((k) => typeof o[k] !== 'string')) return false
  if (typeof o.format !== 'string' || !FORMATS.includes(o.format)) return false
  if (!isPlainObject(o.claims)) return false
  if (o.presentation !== undefined && typeof o.presentation !== 'string' && !isPlainObject(o.presentation)) return false
  if (o.validUntil !== undefined && !isIsoTime(o.validUntil)) return false
  if (!isIsoTime(o.givenAt)) return false
  if (o.status !== undefined && !isPlainObject(o.status)) return false
  if (o.revoked === undefined) return true
  const r = o.revoked
  if (!isPlainObject(r) || Object.keys(r).length !== 2 || !isIsoTime(r.at)) return false
  if (typeof r.reason !== 'string' || !REASONS.includes(r.reason)) return false
  // A marker carries nothing to use and nothing markRevoked drops: anything more in one is not Keyring's.
  return (
    o.presentation === undefined &&
    o.validUntil === undefined &&
    o.status === undefined &&
    Object.keys(o.claims).length === 0
  )
}

/** An ISO 8601 date and time with its offset (`2026-11-29T09:00:00Z`, fractions and `+01:00` allowed), and a real one. */
function isIsoTime(v: unknown): boolean {
  return (
    typeof v === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(v) &&
    !Number.isNaN(Date.parse(v))
  )
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** The claims the presentation carries, limited to `disclosed`, in its order. A name it does not carry is left out. */
function disclosedClaims(
  format: EnvelopeFormat,
  presentation: string | Record<string, unknown>,
  disclosed: readonly string[]
): Record<string, unknown> {
  const carried = format === 'sd-jwt-vc' ? sdJwtClaims(presentation) : dataIntegrityClaims(presentation)
  const entries: [string, unknown][] = []
  for (const name of disclosed) if (carried.has(name)) entries.push([name, carried.get(name)])
  // Object.fromEntries defines own properties, so a claim named `__proto__` stays a claim.
  return Object.fromEntries(entries)
}

/**
 * An SD-JWT-VC's claims as the presentation shows them (RFC 9901 §7.1 steps 3 to 5, without the signature check):
 * the issuer-signed JWT's payload with each digest in an `_sd` list replaced by its disclosure's `name: value`, and
 * each `{ "...": digest }` array element by its disclosure's value, at every depth. A digest no disclosure in the
 * presentation answers (undisclosed, or a decoy) is left out; a disclosure no digest refers to is not a claim. The
 * top-level names are the claims `disclosed` names. Only `_sd_alg` `sha-256` (the default) is read.
 */
function sdJwtClaims(presentation: string | Record<string, unknown>): Map<string, unknown> {
  if (typeof presentation !== 'string') throw new EnvelopePresentationError('an sd-jwt-vc presentation is text')
  const parts = presentation.split('~')
  const jwt = parts[0].split('.')
  if (parts.length < 2 || jwt.length !== 3) throw new EnvelopePresentationError('not a compact SD-JWT')
  const payload = decodeJson(jwt[1], 'the issuer-signed JWT payload')
  if (!isPlainObject(payload)) throw new EnvelopePresentationError('the issuer-signed JWT payload is not an object')
  if (payload._sd_alg !== undefined && payload._sd_alg !== 'sha-256')
    throw new EnvelopePresentationError('only _sd_alg sha-256 is read')
  // The parts between the JWT and the last `~`; the last part is empty or the key-binding JWT.
  const byDigest = new Map<string, unknown[]>()
  for (const part of parts.slice(1, -1)) {
    if (part === '') continue
    const disclosure = decodeJson(part, 'a disclosure')
    if (!Array.isArray(disclosure) || (disclosure.length !== 2 && disclosure.length !== 3))
      throw new EnvelopePresentationError('a disclosure is not an array of two or three')
    if (disclosure.length === 3 && typeof disclosure[1] !== 'string')
      throw new EnvelopePresentationError('a disclosure names no claim')
    byDigest.set(base64UrlEncode(sha256(utf8ToBytes(part))), disclosure)
  }
  const resolved = resolveSd(payload, byDigest, new Set()) as Record<string, unknown>
  return new Map(Object.entries(resolved))
}

/** Replaces the digests in `value` by the disclosures they name (see `sdJwtClaims`); each digest is used once. */
function resolveSd(value: unknown, byDigest: Map<string, unknown[]>, used: Set<string>): unknown {
  const take = (digest: unknown, kind: 2 | 3): unknown[] | undefined => {
    if (typeof digest !== 'string') throw new EnvelopePresentationError('a digest is not text')
    const disclosure = byDigest.get(digest)
    if (!disclosure) return undefined
    if (used.has(digest)) throw new EnvelopePresentationError('a digest appears twice')
    if (disclosure.length !== kind) throw new EnvelopePresentationError('a disclosure of the wrong kind for its place')
    used.add(digest)
    return disclosure
  }
  if (Array.isArray(value)) {
    const out: unknown[] = []
    for (const el of value) {
      if (isPlainObject(el) && Object.keys(el).length === 1 && '...' in el) {
        const d = take(el['...'], 2)
        if (d) out.push(resolveSd(d[1], byDigest, used))
      } else out.push(resolveSd(el, byDigest, used))
    }
    return out
  }
  if (!isPlainObject(value)) return value
  const entries: [string, unknown][] = []
  for (const [k, v] of Object.entries(value))
    if (k !== '_sd' && k !== '_sd_alg') entries.push([k, resolveSd(v, byDigest, used)])
  if (value._sd !== undefined) {
    if (!Array.isArray(value._sd)) throw new EnvelopePresentationError('_sd is not a list')
    for (const digest of value._sd) {
      const d = take(digest, 3)
      if (!d) continue
      const name = d[1] as string
      if (name === '_sd' || name === '...' || entries.some(([k]) => k === name))
        throw new EnvelopePresentationError('a disclosure names a claim already there')
      entries.push([name, resolveSd(d[2], byDigest, used)])
    }
  }
  return Object.fromEntries(entries)
}

/** A Data Integrity presentation's claims: its one credential's `credentialSubject` (an object, or a list of one). */
function dataIntegrityClaims(presentation: string | Record<string, unknown>): Map<string, unknown> {
  let vp: unknown = presentation
  if (typeof presentation === 'string') {
    try {
      vp = JSON.parse(presentation)
    } catch {
      throw new EnvelopePresentationError('the presentation is not JSON')
    }
  }
  if (!isPlainObject(vp)) throw new EnvelopePresentationError('the presentation is not an object')
  const vcs = Array.isArray(vp.verifiableCredential) ? vp.verifiableCredential : [vp.verifiableCredential]
  if (vcs.length !== 1 || !isPlainObject(vcs[0]))
    throw new EnvelopePresentationError('the presentation does not hold exactly one credential')
  const subjects = vcs[0].credentialSubject
  const subject = Array.isArray(subjects) && subjects.length === 1 ? subjects[0] : subjects
  if (!isPlainObject(subject)) throw new EnvelopePresentationError('the credential has no single credentialSubject')
  return new Map(Object.entries(subject))
}

function decodeJson(b64url: string, what: string): unknown {
  try {
    return JSON.parse(utf8Decode(base64UrlDecode(b64url)))
  } catch {
    throw new EnvelopePresentationError(`${what} is not base64url JSON`)
  }
}

/**
 * An unpadded base64url (RFC 4648 §5) segment of JSON (a JWT's payload, an SD-JWT disclosure), parsed; undefined when
 * it is not one. Credo's `TypedArrayEncoder.fromBase64` refuses unpadded input, which is how a JWT writes it.
 */
export function base64UrlJson(segment: string): unknown {
  try {
    return JSON.parse(utf8Decode(base64UrlDecode(segment)))
  } catch {
    return undefined
  }
}

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

/** Bytes to unpadded base64url (RFC 4648 §5), as an SD-JWT digest is written. */
function base64UrlEncode(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0)
    const chars = i + 2 < bytes.length ? 4 : i + 1 < bytes.length ? 3 : 2
    for (let j = 0; j < chars; j++) out += B64URL[(n >> (18 - 6 * j)) & 63]
  }
  return out
}

/** Unpadded base64url (RFC 4648 §5) to bytes; throws on any other character or an impossible length. */
function base64UrlDecode(s: string): Uint8Array {
  if (s.length % 4 === 1) throw new Error('bad length')
  const out = new Uint8Array(Math.floor((s.length * 3) / 4))
  let bits = 0
  let acc = 0
  let n = 0
  for (const ch of s) {
    const v = B64URL.indexOf(ch)
    if (v < 0) throw new Error('bad character')
    acc = (acc << 6) | v
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out[n++] = (acc >> bits) & 0xff
    }
  }
  return out.subarray(0, n)
}

/** Strict UTF-8 to text; throws on a malformed sequence. */
function utf8Decode(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i]
    let cp: number
    let len: number
    if (b < 0x80) [cp, len] = [b, 1]
    else if (b >= 0xc2 && b < 0xe0) [cp, len] = [b & 0x1f, 2]
    else if (b >= 0xe0 && b < 0xf0) [cp, len] = [b & 0x0f, 3]
    else if (b >= 0xf0 && b < 0xf5) [cp, len] = [b & 0x07, 4]
    else throw new Error('bad UTF-8')
    if (i + len > bytes.length) throw new Error('bad UTF-8')
    for (let j = 1; j < len; j++) {
      const c = bytes[i + j]
      if ((c & 0xc0) !== 0x80) throw new Error('bad UTF-8')
      cp = (cp << 6) | (c & 0x3f)
    }
    if ((len === 3 && (cp < 0x800 || (cp >= 0xd800 && cp <= 0xdfff))) || (len === 4 && (cp < 0x10000 || cp > 0x10ffff)))
      throw new Error('bad UTF-8')
    out += String.fromCodePoint(cp)
    i += len
  }
  return out
}
