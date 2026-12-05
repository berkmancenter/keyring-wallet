/**
 * The HCP connect link (brief, "The connect link"): `_from`, `_id` and `_type`, each once, in the fragment of
 * `https://link.trustoverip.org/t`, at most 251 UTF-8 bytes. Other parts named `_…` (the plugin's `_c=site`) are
 * skipped, and their bytes count. Everything else is not an HCP connect link.
 */
import { utf8ToBytes } from '@noble/hashes/utils.js'

import { HCP_LINK_MAX_BYTES, hcpConnectLink, readHcpConnectLink, readHcpConnectLinkClaims } from '../connectLink'
import vectors from './vectors/match-number.json'

const CLIENT = vectors.cases[0].clientVid
const UUID = vectors.cases[0].threadId.slice('urn:uuid:'.length)
const BASE = 'https://link.trustoverip.org/t#'
const bytes = (text: string) => utf8ToBytes(text).length

describe('readHcpConnectLink', () => {
  it('control: the 166-byte link of the vectors’ first case reads back to its parts', () => {
    const link = hcpConnectLink({ clientVid: CLIENT, uuid: UUID })
    expect(link).toBe(`${BASE}_from=${CLIENT}&_id=${UUID}&_type=/vti/flow/hcp-connect/0.1`)
    expect(bytes(link)).toBe(166)
    expect(readHcpConnectLink(link)).toEqual({ clientVid: CLIENT, uuid: UUID, threadId: vectors.cases[0].threadId })
  })

  it('round-trips every vector', () => {
    for (const { threadId, clientVid } of vectors.cases) {
      const uuid = threadId.slice('urn:uuid:'.length)
      expect(readHcpConnectLink(hcpConnectLink({ clientVid, uuid }))).toEqual({ clientVid, uuid, threadId })
    }
  })

  it('reads both _type forms, the members in any order, and percent-encoded values', () => {
    const parts = { clientVid: CLIENT, uuid: UUID, threadId: `urn:uuid:${UUID}` }
    expect(
      readHcpConnectLink(
        `${BASE}_from=${CLIENT}&_id=${UUID}&_type=https://link.trustoverip.org/vti/flow/hcp-connect/0.1`
      )
    ).toEqual(parts)
    expect(readHcpConnectLink(`${BASE}_type=/vti/flow/hcp-connect/0.1&_id=${UUID}&_from=${CLIENT}`)).toEqual(parts)
    expect(
      readHcpConnectLink(
        `${BASE}_from=${CLIENT.replace(/:/g, '%3A')}&_id=${UUID}&_type=%2Fvti%2Fflow%2Fhcp-connect%2F0.1`
      )
    ).toEqual(parts)
  })

  const ok = `_from=${CLIENT}&_id=${UUID}&_type=/vti/flow/hcp-connect/0.1`
  it.each([
    ['another host', `https://link.example.org/t#${ok}`],
    ['another scheme', `http://link.trustoverip.org/t#${ok}`],
    ['another path', `https://link.trustoverip.org/c#${ok}`],
    ['a query instead of a fragment', `https://link.trustoverip.org/t?${ok}`],
    ['a query before the fragment', `https://link.trustoverip.org/t?x=1#${ok}`],
    ['a missing _from', `${BASE}_id=${UUID}&_type=/vti/flow/hcp-connect/0.1`],
    ['a missing _id', `${BASE}_from=${CLIENT}&_type=/vti/flow/hcp-connect/0.1`],
    ['a missing _type', `${BASE}_from=${CLIENT}&_id=${UUID}`],
    ['_id twice', `${BASE}${ok}&_id=${UUID}`],
    ['_from twice', `${BASE}_from=${CLIENT}&${ok}`],
    ['an extra member whose name does not start with _', `${BASE}${ok}&vta=did:web:example.org`],
    ['an empty member', `${BASE}${ok}&`],
    ['a member without a value', `${BASE}${ok}&_x`],
    ['another flow', `${BASE}_from=${CLIENT}&_id=${UUID}&_type=/vti/flow/agent-connect/0.1`],
    [
      'a did:key that is not Ed25519',
      `${BASE}_from=did:key:zDnaerDaTF5BXEavCrfRZEk316dpbLsfPDZ3WJ5hRTPFU2169&_id=${UUID}&_type=/vti/flow/hcp-connect/0.1`,
    ],
    ['a did:web', `${BASE}_from=did:web:example.org&_id=${UUID}&_type=/vti/flow/hcp-connect/0.1`],
    ['an upper-case UUID', `${BASE}_from=${CLIENT}&_id=${UUID.toUpperCase()}&_type=/vti/flow/hcp-connect/0.1`],
    ['a v1 UUID', `${BASE}_from=${CLIENT}&_id=7c2a9e41-5b3d-1f6a-8e1c-0a9b8d7c6e51&_type=/vti/flow/hcp-connect/0.1`],
    ['a urn:uuid _id', `${BASE}_from=${CLIENT}&_id=urn:uuid:${UUID}&_type=/vti/flow/hcp-connect/0.1`],
    ['a malformed percent-escape', `${BASE}${ok}`.replace('_id=', '_id=%E0%A4%A')],
  ])('refuses %s', (_name, link) => {
    expect(readHcpConnectLink(link)).toBeUndefined()
  })

  // C7, C1's QR: only version 0.1 of the hcp-connect flow is read, in the relative and the absolute form.
  it('refuses another version of the hcp-connect flow, in either _type form', () => {
    const types = (version: string) => [
      `/vti/flow/hcp-connect/${version}`,
      `https://link.trustoverip.org/vti/flow/hcp-connect/${version}`,
    ]
    const linkOf = (type: string) => `${BASE}_from=${CLIENT}&_id=${UUID}&_type=${type}`
    for (const version of ['0.2', '1.0', '0.10', '0']) {
      for (const type of types(version)) expect(readHcpConnectLink(linkOf(type))).toBeUndefined()
    }
    // control: the same links at 0.1, in both forms, are read.
    for (const type of types('0.1')) {
      expect(readHcpConnectLink(linkOf(type))).toEqual({ clientVid: CLIENT, uuid: UUID, threadId: `urn:uuid:${UUID}` })
    }
  })

  /**
   * The absolute `_type` form with its first `n` characters percent-encoded: the same link, read to the same parts,
   * two bytes longer per escape. Every well-formed link has an even length (166 or 194 bytes, plus two per escape),
   * so the longest one read is 250 bytes and the shortest refused for its length alone is 252.
   */
  const padded = (n: number) => {
    const type = 'https://link.trustoverip.org/vti/flow/hcp-connect/0.1'
    const escaped = [...type].map((c, i) => (i < n ? `%${c.charCodeAt(0).toString(16).toUpperCase()}` : c)).join('')
    return `${BASE}_from=${CLIENT}&_id=${UUID}&_type=${escaped}`
  }

  it('reads a link of 250 bytes', () => {
    expect(bytes(padded(28))).toBe(250)
    expect(readHcpConnectLink(padded(28))).toEqual({ clientVid: CLIENT, uuid: UUID, threadId: `urn:uuid:${UUID}` })
  })

  it('control: refuses the same link at 252 bytes, over the 251-byte limit', () => {
    expect(bytes(padded(29))).toBe(HCP_LINK_MAX_BYTES + 1)
    expect(readHcpConnectLink(padded(29))).toBeUndefined()
  })

  // The partner's plugin adds `_c=site` to a link shown on a website. Other `_` names are skipped too.
  describe('other parts named _…', () => {
    const parts = { clientVid: CLIENT, uuid: UUID, threadId: `urn:uuid:${UUID}` }
    const from = `_from=${CLIENT}`
    const id = `_id=${UUID}`
    const type = '_type=/vti/flow/hcp-connect/0.1'

    it('reads a link with _c=site to the same parts as the same link without it', () => {
      expect(readHcpConnectLink(`${BASE}${ok}`)).toEqual(parts)
      expect(readHcpConnectLink(`${BASE}${ok}&_c=site`)).toEqual(parts)
    })

    it('reads _c=site first, between the members, and last', () => {
      for (const order of [
        ['_c=site', from, id, type],
        [from, '_c=site', id, type],
        [from, id, '_c=site', type],
        [from, id, type, '_c=site'],
        [type, '_c=site', id, from],
      ]) {
        expect(readHcpConnectLink(`${BASE}${order.join('&')}`)).toEqual(parts)
      }
    })

    it('reads a link with two other _ parts', () => {
      expect(readHcpConnectLink(`${BASE}_c=site&${ok}&_v=2`)).toEqual(parts)
      expect(readHcpConnectLink(`${BASE}${ok}&_c=site&_ref=a%2Fb`)).toEqual(parts)
    })

    it('control: still refuses a part whose name does not start with _, with or without _c=site', () => {
      expect(readHcpConnectLink(`${BASE}${ok}&c=site`)).toBeUndefined()
      expect(readHcpConnectLink(`${BASE}c=site&${ok}`)).toBeUndefined()
      expect(readHcpConnectLink(`${BASE}${ok}&_c=site&c=site`)).toBeUndefined()
    })

    it('control: still refuses _id twice, with _c=site there too', () => {
      expect(readHcpConnectLink(`${BASE}${ok}&_c=site&_id=${UUID}`)).toBeUndefined()
      expect(readHcpConnectLink(`${BASE}_id=${UUID}&_c=site&${ok}`)).toBeUndefined()
    })

    it('still needs every member when _c=site is there', () => {
      expect(readHcpConnectLink(`${BASE}${from}&${id}&_c=site`)).toBeUndefined()
      expect(readHcpConnectLink(`${BASE}${id}&_c=site&${type}`)).toBeUndefined()
      expect(readHcpConnectLink(`${BASE}_c=site&${from}&${type}`)).toBeUndefined()
    })

    it('refuses a skipped part without = or with a value that does not decode', () => {
      expect(readHcpConnectLink(`${BASE}${ok}&_c`)).toBeUndefined()
      expect(readHcpConnectLink(`${BASE}${ok}&_c=%E0%A4%A`)).toBeUndefined()
    })

    // A link of only the three members is never 251 bytes (its length is always even), so the 251-byte link here
    // already has one other `_` part.
    it('counts the bytes of _c=site: a link that fits only without it is refused with it', () => {
      const fits = `${BASE}${ok}&_x=${'x'.repeat(81)}`
      expect(bytes(fits)).toBe(HCP_LINK_MAX_BYTES)
      expect(readHcpConnectLink(fits)).toEqual(parts)
      expect(bytes(`${fits}&_c=site`)).toBe(HCP_LINK_MAX_BYTES + 8)
      expect(readHcpConnectLink(`${fits}&_c=site`)).toBeUndefined()

      // The same with the 250-byte link of only the three members.
      expect(readHcpConnectLink(padded(28))).toEqual(parts)
      expect(bytes(`${padded(28)}&_c=site`)).toBe(258)
      expect(readHcpConnectLink(`${padded(28)}&_c=site`)).toBeUndefined()
    })

    it('control: reads a link with _c=site that is still within 251 bytes, and refuses one byte more', () => {
      expect(bytes(`${padded(24)}&_c=site`)).toBe(250)
      expect(readHcpConnectLink(`${padded(24)}&_c=site`)).toEqual(parts)
      const atLimit = `${BASE}${ok}&_c=${'s'.repeat(81)}`
      expect(bytes(atLimit)).toBe(HCP_LINK_MAX_BYTES)
      expect(readHcpConnectLink(atLimit)).toEqual(parts)
      expect(readHcpConnectLink(`${atLimit}s`)).toBeUndefined()
    })
  })
})

