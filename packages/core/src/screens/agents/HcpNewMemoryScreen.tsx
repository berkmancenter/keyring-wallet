/**
 * The HCP new memory (canvas frame 51; companion finding 6; step 7.27 track C): `HcpNewMemoryView` over
 * `useHcpActions().newMemory`. A container only: it reads hooks and passes props.
 *
 * - "Save" adds the text as a person-declared `general_preferences` entry (`hcp/newMemory.ts`: tokenless, its subject
 *   the session's manager DID), in the language the app is showing.
 * - Once saved, the screen goes back to where it was opened from and a short "Note saved." toast shows.
 *
 * It opens from "Add a note", under "Notes about you" on the Memory access side of the AI agents screen
 * (`NotesAboutYou`), with no tool named.
 *
 * Registered only when `isHcpEnabled()` (`MyAgentStack.tsx`), which is also when `ConnectedAgentsRoot` mounts the HCP
 * ports this screen's hook needs.
 */
import type { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import Toast from 'react-native-toast-message'

import { ToastType } from '../../components/toast/BaseToast'

import { useHcpActions } from '../../modules/connected-agents/hcp/hooks'
import type { HcpMemoryLanguage } from '../../modules/connected-agents/hcp/newMemory'
import HcpNewMemoryView from '../../modules/connected-agents/hcp/screens/HcpNewMemoryView'
import { hcpLanguageOf, useHcpCopy } from '../../modules/connected-agents/hcp/screens/useHcpCopy'
import { useToastAboveTabBar } from '../../modules/trust-tasks/screens/aboveTabBar'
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
  const hcp = useHcpCopy()
  const toastBottomOffset = useToastAboveTabBar()
  const language = hcpMemoryLanguageOf(i18n?.language ?? 'en')

  const showSaved = useCallback(
    () =>
      Toast.show({
        type: ToastType.Success,
        text1: hcp('MemorySaved'),
        position: 'bottom',
        bottomOffset: toastBottomOffset,
        visibilityTime: 3000,
      }),
    [hcp, toastBottomOffset]
  )
  // Whether this screen is still shown. A save can finish after the person has left (Back while it was sending): the
  // view then says nothing, so "Note saved." is shown from here, wherever the person is now.
  const shown = useRef(true)
  useEffect(() => {
    shown.current = true
    return () => {
      shown.current = false
    }
  }, [])
  const onSave = useCallback(
    async (text: string) => {
      const result = await actions.newMemory({ text, language, now: new Date() })
      if (result.ok && !shown.current) showSaved()
      return result
    },
    [actions, language, showSaved]
  )
  const onDone = useCallback(() => {
    showSaved()
    navigation.goBack()
  }, [navigation, showSaved])

  return <HcpNewMemoryView name={route.params?.name ?? ''} onSave={onSave} onDone={onDone} />
}

export default HcpNewMemoryScreen
