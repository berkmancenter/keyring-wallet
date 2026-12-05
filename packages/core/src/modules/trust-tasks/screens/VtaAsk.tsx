/**
 * "Which VTA?": a site's code asking which VTA it should talk to (vtaAskFlow.ts), scanned or pasted. Reached only
 * while the flow's switch is on.
 *
 *  1. Reading: the code is checked offline. Nothing is sent.
 *  2. Confirm: "Tell <site> which VTA to ask?", with the name the site gave (and a row saying nobody checked it),
 *     a short form of the site's address and when the code expires. Yes and No. **Nothing is sent before Yes.**
 *  3. Sending, then how it ended: sent, expired, no VTA linked on this phone, or not sent.
 *
 * No sends nothing: the screen closes and the code expires on the site's side.
 *
 * Every step goes through one `VtaAskSteps` object, so the screen is tested with fakes.
 *
 * @module trust-tasks/screens/VtaAsk
 */
import { useAgent } from '@bifold/react-hooks'
import type { Agent } from '@credo-ts/core'
import { useNavigation } from '@react-navigation/native'
import type { StackNavigationProp } from '@react-navigation/stack'
import type { TFunction } from 'i18next'
import React, { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import Button, { ButtonType } from '../../../components/buttons/Button'
import { ThemedText } from '../../../components/texts/ThemedText'
import { useTheme } from '../../../contexts/theme'
import { type MyAgentStackParams, Screens } from '../../../types/navigators'
import { appDateWords, dateTime, localDayKey, phoneUses24HourClock, timeLabel } from '../../../utils/localDay'
import { testIdWithKey } from '../../../utils/testable'
import { isHcpEnabled } from '../../connected-agents/hcp/hcpFlag'
import { TRIGGER_UI_MESSAGE_KEYS } from '../module/triggerLink'
import { vtaAgent } from '../module/vtaAgent'
import {
  answerVtaAsk,
  declineVtaAsk,
  appUsedVtaAskIds,
  previewVtaAsk,
  type VtaAskPreview,
  type VtaAskPreviewResult,
  type VtaAskDeps,
  type VtaAskSendResult,
} from '../module/vtaAsk'
import { sendFromOneTimeAddress } from '../module/vtaAskSend'

import { VtaAskIds } from './VtaAsk.ids'

const id = (key: string) => testIdWithKey(key)

/** The three things the screen does, so a test can stand in for them. */
export interface VtaAskSteps {
  preview: (link: string) => VtaAskPreviewResult
  answer: (link: string) => Promise<VtaAskSendResult>
  /** No: tell the site no, so it can stop waiting. */
  decline: (link: string) => Promise<unknown>
}

/** The real steps: the VTA this phone is linked to, sent from a one-time address (vtaAskSend.ts). */
export const appVtaAskSteps = (agent: Agent): VtaAskSteps => {
  const deps: VtaAskDeps = {
    vtaDid: () => {
      const { link: vtaLink } = vtaAgent.getState()
      return vtaLink.kind === 'linked' ? vtaLink.vtaDid : undefined
    },
    sendOnce: (siteDid, type, body, options) => sendFromOneTimeAddress(agent, siteDid, type, body, options),
    used: appUsedVtaAskIds,
  }
  return {
    preview: (link) => previewVtaAsk(link),
    answer: (link) => answerVtaAsk(link, deps),
    decline: (link) => declineVtaAsk(link, deps),
  }
}

/** The words for how a Yes ended. */
const RESULT_KEYS: Record<VtaAskSendResult['kind'], string> = {
  sent: 'VtaAsk.Sent',
  expired: 'VtaAsk.Expired',
  'no-vta': 'VtaAsk.NoVta',
  invalid: TRIGGER_UI_MESSAGE_KEYS.invalid,
  used: 'VtaAsk.Used',
  failed: 'VtaAsk.Failed',
}

/** When the code stops working: the time alone when that is today, otherwise its date and time. */
export const vtaAskExpiryText = (exp: number, t: TFunction, now: Date = new Date()): string => {
  const at = new Date(exp * 1000)
  const words = appDateWords()
  const use24h = phoneUses24HourClock()
  return localDayKey(at) === localDayKey(now)
    ? t('VtaAsk.Expires', { time: timeLabel(at, words, use24h) })
    : t('VtaAsk.ExpiresOn', { when: dateTime(at, words, use24h, 'auto', now) })
}

type Step = { kind: 'confirm'; preview: VtaAskPreview } | { kind: 'sending' } | { kind: 'ended'; messageKey: string }

/** The first step, read at once: the code is checked offline, so there is nothing to wait for. */
function firstStep(link: string | undefined, steps: VtaAskSteps): Step {
  if (!link) return { kind: 'ended', messageKey: TRIGGER_UI_MESSAGE_KEYS.invalid }
  try {
    const read = steps.preview(link)
    return read.kind === 'ready'
      ? { kind: 'confirm', preview: read.preview }
      : { kind: 'ended', messageKey: TRIGGER_UI_MESSAGE_KEYS[read.ui] }
  } catch {
    return { kind: 'ended', messageKey: TRIGGER_UI_MESSAGE_KEYS.invalid }
  }
}

export const VtaAskFlow: React.FC<{
  link?: string
  steps: VtaAskSteps
  onClose: () => void
  /**
   * The code also names an agent, and the address was sent: go on to "Connect an agent" with its HCP connect link.
   * Absent (HCP off): the screen just says it was sent.
   */
  onConnect?: (hcpLink: string) => void
}> = ({ link, steps, onClose, onConnect }) => {
  const { t } = useTranslation()
  const { ColorPalette, TextTheme } = useTheme()
  const [step, setStep] = useState<Step>(() => firstStep(link, steps))

  // Set by the first press of Yes, before anything else: a second touch in the same frame must not send again.
  const pressed = useRef(false)
  const yes = async () => {
    if (!link || pressed.current) return
    pressed.current = true
    setStep({ kind: 'sending' })
    try {
      const result = await steps.answer(link)
      if (result.kind === 'sent' && result.hcpLink && onConnect) {
        onConnect(result.hcpLink)
        return
      }
      setStep({ kind: 'ended', messageKey: RESULT_KEYS[result.kind] })
    } catch {
      setStep({ kind: 'ended', messageKey: RESULT_KEYS.failed })
    }
  }

  // No: the site is told no, then the screen closes. A "no" that cannot be sent still closes: the code expires.
  const no = async () => {
    if (!link || pressed.current) return
    pressed.current = true
    // The question stays on screen meanwhile: "Sending your VTA's address" would be wrong for a no.
    await steps.decline(link).catch(() => undefined)
    onClose()
  }

  const styles = useMemo(
    () =>
      StyleSheet.create({
        container: { flex: 1, backgroundColor: ColorPalette.brand.primaryBackground },
        content: { padding: 20, gap: 16, flexGrow: 1 },
        card: {
          backgroundColor: ColorPalette.grayscale.white,
          borderColor: ColorPalette.grayscale.lightGrey,
          borderWidth: 1,
          borderRadius: 12,
          padding: 14,
          gap: 10,
        },
        row: { gap: 2 },
        mono: { ...TextTheme.normal, fontFamily: 'Menlo', fontSize: 12 },
        buttons: { gap: 12 },
      }),
    [ColorPalette, TextTheme]
  )

  // The site's own name for itself, or "This site" when it gave none.
  const site = step.kind === 'confirm' ? (step.preview.label ?? t('VtaAsk.ThisSite')) : ''

  return (
    <SafeAreaView style={styles.container} edges={['bottom', 'left', 'right']} testID={id(VtaAskIds.screen)}>
      <ScrollView contentContainerStyle={styles.content}>
        {step.kind === 'confirm' && (
          <View style={{ gap: 16 }} testID={id(VtaAskIds.confirm)}>
            <ThemedText variant="headingTwo">{t('VtaAsk.ConfirmTitle', { site })}</ThemedText>
            <ThemedText>{t('VtaAsk.ConfirmBody', { site })}</ThemedText>
            <View style={styles.card}>
              <View style={styles.row}>
                <ThemedText variant="labelSubtitle">{t('VtaAsk.Name')}</ThemedText>
                {/* Text the site wrote: sanitised by the reader, never trusted. */}
                <ThemedText testID={id(VtaAskIds.name)}>{step.preview.label ?? t('VtaAsk.NoName')}</ThemedText>
              </View>
              {/* Keyring's own word on that name, in a row of its own, so a name that reads like a marker
                  ("Verified") can't pass for one. */}
              {step.preview.label ? (
                <View style={styles.row}>
                  <ThemedText variant="labelSubtitle">{t('VtaAsk.NameChecked')}</ThemedText>
                  <ThemedText testID={id(VtaAskIds.unverified)}>{t('VtaAsk.Unverified')}</ThemedText>
                </View>
              ) : null}
              <View style={styles.row}>
                <ThemedText variant="labelSubtitle">{t('VtaAsk.Contact')}</ThemedText>
                <ThemedText style={styles.mono} testID={id(VtaAskIds.contact)}>
                  {step.preview.didShort}
                </ThemedText>
              </View>
              {/* What leaves the phone: the VTA's address, from a one-time address, never one of the person's identities. */}
              <View style={styles.row}>
                <ThemedText variant="labelSubtitle">{t('VtaAsk.WhatIsSent')}</ThemedText>
                <ThemedText testID={id(VtaAskIds.sends)}>{t('VtaAsk.OnlyTheAddress')}</ThemedText>
              </View>
              {/* A code that also names an agent: what comes after Yes. */}
              {step.preview.connectsAgent ? (
                <View style={styles.row}>
                  <ThemedText variant="labelSubtitle">{t('VtaAsk.Then')}</ThemedText>
                  <ThemedText testID={id(VtaAskIds.then)}>{t('VtaAsk.ThenConnect')}</ThemedText>
                </View>
              ) : null}
              <ThemedText testID={id(VtaAskIds.expires)}>{vtaAskExpiryText(step.preview.exp, t)}</ThemedText>
            </View>
            <View style={styles.buttons}>
              <Button
                title={t('VtaAsk.Yes')}
                accessibilityLabel={t('VtaAsk.Yes')}
                testID={id(VtaAskIds.yes)}
                buttonType={ButtonType.Primary}
                onPress={yes}
              />
              <Button
                title={t('VtaAsk.No')}
                accessibilityLabel={t('VtaAsk.No')}
                testID={id(VtaAskIds.no)}
                buttonType={ButtonType.Secondary}
                onPress={no}
              />
            </View>
          </View>
        )}
        {step.kind === 'sending' && (
          <View testID={id(VtaAskIds.sending)}>
            <ActivityIndicator />
            <ThemedText>{t('VtaAsk.Sending')}</ThemedText>
          </View>
        )}
        {step.kind === 'ended' && (
          <View style={{ gap: 16 }} testID={id(VtaAskIds.result)}>
            <ThemedText>{t(step.messageKey)}</ThemedText>
            <Button
              title={t('VtaAsk.Done')}
              accessibilityLabel={t('VtaAsk.Done')}
              testID={id(VtaAskIds.done)}
              buttonType={ButtonType.Primary}
              onPress={onClose}
            />
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  )
}

/** The screen in the My Agent stack: the link its route carries (each scan is its own route). */
const VtaAsk: React.FC<{
  steps?: VtaAskSteps
  link?: string
  route?: { params?: { link?: string } }
}> = ({ steps, link, route }) => {
  const { agent } = useAgent()
  const navigation = useNavigation<StackNavigationProp<MyAgentStackParams>>()
  const [code] = useState(() => link ?? route?.params?.link)
  const appSteps = useMemo(() => (agent ? appVtaAskSteps(agent) : undefined), [agent])
  const chosen = steps ?? appSteps
  if (!chosen) return null
  // "Connect an agent" exists only while HCP is on (MyAgentStack registers it then).
  const onConnect = isHcpEnabled()
    ? (hcpLink: string) => navigation.replace(Screens.HcpConnect, { link: hcpLink })
    : undefined
  return <VtaAskFlow link={code} steps={chosen} onClose={() => navigation.goBack()} onConnect={onConnect} />
}

export default VtaAsk
