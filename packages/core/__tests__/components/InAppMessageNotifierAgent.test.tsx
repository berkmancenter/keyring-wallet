/**
 * The in-app toast for an AI agent's reply (283.7): an agent's chat keeps its events under `agent-chat:<record id>`
 * (`chatIdentity.ts`), which has no DIDComm connection. Before this, the toast was named "Contact" and its tap opened
 * the contact chat for that id, empty and nameless. Now it is named by the agent's record and opens the agent's chat
 * in Messages, as its row there does; a contact's message is the control, unchanged.
 */
import { useAgent } from '@bifold/react-hooks'
import { EventEmitter, InjectionSymbols } from '@credo-ts/core'
import { useNavigation as navigationOf } from '@react-navigation/native'
import { act, render } from '@testing-library/react-native'
import React from 'react'
import Toast from 'react-native-toast-message'

import InAppMessageNotifier from '../../src/components/InAppMessageNotifier'
import { ChatEventRecord } from '../../src/modules/chat/records/ChatEventRecord'
import { setAgentConnectEnabled } from '../../src/modules/connected-agents/agentConnectFlag'
import { agentChatConnectionId } from '../../src/modules/connected-agents/chat/chatIdentity'
import { AgentConnectionStore } from '../../src/modules/connected-agents/store'
import { agentRecord } from '../../src/modules/connected-agents/testing/fixtures'
import { Screens, Stacks, TabStacks } from '../../src/types/navigators'
import { setActiveChatConnectionId } from '../../src/utils/activeChatTracker'
import { memoryGenericRecords } from '../modules/vrc/fixtures/memoryGenericRecords'

type Listener = (event: { type: string; payload: unknown }) => void
const listeners = new Map<string, Set<Listener>>()
const bus = {
  emit: (_ctx: unknown, event: { type: string; payload: unknown }) =>
    listeners.get(event.type)?.forEach((listener) => listener(event)),
  on: (type: string, listener: Listener) => listeners.set(type, (listeners.get(type) ?? new Set()).add(listener)),
  off: (type: string, listener: Listener) => listeners.get(type)?.delete(listener),
}
const storage = {
  save: async () => undefined,
  findByQuery: async () => [],
}
const registrations = new Map<unknown, { useFactory: (c: unknown) => unknown }>()
const singletons = new Map<unknown, unknown>([
  [InjectionSymbols.StorageService, storage],
  [EventEmitter, bus],
])
const container = {
  isRegistered: (token: unknown) => registrations.has(token) || singletons.has(token),
  register: (token: unknown, provider: { useFactory: (c: unknown) => unknown }) => registrations.set(token, provider),
  resolve: (token: unknown): unknown => {
    if (singletons.has(token)) return singletons.get(token)
    const registration = registrations.get(token)
    if (!registration) throw new Error(`cannot resolve ${String(token)}`)
    const instance = registration.useFactory(container)
    singletons.set(token, instance)
    return instance
  },
}
let agent: Record<string, unknown>

const AGENT_ID = 'did:key:z6MkScout'
const CHAT = agentChatConnectionId(AGENT_ID)

let n = 0
const arrives = (connectionId: string, text: string) => {
  const record = new ChatEventRecord({
    connectionId,
    role: 'received',
    eventId: `0000000000${String(++n).padStart(16, '0')}`,
    eventType: 'message',
    content: { format: 'text/plain', text },
  })
  bus.emit(agent.context, { type: 'RecordSaved', payload: { record } })
}
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
const toasted = () => (Toast.show as jest.Mock).mock.calls.map(([options]) => options)
// The navigation mock (__mocks__/@react-navigation/native.ts) hands every caller the same object; imported under
// another name, since it is called here outside a component.
const navigate = () => (navigationOf() as unknown as { navigate: jest.Mock }).navigate
const tapToast = (i = 0) => act(() => toasted()[i].onPress())

beforeEach(async () => {
  jest.clearAllMocks()
  jest.spyOn(Toast, 'show').mockImplementation(() => undefined)
  jest.spyOn(Toast, 'hide').mockImplementation(() => undefined)
  agent = {
    context: {},
    events: bus,
    genericRecords: memoryGenericRecords(),
    config: { logger: { info: jest.fn(), warn: jest.fn(), debug: jest.fn(), error: jest.fn() } },
    dependencyManager: { container, resolve: container.resolve },
    modules: { didcomm: { connections: { findById: async () => ({ id: 'conn-1', theirLabel: 'Ana' }) } } },
    w3cCredentials: { getAll: async () => [] },
  }
  ;(useAgent as jest.Mock).mockReturnValue({ agent })
  await new AgentConnectionStore(agent as never).put(agentRecord({ id: AGENT_ID, agentDid: AGENT_ID, name: 'Scout' }))
  setActiveChatConnectionId(undefined)
  setAgentConnectEnabled(true)
  render(<InAppMessageNotifier />)
})
afterEach(() => {
  setAgentConnectEnabled(false)
  listeners.clear()
})

describe("an AI agent's reply", () => {
  test("the toast carries the agent's name and the reply", async () => {
    arrives(CHAT, 'Done: three items saved.')
    await settle()
    expect(toasted()).toEqual([expect.objectContaining({ text1: 'Scout', text2: 'Done: three items saved.' })])
  })

  test("tapped: the agent's chat opens in Messages, with its id and name, never the contact chat", async () => {
    arrives(CHAT, 'Done.')
    await settle()
    tapToast()
    expect(Toast.hide).toHaveBeenCalled()
    expect(navigate()).toHaveBeenCalledTimes(1)
    expect(navigate()).toHaveBeenCalledWith(Stacks.TabStack, {
      screen: TabStacks.MessageStack,
      params: { screen: Screens.AgentChat, initial: false, params: { agentId: AGENT_ID, name: 'Scout' } },
    })
  })

  test("while that agent's chat is open: no toast", async () => {
    setActiveChatConnectionId(CHAT)
    arrives(CHAT, 'Done.')
    await settle()
    expect(Toast.show).not.toHaveBeenCalled()
  })

  test('the agent removed (no record): no toast, since there is no chat to open', async () => {
    arrives(agentChatConnectionId('did:key:z6MkGone'), 'Hello?')
    await settle()
    expect(Toast.show).not.toHaveBeenCalled()
  })

  test('agent connect off: no toast', async () => {
    setAgentConnectEnabled(false)
    arrives(CHAT, 'Done.')
    await settle()
    expect(Toast.show).not.toHaveBeenCalled()
  })
})

// The control: a person's message on the same notifier, named and opened as before.
test("CONTROL: a contact's message: named by the contact, and its tap opens the contact chat", async () => {
  arrives('conn-1', 'see you at noon')
  await settle()
  expect(toasted()).toEqual([expect.objectContaining({ text1: 'Ana', text2: 'see you at noon' })])
  tapToast()
  expect(navigate()).toHaveBeenCalledWith(Stacks.ContactStack, {
    screen: Screens.Chat,
    params: { connectionId: 'conn-1' },
  })
})
