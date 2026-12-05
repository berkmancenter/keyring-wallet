/**
 * The member's own name in a room, in their own sheet: the name the room's members see next to their ID now (or
 * none), and a way to add, change or remove it. Every change is shown once more before it is sent, with who will see
 * it: on an open room, its host too.
 *
 * Drawn only where a name can be sent (`useRoomNameWrite`). The editor starts empty while
 * {@link ROOM_NAME_EDITOR_STARTS_EMPTY}; else with the member's Keyring profile name.
 *
 * The editor offers the name on the member's own community card as one tap, only where the card shows it to the
 * public (`publicCardNameOf`): read once, when the editor first opens, and not offered while it reads, when the read
 * fails, or when the box already holds that name. The tap only fills the box; Continue and the confirm step follow.
 *
 * @module rooms/components/RoomNameSection
 */
import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StyleSheet, TextInput, View } from 'react-native'

import Button, { ButtonType } from '../../../components/buttons/Button'
import { ThemedText } from '../../../components/texts/ThemedText'
import { useTheme } from '../../../contexts/theme'
import { testIdWithKey } from '../../../utils/testable'
import { sameNameKey } from '../publicCardName'
import { MEMBER_NAME_MAX, memberNameOf } from '../roomNames'
import { ROOM_NAME_EDITOR_STARTS_EMPTY } from '../roomNameWritingSwitch'
import type { RoomNameWrite } from '../useRoomNameWrite'

export interface RoomNameSectionProps {
  write: RoomNameWrite
  /** The member's Keyring profile name: the editor's first words where it does not start empty. */
  profileName?: string
}

type Step = { kind: 'view' } | { kind: 'edit'; draft: string } | { kind: 'confirm'; name: string }

export const RoomNameSection: React.FC<RoomNameSectionProps> = ({ write, profileName }) => {
  const { t } = useTranslation()
  const { ColorPalette, TextTheme } = useTheme()
  const [step, setStep] = useState<Step>({ kind: 'view' })
  const [sending, setSending] = useState(false)
  const [failed, setFailed] = useState(false)
  // The card's public name, read once, when the editor first opens.
  const [cardName, setCardName] = useState<string>()
  const cardAsked = useRef(false)
  const live = useRef(true)
  useEffect(
    () => () => {
      live.current = false
    },
    []
  )
  const styles = StyleSheet.create({
    box: { gap: 8 },
    muted: { color: ColorPalette.grayscale.mediumGrey },
    input: {
      ...TextTheme.normal,
      borderWidth: 1,
      borderRadius: 8,
      borderColor: ColorPalette.grayscale.lightGrey,
      backgroundColor: ColorPalette.brand.secondaryBackground,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    error: { color: ColorPalette.semantic.error },
  })

  const startEditing = () => {
    setFailed(false)
    if (write.publicCardName && !cardAsked.current) {
      cardAsked.current = true
      write.publicCardName().then(
        (name) => {
          if (live.current) setCardName(name)
        },
        () => undefined
      )
    }
    setStep({ kind: 'edit', draft: ROOM_NAME_EDITOR_STARTS_EMPTY ? '' : (profileName ?? '') })
  }
  const send = async (name: string) => {
    setSending(true)
    setFailed(false)
    try {
      await write.send(name)
      setStep({ kind: 'view' })
    } catch {
      setFailed(true)
    } finally {
      setSending(false)
    }
  }

  const heading = (
    <ThemedText variant="bold" accessibilityRole="header">
      {t('Rooms.RoomNameYours')}
    </ThemedText>
  )

  if (step.kind === 'edit') {
    const name = memberNameOf(step.draft)
    return (
      <View style={styles.box} testID={testIdWithKey('RoomNameSection')}>
        {heading}
        <TextInput
          style={styles.input}
          value={step.draft}
          onChangeText={(draft) => setStep({ kind: 'edit', draft })}
          maxLength={MEMBER_NAME_MAX}
          autoFocus
          placeholder={t('Rooms.RoomNamePlaceholder') as string}
          placeholderTextColor={ColorPalette.grayscale.mediumGrey}
          accessibilityLabel={t('Rooms.RoomNameYours') as string}
          returnKeyType="next"
          onSubmitEditing={name ? () => setStep({ kind: 'confirm', name }) : undefined}
          testID={testIdWithKey('RoomNameInput')}
        />
        {cardName && sameNameKey(cardName) !== sameNameKey(step.draft) ? (
          <Button
            title={t('Rooms.RoomNameUseCard', { name: cardName, interpolation: { escapeValue: false } })}
            buttonType={ButtonType.Tertiary}
            onPress={() => setStep({ kind: 'edit', draft: cardName })}
            testID={testIdWithKey('RoomNameUseCard')}
          />
        ) : null}
        <Button
          title={t('Global.Continue')}
          buttonType={ButtonType.Primary}
          onPress={() => name && setStep({ kind: 'confirm', name })}
          disabled={!name}
          testID={testIdWithKey('RoomNameContinue')}
        />
        <Button
          title={t('Global.Cancel')}
          buttonType={ButtonType.Secondary}
          onPress={() => setStep({ kind: 'view' })}
          testID={testIdWithKey('RoomNameCancel')}
        />
      </View>
    )
  }

  if (step.kind === 'confirm') {
    const removing = step.name === ''
    return (
      <View style={styles.box} testID={testIdWithKey('RoomNameSection')}>
        {heading}
        {removing ? null : (
          <ThemedText variant="headingFour" testID={testIdWithKey('RoomNameConfirmName')}>
            {step.name}
          </ThemedText>
        )}
        <ThemedText style={styles.muted} testID={testIdWithKey('RoomNameWhoSees')}>
          {removing
            ? t('Rooms.RoomNameRemoveConfirm')
            : t(write.open ? 'Rooms.RoomNameWhoSeesOpen' : 'Rooms.RoomNameWhoSees')}
        </ThemedText>
        {failed ? (
          <ThemedText style={styles.error} accessibilityLiveRegion="polite" testID={testIdWithKey('RoomNameFailed')}>
            {t('Rooms.RoomNameSendFailed')}
          </ThemedText>
        ) : null}
        <Button
          title={removing ? t('Rooms.RoomNameRemove') : t('Global.Send')}
          buttonType={ButtonType.Primary}
          onPress={() => send(step.name)}
          disabled={sending}
          testID={testIdWithKey('RoomNameSend')}
        />
        <Button
          title={t('Global.Cancel')}
          buttonType={ButtonType.Secondary}
          onPress={() => setStep({ kind: 'view' })}
          disabled={sending}
          testID={testIdWithKey('RoomNameCancel')}
        />
      </View>
    )
  }

  return (
    <View style={styles.box} testID={testIdWithKey('RoomNameSection')}>
      {heading}
      <ThemedText style={write.current ? undefined : styles.muted} testID={testIdWithKey('RoomNameCurrent')}>
        {write.current ?? t('Rooms.RoomNameNone')}
      </ThemedText>
      <Button
        title={write.current ? t('Rooms.Rename') : t('Rooms.RoomNameSet')}
        buttonType={ButtonType.Secondary}
        onPress={startEditing}
        testID={testIdWithKey(write.current ? 'RoomNameRename' : 'RoomNameAdd')}
      />
      {write.current ? (
        <Button
          title={t('Rooms.RoomNameRemove')}
          buttonType={ButtonType.Secondary}
          onPress={() => {
            setFailed(false)
            setStep({ kind: 'confirm', name: '' })
          }}
          testID={testIdWithKey('RoomNameRemove')}
        />
      ) : null}
    </View>
  )
}

export default RoomNameSection
