/**
 * The agent's suggested note drawn in its chat (plugin #110): a card among the messages, after the agent's reply of the
 * same turn (`chatItems`), with the agent's words, who will be able to read them, and "Add" / "Don't add" in the
 * bridge's words; nothing written before "Add"; the answer said on the card; no "Add" where the VTA does not serve the
 * profile. And the route: "Add" is "Add a note"'s own save, read only with the HCP lane `hcp`, and an `ok` answer is
 * recorded on the suggestion.
 */
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import AgentChatScreen from '../../../screens/agents/AgentChatScreen'
import { testIdWithKey } from '../../../utils/testable'
import type { UseAgentChat } from '../chat/useAgentChat'
import type { HcpAddMemoryResult } from '../hcp/newMemory'
import type { HcpLane } from '../hcp/useHcpLane'
import AgentChatView, {
  type AgentChatViewMessage,
  type AgentChatViewProps,
  type AgentChatViewSuggestion,
  type ChatItem,
  chatItems,
} from '../screens/AgentChatView'

let mockChat: UseAgentChat
jest.mock('../chat/useAgentChat', () => ({
  ...jest.requireActual('../chat/useAgentChat'),
  useAgentChatService: () => ({ markSeen: jest.fn(async () => undefined) }),
  useAgentChat: () => mockChat,
}))

let mockLane: HcpLane = 'hcp'
jest.mock('../hcp/useHcpLane', () => ({
  ...jest.requireActual('../hcp/useHcpLane'),
  useHcpLane: () => mockLane,
}))

const mockNewMemory = jest.fn<Promise<HcpAddMemoryResult>, [unknown]>()
jest.mock('../hcp/hooks', () => ({
  ...jest.requireActual('../hcp/hooks'),
  useHcpActions: () => {
    // As the real hook: outside the HCP ports (any lane but `hcp` here) it throws.
    if (mockLane !== 'hcp') throw new Error('useHcpPorts must be used inside an HcpPortsProvider (HCP is off)')
    return { newMemory: mockNewMemory, revoke: jest.fn(), remove: jest.fn() }
  },
}))

const id = (key: string) => testIdWithKey(key)
const none = () => undefined
const formatTime = (iso: string) => iso.slice(11, 16)

const MESSAGES: AgentChatViewMessage[] = [
  { id: 'm1', mine: true, text: 'What do you know about me?', at: '2026-12-05T10:38:00.000Z' },
  { id: 'm2', mine: false, text: 'A little.', at: '2026-12-05T10:39:00.000Z' },
  { id: 'm3', mine: true, text: 'Thanks.', at: '2026-12-05T10:41:00.000Z' },
]
const SUGGESTION: AgentChatViewSuggestion = {
  id: 'urn:uuid:00000000-0000-4000-8000-000000000501',
  text: 'Prefers short answers.',
  at: '2026-12-05T10:40:00.000Z',
}
const OK: HcpAddMemoryResult = { ok: true } as HcpAddMemoryResult
const REFUSED = { ok: false, code: 'refused' } as unknown as HcpAddMemoryResult

/** gifted-chat draws its list only after its first layout with a height (as Chat.test.tsx does). */
const laidOut = (tree: ReturnType<typeof render>) => {
  const gifted = tree.queryByTestId('GC_WRAPPER')
  if (gifted) fireEvent(gifted, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 800 } } })
  return tree
}

const view = (props: Partial<AgentChatViewProps> = {}) =>
  laidOut(
    render(
      <BasicAppContext>
        <AgentChatView
          name="Notes helper"
          messages={MESSAGES}
          state="connected"
          stopped={false}
          onSend={none}
          formatTime={formatTime}
          {...props}
        />
      </BasicAppContext>
    )
  )

type Node = { children?: Array<Node | string> | null }
const texts = (node: Node | Node[] | string | null): string[] => {
  if (node === null) return []
  if (typeof node === 'string') return [node]
  if (Array.isArray(node)) return node.flatMap(texts)
  return (node.children ?? []).flatMap(texts)
}

beforeEach(() => {
  mockLane = 'hcp'
  mockNewMemory.mockReset()
})

