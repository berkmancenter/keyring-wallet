import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import Button, { ButtonType } from '../../../components/buttons/Button'
import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import AgentActionNotice, { AgentActionLine, AgentActionName } from '../components/AgentActionNotice'
import OwnerCheckLine, { type OwnerCheckFailure } from '../components/OwnerCheckLine'
import { AgentAvatar, AgentTag } from '../components/AgentMark'
import AnswersOthersRow, { AnswersOthersRowProps } from '../components/AnswersOthersRow'
import { AgentStatusChip } from '../components/AgentStatusChip'
import { AGENT_COLORS } from '../components/agentStyle'
import MemoryAccessNotice, { NoticeMemory } from '../components/MemoryAccessNotice'

import { AgentRowData, rowActions } from './AgentListView'
import type { HostClaim } from '../hostClaim'

/** One memory's count, read once when the details open (§3.15, step 7.7); never on a timer. */
export type MemoryCountData = {
  count?: number
  /** The last change, formatted for this phone. */
  lastChange?: string
  /** How many more items than at the last opening, when it rose. */
  rose?: number
  failed: boolean
}

export type AgentDetailsData = AgentRowData & {
  ownerName: string
  memories: NoticeMemory[]
  /** Memories the owner chose that a one-context grant has not reached yet (#1048 finding 7). */
  pending: NoticeMemory[]
}

/**
 * The agent's own profile access (12-05): the HCP connection its binding joins to it (`linked/rows.ts`,
 * `profileAccessOf`). The words are drafts in PROPOSED_COPY.
 */
export type ProfileAccessData = {
  /** While its grant is live: when it ends, formatted for this phone, or undefined when it has no end. */
  live?: { until?: string }
  /** "Stop profile access": the caller asks first, then ends only the grant. */
  onStop: () => void
  /** A stop is running: the button cannot be pressed again. */
  stopping?: boolean
  /** What the last stop came to when it was not confirmed, in the HCP revoke's own words. */
  line?: string
}

export interface AgentDetailsViewProps {
  agent: AgentDetailsData
  /** Per memory id; undefined while they are counted. */
  counts?: Record<string, MemoryCountData>
  /** The count above which a memory is called out (MEMORY_COUNT_WARNING; #1060 P-c proposes 1,000). */
  warnAbove: number
  /**
   * The line each action's last outcome left (ac's #1122 obligation 1), from the logic's `agentActionLine`. An action
   * with a line draws the line where its control was, and not the control: the line spends the action. Left out, the
   * details are as before.
   */
  actionLines?: Partial<Record<AgentActionName, AgentActionLine>>
  onChangeMemories: () => void
  onRestore: () => void
  onRetryPending: () => void
  /**
   * The phone's check did not confirm a "Try again": its line, under the pending memory whose "Try again" was
   * pressed.
   */
  retryCheck?: OwnerCheckFailure
  onExtend: () => void
  onRemove: () => void
  /** Remove is running (IN-1281): its button says "Removing…", and it and "Connect again" cannot be pressed. */
  removing?: boolean
  onConnectAgain: () => void
  /** "Message": left out until the chat exists (step 7.9). */
  onMessage?: () => void
  /** "Keep it connected": left out until step 7.28, and only for a temporary agent. */
  onKeepConnected?: () => void
  /** "Revoke": left out until step 7.10 wires the revoke sheet (#1060 P-f). */
  onRevoke?: () => void
  /**
   * "Your memories" (step 7.16; canvas frame 57): a group of its own right after the memories group, one row with the
   * helper "All the memories on your VTA, for every agent." under its label, that opens the memories list. Not inside
   * the memories group, so it does not read as this agent's list (plan §6; Keyring's room-copy brief, item 2).
   * P1 (plan §7.0): the caller gives it only when `isAgentRoomsEnabled()`. Left out, the details are as before.
   */
  onOpenMemories?: () => void
  // P1 (step 7.14; canvas frame 16). The caller gives each only when `isAgentRoomsEnabled()`; with all four left out,
  // the details are as in P0.
  /** The agent's handle, from its record (`useAgentConnection(id)`): "Mention it as @<handle>." under the owner. */
  handle?: string
  /** The name of the persona whose rooms the agent can use; absent while it has been added to no room (ruling 6). */
  persona?: string
  /** Every context in the entry's `act`, by name, so the persona's context shows (PLAN:1361). Drawn with `persona`. */
  actNames?: string[]
  /** "Answers other people": `useAnswersOthers(id)`'s state with the caller's handlers (a base-path agent only). */
  answersOthers?: AnswersOthersRowProps
  /**
   * The memories' names could not be listed (283.7): the access line says so, with "Try again", when no name is known,
   * and a memory with no name says "Name not available". Left out or false, an unnamed memory is one still being named,
   * and nothing is drawn for it.
   */
  namesFailed?: boolean
  /** "Try again" under the names' failure line: lists the names again. */
  onRetryNames?: () => void
  /**
   * The agent's own profile access (12-05): "Can read your profile until <time>" (or "Can read your profile" with no
   * end) and "Stop profile access" while `live`, and the last stop's line when it was not confirmed. Left out, or with
   * neither, nothing is drawn.
   */
  profileAccess?: ProfileAccessData
  /**
   * What the agent says it runs on (`hostClaim.ts`): "It says it runs on <model> (<product>)." under the header, or
   * "It says it runs on <product>." with no model. Its own claim, so the words say so; display only. Absent, no line.
   */
  hostClaim?: HostClaim
}

