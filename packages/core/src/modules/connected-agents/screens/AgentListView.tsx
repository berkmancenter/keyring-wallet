import React, { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import Button, { ButtonType } from '../../../components/buttons/Button'
import { ThemedText } from '../../../components/texts/ThemedText'
import { useTheme } from '../../../contexts/theme'
import {
  dateTime,
  type DateWords,
  localDayKey,
  shortDate,
  useDateWords,
  useUses24HourClock,
} from '../../../utils/localDay'
import { testIdWithKey } from '../../../utils/testable'
import { AgentAvatar } from '../components/AgentMark'
import { AgentStatus, AgentStatusChip, AgentStatusChipProps } from '../components/AgentStatusChip'
import AgentActionNotice, { AgentActionLine } from '../components/AgentActionNotice'
import { AGENT_COLORS } from '../components/agentStyle'
import MemoryAccessNotice, { NoticeMemory } from '../components/MemoryAccessNotice'
import PairCommandRow from '../components/PairCommandRow'

import AgentPrerequisiteView from './AgentPrerequisiteView'

/** One agent as the list draws it. The wiring maps the logic's AgentView onto this. */
export type AgentRowData = {
  id: string
  name: string
  status: AgentStatus
  /** The end of a temporary agent's grant, formatted for this phone; required for "connectedUntil". */
  until?: string
  temporary: boolean
  keyChanged: boolean
  drift?: { extra: NoticeMemory[]; missing: NoticeMemory[] }
  /**
   * P1 (step 7.14; canvas frame 12): the record's `answersOthers`, given by the caller only when
   * `isAgentRoomsEnabled()`. Drawn as "Answers other people: Off" or "On" under the status; left out, no line.
   */
  answersOthers?: boolean
  /** Connected through a VTA other than the one linked now: a line says so. */
  otherVta?: boolean
  /** What the agent is here for ("Chat, rooms"), said under its name; only where the list has agents of two kinds. */
  kind?: string
  /**
   * ISO 8601: when it was connected. Said as "Connected <date>" only on a row whose name another row of this list
   * shares ({@link connectedOnDates}); left out, or unreadable, no line.
   */
  createdAt?: string
}

/**
 * The list's rows of another kind (the Memory access agents), drawn after its own by whoever gives them. The two are read
 * on their own: either may be slow, or fail, while the other is shown.
 */
export interface OtherRows {
  /** How many there are; undefined while they are not read. */
  count?: number
  /** They could not be read, or not within their wait. */
  failed: boolean
  rows: React.ReactNode
}

/** Which actions a row offers (§6 "Agent list rows"; #1060 findings 12 and 13 for Expired and Not finished). */
export function rowActions(agent: AgentRowData): Array<'extend' | 'revoke' | 'remove' | 'connectAgain'> {
  // No `default`, on purpose: with every status a case and a declared return type, a new status fails the type check
  // here instead of silently offering nothing (or everything) on a state nobody decided.
  switch (agent.status) {
    case 'connected':
    case 'connectedUntil':
    case 'unreachable':
      // Extend only for a temporary agent; a changed key is Revoke only (canvas frame 6b).
      return agent.temporary && !agent.keyChanged ? ['extend', 'revoke'] : ['revoke']
    case 'expired':
    case 'accessEnded':
      // The VTA sweeps an expired entry within minutes, so Extend cannot be relied on (measured): a new pairing. Access
      // ended (12-05): the VTA no longer lists its entry at all, so the same, a new pairing or this phone's record off.
      return ['connectAgain', 'remove']
    case 'notFinished':
      return ['remove']
    case 'revoked':
      // A new pairing, in full, as for an expired agent; the record it makes starts fresh (`driver.ts`). Or Remove
      // (12-05): taken off the phone, as an expired one is; asked first by whoever wires Remove.
      return ['connectAgain', 'remove']
    case 'revokeNotConfirmed':
      // The VTA may still hold the agent's access: nothing is offered until the revoke is confirmed.
      return []
  }
}

/** Names are shown as typed: i18next's escaping would print an apostrophe as &#39; (as the details do). */
const RAW = { interpolation: { escapeValue: false } }

const ACTION_TEST_ID: Record<'extend' | 'revoke' | 'remove' | 'connectAgain', string> = {
  extend: testIdWithKey('AgentRowExtend'),
  revoke: testIdWithKey('AgentRowRevoke'),
  remove: testIdWithKey('AgentRowRemove'),
  connectAgain: testIdWithKey('AgentRowConnectAgain'),
}

const chipProps = (agent: AgentRowData): AgentStatusChipProps =>
  agent.status === 'connectedUntil'
    ? { status: 'connectedUntil', until: agent.until ?? '' }
    : { status: agent.status as Exclude<AgentStatus, 'connectedUntil'> }

/** A name as the list compares it: case and spacing aside, since two rows that read the same are the same to the owner. */
const sameNameKey = (name: string): string => name.replace(/\s+/g, ' ').trim().toLowerCase()

/**
 * Per row id, the date its "Connected <date>" line says: only for rows whose name another row of `agents` shares (case
 * and spacing aside), so two agents of one name can be told apart. The date is the short one ("3 Dec", with the year
 * when not this year), and with the time when another row of that name was connected on the same local day. A row with
 * a unique name, or with no readable `createdAt`, has none. Base rows only: the Memory access rows are not given here.
 */
export function connectedOnDates(
  agents: readonly AgentRowData[],
  words: DateWords,
  use24h: boolean,
  now: Date = new Date()
): Record<string, string> {
  const byName = new Map<string, Array<{ id: string; at?: Date }>>()
  for (const agent of agents) {
    const at = agent.createdAt === undefined ? undefined : new Date(agent.createdAt)
    const key = sameNameKey(agent.name)
    const rows = byName.get(key) ?? []
    rows.push({ id: agent.id, at: at && Number.isFinite(at.getTime()) ? at : undefined })
    byName.set(key, rows)
  }
  const dates: Record<string, string> = {}
  for (const rows of byName.values()) {
    if (rows.length < 2) continue
    for (const { id, at } of rows) {
      if (!at) continue
      const sameDay = rows.some((other) => other.id !== id && other.at && localDayKey(other.at) === localDayKey(at))
      dates[id] = sameDay ? dateTime(at, words, use24h, 'auto', now) : shortDate(at, words, 'auto', now)
    }
  }
  return dates
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { padding: 14, gap: 10, paddingBottom: 24 },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: AGENT_COLORS.edge,
    paddingHorizontal: 14,
    paddingTop: 12,
    gap: 8,
  },
  cardEnded: { borderColor: '#B9B9C0' },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  name: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: AGENT_COLORS.text },
  sub: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.muted },
  warn: {
    flexDirection: 'row',
    gap: 8,
    backgroundColor: '#FFF6E5',
    borderWidth: 1,
    borderColor: '#F2C66D',
    borderRadius: 10,
    padding: 10,
  },
  warnText: { flex: 1, fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.warnText },
  actions: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: '#E7E7E9' },
  action: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  actionText: { fontFamily: 'SourceSans3-Bold', fontSize: 17, color: AGENT_COLORS.primary },
  danger: { color: AGENT_COLORS.danger },
  running: { flexDirection: 'row', gap: 8 },
  off: { color: AGENT_COLORS.quietText },
  empty: {
    fontFamily: 'SourceSans3-Regular',
    fontSize: 17,
    lineHeight: 24,
    color: AGENT_COLORS.muted,
    textAlign: 'center',
    marginTop: 24,
  },
  tryAgain: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  bottomPad: { height: 12 },
  bar: { padding: 16, borderTopWidth: 1, borderTopColor: '#E7E7E9' },
  removeAllPast: { minHeight: 44, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  // The first-time tab (eb, 283.x): what an agent is, then the two steps, before any scanner.
  setup: { gap: 12, marginTop: 16 },
  setupTitle: { fontFamily: 'SourceSans3-Bold', fontSize: 20, color: AGENT_COLORS.text },
  setupBody: { fontFamily: 'SourceSans3-Regular', fontSize: 16, lineHeight: 22, color: AGENT_COLORS.text },
  step: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  stepNumber: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: AGENT_COLORS.primary,
    color: '#FFFFFF',
    textAlign: 'center',
    lineHeight: 26,
    fontFamily: 'SourceSans3-Bold',
    fontSize: 15,
    overflow: 'hidden',
  },
  stepText: { flex: 1, gap: 4 },
  stepLine: { fontFamily: 'SourceSans3-Regular', fontSize: 16, lineHeight: 22, color: AGENT_COLORS.text },
})

