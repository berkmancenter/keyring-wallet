/**
 * The words of the HCP "Answers on" views (step 7.29, C5): `hcp/answersOn/copy.ts`'s `answersText`, in the language
 * the app is showing, as `useHcpCopy` does for `hcp/copy.ts`.
 *
 * @module connected-agents/hcp/screens/useAnswersCopy
 */
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'

import { answersText, type AnswersCopyKey } from '../answersOn/copy'

import { hcpLanguageOf } from './useHcpCopy'

/** A copy key and its parameters, as the view model gives them. */
export type AnswersLine = { key: AnswersCopyKey; params?: Record<string, string> }

/** `answersText` bound to the app's current language, taking a view model line. */
export function useAnswersCopy(): (line: AnswersLine) => string {
  const { i18n } = useTranslation()
  const lang = hcpLanguageOf(i18n?.language ?? 'en')
  return useCallback((line: AnswersLine) => answersText(line.key, lang, line.params), [lang])
}
