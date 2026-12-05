/**
 * The sheets of a memory's screen (§3.19, §6; step 7.31 part 3): "Add a memory" and Edit ({@link MemoryItemEditSheet})
 * and "Delete this memory?" ({@link MemoryItemDeleteSheet}). The contents only: the caller presents them, and makes
 * every call through the props. Neither says who wrote an item: that waits on the VTA returning writers (§10 item 28).
 *
 * @module connected-agents/screens/MemoryItemSheets
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, ScrollView, StyleSheet, TextInput, TouchableOpacity, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { AGENT_COLORS } from '../components/agentStyle'
import { type MemoryItemSaveResult, memoryTextTooLong } from '../memoryItems'

/** A memory's name as typed: i18next's escaping would turn an apostrophe into &#39;. */
const RAW = { interpolation: { escapeValue: false } }

/** What a save came to, as the sheet words it. */
export type MemoryItemSaveOutcome = 'saved' | 'notSaved' | 'noAnswer' | 'tooLong' | 'conflict'

/**
 * What a save's answer means, honestly. `ok` is saved. A VTA that took the put and did not answer may have saved it
 * (`noAnswer`, as is a save that threw). Over the limit is `tooLong`. A version conflict on an edit is `conflict`:
 * nothing was saved. A conflict on "Add a memory" (`expectedVersion` 0, so a live item is already at the key) is
 * `saved` when an earlier try of this sheet, under the same key, had no answer: that try saved it. Without one, the
 * key was taken by something else and nothing was saved. Every other answer is a definite "not saved".
 */
export function memoryItemSaveOutcome(
  result: MemoryItemSaveResult | undefined,
  mode: 'add' | 'edit',
  earlierNoAnswer = false
): MemoryItemSaveOutcome {
  if (result === undefined) return 'noAnswer'
  if (result.ok) return 'saved'
  switch (result.reason) {
    case 'noAnswer':
      return 'noAnswer'
    case 'tooLong':
      return 'tooLong'
    case 'conflict':
      if (mode === 'edit') return 'conflict'
      return earlierNoAnswer ? 'saved' : 'notSaved'
    default:
      return 'notSaved'
  }
}

const OUTCOME_WORDS: Record<Exclude<MemoryItemSaveOutcome, 'saved'>, string> = {
  notSaved: 'ConnectedAgents.MemoryItemNotSaved',
  noAnswer: 'ConnectedAgents.MemoryItemNoAnswer',
  tooLong: 'ConnectedAgents.MemoryItemTooLong',
  conflict: 'ConnectedAgents.MemoryItemConflict',
}

// As "Add to my profile?" (canvas frame 51's field, frame 23's sheet): 16 pt sides, a 22 pt title, a 17 pt body, and
// two full-width 52 pt buttons; the save filled in Keyring's purple, the delete in the danger red.
const styles = StyleSheet.create({
  screen: { flex: 1 },
  sheet: { gap: 16, paddingHorizontal: 16, paddingTop: 20, paddingBottom: 16 },
  title: { fontFamily: 'SourceSans3-Bold', fontSize: 22, lineHeight: 28, color: AGENT_COLORS.text },
  label: { fontFamily: 'SourceSans3-Bold', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.text },
  body: { fontFamily: 'SourceSans3-Regular', fontSize: 17, lineHeight: 24, color: AGENT_COLORS.text },
  helper: { fontFamily: 'SourceSans3-Regular', fontSize: 16, lineHeight: 21, color: AGENT_COLORS.muted },
  input: {
    borderWidth: 2,
    borderColor: AGENT_COLORS.primary,
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    minHeight: 96,
    fontFamily: 'SourceSans3-Regular',
    fontSize: 17,
    color: AGENT_COLORS.text,
    backgroundColor: '#FFFFFF',
    textAlignVertical: 'top',
  },
  warn: { fontFamily: 'SourceSans3-Regular', fontSize: 16, lineHeight: 21, color: AGENT_COLORS.danger },
  buttons: { gap: 12 },
  button: {
    minHeight: 52,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
    flexDirection: 'row',
  },
  filled: { backgroundColor: AGENT_COLORS.primary },
  filledText: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: '#FFFFFF' },
  danger: { backgroundColor: AGENT_COLORS.danger },
  off: { opacity: 0.4 },
  outlined: { backgroundColor: '#FFFFFF', borderWidth: 2, borderColor: AGENT_COLORS.primary },
  outlinedText: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: AGENT_COLORS.primary },
})

