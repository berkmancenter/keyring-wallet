/**
 * Agent codes outside "Connect an agent" (IN-1283): the one rule, for the main scanner, a paste and a link opened from
 * outside. It takes two kinds of code and leaves every other kind its route; what it takes goes to the AI agents tab,
 * with nothing sent.
 */
import { Screens, Stacks, TabStacks } from '../../../types/navigators'
import { connectFromScanOrDeepLink } from '../../../utils/helpers'
import { keyringAgentLinkKind } from '../../trust-tasks/module/vtiLinks'
import {
  AGENT_CODE_BUSY_KEY,
  AGENT_CODE_HELD_MS,
  agentCodeKind,
  connectInProgress,
  connectOpened,
  forgetExpiredAgentCode,
  heldAgentCode,
  openAgentCode,
  subscribeAgentCode,
  takeAgentCode,
} from '../agentCode'
import { setAgentConnectEnabled } from '../agentConnectFlag'
import { setHcpEnabled } from '../hcp/hcpFlag'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const T = 'https://link.trustoverip.org/t#'
const UUID = '3f2b8c1a-6d4e-4f5a-9b7c-8d9e0f1a2b3c'
const KEY = `did:key:z6Mk${'h'.repeat(44)}`
const EXP = Math.floor(Date.now() / 1000) + 200
const HCP = `${T}_from=${KEY}&_id=${UUID}&_type=${encodeURIComponent('/vti/flow/hcp-connect/0.1')}`
const flow = (name: string, from: string, exp = EXP) =>
  `${T}_from=${encodeURIComponent(from)}&_id=abc123&_exp=${exp}&_type=${encodeURIComponent(`/vti/flow/${name}/0.1`)}`
const BASE = flow('agent-connect', KEY)
const TAB = [Stacks.TabStack, { screen: TabStacks.MyAgentStack, params: { screen: Screens.AiAgents } }]

beforeEach(() => {
  setAgentConnectEnabled(true)
  setHcpEnabled(true)
  takeAgentCode()
})
afterAll(() => {
  takeAgentCode()
  setHcpEnabled(false)
  setAgentConnectEnabled(false)
})

describe('what the rule takes', () => {
  it.each([
    ['an HCP connect link', HCP, 'hcp'],
    ['an HCP connect link with space around it', `  ${HCP}\n`, 'hcp'],
    ['an agent-connect link', BASE, 'base'],
    ['an expired agent-connect link (Connect says so)', flow('agent-connect', KEY, 1000), 'base'],
    [
      'an agent-connect link with the absolute type',
      BASE.replace('%2Fvti', `${encodeURIComponent('https://link.trustoverip.org')}%2Fvti`),
      'base',
    ],
  ])('%s', (_, code, kind) => expect(agentCodeKind(code)).toBe(kind))

  it('takes neither with agent connect off, and no HCP link with HCP off', () => {
    setHcpEnabled(false)
    expect([agentCodeKind(HCP), agentCodeKind(BASE)]).toEqual([undefined, 'base'])
    setHcpEnabled(true)
    setAgentConnectEnabled(false)
    expect([agentCodeKind(HCP), agentCodeKind(BASE)]).toEqual([undefined, undefined])
  })
})

