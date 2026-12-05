/**
 * The name on the member's own directory card, for "Use the name on your community card" in a room's name box: given
 * only when the card shows that name to the public. A room's open host, or anyone else in a room, may not be a member
 * of the community, so a name the card shows to members, connections, groups or admins only is never offered here: a
 * tap would show it to people the card hides it from.
 *
 * It is a name as a room takes one (`memberNameOf`): one too long or holding a control character is not offered.
 *
 * @module rooms/publicCardName
 */
import { NAME_FIELD, type DirectoryService } from '../directory/types'

import { memberNameOf } from './roomNames'

/** The words two names are compared by: the same letters, whatever the case or spacing. */
export const sameNameKey = (name: string): string => name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()

/**
 * The card's name when the card shows it to the public; undefined otherwise. Reads the card, and the community's
 * fields only where the member made no choice for the name. Rejects when either read fails.
 */
export async function publicCardNameOf(
  service: Pick<DirectoryService, 'showMyCard' | 'cardFields'>,
  communityDid: string
): Promise<string | undefined> {
  const card = await service.showMyCard(communityDid)
  const name = memberNameOf(card.name)
  if (!name) return undefined
  const audience =
    card.visibility[NAME_FIELD] ??
    (await service.cardFields(communityDid, card)).find((field) => field.key === NAME_FIELD)?.audience
  return audience === 'public' ? name : undefined
}
