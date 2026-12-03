/**
 * IN-1247 (a tester, Alberto's pick "Rename to Settings"): the last tab, and the screen it opens, read "Settings", not
 * "Menu". One key says it everywhere: `Screens.Settings`, which the wallet overrides over bifold's ("Profile"). It is
 * the tab's label and accessibility label, the Settings screen's title, the header's settings button, and the place
 * the agent screens send a person ("Link it in {{menu}}, under My VTA").
 */
import en from '../../src/localization/en'
import fr from '../../src/localization/fr'
import ptBr from '../../src/localization/pt-br'

type Tree = { [key: string]: string | Tree }
const leaves = (tree: unknown, prefix = ''): [string, string][] =>
  Object.entries(tree as Tree).flatMap(([key, value]) =>
    typeof value === 'string' ? [[`${prefix}${key}`, value] as [string, string]] : leaves(value, `${prefix}${key}.`)
  )
const settingsOf = (tree: unknown): unknown => ((tree as Tree).Screens as Tree | undefined)?.Settings

describe('the Settings tab is called Settings (IN-1247)', () => {
  it.each([
    ['en', en, 'Settings'],
    ['fr', fr, 'Réglages'],
    ['pt-br', ptBr, 'Configurações'],
  ])('%s: Screens.Settings is %s', (_code, tree, word) => {
    expect(settingsOf(tree)).toBe(word)
  })

  it('no language still calls it "Menu"', () => {
    for (const tree of [en, fr, ptBr]) expect(settingsOf(tree)).not.toBe('Menu')
  })

  // The review found five sentences that still sent people to "the menu" in words (bifold's Biometry.ConfirmPinNote,
  // ConfirmPinUnavailable, Scan.UnknownCodeUseAddress, VtaLink.FailedNotAnAgent, CreateAgent.BackupScanThisBody).
  // `{{menu}}` is the tab's word, filled in, so it is left out.
  it.each(['en', 'fr', 'pt-br'])('%s: no sentence, bifold\'s or the wallet\'s, sends anyone to a "menu"', (code) => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const bifold = require(`../../../packages/core/src/localization/${code}/${code}.json`)
    const wallet = { en, fr, 'pt-br': ptBr }[code]
    const menus = [...leaves(bifold), ...leaves(wallet)].filter(([, value]) =>
      /\bmen[uú]\b/i.test(value.replace(/\{\{menu\}\}/g, ''))
    )
    expect(menus).toEqual([])
  })

  it('control: the check finds a sentence that still says it', () => {
    const menus = leaves({ A: { Note: "Biometric Unlock is off in Keyring's Menu." } }).filter(([, value]) =>
      /\bmen[uú]\b/i.test(value.replace(/\{\{menu\}\}/g, ''))
    )
    expect(menus).toHaveLength(1)
  })

  it("control: bifold's own word under it is untouched (the wallet's override wins, as before)", () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const bifoldEn = require('../../../packages/core/src/localization/en/en.json')
    expect(settingsOf(bifoldEn)).toBe('Profile')
  })
})
