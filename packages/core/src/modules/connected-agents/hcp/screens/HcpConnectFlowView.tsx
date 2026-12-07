import React, { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native'

import Button, { ButtonType } from '../../../../components/buttons/Button'
import { ThemedText } from '../../../../components/texts/ThemedText'
import { testIdWithKey } from '../../../../utils/testable'
import ConnectNotice from '../../components/ConnectNotice'
import ConnectedView from '../../screens/ConnectedView'
import ConnectNumberView from '../../screens/ConnectNumberView'
import type { OwnerLockKind } from '../../../trust-tasks/module/ownerConfirm'
import type { HcpApproveState } from '../approveFlow'

import { connectedForWords } from './approveRows'
import HcpApproveView from './HcpApproveView'
import { useHcpCopy } from './useHcpCopy'

/** HCP's match number is four digits (`hcp/matchNumber.ts`), so the base number step draws four cells. */
const HCP_NUMBER_CELLS = 4

/**
 * How long the wait for the agent's request shows only a spinner before it says nothing has arrived, with "Try again"
 * (30 s, as the agent list's `LIST_LOAD_WAIT_MS`). The flow itself keeps waiting up to `HCP_SCAN_WAIT_MS`.
 */
export const HCP_WAIT_SHOWN_MS = 30 * 1000

const styles = StyleSheet.create({
  screen: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  late: { flex: 1, justifyContent: 'center', padding: 24, gap: 18 },
  lateText: { fontFamily: 'SourceSans3-Regular', fontSize: 18, lineHeight: 24, textAlign: 'center' },
  body: { padding: 16, gap: 18 },
  bar: { padding: 16, borderTopWidth: 1, borderTopColor: '#E7E7E9' },
})

export interface HcpConnectFlowViewProps {
  state: HcpApproveState
  /** The name the person gave the agent. */
  name: string
  /**
   * The grant's own end as the VTA recorded it (the stored connection's `grantExpiresAt`, the end the agent list, the
   * details and What it read show), formatted for this phone: Done's "Connected until". Left out while that end is not
   * known yet: Done then says how long instead ("<name> can read your profile for 2 hours", the approve screen's length and rounding), never
   * a time guessed from the request.
   */
  until?: string
  /** Formats a time for this phone (the approve rows' grant end). */
  formatTime?: (iso: string) => string
  /** The phone's face or fingerprint check (HcpApproveView). */
  confirm: () => Promise<boolean>
  onApprove: () => void
  /** The four digits typed, sent once (the flow's `typeNumber`). */
  onSubmitNumber: (digits: string) => void
  onCancel: () => void
  onClose: () => void
  onSeeDetails: () => void
  /** "Try again" once the wait has shown for `HCP_WAIT_SHOWN_MS`; the spinner shows again, for as long again. */
  onTryAgain?: () => void
  /**
   * This connect was started by the person's own scan with the AI agents camera on this phone (HcpApproveView's
   * `fromOwnScan`): the "Only continue if…" warning then sits under Details. False by default: opened from Requests, a
   * pasted link, or any other way in, the warning stays on the main screen.
   */
  fromOwnScan?: boolean
  /** The phone's lock, which Approve names (HcpApproveView's `lockKind`). */
  lockKind?: OwnerLockKind
  /** The phone's clock for how long: the approve screen's "For" row (HcpApproveView's `now`) and Done's "<name> can read your profile for". */
  now?: () => number
  /** The name the scanned code gave for itself (HcpApproveView's `selfName`). */
  selfName?: string
}

/** How a connect ends when it does not connect: one notice, and "Close" (the base path's ConnectFailureView layout). */
const End: React.FC<{ text: string; onClose: () => void }> = ({ text, onClose }) => {
  const { t } = useTranslation()
  return (
    <View style={styles.screen} testID={testIdWithKey('HcpConnectEnd')}>
      <ScrollView contentContainerStyle={styles.body}>
        <ConnectNotice text={text} />
      </ScrollView>
      <View style={styles.bar}>
        <Button
          title={t('Global.Close')}
          buttonType={ButtonType.Primary}
          onPress={onClose}
          testID={testIdWithKey('HcpConnectEndClose')}
          accessibilityLabel={t('Global.Close')}
        />
      </View>
    </View>
  )
}

/**
 * The wait for the agent's request (`idle` and `waiting`): a spinner, and after `HCP_WAIT_SHOWN_MS` a line saying
 * nothing has arrived yet, with "Try again". Never a spinner for ever. "Try again" calls `onTryAgain` and shows the
 * spinner again for another `HCP_WAIT_SHOWN_MS`.
 */
const Waiting: React.FC<{ onTryAgain?: () => void }> = ({ onTryAgain }) => {
  const { t } = useTranslation()
  const hcp = useHcpCopy()
  const [attempt, setAttempt] = useState(0)
  const [late, setLate] = useState(false)
  useEffect(() => {
    setLate(false)
    const timer = setTimeout(() => setLate(true), HCP_WAIT_SHOWN_MS)
    return () => clearTimeout(timer)
  }, [attempt])
  if (late) {
    return (
      <View style={styles.late} testID={testIdWithKey('HcpConnectWaitLate')}>
        <ThemedText style={styles.lateText} accessibilityLiveRegion="polite">
          {hcp('WaitingTooLong')}
        </ThemedText>
        <Button
          title={t('ConnectedAgents.TryAgain')}
          buttonType={ButtonType.Primary}
          onPress={() => {
            onTryAgain?.()
            setAttempt((a) => a + 1)
          }}
          testID={testIdWithKey('HcpConnectWaitTryAgain')}
          accessibilityLabel={t('ConnectedAgents.TryAgain')}
        />
      </View>
    )
  }
  return (
    <View
      style={styles.center}
      testID={testIdWithKey('HcpConnectWaiting')}
      accessible
      accessibilityState={{ busy: true }}
    >
      <ActivityIndicator size="large" />
    </View>
  )
}

/**
 * The HCP approve flow (`hcp/approveFlow.ts`), one view per state (backlog Section C, U1). The number step and Done
 * reuse the base path's views; only Approve is HCP's own (frame 50). A view only: it draws the state it is given and
 * calls back, and never runs the flow itself.
 */
const HcpConnectFlowView: React.FC<HcpConnectFlowViewProps> = ({
  state,
  name,
  until,
  formatTime,
  confirm,
  onApprove,
  onSubmitNumber,
  onCancel,
  onClose,
  onSeeDetails,
  onTryAgain,
  fromOwnScan = false,
  lockKind,
  now,
  selfName,
}) => {
  const hcp = useHcpCopy()
  switch (state.state) {
    case 'idle':
    case 'waiting':
      // One wait from idle to waiting: the same element in the same place, so its timer carries on.
      return <Waiting onTryAgain={onTryAgain} />
    case 'numberEntry':
      // Neutral words for every scanned memory-access connect, a site's or a terminal's (the base path keeps its own).
      return (
        <ConnectNumberView
          title={hcp('NumberWhereStarted')}
          body={hcp('NumberBodyWhereStarted')}
          fieldLabel={hcp('NumberFieldWhereStarted')}
          cells={HCP_NUMBER_CELLS}
          onSubmit={onSubmitNumber}
          onCancel={onCancel}
        />
      )
    case 'approve':
    case 'approving':
      return (
        <HcpApproveView
          name={name}
          view={state.view}
          busy={state.state === 'approving'}
          confirm={confirm}
          formatTime={formatTime}
          onApprove={onApprove}
          // Decline is the flow's cancel, as the number step's Cancel and leaving the screen: it denies the request.
          onDecline={onCancel}
          fromOwnScan={fromOwnScan}
          lockKind={lockKind}
          now={now}
          selfName={selfName}
        />
      )
    case 'approved':
      // A memory-access reader is not an "AI agent" that chats or joins rooms: no such mark here (12-05).
      // The grant's own end once known; until then how long, never a time guessed from the request.
      return (
        <ConnectedView
          name={name}
          until={until}
          untilLine={until ? undefined : connectedForWords(state.view.expiresAt, hcp, (now ?? Date.now)(), name)}
          onSeeDetails={onSeeDetails}
          showAgentTag={false}
          // A site (its code said `_c=site`, or, opened from Requests, a kept scanned site connection for its key) shows the
          // globe, as its details do.
          kind={state.view.kind === 'site' ? 'site' : 'agent'}
        />
      )
    case 'expired':
    case 'alreadyApproved':
    case 'wrongNumber':
      return <End text={hcp(state.message.key)} onClose={onClose} />
    case 'locked':
      return <End text={hcp(state.message.key, state.message.params)} onClose={onClose} />
    case 'failed':
      // The failure's own copy key, chosen by case in the flow (never the error text): one case, "Not recorded",
      // says the VTA did approve, which a generic "Nothing was connected." would contradict.
      return (
        <End text={hcp(state.message.key, 'params' in state.message ? state.message.params : {})} onClose={onClose} />
      )
    case 'cancelled':
      // The caller has closed the flow.
      return null
  }
}

export default HcpConnectFlowView
