/**
 * The result screen for each way an approve or a decline can fail (vtcApprover/screens/resultOf). After sending
 * began, it is never "not approved"; a cancelled Face ID goes back to the request; each refusal has plain words in
 * every language, and a next step only where the person can take one.
 */
import { NotAnswered } from '../vtcApprover/approveFlow'
import { ApproverKeyError } from '../vtcApprover/approverKey'
import { StatementError } from '../vtcApprover/approverStatement'
import { NotSent, OutcomeUnknown } from '../vtcApprover/communityPost'
import { NotAllowed } from '../vtcApprover/gate'
import { IdentitySignError } from '../vtcApprover/identitySignature'
import { approvalText } from '../vtcApprover/screens/copy'
import { resultOfAnswer, resultOfError, type RefusalKey } from '../vtcApprover/screens/resultOf'
import { StepUpRefused } from '../vtcApprover/shownStepUp'

jest.mock('react-native-keychain', () => ({ ACCESS_CONTROL: {}, ACCESSIBLE: {}, STORAGE_TYPE: {} }))

test('after sending began, it may have gone through', () => {
  expect(resultOfError(new OutcomeUnknown(new Error('reset')))).toEqual({ kind: 'mayHaveGone' })
})

test('a cancelled Face ID goes back to the request', () => {
  expect(resultOfError(new ApproverKeyError('cancelled'))).toEqual({ kind: 'cancelled' })
})

test('links that could not be read: nothing was sent', () => {
  expect(resultOfError(new NotAnswered('linksUnread'))).toEqual({ kind: 'linksUnread' })
})

test.each([
  ['the request expired (gate)', new NotAllowed('expired'), 'refusalExpired', undefined],
  ['the request expired (statement)', new StatementError('expired'), 'refusalExpired', undefined],
  ['the request expired (check)', new StepUpRefused('expired'), 'refusalExpired', undefined],
  ['another identity', new NotAnswered('otherIdentity'), 'refusalOtherIdentity', undefined],
  ['another identity (check)', new StepUpRefused('otherIdentity'), 'refusalOtherIdentity', undefined],
  ['another identity (agent)', new IdentitySignError('notThisIdentity'), 'refusalOtherIdentity', undefined],
  ['not a checked request', new NotAnswered('notChecked'), 'refusalMismatch', undefined],
  ['another statement', new StatementError('otherStatement'), 'refusalMismatch', undefined],
  ['a binding that does not match', new StepUpRefused('bindingMismatch'), 'refusalMismatch', undefined],
  ['the phone clock', new StepUpRefused('clock'), 'refusalClock', 'tryAgain'],
  ['not an iPhone (key)', new ApproverKeyError('notAvailable'), 'refusalIphoneOnly', undefined],
  ['not an iPhone (gate)', new NotAllowed('notAvailable'), 'refusalIphoneOnly', undefined],
  ['Face ID changed', new ApproverKeyError('lost'), 'refusalKeyLost', 'setUpAgain'],
  ['the wallet was locked', new NotAllowed('locked'), 'refusalLocked', 'startAgain'],
  ['the agent held (key)', new ApproverKeyError('held'), 'refusalAgentRefused', undefined],
  ['the agent held (gate)', new NotAllowed('held'), 'refusalAgentRefused', undefined],
  ['the agent refused', new IdentitySignError('agentRefused'), 'refusalAgentRefused', undefined],
  ['the agent unreachable', new IdentitySignError('agentUnreachable'), 'refusalAgentUnreachable', 'tryAgain'],
  ['the agent being unlinked', new NotAllowed('agentLeaving'), 'refusalAgentLeaving', undefined],
  ['the agent too old', new IdentitySignError('agentNeedsUpdate'), 'refusalAgentNeedsUpdate', undefined],
  ['the community unread', new NotSent('communityUnread'), 'refusalCommunityUnread', 'tryAgain'],
  ['no address', new NotSent('noAddress'), 'refusalCommunityUnread', 'tryAgain'],
  ['no strict sender', new NotSent('noStrictSender'), 'refusalOther', undefined],
  ['a bad signature', new StatementError('badSignature'), 'refusalOther', undefined],
  ['the switch off', new NotAllowed('off'), 'refusalOther', undefined],
  ['a key not usable', new ApproverKeyError('notUsable'), 'refusalOther', undefined],
  ['the agent signed something else', new IdentitySignError('notSignedAsAsked'), 'refusalOther', undefined],
  ['an error Keyring does not know', new Error('boom'), 'refusalOther', undefined],
  ['something thrown that is not an error', 'boom', 'refusalOther', undefined],
])('%s', (_name, error, words, next) => {
  expect(resultOfError(error)).toEqual(next ? { kind: 'refused', words, next } : { kind: 'refused', words })
})

test('an error only named like the agent’s takes its reason, and an unknown reason is "other"', () => {
  const named = Object.assign(new Error('x'), { name: 'IdentitySignError', reason: 'agentUnreachable' })
  expect(resultOfError(named)).toEqual({ kind: 'refused', words: 'refusalAgentUnreachable', next: 'tryAgain' })
  const unknown = Object.assign(new Error('x'), { name: 'IdentitySignError', reason: 'somethingNew' })
  expect(resultOfError(unknown)).toEqual({ kind: 'refused', words: 'refusalOther' })
})

describe('the community’s reply, once checked', () => {
  test('approved and declined come only from a checked reply', () => {
    expect(resultOfAnswer({ kind: 'approved' })).toEqual({ kind: 'approved' })
    expect(resultOfAnswer({ kind: 'declined' })).toEqual({ kind: 'declined' })
  })

  test('not accepted, with the community’s own words when it gave some', () => {
    expect(resultOfAnswer({ kind: 'notAccepted', theirWords: 'quorum not met' })).toEqual({
      kind: 'refused',
      words: 'refusalNotAccepted',
      theirWords: 'quorum not met',
    })
    expect(resultOfAnswer({ kind: 'notAccepted' })).toEqual({ kind: 'refused', words: 'refusalNotAccepted' })
  })

  test('anything else may have gone through', () => {
    expect(resultOfAnswer({ kind: 'mayHaveGone' })).toEqual({ kind: 'mayHaveGone' })
  })

  test('no error ever reads as approved or declined', () => {
    for (const error of [new OutcomeUnknown(1), new Error('x'), 'x', undefined]) {
      expect(['approved', 'declined']).not.toContain(resultOfError(error).kind)
    }
  })
})

test('every refusal has words in every language', () => {
  const keys: RefusalKey[] = [
    'refusalExpired',
    'refusalOtherIdentity',
    'refusalMismatch',
    'refusalClock',
    'refusalIphoneOnly',
    'refusalKeyLost',
    'refusalLocked',
    'refusalAgentRefused',
    'refusalAgentUnreachable',
    'refusalAgentLeaving',
    'refusalAgentNeedsUpdate',
    'refusalCommunityUnread',
    'refusalNotAccepted',
    'refusalOther',
  ]
  for (const key of keys) {
    const all = (['en', 'fr', 'ptBr'] as const).map((lang) => approvalText(key, lang))
    for (const text of all) expect(text.length).toBeGreaterThan(10)
    // French and Portuguese are their own words, not the English left in place.
    expect(all[1]).not.toBe(all[0])
    expect(all[2]).not.toBe(all[0])
  }
})