export interface MemoryItemEditSheetProps {
  /** "Add a memory" (an empty field) or Edit (the item's text in the field). */
  mode: 'add' | 'edit'
  /** The memory's name as the screen's title shows it ("Unnamed memory" for one with none). */
  memoryName: string
  /** Edit: the item's text, as listed. */
  initialText?: string
  /** "Save": the caller's put, with the field's text. Called once while one is open. */
  onSave: (text: string) => Promise<MemoryItemSaveOutcome>
  /** The save came back saved: the caller closes the sheet, says "Memory saved." and reads the memory again. */
  onSaved: () => void
  /** "Cancel": closes; nothing more is sent. Off while a save is open. */
  onClose: () => void
}

/**
 * "Add a memory" (§6) and Edit: the title ("Add a memory", or "Memory" for an edit), the field "What do you want
 * remembered?", the lines "Saved in "<memory>"." and "Agents that can use "<memory>" can read it.", the note "Memory is
 * stored as text on your VTA. It is not a place for secrets.", then "Save" and "Cancel".
 *
 * - "Save" is off while the text is empty, over 64 KiB (the sheet then says "That's too long to save. Make it
 *   shorter."), unchanged in an edit, or after a version conflict (the memory is to be looked at again first).
 * - Not saved: "We couldn't reach your VTA, so this memory wasn't saved."; not known: "Your VTA didn't answer, so we
 *   don't know if this memory was saved."; a conflict: "This memory changed after you opened it. Nothing was saved.
 *   Look at it again, then try." The text is kept each time.
 */
export const MemoryItemEditSheet: React.FC<MemoryItemEditSheetProps> = ({
  mode,
  memoryName,
  initialText = '',
  onSave,
  onSaved,
  onClose,
}) => {
  const { t } = useTranslation()
  const [text, setText] = useState(initialText)
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<Exclude<MemoryItemSaveOutcome, 'saved'> | undefined>()
  // Once while open: the ref holds before the re-render that disables "Save", so a second press sends nothing.
  const open = useRef(false)
  const mounted = useRef(true)
  useEffect(
    () => () => {
      mounted.current = false
    },
    []
  )

  const trimmed = text.trim()
  const tooLong = memoryTextTooLong(text)
  const unchanged = mode === 'edit' && trimmed === initialText.trim()
  const saveOff = busy || trimmed === '' || tooLong || unchanged || outcome === 'conflict'

  const save = useCallback(async () => {
    if (open.current || saveOff) return
    open.current = true
    setBusy(true)
    let result: MemoryItemSaveOutcome
    try {
      result = await onSave(text)
    } catch {
      result = 'noAnswer'
    }
    open.current = false
    if (!mounted.current) return
    setBusy(false)
    if (result === 'saved') onSaved()
    else setOutcome(result)
  }, [onSave, onSaved, saveOff, text])

  const field = t('ConnectedAgents.AddMemoryField')
  const saveWord = t('Global.Save')
  return (
    <KeyboardAvoidingView style={styles.screen} behavior="padding" testID={testIdWithKey('MemoryItemEditSheet')}>
      <ScrollView contentContainerStyle={styles.sheet} keyboardShouldPersistTaps="handled">
        <ThemedText style={styles.title} accessibilityRole="header">
          {mode === 'add' ? t('ConnectedAgents.AddMemoryTitle') : t('ConnectedAgents.MemoryItemTitle')}
        </ThemedText>
        <ThemedText style={styles.label}>{field}</ThemedText>
        <TextInput
          value={text}
          onChangeText={(next) => {
            setText(next)
            if (outcome !== 'conflict') setOutcome(undefined)
          }}
          multiline
          editable={!busy}
          style={styles.input}
          accessibilityLabel={field}
          testID={testIdWithKey('MemoryItemText')}
        />
        {tooLong ? (
          <ThemedText style={styles.warn} accessibilityRole="alert" testID={testIdWithKey('MemoryItemTooLong')}>
            {t('ConnectedAgents.MemoryItemTooLong')}
          </ThemedText>
        ) : null}
        <ThemedText style={styles.body}>
          {t('ConnectedAgents.AddMemorySavesTo', { memory: memoryName, ...RAW })}
        </ThemedText>
        <ThemedText style={styles.body}>
          {t('ConnectedAgents.AddMemoryAgentsRead', { memory: memoryName, ...RAW })}
        </ThemedText>
        <ThemedText style={styles.helper}>{t('ConnectedAgents.MemoryIsText')}</ThemedText>
        {outcome && !(outcome === 'tooLong' && tooLong) ? (
          <ThemedText style={styles.body} accessibilityRole="alert" testID={testIdWithKey('MemoryItemOutcome')}>
            {t(OUTCOME_WORDS[outcome])}
          </ThemedText>
        ) : null}
        <View style={styles.buttons}>
          <TouchableOpacity
            style={[styles.button, styles.filled, saveOff && styles.off]}
            onPress={save}
            disabled={saveOff}
            accessibilityRole="button"
            accessibilityLabel={saveWord}
            accessibilityState={{ disabled: saveOff, busy }}
            testID={testIdWithKey('MemoryItemSave')}
          >
            {busy ? <ActivityIndicator color="#FFFFFF" style={{ marginRight: 8 }} /> : null}
            <ThemedText style={styles.filledText}>{saveWord}</ThemedText>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.button, styles.outlined, busy && styles.off]}
            onPress={onClose}
            // While "Save" is open, closing would say nothing of what it came to.
            disabled={busy}
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            accessibilityLabel={t('Global.Cancel')}
            testID={testIdWithKey('MemoryItemCancel')}
          >
            <ThemedText style={styles.outlinedText}>{t('Global.Cancel')}</ThemedText>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

