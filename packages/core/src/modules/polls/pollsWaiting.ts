/**
 * The polls waiting for the member, for the Waiting for you stack on Messages (community-polls-plan.md, "Where polls
 * appear"): an open poll in a community they belong to, that they haven't voted in and haven't hidden.
 *
 * **When it asks.** Only while the app is in the foreground: when the app opens, when it comes back to the foreground,
 * and once an hour while it stays open. Never in the background, and never on a screen's focus: each
 * check is one signed list read per community, and the community sees each one. Messages coming into focus re-reads
 * only this phone's own records, so a poll voted in leaves the stack at once, with nothing asked of anyone.
 *
 * **What it keeps.** The list in memory, and what the member hid ("Not now") in one record in the agent's encrypted
 * store: per poll, its close and when it comes back. Never the question, the title or which identity is the member's:
 * the card names the community and the closing date only, and nothing here is logged or said in a notice.
 *
 * **Not now.** It hides the card on this phone, and the card comes back once, at a random time before the close, so it
 * never prompts a vote at a moment that could be paired with the ticket. Hidden again after that, it stays hidden until
 * the poll closes. The record is rewritten, never deleted: a poll that has closed falls out of it on the next write.
 *
 * **A community left.** Its cards leave the stack as soon as the leave is done (`ROOMS_LEFT_EVENT`), not at the next
 * check, and a check already under way shows none of what it read there.
 *
 * @module polls/pollsWaiting
 */
import type { Agent } from '@credo-ts/core'
import { useAgent } from '@bifold/react-hooks'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { AppState, DeviceEventEmitter } from 'react-native'

import { createKeyLock } from '../../utils/keyLock'
import { ROOMS_LEFT_EVENT } from '../rooms/useMyRooms'
import { GenericRecordsCommunityStore, isCurrentMembership } from '../trust-tasks/module/VtiCommunityStore'
import { COMMUNITY_CHANGED_EVENT, type CommunityChangedEvent } from '../trust-tasks/module/communityChanged'
import { vtaAgent } from '../trust-tasks/module/vtaAgent'

import type { PollService } from './pollService'
import { isPollsCheckParallelOn } from './pollsReadSwitch'
import { usePollService } from './usePolls'

/** One poll waiting for the member: which community, which poll, and when it closes. Nothing it asks or says. */
export interface PollWaiting {
  communityDid: string
  electionId: string
  votingClosesAt: string
}

/** Once an hour while the app is open. */
export const POLLS_CHECK_MS = 60 * 60 * 1000

/** The shortest gap between two checks: the app opening and coming to the foreground often arrive together. */
export const POLLS_CHECK_FLOOR_MS = 60_000

const keyOf = (communityDid: string, electionId: string) => `${communityDid} ${electionId}`

// ---- the list, in memory ----

const waiting: { items?: readonly PollWaiting[]; listeners: Set<() => void> } = { listeners: new Set() }
const NONE: readonly PollWaiting[] = []

function publish(items: readonly PollWaiting[]) {
  waiting.items = items
  waiting.listeners.forEach((listener) => listener())
}

const subscribe = (listener: () => void) => {
  waiting.listeners.add(listener)
  return () => void waiting.listeners.delete(listener)
}

/** The polls the last check found, all or one community's, without any that has closed since. */
export function usePollsWaiting(communityDid?: string, now: number = Date.now()): readonly PollWaiting[] {
  const items = useSyncExternalStore(subscribe, () => waiting.items ?? NONE)
  return useMemo(
    () => items.filter((p) => (!communityDid || p.communityDid === communityDid) && now < Date.parse(p.votingClosesAt)),
    [items, communityDid, now]
  )
}

/** Put a list in place, as a check does (tests). */
export const publishPollsWaiting = (items: readonly PollWaiting[]): void => publish(items)

/** Forget the list (tests). */
export function resetPollsWaiting(): void {
  waiting.items = undefined
  waiting.listeners.forEach((listener) => listener())
}

// ---- a community left ----

/** One set per check under way: the communities left since that check began, whose cards it must not put back. */
const leftDuringChecks = new Set<Set<string>>()

/**
 * The phone has left this community (roomsLeave, once the leave is done): its cards leave the stack now. A check
 * already under way read the memberships before the leave, so it is told too and shows none of this community. In
 * memory only: nothing kept on this phone changes. A phone with several agents can hold a second identity's membership
 * in the same community, which the leave keeps (VtiCommunityStore.forgetCommunity, by identity): its cards go too,
 * and the next check, which reads the memberships, puts them back.
 */
