import React from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import Button, { ButtonType } from '../../../components/buttons/Button'
import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { AGENT_COLORS } from '../components/agentStyle'

/**
 * What agent connect needs before it can do anything, when the phone lacks it:
 * - `noVta`: no VTA is administered by this phone, so no agent screen has services to draw from (the 7.11 walk,
 *   companion 2026-11-28-al-2, finding 3: the screen was blank);
 * - `noPersona`: a VTA is linked, but the phone holds no persona, and an agent acts for one (§3.4). A phone gets one
 *   by joining a community or by bringing back the identities its VTA holds (finding 8: the form spun on "checking").
 */
export type AgentPrerequisite = 'noVta' | 'noPersona'

export interface AgentPrerequisiteViewProps {
  kind: AgentPrerequisite
  /** Opens Settings' "My VTA", where a VTA is linked and a community is joined or brought back. Left out, no button. */
  onOpenMyVta?: () => void
}

const WORDS: Record<AgentPrerequisite, { title: string; body: string; icon: string }> = {
  noVta: { title: 'ConnectedAgents.NoVtaTitle', body: 'ConnectedAgents.NoVtaBody', icon: 'link-variant' },
  noPersona: {
    title: 'ConnectedAgents.NoPersonaTitle',
    body: 'ConnectedAgents.NoPersonaBody',
    icon: 'account-group-outline',
  },
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: 24, gap: 16, justifyContent: 'center' },
  icon: { alignSelf: 'center' },
  title: {
    fontFamily: 'SourceSans3-Bold',
    fontSize: 22,
    lineHeight: 28,
    color: AGENT_COLORS.text,
    textAlign: 'center',
  },
  body: {
    fontFamily: 'SourceSans3-Regular',
    fontSize: 17,
    lineHeight: 24,
    color: AGENT_COLORS.text,
    textAlign: 'center',
  },
})

/**
 * In place of an agent screen that cannot work yet: what is missing, why, and the one way on, "Open My VTA". Never a
 * spinner and never blank: either would read as "wait", and waiting changes nothing here.
 */
const AgentPrerequisiteView: React.FC<AgentPrerequisiteViewProps> = ({ kind, onOpenMyVta }) => {
  const { t } = useTranslation()
  const words = WORDS[kind]
  return (
    <View style={styles.screen} testID={testIdWithKey(kind === 'noVta' ? 'AgentNoVta' : 'AgentNoPersona')}>
      <Icon name={words.icon} size={48} color={AGENT_COLORS.primary} style={styles.icon} accessibilityElementsHidden />
      <ThemedText style={styles.title} accessibilityRole="header">
        {t(words.title)}
      </ThemedText>
      <ThemedText style={styles.body}>{t(words.body, { menu: t('Screens.Settings') })}</ThemedText>
      {onOpenMyVta ? (
        <Button
          title={t('ConnectedAgents.OpenMyVta')}
          buttonType={ButtonType.Primary}
          onPress={onOpenMyVta}
          testID={testIdWithKey('AgentOpenMyVta')}
          accessibilityLabel={t('ConnectedAgents.OpenMyVta')}
        />
      ) : null}
    </View>
  )
}

export default AgentPrerequisiteView
