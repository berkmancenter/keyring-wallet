/**
 * Room info's "Read recent messages here" for each of the owner's agents in the room (room reads R5,
 * docs/plans/agent-connect-plan/2026-12-07-bam.md sections 4.5, 5.4 and 8.3; `connected-agents/rooms/roomReadSwitch.ts`).
 *
 * Per agent: the switch where it is offered, or one line saying why not (a class room, a room whose profile cannot take
 * the notice, an agent to update); the badge line while it is on (or ended, drawn from the end time while the phone was
 * offline); and the label of what holds it. Turning it on opens the confirm sheet: the under-18 question the first time
 * in this room, then the end choices (1 day, 7 days, until turned off). Turning it off asks nothing.
 *
 * Drawn only by `RoomInfoAgents` with `isRoomReadsEnabled()`, and only for agents that carry `reads`.
 *
 * @module rooms/components/RoomReadControls
 */
import type { TFunction } from 'i18next'
import React, { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Modal, Pressable, StyleSheet, Switch, View } from 'react-native'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { AGENT_COLORS } from '../../connected-agents/components/agentStyle'
import type { RoomAgentInRoom } from '../../connected-agents/rooms/hooks'
import {
  ROOM_READ_DEFAULT_END,
  type RoomReadEnd,
  type RoomReadNoticeWords,
} from '../../connected-agents/rooms/roomReadSwitch'

const RAW = { interpolation: { escapeValue: false } }

const styles = StyleSheet.create({
  block: { gap: 6, paddingVertical: 8 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  title: { flex: 1, fontFamily: 'SourceSans3-Bold', fontSize: 17, lineHeight: 22, color: AGENT_COLORS.text },
  line: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.muted },
  scrim: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { backgroundColor: '#FFFFFF', borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 20, gap: 12 },
  sheetTitle: { fontFamily: 'SourceSans3-Bold', fontSize: 20, lineHeight: 26, color: AGENT_COLORS.text },
  choice: { borderWidth: 1, borderColor: '#D9D9DE', borderRadius: 10, padding: 12, minHeight: 44 },
  chosen: { borderColor: AGENT_COLORS.primary, borderWidth: 2 },
  button: { backgroundColor: AGENT_COLORS.primary, borderRadius: 10, padding: 14, alignItems: 'center' },
  buttonText: { fontFamily: 'SourceSans3-Bold', fontSize: 17, color: '#FFFFFF' },
  link: { padding: 12, alignItems: 'center' },
  linkText: { fontFamily: 'SourceSans3-Bold', fontSize: 17, color: AGENT_COLORS.primary },
})

/** A date as the notice and the badge say it: day and short month, in the person's language. */
export const shortDate = (at: Date, locale: string): string =>
  at.toLocaleDateString(locale, { day: 'numeric', month: 'short' })

/** The notice's words in the owner's language (what members read in the room). */
export function noticeTextFor(t: TFunction, locale: string): (w: RoomReadNoticeWords) => string {
  return (w) => {
    if (w.state === 'off') return t('ConnectedAgents.RoomReads.NoticeOff', { owner: w.owner, ...RAW })
    return w.endsAt
      ? t('ConnectedAgents.RoomReads.NoticeOn', {
          owner: w.owner,
          count: w.maxPosts,
          date: shortDate(w.endsAt, locale),
          ...RAW,
        })
      : t('ConnectedAgents.RoomReads.NoticeOnUntilOff', { owner: w.owner, count: w.maxPosts, ...RAW })
  }
}

const WHY_KEY = {
  classRoom: 'ConnectedAgents.RoomReads.WhyClassRoom',
  noNotice: 'ConnectedAgents.RoomReads.WhyNoNotice',
  agentNotUpdated: 'ConnectedAgents.RoomReads.WhyUpdateAgent',
} as const

export type RoomReadConfirm = { end: RoomReadEnd; under18?: boolean }

