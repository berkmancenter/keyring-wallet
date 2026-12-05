/**
 * The phone telling its agent it is still here (#10, plan part F).
 *
 * While the phone is linked, each tick registers it once (with the default
 * name, so a name the person chose on the link screen is never overwritten),
 * sends a heartbeat, and reads the agent's devices. Another device seen within
 * the liveness window is acting as the same agent; the person is told once per
 * device that becomes live, as openvtc does (`device_presence.rs`: siblings
 * "that were not live last time we looked"), because two devices on one
 * persona share its mediator connection and interrupt each other.
 *
 * The tick runs every {@link HEARTBEAT_INTERVAL_MS} from app start
 * ({@link useAgentPresence}), so a notice listener mounted near the root hears
 * the first one. An agent that cannot be reached is tried again next tick.
 * A failed tick is handed on (`onFailed`): the agent refuses a phone another
 * device removed ("DID not in ACL"), and the controller moves the link on
 * that, as it does for a refused sign-in.
 *
 * @module trust-tasks/module/vtaPresence
 */
import { useEffect, useRef } from 'react'
import { DeviceEventEmitter, Platform } from 'react-native'

import type { VtaLinkState } from './vtaLinkMachine'
import { deviceRefusalOf } from './vtaOwner'
import { VtiRefusal } from './vtiAgent'
import { releaseWarn } from './releaseLog'

import {
  defaultDeviceName,
  heartbeat,
  HEARTBEAT_INTERVAL_MS,
  listRegisteredDevices,
  liveSiblings,
  registerThisDevice,
  type AgentDevice,
  type AgentDevicePort,
} from './vtaDevices'

/**
 * Whether the phone's link to its agent is up: linked, with a session online.
 * Presence runs only then, and starts over — beating at once — each time it
 * comes up.
 */
export function isLinkOnline(link: VtaLinkState): boolean {
  return link.kind === 'linked' && link.connection.kind === 'online'
}

/** The link as one word or two, for a Release line: `linked/online`, `linked/reconnecting`, `notLinked`. */
export function linkSummary(link: VtaLinkState | undefined): string {
  if (!link) return 'unknown'
  return link.kind === 'linked' ? `linked/${link.connection.kind}` : link.kind
}

/** Emitted with the {@link AgentDevice} when another device starts acting as this agent. */
export const SIBLING_SEEN_EVENT = 'keyring/agent-sibling-seen'

export interface AgentPresenceDeps {
  /** A signed-in client while the phone is linked; undefined otherwise. */
  port: () => Promise<AgentDevicePort | undefined>
  platform: string
  now?: () => Date
  onSiblingSeen: (device: AgentDevice) => void
  /** A tick that failed, for the controller to read (a removed phone's refusal). */
  onFailed?: (error: unknown) => void
  log?: (message: string) => void
  /** The link now, said on the tick's Release lines (IN-350: a removal the heartbeat never reported). */
  link?: () => VtaLinkState | undefined
  /** Run `fn` once after `ms`; answers a cancel. setTimeout by default; tests pass their own. */
  schedule?: (fn: () => void, ms: number) => () => void
}

/**
 * How long after a tick that failed for a passing reason (no answer, not connected, a timeout) one more tick is
 * tried, instead of the next regular one five minutes later. Seen on a phone: back in the foreground, the link read
 * online while the agent client was not connected yet, both start-up steps failed with "not connected", and nothing
 * tried again until the loop happened to restart. Also the shortest time between two ticks a quick retry allows.
 */
export const PRESENCE_QUICK_RETRY_MS = 15_000

/**
 * How long a tick waits for the heartbeat's answer. Nothing else waits on it (it goes beside the agent client's
 * queue, vtaReadLane.ts), so this bounds only the tick: an answer usually comes within a second, and one that has not
 * in this long is taken as none, and tried again next tick.
 */
export const PRESENCE_HEARTBEAT_TIMEOUT_MS = 10_000

/** How many healthy ticks in a row before an "ok" is said again with no change: once an hour at five minutes. */
export const PRESENCE_OK_EVERY = 12

/**
 * The agent and phone pairs this phone has registered with since the app started, kept apart from any one
 * {@link AgentPresence}: the loop is rebuilt whenever its effect runs again (it started twice within a second on one
 * return, report G6FD-X4NA), and each new one asked `device/register` again. The agent answered `alreadyRegistered`,
 * and the ask held the agent client's one-at-a-time queue, with the person's own reads behind it, for about 3 s at
 * every return. A new link is a new phone DID, and is registered.
 */
const registeredWith = new Set<string>()
/**
 * The register asked for a pair and not answered yet: one at a time per pair, so two loops that tick together (the
 * effect run twice) ask once, and the second waits for that answer. Each ask is a new task document (`port.task`).
 */
const registering = new Map<string, Promise<boolean>>()