describe('the suggestion card in AgentChatView', () => {
  it("draws it between the messages it came between, in the bridge's words, never as a bubble", () => {
    const tree = view({
      suggestions: [SUGGESTION],
      suggestionProfile: 'offered',
      onAddSuggestion: jest.fn(),
      onDismissSuggestion: jest.fn(),
    })
    expect(tree.getAllByTestId(id('AgentChatSuggestion'))).toHaveLength(1)
    expect(tree.getAllByTestId(id('AgentChatBubble'))).toHaveLength(MESSAGES.length)
    const order = [...texts(tree.toJSON() as Node)].reverse()
    const at = (s: string) => order.indexOf(s)
    expect(at('Prefers short answers.')).toBeGreaterThan(at('A little.'))
    expect(at('Prefers short answers.')).toBeLessThan(at('Thanks.'))
    for (const key of [
      'ConnectedAgents.AddToProfileTitle',
      'ConnectedAgents.AddToProfileWhoReads',
      'ConnectedAgents.AddToProfileButton',
      'ConnectedAgents.AddToProfileDontAdd',
    ])
      expect(tree.getByText(key)).toBeTruthy()
  })

  it('writes nothing before "Add"; "Add" calls the save once, with the card\'s id and words', async () => {
    let answer: (r: HcpAddMemoryResult) => void = () => undefined
    const onAdd = jest.fn(() => new Promise<HcpAddMemoryResult>((resolve) => (answer = resolve)))
    const tree = view({ suggestions: [SUGGESTION], suggestionProfile: 'offered', onAddSuggestion: onAdd })
    expect(onAdd).not.toHaveBeenCalled()
    fireEvent.press(tree.getByTestId(id('AgentChatSuggestionAdd')))
    fireEvent.press(tree.getByTestId(id('AgentChatSuggestionAdd')))
    expect(onAdd).toHaveBeenCalledTimes(1)
    expect(onAdd).toHaveBeenCalledWith(SUGGESTION.id, SUGGESTION.text)
    await act(async () => answer(OK))
    expect(tree.getByTestId(id('AgentChatSuggestionOutcome'))).toHaveTextContent('ConnectedAgents.AddToProfileDone')
    expect(tree.queryByTestId(id('AgentChatSuggestionAdd'))).toBeNull()
  })

  it.each([
    ['not added', async () => REFUSED, 'ConnectedAgents.AddToProfileFailed'],
    [
      'not known (no answer)',
      async () =>
        ({ ok: false, unreachable: true, message: { key: 'MemoryNoAnswer' } }) as unknown as HcpAddMemoryResult,
      'ConnectedAgents.AddToProfileNoAnswer',
    ],
    [
      'not known (the save threw)',
      async () => {
        throw new Error('boom')
      },
      'ConnectedAgents.AddToProfileNoAnswer',
    ],
  ])('says %s on the card, and keeps "Add"', async (_name, onAdd, words) => {
    const tree = view({ suggestions: [SUGGESTION], suggestionProfile: 'offered', onAddSuggestion: onAdd })
    await act(async () => fireEvent.press(tree.getByTestId(id('AgentChatSuggestionAdd'))))
    expect(tree.getByTestId(id('AgentChatSuggestionOutcome'))).toHaveTextContent(words)
    expect(tree.getByTestId(id('AgentChatSuggestionAdd'))).toBeTruthy()
  })

  it('one already added says so in place of its buttons', () => {
    const tree = view({
      suggestions: [{ ...SUGGESTION, settled: 'added' }],
      suggestionProfile: 'offered',
      onAddSuggestion: jest.fn(),
    })
    expect(tree.getByTestId(id('AgentChatSuggestionOutcome'))).toHaveTextContent('ConnectedAgents.AddToProfileDone')
    expect(tree.queryByTestId(id('AgentChatSuggestionAdd'))).toBeNull()
    expect(tree.queryByTestId(id('AgentChatSuggestionDontAdd'))).toBeNull()
  })

  it('"Don\'t add" sends nothing and calls the dismiss; one dismissed is not drawn', () => {
    const onAdd = jest.fn()
    const onDismiss = jest.fn()
    const tree = view({
      suggestions: [SUGGESTION],
      suggestionProfile: 'offered',
      onAddSuggestion: onAdd,
      onDismissSuggestion: onDismiss,
    })
    fireEvent.press(tree.getByTestId(id('AgentChatSuggestionDontAdd')))
    expect(onDismiss).toHaveBeenCalledWith(SUGGESTION.id)
    expect(onAdd).not.toHaveBeenCalled()
    const after = view({ suggestions: [{ ...SUGGESTION, settled: 'dismissed' }], suggestionProfile: 'offered' })
    expect(after.queryByTestId(id('AgentChatSuggestion'))).toBeNull()
  })

  it('where the VTA does not serve the profile: says so, with no "Add"; CONTROL: offered has "Add"', () => {
    const notServed = view({ suggestions: [SUGGESTION], suggestionProfile: 'notServed', onAddSuggestion: jest.fn() })
    expect(notServed.getByTestId(id('AgentChatSuggestionNoProfile'))).toHaveTextContent(
      'ConnectedAgents.SuggestNoteNoProfile'
    )
    expect(notServed.queryByTestId(id('AgentChatSuggestionAdd'))).toBeNull()
    const offered = view({ suggestions: [SUGGESTION], suggestionProfile: 'offered', onAddSuggestion: jest.fn() })
    expect(offered.getByTestId(id('AgentChatSuggestionAdd'))).toBeTruthy()
    expect(offered.queryByTestId(id('AgentChatSuggestionNoProfile'))).toBeNull()
  })

  it('while not known yet: the words, with neither "Add" nor the not-available line', () => {
    const tree = view({ suggestions: [SUGGESTION], suggestionProfile: 'checking', onAddSuggestion: jest.fn() })
    expect(tree.getByText(SUGGESTION.text)).toBeTruthy()
    expect(tree.queryByTestId(id('AgentChatSuggestionAdd'))).toBeNull()
    expect(tree.queryByTestId(id('AgentChatSuggestionNoProfile'))).toBeNull()
  })

  it('a tap on the words asks to change them, only where "Add" is offered', () => {
    const onEdit = jest.fn()
    const tree = view({
      suggestions: [SUGGESTION],
      suggestionProfile: 'offered',
      onAddSuggestion: jest.fn(),
      onEditSuggestion: onEdit,
    })
    fireEvent.press(tree.getByTestId(id('AgentChatSuggestionEdit')))
    expect(onEdit).toHaveBeenCalledWith(SUGGESTION.id)
    const notServed = view({ suggestions: [SUGGESTION], suggestionProfile: 'notServed', onEditSuggestion: onEdit })
    expect(notServed.queryByTestId(id('AgentChatSuggestionEdit'))).toBeNull()
  })
})

