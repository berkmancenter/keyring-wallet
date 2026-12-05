/**
 * "Which VTA?": a site's code asking which VTA it should talk to (vtaAskFlow.ts), scanned or pasted. Reached only
 * while the flow's switch is on.
 *
 *  1. Reading: the code is checked offline. Nothing is sent.
 *  2. Confirm, short: "Let “<site>” send you a request?" (the name the site gave, or "this site"), one line saying
 *     the site only gets the VTA's address and sees nothing until the person approves, then Continue (the Yes: it
 *     sends) and No thanks. "Details", closed until opened, holds the rest: that nobody checked the name, a short form of the site's
 *     address, what is sent, and when the code expires. **Nothing is sent before Yes.**
 *  3. Sending, then how it ended: sent, expired, no VTA linked on this phone, or not sent.
 *
 * No sends nothing: the screen closes and the code expires on the site's side.
 *
 * A code that also names an agent goes on after Yes to "Connect an agent" (HcpConnect), which is registered only in
 * the AI agents tab, while this screen may be open in Settings → My VTA: so it is opened with `openInAgentsTab`, never
 * by a replace in this stack (a stack ignores a replace to a screen it does not have, and the screen stayed on
 * "Sending…"). Just before, the request that agent sends is held off Requests (`holdForScan`, scanHeldRequests.ts)
 * until "Connect an agent" closes, so the person answers it there and nowhere else.
 *
 * Every step goes through one `VtaAskSteps` object, so the screen is tested with fakes.
 *
 * @module trust-tasks/screens/VtaAsk
 */
