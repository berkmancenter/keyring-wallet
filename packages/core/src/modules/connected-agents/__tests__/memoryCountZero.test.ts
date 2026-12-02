/**
 * An empty memory reads "Empty", not "0 items" (Alberto's first live run, F9, approved 12-01): i18next's `_zero` form of
 * the two count keys, read with the real locale files, since a screen test's `t` returns keys.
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

describe('an empty memory', () => {
  it.each([
    ['en', en, 'Empty', 'Empty, changed 24 November'],
    ['fr', fr, 'Vide', 'Vide, modifiée le 24 November'],
    ['pt-BR', ptBr, 'Vazia', 'Vazia, alterada em 24 November'],
  ])('%s says it is empty, with and without the last change', async (lng, resources, bare, dated) => {
    const i18n = await at(lng, resources)
    expect(i18n.t('ConnectedAgents.MemoryCountNoDate', { count: 0 })).toBe(bare)
    expect(i18n.t('ConnectedAgents.MemoryCount', { count: 0, date: '24 November' })).toBe(dated)
  })

  it('CONTROL: one item and many keep their counts', async () => {
    const i18n = await at('en', en)
    expect(i18n.t('ConnectedAgents.MemoryCountNoDate', { count: 1 })).toBe('1 item')
    expect(i18n.t('ConnectedAgents.MemoryCountNoDate', { count: 3 })).toBe('3 items')
    expect(i18n.t('ConnectedAgents.MemoryCount', { count: 3, date: '24 November' })).toBe(
      '3 items, changed 24 November'
    )
  })
})
