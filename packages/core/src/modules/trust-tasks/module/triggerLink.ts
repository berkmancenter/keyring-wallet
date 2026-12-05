/**
 * triggerLink — reading a one-scan trigger link (a community sign-in, an
 * agent claim) offline, and choosing how to reach its sender from the
 * sender's verified DID document.
 *
 * Written to the reading order of the VTI trigger-link chapter
 * (dtgwg-vti-spec PR #58, `spec/07a-links.md`) and Keyring's own
 * `docs/specs/keyring-qr-and-links.md` (keyring-wallet #354), and ported from
 * the reference reader that passes every one of that spec's vectors
 * (keyring-wallet `tsp-reference/ref-21-trigger-link-reader`).
 *
 * Pure: no network, no storage, and the text is never logged or echoed — a
 * rejection carries only an outcome, a reason and the class of words to show.
 * Nothing in the link is trusted for where to send anything: endpoints come
 * from the sender's DID document (`selectService`, `serviceEndpointOfType`).
 *
 * @module trust-tasks/module/triggerLink
 */

import { isAgentConnectEnabled } from '../../connected-agents/agentConnectFlag'
import { isD63PairingEnabled } from '../../connected-agents/d63Flag'
import { readMediator } from '../../connected-agents/pairClaim/mediators'

import { isSharedConnectEnabled, isSharedConnectLabelEnabled } from './sharedConnectFlag'
import { isVtaAskEnabled, VTA_ASK_TRIGGER_FLOW } from './vtaAskFlow'

/**
 * Trigger-link sign-in is switched on: the scanner sends a sign-in code to the
 * sign-in screen. Off, the scanner answers every trigger link with "This code
 * needs a newer version of the app." as it did before (vtiLinks), and nothing
 * reaches the claim step. An agent without sign-in signing (VTI #1997) is
 * told apart on screen: "Your agent needs an update" (agentNeedsUpdate).
 */
export const TRIGGER_LINK_SIGN_IN = true

/** Whether trigger-link sign-in is on. A function, so a test can turn it on. */
export const triggerLinkSignInEnabled = (): boolean => TRIGGER_LINK_SIGN_IN

/** The names a trigger link reserves in its fragment. */
const RESERVED = ['_from', '_id', '_exp', '_type']

/** Where the text came from. It never changes the result; it is kept for the caller's record. */
export type TriggerChannel = 'scan' | 'deeplink' | 'paste'

/**
 * The five things a person can be told about a trigger link they cannot use
 * (or, for `pass-on`, that it is not one of these at all and goes to the
 * scanner's other handlers unchanged).
 */
export type TriggerUi = 'update' | 'expired' | 'unreachable' | 'invalid' | 'pass-on'

/** The words for each, as the spec gives them. `pass-on` has none: nothing is said. */
export const TRIGGER_UI_MESSAGES: Record<Exclude<TriggerUi, 'pass-on'>, string> = {
  update: 'This code needs a newer version of the app.',
  expired: 'This code has expired. Get a new one.',
  unreachable: "This service can't be reached from your wallet.",
  invalid: "This code can't be used.",
}

/** The same words as localization keys, for a screen that can translate. */
export const TRIGGER_UI_MESSAGE_KEYS: Record<Exclude<TriggerUi, 'pass-on'>, string> = {
  update: 'Scan.TriggerLinkUpdate',
  expired: 'Scan.TriggerLinkExpired',
  unreachable: 'Scan.TriggerLinkUnreachable',
  invalid: 'Scan.TriggerLinkInvalid',
}

/** A flow this reader knows by its type URI (without the version segment). */
export type TriggerFlow = {
  /** A plain label, returned on accept. */
  flow: string
  typeBase: string
  /** A draft flow accepts only the listed MINORs; a stable one any MINOR of a listed MAJOR. */
  status: 'draft' | 'stable'
  expRequired: boolean
  /** The DID methods (`did:webvh`, …) the flow accepts as its contact, or any. */
  allowedVidTypes: string[] | 'any'
  supported: Record<string, number[] | 'any'>
  /** Whether Keyring carries the flow through. A known flow it does not is answered `update`. */
  implemented?: boolean
  testOnly?: boolean
  /** A tighter link length than the reader's, in code points. Over it the link is `too-long`. */
  maxLinkLength?: number
  /** The furthest `_exp` may lie ahead of now, in seconds. Beyond it (plus skew) the link is refused `exp-too-far`. */
  maxLifetimeSeconds?: number
  /** A link budget in UTF-8 bytes (the producer limit for a QR at level M). Over it the link is `too-long`. */
  maxLinkBytes?: number
  /** Whether the flow reads `_label`, the sender's name for itself ("which VTA?", vtaAskFlow.ts). */
  readsLabel?: boolean
  /**
   * Whether the flow reads `_c`, the sender's word for what it is: only `_c=site` (a website) means anything
   * ("which VTA?", vtaAskFlow.ts). Read on a link that names the flow, as `_label` is.
   */
  readsSite?: boolean
  /**
   * Whether what this flow allows (a `did:peer` sender, reading `_label`) applies only to a link that names this flow
   * in its `_type`. Every other link is then read exactly as if this flow were not listed.
   */
  ownLinksOnly?: boolean
}

export type TriggerConfig = {
  /** Now, in seconds since the epoch. */
  now?: number
  /** Allowance for the phone's clock, in seconds. */
  skew?: number
  maxLinkLength?: number
  /** Schemes besides https that are this wallet's own (`keyring`). */
  aliasSchemes?: string[]
  flows?: TriggerFlow[]
}

