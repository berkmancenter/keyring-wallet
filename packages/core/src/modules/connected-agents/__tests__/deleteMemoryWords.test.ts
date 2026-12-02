/**
 * A memory's delete is not read as the agent's Revoke (Alberto's first live run, F12, approved 12-01): the button says
 * "Delete memory", and the English body says the items are "in it", since "it remembers" read as the agent. Read with
 * the real locale files, since a screen test's `t` returns keys.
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

describe('deleting a memory', () => {
  it.each([
    ['en', en, 'Delete memory'],
    ['fr', fr, 'Supprimer la mémoire'],
    ['pt-BR', ptBr, 'Excluir memória'],
  ])('%s names the memory on the button', async (lng, resources, word) => {
    expect((await at(lng, resources)).t('ConnectedAgents.Delete')).toBe(word)
  })

  it('says the items are in the memory, with and without agents', async () => {
    const i18n = await at('en', en)
    expect(i18n.t('ConnectedAgents.DeleteMemoryBody', { count: 2, agents: 'Notes helper' })).toBe(
      "This destroys the 2 items in it and removes the memory from Notes helper. This can't be undone."
    )
    expect(i18n.t('ConnectedAgents.DeleteMemoryBodyNoAgents', { count: 1 })).toBe(
      "This destroys the 1 item in it. This can't be undone."
    )
    // Control: the agent's own act keeps its word.
    expect(i18n.t('ConnectedAgents.Revoke')).toBe('Revoke')
  })
})
