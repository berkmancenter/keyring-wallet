/**
 * `ConnectedAgentsRoot` (backlog 2, fb-W1): nothing with the flag off or with no administered VTA; with both, the
 * services for that VTA, mounted, reconciled once; the HCP ports only with `isHcpEnabled()`. The agent chat (backlog
 * 3, fb-C5): built and mounted only with the flag and the build both on, started, and stopped on unmount.
 */
import type { Agent } from '@credo-ts/core'
import { act, render } from '@testing-library/react-native'
import React from 'react'
import { Text } from 'react-native'
import Config from 'react-native-config'

import { memoryGenericRecords } from '../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { setAgentConnectEnabled } from '../agentConnectFlag'
import { AgentChatCarrier } from '../chat/carrier'
import { AgentControl } from '../chat/control'
import { createAgentChat } from '../chat/mountChat'
import { type AgentChatService, useAgentChatService } from '../chat/useAgentChat'
import { useConnectedAgentsServices, type ConnectedAgentsServices } from '../ConnectedAgentsProvider'
import { administeredVtaDid, ConnectedAgentsRoot } from '../ConnectedAgentsRoot'
import { setHcpEnabled } from '../hcp/hcpFlag'
import { hcpPorts, useHcpPorts } from '../hcp/hooks'
import { connectedAgentsServices } from '../services'

jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))

const VTA = 'did:webvh:QmVta:vta.example.org'

const mockAgent = { current: undefined as Agent | undefined }
jest.mock('@bifold/react-hooks', () => ({ useAgent: () => ({ agent: mockAgent.current }) }))

type Link = { kind: 'linked'; vtaDid: string } | { kind: 'notLinked' } | { kind: 'revoked'; vtaDid: string }
const mockVta = {
  link: { kind: 'notLinked' } as Link,
  listeners: new Set<() => void>(),
  getState() {
    return { link: this.link, managerDid: 'did:peer:2.admin' }
  },
  subscribe(listener: () => void) {
    mockVta.listeners.add(listener)
    return () => {
      mockVta.listeners.delete(listener)
    }
  },
  setLink(link: Link) {
    mockVta.link = link
    mockVta.listeners.forEach((l) => l())
  },
  withAgentSession: async () => {
    throw new Error('no VTA in this test')
  },
}
jest.mock('../../trust-tasks/module/vtaAgent', () => ({
  vtaAgent: {
    getState: () => mockVta.getState(),
    subscribe: (l: () => void) => mockVta.subscribe(l),
    withAgentSession: () => mockVta.withAgentSession(),
  },
}))
jest.mock('../../trust-tasks/module/VtiIdentityStore', () => ({
  GenericRecordsIdentityStore: jest.fn().mockImplementation(() => ({ listPersonas: async () => [] })),
}))

const mockReconciled: number[] = []
jest.mock('../services', () => {
  const actual = jest.requireActual('../services')
  return {
    ...actual,
    connectedAgentsServices: jest.fn((...args: Parameters<typeof actual.connectedAgentsServices>) => {
      const services = actual.connectedAgentsServices(...args)
      return {
        ...services,
        reconcile: async () => {
          mockReconciled.push(1)
        },
      }
    }),
  }
})
jest.mock('../hcp/hooks', () => {
  const actual = jest.requireActual('../hcp/hooks')
  return { ...actual, hcpPorts: jest.fn(actual.hcpPorts) }
})

// fb-C5: the chat's builder and the two constructors it calls, spied, each still the real thing.
jest.mock('../chat/mountChat', () => {
  const actual = jest.requireActual('../chat/mountChat')
  return { ...actual, createAgentChat: jest.fn(actual.createAgentChat) }
})
jest.mock('../chat/carrier', () => {
  const actual = jest.requireActual('../chat/carrier')
  return { ...actual, AgentChatCarrier: jest.fn((deps) => new actual.AgentChatCarrier(deps)) }
})
jest.mock('../chat/control', () => {
  const actual = jest.requireActual('../chat/control')
  return { ...actual, AgentControl: jest.fn((deps) => new actual.AgentControl(deps)) }
})

const built = connectedAgentsServices as jest.MockedFunction<typeof connectedAgentsServices>
const builtChat = createAgentChat as jest.MockedFunction<typeof createAgentChat>
const carrierMade = AgentChatCarrier as unknown as jest.Mock
const controlMade = AgentControl as unknown as jest.Mock
const builtHcp = hcpPorts as jest.MockedFunction<typeof hcpPorts>

const agent = () =>
  ({
    genericRecords: memoryGenericRecords(),
    kms: { randomBytes: ({ length }: { length: number }) => new Uint8Array(length).fill(7) },
  }) as unknown as Agent

