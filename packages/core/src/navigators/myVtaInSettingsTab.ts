/**
 * "My VTA" opened from anywhere but Settings' own row (IN-1240): through the main stack to the Settings TAB, with
 * Settings' first screen under it (`initial: false`), so the tab bar shows and Back on My VTA's first screen reaches
 * Settings, exactly as when a person opens Settings, then My VTA.
 *
 * Before, every such route went to the main stack's own Settings stack (`Stacks.SettingStack`, mounted above the tabs),
 * with My VTA as that stack's only route. That stack hides My VTA's header (My VTA's own stack draws them), and a
 * nested stack's first screen takes its back only from a screen before it in the stack above, of which there was none:
 * no tab bar and no back, and on an iPhone no way out (a maintainer on 283.15, from the My Agent tab's "Open My VTA").
 *
 * `params` are My VTA's own: the screen of its stack to open over its home, as `{ screen, params, initial: false }`.
 * Left out, My VTA opens on its home.
 */
import type { NavigatorScreenParams } from '@react-navigation/native'

import { MyAgentStackParams, Screens, Stacks, TabStackParams, TabStacks } from '../types/navigators'

export type MyVtaInSettingsTab = { name: Stacks.TabStack; params: NavigatorScreenParams<TabStackParams> }

export function myVtaInSettingsTab(params?: object): MyVtaInSettingsTab {
  const myVta = params as NavigatorScreenParams<MyAgentStackParams> | undefined
  return {
    name: Stacks.TabStack,
    params: {
      screen: TabStacks.SettingStack,
      params: myVta
        ? { screen: Screens.MyVta, initial: false, params: myVta }
        : { screen: Screens.MyVta, initial: false },
    },
  }
}
