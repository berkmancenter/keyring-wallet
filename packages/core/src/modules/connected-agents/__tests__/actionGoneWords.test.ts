/**
 * An action on an agent whose record is gone says the press did nothing (the Claude2 case, approved 12-02): the line
 * keeps "no longer on this phone" and adds "so nothing changed", in each language. Read with the real locale files,
 * since a screen test's `t` returns keys.
 */
import i18next from 'i18next'

import en from '../../../localization/en/en.json'
import fr from '../../../localization/fr/fr.json'
import ptBr from '../../../localization/pt-br/pt-br.json'

const at = async (lng: string, resources: object) => {
  const i18n = i18next.createInstance()
  await i18n.init({ lng, resources: { [lng]: { translation: resources } }, interpolation: { escapeValue: false } })
  return i18n
}

describe('an action on an agent that is gone', () => {
  it.each([
    ['en', en, 'This agent is no longer on this phone, so nothing changed.'],
    ['fr', fr, "Cet agent n'est plus sur ce téléphone, donc rien n'a changé."],
    ['pt-BR', ptBr, 'Este agente não está mais neste celular, então nada mudou.'],
  ])('%s says the press changed nothing', async (lng, resources, words) => {
    expect((await at(lng, resources)).t('ConnectedAgents.ActionGone')).toBe(words)
  })
})