let seen: { services?: ConnectedAgentsServices; chat?: AgentChatService; hcp?: unknown; hcpError?: string } = {}
const Child: React.FC = () => {
  seen.services = useConnectedAgentsServices()
  seen.chat = useAgentChatService()
  return <Text>the agent screens</Text>
}
const HcpChild: React.FC = () => {
  seen.hcp = useHcpPorts()
  return null
}
class HcpBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  public state = { failed: false }
  public static getDerivedStateFromError() {
    return { failed: true }
  }
  public componentDidCatch(error: Error) {
    seen.hcpError = error.message
  }
  public render() {
    return this.state.failed ? null : this.props.children
  }
}

/** The root around the screens; `probeHcp` also mounts a child that reads the HCP ports. */
const root = (probeHcp = false) =>
  render(
    <ConnectedAgentsRoot>
      <Child />
      {probeHcp ? (
        <HcpBoundary>
          <HcpChild />
        </HcpBoundary>
      ) : null}
    </ConnectedAgentsRoot>
  )

beforeEach(() => {
  seen = {}
  mockReconciled.length = 0
  built.mockClear()
  builtHcp.mockClear()
  builtChat.mockClear()
  carrierMade.mockClear()
  controlMade.mockClear()
  mockAgent.current = agent()
  mockVta.link = { kind: 'linked', vtaDid: VTA }
})
afterEach(() => {
  // The build first: with it off, the switch's setter does nothing, and the flag would stay on into the next test.
  Config.KEYRING_AGENT_CONNECT_BUILD = '1'
  setHcpEnabled(false)
  setAgentConnectEnabled(false)
  jest.restoreAllMocks()
})

describe('administeredVtaDid', () => {
  it("is the linked agent's DID only while the link is linked", () => {
    expect(administeredVtaDid({ link: { kind: 'linked', vtaDid: VTA } as never })).toBe(VTA)
    expect(administeredVtaDid({ link: { kind: 'revoked', vtaDid: VTA } as never })).toBeUndefined()
    expect(administeredVtaDid({ link: { kind: 'notLinked' } })).toBeUndefined()
  })
})

describe('ConnectedAgentsRoot', () => {
  it('control: with the flag off it renders nothing and builds nothing', () => {
    const { queryByText, toJSON } = root()
    expect(queryByText('the agent screens')).toBeNull()
    expect(toJSON()).toBeNull()
    expect(built).not.toHaveBeenCalled()
    expect(builtHcp).not.toHaveBeenCalled()
  })

  it('with the flag on, renders its children inside the services for the administered VTA, reconciled once', async () => {
    setAgentConnectEnabled(true)
    const { getByText } = root()
    expect(getByText('the agent screens')).toBeTruthy()
    expect(built).toHaveBeenCalledTimes(1)
    const [givenAgent, givenVta, session, personas] = built.mock.calls[0]
    expect(givenAgent).toBe(mockAgent.current)
    expect(givenVta).toBe(VTA)
    expect(typeof session.withAgentSession).toBe('function')
    expect(await personas()).toEqual([])
    expect(seen.services).toBe(built.mock.results[0].value)
    await act(async () => undefined)
    expect(mockReconciled).toEqual([1])
  })

  it('with no administered VTA it renders nothing, never an error; a link made later mounts the services', async () => {
    setAgentConnectEnabled(true)
    mockVta.link = { kind: 'notLinked' }
    const { queryByText, toJSON } = root()
    expect(toJSON()).toBeNull()
    expect(built).not.toHaveBeenCalled()
    act(() => mockVta.setLink({ kind: 'linked', vtaDid: VTA }))
    expect(queryByText('the agent screens')).toBeTruthy()
    expect(built.mock.calls[0][1]).toBe(VTA)
  })

  it('with a revoked link, or no Credo agent, it renders nothing', () => {
    setAgentConnectEnabled(true)
    mockVta.link = { kind: 'revoked', vtaDid: VTA }
    expect(root().toJSON()).toBeNull()
    mockVta.link = { kind: 'linked', vtaDid: VTA }
    mockAgent.current = undefined
    expect(root().toJSON()).toBeNull()
    expect(built).not.toHaveBeenCalled()
  })

  it('control: with the flag on and HCP off, no HCP port is built, the services get none, and no HCP hook works', () => {
    setAgentConnectEnabled(true)
    const quiet = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    root(true)
    quiet.mockRestore()
    expect(builtHcp).not.toHaveBeenCalled()
    expect(built.mock.calls[0][5]).toBeUndefined()
    expect(seen.hcp).toBeUndefined()
    expect(seen.hcpError).toMatch(/HcpPortsProvider/)
  })

  it('with HCP on, the HCP ports for that VTA are built once, given to the services and mounted', () => {
    setAgentConnectEnabled(true)
    setHcpEnabled(true)
    root(true)
    expect(builtHcp).toHaveBeenCalledTimes(1)
    expect(builtHcp.mock.calls[0][1]).toBe(VTA)
    const ports = builtHcp.mock.results[0].value
    expect(built.mock.calls[0][5]).toBe(ports)
    expect(seen.hcp).toBe(ports)
  })
})

