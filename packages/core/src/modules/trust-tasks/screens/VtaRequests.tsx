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
 * this screen's stack (the My Agent tab with memory access on): {@link MemoryAccessRequestCard}. An earlier or expired
 * one is the same reader's card, with its state as a chip.
 *
 * The page has a heading, and what waits sits under "Waiting for you", apart from what came earlier.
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

import { AGENT_COLORS, AGENT_ICON, SITE_ICON } from '../../connected-agents/components/agentStyle'

import { agentHomeScreen } from './agentHome'
import { DidDetails } from './DidDetails'
import { localDateTime } from './localTime'
import { isMemoryAccessRequest, memoryAccessLink } from './memoryAccessRequest'
import { OtherAgentsRequests } from './OtherAgentsRequests'
import {
  awaitsOwnAgentBinding,
  OWN_AGENT_REREAD_MS,
  ownAgentLogLine,
  ownAgentNameOf,
  useOwnAgentRecords,
} from './ownAgentReaders'
import { type KeptReader, useLocalReaderNames } from './readerNames'
import { RequestCard, requestHandle, shortTask } from './RequestCard'
import { expiryWords, requestLine } from './requestWords'
import { requestsView } from './requestsView'
import { useRoomAboveTabBar } from './aboveTabBar'

type Nav = {
  getState: () => { index?: number; routeNames?: string[]; routes?: { name: string }[] } | undefined
  goBack: () => void
  navigate: (name: string, params?: object) => void
  replace: (name: string) => void
  setOptions: (options: object) => void
}

const cardStyles = StyleSheet.create({
  // The card a reader of the profile has on "Your profile" (`MemoryAccessRow`): a plain card with a solid edge.
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#D6D6DA',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 4,
  },
  ended: { borderColor: '#E7E7E9' },
  top: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  mark: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: AGENT_COLORS.quietBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  who: { flex: 1, gap: 4 },
  title: { fontFamily: 'SourceSans3-Bold', fontSize: 18, lineHeight: 23, color: AGENT_COLORS.text },
  sub: { fontFamily: 'SourceSans3-Regular', fontSize: 15, lineHeight: 20, color: AGENT_COLORS.muted },
  chip: { alignSelf: 'flex-start', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 2 },
  chipText: { fontFamily: 'SourceSans3-Bold', fontSize: 14, lineHeight: 19 },
  details: { paddingLeft: 52 },
})

/**
 * An earlier or expired memory-access request's state, as a chip, by the approval's own status: green once approved,
 * grey otherwise, amber when the answer did not reach the agent. A status not here (`pending`, or one Keyring does not
 * know) has no chip: never a word it did not say.
 */
const STATE_CHIP: Readonly<Record<string, { key: string; bg: string; fg: string }>> = {
  approved: { key: 'MyAgent.Approved', bg: AGENT_COLORS.okBg, fg: AGENT_COLORS.okText },
  denied: { key: 'MyAgent.Denied', bg: AGENT_COLORS.quietBg, fg: AGENT_COLORS.quietText },
  expired: { key: 'Requests.StateExpired', bg: AGENT_COLORS.quietBg, fg: AGENT_COLORS.quietText },
  failed: { key: 'Requests.StateFailed', bg: AGENT_COLORS.warnBg, fg: AGENT_COLORS.warnText },
}

/**
 * The mark beside a memory-access request: a site's globe or an AI agent's robot only when the name kept for its key
 * comes from a connection that says which (`kind`, set by a scan); with no kept name, a neutral reader's mark, since
 * a request never says whether a site or an agent asks.
 */
const markOf = (kept: KeptReader | undefined, ownAgent: boolean): { icon: string; testId: string; words?: string } =>
  ownAgent
    ? { icon: AGENT_ICON, testId: 'MemoryAccessRequestMarkAgent', words: 'Rooms.AgentBadge' }
    : !kept
      ? { icon: 'account-eye', testId: 'MemoryAccessRequestMark' }
      : kept.kind === 'site'
        ? { icon: SITE_ICON, testId: 'MemoryAccessRequestMarkSite', words: 'SignIn.Website' }
        : { icon: AGENT_ICON, testId: 'MemoryAccessRequestMarkAgent', words: 'Rooms.AgentBadge' }

