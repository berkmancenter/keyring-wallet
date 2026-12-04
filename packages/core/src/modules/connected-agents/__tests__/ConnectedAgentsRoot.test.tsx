/**
 * `ConnectedAgentsRoot` (backlog 2, fb-W1): nothing with the flag off or with no administered VTA; with both, the
 * services for that VTA, mounted, reconciled once; the HCP ports only with `isHcpEnabled()`. The agent chat (backlog
 * 3, fb-C5): built and mounted only with the flag and the build both on, started, and stopped on unmount.
 */
import type { Agent } from '@credo-ts/core'
import { act, render, renderHook } from '@testing-library/react-native'
import React from 'react'
import { Text } from 'react-native'
import TestRenderer from 'react-test-renderer'

import { memoryGenericRecords } from '../../../../__tests__/modules/vrc/fixtures/memoryGenericRecords'
import { setAgentConnectEnabled } from '../agentConnectFlag'
import { setAgentRoomsEnabled } from '../agentRoomsFlag'
import { AgentChatCarrier } from '../chat/carrier'
import { AgentControl } from '../chat/control'
import { createAgentChat } from '../chat/mountChat'
import { type AgentChatService, useAgentChatService } from '../chat/useAgentChat'
import { useConnectedAgentsServices, type ConnectedAgentsServices } from '../ConnectedAgentsProvider'
import { administeredVtaDid, ConnectedAgentsRoot } from '../ConnectedAgentsRoot'
import { setHcpEnabled } from '../hcp/hcpFlag'
import { hcpPorts, useHcpPorts } from '../hcp/hooks'
import { onRemovalEnded, removalsForTests, startRemoval, useRemovals } from '../removals'
import { connectedAgentsServices } from '../services'
import { inConnectedAgentsRoot } from '../../../navigators/inConnectedAgentsRoot'
import { useForgetExpiredAgentCode } from '../../../navigators/useForgetExpiredAgentCode'
import { withAgentChats } from '../../../navigators/withAgentChats'
import { AgentConnectionStore } from '../store'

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
    registerDecideHook: () => () => undefined,
  },
}))
jest.mock('../../trust-tasks/module/VtiIdentityStore', () => ({
  GenericRecordsIdentityStore: jest.fn().mockImplementation(() => ({ listPersonas: async () => [] })),
}))

