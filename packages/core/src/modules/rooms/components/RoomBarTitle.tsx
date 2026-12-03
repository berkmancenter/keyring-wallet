/**
 * A room's title in the bar above its chat, in place of the header card the chat had under the bar (Alberto on 283.18:
 * the card said the bar's name again): the room's name on one line with a chevron, and under it, smaller, the community
 * and the kind of room. A tap anywhere on it opens the room's details, as a contact chat's title opens the contact's.
 * Until the room is known it is the bar's plain title, "Room", and not a control.
 *
 * The end of the member's access is in the details, not here.
 *
 * @module rooms/components/RoomBarTitle
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, StyleSheet, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import HeaderTitle from '../../../components/texts/HeaderTitle'
import { ThemedText } from '../../../components/texts/ThemedText'
import { useTheme } from '../../../contexts/theme'
import { testIdWithKey } from '../../../utils/testable'
import type { RoomSummary } from '../types'

import { roomCommunity } from './RoomHeader'
import { roomTitle } from './RoomRow'
import { tierWord } from './TierBadge'

/** The least a finger is given (the bar is 44 pt tall on an iPhone, 56 on Android). */
export const ROOM_BAR_TARGET = 44
/**
 * The bar does not grow with the person's text size, so two lines in it can only grow this far before the iPhone's
 * 44 pt bar would cut them: (22 + 16) × 1.15 = 43.7. The details say all of it at the person's own size.
 */
export const ROOM_BAR_TEXT_GROWTH = 1.15
export const ROOM_BAR_NAME_LINE = 22
export const ROOM_BAR_SMALL_LINE = 16

const styles = StyleSheet.create({
  press: {
    maxWidth: '100%',
    minWidth: ROOM_BAR_TARGET,
    minHeight: ROOM_BAR_TARGET,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.6 },
  nameRow: { flexDirection: 'row', alignItems: 'center', maxWidth: '100%' },
  name: { flexShrink: 1, fontSize: 18, lineHeight: ROOM_BAR_NAME_LINE, textAlign: 'center' },
  chevron: { flexShrink: 0 },
  smallRow: { flexDirection: 'row', alignItems: 'center', maxWidth: '100%' },
  small: { fontSize: 13, lineHeight: ROOM_BAR_SMALL_LINE },
  // A long community is cut and the kind of room stays: what may read the room must not be what is dropped.
  community: { flexShrink: 1 },
  kind: { flexShrink: 0 },
})

export interface RoomBarTitleProps {
  /** The room on screen, once it is known. */
  room?: Pick<RoomSummary, 'name' | 'nameFrom' | 'communityName' | 'tier'> & { communityDid?: string }
  onOpenDetails: () => void
  /** The bar's own colour for its words and icons, as the stack hands it to a title. */
  tintColor?: string
}

export const RoomBarTitle: React.FC<RoomBarTitleProps> = ({ room, onOpenDetails, tintColor }) => {
  const { t } = useTranslation()
  const { ColorPalette } = useTheme()
  if (!room) return <HeaderTitle>{t('Rooms.Room')}</HeaderTitle>
  // Full strength, not faded: the small line must be as readable on the dark gradient as the name is.
  const color = tintColor ?? ColorPalette.brand.headerText
  const name = roomTitle(t, room)
  const community = roomCommunity(room)
  const kind = tierWord(t, room.tier)
  const said = [community, kind].filter(Boolean)
  return (
    <Pressable
      onPress={onOpenDetails}
      accessibilityRole="button"
      accessibilityLabel={[name, ...said].join(', ')}
      accessibilityHint={t('Rooms.DetailsHint') as string}
      hitSlop={{ left: 8, right: 8 }}
      style={({ pressed }) => [styles.press, pressed && styles.pressed]}
      testID={testIdWithKey('RoomDetailsOpen')}
    >
      <View style={styles.nameRow}>
        <ThemedText
          variant="headerTitle"
          style={[styles.name, { color }]}
          numberOfLines={1}
          ellipsizeMode="tail"
          maxFontSizeMultiplier={ROOM_BAR_TEXT_GROWTH}
          testID={testIdWithKey('RoomBarName')}
        >
          {name}
        </ThemedText>
        <Icon
          name="chevron-right"
          size={20}
          color={color}
          style={styles.chevron}
          testID={testIdWithKey('RoomBarChevron')}
        />
      </View>
      {said.length ? (
        <View style={styles.smallRow} testID={testIdWithKey('RoomBarWhere')}>
          {community ? (
            <ThemedText
              style={[styles.small, styles.community, { color }]}
              numberOfLines={1}
              ellipsizeMode="tail"
              maxFontSizeMultiplier={ROOM_BAR_TEXT_GROWTH}
              testID={testIdWithKey('RoomBarCommunity')}
            >
              {community}
            </ThemedText>
          ) : null}
          {kind ? (
            <ThemedText
              style={[styles.small, styles.kind, { color }]}
              numberOfLines={1}
              maxFontSizeMultiplier={ROOM_BAR_TEXT_GROWTH}
              testID={testIdWithKey('RoomBarKind')}
            >
              {community ? ` · ${kind}` : kind}
            </ThemedText>
          ) : null}
        </View>
      ) : null}
    </Pressable>
  )
}

export default RoomBarTitle