/** The flow types the spec names, resolved against the host it proposes for path-form types. */
export const TRIGGER_LINK_HOST = 'link.trustoverip.org'
export const SIGN_IN_FLOW = `https://${TRIGGER_LINK_HOST}/vti/flow/sign-in`
export const VTA_CLAIM_FLOW = `https://${TRIGGER_LINK_HOST}/vti/flow/vta-claim`
/** Proposed in dtgwg-vti-spec#86; not in the VTI links specification yet. Read only behind a developer flag. */
export const SHARED_CONNECT_FLOW = `https://${TRIGGER_LINK_HOST}/vti/flow/shared-connect`

/**
 * The flow's own link budget, in code points (the proposal in #86). Tighter
 * than the reader's 1,536 so a link stays scannable as a QR code.
 */
export const SHARED_CONNECT_MAX_LINK_LENGTH = 1000

/**
 * The longest a shared-connect link may claim to live, in seconds: 7 days for
 * a link that travels (a code shown in person is 10 minutes in the proposal,
 * but the reader is not told the channel reliably, so only the larger cap is
 * enforced). `_exp` further out than this, allowing for clock skew, is refused.
 */
export const SHARED_CONNECT_MAX_LIFETIME_SECONDS = 7 * 24 * 60 * 60

/** The longest `_label` kept, in characters, after sanitising. */
export const SHARED_CONNECT_LABEL_MAX = 64

/**
 * The shared-connect flow, as this reader takes it: a `did:peer` contact
 * (numalgo 2 or long-form 4, checked in `fromProblem`), an expiry required
 * and capped, a draft 0.1.
 */
export const SHARED_CONNECT_TRIGGER_FLOW: TriggerFlow = {
  flow: 'shared-connect',
  typeBase: SHARED_CONNECT_FLOW,
  status: 'draft',
  expRequired: true,
  allowedVidTypes: ['did:peer'],
  supported: { '0': [1] },
  implemented: true,
  maxLinkLength: SHARED_CONNECT_MAX_LINK_LENGTH,
  maxLifetimeSeconds: SHARED_CONNECT_MAX_LIFETIME_SECONDS,
}

/**
 * Agent connect's P0 fallback (docs/plans/agent-connect-plan.md §3.2): the agent's session shows its throwaway
 * `did:key` `K_t` as `_from`. The type URI is Keyring's proposal (ledger AC-16), not registered; read only behind
 * the agent-connect developer flag.
 */
export const AGENT_CONNECT_FLOW = `https://${TRIGGER_LINK_HOST}/vti/flow/agent-connect`

/** The producer limit for a link shown as a QR at level M (VTI-LNK-081), in bytes: the fallback link is held to it. */
export const AGENT_CONNECT_MAX_LINK_BYTES = 251

/** The one lifetime agent connect uses for a code (VTI-LNK-100): 5 minutes. */
export const AGENT_CONNECT_MAX_LIFETIME_SECONDS = 300

/**
 * The fallback flow, as this reader takes it: a `did:key` contact, an expiry required and at most 5 minutes ahead,
 * at most 251 bytes, a draft 0.1. Not carried through by the scanner (`implemented: false`): only the connect
 * screen reads it, inside "Connect an agent" (step 7.7). The VTA's own `auth/oob` link is the sign-in flow and is
 * not held to the byte limit here: TODO(0.1(h)) once its length with a real VTA DID is measured.
 */
export const AGENT_CONNECT_TRIGGER_FLOW: TriggerFlow = {
  flow: 'agent-connect',
  typeBase: AGENT_CONNECT_FLOW,
  status: 'draft',
  expRequired: true,
  allowedVidTypes: ['did:key'],
  supported: { '0': [1] },
  implemented: false,
  maxLinkBytes: AGENT_CONNECT_MAX_LINK_BYTES,
  maxLifetimeSeconds: AGENT_CONNECT_MAX_LIFETIME_SECONDS,
}

/**
 * D63 pairing's code (docs/plans/agent-connect-plan/2026-12-01-bam-4.md finding 3): the same flow at 0.2, which adds
 * `_m` (the mediator both sides meet on) and `_n` (the agent's own name). Read only while the D63 developer switch is
 * on; with it off, 0.2 is refused as before.
 */
export const AGENT_CONNECT_D63_MINOR = 2

/** The agent-connect flow with D63's 0.2 read as well as 0.1. Same limits: 251 bytes, 5 minutes, a `did:key`. */
export const AGENT_CONNECT_D63_TRIGGER_FLOW: TriggerFlow = {
  ...AGENT_CONNECT_TRIGGER_FLOW,
  supported: { '0': [1, AGENT_CONNECT_D63_MINOR] },
}

/** The most of `_n` kept, in characters (bam-5 R10). */
export const AGENT_NAME_MAX = 20

/** A string's length in UTF-8 bytes, counted without an encoder. */
export function utf8ByteLength(text: string): number {
  let bytes = 0
  for (const ch of text) {
    const cp = ch.codePointAt(0) as number
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4
  }
  return bytes
}

/**
 * What Keyring reads. Sign-in is the one flow it carries through; an agent
 * claim is known, so it is read and then answered `update` rather than
 * "can't be used". `keyring:` is the app's own scheme, which `isTriggerLink`
 * already claims.
 */