/**
 * Forget what this phone registered with the agent `vtaDid`: on an unlink, a revoke and a new link (a re-pair), so
 * the next tick registers again. A register still out for it is not recorded when it answers.
 */
export function dropPresenceRegistration(vtaDid: string): void {
  const prefix = `${vtaDid}\n`
  for (const pair of [...registeredWith]) if (pair.startsWith(prefix)) registeredWith.delete(pair)
  for (const pair of [...registering.keys()]) if (pair.startsWith(prefix)) registering.delete(pair)
}

/** The agents this phone is recorded as registered with (`vtaDid`s). For tests only. */
export function presenceRegisteredForTests(): string[] {
  return [...registeredWith].map((pair) => pair.split('\n')[0])
}

/** Forgets every pair registered, and every register out. For tests only. */
export function presenceRegistryForTests(): void {
  registeredWith.clear()
  registering.clear()
}

export class AgentPresence {
  private registered = false
  private announced = new Set<string>()
  private running = false
  /** The last healthy line said ("ok (…)" or "skipped, …"), and how many ticks have read the same since. */
  private quiet?: { line: string; since: number }
  /** The quick retry armed after a failed tick (its cancel), if any. */
  private retry?: () => void
  /** A quick retry was armed since the last tick that passed: one per failure streak, never a loop. */
  private retriedSinceOk = false
  /** When the last tick started, in ms: a quick retry never runs closer than {@link PRESENCE_QUICK_RETRY_MS} to it. */
  private lastStartedAt = 0
  private stopped = false

  constructor(private readonly deps: AgentPresenceDeps) {}

  private nowMs(): number {
    return (this.deps.now?.() ?? new Date()).getTime()
  }

  /** Stop: no quick retry runs after this. The regular timer is the hook's to clear. */
  stop(): void {
    this.stopped = true
    this.retry?.()
    this.retry = undefined
  }

  /**
   * After a tick that failed for a passing reason: one more tick, {@link PRESENCE_QUICK_RETRY_MS} later. Not after the
   * agent's own refusal (a `VtiRefusal`, such as a removed phone's "DID not in ACL"), which the controller handles; not
   * twice in one failure streak; not when stopped.
   */
  private armQuickRetry(error: unknown): void {
    if (this.stopped || this.retry || this.retriedSinceOk || error instanceof VtiRefusal) return
    this.retriedSinceOk = true
    const schedule =
      this.deps.schedule ??
      ((fn: () => void, ms: number) => {
        const timer = setTimeout(fn, ms)
        return () => clearTimeout(timer)
      })
    this.retry = schedule(() => {
      this.retry = undefined
      if (this.stopped || this.nowMs() - this.lastStartedAt < PRESENCE_QUICK_RETRY_MS) return
      releaseWarn(`[VTA] presence: trying again ${PRESENCE_QUICK_RETRY_MS / 1000} s after a failed tick`)
      void this.tick()
    }, PRESENCE_QUICK_RETRY_MS)
  }

  private linkNow(): string {
    return linkSummary(this.deps.link?.())
  }

  /**
   * A healthy outcome is said when it changes — the first after a start or a failure, or a new link state — and
   * once every {@link PRESENCE_OK_EVERY} ticks, so a log shows the loop alive without a line every five minutes in a
   * channel kept for the few that matter. A failure is always said (below).
   */
  private sayHealthy(line: string): void {
    if (this.quiet?.line === line && ++this.quiet.since < PRESENCE_OK_EVERY) return
    const again = this.quiet?.line === line
    releaseWarn(`[VTA] presence tick: ${line}${again ? `, ${PRESENCE_OK_EVERY} in a row` : ''}`)
    this.quiet = { line, since: 0 }
  }

  /**
   * `device/register` for this phone. A failed claim does not stop the beat: a phone the agent already knows still
   * has to say it is here. True when the agent registered it, or answered that it already had.
   */
  private async register(port: AgentDevicePort, now: Date): Promise<boolean> {
    try {
      await registerThisDevice(port, {
        displayName: defaultDeviceName(this.deps.platform, now),
        platform: this.deps.platform,
      })
      return true
    } catch (e) {
      this.deps.log?.(`[VTA] registering this phone with its agent: ${(e as Error)?.message ?? e}`)
      return false
    }
  }

