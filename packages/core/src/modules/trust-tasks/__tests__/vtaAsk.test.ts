/**
 * The "which VTA?" code (vtaAskFlow.ts, vtaAsk.ts): what the reader accepts and refuses, what Yes sends (the code's
 * id and the VTA's DID, nothing else), that nothing is sent when it should not be, and that links of other kinds read
 * exactly as before while the flow is on.
 */
import { setAgentConnectEnabled } from '../../connected-agents/agentConnectFlag'
import { hcpConnectLink } from '../../connected-agents/hcp/connectLink'
import { didPrefix } from '../module/didPrefix'
import { readTrigger } from '../module/triggerLink'
import {
  answerVtaAsk,
  declineVtaAsk,
  previewVtaAsk,
  vtaAskAnswer,
  vtaAskDecline,
  type UsedVtaAskIds,
  type VtaAskDeps,
} from '../module/vtaAsk'
import { setVtaAskEnabled, VTA_ASK_ANSWER_TYPE } from '../module/vtaAskFlow'

const PEER =
  'did:peer:2.Ez6LSqnPsQ1h1ZeJL4T5UojRfbiUMVTqnJ8M3yY9HHriE5tDx.Vz6MknXiLdXEHE9n8JM8x1dmkqucrVVZrYFFZFEoFa1He4FEs'
const ID = 'OQyt0-RiESmbfGEqFQ0bpw'
const EXP = 1_794_053_710
/** Five minutes before the code expires. */
const NOW = EXP - 300
const VTA = 'did:webvh:QmExample:vta.example.org'

const link = (over: Record<string, string | undefined> = {}) => {
  const fields: Record<string, string | undefined> = {
    _from: PEER,
    _id: ID,
    _exp: String(EXP),
    _label: 'Test HCP site',
    _type: '/vti/flow/vta-ask/0.1',
    ...over,
  }
  const pairs = Object.entries(fields)
    .filter((e): e is [string, string] => e[1] !== undefined)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
  return `https://link.trustoverip.org/t#${pairs.join('&')}`
}

/** The answered ids, kept in memory as the phone keeps them in its storage. */
const usedIds = (): UsedVtaAskIds & { kept: Map<string, number> } => {
  const kept = new Map<string, number>()
  return {
    kept,
    has: async (id, now) => (kept.get(id) ?? 0) > now,
    add: async (id, exp) => void kept.set(id, exp),
    remove: async (id) => void kept.delete(id),
  }
}

const deps = (over: Partial<VtaAskDeps> = {}) => {
  const sendOnce = jest.fn<Promise<void>, Parameters<VtaAskDeps['sendOnce']>>(async () => undefined)
  return { sendOnce, used: usedIds(), vtaDid: () => VTA, now: () => NOW, ...over } as VtaAskDeps & {
    sendOnce: typeof sendOnce
  }
}

beforeEach(() => {
  setAgentConnectEnabled(true)
  setVtaAskEnabled(true)
})
afterEach(() => {
  setAgentConnectEnabled(false)
  setVtaAskEnabled(true)
})

describe('reading a "which VTA?" code', () => {
  it('shows the site name, a short form of its address and the expiry', () => {
    expect(previewVtaAsk(link(), NOW)).toEqual({
      kind: 'ready',
      preview: { label: 'Test HCP site', didShort: didPrefix(PEER), exp: EXP },
    })
  })

  it('shows no name when the site gave none', () => {
    const read = previewVtaAsk(link({ _label: undefined }), NOW)
    expect(read).toEqual({ kind: 'ready', preview: { didShort: didPrefix(PEER), exp: EXP } })
  })

  it.each([
    ['its switch is off', () => setVtaAskEnabled(false)],
    ['agent connect is off', () => setAgentConnectEnabled(false)],
  ])('is not a code this build carries through when %s', (_why, turnOff) => {
    turnOff()
    expect(previewVtaAsk(link(), NOW).kind).toBe('say')
  })

  it.each([
    ['it has expired', link(), EXP + 120],
    ['it claims to live more than 10 minutes', link({ _exp: String(NOW + 11 * 60 + 120) }), NOW],
    ['it has no expiry', link({ _exp: undefined }), NOW],
    ['its sender is not a did:peer', link({ _from: 'did:key:z6MknXiLdXEHE9n8JM8x1dmkqucrVVZrYFFZFEoFa1He4FEs' }), NOW],
    ['its one-time id is missing', link({ _id: undefined }), NOW],
  ])('is refused when %s', (_why, text, now) => {
    expect(previewVtaAsk(text, now).kind).toBe('say')
  })

  it('says it has expired in the expiry words', () => {
    expect(previewVtaAsk(link(), EXP + 120)).toEqual({ kind: 'say', ui: 'expired' })
  })
})

