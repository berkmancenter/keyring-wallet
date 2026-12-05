/**
 * The plugin's `hcp-fetch.json` (plugin #124), copied unchanged into `vectors/`: the one-scan fetch
 * (`hcp/grants/fetch-request` 0.1 and `hcp/grants/issued` 0.1). The code the site shows (`code.link`, type
 * `/vti/flow/hcp-fetch/0.1`), the fetch request Keyring would send its VTA as the Management Client (`legA`), and the
 * legs the VTA and the site exchange (`legB` to `ack`).
 *
 * Keyring does not build the fetch-request sender yet: it waits for a VTI release on the Farm and Alberto's go on the
 * transition. So this file asserts only what Keyring does today with such a code (it is never read as an HCP connect
 * code, and the link reader acts on nothing), and lists the rest as pending.
 */
import { readFileSync } from 'fs'
import { join } from 'path'

import { readTrigger } from '../../trust-tasks/module/triggerLink'
import { readHcpConnectLink } from '../hcp/connectLink'

type Leg = { type: string; payload: Record<string, unknown> }
const HCP_FETCH: {
  description: string
  vtaDid: string
  readAt: number
  code: {
    link: string
    linkFromSite: string
    sitePeerDid: string
    requestId: string
    exp: number
    createdAt: number
    label: string
  }
  legA: Leg
  legB: Leg
  legBOtherRequest: Leg
  siteAnswer: Leg
  issued: Leg
  ack: Leg
} = JSON.parse(readFileSync(join(__dirname, '..', 'vectors', 'hcp-fetch.json'), 'utf8'))

const FETCH_TYPE = '/vti/flow/hcp-fetch/0.1'
const SPEC = 'https://trusttasks.org/spec/'

describe("the plugin's hcp-fetch vector (plugin #124)", () => {
  it('holds the code, the fetch request Keyring would send, and the legs between the VTA and the site', () => {
    expect(HCP_FETCH.code.link).toContain(`_type=${FETCH_TYPE}`)
    expect(HCP_FETCH.code.linkFromSite).toBe(`${HCP_FETCH.code.link}&_c=site`)
    expect(HCP_FETCH.legA).toMatchObject({
      type: `${SPEC}hcp/grants/fetch-request/0.1`,
      recipient: HCP_FETCH.vtaDid,
      payload: { requestId: HCP_FETCH.code.requestId, sitePeerDid: HCP_FETCH.code.sitePeerDid },
    })
    expect(HCP_FETCH.issued.type).toBe(`${SPEC}hcp/grants/issued/0.1`)
    expect(HCP_FETCH.ack.type).toBe(`${SPEC}hcp/grants/issued/0.1#response`)
  })

  describe('what Keyring does with the code today', () => {
    it.each([
      ['the code', HCP_FETCH.code.link],
      ['the code as a site shows it', HCP_FETCH.code.linkFromSite],
    ])('%s is never read as an HCP connect code', (_name, link) => {
      expect(readHcpConnectLink(link)).toBeUndefined()
    })

    it.each([
      ['the code', HCP_FETCH.code.link],
      ['the code as a site shows it', HCP_FETCH.code.linkFromSite],
    ])('%s is refused by the link reader, so nothing is sent', (_name, link) => {
      // The reader stops at the first thing wrong: the site's did:peer, before it reaches the flow Keyring doesn't know.
      expect(readTrigger(link, { now: HCP_FETCH.code.createdAt })).toEqual({
        outcome: 'reject',
        reason: 'unsupported-vid',
        ui: 'update',
      })
    })
  })

  describe('pending: the fetch-request sender (after a VTI release on the Farm and Alberto’s go)', () => {
    it.todo('reads code.link as a one-scan fetch code: _from is sitePeerDid, _id requestId, _exp, _label, _c=site')
    it.todo(
      'sends legA, signed as the Management Client, to the person’s VTA, with the code’s requestId and sitePeerDid'
    )
    it.todo('refuses a code past its _exp, and a fetch for another request (legBOtherRequest)')
    it.todo('takes no part in legB to ack: the VTA and the site exchange those')
  })
})
