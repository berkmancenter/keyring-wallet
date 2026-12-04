/**
 * What a room says under the posts kept on the phone when nobody answered for it (`useRoomPosts` `saved`): they may be
 * old, with "Try again".
 *
 * @module rooms/components/RoomSaved
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { Pressable, View } from 'react-native'

import { ThemedText } from '../../../components/texts/ThemedText'
import { useTheme } from '../../../contexts/theme'
import { testIdWithKey } from '../../../utils/testable'

export const RoomSaved: React.FC<{ onTryAgain: () => void }> = ({ onTryAgain }) => {
  const { t } = useTranslation()
  const { ColorPalette } = useTheme()
  return (
    <View
      style={{ alignItems: 'center', gap: 6, paddingVertical: 8, paddingHorizontal: 16 }}
      accessibilityLiveRegion="polite"
      testID={testIdWithKey('RoomSaved')}
    >
      <ThemedText style={{ color: ColorPalette.grayscale.mediumGrey, textAlign: 'center' }}>
        {t('Rooms.SavedMayBeOld')}
      </ThemedText>
      <Pressable
        onPress={onTryAgain}
        accessibilityRole="button"
        hitSlop={12}
        testID={testIdWithKey('RoomSavedTryAgain')}
      >
        <ThemedText style={{ color: ColorPalette.brand.primary, fontWeight: 'bold' }}>{t('Rooms.TryAgain')}</ThemedText>
      </Pressable>
    </View>
  )
}

export default RoomSaved