describe('chatItems: a suggestion goes after the reply it came with', () => {
  const ask: AgentChatViewMessage = { id: 'ask', mine: true, text: 'Hi', at: '2026-12-05T10:00:00.000Z' }
  const reply = (at: string): AgentChatViewMessage => ({ id: 'reply', mine: false, text: 'Hello', at })
  const suggestion = (id: string, at: string): AgentChatViewSuggestion => ({ id, text: id, at })
  const ids = (items: ChatItem[]) =>
    items.map((item) =>
      item.kind === 'message'
        ? item.message.id
        : item.kind === 'report'
          ? 'report'
          : item.kind === 'readRequest'
            ? item.request.id
            : item.suggestion.id
    )

  it('a suggestion, then the reply 5 s later: the reply first, then the card', () => {
    const items = chatItems(
      [ask, reply('2026-12-05T10:00:15.000Z')],
      [],
      [suggestion('s1', '2026-12-05T10:00:10.000Z')]
    )
    expect(ids(items)).toEqual(['ask', 'reply', 's1'])
  })

  it('CONTROL: a suggestion with no reply stays in time order', () => {
    const later: AgentChatViewMessage = { id: 'later', mine: true, text: 'Thanks', at: '2026-12-05T10:00:20.000Z' }
    const items = chatItems([ask, later], [], [suggestion('s1', '2026-12-05T10:00:10.000Z')])
    expect(ids(items)).toEqual(['ask', 's1', 'later'])
    expect(ids(chatItems([ask], [], [suggestion('s1', '2026-12-05T10:00:10.000Z')]))).toEqual(['ask', 's1'])
  })

  it('CONTROL: a reply after the window does not move the card', () => {
    const items = chatItems(
      [ask, reply('2026-12-05T10:01:11.000Z')],
      [],
      [suggestion('s1', '2026-12-05T10:00:10.000Z')]
    )
    expect(ids(items)).toEqual(['ask', 's1', 'reply'])
  })

  it('two suggestions in one turn: both after the reply, in their order', () => {
    const items = chatItems(
      [ask, reply('2026-12-05T10:00:15.000Z')],
      [],
      [suggestion('s1', '2026-12-05T10:00:08.000Z'), suggestion('s2', '2026-12-05T10:00:09.000Z')]
    )
    expect(ids(items)).toEqual(['ask', 'reply', 's1', 's2'])
  })

  it('the view draws the card under the reply it came with', () => {
    const tree = view({
      messages: [...MESSAGES.slice(0, 2), { id: 'm2b', mine: false, text: 'Noted.', at: '2026-12-05T10:40:05.000Z' }],
      suggestions: [SUGGESTION],
      suggestionProfile: 'offered',
      onAddSuggestion: jest.fn(),
    })
    const order = [...texts(tree.toJSON() as Node)].reverse()
    expect(order.indexOf('Prefers short answers.')).toBeGreaterThan(order.indexOf('Noted.'))
  })
})