import { useAgent } from '@bifold/react-hooks'
import type { Agent } from '@credo-ts/core'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import type { StackNavigationProp } from '@react-navigation/stack'
import type { TFunction } from 'i18next'
import React, { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import Button, { ButtonType } from '../../../components/buttons/Button'
import { ThemedText } from '../../../components/texts/ThemedText'
import { useTheme } from '../../../contexts/theme'
import { type AgentsTabNavigation, openInAgentsTab } from '../../../screens/agents/agentsTabRoute'
import { type MyAgentStackParams, Screens } from '../../../types/navigators'
import { appDateWords, dateTime, localDayKey, phoneUses24HourClock, timeLabel } from '../../../utils/localDay'
import { testIdWithKey } from '../../../utils/testable'
import { HCP_SCAN_WAIT_MS } from '../../connected-agents/hcp/approveFlow'
import { readHcpConnectLink } from '../../connected-agents/hcp/connectLink'
import { isHcpEnabled } from '../../connected-agents/hcp/hcpFlag'
import { holdForScan } from '../module/scanHeldRequests'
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
   * The code also names an agent, and the address was sent: go on to "Connect an agent" with its HCP connect link, and
   * what the code said of the site: its `label` (unverified) when it gave one, and `site` for `_c=site`.
   * Absent (HCP off): the screen just says it was sent.
   */
  onConnect?: (hcpLink: string, from: { site?: true; label?: string }) => void
  /** The question is over (an ending is shown, or it went on to "Connect an agent"): nothing here can be answered. */
  onEnded?: () => void
}> = ({ link, steps, onClose, onConnect, onEnded }) => {
  const { t } = useTranslation()
  const { ColorPalette, TextTheme } = useTheme()
  const [step, setStep] = useState<Step>(() => firstStep(link, steps))
  const [detailsOpen, setDetailsOpen] = useState(false)
  const ended = step.kind === 'ended'
  React.useEffect(() => {
    if (ended) onEnded?.()
  }, [ended, onEnded])

  // Set by the first press of Yes, before anything else: a second touch in the same frame must not send again.
  const pressed = useRef(false)
  const yes = async () => {
    if (!link || pressed.current) return
    pressed.current = true
    setStep({ kind: 'sending' })
    try {
      const result = await steps.answer(link)
      if (result.kind === 'sent' && result.hcpLink && onConnect) {
        const { site, label } = result
        try {
          onConnect(result.hcpLink, { ...(site ? { site } : {}), ...(label ? { label } : {}) })
        } catch {
          // The address was sent whatever the navigation did: this screen says so, never "not sent".
        }
        // "Connect an agent" may open in another tab, leaving this screen where it was: it says it was sent, with
        // Done, never "Sending…" again.
        setStep({ kind: 'ended', messageKey: RESULT_KEYS.sent })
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
        toggle: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32 },
        muted: { color: ColorPalette.grayscale.mediumGrey },
      }),
    [ColorPalette, TextTheme]
  )

  // The title: the site's own name for itself, in quotes (it is the site's claim), or "this site" when it gave none.
  // Not HTML: the name goes in as written (the reader sanitised it).
  const title =
    step.kind !== 'confirm'
      ? ''
      : step.preview.label
        ? t('VtaAsk.SendRequestTitle', { site: step.preview.label, interpolation: { escapeValue: false } })
        : t('VtaAsk.SendRequestTitleNoName')

  return (
    <SafeAreaView style={styles.container} edges={['bottom', 'left', 'right']} testID={id(VtaAskIds.screen)}>
      <ScrollView contentContainerStyle={styles.content}>
        {step.kind === 'confirm' && (
          <View style={{ gap: 16 }} testID={id(VtaAskIds.confirm)}>
            <ThemedText variant="headingTwo" accessibilityRole="header" testID={id(VtaAskIds.title)}>
              {title}
            </ThemedText>
            {/* What Continue gives the site, in one line: the rest is under Details. */}
            <ThemedText testID={id(VtaAskIds.onlyAddress)}>{t('VtaAsk.OnlyAddressLine')}</ThemedText>
            <View style={styles.buttons}>
              {/* Continue is the Yes (it sends), No thanks the No: their testIDs stay `yes` and `no`. */}
              <Button
                title={t('Global.Continue')}
                accessibilityLabel={t('Global.Continue')}
                testID={id(VtaAskIds.yes)}
                buttonType={ButtonType.Primary}
                onPress={yes}
              />
              <Button
                title={t('VtaAsk.NoThanks')}
                accessibilityLabel={t('VtaAsk.NoThanks')}
                testID={id(VtaAskIds.no)}
                buttonType={ButtonType.Secondary}
                onPress={no}
              />
            </View>
            {/* The rest, closed until opened (the DidDetails toggle). */}
            <Pressable
              style={styles.toggle}
              onPress={() => setDetailsOpen(!detailsOpen)}
              accessibilityRole="button"
              accessibilityState={{ expanded: detailsOpen }}
              testID={id(VtaAskIds.detailsToggle)}
            >
              <Icon
                name={detailsOpen ? 'chevron-down' : 'chevron-right'}
                size={18}
                color={ColorPalette.grayscale.mediumGrey}
              />
              <ThemedText style={styles.muted}>{t('VtaLink.Details')}</ThemedText>
            </Pressable>
            {detailsOpen ? (
              <View style={styles.card} testID={id(VtaAskIds.details)}>
                {/* Keyring's own word on the name in the title, in a row of its own, so a name that reads like a
                    marker ("Verified") can't pass for one. */}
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
                {/* What leaves the phone: the VTA's address, from a one-time address, never one of the person's
                    identities. */}
                <View style={styles.row}>
                  <ThemedText variant="labelSubtitle">{t('VtaAsk.WhatIsSent')}</ThemedText>
                  <ThemedText testID={id(VtaAskIds.sends)}>{t('VtaAsk.OnlyTheAddress')}</ThemedText>
                </View>
                <ThemedText testID={id(VtaAskIds.expires)}>{vtaAskExpiryText(step.preview.exp, t)}</ThemedText>
              </View>
            ) : null}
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

/** What {@link withoutVtaAsk} reads of a stack's state. */
export interface VtaAskStackState<R extends { name: string }> {
  routes?: R[]
  routeNames?: string[]
}

/**
 * A stack's routes without any "Which VTA?" screen, to reset the stack to; undefined when it has none. A stack that
 * held nothing else starts again at its first screen.
 */
export function withoutVtaAsk<R extends { name: string }>(
  state: VtaAskStackState<R> | undefined
): { index: number; routes: Array<R | { name: string }> } | undefined {
  const routes = state?.routes
  if (!routes || !routes.some((r) => r.name === Screens.VtaAsk)) return undefined
  const kept: Array<R | { name: string }> = routes.filter((r) => r.name !== Screens.VtaAsk)
  if (kept.length === 0) {
    const first = state?.routeNames?.find((name) => name !== Screens.VtaAsk)
    if (!first) return undefined
    kept.push({ name: first })
  }
  return { index: kept.length - 1, routes: kept }
}

/**
 * The screen in the My Agent stack, or in Settings → My VTA with agent connect on: the link its route carries (each scan
 * is its own route).
 *
 * Once the question is over it leaves its stack, whatever the ending: on the hand-off to "Connect an agent", on No
 * thanks and Done, and when the person leaves an ending shown (another tab) without Done. Otherwise the Settings tab
 * showed it again later, and Continue there said the code was already answered.
 */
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

  // Out of this stack: every "Which VTA?" route in it is removed (a reset, not a back, so it holds when this screen is
  // not the one on top or the stack is not the one shown).
  // The action is RESET's own shape ({ type, payload }, what `CommonActions.reset` builds), aimed at this screen's own
  // stack by its key, so it lands there whichever navigator is focused.
  const leave = useCallback(() => {
    const state = navigation.getState()
    const next = withoutVtaAsk(state)
    if (next) navigation.dispatch({ type: 'RESET', payload: next, ...(state?.key ? { target: state.key } : {}) })
  }, [navigation])
  const ended = useRef(false)
  const onEnded = useCallback(() => {
    ended.current = true
  }, [])
  // An ending left on screen while the person goes elsewhere: gone when it loses focus.
  useFocusEffect(
    useCallback(
      () => () => {
        if (ended.current) leave()
      },
      [leave]
    )
  )

  if (!chosen) return null
  // "Connect an agent" exists only while HCP is on (MyAgentStack registers it then), and only in the AI agents tab:
  // `openInAgentsTab` opens it there when this stack (Settings → My VTA) does not have it. Its request is held off
  // Requests first, for as long as the flow waits for it at most; "Connect an agent" ends the hold when it closes.
  const onConnect = isHcpEnabled()
    ? (hcpLink: string, from: { site?: true; label?: string }) => {
        const hcp = readHcpConnectLink(hcpLink)
        if (hcp) holdForScan(hcp, Date.now() + HCP_SCAN_WAIT_MS)
        // Out of this stack first, while it is the one this screen's navigation acts on; then on to the AI agents tab
        // (or this stack, when it has "Connect an agent": it goes on top of what is left).
        ended.current = true
        leave()
        openInAgentsTab(navigation as unknown as AgentsTabNavigation, Screens.HcpConnect, { link: hcpLink, ...from })
      }
    : undefined
  return <VtaAskFlow link={code} steps={chosen} onClose={leave} onConnect={onConnect} onEnded={onEnded} />
}

export default VtaAsk
