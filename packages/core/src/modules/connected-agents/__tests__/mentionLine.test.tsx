/**
 * Backlog 3 Part T5 (open question B2, ruled (a)): the agent's mention report drawn in the agent chat as Keyring's own
 * line, never as a bubble from the member, in the owner's language with part 1's keys (`MentionedYouIn`, plural on
 * the count, and `SentFixedReply` when the fixed reply was sent); and the route passing the hook's reports to the view.
 */
import { fireEvent, render } from '@testing-library/react-native'
import i18n, { type TFunction } from 'i18next'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import en from '../../../localization/en/en.json'
import fr from '../../../localization/fr/fr.json'
import AgentChatScreen from '../../../screens/agents/AgentChatScreen'
import { testIdWithKey } from '../../../utils/testable'
import type { UseAgentChat } from '../chat/useAgentChat'
import AgentChatView, {
  type AgentChatViewMessage,
  type AgentChatViewProps,
  type AgentChatViewReport,
} from '../screens/AgentChatView'

// The test i18n returns keys; a test that reads the finished words sets `mockWords.t` to a real i18next's.
const mockWords: { t?: TFunction } = {}
jest.mock('react-i18next', () => {
  const keys = jest.requireActual('../../../../__mocks__/react-i18next')
  return {
    ...keys,
    useTranslation: () => {
      const t = (...args: unknown[]) =>
        mockWords.t ? (mockWords.t as unknown as (...a: unknown[]) => string)(...args) : args[0]
      return { t, i18n: { language: 'en', changeLanguage: () => new Promise(() => undefined), t } }
    },
  }
})

let mockChat: UseAgentChat
jest.mock('../chat/useAgentChat', () => ({
  ...jest.requireActual('../chat/useAgentChat'),
  useAgentChatService: () => ({ markSeen: jest.fn(async () => undefined) }),
  useAgentChat: () => mockChat,
}))

const id = (key: string) => testIdWithKey(key)
const none = () => undefined
const formatTime = (iso: string) => iso.slice(11, 16)

const MESSAGES: AgentChatViewMessage[] = [
  { id: 'm1', mine: true, text: 'Summarise my notes.', at: '2026-11-27T10:38:00.000Z' },
  { id: 'm2', mine: false, text: 'Here is a summary.', at: '2026-11-27T10:39:00.000Z' },
  { id: 'm3', mine: true, text: 'Thanks.', at: '2026-11-27T10:41:00.000Z' },
]
const REPORT: AgentChatViewReport = {
  id: 'urn:uuid:00000000-0000-4000-8000-000000000401',
  member: 'Dana Reyes',
  room: 'Book club',
  count: 1,
  replied: false,
  at: '2026-11-27T10:40:00.000Z',
}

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

/** Every text on screen, in the order drawn. */
type Node = { children?: Array<Node | string> | null }
const texts = (node: Node | Node[] | string | null): string[] => {
  if (node === null) return []
  if (typeof node === 'string') return [node]
  if (Array.isArray(node)) return node.flatMap(texts)
  return (node.children ?? []).flatMap(texts)
}

const realT = async (lng: string, resources: object) => {
  const instance = i18n.createInstance()
  await instance.init({ lng, resources: { [lng]: { translation: resources } } })
  return instance.t
}

afterEach(() => {
  mockWords.t = undefined
})

