/**
 * "Add a credential", from an agent's details (§6, Alberto's wording of 2026-11-25; canvas frame 43; the 7.23 brief,
 * U23-a): title "Add a credential", body "Pick a credential to give to "<agent>".", one row per credential
 * `useGivableCredentials()` offers (its name, its issuer under it), and "Next", which goes on to "Keep it in" with this
 * agent already chosen (frame 42, then 44). With none: "You have no credentials to give."
 *
 * A view only, over the seam's result type (declared here as the brief gives it), tested with fakes; the hook is the
 * core lane's (K23-e). Only the credentials `useGivableCredential` would allow are listed (ruling 1's interim (a): the
 * ones the vault holds and can present). Nothing is drawn unless `isAgentRoomsEnabled()` (ruling 9's interim).
 *
 * @module connected-agents/screens/AddCredentialView
 */
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, View } from 'react-native'

import Button, { ButtonType } from '../../../components/buttons/Button'
import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { isAgentRoomsEnabled } from '../agentRoomsFlag'
import { AGENT_COLORS } from '../components/agentStyle'

import { onlyChoice, RadioRow, RAW } from './GiveCredentialPickView'

/** One credential of `useGivableCredentials()` (the 7.23 brief, "The seam"). */
export type GivableCredentialItem = { id: string; name: string; issuer: string }

export interface AddCredentialViewProps {
  agentName: string
  /** `useGivableCredentials()`. */
  credentials: GivableCredentialItem[]
  onNext: (credentialId: string) => void
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { padding: 16, gap: 12, paddingBottom: 24 },
  title: { fontFamily: 'SourceSans3-Bold', fontSize: 26, lineHeight: 32, color: AGENT_COLORS.text },
  line: { fontFamily: 'SourceSans3-Regular', fontSize: 18, lineHeight: 24, color: AGENT_COLORS.text },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D9D9DE',
    paddingHorizontal: 14,
  },
  footer: { padding: 16, borderTopWidth: 1, borderTopColor: '#E7E7E9' },
})

const AddCredentialView: React.FC<AddCredentialViewProps> = ({ agentName, credentials, onNext }) => {
  const { t } = useTranslation()
  // The owner's pick is state; the lone-credential default is worked out on each draw (a list that arrives late gets it).
  const [picked, setPicked] = useState<string>()
  if (!isAgentRoomsEnabled()) return null
  const credentialId = credentials.some((c) => c.id === picked) ? picked : onlyChoice(credentials)

  return (
    <View style={styles.screen} testID={testIdWithKey('AddCredential')}>
      <ScrollView contentContainerStyle={styles.body}>
        <ThemedText style={styles.title} accessibilityRole="header">
          {t('ConnectedAgents.AddACredential')}
        </ThemedText>
        {credentials.length === 0 ? (
          <ThemedText style={styles.line} testID={testIdWithKey('AddCredentialNone')}>
            {t('ConnectedAgents.NoCredentialsToGive')}
          </ThemedText>
        ) : (
          <>
            <ThemedText style={styles.line}>
              {t('ConnectedAgents.PickCredentialFor', { agent: agentName, ...RAW })}
            </ThemedText>
            <View style={styles.card} accessibilityRole="radiogroup">
              {credentials.map((c, i) => (
                <RadioRow
                  key={c.id}
                  label={c.name}
                  sub={c.issuer}
                  selected={c.id === credentialId}
                  first={i === 0}
                  onPress={() => setPicked(c.id)}
                  testID={testIdWithKey('AddCredentialRow')}
                />
              ))}
            </View>
          </>
        )}
      </ScrollView>
      {credentials.length === 0 ? null : (
        <View style={styles.footer}>
          <Button
            title={t('Global.Next')}
            buttonType={ButtonType.Primary}
            disabled={!credentialId}
            onPress={() => credentialId && onNext(credentialId)}
            testID={testIdWithKey('AddCredentialNext')}
            accessibilityLabel={t('Global.Next')}
          />
        </View>
      )}
    </View>
  )
}

export default AddCredentialView
