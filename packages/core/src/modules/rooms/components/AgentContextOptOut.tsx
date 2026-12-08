/**
 * Room info's member toggle "Keep my messages out of agents' context in this room" (room reads R6,
 * docs/plans/agent-connect-plan/2026-12-07-bam.md section 5.4; `connected-agents/rooms/roomReadSwitch.ts`
 * `optOutState` and `setOptOut`). Drawn only with the room reads switch on (the container passes the port only then),
 * and only where the room's profile lists the opt-out record. Its subline: "Agents that follow this room's rules leave
 * these messages out." A change writes a new record to the room and sends this phone's agents the room's offer again.
 *
 * @module rooms/components/AgentContextOptOut
 */
import type { TFunction } from 'i18next'
import React, { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, Switch, View } from 'react-native'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { AGENT_COLORS } from '../../connected-agents/components/agentStyle'
import type { OptOutWords } from '../../connected-agents/rooms/roomReadSwitch'

const RAW = { interpolation: { escapeValue: false } }

const styles = StyleSheet.create({
  block: { gap: 4, paddingVertical: 8 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  title: { flex: 1, fontFamily: 'SourceSans3-Bold', fontSize: 17, lineHeight: 22, color: AGENT_COLORS.text },
  line: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.muted },
})

export interface AgentContextOptOutPort {
  optOut?(roomId: string, memberDid: string): Promise<{ show: boolean; on?: boolean }>
  setOptOut?(input: {
    roomId: string
    exclude: boolean
    member: string
    words: OptOutWords
  }): Promise<{ ok: true; key: string } | { ok: false; code: 'notListed' | 'notWritten' }>
}

/** The record's visible sentence, in the member's language. */
export const optOutWordsFor =
  (t: TFunction): OptOutWords =>
  ({ exclude, member }) =>
    t(exclude ? 'ConnectedAgents.RoomOptOutNoticeOn' : 'ConnectedAgents.RoomOptOutNoticeOff', { member, ...RAW })

const AgentContextOptOut: React.FC<{
  roomId: string
  memberDid: string
  member: string
  port: AgentContextOptOutPort
}> = ({ roomId, memberDid, member, port }) => {
  const { t } = useTranslation()
  const [state, setState] = useState<{ show: boolean; on?: boolean }>({ show: false })
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const read = useCallback(async () => {
    const next = (await port.optOut?.(roomId, memberDid).catch(() => undefined)) ?? { show: false }
    setState(next)
  }, [port, roomId, memberDid])
  useEffect(() => {
    void read()
  }, [read])
  if (!state.show || !port.setOptOut) return null
  const setOptOut = port.setOptOut
  const onChange = async (exclude: boolean) => {
    setBusy(true)
    setFailed(false)
    const out = await setOptOut({ roomId, exclude, member, words: optOutWordsFor(t) }).catch(() => undefined)
    if (!out?.ok) setFailed(true)
    await read()
    setBusy(false)
  }
  return (
    <View style={styles.block} testID={testIdWithKey('RoomOptOut')}>
      <View style={styles.top}>
        <ThemedText style={styles.title}>{t('ConnectedAgents.RoomOptOutTitle')}</ThemedText>
        <Switch
          value={state.on === true}
          disabled={busy || state.on === undefined}
          accessibilityLabel={t('ConnectedAgents.RoomOptOutTitle')}
          testID={testIdWithKey('RoomOptOutSwitch')}
          onValueChange={(next) => void onChange(next)}
        />
      </View>
      <ThemedText style={styles.line}>{t('ConnectedAgents.RoomOptOutSubline')}</ThemedText>
      {failed ? (
        <ThemedText style={styles.line} testID={testIdWithKey('RoomOptOutFailed')}>
          {t('ConnectedAgents.RoomOptOutNotSaved')}
        </ThemedText>
      ) : null}
    </View>
  )
}

export default AgentContextOptOut