export const KEYRING_TRIGGER_CONFIG: TriggerConfig = {
  skew: 60,
  maxLinkLength: 1536,
  aliasSchemes: ['keyring'],
  flows: [
    {
      flow: 'sign-in',
      typeBase: SIGN_IN_FLOW,
      status: 'draft',
      expRequired: true,
      // did:webs: a SEDI community's members sign in by its did:webs (the SEDI VTC).
      allowedVidTypes: ['did:webvh', 'did:web', 'did:webs'],
      supported: { '0': [1] },
      implemented: true,
    },
    {
      flow: 'vta-claim',
      typeBase: VTA_CLAIM_FLOW,
      status: 'draft',
      expRequired: true,
      allowedVidTypes: ['did:webvh', 'did:web'],
      supported: { '0': [1] },
      // An agent host's one-scan setup (vtaClaim.ts).
      implemented: true,
    },
  ],
}

/**
 * The config a reader uses when none is passed: {@link KEYRING_TRIGGER_CONFIG}
 * plus the shared-connect flow while its developer flag is on. With the flag
 * off the flow is unknown and its links are answered `update`, as before.
 */
export function activeTriggerConfig(): TriggerConfig {
  const extra = [
    ...(isSharedConnectEnabled() ? [SHARED_CONNECT_TRIGGER_FLOW] : []),
    ...(isAgentConnectEnabled()
      ? [isD63PairingEnabled() ? AGENT_CONNECT_D63_TRIGGER_FLOW : AGENT_CONNECT_TRIGGER_FLOW]
      : []),
    ...(isVtaAskEnabled() ? [VTA_ASK_TRIGGER_FLOW] : []),
  ]
  if (extra.length === 0) return KEYRING_TRIGGER_CONFIG
  return { ...KEYRING_TRIGGER_CONFIG, flows: [...(KEYRING_TRIGGER_CONFIG.flows ?? []), ...extra] }
}

export type TriggerAccept = {
  outcome: 'accept'
  via: 'url'
  from: string
  id: string
  exp: number | null
  flow: string | null
  task: { uri: string; major: number; minor: number } | null
  /** `fragment.<name>` for each unknown name that begins with `_`, in document order. */
  ignored: string[]
  /**
   * `_label`, sanitised ({@link sanitizeLabel}): for a shared-connect link while the label flag is on, and for a
   * flow that reads one ("which VTA?", vtaAskFlow.ts). Unverified: the sender wrote it, and nothing vouches for it.
   */
  label?: string
  /**
   * `_c=site`, for a flow that reads `_c` ({@link TriggerFlow.readsSite}): the sender says it is a website. Exactly one
   * `_c` whose value is `site`; any other value, or a second `_c`, and it is absent. Unverified, as `label` is.
   */
  site?: true
  /**
   * `_m` read to the mediator's host (bam-5 R10), only for an agent-connect 0.2 link. The phone signs in there and names
   * it in its claim (R11).
   */
  mediator?: string
  /**
   * `_n`, sanitised and cut to {@link AGENT_NAME_MAX} characters, only for an agent-connect 0.2 link that has one. The
   * agent's own name: nothing vouches for it, and with none the screen says "An agent" (R10).
   */
  agentName?: string
}

export type TriggerReject = { outcome: 'reject'; reason: string; ui: TriggerUi }

export type TriggerResult = TriggerAccept | TriggerReject

/** The class of words for each reason a link is refused. Anything not listed is `invalid`. */
const UI_FOR_REASON: Record<string, TriggerUi> = {
  'unsupported-vid': 'update',
  'unknown-flow': 'update',
  'unsupported-version': 'update',
  // bam-5 R10: "This code uses a mediator your Keyring doesn't know. Update Keyring."
  'unknown-mediator': 'update',
  expired: 'expired',
  'no-common-transport': 'unreachable',
  'not-ours': 'pass-on',
}

const reject = (reason: string): TriggerReject => ({
  outcome: 'reject',
  reason,
  ui: UI_FOR_REASON[reason] ?? 'invalid',
})

/**
 * WHATWG form parsing. URLSearchParams is exactly that parser: it splits on
 * `&`, skips empty sequences, splits at the first `=`, turns `+` into a space
 * and percent-decodes once, leaving a malformed `%` as written.
 */
const parseForm = (text: string): [string, string][] => [...new URLSearchParams(text).entries()]

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/**
 * The host rules, for a host already lower-cased and with any address
 * spelling refused (`readHost`): a public DNS name of two or more labels,
 * never an IP address or a local name.
 */
export function hostMeetsRules(host: string): boolean {
  if (!host || host.length > 253 || host.endsWith('.')) return false
  if (host.startsWith('[')) return false
  const labels = host.split('.')
  if (labels.length < 2) return false
  if (!labels.every((label) => LABEL.test(label))) return false
  // A last label of digits only also refuses every IPv4 address.
  if (/^[0-9]+$/.test(labels[labels.length - 1])) return false
  if (host === 'localhost' || host.endsWith('.localhost')) return false
  if (host.endsWith('.local') || host.endsWith('.home.arpa')) return false
  return true
}

/**
 * The host of a raw authority (no userinfo, no port), read off the string, never through the platform's `URL`:
 * React Native's `hostname` (0.81, Libraries/Blob/URL.js:134-136) is a bare capture of the text, not lower-cased,
 * not percent-decoded, `\` left in, so on a phone `LINK.TRUSTOVERIP.ORG` was refused and `1.2.3.0x4` passed as a
 * name, while Node's WHATWG `URL` decoded `%`, mapped Unicode and read `\` as `/`. Only printable ASCII is read
 * (what WHATWG would decode or map first is refused); it is lower-cased; a last label WHATWG would read as a number
 * (digits, or `0x` hex) makes it an IPv4 address and is refused. Undefined when the host does not meet the host rules.
 */
