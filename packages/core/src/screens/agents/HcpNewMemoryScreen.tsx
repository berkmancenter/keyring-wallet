/**
 * The HCP new memory (canvas frame 51; companion finding 6; step 7.27 track C): `HcpNewMemoryView` over
 * `useHcpActions().newMemory`. A container only: it reads hooks and passes props.
 *
 * - "Save" adds the text as a person-declared `general_preferences` entry (`hcp/newMemory.ts`: tokenless, its subject
 *   the session's manager DID), in the language the app is showing.
 * - Once saved, the screen goes back to where it was opened from.
 *
 * **Decided here (provisional):** the design opens New memory from the agent's details, under "What <name>
 * remembers". The HCP lane has no details screen yet, so a tap on an HCP agent's card opens this screen directly
 * (`AiAgentsScreen.tsx`). When an HCP details screen exists, it opens from there instead.
 *
 * Registered only when `isHcpEnabled()` (`MyAgentStack.tsx`), which is also when `ConnectedAgentsRoot` mounts the HCP
 * ports this screen's hook needs.
 */
import type { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback } from 'react'
import { useTranslation } from 'react-i18next'

import { useHcpActions } from '../../modules/connected-agents/hcp/hooks'
import type { HcpMemoryLanguage } from '../../modules/connected-agents/hcp/newMemory'
import HcpNewMemoryView from '../../modules/connected-agents/hcp/screens/HcpNewMemoryView'
import { hcpLanguageOf } from '../../modules/connected-agents/hcp/screens/useHcpCopy'
import { MyAgentStackParams, Screens } from '../../types/navigators'

type HcpNewMemoryScreenProps = StackScreenProps<MyAgentStackParams, Screens.HcpNewMemory>

/** The entry's language for the app's language: the HCP copy's three, with pt-BR's tag. */
export function hcpMemoryLanguageOf(language: string): HcpMemoryLanguage {
  const lang = hcpLanguageOf(language)
  return lang === 'ptBr' ? 'pt-BR' : lang
}

const HcpNewMemoryScreen: React.FC<HcpNewMemoryScreenProps> = ({ navigation, route }) => {
  const { i18n } = useTranslation()
  const actions = useHcpActions()
  const language = hcpMemoryLanguageOf(i18n?.language ?? 'en')

  const onSave = useCallback(
    (text: string) => actions.newMemory({ text, language, now: new Date() }),
    [actions, language]
  )
  const onDone = useCallback(() => navigation.goBack(), [navigation])

  return <HcpNewMemoryView name={route.params.name} onSave={onSave} onDone={onDone} />
}

export default HcpNewMemoryScreen
