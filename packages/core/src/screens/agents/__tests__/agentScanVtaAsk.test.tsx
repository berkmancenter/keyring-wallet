/**
 * A site's "which VTA?" code read by the AI agents scanner (`openConnectFor`) reaches the same "Which VTA?" screen the
 * main scanner opens, with the same params, and that screen answers it as it answers the main scanner's: Yes goes from
 * a one-time address, never from the shared session, and a code answered once is refused when it is opened again.
 * Only the mediator connection and the one-time address maker are faked, as in VtaAskWiring.test.tsx.
 */
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { setAgentConnectEnabled } from '../../../modules/connected-agents/agentConnectFlag'
import { setHcpEnabled } from '../../../modules/connected-agents/hcp/hcpFlag'
import { vtaAgent } from '../../../modules/trust-tasks/module/vtaAgent'
import { setVtaAskEnabled } from '../../../modules/trust-tasks/module/vtaAskFlow'
import { vtiAgent } from '../../../modules/trust-tasks/module/vtiAgent'
import { myAgentLinkRoute, routeKeyringAgentLink } from '../../../modules/trust-tasks/module/vtiLinks'
import VtaAsk from '../../../modules/trust-tasks/screens/VtaAsk'
import { VtaAskIds } from '../../../modules/trust-tasks/screens/VtaAsk.ids'
import { Screens } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import { openConnectFor } from '../connectRoute'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const SITE =
  'did:peer:2.Ez6LSqnPsQ1h1ZeJL4T5UojRfbiUMVTqnJ8M3yY9HHriE5tDx.Vz6MknXiLdXEHE9n8JM8x1dmkqucrVVZrYFFZFEoFa1He4FEs'
const ONE_TIME = 'did:peer:2.Ez6LSonetime.Vz6Mkonetime'
const PERSONA = 'did:peer:2.Ez6LSpersona.Vz6Mkpersona'
const VTA = 'did:webvh:QmExample:vta.example.org'

const mockSent: { from: string; to: string; message: Record<string, unknown> }[] = []
jest.mock('../../../modules/trust-tasks/module/sharedConnectEncounter', () => ({
  createEncounterDid: jest.fn(async () => 'did:peer:2.Ez6LSonetime.Vz6Mkonetime'),
}))
jest.mock('../../../modules/trust-tasks/module/VtiMediatorTransport', () => ({
  ...jest.requireActual('../../../modules/trust-tasks/module/VtiMediatorTransport'),
  resolveVtiMediator: jest.fn(async (_agent: unknown, did: string) => ({
    did,
    wsEndpoint: 'wss://mediator.example.org',
  })),
  vtiClientIdentityFromDid: jest.fn(async (_agent: unknown, did: string) => ({ did })),
  VtiMediatorSession: jest.fn().mockImplementation((_agent: unknown, identity: { did: string }) => ({
    start: jest.fn(async () => undefined),
    stop: jest.fn(async () => undefined),
    sendToSettled: jest.fn(async (to: string, message: Record<string, unknown>) => {
      mockSent.push({ from: identity.did, to, message })
      return 'fenced'
    }),
  })),
}))
const mockAgent = {
  dids: {
    resolveDidDocument: async () => ({
      service: [{ type: 'DIDCommMessaging', serviceEndpoint: { uri: 'did:web:mediator.example.org' } }],
    }),
  },
}
jest.mock('@bifold/react-hooks', () => ({
  ...jest.requireActual('@bifold/react-hooks'),
  useAgent: () => ({ agent: mockAgent }),
}))

const id = (key: string) => testIdWithKey(key)
const code = (one: string) =>
  `https://link.trustoverip.org/t#_from=${SITE}&_id=${one}&_exp=${Math.floor(Date.now() / 1000) + 300}&_label=Test%20site&_type=/vti/flow/vta-ask/0.1`