export type { AgentActionLine, AgentActionLineKey, AgentActionName } from '../components/AgentActionNotice'

/** Names are shown as typed: i18next's escaping would print an apostrophe as &#39; (as AgentIdentityBody does). */
const RAW = { interpolation: { escapeValue: false } }

const styles = StyleSheet.create({
  body: { padding: 16, gap: 14, paddingBottom: 28 },
  head: { flexDirection: 'row', gap: 14, alignItems: 'flex-start' },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  name: { fontFamily: 'SourceSans3-Bold', fontSize: 24, lineHeight: 30, color: AGENT_COLORS.text },
  line: { fontFamily: 'SourceSans3-Regular', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.text },
  group: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#D9D9DE',
    paddingHorizontal: 14,
  },
  fact: { flexDirection: 'row', gap: 12, alignItems: 'flex-start', paddingVertical: 12 },
  rule: { borderTopWidth: 1, borderTopColor: '#E7E7E9' },
  factText: { flex: 1, fontFamily: 'SourceSans3-Regular', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.text },
  bold: { fontFamily: 'SourceSans3-Bold' },
  mention: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.muted },
  memory: { paddingLeft: 36, paddingVertical: 10, gap: 4 },
  small: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.muted },
  warn: {
    flexDirection: 'row',
    gap: 8,
    backgroundColor: '#FFF6E5',
    borderWidth: 1,
    borderColor: '#F2C66D',
    borderRadius: 10,
    padding: 10,
    marginTop: 4,
  },
  warnText: { flex: 1, fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.warnText },
  link: { fontFamily: 'SourceSans3-Bold', fontSize: 17, color: AGENT_COLORS.primary },
  entryText: { flex: 1, gap: 2 },
  two: { flexDirection: 'row', gap: 10 },
  profile: { gap: 8 },
  half: { flex: 1 },
})

/**
 * An agent's details (§6 "Agent bottom sheet and agent details"; canvas frame 11 in its no-room form, frame 11d for
 * the counts). The header title is the agent's name, set by the navigator (§6, #1060 finding 9).
 *
 * The P1 lines (step 7.14; frame 16) are drawn only from their props: "Mention it as" with `handle`, "Answers other
 * people" with `answersOthers`, and with `persona` the room form of the access lines: "Can use memory <names> in every
 * room it is in." from `actNames`, and one "It can use every open room you're in as <persona>." in place of §6's
 * per-room "Can read all of <room>" lines (ruling 6). Without `persona` the no-room form is drawn: "in every room it is
 * in" is never said of an agent in no room, where it would claim rooms that do not exist. "Add a credential" is step
 * 7.23 and is left out.
 */
