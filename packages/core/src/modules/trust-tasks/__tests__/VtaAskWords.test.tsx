/**
 * The short "Which VTA?" question in the app's own English words (the other screen tests read keys): the site's name
 * in curly quotes in the title, "this site" without quotes when it gave none, and "Details" closed until opened,
 * holding the line that says the name is not checked.
 */
import { act, fireEvent, render } from '@testing-library/react-native'
import i18next from 'i18next'
import React from 'react'

import { BasicAppContext } from '../../../../__tests__/helpers/app'
import en from '../../../localization/en/en.json'
import fr from '../../../localization/fr/fr.json'
import ptBr from '../../../localization/pt-br/pt-br.json'
import { testIdWithKey } from '../../../utils/testable'
import type { VtaAskPreview } from '../module/vtaAsk'
import { VtaAskFlow, type VtaAskSteps } from '../screens/VtaAsk'
import { VtaAskIds } from '../screens/VtaAsk.ids'

const i18n = i18next.createInstance()
const mockT = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (key: string, options?: Record<string, unknown>) => mockT(key, options) }),
}))
jest.mock('@bifold/credo-tsp-adapter', () => ({}))

// i18next's own default, stricter than the app's (which turns escaping off at init, localization/index.ts): values
// are escaped unless a call says otherwise, so the call's own flag is what passes these.
beforeAll(async () => {
  await i18n.init({ lng: 'en', fallbackLng: false, resources: { en: { translation: en } } })
})

const id = (key: string) => testIdWithKey(key)
const LINK = 'https://link.trustoverip.org/t#_from=did:peer:2.x&_id=XOcGXOQTCHb5iz4T2JD2RQ'
const PREVIEW: VtaAskPreview = { label: 'Test HCP site', didShort: 'did:peer:2.Ez6LSqnPsQ1h…', exp: 1_800_000_600 }

const show = async (preview: VtaAskPreview) => {
  const steps: VtaAskSteps = {
    preview: () => ({ kind: 'ready', preview }),
    answer: jest.fn(async () => ({ kind: 'sent' as const })),
    decline: jest.fn(async () => ({ kind: 'declined' })),
  }
  const tree = render(
    <BasicAppContext>
      <VtaAskFlow link={LINK} steps={steps} onClose={jest.fn()} />
    </BasicAppContext>
  )
  await act(async () => undefined)
  return tree
}

it('names the site in curly quotes, as written', async () => {
  const tree = await show(PREVIEW)
  expect(tree.getByTestId(id(VtaAskIds.title)).props.children).toBe('Let “Test HCP site” send you a request?')
  // A name with HTML's characters is shown as the site wrote it, never as &amp; and the like.
  const odd = await show({ ...PREVIEW, label: "Tom & Jerry's <site>" })
  expect(odd.getByTestId(id(VtaAskIds.title)).props.children).toBe("Let “Tom & Jerry's <site>” send you a request?")
})

it('says in one line what the site gets, then Continue and No thanks', async () => {
  const tree = await show(PREVIEW)
  expect(tree.getByText("It only gets your VTA's address. It can't see anything until you approve.")).toBeTruthy()
  expect(tree.getByText('Continue')).toBeTruthy()
  expect(tree.getByText('No thanks')).toBeTruthy()
  expect(tree.queryByText('Yes')).toBeNull()
})

it('control: with no name, "this site", without quotes', async () => {
  const tree = await show({ ...PREVIEW, label: undefined })
  expect(tree.getByTestId(id(VtaAskIds.title)).props.children).toBe('Let this site send you a request?')
})

it('keeps "Details" closed at first; opened, it says the name is not checked', async () => {
  const tree = await show(PREVIEW)
  expect(tree.getByText('Details')).toBeTruthy()
  expect(tree.queryByText('Is this name checked?')).toBeNull()
  expect(tree.queryByText('No. Anyone can type any name.')).toBeNull()
  await act(async () => {
    fireEvent.press(tree.getByTestId(id(VtaAskIds.detailsToggle)))
  })
  expect(tree.getByText('Is this name checked?')).toBeTruthy()
  expect(tree.getByText('No. Anyone can type any name.')).toBeTruthy()
})

it('every locale has the title with the name in quotes, and the no-name title without a name', () => {
  for (const words of [en, fr, ptBr]) {
    expect(words.VtaAsk.SendRequestTitle).toMatch(/[“«]\s?\{\{site\}\}\s?[”»]/)
    expect(words.VtaAsk.SendRequestTitleNoName).not.toContain('{{')
  }
})
