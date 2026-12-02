/**
 * How a persona is named to the person (283.9, eb): its display name and community, "You in <community>" with no
 * name, "Since <date>" only on rows that would read the same, and never its label or DID.
 */
import type { TFunction } from 'i18next'

import {
  personaCollapsed,
  personaDisplay,
  personaDisplays,
  personaInText,
  personaSpoken,
  type PersonaNaming,
} from '../personaNames'

const t = ((key: string, options?: Record<string, string>) =>
  `${key}${options ? `(${Object.values(options).join('|')})` : ''}`) as unknown as TFunction

const naming = (names: Record<string, string | undefined>): PersonaNaming => ({
  t,
  nameIn: (communityDid) => names[communityDid],
  communityOf: (communityDid) => ({ 'did:web:campus': 'Campus', 'did:web:farm': 'Farm' })[communityDid] ?? '?',
  dateOf: (iso) => iso.slice(0, 10),
})

const persona = (did: string, communityDid: string, createdAt = '2026-11-01T10:00:00.000Z') => ({
  did,
  communityDid,
  createdAt,
})

describe('personaNames', () => {
  it('names a persona by the name joined as, with its community under it', () => {
    expect(
      personaDisplay(persona('did:webvh:a', 'did:web:campus'), naming({ 'did:web:campus': 'Ada Lovelace' }))
    ).toEqual({
      did: 'did:webvh:a',
      name: 'Ada Lovelace',
      community: 'Campus',
    })
  })

  it('with no name: "You in <community>", and no second line', () => {
    expect(personaDisplay(persona('did:webvh:a', 'did:web:campus'), naming({}))).toEqual({
      did: 'did:webvh:a',
      name: 'ConnectedAgents.PersonaInCommunity(Campus)',
    })
  })

  it('two rows the same on both lines say since when; CONTROL: a third, different row does not', () => {
    const shown = personaDisplays(
      [
        persona('did:webvh:a', 'did:web:campus', '2026-10-01T10:00:00.000Z'),
        persona('did:webvh:b', 'did:web:campus', '2026-11-02T10:00:00.000Z'),
        persona('did:webvh:c', 'did:web:farm'),
      ],
      naming({ 'did:web:campus': 'Ada', 'did:web:farm': 'Ada' })
    )
    expect(shown.map((d) => d.since)).toEqual([
      'ConnectedAgents.PersonaSince(2026-10-01)',
      'ConnectedAgents.PersonaSince(2026-11-02)',
      undefined,
    ])
  })

  it('never shows the label or the DID', () => {
    const shown = personaDisplays([persona('did:webvh:keyring-mw11qbbt', 'did:web:campus')], naming({}))
    expect(JSON.stringify(shown.map(({ did: _did, ...lines }) => lines))).not.toMatch(/keyring-mw|did:/)
  })

  it('collapsed: line 1 alone; with another of the same line 1, "<name> · <community>"', () => {
    const [a, b, c] = personaDisplays(
      [
        persona('did:webvh:a', 'did:web:campus'),
        persona('did:webvh:b', 'did:web:farm'),
        persona('did:webvh:c', 'did:web:farm'),
      ],
      naming({ 'did:web:campus': 'Ada', 'did:web:farm': 'Ada' })
    )
    expect(personaCollapsed(a, [a, b])).toBe('Ada · Campus')
    // CONTROL: no other row shares line 1.
    expect(personaCollapsed(a, [a])).toBe('Ada')
    expect(c.since).toBeDefined()
  })

  it('in a sentence, "<name> · <community>", or "You in <community>"; read aloud, the lines with commas', () => {
    const named = personaDisplay(persona('did:webvh:a', 'did:web:campus'), naming({ 'did:web:campus': 'Ada' }))
    const unnamed = personaDisplay(persona('did:webvh:b', 'did:web:farm'), naming({}))
    expect(personaInText(named)).toBe('Ada · Campus')
    expect(personaInText(unnamed)).toBe('ConnectedAgents.PersonaInCommunity(Farm)')
    expect(personaSpoken(named)).toBe('Ada, Campus')
    expect(personaSpoken({ ...named, since: 'Since 1 Nov' })).toBe('Ada, Campus, Since 1 Nov')
  })
})
