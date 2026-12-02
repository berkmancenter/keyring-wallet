/**
 * The room's persona, named for the person (283.9, eb) where the room info and the composer draw it: by the name
 * joined as and its community, from its DID; never by the label `useRoomAgents` gives.
 */
import { withPersonaNamed } from '../components/roomAgentsNamed'

const displays: Record<string, { did: string; name: string; community?: string }> = {
  'did:web:ada-at-work': { did: 'did:web:ada-at-work', name: 'Ada', community: 'Work' },
  'did:web:no-name': { did: 'did:web:no-name', name: 'ConnectedAgents.PersonaInCommunity' },
}
const displayOf = (did: string) => displays[did]

describe('withPersonaNamed', () => {
  it('names the persona "<name> · <community>" from its DID, in place of the label', () => {
    expect(withPersonaNamed({ persona: 'keyring-mw11qbbt', personaDid: 'did:web:ada-at-work' }, displayOf)).toEqual({
      persona: 'Ada · Work',
      personaDid: 'did:web:ada-at-work',
    })
  })

  it('with no display name, "You in <community>" as the resolver gives it', () => {
    expect(withPersonaNamed({ persona: 'keyring-mw', personaDid: 'did:web:no-name' }, displayOf).persona).toBe(
      'ConnectedAgents.PersonaInCommunity'
    )
  })

  it('one the phone cannot name: no name, never the label', () => {
    expect(withPersonaNamed({ persona: 'keyring-mw11qbbt', personaDid: 'did:web:unknown' }, displayOf).persona).toBe('')
  })

  it('CONTROL: the hook’s empty answer (no DID) is as given, and the same object when nothing changes', () => {
    const empty = { persona: '' }
    expect(withPersonaNamed(empty, displayOf)).toBe(empty)
    const named = { persona: 'Ada · Work', personaDid: 'did:web:ada-at-work' }
    expect(withPersonaNamed(named, displayOf)).toBe(named)
  })
})