describe('Yes', () => {
  it('sends the site one message: the code id and the VTA DID, of the answer type, living no longer than the code', async () => {
    const d = deps()
    expect(await answerVtaAsk(link(), d)).toEqual({ kind: 'sent' })
    expect(d.sendOnce).toHaveBeenCalledTimes(1)
    expect(d.sendOnce).toHaveBeenCalledWith(
      PEER,
      VTA_ASK_ANSWER_TYPE,
      { id: ID, vtaDid: VTA, decision: 'yes' },
      { expiresInSec: 300 }
    )
    // Nothing else about the person goes in the body.
    expect(Object.keys(d.sendOnce.mock.calls[0][2]).sort()).toEqual(['decision', 'id', 'vtaDid'])
  })

  it('sends nothing when the phone is not linked to a VTA', async () => {
    const d = deps({ vtaDid: () => undefined })
    expect(await answerVtaAsk(link(), d)).toEqual({ kind: 'no-vta' })
    expect(d.sendOnce).not.toHaveBeenCalled()
  })

  it('sends nothing when the code expired while the question was open', async () => {
    const d = deps({ now: () => EXP + 120 })
    expect(await answerVtaAsk(link(), d)).toEqual({ kind: 'expired' })
    expect(d.sendOnce).not.toHaveBeenCalled()
  })

  it('sends nothing for a code that is not a "which VTA?" code', async () => {
    const d = deps()
    expect(await answerVtaAsk(link({ _type: '/vti/flow/sign-in/0.1' }), d)).toEqual({ kind: 'invalid' })
    expect(d.sendOnce).not.toHaveBeenCalled()
  })

  it('says it was not sent when sending fails', async () => {
    const d = deps({ sendOnce: jest.fn(async () => Promise.reject(new Error('the mediator refused it'))) })
    expect(await answerVtaAsk(link(), d)).toEqual({ kind: 'failed' })
  })

  it('a second Yes on the same code sends nothing: the code was answered', async () => {
    const d = deps()
    expect(await answerVtaAsk(link(), d)).toEqual({ kind: 'sent' })
    expect(await answerVtaAsk(link(), d)).toEqual({ kind: 'used' })
    expect(d.sendOnce).toHaveBeenCalledTimes(1)
  })

  it('keeps an answered id until its code expires, then lets it go', async () => {
    const used = usedIds()
    await answerVtaAsk(link(), deps({ used }))
    expect(used.kept.get(ID)).toBe(EXP)
    expect(await used.has(ID, EXP + 1)).toBe(false)
  })

  it('a send that fails frees the id, so trying again sends', async () => {
    const used = usedIds()
    const failing = deps({ used, sendOnce: jest.fn(async () => Promise.reject(new Error('no route'))) })
    expect(await answerVtaAsk(link(), failing)).toEqual({ kind: 'failed' })
    const again = deps({ used })
    expect(await answerVtaAsk(link(), again)).toEqual({ kind: 'sent' })
    expect(again.sendOnce).toHaveBeenCalledTimes(1)
  })

  it('builds the body from the id and the VTA DID only', () => {
    expect(vtaAskAnswer('abc', VTA)).toEqual({ id: 'abc', vtaDid: VTA, decision: 'yes' })
  })
})