export function readHost(authority: string): string | undefined {
  if (!/^[\x21-\x7e]*$/.test(authority)) return undefined
  const host = authority.toLowerCase()
  if (/^(?:0x[0-9a-f]*|[0-9]+)$/.test(host.slice(host.lastIndexOf('.') + 1))) return undefined
  return hostMeetsRules(host) ? host : undefined
}

/** The parsed host of a raw authority, or undefined when it has userinfo, a port, or fails the host rules. */
function parseAuthority(authority: string): string | undefined {
  if (authority.includes('@') || authority.startsWith('[') || authority.includes(':')) return undefined
  return readHost(authority)
}

const IDCHAR = '(?:[A-Za-z0-9._-]|%[0-9A-Fa-f]{2})'
const DID_CORE = new RegExp(`^did:([a-z0-9]+):((?:${IDCHAR}*:)*${IDCHAR}+)$`)
const SEGMENT = new RegExp(`^${IDCHAR}+$`)

/** DID Core syntax (W3C DID 1.0 §3.1). */
export const isDid = (value: string): boolean => DID_CORE.test(value)

/** Method-specific syntax for the methods this reader reads. */
const METHOD_SYNTAX: Record<string, (msid: string) => boolean> = {
  webvh: (msid) => {
    const segments = msid.split(':')
    return (
      segments.length >= 2 && /^[A-Za-z0-9]{1,64}$/.test(segments[0]) && segments.slice(1).every((s) => SEGMENT.test(s))
    )
  },
  web: (msid) => msid.split(':').every((s) => SEGMENT.test(s)),
  // did:webs (a SEDI community's sign-in code): `<host>[%3Aport][:path…]:<AID>`, the AID a qb64 prefix (base64url,
  // 44 characters or more), as sedi/webs/identifier.ts parses it. Only sign-in takes it (KEYRING_TRIGGER_CONFIG).
  webs: (msid) => {
    const segments = msid.split(':')
    return (
      segments.length >= 2 &&
      segments.every((s) => SEGMENT.test(s)) &&
      /^[A-Za-z0-9_-]{44,}$/.test(segments[segments.length - 1])
    )
  },
  key: (msid) => /^z[1-9A-HJ-NP-Za-km-z]+$/.test(msid),
}

/**
 * Why a `did:peer` method-specific id cannot be used as a shared-connect
 * contact. Numalgo 2 is `2` followed by `.`-separated elements, each a purpose
 * letter and its encoded value; numalgo 4 must be the long form (`4`, a hash,
 * `:`, the encoded document), the only form that resolves offline. Numalgo 0,
 * 1 and the short form of 4 are well-formed but unreadable here:
 * `unsupported-vid`. Anything else is `bad-from`.
 */
function peerNumalgoProblem(msid: string): 'unsupported-vid' | 'bad-from' | undefined {
  const numalgo = msid.charAt(0)
  if (numalgo === '2') {
    return /^2(?:\.[ADEISVX][A-Za-z0-9_-]+)+$/.test(msid) ? undefined : 'bad-from'
  }
  if (numalgo === '4') {
    if (/^4z[1-9A-HJ-NP-Za-km-z]+:z[1-9A-HJ-NP-Za-km-z]+$/.test(msid)) return undefined
    return /^4z[1-9A-HJ-NP-Za-km-z]+$/.test(msid) ? 'unsupported-vid' : 'bad-from'
  }
  if (numalgo === '0' || numalgo === '1')
    return /^[01]z[1-9A-HJ-NP-Za-km-z]+$/.test(msid) ? 'unsupported-vid' : 'bad-from'
  return 'bad-from'
}

/** Why the contact cannot be read, or undefined when it reads. */
function fromProblem(value: string, readsPeer: boolean): string | undefined {
  // Agent names are reserved, and refused before any syntax check.
  if (value.includes('/@')) return 'unsupported-vid'
  if (value === '') return 'bad-from'
  if (!value.startsWith('did:')) {
    // Some other kind of identifier: one this version cannot read, so `update`.
    return 'unsupported-vid'
  }
  const m = DID_CORE.exec(value)
  if (!m) return 'bad-from'
  // `did:peer` is read only when a flow in the config takes it (shared-connect, behind its flag): otherwise it is a
  // method this version cannot read, as before.
  if (m[1] === 'peer' && readsPeer) return peerNumalgoProblem(m[2])
  const syntax = METHOD_SYNTAX[m[1]]
  if (!syntax) return 'unsupported-vid'
  return syntax(m[2]) ? undefined : 'bad-from'
}

/**
 * Make a sender-written display name safe to show: Unicode-normalised, control, format (including the bidirectional
 * overrides and zero-width characters), private-use and tag code points removed, every kind of space turned into one
 * plain space and runs of them collapsed, then cut to {@link SHARED_CONNECT_LABEL_MAX} code points. Returns
 * undefined when nothing is left. It is still unverified text: the screen says so, and nothing logs it.
 */
