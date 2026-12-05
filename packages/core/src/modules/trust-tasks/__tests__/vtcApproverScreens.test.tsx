/**
 * The approval screens as views (vtcApprover/screens): what each frame of the drawing shows, drawn from sample data.
 * Views only: nothing here signs or sends.
 */
import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import type { ReactTestInstance } from 'react-test-renderer'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import { testIdWithKey } from '../../../utils/testable'
import ApprovalResultView from '../vtcApprover/screens/ApprovalResultView'
import ApproveRequestView, { type ApproveRequestViewProps } from '../vtcApprover/screens/ApproveRequestView'
import { approvalText } from '../vtcApprover/screens/copy'

jest.mock('@bifold/credo-tsp-adapter', () => ({}))

const id = (key: string) => testIdWithKey(key)
const en = (key: Parameters<typeof approvalText>[0], params?: Record<string, string>) => approvalText(key, 'en', params)
const show = (node: React.ReactElement) => render(<BasicAppContext>{node}</BasicAppContext>)

const SAM = 'did:webvh:Qm7fK2pR:riverside.example:sam'
const request = (changes: Partial<ApproveRequestViewProps> = {}): ApproveRequestViewProps => ({
  communityName: 'Riverside Makers',
  identityName: 'Ada (Riverside)',
  operation: {
    type: 'https://trusttasks.org/spec/vtc/members/role/set/0.1',
    payload: { subject: SAM, fromRole: 'member', toRole: 'admin' },
  },
  reason: 'Sam runs the Tuesday workshop now and needs to add members.',
  answerBy: '18:04',
  onApprove: jest.fn(),
  onDecline: jest.fn(),
  ...changes,
})

/** Every string drawn under a node, joined: what a person could read there. */
const readable = (node: ReactTestInstance | string): string =>
  typeof node === 'string' ? node : node.children.map((child) => readable(child)).join('')

describe('Approve a request', () => {
  test('an action Keyring knows: its sentence, with every field under it', () => {
    const { getByTestId, queryByTestId, getByText } = show(<ApproveRequestView {...request()} />)
    expect(getByText(en('approveTitle'))).toBeTruthy()
    expect(readable(getByTestId(id('ApprovalCommunity')))).toBe('Riverside Makers')
    expect(readable(getByTestId(id('ApprovalIdentity')))).toBe('Ada (Riverside)')
    expect(readable(getByTestId(id('ApprovalSentence')))).toBe(`Move ${SAM} from member to admin.`)
    const fields = getByTestId(id('ApprovalFields'))
    expect(fields.children).toHaveLength(3)
    expect(queryByTestId(id('ApprovalCantDescribe'))).toBeNull()
    // The app's own "Answer by" words (this test loads no word files, so the key is what is drawn).
    expect(getByText('Badges.AnswerBy')).toBeTruthy()
    expect(getByText(en('faceIdNote'))).toBeTruthy()
  })

  test('an action Keyring has no words for: the warning, and every part of it', () => {
    const { getByTestId, queryByTestId, getByText } = show(
      <ApproveRequestView
        {...request({
          operation: { type: 'https://trusttasks.org/spec/policy/upsert/0.3', payload: { name: 'p', rules: [1, 2] } },
        })}
      />
    )
    expect(getByTestId(id('ApprovalCantDescribe'))).toBeTruthy()
    expect(getByText(en('everyPart').toUpperCase())).toBeTruthy()
    expect(queryByTestId(id('ApprovalSentence'))).toBeNull()
    expect(getByTestId(id('ApprovalFields')).children).toHaveLength(3)
  })

  test('hidden characters, and ones that turn text around, are tagged in place and never drawn', () => {
    const { getByTestId, getAllByTestId, getByText } = show(
      <ApproveRequestView
        {...request({
          operation: {
            type: 'https://trusttasks.org/spec/policy/upsert/0.3',
            payload: { role: 'member\u202Erenwo', note: 'ok\u200Bgo' },
          },
        })}
      />
    )
    expect(getAllByTestId(id('ApprovalMark'))).toHaveLength(2)
    const drawn = readable(getByTestId(id('ApprovalFields')))
    expect(drawn).toContain(en('markTurnsAround'))
    expect(drawn).toContain(en('markHidden'))
    expect(drawn).not.toMatch(/[\u202E\u200B]/)
    // The letters stay in the order they were sent.
    expect(drawn.indexOf('member')).toBeLessThan(drawn.indexOf('renwo'))
    expect(getByText(en('marksNote'))).toBeTruthy()
  })

  test('the reason is the community’s, marked as theirs, and a long one is never cut', () => {
    const long = 'Sam has run the Tuesday workshop since March. '.repeat(10).trim()
    const { getByTestId, getByText } = show(<ApproveRequestView {...request({ reason: long })} />)
    expect(getByText(en('communitySays', { community: 'Riverside Makers' }))).toBeTruthy()
    expect(readable(getByTestId(id('ApprovalReason')))).toBe(`“${long}”`)
    expect(readable(getByTestId(id('ApprovalTheirWords')))).toBe(en('theirWords'))
  })

  test('Approve and Decline call back, and do nothing while an answer is under way', () => {
    const props = request()
    const { getByTestId, rerender } = show(<ApproveRequestView {...props} />)
    fireEvent.press(getByTestId(id('ApprovalApprove')))
    fireEvent.press(getByTestId(id('ApprovalDecline')))
    expect(props.onApprove).toHaveBeenCalledTimes(1)
    expect(props.onDecline).toHaveBeenCalledTimes(1)
    rerender(
      <BasicAppContext>
        <ApproveRequestView {...props} busy />
      </BasicAppContext>
    )
    fireEvent.press(getByTestId(id('ApprovalApprove')))
    fireEvent.press(getByTestId(id('ApprovalDecline')))
    expect(props.onApprove).toHaveBeenCalledTimes(1)
    expect(props.onDecline).toHaveBeenCalledTimes(1)
  })
})