// Alberto: a code "can do many things". Each other kind, as the main scanner reads it, is not the rule's, so its route
// is the one it has. The middle column is the app's own reading of the sample, so a sample that stops being one fails.
describe('every other kind of code keeps its route', () => {
  const OTHERS: [string, string | undefined, string][] = [
    ['a community sign-in code', 'triggerLink', flow('sign-in', 'did:webvh:abc:community.example')],
    [
      "a VTA's own pairing code (the same form as a sign-in: code 3)",
      'triggerLink',
      flow('sign-in', 'did:webvh:abc:vta.example'),
    ],
    ['a code to claim a VTA', 'triggerLink', flow('vta-claim', 'did:webvh:abc:farm.example')],
    ['a shared-connect code', 'triggerLink', flow('shared-connect', 'did:peer:2.abc')],
    ['a flow this build does not know', 'triggerLink', flow('something-new', 'did:webvh:abc:x.example')],
    ['an approvals link', 'approvals', 'keyring://vta/approvals'],
    ['a vetting ticket', 'ticket', 'vetting-ticket:?community=did:webvh:abc:c.example'],
    ['a bare VTA or community address', 'did', 'did:webvh:QmAbc:c.example'],
    ['a SEDI community address', 'did', 'did:webs:c.example:EAbc'],
    ['another identity address', 'otherDid', KEY],
    [
      'an OpenID credential offer',
      undefined,
      'openid-credential-offer://?credential_offer_uri=https%3A%2F%2Fi.example%2Fo',
    ],
    ['an OpenID proof request', undefined, 'openid4vp://?request_uri=https%3A%2F%2Fv.example%2Fr'],
    [
      'a connection invitation (a contact, a VRC exchange, an offer or a proof)',
      undefined,
      'https://wallet.example/invite?oob=eyJAdHlwZSI6IngifQ',
    ],
    ['a short invitation', undefined, 'https://wallet.asml.berkmancenter.org/i/abc'],
    ['a messages link', undefined, 'keyring://messages'],
    ['words', undefined, 'hello'],
    [
      'an agent-connect type in the query, not the fragment',
      undefined,
      'https://x.example/?_type=/vti/flow/agent-connect/0.1',
    ],
    ['an HCP link with one more member', 'triggerLink', `${HCP}&_extra=1`],
  ]
  it.each(OTHERS)('%s', (_, kind, code) => {
    expect(keyringAgentLinkKind(code)).toBe(kind)
    const navigation = { navigate: jest.fn() }
    expect(agentCodeKind(code)).toBeUndefined()
    expect(openAgentCode(code, navigation, 'person')).toBe('notOne')
    expect(openAgentCode(code, navigation, 'outside')).toBe('notOne')
    expect(navigation.navigate).not.toHaveBeenCalled()
    expect(heldAgentCode()).toBeUndefined()
  })
})

