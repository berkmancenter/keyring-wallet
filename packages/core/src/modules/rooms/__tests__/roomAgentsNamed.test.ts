/**
 * The room's persona, named for the person (283.9, eb) where the room info and the composer draw it: by the name
 * joined as and its community, from its DID; never by the label `useRoomAgents` gives.
 */
import { withOwnersNamed, withPersonaNamed, withPersonasNamed } from '../components/roomAgentsNamed'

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

// Brendan's OK (Notes 00:54Z): the room hooks keep their loads and give each persona's DID beside its name; the views
// name them from those DIDs.
describe('withPersonasNamed and withOwnersNamed', () => {
  const ADA = 'did:web:ada-at-work'
  const room = {
    persona: 'keyring-mw-ada',
    personaDid: ADA,
    inRoom: [
      { agentId: 'a1', owner: 'keyring-mw-ada', ownerPersonaDid: ADA },
      { agentId: 'a2', owner: 'keyring-mw-x', ownerPersonaDid: 'did:web:unknown' },
      { agentId: 'a3', owner: 'as given' },
    ],
    elsewhere: { personaNames: ['keyring-mw-ada', 'keyring-mw-x'], personaDids: [ADA, 'did:web:unknown'], agents: 3 },
  }

  it('each in-room owner and each other persona named from its DID; one it cannot name is "", never the label', () => {
    const named = withPersonasNamed(room, displayOf)
    expect(named.persona).toBe('Ada · Work')
    expect(named.inRoom.map((r) => r.owner)).toEqual(['Ada · Work', '', 'as given'])
    expect(named.elsewhere).toEqual({
      personaNames: ['Ada · Work', ''],
      personaDids: [ADA, 'did:web:unknown'],
      agents: 3,
    })
  })

  it('CONTROL: a list with no DIDs beside its names is as given', () => {
    const without = { ...room, elsewhere: { personaNames: ['keyring-mw-ada'], agents: 1 } }
    expect(withPersonasNamed(without, displayOf).elsewhere).toEqual({ personaNames: ['keyring-mw-ada'], agents: 1 })
  })

  it("the member list: the owner of each of the person's own agents named; another member's agent as given", () => {
    const rows = [
      {
        did: 'did:key:own',
        name: 'Mine',
        handle: 'mine-1',
        owner: 'keyring-mw-ada',
        ownerPersonaDid: ADA,
        agentId: 'x',
      },
      { did: 'did:key:theirs', name: 'Theirs', handle: 'theirs-1', owner: 'Bea' },
    ]
    expect(withOwnersNamed(rows, displayOf).map((r) => r.owner)).toEqual(['Ada · Work', 'Bea'])
  })
})
