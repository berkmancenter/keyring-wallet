/**
 * Connect opened for a room's persona that this VTA does not hold (283.9, eb): what the form says instead of choosing
 * nothing in silence. Pure, for its test; the screen passes what it has read.
 *
 * @module screens/agents/actingAsOtherVta
 */
import { personaInText, type PersonaDisplay } from '../../modules/connected-agents/personaNames'

export interface OtherVtaLine {
  /** The room's persona, named as the picker names one. */
  who: string
  /** Whether the VTA that holds it is still linked to this phone, so the person can switch to it. */
  canSwitch: boolean
}

/**
 * Undefined when there is nothing to say: opened for no persona, the lists not read yet, the persona one of this VTA's,
 * or no record of it on the phone to name it by.
 */
export function otherVtaLine(input: {
  actingAs?: string
  /** This VTA's personas, once read. */
  personas?: ReadonlyArray<{ did: string }>
  displayOf: (did: string) => PersonaDisplay | undefined
  vtaOf: (did: string) => string | undefined
  linkedVtas: ReadonlyArray<{ vtaDid: string }>
}): OtherVtaLine | undefined {
  const { actingAs, personas, displayOf, vtaOf, linkedVtas } = input
  if (!actingAs || personas === undefined || personas.some((p) => p.did === actingAs)) return undefined
  const display = displayOf(actingAs)
  if (!display) return undefined
  const holder = vtaOf(actingAs)
  return { who: personaInText(display), canSwitch: holder !== undefined && linkedVtas.some((a) => a.vtaDid === holder) }
}