describe('Result', () => {
  const community = 'Riverside Makers'

  test.each([
    ['approved', { kind: 'approved' } as const, en('resultApproved', { community }), []],
    ['declined', { kind: 'declined' } as const, en('resultDeclined', { community }), []],
    [
      'may have gone through',
      { kind: 'mayHaveGone' } as const,
      en('resultMayHaveGone'),
      [en('resultDontApproveAgain')],
    ],
    [
      'an unknown community',
      { kind: 'unknownCommunity' } as const,
      en('resultUnknownCommunity'),
      [en('resultNothingSent')],
    ],
    [
      'a refusal',
      { kind: 'refused', words: 'refusalExpired' } as const,
      en('resultNotApproved'),
      [en('refusalExpired')],
    ],
  ])('%s: its words, and Done only', (_name, result, title, lines) => {
    const onDone = jest.fn()
    const { getByTestId, queryAllByTestId, queryByTestId } = show(
      <ApprovalResultView result={result} communityName={community} onDone={onDone} onNext={jest.fn()} />
    )
    expect(readable(getByTestId(id('ApprovalResultTitle')))).toBe(title)
    expect(queryAllByTestId(id('ApprovalResultLine')).map((line) => readable(line))).toEqual(lines)
    expect(queryByTestId(id('ApprovalResultNext'))).toBeNull()
    fireEvent.press(getByTestId(id('ApprovalResultDone')))
    expect(onDone).toHaveBeenCalled()
  })

  test.each([
    [
      'a refusal that says to try again',
      { kind: 'refused', words: 'refusalClock', next: 'tryAgain' } as const,
      'tryAgain',
    ],
    ['a locked wallet', { kind: 'refused', words: 'refusalLocked', next: 'startAgain' } as const, 'startAgain'],
    ['Face ID changed', { kind: 'refused', words: 'refusalKeyLost', next: 'setUpAgain' } as const, 'setUpAgain'],
    ['links that could not be read', { kind: 'linksUnread' } as const, 'tryAgain'],
  ])('%s: its own button above Done', (_name, result, step) => {
    const onNext = jest.fn()
    const { getByTestId } = show(
      <ApprovalResultView result={result} communityName={community} onDone={jest.fn()} onNext={onNext} />
    )
    fireEvent.press(getByTestId(id('ApprovalResultNext')))
    expect(onNext).toHaveBeenCalledWith(step)
    expect(getByTestId(id('ApprovalResultDone'))).toBeTruthy()
  })

  test('not accepted: the community’s reason, marked as theirs', () => {
    const { getByTestId } = show(
      <ApprovalResultView
        result={{ kind: 'refused', words: 'refusalNotAccepted', theirWords: 'quorum not met' }}
        communityName={community}
        onDone={jest.fn()}
      />
    )
    expect(readable(getByTestId(id('ApprovalResultLine')))).toBe(en('refusalNotAccepted', { community }))
    const theirs = readable(getByTestId(id('ApprovalResultTheirWords')))
    expect(theirs).toContain('“quorum not met”')
    expect(theirs).toContain(en('theirWords'))
  })

  test('"may have gone through" never offers a way to approve again', () => {
    const { queryByTestId, queryByText } = show(
      <ApprovalResultView
        result={{ kind: 'mayHaveGone' }}
        communityName={community}
        onDone={jest.fn()}
        onNext={jest.fn()}
      />
    )
    expect(queryByTestId(id('ApprovalResultNext'))).toBeNull()
    expect(queryByText('Try again')).toBeNull()
  })
})
