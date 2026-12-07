/**
 * "Connect an agent" on the HCP lane (agent-connect plan §7.27; backlog 2 R1's `HcpConnectScreen`; backlog 4 part 5,
 * HCP-R): `HcpConnectFlowView` over `useHcpApproveFlow()`, started with `route.params.link` (the link "AI agents"'
 * scanner read) and the name the person gives. A container only: it reads hooks and passes props.
 *
 * - A link that is not an HCP connect link (`readHcpConnectLink`) is handed to the base connect (`ConnectAgent`, 283.9),
 *   before anything is sent or started here: a base pairing code goes on there, and anything else is the base path's
 *   "not a pairing code".
 * - Then the name, and the flow starts once with it and the link:
 *   - The code gave one (`route.params.label` after a site's "which VTA?" code, `VtaAsk`, or the link's own `_label`;
 *     never the plugin's default "AI agent"): that name, with no step of its own, so the number step comes next. Where
 *     the name is shown (Approve, Done) a line says it is the code's own and not checked
 *     (`ConnectedAgents.ReaderNameUnchecked`, as the reader's row says it). Renaming stays where it was.
 *   - Opened from Requests (`route.params.fromRequests`): the person did not scan anything, so nothing is asked. The
 *     person's own agent's Keyring name when its verified HCP binding names the requester's key (`ownAgentNameOf`,
 *     `trust-tasks/screens/ownAgentReaders.ts`, as Requests names it; never anything the request says), with no
 *     unchecked line, since the name is the person's. Else the name this phone keeps for that requester (`localReaderNames`, as Requests names it: an earlier connection made
 *     with the scan and its number, never an `unchecked` or `listed` one), else "Unnamed reader" (`ConnectedAgents.UnnamedReader`:
 *     nothing scanned, so not even "site"). A kept name is still only what was typed, so Approve and Done say it is
 *     not checked, as for the code's own. Renaming stays where it was.
 *   - Otherwise the person names it (the name is Keyring's, never the request's; companion finding 6, step 2). What was
 *     scanned may be a site, so nothing on this path says "agent": the step reads "Name this site", and the header is
 *     "Connect" (MyAgentStack).
 * - A website: the scanned code said `_c=site`, either this link's own (`readHcpConnectLinkClaims`, a site's code scanned
 *   directly) or the "which VTA?" code's (`route.params.site`). The flow is started with `site`, so the connection is
 *   kept, and drawn on "Your profile", as a website. It is the code's own word: the name is still said to be unchecked.
 *   A code that does not say it (an AI agent's) is started as before.
 * - The request that code brings is held off Requests (`holdForScan`, scanHeldRequests.ts) while this screen answers
 *   it. The hold ends when this screen's flow ends (done, cancelled, failed, expired) and when the screen closes for
 *   any reason, so a request not answered here shows in Requests again.
 * - From then on the flow's state picks the view (`HcpConnectFlowView`). Approve asks the owner to confirm with face,
 *   fingerprint or passcode (`askOwner`, which runs `confirmOwner`: the same check as the base path's Approve).
 * - The wait for the agent's request says so after 30 s, with "Try again" (`HcpConnectFlowView`). Try again starts the
 *   flow again if it never got past its start (a read it needed failed), and otherwise asks the VTA connection to
 *   reconnect now, as Requests' "Try again" does (`vtaAgent.tryAgainNow`): the request reaches the phone through it.
 *   Already online, that sends nothing, and the flow simply keeps waiting.
 * - Approve names the phone's own lock (`ownerLockKind`: "Approve with Face ID"), read once when the screen opens.
 * - The approve screen's "Only continue if…" warning goes under Details only after the person's own scan on this phone:
 *   `route.params.fromOwnScan` (the AI agents camera, `openConnectFor`), or this flow's own request held for a scan
 *   (`isHeldForScan`: a one-scan code, scanned or pasted, `VtaAsk`). Opened from Requests (`{ link, fromRequests }`,
 *   nothing held for it), or from a link from outside, it stays on the main screen.
 * - "It calls itself" names the code's own name (`route.params.label`, the name the flow starts with) when it gave one.
 * - Cancel, Decline, Close, and the flow's `cancelled` all go back to "AI agents". "See details" on Done puts "Your
 *   profile" in place of this screen and opens the new connection's details (`HcpAgentDetails`) over it, so Back from
 *   the details lands on Your profile, where the reader is listed, never on the AI agents (12-05).
 *
 * Registered only when `isHcpEnabled()` (`MyAgentStack.tsx`), which is also when `ConnectedAgentsRoot` mounts the
 * HCP ports this screen's hook needs.
 */