/**
 * A memory-access request in Requests, as a reader's card (the card a reader has on Your profile): a mark, a title, a
 * line, and, while it waits, a chevron: the row opens the memory-access approval screen. An earlier or expired one says
 * its state as a chip and opens nothing.
 *
 * The title is the name this phone kept for the requester's key at an earlier connect (`names`, from
 * `useLocalReaderNames`), with that connection's own site-or-agent mark ({@link markOf}); else "Someone asks to read
 * your profile" and a neutral mark: never the name the agent gives itself ("Agent …" and the end of its key), which
 * says nothing to the person, and never "site" or "agent", which a request cannot tell. A kept name is still only a name someone typed, so the card
 * says it is not checked. The task's technical name stays behind "Technical name". Its test ids carry the request's
 * handle, as the request card's do.
 *
 * From the person's own agent (`ownAgent`: its verified HCP binding names the requester's key, `./ownAgentReaders.ts`),
 * the title is "<its Keyring name> (your AI agent) asks to read your profile" with the robot: the name is the person's
 * own, so nothing says it is unchecked. Nothing the request says of itself can make it so.
 */
export const MemoryAccessRequestCard: React.FC<{
  approval: VtiApproval
  /** `waiting` (the default): opens with `onOpen`. `expired` / `earlier`: its state, and nothing to open. */
  shows?: 'waiting' | 'expired' | 'earlier'
  onOpen?: () => void
  /** The time its expiry is said from (the screen's clock); now when left out. */
  now?: number
  /** The names this phone kept for requester keys, by key. */
  names?: Readonly<Record<string, KeptReader>>
  /** The Keyring name of the person's own agent whose verified binding names the requester's key (`ownAgentNameOf`). */
  ownAgent?: string
}> = ({ approval, shows = 'waiting', onOpen, now, names, ownAgent }) => {
  const { t } = useTranslation()
  const state = useSyncExternalStore(vtaAgent.subscribe, vtaAgent.getState)
  const handle = requestHandle(approval)
  const kept = ownAgent ? undefined : names?.[approval.requester]
  const name = kept?.name
  const mark = markOf(kept, ownAgent !== undefined)
  const title = ownAgent
    ? t('Requests.OwnAgentAsksToReadProfile', { name: ownAgent, interpolation: { escapeValue: false } })
    : (name ?? requestLine(approval, { managerDid: state.managerDid, knownDevices: state.knownDevices }, t))
  const what = name ? t('Requests.NamedAsksToReadProfile') : undefined
  const unchecked = name ? t('ConnectedAgents.ReaderNameUnchecked') : undefined
  const chip = shows === 'waiting' ? undefined : shows === 'expired' ? STATE_CHIP.expired : STATE_CHIP[approval.status]
  const stateWords = chip ? t(chip.key) : undefined
  const expires = shows === 'waiting' ? expiryWords(approval.expiresAt, now ?? Date.now(), t, localDateTime) : undefined
  const spoken = [title, mark.words ? t(mark.words) : undefined, what, unchecked, expires ?? stateWords]
    .filter(Boolean)
    .join(', ')
  const body = (
    <>
      <View style={cardStyles.mark} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Icon name={mark.icon} size={24} color={AGENT_COLORS.muted} testID={testIdWithKey(mark.testId)} />
      </View>
      <View style={cardStyles.who}>
        <ThemedText style={cardStyles.title} testID={testIdWithKey('RequestAsks')}>
          {title}
        </ThemedText>
        {what ? <ThemedText style={cardStyles.sub}>{what}</ThemedText> : null}
        {unchecked ? (
          <ThemedText style={cardStyles.sub} testID={testIdWithKey('MemoryAccessRequestUnchecked')}>
            {unchecked}
          </ThemedText>
        ) : null}
        {expires ? (
          <ThemedText style={cardStyles.sub} testID={testIdWithKey('MemoryAccessRequestExpires')}>
            {expires}
          </ThemedText>
        ) : null}
        {chip ? (
          <View
            style={[cardStyles.chip, { backgroundColor: chip.bg }]}
            testID={testIdWithKey('MemoryAccessRequestState')}
          >
            <ThemedText style={[cardStyles.chipText, { color: chip.fg }]}>{stateWords}</ThemedText>
          </View>
        ) : null}
      </View>
    </>
  )
  return (
    <View
      style={[cardStyles.card, shows !== 'waiting' && cardStyles.ended]}
      testID={testIdWithKey(
        shows === 'waiting' ? `MemoryAccessRequest_${handle}` : `MemoryAccessRequestDone_${handle}`
      )}
    >
      {shows === 'waiting' ? (
        <Pressable
          style={cardStyles.top}
          onPress={onOpen}
          accessibilityRole="button"
          accessibilityLabel={spoken}
          testID={testIdWithKey('MemoryAccessRequest')}
        >
          {body}
          <Icon name="chevron-right" size={24} color="#8E8E93" accessibilityElementsHidden />
        </Pressable>
      ) : (
        <View style={cardStyles.top} accessible accessibilityLabel={spoken}>
          {body}
        </View>
      )}
      {/* The task's technical name, for whoever needs it — never in the title. */}
      <View style={cardStyles.details}>
        <DidDetails did={shortTask(approval.taskType)} label={t('Requests.TaskName')} testIdStem="RequestTask" />
      </View>
    </View>
  )
}