export interface MemoryItemDeleteSheetProps {
  /** The memory's name as the screen's title shows it. */
  memoryName: string
  /** "Delete": the caller closes the sheet and sends the delete. Called once. */
  onConfirm: () => void
  /** "Keep": nothing is sent. */
  onKeep: () => void
}

/**
 * "Delete this memory?" (§6): the body "Agents that use "<memory>" won't be able to read it any more. A copy you added
 * to your profile stays there.", then "Keep" and "Delete". A view: "Delete" calls `onConfirm` once and nothing else
 * here sends anything.
 */
export const MemoryItemDeleteSheet: React.FC<MemoryItemDeleteSheetProps> = ({ memoryName, onConfirm, onKeep }) => {
  const { t } = useTranslation()
  // Once: a second press in the same frame sends nothing more.
  const pressed = useRef(false)
  const deleteWord = t('ConnectedAgents.MemoryItemDelete')
  return (
    <View style={styles.sheet} testID={testIdWithKey('MemoryItemDeleteSheet')}>
      <ThemedText style={styles.title} accessibilityRole="header">
        {t('ConnectedAgents.DeleteItemTitle')}
      </ThemedText>
      <ThemedText style={styles.body}>
        {t('ConnectedAgents.DeleteItemBodyAgents', { memory: memoryName, ...RAW })}
      </ThemedText>
      <View style={styles.buttons}>
        <TouchableOpacity
          style={[styles.button, styles.outlined]}
          onPress={onKeep}
          accessibilityRole="button"
          accessibilityLabel={t('ConnectedAgents.Keep')}
          testID={testIdWithKey('MemoryItemDeleteKeep')}
        >
          <ThemedText style={styles.outlinedText}>{t('ConnectedAgents.Keep')}</ThemedText>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.button, styles.danger]}
          onPress={() => {
            if (pressed.current) return
            pressed.current = true
            onConfirm()
          }}
          accessibilityRole="button"
          accessibilityLabel={deleteWord}
          testID={testIdWithKey('MemoryItemDeleteConfirm')}
        >
          <ThemedText style={styles.filledText}>{deleteWord}</ThemedText>
        </TouchableOpacity>
      </View>
    </View>
  )
}
