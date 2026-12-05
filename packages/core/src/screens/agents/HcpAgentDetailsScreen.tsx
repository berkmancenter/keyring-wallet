/**
 * An HCP agent's details (agent-connect plan §6 "HCP lane screens", §7.27; backlog 5 part 5, HCP-DET):
 * `HcpAgentDetailsView` over `useHcpConnections()`, `useHcpActions()` and `useHcpAnswers()`. A container only: it
 * reads hooks and passes props.
 *
 * - Opens from a tap on an HCP card in "AI agents", and from Done's "See details" at the end of `HcpConnect`.
 * - Revoke opens `HcpRevokeSheet` over `useHcpActions().revoke`, as the list's Revoke does; after it the listing is
 *   read again, so the details show the revoke's status line. While the details are open, a revoked connection's
 *   notice is polled (`HcpNoticePoll`, as on the list), so its line moves from "Telling…" to "was told at <time>".
 * - "What it saw" opens `HcpWhatItSaw` (frame 53), as the same action on the list row does (frame 52).
 * - "Answers other people" is `HcpAnswersRow` over `useHcpAnswers()`: drawn only for a connection whose grant names a
 *   Client Operator id, since the directive applies to the operator, and only when the VTA lists the task it sends,
 *   `hcp/directives/set/0.1` (`useHcpTaskServed`). While that list is read, or when it cannot be read, the row is hidden.
 * - The listing is read again on each return to this screen.
 *
 * Registered only when `isHcpEnabled()` (`MyAgentStack.tsx`), which is also when `ConnectedAgentsRoot` mounts the HCP
 * ports this screen's hooks need.
 */
import type { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Modal } from 'react-native'

import {
  hcpAnswersTarget,
  useHcpActions,
  useHcpAnswers,
  useHcpConnections,
} from '../../modules/connected-agents/hcp/hooks'
import { HCP_DIRECTIVES_SET } from '../../modules/connected-agents/hcp/answersOn/directive'
import HcpAgentDetailsView from '../../modules/connected-agents/hcp/screens/HcpAgentDetailsView'
import { hcpHandle } from '../../modules/connected-agents/hcp/status'
import HcpRevokeSheet from '../../modules/connected-agents/hcp/screens/HcpRevokeSheet'
import { hcpLanguageOf } from '../../modules/connected-agents/hcp/screens/useHcpCopy'
import { useHcpTaskServed } from '../../modules/connected-agents/hcp/useHcpTaskServed'
import { MyAgentStackParams, Screens } from '../../types/navigators'

import { formatAgentTime } from './AgentDetailsScreen'
import HcpNoticePoll from './HcpNoticePoll'

type HcpAgentDetailsScreenProps = StackScreenProps<MyAgentStackParams, Screens.HcpAgentDetails>

const HcpAgentDetailsScreen: React.FC<HcpAgentDetailsScreenProps> = ({ navigation, route }) => {
  const { i18n } = useTranslation()
  const { connections, loading, refresh } = useHcpConnections()
  const actions = useHcpActions()
  const [revoking, setRevoking] = useState(false)
  const id = route.params.connectionId
  const connection = connections.find((c) => hcpHandle(c) === id)
  // The hook reads the target by its fields, so a new record object from each listing read does not read it again.
  const answers = useHcpAnswers(hcpAnswersTarget(connection), hcpLanguageOf(i18n?.language ?? 'en'))
  const answersOnOffered = useHcpTaskServed(HCP_DIRECTIVES_SET)

  // Read again on each return (the connection and its "Answers on" view); the first focus is the mount's own read.
  const reloadAnswers = answers.reload
  const focused = useRef(false)
  useEffect(
    () =>
      navigation.addListener('focus', () => {
        if (focused.current) {
          void refresh()
          reloadAnswers()
        }
        focused.current = true
      }),
    [navigation, refresh, reloadAnswers]
  )

  const close = useCallback(() => {
    setRevoking(false)
    void refresh()
  }, [refresh])

  if (!connection) return loading ? <ActivityIndicator style={{ marginTop: 32 }} /> : null

  return (
    <>
      <HcpAgentDetailsView
        connection={connection}
        now={new Date()}
        formatTime={(iso) => formatAgentTime(Date.parse(iso))}
        onRevoke={() => setRevoking(true)}
        onWhatItSaw={() =>
          navigation.navigate(Screens.HcpWhatItSaw, { id: hcpHandle(connection), name: connection.name })
        }
        answers={answers.view ? { view: answers.view, onChange: answers.change } : undefined}
        answersOnOffered={answersOnOffered}
      />
      {connection.revokedAt ? (
        <HcpNoticePoll key={hcpHandle(connection)} id={hcpHandle(connection)} onChange={refresh} />
      ) : null}
      {revoking ? (
        <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
          <HcpRevokeSheet
            name={connection.name}
            onRevoke={() => actions.revoke(hcpHandle(connection))}
            onKeep={close}
            onDone={close}
          />
        </Modal>
      ) : null}
    </>
  )
}

export default HcpAgentDetailsScreen
