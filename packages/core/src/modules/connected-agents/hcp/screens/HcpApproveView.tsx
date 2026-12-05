import React, { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import Button, { ButtonType } from '../../../../components/buttons/Button'
import { ThemedText } from '../../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../../utils/testable'
import { AgentAvatar } from '../../components/AgentMark'
import { AGENT_COLORS } from '../../components/agentStyle'
import ConnectNotice from '../../components/ConnectNotice'
import type { HcpApprovalView } from '../types'

import {
  cleanName,
  NAME_MATCH_MIN,
  nameForLine,
  readableClientRow,
  readableTermRow,
  rowWords,
  shortClientId,
} from './approveRows'

import { useHcpCopy } from './useHcpCopy'

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { padding: 16, gap: 16, paddingBottom: 28 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  title: { flex: 1, fontFamily: 'SourceSans3-Bold', fontSize: 24, lineHeight: 30, color: AGENT_COLORS.text },
  card: { backgroundColor: '#FFFFFF', borderRadius: 12, borderWidth: 1, borderColor: '#D9D9DE', paddingHorizontal: 14 },
  row: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', paddingVertical: 12 },
  rule: { borderTopWidth: 1, borderTopColor: '#E7E7E9' },
  list: { flex: 1, gap: 4 },
  text: { flex: 1, fontFamily: 'SourceSans3-Regular', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.text },
  link: { fontFamily: 'SourceSans3-Bold', fontSize: 16, lineHeight: 22, color: AGENT_COLORS.primary },
  full: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 21, color: AGENT_COLORS.text },
  bar: { padding: 16, borderTopWidth: 1, borderTopColor: '#E7E7E9' },
})

/**
 * The rows are the VTA's effects in the order it sent them (VTI hcp.md §5.1: six kinds today, and a kind Keyring does
 * not know is still a row), each worded from its detail (`rowWords`), else its summary as sent. Every effect row takes
 * the same mark; only Keyring's own "not signing in" line, always last, takes the key (frame 50).
 */
const ROW_ICON = 'check-circle-outline'
const NOT_SIGN_IN_ICON = 'key-outline'

export interface HcpApproveViewProps {
  /** The name the person gave the agent (Keyring's, never the request's). */
  name: string
  /** The VTA's rows. They carry the grant's time (the term row, verbatim), so this view takes no `until` of its own. */
  view: HcpApprovalView
  /** The flow is approving (`approving`): Approve is disabled. */
  busy?: boolean
  /** Asks the phone's face or fingerprint check; true only when it passed (ApproveView's contract). */
  confirm: () => Promise<boolean>
  /**
   * Formats the grant's end for this phone. Without it (or where the term summary does not state the end as a raw
   * timestamp) the term row is the VTA's summary as sent.
   */
  formatTime?: (iso: string) => string
  /** Called only after `confirm` resolved exactly `true`, and once. */
  onApprove: () => void
}

/**
 * HCP Approve (canvas frame 50; plan §6 "HCP lane screens"): "Connect "<name>"?", the request's effects as rows, in
 * order, each in Keyring's words from its detail or else its summary as sent (drawn as plain text, never
 * interpreted), then, when the request named no
 * purpose, "<name> didn't say what it needs this for…" with the purposes it may use, then Keyring's own "Approving
 * gives access. It is not signing in.", the "Only continue if…"
 * warning box, and Approve. Approve asks the phone's face or fingerprint check and approves only when it resolves
 * exactly `true`: once while a check is open, and spent after success.
 */