/** The "Which VTA?" screen's params in a route, however deep its stacks put them. */
const vtaAskParams = (node: unknown): { link: string; scanId: string } | undefined => {
  if (!node || typeof node !== 'object') return undefined
  const { screen, params } = node as { screen?: string; params?: unknown }
  if (screen === Screens.VtaAsk) return params as { link: string; scanId: string }
  return vtaAskParams(params)
}

/** The AI agents scanner's open of `text`: the "Which VTA?" screen's params it navigates with. */
const openFromAgentsTab = (text: string) => {
  const navigation = { navigate: jest.fn() }
  openConnectFor(navigation as never, text, { fromOwnScan: true, agent: mockAgent as never })
  expect(navigation.navigate).toHaveBeenCalledTimes(1)
  return vtaAskParams(navigation.navigate.mock.calls[0][1])
}

/** The main scanner's open of `text` (its entry and its route, utils/helpers.ts): the same params. */
const openFromMainScanner = async (text: string) => {
  const navigate = jest.fn()
  await routeKeyringAgentLink(text, mockAgent as never, (destination) => {
    const { name, params } = myAgentLinkRoute(destination)
    navigate(name, params)
  })
  return vtaAskParams(navigate.mock.calls[0][1])
}

/** The screen, as its stack shows it with `params`, and Yes pressed: what it then says. */
const pressYes = async (params: { link: string; scanId: string } | undefined) => {
  const tree = render(
    <BasicAppContext>
      <VtaAsk route={{ params }} />
    </BasicAppContext>
  )
  await act(async () => undefined)
  await act(async () => {
    fireEvent.press(tree.getByTestId(id(VtaAskIds.yes)))
  })
  for (let i = 0; i < 5; i++) await act(async () => undefined)
  return tree
}

beforeEach(() => {
  mockSent.length = 0
  setAgentConnectEnabled(true)
  setHcpEnabled(true)
  setVtaAskEnabled(true)
  jest.spyOn(vtaAgent, 'getState').mockReturnValue({ link: { kind: 'linked', vtaDid: VTA } } as never)
  // The shared session is signed in as some persona all the while.
  jest.spyOn(vtiAgent, 'did', 'get').mockReturnValue(PERSONA)
})
afterEach(() => {
  setHcpEnabled(false)
  setAgentConnectEnabled(false)
  jest.restoreAllMocks()
})

it('the same params as the main scanner: Yes goes from a one-time address, never the shared session', async () => {
  const link = code('aG9VfZ1qQ3m2YtUu8wXk0A')
  const params = openFromAgentsTab(link)
  const main = await openFromMainScanner(link)
  expect(params?.link).toBe(link)
  expect({ ...params, scanId: '*' }).toEqual({ ...main, scanId: '*' })
  const sharedSend = jest.spyOn(vtiAgent, 'send').mockResolvedValue(undefined)

  const tree = await pressYes(params)
  expect(tree.getByText('VtaAsk.Sent')).toBeTruthy()
  expect(sharedSend).not.toHaveBeenCalled()
  expect(mockSent).toHaveLength(1)
  expect(mockSent[0].from).toBe(ONE_TIME)
  expect(mockSent[0].to).toBe(SITE)
  expect(JSON.stringify(mockSent[0].message)).not.toContain(PERSONA)
  tree.unmount()
})

it('opened again from the AI agents scanner, a code answered once is refused as the main scanner refuses it', async () => {
  const link = code('Zk3pR7sT1uVwXyZ0aBcDeQ')
  const first = await pressYes(openFromAgentsTab(link))
  expect(first.getByText('VtaAsk.Sent')).toBeTruthy()
  first.unmount()

  // The same code, from the AI agents scanner: "already answered", and nothing is sent again.
  const again = await pressYes(openFromAgentsTab(link))
  expect(again.getByText('VtaAsk.Used')).toBeTruthy()
  expect(again.queryByText('VtaAsk.Sent')).toBeNull()
  again.unmount()
  // The main scanner's open of it says the same.
  const main = await pressYes(await openFromMainScanner(link))
  expect(main.getByText('VtaAsk.Used')).toBeTruthy()
  main.unmount()
  expect(mockSent).toHaveLength(1)
})
