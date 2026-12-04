/**
 * Both unlinks say so before anything of the agent is let go (unlinkEvent): the rooms' kept posts empty on it
 * (rooms/messageCache, messageCacheMatrix.test.ts). This phone's own agent, and another linked one, each by its DID.
 * What either unlink then does is vtaAgentLink.test.ts's; here only the word that goes first.
 */
import { DeviceEventEmitter } from 'react-native'

import { VTA_UNLINK_BEGUN_EVENT, VTA_UNLINK_OVER_EVENT, VTA_UNLINKING_EVENT } from '../module/unlinkEvent'
import { vtaAgent, VtaAgentController } from '../module/vtaAgent'

const WORK = 'did:webvh:agent:work'
/** A controller whose look at another agent cannot connect: the unlink goes on at once, not after its deadline. */
function offline(): VtaAgentController {
  const controller = new VtaAgentController()
  controller.configure({
    lookClient: () => ({
      connect: async () => {
        throw new Error('offline')
      },
      disconnect: async () => undefined,
      task: async () => {
        throw new Error('offline')
      },
    }),
    // No agent is kept on this phone: nothing to forget, nothing to list.
    linkStore: () =>
      ({
        get: async () => undefined,
        list: async () => [],
        set: async () => undefined,
        clear: async () => undefined,
        remove: async () => undefined,
      }) as never,
    identityStore: () => ({ forgetManager: async () => undefined }) as never,
  })
  return controller
}

function heard() {
  const said: unknown[] = []
  const sub = DeviceEventEmitter.addListener(VTA_UNLINKING_EVENT, (e) => said.push(e))
  return { said, stop: () => sub.remove() }
}

describe('an unlink says it is unlinking first', () => {
  it("this phone's own agent: said once, before the unlink goes on (with no agent linked, no DID)", async () => {
    const h = heard()
    try {
      await vtaAgent.unlink({} as never).catch(() => undefined)
      expect(h.said).toEqual([{ vtaDid: undefined }])
    } finally {
      h.stop()
    }
  })

  it('another linked agent: said once, with its DID', async () => {
    const h = heard()
    try {
      // Said before its first wait: the unlink's own waits (its telling, its deadline) run on fake time.
      jest.useFakeTimers()
      const unlinking = offline()
        .unlinkAgent({} as never, WORK)
        .catch(() => undefined)
      expect(h.said).toEqual([{ vtaDid: WORK }])
      await jest.runAllTimersAsync()
      await unlinking
      expect(h.said).toEqual([{ vtaDid: WORK }])
    } finally {
      jest.useRealTimers()
      h.stop()
    }
  })

  it('control: nothing is said without an unlink', () => {
    const h = heard()
    try {
      expect(h.said).toEqual([])
    } finally {
      h.stop()
    }
  })
})

/** Every unlinking word, begun and over, in the order said. */
function pairs() {
  const said: [string, Record<string, unknown>][] = []
  const subs = [VTA_UNLINKING_EVENT, VTA_UNLINK_BEGUN_EVENT, VTA_UNLINK_OVER_EVENT].map((name) =>
    DeviceEventEmitter.addListener(name, (e) => said.push([name, e]))
  )
  return { said, stop: () => subs.forEach((s) => s.remove()) }
}

const OLD = VTA_UNLINKING_EVENT
const BEGUN = VTA_UNLINK_BEGUN_EVENT
const OVER = VTA_UNLINK_OVER_EVENT
const tokenOf = (e: Record<string, unknown>) => e.token as string

describe('an unlink also says when it began and when it was over, with one token for both', () => {
  it("this phone's own agent: unlinking, begun, then over, the same token", async () => {
    const p = pairs()
    try {
      await vtaAgent.unlink({} as never).catch(() => undefined)
      expect(p.said.map(([name]) => name)).toEqual([OLD, BEGUN, OVER])
      const [, begun] = p.said[1]
      expect(p.said[2][1]).toEqual(begun)
      expect(begun).toEqual({ token: expect.any(String), vtaDid: undefined })
    } finally {
      p.stop()
    }
  })

  it('another linked agent: begun at once, over when the unlink has run, the same token', async () => {
    const p = pairs()
    try {
      jest.useFakeTimers()
      const unlinking = offline()
        .unlinkAgent({} as never, WORK)
        .catch(() => undefined)
      expect(p.said.map(([name]) => name)).toEqual([OLD, BEGUN])
      await jest.runAllTimersAsync()
      await unlinking
      expect(p.said.map(([name]) => name)).toEqual([OLD, BEGUN, OVER])
      expect(p.said[2][1]).toEqual({ token: tokenOf(p.said[1][1]), vtaDid: WORK })
    } finally {
      jest.useRealTimers()
      p.stop()
    }
  })

  it('a second tap while it runs: its own pair begins and ends at once; the first ends later', async () => {
    const p = pairs()
    try {
      jest.useFakeTimers()
      const controller = offline()
      const first = controller.unlinkAgent({} as never, WORK).catch(() => undefined)
      await controller.unlinkAgent({} as never, WORK)
      const names = p.said.map(([name]) => name)
      expect(names).toEqual([OLD, BEGUN, OLD, BEGUN, OVER])
      const [firstToken, secondToken] = [tokenOf(p.said[1][1]), tokenOf(p.said[3][1])]
      expect(firstToken).not.toBe(secondToken)
      expect(tokenOf(p.said[4][1])).toBe(secondToken)
      await jest.runAllTimersAsync()
      await first
      expect(p.said.map(([name]) => name)).toEqual([OLD, BEGUN, OLD, BEGUN, OVER, OVER])
      expect(tokenOf(p.said[5][1])).toBe(firstToken)
    } finally {
      jest.useRealTimers()
      p.stop()
    }
  })

  it('the current agent, through unlinkAgent: unlinking said twice as before, but one pair', async () => {
    const p = pairs()
    try {
      const controller = offline()
      ;(controller as unknown as { set: (s: object) => void }).set({
        link: { kind: 'revoked', vtaDid: WORK, reason: 'test', cause: 'refused' },
      })
      await controller.unlinkAgent({} as never, WORK).catch(() => undefined)
      expect(p.said.map(([name]) => name)).toEqual([OLD, BEGUN, OLD, OVER])
      expect(tokenOf(p.said[3][1])).toBe(tokenOf(p.said[1][1]))
    } finally {
      p.stop()
    }
  })

  it('each unlink has its own token', async () => {
    const p = pairs()
    try {
      await vtaAgent.unlink({} as never).catch(() => undefined)
      await vtaAgent.unlink({} as never).catch(() => undefined)
      const tokens = p.said.filter(([name]) => name === BEGUN).map(([, e]) => tokenOf(e))
      expect(new Set(tokens).size).toBe(2)
    } finally {
      p.stop()
    }
  })
})
