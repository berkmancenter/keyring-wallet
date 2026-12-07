/**
 * The names this phone keeps for the keys that read the person's profile (HCP connections), for naming a
 * memory-access request in Requests by the name given at an earlier connect.
 *
 * Read only: the HCP lane's own store (`connected-agents/hcp/store.ts`) is listed and nothing is written. A name is
 * taken only from a connection made with the scan and its number (not `unchecked`): a connection approved from
 * Requests, or read from the VTA's grant list, carries the name the agent gave itself, which is no name of the
 * person's. Even a kept name is only what the person (or the site's code) typed, so the row that shows it still says
 * the name is not checked.
 *
 * @module trust-tasks/screens/readerNames
 */
import { useAgent } from '@bifold/react-hooks'
import { useEffect, useState } from 'react'

import { HcpConnectionStore } from '../../connected-agents/hcp/store'
import type { HcpConnection } from '../../connected-agents/hcp/types'

/** Each requester key's kept name: the newest checked connection of that key with a name, by its client VID. */
export function localReaderNames(
  connections: ReadonlyArray<Pick<HcpConnection, 'id' | 'name' | 'unchecked' | 'listed' | 'approvedAt'>>
): Readonly<Record<string, string>> {
  const names: Record<string, { name: string; at: string }> = {}
  for (const c of connections) {
    if (c.unchecked || c.listed) continue
    const name = typeof c.name === 'string' ? c.name.trim() : ''
    if (!name) continue
    const at = c.approvedAt ?? ''
    const kept = names[c.id]
    if (!kept || at > kept.at) names[c.id] = { name, at }
  }
  return Object.fromEntries(Object.entries(names).map(([id, { name }]) => [id, name]))
}

/** {@link localReaderNames} of the stored connections, read once per agent; empty until read, or when the read fails. */
export function useLocalReaderNames(): Readonly<Record<string, string>> {
  const { agent } = useAgent()
  const [names, setNames] = useState<Readonly<Record<string, string>>>({})
  useEffect(() => {
    if (!agent) return
    let live = true
    Promise.resolve()
      .then(() => new HcpConnectionStore(agent).list())
      .then((connections) => {
        if (live) setNames(localReaderNames(connections))
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [agent])
  return names
}
