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
import { act, fireEvent, render, within } from '@testing-library/react-native'
import React from 'react'
import { StyleSheet } from 'react-native'
import MaterialCommunityIcon from 'react-native-vector-icons/MaterialCommunityIcons'
import { GiftedChat, Send } from 'react-native-gifted-chat'
import type * as reactI18next from 'react-i18next'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testDefaultState } from '../../../../__tests__/contexts/store'
import { StoreContext } from '../../../contexts/store'
import MessageStack from '../../../navigators/MessageStack'
import AgentChatScreen, { openAgentDetails } from '../../../screens/agents/AgentChatScreen'
import Messages from '../../../screens/Messages'
import { Screens, Stacks, TabStacks } from '../../../types/navigators'
import { getActiveChatConnectionId, setActiveChatConnectionId } from '../../../utils/activeChatTracker'
import { testIdWithKey } from '../../../utils/testable'
import { setAgentConnectEnabled } from '../agentConnectFlag'
import type { AgentMessageRow } from '../chat/messageRows'
import type { UseAgentChat } from '../chat/useAgentChat'
import { ChatMessage } from '../../../components/chat/ChatMessage'
import { AgentChatHeaderTitle } from '../components/AgentChatHeaderTitle'
import { AgentTag } from '../components/AgentMark'
import IconButton, { ButtonLocation } from '../../../components/buttons/IconButton'
import { ThemeProvider } from '../../../contexts/theme'
import { bifoldTheme } from '../../../theme'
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
// Whether the person is looking at the chat (focused, app in the foreground): true unless a test says otherwise.
let mockAttended = true
jest.mock('../../../components/chat/useChatAttended', () => ({ useChatAttended: () => mockAttended }))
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
let mockUnread: { unreadByConnection: Record<string, number>; totalUnread: number } = {
  unreadByConnection: {},
  totalUnread: 0,
}
jest.mock('../../../hooks/useUnreadMessages', () => ({
  useUnreadMessages: () => mockUnread,
}))
let mockRoomRows: Record<string, unknown>[] = []
let mockRoomsFailed = false
jest.mock('../../rooms/useRoomRows', () => ({
  useRoomRows: () => ({ rows: mockRoomRows, reload: jest.fn(), failed: mockRoomsFailed }),
  useHiddenRoomCount: () => 0,
}))
// The offers and polls card, drawn as a marker so a test can say under which chip it shows.
jest.mock('../../../components/messages/WaitingForYou', () => {
  const { createElement } = jest.requireActual('react')
  const { View } = jest.requireActual('react-native')
  return { __esModule: true, default: () => createElement(View, { testID: 'WaitingForYou' }) }
})
jest.mock('../../rooms/components/RoomMessageRow', () => {
  const { createElement } = jest.requireActual('react')
  const { View } = jest.requireActual('react-native')
  return {
    __esModule: true,
    default: ({ row }: { row: { roomId: string } }) => createElement(View, { testID: `room:${row.roomId}` }),
  }
})

const formatTime = (iso: string) => iso.slice(11, 16)
const id = (key: string) => testIdWithKey(key)

/** gifted-chat draws its list and composer only after its first layout with a height (as Chat.test.tsx does). */
const laidOut = (tree: ReturnType<typeof render>) => {
  fireEvent(tree.getByTestId('GC_WRAPPER'), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } },
  })
  return tree
}

