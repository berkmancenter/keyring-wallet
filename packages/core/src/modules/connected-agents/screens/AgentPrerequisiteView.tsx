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
 *   by joining a community or by bringing back the identities its VTA holds (finding 8: the form spun on "checking");
 * - `personasUnread`: the phone's personas could not be read, so whether it holds one is unknown. It says it could not
 *   check, never that one is missing, and offers to check again.
 */
export type AgentPrerequisite = 'noVta' | 'noPersona' | 'personasUnread' | 'addingVta'

export interface AgentPrerequisiteViewProps {
  kind: AgentPrerequisite
  /** Opens Settings' "My VTA", where a VTA is linked and a community is joined or brought back. Left out, no button. */
  onOpenMyVta?: () => void
  /**
   * With `noPersona`: opens joining a community, the button's first way on (IN-1213: "Open My VTA" alone was a dead
   * end there). "Open My VTA" stays under it, for bringing back the communities the VTA already holds. Left out, the
   * case keeps "Open My VTA" alone.
   */
  onJoinCommunity?: () => void
  /**
   * With `addingVta`: the VTA being left, by its name, when known (the phone's only one). Without it the body says
   * only that an add is under way.
   */
  vtaName?: string
  /** With `personasUnread`: reads the personas again. Left out, no button. */
  onCheckAgain?: () => void
}

const WORDS: Record<AgentPrerequisite, { title: string; body: string; icon: string }> = {
  noVta: { title: 'ConnectedAgents.NoVtaTitle', body: 'ConnectedAgents.NoVtaBody', icon: 'link-variant' },
  noPersona: {
    title: 'ConnectedAgents.NoPersonaTitle',
    body: 'ConnectedAgents.NoPersonaBody',
    icon: 'account-group-outline',
  },
  personasUnread: {
    title: 'ConnectedAgents.PersonasUnreadTitle',
    body: 'ConnectedAgents.PersonasUnreadBody',
    icon: 'help-circle-outline',
  },
  // WJR2-5FZ8: another VTA is being added, so the one before is current no more; not a phone with no VTA.
  addingVta: { title: 'VtaLink.AddingAgent', body: 'VtaLink.AddingElsewhereBodyNoName', icon: 'link-variant' },
}

const TEST_IDS: Record<AgentPrerequisite, string> = {
  addingVta: 'AgentAddingVta',
  noVta: 'AgentNoVta',
  noPersona: 'AgentNoPersona',
  personasUnread: 'AgentPersonasUnread',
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
 * In place of an agent screen that cannot work yet: what is missing, why, and the one way on: "Open My VTA", or for a
 * read that failed, "Check again". Never a spinner and never blank: either would read as "wait", and waiting changes
 * nothing here.
 */
const AgentPrerequisiteView: React.FC<AgentPrerequisiteViewProps> = ({
  kind,
  onOpenMyVta,
  onJoinCommunity,
  onCheckAgain,
  vtaName,
}) => {
  const { t } = useTranslation()
  const words = WORDS[kind]
  // Adding another VTA, with the one before known by name: its named body (eb: body and button on one branch).
  const body = kind === 'addingVta' && vtaName ? 'VtaLink.AddingElsewhereBody' : words.body
  return (
    <View style={styles.screen} testID={testIdWithKey(TEST_IDS[kind])}>
      <Icon name={words.icon} size={48} color={AGENT_COLORS.primary} style={styles.icon} accessibilityElementsHidden />
      <ThemedText style={styles.title} accessibilityRole="header">
        {t(words.title)}
      </ThemedText>
      <ThemedText style={styles.body}>
        {t(body, { menu: t('Screens.Settings'), name: vtaName, interpolation: { escapeValue: false } })}
      </ThemedText>
      {kind === 'personasUnread' ? (
        onCheckAgain ? (
          <Button
            title={t('ConnectedAgents.CheckAgain')}
            buttonType={ButtonType.Primary}
            onPress={onCheckAgain}
            testID={testIdWithKey('AgentCheckAgain')}
            accessibilityLabel={t('ConnectedAgents.CheckAgain')}
          />
        ) : null
      ) : (
        <>
          {kind === 'noPersona' && onJoinCommunity ? (
            <Button
              title={t('ConnectedAgents.JoinCommunity')}
              buttonType={ButtonType.Primary}
              onPress={onJoinCommunity}
              testID={testIdWithKey('AgentNoPersonaJoin')}
              accessibilityLabel={t('ConnectedAgents.JoinCommunity')}
            />
          ) : null}
          {onOpenMyVta ? (
            <Button
              title={t('ConnectedAgents.OpenMyVta')}
              buttonType={kind === 'noPersona' && onJoinCommunity ? ButtonType.Tertiary : ButtonType.Primary}
              onPress={onOpenMyVta}
              testID={testIdWithKey('AgentOpenMyVta')}
              accessibilityLabel={t('ConnectedAgents.OpenMyVta')}
            />
          ) : null}
        </>
      )}
    </View>
  )
}

export default AgentPrerequisiteView