/**
 * What the base list draws when it is read and has no agent (eb, 283.x), in place of "No agents connected yet." alone:
 * - `setup`: what an agent is, and the two steps, the pairing command (with Share and "How to set it up") then the
 *   scan, before the Connect button that opens the scanner;
 * - `noPersona`: this VTA lists no identity, so a base agent cannot be connected yet: the prerequisite view's own
 *   words and ways on (Join a community, Open My VTA). The steps appear once an identity exists.
 * Never while the identities are read or when their read failed: those draw `setup`, and the form's own check stays.
 */
export type FirstTimeAgents =
  | { kind: 'setup'; pairCommand?: string }
  | { kind: 'noPersona'; onJoinCommunity: () => void; onOpenMyVta: () => void }

export interface AgentListViewProps {
  /** The owner's agents; undefined while they are read. */
  agents?: AgentRowData[]
  /**
   * Whether the list has been read successfully. "No agents connected yet." is drawn only then, with no agent: a read
   * that failed is never told as an empty list. Left out, the line is never drawn.
   */
  read?: boolean
  /**
   * The list could not be read, or not within its wait (283.7: it spun until the app restarted). Drawn as one line
   * with "Try again" in place of the spinner and of an unread, empty list; never beside a row.
   */
  failed?: boolean
  /** "Try again" under the failure line: reads the list again. */
  onTryAgain?: () => void
  onOpen: (id: string) => void
  onConnect: () => void
  /**
   * Per agent id, the line Extend's or Remove's last outcome left (ac's #1122 obligation 1), from the logic's
   * `agentActionLine`. A row draws the line in place of that action: the line spends it. Left out, rows are as before.
   */
  actionLines?: Record<string, Partial<Record<'extend' | 'remove', AgentActionLine>>>
  onExtend: (id: string) => void
  onRemove: (id: string) => void
  /**
   * The agents whose Remove is running (IN-1281: it showed nothing, and could be pressed again). Such a row says
   * "Removing…" in Remove's place, and none of its buttons can be pressed. It stays a row until it is shown gone.
   */
  removing?: ReadonlySet<string>
  onConnectAgain: (id: string) => void
  /** Left out until step 7.10 wires the revoke sheet (#1060 P-f): no Revoke action meanwhile. */
  onRevoke?: (id: string) => void
  /** Read with no agent: the first-time content ({@link FirstTimeAgents}). Left out, the one line, as before. */
  firstTime?: FirstTimeAgents
  /** Pull to refresh: resolves once the list is drawn again. Left out, no pull. */
  onPull?: () => Promise<void>
  /** Agents of another kind in the same list ({@link OtherRows}). Left out, the list is its own rows alone. */
  other?: OtherRows
  /**
   * "Remove all past agents" (12-05), above "Connect an agent". Given only while some row is past (a revoked or expired
   * agent, or an ended Memory access row); left out, no link.
   */
  onRemoveAllPast?: () => void
}

