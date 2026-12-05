import React, { useEffect, useState } from 'react'
import { ActivityIndicator, StyleSheet, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../../utils/testable'
import { AGENT_COLORS } from '../../components/agentStyle'
import type { HcpNoticeLine as HcpNoticeLineData } from '../status'

import { useHcpCopy } from './useHcpCopy'

type NoticeKey = HcpNoticeLineData['key']
/** The two keys of a notice still being sent: each draws a spinner. */
type PendingKey = 'RevokeTelling' | 'RevokeWaitingForAgent'
/** Every key but the pending ones: each names its mark, or none, in HCP_NOTICE_ICONS. */
type SettledKey = Exclude<NoticeKey, PendingKey>
type Tone = { bg: string; border: string; text: string }

// Canvas frame 55: telling in Keyring's purple with a spinner, told in green with a tick, not told in amber with a
// warning sign. The colour and the mark only repeat the words. "Revoked." alone (nothing was disclosed, so no one is
// left to tell) is not in the frame and is not a notice: it is bare text in the muted colour, with no box, no border
// and no mark, so that it does not read as one of the three notices.
// TONES is typed over every key and HCP_NOTICE_ICONS over every key but RevokeTelling, so a new notice variant is a type
// error here, never an inherited tick; only "Revoked." alone may go without a tone.
const TONES: { [K in NoticeKey]: K extends 'RevokeNothingDisclosed' ? undefined : Tone } = {
  RevokeTelling: { bg: '#F3EBF3', border: AGENT_COLORS.primary, text: AGENT_COLORS.text },
  RevokeWaitingForAgent: { bg: '#F3EBF3', border: AGENT_COLORS.primary, text: AGENT_COLORS.text },
  RevokeTold: { bg: '#EEF6EA', border: '#7FB27A', text: '#1F4A1A' },
  RevokeNotTold: { bg: '#FFF6E5', border: '#F2C66D', text: AGENT_COLORS.warnText },
  RevokeNothingDisclosed: undefined,
  // #1130's three further endings. Not told, its time already past: the amber of not told.
  RevokeNotToldPast: { bg: '#FFF6E5', border: '#F2C66D', text: AGENT_COLORS.warnText },
  // The grant had already ended, or the client had let it go: nothing was owed, so the safe green of told.
  RevokeAlreadyEnded: { bg: '#EEF6EA', border: '#7FB27A', text: '#1F4A1A' },
  RevokeAlreadyDisconnected: { bg: '#EEF6EA', border: '#7FB27A', text: '#1F4A1A' },
}
/** The mark of each settled notice, or `undefined` for none: every settled key is named, with no catch-all. */
export type HcpNoticeIcons = { [K in SettledKey]: 'check' | 'alert-outline' | undefined }
export const HCP_NOTICE_ICONS: HcpNoticeIcons = {
  RevokeTold: 'check',
  RevokeNotTold: 'alert-outline',
  RevokeNothingDisclosed: undefined,
  RevokeNotToldPast: 'alert-outline',
  RevokeAlreadyEnded: 'check',
  RevokeAlreadyDisconnected: 'check',
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'flex-start',
    borderWidth: 1.5,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  // No box, but the same row as styles.box, so the text's flex: 1 acts along the width as it does in the boxed lines.
  bare: { flexDirection: 'row' },
  text: { flex: 1, fontFamily: 'SourceSans3-Bold', fontSize: 17, lineHeight: 23 },
})

/**
 * How long 'Revoked. Telling "<name>"…' shows with no confirmation before it says the site will be told when it is
 * next online (12-05: it stayed for 2 minutes while the site was offline). The access has already ended; only the
 * notice waits, and a confirmation that comes later still shows "was told at".
 */
export const HCP_TELLING_LATER_MS = 10 * 1000

export interface HcpNoticeLineProps {
  /** The notice of a revoked record (`hcpNoticeLine`, or the `notice` of `hcpStatus`'s `StatusRevoked`). */
  line: HcpNoticeLineData
  /** Formats an ISO-8601 instant for this phone. */
  formatTime: (iso: string) => string
  /**
   * When the revoke was recorded (the connection's `revokedAt`, on this phone's clock). The 10 s before "Telling…"
   * gives way are measured from it, or from when this line first showed if that is earlier: once, whatever re-renders,
   * re-reads and polls, and a screen opened again later shows the later line at once. Left out, from when the line
   * first showed here.
   */
  revokedAt?: string
  /** The phone's clock; `Date.now` by default. */
  now?: () => number
}

