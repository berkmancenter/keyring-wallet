/**
 * Room info's ceiling setting for the room's governance (room reads R6, docs/plans/agent-connect-plan/2026-12-07-bam.md
 * section 5.4): "Not allowed", "See mentions only" or "May read recent messages", written to the room record
 * (`connected-agents/rooms/roomReads.ts` `roomAgentReadsCeilingMembers`). Drawn only with the room reads switch on, for
 * a member who curates or administers the room, and only where the port can read and write the room record. No such
 * port exists in the app yet (`RoomRecordSettings`), so it is drawn in tests only.
 *
 * @module rooms/components/RoomAgentReadsCeiling
 */
import React, { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { AGENT_COLORS } from '../../connected-agents/components/agentStyle'
import { type RoomAgentReadsCeiling, roomAgentReadsCeiling } from '../../connected-agents/rooms/roomReads'

const styles = StyleSheet.create({
  block: { gap: 6, paddingVertical: 8 },
  title: { fontFamily: 'SourceSans3-Bold', fontSize: 17, lineHeight: 22, color: AGENT_COLORS.text },
  line: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.muted },
  choice: { borderWidth: 1, borderColor: '#D9D9DE', borderRadius: 10, padding: 12, minHeight: 44 },
  chosen: { borderColor: AGENT_COLORS.primary, borderWidth: 2 },
  choiceText: { fontFamily: 'SourceSans3-Regular', fontSize: 17, lineHeight: 22, color: AGENT_COLORS.text },
})

export interface RoomAgentReadsCeilingPort {
  roomRecord?(roomId: string): Promise<Record<string, unknown> | undefined>
  setCeiling?(roomId: string, ceiling: RoomAgentReadsCeiling): Promise<void>
}

const CHOICES: { ceiling: RoomAgentReadsCeiling; words: string; id: string }[] = [
  { ceiling: 'notAllowed', words: 'ConnectedAgents.RoomCeilingNotAllowed', id: 'RoomCeilingNotAllowed' },
  { ceiling: 'mentionsOnly', words: 'ConnectedAgents.RoomCeilingMentionsOnly', id: 'RoomCeilingMentionsOnly' },
  { ceiling: 'recentPosts', words: 'ConnectedAgents.RoomCeilingRecentPosts', id: 'RoomCeilingRecentPosts' },
]

const RoomAgentReadsCeilingSetting: React.FC<{
  roomId: string
  port: RoomAgentReadsCeilingPort
  onChanged?: () => void
}> = ({ roomId, port, onChanged }) => {
  const { t } = useTranslation()
  const [read, setRead] = useState<{ ok: boolean; ceiling?: RoomAgentReadsCeiling }>({ ok: false })
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const load = useCallback(async () => {
    const record = await port.roomRecord?.(roomId).catch(() => undefined)
    setRead(record ? { ok: true, ceiling: roomAgentReadsCeiling(record) } : { ok: false })
  }, [port, roomId])
  useEffect(() => {
    void load()
  }, [load])
  if (!port.setCeiling || !read.ok) return null
  const setCeiling = port.setCeiling
  const choose = async (ceiling: RoomAgentReadsCeiling) => {
    setBusy(true)
    setFailed(false)
    await setCeiling(roomId, ceiling).catch(() => setFailed(true))
    await load()
    setBusy(false)
    onChanged?.()
  }
  // A room record that states no ceiling reads as "See mentions only", as agents are given there.
  const current = read.ceiling ?? 'mentionsOnly'
  return (
    <View style={styles.block} testID={testIdWithKey('RoomCeiling')}>
      <ThemedText style={styles.title}>{t('ConnectedAgents.RoomCeilingTitle')}</ThemedText>
      {CHOICES.map((c) => (
        <Pressable
          key={c.ceiling}
          accessibilityRole="radio"
          accessibilityState={{ checked: current === c.ceiling, disabled: busy }}
          disabled={busy}
          style={[styles.choice, current === c.ceiling ? styles.chosen : null]}
          testID={testIdWithKey(c.id)}
          onPress={() => void choose(c.ceiling)}
        >
          <ThemedText style={styles.choiceText}>{t(c.words)}</ThemedText>
        </Pressable>
      ))}
      {failed ? (
        <ThemedText style={styles.line} testID={testIdWithKey('RoomCeilingFailed')}>
          {t('ConnectedAgents.RoomCeilingNotSaved')}
        </ThemedText>
      ) : null}
    </View>
  )
}

export default RoomAgentReadsCeilingSetting
