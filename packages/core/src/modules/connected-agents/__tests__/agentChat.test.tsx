/**
 * The agent chat (plan §7.9; backlog 2 R3): the view's header, bubbles, states and composer (frames 27 and 28); its
 * route's container over `useAgentChat`; its registration in MessageStack behind the switch; and the agent rows in
 * Messages (frames 26 and 29), merged by time with the people and rooms, under All and People only.
 */
import { useBasicMessages, useConnections } from '@bifold/react-hooks'
import {
  DidCommConnectionRecord,
  DidCommConnectionType,
  DidCommDidExchangeRole,
  DidCommDidExchangeState,
} from '@credo-ts/didcomm'
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import type * as reactI18next from 'react-i18next'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testDefaultState } from '../../../../__tests__/contexts/store'
import { StoreContext } from '../../../contexts/store'
import MessageStack from '../../../navigators/MessageStack'
import AgentChatScreen from '../../../screens/agents/AgentChatScreen'
import Messages from '../../../screens/Messages'
import { Screens } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import { setAgentConnectEnabled } from '../agentConnectFlag'
import type { AgentMessageRow } from '../chat/messageRows'
import type { UseAgentChat } from '../chat/useAgentChat'
import AgentChatView, { type AgentChatViewProps, DELIVERY_KEY } from '../screens/AgentChatView'

// The hooks fb-C4 gives, stood in for: the chat service, one agent's chat, and the Messages rows.
let mockService: object | undefined
let mockChat: UseAgentChat
const mockUseAgentChat = jest.fn((agentId: string) => {
  void agentId
  return mockChat
})
jest.mock('../chat/useAgentChat', () => ({
  ...jest.requireActual('../chat/useAgentChat'),
  useAgentChatService: () => mockService,
  useAgentChat: (agentId: string) => mockUseAgentChat(agentId),
}))
let mockAgentRows: AgentMessageRow[] = []
// The stack's navigator, as a plain list of its screens: what is under test is which routes it registers.
jest.mock('@react-navigation/stack', () => {
  const { createElement, Fragment } = jest.requireActual('react')
  return {
    ...jest.requireActual('@react-navigation/stack'),
    createStackNavigator: () => ({
      Navigator: ({ children }: { children: React.ReactNode }) => createElement(Fragment, null, children),
      Screen: () => null,
    }),
  }
})
jest.mock('../chat/messageRows', () => ({
  ...jest.requireActual('../chat/messageRows'),
  useAgentMessageRows: () => mockAgentRows,
}))

// What Messages reads besides the agent rows, as MessagesRows.test.tsx stands them in.
jest.mock('../../vrc/contacts/useContactLinks', () => ({ useContactLinks: () => new Map() }))
jest.mock('../../vrc/contacts/useContactFacts', () => ({
  ...jest.requireActual('../../vrc/contacts/useContactFacts'),
  useConnectionRelationships: () =>
    new Map([
      ['conn-ada', 'did:ada:1'],
      ['conn-bob', 'did:bob:1'],
    ]),
}))
jest.mock('../../../hooks/chat-messages', () => ({
  ...jest.requireActual('../../../hooks/chat-messages'),
  useChatMessagesByConnection: () => [],
}))
jest.mock('../../../hooks/useUnreadMessages', () => ({
  useUnreadMessages: () => ({ unreadByConnection: {}, totalUnread: 0 }),
}))
let mockRoomRows: Record<string, unknown>[] = []
jest.mock('../../rooms/useRoomRows', () => ({
  useRoomRows: () => ({ rows: mockRoomRows, reload: jest.fn(), failed: false }),
  useHiddenRoomCount: () => 0,
}))
jest.mock('../../../components/messages/WaitingForYou', () => ({ __esModule: true, default: () => null }))
jest.mock('../../rooms/components/RoomMessageRow', () => {
  const { createElement } = jest.requireActual('react')
  const { View } = jest.requireActual('react-native')
  return {
    __esModule: true,
    default: ({ row }: { row: { roomId: string } }) => createElement(View, { testID: `room:${row.roomId}` }),
  }
})

const none = () => undefined
const formatTime = (iso: string) => iso.slice(11, 16)
const id = (key: string) => testIdWithKey(key)

