/**
 * The owner's confirmation on the phone, as the agent screens and the room add ask it.
 *
 * In a file of its own: `AgentDetailsScreen` exports it as before, and a component outside these screens (the room add
 * flow) imports it without the screen.
 *
 * @module screens/agents/askOwner
 */
import type { useTranslation } from 'react-i18next'
import { Alert, Platform } from 'react-native'

import { confirmOwner } from '../../modules/trust-tasks/module/ownerConfirm'
import type { OwnerConfirmation } from '../../modules/trust-tasks/module/vtaOwner'

/**
 * The owner's confirmation, as the views' `confirm` takes it (agent-connect plan §3.2 step 6: Approve is "the same
 * step as sign-in's grant"). The phone itself asks, with face, fingerprint or its passcode (`confirmOwner`), and
 * `reason` is the line its prompt shows. True only when the phone confirmed; anything else is false, so a view never
 * acts unasked, and nothing is sent:
 * - **cancelled:** nothing is said and the button comes back, as for every owner act (`deviceErrorWords`);
 * - **no screen lock on this phone:** the person is told how to set one, in the words My devices uses;
 * - **the check failed, answered nothing usable, or threw:** "Keyring couldn't confirm it's you…", the same words.
 */
export function askOwner(t: ReturnType<typeof useTranslation>['t'], reason: string): () => Promise<boolean> {
  return async () => {
    let answer: OwnerConfirmation
    try {
      answer = await confirmOwner(reason)
    } catch {
      answer = { ok: false, reason: 'failed' }
    }
    if (answer?.ok === true) return true
    if (answer?.reason === 'cancelled') return false
    Alert.alert(
      answer?.reason === 'unavailable'
        ? t(Platform.OS === 'ios' ? 'CreateAgent.NeedsScreenLockIos' : 'CreateAgent.NeedsScreenLockAndroid')
        : t('CreateAgent.NotConfirmed')
    )
    return false
  }
}
