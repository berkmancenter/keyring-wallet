/**
 * The one way the HCP demo reaches the person's own VTA (step 7.27 track C, part 1): Keyring sends `hcp/*`
 * management tasks as its Management Client, signed by its manager identity as every Keyring task is, without
 * `accessToken`. Built like `vtaPorts` in `../services.ts`.
 *
 * Nothing here logs a payload or a response.
 *
 * @module connected-agents/hcp/vtaPort
 */
import type { Agent } from '@credo-ts/core'

import type { VtaSession } from '../services'
import { isHcpEnabled } from './hcpFlag'

/** How long one HCP task may take, in milliseconds. */
export const HCP_TASK_TIMEOUT_MS = 30000

export interface HcpVtaPort {
  task(type: string, payload: Record<string, unknown>): Promise<unknown>
  /**
   * The Trust Task types the VTA lists in its discovery answer (`VtaClient.supportedTypes`, which asks discovery down
   * its own version ladder); undefined when it could not be asked or listed nothing. Absent on a port that cannot ask.
   */
  supportedTypes?(): Promise<string[] | undefined>
}

/**
 * What the port throws when the HCP flags are off. It is not an unreachable VTA: no retry changes it, so `callHcp`
 * gives it its own outcome, `off`, rather than `unreachable`.
 */
export class HcpOffError extends Error {
  public constructor() {
    super('HCP is off')
    this.name = 'HcpOffError'
  }
}

/**
 * The port for the VTA this phone administers. `waitForConsent: false`: a task the phone sends must never wait on an
 * approval the same phone would give. With the HCP flags off it sends nothing and rejects with an `HcpOffError`.
 */
export function hcpVtaPort(agent: Agent, vtaDid: string, session: Pick<VtaSession, 'withAgentSession'>): HcpVtaPort {
  return {
    task: async (type, payload) => {
      if (!isHcpEnabled()) throw new HcpOffError()
      return session.withAgentSession(agent, vtaDid, (client) =>
        client.task(type, payload, HCP_TASK_TIMEOUT_MS, {}, undefined, { waitForConsent: false })
      )
    },
    supportedTypes: async () => {
      if (!isHcpEnabled()) throw new HcpOffError()
      return session.withAgentSession(agent, vtaDid, (client) => client.supportedTypes())
    },
  }
}

export type HcpCallOutcome<T> =
  | { ok: true; value: T }
  | { ok: false; refused: string }
  /** `noAnswer`: the VTA took the task but gave no answer in time, so it may have been done. */
  | { ok: false; unreachable: true; noAnswer?: true }
  | { ok: false; off: true }

/** An {@link HcpCallOutcome} that is not `ok`. */
export type HcpCallFailure = Exclude<HcpCallOutcome<unknown>, { ok: true }>

/**
 * Read a failed {@link HcpCallOutcome} by case, one handler per member. Every caller names every member, and a member
 * added to the union fails the type check here (the `never` below) until it has its handler, and then at every caller
 * until each gives one: no new member can fall into another's branch unnoticed, as `in` tests with an `else` let it.
 */
export function onHcpFailure<R>(
  outcome: HcpCallFailure,
  on: { refused: (code: string) => R; unreachable: (noAnswer: boolean) => R; off: () => R }
): R {
  if ('refused' in outcome) return on.refused(outcome.refused)
  if ('unreachable' in outcome) return on.unreachable(outcome.noAnswer === true)
  if ('off' in outcome) return on.off()
  const unhandled: never = outcome
  throw new Error(`an HCP outcome with no handler: ${Object.keys(unhandled as object).join(', ')}`)
}

/** The VTA's own silence (`VtaNoAnswer`), as opposed to a failure to reach it. */
const isNoAnswer = (error: unknown): boolean =>
  typeof error === 'object' &&
  error !== null &&
  ((error as { name?: unknown }).name === 'VtaNoAnswer' || (error as { code?: unknown }).code === 'vta:noAnswer')

/**
 * One HCP task, its outcome as a value: a VTA refusal (`name === 'VtiRefusal'`) gives `refused` with its `code`
 * (`'unknown'` if it carries none); the HCP flags off (`HcpOffError`) gives `off`, which no retry changes; anything
 * else thrown gives `unreachable`. The value is not checked here: each caller reads the response it expects.
 */
export async function callHcp<T>(
  port: HcpVtaPort,
  type: string,
  payload: Record<string, unknown>
): Promise<HcpCallOutcome<T>> {
  try {
    return { ok: true, value: (await port.task(type, payload)) as T }
  } catch (error: unknown) {
    if (error instanceof HcpOffError) return { ok: false, off: true }
    if (typeof error === 'object' && error !== null && (error as { name?: unknown }).name === 'VtiRefusal') {
      const code = (error as { code?: unknown }).code
      return { ok: false, refused: typeof code === 'string' && code !== '' ? code : 'unknown' }
    }
    if (isNoAnswer(error)) return { ok: false, unreachable: true, noAnswer: true }
    return { ok: false, unreachable: true }
  }
}
