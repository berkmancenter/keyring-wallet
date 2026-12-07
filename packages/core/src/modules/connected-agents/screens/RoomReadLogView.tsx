/**
 * "Posts it was shown here" (room reads R6; docs/plans/agent-connect-plan/2026-12-07-bam.md section 8.5, D-new-5):
 * the posts of one room the owner's agent reported it was shown (`rooms/roomReadLog.ts`), titled "Posts <agent> was
 * shown in <room>". Each row is the post's author, when it was shown, whether with a mention in the room or in the
 * owner's own chat with the agent, and the post's key. **Never the post's text:** the rows carry none
 * (`RoomReadLogRow`), and nothing here reads a post.
 *
 * {@link RoomReadLogLink} is the line in Room info that opens it, per agent; it is drawn only where the reads port has
 * `readLog`, which it has only with the room reads switch on.
 *
 * @module connected-agents/screens/RoomReadLogView
 */
import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FlatList, Modal, Pressable, StyleSheet, View } from 'react-native'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { AGENT_COLORS } from '../components/agentStyle'
import type { RoomReadLogRow } from '../rooms/roomReadLog'

const RAW = { interpolation: { escapeValue: false } }

const styles = StyleSheet.create({
  scrim: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    padding: 20,
    gap: 12,
    maxHeight: '85%',
  },
  title: { fontFamily: 'SourceSans3-Bold', fontSize: 20, lineHeight: 26, color: AGENT_COLORS.text },
  line: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.muted },
  row: { paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#ECECEF', gap: 2 },
  author: { fontFamily: 'SourceSans3-Bold', fontSize: 17, lineHeight: 22, color: AGENT_COLORS.text },
  link: { minHeight: 44, justifyContent: 'center', paddingVertical: 8 },
  linkText: { fontFamily: 'SourceSans3-Bold', fontSize: 17, color: AGENT_COLORS.primary },
  close: { padding: 12, alignItems: 'center' },
})

/** When a post was shown, in the person's language. */
const shownAt = (iso: string, locale: string): string =>
  new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

export const RoomReadLogView: React.FC<{
  agentName: string
  roomName: string
  rows: readonly RoomReadLogRow[]
  /** The name the room shows for an author, where known; else the author as reported. */
  nameOf?: (author: string) => string | undefined
}> = ({ agentName, roomName, rows, nameOf }) => {
  const { t, i18n } = useTranslation()
  return (
    <View style={{ gap: 12, flexShrink: 1 }} testID={testIdWithKey('RoomReadLog')}>
      <ThemedText style={styles.title} accessibilityRole="header">
        {t('ConnectedAgents.RoomReadLogTitle', { agent: agentName, room: roomName, ...RAW })}
      </ThemedText>
      <ThemedText style={styles.line}>{t('ConnectedAgents.RoomReadLogSubline')}</ThemedText>
      {rows.length === 0 ? (
        <ThemedText style={styles.line} testID={testIdWithKey('RoomReadLogEmpty')}>
          {t('ConnectedAgents.RoomReadLogEmpty', { agent: agentName, ...RAW })}
        </ThemedText>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(r) => `${r.key} ${r.version} ${r.shownAt}`}
          renderItem={({ item }) => (
            <View style={styles.row} accessible testID={testIdWithKey('RoomReadLogRow')}>
              <ThemedText style={styles.author}>{nameOf?.(item.author) ?? item.author}</ThemedText>
              <ThemedText style={styles.line}>
                {t(item.mentionKey ? 'ConnectedAgents.RoomReadLogWithMention' : 'ConnectedAgents.RoomReadLogInRecall', {
                  time: shownAt(item.shownAt, i18n.language),
                  ...RAW,
                })}
              </ThemedText>
              <ThemedText style={styles.line}>
                {t('ConnectedAgents.RoomReadLogPostKey', { key: item.key, ...RAW })}
              </ThemedText>
            </View>
          )}
        />
      )}
    </View>
  )
}

export interface RoomReadLogPort {
  readLog?(agentId: string, roomId: string): Promise<RoomReadLogRow[]>
}

/** Room info's "Posts it was shown here" for one agent: opens {@link RoomReadLogView} over a scrim. */
export const RoomReadLogLink: React.FC<{
  agentId: string
  agentName: string
  roomId: string
  roomName: string
  port: RoomReadLogPort
}> = ({ agentId, agentName, roomId, roomName, port }) => {
  const { t } = useTranslation()
  const [rows, setRows] = useState<RoomReadLogRow[]>()
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open || !port.readLog) return
    let live = true
    void port
      .readLog(agentId, roomId)
      .catch(() => [])
      .then((next) => {
        if (live) setRows(next)
      })
    return () => {
      live = false
    }
  }, [open, port, agentId, roomId])
  if (!port.readLog) return null
  const close = () => {
    setOpen(false)
    setRows(undefined)
  }
  return (
    <>
      <Pressable
        style={styles.link}
        accessibilityRole="button"
        onPress={() => setOpen(true)}
        testID={testIdWithKey('RoomReadLogOpen')}
      >
        <ThemedText style={styles.linkText}>{t('ConnectedAgents.RoomReadLogOpen')}</ThemedText>
      </Pressable>
      {open ? (
        <Modal visible transparent animationType="slide" onRequestClose={close}>
          <View style={styles.scrim}>
            <Pressable
              style={styles.backdrop}
              onPress={close}
              accessible={false}
              importantForAccessibility="no"
              testID={testIdWithKey('RoomReadLogScrim')}
            />
            <View style={styles.sheet}>
              {rows ? <RoomReadLogView agentName={agentName} roomName={roomName} rows={rows} /> : null}
              <Pressable
                style={styles.close}
                accessibilityRole="button"
                onPress={close}
                testID={testIdWithKey('RoomReadLogClose')}
              >
                <ThemedText style={styles.linkText}>{t('Global.Close')}</ThemedText>
              </Pressable>
            </View>
          </View>
        </Modal>
      ) : null}
    </>
  )
}

export default RoomReadLogView
