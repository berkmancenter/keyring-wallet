/**
 * Connect opened for a room's persona this VTA does not hold (283.9, eb): said, by the persona's name, with how to
 * switch only while the VTA that holds it is linked here.
 */
import type { PersonaDisplay } from '../../../modules/connected-agents/personaNames'
import { otherVtaLine } from '../actingAsOtherVta'

const MINE = [{ did: 'did:webvh:mine' }]
const ELSEWHERE = 'did:webvh:elsewhere'
const displays: Record<string, PersonaDisplay> = {
  [ELSEWHERE]: { did: ELSEWHERE, name: 'Ada Lovelace', community: 'Farm' },
}
const base = {
  personas: MINE,
  displayOf: (did: string) => displays[did],
  vtaOf: (did: string) => (did === ELSEWHERE ? 'did:vta:two' : 'did:vta:one'),
  linkedVtas: [{ vtaDid: 'did:vta:one' }, { vtaDid: 'did:vta:two' }],
}

describe('otherVtaLine', () => {
  it('a room persona held by another linked VTA: named "<name> · <community>", with how to switch', () => {
    expect(otherVtaLine({ ...base, actingAs: ELSEWHERE })).toEqual({ who: 'Ada Lovelace · Farm', canSwitch: true })
  })

  it('its VTA no longer linked here: said, with no switch', () => {
    expect(otherVtaLine({ ...base, actingAs: ELSEWHERE, linkedVtas: [{ vtaDid: 'did:vta:one' }] })).toEqual({
      who: 'Ada Lovelace · Farm',
      canSwitch: false,
    })
  })

  it('CONTROL: one of this VTA’s own personas, or none asked for: nothing said', () => {
    expect(otherVtaLine({ ...base, actingAs: 'did:webvh:mine' })).toBeUndefined()
    expect(otherVtaLine({ ...base, actingAs: undefined })).toBeUndefined()
  })

  it('CONTROL: the list not read yet, or no record to name it by: nothing said', () => {
    expect(otherVtaLine({ ...base, actingAs: ELSEWHERE, personas: undefined })).toBeUndefined()
    expect(otherVtaLine({ ...base, actingAs: 'did:webvh:unknown' })).toBeUndefined()
  })
})