export function dropLeftCommunity(communityDid: string): void {
  leftDuringChecks.forEach((left) => left.add(communityDid))
  const items = waiting.items
  if (items?.some((p) => p.communityDid === communityDid)) publish(items.filter((p) => p.communityDid !== communityDid))
}
// A check that starts after the leave needs no telling because of an order kept elsewhere: the event comes only once the
// leave is done (afterLeavingCommunity, after vtiJoin's leaveCommunity has deleted the membership), so that check's
// memberCommunities no longer finds the community. An event sent before the membership is gone (say, early, for a
// faster screen) would let such a check put the cards back, and no row here would fail.
DeviceEventEmitter.addListener(ROOMS_LEFT_EVENT, dropLeftCommunity)

// ---- what the member hid ----

/** A hidden poll: its close, and when it comes back. No `returnAt`: hidden until the close (the second Not now). */
export interface HiddenPoll {
  closesAt: number
  returnAt?: number
}
export type HiddenPolls = Readonly<Record<string, HiddenPoll>>

export function isHidden(hidden: HiddenPolls, communityDid: string, electionId: string, now: number): boolean {
  const h = hidden[keyOf(communityDid, electionId)]
  if (!h) return false
  return h.returnAt === undefined || now < h.returnAt
}

/** A random time before the close: somewhere in the middle three fifths of what is left, never at once, never at it. */
export function returnTime(now: number, closesAt: number, random: () => number = Math.random): number | undefined {
  const left = closesAt - now
  if (left <= 0) return undefined
  return Math.floor(now + left * (0.2 + 0.6 * random()))
}

/**
 * Not now. The first time, the poll comes back once at a random time before its close; once it has come back, Not now
 * hides it until the close. Polls that have closed are dropped on the way.
 */
export function hideOnce(
  hidden: HiddenPolls,
  poll: PollWaiting,
  now: number,
  random: () => number = Math.random
): HiddenPolls {
  const key = keyOf(poll.communityDid, poll.electionId)
  const closesAt = Date.parse(poll.votingClosesAt)
  const next: Record<string, HiddenPoll> = {}
  for (const [k, h] of Object.entries(hidden)) if (h.closesAt > now) next[k] = h
  next[key] = hidden[key] ? { closesAt } : { closesAt, returnAt: returnTime(now, closesAt, random) }
  return next
}

const HIDDEN_ID = 'polls-card-hidden'
const inTurn = createKeyLock()

const asHidden = (content: unknown): HiddenPolls => {
  const hidden = (content as { hidden?: unknown } | undefined)?.hidden
  if (!hidden || typeof hidden !== 'object') return {}
  const out: Record<string, HiddenPoll> = {}
  for (const [k, v] of Object.entries(hidden as Record<string, unknown>)) {
    const h = v as { closesAt?: unknown; returnAt?: unknown }
    if (typeof h?.closesAt !== 'number') continue
    out[k] = typeof h.returnAt === 'number' ? { closesAt: h.closesAt, returnAt: h.returnAt } : { closesAt: h.closesAt }
  }
  return out
}

export function loadHiddenPolls(agent: Agent): Promise<HiddenPolls> {
  return inTurn(HIDDEN_ID, async () => asHidden((await agent.genericRecords.findById(HIDDEN_ID))?.content))
}

async function saveHiddenPolls(agent: Agent, hidden: HiddenPolls): Promise<void> {
  const record = await agent.genericRecords.findById(HIDDEN_ID)
  if (record) {
    record.content = { hidden }
    await agent.genericRecords.update(record)
  } else {
    await agent.genericRecords.save({ id: HIDDEN_ID, content: { hidden }, tags: { type: HIDDEN_ID } })
  }
}

/**
 * Not now on a card: it leaves the stack at once, and what was hidden is kept. Resolves to whether this was the first
 * Not now (the card comes back once) and an undo that puts both back as they were.
 */
export async function hidePollCard(
  agent: Agent,
  poll: PollWaiting,
  now: number = Date.now(),
  random: () => number = Math.random
): Promise<{ comesBack: boolean; undo: () => Promise<void> }> {
  const before = waiting.items ?? NONE
  const { previous, next } = await inTurn(HIDDEN_ID, async () => {
    const previous = asHidden((await agent.genericRecords.findById(HIDDEN_ID))?.content)
    const next = hideOnce(previous, poll, now, random)
    await saveHiddenPolls(agent, next)
    return { previous, next }
  })
  publish(before.filter((p) => !(p.communityDid === poll.communityDid && p.electionId === poll.electionId)))
  return {
    comesBack: next[keyOf(poll.communityDid, poll.electionId)]?.returnAt !== undefined,
    undo: async () => {
      await inTurn(HIDDEN_ID, () => saveHiddenPolls(agent, previous))
      publish(before)
    },
  }
}

