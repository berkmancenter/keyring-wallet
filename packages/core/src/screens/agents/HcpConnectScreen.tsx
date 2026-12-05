/**
 * "Connect an agent" on the HCP lane (agent-connect plan §7.27; backlog 2 R1's `HcpConnectScreen`; backlog 4 part 5,
 * HCP-R): `HcpConnectFlowView` over `useHcpApproveFlow()`, started with `route.params.link` (the link "AI agents"'
 * scanner read) and the name the person gives. A container only: it reads hooks and passes props.
 *
 * - A link that is not an HCP connect link (`readHcpConnectLink`) is handed to the base connect (`ConnectAgent`, 283.9),
 *   before anything is sent or started here: a base pairing code goes on there, and anything else is the base path's
 *   "not a pairing code".
 * - Then the name: the person names the agent (the name is Keyring's, never the request's; companion finding 6, step
 *   2). The flow starts once with that name and the link.
 * - From then on the flow's state picks the view (`HcpConnectFlowView`). Approve asks the owner to confirm with face,
 *   fingerprint or passcode (`askOwner`, which runs `confirmOwner`: the same check as the base path's Approve).
 * - The wait for the agent's request says so after 30 s, with "Try again" (`HcpConnectFlowView`). Try again starts the
 *   flow again if it never got past its start (a read it needed failed), and otherwise asks the VTA connection to
 *   reconnect now, as Requests' "Try again" does (`vtaAgent.tryAgainNow`): the request reaches the phone through it.
 *   Already online, that sends nothing, and the flow simply keeps waiting.
 * - Approve names the phone's own lock (`ownerLockKind`: "Approve with Face ID"), read once when the screen opens.
 * - The approve screen's "Only continue if…" warning goes under Details only when `route.params.fromOwnScan` is true,
 *   which only the AI agents camera sets (`openConnectFor`). Opened from Requests (`{ link }` alone), a pasted link, or a
 *   link from outside, it stays on the main screen.
 * - Cancel, Decline, Close, and the flow's `cancelled` all go back to "AI agents". "See details" on Done opens the new
 *   connection's details (`HcpAgentDetails`) in place of this screen, as the base path's "See details" does, so Back
 *   from the details is the list (backlog 5 part 5).
 *
 * Registered only when `isHcpEnabled()` (`MyAgentStack.tsx`), which is also when `ConnectedAgentsRoot` mounts the
 * HCP ports this screen's hook needs.
 */
