/**
 * Requests — what waits for this person's decision, and nothing else.
 *
 * A notification, the "something waits" banner and the row in Manage all open
 * this screen. Every waiting request is shown in full with Approve / Decline;
 * one request is therefore already open. What it shows otherwise — getting
 * them, nothing waiting, can't reach the agent, done — is decided by
 * `requestsView`.
 *
 * A memory-access request opens the memory-access approval screen (`HcpConnect`) when tapped, where that screen is in
 * this screen's stack (the My Agent tab with memory access on): {@link MemoryAccessRequestCard}.
 *
 * Back always leads to the screen this one opened over: "Your agent", or the
 * AI agents where Requests is in the My Agent tab (agent connect on, where the
 * tab's badge counts what waits). A link that opens this screen with nothing
 * under it gets the header's back from here, to that same screen.
 *
 * @module trust-tasks/screens/VtaRequests
 */
import { useAgent } from '@bifold/react-hooks'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import { HeaderBackButton } from '@react-navigation/elements'
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import Icon from 'react-native-vector-icons/MaterialCommunityIcons'

import Button, { ButtonType } from '../../../components/buttons/Button'
import { ThemedText } from '../../../components/texts/ThemedText'
import { useTheme } from '../../../contexts/theme'
import { Screens } from '../../../types/navigators'
import { testIdWithKey } from '../../../utils/testable'
import { useScanHold } from '../module/scanHeldRequests'
import { vtaAgent, type VtiApproval } from '../module/vtaAgent'
import { openVtaScreen } from '../module/vtiLinks'
import { shownApprovals } from '../module/waitingRequests'

import { agentHomeScreen } from './agentHome'
import { localDateTime } from './localTime'
import { memoryAccessLink } from './memoryAccessRequest'
import { OtherAgentsRequests } from './OtherAgentsRequests'
import { RequestCard, requestHandle } from './RequestCard'
import { requestLine } from './requestWords'
import { requestsView } from './requestsView'
import { useRoomAboveTabBar } from './aboveTabBar'

type Nav = {
  getState: () => { index?: number; routeNames?: string[]; routes?: { name: string }[] } | undefined
  goBack: () => void
  navigate: (name: string, params?: object) => void
  replace: (name: string) => void
  setOptions: (options: object) => void
}

/**
 * A memory-access request waiting in Requests: who asks and until when, as a row that opens the memory-access
 * approval screen. Its test ids carry the request's handle, as the request card's do.
 */
export const MemoryAccessRequestCard: React.FC<{ approval: VtiApproval; onOpen: () => void }> = ({
  approval,
  onOpen,
}) => {
  const { t } = useTranslation()
  const { ColorPalette } = useTheme()
  const state = useSyncExternalStore(vtaAgent.subscribe, vtaAgent.getState)
  const line = requestLine(approval, { managerDid: state.managerDid, knownDevices: state.knownDevices }, t)
  return (
    <View testID={testIdWithKey(`MemoryAccessRequest_${requestHandle(approval)}`)}>
      <Pressable
        style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 }}
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={line}
        testID={testIdWithKey('MemoryAccessRequest')}
      >
        <View style={{ flex: 1, gap: 4 }}>
          <ThemedText testID={testIdWithKey('RequestAsks')}>{line}</ThemedText>
          <ThemedText style={{ color: ColorPalette.grayscale.mediumGrey }}>
            {t('MyAgent.ApprovalExpires', { when: localDateTime(approval.expiresAt) })}
          </ThemedText>
        </View>
        <Icon name="chevron-right" size={24} color={ColorPalette.brand.link} accessibilityElementsHidden />
      </Pressable>
    </View>
  )
}

/**
 * The screen Requests goes back to when nothing is under it: the AI agents in the My Agent tab's stack (agent connect
 * on), else the VTA's home for the link state.
 */
export function requestsHome(routeNames: readonly string[] | undefined, home: Screens): Screens {
  return routeNames?.includes(Screens.AiAgents) ? Screens.AiAgents : home
}

/**
 * Where the way back from Requests leads: the screen under it in its stack, else {@link requestsHome}. Undefined when
 * a screen is under it but the stack does not say which.
 */
export function requestsBackTo(
  state: { index?: number; routeNames?: readonly string[]; routes?: readonly { name: string }[] } | undefined,
  home: Screens
): string | undefined {
  const index = Number(state?.index ?? 0)
  if (index > 0) return state?.routes?.[index - 1]?.name
  return requestsHome(state?.routeNames, home)
}