const view = (props: Partial<AgentChatViewProps> = {}) => {
  const onSend = jest.fn()
  const tree = render(
    <BasicAppContext>
      <AgentChatView
        name="Notes helper"
        messages={[
          { id: 'm1', mine: true, text: 'Summarise my notes.', at: '2026-11-27T10:38:00.000Z' },
          { id: 'm2', mine: false, text: 'Here is a summary.', at: '2026-11-27T10:39:00.000Z' },
        ]}
        state="connected"
        stopped={false}
        onSend={onSend}
        formatTime={formatTime}
        {...props}
      />
    </BasicAppContext>
  )
  laidOut(tree)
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
  test('the bubbles, mine and the agent’s, each with its time', () => {
    const { tree } = view()
    expect(tree.getAllByTestId(id('AgentChatBubble'))).toHaveLength(2)
    expect(tree.getByText('Summarise my notes.')).toBeTruthy()
    expect(tree.getByText('Here is a summary.')).toBeTruthy()
    // The bubble draws its time as a contact chat's does; the time this view is given is read with the message.
    const labels = tree.getAllByTestId(id('AgentChatMessage')).map((m) => String(m.props.accessibilityLabel))
    expect(labels).toEqual(expect.arrayContaining(['Summarise my notes., 10:38', 'Here is a summary., 10:39']))
    // Mine on the right, the agent's on the left: the contact chat's sides (gifted-chat's user, Role.me / Role.them).
    expect(
      tree
        .UNSAFE_getAllByType(ChatMessage)
        .map((m) => m.props.messageProps.currentMessage.user._id)
        .sort()
    ).toEqual(['me', 'them'])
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

  test("notConnected, nothing received, but a new pairing's grace (quietGrace): no strip yet; the composer stays", () => {
    const { tree } = view({ state: 'notConnected', heardFromAgent: false, quietGrace: true })
    expect(stateLines(tree)).toEqual([])
    expect(tree.queryByText(/ChatNotAnswered/)).toBeNull()
    expect(tree.getByTestId(id('AgentChatInput')).props.editable).toBe(true)
    // CONTROL: the grace over, the same chat draws "yet".
    const after = view({ state: 'notConnected', heardFromAgent: false, quietGrace: false }).tree
    expect(stateLines(after)).toEqual(['ConnectedAgents.ChatNotAnsweredYet ConnectedAgents.ChatWhereItAnswers'])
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
    expect(
      tree.getByText(
        'ConnectedAgents.ChatNotAnsweredInAWhile {"name":"Notes helper","interpolation":{"escapeValue":false}}'
      )
    ).toBeTruthy()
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
    fireEvent.press(tree.getByTestId('GC_SEND_TOUCHABLE'))
    expect(onSend).not.toHaveBeenCalled()
  })

  test('stopped and not connected: both lines, as frame 28 draws them', () => {
    const { tree } = view({ state: 'notConnected', heardFromAgent: false, stopped: true })
    expect(stateLines(tree)).toEqual([
      'ConnectedAgents.ChatNotAnsweredYet ConnectedAgents.ChatWhereItAnswers',
      'ConnectedAgents.ChatWaiting',
    ])
  })

  test('a changed key: its own strip, naming the agent as typed, in place of the "not answered" one', () => {
    const spy = withParams()
    try {
      const { tree } = view({ name: "Ada's helper", state: 'notConnected', heardFromAgent: true, keyChanged: true })
      // The strip's own text, not the strip: the strip also holds the alert icon's glyph.
      const strip = tree.getByTestId(id('AgentChatKeyChanged'))
      expect(
        within(strip).getByText(
          `ConnectedAgents.KeyChanged ${JSON.stringify({ name: "Ada's helper", interpolation: { escapeValue: false } })}`
        )
      ).toBeTruthy()
      expect(strip.props.accessibilityRole).toBe('alert')
      expect(stateLines(tree)).toEqual([])
      expect(tree.queryByText(/ChatNotAnswered/)).toBeNull()
    } finally {
      spy.mockRestore()
    }
  })

  test('CONTROL: no changed key, no such strip, and the "not answered" strip stays', () => {
    for (const keyChanged of [false, undefined]) {
      const { tree } = view({ state: 'notConnected', heardFromAgent: true, keyChanged })
      expect(tree.queryByTestId(id('AgentChatKeyChanged'))).toBeNull()
      expect(tree.queryByText(/ConnectedAgents\.KeyChanged/)).toBeNull()
      expect(stateLines(tree)).toEqual(['ConnectedAgents.ChatNotAnsweredInAWhile ConnectedAgents.ChatWhereItAnswers'])
      tree.unmount()
    }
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
      // gifted-chat lists newest first: each message is found by its words.
      const labelled = tree.getAllByTestId(id('AgentChatMessage'))
      const received = labelled.find((m) => String(m.props.accessibilityLabel).startsWith('Here is a summary.'))!
      const sent = labelled.find((m) => String(m.props.accessibilityLabel).startsWith('One more thing.'))!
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
    expect(tree.queryByTestId('GC_SEND_TOUCHABLE')).toBeNull()
  })

  test('send calls onSend with the text, trimmed, and clears the field', () => {
    const { tree, onSend } = view()
    fireEvent.changeText(tree.getByTestId(id('AgentChatInput')), '  Thanks.  ')
    fireEvent.press(tree.getByTestId('GC_SEND_TOUCHABLE'))
    expect(onSend).toHaveBeenCalledWith('Thanks.')
    expect(tree.getByTestId(id('AgentChatInput')).props.value).toBe('')
  })

  // Review of #1384: the bubble's text is styled as the contact chat's (ChatTheme.rightText / leftText). Core's test
  // theme is white on both sides, so Keyring's values are given here: white on the purple bubble, dark on the light.
  test("the bubbles' words take the contact chat's text colours: mine light, the agent's dark", () => {
    const keyringLike = {
      ...bifoldTheme,
      themeName: 'keyring-like-chat',
      ChatTheme: {
        ...bifoldTheme.ChatTheme,
        rightText: { ...bifoldTheme.ChatTheme.rightText, color: '#FFFFFF' },
        leftText: { ...bifoldTheme.ChatTheme.leftText, color: '#4A4A4A' },
      },
    }
    const tree = render(
      <BasicAppContext>
        <ThemeProvider themes={[keyringLike]} defaultThemeName="keyring-like-chat">
          <AgentChatView
            name="Notes helper"
            messages={[
              { id: 'm1', mine: true, text: 'Summarise my notes.', at: '2026-11-27T10:38:00.000Z' },
              { id: 'm2', mine: false, text: 'Here is a summary.', at: '2026-11-27T10:39:00.000Z' },
            ]}
            state="connected"
            stopped={false}
            onSend={jest.fn()}
            formatTime={formatTime}
          />
        </ThemeProvider>
      </BasicAppContext>
    )
    laidOut(tree)
    const colourOf = (words: string) =>
      StyleSheet.flatten(
        tree.getAllByTestId(id('AgentChatBubble')).find((b) => textOf(b as unknown as Node) === words)!.props.style
      ).color
    expect(colourOf('Summarise my notes.')).toBe('#FFFFFF')
    expect(colourOf('Here is a summary.')).toBe('#4A4A4A')
  })

  test('text typed before the session stopped: Send draws nothing to send, so a press never clears it', () => {
    const element = (stopped: boolean) => (
      <BasicAppContext>
        <AgentChatView
          name="Notes helper"
          messages={[]}
          state="connected"
          stopped={stopped}
          onSend={jest.fn()}
          formatTime={formatTime}
        />
      </BasicAppContext>
    )
    const tree = laidOut(render(element(false)))
    fireEvent.changeText(tree.getByTestId(id('AgentChatInput')), 'Hello?')
    // CONTROL: open, Send holds the text.
    expect(tree.UNSAFE_getByType(Send).props.text).toBe('Hello?')
    tree.rerender(element(true))
    expect(tree.UNSAFE_getByType(Send).props.text).toBe('')
  })

  // Stopped at 20, nothing reaches onSend, even if a send got past the disabled field (gifted-chat's own onSend).
  test('stopped: a send that reaches the chat sends nothing; CONTROL: not stopped, it is sent', () => {
    const stopped = view({ stopped: true })
    stopped.tree.UNSAFE_getByType(GiftedChat).props.onSend([{ text: 'Hello?' }])
    expect(stopped.onSend).not.toHaveBeenCalled()
    const open = view()
    open.tree.UNSAFE_getByType(GiftedChat).props.onSend([{ text: '  Hello?  ' }])
    expect(open.onSend).toHaveBeenCalledWith('Hello?')
  })

  // control: a disabled send (nothing typed) sends nothing
  test('control: with nothing typed, send sends nothing', () => {
    const { tree, onSend } = view()
    fireEvent.press(tree.getByTestId('GC_SEND_TOUCHABLE'))
    fireEvent.changeText(tree.getByTestId(id('AgentChatInput')), '   ')
    fireEvent.press(tree.getByTestId('GC_SEND_TOUCHABLE'))
    expect(onSend).not.toHaveBeenCalled()
  })
})

describe('AgentChatScreen', () => {
  const screen = () => {
    const navigation = { goBack: jest.fn(), navigate: jest.fn(), setOptions: jest.fn() }
    const tree = render(
      <BasicAppContext>
        <AgentChatScreen navigation={navigation} route={{ params: { agentId: 'did:key:z6MkNotes', name: 'Notes' } }} />
      </BasicAppContext>
    )
    if (tree.queryByTestId('GC_WRAPPER')) laidOut(tree)
    return { tree, navigation }
  }
  beforeEach(() => {
    mockService = { markSeen: jest.fn(async () => undefined) }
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
      // Paired long ago: the hook holds nothing back, so the strip is drawn as `state` says.
      quietGrace: false,
      settleSuggestion: jest.fn(async () => undefined),
      unanswered: 1,
      stopped: false,
      keyChanged: false,
      react: jest.fn(),
      removeReaction: jest.fn(),
      retry: jest.fn(),
    }
  })

  test("passes the hook's keyChanged to the view: the strip shows when it is true", () => {
    mockChat = { ...mockChat, keyChanged: true }
    expect(screen().tree.getByTestId(id('AgentChatKeyChanged'))).toBeTruthy()
  })

  test('CONTROL: keyChanged false, no strip', () => {
    mockChat = { ...mockChat, keyChanged: false }
    expect(screen().tree.queryByTestId(id('AgentChatKeyChanged'))).toBeNull()
  })

  // 283.5: the agent's replies counted in the Messages badge for ever, since nothing marked them seen.
  describe('marks the chat seen while it is looked at (the Messages badge)', () => {
    const markSeen = () => (mockService as { markSeen: jest.Mock }).markSeen

    afterEach(() => {
      mockAttended = true
    })

    test('looked at: the chat is marked seen, and again when a message arrives', async () => {
      const { tree, navigation } = screen()
      await act(async () => undefined)
      expect(markSeen()).toHaveBeenCalledWith('did:key:z6MkNotes')
      const before = markSeen().mock.calls.length
      mockChat = { ...mockChat, messages: [...(mockChat.messages ?? [])] }
      tree.rerender(
        <BasicAppContext>
          <AgentChatScreen
            navigation={navigation}
            route={{ params: { agentId: 'did:key:z6MkNotes', name: 'Notes' } }}
          />
        </BasicAppContext>
      )
      await act(async () => undefined)
      expect(markSeen().mock.calls.length).toBeGreaterThan(before)
    })

    test('CONTROL: mounted but not looked at (under another screen, or the app in the background), nothing is marked', async () => {
      mockAttended = false
      screen()
      await act(async () => undefined)
      expect(markSeen()).not.toHaveBeenCalled()
    })
  })

  // 283.7: the agent's replies raised a toast while its chat was open, since only the contact chat said which chat
  // was being looked at. The notifier's check reads the chat's connection id, `agent-chat:<record id>`.
  describe('says which chat is being looked at, so its replies raise no toast', () => {
    afterEach(() => {
      mockAttended = true
      setActiveChatConnectionId(undefined)
    })

    test('looked at: this agent chat is the active one, and no longer once it is closed', async () => {
      const { tree } = screen()
      await act(async () => undefined)
      expect(getActiveChatConnectionId()).toBe('agent-chat:did:key:z6MkNotes')
      tree.unmount()
      expect(getActiveChatConnectionId()).toBeUndefined()
    })

    test('closing clears only its own entry: a chat opened since keeps its own', async () => {
      const { tree } = screen()
      await act(async () => undefined)
      setActiveChatConnectionId('conn-ada')
      tree.unmount()
      expect(getActiveChatConnectionId()).toBe('conn-ada')
    })

    test('CONTROL: mounted but not looked at, it is not the active chat', async () => {
      mockAttended = false
      screen()
      await act(async () => undefined)
      expect(getActiveChatConnectionId()).toBeUndefined()
    })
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
    await act(async () => fireEvent.press(tree.getByTestId('GC_SEND_TOUCHABLE')))
    expect(mockChat.send).toHaveBeenCalledWith('Are you there?')
  })

  // The strip's sentence is chosen by the chat's received messages (the brief's rule), and shows only when the hook
  // says `notConnected`.
  test('not connected and nothing received from the agent: "hasn\'t answered yet"', () => {
    mockChat = { ...mockChat, messages: (mockChat.messages ?? []).filter((m) => m.role === 'sent') }
    expect(stateLines(screen().tree)).toEqual(['ConnectedAgents.ChatNotAnsweredYet ConnectedAgents.ChatWhereItAnswers'])
  })

  test("passes the hook's quietGrace to the view: a new pairing never heard from shows no strip yet", () => {
    mockChat = {
      ...mockChat,
      quietGrace: true,
      messages: (mockChat.messages ?? []).filter((m) => m.role === 'sent'),
    }
    expect(stateLines(screen().tree)).toEqual([])
    // CONTROL: the grace over (2 minutes, or a message waiting more than one), "yet" shows.
    mockChat = { ...mockChat, quietGrace: false }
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

  // 283.5: Messages had no root above it, so no agent was listed, and its AgentChat route had none either.
  test('Messages is registered inside withAgentChats, and the AgentChat route inside its own root', () => {
    setAgentConnectEnabled(true)
    const tree = render(
      <BasicAppContext>
        <MessageStack />
      </BasicAppContext>
    )
    const components = new Map<string, string | undefined>()
    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object') return
      const props = (node as { props?: Record<string, unknown> }).props
      if (props && typeof props.name === 'string') {
        components.set(props.name, (props.component as { displayName?: string } | undefined)?.displayName)
      }
      for (const child of (node as { children?: unknown[] }).children ?? []) walk(child)
    }
    walk(tree.UNSAFE_root)
    tree.unmount()
    expect(components.get(Screens.Messages)).toMatch(/^WithAgentChats\(/)
    expect(components.get(Screens.AgentChat)).toMatch(/^InConnectedAgentsRoot\(/)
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
    {
      agentId: 'did:key:z6MkPlan',
      name: 'Planner',
      connectionId: 'agent-chat:did:key:z6MkPlan',
      lastText: 'Done.',
      lastAt: '2026-11-27T11:00:00.000Z',
    },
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
    mockRoomsFailed = false
    mockAgentRows = AGENTS
    mockUnread = { unreadByConnection: {}, totalUnread: 0 }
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

  // 283.14 (Alberto's phone): an agent's new message gave its row no time and no unread look, while the tab badge
  // counted it. The row now reads its count where the badge does, by the chat's connection, and says its time.
  // control: Messages passing no `unread` (or reading another key) fails the first; passing no `time` fails the parts.
  test('an agent row with an unread message shows the count and its time; read, it shows neither count nor bold', () => {
    setAgentConnectEnabled(true)
    mockUnread = { unreadByConnection: { 'agent-chat:did:key:z6MkPlan': 1 }, totalUnread: 1 }
    const tree = list()
    const parts = () =>
      tree.getAllByTestId(id('AgentContactCard')).map((c) => String(c.props.accessibilityLabel).split(', '))
    // Planner: name, mark, line, time, "unread"; Notes helper: no count; New agent: no message, so no time either.
    expect(parts().map((p) => p.length)).toEqual([5, 4, 3])
    expect(parts()[0][4]).toBe('MessagesList.Unread')
    expect(tree.getAllByTestId(id('AgentContactCard'))[0]).toHaveTextContent(/1$/)
    // Opened and seen (AgentChatScreen marks it): the badge's count goes, and the row's with it.
    mockUnread = { unreadByConnection: {}, totalUnread: 0 }
    tree.rerender(
      <StoreContext.Provider value={[testDefaultState, () => undefined]}>
        <BasicAppContext>
          <Messages navigation={navigation as never} />
        </BasicAppContext>
      </StoreContext.Provider>
    )
    expect(parts().map((p) => p.length)).toEqual([4, 4, 3])
    expect(tree.getAllByTestId(id('AgentContactCard'))[0]).not.toHaveTextContent(/1$/)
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

  // 283.7 (Alberto: "people and all but not agents"): an Agents chip, and People is the people.
  describe('the Agents chip', () => {
    const chipIds = (tree: ReturnType<typeof render>) =>
      tree
        .queryAllByTestId(/MessagesChip(All|People|Agents|Community)$/)
        .map((c) => String(c.props.testID).split('MessagesChip')[1])

    test('All, People, Agents, then the communities; Agents lists only the agents, People only the people', () => {
      mockRoomRows = [{ key: 'r1', roomId: 'r1', roomName: 'Campus notes', communityDid: 'did:web:campus' }]
      setAgentConnectEnabled(true)
      const tree = list()
      expect(chipIds(tree)).toEqual(['All', 'People', 'Agents', 'Community'])
      fireEvent.press(tree.getByTestId(id('MessagesChipAgents')))
      expect(rowKinds(tree)).toEqual(['agent', 'agent', 'agent'])
      expect(tree.queryByTestId('room:r1')).toBeNull()
      fireEvent.press(tree.getByTestId(id('MessagesChipPeople')))
      expect(rowKinds(tree)).toEqual(['person', 'person'])
      fireEvent.press(tree.getByTestId(id('MessagesChipCommunity')))
      expect(tree.queryAllByTestId(id('AgentContactCard'))).toEqual([])
      expect(tree.getByTestId('room:r1')).toBeTruthy()
      // All keeps both.
      fireEvent.press(tree.getByTestId(id('MessagesChipAll')))
      expect(rowKinds(tree)).toEqual(['agent', 'person', 'agent', 'person', 'agent'])
    })

    test('agents and no community: the chip bar shows anyway, with All, People and Agents', () => {
      setAgentConnectEnabled(true)
      const tree = list()
      expect(tree.getByTestId(id('MessagesChips'))).toBeTruthy()
      expect(chipIds(tree)).toEqual(['All', 'People', 'Agents'])
    })

    test('CONTROL: no agent row: no Agents chip, and with no community no chip bar at all, as before', () => {
      mockAgentRows = []
      setAgentConnectEnabled(true)
      const none = list()
      expect(none.queryByTestId(id('MessagesChips'))).toBeNull()
      none.unmount()
      mockRoomRows = [{ key: 'r1', roomId: 'r1', roomName: 'Campus notes', communityDid: 'did:web:campus' }]
      const withRoom = list()
      expect(chipIds(withRoom)).toEqual(['All', 'People', 'Community'])
    })

    // Review of #1449 (coordinator): Agents lists no room, so neither the offers and polls card nor the rooms line.
    test('under Agents, no offers and polls card and no rooms-failed line', () => {
      mockRoomRows = [{ key: 'r1', roomId: 'r1', roomName: 'Campus notes', communityDid: 'did:web:campus' }]
      mockRoomsFailed = true
      setAgentConnectEnabled(true)
      const tree = list()
      // CONTROL: under All both are drawn.
      expect(tree.getByTestId('WaitingForYou')).toBeTruthy()
      expect(tree.getByTestId(id('MessagesRoomsFailed'))).toBeTruthy()
      fireEvent.press(tree.getByTestId(id('MessagesChipAgents')))
      expect(tree.queryByTestId('WaitingForYou')).toBeNull()
      expect(tree.queryByTestId(id('MessagesRoomsFailed'))).toBeNull()
      // CONTROL: a community's chip draws both again.
      fireEvent.press(tree.getByTestId(id('MessagesChipCommunity')))
      expect(tree.getByTestId('WaitingForYou')).toBeTruthy()
      expect(tree.getByTestId(id('MessagesRoomsFailed'))).toBeTruthy()
    })

    test('the last agent going while Agents is picked falls back to All', () => {
      mockRoomRows = [{ key: 'r1', roomId: 'r1', roomName: 'Campus notes', communityDid: 'did:web:campus' }]
      setAgentConnectEnabled(true)
      const tree = list()
      fireEvent.press(tree.getByTestId(id('MessagesChipAgents')))
      expect(rowKinds(tree)).toEqual(['agent', 'agent', 'agent'])
      mockAgentRows = []
      tree.rerender(
        <StoreContext.Provider value={[testDefaultState, () => undefined]}>
          <BasicAppContext>
            <Messages navigation={navigation as never} />
          </BasicAppContext>
        </StoreContext.Provider>
      )
      expect(chipIds(tree)).toEqual(['All', 'People', 'Community'])
      expect(tree.getByTestId(id('MessagesChipAll')).props.accessibilityState).toMatchObject({ selected: true })
      expect(rowKinds(tree)).toEqual(['person', 'person'])
      expect(tree.getByTestId('room:r1')).toBeTruthy()
    })

    test('CONTROL: agent connect off: no Agents chip, whatever the rows', () => {
      mockRoomRows = [{ key: 'r1', roomId: 'r1', roomName: 'Campus notes', communityDid: 'did:web:campus' }]
      const tree = list()
      expect(chipIds(tree)).toEqual(['All', 'People', 'Community'])
    })
  })
})

// F3 (run 1 on 283; canvas frame 10b): the stack's header, as a contact chat's, with the agent's own title.
describe('the agent chat header (F3)', () => {
  const title = (props: Partial<React.ComponentProps<typeof AgentChatHeaderTitle>> = {}) =>
    render(
      <BasicAppContext>
        <AgentChatHeaderTitle name="Notes helper" ownerName="Ada" onOpenDetails={jest.fn()} {...props} />
      </BasicAppContext>
    )

  test('the name, "AI agent", and who it belongs to; a tap opens the details', () => {
    const onOpenDetails = jest.fn()
    const tree = title({ onOpenDetails })
    const header = tree.getByTestId(id('AgentChatHeader'))
    expect(header).toHaveTextContent(/Notes helper/)
    expect(header).toHaveTextContent(/Rooms\.AgentBadge/)
    expect(header).toHaveTextContent(/ConnectedAgents\.BelongsTo/)
    fireEvent.press(header)
    expect(onOpenDetails).toHaveBeenCalledTimes(1)
  })

  // Review of #1384 (eb): the tag's purple cannot be read on the purple header, so it sits in a white pill.
  test('the "AI agent" tag sits in a white pill on the dark header', () => {
    const tag = title().UNSAFE_getByType(AgentTag)
    expect(StyleSheet.flatten(tag.parent?.props.style)).toMatchObject({ backgroundColor: '#FFFFFF' })
  })

  test('with no owner name, "Belongs to" is left out rather than drawn with no name', () => {
    const tree = title({ ownerName: undefined })
    expect(tree.queryByText('ConnectedAgents.BelongsTo')).toBeNull()
    // CONTROL: the name and the tag are still there
    expect(tree.getByTestId(id('AgentChatHeader'))).toHaveTextContent(/Notes helper/)
  })

  test('the screen puts it in the stack header, with Details on the right, both opening the details', () => {
    setAgentConnectEnabled(true)
    mockService = { markSeen: jest.fn(async () => undefined) }
    mockChat = {
      messages: [],
      reports: [],
      state: 'connected',
      stopped: false,
      send: jest.fn(),
      retry: jest.fn(),
    } as never
    const navigation = {
      goBack: jest.fn(),
      navigate: jest.fn(),
      setOptions: jest.fn(),
      getState: () => ({
        routeNames: [Screens.AgentChat, Screens.AgentDetails],
        routes: [{ name: Screens.AgentChat }],
        index: 0,
      }),
    }
    render(
      <BasicAppContext>
        <AgentChatScreen navigation={navigation} route={{ params: { agentId: 'did:key:z6MkNotes', name: 'Notes' } }} />
      </BasicAppContext>
    )
    const options = navigation.setOptions.mock.calls.at(-1)[0]
    expect(options.headerShown).toBe(true)
    const header = render(<BasicAppContext>{options.headerTitle({})}</BasicAppContext>)
    fireEvent.press(header.getByTestId(id('AgentChatHeader')))
    expect(navigation.navigate).toHaveBeenCalledWith(Screens.AgentDetails, {
      agentId: 'did:key:z6MkNotes',
      name: 'Notes',
    })
    const right = render(<BasicAppContext>{options.headerRight()}</BasicAppContext>)
    fireEvent.press(right.getByTestId(id('AgentChatDetails')))
    expect(navigation.navigate).toHaveBeenCalledTimes(2)
    // The contact chat's header button, in the header's own icon colour (review of #1384, eb).
    expect(right.UNSAFE_getByType(IconButton).props.buttonLocation).toBe(ButtonLocation.Right)
    expect(right.UNSAFE_getByType(MaterialCommunityIcon).props.color).toBe(bifoldTheme.ColorPalette.brand.headerIcon)
  })

  describe('openAgentDetails', () => {
    const AGENT = 'did:key:z6MkNotes'
    const nav = (state: object | undefined) => ({
      goBack: jest.fn(),
      navigate: jest.fn(),
      setOptions: jest.fn(),
      getState: () => state as never,
    })

    test("in My Agent, the stack's own details", () => {
      const n = nav({
        routeNames: [Screens.AgentDetails, Screens.AgentChat],
        routes: [{ name: Screens.AgentChat }],
        index: 0,
      })
      openAgentDetails(n, AGENT, 'Notes')
      expect(n.navigate).toHaveBeenCalledWith(Screens.AgentDetails, { agentId: AGENT, name: 'Notes' })
    })

    test("from Messages, My Agent's details over its own screens, as the Contacts rows open them", () => {
      const n = nav({ routeNames: [Screens.Chat, Screens.AgentChat], routes: [{ name: Screens.AgentChat }], index: 0 })
      openAgentDetails(n, AGENT, 'Notes')
      expect(n.navigate).toHaveBeenCalledWith(Stacks.TabStack, {
        screen: TabStacks.MyAgentStack,
        params: { screen: Screens.AgentDetails, params: { agentId: AGENT, name: 'Notes' }, initial: false },
      })
    })

    test("when the chat was opened from this agent's details, back to them, never a second copy", () => {
      const n = nav({
        routeNames: [Screens.AgentDetails, Screens.AgentChat],
        routes: [{ name: Screens.AgentDetails, params: { agentId: AGENT } }, { name: Screens.AgentChat }],
        index: 1,
      })
      openAgentDetails(n, AGENT, 'Notes')
      expect(n.goBack).toHaveBeenCalled()
      expect(n.navigate).not.toHaveBeenCalled()
    })

    test("CONTROL: another agent's details below are not this agent's: its own are opened", () => {
      const n = nav({
        routeNames: [Screens.AgentDetails, Screens.AgentChat],
        routes: [{ name: Screens.AgentDetails, params: { agentId: 'did:key:z6MkOther' } }, { name: Screens.AgentChat }],
        index: 1,
      })
      openAgentDetails(n, AGENT, 'Notes')
      expect(n.goBack).not.toHaveBeenCalled()
      expect(n.navigate).toHaveBeenCalledWith(Screens.AgentDetails, { agentId: AGENT, name: 'Notes' })
    })
  })
})