const view = (props: Partial<AgentChatViewProps> = {}) => {
  const onSend = jest.fn()
  const tree = render(
    <BasicAppContext>
      <AgentChatView
        name="Notes helper"
        ownerName="Ada"
        messages={[
          { id: 'm1', mine: true, text: 'Summarise my notes.', at: '2026-11-27T10:38:00.000Z' },
          { id: 'm2', mine: false, text: 'Here is a summary.', at: '2026-11-27T10:39:00.000Z' },
        ]}
        state="connected"
        stopped={false}
        onSend={onSend}
        formatTime={formatTime}
        onBack={none}
        {...props}
      />
    </BasicAppContext>
  )
  return { tree, onSend }
}
/** The words of each state line on screen, in order. */
type Node = { children: Array<Node | string> }
const textOf = (node: Node | string): string =>
  typeof node === 'string' ? node : node.children.map((child) => textOf(child)).join('')
const stateLines = (tree: ReturnType<typeof render>) =>
  tree
    .queryAllByTestId(id('AgentChatState'))
    // A key ends where the next one starts: two lines of one strip print with nothing between them.
    .map((node) =>
      (textOf(node as unknown as Node).match(/ConnectedAgents\.\w+?(?=ConnectedAgents\.|\W|$)/g) ?? []).join(' ')
    )

/** A translation that prints a key's parameters after it, so a name passed as a parameter can be seen. */
const withParams = () => {
  const t = (key: string, params?: Record<string, unknown>) => (params ? `${key} ${JSON.stringify(params)}` : key)
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const i18nModule = require('react-i18next') as typeof reactI18next
  return jest
    .spyOn(i18nModule, 'useTranslation')
    .mockReturnValue({ t, i18n: { language: 'en' } } as unknown as ReturnType<typeof reactI18next.useTranslation>)
}

afterEach(() => {
  setAgentConnectEnabled(false)
  jest.clearAllMocks()
})

