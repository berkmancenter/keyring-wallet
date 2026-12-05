/**
 * The "Which VTA?" screen as the app builds it: its real steps, with only the mediator connection and the one-time
 * address maker faked. Yes must send through sendFromOneTimeAddress (vtaAskSend.ts), from the one-time address, and
 * never through vtiAgent.send, whatever identity the shared session holds.
 */
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { setAgentConnectEnabled } from '../../connected-agents/agentConnectFlag'
import { testIdWithKey } from '../../../utils/testable'
import { createEncounterDid } from '../module/sharedConnectEncounter'
import { vtaAgent } from '../module/vtaAgent'
import * as vtaAskSend from '../module/vtaAskSend'
import { setVtaAskEnabled } from '../module/vtaAskFlow'
import { vtiAgent } from '../module/vtiAgent'
import VtaAsk from '../screens/VtaAsk'
import { VtaAskIds } from '../screens/VtaAsk.ids'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const SITE =
  'did:peer:2.Ez6LSqnPsQ1h1ZeJL4T5UojRfbiUMVTqnJ8M3yY9HHriE5tDx.Vz6MknXiLdXEHE9n8JM8x1dmkqucrVVZrYFFZFEoFa1He4FEs'
const MEDIATOR = 'did:web:mediator.example.org'
const ONE_TIME = 'did:peer:2.Ez6LSonetime.Vz6Mkonetime'
const PERSONA = 'did:peer:2.Ez6LSpersona.Vz6Mkpersona'
const VTA = 'did:webvh:QmExample:vta.example.org'
const ID = 'OQyt0-RiESmbfGEqFQ0bpw'

// The lowest layer: the mediator session and the one-time address maker. Everything above them is the app's own.
const mockSent: { from: string; to: string; message: Record<string, unknown> }[] = []
jest.mock('../module/sharedConnectEncounter', () => ({
  createEncounterDid: jest.fn(async () => 'did:peer:2.Ez6LSonetime.Vz6Mkonetime'),
}))
jest.mock('../module/VtiMediatorTransport', () => ({
  ...jest.requireActual('../module/VtiMediatorTransport'),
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
// The app's agent: one object for every render (a new one each render would rebuild the screen's steps forever). It
// resolves the site's DID to a document naming its mediator.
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
/** A code for `id`. Each test uses its own: an answered code stays answered in the app's storage for the file. */
const link = (id: string = ID) => {
  const exp = Math.floor(Date.now() / 1000) + 300
  return `https://link.trustoverip.org/t#_from=${SITE}&_id=${id}&_exp=${exp}&_label=Test%20site&_type=/vti/flow/vta-ask/0.1`
}
const NO_ID = 'XOcGXOQTCHb5iz4T2JD2RQ'

beforeEach(() => {
  mockSent.length = 0
  setAgentConnectEnabled(true)
  setVtaAskEnabled(true)
  jest.spyOn(vtaAgent, 'getState').mockReturnValue({ link: { kind: 'linked', vtaDid: VTA } } as never)
})
afterEach(() => {
  setAgentConnectEnabled(false)
  jest.restoreAllMocks()
})

it('Yes sends through the one-time address, never through the shared session', async () => {
  // The shared session is signed in as some persona just as Yes is pressed.
  jest.spyOn(vtiAgent, 'did', 'get').mockReturnValue(PERSONA)
  const sharedSend = jest.spyOn(vtiAgent, 'send').mockResolvedValue(undefined)
  const oneTime = jest.spyOn(vtaAskSend, 'sendFromOneTimeAddress')

  const tree = render(
    <BasicAppContext>
      <VtaAsk link={link()} />
    </BasicAppContext>
  )
  await act(async () => undefined)
  await act(async () => {
    fireEvent.press(tree.getByTestId(id(VtaAskIds.yes)))
  })
  for (let i = 0; i < 5; i++) await act(async () => undefined)

  expect(oneTime).toHaveBeenCalledTimes(1)
  expect(sharedSend).not.toHaveBeenCalled()
  expect(mockSent).toHaveLength(1)
  expect(mockSent[0].from).toBe(ONE_TIME)
  expect(mockSent[0].to).toBe(SITE)
  expect(mockSent[0].message).toMatchObject({
    type: 'keyring/hcp/vta-answer/1.0',
    from: ONE_TIME,
    body: { id: ID, vtaDid: VTA, decision: 'yes' },
  })
  expect(JSON.stringify(mockSent[0].message)).not.toContain(PERSONA)
  expect(tree.getByText('VtaAsk.Sent')).toBeTruthy()
  // The one-time address was made on the mediator the site's document names.
  expect((createEncounterDid as jest.Mock).mock.calls[0][1]).toMatchObject({ did: MEDIATOR })
})

it('No tells the site no through the one-time address, never through the shared session, with no address', async () => {
  // The shared session is signed in as some persona just as No is pressed.
  jest.spyOn(vtiAgent, 'did', 'get').mockReturnValue(PERSONA)
  const sharedSend = jest.spyOn(vtiAgent, 'send').mockResolvedValue(undefined)
  const oneTime = jest.spyOn(vtaAskSend, 'sendFromOneTimeAddress')

  const tree = render(
    <BasicAppContext>
      <VtaAsk link={link(NO_ID)} />
    </BasicAppContext>
  )
  await act(async () => undefined)
  await act(async () => {
    fireEvent.press(tree.getByTestId(id(VtaAskIds.no)))
  })
  for (let i = 0; i < 5; i++) await act(async () => undefined)

  expect(oneTime).toHaveBeenCalledTimes(1)
  expect(sharedSend).not.toHaveBeenCalled()
  expect(mockSent).toHaveLength(1)
  expect(mockSent[0].from).toBe(ONE_TIME)
  expect(mockSent[0].to).toBe(SITE)
  expect(mockSent[0].message).toMatchObject({ type: 'keyring/hcp/vta-answer/1.0', from: ONE_TIME })
  // Exactly the id and the decision: no VTA address, nothing about the person.
  expect(mockSent[0].message.body).toEqual({ id: NO_ID, decision: 'no' })
  expect(JSON.stringify(mockSent[0].message)).not.toContain(PERSONA)
  expect(JSON.stringify(mockSent[0].message)).not.toContain(VTA)
})
