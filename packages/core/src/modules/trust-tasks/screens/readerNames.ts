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
 * Beside the name, whether that connection is a website (`kind: 'site'`): set only by the approve flow from a scanned
 * code, so it is the one thing that says site or agent. A request itself never says.
 *
 * @module trust-tasks/screens/readerNames
 */
import { useAgent } from '@bifold/react-hooks'
import { useEffect, useState } from 'react'

import { HcpConnectionStore } from '../../connected-agents/hcp/store'
import type { HcpConnection } from '../../connected-agents/hcp/types'

/** A name kept for a requester key, and whether its connection is a website (else an AI agent). */
export interface KeptReader {
  name: string
  kind?: 'site'
}

/** Each requester key's kept name: the newest checked connection of that key with a name, by its client VID. */
export function localReaderNames(
  connections: ReadonlyArray<Pick<HcpConnection, 'id' | 'name' | 'unchecked' | 'listed' | 'approvedAt' | 'kind'>>
): Readonly<Record<string, KeptReader>> {
  const names: Record<string, KeptReader & { at: string }> = {}
  for (const c of connections) {
    if (c.unchecked || c.listed) continue
    const name = typeof c.name === 'string' ? c.name.trim() : ''
    if (!name) continue
    const at = c.approvedAt ?? ''
    const kept = names[c.id]
    if (!kept || at > kept.at) names[c.id] = { name, at, ...(c.kind === 'site' ? { kind: 'site' as const } : {}) }
  }
  return Object.fromEntries(Object.entries(names).map(([id, { name, kind }]) => [id, kind ? { name, kind } : { name }]))
}

/** {@link localReaderNames} of the stored connections, read once per agent; empty until read, or when the read fails. */
export function useLocalReaderNames(): Readonly<Record<string, KeptReader>> {
  const { agent } = useAgent()
  const [names, setNames] = useState<Readonly<Record<string, KeptReader>>>({})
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
