/**
 * The person's own agent asks, in its chat, to read part of their profile: a card like the suggested note's, with who
 * asks, what and for how long, then Approve and Decline. No link, no "Name this site", no number. UI only: the
 * buttons call the caller's callbacks and nothing else, and the chat draws no card unless `ownReadRequestsInChat` is on
 * (off by default) and both callbacks are given. Drawn with the app's own English words.
 */
import { act, fireEvent, render } from '@testing-library/react-native'
import i18next from 'i18next'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import en from '../../../localization/en/en.json'
import fr from '../../../localization/fr/fr.json'
import ptBr from '../../../localization/pt-br/pt-br.json'
import { testIdWithKey } from '../../../utils/testable'
import AgentChatView, {
  type AgentChatViewMessage,
  type AgentChatViewProps,
  type AgentChatViewReadRequest,
  chatItems,
} from '../screens/AgentChatView'

const i18n = i18next.createInstance()
const mockT = (key: string, options?: Record<string, unknown>) => String(i18n.t(key, options))
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: mockT, i18n: { language: 'en', t: mockT } }),
}))
jest.mock('@bifold/credo-tsp-adapter', () => ({}))

beforeAll(async () => {
  await i18n.init({ lng: 'en', fallbackLng: false, resources: { en: { translation: en } } })
})

const id = (key: string) => testIdWithKey(key)
const none = () => undefined
const formatTime = (iso: string) => iso.slice(11, 16)

const MESSAGES: AgentChatViewMessage[] = [
  { id: 'm1', mine: true, text: 'What should I study tonight?', at: '2026-12-06T18:00:00.000Z' },
  { id: 'm2', mine: false, text: 'Let me check your preferences.', at: '2026-12-06T18:01:00.000Z' },
  { id: 'm3', mine: true, text: 'Go ahead.', at: '2026-12-06T18:03:00.000Z' },
]
const REQUEST: AgentChatViewReadRequest = {
  id: 'urn:uuid:00000000-0000-4000-8000-000000000601',
  at: '2026-12-06T18:02:00.000Z',
  what: 'general preferences',
  hours: 4,
}
const TITLE = 'Tutor, your AI agent, asks to read your general preferences for 4 hours'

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
          name="Tutor"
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

const on = (extra: Partial<AgentChatViewProps> = {}) =>
  view({
    readRequests: [REQUEST],
    ownReadRequestsInChat: true,
    onApproveReadRequest: jest.fn(async () => true),
    onDeclineReadRequest: jest.fn(),
    ...extra,
  })

type Node = { children?: Array<Node | string> | null }
const texts = (node: Node | Node[] | string | null): string[] => {
  if (node === null) return []
  if (typeof node === 'string') return [node]
  if (Array.isArray(node)) return node.flatMap(texts)
  return (node.children ?? []).flatMap(texts)
}

describe('chatItems: a read request goes by its time', () => {
  it('sits between the messages it came between, and stays once answered', () => {
    const kinds = chatItems(MESSAGES, [], [], [REQUEST]).map((item) => item.kind)
    expect(kinds).toEqual(['message', 'message', 'readRequest', 'message'])
    const answered = chatItems(MESSAGES, [], [], [{ ...REQUEST, settled: 'declined' }]).map((item) => item.kind)
    expect(answered).toEqual(kinds)
  })

  it('CONTROL: without requests the list is as before', () => {
    expect(chatItems(MESSAGES, [], [], [])).toEqual(chatItems(MESSAGES, []))
  })
})