const VtaRequests: React.FC = () => {
  // The tab bar draws over the page: the last line scrolls clear of it.
  const roomAboveTabBar = useRoomAboveTabBar()
  const { t } = useTranslation()
  const { agent } = useAgent()
  const { ColorPalette } = useTheme()
  const navigation = useNavigation() as unknown as Nav
  const state = useSyncExternalStore(vtaAgent.subscribe, vtaAgent.getState)
  // The request a one-scan code brings is off this list while its own screen answers it; back when that ends.
  useScanHold()
  // Coming to Requests looks at the other agents too: a request there waits on
  // this phone as well. On every focus, not only the first mount: Requests left
  // open under another screen and returned to used to show what it saw then.
  useFocusEffect(
    useCallback(() => {
      if (agent) void vtaAgent.lookAtOtherAgents(agent)
    }, [agent])
  )

  // The clock: a request expires, and "quiet long enough" arrives, with nothing else happening.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])

  // Since when this screen has seen the connection up.
  const online = state.link.kind === 'linked' && state.link.connection.kind === 'online'
  const onlineSince = useRef<number | undefined>(undefined)
  if (!online) onlineSince.current = undefined
  else if (onlineSince.current === undefined) onlineSince.current = now

  const [decided, setDecided] = useState<'approved' | 'denied'>()
  const [deciding, setDeciding] = useState<string>()
  const onDecide = useCallback(async (id: string, decision: 'approve' | 'deny') => {
    setDeciding(id)
    try {
      await vtaAgent.decide(id, decision)
      setDecided(decision === 'approve' ? 'approved' : 'denied')
    } catch {
      // the failure is recorded on the request itself, by the controller
      setDecided(undefined)
    } finally {
      setDeciding(undefined)
    }
  }, [])

  const view = requestsView({
    link: state.link,
    reconnectGaveUp: state.reconnectGaveUp,
    approvals: shownApprovals(state.approvals),
    now,
    onlineSince: onlineSince.current,
    decided,
    linkRestored: state.linkRestored,
  })

  // A memory-access request opens its own approval screen where this stack has it (registered only with memory access
  // on); elsewhere it stays the request card.
  const opensMemoryAccess = Boolean(navigation.getState()?.routeNames?.includes(Screens.HcpConnect))

  // Whether a screen of this stack is under this one. Not `canGoBack()`: that
  // is true whenever the tabs can go back, and their "back" is the first tab.
  const hasUnder = useCallback(() => Number(navigation.getState()?.index ?? 0) > 0, [navigation])
  const home = useCallback(
    () => requestsHome(navigation.getState()?.routeNames, agentHomeScreen(state.link)),
    [navigation, state.link]
  )
  const toAgent = useCallback(() => {
    if (hasUnder()) navigation.goBack()
    else navigation.replace(home())
  }, [navigation, hasUnder, home])
  // Opened by a link there is nothing under this screen: give the header its back.
  useLayoutEffect(() => {
    if (hasUnder()) return
    navigation.setOptions({
      headerLeft: (props: object) => (
        <HeaderBackButton {...props} onPress={toAgent} testID={testIdWithKey('RequestsHeaderBack')} />
      ),
    })
  }, [navigation, toAgent, hasUnder])
  // Not linked: there is nothing to decide; My Agent says what to do.
  useEffect(() => {
    if (view.mode === 'notLinked') navigation.replace(home())
  }, [view.mode, navigation, home])

  const [retrying, setRetrying] = useState(false)
  const onTryAgain = useCallback(async () => {
    if (!agent) return
    setRetrying(true)
    try {
      await vtaAgent.tryAgainNow(agent)
    } catch {
      // still unreachable: the screen keeps saying so
    } finally {
      setRetrying(false)
    }
  }, [agent])

  const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: ColorPalette.brand.primaryBackground },
    content: { flexGrow: 1, padding: 20, paddingBottom: 20 + roomAboveTabBar, gap: 16 },
    card: { backgroundColor: ColorPalette.brand.secondaryBackground, borderRadius: 8, padding: 16, gap: 8 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    muted: { color: ColorPalette.grayscale.mediumGrey },
    backLink: { alignSelf: 'center', paddingVertical: 8 },
    link: { color: ColorPalette.brand.link, textDecorationLine: 'underline' },
  })

  // Its words say where it leads: "Back to AI agents" when that is where it goes, else "Back to your agent".
  const backWords =
    requestsBackTo(navigation.getState(), agentHomeScreen(state.link)) === Screens.AiAgents
      ? t('Requests.BackToAiAgents')
      : t('Requests.BackToAgent')
  // After a decision, going back is the next step, so it is a button. With
  // nothing to decide it is only a way out, so it is a link: the screen's one
  // button is then what can be done here (Alberto, 10-06).
  const backIsTheNextStep = Boolean(view.decided) || view.expired.length > 0
  const backToAgent = backIsTheNextStep ? (
    <Button
      title={backWords}
      buttonType={ButtonType.Secondary}
      onPress={toAgent}
      testID={testIdWithKey('RequestsBackToAgent')}
    />
  ) : (
    <Pressable
      style={styles.backLink}
      onPress={toAgent}
      accessibilityRole="link"
      hitSlop={8}
      testID={testIdWithKey('RequestsBackToAgent')}
    >
      <ThemedText style={styles.link}>{backWords}</ThemedText>
    </Pressable>
  )

  return (
    <SafeAreaView style={styles.container} edges={['left', 'right']}>
      <ScrollView contentContainerStyle={styles.content} testID={testIdWithKey('Requests')}>
        {view.decided ? (
          <View style={styles.card} testID={testIdWithKey('RequestsDone')}>
            <ThemedText variant="bold">
              {t(view.decided === 'approved' ? 'Requests.DoneApproved' : 'Requests.DoneDeclined')}
            </ThemedText>
            {view.waiting.length > 0 ? (
              <ThemedText testID={testIdWithKey('RequestsMore')}>
                {t('Requests.More', { count: view.waiting.length })}
              </ThemedText>
            ) : null}
          </View>
        ) : null}

        {view.mode === 'loading' ? (
          <View style={[styles.card, styles.row]} testID={testIdWithKey('RequestsLoading')}>
            <ActivityIndicator color={ColorPalette.brand.primary} />
            <ThemedText style={{ flex: 1 }}>{t('Requests.Loading')}</ThemedText>
          </View>
        ) : null}

        {/* Nothing waits: one card and, when nothing has ever arrived, one
            thing to do — choose what the agent asks about. The way back is a
            plain link under it, not a second button of the same weight; two
            stacked outlined buttons left the person unsure which to press
            (Alberto, 10-06). */}
        {view.mode === 'empty' ? (
          <View style={styles.card} testID={testIdWithKey('RequestsEmpty')}>
            <ThemedText>{t('Requests.Empty')}</ThemedText>
            {/* Nothing has ever arrived: the likely reason is that the agent has no rule to ask about. */}
            {shownApprovals(state.approvals).length === 0 ? (
              <View style={{ gap: 12 }} testID={testIdWithKey('RequestsAskMeCard')}>
                <ThemedText style={styles.muted}>{t('Requests.AskMeEmpty')}</ThemedText>
                <Button
                  title={t('Requests.AskMeRow')}
                  buttonType={ButtonType.Primary}
                  onPress={() => openVtaScreen(navigation, Screens.VtaAskMe)}
                  testID={testIdWithKey('RequestsAskMe')}
                />
              </View>
            ) : null}
          </View>
        ) : null}

        {view.mode === 'unreachable' ? (
          <View style={styles.card} testID={testIdWithKey('RequestsUnreachable')}>
            <ThemedText>{t('Requests.Unreachable')}</ThemedText>
            <Button
              title={t('Requests.TryAgain')}
              buttonType={ButtonType.Primary}
              disabled={retrying}
              onPress={() => void onTryAgain()}
              testID={testIdWithKey('RequestsTryAgain')}
            />
          </View>
        ) : null}

        {view.waiting.map((approval) => {
          const link = opensMemoryAccess ? memoryAccessLink(approval) : undefined
          return (
            <View key={approval.id} style={styles.card}>
              {link ? (
                <MemoryAccessRequestCard
                  approval={approval}
                  onOpen={() => navigation.navigate(Screens.HcpConnect, { link, fromRequests: true })}
                />
              ) : (
                <RequestCard
                  approval={approval}
                  shows="waiting"
                  busy={deciding !== undefined}
                  onDecide={(id, decision) => void onDecide(id, decision)}
                />
              )}
            </View>
          )
        })}

        {/* The other agents' requests, decided after switching (several agents, step 3). */}
        <OtherAgentsRequests shape="rows" />

        {view.expired.map((approval) => (
          <View key={approval.id} style={styles.card}>
            <RequestCard approval={approval} shows="expired" busy={false} onDecide={() => undefined} />
          </View>
        ))}

        {view.earlier.length > 0 ? (
          <View style={{ gap: 8 }} testID={testIdWithKey('RequestsEarlier')}>
            <ThemedText variant="labelTitle" style={styles.muted} accessibilityRole="header">
              {t('Requests.Earlier')}
            </ThemedText>
            {view.earlier.map((approval) => (
              <View key={approval.id} style={styles.card}>
                <RequestCard approval={approval} shows="earlier" busy={false} onDecide={() => undefined} />
              </View>
            ))}
          </View>
        ) : null}

        {view.mode === 'waiting' ? null : backToAgent}
      </ScrollView>
    </SafeAreaView>
  )
}

export default VtaRequests