describe('AgentChatView', () => {
  test('the header: the name, "AI agent", and who it belongs to (frame 27)', () => {
    const { tree } = view()
    const header = tree.getByTestId(id('AgentChatHeader'))
    expect(header).toHaveTextContent(/Notes helper/)
    expect(header).toHaveTextContent(/Rooms\.AgentBadge/)
    expect(header).toHaveTextContent(/ConnectedAgents\.BelongsTo/)
  })

  test('with no owner name, "Belongs to" is left out rather than drawn with no name', () => {
    const { tree } = view({ ownerName: undefined })
    expect(tree.queryByText('ConnectedAgents.BelongsTo')).toBeNull()
    // control: the name and the tag are still there
    expect(tree.getByTestId(id('AgentChatHeader'))).toHaveTextContent(/Notes helper/)
  })

  test('the bubbles, mine and the agent’s, each with its time', () => {
    const { tree } = view()
    expect(tree.getAllByTestId(id('AgentChatBubble'))).toHaveLength(2)
    expect(tree.getByText('Summarise my notes.')).toBeTruthy()
    expect(tree.getByText('Here is a summary.')).toBeTruthy()
    expect(tree.getByText('10:38')).toBeTruthy()
    expect(tree.getByText('10:39')).toBeTruthy()
  })

  test('connected and waiting: no state line, and the composer takes text', () => {
    for (const state of ['connected', 'waiting'] as const) {
      const { tree } = view({ state })
      expect(tree.queryAllByTestId(id('AgentChatState'))).toEqual([])
      expect(tree.getByTestId(id('AgentChatInput')).props.editable).toBe(true)
    }
  })

  test('notConnected, and nothing received from the agent yet: "hasn\'t answered yet" under the header; the composer stays', () => {
    const { tree } = view({ state: 'notConnected', heardFromAgent: false })
    expect(stateLines(tree)).toEqual(['ConnectedAgents.ChatNotAnsweredYet ConnectedAgents.ChatWhereItAnswers'])
    expect(tree.getByTestId(id('AgentChatInput')).props.editable).toBe(true)
  })

  test('notConnected while the chat has not been read: not known is not "none", so no strip is drawn', () => {
    const { tree } = view({ state: 'notConnected', heardFromAgent: undefined })
    expect(stateLines(tree)).toEqual([])
    expect(tree.queryByText(/ChatNotAnswered/)).toBeNull()
    // The composer is there all the same.
    expect(tree.getByTestId(id('AgentChatInput')).props.editable).toBe(true)
  })

  test('notConnected, with a message received from the agent: "hasn\'t answered in a while"', () => {
    const { tree } = view({ state: 'notConnected', heardFromAgent: true })
    expect(stateLines(tree)).toEqual(['ConnectedAgents.ChatNotAnsweredInAWhile ConnectedAgents.ChatWhereItAnswers'])
    expect(tree.getByTestId(id('AgentChatInput')).props.editable).toBe(true)
  })

  test('the strip names the agent, and is never the list row\'s "Not connected right now"', () => {
    const spy = withParams()
    const { tree } = view({ state: 'notConnected', heardFromAgent: true })
    expect(tree.getByText('ConnectedAgents.ChatNotAnsweredInAWhile {"name":"Notes helper"}')).toBeTruthy()
    expect(tree.queryByText(/StatusUnreachable/)).toBeNull()
    spy.mockRestore()
  })

  test('CONTROL: connected, waiting or a version mismatch draws no such strip, whatever was received', () => {
    for (const state of ['connected', 'waiting', 'versionMismatch'] as const)
      for (const heardFromAgent of [true, false]) {
        const { tree } = view({ state, heardFromAgent })
        expect(tree.queryByText(/ChatNotAnswered/)).toBeNull()
        tree.unmount()
      }
  })

  test('stopped at 20: "Waiting for your session" above the composer, and the composer disabled (frame 28)', () => {
    const { tree, onSend } = view({ state: 'waiting', stopped: true })
    expect(stateLines(tree)).toEqual(['ConnectedAgents.ChatWaiting'])
    expect(tree.getByTestId(id('AgentChatInput')).props.editable).toBe(false)
    fireEvent.changeText(tree.getByTestId(id('AgentChatInput')), 'Hello?')
    fireEvent.press(tree.getByTestId(id('AgentChatSend')))
    expect(onSend).not.toHaveBeenCalled()
  })

  test('stopped and not connected: both lines, as frame 28 draws them', () => {
    const { tree } = view({ state: 'notConnected', heardFromAgent: false, stopped: true })
    expect(stateLines(tree)).toEqual([
      'ConnectedAgents.ChatNotAnsweredYet ConnectedAgents.ChatWhereItAnswers',
      'ConnectedAgents.ChatWaiting',
    ])
  })

  // What a sent message shows (the accepted-wording brief of 2026-12-01, part 2): one line under the newest message
  // the person sent, and under that one only.
  describe('the line under the newest message the person sent', () => {
    const mine = (over: Partial<AgentChatViewProps['messages'][number]> = {}) => ({
      id: 'm9',
      mine: true,
      text: 'One more thing.',
      at: '2026-11-27T10:40:00.000Z',
      ...over,
    })
    const theirs = { id: 'm2', mine: false, text: 'Here is a summary.', at: '2026-11-27T10:39:00.000Z' }
    const lineOf = (tree: ReturnType<typeof render>) =>
      tree.queryAllByTestId(id('AgentChatDelivery')).map((node) => textOf(node as unknown as Node))

    test.each([
      ['sending', 'ConnectedAgents.ChatSending'],
      ['sent', 'ConnectedAgents.ChatSent'],
      ['paced', 'ConnectedAgents.ChatPaced'],
      ['refused', 'ConnectedAgents.ChatNotSent'],
    ] as const)('%s: its own words, and no "Try again"', (delivery, words) => {
      const onRetry = jest.fn()
      const { tree } = view({ messages: [theirs, mine({ delivery })], onRetry })
      expect(lineOf(tree)).toEqual([words])
      expect(tree.queryByTestId(id('AgentChatRetry'))).toBeNull()
      expect(onRetry).not.toHaveBeenCalled()
    })

    test('"Sent" is drawn for the carrier\'s sent and for no other state', () => {
      for (const delivery of ['sending', 'paced', 'refused', 'notSent'] as const) {
        const { tree } = view({ messages: [mine({ delivery })], onRetry: jest.fn() })
        expect(lineOf(tree).join(' ')).not.toMatch(/ChatSent\b/)
        tree.unmount()
      }
      expect(DELIVERY_KEY).toEqual({
        sending: 'ConnectedAgents.ChatSending',
        sent: 'ConnectedAgents.ChatSent',
        paced: 'ConnectedAgents.ChatPaced',
        notSent: 'ConnectedAgents.ChatNotSent',
        refused: 'ConnectedAgents.ChatNotSent',
      })
    })

    test('notSent: "Not sent", then "Try again", which calls the retry once with that message', () => {
      const onRetry = jest.fn(async () => undefined)
      const { tree } = view({ messages: [theirs, mine({ delivery: 'notSent' })], onRetry })
      expect(lineOf(tree)).toEqual(['ConnectedAgents.ChatNotSent·ConnectedAgents.TryAgain'])
      const link = tree.getByTestId(id('AgentChatRetry'))
      expect(link.props.accessibilityRole).toBe('button')
      expect(link.props.accessibilityLabel).toBe('ConnectedAgents.TryAgain')
      fireEvent.press(link)
      expect(onRetry.mock.calls).toEqual([['m9']])
    })

    test('a second press while the retry is on its way sends nothing more; once it has settled, a press retries again', async () => {
      let settle: () => void = () => undefined
      const onRetry = jest.fn(() => new Promise<void>((resolve) => (settle = resolve)))
      const { tree } = view({ messages: [mine({ delivery: 'notSent' })], onRetry })
      const link = tree.getByTestId(id('AgentChatRetry'))
      fireEvent.press(link)
      fireEvent.press(link)
      expect(onRetry).toHaveBeenCalledTimes(1)
      await act(async () => settle())
      fireEvent.press(tree.getByTestId(id('AgentChatRetry')))
      expect(onRetry).toHaveBeenCalledTimes(2)
    })

    test('a retry that throws, at once or later, does not break the link', async () => {
      const onRetry = jest
        .fn<Promise<unknown> | void, [string]>()
        .mockImplementationOnce(() => {
          throw new Error('at once')
        })
        .mockRejectedValueOnce(new Error('later'))
        .mockResolvedValue(undefined)
      const { tree } = view({ messages: [mine({ delivery: 'notSent' })], onRetry })
      for (let press = 1; press <= 3; press++) {
        await act(async () => {
          fireEvent.press(tree.getByTestId(id('AgentChatRetry')))
        })
        expect(onRetry).toHaveBeenCalledTimes(press)
      }
    })

    test('a retry that answers without sending (stopped at 20, another version, no record) leaves the line and the link, usable again', async () => {
      for (const result of ['stopped', 'versionMismatch', 'noRecord']) {
        const onRetry = jest.fn(async () => ({ result }))
        const { tree } = view({ messages: [mine({ delivery: 'notSent' })], onRetry })
        await act(async () => {
          fireEvent.press(tree.getByTestId(id('AgentChatRetry')))
        })
        // Nothing was sent, so the message is still not sent: the same line, and the link is not dead.
        expect(lineOf(tree)).toEqual(['ConnectedAgents.ChatNotSent·ConnectedAgents.TryAgain'])
        await act(async () => {
          fireEvent.press(tree.getByTestId(id('AgentChatRetry')))
        })
        expect(onRetry).toHaveBeenCalledTimes(2)
        tree.unmount()
      }
    })

    test("a line Keyring sent itself is not the person's: it carries no line, and does not take it from the message before", () => {
      const keyring = mine({
        id: 'k1',
        text: 'A credential was removed.',
        at: '2026-11-27T10:41:00.000Z',
        byKeyring: true,
      })
      const onRetry = jest.fn()
      const { tree } = view({ messages: [mine({ delivery: 'notSent' }), keyring], onRetry })
      expect(lineOf(tree)).toEqual(['ConnectedAgents.ChatNotSent·ConnectedAgents.TryAgain'])
      fireEvent.press(tree.getByTestId(id('AgentChatRetry')))
      expect(onRetry.mock.calls).toEqual([['m9']])
      // CONTROL: the same last message as the person's own, with its state, takes the line.
      const { tree: own } = view({
        messages: [mine({ delivery: 'notSent' }), { ...keyring, byKeyring: false, delivery: 'sent' }],
        onRetry,
      })
      expect(lineOf(own)).toEqual(['ConnectedAgents.ChatSent'])
      // And a Keyring line alone, even given a state, draws none.
      expect(lineOf(view({ messages: [{ ...keyring, delivery: 'sent' }] }).tree)).toEqual([])
    })

    test('for a screen reader the bubble, its time and its line are one, in that order, and "Try again" is its own control', () => {
      const { tree } = view({ messages: [theirs, mine({ delivery: 'notSent' })], onRetry: jest.fn() })
      const [received, sent] = tree.getAllByTestId(id('AgentChatMessage'))
      expect(received.props.accessible).toBe(true)
      expect(received.props.accessibilityLabel).toBe('Here is a summary., 10:39')
      expect(sent.props.accessibilityLabel).toBe('One more thing., 10:40, ConnectedAgents.ChatNotSent')
      // The line's own words are not read a second time; the link is outside the group, with its own name.
      const line = tree.getByTestId(id('AgentChatDelivery'))
      const parts = (line as unknown as { children: unknown[] }).children.filter(
        (child) => typeof child !== 'string'
      ) as Array<{ props: { accessibilityElementsHidden?: boolean; importantForAccessibility?: string } }>
      const hidden = parts.filter(
        (part) => part.props.accessibilityElementsHidden === true && part.props.importantForAccessibility === 'no'
      )
      expect(hidden).toHaveLength(2)
      expect(sent).not.toContainElement(tree.getByTestId(id('AgentChatRetry')))
      expect(tree.getByTestId(id('AgentChatRetry')).props.accessibilityLabel).toBe('ConnectedAgents.TryAgain')
    })

    test('with no retry given, "Not sent" is drawn with no link', () => {
      const { tree } = view({ messages: [mine({ delivery: 'notSent' })] })
      expect(lineOf(tree)).toEqual(['ConnectedAgents.ChatNotSent'])
      expect(tree.queryByTestId(id('AgentChatRetry'))).toBeNull()
    })

    test('only the newest message the person sent carries it, also when the agent wrote after it', () => {
      const older = mine({ id: 'm1', text: 'Summarise my notes.', at: '2026-11-27T10:38:00.000Z', delivery: 'notSent' })
      const { tree } = view({
        messages: [older, mine({ delivery: 'sent' }), { ...theirs, id: 'm10', at: '2026-11-27T10:41:00.000Z' }],
        onRetry: jest.fn(),
      })
      expect(lineOf(tree)).toEqual(['ConnectedAgents.ChatSent'])
      // The older one, not sent, has no line and no link of its own.
      expect(tree.queryByTestId(id('AgentChatRetry'))).toBeNull()
    })

    test('CONTROL: no line when the newest sent message has no delivery recorded, when nothing was sent, or on a received one', () => {
      expect(lineOf(view({ messages: [mine({ delivery: 'sent', id: 'm1' }), mine()] }).tree)).toEqual([])
      expect(lineOf(view({ messages: [theirs] }).tree)).toEqual([])
      expect(
        lineOf(view({ messages: [{ ...theirs, delivery: 'sent' } as AgentChatViewProps['messages'][number]] }).tree)
      ).toEqual([])
      expect(lineOf(view({ messages: [] }).tree)).toEqual([])
    })

    test('the words, in English: never "Delivered" or "Read", and the strip never says the agent "isn\'t running"', () => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const en = require('../../../localization/en/en.json').ConnectedAgents as Record<string, string>
      expect([en.ChatSending, en.ChatSent, en.ChatPaced, en.ChatNotSent]).toEqual([
        'Sending…',
        'Sent',
        'Waiting to send',
        'Not sent',
      ])
      expect(en.ChatNotAnsweredYet).toBe('"{{name}}" hasn\'t answered yet. Messages wait for it.')
      expect(en.ChatNotAnsweredInAWhile).toBe('"{{name}}" hasn\'t answered in a while. Messages wait for it.')
      for (const lang of ['en', 'fr', 'pt-br']) {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const words = require(`../../../localization/${lang}/${lang}.json`).ConnectedAgents as Record<string, string>
        const chat = Object.entries(words).filter(([key]) => /^Chat(Sending|Sent|Paced|NotSent|NotAnswered)/.test(key))
        expect(chat).toHaveLength(6)
        for (const [, text] of chat) {
          expect(text).not.toMatch(
            /deliver|\bread\b|\blu\b|entregue|\blido\b|isn't running|ne fonctionne pas|não está em execução/i
          )
          expect(text.length).toBeGreaterThan(0)
        }
        for (const key of ['ChatNotAnsweredYet', 'ChatNotAnsweredInAWhile']) expect(words[key]).toContain('{{name}}')
      }
    })
  })

  test('versionMismatch: its line in place of the composer', () => {
    const { tree } = view({ state: 'versionMismatch' })
    expect(stateLines(tree)).toEqual(['ConnectedAgents.VersionMismatch'])
    expect(tree.queryByTestId(id('AgentChatInput'))).toBeNull()
    expect(tree.queryByTestId(id('AgentChatSend'))).toBeNull()
  })

  test('send calls onSend with the text, trimmed, and clears the field', () => {
    const { tree, onSend } = view()
    fireEvent.changeText(tree.getByTestId(id('AgentChatInput')), '  Thanks.  ')
    fireEvent.press(tree.getByTestId(id('AgentChatSend')))
    expect(onSend).toHaveBeenCalledWith('Thanks.')
    expect(tree.getByTestId(id('AgentChatInput')).props.value).toBe('')
  })

  // control: a disabled send (nothing typed) sends nothing
  test('control: with nothing typed, send is disabled and sends nothing', () => {
    const { tree, onSend } = view()
    expect(tree.getByTestId(id('AgentChatSend')).props.accessibilityState).toEqual({ disabled: true })
    fireEvent.press(tree.getByTestId(id('AgentChatSend')))
    fireEvent.changeText(tree.getByTestId(id('AgentChatInput')), '   ')
    fireEvent.press(tree.getByTestId(id('AgentChatSend')))
    expect(onSend).not.toHaveBeenCalled()
  })

  test('Back is the view’s own', () => {
    const onBack = jest.fn()
    const { tree } = view({ onBack })
    fireEvent.press(tree.getByTestId(id('AgentChatBack')))
    expect(onBack).toHaveBeenCalled()
  })
})