describe('the read request card in AgentChatView', () => {
  it('says who asks, what it reads and for how long, between the messages, never as a bubble', () => {
    const tree = on()
    expect(tree.getAllByTestId(id('AgentChatReadRequest'))).toHaveLength(1)
    expect(tree.getByTestId(id('AgentChatReadRequestTitle'))).toHaveTextContent(TITLE)
    expect(tree.getByText(en.ConnectedAgents.OwnReadRequestCheck)).toBeTruthy()
    expect(tree.getAllByTestId(id('AgentChatBubble'))).toHaveLength(MESSAGES.length)
    const order = [...texts(tree.toJSON() as Node)].reverse()
    expect(order.indexOf(TITLE)).toBeGreaterThan(order.indexOf('Let me check your preferences.'))
    expect(order.indexOf(TITLE)).toBeLessThan(order.indexOf('Go ahead.'))
  })

  it('has no link, no site name and no number to compare', () => {
    const tree = on()
    const card = tree.getByTestId(id('AgentChatReadRequest'))
    const words = texts(card as unknown as Node).join(' ')
    expect(words).not.toMatch(/\b\d{4}\b/)
    expect(words).not.toMatch(/https?:|Name this site/i)
    expect(tree.queryByTestId(id('HcpApproveNumber'))).toBeNull()
  })

  it('says 1 hour, not 1 hours', () => {
    const tree = on({ readRequests: [{ ...REQUEST, hours: 1 }] })
    expect(tree.getByTestId(id('AgentChatReadRequestTitle'))).toHaveTextContent(
      'Tutor, your AI agent, asks to read your general preferences for 1 hour'
    )
  })

  it('Approve calls the caller once, with the request id, and says it was approved', async () => {
    let answer: (approved: boolean) => void = () => undefined
    const onApprove = jest.fn(() => new Promise<boolean>((resolve) => (answer = resolve)))
    const onDecline = jest.fn()
    const tree = on({ onApproveReadRequest: onApprove, onDeclineReadRequest: onDecline })
    expect(onApprove).not.toHaveBeenCalled()
    fireEvent.press(tree.getByTestId(id('AgentChatReadRequestApprove')))
    fireEvent.press(tree.getByTestId(id('AgentChatReadRequestApprove')))
    expect(onApprove).toHaveBeenCalledTimes(1)
    expect(onApprove).toHaveBeenCalledWith(REQUEST.id)
    // While it is open, Decline cannot be pressed.
    fireEvent.press(tree.getByTestId(id('AgentChatReadRequestDecline')))
    expect(onDecline).not.toHaveBeenCalled()
    await act(async () => answer(true))
    expect(tree.getByTestId(id('AgentChatReadRequestOutcome'))).toHaveTextContent(
      en.ConnectedAgents.OwnReadRequestApproved
    )
    expect(tree.queryByTestId(id('AgentChatReadRequestApprove'))).toBeNull()
  })

  it.each([
    ['refused (the lock was cancelled)', async () => false],
    ['failed', async () => Promise.reject(new Error('offline'))],
  ])('an Approve %s says so and keeps the buttons', async (_label, answer) => {
    const tree = on({ onApproveReadRequest: jest.fn(answer) })
    await act(async () => {
      fireEvent.press(tree.getByTestId(id('AgentChatReadRequestApprove')))
    })
    expect(tree.getByTestId(id('AgentChatReadRequestOutcome'))).toHaveTextContent(
      en.ConnectedAgents.OwnReadRequestNotApproved
    )
    expect(tree.getByTestId(id('AgentChatReadRequestApprove'))).toBeTruthy()
  })

  it('Decline calls the caller with the request id, and asks nothing to approve', () => {
    const onApprove = jest.fn(async () => true)
    const onDecline = jest.fn()
    const tree = on({ onApproveReadRequest: onApprove, onDeclineReadRequest: onDecline })
    fireEvent.press(tree.getByTestId(id('AgentChatReadRequestDecline')))
    expect(onDecline).toHaveBeenCalledWith(REQUEST.id)
    expect(onApprove).not.toHaveBeenCalled()
  })

  it.each([
    ['approved', en.ConnectedAgents.OwnReadRequestApproved],
    ['declined', en.ConnectedAgents.OwnReadRequestDeclined],
  ] as const)('a request already %s says so, with no buttons', (settled, words) => {
    const tree = on({ readRequests: [{ ...REQUEST, settled }] })
    expect(tree.getByTestId(id('AgentChatReadRequestOutcome'))).toHaveTextContent(words)
    expect(tree.queryByTestId(id('AgentChatReadRequestApprove'))).toBeNull()
    expect(tree.queryByTestId(id('AgentChatReadRequestDecline'))).toBeNull()
  })
})

describe('off by default', () => {
  it('draws no card without `ownReadRequestsInChat`, whatever requests and callbacks are given', () => {
    const tree = view({
      readRequests: [REQUEST],
      onApproveReadRequest: jest.fn(async () => true),
      onDeclineReadRequest: jest.fn(),
    })
    expect(tree.queryByTestId(id('AgentChatReadRequest'))).toBeNull()
    // CONTROL: the same chat with it on draws the card.
    expect(on().getAllByTestId(id('AgentChatReadRequest'))).toHaveLength(1)
  })

  it('draws no card when on but a callback is missing: never buttons that do nothing', () => {
    expect(on({ onApproveReadRequest: undefined }).queryByTestId(id('AgentChatReadRequest'))).toBeNull()
    expect(on({ onDeclineReadRequest: undefined }).queryByTestId(id('AgentChatReadRequest'))).toBeNull()
  })

  it('leaves the messages as they were', () => {
    const plain = view()
    const plainTexts = texts(plain.toJSON() as Node)
    plain.unmount()
    expect(texts(view({ readRequests: [REQUEST] }).toJSON() as Node)).toEqual(plainTexts)
  })
})

describe('the words', () => {
  it('name the agent, what and how long, in one and many hours, in every language', () => {
    for (const words of [en, fr, ptBr]) {
      const agents = (words as { ConnectedAgents: Record<string, string> }).ConnectedAgents
      for (const key of ['OwnReadRequestTitle_one', 'OwnReadRequestTitle_other'])
        for (const value of ['{{name}}', '{{what}}', '{{count}}']) expect(agents[key]).toContain(value)
      for (const key of [
        'OwnReadRequestCheck',
        'OwnReadRequestApprove',
        'OwnReadRequestDecline',
        'OwnReadRequestApproved',
        'OwnReadRequestDeclined',
        'OwnReadRequestNotApproved',
      ])
        expect(agents[key]).toBeTruthy()
    }
  })
})