export function sanitizeLabel(raw: string, max: number = SHARED_CONNECT_LABEL_MAX): string | undefined {
  const out: string[] = []
  for (const ch of String(raw).normalize('NFC')) {
    const cp = ch.codePointAt(0) as number
    const isSpace =
      cp === 0x20 ||
      cp === 0xa0 ||
      cp === 0x1680 ||
      (cp >= 0x2000 && cp <= 0x200a) ||
      cp === 0x202f ||
      cp === 0x205f ||
      cp === 0x3000 ||
      cp === 0x09 ||
      cp === 0x0a ||
      cp === 0x0d
    if (isSpace) {
      out.push(' ')
      continue
    }
    const dropped =
      cp <= 0x1f ||
      (cp >= 0x7f && cp <= 0x9f) ||
      cp === 0xad ||
      cp === 0x061c ||
      cp === 0x180e ||
      (cp >= 0x200b && cp <= 0x200f) ||
      (cp >= 0x2028 && cp <= 0x202e) ||
      (cp >= 0x2060 && cp <= 0x206f) ||
      (cp >= 0xd800 && cp <= 0xdfff) ||
      (cp >= 0xe000 && cp <= 0xf8ff) ||
      cp === 0xfeff ||
      (cp >= 0xfff9 && cp <= 0xfffb) ||
      cp === 0xfffe ||
      cp === 0xffff ||
      (cp >= 0xe0000 && cp <= 0xe007f) ||
      cp >= 0xf0000
    if (!dropped) out.push(ch)
  }
  const collapsed = out.join('').replace(/ {2,}/g, ' ').trim()
  const cut = [...collapsed].slice(0, max).join('').trim()
  return cut === '' ? undefined : cut
}

const B64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

/** A handle is 16 to 32 bytes as canonical unpadded base64url: one spelling per handle. */
function idIsValid(id: string): boolean {
  if (!/^[A-Za-z0-9_-]{22,43}$/.test(id)) return false
  const rem = id.length % 4
  if (rem === 1) return false
  const last = B64URL.indexOf(id[id.length - 1])
  if (rem === 2) return (last & 0b1111) === 0
  if (rem === 3) return (last & 0b11) === 0
  return true
}

/** `_exp`: 0, or a decimal integer with no leading zero, at most 2^53-1. */
function parseExp(text: string): number | undefined {
  if (!/^(?:0|[1-9][0-9]*)$/.test(text)) return undefined
  // Any integer above 2^53-1 parses to at least 2^53, so the comparison holds.
  const value = Number(text)
  return value > Number.MAX_SAFE_INTEGER ? undefined : value
}

const VERSION = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/

type ParsedType = { uri: string; base: string; path: string; host: string; major: number; minor: number }

/**
 * The host and path of an absolute `scheme://host/path` URI, read off the string. Never `new URL(...).pathname`:
 * React Native's URL (0.81, Libraries/Blob/URL.js) appends `/` to a URL with no `?` or `#`, so on a phone the
 * pathname of `https://host/vti/flow/shared-connect` is `/vti/flow/shared-connect/` while jest's (Node's) has no
 * trailing `/`. The WP9 live run (2026-11-07) caught a link built that way carrying `_type=…/shared-connect//0.1`.
 *
 * For Keyring's own flow URIs (a flow's `typeBase`, always lower-case, no userinfo, no port), where it reads what
 * Node's `URL` reads (`host`, `pathname`). The `_type` a link carries is not read here but by `parseType`, with
 * its own grammar. Not Node's exact reading: for a URI with no path Node's `pathname` is `/` and this gives `''`
 * (which `parseType`, whose paths all begin with `/`, never equals: the safe side).
 */
export function uriHostAndPath(uri: string): { host: string; path: string } | undefined {
  const m = /^([A-Za-z]+:\/\/)([^/]+)(\/.*)?$/.exec(uri)
  return m ? { host: m[2], path: m[3] ?? '' } : undefined
}

