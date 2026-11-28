import React from 'react'
import { ActivityIndicator, StyleSheet, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../../utils/testable'
import { AGENT_COLORS } from '../../components/agentStyle'
import type { HcpNoticeLine as HcpNoticeLineData } from '../status'

import { useHcpCopy } from './useHcpCopy'

type NoticeKey = HcpNoticeLineData['key']
/** Every key but RevokeTelling (which draws a spinner): each names its mark, or none, in HCP_NOTICE_ICONS. */
type SettledKey = Exclude<NoticeKey, 'RevokeTelling'>
type Tone = { bg: string; border: string; text: string }

// Canvas frame 55: telling in Keyring's purple with a spinner, told in green with a tick, not told in amber with a
// warning sign. The colour and the mark only repeat the words. "Revoked." alone (nothing was disclosed, so no one is
// left to tell) is not in the frame and is not a notice: it is bare text in the muted colour, with no box, no border
// and no mark, so that it does not read as one of the three notices.
// TONES is typed over every key and HCP_NOTICE_ICONS over every key but RevokeTelling, so a new notice variant is a type
// error here, never an inherited tick; only "Revoked." alone may go without a tone.
const TONES: { [K in NoticeKey]: K extends 'RevokeNothingDisclosed' ? undefined : Tone } = {
  RevokeTelling: { bg: '#F3EBF3', border: AGENT_COLORS.primary, text: AGENT_COLORS.text },
  RevokeTold: { bg: '#EEF6EA', border: '#7FB27A', text: '#1F4A1A' },
  RevokeNotTold: { bg: '#FFF6E5', border: '#F2C66D', text: AGENT_COLORS.warnText },
  RevokeNothingDisclosed: undefined,
}
/** The mark of each settled notice, or `undefined` for none: every settled key is named, with no catch-all. */
export type HcpNoticeIcons = { [K in SettledKey]: 'check' | 'alert-outline' | undefined }
export const HCP_NOTICE_ICONS: HcpNoticeIcons = {
  RevokeTold: 'check',
  RevokeNotTold: 'alert-outline',
  RevokeNothingDisclosed: undefined,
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

export interface HcpNoticeLineProps {
  /** The notice of a revoked record (`hcpNoticeLine`, or the `notice` of `hcpStatus`'s `StatusRevoked`). */
  line: HcpNoticeLineData
  /** Formats an ISO-8601 instant for this phone. */
  formatTime: (iso: string) => string
}

/**
 * The line that follows an HCP revoke (canvas frame 55; companion finding 6): "Revoked. Telling "<name>"…" while the
 * client is told, "… was told at <time>." once it has heard, or "… stops being usable at <time>." if telling it was
 * abandoned, or "Revoked." alone when nothing was disclosed to it. A status line, so it is announced as text, not as an alert.
 */
const HcpNoticeLine: React.FC<HcpNoticeLineProps> = ({ line, formatTime }) => {
  const hcp = useHcpCopy()
  const text =
    line.key === 'RevokeNothingDisclosed'
      ? hcp(line.key)
      : line.key === 'RevokeTelling'
        ? hcp(line.key, line.params)
        : hcp(line.key, { ...line.params, time: formatTime(line.params.time) })
  const tone = TONES[line.key]
  const icon = line.key === 'RevokeTelling' ? undefined : HCP_NOTICE_ICONS[line.key]
  const color = tone ? tone.text : AGENT_COLORS.muted
  return (
    <View
      style={tone ? [styles.box, { backgroundColor: tone.bg, borderColor: tone.border }] : styles.bare}
      accessible
      accessibilityLabel={text}
      testID={testIdWithKey('HcpNoticeLine')}
    >
      {line.key === 'RevokeTelling' ? <ActivityIndicator size="small" color={AGENT_COLORS.primary} /> : null}
      {icon ? <Icon name={icon} size={22} color={color} accessibilityElementsHidden /> : null}
      <ThemedText style={[styles.text, { color }]}>{text}</ThemedText>
    </View>
  )
}

export default HcpNoticeLine
