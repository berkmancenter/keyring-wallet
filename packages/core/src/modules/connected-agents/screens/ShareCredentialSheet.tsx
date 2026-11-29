/**
 * The approval for giving a credential (§6 "Give a credential"; canvas frame 45; the 7.23 brief, U23-b): "Share these
 * with "<agent>"?", the one approval body of §6 ("<fields>, for "<purpose>", kept in the memory "<memory>" until <date>
 * or until the credential is revoked."), "<agent> sees only these fields, as a copy.", then "Share" (the caller asks for
 * the phone's face or fingerprint check before it gives) and "Not now", which closes it and sends nothing.
 *
 * After "Share" the sheet says what happened, one line per `GiveOutcome` and never a generic failure:
 * - `given`: the credential is kept (in full, or as the fields alone over 64 KiB), with "Done";
 * - `refused`: the VTA's or Keyring's reason, and "Share" is gone (a refusal spends the action, the words and the control
 *   both);
 * - `unreachable`: "We couldn't reach your VTA…" with "Try again", which asks for the check again;
 * - `heldForApproval`: the VTA's consent flow held it, never "Try again" (a retry is held the same way).
 *
 * A view only: `onShare` is the caller's check and `give` (`useGiveCredential`, K23-e); it answers `undefined` when the
 * check was declined or failed, and then nothing was sent and the sheet stays as it was. Nothing is drawn unless
 * `isAgentRoomsEnabled()` (ruling 9's interim).
 *
 * @module connected-agents/screens/ShareCredentialSheet
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import { ThemedText } from '../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../utils/testable'
import { isAgentRoomsEnabled } from '../agentRoomsFlag'
import { AGENT_COLORS } from '../components/agentStyle'

import { RAW } from './GiveCredentialPickView'

/** What a refused give says (the 7.23 brief, "The seam"; K23-c's mapping). */
export type GiveRefusal =
  | 'notPresentable'
  | 'formatUnsupported'
  | 'claimNotHeld'
  | 'wouldOverDisclose'
  | 'notFound'
  /**
   * VTI-45: on vta 0.87.2 the vault's consent check takes only a `did:key` subject, so a persona-subject credential
   * (every community card today) is refused. Its own line, never `notPresentable`'s "revoked or expired".
   */
  | 'malformedRequest'
  | 'tooLarge'
  | 'notActive'
  | 'notBound'
  | 'keyTaken'

/** `useGiveCredential().give`'s answer (the 7.23 brief, "The seam"). */
export type GiveOutcome =
  | { result: 'given'; key: string; storedAs: 'presentation' | 'claimsOnly' }
  | { result: 'refused'; code: GiveRefusal }
  /** Offered again; the intent stays. */
  | { result: 'unreachable' }
  /** The VTA's consent flow held a call (consentPendingOf), as memories.ts does. */
  | { result: 'heldForApproval' }

/** Each refusal's own line. */
export const REFUSAL_KEY: Record<GiveRefusal, string> = {
  notPresentable: 'ConnectedAgents.CredentialNotPresentable',
  formatUnsupported: 'ConnectedAgents.CredentialFormatUnsupported',
  claimNotHeld: 'ConnectedAgents.CredentialClaimNotHeld',
  wouldOverDisclose: 'ConnectedAgents.CredentialWouldOverDisclose',
  notFound: 'ConnectedAgents.CredentialNotFound',
  malformedRequest: 'ConnectedAgents.CredentialCannotBeGivenYet',
  tooLarge: 'ConnectedAgents.CredentialTooLarge',
  notActive: 'ConnectedAgents.CredentialAgentNotActive',
  notBound: 'ConnectedAgents.CredentialMemoryNotHeld',
  keyTaken: 'ConnectedAgents.CredentialKeyTaken',
}

/** The line an outcome leaves, as a key: one per outcome, so none is a generic failure. */
export function outcomeKey(outcome: GiveOutcome): string {
  switch (outcome.result) {
    case 'given':
      return outcome.storedAs === 'claimsOnly'
        ? 'ConnectedAgents.CredentialGivenClaimsOnly'
        : 'ConnectedAgents.CredentialGiven'
    case 'refused':
      return REFUSAL_KEY[outcome.code]
    case 'unreachable':
      return 'ConnectedAgents.CredentialUnreachable'
    case 'heldForApproval':
      return 'ConnectedAgents.CredentialHeldForApproval'
  }
}