const mockReconciled: number[] = []
const mockLocales: string[] = []
const mockUnbound: number[] = []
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
        setSettingsLocale: async (locale: string) => {
          mockLocales.push(locale)
        },
        bindControl: (control: Parameters<NonNullable<typeof services.bindControl>>[0]) => {
          const unbind = services.bindControl?.(control)
          return () => {
            mockUnbound.push(1)
            unbind?.()
          }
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
  mockLocales.length = 0
  mockUnbound.length = 0
  built.mockClear()
  builtHcp.mockClear()
  builtChat.mockClear()
  carrierMade.mockClear()
  controlMade.mockClear()
  mockAgent.current = agent()
  mockVta.link = { kind: 'linked', vtaDid: VTA }
})
afterEach(() => {
  setHcpEnabled(false)
  setAgentConnectEnabled(false)
  setAgentRoomsEnabled(false)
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

// The removals are of one wallet agent and one VTA (removals.ts), and not of the services, which are rebuilt.
describe('the removals that run', () => {
  const Busy: React.FC = () => <Text testID="busy">{[...useRemovals().busy].join(',')}</Text>
  const rooted = () =>
    render(
      <ConnectedAgentsRoot>
        <Busy />
      </ConnectedAgentsRoot>
    )
  const running = () => act(() => startRemoval('a', 'A', () => new Promise(() => undefined)))
  beforeEach(() => {
    removalsForTests()
    setAgentConnectEnabled(true)
  })
  afterEach(() => removalsForTests())

  it('the phone moves to another VTA: none is busy', async () => {
    const view = rooted()
    running()
    expect(view.getByTestId('busy')).toHaveTextContent('a')
    await act(async () => mockVta.setLink({ kind: 'linked', vtaDid: 'did:webvh:QmOther:vta.example.org' }))
    expect(view.getByTestId('busy')).toHaveTextContent('')
  })

  it('the wallet is opened again, with a new agent: none is busy', async () => {
    const first = rooted()
    running()
    first.unmount()
    await act(async () => undefined)
    mockAgent.current = agent()
    expect(rooted().getByTestId('busy')).toHaveTextContent('')
  })

  describe('a reason kept, and a list that is drawn inside the root', () => {
    const told: string[] = []
    // As the list does it: an effect of a screen inside the root, which runs before the root's own passive effects.
    const List: React.FC = () => {
      React.useEffect(
        () =>
          onRemovalEnded((agentId) => {
            told.push(agentId)
            return true
          }),
        []
      )
      return null
    }
    const listed = () =>
      render(
        <ConnectedAgentsRoot>
          <List />
        </ConnectedAgentsRoot>
      )
    const failUnseen = async () => {
      rooted().unmount()
      startRemoval('a', 'A', async () => ({ ok: false, code: 'unreachable' }))
      await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)))
    }
    beforeEach(() => void (told.length = 0))

    it('a new wallet agent: the list is not told it', async () => {
      await failUnseen()
      mockAgent.current = agent()
      listed()
      expect(told).toEqual([])
    })

    it('another VTA: the list is not told it', async () => {
      await failUnseen()
      mockVta.link = { kind: 'linked', vtaDid: 'did:webvh:QmOther:vta.example.org' }
      listed()
      expect(told).toEqual([])
    })

    it.each([
      ['it fails while the wallet is locked, and the same wallet agent is started again: not told', true, []],
      ['CONTROL, not locked: told', false, ['a']],
    ])('%s', async (_, lock, expected) => {
      const tabs = renderHook(({ unlocked }: { unlocked: boolean }) => useForgetExpiredAgentCode(unlocked), {
        initialProps: { unlocked: true },
      })
      rooted().unmount()
      let fail: (value: { ok: false; code: 'unreachable' }) => void = () => undefined
      startRemoval('a', 'A', () => new Promise((resolve) => (fail = resolve)))
      if (lock) tabs.rerender({ unlocked: false })
      await act(async () => {
        fail({ ok: false, code: 'unreachable' })
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
      })
      if (lock) tabs.rerender({ unlocked: true })
      listed()
      expect(told).toEqual(expected)
      tabs.unmount()
    })

    it('CONTROL: the same two: the list is told it', async () => {
      await failUnseen()
      listed()
      expect(told).toEqual(['a'])
    })
  })

  it('CONTROL: the tab is left and opened again, so the services are rebuilt: still busy', async () => {
    const first = rooted()
    running()
    first.unmount()
    await act(async () => undefined)
    const again = rooted()
    expect(built).toHaveBeenCalledTimes(2)
    expect(again.getByTestId('busy')).toHaveTextContent('a')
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
    // The teardown waits a microtask (a root mounting in the same commit keeps the build), then stops in this order.
    await act(async () => first.unmount())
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

// 283.5: Messages lists the agent chats only from inside the root; and it must always draw, root or not.
describe('withAgentChats (Messages)', () => {
  let shown: { drawn: boolean; chat?: AgentChatService } = { drawn: false }
  const Screen: React.FC = () => {
    shown = { drawn: true, chat: useAgentChatService() }
    return <Text>messages</Text>
  }
  const Wrapped = withAgentChats(Screen)
  beforeEach(() => {
    shown = { drawn: false }
  })

  it('switch on and a VTA administered: the screen has the agent chat service', async () => {
    setAgentConnectEnabled(true)
    render(<Wrapped />)
    await act(async () => undefined)
    expect(shown.drawn).toBe(true)
    expect(shown.chat).toBeDefined()
  })

  it('CONTROL: switch off: the plain screen, drawn, with no service and nothing built', async () => {
    const tree = render(<Wrapped />)
    await act(async () => undefined)
    expect(tree.getByText('messages')).toBeTruthy()
    expect(shown.chat).toBeUndefined()
    expect(builtChat).not.toHaveBeenCalled()
  })

  // The root draws nothing while the wallet's agent is still starting; Messages must not go blank meanwhile.
  it('switch on, no VTA, and the wallet agent not started yet: the plain screen, drawn', async () => {
    setAgentConnectEnabled(true)
    mockVta.link = { kind: 'notLinked' }
    mockAgent.current = undefined
    const tree = render(<Wrapped />)
    await act(async () => undefined)
    expect(tree.getByText('messages')).toBeTruthy()
    expect(shown.chat).toBeUndefined()
  })

  it('CONTROL: switch on and no VTA: the plain screen, drawn (never blank, never the agent screens\' "no VTA")', async () => {
    setAgentConnectEnabled(true)
    mockVta.link = { kind: 'notLinked' }
    const tree = render(<Wrapped />)
    await act(async () => undefined)
    expect(tree.getByText('messages')).toBeTruthy()
    expect(shown.chat).toBeUndefined()
  })
})

describe('one build shared by every root mounted (run 1 on 283, M2)', () => {
  // Each agent screen carries its own root, and a pushed screen keeps the one under it mounted: two roots at once.
  let seenA: { services?: ConnectedAgentsServices; chat?: AgentChatService } = {}
  let seenB: { services?: ConnectedAgentsServices; chat?: AgentChatService } = {}
  const ChildA: React.FC = () => {
    seenA = { services: useConnectedAgentsServices(), chat: useAgentChatService() }
    return <Text>screen A</Text>
  }
  const ChildB: React.FC = () => {
    seenB = { services: useConnectedAgentsServices(), chat: useAgentChatService() }
    return <Text>screen B</Text>
  }
  const Two: React.FC<{ showB?: boolean; showA?: boolean }> = ({ showA = true, showB = true }) => (
    <>
      {showA ? (
        <ConnectedAgentsRoot>
          <ChildA />
        </ConnectedAgentsRoot>
      ) : null}
      {showB ? (
        <ConnectedAgentsRoot>
          <ChildB />
        </ConnectedAgentsRoot>
      ) : null}
    </>
  )
  const chatProto = () => jest.requireActual('../chat/useAgentChat').AgentChatService.prototype

  it('two roots mounted at once: one services, one chat, one control, one start; each mount asks for a reconcile', async () => {
    setAgentConnectEnabled(true)
    const start = jest.spyOn(chatProto(), 'start')
    render(<Two />)
    await act(async () => undefined)
    expect(built).toHaveBeenCalledTimes(1)
    expect(builtChat).toHaveBeenCalledTimes(1)
    expect(carrierMade).toHaveBeenCalledTimes(1)
    expect(controlMade).toHaveBeenCalledTimes(1)
    expect(start).toHaveBeenCalledTimes(1)
    // One ask per screen opened, as before; the services join one asked while another runs (their own rule).
    expect(mockReconciled).toEqual([1, 1])
    expect(seenA.services).toBe(built.mock.results[0].value)
    expect(seenB.services).toBe(seenA.services)
    expect(seenB.chat).toBe(seenA.chat)
  })

  // 283.5: Messages now carries a root too (withAgentChats), beside My Agent's screens (inConnectedAgentsRoot).
  it("Messages' root and an agent screen's root at once: still one chat, one carrier, one control, one start", async () => {
    setAgentConnectEnabled(true)
    const start = jest.spyOn(chatProto(), 'start')
    const MessagesLike = withAgentChats(ChildA)
    const AgentScreen = inConnectedAgentsRoot(ChildB)
    render(
      <>
        <MessagesLike />
        <AgentScreen />
      </>
    )
    await act(async () => undefined)
    expect(builtChat).toHaveBeenCalledTimes(1)
    expect(carrierMade).toHaveBeenCalledTimes(1)
    expect(controlMade).toHaveBeenCalledTimes(1)
    expect(start).toHaveBeenCalledTimes(1)
    expect(seenA.chat).toBeDefined()
    expect(seenB.chat).toBe(seenA.chat)
  })

  it('the settings go once per language for the build, not once per root', async () => {
    setAgentConnectEnabled(true)
    setAgentRoomsEnabled(true)
    render(<Two />)
    await act(async () => undefined)
    expect(mockLocales).toHaveLength(1)
  })

  it('CONTROL: one root alone builds and starts exactly as before: one of each', async () => {
    setAgentConnectEnabled(true)
    setAgentRoomsEnabled(true)
    const start = jest.spyOn(chatProto(), 'start')
    render(<Two showB={false} />)
    await act(async () => undefined)
    expect(built).toHaveBeenCalledTimes(1)
    expect(builtChat).toHaveBeenCalledTimes(1)
    expect(start).toHaveBeenCalledTimes(1)
    expect(mockReconciled).toEqual([1])
    expect(mockLocales).toHaveLength(1)
  })

  it('a root leaving while another holds the build stops nothing; the last one leaving stops the chat once', async () => {
    setAgentConnectEnabled(true)
    const stop = jest.spyOn(chatProto(), 'stop')
    const view = render(<Two />)
    await act(async () => undefined)
    view.rerender(<Two showB={false} />)
    await act(async () => undefined)
    expect(stop).not.toHaveBeenCalled()
    expect(seenA.chat).toBe(builtChat.mock.results[0].value.chat)
    view.rerender(<Two showA={false} showB={false} />)
    await act(async () => undefined)
    expect(stop).toHaveBeenCalledTimes(1)
  })

  it('a root mounting in the same commit as the last one leaves keeps the build: nothing stopped, nothing rebuilt', async () => {
    setAgentConnectEnabled(true)
    const stop = jest.spyOn(chatProto(), 'stop')
    const view = render(<Two showB={false} />)
    await act(async () => undefined)
    view.rerender(<Two showA={false} />)
    await act(async () => undefined)
    expect(stop).not.toHaveBeenCalled()
    expect(built).toHaveBeenCalledTimes(1)
    expect(builtChat).toHaveBeenCalledTimes(1)
    expect(seenB.chat).toBe(builtChat.mock.results[0].value.chat)
  })

  it('the chat is built for the VTA linked now', async () => {
    setAgentConnectEnabled(true)
    render(<Two />)
    await act(async () => undefined)
    expect(builtChat.mock.calls[0][0].vtaDid).toBe(VTA)
  })

  it('after every root has left, the next one builds a fresh one (as before), started once', async () => {
    setAgentConnectEnabled(true)
    const view = render(<Two />)
    await act(async () => undefined)
    await act(async () => view.unmount())
    render(<Two />)
    await act(async () => undefined)
    expect(built).toHaveBeenCalledTimes(2)
    expect(builtChat).toHaveBeenCalledTimes(2)
    expect(mockReconciled).toEqual([1, 1, 1, 1])
  })

  it('a chat start that failed is tried again when the next root mounts', async () => {
    setAgentConnectEnabled(true)
    const real = jest.requireActual('../chat/mountChat').createAgentChat as typeof createAgentChat
    const starts: string[] = []
    builtChat.mockImplementationOnce((deps) => {
      const made = real(deps)
      return {
        ...made,
        start: async () => {
          starts.push(starts.length === 0 ? 'failed' : 'started')
          if (starts.length === 1) throw new Error('the mediator did not answer')
        },
      }
    })
    const view = render(<Two showB={false} />)
    await act(async () => undefined)
    expect(starts).toEqual(['failed'])
    view.rerender(<Two />)
    await act(async () => undefined)
    expect(starts).toEqual(['failed', 'started'])
    // CONTROL: once started, a further root's mount does not start it again.
    view.rerender(<Two showB={false} />)
    view.rerender(<Two />)
    await act(async () => undefined)
    expect(starts).toEqual(['failed', 'started'])
  })

  it('a root rendered against a build torn down before it mounted renders again, on a fresh build', async () => {
    setAgentConnectEnabled(true)
    // Outside act, on purpose, on concurrent roots: React then commits a root in one task and runs its effects in a
    // later one, so a root can render against a build and mount after it is gone, which inside act cannot happen.
    // A's unmount commits in one task; B's render task first runs A's cleanup (the release, whose teardown waits a
    // microtask), then renders B against the build still listed; the teardown runs before B's mount effect.
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    const wasAct = env.IS_REACT_ACT_ENVIRONMENT
    env.IS_REACT_ACT_ENVIRONMENT = false
    const tasks = async (n: number) => {
      for (let i = 0; i < n; i++) await new Promise((resolve) => setTimeout(resolve, 0))
    }
    seenB = {}
    let a: TestRenderer.ReactTestRenderer | undefined = TestRenderer.create(
      <ConnectedAgentsRoot>
        <ChildA />
      </ConnectedAgentsRoot>
    )
    let b: TestRenderer.ReactTestRenderer | undefined
    try {
      await tasks(5)
      expect(built).toHaveBeenCalledTimes(1)
      expect(mockReconciled).toEqual([1])
      a.unmount()
      a = undefined
      b = TestRenderer.create(
        <ConnectedAgentsRoot>
          <ChildB />
        </ConnectedAgentsRoot>
      )
      await tasks(10)
      // B rendered first against the old build, then found it gone and rendered again on a fresh one, which it holds.
      expect(built).toHaveBeenCalledTimes(2)
      expect(seenB.services).toBe(built.mock.results[1].value)
      expect(seenB.chat).toBe(builtChat.mock.results[1].value.chat)
      expect(mockReconciled).toEqual([1, 1])
    } finally {
      a?.unmount()
      b?.unmount()
      await tasks(3)
      env.IS_REACT_ACT_ENVIRONMENT = wasAct
    }
  })

  it("through the real chat: a start whose read failed reads the records again at the next root's mount", async () => {
    setAgentConnectEnabled(true)
    // The chat's own read of the records (its resend) is the only part of its start that can fail (review of #1366:
    // it was read once). Only that read is counted, and only its first one fails; others pass through.
    const real = AgentConnectionStore.prototype.list
    let chatReads = 0
    jest.spyOn(AgentConnectionStore.prototype, 'list').mockImplementation(function (this: AgentConnectionStore) {
      if (new Error().stack?.includes('resumeLeft')) {
        chatReads += 1
        if (chatReads === 1) return Promise.reject(new Error('the store cannot be read now'))
      }
      return real.call(this)
    })
    const view = render(<Two showB={false} />)
    await act(async () => undefined)
    expect(chatReads).toBe(1)
    view.rerender(<Two />)
    await act(async () => undefined)
    expect(chatReads).toBe(2)
    // CONTROL: started now, a further root's mount reads nothing more for the chat.
    view.rerender(<Two showB={false} />)
    view.rerender(<Two />)
    await act(async () => undefined)
    expect(chatReads).toBe(2)
  })

  it("the last root leaving unbinds P1's control, once", async () => {
    setAgentConnectEnabled(true)
    const view = render(<Two />)
    await act(async () => undefined)
    view.rerender(<Two showB={false} />)
    await act(async () => undefined)
    expect(mockUnbound).toEqual([])
    await act(async () => view.unmount())
    expect(mockUnbound).toEqual([1])
  })

  it('another VTA is another build: the link moving to it builds anew and lets the old one go', async () => {
    setAgentConnectEnabled(true)
    const stop = jest.spyOn(chatProto(), 'stop')
    render(<Two />)
    await act(async () => undefined)
    expect(built.mock.calls[0][1]).toBe(VTA)
    const OTHER = 'did:webvh:QmOther:vta.example.org'
    await act(async () => mockVta.setLink({ kind: 'linked', vtaDid: OTHER }))
    await act(async () => undefined)
    expect(built).toHaveBeenCalledTimes(2)
    expect(built.mock.calls[1][1]).toBe(OTHER)
    expect(seenA.services).toBe(built.mock.results[1].value)
    expect(seenB.services).toBe(seenA.services)
    // The first VTA's build had no root left: its chat stopped.
    expect(stop).toHaveBeenCalledTimes(1)
  })
})

// 283.7: the agents list said nothing in the log when it drew nothing. Its lines reach the wallet agent's logger.
describe("the agents list's log", () => {
  beforeEach(() => setAgentConnectEnabled(true))
  it("is the wallet agent's logger (warn), through the services the root mounts", async () => {
    const warn = jest.fn()
    mockAgent.current = { ...agent(), config: { logger: { warn } } } as unknown as Agent
    root()
    await act(async () => undefined)
    seen.services?.log?.('[ConnectedAgents:List] a line')
    expect(warn).toHaveBeenCalledWith('[ConnectedAgents:List] a line')
  })

  it('CONTROL: an agent with no logger: the line goes nowhere, and nothing throws', async () => {
    root()
    await act(async () => undefined)
    expect(() => seen.services?.log?.('[ConnectedAgents:List] a line')).not.toThrow()
    expect(seen.services?.log).toBeDefined()
  })
})
