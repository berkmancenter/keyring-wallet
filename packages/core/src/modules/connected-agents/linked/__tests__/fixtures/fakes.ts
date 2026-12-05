/**
 * Fakes for the combined Revoke's tests: both stores in memory, the agent-connect VTA calls and the HCP port, each
 * writing what it sends to one shared `sent` list, so the order of the two halves can be read.
 */
import type { HcpRevokeDeps } from '../../../hcp/revoke'
import type { HcpConnection } from '../../../hcp/types'
import type { RevokeDeps } from '../../../revoke'
import type { AgentConnection } from '../../../types'

import { agentRecord, FIXTURE_NOW } from '../../../testing/fixtures'

export const VTA = 'did:webvh:vta.example:owner'
export const HCP_ID = 'did:key:z6MkNotesHelperHcp'
export const GRANT_ID = 'urn:uuid:3f1c2d4e-5a6b-4c7d-8e9f-0a1b2c3d4e5f'
const BOUND_AT = new Date(FIXTURE_NOW - 3600_000).toISOString()

export function hcpConnection(overrides: Partial<HcpConnection> = {}): HcpConnection {
  return {
    id: HCP_ID,
    vtaDid: VTA,
    name: 'Notes helper',
    grantId: GRANT_ID,
    threadId: 'thread-1',
    approvedAt: new Date(FIXTURE_NOW - 3600_000).toISOString(),
    expiresAt: new Date(FIXTURE_NOW + 3 * 3600_000).toISOString(),
    persistence: 'temporary',
    ...overrides,
  }
}

/** An agent-connect record and an HCP connection, each naming the other. */
export function linkedPair(): { record: AgentConnection; connection: HcpConnection } {
  const record = agentRecord({ hcpLink: { hcpId: HCP_ID, boundAt: BOUND_AT } })
  const connection = hcpConnection({ agentLink: { agentId: record.id, boundAt: BOUND_AT } })
  return { record, connection }
}

/** How a fake VTA answers: `ok`, a refusal, no answer, or an answer that waits until `release()`. */
export type Answer = 'ok' | 'refused' | 'down' | 'held'

const refusal = (code: string) => Object.assign(new Error(code), { name: 'VtiRefusal', code })

/**
 * Both halves over fakes. `grant` and `entry` say how each half's VTA answers; change them between calls. `sent`
 * lists every revoke sent, `'grant'` or `'entry'`, in order.
 */
export function lab(records: AgentConnection[], connections: HcpConnection[]) {
  const sent: ('grant' | 'entry')[] = []
  const mode: { grant: Answer; entry: Answer } = { grant: 'ok', entry: 'ok' }
  let release: () => void = () => undefined
  const held = () =>
    new Promise<void>((resolve) => {
      release = resolve
    })

  const base = new Map(records.map((r) => [r.id, r] as const))
  // The agent-connect side: an entry stays until its revoke is answered `ok`.
  const entries = new Set(records.map((r) => r.agentDid))
  const vta = {
    findAgentEntries: jest.fn(async (query: { deviceId?: string; subject?: string }) => {
      if (mode.entry === 'down') throw new Error('the VTA did not answer')
      const subject = query.subject as string
      return {
        complete: true,
        matches: entries.has(subject) ? [{ entry: { subject } }] : [],
      }
    }),
    revokeSubject: jest.fn(async (subject: string) => {
      sent.push('entry')
      if (mode.entry === 'held') await held()
      if (mode.entry === 'down') throw new Error('the VTA did not answer')
      if (mode.entry === 'refused') throw refusal('acl/revoke:forbidden')
      entries.delete(subject)
      return null
    }),
  }
  const baseStore = {
    list: async () => [...base.values()],
    get: async (id: string) => base.get(id),
    put: async (r: AgentConnection) => void base.set(r.id, r),
    update: async (id: string, change: (r: AgentConnection) => AgentConnection) => {
      const current = base.get(id)
      if (!current) return undefined
      const next = change(current)
      base.set(id, next)
      return next
    },
    findByKey: async (did: string) => [...base.values()].find((r) => r.id === did || r.agentDid === did),
    remove: async (id: string) => void base.delete(id),
  }

  const hcp = new Map(connections.map((c) => [c.key ?? c.id, c] as const))
  const port = {
    task: jest.fn(async (type: string, payload: Record<string, unknown>) => {
      void payload
      sent.push('grant')
      if (mode.grant === 'held') await held()
      if (mode.grant === 'down') throw new Error('the VTA did not answer')
      if (mode.grant === 'refused') throw refusal('hcp:forbidden')
      return { type }
    }),
  }
  const hcpStore = {
    get: async (id: string) => hcp.get(id),
    update: async (id: string, change: (c: HcpConnection) => HcpConnection) => {
      const current = hcp.get(id)
      if (!current) return undefined
      const next = change(current)
      hcp.set(id, next)
      return next
    },
    heldFor: async () => [],
  }

  const deps: { base: RevokeDeps<AgentConnection>; hcp: HcpRevokeDeps } = {
    base: { store: baseStore, vta: vta as unknown as RevokeDeps['vta'], now: () => FIXTURE_NOW, vtaDid: VTA },
    hcp: {
      port,
      store: hcpStore as unknown as HcpRevokeDeps['store'],
      clock: () => new Date(FIXTURE_NOW),
      vtaDid: VTA,
    },
  }
  return {
    deps,
    sent,
    mode,
    vta,
    port,
    /** Let a `held` answer go. */
    release: () => release(),
    /** The records as stored now: what a restart reads. */
    stored: (agentId: string, hcpId: string = HCP_ID) => ({
      record: base.get(agentId) as AgentConnection,
      connection: hcp.get(hcpId) as HcpConnection,
    }),
    hcpStore,
  }
}