const AgentDetailsView: React.FC<AgentDetailsViewProps> = ({
  agent,
  counts,
  warnAbove,
  actionLines = {},
  onChangeMemories,
  onRestore,
  onRetryPending,
  retryCheck,
  onExtend,
  onRemove,
  removing = false,
  onConnectAgain,
  onMessage,
  onKeepConnected,
  onRevoke,
  onOpenMemories,
  handle,
  persona,
  actNames,
  answersOthers,
  namesFailed,
  onRetryNames,
  profileAccess,
  hostClaim,
}) => {
  const { t } = useTranslation()
  // Each pending memory has its own "Try again": the phone check's line is drawn under the one that was pressed.
  const [retryRow, setRetryRow] = useState<string>()
  const actions = rowActions(agent)
  // Only the names known: a memory is '' until the first listing names it (283.7: "Can use memory ." while the details
  // loaded), and a line naming none is not drawn.
  const known = (list: string[]) => list.filter((name) => name !== '')
  const names = known(agent.memories.map((m) => m.name)).join(', ')
  // The room form's access line names every context the entry can use, the persona's included (PLAN:1361). Without
  // `actNames` it falls back to the bound memories, which are part of `act`.
  const roomNames = known(actNames ?? agent.memories.map((m) => m.name)).join(', ')
  // The listing failed and no name is known: one line says so, with "Try again", where the access line goes.
  const namesLine =
    namesFailed && agent.memories.length > 0 && names === '' ? (
      <View style={[styles.fact, styles.rule]} testID={testIdWithKey('AgentDetailsNamesFailed')}>
        <Icon name="alert-outline" size={22} color={AGENT_COLORS.primary} accessibilityElementsHidden />
        <View style={styles.entryText}>
          <ThemedText style={styles.factText} accessibilityRole="alert">
            {t('ConnectedAgents.MemoryNamesFailed')}
          </ThemedText>
          {onRetryNames ? (
            <TouchableOpacity
              onPress={onRetryNames}
              accessibilityRole="button"
              accessibilityLabel={t('ConnectedAgents.TryAgain')}
              testID={testIdWithKey('AgentDetailsNamesTryAgain')}
              style={{ minHeight: 44, justifyContent: 'center' }}
            >
              <ThemedText style={styles.link}>{t('ConnectedAgents.TryAgain')}</ThemedText>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>
    ) : null
  const chip =
    agent.status === 'connectedUntil' ? (
      <AgentStatusChip status="connectedUntil" until={agent.until ?? ''} />
    ) : (
      <AgentStatusChip status={agent.status} />
    )

  return (
    <ScrollView contentContainerStyle={styles.body} testID={testIdWithKey('AgentDetails')}>
      <View style={styles.head}>
        <AgentAvatar size={64} />
        <View style={{ flex: 1, gap: 2 }}>
          <View style={styles.nameRow}>
            <ThemedText style={styles.name} accessibilityRole="header">
              {agent.name}
            </ThemedText>
            <AgentTag />
          </View>
          {/* With no owner's name, the line is left out rather than drawn ending in nothing (F6), as the chat does. */}
          {agent.ownerName ? (
            <ThemedText style={styles.line}>
              {t('ConnectedAgents.BelongsTo', { owner: agent.ownerName, ...RAW })}
            </ThemedText>
          ) : null}
          {handle ? (
            <ThemedText style={styles.mention}>{t('ConnectedAgents.MentionInRooms', { handle, ...RAW })}</ThemedText>
          ) : null}
          {hostClaim ? (
            <ThemedText style={styles.small} testID={testIdWithKey('AgentDetailsHostClaim')}>
              {hostClaim.model
                ? t('ConnectedAgents.RunsOnModel', { model: hostClaim.model, product: hostClaim.product, ...RAW })
                : t('ConnectedAgents.RunsOn', { product: hostClaim.product, ...RAW })}
            </ThemedText>
          ) : null}
          <View style={{ paddingTop: 4 }}>{chip}</View>
        </View>
      </View>
      {/* What revoking did, in the one fact Keyring checks: the VTA no longer lists the agent (F11, 12-01). */}
      {agent.status === 'revoked' ? (
        <ThemedText style={styles.line} accessibilityRole="alert" testID={testIdWithKey('AgentDetailsRevokedOutcome')}>
          {t('ConnectedAgents.RevokedOutcome', { name: agent.name, ...RAW })}
        </ThemedText>
      ) : null}
      {/* Its access ended outside this list (12-05): the VTA no longer lists it, and the row says what is left to do. */}
      {agent.status === 'accessEnded' ? (
        <ThemedText style={styles.line} testID={testIdWithKey('AgentDetailsAccessEnded')}>
          {t('ConnectedAgents.AccessEndedBody')}
        </ThemedText>
      ) : null}

      {onMessage ? (
        <Button
          title={t('ConnectedAgents.Message')}
          buttonType={ButtonType.Primary}
          onPress={onMessage}
          testID={testIdWithKey('AgentDetailsMessage')}
          accessibilityLabel={t('ConnectedAgents.Message')}
        />
      ) : null}
      {/* Drawn whatever the record now says: "It's kept connected, but…" is shown once the agent is persistent. */}
      {actionLines.keepConnected ? (
        <AgentActionNotice line={actionLines.keepConnected} testID={testIdWithKey('AgentDetailsKeepConnectedLine')} />
      ) : onKeepConnected && agent.temporary && actions.includes('extend') ? (
        <Button
          title={t('ConnectedAgents.KeepConnected')}
          buttonType={ButtonType.Secondary}
          onPress={onKeepConnected}
          testID={testIdWithKey('AgentDetailsKeepConnected')}
          accessibilityLabel={t('ConnectedAgents.KeepConnected')}
        />
      ) : null}
      {/* What "Keep it connected" changes: without it, the agent's 4 hours end at the chip's time (F8, 12-01). */}
      {!actionLines.keepConnected && onKeepConnected && agent.temporary && actions.includes('extend') && agent.until ? (
        <ThemedText style={styles.small} testID={testIdWithKey('AgentDetailsKeepConnectedHelper')}>
          {t('ConnectedAgents.KeepConnectedHelper', { time: agent.until })}
        </ThemedText>
      ) : null}

      {agent.otherVta ? (
        <ThemedText style={styles.small} testID={testIdWithKey('AgentDetailsOtherVta')}>
          {t('ConnectedAgents.OtherVtaLine')}
        </ThemedText>
      ) : null}
      {agent.keyChanged ? (
        <View style={styles.warn} accessible accessibilityRole="alert" testID={testIdWithKey('AgentDetailsKeyChanged')}>
          <Icon name="alert-outline" size={20} color={AGENT_COLORS.warnText} accessibilityElementsHidden />
          <ThemedText style={styles.warnText}>
            {t('ConnectedAgents.KeyChanged', { name: agent.name, ...RAW })}
          </ThemedText>
        </View>
      ) : null}
      {agent.drift ? (
        <MemoryAccessNotice
          extra={agent.drift.extra}
          missing={agent.drift.missing}
          onRestore={actionLines.restore ? undefined : onRestore}
          onRevoke={onRevoke}
        />
      ) : null}
      {actionLines.restore ? (
        <AgentActionNotice line={actionLines.restore} testID={testIdWithKey('AgentDetailsRestoreLine')} />
      ) : null}

      {answersOthers ? <AnswersOthersRow {...answersOthers} /> : null}

      {profileAccess?.live || profileAccess?.line ? (
        <View style={styles.profile} testID={testIdWithKey('AgentDetailsProfileAccess')}>
          {profileAccess.live ? (
            <>
              <View style={styles.fact} accessible>
                <Icon
                  name="card-account-details-outline"
                  size={22}
                  color={AGENT_COLORS.primary}
                  accessibilityElementsHidden
                />
                <ThemedText style={styles.factText}>
                  {profileAccess.live.until
                    ? t('ConnectedAgents.ProfileAccessUntil', { time: profileAccess.live.until })
                    : t('ConnectedAgents.ProfileAccess')}
                </ThemedText>
              </View>
              <Button
                title={t('ConnectedAgents.StopProfileAccess')}
                buttonType={ButtonType.Secondary}
                onPress={profileAccess.onStop}
                disabled={profileAccess.stopping === true}
                testID={testIdWithKey('AgentDetailsStopProfileAccess')}
                accessibilityLabel={t('ConnectedAgents.StopProfileAccess')}
              />
            </>
          ) : null}
          {profileAccess.line ? (
            <ThemedText
              style={styles.small}
              accessibilityRole="alert"
              testID={testIdWithKey('AgentDetailsProfileAccessLine')}
            >
              {profileAccess.line}
            </ThemedText>
          ) : null}
        </View>
      ) : null}

      <View style={styles.group} testID={testIdWithKey('AgentDetailsMemories')}>
        {/* With memories, each has its own row below, so the group does not name them a second time (F9, 12-01). */}
        {agent.memories.length > 0 ? null : (
          <View style={styles.fact} accessible>
            <Icon name="layers-outline" size={22} color={AGENT_COLORS.primary} accessibilityElementsHidden />
            <ThemedText style={[styles.factText, styles.bold]}>{t('ConnectedAgents.NoMemory')}</ThemedText>
          </View>
        )}
        {agent.memories.map((memory) => {
          const c = counts?.[memory.id]
          return (
            <View key={memory.id} style={styles.memory} accessible testID={testIdWithKey('AgentDetailsMemoryCount')}>
              {memory.name === '' && namesFailed ? (
                <ThemedText style={styles.small} testID={testIdWithKey('AgentDetailsMemoryNameUnknown')}>
                  {t('ConnectedAgents.MemoryNameUnknown')}
                </ThemedText>
              ) : (
                <ThemedText style={[styles.factText, styles.bold]}>{memory.name}</ThemedText>
              )}
              {counts === undefined ? (
                <ActivityIndicator size="small" style={{ alignSelf: 'flex-start' }} />
              ) : !c || c.failed || c.count === undefined ? (
                <ThemedText style={styles.small}>{t('ConnectedAgents.MemoryCountFailed')}</ThemedText>
              ) : (
                <>
                  <ThemedText style={styles.small}>
                    {c.lastChange
                      ? t('ConnectedAgents.MemoryCount', { count: c.count, date: c.lastChange })
                      : t('ConnectedAgents.MemoryCountNoDate', { count: c.count })}
                  </ThemedText>
                  {c.rose ? (
                    <ThemedText style={styles.small}>
                      {t('ConnectedAgents.MemoryCountRose', { count: c.rose })}
                    </ThemedText>
                  ) : null}
                  {c.count > warnAbove ? (
                    <View
                      style={styles.warn}
                      accessibilityRole="alert"
                      testID={testIdWithKey('AgentDetailsCountWarning')}
                    >
                      <Icon name="alert-outline" size={20} color={AGENT_COLORS.warnText} accessibilityElementsHidden />
                      <ThemedText style={styles.warnText}>
                        {t('ConnectedAgents.MemoryCountWarning', { memory: memory.name, limit: warnAbove, ...RAW })}
                      </ThemedText>
                    </View>
                  ) : null}
                </>
              )}
            </View>
          )
        })}
        {agent.pending.map((memory, i) => (
          <View key={`pending-${memory.id}`} style={styles.memory} testID={testIdWithKey('AgentDetailsPending')}>
            <ThemedText style={styles.small}>
              {t('ConnectedAgents.PendingMemory', { memory: memory.name, ...RAW })}
            </ThemedText>
            {/* §6 keeps "Try again" after a failed retry; only a retry the logic says is gone or no longer offered
                leaves a line, and then the retry is spent. */}
            {actionLines.retryPending ? null : (
              <TouchableOpacity
                onPress={() => {
                  setRetryRow(memory.id)
                  onRetryPending()
                }}
                accessibilityRole="button"
                accessibilityLabel={t('ConnectedAgents.TryAgain')}
                testID={testIdWithKey('AgentDetailsRetryPending')}
                style={{ minHeight: 44, justifyContent: 'center' }}
              >
                <ThemedText style={styles.link}>{t('ConnectedAgents.TryAgain')}</ThemedText>
              </TouchableOpacity>
            )}
            {/* One line for the one retry, under the last pending memory. */}
            {actionLines.retryPending && i === agent.pending.length - 1 ? (
              <AgentActionNotice
                line={actionLines.retryPending}
                testID={testIdWithKey('AgentDetailsRetryPendingLine')}
              />
            ) : null}
            {memory.id === retryRow ? (
              <OwnerCheckLine failure={retryCheck} testID={testIdWithKey('AgentDetailsRetryPendingCheckLine')} />
            ) : null}
          </View>
        ))}
        {persona !== undefined ? (
          roomNames ? (
            <View style={[styles.fact, styles.rule]} accessible>
              <Icon name="check" size={22} color={AGENT_COLORS.primary} accessibilityElementsHidden />
              <ThemedText style={styles.factText}>
                {t('ConnectedAgents.CanUseInEveryRoom', { names: roomNames, ...RAW })}
              </ThemedText>
            </View>
          ) : (
            namesLine
          )
        ) : names !== '' ? (
          <View style={[styles.fact, styles.rule]} accessible>
            <Icon name="check" size={22} color={AGENT_COLORS.primary} accessibilityElementsHidden />
            <ThemedText style={styles.factText}>{t('ConnectedAgents.CanUseMemory', { names, ...RAW })}</ThemedText>
          </View>
        ) : (
          namesLine
        )}
        <View style={[styles.fact, styles.rule]} accessible>
          <Icon name="shield-outline" size={22} color={AGENT_COLORS.primary} accessibilityElementsHidden />
          <ThemedText style={styles.factText}>{t('ConnectedAgents.VtaKeepsItToThese')}</ThemedText>
        </View>
        {agent.status === 'expired' || agent.status === 'accessEnded' || agent.status === 'revoked' ? null : (
          <TouchableOpacity
            style={[styles.fact, styles.rule]}
            onPress={onChangeMemories}
            accessibilityRole="button"
            accessibilityLabel={t('ConnectedAgents.ChangeMemories')}
            accessibilityHint={t('ConnectedAgents.ChangeMemoriesHelper')}
            testID={testIdWithKey('AgentDetailsChangeMemories')}
          >
            <Icon name="pencil-outline" size={22} color={AGENT_COLORS.primary} accessibilityElementsHidden />
            {/* The helper says what the row does, as "Your memories" does below (F10, 12-01). */}
            <View style={styles.entryText}>
              <ThemedText style={[styles.factText, styles.link]}>{t('ConnectedAgents.ChangeMemories')}</ThemedText>
              <ThemedText style={styles.small}>{t('ConnectedAgents.ChangeMemoriesHelper')}</ThemedText>
            </View>
            <Icon name="chevron-right" size={22} color="#8E8E93" accessibilityElementsHidden />
          </TouchableOpacity>
        )}
        {persona !== undefined ? (
          <View style={[styles.fact, styles.rule]} accessible>
            <Icon name="eye-outline" size={22} color={AGENT_COLORS.primary} accessibilityElementsHidden />
            <ThemedText style={styles.factText}>{t('ConnectedAgents.CanUseEveryRoomAs', { persona })}</ThemedText>
          </View>
        ) : null}
      </View>

      {onOpenMemories ? (
        <View style={styles.group}>
          <TouchableOpacity
            style={styles.fact}
            onPress={onOpenMemories}
            accessibilityRole="button"
            accessibilityLabel={t('ConnectedAgents.MemoriesTitle')}
            accessibilityHint={t('ConnectedAgents.MemoriesEntryHelper')}
            testID={testIdWithKey('AgentDetailsYourMemories')}
          >
            <Icon name="layers-outline" size={22} color={AGENT_COLORS.primary} accessibilityElementsHidden />
            <View style={styles.entryText}>
              <ThemedText style={[styles.line, styles.link]}>{t('ConnectedAgents.MemoriesTitle')}</ThemedText>
              <ThemedText style={styles.small}>{t('ConnectedAgents.MemoriesEntryHelper')}</ThemedText>
            </View>
            <Icon name="chevron-right" size={22} color="#8E8E93" accessibilityElementsHidden />
          </TouchableOpacity>
        </View>
      ) : null}

      <View style={styles.two}>
        {actions.includes('extend') && !actionLines.extend ? (
          <View style={styles.half}>
            <Button
              title={t('ConnectedAgents.Extend')}
              buttonType={ButtonType.Secondary}
              onPress={onExtend}
              testID={testIdWithKey('AgentDetailsExtend')}
              accessibilityLabel={t('ConnectedAgents.Extend')}
            />
          </View>
        ) : null}
        {actions.includes('connectAgain') ? (
          <View style={styles.half}>
            <Button
              title={t('ConnectedAgents.ConnectAgain')}
              buttonType={ButtonType.Primary}
              onPress={onConnectAgain}
              disabled={removing}
              testID={testIdWithKey('AgentDetailsConnectAgain')}
              accessibilityLabel={t('ConnectedAgents.ConnectAgain')}
            />
          </View>
        ) : null}
        {actions.includes('remove') && !actionLines.remove ? (
          <View style={styles.half}>
            <Button
              title={t(removing ? 'ConnectedAgents.Removing' : 'ConnectedAgents.Remove')}
              buttonType={ButtonType.Critical}
              onPress={onRemove}
              disabled={removing}
              busy={removing}
              testID={testIdWithKey('AgentDetailsRemove')}
              accessibilityLabel={t(removing ? 'ConnectedAgents.Removing' : 'ConnectedAgents.Remove')}
            >
              {removing ? (
                <ActivityIndicator
                  size="small"
                  style={{ marginRight: 8 }}
                  testID={testIdWithKey('AgentDetailsRemoving')}
                />
              ) : null}
            </Button>
          </View>
        ) : null}
        {actions.includes('revoke') && onRevoke ? (
          <View style={styles.half}>
            <Button
              title={t('ConnectedAgents.Revoke')}
              buttonType={ButtonType.Critical}
              onPress={onRevoke}
              testID={testIdWithKey('AgentDetailsRevoke')}
              accessibilityLabel={t('ConnectedAgents.Revoke')}
            />
          </View>
        ) : null}
      </View>
      {actionLines.extend ? (
        <AgentActionNotice line={actionLines.extend} testID={testIdWithKey('AgentDetailsExtendLine')} />
      ) : null}
      {actionLines.remove ? (
        <AgentActionNotice line={actionLines.remove} testID={testIdWithKey('AgentDetailsRemoveLine')} />
      ) : null}
    </ScrollView>
  )
}

export default AgentDetailsView
