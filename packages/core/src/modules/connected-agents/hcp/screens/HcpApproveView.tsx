import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, ScrollView, StyleSheet, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import Button, { ButtonType } from '../../../../components/buttons/Button'
import { ThemedText } from '../../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../../utils/testable'
import type { OwnerLockKind } from '../../../trust-tasks/module/ownerConfirm'
import { AgentAvatar } from '../../components/AgentMark'
import { AGENT_COLORS } from '../../components/agentStyle'
import ConnectNotice from '../../components/ConnectNotice'
import type { HcpCopyKey } from '../copy'
import type { HcpApprovalView, HcpRowDetail } from '../types'

import {
  approveLayout,
  capLine,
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
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 44 },
  details: { gap: 16 },
  bar: { padding: 16, gap: 10, borderTopWidth: 1, borderTopColor: '#E7E7E9' },
})

/**
 * The rows are the VTA's effects (VTI hcp.md §5.1: six kinds today, and a kind Keyring does not know is still a row),
 * each worded from its detail (`rowWords`), else its summary as sent. Every effect row takes the same mark; only
 * Keyring's own "not signing in" line takes the key (frame 50).
 */
const ROW_ICON = 'check-circle-outline'
/** The site's description on the main screen: at most this many lines, as well as `WANTS_LINE_MAX` characters. */
const WANTS_LINES = 4
const NOT_SIGN_IN_ICON = 'key-outline'

/** Approve names the phone's own lock (`ownerLockKind`); a lock it cannot name keeps the view's "Approve". */
const APPROVE_WITH: Record<Exclude<OwnerLockKind, 'unknown'>, HcpCopyKey> = {
  faceId: 'ApproveWithFaceId',
  touchId: 'ApproveWithTouchId',
  opticId: 'ApproveWithOpticId',
  fingerprint: 'ApproveWithFingerprint',
  face: 'ApproveWithFace',
  iris: 'ApproveWithIris',
  screenLock: 'ApproveWithScreenLock',
}

export interface HcpApproveViewProps {
  /** The name the person confirmed on the name step (Keyring's, never the request's): the title's site. */
  name: string
  /** The VTA's rows. They carry the grant's time (the term row, verbatim), so this view takes no `until` of its own. */
  view: HcpApprovalView
  /** The flow is approving (`approving`): Approve and Decline are disabled. */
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
  /** "Decline": the flow's cancel, which denies the request. Left out, no Decline is drawn. */
  onDecline?: () => void
  /**
   * The approve was reached from this person's own scan on this phone, through the number step: the "Only continue
   * if…" warning then sits under Details. False by default, so the warning shows on the main screen: from Requests, a
   * notification, or any request nobody here scanned for.
   */
  fromOwnScan?: boolean
  /** The phone's lock (`ownerLockKind`), which Approve names ("Approve with Face ID"). Left out or unknown: "Approve". */
  lockKind?: OwnerLockKind
  /**
   * The phone's clock, for how long the grant is asked for (the "For" row: a length only, never a clock time, since the
   * grant the VTA issues ends at its own time). `Date.now` by default.
   */
  now?: () => number
  /**
   * The name the scanned code gave for itself (`route.params.label`, a site's own name, unverified): "It calls itself"
   * says this one instead of the client name the VTA reports, the key always beside it. Left out, the VTA's, as before.
   */
  selfName?: string
}

/**
 * HCP Approve (canvas frame 50; plan §6 "HCP lane screens"), made simpler (12-05: "too dense on the eyes"): "Let
 * "<name>" read your profile?", then three lines made from the effects' details: the purpose description the request
 * gives, as the site's own claim ("“<name>” says it wants: …", cut when long), "Reads:" and "For:" (how long, never a
 * clock time: the grant does not exist yet, and the screens after Approve show its own end). Any row Keyring
 * cannot fold into them is still drawn as before (a purpose with no description among them), and, when the request
 * named no purpose, the purposes it may use. "Details" (closed until pressed) holds the rest, none of it dropped: the
 * description in full when it was cut, the agent's name and key with "Show full ID", the copy rule, the directives
 * line, Keyring's own "Approving gives access. It is not signing in." and, after the person's own scan only, the "Only
 * continue if…" warning, which is otherwise on the main screen. Then Approve, naming the phone's lock, and Decline.
 * Approve asks the phone's face or fingerprint check and approves only when it resolves exactly `true`: once while a
 * check is open, and spent after success.
 */
