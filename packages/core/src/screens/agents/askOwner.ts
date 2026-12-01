/**
 * The owner's confirmation on the phone, as the agent screens and the room add ask it.
 *
 * In a file of its own: `AgentDetailsScreen` exports it as before, and a component outside these screens (the room add
 * flow) imports it without the screen.
 *
 * @module screens/agents/askOwner
 */
import type { useTranslation } from 'react-i18next'
import { Alert } from 'react-native'

import {
  type OwnerAnswer,
  ownerCheckFailureOf,
  ownerCheckLineKey,
} from '../../modules/connected-agents/components/OwnerCheckLine'
import { confirmOwner } from '../../modules/trust-tasks/module/ownerConfirm'
import { releaseWarn } from '../../modules/trust-tasks/module/releaseLog'
import type { OwnerConfirmation } from '../../modules/trust-tasks/module/vtaOwner'

/** What a thrown check is logged under. The error's name only: never its message. */
export const OWNER_CHECK_LOG_PREFIX = '[ConnectedAgents:OwnerCheck]'

/**
 * The owner's confirmation, as the views' `confirm` takes it (agent-connect plan §3.2 step 6: Approve is "the same
 * step as sign-in's grant"). The phone itself asks, with face, fingerprint or its passcode (`confirmOwner`), and
 * `reason` is the line its prompt shows. It says nothing itself: the view draws what it answers.
 * - **true:** the phone confirmed. Only an answer whose `ok` is exactly true.
 * - **false:** cancelled. Nothing is said and the button comes back, as for every owner act (`deviceErrorWords`).
 * - **`noScreenLock`:** this phone has no screen lock to check with.
 * - **`notConfirmed`:** the check failed, or answered nothing usable.
 * - **`checkError`:** the check threw. Logged by the error's name, and shown: never taken for a cancel.
 */
export function askOwnerQuietly(reason: string): () => Promise<OwnerAnswer> {
  return async () => {
    let answer: OwnerConfirmation
    try {
      answer = await confirmOwner(reason)
    } catch (error) {
      releaseWarn(`${OWNER_CHECK_LOG_PREFIX} the check threw: ${(error as Error)?.name ?? typeof error}`)
      return 'checkError'
    }
    if (answer?.ok === true) return true
    if (answer?.reason === 'cancelled') return false
    return answer?.reason === 'unavailable' ? 'noScreenLock' : 'notConfirmed'
  }
}

/**
 * The same confirmation for a caller whose view draws no line: true only when the phone confirmed, and a failure is
 * told in a system alert with the line's own words ({@link ownerCheckLineKey}). A cancel says nothing.
 */
export function askOwner(t: ReturnType<typeof useTranslation>['t'], reason: string): () => Promise<boolean> {
  const ask = askOwnerQuietly(reason)
  return async () => {
    const answer = await ask()
    const failure = ownerCheckFailureOf(answer)
    if (failure) Alert.alert(t(ownerCheckLineKey(failure)))
    return answer === true
  }
}
