/**
 * "Connect an agent" on the HCP lane (agent-connect plan §7.27; backlog 2 R1's `HcpConnectScreen`; backlog 4 part 5,
 * HCP-R): `HcpConnectFlowView` over `useHcpApproveFlow()`, started with `route.params.link` (the link "AI agents"'
 * scanner read) and the name the person gives. A container only: it reads hooks and passes props.
 *
 * - A link that is not an HCP connect link (`readHcpConnectLink`) ends here as the base path's "not a pairing code",
 *   before anything is sent or started.
 * - Then the name: the person names the agent (the name is Keyring's, never the request's; companion finding 6, step
 *   2). The flow starts once with that name and the link.
 * - From then on the flow's state picks the view (`HcpConnectFlowView`). Approve asks for the phone's face or
 *   fingerprint check (the same biometric `confirm` as the base path's Approve).
 * - Cancel, Close, and the flow's `cancelled` all go back to "AI agents". "See details" on Done opens the new
 *   connection's details (`HcpAgentDetails`) in place of this screen, as the base path's "See details" does, so Back
 *   from the details is the list (backlog 5 part 5).
 *
 * Registered only when `isHcpEnabled()` (`MyAgentStack.tsx`), which is also when `ConnectedAgentsRoot` mounts the
 * HCP ports this screen's hook needs.
 */
import type { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, TextInput, View } from 'react-native'

import Button, { ButtonType } from '../../components/buttons/Button'
import { ThemedText } from '../../components/texts/ThemedText'
import { readHcpConnectLink } from '../../modules/connected-agents/hcp/connectLink'
import { useHcpApproveFlow } from '../../modules/connected-agents/hcp/hooks'
import HcpConnectFlowView from '../../modules/connected-agents/hcp/screens/HcpConnectFlowView'
import ConnectFailureView from '../../modules/connected-agents/screens/ConnectFailureView'
import { MyAgentStackParams, Screens } from '../../types/navigators'
import { testIdWithKey } from '../../utils/testable'

import { askBiometric, formatAgentTime } from './AgentDetailsScreen'

type HcpConnectScreenProps = StackScreenProps<MyAgentStackParams, Screens.HcpConnect>

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { padding: 16, gap: 12 },
  label: { fontFamily: 'SourceSans3-Bold', fontSize: 19, lineHeight: 24 },
  input: {
    borderWidth: 1,
    borderColor: '#B9B9C0',
    borderRadius: 10,
    paddingHorizontal: 12,
    minHeight: 48,
    fontSize: 18,
  },
  bar: { padding: 16, gap: 12, borderTopWidth: 1, borderTopColor: '#E7E7E9' },
})

/**
 * The name step: "Name this agent", the field and "Continue" (the base name step's words, `ConnectAgentForm`; the HCP
 * lane has no frame of its own for it, and no memory picker: an HCP agent's memories are the VTA's `vta-hcp` ones).
 */
const HcpNameStep: React.FC<{ onContinue: (name: string) => void; onCancel: () => void }> = ({
  onContinue,
  onCancel,
}) => {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const given = name.trim()
  return (
    <View style={styles.screen} testID={testIdWithKey('HcpConnectName')}>
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <ThemedText style={styles.label} accessibilityRole="header">
          {t('ConnectedAgents.NameThisAgent')}
        </ThemedText>
        <TextInput
          style={styles.input}
          value={name}
          onChangeText={setName}
          autoFocus
          accessibilityLabel={t('ConnectedAgents.NameThisAgent')}
          testID={testIdWithKey('HcpConnectNameField')}
        />
      </ScrollView>
      <View style={styles.bar}>
        <Button
          title={t('Global.Continue')}
          buttonType={ButtonType.Primary}
          disabled={!given}
          onPress={() => given && onContinue(given)}
          testID={testIdWithKey('HcpConnectNameContinue')}
          accessibilityLabel={t('Global.Continue')}
        />
        <Button
          title={t('Global.Cancel')}
          buttonType={ButtonType.Secondary}
          onPress={onCancel}
          testID={testIdWithKey('HcpConnectNameCancel')}
          accessibilityLabel={t('Global.Cancel')}
        />
      </View>
    </View>
  )
}

const HcpConnectScreen: React.FC<HcpConnectScreenProps> = ({ navigation, route }) => {
  const { t } = useTranslation()
  const flow = useHcpApproveFlow()
  const link = useMemo(() => readHcpConnectLink(route.params.link), [route.params.link])
  const [name, setName] = useState<string | undefined>()
  const { state } = flow

  const back = useCallback(() => navigation.navigate(Screens.AiAgents), [navigation])
  useEffect(() => {
    if (state.state === 'cancelled') back()
  }, [state.state, back])

  // One start per screen: the flow takes one scan.
  const started = useRef(false)
  const onName = useCallback(
    (given: string) => {
      if (!link || started.current) return
      started.current = true
      setName(given)
      void flow.start({ name: given, link }).catch(() => undefined)
    },
    [flow, link]
  )

  // The end of the grant, for Done's "Connected until": read once, when the approval comes back.
  const approvedAt = useRef<number | undefined>(undefined)
  if (state.state === 'approved' && approvedAt.current === undefined) approvedAt.current = Date.now()
  const until =
    state.state === 'approved' && approvedAt.current !== undefined
      ? formatAgentTime(approvedAt.current + state.view.expiresInSeconds * 1000)
      : ''

  // The base path's biometric ask; its description is the "own terminal" line, which names no time the HCP grant
  // term might not match.
  const confirm = useMemo(
    () =>
      askBiometric(name ?? '', link?.threadId ?? '', {
        title: t('ConnectedAgents.ApproveTitle', { name: name ?? '' }),
        description: t('ConnectedAgents.ApproveOwnTerminal'),
      }),
    [name, link, t]
  )

  if (!link) return <ConnectFailureView end="not-a-pairing-code" onClose={back} />
  if (name === undefined) return <HcpNameStep onContinue={onName} onCancel={back} />

  return (
    <HcpConnectFlowView
      state={state}
      name={name}
      until={until}
      confirm={confirm}
      onApprove={() => void flow.approve().catch(() => undefined)}
      onSubmitNumber={(digits) => void flow.typeNumber(digits).catch(() => undefined)}
      onCancel={() => void flow.cancel().catch(() => undefined)}
      onClose={back}
      onSeeDetails={() =>
        state.state === 'approved'
          ? navigation.replace(Screens.HcpAgentDetails, { connectionId: state.view.clientVid, name })
          : back()
      }
    />
  )
}

export default HcpConnectScreen
