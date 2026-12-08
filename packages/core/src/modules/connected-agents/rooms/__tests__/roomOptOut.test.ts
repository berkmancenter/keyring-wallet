/**
 * Step R6: the member opt-out record, held to the shared vector the plugin also reads
 * (`vectors/room-agent-context-opt-out-1.0.json`).
 */
import vector from '../../vectors/room-agent-context-opt-out-1.0.json'
import { listsOptOut, OPT_OUT_KIND, optedOutOf, optOutMembers, type OptOutRecord } from '../roomOptOut'

describe('the opt-out record (vector)', () => {
  it('names the kind the vector names', () => {
    expect(vector.kind).toBe(OPT_OUT_KIND)
  })

  it.each(vector.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(optedOutOf(c.records as OptOutRecord[])).toEqual(c.expect.optedOut)
  })
})

describe('the record Keyring writes', () => {
  it('carries the kind and exclude or include, which the reader reads back', () => {
    expect(optOutMembers(true)).toEqual({ kind: 'agentContextOptOut', agentContext: 'exclude' })
    expect(optOutMembers(false)).toEqual({ kind: 'agentContextOptOut', agentContext: 'include' })
    const at = (s: string) => `2026-12-08T10:00:0${s}Z`
    const did = 'did:webvh:QmAda:community.example'
    const out = { key: 'a', version: 1, createdBy: did, createdAt: at('1'), cleartext: optOutMembers(true) }
    const back = { key: 'b', version: 1, createdBy: did, createdAt: at('2'), cleartext: optOutMembers(false) }
    expect(optedOutOf([out])).toEqual([did])
    expect(optedOutOf([out, back])).toEqual([])
  })

  it('is written only where the profile lists kind, the kind and agentContext', () => {
    expect(listsOptOut(['kind', 'agentContextOptOut', 'agentContext'])).toBe(true)
    expect(listsOptOut(['kind', 'agentContextOptOut'])).toBe(false)
  })
})