import { useAgent } from '@bifold/react-hooks'
import { HeaderHeightContext } from '@react-navigation/elements'
import type { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, TextInput, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'

import Button, { ButtonType } from '../../components/buttons/Button'
import { ThemedText } from '../../components/texts/ThemedText'
import { useConnectRunning } from '../../modules/connected-agents/agentCodeHooks'
import { readHcpConnectLink } from '../../modules/connected-agents/hcp/connectLink'
import { useHcpApproveFlow } from '../../modules/connected-agents/hcp/hooks'
import HcpConnectFlowView from '../../modules/connected-agents/hcp/screens/HcpConnectFlowView'
import { ownerLockKind, type OwnerLockKind } from '../../modules/trust-tasks/module/ownerConfirm'
import { vtaAgent } from '../../modules/trust-tasks/module/vtaAgent'
import { useMeasuredKeyboardOffset } from '../../modules/trust-tasks/screens/keyboardOffset'
import { MyAgentStackParams, Screens } from '../../types/navigators'
import { testIdWithKey } from '../../utils/testable'

import { askOwner, formatAgentTime } from './AgentDetailsScreen'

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
export const HcpNameStep: React.FC<{ onContinue: (name: string) => void; onCancel: () => void }> = ({
  onContinue,
  onCancel,
}) => {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const given = name.trim()
  // The field is focused at once, and the keyboard covered Continue (Alberto, 15:22 screenshot). The base connect's
  // steps (#1391, #1408): keyboard-controller's view lifts the bar by the keyboard's overlap, from where the view sits
  // on screen, measured (the header height a screen is told can leave out the status bar).
  const keyboard = useMeasuredKeyboardOffset(useContext(HeaderHeightContext) ?? 0)
  return (
    <KeyboardAvoidingView
      ref={keyboard.ref}
      onLayout={keyboard.onLayout}
      style={styles.screen}
      behavior="padding"
      keyboardVerticalOffset={keyboard.offset}
      testID={testIdWithKey('HcpConnectName')}
    >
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
    </KeyboardAvoidingView>
  )
}

/**
 * A code that is not an HCP connect link (283.9, C12's one entry): handed to the base connect, in this screen's place,
 * where its own checks say what it is (a pairing code goes on; anything else is "not a pairing code" there). Before,
 * this screen refused every base pairing code as "not a code for connecting an agent".
 */
const HandOffToBase: React.FC<{ navigation: HcpConnectScreenProps['navigation']; code: string }> = ({
  navigation,
  code,
}) => {
  useEffect(() => {
    navigation.replace(Screens.ConnectAgent, { link: code })
  }, [navigation, code])
  return null
}

/** The flow's states in which it is under way; any other has ended. */
const HCP_RUNNING: ReadonlySet<string> = new Set(['idle', 'waiting', 'numberEntry', 'approve', 'approving'])

const HcpConnectScreen: React.FC<HcpConnectScreenProps> = ({ navigation, route }) => {
  const { t } = useTranslation()
  const flow = useHcpApproveFlow()
  const { agent } = useAgent()
  const link = useMemo(() => readHcpConnectLink(route.params.link), [route.params.link])
  const [name, setName] = useState<string | undefined>()
  // The lock Approve names; until it is read (or where it cannot be named), "Approve".
  const [lockKind, setLockKind] = useState<OwnerLockKind>('unknown')
  useEffect(() => {
    let live = true
    void ownerLockKind()
      .then((kind) => live && setLockKind(kind))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  const { state } = flow
  // Only while it runs: a code that arrives meanwhile does not take its place (agentCode.ts).
  useConnectRunning(link !== undefined && (name === undefined || HCP_RUNNING.has(state.state)))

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

  // "Try again" on a wait that has shown too long. Still idle, the start never got as far as waiting: start again.
  // Waiting, the request comes through the VTA connection: reconnect it now if it is down.
  const tryAgain = useCallback(() => {
    if (state.state === 'idle' && link && name !== undefined) {
      void flow.start({ name, link }).catch(() => undefined)
      return
    }
    if (agent) void vtaAgent.tryAgainNow(agent).catch(() => undefined)
  }, [state.state, flow, link, name, agent])

  // The end of the grant, for Done's "Connected until": the `hcpGrantTerm` effect's `expiresAt` (#1130's view model),
  // the same instant the record keeps.
  const until = state.state === 'approved' ? formatAgentTime(Date.parse(state.view.expiresAt)) : ''

  // The base path's owner confirmation (`askOwner`: face, fingerprint or passcode); the prompt carries Approve's title.
  const confirm = useMemo(() => askOwner(t, t('ConnectedAgents.ApproveTitle', { name: name ?? '' })), [name, t])

  if (!link) return <HandOffToBase navigation={navigation} code={route.params.link} />
  if (name === undefined) return <HcpNameStep onContinue={onName} onCancel={back} />

  return (
    <HcpConnectFlowView
      state={state}
      name={name}
      until={until}
      formatTime={(iso) => formatAgentTime(Date.parse(iso))}
      confirm={confirm}
      onApprove={() => void flow.approve().catch(() => undefined)}
      onSubmitNumber={(digits) => void flow.typeNumber(digits).catch(() => undefined)}
      onCancel={() => void flow.cancel().catch(() => undefined)}
      onClose={back}
      onTryAgain={tryAgain}
      fromOwnScan={route.params.fromOwnScan === true}
      lockKind={lockKind}
      onSeeDetails={() =>
        state.state === 'approved'
          ? navigation.replace(Screens.HcpAgentDetails, { connectionId: state.view.clientVid, name })
          : back()
      }
    />
  )
}

export default HcpConnectScreen