describe('the agent chat (fb-C5)', () => {
  it('with the flag and the build on, the chat is built once and mounted: useAgentChatService returns it', async () => {
    setAgentConnectEnabled(true)
    root()
    await act(async () => undefined)
    expect(builtChat).toHaveBeenCalledTimes(1)
    expect(seen.chat).toBe(builtChat.mock.results[0].value.chat)
    expect(carrierMade).toHaveBeenCalledTimes(1)
    expect(controlMade).toHaveBeenCalledTimes(1)
    const [deps] = builtChat.mock.calls[0]
    expect(deps.agent).toBe(mockAgent.current)
  })

  it('CONTROL: with the flag off, nothing of the chat is built and no service is mounted', () => {
    root()
    expect(builtChat).not.toHaveBeenCalled()
    expect(carrierMade).not.toHaveBeenCalled()
    expect(controlMade).not.toHaveBeenCalled()
  })

  it('CONTROL: with the flag on but the build off (a store build), nothing of the chat is built either', () => {
    setAgentConnectEnabled(true)
    Config.KEYRING_AGENT_CONNECT_BUILD = '0'
    root()
    expect(builtChat).not.toHaveBeenCalled()
    expect(carrierMade).not.toHaveBeenCalled()
    expect(controlMade).not.toHaveBeenCalled()
    expect(seen.chat).toBeUndefined()
  })

  it('starts it once mounted; an unmount stops the chat, then the control; a second mount builds a fresh pair', async () => {
    setAgentConnectEnabled(true)
    const order: string[] = []
    const start = jest.spyOn(jest.requireActual('../chat/useAgentChat').AgentChatService.prototype, 'start')
    jest
      .spyOn(jest.requireActual('../chat/useAgentChat').AgentChatService.prototype, 'stop')
      .mockImplementation(() => void order.push('chat.stop'))
    jest
      .spyOn(jest.requireActual('../chat/control').AgentControl.prototype, 'stop')
      .mockImplementation(() => void order.push('control.stop'))
    const first = root()
    await act(async () => undefined)
    expect(start).toHaveBeenCalledTimes(1)
    first.unmount()
    expect(order).toEqual(['chat.stop', 'control.stop'])

    root()
    await act(async () => undefined)
    expect(builtChat).toHaveBeenCalledTimes(2)
    expect(builtChat.mock.results[1].value).not.toBe(builtChat.mock.results[0].value)
    expect(controlMade).toHaveBeenCalledTimes(2)
  })

  it('CONTROL: a re-render without an unmount builds nothing new and stops nothing', async () => {
    setAgentConnectEnabled(true)
    const stop = jest.spyOn(jest.requireActual('../chat/useAgentChat').AgentChatService.prototype, 'stop')
    const view = root()
    await act(async () => undefined)
    view.rerender(
      <ConnectedAgentsRoot>
        <Child />
      </ConnectedAgentsRoot>
    )
    await act(async () => undefined)
    expect(builtChat).toHaveBeenCalledTimes(1)
    expect(stop).not.toHaveBeenCalled()
  })
})

describe("ConnectedAgentsRoot's noVta (the 7.11 walk, companion 2026-11-28-al-2, finding 3)", () => {
  const rooted = (noVta?: React.ReactNode) =>
    render(
      <ConnectedAgentsRoot noVta={noVta}>
        <Text>the agent screens</Text>
      </ConnectedAgentsRoot>
    )

  it('with agent connect on and no VTA administered, draws what the screen gave it, never a blank screen', () => {
    setAgentConnectEnabled(true)
    mockVta.link = { kind: 'notLinked' }
    const view = rooted(<Text>link your VTA first</Text>)
    expect(view.getByText('link your VTA first')).toBeTruthy()
    expect(view.queryByText('the agent screens')).toBeNull()
  })

  it('a revoked link is no administered VTA either, and says so', () => {
    setAgentConnectEnabled(true)
    mockVta.link = { kind: 'revoked', vtaDid: VTA }
    expect(rooted(<Text>link your VTA first</Text>).getByText('link your VTA first')).toBeTruthy()
  })

  it('a screen that gives none (the Contacts rows) still draws nothing', () => {
    setAgentConnectEnabled(true)
    mockVta.link = { kind: 'notLinked' }
    expect(rooted().toJSON()).toBeNull()
  })

  it("while the app's agent is still starting, draws nothing: that is a wait, not a missing VTA", () => {
    setAgentConnectEnabled(true)
    mockVta.link = { kind: 'notLinked' }
    mockAgent.current = undefined
    expect(rooted(<Text>link your VTA first</Text>).queryByText('link your VTA first')).toBeNull()
  })

  it('// control: with a VTA administered, the screens are drawn and the view is not', () => {
    setAgentConnectEnabled(true)
    const view = rooted(<Text>link your VTA first</Text>)
    expect(view.getByText('the agent screens')).toBeTruthy()
    expect(view.queryByText('link your VTA first')).toBeNull()
  })

  it('with agent connect off, draws neither', () => {
    mockVta.link = { kind: 'notLinked' }
    expect(rooted(<Text>link your VTA first</Text>).toJSON()).toBeNull()
  })
})
