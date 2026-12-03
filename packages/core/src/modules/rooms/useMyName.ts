/**
 * The member's own name for the rooms screens: their Keyring profile's, read on this phone and shown only here.
 * Nothing in a room carries it: the room's members see the identity the member acts as, never this name.
 * Undefined when there is no profile, or it has no name yet.
 *
 * The profile is the one the member joined the room's community as, when that was kept; a join from before it was
 * kept, or a profile since removed, names the active profile instead.
 *
 * @module rooms/useMyName
 */
import { useStore } from '../../contexts/store'
import { useJoinedProfileId } from '../trust-tasks/module/useJoinedProfileId'
import { formInputFromTemplate, type RCardTemplate } from '../vrc/types/rcard'

export interface MyName {
  name?: string
  /** The profile to open for "Open profile"; none when there is no profile yet. */
  profileId?: string
  /** The profile's photo, a `data:` URI, for "Your card" in a community; none when the profile has none. */
  photo?: string
}

/**
 * The member's name from the store's profiles, as {@link useMyName} gives it: the profile joined as (`joined`), else the
 * active one, else the first. A plain function, so a list of identities (Connect's "Acting as") names each the same way
 * the rooms screens name the member, and the two cannot disagree.
 */
export const myNameFrom = (
  profiles: RCardTemplate[],
  joined: string | undefined,
  activeProfileId: string | undefined
): MyName => {
  const profile = profiles.find((p) => p.id === joined) ?? profiles.find((p) => p.id === activeProfileId) ?? profiles[0]
  if (!profile) return {}
  const form = formInputFromTemplate(profile)
  const name = [form.firstName, form.lastName].filter(Boolean).join(' ').trim()
  return { name: name || undefined, profileId: profile.id, photo: form.photo || undefined }
}

export const useMyName = (communityDid?: string): MyName => {
  const [store] = useStore()
  const joined = useJoinedProfileId(communityDid)
  return myNameFrom(store.rCard?.profiles ?? [], joined, store.rCard?.activeProfileId)
}