// ---- the check ----

/**
 * The polls waiting in these communities: voting open, not closed, not voted in or on its way, not hidden. A community
 * that can't be read is skipped this time.
 *
 * With `POLLS_CHECK_PARALLEL` on, every community is asked at once (each on its own identity's session; listings on the
 * shared one take turns there), and `onEach` hears the list so far as each one answers, in the communities' order.
 * Off: one community after another, as before.
 *
 * `onUnread` hears each community that couldn't be read: the list alone can't tell it from one with no poll waiting.
 */
export async function findPollsWaiting(
  service: Pick<PollService, 'readPolls' | 'record'>,
  communityDids: readonly string[],
  hidden: HiddenPolls,
  now: number,
  onEach?: (answered: ReadonlyMap<string, PollWaiting[]>) => void,
  onUnread?: (communityDid: string) => void
): Promise<PollWaiting[]> {
  const communities = [...new Set(communityDids)]
  const answered = new Map<string, PollWaiting[]>()
  const readOne = async (communityDid: string) => {
    let polls
    try {
      polls = await service.readPolls(communityDid, { state: 'voting' })
    } catch {
      onUnread?.(communityDid)
      answered.set(communityDid, [])
      onEach?.(answered)
      return
    }
    const found: PollWaiting[] = []
    for (const poll of polls) {
      if (poll.state !== 'voting') continue
      if (now < Date.parse(poll.votingOpensAt) || now >= Date.parse(poll.votingClosesAt)) continue
      const record = await service.record(communityDid, poll.electionId).catch(() => undefined)
      if (record?.votedAt !== undefined || record?.pending) continue
      if (isHidden(hidden, communityDid, poll.electionId, now)) continue
      if (found.some((p) => p.electionId === poll.electionId)) continue
      found.push({ communityDid, electionId: poll.electionId, votingClosesAt: poll.votingClosesAt })
    }
    answered.set(communityDid, found)
    onEach?.(answered)
  }
  if (isPollsCheckParallelOn()) await Promise.all(communities.map(readOne))
  else for (const communityDid of communities) await readOne(communityDid)
  return communities.flatMap((c) => answered.get(c) ?? [])
}

/**
 * What the stack shows while a check is under way: each community that has answered with what it said, and every other
 * with what the stack shows for it now (the last check's, less any hidden since), in the communities' order. A
 * community no longer in the list shows nothing.
 */
export function mergeAnswered(
  shown: readonly PollWaiting[],
  communityDids: readonly string[],
  answered: ReadonlyMap<string, PollWaiting[]>
): PollWaiting[] {
  return [...new Set(communityDids)].flatMap((c) => answered.get(c) ?? shown.filter((p) => p.communityDid === c))
}

/** The communities this phone is a current member of, once each. */
async function memberCommunities(agent: Agent): Promise<string[]> {
  const memberships = await new GenericRecordsCommunityStore(agent).listMemberships()
  return [...new Set(memberships.filter(isCurrentMembership).map((m) => m.communityDid))]
}

/**
 * Messages coming into focus: drop any poll voted in since the last check, from this phone's own records. Nothing is
 * asked of a community.
 */
export async function dropVotedPolls(service: Pick<PollService, 'record'>): Promise<void> {
  const items = waiting.items
  if (!items?.length) return
  const keep: PollWaiting[] = []
  for (const p of items) {
    const record = await service.record(p.communityDid, p.electionId).catch(() => undefined)
    if (record?.votedAt === undefined && !record?.pending) keep.push(p)
  }
  if (keep.length !== items.length) publish(keep)
}

/** Whether two lists name the same communities, whatever the order. */
const sameCommunities = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((c) => b.includes(c))