describe('the route', () => {
  const chatWith = (suggestions: AgentChatViewSuggestion[]): UseAgentChat => ({
    messages: [],
    suggestions,
    settleSuggestion: jest.fn(async () => undefined),
    state: 'connected',
    unanswered: 0,
    stopped: false,
    keyChanged: false,
    send: jest.fn(),
    react: jest.fn(),
    removeReaction: jest.fn(),
    retry: jest.fn(),
  })
  const screen = () =>
    laidOut(
      render(
        <BasicAppContext>
          <AgentChatScreen
            navigation={{ goBack: jest.fn(), navigate: jest.fn(), setOptions: jest.fn() }}
            route={{ params: { agentId: 'agent-1', name: 'Notes helper' } }}
          />
        </BasicAppContext>
      )
    )

  it('"Add" with the lane hcp is "Add a note"\'s save with the words; ok records it as added', async () => {
    mockChat = chatWith([SUGGESTION])
    mockNewMemory.mockResolvedValue(OK)
    const tree = screen()
    expect(mockNewMemory).not.toHaveBeenCalled()
    await waitFor(() => expect(tree.getByTestId(id('AgentChatSuggestionAdd'))).toBeTruthy())
    await act(async () => fireEvent.press(tree.getByTestId(id('AgentChatSuggestionAdd'))))
    expect(mockNewMemory).toHaveBeenCalledTimes(1)
    expect(mockNewMemory.mock.calls[0][0]).toMatchObject({ text: SUGGESTION.text, language: 'en' })
    expect(mockChat.settleSuggestion).toHaveBeenCalledWith(SUGGESTION.id, 'added')
  })

  it('CONTROL: an answer that is not ok records nothing', async () => {
    mockChat = chatWith([SUGGESTION])
    mockNewMemory.mockResolvedValue(REFUSED)
    const tree = screen()
    await waitFor(() => expect(tree.getByTestId(id('AgentChatSuggestionAdd'))).toBeTruthy())
    await act(async () => fireEvent.press(tree.getByTestId(id('AgentChatSuggestionAdd'))))
    expect(mockNewMemory).toHaveBeenCalledTimes(1)
    expect(mockChat.settleSuggestion).not.toHaveBeenCalled()
  })

  it('with the lane base: the not-available line, no "Add", and the save is never read', () => {
    mockLane = 'base'
    mockChat = chatWith([SUGGESTION])
    const tree = screen()
    expect(tree.getByTestId(id('AgentChatSuggestionNoProfile'))).toBeTruthy()
    expect(tree.queryByTestId(id('AgentChatSuggestionAdd'))).toBeNull()
    expect(mockNewMemory).not.toHaveBeenCalled()
  })

  it('"Don\'t add" records it as not added, and sends nothing', () => {
    mockChat = chatWith([SUGGESTION])
    const tree = screen()
    fireEvent.press(tree.getByTestId(id('AgentChatSuggestionDontAdd')))
    expect(mockChat.settleSuggestion).toHaveBeenCalledWith(SUGGESTION.id, 'dismissed')
    expect(mockNewMemory).not.toHaveBeenCalled()
  })
})