/**
 * "AI agents" (§6 "Agent list rows"; canvas frames 6 and 6b): one dashed card per agent with the robot, its name and
 * its status in words; "changed its key" as a warning line; a changed memory set as the notice, without its buttons
 * (they are on the details); and the actions the status allows. "Connect an agent" at the bottom. A tap on a card
 * opens the agent's details. The "Answers other people" line is P1 (step 7.14; frame 12): drawn under the status only
 * for a row whose `answersOthers` is given. This list is the base path's; the HCP list is its own.
 */
const AgentListView: React.FC<AgentListViewProps> = ({
  agents,
  onOpen,
  onConnect,
  actionLines,
  onExtend,
  onRemove,
  removing,
  onConnectAgain,
  onRevoke,
  read,
  failed,
  onTryAgain,
  firstTime,
  onPull,
  other,
  onRemoveAllPast,
}) => {
  const { t } = useTranslation()
  // Pull to refresh (Alberto, 283.13): the spinner stops once the phone's own records are drawn again, not when the
  // VTA's check ends, which goes on and redraws the list when it lands.
  const { ColorPalette } = useTheme()
  const [pulling, setPulling] = useState(false)
  const pullControl = onPull ? (
    <RefreshControl
      refreshing={pulling}
      tintColor={ColorPalette.brand.primary}
      onRefresh={() => {
        setPulling(true)
        void onPull()
          .catch(() => undefined)
          .finally(() => setPulling(false))
      }}
    />
  ) : undefined

  const label: Record<'extend' | 'revoke' | 'remove' | 'connectAgain', string> = {
    extend: t('ConnectedAgents.Extend'),
    revoke: t('ConnectedAgents.Revoke'),
    remove: t('ConnectedAgents.Remove'),
    connectAgain: t('ConnectedAgents.ConnectAgain'),
  }
  const handler = { extend: onExtend, revoke: onRevoke, remove: onRemove, connectAgain: onConnectAgain }
  // Two rows of one name each say when they were connected (eb, 12-05).
  const words = useDateWords()
  const use24h = useUses24HourClock()
  const connectedOn = useMemo(() => connectedOnDates(agents ?? [], words, use24h), [agents, words, use24h])

  // With rows of another kind, "none" and "couldn't load" are said of the list as a whole: never "No agents" while either
  // kind is not read, and never a failure in place of rows that are there.
  const rowsShown = (agents?.length ?? 0) + (other?.count ?? 0)
  const anyFailed = failed === true || other?.failed === true
  const reading = agents === undefined || (other !== undefined && other.count === undefined && !other.failed)
  const body = (
    <>
      {anyFailed && rowsShown === 0 ? (
        <View style={styles.body}>
          <ThemedText style={styles.empty} accessibilityRole="alert" testID={testIdWithKey('AgentListFailed')}>
            {t('ConnectedAgents.ListLoadFailed')}
          </ThemedText>
          {onTryAgain ? (
            <TouchableOpacity
              style={styles.tryAgain}
              onPress={onTryAgain}
              accessibilityRole="button"
              accessibilityLabel={t('ConnectedAgents.TryAgain')}
              testID={testIdWithKey('AgentListTryAgain')}
            >
              <ThemedText style={styles.actionText}>{t('ConnectedAgents.TryAgain')}</ThemedText>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : rowsShown === 0 && reading ? (
        <ActivityIndicator style={{ marginTop: 32 }} testID={testIdWithKey('AgentListLoading')} />
      ) : (
        <ScrollView contentContainerStyle={styles.body} refreshControl={pullControl}>
          {/* Read and empty: one line, so the list never reads as broken (§6, approved 2026-11-30). Never for a
              list not read yet, and never beside a row. */}
          {read && rowsShown === 0 ? (
            firstTime?.kind === 'noPersona' ? (
              <AgentPrerequisiteView
                kind="noPersona"
                onJoinCommunity={firstTime.onJoinCommunity}
                onOpenMyVta={firstTime.onOpenMyVta}
              />
            ) : firstTime?.kind === 'setup' ? (
              <View style={styles.setup} testID={testIdWithKey('AgentListSetup')}>
                <ThemedText
                  style={styles.setupTitle}
                  accessibilityRole="header"
                  testID={testIdWithKey('AgentListNone')}
                >
                  {t('ConnectedAgents.NoAgentsYet')}
                </ThemedText>
                <ThemedText style={styles.setupBody}>{t('ConnectedAgents.WhatIsAnAgent')}</ThemedText>
                {/* Numbered by the layout, not in the words (eb). */}
                <View style={styles.step} testID={testIdWithKey('AgentListSetupStep')}>
                  <ThemedText style={styles.stepNumber} accessibilityElementsHidden>
                    1
                  </ThemedText>
                  <View style={styles.stepText}>
                    <ThemedText style={styles.stepLine}>{t('ConnectedAgents.SetupStepCommand')}</ThemedText>
                    {/* TODO(D63): the row goes with `pairCommand.ts`. */}
                    <PairCommandRow command={firstTime.pairCommand} />
                  </View>
                </View>
                <View style={styles.step} testID={testIdWithKey('AgentListSetupStep')}>
                  <ThemedText style={styles.stepNumber} accessibilityElementsHidden>
                    2
                  </ThemedText>
                  <View style={styles.stepText}>
                    <ThemedText style={styles.stepLine}>{t('ConnectedAgents.SetupStepScan')}</ThemedText>
                  </View>
                </View>
              </View>
            ) : (
              <ThemedText style={styles.empty} testID={testIdWithKey('AgentListNone')}>
                {t('ConnectedAgents.NoAgentsYet')}
              </ThemedText>
            )
          ) : null}
          {(agents ?? []).map((agent) => {
            const lines = actionLines?.[agent.id] ?? {}
            // An action whose outcome left a line is spent: its line is drawn, and it is not offered again here.
            const actions = rowActions(agent).filter(
              (a) => handler[a] !== undefined && !((a === 'extend' || a === 'remove') && lines[a])
            )
            const busy = removing?.has(agent.id) ?? false
            const ended =
              agent.status === 'expired' ||
              agent.status === 'accessEnded' ||
              agent.status === 'revoked' ||
              agent.status === 'notFinished'
            const connectedLine =
              connectedOn[agent.id] === undefined
                ? undefined
                : t('ConnectedAgents.ConnectedOn', { date: connectedOn[agent.id], ...RAW })
            return (
              <View key={agent.id} style={[styles.card, ended && styles.cardEnded]} testID={testIdWithKey('AgentRow')}>
                <TouchableOpacity
                  style={styles.top}
                  onPress={() => onOpen(agent.id)}
                  accessibilityRole="button"
                  accessibilityLabel={[agent.name, t('Rooms.AgentBadge'), agent.kind, connectedLine]
                    .filter(Boolean)
                    .join(', ')}
                  testID={testIdWithKey('AgentRowOpen')}
                >
                  <AgentAvatar />
                  <View style={{ flex: 1, gap: 4 }}>
                    <ThemedText style={styles.name}>{agent.name}</ThemedText>
                    {agent.kind ? (
                      <ThemedText style={styles.sub} testID={testIdWithKey('AgentRowKind')}>
                        {agent.kind}
                      </ThemedText>
                    ) : null}
                    <AgentStatusChip {...chipProps(agent)} />
                    {connectedLine ? (
                      <ThemedText style={styles.sub} testID={testIdWithKey('AgentRowConnectedOn')}>
                        {connectedLine}
                      </ThemedText>
                    ) : null}
                  </View>
                  <Icon name="chevron-right" size={24} color="#8E8E93" accessibilityElementsHidden />
                </TouchableOpacity>
                {agent.answersOthers !== undefined ? (
                  <ThemedText style={styles.sub} testID={testIdWithKey('AgentRowAnswersOthers')}>
                    {agent.answersOthers
                      ? t('ConnectedAgents.AnswersOthersOnLine')
                      : t('ConnectedAgents.AnswersOthersOffLine')}
                  </ThemedText>
                ) : null}
                {agent.keyChanged ? (
                  <View
                    style={styles.warn}
                    accessible
                    accessibilityRole="alert"
                    testID={testIdWithKey('AgentRowKeyChanged')}
                  >
                    <Icon name="alert-outline" size={20} color={AGENT_COLORS.warnText} accessibilityElementsHidden />
                    <ThemedText style={styles.warnText}>
                      {t('ConnectedAgents.KeyChanged', { name: agent.name, ...RAW })}
                    </ThemedText>
                  </View>
                ) : null}
                {agent.drift ? (
                  <MemoryAccessNotice extra={agent.drift.extra} missing={agent.drift.missing} compact />
                ) : null}
                {agent.otherVta ? (
                  <ThemedText style={styles.sub} testID={testIdWithKey('AgentRowOtherVta')}>
                    {t('ConnectedAgents.OtherVtaLine')}
                  </ThemedText>
                ) : null}
                {agent.status === 'notFinished' ? (
                  <ThemedText style={styles.sub}>{t('ConnectedAgents.NotFinishedLine')}</ThemedText>
                ) : null}
                {lines.extend ? (
                  <AgentActionNotice line={lines.extend} testID={testIdWithKey('AgentRowExtendLine')} />
                ) : null}
                {lines.remove ? (
                  <AgentActionNotice line={lines.remove} testID={testIdWithKey('AgentRowRemoveLine')} />
                ) : null}
                {actions.length > 0 ? (
                  <View style={styles.actions}>
                    {actions.map((action) => {
                      const running = busy && action === 'remove'
                      const words = running ? t('ConnectedAgents.Removing') : label[action]
                      return (
                        <TouchableOpacity
                          key={action}
                          style={[styles.action, running && styles.running]}
                          onPress={() => handler[action]?.(agent.id)}
                          disabled={busy}
                          accessibilityRole="button"
                          accessibilityLabel={`${words}, ${agent.name}`}
                          accessibilityState={{ disabled: busy, busy: running }}
                          testID={ACTION_TEST_ID[action]}
                        >
                          {running ? (
                            <ActivityIndicator size="small" testID={testIdWithKey('AgentRowRemoving')} />
                          ) : null}
                          <ThemedText
                            style={[
                              styles.actionText,
                              (action === 'revoke' || action === 'remove') && styles.danger,
                              busy && styles.off,
                            ]}
                          >
                            {words}
                          </ThemedText>
                        </TouchableOpacity>
                      )
                    })}
                  </View>
                ) : (
                  <View style={styles.bottomPad} />
                )}
              </View>
            )
          })}
          {other?.rows}
          {/* One kind is drawn and the other is not read yet, or could not be. */}
          {other && anyFailed ? (
            <View testID={testIdWithKey('AgentListPartly')}>
              <ThemedText style={styles.empty} accessibilityRole="alert">
                {t('ConnectedAgents.ListLoadPartly')}
              </ThemedText>
              {onTryAgain ? (
                <TouchableOpacity
                  style={styles.tryAgain}
                  onPress={onTryAgain}
                  accessibilityRole="button"
                  accessibilityLabel={t('ConnectedAgents.TryAgain')}
                  testID={testIdWithKey('AgentListPartlyTryAgain')}
                >
                  <ThemedText style={styles.actionText}>{t('ConnectedAgents.TryAgain')}</ThemedText>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : other && reading && rowsShown > 0 ? (
            <ActivityIndicator testID={testIdWithKey('AgentListReadingMore')} />
          ) : null}
        </ScrollView>
      )}
    </>
  )

  return (
    <View style={styles.screen} testID={testIdWithKey('AgentList')}>
      {/* The whole list, so it is found whichever rows are in view. */}
      {other ? (
        <View style={styles.screen} testID={testIdWithKey('HcpAgentList')}>
          {body}
        </View>
      ) : (
        body
      )}
      <View style={styles.bar}>
        {onRemoveAllPast ? (
          <TouchableOpacity
            style={styles.removeAllPast}
            onPress={onRemoveAllPast}
            accessibilityRole="button"
            accessibilityLabel={t('ConnectedAgents.RemoveAllPast')}
            testID={testIdWithKey('AgentListRemoveAllPast')}
          >
            <ThemedText style={[styles.actionText, styles.danger]}>{t('ConnectedAgents.RemoveAllPast')}</ThemedText>
          </TouchableOpacity>
        ) : null}
        <Button
          title={t('ConnectedAgents.ConnectAnAgent')}
          buttonType={ButtonType.Primary}
          onPress={onConnect}
          testID={testIdWithKey('AgentListConnect')}
          accessibilityLabel={t('ConnectedAgents.ConnectAnAgent')}
        />
      </View>
    </View>
  )
}

export default AgentListView