describe('AgentChatScreen', () => {
  const screen = () => {
    const navigation = { goBack: jest.fn() }
    const tree = render(
      <BasicAppContext>
        <AgentChatScreen navigation={navigation} route={{ params: { agentId: 'did:key:z6MkNotes', name: 'Notes' } }} />
      </BasicAppContext>
    )
    return { tree, navigation }
  }
  beforeEach(() => {
    mockService = {}
    mockChat = {
      messages: [
        {
          eventId: 'e1',
          role: 'sent',
          text: 'Hello',
          at: '2026-11-27T10:38:00.000Z',
          reactions: [],
          unsupportedAttachment: false,
        },
        { eventId: 'e2', role: 'received', at: '2026-11-27T10:39:00.000Z', reactions: [], unsupportedAttachment: true },
      ],
      send: jest.fn(async () => ({ result: 'sent' as const, eventId: 'e3' })),
      state: 'notConnected',
      unanswered: 1,
      stopped: false,
      react: jest.fn(),
      removeReaction: jest.fn(),
      retry: jest.fn(),
    }
  })

  test('draws the view over useAgentChat: its messages, its state, its send', async () => {
    const { tree } = screen()
    expect(mockUseAgentChat).toHaveBeenCalledWith('did:key:z6MkNotes')
    expect(tree.getByText('Hello')).toBeTruthy()
    // A photo the agent sent, not carried in P0: said as a person's chat says it.
    expect(tree.getByText('Chat.UnsupportedAttachment')).toBeTruthy()
    // Not connected, and the chat holds a message received from the agent: "in a while".
    expect(stateLines(tree)).toEqual(['ConnectedAgents.ChatNotAnsweredInAWhile ConnectedAgents.ChatWhereItAnswers'])
    fireEvent.changeText(tree.getByTestId(id('AgentChatInput')), 'Are you there?')
    await act(async () => fireEvent.press(tree.getByTestId(id('AgentChatSend'))))
    expect(mockChat.send).toHaveBeenCalledWith('Are you there?')
  })

  // The strip's sentence is chosen by the chat's received messages (the brief's rule), and shows only when the hook
  // says `notConnected`.
  test('not connected and nothing received from the agent: "hasn\'t answered yet"', () => {
    mockChat = { ...mockChat, messages: (mockChat.messages ?? []).filter((m) => m.role === 'sent') }
    expect(stateLines(screen().tree)).toEqual(['ConnectedAgents.ChatNotAnsweredYet ConnectedAgents.ChatWhereItAnswers'])
  })

  test('an agent that has never written, with a fresh heartbeat, is not "not connected": no strip shows', () => {
    mockChat = { ...mockChat, state: 'connected', messages: (mockChat.messages ?? []).filter((m) => m.role === 'sent') }
    expect(stateLines(screen().tree)).toEqual([])
  })

  test('an agent that answered long ago, with nothing asked since: "hasn\'t answered in a while" once it is not connected', () => {
    mockChat = { ...mockChat, messages: (mockChat.messages ?? []).filter((m) => m.role === 'received') }
    expect(stateLines(screen().tree)).toEqual([
      'ConnectedAgents.ChatNotAnsweredInAWhile ConnectedAgents.ChatWhereItAnswers',
    ])
    // CONTROL: the same chat while the hook says connected draws none.
    mockChat = { ...mockChat, state: 'connected' }
    expect(stateLines(screen().tree)).toEqual([])
  })

  test('while the chat has not been read (the hook gives no messages yet), no strip is drawn, though the hook says not connected', () => {
    mockChat = { ...mockChat, messages: undefined }
    const { tree } = screen()
    expect(stateLines(tree)).toEqual([])
    // CONTROL: read, and empty, it is "yet".
    mockChat = { ...mockChat, messages: [] }
    expect(stateLines(screen().tree)).toEqual(['ConnectedAgents.ChatNotAnsweredYet ConnectedAgents.ChatWhereItAnswers'])
  })

  test("a line Keyring sent itself reaches the view as Keyring's, so the person's unsent message before it keeps its link", async () => {
    const sent = (mockChat.messages ?? [])[0]
    mockChat = {
      ...mockChat,
      messages: [
        { ...sent, delivery: 'notSent' },
        { ...sent, eventId: 'k1', text: 'A credential was removed.', at: '2026-11-27T10:41:00.000Z', byKeyring: true },
      ],
      retry: jest.fn(async () => ({ result: 'sent' as const, eventId: 'e1' })),
    }
    const { tree } = screen()
    await act(async () => {
      fireEvent.press(tree.getByTestId(id('AgentChatRetry')))
    })
    expect((mockChat.retry as jest.Mock).mock.calls).toEqual([['e1']])
  })

  test('each sent message carries the hook\'s delivery, and "Try again" is the hook\'s retry, once, for that message', async () => {
    mockChat = {
      ...mockChat,
      messages: [{ ...(mockChat.messages ?? [])[0], delivery: 'notSent' }],
      retry: jest.fn(async () => ({ result: 'sent' as const, eventId: 'e1' })),
    }
    const { tree } = screen()
    expect(textOf(tree.getByTestId(id('AgentChatDelivery')) as unknown as Node)).toBe(
      'ConnectedAgents.ChatNotSent·ConnectedAgents.TryAgain'
    )
    await act(async () => {
      fireEvent.press(tree.getByTestId(id('AgentChatRetry')))
    })
    expect((mockChat.retry as jest.Mock).mock.calls).toEqual([['e1']])
    expect(mockChat.send).not.toHaveBeenCalled()
  })

  test.each(['sending', 'sent', 'paced', 'refused'] as const)(
    "the hook's %s reaches the line, with no retry offered",
    (delivery) => {
      mockChat = { ...mockChat, messages: [{ ...(mockChat.messages ?? [])[0], delivery }] }
      const { tree } = screen()
      expect(tree.getByTestId(id('AgentChatDelivery'))).toBeTruthy()
      expect(tree.queryByTestId(id('AgentChatRetry'))).toBeNull()
    }
  )

  test('with no chat service mounted, it goes back and draws nothing', () => {
    mockService = undefined
    const { tree, navigation } = screen()
    expect(tree.queryByTestId(id('AgentChat'))).toBeNull()
    expect(navigation.goBack).toHaveBeenCalled()
    expect(mockUseAgentChat).not.toHaveBeenCalled()
  })
})

