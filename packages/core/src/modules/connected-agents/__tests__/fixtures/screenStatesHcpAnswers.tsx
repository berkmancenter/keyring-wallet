/**
 * "Answers other people" on an HCP agent (step 7.29, C5; backlog 4 part 11), drawn from props for the screen
 * catalogue (screenCatalogue.test.tsx), one per entry of e2e/lib/agent-connect-screens.hcp-answers.json. Each view is
 * the real view model's (`hcpAnswersView`), and each change answer is one `changeHcpAnswers` can give. Test support,
 * not a test.
 */
import React from 'react'

import type { HcpAnswersState } from '../../hcp/answersOn/store'
import { hcpAnswersView, type HcpAnswersChange, type HcpAnswersView } from '../../hcp/answersOn/view'
import HcpAnswersRow from '../../hcp/screens/HcpAnswersRow'

import { HCP_ANSWERS_WORD_SOURCE } from './hcpWordSource'
import type { WordSource } from './wordSource'

export const ANSWERS_NAME = 'Notes helper'

export const answersView = (state: HcpAnswersState, intent?: { on: boolean }): HcpAnswersView =>
  hcpAnswersView(state, ANSWERS_NAME, intent)

/** What `changeHcpAnswers` answers once a directive was set, for the state it set. */
export const answersDone = (state: HcpAnswersState): HcpAnswersChange => ({
  ok: true,
  view: answersView(state),
  sent: true,
})

const row = (view: HcpAnswersView, answer: HcpAnswersChange) => (
  <HcpAnswersRow view={view} onChange={async () => answer} />
)

export const SCREEN_STATES: Record<string, () => React.ReactElement> = {
  'hcp-answers-off': () => row(answersView('off'), answersDone('on')),
  'hcp-answers-turn-on': () => row(answersView('off'), answersDone('on')),
  'hcp-answers-turned-on': () => row(answersView('off'), answersDone('on')),
  'hcp-answers-on': () => row(answersView('on'), answersDone('offForGood')),
  'hcp-answers-turn-off': () => row(answersView('on'), answersDone('offForGood')),
  'hcp-answers-turned-off': () => row(answersView('on'), answersDone('offForGood')),
  'hcp-answers-locked': () => row(answersView('offForGood'), answersDone('offForGood')),
  'hcp-answers-refused': () =>
    row(answersView('off'), {
      ok: false,
      refused: 'forbidden',
      view: answersView('off'),
      message: { key: 'AnswersRefused' },
    }),
  'hcp-answers-not-saved': () =>
    row(answersView('on'), {
      ok: false,
      notSaved: true,
      view: answersView('on'),
      message: { key: 'AnswersNotSaved' },
    }),
  'hcp-answers-unconfirmed-off': () => row(answersView('offForGood', { on: false }), answersDone('offForGood')),
}

export const WORD_SOURCES: WordSource[] = [HCP_ANSWERS_WORD_SOURCE]
