/**
 * The phone's personas named for the person (`personaNames`): reads every persona record on the phone
 * (`listPersonas`, for its community and when it was made) and the profile joined as in each community, once per mount.
 * Which personas a list shows is the caller's: Connect's "Acting as" passes this VTA's own (`services.personas()`), so
 * another VTA's identities never reach it; this only names them.
 *
 * @module connected-agents/usePersonaNames
 */
import { useAgent } from '@bifold/react-hooks'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { useStore } from '../../contexts/store'
import { myNameFrom } from '../rooms/useMyName'
import { GenericRecordsIdentityStore } from '../trust-tasks/module/VtiIdentityStore'
import { loadJoinedProfileId } from '../trust-tasks/module/vtiJoinSeed'
import { communityLabelAloneOf } from '../trust-tasks/screens/communityName'
import { localDate } from '../trust-tasks/screens/localTime'

import {
  personaDisplay,
  personaDisplays,
  type PersonaDisplay,
  type PersonaFacts,
  type PersonaNaming,
} from './personaNames'

type Read = {
  facts: Map<string, PersonaFacts & { vtaDid?: string }>
  joined: Map<string, string | undefined>
  failed?: boolean
}

export interface PersonaNames {
  /** False until the records have been read, or the read has failed. */
  ready: boolean
  /** The records could not be read: nothing can be named, and a list must not say there are none. */
  failed: boolean
  /** These personas named, in order; one with no record on the phone is left out. */
  displaysOf: (dids: string[]) => PersonaDisplay[]
  /** One persona named, or undefined with no record. */
  displayOf: (did: string) => PersonaDisplay | undefined
  /** The VTA a persona's record says holds it. */
  vtaOf: (did: string) => string | undefined
  /** Reads the records again (a screen's "Check again"): not ready until that read ends. */
  refresh: () => void
}

export function usePersonaNames(): PersonaNames {
  const { agent } = useAgent()
  const { t } = useTranslation()
  const [store] = useStore()
  const [read, setRead] = useState<Read>()
  // Each "Check again" is a new read: a read that failed is not kept for the life of the screen (review of #1461).
  const [round, setRound] = useState(0)
  const refresh = useCallback(() => {
    setRead(undefined)
    setRound((r) => r + 1)
  }, [])

  useEffect(() => {
    if (!agent) return undefined
    let live = true
    const load = async (): Promise<Read> => {
      const all = await new GenericRecordsIdentityStore(agent).listPersonas()
      const communities = [...new Set(all.map((p) => p.communityDid))]
      const joined = await Promise.all(
        communities.map(async (did) => [did, await loadJoinedProfileId(agent, did).catch(() => undefined)] as const)
      )
      return { facts: new Map(all.map((p) => [p.did, p])), joined: new Map(joined) }
    }
    load()
      .then((value) => live && setRead(value))
      // Unread: nothing is named, so nothing is shown by its label instead.
      .catch(() => live && setRead({ facts: new Map(), joined: new Map(), failed: true }))
    return () => {
      live = false
    }
  }, [agent, round])

  const profiles = store.rCard?.profiles
  const active = store.rCard?.activeProfileId
  const naming = useMemo<PersonaNaming>(
    () => ({
      t,
      nameIn: (communityDid) => myNameFrom(profiles ?? [], read?.joined.get(communityDid), active).name,
      communityOf: (communityDid) => communityLabelAloneOf(communityDid, t),
      dateOf: localDate,
    }),
    [t, profiles, active, read]
  )
  const facts = read?.facts
  const displaysOf = useCallback(
    (dids: string[]) =>
      personaDisplays(
        dids.map((did) => facts?.get(did)).filter((f): f is PersonaFacts => f !== undefined),
        naming
      ),
    [facts, naming]
  )
  const displayOf = useCallback(
    (did: string) => {
      const found = facts?.get(did)
      return found ? personaDisplay(found, naming) : undefined
    },
    [facts, naming]
  )
  const vtaOf = useCallback((did: string) => facts?.get(did)?.vtaDid, [facts])
  const ready = read !== undefined
  const failed = read?.failed === true
  // One object per read, so a hook that depends on it reloads when the names change, not on every render.
  return useMemo(
    () => ({ ready, failed, displaysOf, displayOf, vtaOf, refresh }),
    [ready, failed, displaysOf, displayOf, vtaOf, refresh]
  )
}
