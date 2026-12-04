import type { TFunction } from 'i18next'
import Toast from 'react-native-toast-message'

import { ToastType } from '../components/toast/BaseToast'
import { AGENT_CODE_BUSY_KEY, AGENT_CODE_WAITS_KEY, openAgentCode } from '../modules/connected-agents/agentCode'

/**
 * A link opened from outside, if it is a code for connecting an agent (`agentCode.ts`): opened on the AI agents tab, or,
 * while one is being connected, left and said so; or, while something else is open there, waiting and said so. True
 * when it was one, so nothing else is to be done with it. Nothing is sent for it here.
 */
export function openOutsideAgentCode(
  link: string,
  navigation: { navigate: (name: string, params?: object) => void },
  t: TFunction,
  bottomOffset: number
): boolean {
  const outcome = openAgentCode(link, navigation, 'outside')
  const said = outcome === 'busy' ? AGENT_CODE_BUSY_KEY : outcome === 'waits' ? AGENT_CODE_WAITS_KEY : undefined
  if (said) Toast.show({ type: ToastType.Info, text1: t(said) as string, position: 'bottom', bottomOffset })
  return outcome !== 'notOne'
}