const HcpApproveView: React.FC<HcpApproveViewProps> = ({ name, view, busy, confirm, formatTime, onApprove }) => {
  const hcp = useHcpCopy()
  const [asking, setAsking] = useState(false)
  // Spent once approved: the button disables, and approve() returns early as a backstop (ApproveView's two layers).
  const [done, setDone] = useState(false)
  // The agent's full name and key, and the VTA's client summary as sent: one tap away, never the default.
  const [full, setFull] = useState(false)

  const approve = async () => {
    if (asking || done || busy) return
    setAsking(true)
    let passed = false
    try {
      passed = (await confirm()) === true
    } catch {
      passed = false
    } finally {
      setAsking(false)
    }
    if (passed) {
      setDone(true)
      onApprove()
    }
  }

  const approveWord = hcp(view.approve.key)
  const { client, term } = view.readable ?? {}
  const clientSummary = client ? view.rows[client.row] : undefined
  const clientRow =
    client && clientSummary !== undefined ? readableClientRow(clientSummary, client.clientId) : undefined
  const clientSaysName =
    client &&
    clientRow !== undefined &&
    !(cleanName(client.name).length >= NAME_MATCH_MIN && clientRow.includes(cleanName(client.name)))
      ? hcp('ApproveClientName', { name: nameForLine(client.name), key: shortClientId(client.clientId) })
      : undefined
  return (
    <View style={styles.screen} testID={testIdWithKey('HcpApprove')}>
      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.head}>
          <AgentAvatar size={56} />
          <ThemedText style={styles.title} accessibilityRole="header">
            {hcp(view.title.key, { name })}
          </ThemedText>
        </View>
        <View style={styles.card}>
          {view.rows.map((row, i) => {
            const isClient = client !== undefined && i === client.row
            // Keyring's words from the effect's detail; the summary as sent only where none can be made.
            const words = rowWords(view.details?.[i], hcp, formatTime)
            const shown = isClient
              ? (clientRow ?? row)
              : term && i === term.row
                ? readableTermRow(row, term.expiresAt, formatTime)
                : row
            return (
              <View
                // The rows are a fixed list in a fixed order; the position is their identity.
                key={i}
                style={[styles.row, i > 0 && styles.rule]}
                accessible={!isClient}
                testID={testIdWithKey('HcpApproveRow')}
              >
                <Icon name={ROW_ICON} size={22} color={AGENT_COLORS.primary} accessibilityElementsHidden />
                {isClient && client ? (
                  <View style={styles.list}>
                    {words ? (
                      words.map((line, j) => (
                        <ThemedText key={j} style={styles.text}>
                          {line}
                        </ThemedText>
                      ))
                    ) : (
                      <>
                        <ThemedText style={styles.text}>{shown}</ThemedText>
                        {clientSaysName ? <ThemedText style={styles.text}>{clientSaysName}</ThemedText> : null}
                      </>
                    )}
                    <Pressable
                      onPress={() => setFull((v) => !v)}
                      accessibilityRole="button"
                      accessibilityState={{ expanded: full }}
                      testID={testIdWithKey('HcpApproveFullId')}
                    >
                      <ThemedText style={styles.link}>
                        {hcp(full ? 'ApproveHideFullId' : 'ApproveShowFullId')}
                      </ThemedText>
                    </Pressable>
                    {full ? (
                      <View style={styles.list} testID={testIdWithKey('HcpApproveFullIdText')}>
                        <ThemedText style={styles.full} selectable>
                          {cleanName(client.name)}
                        </ThemedText>
                        <ThemedText style={styles.full} selectable>
                          {client.clientId}
                        </ThemedText>
                        {!words && row !== shown ? (
                          <ThemedText style={styles.full} selectable>
                            {row}
                          </ThemedText>
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                ) : (
                  <ThemedText style={styles.text}>{words ? words.join(' ') : shown}</ThemedText>
                )}
              </View>
            )
          })}
          {view.purposesAllowed ? (
            <View style={[styles.row, styles.rule]} accessible testID={testIdWithKey('HcpApprovePurposes')}>
              <Icon name={ROW_ICON} size={22} color={AGENT_COLORS.primary} accessibilityElementsHidden />
              <View style={styles.list}>
                <ThemedText style={styles.text}>
                  {hcp(view.purposesAllowed.key, view.purposesAllowed.params)}
                </ThemedText>
                {view.purposesAllowed.rows.map((row, i) => (
                  <ThemedText key={i} style={styles.text}>
                    {row}
                  </ThemedText>
                ))}
              </View>
            </View>
          ) : null}
          {/* Keyring's own line, on every HCP consent whatever effects arrive: never an effect, so none can drop it. */}
          <View style={[styles.row, styles.rule]} accessible testID={testIdWithKey('HcpApproveNotSignIn')}>
            <Icon name={NOT_SIGN_IN_ICON} size={22} color={AGENT_COLORS.primary} accessibilityElementsHidden />
            <ThemedText style={styles.text}>{hcp(view.notSignIn.key)}</ThemedText>
          </View>
        </View>
        <ConnectNotice tone="warn" text={hcp(view.warning.key)} />
      </ScrollView>
      <View style={styles.bar}>
        <Button
          title={approveWord}
          buttonType={ButtonType.Primary}
          onPress={approve}
          disabled={!!busy || asking || done}
          testID={testIdWithKey('HcpApproveButton')}
          accessibilityLabel={approveWord}
        />
      </View>
    </View>
  )
}

export default HcpApproveView
