/**
 * How a persona of this phone is named to the person (283.9, Alberto's notes; eb's design): by the name they joined its
 * community as, and the community, never by its label or its DID. Pure: the hook that reads the records and the
 * profiles is `usePersonaNames`.
 *
 * - Line 1: the display name, the Keyring profile the persona joined its community as (`myNameFrom`, as the rooms
 *   screens name the member). With no name, "You in <community>", and no line 2.
 * - Line 2 (muted): the community, by `communityLabelAloneOf`.
 * - Line 3 (muted): "Since <date>", only on rows identical on lines 1 and 2 (two identities in one community, one
 *   profile), from the persona's `createdAt`.
 *
 * @module connected-agents/personaNames
 */
import type { TFunction } from 'i18next'

import type { VtiPersona } from '../trust-tasks/module/VtiIdentityStore'

/** What naming a persona reads from its record. */
export type PersonaFacts = Pick<VtiPersona, 'did' | 'communityDid' | 'createdAt'>

export interface PersonaDisplay {
  did: string
  /** Line 1: the display name, else "You in <community>". */
  name: string
  /** Line 2: the community, only under a display name. */
  community?: string
  /** Line 3: "Since <date>", only on a row that would otherwise read exactly as another. */
  since?: string
}

export interface PersonaNaming {
  t: TFunction
  /** The display name the person joined this community as; undefined with no profile or no name. */
  nameIn: (communityDid: string) => string | undefined
  /** The community, as a label standing alone. */
  communityOf: (communityDid: string) => string
  /** A short local date. */
  dateOf: (iso: string) => string
}

export function personaDisplay(facts: PersonaFacts, naming: PersonaNaming): PersonaDisplay {
  const community = naming.communityOf(facts.communityDid)
  const name = naming.nameIn(facts.communityDid)
  return name
    ? { did: facts.did, name, community }
    : { did: facts.did, name: naming.t('ConnectedAgents.PersonaInCommunity', { community }) }
}

/** Each persona named, in order; a row identical to another on both lines also says since when. */
export function personaDisplays(list: PersonaFacts[], naming: PersonaNaming): PersonaDisplay[] {
  const named = list.map((facts) => personaDisplay(facts, naming))
  return named.map((display, i) => {
    const twin = named.some(
      (other, j) => j !== i && other.name === display.name && other.community === display.community
    )
    return twin
      ? { ...display, since: naming.t('ConnectedAgents.PersonaSince', { date: naming.dateOf(list[i].createdAt) }) }
      : display
  })
}

/** In a sentence ("you write as …", "Belongs to …"): "<name> · <community>", or "You in <community>". */
export const personaInText = (display: PersonaDisplay): string =>
  display.community ? `${display.name} · ${display.community}` : display.name

/** On a collapsed row: line 1 alone, unless another of `all` has the same line 1. */
export const personaCollapsed = (display: PersonaDisplay, all: PersonaDisplay[]): string =>
  all.some((other) => other.did !== display.did && other.name === display.name) ? personaInText(display) : display.name

/** Read aloud: the lines joined with commas. */
export const personaSpoken = (display: PersonaDisplay): string =>
  [display.name, display.community, display.since].filter(Boolean).join(', ')