/** Whether Requests draws `approval` as a {@link MemoryAccessRequestCard}: a memory-access request of this person's own agent. */
export const drawnAsReaderCard = (approval: VtiApproval): boolean =>
  isMemoryAccessRequest(approval) && !approval.forAgent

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
  // The names this phone kept for the keys that read the person's profile: a memory-access request's title.
  const readerNames = useLocalReaderNames()
  // The person's own agents, whose verified HCP bindings say which requester keys are theirs; undefined until read.
  const { records: ownRecords, reread: rereadOwnRecords } = useOwnAgentRecords()
  const ownAgentOf = (approval: VtiApproval): string | undefined =>
    ownRecords ? ownAgentNameOf(approval.requester, ownRecords, state.vtaDid, now) : undefined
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

  // When this screen first drew each waiting reader card: the agent's binding can arrive just after its first request,
  // so while one drawn in the last minute matches none, the records are read again every few seconds and the row
  // renames itself when the binding is stored (awaitsOwnAgentBinding).
  const firstSeen = useRef(new Map<string, number>())
  const waitingReaders = view.waiting.filter(drawnAsReaderCard).map((approval) => {
    if (!firstSeen.current.has(approval.id)) firstSeen.current.set(approval.id, now)
    return { requester: approval.requester, firstSeen: firstSeen.current.get(approval.id) as number }
  })
  const rereading = awaitsOwnAgentBinding(waitingReaders, ownRecords, state.vtaDid, now)
  useEffect(() => {
    if (!rereading) return
    const timer = setInterval(() => void rereadOwnRecords(), OWN_AGENT_REREAD_MS)
    return () => clearInterval(timer)
  }, [rereading, rereadOwnRecords])

  // Per waiting memory-access request while this screen is open, once the records are read, and again if that changes:
  // whether a binding matched it, and how many are held, so a run's log shows whether and when the phone stored one.
  // No DID, key or name.
  const loggedRequests = useRef(new Set<string>())
  useEffect(() => {
    if (!ownRecords || !agent) return
    for (const approval of view.waiting) {
      if (!drawnAsReaderCard(approval)) continue
      const matched = ownAgentNameOf(approval.requester, ownRecords, state.vtaDid, Date.now()) !== undefined
      const key = `${approval.id}:${matched}`
      if (loggedRequests.current.has(key)) continue
      loggedRequests.current.add(key)
      agent.config?.logger?.info?.(ownAgentLogLine(matched, ownRecords))
    }
  }, [ownRecords, agent, view.waiting, state.vtaDid])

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
    content: { flexGrow: 1, padding: 20, paddingBottom: 20 + roomAboveTabBar, gap: 24 },
    heading: { fontFamily: 'SourceSans3-Bold', fontSize: 22, lineHeight: 28, color: ColorPalette.brand.text },
    section: { gap: 12 },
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
        <ThemedText style={styles.heading} accessibilityRole="header" testID={testIdWithKey('RequestsHeading')}>
          {t('Requests.Heading')}
        </ThemedText>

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

        {view.waiting.length > 0 ? (
          <View style={styles.section} testID={testIdWithKey('RequestsWaiting')}>
            <ThemedText variant="labelTitle" style={styles.muted} accessibilityRole="header">
              {t('Requests.WaitingHeading')}
            </ThemedText>
            {view.waiting.map((approval) => {
              const link = opensMemoryAccess ? memoryAccessLink(approval) : undefined
              return link ? (
                <MemoryAccessRequestCard
                  key={approval.id}
                  approval={approval}
                  now={now}
                  names={readerNames}
                  ownAgent={ownAgentOf(approval)}
                  // `fromRequests` always (so no name is asked for); `site` only when the name kept for this key comes
                  // from an earlier scanned connection that was a site (the same lookup the card's mark uses); a
                  // request never says what asks.
                  onOpen={() =>
                    navigation.navigate(
                      Screens.HcpConnect,
                      readerNames[approval.requester]?.kind === 'site'
                        ? { link, fromRequests: true, site: true }
                        : { link, fromRequests: true }
                    )
                  }
                />
              ) : (
                <View key={approval.id} style={styles.card}>
                  <RequestCard
                    approval={approval}
                    shows="waiting"
                    busy={deciding !== undefined}
                    onDecide={(id, decision) => void onDecide(id, decision)}
                  />
                </View>
              )
            })}
          </View>
        ) : null}

        {/* The other agents' requests, decided after switching (several agents, step 3). */}
        <OtherAgentsRequests shape="rows" />

        {view.expired.length > 0 ? (
          <View style={styles.section}>
            {view.expired.map((approval) =>
              drawnAsReaderCard(approval) ? (
                <MemoryAccessRequestCard
                  key={approval.id}
                  approval={approval}
                  shows="expired"
                  names={readerNames}
                  ownAgent={ownAgentOf(approval)}
                />
              ) : (
                <View key={approval.id} style={styles.card}>
                  <RequestCard approval={approval} shows="expired" busy={false} onDecide={() => undefined} />
                </View>
              )
            )}
          </View>
        ) : null}

        {view.earlier.length > 0 ? (
          <View style={styles.section} testID={testIdWithKey('RequestsEarlier')}>
            <ThemedText variant="labelTitle" style={styles.muted} accessibilityRole="header">
              {t('Requests.Earlier')}
            </ThemedText>
            {view.earlier.map((approval) =>
              drawnAsReaderCard(approval) ? (
                <MemoryAccessRequestCard
                  key={approval.id}
                  approval={approval}
                  shows="earlier"
                  names={readerNames}
                  ownAgent={ownAgentOf(approval)}
                />
              ) : (
                <View key={approval.id} style={styles.card}>
                  <RequestCard approval={approval} shows="earlier" busy={false} onDecide={() => undefined} />
                </View>
              )
            )}
          </View>
        ) : null}

        {view.mode === 'waiting' ? null : backToAgent}
      </ScrollView>
    </SafeAreaView>
  )
}

export default VtaRequests