describe('hcpConnectLink', () => {
  it('refuses to write a link the reader would refuse', () => {
    expect(() => hcpConnectLink({ clientVid: 'did:web:example.org', uuid: UUID })).toThrow()
    expect(() => hcpConnectLink({ clientVid: CLIENT, uuid: UUID.toUpperCase() })).toThrow()
  })
})

// What a link says of whoever shows it: `_c=site` (a website) and `_label` (its name for itself), read apart, so the
// link's parts above are unchanged by them.
describe('readHcpConnectLinkClaims', () => {
  const ok = `_from=${CLIENT}&_id=${UUID}&_type=/vti/flow/hcp-connect/0.1`
  const parts = { clientVid: CLIENT, uuid: UUID, threadId: `urn:uuid:${UUID}` }

  it('reads _c=site and _label as a website and its name, and the parts are the same as without them', () => {
    const link = `${BASE}${ok}&_c=site&_label=Test%20site`
    expect(readHcpConnectLinkClaims(link)).toEqual({ site: true, label: 'Test site' })
    expect(readHcpConnectLink(link)).toEqual(parts)
  })

  it('reads them first, between the members and last', () => {
    expect(readHcpConnectLinkClaims(`${BASE}_label=A&_c=site&${ok}`)).toEqual({ site: true, label: 'A' })
    expect(
      readHcpConnectLinkClaims(`${BASE}_from=${CLIENT}&_c=site&_id=${UUID}&_label=A&_type=/vti/flow/hcp-connect/0.1`)
    ).toEqual({
      site: true,
      label: 'A',
    })
  })

  it('control: a link without _c is no site, and one without _label has no name', () => {
    expect(readHcpConnectLinkClaims(`${BASE}${ok}`)).toEqual({})
    expect(readHcpConnectLinkClaims(`${BASE}${ok}&_label=Notes`)).toEqual({ label: 'Notes' })
    expect(readHcpConnectLinkClaims(`${BASE}${ok}&_c=site`)).toEqual({ site: true })
  })

  it.each([
    ['another value', '_c=other'],
    ['an upper-case value', '_c=SITE'],
    ['an empty value', '_c='],
    ['_c twice', '_c=site&_c=site'],
    ['_c=site beside another _c', '_c=site&_c=agent'],
  ])('is no site with %s', (_why, part) => {
    const link = `${BASE}${ok}&${part}`
    expect(readHcpConnectLink(link)).toEqual(parts)
    expect(readHcpConnectLinkClaims(link)).toEqual({})
  })

  it('has no name for an empty _label or for _label twice', () => {
    expect(readHcpConnectLinkClaims(`${BASE}${ok}&_label=`)).toEqual({})
    expect(readHcpConnectLinkClaims(`${BASE}${ok}&_label=A&_label=B`)).toEqual({})
  })

  it('says nothing of a text that is not an HCP connect link, whatever it carries', () => {
    expect(readHcpConnectLinkClaims(`${BASE}_from=${CLIENT}&_id=${UUID}&_c=site&_label=A`)).toBeUndefined()
    expect(readHcpConnectLinkClaims(`${BASE}${ok}&c=site`)).toBeUndefined()
    expect(readHcpConnectLinkClaims(`${BASE}${ok}&_c=site&_label=%E0%A4%A`)).toBeUndefined()
    expect(readHcpConnectLinkClaims('not a link')).toBeUndefined()
  })

  it('keeps the 251-byte limit: _c=site and _label count, and a link over it says nothing', () => {
    const fits = `${BASE}${ok}&_c=site&_label=${'x'.repeat(69)}`
    expect(bytes(fits)).toBe(HCP_LINK_MAX_BYTES)
    expect(readHcpConnectLinkClaims(fits)).toEqual({ site: true, label: 'x'.repeat(69) })
    expect(bytes(`${fits}x`)).toBe(HCP_LINK_MAX_BYTES + 1)
    expect(readHcpConnectLink(`${fits}x`)).toBeUndefined()
    expect(readHcpConnectLinkClaims(`${fits}x`)).toBeUndefined()
  })
})