/**
 * Whether a "Telling…" line has waited {@link HCP_TELLING_LATER_MS} with no confirmation. The start is fixed: the
 * revoke's own time, or when the line first showed (kept in state, so a re-render or a poll's new record does not move
 * it). One timer wakes the line at the deadline; nothing polls.
 */
function useTellingLater(telling: boolean, revokedAt: string | undefined, now: () => number): boolean {
  const [shownAt] = useState(() => now())
  const revoked = revokedAt === undefined ? Number.NaN : Date.parse(revokedAt)
  const due = (Number.isNaN(revoked) ? shownAt : Math.min(revoked, shownAt)) + HCP_TELLING_LATER_MS
  const [, wake] = useState(0)
  useEffect(() => {
    if (!telling) return undefined
    const left = due - now()
    if (left <= 0) return undefined
    const timer = setTimeout(() => wake((n) => n + 1), left)
    return () => clearTimeout(timer)
  }, [telling, due, now])
  return telling && now() >= due
}

/**
 * The line that follows an HCP revoke (canvas frame 55; companion finding 6): "Revoked. Telling "<name>"…" while the
 * client is told, "… was told at <time>." once it has heard, or "… stops being usable at <time>." if telling it was
 * abandoned ("… stopped being usable at <time>." once that time has passed), "… had already ended" or "… had already
 * disconnected, so there was nothing to tell", or "Revoked." alone when nothing was disclosed to it. A status line, so it is announced as text, not as an alert.
 * A notice still waiting reads one way whichever of its two states the poll has read ("telling", or "telling" with the
 * grant listed revoked by the VTA, `RevokeWaitingForAgent`): "Telling…" with its spinner until
 * {@link HCP_TELLING_LATER_MS} after the revoke, then '… "<name>" will be told when it's next online.' with none, until
 * the notice settles. So an offline site goes "Telling…", then the later line, and stays there; "Waiting for the agent
 * to confirm" (`RevokeWaitingForAgent`'s own words) is no longer drawn.
 */
const HcpNoticeLine: React.FC<HcpNoticeLineProps> = ({ line, formatTime, revokedAt, now = Date.now }) => {
  const hcp = useHcpCopy()
  // A notice still waiting, either state: its name, for "Telling…" and the later line.
  const waitingName =
    line.key === 'RevokeTelling' || line.key === 'RevokeWaitingForAgent' ? line.params.name : undefined
  const later = useTellingLater(waitingName !== undefined, revokedAt, now)
  const text =
    waitingName !== undefined
      ? hcp(later ? 'RevokeTellingLater' : 'RevokeTelling', { name: waitingName })
      : !('params' in line)
        ? hcp(line.key)
        : 'time' in line.params
          ? hcp(line.key, { ...line.params, time: formatTime(line.params.time) })
          : hcp(line.key, line.params)
  const tone = TONES[line.key]
  const pending = line.key === 'RevokeTelling' || line.key === 'RevokeWaitingForAgent'
  const icon = pending ? undefined : HCP_NOTICE_ICONS[line.key]
  // The later line waits with no spinner: nothing more happens on this screen until the site is next online.
  const spinner = pending && !later
  const color = tone ? tone.text : AGENT_COLORS.muted
  return (
    <View
      style={tone ? [styles.box, { backgroundColor: tone.bg, borderColor: tone.border }] : styles.bare}
      accessible
      accessibilityLabel={text}
      testID={testIdWithKey('HcpNoticeLine')}
    >
      {spinner ? <ActivityIndicator size="small" color={AGENT_COLORS.primary} /> : null}
      {icon ? <Icon name={icon} size={22} color={color} accessibilityElementsHidden /> : null}
      <ThemedText style={[styles.text, { color }]}>{text}</ThemedText>
    </View>
  )
}

export default HcpNoticeLine
