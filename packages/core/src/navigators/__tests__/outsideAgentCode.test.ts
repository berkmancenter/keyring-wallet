/** A link opened from outside that is an agent code (IN-1283): opened, or left and said so, and never both. */
import { readFileSync } from 'fs'
import path from 'path'
import Toast from 'react-native-toast-message'

import {
  AGENT_CODE_BUSY_KEY,
  AGENT_CODE_WAITS_KEY,
  connectOpened,
  heldAgentCode,
  holdAgentCode,
  openAgentCode,
  takeAgentCode,
} from '../../modules/connected-agents/agentCode'
import { setAgentConnectEnabled } from '../../modules/connected-agents/agentConnectFlag'
import { setHcpEnabled } from '../../modules/connected-agents/hcp/hcpFlag'
import { openOutsideAgentCode } from '../outsideAgentCode'

const KEY = `did:key:z6Mk${'h'.repeat(44)}`
const HCP = `https://link.trustoverip.org/t#_from=${KEY}&_id=3f2b8c1a-6d4e-4f5a-9b7c-8d9e0f1a2b3c&_type=%2Fvti%2Fflow%2Fhcp-connect%2F0.1`
const t = ((key: string) => key) as never
const navigation = { navigate: jest.fn() }
let show: jest.SpyInstance

beforeEach(() => {
  setAgentConnectEnabled(true)
  setHcpEnabled(true)
  takeAgentCode()
  navigation.navigate.mockClear()
  show = jest.spyOn(Toast, 'show').mockImplementation(() => undefined)
})
afterEach(() => show.mockRestore())
afterAll(() => {
  takeAgentCode()
  setHcpEnabled(false)
  setAgentConnectEnabled(false)
})

it('opens it, and says nothing', () => {
  expect(openOutsideAgentCode(HCP, navigation, t, 80)).toBe(true)
  expect(navigation.navigate).toHaveBeenCalledTimes(1)
  expect(heldAgentCode()?.code).toBe(HCP)
  expect(show).not.toHaveBeenCalled()
})

it('while one is being connected: opens nothing, and says why above the tab bar', () => {
  const close = connectOpened()
  expect(openOutsideAgentCode(HCP, navigation, t, 80)).toBe(true)
  expect(navigation.navigate).not.toHaveBeenCalled()
  expect(show).toHaveBeenCalledTimes(1)
  expect(show).toHaveBeenCalledWith(
    expect.objectContaining({ type: expect.any(String), text1: AGENT_CODE_BUSY_KEY, bottomOffset: 80 })
  )
  close()
})

it('while something else is open on the tab: the code waits, nothing moves, and that is said', () => {
  const release = holdAgentCode()
  expect(openOutsideAgentCode(HCP, navigation, t, 80)).toBe(true)
  expect(navigation.navigate).not.toHaveBeenCalled()
  expect(heldAgentCode()?.code).toBe(HCP)
  expect(show).toHaveBeenCalledWith(expect.objectContaining({ text1: AGENT_CODE_WAITS_KEY, bottomOffset: 80 }))
  release()
})

it("with the person's own code only waiting: it is not said that a connect is under way", () => {
  openAgentCode(HCP, navigation, 'person')
  expect(openOutsideAgentCode(HCP, navigation, t, 80)).toBe(true)
  expect(show).not.toHaveBeenCalled()
  expect(heldAgentCode()?.from).toBe('person')
})

it('CONTROL: any other link is not its own, and goes on', () => {
  expect(openOutsideAgentCode('keyring://vta/approvals', navigation, t, 80)).toBe(false)
  expect([navigation.navigate.mock.calls, show.mock.calls]).toEqual([[], []])
})

// The tab stack asks it before the agent links, which would refuse such a code in words.
it("the tab stack's deep link asks it first", () => {
  const source = readFileSync(path.resolve(__dirname, '../TabStack.tsx'), 'utf8')
  const asked = source.indexOf('openOutsideAgentCode(\n')
  expect(asked).toBeGreaterThan(0)
  expect(asked).toBeLessThan(source.indexOf('if (keyringAgentLinkKind(deepLink))'))
})