const HcpApproveView: React.FC<HcpApproveViewProps> = ({
  name,
  view,
  busy,
  confirm,
  formatTime,
  onApprove,
  onDecline,
  fromOwnScan = false,
  lockKind,
  now = Date.now,
  selfName,
}) => {
  const { t } = useTranslation()
  const hcp = useHcpCopy()
  const [asking, setAsking] = useState(false)
  // Spent once approved: the button disables, and approve() returns early as a backstop (ApproveView's two layers).
  const [done, setDone] = useState(false)
  // The agent's full name and key, and the VTA's client summary as sent: one tap away, never the default.
  const [full, setFull] = useState(false)
  // Details: closed until the person opens it.
  const [open, setOpen] = useState(false)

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

  const approveWord = hcp(lockKind && lockKind !== 'unknown' ? APPROVE_WITH[lockKind] : view.approve.key)
  const declineWord = t('Global.Decline')
  const detailsWord = t('VtaLink.Details')
  const { client, term } = view.readable ?? {}
  const clientSummary = client ? view.rows[client.row] : undefined
  const clientRow =
    client && clientSummary !== undefined ? readableClientRow(clientSummary, client.clientId) : undefined
  // The code's own name for itself, when it gave one that cleans to something.
  const codeName = selfName !== undefined && cleanName(selfName) !== '\u2014' ? selfName : undefined
  const clientSaysName =
    client &&
    clientRow !== undefined &&
    (codeName !== undefined ||
      !(cleanName(client.name).length >= NAME_MATCH_MIN && clientRow.includes(cleanName(client.name))))
      ? hcp('ApproveClientName', { name: nameForLine(codeName ?? client.name), key: shortClientId(client.clientId) })
      : undefined
  const layout = approveLayout(view.rows, view.details, client?.row, hcp, now())
  const warning = <ConnectNotice tone="warn" text={hcp(view.warning.key)} />
  // Under Details only after the person's own scan here; everywhere else it stays on the main screen.
  const warningUnderDetails = fromOwnScan

  // One effect row, as drawn before the screen was made simpler: its words, or its summary (the client's with its
  // name line and "Show full ID").
  const effectRow = (i: number, first: boolean) => {
    const row = view.rows[i]
    const isClient = client !== undefined && i === client.row
    // Keyring's words from the effect's detail; the summary as sent only where none can be made. The client's row names
    // the code's own name when it gave one.
    const given = view.details?.[i]
    const detail: HcpRowDetail | undefined =
      codeName !== undefined && given?.kind === 'client'
        ? { kind: 'client', detail: { ...given.detail, name: codeName } }
        : given
    const words = rowWords(detail, hcp, formatTime)
    const shown = isClient
      ? (clientRow ?? row)
      : term && i === term.row
        ? readableTermRow(row, term.expiresAt, formatTime)
        : row
    return (
      <View
        // The rows are a fixed list in a fixed order; the position is their identity.
        key={i}
        style={[styles.row, !first && styles.rule]}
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
              <ThemedText style={styles.link}>{hcp(full ? 'ApproveHideFullId' : 'ApproveShowFullId')}</ThemedText>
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
  }

  // The site's own description, in its framing ("“<site>” says it wants: …"): cut on the main screen when long, and
  // then whole under Details. Plain text, never markup.
  const wants = layout.wants !== undefined ? capLine(layout.wants) : undefined
  const wantsLine = (description: string) => hcp('ApproveSiteWants', { site: name, description })
  // The three main lines, each one row, in this order: those that could be made.
  const lines: Array<{ text: string; testID: string; numberOfLines?: number }> = []
  if (wants) {
    lines.push({ text: wantsLine(wants.shown), testID: testIdWithKey('HcpApproveWants'), numberOfLines: WANTS_LINES })
  }
  if (layout.reads) lines.push({ text: layout.reads, testID: testIdWithKey('HcpApproveReads') })
  // The term's line keeps its testID (`HcpApproveUntil`, which the e2e walks name); it says how long, never until when.
  if (layout.howLong) lines.push({ text: layout.howLong, testID: testIdWithKey('HcpApproveUntil') })

  return (
    <View style={styles.screen} testID={testIdWithKey('HcpApprove')}>
      <ScrollView contentContainerStyle={styles.body}>
        <View style={styles.head}>
          <AgentAvatar size={56} />
          <ThemedText style={styles.title} accessibilityRole="header">
            {hcp('ApproveSiteTitle', { site: name })}
          </ThemedText>
        </View>
        <View style={styles.card}>
          {lines.map((line, i) => (
            <View key={line.testID} style={[styles.row, i > 0 && styles.rule]} accessible testID={line.testID}>
              <Icon name={ROW_ICON} size={22} color={AGENT_COLORS.primary} accessibilityElementsHidden />
              <ThemedText style={styles.text} numberOfLines={line.numberOfLines} ellipsizeMode="tail">
                {line.text}
              </ThemedText>
            </View>
          ))}
          {/* Whatever Keyring cannot fold into the three lines stays here, never under Details. */}
          {layout.main.map((i, j) => effectRow(i, lines.length + j === 0))}
          {view.purposesAllowed ? (
            <View
              style={[styles.row, lines.length + layout.main.length > 0 && styles.rule]}
              accessible
              testID={testIdWithKey('HcpApprovePurposes')}
            >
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
        </View>
        {warningUnderDetails ? null : warning}
        <Pressable
          style={styles.toggle}
          onPress={() => setOpen((v) => !v)}
          accessibilityRole="button"
          accessibilityLabel={detailsWord}
          accessibilityState={{ expanded: open }}
          testID={testIdWithKey('HcpApproveDetailsToggle')}
        >
          <ThemedText style={styles.link}>{detailsWord}</ThemedText>
          <Icon
            name={open ? 'chevron-down' : 'chevron-right'}
            size={22}
            color={AGENT_COLORS.primary}
            accessibilityElementsHidden
          />
        </Pressable>
        {open ? (
          <View style={styles.details} testID={testIdWithKey('HcpApproveDetails')}>
            <View style={styles.card}>
              {wants?.cut && layout.wants !== undefined ? (
                <View style={styles.row} accessible testID={testIdWithKey('HcpApproveWantsFull')}>
                  <Icon name={ROW_ICON} size={22} color={AGENT_COLORS.primary} accessibilityElementsHidden />
                  <ThemedText style={styles.text} selectable>
                    {wantsLine(layout.wants)}
                  </ThemedText>
                </View>
              ) : null}
              {layout.folded.map((i, j) => effectRow(i, j === 0 && !wants?.cut))}
              {/* Keyring's own line, on every HCP consent whatever effects arrive: never an effect, so none can drop it. */}
              <View
                style={[styles.row, (layout.folded.length > 0 || wants?.cut) && styles.rule]}
                accessible
                testID={testIdWithKey('HcpApproveNotSignIn')}
              >
                <Icon name={NOT_SIGN_IN_ICON} size={22} color={AGENT_COLORS.primary} accessibilityElementsHidden />
                <ThemedText style={styles.text}>{hcp(view.notSignIn.key)}</ThemedText>
              </View>
            </View>
            {warningUnderDetails ? warning : null}
          </View>
        ) : null}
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
        {onDecline ? (
          <Button
            title={declineWord}
            buttonType={ButtonType.Secondary}
            onPress={onDecline}
            disabled={!!busy || asking || done}
            testID={testIdWithKey('HcpApproveDecline')}
            accessibilityLabel={declineWord}
          />
        ) : null}
      </View>
    </View>
  )
}

export default HcpApproveView