/** The confirm sheet: the under-18 question when the room has no answer yet, then the end choices. */
export const RoomReadConfirmSheet: React.FC<{
  agentName: string
  askUnder18: boolean
  onConfirm: (choice: RoomReadConfirm) => void
  onCancel: () => void
}> = ({ agentName, askUnder18, onConfirm, onCancel }) => {
  const { t } = useTranslation()
  const [asking, setAsking] = useState(askUnder18)
  const [end, setEnd] = useState<RoomReadEnd>(ROOM_READ_DEFAULT_END)
  const [under18, setUnder18] = useState<boolean | undefined>(undefined)
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onCancel}>
      <View style={styles.scrim}>
        <Pressable
          style={styles.backdrop}
          onPress={onCancel}
          accessible={false}
          importantForAccessibility="no"
          testID={testIdWithKey('RoomReadConfirmScrim')}
        />
        <View style={styles.sheet} testID={testIdWithKey('RoomReadConfirm')}>
          {asking ? (
            <>
              <ThemedText style={styles.sheetTitle}>{t('ConnectedAgents.RoomReads.Under18Question')}</ThemedText>
              <ThemedText style={styles.line}>{t('ConnectedAgents.RoomReads.Under18Help')}</ThemedText>
              <Pressable
                style={styles.button}
                accessibilityRole="button"
                testID={testIdWithKey('RoomReadUnder18Yes')}
                onPress={() => onConfirm({ end, under18: true })}
              >
                <ThemedText style={styles.buttonText}>{t('ConnectedAgents.RoomReads.Under18Yes')}</ThemedText>
              </Pressable>
              <Pressable
                style={styles.button}
                accessibilityRole="button"
                testID={testIdWithKey('RoomReadUnder18No')}
                onPress={() => {
                  setUnder18(false)
                  setAsking(false)
                }}
              >
                <ThemedText style={styles.buttonText}>{t('ConnectedAgents.RoomReads.Under18No')}</ThemedText>
              </Pressable>
            </>
          ) : (
            <>
              <ThemedText style={styles.sheetTitle}>
                {t('ConnectedAgents.RoomReads.ConfirmTitle', { agent: agentName, ...RAW })}
              </ThemedText>
              <ThemedText style={styles.line}>
                {t('ConnectedAgents.RoomReads.ConfirmBody', { agent: agentName, ...RAW })}
              </ThemedText>
              {(['oneDay', 'sevenDays', 'untilOff'] as const).map((choice) => (
                <Pressable
                  key={choice}
                  style={[styles.choice, end === choice ? styles.chosen : null]}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: end === choice }}
                  testID={testIdWithKey(`RoomReadEnd-${choice}`)}
                  onPress={() => setEnd(choice)}
                >
                  <ThemedText>{t(`ConnectedAgents.RoomReads.End_${choice}`)}</ThemedText>
                </Pressable>
              ))}
              <Pressable
                style={styles.button}
                accessibilityRole="button"
                testID={testIdWithKey('RoomReadTurnOn')}
                onPress={() => onConfirm({ end, ...(under18 === false ? { under18: false } : {}) })}
              >
                <ThemedText style={styles.buttonText}>{t('ConnectedAgents.RoomReads.TurnOn')}</ThemedText>
              </Pressable>
            </>
          )}
          <Pressable
            style={styles.link}
            accessibilityRole="button"
            onPress={onCancel}
            testID={testIdWithKey('RoomReadCancel')}
          >
            <ThemedText style={styles.linkText}>{t('Global.Cancel')}</ThemedText>
          </Pressable>
        </View>
      </View>
    </Modal>
  )
}