describe('the mention report in AgentChatView (T5)', () => {
  it('draws it as its own line, between the messages it came between, and never as a bubble', () => {
    const tree = view({ reports: [REPORT] })
    expect(tree.getAllByTestId(id('AgentChatBubble'))).toHaveLength(MESSAGES.length)
    expect(tree.getAllByTestId(id('AgentChatMentionReport'))).toHaveLength(1)
    // gifted-chat's list is inverted: the tree holds the newest first, so the screen's top-to-bottom order is its reverse.
    const order = [...texts(tree.toJSON() as Node)].reverse().filter((s) => s !== '10:38' && !/^\d\d:\d\d$/.test(s))
    const at = (s: string) => order.indexOf(s)
    expect(at('ConnectedAgents.MentionedYouIn')).toBeGreaterThan(at('Here is a summary.'))
    expect(at('ConnectedAgents.MentionedYouIn')).toBeLessThan(at('Thanks.'))
    // Not inside a bubble: the line holds no message text, and no bubble holds the line.
    for (const bubble of tree.getAllByTestId(id('AgentChatBubble'))) {
      expect(texts(bubble as unknown as Node)).not.toContain('ConnectedAgents.MentionedYouIn')
    }
  })

  it('adds the fixed-reply line only when the fixed reply was sent', () => {
    const replied = view({ reports: [{ ...REPORT, replied: true }] })
    expect(texts(replied.getByTestId(id('AgentChatMentionReport')) as unknown as Node)).toEqual([
      'ConnectedAgents.MentionedYouIn',
      'ConnectedAgents.SentFixedReply',
    ])
    const notReplied = view({ reports: [REPORT] })
    expect(texts(notReplied.getByTestId(id('AgentChatMentionReport')) as unknown as Node)).toEqual([
      'ConnectedAgents.MentionedYouIn',
    ])
  })

  it("says it in the owner's language: the member and the room as text, and the count form for several", async () => {
    mockWords.t = await realT('en', en)
    const tree = view({ reports: [{ ...REPORT, count: 3, replied: true, member: "Zoë O'Brien" }] })
    expect(texts(tree.getByTestId(id('AgentChatMentionReport')) as unknown as Node)).toEqual([
      "Zoë O'Brien mentioned you 3 times in Book club.",
      "Sent the fixed reply to Zoë O'Brien in Book club.",
    ])
    tree.unmount()
    mockWords.t = await realT('fr', fr)
    const french = view({ reports: [REPORT] })
    expect(texts(french.getByTestId(id('AgentChatMentionReport')) as unknown as Node)).toEqual([
      'Dana Reyes vous a mentionné dans Book club.',
    ])
  })

  it('never draws the member as a sender: the name is only inside the line, never beside a bubble', async () => {
    mockWords.t = await realT('en', en)
    const tree = view({ reports: [REPORT] })
    expect(tree.queryByText('Dana Reyes')).toBeNull()
    expect(tree.getByText('Dana Reyes mentioned you in Book club.')).toBeTruthy()
  })

  it('puts a report that came at the same instant as a message after it, and reports after the last message last', () => {
    const tree = view({
      reports: [
        { ...REPORT, id: 'a', at: MESSAGES[0].at },
        { ...REPORT, id: 'b', at: '2026-11-27T11:00:00.000Z', replied: true },
      ],
    })
    // gifted-chat's list is inverted: the tree holds the newest first, so the screen's top-to-bottom order is its reverse.
    const order = [...texts(tree.toJSON() as Node)].reverse().filter((s) => !/^\d\d:\d\d$/.test(s))
    expect(order.indexOf('Summarise my notes.')).toBeLessThan(order.indexOf('ConnectedAgents.MentionedYouIn'))
    expect(order.lastIndexOf('ConnectedAgents.SentFixedReply')).toBeGreaterThan(order.indexOf('Thanks.'))
  })

  // control: with no reports (absent, or empty) the chat is as on the tip: no line, the same bubbles.
  it('control: no report, no line', () => {
    for (const reports of [undefined, []]) {
      const tree = view(reports ? { reports } : {})
      expect(tree.queryAllByTestId(id('AgentChatMentionReport'))).toEqual([])
      expect(tree.getAllByTestId(id('AgentChatBubble'))).toHaveLength(MESSAGES.length)
      tree.unmount()
    }
  })
})

describe('AgentChatScreen passes the reports through (T5)', () => {
  const screen = () =>
    laidOut(
      render(
        <BasicAppContext>
          <AgentChatScreen
            navigation={{ goBack: none, navigate: none, setOptions: none }}
            route={{ params: { agentId: 'agent-1', name: 'Notes helper' } }}
          />
        </BasicAppContext>
      )
    )
  const base: UseAgentChat = {
    messages: [
      {
        eventId: 'e1',
        role: 'received',
        text: 'Hello.',
        at: MESSAGES[1].at,
        reactions: [],
        unsupportedAttachment: false,
      },
    ],
    state: 'connected',
    unanswered: 0,
    stopped: false,
    keyChanged: false,
    send: jest.fn(),
    settleSuggestion: jest.fn(async () => undefined),
    react: jest.fn(),
    removeReaction: jest.fn(),
    retry: jest.fn(),
  }

  // control: dropping `reports={chat.reports}` from AgentChatScreen fails this test.
  it("draws the hook's reports as lines, beside the hook's messages", () => {
    mockChat = { ...base, reports: [REPORT] }
    const tree = screen()
    expect(tree.getAllByTestId(id('AgentChatMentionReport'))).toHaveLength(1)
    expect(tree.getAllByTestId(id('AgentChatBubble'))).toHaveLength(1)
  })

  it('draws no line while the reports are still being read', () => {
    mockChat = { ...base }
    expect(screen().queryAllByTestId(id('AgentChatMentionReport'))).toEqual([])
  })
})