describe('opening one', () => {
  it.each([HCP, BASE])('goes to the AI agents tab, and the code waits there', (code) => {
    const navigation = { navigate: jest.fn() }
    expect(openAgentCode(` ${code} `, navigation, 'person')).toBe('opened')
    expect(navigation.navigate.mock.calls).toEqual([TAB])
    expect(takeAgentCode()).toBe(code)
  })

  it('is taken once, and dropped when it waited too long', () => {
    const navigation = { navigate: jest.fn() }
    openAgentCode(HCP, navigation, 'person', 2000)
    expect(takeAgentCode(2000 + AGENT_CODE_HELD_MS)).toBe(HCP)
    expect(takeAgentCode(2000)).toBeUndefined()
    openAgentCode(HCP, navigation, 'person', 3000)
    expect(takeAgentCode(3001 + AGENT_CODE_HELD_MS)).toBeUndefined()
    expect(heldAgentCode()).toBeUndefined()
  })

  it('is forgotten on its own after its time, telling whoever watches, and not before', () => {
    jest.useFakeTimers()
    try {
      const navigation = { navigate: jest.fn() }
      const told = jest.fn()
      openAgentCode(HCP, navigation, 'person')
      const stop = subscribeAgentCode(told)
      jest.advanceTimersByTime(AGENT_CODE_HELD_MS)
      expect(heldAgentCode()?.code).toBe(HCP)
      jest.advanceTimersByTime(1)
      expect(heldAgentCode()).toBeUndefined()
      expect(told).toHaveBeenCalledTimes(1)
      stop()
    } finally {
      jest.useRealTimers()
    }
  })

  it("a newer code has its own time: the older one's timer does not take it", () => {
    jest.useFakeTimers()
    try {
      const navigation = { navigate: jest.fn() }
      openAgentCode(BASE, navigation, 'person')
      jest.advanceTimersByTime(AGENT_CODE_HELD_MS - 1000)
      openAgentCode(HCP, navigation, 'person')
      jest.advanceTimersByTime(2000)
      expect(heldAgentCode()?.code).toBe(HCP)
    } finally {
      jest.useRealTimers()
    }
  })

  // A phone that sleeps runs no timer: the wallet's lock asks.
  it.each([
    ['in its time: it still waits', AGENT_CODE_HELD_MS, HCP],
    ['past its time: forgotten', AGENT_CODE_HELD_MS + 1, undefined],
    ['a clock set back: forgotten', -1, undefined],
  ])('asked to forget an expired one, %s', (_, after, left) => {
    openAgentCode(HCP, { navigate: jest.fn() }, 'person', 10_000)
    forgetExpiredAgentCode(10_000 + after)
    expect(heldAgentCode()?.code).toBe(left)
  })

  // Of two that wait, the newer is what was just asked for; a link from outside never displaces the person's own.
  it.each([
    ['person', 'person', 'opened', HCP],
    ['outside', 'outside', 'opened', HCP],
    ['outside', 'person', 'opened', HCP],
    ['person', 'outside', 'busy', BASE],
  ] as const)('one waiting from %s, then one from %s: %s', (first, second, outcome, kept) => {
    const navigation = { navigate: jest.fn() }
    openAgentCode(BASE, navigation, first, 1000)
    navigation.navigate.mockClear()
    expect(openAgentCode(HCP, navigation, second, 2000)).toBe(outcome)
    expect(navigation.navigate).toHaveBeenCalledTimes(outcome === 'opened' ? 1 : 0)
    expect(takeAgentCode(2000)).toBe(kept)
  })

  it("the person's own, waited too long, no longer stands in the way of a link from outside", () => {
    const navigation = { navigate: jest.fn() }
    openAgentCode(BASE, navigation, 'person', 1000)
    expect(openAgentCode(HCP, navigation, 'outside', 1001 + AGENT_CODE_HELD_MS)).toBe('opened')
  })

  describe('while a Connect is open', () => {
    it.each(['person', 'outside'] as const)('a code from %s is not opened: nothing moves, nothing waits', (from) => {
      const close = connectOpened()
      const navigation = { navigate: jest.fn() }
      expect(openAgentCode(HCP, navigation, from)).toBe('busy')
      expect(navigation.navigate).not.toHaveBeenCalled()
      expect(heldAgentCode()).toBeUndefined()
      close()
      // CONTROL: closed, it opens. Closing twice does not count twice.
      close()
      expect(connectInProgress()).toBe(false)
      expect(openAgentCode(HCP, navigation, from)).toBe('opened')
    })

    it('two open, one closed: still in progress', () => {
      const [one, two] = [connectOpened(), connectOpened()]
      one()
      expect(connectInProgress()).toBe(true)
      two()
      expect(connectInProgress()).toBe(false)
    })

    it('scanned, pasted or opened from outside: said in words, and the app agent is not touched', async () => {
      const close = connectOpened()
      const touched: string[] = []
      const agent = new Proxy({}, { get: (_target, key) => void touched.push(String(key)) })
      const logger = { info: jest.fn(), error: jest.fn(), warn: jest.fn() }
      const navigation = { navigate: jest.fn() }
      for (const isDeepLink of [false, true])
        await expect(
          connectFromScanOrDeepLink(HCP, agent as never, logger as never, navigation, isDeepLink)
        ).rejects.toMatchObject({ messageKey: AGENT_CODE_BUSY_KEY })
      expect([navigation.navigate.mock.calls, touched]).toEqual([[], []])
      close()
    })
  })

  // The scanner and the paste call it with false, the link opened from outside with true.
  it.each([
    ['scanned or pasted', false],
    ['opened from outside', true],
  ])('%s: the app agent is not touched, so nothing is sent', async (_, isDeepLink) => {
    const touched: string[] = []
    const agent = new Proxy({}, { get: (_target, key) => void touched.push(String(key)) })
    const logger = { info: jest.fn(), error: jest.fn(), warn: jest.fn() }
    for (const code of [HCP, BASE]) {
      const navigation = { navigate: jest.fn() }
      await connectFromScanOrDeepLink(code, agent as never, logger as never, navigation, isDeepLink)
      expect(navigation.navigate.mock.calls).toEqual([TAB])
    }
    expect(touched).toEqual([])
    // Nor is the code logged: it names a key and a request.
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain(UUID)
  })

  it('CONTROL: with agent connect off, the same code goes on and is refused in words, as before', async () => {
    setAgentConnectEnabled(false)
    const navigation = { navigate: jest.fn() }
    const logger = { info: jest.fn(), error: jest.fn(), warn: jest.fn() }
    await expect(
      connectFromScanOrDeepLink(BASE, {} as never, logger as never, navigation, false)
    ).rejects.toMatchObject({
      messageKey: expect.any(String),
    })
    expect(navigation.navigate).not.toHaveBeenCalled()
  })
})
