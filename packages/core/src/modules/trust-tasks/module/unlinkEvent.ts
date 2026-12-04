/**
 * Said when this phone loses an agent: an unlink, of this phone's own agent or another linked one (vtaAgent `unlink`,
 * `unlinkAgent`), said before anything of it is let go; and the agent no longer accepting this phone (the link moved to
 * `revoked`, `revoked: true`), most often because the phone was lost and revoked from another device. What the phone
 * keeps for the agent's identities goes with it: the rooms' kept posts (rooms/messageCache) empty on it, every
 * identity's, whichever agent is named (the safe direction; the cache refills).
 *
 * Said before an unlink is known to succeed, and said again if it is retried: an emptying that turns out not to have
 * been needed only costs a refill. Moving it after the unlink would leave the posts for an unlink that half-ran.
 *
 * @module trust-tasks/module/unlinkEvent
 */
export const VTA_UNLINKING_EVENT = 'vta:unlinking'

/**
 * An unlink's own start and end, a pair for each: both carry its `token`, so an end is matched to its start even when
 * one agent is unlinked twice. Said beside {@link VTA_UNLINKING_EVENT}, which is unchanged: begun right after it, over
 * when that unlink has finished, whether it worked or not (the stored links say which). A tap that finds an unlink of
 * that agent already running ends its own pair at once.
 */
export const VTA_UNLINK_BEGUN_EVENT = 'vta:unlink-begun'
export const VTA_UNLINK_OVER_EVENT = 'vta:unlink-over'

/** What both of an unlink's pair carry. `vtaDid` is undefined for an unlink with no agent linked. */
export type UnlinkPair = { token: string; vtaDid: string | undefined }

let unlinks = 0
/** A token for one unlink. Unique within a run of the app; never a secret. */
export const newUnlinkToken = (): string => `unlink-${Date.now().toString(36)}-${++unlinks}`