  /** One round: register once, beat, and announce newly live siblings. Never throws. */
  async tick(): Promise<void> {
    if (this.running) return
    this.running = true
    this.lastStartedAt = this.nowMs()
    try {
      const port = await this.deps.port()
      if (!port) {
        this.sayHealthy(`skipped, no signed-in agent (${this.linkNow()})`)
        return
      }
      const now = this.deps.now?.() ?? new Date()
      // By agent and phone where the client names both; otherwise this loop's own flag, as before.
      const pair = port.vtaDid && port.managerDid ? `${port.vtaDid}\n${port.managerDid}` : undefined
      if (pair && !registeredWith.has(pair)) {
        let run = registering.get(pair)
        if (!run) {
          const asked: Promise<boolean> = this.register(port, now).then((done) => {
            // Forgotten meanwhile (an unlink, a revoke, a re-pair): its answer is not recorded.
            if (registering.get(pair) !== asked) return done
            registering.delete(pair)
            if (done) registeredWith.add(pair)
            return done
          })
          registering.set(pair, asked)
          run = asked
        }
        if (await run) this.registered = true
      } else if (!pair && !this.registered) {
        if (await this.register(port, now)) this.registered = true
      }
      try {
        await heartbeat(port, undefined, PRESENCE_HEARTBEAT_TIMEOUT_MS)
      } catch (e) {
        // The agent no longer holds this phone's binding (`device/heartbeat:notRegistered`, as in oobSignInAgent.ts):
        // the next tick registers it again, whichever loop runs it.
        if (e instanceof VtiRefusal && /notRegistered/.test(`${e.code} ${e.message}`)) {
          this.registered = false
          if (pair) registeredWith.delete(pair)
        }
        throw e
      }
      // device/list alone: an acl/list here held the agent client's one-at-a-time queue for its whole timeout
      // when the agent did not answer it. Without the access list a narrower key that beats can be
      // named too; My devices still marks it limited.
      const live = liveSiblings(await listRegisteredDevices(port), now)
      const liveNow = new Set(live.map((d) => d.did))
      for (const device of live) if (!this.announced.has(device.did)) this.deps.onSiblingSeen(device)
      this.announced = liveNow
      this.retriedSinceOk = false
      this.sayHealthy(`ok (${this.linkNow()})`)
    } catch (e) {
      // Said in Release with its reason class, so a run can tell a removal the agent refused (accessRevoked) from
      // an agent that did not answer (noAnswer) — only the first ends the link.
      releaseWarn(`[VTA] presence tick: failed, ${deviceRefusalOf(e).reason} (${this.linkNow()})`)
      this.quiet = undefined
      this.deps.log?.(`[VTA] telling the agent this phone is here: ${(e as Error)?.message ?? e}`)
      this.deps.onFailed?.(e)
      this.armQuickRetry(e)
    } finally {
      this.running = false
    }
  }
}

/**
 * Run {@link AgentPresence} while the app runs, from app start. `port` answers
 * a signed-in client while the phone is linked (the controller's
 * `presencePort`); `onFailed` hears a failed tick (the controller's
 * `presenceFailed`). Emits {@link SIBLING_SEEN_EVENT}.
 */
export function useAgentPresence(
  port: (() => Promise<AgentDevicePort | undefined>) | undefined,
  onFailed?: (error: unknown) => void,
  log?: (message: string) => void,
  link?: () => VtaLinkState
): void {
  // Read through a ref, not a dependency: an inline getter would otherwise restart the heartbeat on every render.
  const linkRef = useRef(link)
  linkRef.current = link
  useEffect(() => {
    const linkNow = () => linkRef.current?.()
    if (!port) return
    const presence = new AgentPresence({
      port,
      platform: Platform.OS,
      onSiblingSeen: (device) => DeviceEventEmitter.emit(SIBLING_SEEN_EVENT, device),
      onFailed,
      log,
      link: linkNow,
    })
    // One loop at a time, app-wide: a second start (two in 30 ms, seen on a phone) stops the running one first.
    if (runningLoop) {
      releaseWarn(`[VTA] presence: a second start replaced the running loop (${linkSummary(linkNow())})`)
      runningLoop.stop()
    }
    // Started and stopped are said in Release: the heartbeat runs only while the link is online, and a removal it
    // never reported could not be told from a loop that was not running (IN-350).
    releaseWarn(`[VTA] presence: started, every ${HEARTBEAT_INTERVAL_MS / 1000} s (${linkSummary(linkNow())})`)
    void presence.tick()
    const timer = setInterval(() => void presence.tick(), HEARTBEAT_INTERVAL_MS)
    const loop: PresenceLoop = {
      stop: () => {
        clearInterval(timer)
        presence.stop()
        if (runningLoop === loop) runningLoop = undefined
      },
    }
    runningLoop = loop
    return () => {
      // Only its own loop: one a later start replaced is stopped already.
      if (runningLoop !== loop) return
      loop.stop()
      releaseWarn(`[VTA] presence: stopped (${linkSummary(linkNow())})`)
    }
  }, [port, onFailed, log])
}

interface PresenceLoop {
  stop: () => void
}

/** The presence loop running now, app-wide: at most one. */
let runningLoop: PresenceLoop | undefined

/** Whether a presence loop is running now. For tests only. */
export function presenceLoopRunningForTests(): boolean {
  return runningLoop !== undefined
}