import { useAgent } from '@bifold/react-hooks'
import { HeaderHeightContext } from '@react-navigation/elements'
import type { StackScreenProps } from '@react-navigation/stack'
import React, { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, StyleSheet, TextInput, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'

import Button, { ButtonType } from '../../components/buttons/Button'
import { ThemedText } from '../../components/texts/ThemedText'
import { useConnectRunning } from '../../modules/connected-agents/agentCodeHooks'
import { useOptionalConnectedAgentsServices } from '../../modules/connected-agents/ConnectedAgentsProvider'
import { findHcpApproval } from '../../modules/connected-agents/hcp/approvals'
import { readHcpConnectLink, readHcpConnectLinkClaims } from '../../modules/connected-agents/hcp/connectLink'
import { useHcpApproveFlow, useHcpPorts } from '../../modules/connected-agents/hcp/hooks'
import { hcpGrantEnd } from '../../modules/connected-agents/hcp/status'
import HcpConnectFlowView from '../../modules/connected-agents/hcp/screens/HcpConnectFlowView'
import { ownerLockKind, type OwnerLockKind } from '../../modules/trust-tasks/module/ownerConfirm'
import { isHeldForScan, releaseScanHold, useScanHold } from '../../modules/trust-tasks/module/scanHeldRequests'
import { sanitizeLabel } from '../../modules/trust-tasks/module/triggerLink'
import { vtaAgent } from '../../modules/trust-tasks/module/vtaAgent'
import { useMeasuredKeyboardOffset } from '../../modules/trust-tasks/screens/keyboardOffset'
import { ownAgentNameOf, readOwnRecords } from '../../modules/trust-tasks/screens/ownAgentReaders'
import { localReaderNames } from '../../modules/trust-tasks/screens/readerNames'
import { MyAgentStackParams, Screens } from '../../types/navigators'
import { testIdWithKey } from '../../utils/testable'

import { askOwner, formatAgentTime } from './AgentDetailsScreen'

/** Names are shown as typed: i18next's escaping would print an apostrophe as &#39; (as the agent list does). */
const RAW = { interpolation: { escapeValue: false } }

type HcpConnectScreenProps = StackScreenProps<MyAgentStackParams, Screens.HcpConnect>

const styles = StyleSheet.create({
  screen: { flex: 1 },
  body: { padding: 16, gap: 12 },
  label: { fontFamily: 'SourceSans3-Bold', fontSize: 19, lineHeight: 24 },
  input: {
    borderWidth: 1,
    borderColor: '#B9B9C0',
    borderRadius: 10,
    paddingHorizontal: 12,
    minHeight: 48,
    fontSize: 18,
  },
  bar: { padding: 16, gap: 12, borderTopWidth: 1, borderTopColor: '#E7E7E9' },
  claimLine: { paddingHorizontal: 16, paddingTop: 12 },
})

/** The name the partner's plugin puts on every AI agent's code: never offered as a name. */
export const HCP_PLUGIN_DEFAULT_LABEL = 'AI agent'

/**
 * The name the code gave: its `label`, sanitised and trimmed, unless it is the plugin's default "AI agent" (any case).
 * A claim of the code's: nothing checks it.
 */
export function hcpNamePrefill(label: string | undefined): string | undefined {
  const clean = label === undefined ? undefined : sanitizeLabel(label)?.trim()
  if (!clean || clean.toLowerCase() === HCP_PLUGIN_DEFAULT_LABEL.toLowerCase()) return undefined
  return clean
}

/**
 * The name step: "Name this agent", the field and "Continue" (the base name step's words, `ConnectAgentForm`; the HCP
 * lane has no frame of its own for it, and no memory picker: an HCP agent's memories are the VTA's `vta-hcp` ones).
 */
export const HcpNameStep: React.FC<{
  onContinue: (name: string) => void
  onCancel: () => void
}> = ({ onContinue, onCancel }) => {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const given = name.trim()
  // The field is focused at once, and the keyboard covered Continue (Alberto, 15:22 screenshot). The base connect's
  // steps (#1391, #1408): keyboard-controller's view lifts the bar by the keyboard's overlap, from where the view sits
  // on screen, measured (the header height a screen is told can leave out the status bar).
  const keyboard = useMeasuredKeyboardOffset(useContext(HeaderHeightContext) ?? 0)
  return (
    <KeyboardAvoidingView
      ref={keyboard.ref}
      onLayout={keyboard.onLayout}
      style={styles.screen}
      behavior="padding"
      keyboardVerticalOffset={keyboard.offset}
      testID={testIdWithKey('HcpConnectName')}
    >
      <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <ThemedText style={styles.label} accessibilityRole="header">
          {t('ConnectedAgents.HcpNameThisSite')}
        </ThemedText>
        <TextInput
          style={styles.input}
          value={name}
          onChangeText={setName}
          autoFocus
          accessibilityLabel={t('ConnectedAgents.HcpNameThisSite')}
          testID={testIdWithKey('HcpConnectNameField')}
        />
      </ScrollView>
      <View style={styles.bar}>
        <Button
          title={t('Global.Continue')}
          buttonType={ButtonType.Primary}
          disabled={!given}
          onPress={() => given && onContinue(given)}
          testID={testIdWithKey('HcpConnectNameContinue')}
          accessibilityLabel={t('Global.Continue')}
        />
        <Button
          title={t('Global.Cancel')}
          buttonType={ButtonType.Secondary}
          onPress={onCancel}
          testID={testIdWithKey('HcpConnectNameCancel')}
          accessibilityLabel={t('Global.Cancel')}
        />
      </View>
    </KeyboardAvoidingView>
  )
}

/**
 * A code that is not an HCP connect link (283.9, C12's one entry): handed to the base connect, in this screen's place,
 * where its own checks say what it is (a pairing code goes on; anything else is "not a pairing code" there). Before,
 * this screen refused every base pairing code as "not a code for connecting an agent".
 */
const HandOffToBase: React.FC<{ navigation: HcpConnectScreenProps['navigation']; code: string }> = ({
  navigation,
  code,
}) => {
  useEffect(() => {
    navigation.replace(Screens.ConnectAgent, { link: code })
  }, [navigation, code])
  return null
}

/** The flow's states in which it is under way; any other has ended. */
const HCP_RUNNING: ReadonlySet<string> = new Set(['idle', 'waiting', 'numberEntry', 'approve', 'approving'])

const HcpConnectScreen: React.FC<HcpConnectScreenProps> = ({ navigation, route }) => {
  const { t } = useTranslation()
  const flow = useHcpApproveFlow()
  const { agent } = useAgent()
  const link = useMemo(() => readHcpConnectLink(route.params.link), [route.params.link])
  // The name a "which VTA?" code gave (never "AI agent"), or the link's own.
  const claims = useMemo(() => readHcpConnectLinkClaims(route.params.link), [route.params.link])
  // A website only when the scanned code said `_c=site`: this link's own, or the "which VTA?" code's.
  const site = route.params.site === true || claims?.site === true
  const suggested = hcpNamePrefill(route.params.label ?? claims?.label)
  // Opened from Requests with no name from the code: named without asking (below).
  const fromRequests = route.params.fromRequests === true && suggested === undefined
  const { store } = useHcpPorts()
  const services = useOptionalConnectedAgentsServices()
  const [name, setName] = useState<string | undefined>()
  // The lock Approve names; until it is read (or where it cannot be named), "Approve".
  const [lockKind, setLockKind] = useState<OwnerLockKind>('unknown')
  useEffect(() => {
    let live = true
    void ownerLockKind()
      .then((kind) => live && setLockKind(kind))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  const { state } = flow
  // Only while it runs: a code that arrives meanwhile does not take its place (agentCode.ts).
  const running = link !== undefined && (name === undefined || HCP_RUNNING.has(state.state))
  useConnectRunning(running)

  // The one-scan hold on this link's request (VtaAsk) ends once the flow has ended, whatever the ending, and when the
  // screen closes (Cancel, Back, Done, a hand-off): a request not answered here shows in Requests again.
  useEffect(() => {
    if (link && !running) releaseScanHold(link)
  }, [link, running])
  useEffect(() => (link ? () => releaseScanHold(link) : undefined), [link])

  // Whether this flow's own request (the pending one its link names, `findHcpApproval`, as the flow finds it) is the one
  // a scan holds: read again on every hold and release, and as the VTA's approvals change.
  useScanHold()
  const approvals = useSyncExternalStore(vtaAgent.subscribe, () => vtaAgent.getState().approvals)
  const approving = state.state === 'approve' || state.state === 'approving'
  const ownRequest = link && approving ? findHcpApproval(approvals, link, new Date()) : undefined
  const heldForThisScan = ownRequest !== undefined && isHeldForScan(ownRequest)

  const back = useCallback(() => navigation.navigate(Screens.AiAgents), [navigation])
  useEffect(() => {
    if (state.state === 'cancelled') back()
  }, [state.state, back])

  // One start per screen: the flow takes one scan.
  const started = useRef(false)
  const onName = useCallback(
    (given: string) => {
      if (!link || started.current) return
      started.current = true
      setName(given)
      void flow.start({ name: given, link, ...(site ? { site } : {}) }).catch(() => undefined)
    },
    [flow, link, site]
  )

  // A name not asked for: the code's own, at once; or, from Requests, the person's own agent's Keyring name when its
  // verified HCP binding names the requester's key (`ownAgentNameOf`, the rule Requests names it by), else the one this
  // phone keeps for that requester (`localReaderNames`), else "Unnamed reader". A store that cannot be read gives the
  // next. `keptName`: a kept name was used, which is still only what was typed once; the own agent's name is the
  // person's, so it is not said to be unchecked. The number step comes next either way.
  const unnamed = t('ConnectedAgents.UnnamedReader')
  const [keptName, setKeptName] = useState(false)
  useEffect(() => {
    if (!link || started.current) return
    if (suggested !== undefined) {
      onName(suggested)
      return
    }
    if (!fromRequests) return
    let live = true
    const own = readOwnRecords(services).then((records) =>
      ownAgentNameOf(link.clientVid, records, vtaAgent.getState().vtaDid, Date.now())
    )
    const kept = store.list().then(
      (connections) => localReaderNames(connections)[link.clientVid]?.name,
      () => undefined
    )
    void Promise.all([own, kept]).then(([ownName, keptName]) => {
      if (!live) return
      if (ownName) {
        onName(ownName)
        return
      }
      if (keptName) setKeptName(true)
      onName(keptName ?? unnamed)
    })
    return () => {
      live = false
    }
  }, [link, suggested, fromRequests, store, services, onName, unnamed])

  // "Try again" on a wait that has shown too long. Still idle, the start never got as far as waiting: start again.
  // Waiting, the request comes through the VTA connection: reconnect it now if it is down.
  const tryAgain = useCallback(() => {
    if (state.state === 'idle' && link && name !== undefined) {
      void flow.start({ name, link, ...(site ? { site } : {}) }).catch(() => undefined)
      return
    }
    if (agent) void vtaAgent.tryAgainNow(agent).catch(() => undefined)
  }, [state.state, flow, link, name, agent, site])

  // A finished connect lands on Your profile, with the new reader's details over it (12-05).
  const seeDetails = useCallback(
    (connectionId: string) => {
      navigation.replace(Screens.YourProfile)
      navigation.navigate(Screens.HcpAgentDetails, { connectionId, name: name ?? '' })
    },
    [navigation, name]
  )

  // Done's "Connected until": the grant's own end as the VTA recorded it (`grantExpiresAt` on the stored connection,
  // `hcpGrantEnd`), the end the agent list, the details and What it read show. Never the request's `expiresAt`, nor the
  // approve screen's clock: until the grant's end is known, Done shows no time.
  const grantEnd = state.state === 'approved' ? hcpGrantEnd(flow.recorded) : undefined
  const until = grantEnd ? formatAgentTime(Date.parse(grantEnd)) : undefined

  // The base path's owner confirmation (`askOwner`: face, fingerprint or passcode); the prompt carries Approve's title.
  const confirm = useMemo(() => askOwner(t, t('ConnectedAgents.ApproveTitle', { name: name ?? '', ...RAW })), [name, t])

  if (!link) return <HandOffToBase navigation={navigation} code={route.params.link} />
  // Asked only when neither the code nor Requests gives a name; otherwise the flow's wait shows while it starts.
  if (name === undefined && suggested === undefined && !fromRequests)
    return <HcpNameStep onContinue={onName} onCancel={back} />

  const flowView = (
    <HcpConnectFlowView
      state={state}
      name={name ?? suggested ?? ''}
      until={until}
      formatTime={(iso) => formatAgentTime(Date.parse(iso))}
      confirm={confirm}
      onApprove={() => void flow.approve().catch(() => undefined)}
      onSubmitNumber={(digits) => void flow.typeNumber(digits).catch(() => undefined)}
      onCancel={() => void flow.cancel().catch(() => undefined)}
      onClose={back}
      onTryAgain={tryAgain}
      fromOwnScan={route.params.fromOwnScan === true || heldForThisScan}
      selfName={suggested}
      lockKind={lockKind}
      onSeeDetails={() => (state.state === 'approved' ? seeDetails(state.view.clientVid) : back())}
    />
  )
  // A typed name (the code's own, or a kept one), where it is shown (Approve, Done): said to be unchecked, above the
  // screen. Not a name the person typed here, nor "Unnamed reader".
  const typedName = suggested !== undefined || keptName
  const showsName = approving || state.state === 'approved'
  if (!typedName || !showsName) return flowView
  return (
    <View style={styles.screen}>
      <View style={styles.claimLine} testID={testIdWithKey('HcpConnectNameUnverified')}>
        <ThemedText>{t('ConnectedAgents.ReaderNameUnchecked')}</ThemedText>
      </View>
      {flowView}
    </View>
  )
}

export default HcpConnectScreen
