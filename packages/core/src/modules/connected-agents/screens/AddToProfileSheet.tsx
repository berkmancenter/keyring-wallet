import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, ScrollView, StyleSheet, TextInput, TouchableOpacity, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { AGENT_COLORS } from '../components/agentStyle'
import { type HcpAddMemoryResult, HCP_MEMORY_MAX_CHARS, hcpMemoryTextValid } from '../hcp/newMemory'

export interface AddToProfileSheetProps {
  /** The item's words, as the memory's screen shows them: the field starts with them, and the person may change them. */
  initialText: string
  /**
   * "Add": the caller's call to "Add a note"'s own save (`useHcpActions().newMemory`, `hcp/newMemory.ts`), with the
   * field's text. Called only on "Add", once while one is open; this view never imports it.
   */
  onAdd: (text: string) => Promise<HcpAddMemoryResult>
  /**
   * "Don't add", or "Done" once added: closes the sheet. "Don't add" sends nothing (and is off while "Add" is
   * open), so the item stays in the agent's memory only.
   */
  onClose: () => void
}

/** What "Add" came to, as the sheet words it. */
export type AddToProfileOutcome = 'added' | 'failed' | 'noAnswer'

/**
 * What a save's answer means here, honestly: `ok` is added; an answer that the VTA took the task and gave no answer in
 * time (`MemoryNoAnswer`), or a save that threw, is not known; every other answer is a definite "not added": the VTA
 * was not reached (`MemoryNotSaved`), refused it, the phone is not signed in to it (`noManager`), the text was not
 * valid, or HCP is off. Those last three send nothing.
 */
export function addToProfileOutcome(result: HcpAddMemoryResult | undefined): AddToProfileOutcome {
  if (result === undefined) return 'noAnswer'
  if (result.ok) return 'added'
  if ('unreachable' in result && result.message.key === 'MemoryNoAnswer') return 'noAnswer'
  return 'failed'
}

const OUTCOME_WORDS: Record<AddToProfileOutcome, string> = {
  added: 'ConnectedAgents.AddToProfileDone',
  failed: 'ConnectedAgents.AddToProfileFailed',
  noAnswer: 'ConnectedAgents.AddToProfileNoAnswer',
}

// As the delete sheet (canvas frame 23): 16 pt sides, a 22 pt title, a 17 pt body, the new note's field (frame 51),
// and two full-width 52 pt buttons, "Add" filled in Keyring's purple and "Don't add" outlined.
const styles = StyleSheet.create({
  screen: { flex: 1 },
  sheet: { gap: 16, paddingHorizontal: 16, paddingTop: 20, paddingBottom: 16 },
  title: { fontFamily: 'SourceSans3-Bold', fontSize: 22, lineHeight: 28, color: AGENT_COLORS.text },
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
  add: { backgroundColor: AGENT_COLORS.primary },
  addText: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: '#FFFFFF' },
  off: { opacity: 0.4 },
  keep: { backgroundColor: '#FFFFFF', borderWidth: 2, borderColor: AGENT_COLORS.primary },
  keepText: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: AGENT_COLORS.primary },
})

/**
 * "Add to my profile?" (§3.19, the bridge; §6): the item's words in a field the person may change, who will be able to
 * read it, that the words can be changed, then "Add" and "Don't add". Nothing is sent until "Add"; "Don't add"
 * closes and sends nothing, so the item stays in the agent's memory only. The contents only: the caller presents it.
 *
 * - "Add" is off while the text is empty or over {@link HCP_MEMORY_MAX_CHARS} characters after trimming
 *   (`hcpMemoryTextValid`, the new note's own check), and over it the sheet says it is too long.
 * - Added: "Added. It's under Notes about you.", and "Done" closes.
 * - Not added: "Couldn't add it. Nothing was sent. Try again.", the text kept and "Add" there again.
 * - Not known: "Your VTA didn't answer, so we don't know if it was added.", with "Add" there again (a second add makes
 *   a second note).
 */