export interface ShareCredentialSheetProps {
  credentialName: string
  agentName: string
  memoryName: string
  /** The ticked fields' labels, in the order the Give screen draws them. */
  fieldLabels: string[]
  /** The owner's "What it's for". */
  purpose: string
  /** The credential's end, as this phone writes dates; absent when it has none. */
  date?: string
  /** The check, then the give. `undefined`: the check was declined or failed, and nothing was sent. */
  onShare: () => Promise<GiveOutcome | undefined>
  /** "Not now": closes the sheet; nothing is sent. */
  onNotNow: () => void
  /** "Done", after a give. */
  onDone: () => void
  /**
   * The outcome a sheet opened before left, so closing and opening it again cannot bring "Share" back after a refusal
   * or a hold (a refusal spends the action), nor hide a give that was made.
   */
  initialOutcome?: GiveOutcome
  /** Told of each outcome, so the caller can hand it back as `initialOutcome`. */
  onOutcome?: (outcome: GiveOutcome) => void
  /** Told when a share starts and ends, so the caller does not close the sheet under it. */
  onBusyChange?: (busy: boolean) => void
}

const styles = StyleSheet.create({
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    padding: 16,
    gap: 14,
  },
  title: { fontFamily: 'SourceSans3-Bold', fontSize: 22, lineHeight: 28, color: AGENT_COLORS.text },
  body: { fontFamily: 'SourceSans3-Regular', fontSize: 18, lineHeight: 25, color: AGENT_COLORS.text },
  copy: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  copyText: { flex: 1, fontFamily: 'SourceSans3-Regular', fontSize: 17, lineHeight: 23, color: AGENT_COLORS.text },
  outcome: {
    flexDirection: 'row',
    gap: 8,
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
  },
  outcomeOk: { backgroundColor: AGENT_COLORS.okBg, borderColor: '#9ED2A9' },
  outcomeWarn: { backgroundColor: AGENT_COLORS.warnBg, borderColor: '#F2C66D' },
  outcomeText: { flex: 1, fontFamily: 'SourceSans3-Regular', fontSize: 16, lineHeight: 21, color: AGENT_COLORS.text },
  button: {
    minHeight: 52,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 10,
  },
  primary: { backgroundColor: AGENT_COLORS.primary },
  primaryText: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: '#FFFFFF' },
  secondary: { borderWidth: 2, borderColor: AGENT_COLORS.primary, backgroundColor: '#FFFFFF' },
  secondaryText: { fontFamily: 'SourceSans3-Bold', fontSize: 18, color: AGENT_COLORS.primary },
})

/** "<a>", "<a> and <b>", "<a>, <b> and <c>": the approval body's "<fields>". */
export function fieldList(labels: string[], and: (list: string, last: string) => string): string {
  if (labels.length <= 1) return labels[0] ?? ''
  return and(labels.slice(0, -1).join(', '), labels[labels.length - 1])
}

