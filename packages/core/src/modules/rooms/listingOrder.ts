/**
 * The order a room's listings were sent in, per service, room and the identity the room acted as: the agent's answers
 * come in any order, so a refusal of one sent before the newest that succeeded says nothing of now. Numbered where the
 * service sends the request, so callers sharing one request share its number (`AgentRoomsService.listNotes`). Kept for
 * the run, beside the service, so a screen opened again counts what the one before it asked.
 *
 * Sent means handed to the agent's client: one it still holds in its queue counts as sent.
 *
 * @module rooms/listingOrder
 */
interface Order {
  sent: number
  newestAnswered: number
}
const orders = new WeakMap<object, Map<string, Order>>()
/** The request a failure ended: callers sharing it are given the same error. */
const failures = new WeakMap<object, { order: Order; n: number; identity: string | undefined }>()

export interface SentListing {
  /** It succeeded. */
  answered: () => void
  /** It failed, with the error its callers are given. */
  failed: (error: unknown) => void
}

/** Numbers a listing of the room, now being sent. */
export function sentListing(service: object, roomId: string, identity: string | undefined): SentListing {
  let byRoom = orders.get(service)
  if (!byRoom) orders.set(service, (byRoom = new Map()))
  const key = JSON.stringify([roomId, identity ?? null])
  let order = byRoom.get(key)
  if (!order) byRoom.set(key, (order = { sent: 0, newestAnswered: 0 }))
  const of = order
  const n = ++of.sent
  return {
    answered: () => {
      of.newestAnswered = Math.max(of.newestAnswered, n)
    },
    failed: (error) => {
      if (typeof error === 'object' && error !== null) failures.set(error, { order: of, n, identity })
    },
  }
}

/** Whether a listing sent after the one this error ended has succeeded. False for an error of no numbered listing. */
export function listingOvertaken(error: unknown): boolean {
  const failure = failures.get(error as object)
  return failure !== undefined && failure.n < failure.order.newestAnswered
}

/** The identity the room acted as when the listing this error ended was sent; else `asked`. */
export function listingSentAs(error: unknown, asked: string | undefined): string | undefined {
  const failure = failures.get(error as object)
  return failure ? failure.identity : asked
}