/** One agent's switch, or why there is none, with its badge and label. */
export const RoomReadRow: React.FC<{
  agent: RoomAgentInRoom
  busy?: boolean
  failed?: boolean
  onTurnOn: () => void
  onTurnOff: () => void
}> = ({ agent, busy, failed, onTurnOn, onTurnOff }) => {
  const { t, i18n } = useTranslation()
  const reads = agent.reads
  if (!reads) return null
  const on = reads.badge?.state === 'on'
  const { availability } = reads
  const why = !availability.show && availability.why !== 'hidden' ? WHY_KEY[availability.why] : undefined
  if (!availability.show && !why && !reads.badge) return null
  return (
    <View style={styles.block} testID={testIdWithKey(`RoomRead-${agent.agentId}`)}>
      {availability.show || on ? (
        <View style={styles.top}>
          <ThemedText style={styles.title}>
            {t('ConnectedAgents.RoomReads.SwitchTitle', { agent: agent.name, ...RAW })}
          </ThemedText>
          <Switch
            value={on}
            disabled={busy}
            accessibilityLabel={t('ConnectedAgents.RoomReads.SwitchTitle', { agent: agent.name, ...RAW })}
            testID={testIdWithKey('RoomReadSwitch')}
            onValueChange={(next) => (next ? onTurnOn() : onTurnOff())}
          />
        </View>
      ) : null}
      {why ? (
        <ThemedText style={styles.line} testID={testIdWithKey('RoomReadWhy')}>
          {t(why, { agent: agent.name, ...RAW })}
        </ThemedText>
      ) : null}
      {reads.badge ? (
        <ThemedText style={styles.line} testID={testIdWithKey('RoomReadBadge')}>
          {reads.badge.state === 'ended'
            ? t('ConnectedAgents.RoomReads.BadgeEnded', { agent: agent.name, ...RAW })
            : reads.badge.endsAt
              ? t('ConnectedAgents.RoomReads.BadgeOn', {
                  agent: agent.name,
                  date: shortDate(reads.badge.endsAt, i18n.language),
                  ...RAW,
                })
              : t('ConnectedAgents.RoomReads.BadgeOnUntilOff', { agent: agent.name, ...RAW })}
        </ThemedText>
      ) : null}
      {on
        ? reads.labelKeys.map((key) => (
            <ThemedText key={key} style={styles.line} testID={testIdWithKey('RoomReadLabel')}>
              {t(key)}
            </ThemedText>
          ))
        : null}
      {failed ? <ThemedText style={styles.line}>{t('ConnectedAgents.RoomReads.NotChanged')}</ThemedText> : null}
    </View>
  )
}

export type RoomReadActions = {
  turnOn(agentId: string, choice: RoomReadConfirm): Promise<boolean>
  turnOff(agentId: string): Promise<boolean>
}

/** Every agent's row, with the confirm sheet. */
const RoomReadControls: React.FC<{ agents: RoomAgentInRoom[]; actions: RoomReadActions }> = ({ agents, actions }) => {
  const [confirming, setConfirming] = useState<RoomAgentInRoom>()
  const [busy, setBusy] = useState<string>()
  const [failed, setFailed] = useState<string>()
  const run = async (agentId: string, act: () => Promise<boolean>) => {
    setBusy(agentId)
    setFailed(undefined)
    const ok = await act().catch(() => false)
    setBusy(undefined)
    if (!ok) setFailed(agentId)
  }
  const shown = agents.filter((a) => a.reads)
  if (shown.length === 0) return null
  return (
    <>
      {shown.map((agent) => (
        <RoomReadRow
          key={agent.agentId}
          agent={agent}
          busy={busy === agent.agentId}
          failed={failed === agent.agentId}
          onTurnOn={() => setConfirming(agent)}
          onTurnOff={() => void run(agent.agentId, () => actions.turnOff(agent.agentId))}
        />
      ))}
      {confirming ? (
        <RoomReadConfirmSheet
          agentName={confirming.name}
          askUnder18={confirming.reads?.classRoom === undefined}
          onCancel={() => setConfirming(undefined)}
          onConfirm={(choice) => {
            const agentId = confirming.agentId
            setConfirming(undefined)
            void run(agentId, () => actions.turnOn(agentId, choice))
          }}
        />
      ) : null}
    </>
  )
}

export default RoomReadControls