describe('other links, with the flow on', () => {
  const WEBVH = 'did:webvh:QmCommScid:portal.community.example'
  const signIn = (over: Record<string, string | undefined> = {}) =>
    link({ _type: '/vti/flow/sign-in/0.1', _from: WEBVH, _label: undefined, ...over })
  /** The same link read with the "which VTA?" flow on and off. */
  const both = (text: string) => {
    const on = readTrigger(text, { now: NOW })
    setVtaAskEnabled(false)
    const off = readTrigger(text, { now: NOW })
    setVtaAskEnabled(true)
    return { on, off }
  }

  it.each([
    ['a sign-in link', signIn({ _zz: 'x' })],
    ['a link with no _type', link({ _type: undefined, _from: WEBVH, _zz: 'x' })],
    ['a sign-in link with a _label', signIn({ _label: 'A name', _zz: 'x' })],
    ['a sign-in link with _c=site', signIn({ _c: 'site', _zz: 'x' })],
  ])('reads %s exactly as with the flow off', (_kind, text) => {
    const { on, off } = both(text)
    // Read, not refused: otherwise the two would match without the rules ever running.
    expect(on.outcome).toBe('accept')
    expect(on).toEqual(off)
  })

  it('a sign-in link with _c=site is no site: its _c is ignored, as before', () => {
    const read = readTrigger(signIn({ _c: 'site' }), { now: NOW })
    expect(read).toMatchObject({ outcome: 'accept', ignored: ['fragment._c'] })
    expect((read as { site?: true }).site).toBeUndefined()
  })

  it('a sign-in link from a did:peer is refused exactly as with the flow off', () => {
    const { on, off } = both(signIn({ _from: PEER }))
    expect(on.outcome).toBe('reject')
    expect(on).toEqual(off)
  })

  it('a sign-in link with two _label entries reads exactly as with the flow off', () => {
    const text = `${signIn()}&_label=one&_label=two`
    const { on, off } = both(text)
    expect(on).toEqual(off)
    expect(on.outcome).toBe('accept')
  })

  it('a "which VTA?" link with two _label entries is refused', () => {
    expect(readTrigger(`${link({ _label: undefined })}&_label=one&_label=two`, { now: NOW }).outcome).toBe('reject')
  })
})

describe('one scan: a code that also names the agent to connect', () => {
  const AGENT = 'did:key:z6MknXiLdXEHE9n8JM8x1dmkqucrVVZrYFFZFEoFa1He4FEs'
  const UUID = '3f2b8c1e-9a4d-4e6f-8b2a-1c3d5e7f9a0b'
  const withAgent = (over: Record<string, string | undefined> = {}) => link({ _id: UUID, _agent: AGENT, ...over })

  it('says it connects an agent after Yes', () => {
    const read = previewVtaAsk(withAgent(), NOW)
    expect(read).toMatchObject({ kind: 'ready', preview: { connectsAgent: true } })
  })

  it("sends the site the same as ever, and hands back the agent's HCP connect link", async () => {
    const d = deps()
    const result = await answerVtaAsk(withAgent(), d)
    // The code's name for the site goes on with the link, for the name step; no `_c=site`, so no `site`.
    expect(result).toEqual({
      kind: 'sent',
      hcpLink: hcpConnectLink({ clientVid: AGENT, uuid: UUID }),
      label: 'Test HCP site',
    })
    // What leaves the phone does not change: the id and the VTA's DID, nothing about the agent or the person.
    expect(d.sendOnce).toHaveBeenCalledWith(
      PEER,
      VTA_ASK_ANSWER_TYPE,
      { id: UUID, vtaDid: VTA, decision: 'yes' },
      { expiresInSec: 300 }
    )
  })

  it.each([
    ['its _agent is not an agent did:key', withAgent({ _agent: 'did:web:not-an-agent.example.org' })],
    ['its _id is not a v4 UUID', withAgent({ _id: ID })],
    ['it has no _agent', withAgent({ _agent: undefined })],
  ])('is a plain "which VTA?" code when %s', async (_why, text) => {
    expect(previewVtaAsk(text, NOW)).toMatchObject({ kind: 'ready' })
    expect((previewVtaAsk(text, NOW) as { preview: { connectsAgent?: boolean } }).preview.connectsAgent).toBeUndefined()
    expect(await answerVtaAsk(text, deps())).toEqual({ kind: 'sent' })
  })

  describe("_c=site: the code is a website's", () => {
    it('reads _c=site on a "which VTA?" code, and takes it out of the ignored parts', () => {
      const read = readTrigger(withAgent({ _c: 'site' }), { now: NOW })
      expect(read).toMatchObject({ outcome: 'accept', site: true, label: 'Test HCP site' })
      expect((read as { ignored: string[] }).ignored).not.toContain('fragment._c')
    })

    it('hands back site with the link and the label, and sends the site the same as ever', async () => {
      const d = deps()
      expect(await answerVtaAsk(withAgent({ _c: 'site' }), d)).toEqual({
        kind: 'sent',
        hcpLink: hcpConnectLink({ clientVid: AGENT, uuid: UUID }),
        site: true,
        label: 'Test HCP site',
      })
      expect(d.sendOnce).toHaveBeenCalledWith(
        PEER,
        VTA_ASK_ANSWER_TYPE,
        { id: UUID, vtaDid: VTA, decision: 'yes' },
        { expiresInSec: 300 }
      )
    })

    it("control: the same code without _c (the plugin's, for an AI agent) hands back no site", async () => {
      const result = await answerVtaAsk(withAgent({ _label: 'AI agent' }), deps())
      expect(result).toEqual({
        kind: 'sent',
        hcpLink: hcpConnectLink({ clientVid: AGENT, uuid: UUID }),
        label: 'AI agent',
      })
    })

    it.each([
      ['another value', (t: string) => `${t}&_c=other`],
      ['_c twice', (t: string) => `${t}&_c=site&_c=site`],
      ['an empty _c', (t: string) => `${t}&_c=`],
    ])('is no site with %s, and the code is still read', async (_why, make) => {
      const text = make(withAgent())
      const read = readTrigger(text, { now: NOW })
      expect(read.outcome).toBe('accept')
      expect((read as { site?: true }).site).toBeUndefined()
      expect(await answerVtaAsk(text, deps())).not.toHaveProperty('site')
    })

    it('a code with no agent hands back nothing more for _c=site: there is no screen to go on to', async () => {
      expect(await answerVtaAsk(link({ _c: 'site' }), deps())).toEqual({ kind: 'sent' })
    })
  })

  it('is a plain "which VTA?" code when _agent is given twice', async () => {
    const text = `${withAgent()}&_agent=${AGENT}`
    expect(await answerVtaAsk(text, deps())).toEqual({ kind: 'sent' })
  })
})