const AddToProfileSheet: React.FC<AddToProfileSheetProps> = ({ initialText, onAdd, onClose }) => {
  const { t } = useTranslation()
  const [text, setText] = useState(initialText)
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<AddToProfileOutcome | undefined>()
  // Once while open: the ref holds before the re-render that disables "Add", so a second press sends nothing.
  const open = useRef(false)
  const mounted = useRef(true)
  useEffect(
    () => () => {
      mounted.current = false
    },
    []
  )

  const valid = hcpMemoryTextValid(text)
  const tooLong = [...text.trim()].length > HCP_MEMORY_MAX_CHARS
  const added = outcome === 'added'

  const add = useCallback(async () => {
    if (open.current || added || !hcpMemoryTextValid(text)) return
    open.current = true
    setBusy(true)
    let result: HcpAddMemoryResult | undefined
    try {
      result = await onAdd(text)
    } catch {
      result = undefined
    }
    open.current = false
    if (!mounted.current) return
    setBusy(false)
    setOutcome(addToProfileOutcome(result))
  }, [added, onAdd, text])

  const addWord = t('ConnectedAgents.AddToProfileButton')
  const addOff = busy || added || !valid
  return (
    <KeyboardAvoidingView style={styles.screen} behavior="padding" testID={testIdWithKey('AddToProfileSheet')}>
      <ScrollView contentContainerStyle={styles.sheet} keyboardShouldPersistTaps="handled">
        <ThemedText style={styles.title} accessibilityRole="header">
          {t('ConnectedAgents.AddToProfileTitle')}
        </ThemedText>
        <TextInput
          value={text}
          onChangeText={(next) => {
            setText(next)
            if (outcome !== 'added') setOutcome(undefined)
          }}
          multiline
          editable={!busy && !added}
          style={styles.input}
          accessibilityLabel={t('ConnectedAgents.AddToProfileTitle')}
          testID={testIdWithKey('AddToProfileText')}
        />
        {tooLong ? (
          <ThemedText style={styles.warn} accessibilityRole="alert" testID={testIdWithKey('AddToProfileTooLong')}>
            {t('ConnectedAgents.AddToProfileTooLong')}
          </ThemedText>
        ) : null}
        <ThemedText style={styles.body}>{t('ConnectedAgents.AddToProfileWhoReads')}</ThemedText>
        <ThemedText style={styles.helper}>{t('ConnectedAgents.AddToProfileCanEdit')}</ThemedText>
        {outcome ? (
          <ThemedText style={styles.body} accessibilityRole="alert" testID={testIdWithKey('AddToProfileOutcome')}>
            {t(OUTCOME_WORDS[outcome])}
          </ThemedText>
        ) : null}
        <View style={styles.buttons}>
          {added ? (
            <TouchableOpacity
              style={[styles.button, styles.add]}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel={t('Global.Done')}
              testID={testIdWithKey('AddToProfileDone')}
            >
              <ThemedText style={styles.addText}>{t('Global.Done')}</ThemedText>
            </TouchableOpacity>
          ) : (
            <>
              <TouchableOpacity
                style={[styles.button, styles.add, addOff && styles.off]}
                onPress={add}
                disabled={addOff}
                accessibilityRole="button"
                accessibilityLabel={addWord}
                accessibilityState={{ disabled: addOff, busy }}
                testID={testIdWithKey('AddToProfileAdd')}
              >
                {busy ? <ActivityIndicator color="#FFFFFF" style={{ marginRight: 8 }} /> : null}
                <ThemedText style={styles.addText}>{addWord}</ThemedText>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.button, styles.keep, busy && styles.off]}
                onPress={onClose}
                // While "Add" is open, closing would say nothing of what it came to.
                disabled={busy}
                accessibilityRole="button"
                accessibilityState={{ disabled: busy }}
                accessibilityLabel={t('ConnectedAgents.AddToProfileDontAdd')}
                testID={testIdWithKey('AddToProfileDontAdd')}
              >
                <ThemedText style={styles.keepText}>{t('ConnectedAgents.AddToProfileDontAdd')}</ThemedText>
              </TouchableOpacity>
            </>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}

export default AddToProfileSheet