/**
 * The check, run from the tab navigator: when the app opens, when it comes back to the foreground, and once an hour
 * while it stays there; never in the background. Nothing is asked without a linked agent.
 *
 * Also when the communities this phone is a member of change (a join, a rejoin, a removal), past the floor, so a
 * community just joined shows its polls without waiting for the next hour. A membership written again with no
 * community added or gone (a card refreshed, say) asks no one: the memberships are read on the phone and compared with
 * what was last asked, or is about to be.
 *
 * One check at a time. A change heard while a check is asking is asked once more right after it, however many
 * memberships were written meanwhile: a sweep that brings cards for several communities, each written on its own and
 * each heard on its own, costs one check after the one under way, not one each.
 *
 * A community that couldn't be read was asked but hasn't answered, so the next membership written asks again even with
 * the communities unchanged. That one keeps to the floor: a community that stays unreachable costs at most one check
 * a minute, and only while memberships are being written.
 *
 * A check cut off by the app going to the background shows nothing of what it is told after that, so it is run again on
 * coming back, inside the floor too: a community joined just before switching apps doesn't wait for the hour.
 */
export function usePollsWaitingCheck(): void {
  const { agent } = useAgent()
  const service = usePollService()
  const linked = useSyncExternalStore(vtaAgent.subscribe, () => vtaAgent.getState().link.kind === 'linked')
  const [active, setActive] = useState(AppState.currentState !== 'background')

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => setActive(state !== 'background'))
    return () => subscription?.remove()
  }, [])

  useEffect(() => {
    if (!agent || !service || !linked || !active) return
    let live = true
    // A check is asking; a membership change was heard that it may not have read, so ask again past the floor.
    let checking = false
    let askAgain = false
    const check = async () => {
      if (checking) return
      if (!askAgain && Date.now() - lastCheck < POLLS_CHECK_FLOOR_MS) return
      askAgain = false
      checking = true
      lastCheck = Date.now()
      const left = new Set<string>()
      leftDuringChecks.add(left)
      try {
        const [communities, hidden] = await Promise.all([
          memberCommunities(agent as Agent),
          loadHiddenPolls(agent as Agent),
        ])
        if (live) knownCommunities = communities
        // Each community's cards as it answers (POLLS_CHECK_PARALLEL): the others keep what the stack shows until theirs do.
        const stillIn = () => communities.filter((c) => !left.has(c))
        const unread = new Set<string>()
        const found = await findPollsWaiting(
          service,
          communities,
          hidden,
          Date.now(),
          (answered) => {
            if (live && isPollsCheckParallelOn()) publish(mergeAnswered(waiting.items ?? NONE, stillIn(), answered))
          },
          (communityDid) => unread.add(communityDid)
        )
        if (live) {
          unreadCommunities = unread
          publish(found.filter((p) => !left.has(p.communityDid)))
        }
      } catch {
        // The stack keeps what it shows. This is for this phone's own records failing to read, before any community is
        // asked (one that can't be read is caught on its own), so the next membership written asks. Anything else that
        // threw here, a listener of the stack say, would cost one more check then.
        if (live) knownCommunities = undefined
      } finally {
        leftDuringChecks.delete(left)
        checking = false
        if (askAgain && live) void check()
      }
    }
    void check()
    const timer = setInterval(() => void check(), POLLS_CHECK_MS)
    const membershipChanged = DeviceEventEmitter.addListener(
      COMMUNITY_CHANGED_EVENT,
      (event?: CommunityChangedEvent) => {
        if (event?.what !== 'membership') return
        void memberCommunities(agent as Agent)
          .then((now) => {
            if (!live) return
            if (knownCommunities && sameCommunities(now, knownCommunities)) {
              // Nothing new to ask, unless one of them couldn't be read last time: inside the floor, that waits.
              return now.some((c) => unreadCommunities.has(c)) ? check() : undefined
            }
            // Decided now, before any asking: the rest of a burst compares equal and asks no one.
            knownCommunities = now
            askAgain = true
            return check()
          })
          .catch(() => undefined)
      }
    )
    return () => {
      live = false
      clearInterval(timer)
      membershipChanged.remove()
      // Cut off mid-check (the app went to the background): what it is told from here on is not shown, so the next start
      // asks past the floor, for the change that started it or one still waiting. A check that finished keeps the floor.
      if (checking) lastCheck = 0
    }
  }, [agent, service, linked, active])
}

let lastCheck = 0
/**
 * The communities a check last asked, or is about to ask because a membership change was heard: a change that leaves
 * them as they are asks no one.
 */
let knownCommunities: readonly string[] | undefined
/** Those of them the last check couldn't read: asked, with no answer yet. */
let unreadCommunities: ReadonlySet<string> = new Set()

/** Forget when the last check ran, and what it asked (tests). */
export function resetPollsCheckFloor(): void {
  lastCheck = 0
  knownCommunities = undefined
  unreadCommunities = new Set()
}