describe('No', () => {
  it('tells the site no, from the same sending path, with no VTA address', async () => {
    const d = deps()
    expect(await declineVtaAsk(link(), d)).toEqual({ kind: 'declined' })
    expect(d.sendOnce).toHaveBeenCalledTimes(1)
    expect(d.sendOnce).toHaveBeenCalledWith(
      PEER,
      VTA_ASK_ANSWER_TYPE,
      { id: ID, decision: 'no' },
      { expiresInSec: 300 }
    )
    expect(JSON.stringify(d.sendOnce.mock.calls[0][2])).not.toContain(VTA)
  })

  it('works on a phone with no VTA linked: a no needs no address', async () => {
    const d = deps({ vtaDid: () => undefined })
    expect(await declineVtaAsk(link(), d)).toEqual({ kind: 'declined' })
  })

  it('answers the code once: after a no, a Yes sends nothing', async () => {
    const d = deps()
    await declineVtaAsk(link(), d)
    expect(await answerVtaAsk(link(), d)).toEqual({ kind: 'used' })
    expect(d.sendOnce).toHaveBeenCalledTimes(1)
  })

  it('a no that cannot be sent frees the code, and says it failed', async () => {
    const used = usedIds()
    const d = deps({ used, sendOnce: jest.fn(async () => Promise.reject(new Error('no route'))) })
    expect(await declineVtaAsk(link(), d)).toEqual({ kind: 'failed' })
    expect(used.kept.has(ID)).toBe(false)
  })

  it('sends nothing for a code that has expired', async () => {
    const d = deps({ now: () => EXP + 120 })
    expect(await declineVtaAsk(link(), d)).toEqual({ kind: 'expired' })
    expect(d.sendOnce).not.toHaveBeenCalled()
  })

  it('builds the no from the id and the decision only', () => {
    expect(vtaAskDecline('abc')).toEqual({ id: 'abc', decision: 'no' })
  })
})