/** `_type`: an absolute https URI, or a path resolved against the link's host. The last segment is MAJOR.MINOR. */
function parseType(value: string, linkHost: string): ParsedType | undefined {
  let uri: string
  if (value.startsWith('/')) {
    // Exactly one leading `/`, a restricted alphabet (no `%`, `?` or `#`), no
    // dot segments. Never normalised into shape.
    if (value.startsWith('//')) return undefined
    if (!/^[A-Za-z0-9\-._~/]+$/.test(value)) return undefined
    if (
      value
        .slice(1)
        .split('/')
        .some((s) => s === '.' || s === '..')
    )
      return undefined
    // Against https and the link's own host, whatever the link's scheme.
    uri = `https://${linkHost}${value}`
  } else {
    if (!/^https:\/\/[^/?#]+\/[^?#]*$/i.test(value)) return undefined
    if (!/^[A-Za-z0-9\-._~:/@!$&'()*+,;=%]+$/.test(value)) return undefined
    if (/%(?![0-9A-Fa-f]{2})/.test(value)) return undefined
    uri = value
  }
  const m = /^([A-Za-z]+:\/\/)([^/]+)(\/.*)$/.exec(uri)
  if (!m) return undefined
  const [, , host, fullPath] = m
  const cut = fullPath.lastIndexOf('/')
  const version = VERSION.exec(fullPath.slice(cut + 1))
  if (!version) return undefined
  return {
    uri,
    base: uri.slice(0, uri.length - (fullPath.length - cut)),
    path: fullPath.slice(0, cut),
    host,
    major: Number(version[1]),
    minor: Number(version[2]),
  }
}

function versionAccepted(flow: TriggerFlow, major: number, minor: number): boolean {
  const minors = flow.supported[String(major)]
  if (minors === undefined) return false
  if (minors === 'any') return flow.status !== 'draft'
  return minors.includes(minor)
}

/**
 * Read a trigger link, stopping at the first thing wrong with it. Nothing is
 * sent and nothing is logged; an accept says who sent it, its handle, its
 * expiry and its flow, and a reject says only why and which words to show.
 */
export function readTrigger(
  rawText: string,
  options: { channel?: TriggerChannel; now?: number; config?: TriggerConfig } = {}
): TriggerResult {
  const config = options.config ?? activeTriggerConfig()
  const now = options.now ?? config.now ?? Math.floor(Date.now() / 1000)
  const aliasSchemes = (config.aliasSchemes ?? []).map((s) => s.toLowerCase())
  const skew = config.skew ?? 60
  const flows = config.flows ?? []

  // 1. Trim ASCII whitespace; the length counts code points.
  const text = String(rawText).replace(/^[\t\n\f\r ]+|[\t\n\f\r ]+$/g, '')
  if ([...text].length > (config.maxLinkLength ?? 1536)) return reject('too-long')

  // 2. The scheme, then whether the text carries a trigger at all.
  const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*):\/\//.exec(text)
  const scheme = schemeMatch?.[1].toLowerCase()
  if (!schemeMatch || !scheme || !(scheme === 'https' || scheme === 'http' || aliasSchemes.includes(scheme))) {
    return reject('not-ours')
  }
  const hashAt = text.indexOf('#')
  const fragment = hashAt === -1 ? '' : text.slice(hashAt + 1)
  const beforeHash = hashAt === -1 ? text : text.slice(0, hashAt)
  const queryAt = beforeHash.indexOf('?')
  const query = queryAt === -1 ? '' : beforeHash.slice(queryAt + 1)
  const pairs = parseForm(fragment)
  const hasReserved = (ps: [string, string][]) => ps.some(([name]) => RESERVED.includes(name))
  if (!hasReserved(pairs)) {
    // The query is read only to say "a trigger in the wrong place"; nothing in it is used.
    return reject(hasReserved(parseForm(query)) ? 'query-form' : 'not-ours')
  }
  if (scheme === 'http') return reject('insecure-scheme')

  // 3. No control character, space or DEL anywhere, and only one `#`.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000- \u007f]/.test(text) || fragment.includes('#')) return reject('bad-grammar')

  // 4. No userinfo, no port, and a host that meets the host rules.
  const afterScheme = text.slice(schemeMatch[0].length)
  const authorityEnd = afterScheme.search(/[/?#]/)
  const linkHost = parseAuthority(authorityEnd === -1 ? afterScheme : afterScheme.slice(0, authorityEnd))
  if (!linkHost) return reject('bad-authority')

  // 5. Each reserved name at most once, compared after decoding.
  const fields: Record<string, string> = {}
  const ignored: string[] = []
  // The flow this link names, read ahead (step 8 checks it fully). A flow marked `ownLinksOnly` changes how a link is
  // read (a did:peer sender, a name) only when the link names it, so every other link reads as if it were not listed.
  const typeValue = pairs.find(([name]) => name === '_type')?.[1]
  const namedBase = typeValue !== undefined ? parseType(typeValue, linkHost)?.base : undefined
  const applies = (f: TriggerFlow) => !f.ownLinksOnly || f.typeBase === namedBase
  // `_label` is read for shared-connect behind its label switch, and for a link naming a flow that reads one.
  const sharedLabel = isSharedConnectLabelEnabled()
  const readLabel = sharedLabel || flows.some((f) => f.readsLabel === true && applies(f))
  let rawLabel: string | undefined
  // `_c` is read only for a link naming a flow that reads it; on any other it is ignored, as before.
  const readSite = flows.some((f) => f.readsSite === true && applies(f))
  const rawSite: string[] = []
  // `_m` and `_n` are read only on an agent-connect 0.2 link, and the flow is not known yet: kept here, used at step 8a.
  const d63Params: [string, string][] = []
  for (const [name, value] of pairs) {
    if (name === '_label' && readLabel) {
      if (rawLabel !== undefined) return reject('repeated-param')
      rawLabel = value
    } else if (name === '_c' && readSite) {
      rawSite.push(value)
    } else if (RESERVED.includes(name)) {
      if (name in fields) return reject('repeated-param')
      fields[name] = value
    } else if (name.startsWith('_')) {
      if (name === '_m' || name === '_n') d63Params.push([name, value])
      ignored.push(`fragment.${name}`)
    }
  }

  // 6. The contact.
  if (!('_from' in fields)) return reject('missing-from')
  const readsPeer = flows.some(
    (f) => applies(f) && f.allowedVidTypes !== 'any' && f.allowedVidTypes.includes('did:peer')
  )
  const problem = fromProblem(fields._from, readsPeer)
  if (problem) return reject(problem)

  // 7. The handle and the expiry.
  if (!('_id' in fields) || !idIsValid(fields._id)) return reject('bad-id')
  let exp: number | null = null
  if ('_exp' in fields) {
    const parsed = parseExp(fields._exp)
    if (parsed === undefined) return reject('bad-exp')
    exp = parsed
  }

  // 8. The flow: its grammar, its host, whether it is known, its version.
  let flow: TriggerFlow | undefined
  let task: TriggerAccept['task'] = null
  if ('_type' in fields) {
    const type = parseType(fields._type, linkHost)
    if (!type) return reject('bad-type')
    flow = flows.find((f) => f.typeBase === type.base)
    if (!flow) {
      // A flow Keyring knows, served from another host: "update the app" would
      // be wrong, as no version of it reads that.
      const samePath = flows.some((f) => {
        const base = uriHostAndPath(f.typeBase)
        return base !== undefined && base.path === type.path && base.host !== type.host
      })
      return reject(samePath ? 'wrong-host' : 'unknown-flow')
    }
    if (!versionAccepted(flow, type.major, type.minor)) return reject('unsupported-version')
    if (flow.maxLinkLength !== undefined && [...text].length > flow.maxLinkLength) return reject('too-long')
    if (flow.maxLinkBytes !== undefined && utf8ByteLength(text) > flow.maxLinkBytes) return reject('too-long')
    task = { uri: type.uri, major: type.major, minor: type.minor }
  }

  // 8a. D63's members (bam-4 finding 3, bam-5 R10), on an agent-connect 0.2 link only. `_m` must be there: without it
  // the phone has no mediator to meet the agent on. On any other link both stay ignored, as before.
  let d63: { mediator: string; agentName?: string } | undefined
  if (flow?.typeBase === AGENT_CONNECT_FLOW && task?.major === 0 && task.minor === AGENT_CONNECT_D63_MINOR) {
    const m = d63Params.filter(([name]) => name === '_m').map(([, value]) => value)
    const n = d63Params.filter(([name]) => name === '_n').map(([, value]) => value)
    if (m.length > 1 || n.length > 1) return reject('repeated-param')
    if (m.length === 0) return reject('missing-mediator')
    const mediator = readMediator(m[0])
    if (mediator.kind === 'unknownId') return reject('unknown-mediator')
    if (mediator.kind === 'malformed') return reject('bad-mediator')
    const agentName = n.length === 1 ? sanitizeLabel(n[0], AGENT_NAME_MAX) : undefined
    d63 = { mediator: mediator.host, ...(agentName ? { agentName } : {}) }
    ignored.splice(0, ignored.length, ...ignored.filter((name) => name !== 'fragment._m' && name !== 'fragment._n'))
  }

  // 9. The flow's own rules for the contact and the expiry.
  if (flow) {
    const allowed = flow.allowedVidTypes
    if (allowed !== 'any' && !allowed.includes(`did:${fields._from.split(':')[1]}`)) return reject('from-not-allowed')
    if (flow.expRequired && exp === null) return reject('missing-exp')
  }

  // 10. The expiry, allowing for the phone's clock.
  if (exp !== null && exp + skew <= now) return reject('expired')
  if (flow?.maxLifetimeSeconds !== undefined && exp !== null && exp - skew > now + flow.maxLifetimeSeconds) {
    return reject('exp-too-far')
  }

  const takesLabel =
    (flow?.flow === SHARED_CONNECT_TRIGGER_FLOW.flow && sharedLabel) || (flow !== undefined && flow.readsLabel === true)
  if (rawLabel !== undefined && !takesLabel) ignored.push('fragment._label')
  const takesSite = flow !== undefined && flow.readsSite === true
  if (rawSite.length > 0 && !takesSite) ignored.push('fragment._c')

  return {
    outcome: 'accept',
    via: 'url',
    from: fields._from,
    id: fields._id,
    exp,
    flow: flow ? flow.flow : null,
    task,
    ignored,
    // `_label` belongs to the shared-connect flow and to a flow that reads one; on any other it is unread.
    ...(takesLabel && rawLabel !== undefined && sanitizeLabel(rawLabel) ? { label: sanitizeLabel(rawLabel) } : {}),
    // `_c=site`, once, on a flow that reads `_c`: the sender's word that it is a website.
    ...(takesSite && rawSite.length === 1 && rawSite[0] === 'site' ? { site: true as const } : {}),
    ...(d63 ?? {}),
  }
}

/**
 * What Keyring does with a read link: carry a flow it implements through, or
 * say one of the five things. A link with no flow named, or a known flow
 * Keyring does not carry through yet (an agent claim), is `update`.
 */
export function triggerAction(
  result: TriggerResult,
  config: TriggerConfig = activeTriggerConfig()
): { kind: 'proceed'; flow: string; trigger: TriggerAccept } | { kind: 'say'; ui: TriggerUi } {
  if (result.outcome === 'reject') return { kind: 'say', ui: result.ui }
  const flow = (config.flows ?? []).find((f) => f.flow === result.flow)
  if (!flow?.implemented) return { kind: 'say', ui: 'update' }
  return { kind: 'proceed', flow: flow.flow, trigger: result }
}

/** A DID document as transport selection reads it: verified or not, and its services. */
export type SelectionDocument = {
  verified: boolean
  /** A service's `type` is a string, or an array of strings in a resolved document. */
  services?: { id?: string; type: string | string[]; endpoint?: unknown; serviceEndpoint?: unknown }[]
}

export type SelectionConfig = {
  serviceTypeToBinding?: Record<string, string>
  consumer?: { supported?: string[]; preference?: string[] }
}

/** Keyring reaches a sign-in's community over the Trust Task HTTPS binding only, for now. */
export const KEYRING_SELECTION: SelectionConfig = {
  serviceTypeToBinding: { TrustTaskHTTPS: 'https' },
  consumer: { supported: ['https'], preference: ['https'] },
}

export type SelectionResult =
  | { outcome: 'select'; binding: string; endpoint: string; source: 'did-document'; sent: false }
  | { outcome: 'no-common-transport'; sent: false; ui: 'unreachable' }
  | { outcome: 'reject'; reason: 'did-document-unverified'; sent: false; ui: 'invalid' }

/**
 * Whether a service endpoint may be used: an https URL with no userinfo, no
 * port, and a host that meets the host rules, or a DID. Stricter than #58,
 * which does not mention userinfo; Keyring's spec refuses it, as the link's
 * own authority already does.
 */
export function isCandidateEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== 'string') return false
  if (endpoint.startsWith('did:')) return isDid(endpoint)
  if (!/^https:\/\//i.test(endpoint)) return false
  // Read from the raw text: WHATWG drops a default `:443`, and the rules forbid any port.
  const authority = endpoint.slice('https://'.length).split(/[/?#]/)[0]
  if (authority.includes('@') || authority.includes(':') || authority.startsWith('[')) return false
  return readHost(authority) !== undefined
}

/** One endpoint value as text: a plain string, or the `uri` of an object endpoint. */
function endpointValueText(endpoint: unknown): unknown {
  if (endpoint && typeof endpoint === 'object' && !Array.isArray(endpoint)) return (endpoint as { uri?: unknown }).uri
  return endpoint
}

/**
 * A service's endpoint as a string: a plain string, or the `uri` of an object
 * endpoint. An array reads as no endpoint, as it always has: this is what
 * `serviceEndpointOfType` reads for sign-in, the rooms door and the polls
 * ballot box, which are unchanged.
 */
function endpointText(service: { endpoint?: unknown; serviceEndpoint?: unknown }): unknown {
  return endpointValueText(service.endpoint ?? service.serviceEndpoint)
}

/**
 * The endpoint transport selection reads: as `endpointText`, and for an array
 * (the usual `did:peer:2` form, one entry per transport), the first entry that
 * is a usable endpoint. Only `selectService` reads it, and only shared-connect
 * calls that.
 */
function selectionEndpointText(service: { endpoint?: unknown; serviceEndpoint?: unknown }): unknown {
  const endpoint = service.endpoint ?? service.serviceEndpoint
  if (Array.isArray(endpoint)) {
    for (const entry of endpoint) {
      const text = endpointValueText(entry)
      if (isCandidateEndpoint(text)) return text
    }
    return undefined
  }
  return endpointValueText(endpoint)
}

/** The host of an https endpoint; undefined for a DID endpoint (a mediator named by DID has no host to show). */
export function endpointHost(endpoint: string): string | undefined {
  if (!/^https:\/\//i.test(endpoint)) return undefined
  try {
    return new URL(endpoint).hostname
  } catch {
    return undefined
  }
}

/**
 * How to reach a trigger's sender, from its VERIFIED DID document: services
 * are matched on type, never on id; the first usable one of a type wins; the
 * consumer's preference chooses among bindings. Nothing from the link is read.
 */
export function selectService(
  document: SelectionDocument,
  selection: SelectionConfig = KEYRING_SELECTION
): SelectionResult {
  if (!document || document.verified !== true) {
    return { outcome: 'reject', reason: 'did-document-unverified', sent: false, ui: 'invalid' }
  }
  const typeToBinding = selection.serviceTypeToBinding ?? {}
  const supported = selection.consumer?.supported ?? []
  const preference = selection.consumer?.preference ?? supported
  const firstByBinding: Record<string, string> = {}
  for (const service of document.services ?? []) {
    const types = Array.isArray(service.type) ? service.type : [service.type]
    const binding = types.map((type) => typeToBinding[type]).find((b) => b !== undefined)
    if (!binding || !supported.includes(binding)) continue
    const endpoint = selectionEndpointText(service)
    if (!isCandidateEndpoint(endpoint)) continue
    if (!(binding in firstByBinding)) firstByBinding[binding] = endpoint
  }
  for (const binding of preference) {
    if (binding in firstByBinding) {
      return {
        outcome: 'select',
        binding,
        endpoint: firstByBinding[binding],
        source: 'did-document',
        sent: false,
      }
    }
  }
  return { outcome: 'no-common-transport', sent: false, ui: 'unreachable' }
}

/**
 * Shared-connect reaches the inviter over TSP first, then DIDComm v2 (plan §2,
 * design 7). One constant, so flipping the preference is one edit.
 */
export const SHARED_CONNECT_CARRIAGE_PREFERENCE: string[] = ['tsp', 'didcomm']

/**
 * The service spellings read as each binding. TSP has no agreed spelling
 * across stacks (companion §2.1): Keyring and the VTA write `TSPTransport`
 * with a string endpoint (a mediator DID or URL), the TSP reference writes
 * `tsp` with a `{uri}` object. `dm` is numalgo 2's abbreviation of
 * `DIDCommMessaging`. Matched on type, never on id.
 */
export const SHARED_CONNECT_SELECTION: SelectionConfig = {
  serviceTypeToBinding: { TSPTransport: 'tsp', tsp: 'tsp', DIDCommMessaging: 'didcomm', dm: 'didcomm' },
  consumer: { supported: ['tsp', 'didcomm'], preference: SHARED_CONNECT_CARRIAGE_PREFERENCE },
}

/**
 * The first usable https endpoint of a service `type` in a DID document, in
 * document order: how sign-in finds `TrustTaskHTTPS` and `SignInPortal`.
 */
export function serviceEndpointOfType(
  didDocument: { service?: { type?: unknown; serviceEndpoint?: unknown }[] },
  type: string
): string | undefined {
  for (const service of didDocument.service ?? []) {
    if (service.type !== type) continue
    const endpoint = endpointText(service)
    if (isCandidateEndpoint(endpoint) && !endpoint.startsWith('did:')) return endpoint
  }
  return undefined
}
