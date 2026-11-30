/**
 * An HCP agent's details (agent-connect plan §6 "HCP lane screens", §7.27; backlog 5 part 5, HCP-DET):
 * `HcpAgentDetailsView` over `useHcpConnections()` and `useHcpActions()`. A container only: it reads hooks and passes
 * props.
 *
 * - Opens from a tap on an HCP card in "AI agents", and from Done's "See details" at the end of `HcpConnect`.
 * - Revoke opens `HcpRevokeSheet` over `useHcpActions().revoke`, as the list's Revoke does; after it the listing is
 *   read again, so the details show the revoke's status line.
 * - "New memory", under "What <name> remembers", opens `HcpNewMemoryView` in a sheet over `useHcpActions().newMemory`,
 *   in the app's language. Saved, the sheet closes.
 * - The listing is read again on each return to this screen.
 *
 * Registered only when `isHcpEnabled()` (`MyAgentStack.tsx`), which is also when `ConnectedAgentsRoot` mounts the HCP
 * ports this screen's hooks need.
 */
import type { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Modal } from 'react-native'

import { useHcpActions, useHcpConnections } from '../../modules/connected-agents/hcp/hooks'
import type { HcpMemoryLanguage } from '../../modules/connected-agents/hcp/newMemory'
import HcpAgentDetailsView from '../../modules/connected-agents/hcp/screens/HcpAgentDetailsView'
import HcpNewMemoryView from '../../modules/connected-agents/hcp/screens/HcpNewMemoryView'
import HcpRevokeSheet from '../../modules/connected-agents/hcp/screens/HcpRevokeSheet'
import { hcpLanguageOf } from '../../modules/connected-agents/hcp/screens/useHcpCopy'
import { MyAgentStackParams, Screens } from '../../types/navigators'

import { formatAgentTime } from './AgentDetailsScreen'

type HcpAgentDetailsScreenProps = StackScreenProps<MyAgentStackParams, Screens.HcpAgentDetails>

/** The memory's language tag (`HcpMemoryLanguage`) for the app's language, as the HCP copy picks its language. */
export function hcpMemoryLanguageOf(language: string): HcpMemoryLanguage {
  const lang = hcpLanguageOf(language)
  return lang === 'ptBr' ? 'pt-BR' : lang
}

const HcpAgentDetailsScreen: React.FC<HcpAgentDetailsScreenProps> = ({ navigation, route }) => {
  const { i18n } = useTranslation()
  const { connections, loading, refresh } = useHcpConnections()
  const actions = useHcpActions()
  const [sheet, setSheet] = useState<'revoke' | 'newMemory' | undefined>()
  const id = route.params.connectionId

  // Read again on each return; the first focus is the mount's own read.
  const focused = useRef(false)
  useEffect(
    () =>
      navigation.addListener('focus', () => {
        if (focused.current) void refresh()
        focused.current = true
      }),
    [navigation, refresh]
  )

  const close = useCallback(() => {
    setSheet(undefined)
    void refresh()
  }, [refresh])
  const save = useCallback(
    (text: string) =>
      actions.newMemory({ text, language: hcpMemoryLanguageOf(i18n?.language ?? 'en'), now: new Date() }),
    [actions, i18n?.language]
  )

  const connection = connections.find((c) => c.id === id)
  if (!connection) return loading ? <ActivityIndicator style={{ marginTop: 32 }} /> : null

  return (
    <>
      <HcpAgentDetailsView
        connection={connection}
        now={new Date()}
        formatTime={(iso) => formatAgentTime(Date.parse(iso))}
        onNewMemory={() => setSheet('newMemory')}
        onRevoke={() => setSheet('revoke')}
      />
      {sheet === 'revoke' ? (
        <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
          <HcpRevokeSheet
            name={connection.name}
            onRevoke={() => actions.revoke(connection.id)}
            onKeep={close}
            onDone={close}
          />
        </Modal>
      ) : null}
      {sheet === 'newMemory' ? (
        <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
          <HcpNewMemoryView name={connection.name} onSave={save} onDone={close} />
        </Modal>
      ) : null}
    </>
  )
}

export default HcpAgentDetailsScreen
