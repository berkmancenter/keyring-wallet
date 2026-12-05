/**
 * The question before notes on "Your profile" are deleted (12-05): one note ("Delete this note?") or every note listed
 * ("Delete all 3 notes?"), what it means for the apps and schools the person approved, then "Cancel" and "Delete" (or
 * "Delete all"), in that order. The contents only: the wiring presents it in a sheet. A view: "Delete" calls
 * `onConfirm` once and nothing else here sends anything; "Cancel" calls `onCancel`.
 *
 * @module connected-agents/screens/ProfileNoteDeleteSheet
 */
import React, { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, TouchableOpacity, View } from 'react-native'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { AGENT_COLORS } from '../components/agentStyle'

// As the other delete sheets (canvas frame 23): 16 pt sides, a 22 pt title, a 17 pt body, and two full-width 52 pt
// buttons, "Cancel" outlined in Keyring's purple first, then the delete filled in the danger red.
const styles = StyleSheet.create({
  sheet: { gap: 16, paddingHorizontal: 16, paddingTop: 20, paddingBottom: 16 },
  title: { fontFamily: 'SourceSans3-Bold', fontSize: 22, lineHeight: 28, color: AGENT_COLORS.text },
  body: { fontFamily: 'SourceSans3-Regular', fontSize: 17, lineHeight: 24, color: AGENT_COLORS.text },
  buttons: { gap: 12 },
  button: { minHeight: 52, borderRadius: 10, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  delete: { backgroundColor: AGENT_COLORS.danger },
  deleteText: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: '#FFFFFF' },
  cancel: { backgroundColor: '#FFFFFF', borderWidth: 2, borderColor: AGENT_COLORS.primary },
  cancelText: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: AGENT_COLORS.primary },
})

export interface ProfileNoteDeleteSheetProps {
  /** One note, or every note listed (`count` of them). */
  what: { kind: 'one' } | { kind: 'all'; count: number }
  /** "Delete" / "Delete all": the wiring closes the sheet and sends the deletes. */
  onConfirm: () => void
  /** "Cancel": nothing is sent. */
  onCancel: () => void
}

const ProfileNoteDeleteSheet: React.FC<ProfileNoteDeleteSheetProps> = ({ what, onConfirm, onCancel }) => {
  const { t } = useTranslation()
  // Once: a second press in the same frame sends nothing more.
  const pressed = useRef(false)
  const all = what.kind === 'all'
  const title = all
    ? t('ConnectedAgents.ProfileDeleteAllTitle', { count: what.count })
    : t('ConnectedAgents.ProfileNoteDeleteTitle')
  const body = all ? t('ConnectedAgents.ProfileDeleteAllBody') : t('ConnectedAgents.ProfileNoteDeleteBody')
  const confirm = all ? t('ConnectedAgents.ProfileDeleteAllConfirm') : t('ConnectedAgents.ProfileNoteDeleteConfirm')
  return (
    <View style={styles.sheet} testID={testIdWithKey('ProfileNoteDeleteSheet')}>
      <ThemedText style={styles.title} accessibilityRole="header">
        {title}
      </ThemedText>
      <ThemedText style={styles.body}>{body}</ThemedText>
      <View style={styles.buttons}>
        <TouchableOpacity
          style={[styles.button, styles.cancel]}
          onPress={onCancel}
          accessibilityRole="button"
          accessibilityLabel={t('Global.Cancel')}
          testID={testIdWithKey('ProfileNoteDeleteCancel')}
        >
          <ThemedText style={styles.cancelText}>{t('Global.Cancel')}</ThemedText>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.button, styles.delete]}
          onPress={() => {
            if (pressed.current) return
            pressed.current = true
            onConfirm()
          }}
          accessibilityRole="button"
          accessibilityLabel={confirm}
          testID={testIdWithKey('ProfileNoteDeleteConfirm')}
        >
          <ThemedText style={styles.deleteText}>{confirm}</ThemedText>
        </TouchableOpacity>
      </View>
    </View>
  )
}

export default ProfileNoteDeleteSheet