describe('MessageStack registers the agent chat with the switch on only', () => {
  // The stack's screens, as it hands them to the navigator.
  const registered = () => {
    const tree = render(
      <BasicAppContext>
        <MessageStack />
      </BasicAppContext>
    )
    const routes: string[] = []
    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object') return
      const props = (node as { props?: Record<string, unknown> }).props
      if (props && typeof props.name === 'string') routes.push(props.name)
      for (const child of (node as { children?: unknown[] }).children ?? []) walk(child)
    }
    walk(tree.UNSAFE_root)
    tree.unmount()
    return routes
  }

  // control: with the switch off, no agent route
  test('control: off, no AgentChat route', () => {
    expect(registered()).not.toContain(Screens.AgentChat)
  })

  test('on, the AgentChat route is there', () => {
    setAgentConnectEnabled(true)
    expect(registered()).toContain(Screens.AgentChat)
  })
})

describe('Messages: the agent rows (frames 26 and 29)', () => {
  const connection = (connectionId: string, label: string) =>
    new DidCommConnectionRecord({
      id: connectionId,
      createdAt: new Date(Date.UTC(2026, 10, 20, 10)),
      state: DidCommDidExchangeState.Completed,
      role: DidCommDidExchangeRole.Requester,
      theirLabel: label,
      connectionTypes: [] as DidCommConnectionType[],
    })
  const records = [connection('conn-ada', 'Ada'), connection('conn-bob', 'Bob')]
  // Ada wrote at 10:00, Bob at 08:00 on the 27th; the agents' last messages fall around them.
  const said = [
    { connectionId: 'conn-ada', createdAt: new Date('2026-11-27T10:00:00.000Z') },
    { connectionId: 'conn-bob', createdAt: new Date('2026-11-27T08:00:00.000Z') },
  ]
  const AGENTS: AgentMessageRow[] = [
    {
      agentId: 'did:key:z6MkNotes',
      name: 'Notes helper',
      lastText: 'Saved to Education.',
      lastAt: '2026-11-27T09:00:00.000Z',
    },
    { agentId: 'did:key:z6MkPlan', name: 'Planner', lastText: 'Done.', lastAt: '2026-11-27T11:00:00.000Z' },
    { agentId: 'did:key:z6MkNew', name: 'New agent' },
  ]

  const navigation = { setOptions: jest.fn(), navigate: jest.fn(), getParent: () => ({ navigate: jest.fn() }) }
  const list = () =>
    render(
      <StoreContext.Provider value={[testDefaultState, () => undefined]}>
        <BasicAppContext>
          <Messages navigation={navigation as never} />
        </BasicAppContext>
      </StoreContext.Provider>
    )
  /** The list's rows in order, people and agents: each row's kind. */
  const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
  const ROWS = new RegExp(`^(${escaped(id('Contact'))}|${escaped(id('AgentContactCard'))})$`)
  const rowKinds = (tree: ReturnType<typeof render>) =>
    tree.queryAllByTestId(ROWS).map((row) => (row.props.testID === id('Contact') ? 'person' : 'agent'))

  beforeEach(() => {
    mockRoomRows = []
    mockAgentRows = AGENTS
    ;(useConnections as jest.Mock).mockReturnValue({ records, loading: false })
    ;(useBasicMessages as jest.Mock).mockImplementation(() => ({ records: said }))
  })

  // control: with the switch off, no agent row, whatever the hook would give
  test('control: off, no agent row, and the people as before', () => {
    const tree = list()
    expect(rowKinds(tree)).toEqual(['person', 'person'])
  })

  test('on, the agents are merged by time with the people; one with no message yet comes last', () => {
    setAgentConnectEnabled(true)
    const tree = list()
    // Planner (11:00), Ada (10:00), Notes helper (09:00), Bob (08:00), New agent (no message yet).
    expect(rowKinds(tree)).toEqual(['agent', 'person', 'agent', 'person', 'agent'])
    const cards = tree.getAllByTestId(id('AgentContactCard'))
    expect(cards[0]).toHaveTextContent(/Planner.*Done\./)
    expect(cards[1]).toHaveTextContent(/Notes helper.*Saved to Education\./)
    expect(cards[2]).toHaveTextContent(/New agent/)
  })

  test('an agent’s row opens its chat', () => {
    setAgentConnectEnabled(true)
    const tree = list()
    fireEvent.press(tree.getAllByTestId(id('AgentContactCard'))[0])
    expect(navigation.navigate).toHaveBeenCalledWith(Screens.AgentChat, {
      agentId: 'did:key:z6MkPlan',
      name: 'Planner',
    })
  })

  test('a person’s row renders as before, with agents beside it', () => {
    const off = list()
    const before = off.getAllByTestId(id('Contact')).map((row) => JSON.stringify(row.props.accessibilityLabel))
    off.unmount()
    setAgentConnectEnabled(true)
    const on = list()
    expect(on.getAllByTestId(id('Contact')).map((row) => JSON.stringify(row.props.accessibilityLabel))).toEqual(before)
  })

  test('the agents show under People, and not under a community chip (frame 29)', () => {
    mockRoomRows = [{ key: 'r1', roomId: 'r1', roomName: 'Campus notes', communityDid: 'did:web:campus' }]
    setAgentConnectEnabled(true)
    const tree = list()
    fireEvent.press(tree.getByTestId(id('MessagesChipPeople')))
    expect(tree.queryAllByTestId(id('AgentContactCard'))).toHaveLength(3)
    fireEvent.press(tree.getByTestId(id('MessagesChipCommunity')))
    expect(tree.queryAllByTestId(id('AgentContactCard'))).toEqual([])
    expect(tree.getByTestId('room:r1')).toBeTruthy()
  })
})