const ShareCredentialSheet: React.FC<ShareCredentialSheetProps> = ({
  credentialName,
  agentName,
  memoryName,
  fieldLabels,
  purpose,
  date,
  onShare,
  onNotNow,
  onDone,
  initialOutcome,
  onOutcome,
  onBusyChange,
}) => {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<GiveOutcome | undefined>(initialOutcome)
  // Set before the first await: a second tap before the re-render must not run a second check and give.
  const inFlight = useRef(false)
  const mounted = useRef(true)
  useEffect(
    () => () => {
      mounted.current = false
    },
    []
  )

  const share = useCallback(async () => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    onBusyChange?.(true)
    try {
      const result = await onShare()
      if (result) {
        onOutcome?.(result)
        if (mounted.current) setOutcome(result)
      }
    } catch {
      // The check or the give threw: nothing this sheet can name happened, so it stays as it was. The seam's `give`
      // answers a GiveOutcome and is not to throw (K23-e).
    } finally {
      inFlight.current = false
      onBusyChange?.(false)
      if (mounted.current) setBusy(false)
    }
  }, [onShare, onOutcome, onBusyChange])

  if (!isAgentRoomsEnabled()) return null

  const fields = fieldList(fieldLabels, (list, last) => t('ConnectedAgents.FieldList', { list, last, ...RAW }))
  const body = date
    ? t('ConnectedAgents.ShareTheseBody', { fields, purpose, memory: memoryName, date, ...RAW })
    : t('ConnectedAgents.ShareTheseBodyNoDate', { fields, purpose, memory: memoryName, ...RAW })
  const given = outcome?.result === 'given'
  // A refusal or a hold spends "Share"; only "unreachable" offers it again, as "Try again".
  const canShare = !outcome || outcome.result === 'unreachable'

  return (
    <View style={styles.sheet} testID={testIdWithKey('ShareCredentialSheet')}>
      <ThemedText style={styles.title} accessibilityRole="header">
        {t('ConnectedAgents.ShareTheseTitle', { agent: agentName, ...RAW })}
      </ThemedText>
      <ThemedText style={styles.body} testID={testIdWithKey('ShareCredentialBody')}>
        {body}
      </ThemedText>
      <View style={styles.copy} accessible>
        <Icon name="information-outline" size={22} color={AGENT_COLORS.primary} accessibilityElementsHidden />
        <ThemedText style={styles.copyText}>
          {t('ConnectedAgents.SeesOnlyTheseFields', { agent: agentName, ...RAW })}
        </ThemedText>
      </View>
      {outcome ? (
        <View
          style={[styles.outcome, given ? styles.outcomeOk : styles.outcomeWarn]}
          accessible
          accessibilityRole={given ? undefined : 'alert'}
          accessibilityLiveRegion="polite"
          testID={testIdWithKey('ShareCredentialOutcome')}
        >
          <Icon
            name={given ? 'check-circle-outline' : 'alert-outline'}
            size={20}
            color={given ? AGENT_COLORS.okText : AGENT_COLORS.warnText}
            accessibilityElementsHidden
          />
          <ThemedText style={styles.outcomeText}>
            {t(outcomeKey(outcome), { credential: credentialName, agent: agentName, memory: memoryName, ...RAW })}
          </ThemedText>
        </View>
      ) : null}
      {given ? (
        <TouchableOpacity
          style={[styles.button, styles.primary]}
          onPress={onDone}
          accessibilityRole="button"
          accessibilityLabel={t('Global.Done')}
          testID={testIdWithKey('ShareCredentialDone')}
        >
          <ThemedText style={styles.primaryText}>{t('Global.Done')}</ThemedText>
        </TouchableOpacity>
      ) : (
        <>
          {canShare ? (
            <TouchableOpacity
              style={[styles.button, styles.primary]}
              onPress={share}
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={t(outcome ? 'ConnectedAgents.TryAgain' : 'ConnectedAgents.Share')}
              accessibilityState={{ disabled: busy, busy }}
              testID={testIdWithKey(outcome ? 'ShareCredentialTryAgain' : 'ShareCredentialShare')}
            >
              {busy ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <>
                  <Icon name="face-recognition" size={22} color="#FFFFFF" accessibilityElementsHidden />
                  <ThemedText style={styles.primaryText}>
                    {t(outcome ? 'ConnectedAgents.TryAgain' : 'ConnectedAgents.Share')}
                  </ThemedText>
                </>
              )}
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            style={[styles.button, styles.secondary]}
            onPress={onNotNow}
            disabled={busy}
            accessibilityRole="button"
            accessibilityLabel={t(canShare ? 'ConnectedAgents.NotNow' : 'Global.Close')}
            accessibilityState={{ disabled: busy }}
            testID={testIdWithKey('ShareCredentialNotNow')}
          >
            {/* Once "Share" is spent, the one way out is "Close": there is nothing left to put off. */}
            <ThemedText style={styles.secondaryText}>
              {t(canShare ? 'ConnectedAgents.NotNow' : 'Global.Close')}
            </ThemedText>
          </TouchableOpacity>
        </>
      )}
    </View>
  )
}

export default ShareCredentialSheet
