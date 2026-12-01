/**
 * The line a screen shows under an act's button when the phone's own check (face, fingerprint or passcode) did not
 * confirm the owner. The screen or sheet stays open for another try. A cancel is not a failure and has no line.
 *
 * - `notConfirmed`: the check ran and did not confirm ("Keyring couldn't confirm it's you…").
 * - `noScreenLock`: this phone has no screen lock to check with; the sentence says how to set one, for an AI agent.
 * - `checkError`: the check itself threw. It is not a cancel and is never shown as nothing: it draws the same words
 *   as `notConfirmed`, the only ones there are, and is logged by its error's name where it is caught.
 *
 * @module connected-agents/components/OwnerCheckLine
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { Platform } from 'react-native'

import { testIdWithKey } from '../../../utils/testable'

import ConnectNotice from './ConnectNotice'

export type OwnerCheckFailure = 'notConfirmed' | 'noScreenLock' | 'checkError'

/** What a view's `confirm` answers: true (confirmed), false (cancelled: say nothing), or the failure to show. */
export type OwnerAnswer = boolean | OwnerCheckFailure

/** The failure in an answer, or undefined: for true, for false, and for anything that is not one of the three. */
export const ownerCheckFailureOf = (answer: unknown): OwnerCheckFailure | undefined =>
  answer === 'notConfirmed' || answer === 'noScreenLock' || answer === 'checkError' ? answer : undefined

/** The translation key of a failure's words. */
export const ownerCheckLineKey = (failure: OwnerCheckFailure, os: string = Platform.OS): string =>
  failure === 'noScreenLock'
    ? os === 'ios'
      ? 'ConnectedAgents.NeedsScreenLockIos'
      : 'ConnectedAgents.NeedsScreenLockAndroid'
    : 'CreateAgent.NotConfirmed'

const OwnerCheckLine: React.FC<{ failure?: OwnerCheckFailure; testID?: string }> = ({
  failure,
  testID = testIdWithKey('OwnerCheckLine'),
}) => {
  const { t } = useTranslation()
  if (!failure) return null
  return <ConnectNotice text={t(ownerCheckLineKey(failure))} tone="error" testID={testID} />
}

export default OwnerCheckLine
