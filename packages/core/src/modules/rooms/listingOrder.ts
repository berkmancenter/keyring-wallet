/**
 * The order a room's listings were asked in, per service, room and the identity they were asked as: the agent's answers
 * come in any order, so a refusal of one asked before the newest that succeeded says nothing of now. Kept for the run,
 * beside the service, so a screen opened again counts what the one before it asked.
 *
 * @module rooms/listingOrder
 */
interface Order {
  asked: number
  newestAnswered: number
}
const orders = new WeakMap<object, Map<string, Order>>()

export interface AskedListing {
  /** It succeeded. */
  answered: () => void
  /** One asked after it has succeeded. */
  overtaken: () => boolean
}

/** Numbers a listing of the room, now being asked. */
export function askedListing(service: object, roomId: string, identity: string | undefined): AskedListing {
  let byRoom = orders.get(service)
  if (!byRoom) orders.set(service, (byRoom = new Map()))
  const key = JSON.stringify([roomId, identity ?? null])
  let order = byRoom.get(key)
  if (!order) byRoom.set(key, (order = { asked: 0, newestAnswered: 0 }))
  const of = order
  const n = ++of.asked
  return {
    answered: () => {
      of.newestAnswered = Math.max(of.newestAnswered, n)
    },
    overtaken: () => n < of.newestAnswered,
  }
}
